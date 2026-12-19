"""热点写稿流水线单飞锁诊断、参考资料 4 层纵深消毒与成品图文结构完整性复核模块（Wave 19）。

高内聚纯函数 / 轻量工具层（零 FastAPI / SQLAlchemy / LangChain 依赖，Windows & Linux 双平台安全）：
1. 单飞锁健康度与僵死锁自愈诊断（`inspect_pipeline_lock` / `try_acquire_pipeline_lock` / `release_pipeline_lock`）：
   - 保持 `LOCK_STALE_SECONDS = 3 * 3600`（10800s）与 `DEFAULT_LOCK_PATH = "/data/pipeline/.run.lock"` 契约；
   - 解析 PID / host / acquired_at 元数据，容忍损坏/二进制/截断锁文件，全程零未捕获 `OSError`。
2. 参考资料 4 层纵深消毒与协议白名单加固（`is_strict_reference_url` / `sanitize_reference_url_strict` /
   `escape_reference_title_brackets` / `sanitize_reference_entries` / `sanitize_reference_markdown`）：
   - Layer 1：协议与格式白名单（仅放行公网 `http(s)://` 及站内 `/hotspots/`、`/articles/`，严格拦截
     `curriculum://`、`javascript:`、`data:`、`vbscript:`、`file://`、`placeholder://`、`todo://` 等）；
   - Layer 2：占位域名 / 假论文号 / 模板仓库 / 内网主机拦截（`example.com`/`example.org`/`example.net`、
     `arxiv.org/*/0000.00000`、`1234.56789`、`github.com/user/repo`、`localhost`、私有 IP 等）；
   - Layer 3：URL 括号百分号编码 + 锚文本嵌套/未配对方括号 `[` `]` 自动转义为 `\\[` `\\]`（幂等）；
   - Layer 4：文档级 YAML frontmatter `sources` 与 `## 参考资料` 章节全量消毒与去重（跳过代码块）。
3. v2 高产档成品图文结构完整性复核器（`validate_published_artifact_contract`）：
   - 精确统计有效中文字数（剔除 frontmatter、围栏代码块与注释）、Mermaid 流程图块数、真实 GFM 表格数、
     非 Mermaid 真实代码块数、配图数与真实 HTTP(S) 参考资料数；
   - 输出结构化体检摘要与 `publish` / `polish_pending` / `revise` 精准分流建议，供日志遥测与队列治理消费。
"""

from __future__ import annotations

import datetime as dt
import ipaddress
import json
import os
import re
import socket
import time
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import yaml

# ---------------------------------------------------------------------------
# 1. 单飞文件锁健康度与僵死锁自愈诊断（Windows & Linux 双平台安全）
# ---------------------------------------------------------------------------

DEFAULT_LOCK_PATH = "/data/pipeline/.run.lock"
LOCK_STALE_SECONDS = 3 * 3600  # 3 小时僵死阈值（覆盖 1h~2.5h 长任务，防止误删活锁）

_MAX_LOCK_BYTES = 2048
_ISO_TS_RE = re.compile(r"\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?")


def _parse_lock_metadata(raw_bytes: bytes) -> tuple[int | None, str | None, str | None, str, bool]:
    """容错解析锁文件字节内容，返回 (pid, host, acquired_at, raw_text, corrupted)。"""
    if not raw_bytes:
        return None, None, None, "", True

    has_null = b"\x00" in raw_bytes
    utf8_broken = False
    try:
        raw_text = raw_bytes.decode("utf-8")
    except UnicodeDecodeError:
        utf8_broken = True
        raw_text = raw_bytes.decode("utf-8", errors="replace")

    text = raw_text.strip()
    if has_null or utf8_broken or not text:
        return None, None, None, text[:256], True

    pid: int | None = None
    host: str | None = None
    acquired_at: str | None = None

    # 格式 A：JSON 元数据 {"pid": 123, "host": "node-1", "acquired_at": "..."}
    if text.startswith("{"):
        try:
            obj = json.loads(text)
            if not isinstance(obj, dict):
                return None, None, None, text[:256], True
            raw_pid = obj.get("pid")
            if isinstance(raw_pid, int) and not isinstance(raw_pid, bool) and raw_pid > 0:
                pid = raw_pid
            elif isinstance(raw_pid, str) and raw_pid.isdigit() and int(raw_pid) > 0:
                pid = int(raw_pid)
            raw_host = obj.get("host") or obj.get("hostname")
            if isinstance(raw_host, str) and raw_host.strip():
                host = raw_host.strip()[:128]
            raw_ts = obj.get("acquired_at") or obj.get("timestamp") or obj.get("started_at")
            if isinstance(raw_ts, str) and raw_ts.strip():
                acquired_at = raw_ts.strip()[:64]
            return pid, host, acquired_at, text[:256], pid is None
        except Exception:
            return None, None, None, text[:256], True

    # 格式 B：空白/键值文本（兼容旧版 "{pid} {iso}" 及新版 "{pid} {iso} host={host}"）
    first_line = text.splitlines()[0].strip()
    tokens = first_line.split()
    for idx, tok in enumerate(tokens):
        if tok.startswith("pid="):
            val = tok[4:].strip()
            if val.isdigit() and int(val) > 0:
                pid = int(val)
        elif tok.startswith("host=") or tok.startswith("hostname="):
            val = tok.split("=", 1)[1].strip()
            if val:
                host = val[:128]
        elif tok.startswith(("acquired_at=", "ts=", "started_at=")):
            val = tok.split("=", 1)[1].strip()
            if val:
                acquired_at = val[:64]
        elif idx == 0 and tok.isdigit() and int(tok) > 0 and pid is None:
            pid = int(tok)

    if acquired_at is None:
        m_ts = _ISO_TS_RE.search(first_line)
        if m_ts:
            acquired_at = m_ts.group(0)

    corrupted = pid is None
    return pid, host, acquired_at, text[:256], corrupted


def inspect_pipeline_lock(
    lock_path: str | Path = DEFAULT_LOCK_PATH,
    *,
    stale_seconds: float = LOCK_STALE_SECONDS,
    now_ts: float | None = None,
    auto_reclaim: bool = False,
) -> dict[str, Any]:
    """诊断单飞文件锁健康度与僵死状态，可选安全回收超时僵死锁（全程零未捕获 OSError）。

    返回字段：
    - `exists`: 锁文件在检查开始时是否存在
    - `locked`: 当前是否仍处于锁定互斥状态
    - `healthy`: 锁状态是否健康（无锁、新鲜合法锁或僵死锁已成功回收）
    - `stale`: 锁年龄是否严格超过 `stale_seconds`
    - `should_reclaim`: 是否建议回收（`exists and stale`）
    - `reclaimed`: 本次调用是否已执行并成功回收僵死锁
    - `corrupted`: 锁文件内容是否损坏/不可解析
    - `age_seconds`: 锁文件距 `now_ts` 的年龄（秒，保留 2 位小数）
    - `pid` / `host` / `acquired_at` / `raw_content`: 解析出的持锁元数据
    - `error`: 若发生文件系统异常时的可读错误说明（否则为 `None`）
    """
    threshold = max(0.0, float(stale_seconds))
    current_ts = float(now_ts) if now_ts is not None else time.time()
    result: dict[str, Any] = {
        "lock_path": str(lock_path),
        "stale_seconds": threshold,
        "exists": False,
        "locked": False,
        "healthy": True,
        "stale": False,
        "should_reclaim": False,
        "reclaimed": False,
        "corrupted": False,
        "age_seconds": 0.0,
        "pid": None,
        "host": None,
        "acquired_at": None,
        "raw_content": "",
        "error": None,
    }

    try:
        p = Path(lock_path)
        st = p.stat()
    except FileNotFoundError:
        return result
    except (OSError, ValueError) as exc:
        result["healthy"] = False
        result["error"] = f"无法检查锁文件状态: {exc}"
        return result

    # 若路径意外指向目录而非文件，绝不抛出未捕获 OSError
    if not p.is_file():
        result["exists"] = True
        result["locked"] = True
        result["healthy"] = False
        result["corrupted"] = True
        result["error"] = "锁路径不是常规文件"
        return result

    age = max(0.0, current_ts - float(st.st_mtime))
    result["exists"] = True
    result["age_seconds"] = round(age, 2)

    try:
        with p.open("rb") as fh:
            raw_bytes = fh.read(_MAX_LOCK_BYTES)
    except FileNotFoundError:
        # 并发释放窗口：刚 stat 完锁就被正常释放
        result["exists"] = False
        result["locked"] = False
        result["healthy"] = True
        result["age_seconds"] = 0.0
        return result
    except OSError as exc:
        result["locked"] = True
        result["healthy"] = False
        result["corrupted"] = True
        result["error"] = f"无法读取锁文件: {exc}"
        return result

    pid, host, acquired_at, raw_text, corrupted = _parse_lock_metadata(raw_bytes)
    stale = age > threshold
    result["pid"] = pid
    result["host"] = host
    result["acquired_at"] = acquired_at
    result["raw_content"] = raw_text
    result["corrupted"] = corrupted
    result["stale"] = stale
    result["should_reclaim"] = stale
    result["locked"] = True
    result["healthy"] = (not stale) and (not corrupted)

    if auto_reclaim and stale:
        try:
            p.unlink()
            result["reclaimed"] = True
            result["locked"] = False
            result["healthy"] = True
        except FileNotFoundError:
            result["reclaimed"] = True
            result["locked"] = False
            result["healthy"] = True
        except OSError as exc:
            result["reclaimed"] = False
            result["healthy"] = False
            result["error"] = f"僵死锁回收失败: {exc}"

    return result


def try_acquire_pipeline_lock(
    lock_path: str | Path = DEFAULT_LOCK_PATH,
    *,
    stale_seconds: float = LOCK_STALE_SECONDS,
    now_ts: float | None = None,
    pid: int | None = None,
    host: str | None = None,
) -> tuple[bool, dict[str, Any]]:
    """原子抢占单飞文件锁；遇到超时僵死锁（> stale_seconds）自动回收并重试一次。

    返回 `(acquired, diagnostic)`，双平台零未捕获 `OSError`。
    """
    p = Path(lock_path)
    owner_pid = int(pid) if pid is not None else os.getpid()
    owner_host = (host or socket.gethostname() or "unknown").strip()[:128]
    acquired_iso = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    payload = f"{owner_pid} {acquired_iso} host={owner_host}\n".encode("utf-8")

    def _create_exclusive() -> bool:
        fd = os.open(str(p), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        try:
            os.write(fd, payload)
        finally:
            os.close(fd)
        if now_ts is not None:
            os.utime(str(p), (float(now_ts), float(now_ts)))
        return True

    for attempt in range(2):
        try:
            if p.parent and not p.parent.exists():
                p.parent.mkdir(parents=True, exist_ok=True)
            _create_exclusive()
            diag = inspect_pipeline_lock(p, stale_seconds=stale_seconds, now_ts=now_ts, auto_reclaim=False)
            return True, diag
        except FileExistsError:
            diag = inspect_pipeline_lock(
                p,
                stale_seconds=stale_seconds,
                now_ts=now_ts,
                auto_reclaim=(attempt == 0),
            )
            if attempt == 0 and diag.get("reclaimed"):
                continue
            return False, diag
        except (OSError, ValueError) as exc:
            return False, {
                "lock_path": str(lock_path),
                "stale_seconds": float(stale_seconds),
                "exists": False,
                "locked": False,
                "healthy": False,
                "stale": False,
                "should_reclaim": False,
                "reclaimed": False,
                "corrupted": False,
                "age_seconds": 0.0,
                "pid": None,
                "host": None,
                "acquired_at": None,
                "raw_content": "",
                "error": f"获取单飞锁失败: {exc}",
            }

    diag = inspect_pipeline_lock(p, stale_seconds=stale_seconds, now_ts=now_ts, auto_reclaim=False)
    return False, diag


def release_pipeline_lock(lock_path: str | Path = DEFAULT_LOCK_PATH) -> bool:
    """安全释放单飞文件锁（不存在或遇到 OSError 均不抛异常）。"""
    try:
        Path(lock_path).unlink()
        return True
    except (OSError, ValueError):
        return False


# ---------------------------------------------------------------------------
# 2. 参考资料 4 层纵深消毒与协议白名单加固
# ---------------------------------------------------------------------------

_BLOCKED_SCHEMES: frozenset[str] = frozenset({
    "curriculum",
    "javascript",
    "data",
    "vbscript",
    "file",
    "ftp",
    "ftps",
    "mailto",
    "tel",
    "blob",
    "about",
    "chrome",
    "edge",
    "placeholder",
    "todo",
    "internal",
})

_PLACEHOLDER_HOSTS: frozenset[str] = frozenset({
    "example.com",
    "example.org",
    "example.net",
    "localhost",
    "localhost.localdomain",
    "test.com",
    "test.org",
    "invalid",
    "placeholder.com",
    "placeholder.org",
    "your-domain.com",
    "yourdomain.com",
    "domain.com",
})

_PLACEHOLDER_SUFFIXES: tuple[str, ...] = (
    ".example.com",
    ".example.org",
    ".example.net",
    ".example",
    ".invalid",
    ".localhost",
    ".local",
    ".internal",
    ".test",
)

_FAKE_ARXIV_PATH_RE = re.compile(
    r"^/(?:abs|pdf|html)/(?:0{4}\.0{4,5}|1234\.5678\d?|x{4}\.x{4,5}|9999\.9999\d?)(?:v\d+)?(?:\.pdf)?/?$",
    re.I,
)

_FAKE_GITHUB_PATH_RE = re.compile(
    r"^/(?:user|username|owner|org|your[-_]?org|your[-_]?user|xxx|placeholder)/(?:repo|repository|your[-_]?repo|project|yyy|example)(?:/.*)?$",
    re.I,
)

_INTERNAL_PATH_RE = re.compile(r"^/(?:hotspots|articles)/[A-Za-z0-9][A-Za-z0-9._/-]*$")
_CONTROL_CHAR_RE = re.compile(r"[\x00-\x1f\x7f]")
_FRONTMATTER_RAW_RE = re.compile(r"\A(---\r?\n.*?\r?\n---\r?\n?)", re.S)
_FENCE_OPEN_RE = re.compile(r"^[ \t]*(`{3,}|~{3,})([^\r\n]*)")


def _is_non_public_ip(host: str) -> bool:
    """判定主机名是否为环回/私有/链路本地/保留 IP。"""
    clean = host.strip("[]")
    try:
        ip = ipaddress.ip_address(clean)
    except ValueError:
        return False
    return bool(
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    )


def _normalize_raw_url(url: str) -> str:
    cleaned = str(url or "").strip()
    if cleaned.startswith("<") and cleaned.endswith(">") and len(cleaned) > 2:
        cleaned = cleaned[1:-1].strip()
    if not cleaned:
        return ""
    return cleaned.replace("(", "%28").replace(")", "%29")


def is_strict_reference_url(url: str, *, allow_internal: bool = True) -> bool:
    """4 层协议与目标白名单校验（Layer 1 协议格式 + Layer 2 占位域/假 ID/模板库/内网拦截）。

    仅放行：
    - 公网 `http://` / `https://` 真实学术/开源/技术域名（非占位域名、非假 arXiv ID、非模板仓库、非私有 IP）；
    - 当 `allow_internal=True` 时，放行站内合法路径 `/hotspots/<id>`、`/articles/<slug>`。
    """
    u = _normalize_raw_url(url)
    if not u:
        return False
    if any(ch.isspace() for ch in u) or _CONTROL_CHAR_RE.search(u):
        return False
    if any(bad in u for bad in ("`", '"', "'", "<", ">")):
        return False

    # 显式先拦站内合法路径（避免被无 scheme 逻辑拒绝）
    if u.startswith("/"):
        if not allow_internal:
            return False
        if ".." in u or "//" in u:
            return False
        return bool(_INTERNAL_PATH_RE.match(u))

    parsed = urlparse(u)
    scheme = (parsed.scheme or "").lower()
    if scheme in _BLOCKED_SCHEMES or scheme not in ("http", "https"):
        return False

    host = (parsed.hostname or "").lower().rstrip(".")
    if not host or "." not in host:
        return False
    if parsed.username or parsed.password:
        return False
    if host in _PLACEHOLDER_HOSTS or any(host.endswith(suf) for suf in _PLACEHOLDER_SUFFIXES):
        return False
    if _is_non_public_ip(host):
        return False

    path = parsed.path or ""
    # 拦截假 arXiv 占位号与无路径裸 arxiv.org 根目录
    if host == "arxiv.org" or host.endswith(".arxiv.org"):
        if not path or path == "/":
            return False
        if _FAKE_ARXIV_PATH_RE.match(path):
            return False

    # 拦截模板 GitHub 占位仓库（如 github.com/user/repo）
    if host in ("github.com", "www.github.com") and _FAKE_GITHUB_PATH_RE.match(path):
        return False

    return True


def sanitize_reference_url_strict(url: str, *, allow_internal: bool = True) -> str:
    """规范化并通过 4 层严格校验；不合规则返回空串。"""
    norm = _normalize_raw_url(url)
    if not norm:
        return ""
    # 清理 URL 末尾可能误粘连的中文标点
    norm = norm.rstrip("，。；、》」』")
    if not is_strict_reference_url(norm, allow_internal=allow_internal):
        return ""
    return norm


def escape_reference_title_brackets(title: str, *, max_len: int = 140) -> str:
    """Layer 3：清理控制字符与换行，并将参考资料标题中的嵌套/未配对方括号安全转义为 `\\[` `\\]`（幂等）。"""
    cleaned = _CONTROL_CHAR_RE.sub(" ", str(title or ""))
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if not cleaned:
        return ""
    # 仅转义尚未被反斜杠转义的 `[` 与 `]`，保证多次调用 100% 幂等
    cleaned = re.sub(r"(?<!\\)\[", r"\[", cleaned)
    cleaned = re.sub(r"(?<!\\)\]", r"\]", cleaned)
    if len(cleaned) <= max_len:
        return cleaned
    cut = cleaned[:max_len].rstrip("\\ ")
    # 避免截断后留下孤立末尾反斜杠
    while cut.endswith("\\"):
        cut = cut[:-1]
    return cut.rstrip(" -—:，,、") + "…"


def sanitize_reference_entries(
    sources: list[dict[str, Any]] | None,
    *,
    allow_internal: bool = True,
    escape_brackets: bool = False,
) -> list[dict[str, Any]]:
    """对结构化来源列表执行 4 层过滤、规范化与按 URL 去重。"""
    if not sources:
        return []
    out: list[dict[str, Any]] = []
    seen_urls: set[str] = set()
    for item in sources:
        if not isinstance(item, dict):
            continue
        raw_url = str(item.get("url") or "").strip()
        norm_url = sanitize_reference_url_strict(raw_url, allow_internal=allow_internal)
        if not norm_url:
            continue
        key = norm_url.lower()
        if key in seen_urls:
            continue
        raw_name = str(item.get("name") or norm_url).strip()
        if "来源待补" in raw_name:
            continue
        name = (
            escape_reference_title_brackets(raw_name, max_len=140)
            if escape_brackets
            else re.sub(r"\s+", " ", _CONTROL_CHAR_RE.sub(" ", raw_name)).strip()[:140]
        ) or norm_url
        seen_urls.add(key)
        new_item = dict(item)
        new_item["name"] = name
        new_item["url"] = norm_url
        out.append(new_item)
    return out


def _split_frontmatter_raw(text: str) -> tuple[str, str]:
    m = _FRONTMATTER_RAW_RE.match(text or "")
    if not m:
        return "", text or ""
    return m.group(1), text[m.end() :]


def _split_fenced_blocks(body: str) -> list[tuple[bool, str, str]]:
    """把正文切分为 `(is_fence, lang, raw_text)`，严格配对 ```` ``` ```` 与 `~~~` 围栏。"""
    if not body:
        return []
    segments: list[tuple[bool, str, str]] = []
    buf: list[str] = []
    in_fence = False
    fence_char = ""
    fence_len = 0
    fence_lang = ""

    for line in body.splitlines(keepends=True):
        stripped = line.lstrip(" \t")
        if not in_fence:
            m = _FENCE_OPEN_RE.match(line)
            if m:
                if buf:
                    segments.append((False, "", "".join(buf)))
                    buf = []
                token = m.group(1)
                info = (m.group(2) or "").strip()
                fence_char = token[0]
                fence_len = len(token)
                fence_lang = info.split()[0].lower() if info else ""
                in_fence = True
                buf.append(line)
            else:
                buf.append(line)
        else:
            buf.append(line)
            if re.match(rf"^{re.escape(fence_char)}{{{fence_len},}}[ \t]*\r?\n?$", stripped):
                segments.append((True, fence_lang, "".join(buf)))
                buf = []
                in_fence = False
                fence_char = ""
                fence_len = 0
                fence_lang = ""

    if buf:
        segments.append((in_fence, fence_lang if in_fence else "", "".join(buf)))
    return segments


# 兼容含嵌套方括号、未配对方括号（如 `- [Paper [cs.LG [2026](https://...)`）的参考资料链接行
_REF_BULLET_PREFIX_RE = re.compile(r"^([ \t]*(?:[-*+]|\d+\.)[ \t]+)")
_REF_MD_LINK_RE = re.compile(r"^\[(.+)\]\(([^)\s]+)\)(.*)$")
_REF_UNPAIRED_LINK_RE = re.compile(r"^\[(.+?)\(([^)\s]+)\)(.*)$")
_REF_BARE_URL_RE = re.compile(r"(?:[a-z][a-z0-9+.-]*://\S+|(?:javascript|data|vbscript):\S+|/(?:hotspots|articles)/\S+)", re.I)


def _extract_reference_line(line: str) -> tuple[str, str, str, str] | None:
    """解析参考资料列表行，返回 `(prefix, label, url, trailing)`；非列表行返回 `None`。"""
    pm = _REF_BULLET_PREFIX_RE.match(line)
    if not pm:
        return None
    prefix = pm.group(1)
    rest = line[pm.end() :].strip()
    if not rest:
        return None

    # 1) 标准或含嵌套方括号的 `[Title [cs.LG]](url)`（贪婪匹配最后一个 `](`）
    lm = _REF_MD_LINK_RE.match(rest)
    if lm:
        return prefix, lm.group(1), lm.group(2), lm.group(3)

    # 2) 标题漏写闭合 `]` 的破损条目，如 `[Title [v2(https://...)` 或 `[Title [cs.LG](https://...)`
    if rest.startswith("[") and "(" in rest and rest.endswith(")"):
        last_open = rest.rfind("(")
        candidate_url = rest[last_open + 1 : -1].strip()
        candidate_label = rest[1:last_open].rstrip()
        if candidate_label.endswith("]"):
            candidate_label = candidate_label[:-1]
        if candidate_url and ("://" in candidate_url or ":" in candidate_url or candidate_url.startswith("/")):
            return prefix, candidate_label, candidate_url, ""

    um = _REF_UNPAIRED_LINK_RE.match(rest)
    if um:
        lbl = um.group(1)
        if lbl.endswith("]"):
            lbl = lbl[:-1]
        return prefix, lbl, um.group(2), um.group(3)

    # 3) 裸 URL 列表项（如 `- https://arxiv.org/abs/2612.01234` 或 `- curriculum://...`）
    bm = _REF_BARE_URL_RE.search(rest)
    if bm:
        url = bm.group(0).rstrip(".,;)")
        label = (rest[: bm.start()] + rest[bm.end() :]).strip(" -—:|") or url
        return prefix, label, url, ""

    return None


def _sanitize_frontmatter_sources(fm: str) -> str:
    """Layer 4a：对 YAML frontmatter 中的 `sources` 列表做全协议/占位符消毒与去重。"""
    if not fm or "sources:" not in fm:
        return fm
    try:
        inner = fm.strip()
        if inner.startswith("---"):
            inner = inner[3:]
        if inner.endswith("---"):
            inner = inner[:-3]
        parsed = yaml.safe_load(inner)
        if not isinstance(parsed, dict) or not isinstance(parsed.get("sources"), list):
            return fm
        orig = parsed["sources"]
        cleaned = sanitize_reference_entries(orig, allow_internal=True, escape_brackets=False)
        if cleaned == orig:
            return fm
        parsed["sources"] = cleaned
        eol = "\r\n" if "\r\n" in fm else "\n"
        dumped = yaml.safe_dump(parsed, allow_unicode=True, sort_keys=False, width=10000).rstrip("\n")
        if eol == "\r\n":
            dumped = dumped.replace("\n", "\r\n")
        return f"---{eol}{dumped}{eol}---{eol}"
    except Exception:
        return fm


def sanitize_reference_markdown(markdown_text: str) -> str:
    """Layer 4：对整篇稿件的 frontmatter `sources` 与 `## 参考资料` 章节执行 4 层纵深消毒。

    - 严格剔除 `curriculum://`、`javascript:`、`data:`、`vbscript:`、`file://`、`example.com`、
      `arxiv.org/*/0000.00000`、`github.com/user/repo`、「来源待补」等一切伪造/高危条目；
    - 自动安全转义标题中嵌套与未配对的 `[` `]` 为 `\\[` `\\]`，编码 URL 括号并去重；
    - 代码块（``` / ~~~）内内容 100% 保持原样，多次调用幂等。
    """
    if not markdown_text:
        return markdown_text

    fm, body = _split_frontmatter_raw(markdown_text)
    fm = _sanitize_frontmatter_sources(fm)

    # 查找非代码块内的 `## 参考资料` 段落
    m = re.search(r"(?m)(^##\s*参考资料[^\n]*\r?\n)([\s\S]*)$", body)
    if not m:
        return fm + body

    header = m.group(1)
    tail = m.group(2)
    next_sec = re.search(r"(?m)^##\s+", tail)
    ref_chunk = tail[: next_sec.start()] if next_sec else tail
    after_chunk = tail[next_sec.start() :] if next_sec else ""

    cleaned_lines: list[str] = []
    seen_urls: set[str] = set()
    for is_fence, _lang, seg in _split_fenced_blocks(ref_chunk):
        if is_fence:
            cleaned_lines.append(seg)
            continue
        for raw in seg.splitlines(keepends=True):
            eol = "\r\n" if raw.endswith("\r\n") else ("\n" if raw.endswith("\n") else "")
            line = raw[: -len(eol)] if eol else raw
            stripped = line.strip()
            if not stripped:
                cleaned_lines.append(raw)
                continue
            if "来源待补" in stripped:
                continue

            parsed_item = _extract_reference_line(line)
            if parsed_item is None:
                # 若非标准列表行但包含明显禁用协议，整行拦截
                if any(
                    bad in stripped.lower()
                    for bad in ("curriculum://", "javascript:", "vbscript:", "data:", "file://", "example.com", "0000.00000")
                ):
                    continue
                cleaned_lines.append(raw)
                continue

            prefix, label, url, trailing = parsed_item
            norm_url = sanitize_reference_url_strict(url, allow_internal=True)
            if not norm_url:
                continue
            url_key = norm_url.lower()
            if url_key in seen_urls:
                continue
            seen_urls.add(url_key)
            safe_label = escape_reference_title_brackets(label, max_len=140) or norm_url
            safe_trailing = trailing.rstrip()
            cleaned_lines.append(f"{prefix}[{safe_label}]({norm_url}){safe_trailing}{eol}")

    return fm + body[: m.start()] + header + "".join(cleaned_lines) + after_chunk


# ---------------------------------------------------------------------------
# 3. v2 高产档成品图文结构完整性复核器（validate_published_artifact_contract）
# ---------------------------------------------------------------------------

_REAL_CODE_LANGUAGES: frozenset[str] = frozenset({
    "python", "py", "typescript", "ts", "javascript", "js", "tsx", "jsx",
    "rust", "rs", "go", "golang", "cpp", "c++", "c", "cuda", "cu",
    "bash", "sh", "shell", "zsh", "yaml", "yml", "json", "toml", "ini",
    "sql", "dockerfile", "makefile", "protobuf", "proto", "graphql",
    "java", "kotlin", "swift", "scala", "pseudocode", "pseudo", "algorithm", "alg",
    "diff", "http", "nginx", "hcl", "xml", "triton", "mojo",
})

_UNESCAPED_PIPE_RE = re.compile(r"(?<!\\)\|")
_GFM_SEP_CELL_RE = re.compile(r"^:?-{1,}:?$")
_MD_IMAGE_RE = re.compile(r"!\[[^\]]*\]\(([^)\s]+)\)")
_INLINE_LINK_URL_RE = re.compile(r"\]\(([^)\s]+)\)")


def _split_gfm_row(line: str) -> list[str] | None:
    s = line.strip()
    if "|" not in s:
        return None
    if s.startswith("|"):
        s = s[1:]
    if s.endswith("|") and not s.endswith(r"\|"):
        s = s[:-1]
    cells = [c.strip() for c in _UNESCAPED_PIPE_RE.split(s)]
    return cells if len(cells) >= 2 else None


def _is_gfm_sep_row(line: str) -> bool:
    cells = _split_gfm_row(line)
    if not cells:
        return False
    has_dash = False
    for cell in cells:
        if not cell or not _GFM_SEP_CELL_RE.match(cell):
            return False
        if "--" in cell:
            has_dash = True
    return has_dash


def _count_gfm_tables_in_prose(prose_text: str) -> int:
    """精确统计非代码块区域的真实 GFM 表格数（需包含表头 + 合法分隔行 + 至少 1 行数据）。"""
    lines = prose_text.splitlines()
    count = 0
    i = 0
    n = len(lines)
    while i < n - 1:
        hdr = _split_gfm_row(lines[i])
        if hdr and not _is_gfm_sep_row(lines[i]) and _is_gfm_sep_row(lines[i + 1]):
            # 要求至少 1 行有效数据行，避免空表壳充数
            if i + 2 < n and _split_gfm_row(lines[i + 2]):
                count += 1
                j = i + 2
                while j < n and _split_gfm_row(lines[j]):
                    j += 1
                i = j
                continue
        i += 1
    return count


def _count_effective_chinese_chars(prose_segments: list[str]) -> int:
    """统计有效中文字数（已剔除 frontmatter、围栏代码块、HTML 注释与链接 URL）。"""
    joined = "\n".join(prose_segments)
    joined = re.sub(r"<!--[\s\S]*?-->", " ", joined)
    joined = _INLINE_LINK_URL_RE.sub("]()", joined)
    joined = re.sub(r"https?://\S+", " ", joined)
    return len(re.findall(r"[\u4e00-\u9fff]", joined))


def _audit_references_in_draft(draft_md: str) -> tuple[int, int, list[str]]:
    """统计 `## 参考资料` 中真实 HTTP(S) 链接数、站内链接数及违规链接清单。"""
    fm, body = _split_frontmatter_raw(draft_md)
    invalid: list[str] = []
    http_urls: set[str] = set()
    internal_urls: set[str] = set()

    # 1) 检查 frontmatter sources 是否夹带非法 URL
    if fm and "sources:" in fm:
        try:
            inner = fm.strip().strip("-")
            parsed = yaml.safe_load(inner)
            if isinstance(parsed, dict) and isinstance(parsed.get("sources"), list):
                for s in parsed["sources"]:
                    if not isinstance(s, dict):
                        continue
                    u = str(s.get("url") or "").strip()
                    nm = str(s.get("name") or "")
                    if "来源待补" in nm:
                        invalid.append("来源待补")
                    elif u and not is_strict_reference_url(u, allow_internal=True):
                        invalid.append(u[:80])
        except Exception:
            pass

    # 2) 扫描正文 `## 参考资料` 章节（跳过围栏代码块）
    m = re.search(r"(?m)^##\s*参考资料[^\n]*\r?\n([\s\S]*)$", body)
    if m:
        tail = m.group(1)
        nxt = re.search(r"(?m)^##\s+", tail)
        ref_chunk = tail[: nxt.start()] if nxt else tail
        for is_fence, _lang, seg in _split_fenced_blocks(ref_chunk):
            if is_fence:
                continue
            for raw_ln in seg.splitlines():
                s = raw_ln.strip()
                if not s:
                    continue
                if "来源待补" in s:
                    invalid.append("来源待补")
                    continue
                parsed_item = _extract_reference_line(raw_ln)
                if parsed_item is None:
                    continue
                _prefix, _label, url, _trailing = parsed_item
                norm = _normalize_raw_url(url).rstrip("，。；、》」』")
                if is_strict_reference_url(norm, allow_internal=False):
                    http_urls.add(norm.lower())
                elif is_strict_reference_url(norm, allow_internal=True):
                    internal_urls.add(norm.lower())
                else:
                    invalid.append(url[:80])

    dedup_invalid = list(dict.fromkeys(invalid))
    return len(http_urls), len(internal_urls), dedup_invalid


def validate_published_artifact_contract(
    draft_md: str,
    *,
    plan: dict[str, Any] | None = None,
    topic: dict[str, Any] | None = None,
    strict_v2: bool = False,
    min_chinese_chars: int | None = None,
    min_mermaid_blocks: int = 2,
    max_mermaid_blocks: int = 4,
    min_gfm_tables: int = 2,
    min_code_blocks: int = 1,
    min_http_references: int = 4,
    min_images: int | None = None,
) -> dict[str, Any]:
    """v2 高产档成品图文结构完整性复核器。

    统计维度：
    - `chinese_chars`: 有效中文字数（不含 frontmatter / 围栏代码块 / HTML 注释 / 链接 URL）
    - `mermaid_blocks`: 合法闭合的非空 `mermaid` 流程图块数
    - `gfm_tables`: 非代码块区域的真实 GFM 表格数（含表头、分隔行与至少 1 行数据）
    - `code_blocks`: 非 Mermaid 真实代码/伪代码/配置块数
    - `image_count`: 非代码块区域的合法 Markdown 配图数
    - `http_references`: `## 参考资料` 中通过 4 层白名单校验的真实去重 HTTP(S) 链接数

    返回结构化体检报告（含 `passed`、`recommended_action`、`metrics`、`thresholds`、`issues`、`summary`），
    供 `harness.py` 日志遥测与 `polish_pending` 分流决策精准使用。
    """
    # 解析分层字数底线（默认兼容 v3 分层预算；strict_v2=True 时严格对齐 AGENTS.md 4800 字 + >=1 配图）
    if min_chinese_chars is not None:
        eff_min_chars = int(min_chinese_chars)
    elif strict_v2:
        eff_min_chars = 4800
    elif plan or topic:
        from .writer import resolve_length_budget

        eff_min_chars = resolve_length_budget(plan, topic)[0]
    else:
        eff_min_chars = 2400

    eff_min_images = int(min_images) if min_images is not None else (1 if strict_v2 else 0)

    _fm, body = _split_frontmatter_raw(draft_md or "")
    segments = _split_fenced_blocks(body)

    prose_segments: list[str] = []
    mermaid_blocks = 0
    code_blocks = 0
    unclosed_fences = 0

    for is_fence, lang, seg in segments:
        if not is_fence:
            prose_segments.append(seg)
            continue
        lines = seg.splitlines()
        if len(lines) < 2:
            unclosed_fences += 1
            continue
        first_open = _FENCE_OPEN_RE.match(lines[0])
        if not first_open:
            continue
        f_char = first_open.group(1)[0]
        f_len = len(first_open.group(1))
        is_closed = bool(re.match(rf"^[ \t]*{re.escape(f_char)}{{{f_len},}}[ \t]*$", lines[-1]))
        if not is_closed:
            unclosed_fences += 1
            continue
        inner = "\n".join(lines[1:-1])
        non_empty = [ln for ln in inner.splitlines() if ln.strip()]
        if lang == "mermaid":
            if non_empty:
                mermaid_blocks += 1
        elif lang in _REAL_CODE_LANGUAGES:
            if len(non_empty) >= 2 or len(inner.strip()) >= 30:
                code_blocks += 1

    prose_joined = "\n".join(prose_segments)
    chinese_chars = _count_effective_chinese_chars(prose_segments)
    gfm_tables = _count_gfm_tables_in_prose(prose_joined)

    # 统计非代码块中的合法图片链接（拦截 javascript:/data: 等伪图）
    image_count = 0
    for im in _MD_IMAGE_RE.finditer(prose_joined):
        img_url = im.group(1).strip()
        if not img_url:
            continue
        low = img_url.lower()
        if low.startswith(("javascript:", "vbscript:", "data:", "file:", "curriculum:")):
            continue
        image_count += 1

    http_refs, internal_refs, invalid_refs = _audit_references_in_draft(draft_md or "")

    issues: list[str] = []
    severe_failures = 0

    if unclosed_fences > 0:
        issues.append(f"存在 {unclosed_fences} 个未闭合围栏代码块")
        severe_failures += 1
    if chinese_chars < eff_min_chars:
        issues.append(f"有效中文字数 {chinese_chars} < 门槛 {eff_min_chars}")
        if chinese_chars < int(eff_min_chars * 0.7):
            severe_failures += 1
    if mermaid_blocks < min_mermaid_blocks:
        issues.append(f"Mermaid 流程图 {mermaid_blocks} 张 < 门槛 {min_mermaid_blocks} 张")
    elif mermaid_blocks > max_mermaid_blocks:
        issues.append(f"Mermaid 流程图 {mermaid_blocks} 张 > 上限 {max_mermaid_blocks} 张")
    if gfm_tables < min_gfm_tables:
        issues.append(f"真实 GFM 表格 {gfm_tables} 张 < 门槛 {min_gfm_tables} 张")
    if code_blocks < min_code_blocks:
        issues.append(f"非 Mermaid 代码块 {code_blocks} 段 < 门槛 {min_code_blocks} 段")
        severe_failures += 1
    if image_count < eff_min_images:
        issues.append(f"配图 {image_count} 张 < 门槛 {eff_min_images} 张")
    if strict_v2 and (image_count + gfm_tables) < 3:
        issues.append(f"配图+表格合计 {image_count + gfm_tables} < 门槛 3")
    if http_refs < min_http_references:
        issues.append(f"真实 HTTP(S) 参考资料 {http_refs} 条 < 门槛 {min_http_references} 条")
    if invalid_refs:
        issues.append(f"参考资料存在 {len(invalid_refs)} 条违规/占位链接（{', '.join(invalid_refs[:3])}）")
        severe_failures += 1

    passed = len(issues) == 0
    if passed:
        recommended_action = "publish"
    elif severe_failures > 0 or len(issues) >= 4:
        recommended_action = "revise"
    else:
        recommended_action = "polish_pending"

    metrics = {
        "chinese_chars": chinese_chars,
        "mermaid_blocks": mermaid_blocks,
        "gfm_tables": gfm_tables,
        "code_blocks": code_blocks,
        "image_count": image_count,
        "http_references": http_refs,
        "internal_references": internal_refs,
        "invalid_references_count": len(invalid_refs),
        "unclosed_fences": unclosed_fences,
    }
    thresholds = {
        "min_chinese_chars": eff_min_chars,
        "min_mermaid_blocks": min_mermaid_blocks,
        "max_mermaid_blocks": max_mermaid_blocks,
        "min_gfm_tables": min_gfm_tables,
        "min_code_blocks": min_code_blocks,
        "min_http_references": min_http_references,
        "min_images": eff_min_images,
        "strict_v2": bool(strict_v2),
    }
    report: dict[str, Any] = {
        "passed": passed,
        "meets_agents_contract": passed,
        "recommended_action": recommended_action,
        "metrics": metrics,
        "thresholds": thresholds,
        "invalid_references": invalid_refs,
        "issues": issues,
    }
    report["summary"] = format_artifact_contract_telemetry(report)
    return report


def format_artifact_contract_telemetry(report: dict[str, Any]) -> str:
    """将成品体检报告格式化为紧凑单行遥测日志，便于写入流水线 log 与监控排查。"""
    m = report.get("metrics") or {}
    status = "PASS" if report.get("passed") else str(report.get("recommended_action") or "WARN").upper()
    return (
        f"[artifact:{status}] cn={m.get('chinese_chars', 0)} "
        f"mermaid={m.get('mermaid_blocks', 0)} tables={m.get('gfm_tables', 0)} "
        f"code={m.get('code_blocks', 0)} imgs={m.get('image_count', 0)} "
        f"http_refs={m.get('http_references', 0)} invalid_refs={m.get('invalid_references_count', 0)}"
    )
