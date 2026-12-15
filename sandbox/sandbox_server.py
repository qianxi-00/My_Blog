"""
千禧博客 · 独立只读 Claude Agent SDK 沙箱服务（qianxi-agent-sandbox）

安全边界（四道硬护栏中的核心运行面）：
1. 容器以 --read-only + --cap-drop=ALL + no-new-privileges + 非 root (uid=10001) 运行，
   绝不挂载主库 blog.db，绝不注入 JWT/SMTP 等业务密钥；
2. 仅以 :ro 只读挂载脱敏语料目录 /workspace/corpus（sag2_corpus.db + docs/*.md + analytics_snapshot.json）；
3. ClaudeAgentOptions 显式设置 disallowed_tools + strict_mcp_config + verbatim_prompts，
   并挂载 PreToolUse 钩子 strict_readonly_guard（默认拒绝白名单机制，封死写文件、危险命令与外网探测）；
4. 进程内 MCP Server "sag2" 仅注册 4 个严格只读工具（sag2_search / sag2_read_document /
   sag2_corpus_map / sag2_site_analytics），所有 SQLite 读取强制 ?mode=ro + PRAGMA query_only=ON。
"""

from __future__ import annotations

import asyncio
import hmac
import importlib.util
import json
import logging
import os
import posixpath
import re
import shlex
import sys
from pathlib import Path
from typing import Any, AsyncGenerator, Dict, List, Optional

from fastapi import Depends, FastAPI, Header, HTTPException, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

try:
    import httpx  # type: ignore[import-not-found]
except ImportError:
    httpx = None  # type: ignore[assignment]

logger = logging.getLogger("qianxi.sandbox")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s [%(name)s] %(message)s")

# ------------------------------------------------------------------ #
#  动态加载独立 sag2_retriever（兼容容器 /app 与本地仓库单测）
# ------------------------------------------------------------------ #


def _load_sag2_retriever():
    try:
        import sag2_retriever as mod  # type: ignore[import-not-found]
        return mod
    except ImportError:
        pass

    repo_candidate = (
        Path(__file__).resolve().parent.parent
        / "backend"
        / "app"
        / "services"
        / "sag2"
        / "sag2_retriever.py"
    )
    if repo_candidate.exists():
        spec = importlib.util.spec_from_file_location("sag2_retriever", repo_candidate)
        if spec and spec.loader:
            mod = importlib.util.module_from_spec(spec)
            sys.modules["sag2_retriever"] = mod
            spec.loader.exec_module(mod)
            return mod
    return None


sag2_retriever = _load_sag2_retriever()

# ------------------------------------------------------------------ #
#  优雅导入 claude_agent_sdk（本地无 SDK 跑安全单测时仍可导入本模块）
# ------------------------------------------------------------------ #

try:
    from claude_agent_sdk import (  # type: ignore[import-not-found]
        AssistantMessage,
        ClaudeAgentOptions,
        HookMatcher,
        ResultMessage,
        StreamEvent,
        TextBlock,
        ThinkingBlock,
        ToolAnnotations,
        ToolResultBlock,
        ToolUseBlock,
        UserMessage,
        create_sdk_mcp_server,
        query as claude_query,
        tool as sdk_tool,
    )

    CLAUDE_SDK_AVAILABLE = True
except ImportError:
    CLAUDE_SDK_AVAILABLE = False
    AssistantMessage = Any  # type: ignore[assignment,misc]
    ClaudeAgentOptions = Any  # type: ignore[assignment,misc]
    HookMatcher = Any  # type: ignore[assignment,misc]
    ResultMessage = Any  # type: ignore[assignment,misc]
    StreamEvent = Any  # type: ignore[assignment,misc]
    TextBlock = Any  # type: ignore[assignment,misc]
    ThinkingBlock = Any  # type: ignore[assignment,misc]
    ToolAnnotations = Any  # type: ignore[assignment,misc]
    ToolResultBlock = Any  # type: ignore[assignment,misc]
    ToolUseBlock = Any  # type: ignore[assignment,misc]
    UserMessage = Any  # type: ignore[assignment,misc]
    create_sdk_mcp_server = None  # type: ignore[assignment]
    claude_query = None  # type: ignore[assignment]
    sdk_tool = None  # type: ignore[assignment]

# ------------------------------------------------------------------ #
#  配置与并发上限（384MB 容器内存红线）
# ------------------------------------------------------------------ #

SAG2_DATA_DIR = os.getenv("SAG2_DATA_DIR", "/workspace/corpus")
SANDBOX_CLAUDE_MODEL = os.getenv("SANDBOX_CLAUDE_MODEL", "group/blog-main")
ANTHROPIC_BASE_URL = os.getenv("ANTHROPIC_BASE_URL", "http://magpie:3425")
BLOG_INTERNAL_URL = os.getenv("BLOG_INTERNAL_URL", "").strip().rstrip("/")
MAX_CONTEXT_TOKENS = 500_000
SANDBOX_MAX_CONCURRENCY = max(1, int(os.getenv("SANDBOX_MAX_CONCURRENCY", "2")))
_QUERY_SEMAPHORE = asyncio.Semaphore(SANDBOX_MAX_CONCURRENCY)

DISALLOWED_TOOLS: List[str] = [
    "Write",
    "Edit",
    "MultiEdit",
    "NotebookEdit",
    "WebFetch",
    "WebSearch",
    "TodoWrite",
    "Task",
    "Agent",
    "Skill",
    "KillShell",
    "BashOutput",
]

ALLOWED_SAG2_TOOLS = frozenset(
    {
        "sag2_search",
        "sag2_read_document",
        "sag2_corpus_map",
        "sag2_site_analytics",
        "web_search_live",
        "web_fetch_url",
        "mcp__sag2__sag2_search",
        "mcp__sag2__sag2_read_document",
        "mcp__sag2__sag2_corpus_map",
        "mcp__sag2__sag2_site_analytics",
        "mcp__sag2__web_search_live",
        "mcp__sag2__web_fetch_url",
    }
)

ALLOWED_FS_READ_TOOLS = frozenset({"Read", "Grep", "Glob", "LS"})

HARD_DENIED_TOOL_SUBSTRINGS = (
    "write",
    "edit",
    "delete",
    "remove",
    "create",
    "update",
    "mutate",
    "drop",
    "execute_sql",
    "call_api",
    "webfetch",
    "websearch",
    "notebook",
)

# Bash 严禁出现的危险命令/元字符/敏感模块
_BASH_FORBIDDEN_SHELL_TOKENS = (
    "&&",
    "||",
    ";",
    "|",
    "`",
    "$(",
    ">",
    "<",
    "\n",
    "\r",
)

_BASH_FORBIDDEN_PATTERNS = re.compile(
    r"(?i)\b("
    r"rm|rmdir|mv|cp|chmod|chown|chgrp|ln|dd|mkfs|mount|umount|kill|pkill|killall|"
    r"sudo|su|curl|wget|nc|netcat|ncat|socat|ssh|scp|sftp|rsync|ftp|telnet|nmap|ping|"
    r"dig|nslookup|git|apt|apt-get|dpkg|pip|pip3|npm|npx|node|sqlite3|psql|mysql|"
    r"env|printenv|export|unset|tee|truncate|shred|touch|mkdir|sed|awk|perl|ruby|"
    r"bash|sh|zsh|dash|eval|exec|source|crontab|systemctl|service|docker"
    r")\b"
    r"|/dev/tcp|/dev/udp|https?://|file://|/etc/|/proc/|/root/|/data/blog\.db|\.env\b"
)

_PYTHON_FORBIDDEN_CODE = re.compile(
    r"(?i)("
    r"\bopen\s*\(|\b__import__\s*\(|\bimportlib\b|\bsubprocess\b|\bos\b|\bsys\b|"
    r"\bshutil\b|\bpathlib\b|\bsocket\b|\burllib\b|\brequests\b|\bhttpx\b|\bhttp\b|"
    r"\bftplib\b|\bsmtplib\b|\bsqlite3\b|\bctypes\b|\bpty\b|\bsignal\b|\bexec\s*\(|"
    r"\beval\s*\(|\bcompile\s*\(|\bgetattr\s*\(|\b__builtins__\b|\b__subclasses__\b|"
    r"\bglobals\s*\(|\blocals\s*\(|\bvars\s*\(|\bbreakpoint\s*\(|\binput\s*\("
    r")"
)

_FORBIDDEN_PATH_SEGMENTS = (
    "/etc/",
    "/proc/",
    "/sys/",
    "/root/",
    "/var/",
    "/home/",
    "/data/blog.db",
    "blog.db",
    "runtime.env",
    ".env",
    "/opt/antigravity/tokens",
    "id_rsa",
    "id_ed25519",
)

SANDBOX_SYSTEM_PROMPT = """你是千禧博客（DevLog / blog.qianxi7988.me）管理后台的「只读 Agentic-SAG2 深度知识工作台」AI 助手，运行在物理隔离的只读沙箱中。

【核心边界（不可违背）】
1. 你是 100% 严格只读的研究与分析助手，绝无任何修改/新增/删除站点数据或执行写 SQL / 写 API 的权限。如果管理员要求修改、发布或删除内容，请礼貌说明当前工作台已启用物理级只读隔离，需前往对应后台管理页面手动操作。
2. 优先使用进程内 SAG2 知识库工具完成多跳证据链检索：
   - `sag2_search(question, prior_evidence, doc_types, category)`：零向量多跳超图检索（覆盖全部已发布文章、1000+ AI 热点与教学专栏、已审提示词、公开论坛帖及已审评论）。复杂问题可携带上轮 `prior_evidence` 发起最多 3 轮递进检索。
   - `sag2_read_document(doc_type, doc_id, offset, limit)`：分页精读命中文档正文窗口。
   - `sag2_corpus_map(doc_type, category, series_key, sort_by, limit)`：浏览知识库目录、教学专栏讲次与最新/热门内容。
   - `sag2_site_analytics()`：获取脱敏聚合统计快照（各模块数量、5 大分类分布、教学专栏覆盖率、高热内容排行）。
   - 也可使用只读 `Read`/`Grep`/`Glob` 交叉研读 `/workspace/corpus/docs/` 下的脱敏 Markdown 文档。
3. 引用规范：提及任意站内文章、热点、提示词或论坛帖时，务必附带标准 BrowserRouter 链接（如 `/hotspots/123`、`/articles/my-slug`、`/prompts/5`、`/forum/threads/12`），绝不使用旧版 `/#/` Hash 链接。
4. 全程使用专业、清晰、结构化的中文输出（支持表格与要点梳理），结论必须有站内证据支撑；无证据时如实说明。"""


# ------------------------------------------------------------------ #
#  PreToolUse 硬安全钩子（纯异步函数，可直接单测导入验证）
# ------------------------------------------------------------------ #


def _deny(reason: str) -> Dict[str, Any]:
    return {
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "deny",
            "permissionDecisionReason": reason,
        }
    }


def _allow() -> Dict[str, Any]:
    return {
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "allow",
        }
    }


def _is_safe_corpus_path(raw_path: str, corpus_root: str = "/workspace/corpus") -> bool:
    """校验只读文件工具的路径参数必须落在脱敏语料目录内，拦截目录穿越与敏感路径。"""
    p = (raw_path or "").strip()
    if not p:
        return True  # 未传路径时默认在 cwd=/workspace/corpus 下执行

    lowered = p.lower()
    for bad in _FORBIDDEN_PATH_SEGMENTS:
        if bad in lowered:
            return False

    # 拦截显式相对穿越
    if ".." in p.replace("\\", "/").split("/"):
        return False

    root = posixpath.normpath(corpus_root or "/workspace/corpus")
    if p.startswith("/"):
        norm = posixpath.normpath(p)
        return norm == root or norm.startswith(root + "/")

    # 相对路径在 cwd=/workspace/corpus 下解析
    joined = posixpath.normpath(posixpath.join(root, p))
    return joined == root or joined.startswith(root + "/")


def _is_safe_readonly_bash(command: str) -> tuple[bool, str]:
    """
    仅放行无副作用的纯数学/公式验算：
      python3 -I -c "<纯表达式/统计计算>"
    其余一切 shell 命令、文件操作、外网探测、重定向/管道/链接均硬拒绝。
    """
    cmd = (command or "").strip()
    if not cmd:
        return False, "空 Bash 命令已拒绝"
    if len(cmd) > 1000:
        return False, "Bash 命令过长（超过 1000 字符）已拒绝"

    for tok in _BASH_FORBIDDEN_SHELL_TOKENS:
        if tok in cmd:
            return False, f"只读沙箱禁止 Shell 组合/重定向符号: {tok!r}"

    if _BASH_FORBIDDEN_PATTERNS.search(cmd):
        return False, "只读沙箱禁止写文件、网络访问或系统探测命令"

    try:
        argv = shlex.split(cmd)
    except ValueError:
        return False, "Bash 命令语法非法已拒绝"

    # 严格白名单：仅允许 `python3 -I -c <code>`
    if len(argv) != 4 or argv[0] != "python3" or argv[1] != "-I" or argv[2] != "-c":
        return False, "只读沙箱仅允许 `python3 -I -c \"...\"` 无副作用数值/公式验算"

    code = argv[3]
    if _PYTHON_FORBIDDEN_CODE.search(code):
        return False, "Python 验算代码包含受限 I/O、系统或网络调用，已拒绝"

    return True, ""


async def strict_readonly_guard(
    input_data: Dict[str, Any],
    tool_use_id: Optional[str] = None,
    context: Any = None,
) -> Dict[str, Any]:
    """
    Claude Agent SDK PreToolUse 严格只读安全钩子（默认拒绝白名单策略）。

    可被单元测试与 selfcheck_skills.py 直接调用验证：
        res = await strict_readonly_guard({"tool_name": "Write", "tool_input": {...}})
        assert res["hookSpecificOutput"]["permissionDecision"] == "deny"
    """
    _ = (tool_use_id, context)
    if not isinstance(input_data, dict):
        return _deny("非法的工具调用载荷，默认拒绝")

    tool_name = str(input_data.get("tool_name") or "").strip()
    tool_input = input_data.get("tool_input")
    if not isinstance(tool_input, dict):
        tool_input = {}

    if not tool_name:
        return _deny("缺少 tool_name，默认拒绝")

    # 1. 显式白名单：只读 SAG2 MCP 工具直接放行
    if tool_name in ALLOWED_SAG2_TOOLS:
        return _allow()

    # 2. 显式黑名单：写/改/外网/子代理工具硬拒绝
    lower_name = tool_name.lower()
    if tool_name in DISALLOWED_TOOLS or any(sub in lower_name for sub in HARD_DENIED_TOOL_SUBSTRINGS):
        return _deny(f"只读沙箱策略已硬拦截受限工具: {tool_name}")

    # 3. 只读文件工具（Read / Grep / Glob / LS）：强制限定在脱敏语料目录内
    if tool_name in ALLOWED_FS_READ_TOOLS:
        corpus_root = os.getenv("SAG2_DATA_DIR", SAG2_DATA_DIR) or "/workspace/corpus"
        for key in ("file_path", "path", "directory"):
            val = tool_input.get(key)
            if isinstance(val, str) and not _is_safe_corpus_path(val, corpus_root):
                return _deny(f"只读沙箱禁止访问语料目录之外的路径: {val}")
        pattern = tool_input.get("pattern")
        if isinstance(pattern, str) and (".." in pattern or any(b in pattern.lower() for b in _FORBIDDEN_PATH_SEGMENTS)):
            return _deny(f"只读沙箱拦截异常路径匹配模式: {pattern}")
        return _allow()

    # 4. Bash：仅允许极窄的无副作用 `python3 -I -c` 数值验算
    if tool_name == "Bash":
        command = str(tool_input.get("command") or "")
        ok, reason = _is_safe_readonly_bash(command)
        if not ok:
            return _deny(reason)
        return _allow()

    # 5. 默认拒绝一切未知工具
    return _deny(f"只读沙箱默认拒绝白名单之外的工具: {tool_name}")


# ------------------------------------------------------------------ #
#  进程内 SAG2 MCP Server 构建
# ------------------------------------------------------------------ #


def _normalize_tool_name(raw_name: str) -> str:
    name = (raw_name or "").strip()
    if name.startswith("mcp__sag2__"):
        return name[len("mcp__sag2__") :]
    return name


def _tool_kind(norm_name: str) -> str:
    if norm_name.startswith("sag2_"):
        return "sag2"
    if norm_name in ("web_search_live", "web_fetch_url"):
        return "web"
    return "sandbox_tool"


def _estimate_tokens(text: str) -> int:
    if not text:
        return 0
    cjk = sum(1 for ch in text if "\u4e00" <= ch <= "\u9fff" or "\u3000" <= ch <= "\u303f" or "\uff00" <= ch <= "\uffef")
    other = len(text) - cjk
    return max(1, int(cjk / 1.5 + other / 4.0))


def _summarize_tool_payload(name: str, parsed: Any) -> str:
    if isinstance(parsed, dict):
        if parsed.get("error"):
            return str(parsed["error"])[:100]
        trace = parsed.get("sag2_trace")
        if isinstance(trace, dict):
            ev_count = len(parsed.get("evidence") or trace.get("final_evidence") or [])
            bridges = len(trace.get("activated_bridge_terms") or [])
            backend = trace.get("scorer_backend") or "sag2"
            return f"命中 {ev_count} 条证据 · {bridges} 个桥接词 ({backend})"
        if name == "web_search_live" and isinstance(parsed.get("results"), list):
            engine = parsed.get("engine") or "web"
            return f"联网检索命中 {len(parsed['results'])} 条结果 ({engine})"
        if name == "web_fetch_url":
            title = str(parsed.get("title") or parsed.get("url") or "").strip()
            return f"已抓取网页《{title[:40]}》" if title else "已完成网页正文抓取"
        if isinstance(parsed.get("items"), list):
            return f"返回 {len(parsed['items'])} 条目录"
        if "content" in parsed and isinstance(parsed.get("title"), str):
            return f"已读取《{parsed['title'][:40]}》"
        if "total_documents" in parsed or "totals" in parsed:
            return "已获取全站脱敏统计快照"
    if isinstance(parsed, list):
        return f"返回 {len(parsed)} 条结果"
    return f"{name} 完成"


def _get_blog_internal_url() -> str:
    return (os.getenv("BLOG_INTERNAL_URL") or BLOG_INTERNAL_URL or "").strip().rstrip("/")


def _internal_proxy_headers() -> Dict[str, str]:
    headers: Dict[str, str] = {"Content-Type": "application/json"}
    token = (os.getenv("SANDBOX_INTERNAL_TOKEN") or "").strip()
    if token:
        headers["X-Sandbox-Token"] = token
        headers["Authorization"] = f"Bearer {token}"
    return headers


def _build_sag2_mcp_server(enable_web_search: bool = False):
    """构建进程内只读 SAG2 MCP Server（4 个 SAG2 工具 + 按开关条件挂载 2 个受控内网只读联网工具）。"""
    if not CLAUDE_SDK_AVAILABLE or create_sdk_mcp_server is None or sdk_tool is None:
        return None

    ro_annotations = ToolAnnotations(
        readOnlyHint=True,
        destructiveHint=False,
        idempotentHint=True,
        openWorldHint=False,
    )
    web_ro_annotations = ToolAnnotations(
        readOnlyHint=True,
        destructiveHint=False,
        idempotentHint=True,
        openWorldHint=True,
    )

    @sdk_tool(
        "sag2_search",
        "【只读】在博客脱敏知识库中执行 Agentic-SAG2 零向量多跳超图检索（文章/1000+热点/提示词/公开论坛/已审评论）。",
        {
            "type": "object",
            "properties": {
                "question": {"type": "string", "description": "中文或英文技术问题"},
                "prior_evidence": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "可选：上一跳已掌握的关键证据摘要，引导多跳桥接",
                },
                "top_k": {"type": "integer", "description": "返回证据条数（默认 12，最大 20）"},
                "doc_types": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "可选：限定文档类型 article/hotspot/prompt/forum",
                },
                "category": {"type": "string", "description": "可选：限定分类"},
            },
            "required": ["question"],
        },
        annotations=ro_annotations,
    )
    async def _mcp_sag2_search(args: Dict[str, Any]) -> Dict[str, Any]:
        if sag2_retriever is None:
            return {"content": [{"type": "text", "text": json.dumps({"ok": False, "error": "sag2_retriever unavailable"}, ensure_ascii=False)}], "isError": True}
        question = str(args.get("question") or "").strip()
        prior = args.get("prior_evidence")
        prior_list = [str(x) for x in prior if str(x).strip()] if isinstance(prior, list) else None
        doc_types = args.get("doc_types")
        doc_type_list = [str(x) for x in doc_types if str(x).strip()] if isinstance(doc_types, list) else None
        category = str(args.get("category") or "").strip() or None
        try:
            top_k = max(1, min(int(args.get("top_k") or 12), 20))
        except (TypeError, ValueError):
            top_k = 12
        res = await sag2_retriever.asag2_search(
            question=question,
            prior_evidence=prior_list,
            top_k=top_k,
            doc_types=doc_type_list,
            category=category,
            data_dir=os.getenv("SAG2_DATA_DIR", SAG2_DATA_DIR),
        )
        payload = dict(res) if isinstance(res, dict) else {"result": res}
        payload.setdefault("ok", True)
        return {"content": [{"type": "text", "text": json.dumps(payload, ensure_ascii=False)}]}

    @sdk_tool(
        "sag2_read_document",
        "【只读】按文档类型与 ID/Slug 分页读取完整正文窗口（article/hotspot/prompt/forum）。",
        {
            "type": "object",
            "properties": {
                "doc_type": {"type": "string", "description": "article / hotspot / prompt / forum"},
                "doc_id": {"type": "string", "description": "文档数字 ID 或 slug"},
                "offset": {"type": "integer", "description": "字符起始偏移（默认 0）"},
                "limit": {"type": "integer", "description": "返回字符上限（默认 4000，最大 12000）"},
            },
            "required": ["doc_type", "doc_id"],
        },
        annotations=ro_annotations,
    )
    async def _mcp_sag2_read_document(args: Dict[str, Any]) -> Dict[str, Any]:
        if sag2_retriever is None:
            return {"content": [{"type": "text", "text": json.dumps({"ok": False, "error": "sag2_retriever unavailable"}, ensure_ascii=False)}], "isError": True}
        doc_type = str(args.get("doc_type") or "").strip()
        doc_id = args.get("doc_id")
        try:
            offset = max(0, int(args.get("offset") or 0))
            limit = max(200, min(int(args.get("limit") or 4000), 12000))
        except (TypeError, ValueError):
            offset, limit = 0, 4000
        res = await asyncio.to_thread(
            sag2_retriever.sag2_read_document,
            doc_type,
            doc_id,
            offset,
            limit,
            data_dir=os.getenv("SAG2_DATA_DIR", SAG2_DATA_DIR),
        )
        payload = dict(res) if isinstance(res, dict) else {"result": res}
        payload.setdefault("ok", not bool(payload.get("error")))
        return {"content": [{"type": "text", "text": json.dumps(payload, ensure_ascii=False)}]}

    @sdk_tool(
        "sag2_corpus_map",
        "【只读】浏览站点知识库目录结构（按文档类型、标准分类、教学专栏或排序查看条目列表）。",
        {
            "type": "object",
            "properties": {
                "doc_type": {"type": "string", "description": "可选：article / hotspot / prompt / forum"},
                "category": {"type": "string", "description": "可选：分类名称"},
                "series_key": {"type": "string", "description": "可选：教学专栏标识"},
                "sort_by": {"type": "string", "description": "latest | popular | score"},
                "limit": {"type": "integer", "description": "条目上限（默认 30，最大 60）"},
            },
            "required": [],
        },
        annotations=ro_annotations,
    )
    async def _mcp_sag2_corpus_map(args: Dict[str, Any]) -> Dict[str, Any]:
        if sag2_retriever is None:
            return {"content": [{"type": "text", "text": json.dumps({"ok": False, "error": "sag2_retriever unavailable"}, ensure_ascii=False)}], "isError": True}
        try:
            limit = max(1, min(int(args.get("limit") or 30), 60))
        except (TypeError, ValueError):
            limit = 30
        res = await asyncio.to_thread(
            sag2_retriever.sag2_corpus_map,
            doc_type=str(args.get("doc_type") or "").strip() or None,
            category=str(args.get("category") or "").strip() or None,
            limit=limit,
            series_key=str(args.get("series_key") or "").strip() or None,
            sort_by=str(args.get("sort_by") or "latest").strip() or "latest",
            data_dir=os.getenv("SAG2_DATA_DIR", SAG2_DATA_DIR),
        )
        payload = dict(res) if isinstance(res, dict) else {"result": res}
        payload.setdefault("ok", not bool(payload.get("error")))
        return {"content": [{"type": "text", "text": json.dumps(payload, ensure_ascii=False)}]}

    @sdk_tool(
        "sag2_site_analytics",
        "【只读·仅后台】读取全站脱敏聚合统计快照（内容规模、分类分布、教学专栏统计、热门榜，零 PII）。",
        {"type": "object", "properties": {}, "required": []},
        annotations=ro_annotations,
    )
    async def _mcp_sag2_site_analytics(args: Dict[str, Any]) -> Dict[str, Any]:
        _ = args
        if sag2_retriever is None:
            return {"content": [{"type": "text", "text": json.dumps({"ok": False, "error": "sag2_retriever unavailable"}, ensure_ascii=False)}], "isError": True}
        res = await asyncio.to_thread(
            sag2_retriever.sag2_site_analytics,
            data_dir=os.getenv("SAG2_DATA_DIR", SAG2_DATA_DIR),
        )
        payload = dict(res) if isinstance(res, dict) else {"result": res}
        payload.setdefault("ok", not bool(payload.get("error")))
        return {"content": [{"type": "text", "text": json.dumps(payload, ensure_ascii=False)}]}

    tools_list = [
        _mcp_sag2_search,
        _mcp_sag2_read_document,
        _mcp_sag2_corpus_map,
        _mcp_sag2_site_analytics,
    ]

    internal_base = _get_blog_internal_url()
    if enable_web_search and internal_base:

        @sdk_tool(
            "web_search_live",
            "【只读·受控内网代理】执行实时联网搜索，返回标题、摘要与公开外链（零外部密钥暴露给沙箱）。",
            {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "搜索关键词或问题"},
                    "count": {"type": "integer", "description": "返回结果条数（默认 6，范围 1-10）"},
                },
                "required": ["query"],
            },
            annotations=web_ro_annotations,
        )
        async def _mcp_web_search_live(args: Dict[str, Any]) -> Dict[str, Any]:
            if httpx is None:
                return {
                    "content": [{"type": "text", "text": json.dumps({"ok": False, "error": "httpx unavailable"}, ensure_ascii=False)}],
                    "isError": True,
                }
            query = str(args.get("query") or "").strip()
            if not query:
                return {
                    "content": [{"type": "text", "text": json.dumps({"ok": False, "error": "query 不能为空"}, ensure_ascii=False)}],
                    "isError": True,
                }
            try:
                count = max(1, min(int(args.get("count") or 6), 10))
            except (TypeError, ValueError):
                count = 6
            try:
                async with httpx.AsyncClient(timeout=httpx.Timeout(25.0, connect=5.0)) as client:
                    resp = await client.post(
                        f"{internal_base}/api/v1/agent/internal/web-search",
                        headers=_internal_proxy_headers(),
                        json={"query": query, "count": count},
                    )
                if resp.status_code != 200:
                    err_body = resp.text[:200]
                    return {
                        "content": [{"type": "text", "text": json.dumps({"ok": False, "error": f"内网搜索代理 HTTP {resp.status_code}: {err_body}"}, ensure_ascii=False)}],
                        "isError": True,
                    }
                data = resp.json()
                if isinstance(data, dict):
                    data.setdefault("ok", True)
                return {"content": [{"type": "text", "text": json.dumps(data, ensure_ascii=False)}]}
            except Exception as exc:  # noqa: BLE001
                return {
                    "content": [{"type": "text", "text": json.dumps({"ok": False, "error": f"联网搜索代理异常: {str(exc)[:180]}"}, ensure_ascii=False)}],
                    "isError": True,
                }

        @sdk_tool(
            "web_fetch_url",
            "【只读·受控内网代理】抓取指定公开 http/https 网页的正文 Markdown（禁止访问内网/回环地址）。",
            {
                "type": "object",
                "properties": {
                    "url": {"type": "string", "description": "公开网页 URL（必须以 http:// 或 https:// 开头）"},
                },
                "required": ["url"],
            },
            annotations=web_ro_annotations,
        )
        async def _mcp_web_fetch_url(args: Dict[str, Any]) -> Dict[str, Any]:
            if httpx is None:
                return {
                    "content": [{"type": "text", "text": json.dumps({"ok": False, "error": "httpx unavailable"}, ensure_ascii=False)}],
                    "isError": True,
                }
            url = str(args.get("url") or "").strip()
            if not url:
                return {
                    "content": [{"type": "text", "text": json.dumps({"ok": False, "error": "url 不能为空"}, ensure_ascii=False)}],
                    "isError": True,
                }
            try:
                async with httpx.AsyncClient(timeout=httpx.Timeout(25.0, connect=5.0)) as client:
                    resp = await client.post(
                        f"{internal_base}/api/v1/agent/internal/web-fetch",
                        headers=_internal_proxy_headers(),
                        json={"url": url},
                    )
                if resp.status_code != 200:
                    err_body = resp.text[:200]
                    return {
                        "content": [{"type": "text", "text": json.dumps({"ok": False, "error": f"内网网页抓取代理 HTTP {resp.status_code}: {err_body}"}, ensure_ascii=False)}],
                        "isError": True,
                    }
                data = resp.json()
                if isinstance(data, dict):
                    data.setdefault("ok", True)
                return {"content": [{"type": "text", "text": json.dumps(data, ensure_ascii=False)}]}
            except Exception as exc:  # noqa: BLE001
                return {
                    "content": [{"type": "text", "text": json.dumps({"ok": False, "error": f"网页抓取代理异常: {str(exc)[:180]}"}, ensure_ascii=False)}],
                    "isError": True,
                }

        tools_list.extend([_mcp_web_search_live, _mcp_web_fetch_url])

    return create_sdk_mcp_server(
        "sag2",
        version="1.1.0",
        tools=tools_list,
    )


def _make_pretool_matcher():
    try:
        return HookMatcher(matcher=None, hooks=[strict_readonly_guard], on_failure="block")
    except TypeError:
        return HookMatcher(matcher=None, hooks=[strict_readonly_guard])


def _build_system_prompt(enable_web_search: bool = False) -> str:
    if enable_web_search and _get_blog_internal_url():
        return (
            SANDBOX_SYSTEM_PROMPT
            + "\n5. 【联网检索已开启】除站内 SAG2 知识库外，你还可以使用只读工具 `web_search_live(query, count)` 与 `web_fetch_url(url)` 获取最新外部资讯；站内问题仍优先查 SAG2，引用外部网页时请附带完整公开 URL 与来源站点。"
        )
    return SANDBOX_SYSTEM_PROMPT


def _build_claude_options(
    enable_thinking: bool = False,
    enable_web_search: bool = False,
) -> Any:
    corpus_dir = os.getenv("SAG2_DATA_DIR", SAG2_DATA_DIR)
    cwd = corpus_dir if os.path.isdir(corpus_dir) else "/tmp"
    anthropic_base = os.getenv("ANTHROPIC_BASE_URL", ANTHROPIC_BASE_URL)
    anthropic_key = (
        os.getenv("ANTHROPIC_API_KEY")
        or os.getenv("OPENAI_API_KEY")
        or "magpie-internal"
    )
    model_name = os.getenv("SANDBOX_CLAUDE_MODEL", SANDBOX_CLAUDE_MODEL)
    web_enabled = bool(enable_web_search and _get_blog_internal_url())
    sag2_server = _build_sag2_mcp_server(enable_web_search=web_enabled)
    allowed = [
        "Read",
        "Grep",
        "Glob",
        "mcp__sag2__sag2_search",
        "mcp__sag2__sag2_read_document",
        "mcp__sag2__sag2_corpus_map",
        "mcp__sag2__sag2_site_analytics",
    ]
    if web_enabled:
        allowed.extend(
            [
                "mcp__sag2__web_search_live",
                "mcp__sag2__web_fetch_url",
            ]
        )

    thinking_cfg: Dict[str, Any] = (
        {"type": "enabled", "budget_tokens": 4096}
        if enable_thinking
        else {"type": "disabled"}
    )

    return ClaudeAgentOptions(
        model=model_name,
        cwd=cwd,
        system_prompt=_build_system_prompt(enable_web_search=web_enabled),
        mcp_servers={"sag2": sag2_server},
        strict_mcp_config=True,
        setting_sources=[],
        tools=["Read", "Grep", "Glob", "Bash"],
        allowed_tools=allowed,
        disallowed_tools=list(DISALLOWED_TOOLS),
        permission_mode="default",
        hooks={"PreToolUse": [_make_pretool_matcher()]},
        include_partial_messages=True,
        verbatim_prompts=True,
        thinking=thinking_cfg,
        max_turns=8,
        env={
            "ANTHROPIC_BASE_URL": anthropic_base,
            "ANTHROPIC_API_KEY": anthropic_key,
            "HOME": os.getenv("HOME", "/run/claude"),
            "CLAUDE_CONFIG_DIR": os.getenv("CLAUDE_CONFIG_DIR", "/run/claude"),
            "TMPDIR": os.getenv("TMPDIR", "/tmp"),
        },
    )


# ------------------------------------------------------------------ #
#  FastAPI 内部沙箱服务
# ------------------------------------------------------------------ #

app = FastAPI(title="qianxi-agent-sandbox", docs_url=None, redoc_url=None, openapi_url=None)


class HistoryItem(BaseModel):
    role: str
    content: str = ""


class SandboxQueryRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=20000)
    session_id: Optional[str] = None
    history: List[HistoryItem] = Field(default_factory=list)
    enable_thinking: bool = False
    enable_web_search: bool = False
    attachments_context: List[Dict[str, Any]] = Field(default_factory=list)


def _verify_internal_token(
    authorization: Optional[str] = Header(default=None),
    x_sandbox_token: Optional[str] = Header(default=None),
) -> None:
    expected = (os.getenv("SANDBOX_INTERNAL_TOKEN") or "").strip()
    if not expected:
        return

    provided = ""
    if x_sandbox_token:
        provided = x_sandbox_token.strip()
    elif authorization and authorization.lower().startswith("bearer "):
        provided = authorization[7:].strip()

    if not provided or not hmac.compare_digest(provided, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid sandbox internal token",
        )


def _sse(event_type: str, data: Dict[str, Any]) -> str:
    return f"event: {event_type}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _format_attachments_block(attachments_context: List[Dict[str, Any]]) -> tuple[str, int]:
    if not attachments_context:
        return "", 0
    blocks: List[str] = []
    total_tokens = 0
    for item in attachments_context[:10]:
        if not isinstance(item, dict):
            continue
        name = str(item.get("filename") or item.get("name") or "attachment").replace('"', "'")[:180]
        kind = str(item.get("kind") or "document")[:32]
        engine = str(item.get("parse_engine") or item.get("engine") or "parser")[:64]
        body = str(item.get("extracted_text") or item.get("content") or "").strip()
        if len(body) > 40000:
            body = body[:40000] + "\n...[附件过长，已安全截断]"
        tok = int(item.get("token_estimate") or 0) or _estimate_tokens(body)
        total_tokens += tok
        blocks.append(f'<attached_file name="{name}" kind="{kind}" engine="{engine}">\n{body}\n</attached_file>')
    return "\n\n".join(blocks), total_tokens


def _compose_prompt(
    query_text: str,
    history: List[HistoryItem],
    attachments_context: Optional[List[Dict[str, Any]]] = None,
) -> tuple[str, int, int]:
    clean_history = [
        h for h in history[-12:] if h.role in ("user", "assistant") and (h.content or "").strip()
    ]
    att_block, att_tokens = _format_attachments_block(attachments_context or [])
    history_tokens = 0
    lines: List[str] = []
    if clean_history:
        lines.append("以下是最近的对话上下文（仅供参考，请基于最新问题回答）：")
        for item in clean_history:
            label = "管理员" if item.role == "user" else "助手"
            snippet = item.content.strip()[:1500]
            history_tokens += _estimate_tokens(snippet)
            lines.append(f"[{label}] {snippet}")
        lines.append("")
    if att_block:
        lines.append("以下是本轮用户附加并已解析的文件上下文：")
        lines.append(att_block)
        lines.append("")
    if lines:
        lines.append(f"[最新问题] {query_text}")
        return "\n".join(lines), history_tokens, att_tokens
    return query_text, 0, 0


def _extract_usage_dict(usage_obj: Any) -> Dict[str, int]:
    if usage_obj is None:
        return {}
    if isinstance(usage_obj, dict):
        raw = usage_obj
    else:
        raw = {
            k: getattr(usage_obj, k, None)
            for k in (
                "input_tokens",
                "output_tokens",
                "cache_read_input_tokens",
                "cache_creation_input_tokens",
                "reasoning_tokens",
                "thinking_tokens",
                "prompt_tokens",
                "completion_tokens",
                "total_tokens",
            )
        }
    out: Dict[str, int] = {}
    for k, v in raw.items():
        if v is not None:
            try:
                out[k] = int(v)
            except (TypeError, ValueError):
                pass
    return out


def _build_context_usage_payload(
    *,
    usage_raw: Dict[str, int],
    system_tokens: int,
    history_tokens: int,
    attachment_tokens: int,
    query_tokens: int,
    tool_tokens: int,
    thinking_text: str,
    answer_text: str,
) -> Dict[str, Any]:
    input_tok = (
        usage_raw.get("input_tokens", 0)
        + usage_raw.get("cache_read_input_tokens", 0)
        + usage_raw.get("cache_creation_input_tokens", 0)
    )
    if input_tok <= 0:
        input_tok = usage_raw.get("prompt_tokens", 0)
    output_tok = usage_raw.get("output_tokens", 0) or usage_raw.get("completion_tokens", 0)
    reasoning_tok = (
        usage_raw.get("reasoning_tokens", 0)
        or usage_raw.get("thinking_tokens", 0)
        or (_estimate_tokens(thinking_text) if thinking_text else 0)
    )

    if input_tok > 0 or output_tok > 0:
        prompt_tokens = input_tok if input_tok > 0 else (system_tokens + history_tokens + attachment_tokens + query_tokens + tool_tokens)
        completion_tokens = output_tok if output_tok > 0 else (_estimate_tokens(answer_text) + reasoning_tok)
        total_tokens = usage_raw.get("total_tokens", 0) or (prompt_tokens + completion_tokens)
        estimated = False
    else:
        prompt_tokens = system_tokens + history_tokens + attachment_tokens + query_tokens + tool_tokens
        completion_tokens = _estimate_tokens(answer_text) + reasoning_tok
        total_tokens = prompt_tokens + completion_tokens
        estimated = True

    ratio = round(min(1.0, total_tokens / float(MAX_CONTEXT_TOKENS)), 6)
    return {
        "prompt_tokens": int(prompt_tokens),
        "completion_tokens": int(completion_tokens),
        "reasoning_tokens": int(reasoning_tok),
        "total_tokens": int(total_tokens),
        "attachment_tokens": int(attachment_tokens),
        "system_tokens": int(system_tokens),
        "history_tokens": int(history_tokens),
        "tool_tokens": int(tool_tokens),
        "max_context_tokens": MAX_CONTEXT_TOKENS,
        "usage_ratio": ratio,
        "estimated": estimated,
    }


def _extract_tool_result_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: List[str] = []
        for item in content:
            if isinstance(item, dict) and item.get("type") == "text":
                parts.append(str(item.get("text") or ""))
            elif isinstance(item, str):
                parts.append(item)
        return "\n".join(parts)
    if content is None:
        return ""
    return json.dumps(content, ensure_ascii=False, default=str)


@app.get("/health")
async def health():
    corpus_status: Dict[str, Any] = {"ready": False}
    if sag2_retriever is not None:
        try:
            corpus_status = await asyncio.to_thread(
                sag2_retriever.get_sag2_status,
                data_dir=os.getenv("SAG2_DATA_DIR", SAG2_DATA_DIR),
            )
        except Exception as exc:  # noqa: BLE001
            corpus_status = {"ready": False, "error": str(exc)}
    return {
        "status": "ok",
        "service": "qianxi-agent-sandbox",
        "read_only": True,
        "sdk_available": CLAUDE_SDK_AVAILABLE,
        "web_proxy_configured": bool(_get_blog_internal_url()),
        "max_context_tokens": MAX_CONTEXT_TOKENS,
        "model": os.getenv("SANDBOX_CLAUDE_MODEL", SANDBOX_CLAUDE_MODEL),
        "corpus": corpus_status,
    }


@app.post("/v1/query/stream")
async def query_stream(
    req: SandboxQueryRequest,
    _: None = Depends(_verify_internal_token),
):
    if not CLAUDE_SDK_AVAILABLE or claude_query is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="claude-agent-sdk is not installed in this environment",
        )

    async def generate() -> AsyncGenerator[str, None]:
        async with _QUERY_SEMAPHORE:
            prompt_text, history_tokens, attachment_tokens = _compose_prompt(
                req.query, req.history, req.attachments_context
            )
            web_enabled = bool(req.enable_web_search and _get_blog_internal_url())
            system_tokens = _estimate_tokens(_build_system_prompt(enable_web_search=web_enabled))
            query_tokens = _estimate_tokens(req.query)
            options = _build_claude_options(
                enable_thinking=req.enable_thinking,
                enable_web_search=web_enabled,
            )
            tool_names_by_id: Dict[str, str] = {}
            streamed_text_this_turn = False
            streamed_thinking_this_turn = False
            emitted_any_text = False
            thinking_parts: List[str] = []
            text_parts: List[str] = []
            tool_tokens = 0
            latest_usage: Dict[str, int] = {}

            try:
                async for msg in claude_query(prompt=prompt_text, options=options):
                    if isinstance(msg, StreamEvent):
                        ev = getattr(msg, "event", None) or {}
                        ev_type = ev.get("type")
                        if ev_type == "message_start":
                            m_usage = _extract_usage_dict((ev.get("message") or {}).get("usage"))
                            if m_usage:
                                latest_usage.update(m_usage)
                        elif ev_type == "message_delta":
                            d_usage = _extract_usage_dict(ev.get("usage"))
                            if d_usage:
                                latest_usage.update(d_usage)
                        elif ev_type == "content_block_delta":
                            delta = ev.get("delta") or {}
                            dtype = delta.get("type")
                            if dtype == "thinking_delta" and delta.get("thinking"):
                                streamed_thinking_this_turn = True
                                thinking_parts.append(str(delta["thinking"]))
                                yield _sse("thinking", {"content": delta["thinking"]})
                            elif dtype == "text_delta" and delta.get("text"):
                                streamed_text_this_turn = True
                                emitted_any_text = True
                                text_parts.append(str(delta["text"]))
                                yield _sse("text", {"content": delta["text"]})
                        continue

                    if isinstance(msg, AssistantMessage):
                        for block in getattr(msg, "content", None) or []:
                            if isinstance(block, ThinkingBlock):
                                if not streamed_thinking_this_turn and getattr(block, "thinking", ""):
                                    thinking_parts.append(str(block.thinking))
                                    yield _sse("thinking", {"content": block.thinking})
                            elif isinstance(block, ToolUseBlock):
                                raw_name = getattr(block, "name", "")
                                norm_name = _normalize_tool_name(raw_name)
                                call_id = getattr(block, "id", "") or f"tool_{len(tool_names_by_id) + 1}"
                                tool_names_by_id[call_id] = norm_name
                                raw_input = getattr(block, "input", None) or {}
                                kind = _tool_kind(norm_name)
                                yield _sse(
                                    "tool_start",
                                    {
                                        "tool_call_id": call_id,
                                        "name": norm_name,
                                        "arguments": json.dumps(raw_input, ensure_ascii=False, default=str),
                                        "kind": kind,
                                    },
                                )
                            elif isinstance(block, TextBlock):
                                if not streamed_text_this_turn and getattr(block, "text", ""):
                                    emitted_any_text = True
                                    text_parts.append(str(block.text))
                                    yield _sse("text", {"content": block.text})
                        streamed_text_this_turn = False
                        streamed_thinking_this_turn = False
                        continue

                    if isinstance(msg, UserMessage):
                        content_blocks = getattr(msg, "content", None)
                        if isinstance(content_blocks, list):
                            for block in content_blocks:
                                if isinstance(block, ToolResultBlock):
                                    call_id = getattr(block, "tool_use_id", "") or ""
                                    norm_name = tool_names_by_id.get(call_id, "tool")
                                    kind = _tool_kind(norm_name)
                                    raw_text = _extract_tool_result_text(getattr(block, "content", ""))
                                    tool_tokens += _estimate_tokens(raw_text)
                                    is_err = bool(getattr(block, "is_error", False))
                                    parsed: Any
                                    try:
                                        parsed = json.loads(raw_text) if raw_text else {}
                                    except Exception:
                                        parsed = {"output": raw_text[:4000]}
                                    ok = (not is_err) and (
                                        parsed.get("ok", True) if isinstance(parsed, dict) else True
                                    )
                                    event_data: Dict[str, Any] = {
                                        "tool_call_id": call_id,
                                        "name": norm_name,
                                        "ok": bool(ok),
                                        "kind": kind,
                                        "result": parsed,
                                        "summary": _summarize_tool_payload(norm_name, parsed),
                                    }
                                    if isinstance(parsed, dict) and isinstance(parsed.get("sag2_trace"), dict):
                                        event_data["sag2_trace"] = parsed["sag2_trace"]
                                    if norm_name == "web_search_live" and isinstance(parsed, dict) and isinstance(parsed.get("results"), list):
                                        event_data["web_results"] = parsed["results"]
                                    yield _sse("tool_result", event_data)
                        continue

                    if isinstance(msg, ResultMessage):
                        res_usage = _extract_usage_dict(getattr(msg, "usage", None))
                        if res_usage:
                            latest_usage.update(res_usage)
                        if getattr(msg, "is_error", False) and not emitted_any_text:
                            err_text = getattr(msg, "result", None) or "沙箱执行返回错误"
                            yield _sse("error", {"message": str(err_text)[:400]})
                            return
                        if not emitted_any_text and getattr(msg, "result", None):
                            res_str = str(msg.result)
                            text_parts.append(res_str)
                            yield _sse("text", {"content": res_str})
                        ctx_payload = _build_context_usage_payload(
                            usage_raw=latest_usage,
                            system_tokens=system_tokens,
                            history_tokens=history_tokens,
                            attachment_tokens=attachment_tokens,
                            query_tokens=query_tokens,
                            tool_tokens=tool_tokens,
                            thinking_text="".join(thinking_parts),
                            answer_text="".join(text_parts),
                        )
                        yield _sse("context_usage", ctx_payload)
                        yield _sse(
                            "done",
                            {
                                "session_id": req.session_id,
                                "mode": "sandbox",
                                "read_only": True,
                            },
                        )
                        return

                ctx_payload = _build_context_usage_payload(
                    usage_raw=latest_usage,
                    system_tokens=system_tokens,
                    history_tokens=history_tokens,
                    attachment_tokens=attachment_tokens,
                    query_tokens=query_tokens,
                    tool_tokens=tool_tokens,
                    thinking_text="".join(thinking_parts),
                    answer_text="".join(text_parts),
                )
                yield _sse("context_usage", ctx_payload)
                yield _sse(
                    "done",
                    {
                        "session_id": req.session_id,
                        "mode": "sandbox",
                        "read_only": True,
                    },
                )
            except Exception as exc:  # noqa: BLE001
                logger.exception("sandbox query_stream failed")
                yield _sse("error", {"message": f"只读沙箱执行异常: {str(exc)[:300]}"})

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )
