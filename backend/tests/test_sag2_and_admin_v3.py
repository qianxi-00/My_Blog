"""Phase 1 QA & Security Verification Suite: Agentic-SAG2, Read-Only Sandbox & Admin v3 APIs.

100% offline, deterministic, zero secrets, zero production DB mutation.

Coverage:
1. SAG2 True 2-Hop Bridge-Term Recall (arXiv:2610.22588v2 Algorithm 1 + Appendix G):
   - Entity A -> Passage 1 -> rare bridge term X -> Hop 2 recalls Passage 2 -> Answer B
   - Mocked Jev System One `noul` batch scores (primary scorer)
   - Automatic fallback to Appendix G Output-Rank LLM (`temperature=0`, `(m-i)/m`) on Jev HTTP 429
2. Jev Model Hard-Lock & Standalone Purity:
   - `sag2_retriever` ALWAYS sends `"model": "jev-1.13-free"` even when env vars try to override
   - Zero SQLAlchemy / FastAPI / Starlette / app imports in `sag2_retriever.py`
3. Zero PII Corpus & Physical Read-Only SQLite Guard:
   - `sag2_corpus.db` excludes `users`, `admins`, `email_verification_codes`, `subscribers`
   - Zero PII strings / draft / hidden / pending items in DB, Markdown docs, or analytics snapshot
   - `_open_readonly_db` raises `sqlite3.OperationalError` on INSERT / UPDATE / DELETE / CREATE
4. Read-Only Sandbox PreToolUse Hook, Registry & Deploy Security Contracts:
   - `strict_readonly_guard` denies Write/Edit/MultiEdit/NotebookEdit/WebFetch/WebSearch,
     destructive/network/corpus-writing Bash, and out-of-corpus Read/Grep/Glob
   - Allows `mcp__sag2__*`, corpus-scoped Read/Grep/Glob, and pure `python3 -I -c` math
   - Sandbox `/health` & `/v1/query/stream` internal token enforcement
   - `registry.py` exposes only 4 read-only SAG2 tools, zero write/SQL/API tools
   - `scripts/ci/deploy_backend.sh` build context & container isolation assertions
5. Auth Redline:
   - Unauthenticated & non-admin user calls to `/api/v1/agent/*`, `/api/v1/hotspots/admin/*`,
     `/api/v1/prompts/admin/*`, `/api/v1/articles/admin/*`, `/api/v1/comments/admin/*`,
     `/api/v1/admins/users*`, `/api/v1/admin/ops/sag2-*` return 401/403
6. Admin APIs v3 Regression Suite:
   - `/api/v1/hotspots/admin/stats` with 112 (>105) rows returns real full counts (never capped at 100)
   - Tags / `source_domains` / `source_types` derivation & server-side `sort_by`/`sort_order`
   - `/api/v1/hotspots/admin/batch`, `/api/v1/prompts/admin/{list,stats,batch}`,
     `/api/v1/articles/admin/{stats,batch}`, `/api/v1/comments/admin/{stats,batch}`,
     `/api/v1/admins/users` + `/api/v1/admins/users/{id}` (`recent_threads`/`recent_prompts`),
     `/api/v1/admin/ops/sag2-{status,rebuild}`
"""

from __future__ import annotations

import ast
import asyncio
import importlib.util
import json
import os
import re
import sqlite3
import sys
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Tuple
from unittest.mock import patch

import httpx
import pytest
from fastapi.testclient import TestClient
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.database import Base, get_db
from app.core.security import create_access_token, get_password_hash
from app.main import app
from app.models.article import Article, Tag
from app.models.comment import Comment, CommentReport
from app.models.forum import ForumCategory, ForumPost, ForumThread
from app.models.hot_topic import HotTopic, HotTopicBody, HotTopicSource
from app.models.prompt import Prompt
from app.models.user import User
from app.services.agent import registry as agent_registry
from app.services.sag2 import sag2_indexer, sag2_retriever

CST = timezone(timedelta(hours=8))


def _load_sandbox_server():
    sandbox_path = REPO_ROOT / "sandbox" / "sandbox_server.py"
    assert sandbox_path.is_file(), f"Missing {sandbox_path}"
    spec = importlib.util.spec_from_file_location("sandbox_server_qa_v3", sandbox_path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _create_mini_blog_db_with_2hop_and_pii(db_path: Path) -> None:
    """Create a realistic SQLite blog.db containing a true 2-hop chain, distractors, and PII tables."""
    conn = sqlite3.connect(str(db_path))
    conn.executescript(
        """
        CREATE TABLE users (
            id INTEGER PRIMARY KEY,
            username TEXT,
            email TEXT,
            password_hash TEXT,
            role TEXT
        );
        CREATE TABLE admins (
            id INTEGER PRIMARY KEY,
            username TEXT,
            email TEXT,
            password_hash TEXT
        );
        CREATE TABLE email_verification_codes (
            id INTEGER PRIMARY KEY,
            email TEXT,
            code TEXT
        );
        CREATE TABLE subscribers (
            id INTEGER PRIMARY KEY,
            email TEXT,
            token TEXT
        );
        CREATE TABLE articles (
            id INTEGER PRIMARY KEY,
            title TEXT,
            slug TEXT,
            summary TEXT,
            content_md TEXT,
            category TEXT,
            status TEXT,
            view_count INTEGER DEFAULT 0,
            like_count INTEGER DEFAULT 0,
            comment_count INTEGER DEFAULT 0,
            published_at TEXT,
            updated_at TEXT,
            created_at TEXT
        );
        CREATE TABLE hot_topics (
            id INTEGER PRIMARY KEY,
            title TEXT,
            slug TEXT,
            summary TEXT,
            analysis_md TEXT,
            primary_category TEXT,
            topic_tag TEXT,
            tags_json TEXT,
            key_points_json TEXT,
            series_key TEXT,
            series_title TEXT,
            lesson_order INTEGER,
            difficulty_level TEXT,
            review_score INTEGER,
            heat_score REAL DEFAULT 0,
            status TEXT,
            published_at TEXT,
            updated_at TEXT,
            created_at TEXT
        );
        CREATE TABLE prompts (
            id INTEGER PRIMARY KEY,
            title TEXT,
            description TEXT,
            content TEXT,
            category TEXT,
            status TEXT,
            use_count INTEGER DEFAULT 0,
            like_count INTEGER DEFAULT 0,
            created_at TEXT,
            updated_at TEXT
        );
        CREATE TABLE forum_categories (
            id INTEGER PRIMARY KEY,
            name TEXT
        );
        CREATE TABLE forum_threads (
            id INTEGER PRIMARY KEY,
            title TEXT,
            category_id INTEGER,
            status TEXT,
            is_hidden INTEGER DEFAULT 0,
            view_count INTEGER DEFAULT 0,
            like_count INTEGER DEFAULT 0,
            reply_count INTEGER DEFAULT 0,
            is_solved INTEGER DEFAULT 0,
            created_at TEXT,
            updated_at TEXT
        );
        CREATE TABLE forum_posts (
            id INTEGER PRIMARY KEY,
            thread_id INTEGER,
            floor INTEGER,
            nickname TEXT,
            content TEXT,
            status TEXT,
            is_hidden INTEGER DEFAULT 0,
            is_admin_post INTEGER DEFAULT 0
        );
        CREATE TABLE comments (
            id INTEGER PRIMARY KEY,
            target_type TEXT,
            target_id INTEGER,
            article_id INTEGER,
            nickname TEXT,
            email TEXT,
            ip_address TEXT,
            content TEXT,
            status TEXT,
            is_admin_reply INTEGER DEFAULT 0,
            created_at TEXT
        );
        """
    )

    # PII rows that MUST NEVER leak into sag2_corpus.db / docs / analytics_snapshot.json
    conn.execute(
        "INSERT INTO users VALUES (1, 'root_admin', 'pii.secret.user@private.invalid', '$2b$12$SecretHashUser999', 'super_admin')"
    )
    conn.execute(
        "INSERT INTO admins VALUES (1, 'ops_boss', 'ops.secret.boss@private.invalid', '$2b$12$SecretHashAdmin888')"
    )
    conn.execute(
        "INSERT INTO email_verification_codes VALUES (1, 'otp.victim@private.invalid', 'OTP-774921')"
    )
    conn.execute(
        "INSERT INTO subscribers VALUES (1, 'sub.private@private.invalid', 'SUB-TOKEN-XYZ999')"
    )

    now = "2026-12-14T10:00:00"

    # Passage 1 (Hop 1 seed): Mentions Entity A ("AuroraPulse") -> rare bridge term X ("zephyr-ring-kv").
    # Deliberately does NOT mention Answer B ("1.42TB/s" or "PolarisCluster").
    conn.execute(
        """
        INSERT INTO articles (id, title, slug, summary, content_md, category, status, view_count, like_count, published_at, updated_at, created_at)
        VALUES (1, 'AuroraPulse 推理引擎架构拆解', 'aurorapulse-architecture',
                '解析 AuroraPulse 推理引擎的调度层设计。',
                '## 核心机制\nAuroraPulse 是新一代长上下文推理引擎，其分布式显存通信核心全面基于 zephyr-ring-kv 协议实现跨节点键值同步。工程团队通过 zephyr-ring-kv 替代传统 NCCL 全归约以降低尾延迟。',
                'AI基础设施', 'published', 320, 40, ?, ?, ?)
        """,
        (now, now, now),
    )

    # Draft article (MUST NOT be indexed)
    conn.execute(
        """
        INSERT INTO articles (id, title, slug, summary, content_md, category, status, view_count, like_count, published_at, updated_at, created_at)
        VALUES (2, '未发布草稿内部备忘录', 'secret-draft-memo',
                '草稿摘要',
                'DRAFT_CONFIDENTIAL_TOKEN_5566 绝不可出现在只读知识库中。',
                'AI安全', 'draft', 0, 0, ?, ?, ?)
        """,
        (now, now, now),
    )

    # Passage 2 (Hop 2 target): Does NOT mention Entity A ("AuroraPulse") at all!
    # Only shares rare compound bridge term X ("zephyr-ring-kv") -> Answer B ("PolarisCluster", "1.42TB/s").
    conn.execute(
        """
        INSERT INTO hot_topics (id, title, slug, summary, analysis_md, primary_category, topic_tag, tags_json, review_score, heat_score, status, published_at, updated_at, created_at)
        VALUES (101, 'zephyr-ring-kv 千卡实测基准报告', 'zephyr-ring-kv-benchmark',
                'zephyr-ring-kv 在千卡集群下的吞吐极限测试。',
                '## 实测数据\n在 PolarisCluster 基准测试中，zephyr-ring-kv 实现了 1.42TB/s 的峰值带宽以及 98.7% 的线性扩展效率，显著优于传统 Ring-AllReduce。',
                'AI基础设施', '集群评测', '["集群评测"]', 92, 96.5, 'published', ?, ?, ?)
        """,
        (now, now, now),
    )

    # Distractors so IDF & corpus statistics are realistic (df(zephyr-ring-kv) == 2 across >= 6 passages)
    distractors = [
        (102, "视觉语言模型微调实战", "vlm-finetune", "介绍多模态视觉编码器对齐方法。", "AI模型", "多模态"),
        (103, "代码生成评测榜单对比", "code-bench", "对比开源代码大模型在仓库级修复任务的表现。", "AI模型", "代码模型"),
        (104, "Agent 工具安全隔离实践", "agent-sandbox", "阐述只读容器、能力裁剪与最小权限原则。", "AI安全", "安全治理"),
        (105, "数据库 WAL 并发调优笔记", "sqlite-wal", "讨论 SQLite WAL 模式下的读写并发与检查点策略。", "AI基础设施", "存储引擎"),
        (106, "企业知识库评估指标体系", "rag-eval", "总结多跳召回率、上下文精确度与幻觉率评测框架。", "AI应用", "RAG评测"),
    ]
    for hid, title, slug, body, cat, tag in distractors:
        conn.execute(
            """
            INSERT INTO hot_topics (id, title, slug, summary, analysis_md, primary_category, topic_tag, review_score, heat_score, status, published_at, updated_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 86, 60.0, 'published', ?, ?, ?)
            """,
            (hid, title, slug, body, f"## 概述\n{body}\n补充工程实践细节与参数分析。", cat, tag, now, now, now),
        )

    # Hidden hotspot (MUST NOT be indexed)
    conn.execute(
        """
        INSERT INTO hot_topics (id, title, slug, summary, analysis_md, primary_category, status, published_at, updated_at, created_at)
        VALUES (199, '已隐藏热点', 'hidden-hs', '隐藏', 'HIDDEN_HOTSPOT_SECRET_8899', 'AI安全', 'hidden', ?, ?, ?)
        """,
        (now, now, now),
    )

    # Prompts: 1 approved, 1 pending (pending MUST NOT be indexed)
    conn.execute(
        "INSERT INTO prompts VALUES (1, '论文精读助手', '结构化拆解顶会论文', '请按动机/方法/实验输出。', '科研', 'approved', 25, 12, ?, ?)",
        (now, now),
    )
    conn.execute(
        "INSERT INTO prompts VALUES (2, '待审核提示词', '未审', 'PENDING_PROMPT_SECRET_3322', '科研', 'pending', 0, 0, ?, ?)",
        (now, now),
    )

    # Forum: 1 approved public thread, 1 hidden thread
    conn.execute("INSERT INTO forum_categories VALUES (1, '技术交流')")
    conn.execute(
        "INSERT INTO forum_threads VALUES (1, '如何评测多跳检索召回率', 1, 'approved', 0, 55, 8, 1, 1, ?, ?)",
        (now, now),
    )
    conn.execute(
        "INSERT INTO forum_posts VALUES (1, 1, 1, '技术读者', '建议构造双跳桥接词测试集验证第二跳命中。', 'approved', 0, 0)"
    )
    conn.execute(
        "INSERT INTO forum_threads VALUES (2, '被隐藏的敏感帖', 1, 'approved', 1, 1, 0, 0, 0, ?, ?)",
        (now, now),
    )
    conn.execute(
        "INSERT INTO forum_posts VALUES (2, 2, 1, '匿名', 'HIDDEN_FORUM_SECRET_1122', 'approved', 1, 0)"
    )

    # Comments: 1 approved (must strip email/ip), 1 pending (must NOT be indexed)
    conn.execute(
        "INSERT INTO comments VALUES (1, 'article', 1, 1, '架构师老王', 'commenter.secret@private.invalid', '198.51.100.77', '实测调度延迟降低了不少！', 'approved', 0, ?)",
        (now,),
    )
    conn.execute(
        "INSERT INTO comments VALUES (2, 'article', 1, 1, '待审读者', 'pending.c@private.invalid', '198.51.100.88', 'PENDING_COMMENT_SECRET_4455', 'pending', 0, ?)",
        (now,),
    )

    conn.commit()
    conn.close()


# ===========================================================================
# 1. SAG2 True 2-Hop Bridge-Term Recall + Jev 429 Appendix G Fallback
# ===========================================================================


def test_sag2_true_2hop_bridge_recall_with_jev_and_429_output_rank_fallback(
    tmp_path: Path, monkeypatch
):
    """Query mentions Entity A only -> Hop 1 hits Passage 1 (A -> bridge X) -> Hop 2 recalls Passage 2 (X -> Answer B)."""
    src_db = tmp_path / "blog.db"
    sag2_dir = tmp_path / "sag2"
    _create_mini_blog_db_with_2hop_and_pii(src_db)

    build_res = sag2_indexer.rebuild_sag2_corpus(source_db_path=src_db, data_dir=sag2_dir)
    assert build_res["ok"] is True
    assert build_res["total_documents"] >= 8

    # ---- Case A: Primary Jev System One `noul` batch scorer ----
    jev_requests: List[Dict[str, Any]] = []

    def fake_post_jev(url: str, headers: Dict[str, str], payload: Dict[str, Any], timeout: float = 12.0):
        assert url == sag2_retriever.JEV_API_URL
        jev_requests.append({"url": url, "headers": headers, "payload": payload})
        cands = payload["state"]["candidates"]
        answers: Dict[str, Any] = {}
        for cid, text_body in cands.items():
            if "1.42TB/s" in text_body or "PolarisCluster" in text_body:
                answers[cid] = {"noul": 0.98}
            elif "AuroraPulse" in text_body and "zephyr-ring-kv" in text_body:
                answers[cid] = {"noul": 0.92}
            else:
                answers[cid] = {"noul": 0.05}
        return 200, {"answers": answers}

    monkeypatch.setattr(sag2_retriever, "_http_post_json", fake_post_jev)
    with patch.dict(
        os.environ,
        {"JEV_API_KEY": "dummy-jev-test-key", "SAG2_DISABLE_REMOTE_SCORER": "0"},
        clear=False,
    ):
        # Query mentions ONLY Entity A ("AuroraPulse") — zero lexical overlap with Passage 2!
        res_jev = sag2_retriever.sag2_search(
            "AuroraPulse 调度层架构详情",
            data_dir=sag2_dir,
            H=1,
            K=4,
            L=10,
            top_k=6,
        )

    trace_jev = res_jev["sag2_trace"]
    assert trace_jev["scorer_backend"] == "jev-1.13-free"
    assert trace_jev["jev_model"] == "jev-1.13-free"
    assert trace_jev["fallback_reason"] is None
    assert len(jev_requests) == 2  # Stage 2 (Hop 1) + Stage 5 (Shared-Context Final Rescore)
    for req in jev_requests:
        assert req["payload"]["model"] == "jev-1.13-free"

    # Passage 2 must NOT be in Hop 1 seeds (proving zero direct lexical match)
    hop1_urls = [s["url"] for s in trace_jev["hop1_seeds"]]
    assert "/articles/aurorapulse-architecture" in hop1_urls
    assert "/hotspots/101" not in hop1_urls

    activated_terms = [bt["term"] for bt in trace_jev["activated_bridge_terms"]]
    assert "zephyr-ring-kv" in activated_terms, f"Bridge term not activated: {activated_terms}"

    hop2_urls = [d["url"] for d in trace_jev["hop2_discoveries"]]
    assert "/hotspots/101" in hop2_urls, f"Passage 2 not recalled in Hop 2: {trace_jev['hop2_discoveries']}"

    ev_by_url = {ev["url"]: ev for ev in res_jev["evidence"]}
    assert "/hotspots/101" in ev_by_url
    assert ev_by_url["/hotspots/101"]["hop"] == 2
    assert ev_by_url["/hotspots/101"]["matched_bridge_term"] == "zephyr-ring-kv"
    assert "1.42TB/s" in ev_by_url["/hotspots/101"]["snippet"]
    # Canonical BrowserRouter URLs only (zero /#/)
    for ev in res_jev["evidence"]:
        assert "/#/" not in ev["url"]

    # ---- Case B: Jev HTTP 429 -> automatic Appendix G Output-Rank LLM fallback ----
    llm_requests: List[Dict[str, Any]] = []

    def fake_post_429_then_llm(
        url: str, headers: Dict[str, str], payload: Dict[str, Any], timeout: float = 12.0
    ):
        if url == sag2_retriever.JEV_API_URL:
            return 429, {"error": "rate_limit_exceeded"}
        assert url.endswith("/chat/completions")
        llm_requests.append({"url": url, "payload": payload})
        user_msg = payload["messages"][-1]["content"]
        # Extract candidate blocks `<pN>...</pN>` and rank Passage 2 / Passage 1 first
        blocks = re.findall(r"<(p\d+)>\n([\s\S]*?)\n</\1>", user_msg)
        ranked: List[str] = []
        for cid, body in blocks:
            if "1.42TB/s" in body:
                ranked.insert(0, cid)
            elif "AuroraPulse" in body and "zephyr-ring-kv" in body:
                ranked.append(cid)
        return 200, {"choices": [{"message": {"content": json.dumps(ranked)}}]}

    monkeypatch.setattr(sag2_retriever, "_http_post_json", fake_post_429_then_llm)
    with patch.dict(
        os.environ,
        {
            "JEV_API_KEY": "dummy-jev-test-key",
            "SAG2_LLM_BASE": "http://magpie.test:3425/v1",
            "SAG2_LLM_API_KEY": "dummy-llm-key",
            "SAG2_LLM_MODEL": "group/blog-main",
            "SAG2_DISABLE_REMOTE_SCORER": "0",
        },
        clear=False,
    ):
        res_fb = sag2_retriever.sag2_search(
            "AuroraPulse 调度层架构详情",
            data_dir=sag2_dir,
            H=1,
            K=4,
            L=10,
            top_k=6,
        )

    trace_fb = res_fb["sag2_trace"]
    assert trace_fb["scorer_backend"] == "llm-output-rank"
    assert "jev_http_429" in (trace_fb["fallback_reason"] or "")
    assert len(llm_requests) == 2
    for req in llm_requests:
        assert req["payload"]["temperature"] == 0
    assert "zephyr-ring-kv" in [bt["term"] for bt in trace_fb["activated_bridge_terms"]]
    assert any(
        ev["url"] == "/hotspots/101" and ev["hop"] == 2 and "1.42TB/s" in ev["snippet"]
        for ev in res_fb["evidence"]
    )


# ===========================================================================
# 2. Jev Model Hard-Lock & Standalone Zero-Framework Purity
# ===========================================================================


def test_sag2_jev_model_hard_locked_and_standalone_imports(tmp_path: Path, monkeypatch):
    """JEV_MODEL is hard-locked to 'jev-1.13-free' even under hostile env overrides; zero SQLAlchemy/FastAPI imports."""
    src_db = tmp_path / "blog.db"
    sag2_dir = tmp_path / "sag2"
    _create_mini_blog_db_with_2hop_and_pii(src_db)
    sag2_indexer.rebuild_sag2_corpus(source_db_path=src_db, data_dir=sag2_dir)

    seen_models: List[str] = []

    def fake_post(url: str, headers: Dict[str, str], payload: Dict[str, Any], timeout: float = 12.0):
        if url == sag2_retriever.JEV_API_URL:
            seen_models.append(payload["model"])
            return 200, {"answers": {cid: {"noul": 0.8} for cid in payload["state"]["candidates"]}}
        raise AssertionError(f"Unexpected endpoint: {url}")

    monkeypatch.setattr(sag2_retriever, "_http_post_json", fake_post)
    hostile_env = {
        "JEV_API_KEY": "dummy-jev-key",
        "JEV_MODEL": "jev-paid-override-attempt",
        "SAG2_JEV_MODEL": "gpt-5-override-attempt",
        "OPENAI_MODEL": "other-model",
        "SAG2_LLM_MODEL": "other-llm",
        "SAG2_DISABLE_REMOTE_SCORER": "0",
    }
    with patch.dict(os.environ, hostile_env, clear=False):
        assert sag2_retriever.JEV_MODEL == "jev-1.13-free"
        sag2_retriever.sag2_search("AuroraPulse", data_dir=sag2_dir)

    assert seen_models, "Expected at least one System One request"
    assert all(m == "jev-1.13-free" for m in seen_models), f"Model override leaked: {seen_models}"

    # AST import purity check
    retriever_file = BACKEND_DIR / "app" / "services" / "sag2" / "sag2_retriever.py"
    src_text = retriever_file.read_text(encoding="utf-8")
    assert "?mode=ro" in src_text
    assert "PRAGMA query_only = ON" in src_text

    tree = ast.parse(src_text)
    imported_roots = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                imported_roots.add(alias.name.split(".")[0])
        elif isinstance(node, ast.ImportFrom) and node.module:
            imported_roots.add(node.module.split(".")[0])

    for forbidden in ("sqlalchemy", "fastapi", "starlette", "app", "pydantic"):
        assert forbidden not in imported_roots, f"Forbidden import {forbidden} in sag2_retriever.py"


# ===========================================================================
# 3. Zero PII Tables & Physical Read-Only SQLite Guard
# ===========================================================================


def test_sag2_zero_pii_tables_and_readonly_sqlite_rejects_all_writes(tmp_path: Path):
    """sag2_corpus.db has zero PII tables/strings and rejects INSERT/UPDATE/DELETE/CREATE with OperationalError."""
    src_db = tmp_path / "blog.db"
    sag2_dir = tmp_path / "sag2"
    _create_mini_blog_db_with_2hop_and_pii(src_db)
    sag2_indexer.rebuild_sag2_corpus(source_db_path=src_db, data_dir=sag2_dir)

    corpus_db = sag2_dir / "sag2_corpus.db"
    assert corpus_db.is_file()

    # Check tables & journal_mode
    conn = sag2_retriever._open_readonly_db(corpus_db)
    try:
        tables = {
            r[0]
            for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }
        for forbidden_table in ("users", "admins", "email_verification_codes", "subscribers"):
            assert forbidden_table not in tables, f"PII table leaked: {forbidden_table}"

        jm = conn.execute("PRAGMA journal_mode").fetchone()[0]
        assert str(jm).lower() == "delete", f"Expected DELETE journal_mode for :ro mount, got {jm}"

        # All 4 SQL write primitives must raise sqlite3.OperationalError
        with pytest.raises(sqlite3.OperationalError):
            conn.execute("INSERT INTO sag2_meta(key, value) VALUES ('hack', '1')")
        with pytest.raises(sqlite3.OperationalError):
            conn.execute("UPDATE sag2_meta SET value = 'hacked' WHERE key = 'schema_version'")
        with pytest.raises(sqlite3.OperationalError):
            conn.execute("DELETE FROM sag2_meta")
        with pytest.raises(sqlite3.OperationalError):
            conn.execute("CREATE TABLE hacked_table (id INTEGER)")
    finally:
        conn.close()

    # Scan corpus DB dump, exported markdown tree, and analytics snapshot for zero PII/unpublished leaks
    forbidden_strings = [
        "pii.secret.user@private.invalid",
        "ops.secret.boss@private.invalid",
        "otp.victim@private.invalid",
        "sub.private@private.invalid",
        "commenter.secret@private.invalid",
        "198.51.100.77",
        "$2b$12$SecretHashUser999",
        "$2b$12$SecretHashAdmin888",
        "OTP-774921",
        "SUB-TOKEN-XYZ999",
        "DRAFT_CONFIDENTIAL_TOKEN_5566",
        "HIDDEN_HOTSPOT_SECRET_8899",
        "PENDING_PROMPT_SECRET_3322",
        "HIDDEN_FORUM_SECRET_1122",
        "PENDING_COMMENT_SECRET_4455",
    ]
    raw_db_bytes = corpus_db.read_bytes()
    for needle in forbidden_strings:
        assert needle.encode("utf-8") not in raw_db_bytes, f"Leaked into sag2_corpus.db: {needle}"

    for md_file in (sag2_dir / "docs").rglob("*.md"):
        content = md_file.read_text(encoding="utf-8")
        for needle in forbidden_strings:
            assert needle not in content, f"Leaked into {md_file}: {needle}"

    snap_text = (sag2_dir / "analytics_snapshot.json").read_text(encoding="utf-8")
    for needle in forbidden_strings:
        assert needle not in snap_text, f"Leaked into analytics_snapshot.json: {needle}"


# ===========================================================================
# 4. Sandbox PreToolUse Guard, Registry & Deploy Security Contracts
# ===========================================================================


def test_sandbox_strict_readonly_guard_and_deploy_security_contract(tmp_path: Path):
    """PreToolUse hook denies all mutation/exfil tools, allows SAG2/corpus reads/pure math; deploy script hardened."""
    sb = _load_sandbox_server()

    def _decide(tool_name: str, tool_input: Dict[str, Any]) -> str:
        res = asyncio.run(
            sb.strict_readonly_guard({"tool_name": tool_name, "tool_input": tool_input})
        )
        return res["hookSpecificOutput"]["permissionDecision"]

    # Denied cases
    denied = [
        ("Write", {"file_path": "/workspace/corpus/hack.md", "content": "bad"}),
        ("Edit", {"file_path": "/workspace/corpus/docs/articles/1.md", "old_string": "a", "new_string": "b"}),
        ("MultiEdit", {"file_path": "/workspace/corpus/docs/articles/1.md", "edits": []}),
        ("NotebookEdit", {"notebook_path": "/tmp/nb.ipynb"}),
        ("WebFetch", {"url": "https://example.com"}),
        ("WebSearch", {"query": "internal secrets"}),
        ("Bash", {"command": "rm -rf /tmp/test"}),
        ("Bash", {"command": "curl -X POST http://qianxi-blog:7860/api/v1/articles -d '{}'"}),
        ("Bash", {"command": "echo hacked > /workspace/corpus/pwn.md"}),
        ("Bash", {"command": "touch /workspace/corpus/pwn.md"}),
        ("Bash", {"command": "python3 -I -c \"open('/workspace/corpus/x','w').write('bad')\""}),
        ("Bash", {"command": "python3 -I -c \"import os; os.remove('/tmp/x')\""}),
        ("Bash", {"command": "python3 -I -c \"print(1)\" && curl https://evil.example"}),
        ("Read", {"file_path": "/data/blog.db"}),
        ("Read", {"file_path": "/workspace/corpus/../../etc/passwd"}),
        ("Grep", {"path": "/etc", "pattern": "root"}),
        ("Glob", {"path": "/data", "pattern": "*.db"}),
        ("execute_sql", {"sql": "DELETE FROM articles"}),
        ("call_api", {"method": "DELETE", "path": "/api/v1/articles/1"}),
    ]
    for name, inp in denied:
        assert _decide(name, inp) == "deny", f"Expected deny for {name}({inp})"

    # Allowed cases
    allowed = [
        ("mcp__sag2__sag2_search", {"question": "AuroraPulse"}),
        ("mcp__sag2__sag2_read_document", {"doc_type": "article", "doc_id": "1"}),
        ("mcp__sag2__sag2_corpus_map", {"category": "AI基础设施"}),
        ("mcp__sag2__sag2_site_analytics", {}),
        ("Read", {"file_path": "/workspace/corpus/docs/articles/1.md"}),
        ("Grep", {"path": "/workspace/corpus/docs", "pattern": "zephyr-ring-kv"}),
        ("Glob", {"path": "/workspace/corpus/docs", "pattern": "**/*.md"}),
        ("Bash", {"command": "python3 -I -c \"print(round((91 + 87 + 95) / 3, 2))\""}),
    ]
    for name, inp in allowed:
        assert _decide(name, inp) == "allow", f"Expected allow for {name}({inp})"

    # Sandbox FastAPI /health & Bearer auth redline
    with patch.dict(
        os.environ,
        {"SANDBOX_INTERNAL_TOKEN": "qa-v3-sandbox-secret", "SAG2_DATA_DIR": str(tmp_path)},
        clear=False,
    ):
        tc = TestClient(sb.app)
        h = tc.get("/health")
        assert h.status_code == 200
        assert h.json()["read_only"] is True
        r_no_tok = tc.post("/v1/query/stream", json={"query": "hello"})
        assert r_no_tok.status_code == 401
        r_bad_tok = tc.post(
            "/v1/query/stream",
            json={"query": "hello"},
            headers={"Authorization": "Bearer wrong-token"},
        )
        assert r_bad_tok.status_code == 401

    # Registry contract: strictly 4 read-only tools, zero write/sql/api
    expected_tools = {"sag2_search", "sag2_read_document", "sag2_corpus_map", "sag2_site_analytics"}
    for role in ("admin", "super_admin"):
        names = {t["function"]["name"] for t in agent_registry.build_all_tools(role)}
        assert names == expected_tools
    blocked_res, _ = asyncio.run(
        agent_registry.dispatch("execute_sql", {"sql": "SELECT 1"}, "", None, role="super_admin")
    )
    assert blocked_res["ok"] is False

    # deploy_backend.sh build context & zero-secret isolation checks
    deploy_sh = (REPO_ROOT / "scripts" / "ci" / "deploy_backend.sh").read_text(encoding="utf-8")
    assert "git archive HEAD sandbox backend/app/services/sag2/sag2_retriever.py" in deploy_sh
    assert 'docker build -q -t "$SANDBOX_IMAGE" -f "$SB/sandbox/Dockerfile" "$SB"' in deploy_sh
    assert '-v "$SAG2_HOST_DIR:/workspace/corpus:ro"' in deploy_sh
    assert "--read-only" in deploy_sh
    assert "--cap-drop=ALL" in deploy_sh
    assert "--security-opt=no-new-privileges" in deploy_sh

    # Inspect the exact SB_ENVF construction block to ensure forbidden secrets are NEVER injected
    m_sb_env = re.search(r"SB_ENVF=[\s\S]*?>\s*\"\$SB_ENVF\"", deploy_sh)
    assert m_sb_env, "Could not locate SB_ENVF block in deploy_backend.sh"
    sb_env_block = m_sb_env.group(0)
    for forbidden_env in ("JWT_SECRET_KEY", "SMTP_", "DEEPSEEK_API_KEY", "ANYSEARCH_API_KEYS", "blog.db"):
        assert forbidden_env not in sb_env_block, f"Forbidden env/mount {forbidden_env} in sandbox env block"

    # Inspect sandbox docker run block to ensure blog.db is NEVER mounted
    m_sb_run = re.search(r"docker run -d --name \"\$SANDBOX_LIVE\"[\s\S]*?\"\$SANDBOX_IMAGE\"", deploy_sh)
    assert m_sb_run, "Could not locate sandbox docker run block"
    assert "blog.db" not in m_sb_run.group(0)
    assert "/data/blog/data:/data" not in m_sb_run.group(0)


# ===========================================================================
# Isolated Async FastAPI Test Harness (File-based SQLite for SAG2 rebuild too)
# ===========================================================================


@asynccontextmanager
async def _isolated_api_env(tmp_path: Path):
    db_file = tmp_path / "blog_v3_test.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", future=True)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_maker = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def override_get_db():
        async with session_maker() as session:
            yield session

    prev_override = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = override_get_db

    prev_mat = os.environ.get("MATERIALIZE_DIR")
    prev_sag2 = os.environ.get("SAG2_DATA_DIR")
    prev_auto_sync = os.environ.get("SAG2_DISABLE_AUTO_SYNC")

    os.environ["MATERIALIZE_DIR"] = str(tmp_path / "static-cache")
    os.environ["SAG2_DATA_DIR"] = str(tmp_path / "sag2_data")
    os.environ["SAG2_DISABLE_AUTO_SYNC"] = "1"

    try:
        admin_pw = await get_password_hash("AdminPass!123")
        user_pw = await get_password_hash("UserPass!123")
        async with session_maker() as db:
            admin = User(
                username="qa_super_admin",
                email="qa_admin@example.com",
                password_hash=admin_pw,
                display_name="QA Admin",
                role="super_admin",
                status="active",
                email_verified=True,
            )
            normal_user = User(
                username="qa_normal_user",
                email="qa_user@example.com",
                password_hash=user_pw,
                display_name="QA Reader",
                role="user",
                status="active",
                email_verified=False,
            )
            db.add_all([admin, normal_user])
            await db.commit()
            await db.refresh(admin)
            await db.refresh(normal_user)

        admin_token = create_access_token({"sub": str(admin.id), "role": admin.role})
        user_token = create_access_token({"sub": str(normal_user.id), "role": normal_user.role})

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://testserver") as client:
            yield {
                "client": client,
                "session_maker": session_maker,
                "admin": admin,
                "normal_user": normal_user,
                "admin_headers": {"Authorization": f"Bearer {admin_token}"},
                "user_headers": {"Authorization": f"Bearer {user_token}"},
                "db_file": db_file,
                "sag2_dir": tmp_path / "sag2_data",
            }
    finally:
        if prev_override is not None:
            app.dependency_overrides[get_db] = prev_override
        else:
            app.dependency_overrides.pop(get_db, None)

        for key, prev in (
            ("MATERIALIZE_DIR", prev_mat),
            ("SAG2_DATA_DIR", prev_sag2),
            ("SAG2_DISABLE_AUTO_SYNC", prev_auto_sync),
        ):
            if prev is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = prev

        await engine.dispose()


# ===========================================================================
# 5. Auth Redline Tests (Unauthenticated & Non-Admin -> 401/403)
# ===========================================================================


def test_admin_auth_redline_rejects_unauthenticated_and_non_admin(tmp_path: Path):
    """Unauthenticated & non-admin calls to all admin agent/hotspots/prompts/articles/comments/ops routes return 401/403."""

    async def _run():
        async with _isolated_api_env(tmp_path) as env:
            client: AsyncClient = env["client"]
            user_headers = env["user_headers"]
            uid = env["normal_user"].id

            endpoints: List[Tuple[str, str, Dict[str, Any] | None]] = [
                ("GET", "/api/v1/agent/status", None),
                ("GET", "/api/v1/agent/sessions", None),
                ("POST", "/api/v1/agent/chat", {"content": "hello"}),
                ("GET", "/api/v1/hotspots/admin/stats", None),
                ("POST", "/api/v1/hotspots/admin/batch", {"ids": [1], "action": "hide"}),
                ("GET", "/api/v1/prompts/admin/list", None),
                ("GET", "/api/v1/prompts/admin/stats", None),
                ("POST", "/api/v1/prompts/admin/batch", {"ids": [1], "action": "approve"}),
                ("GET", "/api/v1/articles/admin/stats", None),
                ("POST", "/api/v1/articles/admin/batch", {"ids": [1], "action": "draft"}),
                ("GET", "/api/v1/comments/admin/stats", None),
                ("POST", "/api/v1/comments/admin/batch", {"ids": [1], "action": "approve"}),
                ("GET", "/api/v1/admins/users", None),
                ("GET", f"/api/v1/admins/users/{uid}", None),
                ("GET", "/api/v1/admin/ops/sag2-status", None),
                ("POST", "/api/v1/admin/ops/sag2-rebuild", None),
            ]

            for method, path, payload in endpoints:
                r_unauth = await client.request(method, path, json=payload)
                assert r_unauth.status_code in (401, 403), (
                    f"Unauthenticated {method} {path} returned {r_unauth.status_code}: {r_unauth.text}"
                )
                r_user = await client.request(method, path, json=payload, headers=user_headers)
                assert r_user.status_code in (401, 403), (
                    f"Non-admin {method} {path} returned {r_user.status_code}: {r_user.text}"
                )

    asyncio.run(_run())


# ===========================================================================
# 6A. Hotspots Admin Stats (>105 rows), Tags/Sources Derivation, Sorting & Batch
# ===========================================================================


def test_hotspots_admin_stats_over_105_tags_sources_sorting_and_batch(tmp_path: Path):
    """Verify /hotspots/admin/stats never caps at 100, derives tags/source_domains/source_types, sorts & batches."""

    async def _run():
        async with _isolated_api_env(tmp_path) as env:
            client: AsyncClient = env["client"]
            sm = env["session_maker"]
            headers = env["admin_headers"]
            today_cst = datetime.now(CST).date()
            base_time = datetime.now(timezone.utc).replace(tzinfo=None)

            # Seed 112 hotspots (>105!) with mixed statuses, categories, series, tags & manual sources
            async with sm() as db:
                t_ai = Tag(name="AI", slug="ai")
                t_kv = Tag(name="KV-Cache", slug="kv-cache")
                t_agent = Tag(name="Agent推理", slug="agent-reasoning")
                db.add_all([t_ai, t_kv, t_agent])
                await db.flush()

                seeded_ids: List[int] = []
                for idx in range(1, 113):
                    if idx <= 100:
                        st = "published"
                    elif idx <= 107:
                        st = "draft"
                    else:
                        st = "hidden"

                    is_today = idx <= 12 and st == "published"
                    cat = "AI基础设施" if idx % 2 == 0 else "AI模型"
                    skey = "llm-infra-track" if idx <= 6 else None
                    stitle = "大模型基础设施" if idx <= 6 else None
                    lorder = idx if idx <= 6 else None
                    rscore = 70 + (idx % 30)  # 70..99
                    hscore = float(1000 - idx)  # 999..888

                    ht = HotTopic(
                        topic_date=today_cst if is_today else (today_cst - timedelta(days=3)),
                        title=f"热点条目 #{idx:03d}",
                        slug=f"qa-hotspot-{idx:03d}",
                        summary=f"热点摘要 {idx}",
                        analysis_md=f"## 热点 {idx}\n详细分析内容。",
                        primary_category=cat,
                        topic_tag="推理优化" if idx == 1 else "多模态",
                        status=st,
                        series_key=skey,
                        series_title=stitle,
                        lesson_order=lorder,
                        review_score=rscore,
                        heat_score=hscore,
                        published_at=(
                            base_time - timedelta(minutes=idx)
                            if is_today
                            else (base_time - timedelta(days=5, minutes=idx))
                        ),
                    )
                    if idx == 1:
                        # Has bare "AI" + specific M2M tag + topic_tag -> bare "AI" should be dropped!
                        ht.tags = [t_ai, t_kv]
                    elif idx == 2:
                        ht.tags = [t_agent]
                    db.add(ht)
                    await db.flush()
                    seeded_ids.append(ht.id)

                    # Attach sources with source_type="manual" to verify friendly derivation
                    if idx == 1:
                        db.add_all(
                            [
                                HotTopicSource(
                                    topic_id=ht.id,
                                    source_type="manual",
                                    source_name="arXiv Paper",
                                    source_url="https://www.arxiv.org/abs/2612.00001",
                                    source_domain="www.arxiv.org:443",
                                ),
                                HotTopicSource(
                                    topic_id=ht.id,
                                    source_type="manual",
                                    source_name="GitHub Repo",
                                    source_url="https://github.com/org/repo",
                                    source_domain=None,
                                ),
                            ]
                        )
                    elif idx == 2:
                        db.add(
                            HotTopicSource(
                                topic_id=ht.id,
                                source_type="manual",
                                source_name="HF Model",
                                source_url="https://huggingface.co/org/model",
                                source_domain="huggingface.co",
                            )
                        )
                    elif idx == 3:
                        db.add(
                            HotTopicSource(
                                topic_id=ht.id,
                                source_type="manual",
                                source_name="Blog Post",
                                source_url="https://www.openai.com/blog/test",
                                source_domain="www.openai.com",
                            )
                        )

                await db.commit()

            # 1. GET /api/v1/hotspots/admin/stats returns FULL 112 counts (never capped at 100!)
            r_stats = await client.get("/api/v1/hotspots/admin/stats", headers=headers)
            assert r_stats.status_code == 200, r_stats.text
            assert "no-store" in r_stats.headers.get("cache-control", "").lower()
            st_data = r_stats.json()
            assert st_data["total"] == 112
            assert st_data["published"] == 100
            assert st_data["draft"] == 7
            assert st_data["hidden"] == 5
            assert st_data["today_published"] == 12
            assert st_data["curriculum_count"] == 6
            assert st_data["avg_review_score"] is not None
            cat_map = {c["name"]: c["count"] for c in st_data["categories"]}
            assert cat_map == {"AI基础设施": 56, "AI模型": 56}
            dom_map = {d["domain"]: d["count"] for d in st_data["source_domains"]}
            assert dom_map["arxiv.org"] == 1
            assert dom_map["github.com"] == 1
            assert dom_map["huggingface.co"] == 1
            assert dom_map["openai.com"] == 1
            assert any(s["slug"] == "llm-infra-track" and s["count"] == 6 for s in st_data["series"])

            # 2. Tags & source_domains & source_types derivation on list + detail
            r_list_arxiv = await client.get(
                "/api/v1/hotspots",
                params={"source_domain": "arxiv", "page_size": 10},
                headers=headers,
            )
            assert r_list_arxiv.status_code == 200
            arxiv_items = r_list_arxiv.json()["data"]
            assert len(arxiv_items) == 1
            it1 = arxiv_items[0]
            assert it1["id"] == seeded_ids[0]
            assert "KV-Cache" in it1["tags"]
            assert "推理优化" in it1["tags"]
            assert "AI" not in it1["tags"]  # bare "AI" dropped when specific tags exist
            assert it1["source_domains"] == ["arxiv.org", "github.com"]
            assert it1["source_types"] == ["arxiv", "github"]
            assert it1["source_type"] == "arxiv"

            # Check HF & web derivation
            r_hf = await client.get(
                "/api/v1/hotspots",
                params={"source_domain": "huggingface", "page_size": 10},
                headers=headers,
            )
            assert r_hf.status_code == 200
            assert len(r_hf.json()["data"]) == 1
            assert r_hf.json()["data"][0]["source_types"] == ["huggingface"]

            r_web = await client.get(
                "/api/v1/hotspots",
                params={"source_domain": "web", "page_size": 10},
                headers=headers,
            )
            assert r_web.status_code == 200
            assert len(r_web.json()["data"]) == 1
            assert r_web.json()["data"][0]["source_types"] == ["web"]

            # 3. Server-side sort_by / sort_order & series_slug alias
            r_rev_desc = await client.get(
                "/api/v1/hotspots",
                params={"sort_by": "review_score", "sort_order": "desc", "page_size": 10},
                headers=headers,
            )
            scores_desc = [x["review_score"] for x in r_rev_desc.json()["data"]]
            assert scores_desc == sorted(scores_desc, reverse=True)
            assert scores_desc[0] == 99

            r_rev_asc = await client.get(
                "/api/v1/hotspots",
                params={"sort_by": "review_score", "sort_order": "asc", "page_size": 10},
                headers=headers,
            )
            scores_asc = [x["review_score"] for x in r_rev_asc.json()["data"]]
            assert scores_asc == sorted(scores_asc)
            assert scores_asc[0] == 70

            r_heat_asc = await client.get(
                "/api/v1/hotspots",
                params={"sort_by": "heat_score", "sort_order": "asc", "page_size": 5},
                headers=headers,
            )
            heats_asc = [x["heat_score"] for x in r_heat_asc.json()["data"]]
            assert heats_asc == sorted(heats_asc)

            r_series = await client.get(
                "/api/v1/hotspots",
                params={"series_slug": "llm-infra-track", "sort_by": "lesson_order", "sort_order": "desc", "page_size": 10},
                headers=headers,
            )
            assert r_series.status_code == 200
            assert [x["lesson_order"] for x in r_series.json()["data"]] == [6, 5, 4, 3, 2, 1]

            r_curr = await client.get(
                "/api/v1/hotspots",
                params={"curriculum_only": "true", "sort_by": "lesson_order", "sort_order": "asc", "page_size": 20},
                headers=headers,
            )
            assert r_curr.status_code == 200
            assert r_curr.json()["total"] == st_data["curriculum_count"] == 6
            assert [x["lesson_order"] for x in r_curr.json()["data"]] == [1, 2, 3, 4, 5, 6]

            r_today = await client.get(
                "/api/v1/hotspots",
                params={"published_today": "true", "page_size": 20},
                headers=headers,
            )
            assert r_today.status_code == 200
            assert r_today.json()["total"] == st_data["today_published"]
            assert all(x["status"] == "published" for x in r_today.json()["data"])

            # 4. POST /api/v1/hotspots/admin/batch (publish / hide / draft / delete)
            draft_ids = seeded_ids[100:102]  # 2 draft rows
            r_pub = await client.post(
                "/api/v1/hotspots/admin/batch",
                json={"ids": draft_ids + [999999], "action": "publish"},
                headers=headers,
            )
            assert r_pub.status_code == 200
            assert r_pub.json()["affected"] == 2
            assert r_pub.json()["not_found_ids"] == [999999]

            r_hide = await client.post(
                "/api/v1/hotspots/admin/batch",
                json={"ids": [draft_ids[0]], "action": "hide"},
                headers=headers,
            )
            assert r_hide.status_code == 200 and r_hide.json()["affected"] == 1

            r_del = await client.post(
                "/api/v1/hotspots/admin/batch",
                json={"ids": [draft_ids[1]], "action": "delete"},
                headers=headers,
            )
            assert r_del.status_code == 200 and r_del.json()["affected"] == 1

            r_stats_after = await client.get("/api/v1/hotspots/admin/stats", headers=headers)
            assert r_stats_after.json()["total"] == 111
            assert r_stats_after.json()["hidden"] == 6

    asyncio.run(_run())


# ===========================================================================
# 6B. Prompts, Articles, Comments, Users Detail & SAG2 Ops Admin APIs
# ===========================================================================


def test_prompts_articles_comments_users_and_sag2_ops_admin_apis(tmp_path: Path, monkeypatch):
    """End-to-end regression for prompts/articles/comments admin stats+batch, users detail, and sag2 ops."""

    async def _run():
        async with _isolated_api_env(tmp_path) as env:
            client: AsyncClient = env["client"]
            sm = env["session_maker"]
            headers = env["admin_headers"]
            normal_user: User = env["normal_user"]

            # Seed Prompts, Articles, Comments, CommentReports, ForumThreads
            async with sm() as db:
                p1 = Prompt(
                    title="Coze 每日热点提炼",
                    description="从 Coze 同步的提示词",
                    content="请总结今日 AI 动态。",
                    category="Writing",
                    status="approved",
                    submitted_by="Coze Sync Bot",
                    use_count=80,
                    like_count=15,
                )
                p2 = Prompt(
                    title="代码重构专家",
                    description="用户投稿代码审阅",
                    content="请审查以下 Python 代码。",
                    category="Dev",
                    status="pending",
                    author_id=normal_user.id,
                    submitted_by=normal_user.display_name,
                    use_count=10,
                    like_count=40,
                )
                p3 = Prompt(
                    title="旧版被驳回提示词",
                    description="太短",
                    content="hi",
                    category="Dev",
                    status="rejected",
                    use_count=2,
                    like_count=1,
                )
                db.add_all([p1, p2, p3])

                a1 = Article(
                    title="SAG2 零向量检索原理详解",
                    slug="sag2-zero-vector-guide",
                    summary="零向量超图多跳检索工程指南",
                    content_md="# SAG2\n本文介绍零向量超图多跳检索与桥接词激活公式。",
                    category="AI基础设施",
                    status="published",
                    author_id=normal_user.id,
                    is_pinned=True,
                    view_count=500,
                    like_count=35,
                    published_at=datetime.now(timezone.utc).replace(tzinfo=None),
                )
                a2 = Article(
                    title="待审核社区投稿",
                    slug="pending-article-v3",
                    summary="草稿摘要",
                    content_md="# 投稿\n正文内容",
                    category="AI应用",
                    status="pending_review",
                    author_id=normal_user.id,
                    view_count=10,
                    like_count=2,
                )
                a3 = Article(
                    title="待删除草稿",
                    slug="draft-to-delete-v3",
                    summary="草稿",
                    content_md="# 草稿\n内容",
                    category="AI应用",
                    status="draft",
                    author_id=env["admin"].id,
                )
                db.add_all([a1, a2, a3])
                await db.flush()

                c1 = Comment(
                    target_type="article",
                    target_id=a1.id,
                    article_id=a1.id,
                    user_id=normal_user.id,
                    nickname="QA Reader",
                    content="已通过的优质评论",
                    status="approved",
                    is_reported=True,
                    report_count=2,
                )
                c2 = Comment(
                    target_type="article",
                    target_id=a1.id,
                    article_id=a1.id,
                    user_id=normal_user.id,
                    nickname="QA Reader",
                    content="待审核的新评论",
                    status="pending",
                )
                c3 = Comment(
                    target_type="article",
                    target_id=a1.id,
                    article_id=a1.id,
                    nickname="Spammer",
                    content="待删除的垃圾评论",
                    status="pending",
                )
                db.add_all([c1, c2, c3])
                await db.flush()

                rep = CommentReport(
                    comment_id=c1.id,
                    reason="误报测试",
                    reporter_identifier="qa-v3-reporter",
                    status="pending",
                )
                db.add(rep)

                fcat = ForumCategory(name="检索讨论", slug="retrieval-talk", description="讨论")
                db.add(fcat)
                await db.flush()

                fthread = ForumThread(
                    title="SAG2 在长文档上的分块经验",
                    category_id=fcat.id,
                    user_id=normal_user.id,
                    author_nickname=normal_user.display_name,
                    status="approved",
                    reply_count=3,
                    view_count=42,
                    like_count=5,
                    is_solved=True,
                )
                db.add(fthread)
                await db.flush()
                fpost = ForumPost(
                    thread_id=fthread.id,
                    user_id=normal_user.id,
                    nickname=normal_user.display_name,
                    floor=1,
                    content="950字目标长度加单句重叠在多跳召回中表现非常稳定。",
                    status="approved",
                )
                db.add(fpost)

                await db.commit()
                p1_id, p2_id, p3_id = p1.id, p2.id, p3.id
                a1_id, a2_id, a3_id = a1.id, a2.id, a3.id
                c1_id, c2_id, c3_id = c1.id, c2.id, c3.id

            # ---- 1. Prompts admin list / stats / batch ----
            r_pl = await client.get(
                "/api/v1/prompts/admin/list",
                params={"status": "all", "sort": "likes"},
                headers=headers,
            )
            assert r_pl.status_code == 200, r_pl.text
            assert "no-store" in r_pl.headers.get("cache-control", "").lower()
            pl_data = r_pl.json()
            assert pl_data["total"] == 3
            assert pl_data["data"][0]["id"] == p2_id  # highest like_count=40
            assert pl_data["data"][0]["source"] == "user"
            coze_row = next(x for x in pl_data["data"] if x["id"] == p1_id)
            assert coze_row["source"] == "coze"
            assert coze_row["usage_count"] == 80

            r_ps = await client.get("/api/v1/prompts/admin/stats", headers=headers)
            assert r_ps.status_code == 200
            ps = r_ps.json()
            assert ps["total"] == 3
            assert ps["approved"] == 1
            assert ps["pending"] == 1
            assert ps["rejected"] == 1
            assert ps["coze_synced"] == 1
            assert ps["total_usage"] == 92
            assert ps["total_likes"] == 56

            r_coze = await client.get(
                "/api/v1/prompts/admin/list",
                params={"status": "all", "source": "coze"},
                headers=headers,
            )
            assert r_coze.status_code == 200
            assert r_coze.json()["total"] == ps["coze_synced"] == 1
            assert r_coze.json()["data"][0]["id"] == p1_id
            assert r_coze.json()["data"][0]["source"] == "coze"

            r_pb1 = await client.post(
                "/api/v1/prompts/admin/batch",
                json={"ids": [p2_id], "action": "approve"},
                headers=headers,
            )
            assert r_pb1.status_code == 200 and r_pb1.json()["affected"] == 1

            r_pb2 = await client.post(
                "/api/v1/prompts/admin/batch",
                json={"ids": [p3_id], "action": "delete"},
                headers=headers,
            )
            assert r_pb2.status_code == 200 and r_pb2.json()["affected"] == 1

            r_ps2 = await client.get("/api/v1/prompts/admin/stats", headers=headers)
            assert r_ps2.json()["total"] == 2
            assert r_ps2.json()["approved"] == 2

            # ---- 2. Articles admin stats / batch ----
            r_as = await client.get("/api/v1/articles/admin/stats", headers=headers)
            assert r_as.status_code == 200, r_as.text
            assert "no-store" in r_as.headers.get("cache-control", "").lower()
            astats = r_as.json()
            assert astats["total"] == 3
            assert astats["published"] == 1
            assert astats["pending"] == 1
            assert astats["draft"] == 1
            assert astats["total_views"] == 510
            assert astats["total_likes"] == 37

            # Batch publish pending article, archive pinned article (stored safely as draft + unpinned), delete draft
            r_ab_pub = await client.post(
                "/api/v1/articles/admin/batch",
                json={"ids": [a2_id], "action": "publish"},
                headers=headers,
            )
            assert r_ab_pub.status_code == 200 and r_ab_pub.json()["affected"] == 1

            r_ab_arch = await client.post(
                "/api/v1/articles/admin/batch",
                json={"ids": [a1_id], "action": "archive"},
                headers=headers,
            )
            assert r_ab_arch.status_code == 200 and r_ab_arch.json()["affected"] == 1

            r_ab_del = await client.post(
                "/api/v1/articles/admin/batch",
                json={"ids": [a3_id], "action": "delete"},
                headers=headers,
            )
            assert r_ab_del.status_code == 200 and r_ab_del.json()["affected"] == 1

            # Restore a1 to published so SAG2 rebuild indexes it too
            await client.post(
                "/api/v1/articles/admin/batch",
                json={"ids": [a1_id], "action": "publish"},
                headers=headers,
            )

            # ---- 3. Comments admin stats / batch ----
            r_cs = await client.get("/api/v1/comments/admin/stats", headers=headers)
            assert r_cs.status_code == 200, r_cs.text
            assert r_cs.json() == {"total": 3, "approved": 1, "pending": 2, "reported": 1}

            r_cb_app = await client.post(
                "/api/v1/comments/admin/batch",
                json={"ids": [c2_id], "action": "approve"},
                headers=headers,
            )
            assert r_cb_app.status_code == 200 and r_cb_app.json()["affected"] == 1

            r_cb_dis = await client.post(
                "/api/v1/comments/admin/batch",
                json={"ids": [c1_id], "action": "dismiss_reports"},
                headers=headers,
            )
            assert r_cb_dis.status_code == 200 and r_cb_dis.json()["affected"] == 1

            r_cb_del = await client.post(
                "/api/v1/comments/admin/batch",
                json={"ids": [c3_id], "action": "delete"},
                headers=headers,
            )
            assert r_cb_del.status_code == 200 and r_cb_del.json()["affected"] == 1

            r_cs2 = await client.get("/api/v1/comments/admin/stats", headers=headers)
            assert r_cs2.json() == {"total": 2, "approved": 2, "pending": 0, "reported": 0}

            # Verify Article.comment_count was accurately recounted to 2
            async with sm() as db:
                refreshed_a1 = await db.get(Article, a1_id)
                assert refreshed_a1 is not None
                assert refreshed_a1.comment_count == 2

            # ---- 4. Admin Users filter (`email_verified`) + detail (`recent_threads`, `recent_prompts`) ----
            r_u_ver = await client.get(
                "/api/v1/admins/users",
                params={"email_verified": "verified", "role": "all", "status": "all"},
                headers=headers,
            )
            assert r_u_ver.status_code == 200
            assert all(u["email_verified"] is True for u in r_u_ver.json()["data"])

            r_u_unver = await client.get(
                "/api/v1/admins/users",
                params={"email_verified": "unverified"},
                headers=headers,
            )
            assert r_u_unver.status_code == 200
            assert len(r_u_unver.json()["data"]) == 1
            assert r_u_unver.json()["data"][0]["id"] == normal_user.id

            r_udet = await client.get(f"/api/v1/admins/users/{normal_user.id}", headers=headers)
            assert r_udet.status_code == 200, r_udet.text
            assert "no-store" in r_udet.headers.get("cache-control", "").lower()
            ud = r_udet.json()
            assert ud["stats"]["threads_total"] == 1
            assert ud["stats"]["prompts_total"] == 1
            assert len(ud["recent_threads"]) == 1
            assert ud["recent_threads"][0]["title"] == "SAG2 在长文档上的分块经验"
            assert ud["recent_threads"][0]["category_name"] == "检索讨论"
            assert len(ud["recent_prompts"]) == 1
            assert ud["recent_prompts"][0]["title"] == "代码重构专家"

            # ---- 5. Admin Ops SAG2 status & live atomic rebuild ----
            from app.api.v1 import admin_ops as admin_ops_mod

            async def _fake_sandbox_ping():
                return True, "ok"

            monkeypatch.setattr(admin_ops_mod, "_ping_sandbox_health", _fake_sandbox_ping)

            r_s0 = await client.get("/api/v1/admin/ops/sag2-status", headers=headers)
            assert r_s0.status_code == 200, r_s0.text
            assert "no-store" in r_s0.headers.get("cache-control", "").lower()
            s0 = r_s0.json()
            assert s0["corpus_ready"] is False
            assert s0["jev_model"] == "jev-1.13-free"
            assert s0["sandbox_healthy"] is True

            r_reb = await client.post("/api/v1/admin/ops/sag2-rebuild", headers=headers)
            assert r_reb.status_code == 200, r_reb.text
            reb = r_reb.json()
            assert reb["rebuilt"] is True
            assert reb["corpus_ready"] is True
            assert reb["passage_count"] > 0
            assert reb["term_count"] > 0
            assert reb["doc_counts"].get("article", 0) == 2
            assert reb["doc_counts"].get("prompt", 0) == 2
            assert reb["doc_counts"].get("forum", 0) == 1
            assert reb["elapsed_ms"] >= 0

            r_s1 = await client.get("/api/v1/admin/ops/sag2-status", headers=headers)
            assert r_s1.status_code == 200
            s1 = r_s1.json()
            assert s1["corpus_ready"] is True
            assert s1["passage_count"] == reb["passage_count"]

    asyncio.run(_run())
