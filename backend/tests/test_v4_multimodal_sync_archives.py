"""Phase 1 QA & Security Verification Suite: v4 Dual-AI Multimodal, Sync & Knowledge Archives.

100% offline, deterministic, zero secrets, zero production DB mutation.

Coverage (ai_multimodal_sync_and_archives_plan.md Section 4.1):
1. Multimodal Parsing, Dual Free ASR, Quotas & Access Control:
   - Mocked Baidu `PaddleOCR-VL-1.8` async job (`submit -> running -> done -> JSONL markdown`
     multi-page join with tables + LaTeX, `Authorization: bearer ...`, `useChartRecognition: True`)
   - Local `.md`, `.py`, and `.docx` (paragraphs + Markdown table) synchronous parsing
   - Mocked SiliconFlow dual free ASR: primary `XingChenAGI/XingChenGSR-V1.0` success +
     automatic fallback to `FunAudioLLM/SenseVoiceSmall` on primary failure/503
   - Tiered file size & daily quota limits (guest 5MB/5, user 15MB/30, admin 25MB/200)
   - Cross-owner 403 protection on `/attachments/{id}` & `/attachments/{id}/raw` with
     `X-Content-Type-Options: nosniff` + `scope="agent"` admin-only guard
2. 24h Guest Ephemeral TTL & Login Bidirectional Sync + Community Read-Only Audit:
   - Guest session & attachment marked `is_ephemeral=True, expires_at=+24h`, stored in `ephemeral/`
   - `purge_expired_ephemeral_data()` physically deletes expired files on disk + DB rows +
     expired guest sessions/messages while leaving permanent logged-in sessions/attachments intact
   - `GET /api/v1/chat/sessions/mine`: 401 for guest, ordered non-ephemeral sessions for logged-in user
   - Admin `GET /api/v1/agent/sessions?scope=mine` merges `AgentSession` (`source="admin"`) and
     admin's own `ChatSession` (`source="frontend_sync"`), sorted by `updated_at DESC`
   - Admin bidirectional continuation via `POST /api/v1/agent/chat` on `frontend_sync` writes
     directly back to `chat_messages` & updates `chat_sessions` (visible in `/chat/session/{id}/history`)
   - Admin `scope=community` lists other users' non-ephemeral chats strictly read-only
     (`source="community_chat", is_read_only_audit=True`); `POST /agent/chat`, `PATCH`, `DELETE`
     on community sessions strictly return `HTTP 403`
3. Dual Toggles, Zero-Key Sandbox Web Proxy, SSRF Guard & 500K Context:
   - `enable_thinking` passes `thinking: {"type": "enabled"|"disabled"}` in both `arag_agent` and
     `sandbox_server` (`budget_tokens: 4096`)
   - `enable_web_search=False` registers 6 tools in `arag_agent` & omits web tools in `sandbox_server`;
     `enable_web_search=True` enables read-only `web_search_live` & `web_fetch_url` with SSRF
     blocking (`127.0.0.1`, `169.254.169.254`, private RFC1918 IPs, `localhost`, container hosts, `file://`)
   - Internal proxy `/api/v1/agent/internal/web-{search,fetch}` returns 503 when token unset,
     401 when missing/invalid `X-Sandbox-Token`, 400 on SSRF URLs, 200 with valid token
   - `deploy_backend.sh` sandbox `SB_ENVF` allowlist NEVER leaks `SILICONFLOW_API_KEY`,
     `PADDLEOCR_API_TOKEN`, `DEEPSEEK_API_KEY`, `ANYSEARCH_API_KEYS`, `JWT_SECRET_KEY`, `SMTP_*`
   - `context_usage` reports `max_context_tokens == 500000` and accurate `usage_ratio` on both ends
4. Knowledge Archives API:
   - `GET /api/v1/stats/archives-overview` returns 6-domain counts, 365-day CST heatmap, descending
     years, streak/active days, and supports ETag / `304 Not Modified`
   - `GET /api/v1/stats/random-pick` returns valid BrowserRouter URL (`/articles/...` or `/hotspots/...`,
     zero `/#/`), `Cache-Control` containing `no-store`, and 404 when corpus is empty
"""

from __future__ import annotations

import asyncio
import importlib.util
import io
import json
import os
import re
import sys
import zipfile
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Dict, List, Optional, Tuple
from unittest.mock import AsyncMock, patch

import httpx
import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.cache import local_cache
from app.core.database import Base, get_db
from app.core.ratelimit import _buckets as RATELIMIT_BUCKETS
from app.core.security import create_access_token, get_password_hash
from app.main import app
from app.models.agent import AgentMessage, AgentSession
from app.models.article import Article
from app.models.chat import ChatMessage, ChatQaCache, ChatSession
from app.models.chat_attachment import ChatAttachment
from app.models.forum import ForumCategory, ForumThread
from app.models.hot_topic import HotTopic
from app.models.prompt import Prompt
from app.models.user import User
from app.services import arag_agent, chat_media_service
from app.services.agent import service as agent_service_mod

CST = timezone(timedelta(hours=8))


# ===========================================================================
# Helpers
# ===========================================================================


def _load_sandbox_server():
    sandbox_path = REPO_ROOT / "sandbox" / "sandbox_server.py"
    assert sandbox_path.is_file(), f"Missing {sandbox_path}"
    spec = importlib.util.spec_from_file_location("sandbox_server_qa_v4", sandbox_path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _make_sample_docx_bytes(paragraphs: List[str], table_rows: List[List[str]]) -> bytes:
    """Build a valid minimal .docx archive in memory (zero external deps)."""
    w_ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    p_xml = "".join(
        f'<w:p><w:r><w:t>{text}</w:t></w:r></w:p>' for text in paragraphs
    )
    rows_xml = ""
    for row in table_rows:
        cells_xml = "".join(
            f'<w:tc><w:p><w:r><w:t>{cell}</w:t></w:r></w:p></w:tc>' for cell in row
        )
        rows_xml += f"<w:tr>{cells_xml}</w:tr>"
    tbl_xml = f"<w:tbl>{rows_xml}</w:tbl>" if table_rows else ""
    doc_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<w:document xmlns:w="{w_ns}"><w:body>{p_xml}{tbl_xml}</w:body></w:document>'
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("word/document.xml", doc_xml.encode("utf-8"))
    return buf.getvalue()


def _parse_sse_events(raw_body: str) -> List[Tuple[str, Dict[str, Any]]]:
    events: List[Tuple[str, Dict[str, Any]]] = []
    event_name = ""
    data_lines: List[str] = []
    for raw_line in raw_body.splitlines():
        line = raw_line.rstrip("\r")
        if line.startswith("event:"):
            event_name = line[6:].strip()
        elif line.startswith("data:"):
            data_lines.append(line[5:].strip())
        elif line == "":
            if event_name and data_lines:
                payload_str = "\n".join(data_lines)
                try:
                    payload = json.loads(payload_str)
                except json.JSONDecodeError:
                    payload = {"raw": payload_str}
                events.append((event_name, payload))
            event_name = ""
            data_lines = []
    if event_name and data_lines:
        payload_str = "\n".join(data_lines)
        try:
            payload = json.loads(payload_str)
        except json.JSONDecodeError:
            payload = {"raw": payload_str}
        events.append((event_name, payload))
    return events


@asynccontextmanager
async def _isolated_v4_env(tmp_path: Path):
    """Isolated temp SQLite DB + temp upload dir + clean rate-limit & ASR counters."""
    db_file = tmp_path / "blog_v4_test.db"
    upload_dir = tmp_path / "chat_uploads"
    upload_dir.mkdir(parents=True, exist_ok=True)

    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", future=True)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_maker = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def override_get_db():
        async with session_maker() as session:
            yield session

    RATELIMIT_BUCKETS.clear()
    chat_media_service.reset_asr_daily_counts()
    local_cache.delete("stats:archives_overview")

    app.dependency_overrides[get_db] = override_get_db
    try:
        with (
            patch.dict(os.environ, {"CHAT_UPLOAD_DIR": str(upload_dir)}, clear=False),
            patch.object(chat_media_service, "async_session_maker", session_maker),
        ):
            transport = ASGITransport(app=app)
            async with AsyncClient(transport=transport, base_url="http://testserver") as client:
                yield client, session_maker, upload_dir
    finally:
        app.dependency_overrides.pop(get_db, None)
        RATELIMIT_BUCKETS.clear()
        chat_media_service.reset_asr_daily_counts()
        local_cache.delete("stats:archives_overview")
        await engine.dispose()


async def _seed_users(session_maker) -> Dict[str, Any]:
    """Create admin, user_a, user_b and return objects + Bearer auth headers."""
    async with session_maker() as db:
        pw = await get_password_hash("StrongPass!123")
        admin = User(
            username="admin_v4",
            email="admin_v4@example.com",
            password_hash=pw,
            display_name="站长管理员",
            role="super_admin",
            status="active",
            email_verified=True,
        )
        user_a = User(
            username="alice_v4",
            email="alice_v4@example.com",
            password_hash=pw,
            display_name="爱丽丝",
            role="user",
            status="active",
            email_verified=True,
        )
        user_b = User(
            username="bob_v4",
            email="bob_v4@example.com",
            password_hash=pw,
            display_name="鲍勃",
            role="user",
            status="active",
            email_verified=True,
        )
        db.add_all([admin, user_a, user_b])
        await db.commit()
        await db.refresh(admin)
        await db.refresh(user_a)
        await db.refresh(user_b)

    return {
        "admin": admin,
        "user_a": user_a,
        "user_b": user_b,
        "admin_headers": {"Authorization": f"Bearer {create_access_token({'sub': str(admin.id)})}"},
        "user_a_headers": {"Authorization": f"Bearer {create_access_token({'sub': str(user_a.id)})}"},
        "user_b_headers": {"Authorization": f"Bearer {create_access_token({'sub': str(user_b.id)})}"},
    }


# ===========================================================================
# 1. Multimodal Parsing (PaddleOCR-VL-1.8, Local Docs, SiliconFlow Dual ASR,
#    Tiered Quotas, Cross-Owner 403 & X-Content-Type-Options: nosniff)
# ===========================================================================


def test_paddleocr_vl_18_async_job_submit_poll_and_multipage_jsonl(tmp_path: Path):
    """Mock Baidu PaddleOCR-VL-1.8 submit -> running -> done -> 2-page JSONL markdown join."""

    async def _run():
        async with _isolated_v4_env(tmp_path) as (client, session_maker, _upload_dir):
            users = await _seed_users(session_maker)
            calls: List[Tuple[str, str, Dict[str, Any]]] = []
            poll_count = {"n": 0}

            page1_line = json.dumps(
                {
                    "result": {
                        "layoutParsingResults": [
                            {
                                "markdown": {
                                    "text": "# Page 1 Title\n\n| Metric | Value |\n| --- | --- |\n| F1 | 94.2 |"
                                }
                            }
                        ]
                    }
                },
                ensure_ascii=False,
            )
            page2_line = json.dumps(
                {
                    "result": {
                        "layoutParsingResults": [
                            {
                                "markdown": {
                                    "text": "## Page 2 Formula\n\n$$\\mathcal{L} = -\\sum y_i \\log p_i$$"
                                }
                            }
                        ]
                    }
                },
                ensure_ascii=False,
            )
            jsonl_body = f"{page1_line}\n{page2_line}\n"

            class _FakeResp:
                def __init__(self, status_code: int, body: Any):
                    self.status_code = status_code
                    self._body = body
                    self.text = body if isinstance(body, str) else json.dumps(body, ensure_ascii=False)

                def json(self):
                    return self._body if not isinstance(self._body, str) else json.loads(self._body)

            class _FakeAsyncClient:
                def __init__(self, *args, **kwargs):
                    pass

                async def __aenter__(self):
                    return self

                async def __aexit__(self, exc_type, exc, tb):
                    return False

                async def post(self, url, headers=None, files=None, data=None, **kwargs):
                    calls.append(("POST", url, {"headers": headers, "data": data}))
                    return _FakeResp(200, {"data": {"jobId": "job_ocr_vl18_999"}})

                async def get(self, url, headers=None, **kwargs):
                    calls.append(("GET", url, {"headers": headers}))
                    if url.endswith("/job_ocr_vl18_999"):
                        poll_count["n"] += 1
                        if poll_count["n"] == 1:
                            return _FakeResp(200, {"data": {"state": "running"}})
                        return _FakeResp(
                            200,
                            {
                                "data": {
                                    "state": "done",
                                    "resultUrl": {"jsonUrl": "https://mock-ocr.example/out/res.jsonl"},
                                }
                            },
                        )
                    if url == "https://mock-ocr.example/out/res.jsonl":
                        return _FakeResp(200, jsonl_body)
                    raise AssertionError(f"Unexpected GET {url}")

            fake_pdf = b"%PDF-1.4\n%fake-pdf-content-for-ocr-test\n%%EOF"
            with (
                patch.dict(
                    os.environ,
                    {
                        "PADDLEOCR_API_TOKEN": "mock-paddle-token-for-test",
                        "PADDLEOCR_MODEL": "PaddleOCR-VL-1.8",
                    },
                    clear=False,
                ),
                patch.object(chat_media_service.httpx, "AsyncClient", _FakeAsyncClient),
                patch.object(chat_media_service, "PADDLEOCR_POLL_INTERVAL_SECONDS", 0.01),
            ):
                async with session_maker() as db:
                    att = await chat_media_service.save_and_schedule_attachment(
                        db,
                        file_bytes=fake_pdf,
                        filename="paper.pdf",
                        mime_type="application/pdf",
                        user=users["user_a"],
                        owner_ip="198.51.100.10",
                        scope="chat",
                        schedule_background=False,
                    )
                    assert att.kind == "pdf"
                    assert att.parse_status == "running"
                    assert att.is_ephemeral is False
                    assert att.expires_at is None

                parsed = await chat_media_service.parse_attachment_now(
                    att.id, db_session_maker=session_maker
                )
                assert parsed is not None
                assert parsed.parse_status == "ready"
                assert parsed.parse_engine == "PaddleOCR-VL-1.8"
                assert parsed.page_count == 2
                assert parsed.token_estimate > 0
                assert "--- Page 1 ---" in (parsed.extracted_text or "")
                assert "--- Page 2 ---" in (parsed.extracted_text or "")
                assert "| F1 | 94.2 |" in (parsed.extracted_text or "")
                assert "\\mathcal{L}" in (parsed.extracted_text or "")

                # Verify OCR submit request contract
                post_calls = [c for c in calls if c[0] == "POST"]
                assert len(post_calls) == 1
                assert post_calls[0][2]["headers"]["Authorization"] == "bearer mock-paddle-token-for-test"
                assert post_calls[0][2]["data"]["model"] == "PaddleOCR-VL-1.8"
                opt_payload = json.loads(post_calls[0][2]["data"]["optionalPayload"])
                assert opt_payload["useChartRecognition"] is True
                assert poll_count["n"] == 2

                # Verify status endpoint returns ready attachment
                status_resp = await client.get(
                    f"/api/v1/chat/attachments/{att.id}",
                    headers=users["user_a_headers"],
                )
                assert status_resp.status_code == 200
                body = status_resp.json()
                assert body["parse_status"] == "ready"
                assert body["page_count"] == 2
                assert body["parse_engine"] == "PaddleOCR-VL-1.8"

    asyncio.run(_run())


def test_local_document_parsing_md_py_and_docx(tmp_path: Path):
    """Local .md, .py, and .docx (paragraphs + Markdown table) parse synchronously to ready."""

    async def _run():
        async with _isolated_v4_env(tmp_path) as (client, session_maker, _upload_dir):
            users = await _seed_users(session_maker)

            # 1. Markdown upload
            md_bytes = "# 架构说明\n\nAgentic-SAG2 使用零向量多跳超图检索。\n".encode("utf-8")
            r_md = await client.post(
                "/api/v1/chat/attachments/upload",
                headers=users["user_a_headers"],
                files={"file": ("arch.md", md_bytes, "text/markdown")},
                data={"scope": "chat"},
            )
            assert r_md.status_code == 200, r_md.text
            md_data = r_md.json()
            assert md_data["kind"] == "document"
            assert md_data["parse_status"] == "ready"
            assert md_data["parse_engine"] == "local-text"
            assert md_data["token_estimate"] > 0

            # 2. Python upload
            py_bytes = b"def add(a: int, b: int) -> int:\n    return a + b\n"
            r_py = await client.post(
                "/api/v1/chat/attachments/upload",
                headers=users["user_a_headers"],
                files={"file": ("calc.py", py_bytes, "text/x-python")},
            )
            assert r_py.status_code == 200, r_py.text
            py_data = r_py.json()
            assert py_data["parse_status"] == "ready"
            assert py_data["parse_engine"] == "local-text"

            # 3. DOCX upload (with paragraphs + table)
            docx_bytes = _make_sample_docx_bytes(
                paragraphs=["项目复盘报告", "第二段重点指标总结"],
                table_rows=[["模块", "延迟"], ["SAG2", "42ms"], ["ASR", "1.2s"]],
            )
            r_docx = await client.post(
                "/api/v1/chat/attachments/upload",
                headers=users["user_a_headers"],
                files={
                    "file": (
                        "report.docx",
                        docx_bytes,
                        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    )
                },
            )
            assert r_docx.status_code == 200, r_docx.text
            docx_data = r_docx.json()
            assert docx_data["parse_status"] == "ready"
            assert docx_data["parse_engine"] == "local-docx"

            # Inspect persisted extracted_text + <attached_file> context wrapper
            async with session_maker() as db:
                atts = (
                    await db.execute(
                        select(ChatAttachment).where(
                            ChatAttachment.id.in_([md_data["id"], py_data["id"], docx_data["id"]])
                        )
                    )
                ).scalars().all()
                by_id = {a.id: a for a in atts}
                assert "Agentic-SAG2" in (by_id[md_data["id"]].extracted_text or "")
                assert "def add(" in (by_id[py_data["id"]].extracted_text or "")
                docx_text = by_id[docx_data["id"]].extracted_text or ""
                assert "项目复盘报告" in docx_text
                assert "| 模块 | 延迟 |" in docx_text
                assert "| SAG2 | 42ms |" in docx_text

                ctx_block, tok_est, summaries = chat_media_service.build_attachments_context(
                    [by_id[md_data["id"]], by_id[docx_data["id"]]]
                )
                assert '<attached_file name="arch.md" kind="document" engine="local-text">' in ctx_block
                assert '<attached_file name="report.docx" kind="document" engine="local-docx">' in ctx_block
                assert tok_est > 0
                assert len(summaries) == 2

            # 4. Disallowed extension (.exe) must return 400
            r_bad = await client.post(
                "/api/v1/chat/attachments/upload",
                headers=users["user_a_headers"],
                files={"file": ("malware.exe", b"MZ\x90\x00", "application/octet-stream")},
            )
            assert r_bad.status_code == 400

    asyncio.run(_run())


def test_siliconflow_dual_asr_primary_success_and_automatic_fallback(tmp_path: Path):
    """SiliconFlow ASR: primary XingChenGSR-V1.0 succeeds; on primary 503 auto-falls back to SenseVoiceSmall."""

    async def _run():
        async with _isolated_v4_env(tmp_path) as (client, session_maker, _upload_dir):
            users = await _seed_users(session_maker)
            called_models: List[str] = []
            mode = {"fail_primary": False}

            class _FakeResp:
                def __init__(self, status_code: int, payload: Any):
                    self.status_code = status_code
                    self._payload = payload
                    self.text = json.dumps(payload, ensure_ascii=False)

                def json(self):
                    return self._payload

            class _FakeAsrClient:
                def __init__(self, *args, **kwargs):
                    pass

                async def __aenter__(self):
                    return self

                async def __aexit__(self, exc_type, exc, tb):
                    return False

                async def post(self, url, headers=None, files=None, data=None, **kwargs):
                    assert url.endswith("/audio/transcriptions")
                    assert headers["Authorization"] == "Bearer mock-sf-key"
                    model_name = (data or {}).get("model", "")
                    called_models.append(model_name)
                    if model_name == "XingChenAGI/XingChenGSR-V1.0":
                        if mode["fail_primary"]:
                            return _FakeResp(503, {"error": "primary overloaded"})
                        return _FakeResp(200, {"text": "星辰免费模型转写成功"})
                    if model_name == "FunAudioLLM/SenseVoiceSmall":
                        return _FakeResp(200, {"text": "SenseVoiceSmall 自动容灾转写成功"})
                    raise AssertionError(f"Unexpected ASR model: {model_name}")

            fake_audio = b"RIFF\x24\x00\x00\x00WAVEfmt " + b"\x00" * 32
            with (
                patch.dict(
                    os.environ,
                    {
                        "SILICONFLOW_API_KEY": "mock-sf-key",
                        "SILICONFLOW_ASR_PRIMARY_MODEL": "XingChenAGI/XingChenGSR-V1.0",
                        "SILICONFLOW_ASR_FALLBACK_MODEL": "FunAudioLLM/SenseVoiceSmall",
                    },
                    clear=False,
                ),
                patch.object(chat_media_service.httpx, "AsyncClient", _FakeAsrClient),
            ):
                # Case A: primary succeeds
                r1 = await client.post(
                    "/api/v1/chat/asr",
                    headers=users["user_a_headers"],
                    files={"file": ("voice.wav", fake_audio, "audio/wav")},
                )
                assert r1.status_code == 200, r1.text
                d1 = r1.json()
                assert d1["text"] == "星辰免费模型转写成功"
                assert d1["model_used"] == "XingChenAGI/XingChenGSR-V1.0"
                assert isinstance(d1["duration_ms"], int) and d1["duration_ms"] >= 0
                assert called_models == ["XingChenAGI/XingChenGSR-V1.0"]

                # Case B: primary returns 503 -> automatic fallback to SenseVoiceSmall
                called_models.clear()
                mode["fail_primary"] = True
                r2 = await client.post(
                    "/api/v1/chat/asr",
                    headers=users["user_a_headers"],
                    files={"file": ("mic.webm", b"\x1a\x45\xdf\xa3" + b"\x00" * 20, "audio/webm")},
                )
                assert r2.status_code == 200, r2.text
                d2 = r2.json()
                assert d2["text"] == "SenseVoiceSmall 自动容灾转写成功"
                assert d2["model_used"] == "FunAudioLLM/SenseVoiceSmall"
                assert called_models == [
                    "XingChenAGI/XingChenGSR-V1.0",
                    "FunAudioLLM/SenseVoiceSmall",
                ]

                # Case C: non-audio file rejected with 400
                r_bad = await client.post(
                    "/api/v1/chat/asr",
                    headers=users["user_a_headers"],
                    files={"file": ("notes.txt", b"hello", "text/plain")},
                )
                assert r_bad.status_code == 400

    asyncio.run(_run())


def test_tiered_file_size_and_daily_quota_limits(tmp_path: Path):
    """Verify tiered limits: guest 5MB/5, user 15MB/30, admin 25MB/200."""

    async def _run():
        async with _isolated_v4_env(tmp_path) as (client, session_maker, upload_dir):
            users = await _seed_users(session_maker)
            guest_ip = "203.0.113.55"

            # --- Guest size limit (> 5MB -> 413) ---
            r_guest_big = await client.post(
                "/api/v1/chat/attachments/upload",
                headers={"X-Forwarded-For": guest_ip},
                files={"file": ("big.txt", b"a" * (5 * 1024 * 1024 + 1), "text/plain")},
            )
            assert r_guest_big.status_code == 413

            # --- Guest daily quota (5 allowed, 6th -> 429) ---
            for idx in range(5):
                r = await client.post(
                    "/api/v1/chat/attachments/upload",
                    headers={"X-Forwarded-For": guest_ip},
                    files={"file": (f"g{idx}.txt", f"guest-{idx}".encode(), "text/plain")},
                )
                assert r.status_code == 200, r.text
                assert r.json()["is_ephemeral"] is True
                assert r.json()["expires_at"] is not None

            r_guest_6th = await client.post(
                "/api/v1/chat/attachments/upload",
                headers={"X-Forwarded-For": guest_ip},
                files={"file": ("g5.txt", b"over-quota", "text/plain")},
            )
            assert r_guest_6th.status_code == 429

            # --- Regular User size limit (6MB ok, >15MB -> 413) & daily quota (30) ---
            r_user_6mb = await client.post(
                "/api/v1/chat/attachments/upload",
                headers={**users["user_a_headers"], "X-Forwarded-For": "203.0.113.60"},
                files={"file": ("u6mb.txt", b"u" * (6 * 1024 * 1024), "text/plain")},
            )
            assert r_user_6mb.status_code == 200, r_user_6mb.text
            assert r_user_6mb.json()["is_ephemeral"] is False

            r_user_big = await client.post(
                "/api/v1/chat/attachments/upload",
                headers={**users["user_a_headers"], "X-Forwarded-For": "203.0.113.61"},
                files={"file": ("u16mb.txt", b"u" * (15 * 1024 * 1024 + 1), "text/plain")},
            )
            assert r_user_big.status_code == 413

            # Seed 29 more today rows for user_a (1 already uploaded -> total 30)
            async with session_maker() as db:
                for i in range(29):
                    db.add(
                        ChatAttachment(
                            id=f"seed-user-att-{i}",
                            scope="chat",
                            user_id=users["user_a"].id,
                            kind="document",
                            filename=f"s{i}.txt",
                            mime_type="text/plain",
                            size_bytes=10,
                            storage_path=str(upload_dir / f"s{i}.txt"),
                            parse_status="ready",
                            is_ephemeral=False,
                        )
                    )
                await db.commit()

            r_user_31st = await client.post(
                "/api/v1/chat/attachments/upload",
                headers={**users["user_a_headers"], "X-Forwarded-For": "203.0.113.62"},
                files={"file": ("u31.txt", b"over", "text/plain")},
            )
            assert r_user_31st.status_code == 429

            # --- Admin size limit (16MB ok, >25MB -> 413) & daily quota (200) ---
            r_admin_16mb = await client.post(
                "/api/v1/chat/attachments/upload",
                headers={**users["admin_headers"], "X-Forwarded-For": "203.0.113.70"},
                files={"file": ("a16mb.txt", b"a" * (16 * 1024 * 1024), "text/plain")},
                data={"scope": "agent"},
            )
            assert r_admin_16mb.status_code == 200, r_admin_16mb.text
            assert r_admin_16mb.json()["scope"] == "agent"

            r_admin_big = await client.post(
                "/api/v1/chat/attachments/upload",
                headers={**users["admin_headers"], "X-Forwarded-For": "203.0.113.71"},
                files={"file": ("a26mb.txt", b"a" * (25 * 1024 * 1024 + 1), "text/plain")},
                data={"scope": "agent"},
            )
            assert r_admin_big.status_code == 413

            async with session_maker() as db:
                for i in range(199):
                    db.add(
                        ChatAttachment(
                            id=f"seed-admin-att-{i}",
                            scope="agent",
                            user_id=users["admin"].id,
                            kind="document",
                            filename=f"a{i}.txt",
                            mime_type="text/plain",
                            size_bytes=10,
                            storage_path=str(upload_dir / f"a{i}.txt"),
                            parse_status="ready",
                            is_ephemeral=False,
                        )
                    )
                await db.commit()

            r_admin_201st = await client.post(
                "/api/v1/chat/attachments/upload",
                headers={**users["admin_headers"], "X-Forwarded-For": "203.0.113.72"},
                files={"file": ("a201.txt", b"over", "text/plain")},
                data={"scope": "agent"},
            )
            assert r_admin_201st.status_code == 429

    asyncio.run(_run())


def test_attachment_cross_owner_403_and_raw_nosniff(tmp_path: Path):
    """Cross-owner access to /attachments/{id} & /raw returns 403; valid /raw includes nosniff."""

    async def _run():
        async with _isolated_v4_env(tmp_path) as (client, session_maker, _upload_dir):
            users = await _seed_users(session_maker)

            # Non-admin cannot upload with scope="agent"
            r_forbid_scope = await client.post(
                "/api/v1/chat/attachments/upload",
                headers=users["user_a_headers"],
                files={"file": ("note.md", b"# test", "text/markdown")},
                data={"scope": "agent"},
            )
            assert r_forbid_scope.status_code == 403

            # User A uploads a file
            r_up = await client.post(
                "/api/v1/chat/attachments/upload",
                headers=users["user_a_headers"],
                files={"file": ("secret_notes.md", b"# Alice Private Notes\n", "text/markdown")},
            )
            assert r_up.status_code == 200
            att_id = r_up.json()["id"]

            # User A accesses status + raw (nosniff)
            r_own_meta = await client.get(
                f"/api/v1/chat/attachments/{att_id}", headers=users["user_a_headers"]
            )
            assert r_own_meta.status_code == 200
            r_own_raw = await client.get(
                f"/api/v1/chat/attachments/{att_id}/raw", headers=users["user_a_headers"]
            )
            assert r_own_raw.status_code == 200
            assert r_own_raw.headers.get("x-content-type-options") == "nosniff"
            assert b"Alice Private Notes" in r_own_raw.content

            # User B gets 403 on both metadata and raw
            assert (
                await client.get(f"/api/v1/chat/attachments/{att_id}", headers=users["user_b_headers"])
            ).status_code == 403
            assert (
                await client.get(f"/api/v1/chat/attachments/{att_id}/raw", headers=users["user_b_headers"])
            ).status_code == 403

            # Unauthenticated guest gets 403 on User A's attachment
            assert (
                await client.get(
                    f"/api/v1/chat/attachments/{att_id}/raw",
                    headers={"X-Forwarded-For": "198.51.100.88"},
                )
            ).status_code == 403

            # Admin can audit User A's attachment
            r_admin_raw = await client.get(
                f"/api/v1/chat/attachments/{att_id}/raw", headers=users["admin_headers"]
            )
            assert r_admin_raw.status_code == 200
            assert r_admin_raw.headers.get("x-content-type-options") == "nosniff"

            # Guest IP isolation: Guest IP1 uploads -> Guest IP2 gets 403, Guest IP1 gets 200
            r_g_up = await client.post(
                "/api/v1/chat/attachments/upload",
                headers={"X-Forwarded-For": "198.51.100.11"},
                files={"file": ("guest.md", b"guest doc", "text/markdown")},
            )
            assert r_g_up.status_code == 200
            g_att_id = r_g_up.json()["id"]
            assert (
                await client.get(
                    f"/api/v1/chat/attachments/{g_att_id}",
                    headers={"X-Forwarded-For": "198.51.100.22"},
                )
            ).status_code == 403
            assert (
                await client.get(
                    f"/api/v1/chat/attachments/{g_att_id}/raw",
                    headers={"X-Forwarded-For": "198.51.100.22"},
                )
            ).status_code == 403
            r_g_raw = await client.get(
                f"/api/v1/chat/attachments/{g_att_id}/raw",
                headers={"X-Forwarded-For": "198.51.100.11"},
            )
            assert r_g_raw.status_code == 200
            assert r_g_raw.headers.get("x-content-type-options") == "nosniff"

    asyncio.run(_run())


# ===========================================================================
# 2. 24h Guest Ephemeral TTL & Physical Purge + Login Bidirectional Sync &
#    Community Read-Only Audit
# ===========================================================================


def test_guest_24h_ephemeral_ttl_and_physical_purge(tmp_path: Path):
    """Expired ephemeral guest files + DB rows + sessions/messages are purged; permanent data stays intact."""

    async def _run():
        async with _isolated_v4_env(tmp_path) as (client, session_maker, _upload_dir):
            users = await _seed_users(session_maker)
            guest_ip = "203.0.113.90"

            # 1. Guest creates session & uploads attachment
            r_gs = await client.post("/api/v1/chat/session", headers={"X-Forwarded-For": guest_ip})
            assert r_gs.status_code == 200
            gs = r_gs.json()
            assert gs["is_ephemeral"] is True
            assert gs["synced_to_admin"] is False
            assert gs["expires_at"] is not None

            r_ga = await client.post(
                "/api/v1/chat/attachments/upload",
                headers={"X-Forwarded-For": guest_ip},
                files={"file": ("ephem.md", b"ephemeral content", "text/markdown")},
                data={"session_id": gs["id"]},
            )
            assert r_ga.status_code == 200
            ga_id = r_ga.json()["id"]

            # 2. Logged-in user creates permanent session & uploads permanent attachment
            r_us = await client.post("/api/v1/chat/session", headers=users["user_a_headers"])
            assert r_us.status_code == 200
            us = r_us.json()
            assert us["is_ephemeral"] is False
            assert us["expires_at"] is None
            assert us["synced_to_admin"] is True

            r_ua = await client.post(
                "/api/v1/chat/attachments/upload",
                headers=users["user_a_headers"],
                files={"file": ("perm.md", b"permanent content", "text/markdown")},
                data={"session_id": us["id"]},
            )
            assert r_ua.status_code == 200
            ua_id = r_ua.json()["id"]

            # Seed messages and expire ONLY guest rows
            async with session_maker() as db:
                db.add_all(
                    [
                        ChatMessage(session_id=gs["id"], role="user", content="guest hi"),
                        ChatMessage(session_id=gs["id"], role="assistant", content="guest reply"),
                        ChatMessage(session_id=us["id"], role="user", content="user hi"),
                    ]
                )
                g_sess_obj = (
                    await db.execute(select(ChatSession).where(ChatSession.id == gs["id"]))
                ).scalar_one()
                g_att_obj = (
                    await db.execute(select(ChatAttachment).where(ChatAttachment.id == ga_id))
                ).scalar_one()
                u_att_obj = (
                    await db.execute(select(ChatAttachment).where(ChatAttachment.id == ua_id))
                ).scalar_one()

                guest_disk_path = Path(g_att_obj.storage_path)
                perm_disk_path = Path(u_att_obj.storage_path)
                assert guest_disk_path.is_file()
                assert "ephemeral" in str(guest_disk_path)
                assert perm_disk_path.is_file()
                assert "permanent" in str(perm_disk_path)

                past = datetime.utcnow() - timedelta(hours=1)
                g_sess_obj.expires_at = past
                g_att_obj.expires_at = past
                await db.commit()

            # 3. Execute physical purge
            stats = await chat_media_service.purge_expired_ephemeral_data(
                db_session_maker=session_maker
            )
            assert stats["files_deleted"] == 1
            assert stats["attachments_deleted"] == 1
            assert stats["sessions_deleted"] == 1
            assert stats["messages_deleted"] == 2

            # Verify disk + DB state
            assert not guest_disk_path.exists(), "Expired guest file must be physically removed from disk"
            assert perm_disk_path.is_file(), "Permanent user file must remain on disk"

            async with session_maker() as db:
                assert (
                    await db.execute(select(ChatSession).where(ChatSession.id == gs["id"]))
                ).scalar_one_or_none() is None
                assert (
                    await db.execute(select(ChatMessage).where(ChatMessage.session_id == gs["id"]))
                ).scalars().all() == []
                assert (
                    await db.execute(select(ChatAttachment).where(ChatAttachment.id == ga_id))
                ).scalar_one_or_none() is None

                assert (
                    await db.execute(select(ChatSession).where(ChatSession.id == us["id"]))
                ).scalar_one_or_none() is not None
                assert len(
                    (
                        await db.execute(select(ChatMessage).where(ChatMessage.session_id == us["id"]))
                    ).scalars().all()
                ) == 1
                assert (
                    await db.execute(select(ChatAttachment).where(ChatAttachment.id == ua_id))
                ).scalar_one_or_none() is not None

    asyncio.run(_run())


def test_logged_in_sessions_mine_and_guest_401(tmp_path: Path):
    """GET /api/v1/chat/sessions/mine returns 401 for guest and sorted permanent sessions for user."""

    async def _run():
        async with _isolated_v4_env(tmp_path) as (client, session_maker, _upload_dir):
            users = await _seed_users(session_maker)

            # Guest -> 401
            assert (await client.get("/api/v1/chat/sessions/mine")).status_code == 401

            t_old = datetime.utcnow() - timedelta(hours=3)
            t_new = datetime.utcnow() - timedelta(minutes=5)
            async with session_maker() as db:
                s_old = ChatSession(
                    id="u-old",
                    title="较早会话",
                    user_id=users["user_a"].id,
                    is_ephemeral=False,
                    synced_to_admin=True,
                    last_context_tokens=1200,
                    created_at=t_old,
                    updated_at=t_old,
                )
                s_new = ChatSession(
                    id="u-new",
                    title="最新会话",
                    user_id=users["user_a"].id,
                    is_ephemeral=False,
                    synced_to_admin=True,
                    last_context_tokens=4500,
                    enable_thinking=True,
                    enable_web_search=True,
                    created_at=t_new,
                    updated_at=t_new,
                )
                s_other = ChatSession(
                    id="b-sess",
                    title="他人会话",
                    user_id=users["user_b"].id,
                    is_ephemeral=False,
                    synced_to_admin=True,
                )
                db.add_all([s_old, s_new, s_other])
                db.add(ChatMessage(session_id="u-new", role="user", content="hello"))
                await db.commit()

            resp = await client.get("/api/v1/chat/sessions/mine", headers=users["user_a_headers"])
            assert resp.status_code == 200
            items = resp.json()
            assert [it["id"] for it in items] == ["u-new", "u-old"]
            assert items[0]["message_count"] == 1
            assert items[0]["synced_to_admin"] is True
            assert items[0]["last_context_tokens"] == 4500
            assert items[0]["enable_thinking"] is True
            assert items[0]["enable_web_search"] is True

    asyncio.run(_run())


def test_admin_bidirectional_sync_and_community_readonly_audit(tmp_path: Path):
    """Admin scope=mine merges frontend_sync & allows bidirectional chat; scope=community is strictly read-only (403 on write)."""

    async def _run():
        async with _isolated_v4_env(tmp_path) as (client, session_maker, _upload_dir):
            users = await _seed_users(session_maker)
            now = datetime.utcnow()

            async with session_maker() as db:
                # Admin's native AgentSession (older)
                a_sess = AgentSession(
                    id="admin-native-1",
                    title="后台原生分析",
                    source="admin",
                    admin_id=users["admin"].id,
                    last_context_tokens=2048,
                    created_at=now - timedelta(hours=2),
                    updated_at=now - timedelta(hours=2),
                )
                # Admin's own frontend ChatSession (newer -> should sort first in scope=mine)
                admin_fe = ChatSession(
                    id="admin-fe-sync-1",
                    title="站长前台提问",
                    user_id=users["admin"].id,
                    is_ephemeral=False,
                    synced_to_admin=True,
                    last_context_tokens=1024,
                    created_at=now - timedelta(minutes=30),
                    updated_at=now - timedelta(minutes=30),
                )
                # Regular user Alice's ChatSession (should appear ONLY in scope=community)
                alice_chat = ChatSession(
                    id="alice-community-1",
                    title="爱丽丝的技术问题",
                    user_id=users["user_a"].id,
                    is_ephemeral=False,
                    synced_to_admin=True,
                    last_context_tokens=3333,
                    created_at=now - timedelta(minutes=10),
                    updated_at=now - timedelta(minutes=10),
                )
                # Ephemeral guest ChatSession (must NEVER appear in mine or community)
                guest_chat = ChatSession(
                    id="guest-ephem-1",
                    title="匿名临时会话",
                    user_id=None,
                    owner_ip="198.51.100.99",
                    is_ephemeral=True,
                    expires_at=now + timedelta(hours=23),
                )
                db.add_all([a_sess, admin_fe, alice_chat, guest_chat])
                db.add_all(
                    [
                        ChatMessage(session_id="admin-fe-sync-1", role="user", content="前台第一轮问题"),
                        ChatMessage(session_id="admin-fe-sync-1", role="assistant", content="前台第一轮回答"),
                        ChatMessage(
                            session_id="alice-community-1",
                            role="assistant",
                            content="这是给爱丽丝的回答",
                            thinking_content="深度分析步骤",
                            tool_trace_json=json.dumps([{"name": "sag2_search", "ok": True}]),
                        ),
                    ]
                )
                await db.commit()

            # 1. scope=mine merges admin AgentSession + admin frontend_sync ChatSession sorted DESC
            r_mine = await client.get(
                "/api/v1/agent/sessions?scope=mine", headers=users["admin_headers"]
            )
            assert r_mine.status_code == 200
            mine_items = r_mine.json()
            assert [it["id"] for it in mine_items] == ["admin-fe-sync-1", "admin-native-1"]
            assert mine_items[0]["source"] == "frontend_sync"
            assert mine_items[0]["is_read_only_audit"] is False
            assert mine_items[1]["source"] == "admin"

            # 2. scope=community lists Alice's session strictly read-only, excludes admin & guest
            r_comm = await client.get(
                "/api/v1/agent/sessions?scope=community", headers=users["admin_headers"]
            )
            assert r_comm.status_code == 200
            comm_items = r_comm.json()
            assert [it["id"] for it in comm_items] == ["alice-community-1"]
            assert comm_items[0]["source"] == "community_chat"
            assert comm_items[0]["is_read_only_audit"] is True
            assert comm_items[0]["owner_username"] == "alice_v4"
            assert comm_items[0]["owner_display_name"] == "爱丽丝"

            # 3. Admin can inspect community session detail (read-only)
            r_comm_detail = await client.get(
                "/api/v1/agent/sessions/alice-community-1", headers=users["admin_headers"]
            )
            assert r_comm_detail.status_code == 200
            detail_body = r_comm_detail.json()
            assert detail_body["is_read_only_audit"] is True
            assert detail_body["messages"][0]["thinking_content"] == "深度分析步骤"
            assert detail_body["messages"][0]["tool_trace"][0]["name"] == "sag2_search"

            # 4. Community session write operations strictly return 403
            r_comm_chat = await client.post(
                "/api/v1/agent/chat",
                headers=users["admin_headers"],
                json={"session_id": "alice-community-1", "content": "试图代发"},
            )
            assert r_comm_chat.status_code == 403

            r_comm_patch = await client.patch(
                "/api/v1/agent/sessions/alice-community-1",
                headers=users["admin_headers"],
                json={"title": "篡改标题"},
            )
            assert r_comm_patch.status_code == 403

            r_comm_del = await client.delete(
                "/api/v1/agent/sessions/alice-community-1", headers=users["admin_headers"]
            )
            assert r_comm_del.status_code == 403

            # 5. Admin bidirectionally continues own frontend_sync session -> writes back to chat_messages
            fake_sse_lines = [
                "event: thinking",
                f'data: {json.dumps({"content": "后台继续深度思考"}, ensure_ascii=False)}',
                "",
                "event: tool_start",
                f'data: {json.dumps({"tool_call_id": "tc_1", "name": "sag2_search", "arguments": "{}", "kind": "sag2"})}',
                "",
                "event: tool_result",
                f'data: {json.dumps({"tool_call_id": "tc_1", "name": "sag2_search", "ok": True, "kind": "sag2", "summary": "命中 2 条证据", "result": {"ok": True}}, ensure_ascii=False)}',
                "",
                "event: text",
                f'data: {json.dumps({"content": "后台续聊同步写回前台成功！参考 /hotspots/42"}, ensure_ascii=False)}',
                "",
                "event: context_usage",
                f'data: {json.dumps({"prompt_tokens": 9000, "completion_tokens": 500, "reasoning_tokens": 200, "total_tokens": 9500, "attachment_tokens": 0, "system_tokens": 1000, "history_tokens": 800, "tool_tokens": 300, "max_context_tokens": 500000, "usage_ratio": 0.019, "estimated": False})}',
                "",
                "event: done",
                f'data: {json.dumps({"session_id": "admin-fe-sync-1", "mode": "sandbox", "read_only": True})}',
                "",
            ]
            captured_sandbox_payload: Dict[str, Any] = {}

            class _FakeStreamResp:
                status_code = 200

                async def __aenter__(self):
                    return self

                async def __aexit__(self, exc_type, exc, tb):
                    return False

                async def aiter_lines(self):
                    for line in fake_sse_lines:
                        yield line

            class _FakeSandboxHttpClient:
                def __init__(self, *args, **kwargs):
                    pass

                async def __aenter__(self):
                    return self

                async def __aexit__(self, exc_type, exc, tb):
                    return False

                def stream(self, method, url, headers=None, json=None):
                    captured_sandbox_payload["url"] = url
                    captured_sandbox_payload["json"] = json
                    return _FakeStreamResp()

            with (
                patch.dict(
                    os.environ,
                    {
                        "AGENT_SANDBOX_URL": "http://mock-sandbox:7865",
                        "SANDBOX_INTERNAL_TOKEN": "qa-sb-tok",
                    },
                    clear=False,
                ),
                patch.object(agent_service_mod.settings, "OPENAI_API_KEY", "test-dummy-key"),
                patch.object(agent_service_mod.httpx, "AsyncClient", _FakeSandboxHttpClient),
            ):
                r_cont = await client.post(
                    "/api/v1/agent/chat",
                    headers=users["admin_headers"],
                    json={
                        "session_id": "admin-fe-sync-1",
                        "content": "后台继续追问",
                        "enable_thinking": True,
                        "enable_web_search": True,
                    },
                )
                assert r_cont.status_code == 200, r_cont.text
                events = _parse_sse_events(r_cont.text)
                ev_map = {name: data for name, data in events}
                assert ev_map["ready"]["source"] == "frontend_sync"
                assert ev_map["ready"]["max_context_tokens"] == 500_000
                assert ev_map["context_usage"]["max_context_tokens"] == 500_000
                assert ev_map["context_usage"]["total_tokens"] == 9500
                assert ev_map["done"]["source"] == "frontend_sync"
                assert captured_sandbox_payload["json"]["enable_thinking"] is True
                assert captured_sandbox_payload["json"]["enable_web_search"] is True

            # Verify persisted back into chat_messages and visible via DesktopPet history endpoint!
            r_fe_hist = await client.get(
                "/api/v1/chat/session/admin-fe-sync-1/history",
                headers=users["admin_headers"],
            )
            assert r_fe_hist.status_code == 200
            fe_hist = r_fe_hist.json()
            assert fe_hist["last_context_tokens"] == 9500
            assert len(fe_hist["messages"]) == 4  # 2 initial + 2 continued from admin
            assert fe_hist["messages"][-2]["role"] == "user"
            assert fe_hist["messages"][-2]["content"] == "后台继续追问"
            assert fe_hist["messages"][-1]["role"] == "assistant"
            assert "后台续聊同步写回前台成功" in fe_hist["messages"][-1]["content"]
            assert fe_hist["messages"][-1]["thinking_content"] == "后台继续深度思考"
            assert fe_hist["messages"][-1]["token_usage"]["max_context_tokens"] == 500_000

            # Admin can rename & delete their own frontend_sync session
            r_ren = await client.patch(
                "/api/v1/agent/sessions/admin-fe-sync-1",
                headers=users["admin_headers"],
                json={"title": "已重命名前台同步会话"},
            )
            assert r_ren.status_code == 200
            assert r_ren.json()["title"] == "已重命名前台同步会话"

            r_del = await client.delete(
                "/api/v1/agent/sessions/admin-fe-sync-1",
                headers=users["admin_headers"],
            )
            assert r_del.status_code == 200

    asyncio.run(_run())


# ===========================================================================
# 3. Dual Toggles, Zero-Key Sandbox Web Proxy, SSRF Blocking & 500K Context
# ===========================================================================


def test_arag_agent_dual_toggles_and_ssrf_blocking():
    """Verify thinking extra_body, 6 vs 8 tools, and strict SSRF URL validation."""
    with patch.object(arag_agent.settings, "OPENAI_API_KEY", "test-dummy-key"):
        m_off = arag_agent._make_model(enable_thinking=False)
        m_on = arag_agent._make_model(enable_thinking=True)
    assert m_off.extra_body == {"thinking": {"type": "disabled"}}
    assert m_on.extra_body == {"thinking": {"type": "enabled"}}

    tools_off = arag_agent._build_tools(enable_web_search=False)
    names_off = [t.name for t in tools_off]
    assert len(names_off) == 6
    assert "web_search_live" not in names_off
    assert "web_fetch_url" not in names_off

    tools_on = arag_agent._build_tools(enable_web_search=True)
    names_on = [t.name for t in tools_on]
    assert len(names_on) == 8
    assert "web_search_live" in names_on
    assert "web_fetch_url" in names_on

    blocked_urls = [
        "http://127.0.0.1:8000/api/v1/admin",
        "http://169.254.169.254/latest/meta-data/",
        "http://10.0.0.1/secret",
        "http://192.168.1.10/router",
        "http://172.16.0.2/internal",
        "http://localhost:7860/health",
        "http://qianxi-blog:7860/api/v1/agent/internal/web-search",
        "http://magpie:3425/v1/models",
        "http://metadata.google.internal/computeMetadata/v1/",
        "file:///etc/passwd",
        "ftp://example.com/file",
    ]
    for bad_url in blocked_urls:
        ok, _ = arag_agent.validate_public_http_url(bad_url)
        assert ok is False, f"arag_agent must block SSRF URL: {bad_url}"
        with pytest.raises(ValueError):
            agent_service_mod.validate_public_http_url(bad_url)

    # Public HTTPS URL allowed (patch DNS so test is 100% offline)
    with patch("socket.getaddrinfo", return_value=[(2, 1, 6, "", ("93.184.216.34", 443))]):
        ok, cleaned = arag_agent.validate_public_http_url("https://arxiv.org/abs/2610.22588")
        assert ok is True
        assert cleaned == "https://arxiv.org/abs/2610.22588"
        assert (
            agent_service_mod.validate_public_http_url("https://arxiv.org/abs/2610.22588")
            == "https://arxiv.org/abs/2610.22588"
        )

    # Calling web_fetch_url tool directly on metadata IP returns error JSON without touching network
    fetch_tool = next(t for t in tools_on if t.name == "web_fetch_url")
    raw_out = asyncio.run(
        fetch_tool.ainvoke({"url": "http://169.254.169.254/latest/meta-data/"})
    )
    parsed_out = json.loads(raw_out)
    assert parsed_out.get("error")
    assert parsed_out.get("content") == ""


def test_public_chat_agentic_sse_toggles_attachments_and_500k_context(tmp_path: Path):
    """Public /api/v1/chat/message/agentic passes toggles, injects <attached_file>, bypasses QA cache, emits 500K context_usage."""

    async def _run():
        async with _isolated_v4_env(tmp_path) as (client, session_maker, _upload_dir):
            users = await _seed_users(session_maker)

            # Upload a ready document attachment
            r_att = await client.post(
                "/api/v1/chat/attachments/upload",
                headers=users["user_a_headers"],
                files={"file": ("spec.md", b"# Spec\nToken budget is 500K.\n", "text/markdown")},
            )
            assert r_att.status_code == 200
            att_id = r_att.json()["id"]

            # Seed QA cache entry for the exact question to confirm cache bypass when toggles/attachments set
            from app.api.v1.chat import _question_hash

            question_text = "总结这份文档并联网检索最新进展"
            async with session_maker() as db:
                db.add(
                    ChatQaCache(
                        question_hash=_question_hash(question_text),
                        question=question_text,
                        answer="SHOULD_NOT_HIT_CACHE",
                    )
                )
                await db.commit()

            captured: Dict[str, Any] = {}

            class _FakeMessage:
                def __init__(self, chunks: List[str]):
                    self._chunks = chunks

                @property
                def text(self):
                    async def _gen():
                        for ch in self._chunks:
                            yield ch

                    return _gen()

            class _FakeToolCall:
                id = "call_web_1"
                tool_name = "web_search_live"
                input = {"query": "Agentic-SAG2"}
                error = None
                output = json.dumps(
                    {
                        "query": "Agentic-SAG2",
                        "engine": "anysearch",
                        "results": [
                            {
                                "title": "Agentic-SAG2 Paper",
                                "url": "https://arxiv.org/abs/2610.22588",
                                "snippet": "Zero-vector multi-hop hypergraph retrieval.",
                                "site_name": "arxiv.org",
                            }
                        ],
                    },
                    ensure_ascii=False,
                )

                @property
                def output_deltas(self):
                    async def _empty():
                        if False:
                            yield ""

                    return _empty()

            class _FakeStream:
                def __init__(self, on_reasoning, on_usage):
                    self._on_reasoning = on_reasoning
                    self._on_usage = on_usage

                @property
                def messages(self):
                    async def _gen():
                        if self._on_reasoning:
                            self._on_reasoning("先分析附件再联网检索。")
                        if self._on_usage:
                            self._on_usage(
                                {
                                    "prompt_tokens": 12000,
                                    "completion_tokens": 800,
                                    "reasoning_tokens": 300,
                                    "total_tokens": 12800,
                                }
                            )
                        yield _FakeMessage(["文档核心为 500K 上下文，参考 https://arxiv.org/abs/2610.22588"])

                    return _gen()

                @property
                def tool_calls(self):
                    async def _gen():
                        yield _FakeToolCall()

                    return _gen()

            class _FakeAgent:
                def __init__(self, on_reasoning, on_usage):
                    self._on_reasoning = on_reasoning
                    self._on_usage = on_usage

                async def astream_events(self, payload, version="v3"):
                    captured["messages"] = payload["messages"]
                    return _FakeStream(self._on_reasoning, self._on_usage)

            def _fake_build_arag_agent(
                on_reasoning=None, enable_thinking=False, enable_web_search=False, on_usage=None
            ):
                captured["enable_thinking"] = enable_thinking
                captured["enable_web_search"] = enable_web_search
                return _FakeAgent(on_reasoning, on_usage)

            with patch("app.api.v1.chat.build_arag_agent", side_effect=_fake_build_arag_agent):
                resp = await client.post(
                    "/api/v1/chat/message/agentic",
                    headers=users["user_a_headers"],
                    json={
                        "content": question_text,
                        "enable_thinking": True,
                        "enable_web_search": True,
                        "attachment_ids": [att_id],
                    },
                )
                assert resp.status_code == 200, resp.text
                events = _parse_sse_events(resp.text)
                ev_names = [n for n, _ in events]
                assert "ready" in ev_names
                assert "reasoning" in ev_names
                assert "tool_start" in ev_names
                assert "tool_result" in ev_names
                assert "text" in ev_names
                assert "context_usage" in ev_names
                assert "done" in ev_names

                ev_by_name = {n: d for n, d in events}
                assert ev_by_name["ready"]["max_context_tokens"] == 500_000
                assert ev_by_name["ready"]["enable_thinking"] is True
                assert ev_by_name["ready"]["enable_web_search"] is True
                assert len(ev_by_name["ready"]["attachments"]) == 1
                assert ev_by_name["tool_result"]["kind"] == "web"
                assert ev_by_name["tool_result"]["web_results"][0]["url"] == "https://arxiv.org/abs/2610.22588"
                assert "SHOULD_NOT_HIT_CACHE" not in ev_by_name["text"]["content"]
                assert ev_by_name["context_usage"]["max_context_tokens"] == 500_000
                assert ev_by_name["context_usage"]["total_tokens"] == 12800
                assert ev_by_name["context_usage"]["estimated"] is False

                # Verify LLM saw <attached_file> while visible user message stays clean
                assert captured["enable_thinking"] is True
                assert captured["enable_web_search"] is True
                assert '<attached_file name="spec.md"' in captured["messages"][-1]["content"]

                sid = ev_by_name["ready"]["session_id"]
                hist = (
                    await client.get(
                        f"/api/v1/chat/session/{sid}/history", headers=users["user_a_headers"]
                    )
                ).json()
                assert hist["messages"][0]["content"] == question_text
                assert "<attached_file" not in hist["messages"][0]["content"]
                assert len(hist["messages"][0]["attachments"]) == 1
                assert hist["messages"][1]["thinking_content"] == "先分析附件再联网检索。"
                assert hist["messages"][1]["token_usage"]["max_context_tokens"] == 500_000

    asyncio.run(_run())


def test_sandbox_server_thinking_toggle_web_mcp_and_500k_context(tmp_path: Path):
    """Sandbox server toggles thinking enabled/disabled, conditionally mounts web MCP, enforces PreToolUse & 500K usage."""
    sb = _load_sandbox_server()

    captured_options: List[Dict[str, Any]] = []

    def _fake_claude_options(**kwargs):
        captured_options.append(kwargs)
        return SimpleNamespace(**kwargs)

    with (
        patch.dict(
            os.environ,
            {"BLOG_INTERNAL_URL": "http://qianxi-blog:7860", "SAG2_DATA_DIR": str(tmp_path)},
            clear=False,
        ),
        patch.object(sb, "ClaudeAgentOptions", _fake_claude_options),
        patch.object(sb, "_build_sag2_mcp_server", side_effect=lambda enable_web_search=False: {"web": enable_web_search}),
        patch.object(sb, "_make_pretool_matcher", return_value="fake-hook"),
    ):
        opt_off = sb._build_claude_options(enable_thinking=False, enable_web_search=False)
        assert opt_off.thinking == {"type": "disabled"}
        assert "mcp__sag2__web_search_live" not in opt_off.allowed_tools
        assert "mcp__sag2__web_fetch_url" not in opt_off.allowed_tools
        assert opt_off.mcp_servers["sag2"] == {"web": False}

        opt_on = sb._build_claude_options(enable_thinking=True, enable_web_search=True)
        assert opt_on.thinking == {"type": "enabled", "budget_tokens": 4096}
        assert "mcp__sag2__web_search_live" in opt_on.allowed_tools
        assert "mcp__sag2__web_fetch_url" in opt_on.allowed_tools
        assert opt_on.mcp_servers["sag2"] == {"web": True}
        assert "WebFetch" in opt_on.disallowed_tools
        assert "WebSearch" in opt_on.disallowed_tools

    # PreToolUse guard allows controlled MCP web tools while denying native WebFetch/WebSearch/Write/curl
    async def _guard_check():
        r_mcp_search = await sb.strict_readonly_guard(
            {"tool_name": "mcp__sag2__web_search_live", "tool_input": {"query": "test"}}
        )
        r_mcp_fetch = await sb.strict_readonly_guard(
            {"tool_name": "mcp__sag2__web_fetch_url", "tool_input": {"url": "https://arxiv.org"}}
        )
        r_native_wf = await sb.strict_readonly_guard(
            {"tool_name": "WebFetch", "tool_input": {"url": "https://arxiv.org"}}
        )
        r_native_ws = await sb.strict_readonly_guard(
            {"tool_name": "WebSearch", "tool_input": {"query": "test"}}
        )
        r_bash_curl = await sb.strict_readonly_guard(
            {"tool_name": "Bash", "tool_input": {"command": "curl https://example.com"}}
        )
        assert r_mcp_search["hookSpecificOutput"]["permissionDecision"] == "allow"
        assert r_mcp_fetch["hookSpecificOutput"]["permissionDecision"] == "allow"
        assert r_native_wf["hookSpecificOutput"]["permissionDecision"] == "deny"
        assert r_native_ws["hookSpecificOutput"]["permissionDecision"] == "deny"
        assert r_bash_curl["hookSpecificOutput"]["permissionDecision"] == "deny"

    asyncio.run(_guard_check())

    # 500K context_usage payload calculation
    ctx = sb._build_context_usage_payload(
        usage_raw={"input_tokens": 24000, "output_tokens": 1000, "thinking_tokens": 400},
        system_tokens=1500,
        history_tokens=2000,
        attachment_tokens=3000,
        query_tokens=200,
        tool_tokens=500,
        thinking_text="step1",
        answer_text="done",
    )
    assert ctx["max_context_tokens"] == 500_000
    assert ctx["total_tokens"] == 25_000
    assert ctx["usage_ratio"] == round(25_000 / 500_000, 6)
    assert ctx["estimated"] is False


def test_internal_web_proxy_token_and_ssrf_enforcement(tmp_path: Path):
    """Internal proxy /api/v1/agent/internal/web-{search,fetch} enforces 503/401 token check + SSRF 400."""

    async def _run():
        async with _isolated_v4_env(tmp_path) as (client, _session_maker, _upload_dir):
            # 1. Fail-closed 503 when SANDBOX_INTERNAL_TOKEN is unset
            with patch.dict(os.environ, {"SANDBOX_INTERNAL_TOKEN": ""}, clear=False):
                r_503_s = await client.post(
                    "/api/v1/agent/internal/web-search", json={"query": "DeepSeek"}
                )
                r_503_f = await client.post(
                    "/api/v1/agent/internal/web-fetch", json={"url": "https://arxiv.org/abs/2610.22588"}
                )
                assert r_503_s.status_code == 503
                assert r_503_f.status_code == 503

            # 2. Missing / wrong token -> 401; valid token -> 200 (public) / 400 (SSRF)
            with patch.dict(os.environ, {"SANDBOX_INTERNAL_TOKEN": "qa-v4-internal-tok"}, clear=False):
                assert (
                    await client.post("/api/v1/agent/internal/web-search", json={"query": "SAG2"})
                ).status_code == 401
                assert (
                    await client.post(
                        "/api/v1/agent/internal/web-search",
                        headers={"X-Sandbox-Token": "wrong-tok"},
                        json={"query": "SAG2"},
                    )
                ).status_code == 401
                assert (
                    await client.post(
                        "/api/v1/agent/internal/web-fetch",
                        headers={"X-Sandbox-Token": "wrong-tok"},
                        json={"url": "https://arxiv.org/abs/2610.22588"},
                    )
                ).status_code == 401

                # Valid token + SSRF URLs -> 400
                for bad_url in (
                    "http://127.0.0.1:8000/health",
                    "http://169.254.169.254/latest/meta-data/",
                    "http://10.0.0.5/internal",
                    "http://qianxi-blog:7860/health",
                ):
                    r_ssrf = await client.post(
                        "/api/v1/agent/internal/web-fetch",
                        headers={"X-Sandbox-Token": "qa-v4-internal-tok"},
                        json={"url": bad_url},
                    )
                    assert r_ssrf.status_code == 400, f"Expected 400 for {bad_url}, got {r_ssrf.status_code}"

                # Valid token + mocked search_web / extract_url_content -> 200
                mock_search = AsyncMock(
                    return_value=[
                        {
                            "title": "DeepSeek-V4.1",
                            "url": "https://arxiv.org/abs/2610.22588",
                            "snippet": "Multi-hop reasoning",
                            "source": "anysearch",
                        }
                    ]
                )
                mock_fetch = AsyncMock(return_value="# Agentic-SAG2\nFull extracted markdown content.")
                with (
                    patch("app.services.hotspot_pipeline.web_search.search_web", mock_search),
                    patch("app.services.hotspot_pipeline.web_search.extract_url_content", mock_fetch),
                    patch("socket.getaddrinfo", return_value=[(2, 1, 6, "", ("93.184.216.34", 443))]),
                ):
                    r_ok_s = await client.post(
                        "/api/v1/agent/internal/web-search",
                        headers={"X-Sandbox-Token": "qa-v4-internal-tok"},
                        json={"query": "Agentic-SAG2", "count": 5},
                    )
                    assert r_ok_s.status_code == 200
                    assert r_ok_s.json()["ok"] is True
                    assert r_ok_s.json()["results"][0]["url"] == "https://arxiv.org/abs/2610.22588"

                    r_ok_f = await client.post(
                        "/api/v1/agent/internal/web-fetch",
                        headers={"X-Sandbox-Token": "qa-v4-internal-tok"},
                        json={"url": "https://arxiv.org/abs/2610.22588"},
                    )
                    assert r_ok_f.status_code == 200
                    assert r_ok_f.json()["ok"] is True
                    assert "Full extracted markdown content" in r_ok_f.json()["content"]

    asyncio.run(_run())


def test_deploy_backend_sandbox_env_allowlist_zero_secret_leak():
    """scripts/ci/deploy_backend.sh SB_ENVF allowlist must NEVER inject OCR/ASR/search/JWT/SMTP secrets."""
    deploy_sh = (REPO_ROOT / "scripts" / "ci" / "deploy_backend.sh").read_text(encoding="utf-8")

    # Locate the exact SB_ENVF construction block
    m_sb = re.search(r"SB_ENVF=[\s\S]*?>\s*\"\$SB_ENVF\"", deploy_sh)
    assert m_sb, "SB_ENVF block missing in deploy_backend.sh"
    sb_block = m_sb.group(0)

    # Strip comment lines before checking secret names
    code_only = "\n".join(
        line for line in sb_block.splitlines() if not line.lstrip().startswith("#")
    )
    forbidden_keys = (
        "SILICONFLOW_API_KEY",
        "PADDLEOCR_API_TOKEN",
        "DEEPSEEK_API_KEY",
        "ANYSEARCH_API_KEYS",
        "JWT_SECRET_KEY",
        "SMTP_PASSWORD",
        "SMTP_USER",
        "SMTP_HOST",
        "SMTP_",
        "COZE_API_TOKEN",
        "blog.db",
    )
    for key in forbidden_keys:
        assert key not in code_only, f"Forbidden secret/key {key} leaked into SB_ENVF block!"

    assert "BLOG_INTERNAL_URL=http://%s:7860" in code_only
    assert "SAG2_DATA_DIR=/workspace/corpus" in code_only
    assert "/data/blog/data/chat_uploads/ephemeral" in deploy_sh
    assert "/data/blog/data/chat_uploads/permanent" in deploy_sh
    assert "--read-only" in deploy_sh
    assert "--cap-drop=ALL" in deploy_sh
    assert '-v "$SAG2_HOST_DIR:/workspace/corpus:ro"' in deploy_sh


# ===========================================================================
# 4. Knowledge Archives API (/stats/archives-overview & /stats/random-pick)
# ===========================================================================


def test_archives_overview_6_domains_365_heatmap_and_etag_304(tmp_path: Path):
    """GET /api/v1/stats/archives-overview returns accurate 6-domain counts, 365-day CST heatmap & ETag 304."""

    async def _run():
        async with _isolated_v4_env(tmp_path) as (client, session_maker, _upload_dir):
            users = await _seed_users(session_maker)
            today_cst = datetime.now(CST).date()
            yesterday_cst = today_cst - timedelta(days=1)
            now_utc = datetime.now(timezone.utc).replace(tzinfo=None)

            daily_index = tmp_path / "ai-daily-index.json"
            daily_index.write_text(json.dumps({"total": 18, "months": []}), encoding="utf-8")

            async with session_maker() as db:
                # 2 published articles + 1 draft (draft excluded)
                db.add_all(
                    [
                        Article(
                            title="原创文章一",
                            slug="orig-art-1",
                            content_md="正文一",
                            status="published",
                            author_id=users["admin"].id,
                            published_at=now_utc,
                        ),
                        Article(
                            title="原创文章二",
                            slug="orig-art-2",
                            content_md="正文二",
                            status="published",
                            author_id=users["admin"].id,
                            published_at=now_utc - timedelta(days=1),
                        ),
                        Article(
                            title="草稿文章",
                            slug="draft-art",
                            content_md="草稿",
                            status="draft",
                            author_id=users["admin"].id,
                        ),
                    ]
                )

                # 3 published hotspots (2 curriculum lessons) + 1 draft (excluded)
                db.add_all(
                    [
                        HotTopic(
                            title="Agent 工程化第 1 讲",
                            slug="agent-lesson-1",
                            summary="摘要",
                            analysis_md="正文",
                            primary_category="AI应用",
                            status="published",
                            topic_date=today_cst,
                            published_at=now_utc,
                            series_key="agent-engineering",
                            lesson_order=1,
                            review_score=91,
                        ),
                        HotTopic(
                            title="Agent 工程化第 2 讲",
                            slug="agent-lesson-2",
                            summary="摘要",
                            analysis_md="正文",
                            primary_category="AI应用",
                            status="published",
                            topic_date=yesterday_cst,
                            published_at=now_utc - timedelta(days=1),
                            series_key="agent-engineering",
                            lesson_order=2,
                            review_score=89,
                        ),
                        HotTopic(
                            title="DeepSeek 架构精读",
                            slug="deepseek-arch",
                            summary="摘要",
                            analysis_md="正文",
                            primary_category="AI模型",
                            status="published",
                            topic_date=today_cst,
                            published_at=now_utc,
                            review_score=93,
                        ),
                        HotTopic(
                            title="未发布热点草稿",
                            slug="draft-hot",
                            summary="草稿",
                            analysis_md="草稿",
                            primary_category="AI模型",
                            status="draft",
                            topic_date=today_cst,
                        ),
                    ]
                )

                # 2 approved prompts + 1 pending (excluded)
                db.add_all(
                    [
                        Prompt(
                            title="Prompt 1",
                            content="Do X",
                            category="coding",
                            status="approved",
                            author_id=users["admin"].id,
                        ),
                        Prompt(
                            title="Prompt 2",
                            content="Do Y",
                            category="writing",
                            status="approved",
                            author_id=users["user_a"].id,
                        ),
                        Prompt(
                            title="Prompt Pending",
                            content="Pending",
                            category="coding",
                            status="pending",
                            author_id=users["user_a"].id,
                        ),
                    ]
                )

                # 2 visible approved forum threads + 1 hidden (excluded)
                cat = ForumCategory(name="技术交流", slug="tech", description="技术讨论")
                db.add(cat)
                await db.flush()
                db.add_all(
                    [
                        ForumThread(
                            category_id=cat.id,
                            user_id=users["user_a"].id,
                            author_nickname="爱丽丝",
                            title="讨论帖 1",
                            status="approved",
                            is_hidden=False,
                        ),
                        ForumThread(
                            category_id=cat.id,
                            user_id=users["user_b"].id,
                            author_nickname="鲍勃",
                            title="讨论帖 2",
                            status="approved",
                            is_hidden=False,
                        ),
                        ForumThread(
                            category_id=cat.id,
                            user_id=users["user_b"].id,
                            author_nickname="鲍勃",
                            title="隐藏讨论帖",
                            status="approved",
                            is_hidden=True,
                        ),
                    ]
                )
                await db.commit()

            with patch.dict(os.environ, {"AI_DAILY_INDEX_PATH": str(daily_index)}, clear=False):
                r1 = await client.get("/api/v1/stats/archives-overview")
                assert r1.status_code == 200, r1.text
                etag = r1.headers.get("etag")
                assert etag, "archives-overview must return ETag header"

                data = r1.json()
                counts = data["counts"]
                assert counts["articles"] == 2
                assert counts["hotspots"] == 3
                assert counts["curriculum_lessons"] == 2
                assert counts["prompts"] == 2
                assert counts["forum_threads"] == 2
                assert counts["ai_daily_days"] == 18
                assert counts["total"] == 2 + 3 + 2 + 2 + 18

                heatmap = data["heatmap"]
                assert len(heatmap) == 365
                assert heatmap[-1]["date"] == today_cst.isoformat()
                assert heatmap[0]["date"] == (today_cst - timedelta(days=364)).isoformat()
                assert heatmap[-1]["articles"] == 1
                assert heatmap[-1]["hotspots"] == 2
                assert heatmap[-1]["count"] == 3
                assert heatmap[-2]["date"] == yesterday_cst.isoformat()
                assert heatmap[-2]["count"] == 2
                assert data["streak_days"] >= 2
                assert data["active_days_365"] == 2
                assert data["years"][0]["year"] == today_cst.year

                # Second request with If-None-Match -> 304 Not Modified
                r2 = await client.get(
                    "/api/v1/stats/archives-overview",
                    headers={"If-None-Match": etag},
                )
                assert r2.status_code == 304

    asyncio.run(_run())


def test_random_pick_browser_router_url_and_no_store(tmp_path: Path):
    """GET /api/v1/stats/random-pick returns 404 when empty, and BrowserRouter URL with no-store when populated."""

    async def _run():
        async with _isolated_v4_env(tmp_path) as (client, session_maker, _upload_dir):
            # 1. Empty corpus -> 404
            r_empty = await client.get("/api/v1/stats/random-pick")
            assert r_empty.status_code == 404

            # 2. Seed published article + hotspot
            users = await _seed_users(session_maker)
            today_cst = datetime.now(CST).date()
            async with session_maker() as db:
                db.add(
                    Article(
                        title="随机漫游文章",
                        slug="random-walk-art",
                        summary="文章摘要",
                        content_md="正文",
                        category="工程实践",
                        status="published",
                        author_id=users["admin"].id,
                        published_at=datetime.utcnow(),
                    )
                )
                db.add(
                    HotTopic(
                        title="随机漫游热点",
                        slug="random-walk-hot",
                        summary="热点摘要",
                        analysis_md="正文",
                        primary_category="AI基础设施",
                        status="published",
                        topic_date=today_cst,
                        published_at=datetime.utcnow(),
                        review_score=95,
                    )
                )
                await db.commit()

            seen_types = set()
            for _ in range(10):
                r = await client.get("/api/v1/stats/random-pick")
                assert r.status_code == 200, r.text
                cc = (r.headers.get("cache-control") or "").lower()
                assert "no-store" in cc, f"Expected no-store in Cache-Control, got {cc}"
                body = r.json()
                assert body["type"] in ("article", "hotspot")
                seen_types.add(body["type"])
                assert "/#/" not in body["url"]
                if body["type"] == "article":
                    assert body["url"] == "/articles/random-walk-art"
                else:
                    assert body["url"].startswith("/hotspots/")
            assert len(seen_types) >= 1

    asyncio.run(_run())


def test_agent_and_chat_batch_delete_sessions_and_buckets(tmp_path: Path):
    """Verify batch deletion by IDs, time buckets (last_7_days / empty_or_untitled), and community read-only guard."""

    async def _run():
        async with _isolated_v4_env(tmp_path) as (client, session_maker, _upload_dir):
            users = await _seed_users(session_maker)
            admin = users["admin"]
            alice = users["user_a"]
            admin_headers = users["admin_headers"]
            alice_headers = users["user_a_headers"]

            now_utc = datetime.utcnow()
            async with session_maker() as db:
                # Admin's own agent session (today)
                ag_today = AgentSession(
                    title="今日研读",
                    source="admin",
                    admin_id=admin.id,
                    created_at=now_utc,
                    updated_at=now_utc,
                )
                # Admin's own agent session (3 days ago -> last_7_days)
                ag_7d = AgentSession(
                    title="三天前研读",
                    source="admin",
                    admin_id=admin.id,
                    created_at=now_utc - timedelta(days=3),
                    updated_at=now_utc - timedelta(days=3),
                )
                # Admin's frontend_sync session (untitled junk)
                cs_admin_junk = ChatSession(
                    title="新对话",
                    user_id=admin.id,
                    is_ephemeral=False,
                    synced_to_admin=True,
                    created_at=now_utc - timedelta(days=2),
                    updated_at=now_utc - timedelta(days=2),
                )
                # Admin's frontend_sync session (40 days ago -> last_year)
                cs_admin_year = ChatSession(
                    title="去年深度提问",
                    user_id=admin.id,
                    is_ephemeral=False,
                    synced_to_admin=True,
                    created_at=now_utc - timedelta(days=40),
                    updated_at=now_utc - timedelta(days=40),
                )
                # Alice's community session (3 days ago -> MUST NOT be deleted by admin!)
                cs_alice = ChatSession(
                    title="Alice 社区提问",
                    user_id=alice.id,
                    is_ephemeral=False,
                    synced_to_admin=True,
                    created_at=now_utc - timedelta(days=3),
                    updated_at=now_utc - timedelta(days=3),
                )
                db.add_all([ag_today, ag_7d, cs_admin_junk, cs_admin_year, cs_alice])
                await db.flush()
                db.add(ChatMessage(session_id=cs_admin_year.id, role="user", content="Q"))
                db.add(ChatMessage(session_id=cs_alice.id, role="user", content="Hi"))
                await db.commit()
                ids = {
                    "ag_today": ag_today.id,
                    "ag_7d": ag_7d.id,
                    "cs_admin_junk": cs_admin_junk.id,
                    "cs_admin_year": cs_admin_year.id,
                    "cs_alice": cs_alice.id,
                }

            # 1) Admin attempts to batch-delete by IDs including Alice's session -> Alice skipped!
            r1 = await client.post(
                "/api/v1/agent/sessions/batch-delete",
                headers=admin_headers,
                json={"session_ids": [ids["cs_admin_year"], ids["cs_alice"]]},
            )
            assert r1.status_code == 200, r1.text
            b1 = r1.json()
            assert b1["deleted_count"] == 1
            assert b1["deleted_ids"] == [ids["cs_admin_year"]]
            assert ids["cs_alice"] in b1["skipped_ids"]

            # 2) Admin clears last_7_days bucket -> deletes ag_7d & cs_admin_junk, keeps ag_today & cs_alice
            r2 = await client.post(
                "/api/v1/agent/sessions/batch-delete",
                headers=admin_headers,
                json={"bucket": "last_7_days", "tz_offset_minutes": 480},
            )
            assert r2.status_code == 200, r2.text
            b2 = r2.json()
            assert set(b2["deleted_ids"]) == {ids["ag_7d"], ids["cs_admin_junk"]}

            # Verify ag_today still present for admin, and cs_alice still intact for Alice
            r_mine = await client.get("/api/v1/agent/sessions?scope=mine", headers=admin_headers)
            assert r_mine.status_code == 200
            assert [s["id"] for s in r_mine.json()] == [ids["ag_today"]]

            r_comm = await client.get("/api/v1/agent/sessions?scope=community", headers=admin_headers)
            assert r_comm.status_code == 200
            assert [s["id"] for s in r_comm.json()] == [ids["cs_alice"]]

            # 3) Alice batch-deletes her own last_7_days via /chat/sessions/batch-delete
            r3 = await client.post(
                "/api/v1/chat/sessions/batch-delete",
                headers=alice_headers,
                json={"bucket": "last_7_days", "tz_offset_minutes": 480},
            )
            assert r3.status_code == 200, r3.text
            assert r3.json()["deleted_ids"] == [ids["cs_alice"]]

            r_alice_left = await client.get("/api/v1/chat/sessions/mine", headers=alice_headers)
            assert r_alice_left.status_code == 200
            assert r_alice_left.json() == []

    asyncio.run(_run())

