"""
只读 Agentic-SAG2 工具注册中心（100% 零写库安全红线）

历史全部写/改/删业务技能、execute_sql 与 call_api 已永久移除。
本注册中心仅暴露 4 个严格只读的 SAG2 知识库查询工具：
  - sag2_search:          零向量多跳超图检索（BM25 + jev-1.13-free/Output-Rank + 桥接词激活）
  - sag2_read_document:   只读分页读取脱敏语料全文窗口（文章 / 热点 / 提示词 / 公开论坛）
  - sag2_corpus_map:      浏览站点知识地图（分类、教学专栏、标签与最新条目）
  - sag2_site_analytics:  读取脱敏聚合统计快照（仅管理后台可见，零 PII）
"""

from __future__ import annotations

import asyncio
from typing import Any, Dict, FrozenSet, List, Tuple

READONLY_TOOL_NAMES: FrozenSet[str] = frozenset(
    {
        "sag2_search",
        "sag2_read_document",
        "sag2_corpus_map",
        "sag2_site_analytics",
    }
)

# 兼容旧引用：全站可调用技能集合与只读白名单完全等价
ALL_SKILL_NAMES: FrozenSet[str] = READONLY_TOOL_NAMES

_SAG2_TOOL_SCHEMAS: List[Dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "sag2_search",
            "description": (
                "【只读】在博客脱敏知识库中执行 Agentic-SAG2 零向量多跳超图检索"
                "（覆盖全部已发布文章、1000+ AI 热点与教学专栏、已审提示词、公开论坛帖及已审评论）。"
                "复杂问题可结合 prior_evidence 多次调用以完成跨篇证据链拼接。"
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "question": {
                        "type": "string",
                        "description": "要检索的中文或英文技术问题 / 查询语句",
                    },
                    "prior_evidence": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "可选：上一跳已掌握的关键证据摘要列表，用于引导多跳决策打分",
                    },
                    "top_k": {
                        "type": "integer",
                        "description": "返回证据块数量（默认 12，范围 1-20）",
                    },
                    "doc_types": {
                        "type": "array",
                        "items": {
                            "type": "string",
                            "enum": ["article", "hotspot", "prompt", "forum"],
                        },
                        "description": "可选：限定检索文档类型（不传则搜全站）",
                    },
                    "category": {
                        "type": "string",
                        "description": "可选：按标准分类筛选（如 AI模型 / AI基础设施 / AI应用 / AI安全 / AI产品）",
                    },
                },
                "required": ["question"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "sag2_read_document",
            "description": (
                "【只读】按文档类型与 ID/Slug 分页读取脱敏知识库中的完整正文窗口。"
                "在 sag2_search 命中目标后用于深入精读细节、公式、代码或表格。"
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "doc_type": {
                        "type": "string",
                        "enum": ["article", "hotspot", "prompt", "forum"],
                        "description": "文档类型：article / hotspot / prompt / forum",
                    },
                    "doc_id": {
                        "type": "string",
                        "description": "文档数字 ID 或文章 slug",
                    },
                    "offset": {
                        "type": "integer",
                        "description": "正文起始字符偏移（默认 0）",
                    },
                    "limit": {
                        "type": "integer",
                        "description": "读取字符长度上限（默认 4000，最大 12000）",
                    },
                },
                "required": ["doc_type", "doc_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "sag2_corpus_map",
            "description": (
                "【只读】浏览博客知识库全景结构：按文档类型、标准分类、教学专栏（series_key）"
                "或排序方式查看条目分布与最新/热门文章列表，适合专题盘点与教学查漏。"
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "doc_type": {
                        "type": "string",
                        "enum": ["article", "hotspot", "prompt", "forum"],
                        "description": "可选：限定文档类型",
                    },
                    "category": {
                        "type": "string",
                        "description": "可选：限定分类名称",
                    },
                    "series_key": {
                        "type": "string",
                        "description": "可选：限定教学路径/专栏标识",
                    },
                    "sort_by": {
                        "type": "string",
                        "enum": ["latest", "popular", "score"],
                        "description": "排序方式：latest（默认）| popular | score",
                    },
                    "limit": {
                        "type": "integer",
                        "description": "返回条目上限（默认 30，最大 60）",
                    },
                },
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "sag2_site_analytics",
            "description": (
                "【只读·仅后台】读取脱敏后的全站内容与热度聚合统计快照（文章/热点/提示词/论坛总量、"
                "5 大分类分布、教学专栏讲数、高热内容 Top 榜等，不含任何用户隐私或凭据）。"
            ),
            "parameters": {
                "type": "object",
                "properties": {},
                "required": [],
            },
        },
    },
]


def build_all_tools(role: str = "admin") -> List[Dict[str, Any]]:
    """
    返回严格只读的 SAG2 OpenAI function-calling 工具列表。
    无论 admin 还是 super_admin 均严格零写库、零 SQL、零任意 HTTP 调用。
    """
    _ = role
    return [dict(item) for item in _SAG2_TOOL_SCHEMAS]


def _coerce_int(value: Any, default: int, minimum: int, maximum: int) -> int:
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return default
    return max(minimum, min(parsed, maximum))


async def dispatch(
    name: str,
    args: Dict[str, Any],
    token: str = "",
    db: Any = None,
    role: str = "admin",
) -> Tuple[Dict[str, Any], str]:
    """
    只读分派器：仅允许执行 READONLY_TOOL_NAMES 白名单中的 SAG2 工具。
    任何写操作、execute_sql、call_api 或未知工具名均直接拦截拒绝。
    """
    _ = (token, db, role)
    normalized = (name or "").strip()
    if normalized.startswith("mcp__sag2__"):
        normalized = normalized[len("mcp__sag2__") :]

    if normalized not in READONLY_TOOL_NAMES:
        return (
            {
                "ok": False,
                "error": f"只读安全策略已拒绝未授权或写入类工具: {name}",
                "read_only_enforced": True,
            },
            "tool",
        )

    safe_args = args if isinstance(args, dict) else {}

    try:
        from app.services.sag2 import sag2_retriever
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "error": f"SAG2 检索引擎加载失败: {exc}"}, "sag2"

    try:
        if normalized == "sag2_search":
            question = str(safe_args.get("question") or "").strip()
            if not question:
                return {"ok": False, "error": "sag2_search 缺少必填参数 question"}, "sag2"
            prior_raw = safe_args.get("prior_evidence")
            prior_evidence: List[str] | None = None
            if isinstance(prior_raw, list):
                prior_evidence = [str(x).strip() for x in prior_raw if str(x).strip()]
            elif isinstance(prior_raw, str) and prior_raw.strip():
                prior_evidence = [prior_raw.strip()]

            doc_types_raw = safe_args.get("doc_types")
            doc_types: List[str] | None = None
            if isinstance(doc_types_raw, list):
                doc_types = [str(x).strip() for x in doc_types_raw if str(x).strip()]

            category = str(safe_args.get("category") or "").strip() or None
            top_k = _coerce_int(safe_args.get("top_k"), 12, 1, 20)

            res = await sag2_retriever.asag2_search(
                question=question,
                prior_evidence=prior_evidence,
                top_k=top_k,
                doc_types=doc_types,
                category=category,
            )
            payload = dict(res) if isinstance(res, dict) else {"result": res}
            payload.setdefault("ok", True)
            return payload, "sag2"

        if normalized == "sag2_read_document":
            doc_type = str(safe_args.get("doc_type") or "").strip()
            doc_id = safe_args.get("doc_id")
            if not doc_type or doc_id in (None, ""):
                return {"ok": False, "error": "sag2_read_document 缺少 doc_type 或 doc_id"}, "sag2"
            offset = _coerce_int(safe_args.get("offset"), 0, 0, 500_000)
            limit = _coerce_int(safe_args.get("limit"), 4000, 200, 12000)
            res = await asyncio.to_thread(
                sag2_retriever.sag2_read_document,
                doc_type,
                doc_id,
                offset,
                limit,
            )
            payload = dict(res) if isinstance(res, dict) else {"result": res}
            payload.setdefault("ok", not bool(payload.get("error")))
            return payload, "sag2"

        if normalized == "sag2_corpus_map":
            doc_type = str(safe_args.get("doc_type") or "").strip() or None
            category = str(safe_args.get("category") or "").strip() or None
            series_key = str(safe_args.get("series_key") or "").strip() or None
            sort_by = str(safe_args.get("sort_by") or "latest").strip() or "latest"
            limit = _coerce_int(safe_args.get("limit"), 30, 1, 60)
            res = await asyncio.to_thread(
                sag2_retriever.sag2_corpus_map,
                doc_type=doc_type,
                category=category,
                limit=limit,
                series_key=series_key,
                sort_by=sort_by,
            )
            payload = dict(res) if isinstance(res, dict) else {"result": res}
            payload.setdefault("ok", not bool(payload.get("error")))
            return payload, "sag2"

        if normalized == "sag2_site_analytics":
            res = await asyncio.to_thread(sag2_retriever.sag2_site_analytics)
            payload = dict(res) if isinstance(res, dict) else {"result": res}
            payload.setdefault("ok", not bool(payload.get("error")))
            return payload, "sag2"

    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "error": f"{normalized} 执行失败: {exc}"}, "sag2"

    return {"ok": False, "error": f"未知工具: {name}"}, "tool"
