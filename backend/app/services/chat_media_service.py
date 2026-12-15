"""
多模态文件解析（Baidu PaddleOCR-VL-1.8 / 本地文档直读）、
硅基流动免费双 ASR（XingChenGSR-V1.0 -> SenseVoiceSmall）、
分层配额限流与匿名 24 小时物理清理引擎。
"""

from __future__ import annotations

import asyncio
from contextlib import suppress
from datetime import datetime, timedelta
import html
import io
import json
import logging
import math
import os
from pathlib import Path
import re
import tempfile
import threading
import time
from typing import Any, Optional, Sequence
import uuid
import xml.etree.ElementTree as ET
import zipfile

from fastapi import HTTPException, status
import httpx
from sqlalchemy import and_, delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..core.config import settings
from ..core.database import async_session_maker
from ..models.chat import ChatMessage, ChatSession
from ..models.chat_attachment import ChatAttachment

logger = logging.getLogger(__name__)

# ====================================
# 常量与配额配置
# ====================================
MAX_CONTEXT_TOKENS = 500_000
EPHEMERAL_TTL_HOURS = 24
DEFAULT_PURGE_INTERVAL_SECONDS = 1800  # 30 分钟

PADDLEOCR_DEFAULT_URL = "https://paddleocr.aistudio-app.com/api/v2/ocr/jobs"
PADDLEOCR_DEFAULT_MODEL = "PaddleOCR-VL-1.8"
PADDLEOCR_POLL_INTERVAL_SECONDS = 1.5
PADDLEOCR_MAX_WAIT_SECONDS = 180.0

SILICONFLOW_DEFAULT_BASE = "https://api.siliconflow.cn/v1"
SILICONFLOW_ASR_PRIMARY = "XingChenAGI/XingChenGSR-V1.0"
SILICONFLOW_ASR_FALLBACK = "FunAudioLLM/SenseVoiceSmall"

# 分层配额：(tier_name, max_bytes, daily_limit, is_ephemeral)
TIER_GUEST = ("guest", 5 * 1024 * 1024, 5, True)
TIER_USER = ("user", 15 * 1024 * 1024, 30, False)
TIER_ADMIN = ("admin", 25 * 1024 * 1024, 200, False)

# 严格扩展名白名单
IMAGE_EXTENSIONS = frozenset({".png", ".jpg", ".jpeg", ".webp"})
PDF_EXTENSIONS = frozenset({".pdf"})
AUDIO_EXTENSIONS = frozenset({".mp3", ".wav", ".m4a", ".flac", ".ogg", ".webm", ".mp4", ".opus"})
TEXT_DOC_EXTENSIONS = frozenset({
    ".txt", ".md", ".markdown", ".py", ".ts", ".tsx", ".js", ".jsx",
    ".json", ".yaml", ".yml", ".csv", ".sql", ".html", ".htm", ".css",
    ".xml", ".sh", ".go", ".rs", ".java", ".c", ".cpp", ".h", ".hpp",
    ".toml", ".ini", ".log",
})
DOCX_EXTENSIONS = frozenset({".docx"})
DOCUMENT_EXTENSIONS = TEXT_DOC_EXTENSIONS | DOCX_EXTENSIONS
ALLOWED_EXTENSIONS = IMAGE_EXTENSIONS | PDF_EXTENSIONS | AUDIO_EXTENSIONS | DOCUMENT_EXTENSIONS

# MIME -> 默认扩展名（兼容浏览器截图 blob / MediaRecorder 录音）
_MIME_TO_EXT: dict[str, str] = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/webp": ".webp",
    "application/pdf": ".pdf",
    "audio/mpeg": ".mp3",
    "audio/mp3": ".mp3",
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/wave": ".wav",
    "audio/mp4": ".m4a",
    "audio/x-m4a": ".m4a",
    "audio/m4a": ".m4a",
    "audio/flac": ".flac",
    "audio/x-flac": ".flac",
    "audio/ogg": ".ogg",
    "audio/opus": ".opus",
    "audio/webm": ".webm",
    "video/webm": ".webm",
    "video/mp4": ".mp4",
    "text/plain": ".txt",
    "text/markdown": ".md",
    "text/csv": ".csv",
    "text/html": ".html",
    "text/css": ".css",
    "application/json": ".json",
    "application/xml": ".xml",
    "text/xml": ".xml",
    "application/x-yaml": ".yaml",
    "text/yaml": ".yaml",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
}

_EXT_TO_DEFAULT_MIME: dict[str, str] = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".pdf": "application/pdf",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".m4a": "audio/mp4",
    ".flac": "audio/flac",
    ".ogg": "audio/ogg",
    ".opus": "audio/opus",
    ".webm": "audio/webm",
    ".mp4": "audio/mp4",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".json": "application/json",
    ".md": "text/markdown",
    ".markdown": "text/markdown",
    ".csv": "text/csv",
    ".html": "text/html",
    ".htm": "text/html",
    ".css": "text/css",
    ".xml": "application/xml",
}

_KIND_MIME_PREFIXES: dict[str, tuple[str, ...]] = {
    "image": ("image/", "application/octet-stream"),
    "pdf": ("application/pdf", "application/octet-stream"),
    "audio": ("audio/", "video/webm", "video/mp4", "application/ogg", "application/octet-stream"),
    "document": (
        "text/",
        "application/json",
        "application/xml",
        "application/javascript",
        "application/x-javascript",
        "application/typescript",
        "application/x-yaml",
        "application/yaml",
        "application/sql",
        "application/x-sh",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/msword",
        "application/zip",
        "application/octet-stream",
    ),
}

_CJK_RE = re.compile(
    r"[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uff00-\uffef]"
)
_SAFE_FILENAME_CTRL_RE = re.compile(r"[\x00-\x1f\x7f<>:\"/\\|?*]+")

# 进程内 ASR 日频次计数器（与 DB chat_attachments 今日行数合并计入每日配额）
_asr_counter_lock = threading.Lock()
_asr_daily_counts: dict[tuple[str, str], int] = {}

# 后台异步解析任务强引用集合（防止 GC 提前回收）
_active_parse_tasks: set[asyncio.Task] = set()

# 24h 临时数据后台定时清理协程句柄
_purge_worker_task: Optional[asyncio.Task] = None


def reset_asr_daily_counts() -> None:
    """清空进程内 ASR 每日计数（仅用于单测隔离）。"""
    with _asr_counter_lock:
        _asr_daily_counts.clear()


def _today_utc_str() -> str:
    return datetime.utcnow().strftime("%Y-%m-%d")


def _today_utc_start() -> datetime:
    now = datetime.utcnow()
    return now.replace(hour=0, minute=0, second=0, microsecond=0)


def _counter_actor_key(user: Optional[Any], owner_ip: Optional[str]) -> str:
    if user is not None and getattr(user, "id", None) is not None:
        return f"user:{int(user.id)}"
    return f"ip:{(owner_ip or 'unknown').strip()}"


def _get_asr_daily_count(user: Optional[Any], owner_ip: Optional[str]) -> int:
    today = _today_utc_str()
    actor = _counter_actor_key(user, owner_ip)
    with _asr_counter_lock:
        # 顺带清掉过期日期键
        stale = [k for k in _asr_daily_counts if k[0] != today]
        for k in stale:
            _asr_daily_counts.pop(k, None)
        return _asr_daily_counts.get((today, actor), 0)


def _increment_asr_daily_count(user: Optional[Any], owner_ip: Optional[str]) -> int:
    today = _today_utc_str()
    actor = _counter_actor_key(user, owner_ip)
    with _asr_counter_lock:
        key = (today, actor)
        _asr_daily_counts[key] = _asr_daily_counts.get(key, 0) + 1
        return _asr_daily_counts[key]


# ====================================
# Token 估算 & 权限 / 分层校验
# ====================================
def estimate_tokens(text: str) -> int:
    """快速准确的 CJK + Latin Token 估算（~1.5 CJK 字/tok，~4 ASCII 字符/tok）。"""
    if not text or not text.strip():
        return 0
    cjk_count = len(_CJK_RE.findall(text))
    other_count = max(0, len(text) - cjk_count)
    est = math.ceil(cjk_count / 1.5 + other_count / 4.0)
    return max(1, int(est))


def _is_admin_user(user: Optional[Any]) -> bool:
    return user is not None and getattr(user, "role", None) in ("admin", "super_admin")


def get_user_quota_tier(user: Optional[Any]) -> tuple[str, int, int, bool]:
    """返回 (tier_name, max_bytes, daily_limit, is_ephemeral)。"""
    if _is_admin_user(user):
        return TIER_ADMIN
    if user is not None and getattr(user, "id", None) is not None:
        return TIER_USER
    return TIER_GUEST


def sanitize_filename(filename: Optional[str], fallback_ext: str = ".bin") -> str:
    """清洗上传文件名，移除路径穿越与控制字符。"""
    base = os.path.basename((filename or "").strip())
    base = _SAFE_FILENAME_CTRL_RE.sub("_", base).strip(". ")
    if not base:
        base = f"upload{fallback_ext}"
    if len(base) > 255:
        stem, ext = os.path.splitext(base)
        base = f"{stem[:255 - len(ext)]}{ext}"
    return base


def _clean_mime(mime_type: Optional[str]) -> str:
    raw = (mime_type or "").split(";", 1)[0].strip().lower()
    return raw or "application/octet-stream"


def classify_and_validate_file(
    filename: Optional[str],
    mime_type: Optional[str],
    *,
    require_audio: bool = False,
) -> tuple[str, str, str, str]:
    """严格校验扩展名与 MIME 白名单，返回 (kind, ext, safe_filename, clean_mime)。"""
    clean_mime = _clean_mime(mime_type)
    raw_name = os.path.basename((filename or "").strip())
    ext = os.path.splitext(raw_name)[1].lower()

    if not ext:
        inferred = _MIME_TO_EXT.get(clean_mime, "")
        if inferred:
            ext = inferred
            raw_name = f"{raw_name or 'upload'}{ext}"

    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"不支持的文件类型：{ext or clean_mime}",
        )

    if ext in IMAGE_EXTENSIONS:
        kind = "image"
    elif ext in PDF_EXTENSIONS:
        kind = "pdf"
    elif ext in AUDIO_EXTENSIONS:
        kind = "audio"
    elif ext in DOCUMENT_EXTENSIONS:
        kind = "document"
    else:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"不支持的文件类型：{ext}",
        )

    if require_audio and kind != "audio":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"语音转写仅支持音频文件，当前类型：{ext}",
        )

    allowed_prefixes = _KIND_MIME_PREFIXES[kind]
    if clean_mime and not any(clean_mime.startswith(prefix) for prefix in allowed_prefixes):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"文件扩展名 {ext} 与 MIME 类型 {clean_mime} 不匹配",
        )

    if clean_mime == "application/octet-stream":
        clean_mime = _EXT_TO_DEFAULT_MIME.get(ext, "text/plain" if kind == "document" else clean_mime)

    safe_name = sanitize_filename(raw_name, fallback_ext=ext)
    if not safe_name.lower().endswith(ext):
        safe_name = f"{safe_name}{ext}"

    return kind, ext, safe_name, clean_mime


def resolve_chat_upload_root() -> str:
    """解析多模态附件持久化根目录；单测/只读环境中 /data 不可写时自动回退系统临时目录。"""
    configured = (
        os.getenv("CHAT_UPLOAD_DIR")
        or getattr(settings, "CHAT_UPLOAD_DIR", "/data/chat_uploads")
        or "/data/chat_uploads"
    ).strip()

    for candidate in (configured, os.path.join(tempfile.gettempdir(), "devlog_chat_uploads")):
        try:
            os.makedirs(os.path.join(candidate, "ephemeral"), exist_ok=True)
            os.makedirs(os.path.join(candidate, "permanent"), exist_ok=True)
            return candidate
        except OSError:
            continue

    fallback = os.path.join(tempfile.gettempdir(), "devlog_chat_uploads")
    os.makedirs(fallback, exist_ok=True)
    return fallback


async def _count_db_attachments_today(
    db: Optional[AsyncSession],
    user: Optional[Any],
    owner_ip: Optional[str],
) -> int:
    day_start = _today_utc_start()
    if user is not None and getattr(user, "id", None) is not None:
        cond = and_(
            ChatAttachment.user_id == int(user.id),
            ChatAttachment.created_at >= day_start,
        )
    else:
        cond = and_(
            ChatAttachment.user_id.is_(None),
            ChatAttachment.owner_ip == (owner_ip or ""),
            ChatAttachment.created_at >= day_start,
        )

    stmt = select(func.count(ChatAttachment.id)).where(cond)
    if db is not None:
        return int((await db.execute(stmt)).scalar() or 0)

    try:
        async with async_session_maker() as session:
            return int((await session.execute(stmt)).scalar() or 0)
    except Exception:
        return 0


async def _enforce_quota(
    *,
    size_bytes: int,
    user: Optional[Any],
    owner_ip: Optional[str],
    db: Optional[AsyncSession] = None,
) -> tuple[str, int, int, bool]:
    """校验文件大小上限与每日解析/ASR 次数配额。"""
    tier_name, max_bytes, daily_limit, is_ephemeral = get_user_quota_tier(user)

    if size_bytes <= 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="上传文件内容为空",
        )
    if size_bytes > max_bytes:
        max_mb = max_bytes // (1024 * 1024)
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"文件大小超出限制（当前身份上限 {max_mb}MB）",
        )

    db_count = await _count_db_attachments_today(db, user, owner_ip)
    asr_count = _get_asr_daily_count(user, owner_ip)
    used_today = db_count + asr_count
    if used_today >= daily_limit:
        hint = "，登录后可提升至每日 30 次" if tier_name == "guest" else ""
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"今日多模态解析/语音转写配额已用完（上限 {daily_limit} 次/日{hint}）",
        )

    return tier_name, max_bytes, daily_limit, is_ephemeral


# ====================================
# 本地文档/代码直读解析（零额外依赖）
# ====================================
def _parse_docx_bytes(raw_bytes: bytes) -> str:
    """使用标准库 zipfile + xml.etree.ElementTree 解析 .docx 段落与表格。"""
    max_xml_bytes = 20 * 1024 * 1024  # 防 zip 炸弹
    with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
        if "word/document.xml" not in zf.namelist():
            raise ValueError("无效的 DOCX 文件：缺少 word/document.xml")
        info = zf.getinfo("word/document.xml")
        if info.file_size > max_xml_bytes:
            raise ValueError("DOCX 文档正文体积过大，拒绝解析")
        xml_bytes = zf.read("word/document.xml")

    root = ET.fromstring(xml_bytes)

    def _local(tag: str) -> str:
        return tag.rsplit("}", 1)[-1] if "}" in tag else tag

    def _extract_paragraph_text(p_elem: ET.Element) -> str:
        parts: list[str] = []
        for elem in p_elem.iter():
            name = _local(elem.tag)
            if name == "t" and elem.text:
                parts.append(elem.text)
            elif name == "tab":
                parts.append("\t")
            elif name in ("br", "cr"):
                parts.append("\n")
        return "".join(parts).strip()

    def _extract_table_md(tbl_elem: ET.Element) -> str:
        rows: list[list[str]] = []
        for tr in tbl_elem:
            if _local(tr.tag) != "tr":
                continue
            cells: list[str] = []
            for tc in tr:
                if _local(tc.tag) != "tc":
                    continue
                cell_paras = [
                    _extract_paragraph_text(p)
                    for p in tc
                    if _local(p.tag) == "p"
                ]
                cell_text = " ".join(p for p in cell_paras if p).replace("|", "\\|").replace("\n", " ")
                cells.append(cell_text)
            if cells:
                rows.append(cells)
        if not rows:
            return ""
        col_count = max(len(r) for r in rows)
        norm_rows = [r + [""] * (col_count - len(r)) for r in rows]
        lines = [
            "| " + " | ".join(norm_rows[0]) + " |",
            "| " + " | ".join(["---"] * col_count) + " |",
        ]
        for row in norm_rows[1:]:
            lines.append("| " + " | ".join(row) + " |")
        return "\n".join(lines)

    body = None
    for child in root:
        if _local(child.tag) == "body":
            body = child
            break
    if body is None:
        return ""

    blocks: list[str] = []
    for child in body:
        tag_name = _local(child.tag)
        if tag_name == "p":
            txt = _extract_paragraph_text(child)
            if txt:
                blocks.append(txt)
        elif tag_name == "tbl":
            tbl_md = _extract_table_md(child)
            if tbl_md:
                blocks.append(tbl_md)

    return "\n\n".join(blocks).strip()


def parse_local_document(file_path: str, filename: str) -> tuple[str, Optional[int], str]:
    """本地解析代码/Markdown/文本/DOCX，返回 (extracted_text, page_count, engine_name)。"""
    ext = os.path.splitext(filename)[1].lower()
    raw = Path(file_path).read_bytes()

    if ext in DOCX_EXTENSIONS:
        text = _parse_docx_bytes(raw)
        return text, None, "local-docx"

    text = ""
    for encoding in ("utf-8-sig", "utf-8", "gb18030", "latin-1"):
        try:
            text = raw.decode(encoding)
            break
        except UnicodeDecodeError:
            continue
    return text.strip(), None, "local-text"


# ====================================
# 百度 PaddleOCR-VL-1.8 异步客户端（图片 / PDF）
# ====================================
def _extract_paddleocr_markdown_from_jsonl(raw_text: str) -> tuple[str, int]:
    """解析 PaddleOCR-VL-1.8 返回的 JSONL（或单 JSON）结果，按页拼接 Markdown。"""
    pages: list[str] = []

    def _collect_from_obj(obj: Any) -> None:
        if not isinstance(obj, dict):
            return
        container = obj.get("result") if isinstance(obj.get("result"), dict) else obj
        layout_results = container.get("layoutParsingResults")
        if isinstance(layout_results, list):
            for item in layout_results:
                if not isinstance(item, dict):
                    continue
                md_obj = item.get("markdown")
                page_text = ""
                if isinstance(md_obj, dict) and isinstance(md_obj.get("text"), str):
                    page_text = md_obj["text"].strip()
                elif isinstance(md_obj, str):
                    page_text = md_obj.strip()
                elif isinstance(item.get("text"), str):
                    page_text = item["text"].strip()
                if page_text:
                    pages.append(page_text)
        elif isinstance(container.get("markdown"), dict) and isinstance(container["markdown"].get("text"), str):
            txt = container["markdown"]["text"].strip()
            if txt:
                pages.append(txt)

    stripped = (raw_text or "").strip()
    if not stripped:
        return "", 0

    parsed_any_line = False
    for line in stripped.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            obj = json.loads(line)
            parsed_any_line = True
            _collect_from_obj(obj)
        except json.JSONDecodeError:
            continue

    if not parsed_any_line:
        try:
            obj = json.loads(stripped)
            if isinstance(obj, list):
                for entry in obj:
                    _collect_from_obj(entry)
            else:
                _collect_from_obj(obj)
        except json.JSONDecodeError:
            return stripped, 1

    if not pages:
        return "", 0
    if len(pages) == 1:
        return pages[0], 1

    joined = "\n\n".join(f"--- Page {idx} ---\n{content}" for idx, content in enumerate(pages, start=1))
    return joined, len(pages)


async def parse_with_paddleocr(
    file_path: str,
    filename: str,
    mime_type: str,
    *,
    poll_interval: float = PADDLEOCR_POLL_INTERVAL_SECONDS,
    max_wait: float = PADDLEOCR_MAX_WAIT_SECONDS,
) -> tuple[str, Optional[int]]:
    """
    调用百度 PaddleOCR-VL-1.8 异步版面解析接口，支持 PNG/JPG/JPEG/WebP 与 PDF。
    返回 (extracted_markdown, page_count)。
    """
    token = (os.getenv("PADDLEOCR_API_TOKEN") or getattr(settings, "PADDLEOCR_API_TOKEN", "") or "").strip()
    if not token:
        raise RuntimeError("未配置 PADDLEOCR_API_TOKEN，无法执行图片/PDF OCR 解析")

    jobs_url = (
        os.getenv("PADDLEOCR_API_BASE")
        or getattr(settings, "PADDLEOCR_API_BASE", PADDLEOCR_DEFAULT_URL)
        or PADDLEOCR_DEFAULT_URL
    ).strip().rstrip("/")
    model = (
        os.getenv("PADDLEOCR_MODEL")
        or getattr(settings, "PADDLEOCR_MODEL", PADDLEOCR_DEFAULT_MODEL)
        or PADDLEOCR_DEFAULT_MODEL
    ).strip()

    file_bytes = await asyncio.to_thread(Path(file_path).read_bytes)
    headers = {"Authorization": f"bearer {token}"}
    optional_payload = {
        "useDocOrientationClassify": False,
        "useDocUnwarping": False,
        "useChartRecognition": True,
    }

    timeout = httpx.Timeout(60.0, connect=15.0)
    async with httpx.AsyncClient(timeout=timeout) as client:
        submit_resp = await client.post(
            jobs_url,
            headers=headers,
            files={"file": (filename, file_bytes, mime_type)},
            data={
                "model": model,
                "optionalPayload": json.dumps(optional_payload, ensure_ascii=False),
            },
        )
        if submit_resp.status_code >= 400:
            raise RuntimeError(
                f"PaddleOCR 提交失败 (HTTP {submit_resp.status_code}): {submit_resp.text[:300]}"
            )
        submit_json = submit_resp.json()
        data_obj = submit_json.get("data") if isinstance(submit_json.get("data"), dict) else submit_json
        job_id = data_obj.get("jobId") or data_obj.get("job_id") or submit_json.get("jobId")
        if not job_id:
            raise RuntimeError(f"PaddleOCR 响应缺少 jobId: {str(submit_json)[:300]}")

        deadline = time.monotonic() + max_wait
        poll_url = f"{jobs_url}/{job_id}"

        while True:
            poll_resp = await client.get(poll_url, headers=headers)
            if poll_resp.status_code >= 400:
                raise RuntimeError(
                    f"PaddleOCR 轮询失败 (HTTP {poll_resp.status_code}): {poll_resp.text[:300]}"
                )
            poll_json = poll_resp.json()
            poll_data = poll_json.get("data") if isinstance(poll_json.get("data"), dict) else poll_json
            state = str(poll_data.get("state") or poll_data.get("status") or "").lower()

            if state in ("done", "completed", "success", "succeeded"):
                result_url_obj = poll_data.get("resultUrl") or poll_data.get("result_url") or {}
                if isinstance(result_url_obj, dict):
                    json_url = result_url_obj.get("jsonUrl") or result_url_obj.get("json_url")
                elif isinstance(result_url_obj, str):
                    json_url = result_url_obj
                else:
                    json_url = None
                if not json_url:
                    raise RuntimeError(f"PaddleOCR 任务完成但缺少 resultUrl.jsonUrl: {str(poll_data)[:300]}")

                res_resp = await client.get(json_url)
                if res_resp.status_code >= 400:
                    raise RuntimeError(
                        f"PaddleOCR 结果拉取失败 (HTTP {res_resp.status_code}): {res_resp.text[:300]}"
                    )
                extracted_md, page_count = _extract_paddleocr_markdown_from_jsonl(res_resp.text)
                return extracted_md, (page_count or 1)

            if state in ("failed", "error", "canceled", "cancelled"):
                err_detail = poll_data.get("errorMsg") or poll_data.get("message") or state
                raise RuntimeError(f"PaddleOCR 解析任务失败: {err_detail}")

            if time.monotonic() >= deadline:
                raise TimeoutError(f"PaddleOCR 解析超时（>{int(max_wait)}s，jobId={job_id}）")

            await asyncio.sleep(poll_interval)


# ====================================
# 硅基流动免费双 ASR 客户端
# 主用：XingChenAGI/XingChenGSR-V1.0
# 自动备援：FunAudioLLM/SenseVoiceSmall
# ====================================
async def call_siliconflow_asr(
    audio_bytes: bytes,
    filename: str,
    mime_type: str = "audio/webm",
) -> dict[str, Any]:
    """
    直调硅基流动免费双 ASR 接口（先 XingChenGSR-V1.0，失败/超时/非200 自动切换 SenseVoiceSmall）。
    返回 {"text": str, "model_used": str, "duration_ms": int}。
    """
    api_key = (os.getenv("SILICONFLOW_API_KEY") or getattr(settings, "SILICONFLOW_API_KEY", "") or "").strip()
    if not api_key:
        raise RuntimeError("未配置 SILICONFLOW_API_KEY，无法执行语音转文字")

    base_url = (
        os.getenv("SILICONFLOW_API_BASE")
        or getattr(settings, "SILICONFLOW_API_BASE", SILICONFLOW_DEFAULT_BASE)
        or SILICONFLOW_DEFAULT_BASE
    ).strip().rstrip("/")
    endpoint = f"{base_url}/audio/transcriptions"

    primary_model = (
        os.getenv("SILICONFLOW_ASR_PRIMARY_MODEL")
        or getattr(settings, "SILICONFLOW_ASR_PRIMARY_MODEL", SILICONFLOW_ASR_PRIMARY)
        or SILICONFLOW_ASR_PRIMARY
    ).strip()
    fallback_model = (
        os.getenv("SILICONFLOW_ASR_FALLBACK_MODEL")
        or getattr(settings, "SILICONFLOW_ASR_FALLBACK_MODEL", SILICONFLOW_ASR_FALLBACK)
        or SILICONFLOW_ASR_FALLBACK
    ).strip()

    models_chain = [primary_model]
    if fallback_model and fallback_model != primary_model:
        models_chain.append(fallback_model)

    clean_mime = _clean_mime(mime_type)
    safe_name = sanitize_filename(filename, fallback_ext=_MIME_TO_EXT.get(clean_mime, ".webm"))
    headers = {"Authorization": f"Bearer {api_key}"}

    last_error = "未知错误"
    for idx, model_name in enumerate(models_chain):
        timeout_sec = 25.0 if idx == 0 else 45.0
        t0 = time.monotonic()
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(timeout_sec, connect=10.0)) as client:
                resp = await client.post(
                    endpoint,
                    headers=headers,
                    files={"file": (safe_name, audio_bytes, clean_mime)},
                    data={"model": model_name},
                )
            duration_ms = int((time.monotonic() - t0) * 1000)
            if resp.status_code == 200:
                try:
                    payload = resp.json()
                    text = str(payload.get("text") or "").strip()
                except ValueError:
                    text = resp.text.strip()
                return {
                    "text": text,
                    "model_used": model_name,
                    "duration_ms": duration_ms,
                }
            last_error = f"{model_name} HTTP {resp.status_code}: {resp.text[:240]}"
            logger.warning("SiliconFlow ASR 主/备模型失败，准备回退: %s", last_error)
        except Exception as exc:
            last_error = f"{model_name} 异常: {exc}"
            logger.warning("SiliconFlow ASR 调用异常，准备回退: %s", last_error)

    raise RuntimeError(f"硅基流动双 ASR 转写均失败: {last_error}")


async def transcribe_audio_bytes(
    data: bytes,
    filename: str,
    mime_type: str,
    user: Optional[Any],
    owner_ip: Optional[str],
    db: Optional[AsyncSession] = None,
) -> dict[str, Any]:
    """
    校验音频格式、分层大小与每日配额后执行硅基流动免费双 ASR。
    返回 {"text": str, "model_used": str, "duration_ms": int}。
    """
    _, _, safe_name, clean_mime = classify_and_validate_file(
        filename,
        mime_type,
        require_audio=True,
    )
    await _enforce_quota(
        size_bytes=len(data),
        user=user,
        owner_ip=owner_ip,
        db=db,
    )
    try:
        result = await call_siliconflow_asr(data, safe_name, clean_mime)
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    _increment_asr_daily_count(user, owner_ip)
    return result


# ====================================
# 附件保存、异步解析调度与权限检查
# ====================================
async def parse_attachment_now(
    attachment_id: str,
    db_session_maker: Optional[Any] = None,
) -> Optional[ChatAttachment]:
    """
    执行单个待解析附件的 OCR / ASR 解析并写回数据库。
    后台任务调用此函数，单测也可直接 await。
    """
    maker = db_session_maker or async_session_maker
    async with maker() as db:
        result = await db.execute(
            select(ChatAttachment).where(ChatAttachment.id == attachment_id)
        )
        att = result.scalar_one_or_none()
        if not att:
            return None

        try:
            if att.kind in ("image", "pdf"):
                model_name = (
                    os.getenv("PADDLEOCR_MODEL")
                    or getattr(settings, "PADDLEOCR_MODEL", PADDLEOCR_DEFAULT_MODEL)
                    or PADDLEOCR_DEFAULT_MODEL
                )
                extracted_text, page_count = await parse_with_paddleocr(
                    att.storage_path,
                    att.filename,
                    att.mime_type,
                )
                att.extracted_text = extracted_text
                att.page_count = page_count
                att.token_estimate = estimate_tokens(extracted_text)
                att.parse_engine = model_name
                att.parse_status = "ready"
                att.error_msg = None
            elif att.kind == "audio":
                raw_bytes = await asyncio.to_thread(Path(att.storage_path).read_bytes)
                asr_res = await call_siliconflow_asr(raw_bytes, att.filename, att.mime_type)
                extracted_text = str(asr_res.get("text") or "").strip()
                att.extracted_text = extracted_text
                att.page_count = None
                att.token_estimate = estimate_tokens(extracted_text)
                att.parse_engine = str(asr_res.get("model_used") or SILICONFLOW_ASR_PRIMARY)
                att.parse_status = "ready"
                att.error_msg = None
            else:
                extracted_text, page_count, engine = await asyncio.to_thread(
                    parse_local_document,
                    att.storage_path,
                    att.filename,
                )
                att.extracted_text = extracted_text
                att.page_count = page_count
                att.token_estimate = estimate_tokens(extracted_text)
                att.parse_engine = engine
                att.parse_status = "ready"
                att.error_msg = None
        except Exception as exc:
            logger.exception("解析附件失败 attachment_id=%s kind=%s", attachment_id, att.kind)
            att.parse_status = "failed"
            att.error_msg = str(exc)[:1000]

        await db.commit()
        await db.refresh(att)
        return att


def _spawn_parse_task(attachment_id: str, db_session_maker: Optional[Any] = None) -> asyncio.Task:
    task = asyncio.create_task(
        parse_attachment_now(attachment_id, db_session_maker=db_session_maker),
        name=f"parse-attachment-{attachment_id[:8]}",
    )
    _active_parse_tasks.add(task)
    task.add_done_callback(_active_parse_tasks.discard)
    return task


async def save_and_schedule_attachment(
    db: AsyncSession,
    *,
    file_bytes: bytes,
    filename: str,
    mime_type: str,
    user: Optional[Any] = None,
    owner_ip: Optional[str] = None,
    session_id: Optional[str] = None,
    scope: str = "chat",
    db_session_maker: Optional[Any] = None,
    schedule_background: bool = True,
) -> ChatAttachment:
    """
    校验文件类型/配额、落盘保存、创建 ChatAttachment 记录：
    - 本地文档/代码（kind="document"）：立即同步解析完成，返回 parse_status="ready"
    - 图片/PDF/音频：标记 parse_status="running" 并派发后台异步解析任务立即返回
    """
    kind, ext, safe_name, clean_mime = classify_and_validate_file(filename, mime_type)
    _, _, _, is_ephemeral = await _enforce_quota(
        size_bytes=len(file_bytes),
        user=user,
        owner_ip=owner_ip,
        db=db,
    )

    ttl_hours = int(
        os.getenv("CHAT_EPHEMERAL_TTL_HOURS")
        or getattr(settings, "CHAT_EPHEMERAL_TTL_HOURS", EPHEMERAL_TTL_HOURS)
        or EPHEMERAL_TTL_HOURS
    )
    expires_at = (datetime.utcnow() + timedelta(hours=ttl_hours)) if is_ephemeral else None

    att_id = str(uuid.uuid4())
    root = resolve_chat_upload_root()
    bucket = "ephemeral" if is_ephemeral else "permanent"
    day_dir = os.path.join(root, bucket, _today_utc_str())
    os.makedirs(day_dir, exist_ok=True)
    storage_path = os.path.join(day_dir, f"{att_id}{ext}")

    await asyncio.to_thread(Path(storage_path).write_bytes, file_bytes)

    normalized_scope = scope if scope in ("chat", "agent") else "chat"
    att = ChatAttachment(
        id=att_id,
        session_id=session_id,
        scope=normalized_scope,
        user_id=int(user.id) if (user is not None and getattr(user, "id", None) is not None) else None,
        owner_ip=owner_ip,
        kind=kind,
        filename=safe_name,
        mime_type=clean_mime,
        size_bytes=len(file_bytes),
        storage_path=storage_path,
        public_url=f"/api/v1/chat/attachments/{att_id}/raw",
        parse_status="pending",
        is_ephemeral=is_ephemeral,
        expires_at=expires_at,
    )

    if kind == "document":
        try:
            extracted_text, page_count, engine = await asyncio.to_thread(
                parse_local_document,
                storage_path,
                safe_name,
            )
            att.extracted_text = extracted_text
            att.page_count = page_count
            att.token_estimate = estimate_tokens(extracted_text)
            att.parse_engine = engine
            att.parse_status = "ready"
            att.error_msg = None
        except Exception as exc:
            att.parse_status = "failed"
            att.error_msg = str(exc)[:1000]
        db.add(att)
        await db.commit()
        await db.refresh(att)
        return att

    # 图片 / PDF / 音频走异步解析
    att.parse_status = "running"
    att.parse_engine = (
        (os.getenv("PADDLEOCR_MODEL") or getattr(settings, "PADDLEOCR_MODEL", PADDLEOCR_DEFAULT_MODEL))
        if kind in ("image", "pdf")
        else (os.getenv("SILICONFLOW_ASR_PRIMARY_MODEL") or getattr(settings, "SILICONFLOW_ASR_PRIMARY_MODEL", SILICONFLOW_ASR_PRIMARY))
    )
    db.add(att)
    await db.commit()
    await db.refresh(att)

    if schedule_background:
        _spawn_parse_task(att.id, db_session_maker=db_session_maker)
    return att


def check_attachment_access(
    att: Optional[ChatAttachment],
    user: Optional[Any],
    owner_ip: Optional[str],
) -> bool:
    """
    校验附件访问权限：
    - admin / super_admin 始终放行
    - 匿名临时附件已过期则拒绝
    - 已绑定 user_id 的附件必须匹配当前登录用户
    - 匿名附件必须匹配上传时的 owner_ip
    """
    if att is None:
        return False
    if _is_admin_user(user):
        return True
    if att.is_ephemeral and att.expires_at is not None and att.expires_at < datetime.utcnow():
        return False
    if att.user_id is not None:
        return (
            user is not None
            and getattr(user, "id", None) is not None
            and int(user.id) == int(att.user_id)
        )
    return bool(att.owner_ip) and bool(owner_ip) and att.owner_ip == owner_ip


def serialize_attachment(att: ChatAttachment) -> dict[str, Any]:
    """将 ChatAttachment 转为标准 API/元数据字典（不含敏感磁盘路径）。"""
    return {
        "id": att.id,
        "session_id": att.session_id,
        "scope": att.scope,
        "filename": att.filename,
        "kind": att.kind,
        "mime_type": att.mime_type,
        "size_bytes": att.size_bytes,
        "parse_status": att.parse_status,
        "parse_engine": att.parse_engine,
        "token_estimate": att.token_estimate,
        "page_count": att.page_count,
        "error_msg": att.error_msg,
        "is_ephemeral": bool(att.is_ephemeral),
        "expires_at": att.expires_at.isoformat() if att.expires_at else None,
        "preview_url": att.public_url or f"/api/v1/chat/attachments/{att.id}/raw",
        "created_at": att.created_at.isoformat() if att.created_at else None,
    }


def build_attachments_context(
    attachments: Sequence[ChatAttachment],
    *,
    max_chars_per_file: int = 24_000,
    max_total_chars: int = 80_000,
) -> tuple[str, int, list[dict[str, Any]]]:
    """
    将已就绪附件格式化为结构化上下文块：
    <attached_file name="..." kind="..." engine="...">...</attached_file>
    返回 (context_block, total_attachment_tokens, attachment_summaries)。
    """
    blocks: list[str] = []
    summaries: list[dict[str, Any]] = []
    remaining_chars = max_total_chars

    for att in attachments:
        if att.parse_status != "ready":
            continue
        summaries.append(serialize_attachment(att))

        raw_text = (att.extracted_text or "").strip()
        if not raw_text:
            raw_text = "(文件内容为空或未识别出文本)"

        budget = min(max_chars_per_file, max(0, remaining_chars))
        if budget <= 0:
            snippet = f"...[超出总上下文配额，已省略 {len(raw_text)} 字符]..."
        elif len(raw_text) > budget:
            snippet = f"{raw_text[:budget]}\n...[内容已截断，原长 {len(raw_text)} 字符]..."
            remaining_chars = max(0, remaining_chars - budget)
        else:
            snippet = raw_text
            remaining_chars = max(0, remaining_chars - len(raw_text))

        safe_name = html.escape(att.filename or "attachment", quote=True)
        safe_kind = html.escape(att.kind or "document", quote=True)
        safe_engine = html.escape(att.parse_engine or "unknown", quote=True)
        blocks.append(
            f'<attached_file name="{safe_name}" kind="{safe_kind}" engine="{safe_engine}">\n'
            f"{snippet}\n"
            f"</attached_file>"
        )

    context_block = "\n\n".join(blocks)
    total_tokens = estimate_tokens(context_block) if context_block else 0
    return context_block, total_tokens, summaries


# ====================================
# 匿名 24h 临时数据物理清理引擎
# ====================================
async def purge_expired_ephemeral_data(db_session_maker: Optional[Any] = None) -> dict[str, int]:
    """
    物理清理已过期的匿名临时数据：
    1. 先删除磁盘上已过期 ephemeral chat_attachments 对应的物理文件；
    2. 再删除过期 chat_attachments 数据库行；
    3. 再删除过期 ephemeral chat_sessions 及其关联 chat_messages。
    """
    maker = db_session_maker or async_session_maker
    now = datetime.utcnow()

    files_deleted = 0
    attachments_deleted = 0
    sessions_deleted = 0
    messages_deleted = 0

    async with maker() as db:
        # 1. 查找并物理删除过期附件文件 + DB 行
        att_rows = (
            await db.execute(
                select(ChatAttachment).where(
                    and_(
                        ChatAttachment.is_ephemeral.is_(True),
                        ChatAttachment.expires_at.is_not(None),
                        ChatAttachment.expires_at < now,
                    )
                )
            )
        ).scalars().all()

        expired_att_ids: list[str] = []
        for att in att_rows:
            expired_att_ids.append(att.id)
            path = (att.storage_path or "").strip()
            if path and os.path.isfile(path):
                try:
                    os.remove(path)
                    files_deleted += 1
                    # 若当天日期子目录已空则顺带清理
                    parent = os.path.dirname(path)
                    with suppress(OSError):
                        if parent and os.path.isdir(parent) and not os.listdir(parent):
                            if os.path.basename(parent) not in ("ephemeral", "permanent"):
                                os.rmdir(parent)
                except OSError as exc:
                    logger.warning("物理删除过期附件文件失败 path=%s err=%s", path, exc)

        if expired_att_ids:
            del_att_res = await db.execute(
                delete(ChatAttachment).where(ChatAttachment.id.in_(expired_att_ids))
            )
            attachments_deleted = int(del_att_res.rowcount or len(expired_att_ids))

        # 2. 查找并删除过期匿名会话（先显式删消息，防止 SQLite 未开 foreign_keys 时残留孤儿消息）
        expired_session_ids = [
            row[0]
            for row in (
                await db.execute(
                    select(ChatSession.id).where(
                        and_(
                            ChatSession.is_ephemeral.is_(True),
                            ChatSession.expires_at.is_not(None),
                            ChatSession.expires_at < now,
                        )
                    )
                )
            ).all()
        ]

        if expired_session_ids:
            # 顺手清理挂载在这些会话下但尚未到期的孤儿附件文件与行
            orphan_atts = (
                await db.execute(
                    select(ChatAttachment).where(
                        ChatAttachment.session_id.in_(expired_session_ids)
                    )
                )
            ).scalars().all()
            orphan_ids: list[str] = []
            for att in orphan_atts:
                orphan_ids.append(att.id)
                path = (att.storage_path or "").strip()
                if path and os.path.isfile(path):
                    with suppress(OSError):
                        os.remove(path)
                        files_deleted += 1
            if orphan_ids:
                res_orphan = await db.execute(
                    delete(ChatAttachment).where(ChatAttachment.id.in_(orphan_ids))
                )
                attachments_deleted += int(res_orphan.rowcount or len(orphan_ids))

            del_msg_res = await db.execute(
                delete(ChatMessage).where(ChatMessage.session_id.in_(expired_session_ids))
            )
            messages_deleted = int(del_msg_res.rowcount or 0)

            del_sess_res = await db.execute(
                delete(ChatSession).where(ChatSession.id.in_(expired_session_ids))
            )
            sessions_deleted = int(del_sess_res.rowcount or len(expired_session_ids))

        await db.commit()

    return {
        "files_deleted": files_deleted,
        "attachments_deleted": attachments_deleted,
        "sessions_deleted": sessions_deleted,
        "messages_deleted": messages_deleted,
    }


async def _ephemeral_purge_loop(interval_seconds: int) -> None:
    """后台每 30 分钟运行一次的容错匿名数据清理循环。"""
    # 启动后稍等 15 秒再执行首次清理，避免阻塞应用冷启动
    await asyncio.sleep(15)
    while True:
        try:
            stats = await purge_expired_ephemeral_data()
            if any(stats.values()):
                logger.info("24h 临时对话/附件物理清理完成: %s", stats)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning("24h 临时对话/附件清理周期异常（已忽略，下周期重试）: %s", exc)
        await asyncio.sleep(interval_seconds)


def start_ephemeral_purge_worker(interval_seconds: Optional[int] = None) -> None:
    """在 FastAPI lifespan 中启动 24h 临时数据定时清理协程。"""
    global _purge_worker_task
    if _purge_worker_task is not None and not _purge_worker_task.done():
        return
    interval = int(
        interval_seconds
        or os.getenv("CHAT_EPHEMERAL_PURGE_INTERVAL_SECONDS")
        or getattr(settings, "CHAT_EPHEMERAL_PURGE_INTERVAL_SECONDS", DEFAULT_PURGE_INTERVAL_SECONDS)
        or DEFAULT_PURGE_INTERVAL_SECONDS
    )
    interval = max(60, interval)
    _purge_worker_task = asyncio.create_task(
        _ephemeral_purge_loop(interval),
        name="ephemeral-chat-purge-worker",
    )


async def stop_ephemeral_purge_worker() -> None:
    """应用关闭时优雅取消定时清理协程。"""
    global _purge_worker_task
    task = _purge_worker_task
    _purge_worker_task = None
    if task is not None and not task.done():
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task
