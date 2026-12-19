"""Wave 21 Agentic-SAG2 Technical Proper-Noun Tokenization, Multi-Hop Recall & Read-Only Benchmark Suite.

Covers:
1. 18+ frontier AI / systems proper nouns with `-`, `:`, `.`, `+` (`DeepSeek-V4.1`, `Qwen3.8-235B`,
   `FP8-E4M3`, `BitNet-b1.58`, `SM-2`, `arXiv:2610.22588v2`, `arXiv:2610.22588`, `C++20`, `C++23`,
   `g++14`, `GPT-5.2-mini`, `Llama-4-Maverick`, `vLLM-0.8.5`, `FlashAttention-3`, `INT4-AWQ`,
   `RoPE-2D`, `GRPO+DAPO`, `H100-SXM5`, `NVFP4-MXFP8`):
   - Zero FTS5 syntax errors (`-V4` / `-E4M3` / `-2` NEVER parsed as FTS5 `NOT` column exclusion;
     `arXiv:` NEVER triggers `no such column: arXiv`; `C++20` NEVER fails on `+` or drops to empty);
   - Exact #1 precision recall via both `search_passages_grouped_fast` and full `sag2_search`.
2. True multi-hop hypergraph bridge-term recall (H=1 2-hop & H=2 3-hop) across documents using
   frontier compound bridge terms (`FP8-E4M3`, `C++20`, `arXiv:2610.22588v2`) with zero lexical
   overlap between query and target hop document.
3. Fault-tolerance & deterministic tie-breaking:
   - Empty DB (0 tables), corrupted `tags_json` / `sag2_meta` / `analytics_snapshot.json`,
     NaN/Inf term stats & scorer outputs, and isolated `df == 1` hypergraph nodes -> 0 exceptions;
   - Equal-score deterministic tie-break ordering (`article` > `hotspot` > `prompt` > `forum`, then `doc_id`).
4. Strict physical read-only `?mode=ro` + `PRAGMA query_only = ON` contract, zero `-wal`/`-shm`
   sidecar files, byte-identical corpus preservation, untouched public signatures, and `< 30ms`
   query latency benchmark on a 5,000+ passage corpus.

100% offline, deterministic, zero secrets, zero production DB mutation.
"""

from __future__ import annotations

import hashlib
import inspect
import json
import os
import sqlite3
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Tuple
from unittest.mock import patch

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.services.sag2 import sag2_indexer, sag2_retriever


# ---------------------------------------------------------------------------
# Helpers: Offline Source Blog DB & Benchmark SAG2 Corpus Builders
# ---------------------------------------------------------------------------


def _create_empty_source_blog_db(db_path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(str(db_path))
    conn.executescript(
        """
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
        """
    )
    conn.execute("INSERT INTO forum_categories VALUES (1, '技术交流')")
    return conn


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


# ---------------------------------------------------------------------------
# 1. Frontier 2026 Technical Proper Nouns (18+ cases: `-`, `:`, `.`, `+`)
# ---------------------------------------------------------------------------

FRONTIER_TECH_MATRIX: List[Tuple[str, str, str]] = [
    # (query_term, expected_slug_or_marker, document_body)
    ("DeepSeek-V4.1", "tok-deepseek-v41", "DeepSeek-V4.1 采用稀疏 MLA 注意力与多头潜变量压缩，显著降低显存占用。"),
    ("Qwen3.8-235B", "tok-qwen38-235b", "Qwen3.8-235B 在 MoE 稀疏路由下实现超长上下文数学推理突破。"),
    ("FP8-E4M3", "tok-fp8-e4m3", "FP8-E4M3 格式提供 4 位指数与 3 位尾数，是前向矩阵乘的主力低精度表示。"),
    ("BitNet-b1.58", "tok-bitnet-b158", "BitNet-b1.58 将权重压缩至三值 {-1, 0, +1}，大幅降低推理能耗。"),
    ("SM-2", "tok-sm-2", "SM-2 间隔重复调度算法根据易度因子动态计算复习间隔天数。"),
    ("arXiv:2610.22588v2", "tok-arxiv-sag2", "论文 arXiv:2610.22588v2 提出零向量多跳超图检索引擎 SAG2。"),
    ("arXiv:2610.22588", "tok-arxiv-sag2", ""),  # Cross-version alias targeting the v2 paper above!
    ("C++20", "tok-cpp20", "C++20 引入概念约束、协程与范围库，用于编写高性能零拷贝算子。"),
    ("C++23", "tok-cpp23", "C++23 新增 std::expected 与 mdspan，提升张量内核安全性。"),
    ("g++14", "tok-gpp14", "使用 g++14 编译 AVX-512 量化内核可获得更高的向量化吞吐。"),
    ("GPT-5.2-mini", "tok-gpt52-mini", "GPT-5.2-mini 在低延迟函数调用与结构化抽取场景下性价比突出。"),
    ("Llama-4-Maverick", "tok-llama4-maverick", "Llama-4-Maverick 结合 128 专家混合架构支持原生多模态输入。"),
    ("vLLM-0.8.5", "tok-vllm-085", "vLLM-0.8.5 引擎引入 V1 调度器与分块预填充，降低首字延迟。"),
    ("FlashAttention-3", "tok-fa3", "FlashAttention-3 借助 Hopper WGMMA 异步流水线实现硬件满载。"),
    ("INT4-AWQ", "tok-int4-awq", "INT4-AWQ 通过激活感知通道缩放保护关键权重免受量化崩塌。"),
    ("RoPE-2D", "tok-rope-2d", "RoPE-2D 旋转位置编码在任意分辨率视觉分块中保持相对几何不变性。"),
    ("GRPO+DAPO", "tok-grpo-dapo", "GRPO+DAPO 联合策略梯度裁剪方案有效缓解强化学习后训练熵坍塌。"),
    ("H100-SXM5", "tok-h100-sxm5", "H100-SXM5 通过 900GB/s NVLink 互联支持千卡张量并行通信。"),
    ("NVFP4-MXFP8", "tok-nvfp4-mxfp8", "NVFP4-MXFP8 混合微缩放量化在 Blackwell 硬件上释放双倍算力。"),
]


def test_frontier_tech_terms_fts5_precision_and_zero_syntax_misparse(tmp_path: Path):
    """All 18+ hyphen/colon/dot/plus technical proper nouns hit #1 with zero FTS5 syntax errors."""
    src_db = tmp_path / "blog_terms.db"
    sag2_dir = tmp_path / "sag2_terms"
    now = "2026-12-19T12:00:00"

    conn = _create_empty_source_blog_db(src_db)
    hid = 100
    expected_id_by_marker: Dict[str, int] = {}
    for term, marker, body in FRONTIER_TECH_MATRIX:
        if not body:
            continue
        hid += 1
        expected_id_by_marker[marker] = hid
        conn.execute(
            """
            INSERT INTO hot_topics (id, title, slug, summary, analysis_md, primary_category, topic_tag, status, heat_score, published_at, updated_at, created_at)
            VALUES (?, ?, ?, ?, ?, 'AI模型', '前沿评测', 'published', 88.0, ?, ?, ?)
            """,
            (hid, f"{term} 深度工程剖析", marker, body, f"## 核心机制\n{body}\n补充对比数据与部署实践。", now, now, now),
        )

    # Add confusable sibling distractors (same prefix, different version/suffix!) to prove
    # `-V4.1` / `-E4M3` / `-2` are matched positively rather than negated or diluted.
    distractors = [
        (501, "DeepSeek-R1 强化学习复盘", "dist-deepseek-r1", "DeepSeek-R1 基于纯强化学习训练，未提及 V4.1 架构。"),
        (502, "FP8-E5M2 梯度缩放实践", "dist-fp8-e5m2", "FP8-E5M2 侧重反向传播动态范围，与 E4M3 精度分布不同。"),
        (503, "arXiv:2501.00001 综述笔记", "dist-arxiv-other", "论文 arXiv:2501.00001 讨论经典检索增强方法。"),
        (504, "Qwen2.5-72B 部署指南", "dist-qwen25", "Qwen2.5-72B 在单机八卡下的量化推理吞吐表现。"),
        (505, "SM-90 架构共享内存分析", "dist-sm90", "SM-90 GPU 计算单元的寄存器文件与共享内存调度。"),
    ]
    for did, title, slug, body in distractors:
        conn.execute(
            """
            INSERT INTO hot_topics (id, title, slug, summary, analysis_md, primary_category, topic_tag, status, heat_score, published_at, updated_at, created_at)
            VALUES (?, ?, ?, ?, ?, 'AI模型', '参考对比', 'published', 80.0, ?, ?, ?)
            """,
            (did, title, slug, body, f"## 综述\n{body}", now, now, now),
        )
    conn.commit()
    conn.close()

    build_res = sag2_indexer.rebuild_sag2_corpus(source_db_path=src_db, data_dir=sag2_dir)
    assert build_res["ok"] is True
    corpus_db = sag2_dir / "sag2_corpus.db"
    assert corpus_db.is_file()

    # 1) Verify tokenizer never drops critical technical proper nouns
    assert "c++20" in sag2_retriever.tokenize_text("C++20")
    assert "c++" in sag2_retriever.tokenize_text("C++20")
    assert "2610.22588v2" in sag2_retriever.tokenize_text("arXiv:2610.22588v2")
    assert "2610.22588" in sag2_retriever.tokenize_text("arXiv:2610.22588v2")
    assert "2610.22588" in sag2_retriever.tokenize_text("arXiv:2610.22588")
    assert "deepseek-v4.1" in sag2_retriever.tokenize_text("DeepSeek-V4.1")
    assert "v4.1" in sag2_retriever.tokenize_text("DeepSeek-V4.1")
    assert "fp8-e4m3" in sag2_retriever.tokenize_text("FP8-E4M3")
    assert "bitnet-b1.58" in sag2_retriever.tokenize_text("BitNet-b1.58")
    assert "b1.58" in sag2_retriever.tokenize_text("BitNet-b1.58")
    assert "qwen3.8-235b" in sag2_retriever.tokenize_text("Qwen3.8-235B")
    assert "qwen3.8" in sag2_retriever.tokenize_text("Qwen3.8-235B")
    assert "sm-2" in sag2_retriever.tokenize_text("SM-2")
    assert "grpo+dapo" in sag2_retriever.tokenize_text("GRPO+DAPO")

    # 2) Test EVERY term directly through both `search_passages_grouped_fast` (raw unquoted!)
    #    and full `sag2_search`, asserting exact #1 hit and zero FTS5 syntax errors.
    with patch.dict(os.environ, {"SAG2_DISABLE_REMOTE_SCORER": "1"}, clear=False):
        for term, marker, _body in FRONTIER_TECH_MATRIX:
            expected_id = expected_id_by_marker[marker]

            # A. Fast grouped single-scan FTS5 with raw unquoted term
            grouped = sag2_retriever.search_passages_grouped_fast(
                corpus_db, term, ["hotspot"], limit=5
            )
            hits = grouped["hotspot"]
            assert hits, f"search_passages_grouped_fast missed frontier term {term!r}"
            assert hits[0]["doc_id"] == expected_id, (
                f"Expected doc_id={expected_id} ({marker}) at rank #1 for {term!r}, "
                f"got doc_id={hits[0]['doc_id']} ({hits[0]['title']})"
            )

            # B. Full SAG2 retriever pipeline
            res = sag2_retriever.sag2_search(term, data_dir=sag2_dir, H=1, top_k=5)
            assert res["evidence"], f"sag2_search missed frontier term {term!r}"
            assert res["evidence"][0]["doc_id"] == expected_id, (
                f"sag2_search rank #1 mismatch for {term!r}: "
                f"expected {expected_id}, got {res['evidence'][0]['doc_id']}"
            )

        # 3) Adversarial raw FTS5 syntax payloads directly into `search_passages_grouped_fast` & `sag2_search`
        adversarial_raw_queries = [
            "arXiv:2610.22588 NOT DeepSeek",
            "title_tok:DeepSeek-V4.1",
            "-title_tok -body_tok FP8-E4M3",
            "C++20 AND NOT ()",
            '"unclosed quote DeepSeek-V4.1',
            '"""',
            "---",
            "...",
            "+++",
            "NEAR/3(DeepSeek-V4.1, FP8-E4M3)",
            "body_tok:* ^SM-2",
            "\x00\x01arXiv:2610.22588v2\x1f",
        ]
        for nasty in adversarial_raw_queries:
            g = sag2_retriever.search_passages_grouped_fast(corpus_db, nasty, ["hotspot"], limit=4)
            assert isinstance(g["hotspot"], list)
            r = sag2_retriever.sag2_search(nasty, data_dir=sag2_dir, H=1, top_k=4)
            assert isinstance(r["evidence"], list)


# ---------------------------------------------------------------------------
# 2. Multi-Hop Hypergraph Bridge-Term Recall (2-Hop & 3-Hop Cross-Document)
# ---------------------------------------------------------------------------


def test_multihop_hypergraph_bridge_recall_with_frontier_tech_bridges(tmp_path: Path):
    """Cross-document 2-hop & 3-hop recall via hyphen/colon/plus bridge terms with zero lexical overlap."""
    src_db = tmp_path / "blog_multihop.db"
    sag2_dir = tmp_path / "sag2_multihop"
    now = "2026-12-19T14:00:00"

    conn = _create_empty_source_blog_db(src_db)

    # Chain A (2-hop via `FP8-E4M3`):
    #   Article #1: mentions `DeepSeek-V4.1` and bridge `FP8-E4M3` (zero mention of `Blackwell-B200` / `98.4%`)
    #   Hotspot #201: mentions `FP8-E4M3` and target answer `Blackwell-B200` / `98.4%` (zero mention of `DeepSeek-V4.1`)
    conn.execute(
        """
        INSERT INTO articles (id, title, slug, summary, content_md, category, status, view_count, published_at, updated_at, created_at)
        VALUES (1, 'DeepSeek-V4.1 推理架构实录', 'deepseek-v41-arch',
                '解析 DeepSeek-V4.1 的算子精度路径。',
                '## 算子设计\nDeepSeek-V4.1 在推理前向层全面启用 FP8-E4M3 量化张量核心，显著降低显存带宽瓶颈。',
                'AI基础设施', 'published', 500, ?, ?, ?)
        """,
        (now, now, now),
    )
    conn.execute(
        """
        INSERT INTO hot_topics (id, title, slug, summary, analysis_md, primary_category, topic_tag, status, heat_score, published_at, updated_at, created_at)
        VALUES (201, 'FP8-E4M3 硬件吞吐基准报告', 'fp8-e4m3-bench',
                'FP8-E4M3 实测吞吐与扩展性。',
                '## 集群实测\n在 Blackwell-B200 机柜上，FP8-E4M3 矩阵算子达成 98.4% 理论峰值算力利用率。',
                'AI基础设施', '集群评测', 'published', 94.0, ?, ?, ?)
        """,
        (now, now, now),
    )

    # Chain B (3-hop via `C++20` -> `arXiv:2610.22588v2` -> `ZeroCopyArena`):
    #   Article #2: `HeliosRuntime` -> bridge1 `C++20`
    #   Hotspot #202: bridge1 `C++20` -> bridge2 `arXiv:2610.22588v2`
    #   Prompt  #301: bridge2 `arXiv:2610.22588v2` -> final answer `ZeroCopyArena` (`0.18ms`)
    conn.execute(
        """
        INSERT INTO articles (id, title, slug, summary, content_md, category, status, view_count, published_at, updated_at, created_at)
        VALUES (2, 'HeliosRuntime 调度核心解析', 'helios-runtime',
                'HeliosRuntime 调度器底层实现。',
                '## 底层实现\nHeliosRuntime 调度器使用 C++20 无栈协程实现微秒级任务切换。',
                '后端架构', 'published', 420, ?, ?, ?)
        """,
        (now, now, now),
    )
    conn.execute(
        """
        INSERT INTO hot_topics (id, title, slug, summary, analysis_md, primary_category, topic_tag, status, heat_score, published_at, updated_at, created_at)
        VALUES (202, 'C++20 协程在检索系统中的实践', 'cpp20-retrieval-notes',
                'C++20 与论文 arXiv:2610.22588v2 联合工程笔记。',
                '## 架构演进\n结合 C++20 协程与论文 arXiv:2610.22588v2 提出的无向量超图索引，查询尾延迟大幅下降。',
                'AI基础设施', '检索引擎', 'published', 91.0, ?, ?, ?)
        """,
        (now, now, now),
    )
    conn.execute(
        """
        INSERT INTO prompts (id, title, description, content, category, status, use_count, like_count, created_at, updated_at)
        VALUES (301, 'arXiv:2610.22588v2 内存池审计模板',
                '核查 ZeroCopyArena 在 arXiv:2610.22588v2 中的 0.18ms 延迟配置。',
                '请核验 arXiv:2610.22588v2 实现中的 ZeroCopyArena 零拷贝内存池是否稳定低于 0.18ms。',
                'Dev', 'approved', 60, 15, ?, ?)
        """,
        (now, now),
    )

    # Neutral distractors so IDF & df statistics reflect a realistic corpus
    for idx in range(210, 222):
        conn.execute(
            """
            INSERT INTO hot_topics (id, title, slug, summary, analysis_md, primary_category, topic_tag, status, heat_score, published_at, updated_at, created_at)
            VALUES (?, ?, ?, ?, ?, 'AI应用', '工程实践', 'published', 65.0, ?, ?, ?)
            """,
            (
                idx,
                f"通用工程实践笔记 #{idx}",
                f"generic-note-{idx}",
                f"常规日志观测与容器指标告警策略 #{idx}。",
                f"## 监控方案\n讨论 Prometheus 指标采集、告警收敛与常规 SRE 巡检流程 #{idx}。",
                now,
                now,
                now,
            ),
        )

    conn.commit()
    conn.close()

    build_res = sag2_indexer.rebuild_sag2_corpus(source_db_path=src_db, data_dir=sag2_dir)
    assert build_res["ok"] is True

    # ---- Test 2-hop chain with offline deterministic BM25 fallback ----
    with patch.dict(os.environ, {"SAG2_DISABLE_REMOTE_SCORER": "1"}, clear=False):
        res_2hop = sag2_retriever.sag2_search(
            "DeepSeek-V4.1",
            data_dir=sag2_dir,
            H=1,
            K=4,
            L=12,
            top_k=8,
        )
    trace_2hop = res_2hop["sag2_trace"]
    hop1_urls = [s["url"] for s in trace_2hop["hop1_seeds"]]
    assert "/articles/deepseek-v41-arch" in hop1_urls
    assert "/hotspots/201" not in hop1_urls, "Hop 2 doc must NOT match directly in Hop 1"

    activated = [bt["term"] for bt in trace_2hop["activated_bridge_terms"]]
    assert "fp8-e4m3" in activated, f"Expected hyphenated bridge 'fp8-e4m3' activated, got {activated}"

    hop2_urls = [d["url"] for d in trace_2hop["hop2_discoveries"]]
    assert "/hotspots/201" in hop2_urls, f"Expected cross-doc Hop 2 hit /hotspots/201, got {hop2_urls}"

    ev_map = {ev["url"]: ev for ev in res_2hop["evidence"]}
    assert "/hotspots/201" in ev_map
    assert ev_map["/hotspots/201"]["hop"] == 2
    assert "Blackwell-B200" in ev_map["/hotspots/201"]["snippet"]

    # ---- Test 3-hop chain (H=2: HeliosRuntime -> C++20 -> arXiv:2610.22588v2 -> ZeroCopyArena) ----
    def _chain_scorer(_q: str, cands: List[Dict[str, Any]], _prior: List[str]) -> Dict[str, float]:
        scores: Dict[str, float] = {}
        for c in cands:
            body = c.get("body", "") + " " + c.get("title", "")
            if "ZeroCopyArena" in body:
                scores[c["passage_id"]] = 0.99
            elif "arXiv:2610.22588v2" in body:
                scores[c["passage_id"]] = 0.93
            elif "HeliosRuntime" in body:
                scores[c["passage_id"]] = 0.90
            else:
                scores[c["passage_id"]] = 0.05
        return scores

    res_3hop = sag2_retriever.sag2_search(
        "HeliosRuntime",
        data_dir=sag2_dir,
        H=2,
        K=4,
        L=12,
        top_k=8,
        custom_scorer=_chain_scorer,
    )
    ev_3hop_urls = [ev["url"] for ev in res_3hop["evidence"]]
    # Must have no duplicate passage IDs
    pids_3hop = [ev["passage_id"] for ev in res_3hop["evidence"]]
    assert len(pids_3hop) == len(set(pids_3hop))
    assert "/articles/helios-runtime" in ev_3hop_urls
    assert "/hotspots/202" in ev_3hop_urls
    assert "/prompts/301" in ev_3hop_urls
    ev_3hop_by_url = {ev["url"]: ev for ev in res_3hop["evidence"]}
    assert ev_3hop_by_url["/hotspots/202"]["hop"] == 2
    assert ev_3hop_by_url["/prompts/301"]["hop"] == 3
    assert res_3hop["evidence"][0]["url"] == "/prompts/301"


# ---------------------------------------------------------------------------
# 3. Hypergraph Fault Tolerance (Empty DB, Corrupt JSON, Isolated Nodes) &
#    Deterministic Tie-Break Sorting
# ---------------------------------------------------------------------------


def test_corrupt_json_empty_db_isolated_nodes_and_deterministic_tie_break(tmp_path: Path):
    """Zero crashes on empty DB, broken JSON, NaN weights, isolated nodes; deterministic tie-breaks."""
    # ---- Part A: Completely empty SQLite DB (0 tables) ----
    empty_dir = tmp_path / "sag2_empty"
    empty_dir.mkdir(parents=True, exist_ok=True)
    empty_db = empty_dir / "sag2_corpus.db"
    c_empty = sqlite3.connect(str(empty_db))
    c_empty.execute("PRAGMA journal_mode = DELETE")
    c_empty.commit()
    c_empty.close()
    # Also write corrupted analytics_snapshot.json to verify fallback resilience
    (empty_dir / "analytics_snapshot.json").write_text("{broken json!!!", encoding="utf-8")

    assert sag2_retriever.search_passages_grouped_fast(empty_db, "DeepSeek-V4.1", ["article", "hotspot"], 5) == {
        "article": [],
        "hotspot": [],
    }
    res_empty = sag2_retriever.sag2_search("DeepSeek-V4.1", data_dir=empty_dir)
    assert res_empty["evidence"] == []
    assert sag2_retriever.sag2_read_document("article", 1, data_dir=empty_dir)["found"] is False
    cmap_empty = sag2_retriever.sag2_corpus_map(data_dir=empty_dir)
    assert cmap_empty["total_documents"] == 0 and cmap_empty["items"] == []
    analytics_empty = sag2_retriever.sag2_site_analytics(data_dir=empty_dir)
    assert isinstance(analytics_empty, dict) and analytics_empty["totals"] == {}
    status_empty = sag2_retriever.get_sag2_status(data_dir=empty_dir)
    assert status_empty["ready"] is False

    # ---- Part B: Corrupted JSON / NaN term stats / Isolated node / Equal-score tie-break ----
    tie_dir = tmp_path / "sag2_tie_corrupt"
    tie_dir.mkdir(parents=True, exist_ok=True)
    tie_db = tie_dir / "sag2_corpus.db"
    conn = sqlite3.connect(str(tie_db))
    conn.execute("PRAGMA journal_mode = DELETE")
    sag2_indexer._init_corpus_schema(conn)

    # Deliberately insert in REVERSE priority order (forum -> prompt -> hotspot -> article #2 -> article #1)
    # with IDENTICAL tokenized text so BM25 scores tie 100%, plus corrupted tags_json / lesson_order!
    shared_text = "TieBreakKernel deterministic hypergraph scoring benchmark"
    shared_tok = sag2_retriever.tokenize_for_fts(shared_text)
    corrupt_rows = [
        ("forum", 10, None, "/forum/threads/10", shared_text, "{corrupt_json", "not_an_int"),
        ("prompt", 5, None, "/prompts/5", shared_text, "42", ""),
        ("hotspot", 3, "hs-3", "/hotspots/3", shared_text, '[null, {"bad": 1}, "ValidTag", 99]', "bad_num"),
        ("article", 2, "art-2", "/articles/art-2", shared_text, '{"not": "a list"}', None),
        ("article", 1, "art-1", "/articles/art-1", shared_text, '["CleanTag"]', "1"),
        # Isolated node: unique token `SolitaryHyperNode99` with df == 1 and broken JSON
        ("hotspot", 99, "isolated-99", "/hotspots/99", "SolitaryHyperNode99", "{broken", None),
    ]
    for rid, (dtype, did, slug, url, body_txt, bad_tags, bad_lesson) in enumerate(corrupt_rows, start=1):
        dk = f"{dtype}:{did}"
        pid = f"{dk}#p0"
        tok = sag2_retriever.tokenize_for_fts(body_txt)
        conn.execute(
            """
            INSERT INTO sag2_documents (
                doc_key, doc_type, doc_id, slug, url, title, summary, category, topic_tag,
                tags_json, lesson_order, heat_score, view_count, content_md, char_count, passage_count
            ) VALUES (?, ?, ?, ?, ?, ?, ?, '工程实践', '基准', ?, ?, 80.0, 10, ?, ?, 1)
            """,
            (dk, dtype, did, slug, url, body_txt, body_txt, bad_tags, bad_lesson, body_txt, len(body_txt)),
        )
        conn.execute(
            """
            INSERT INTO sag2_passages (
                rowid, passage_id, doc_key, doc_type, doc_id, slug, url, title, heading,
                chunk_index, category, topic_tag, tags_json, lesson_order, published_at,
                body, char_start, char_end, is_comment, body_tok
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', 0, '工程实践', '基准', ?, ?, '2026-12-19', ?, 0, ?, 0, ?)
            """,
            (rid, pid, dk, dtype, did, slug, url, body_txt, bad_tags, bad_lesson, body_txt, len(body_txt), tok),
        )
        conn.execute(
            "INSERT INTO sag2_passages_fts (rowid, title_tok, heading_tok, body_tok) VALUES (?, ?, '', ?)",
            (rid, tok, tok),
        )

    # Inject corrupted/NaN/Inf rows into sag2_term_stats & sag2_meta
    conn.execute("INSERT INTO sag2_term_stats (term, df, idf) VALUES ('solitaryhypernode99', 1, 2.5)")
    conn.execute("INSERT INTO sag2_term_stats (term, df, idf) VALUES ('tiebreakkernel', 5, 'NaN')")
    conn.execute("INSERT INTO sag2_term_stats (term, df, idf) VALUES ('deterministic', 5, 'Inf')")
    conn.execute("INSERT INTO sag2_term_stats (term, df, idf) VALUES ('hypergraph', -3, -1.0)")
    conn.execute("INSERT INTO sag2_meta (key, value) VALUES ('total_documents', 'corrupted_int')")
    conn.execute("INSERT INTO sag2_meta (key, value) VALUES ('total_passages', '6')")
    conn.execute("INSERT INTO sag2_meta (key, value) VALUES ('doc_counts_json', '{invalid_json')")
    conn.commit()
    conn.close()

    # 1) Corrupted metadata readers never raise and always sanitize tags to List[str]
    doc3 = sag2_retriever.sag2_read_document("hotspot", 3, data_dir=tie_dir)
    assert doc3["found"] is True
    assert doc3["tags"] == ["ValidTag", "99"]
    assert doc3["lesson_order"] is None

    doc_forum = sag2_retriever.sag2_read_document("forum", 10, data_dir=tie_dir)
    assert doc_forum["found"] is True and doc_forum["tags"] == []

    cmap = sag2_retriever.sag2_corpus_map(data_dir=tie_dir)
    assert cmap["total_documents"] == 6
    for item in cmap["items"]:
        assert isinstance(item["tags"], list)

    st = sag2_retriever.get_sag2_status(data_dir=tie_dir)
    assert st["ready"] is True
    assert st["total_documents"] == 0  # gracefully defaulted from 'corrupted_int'
    assert st["doc_counts"] == {}

    # 2) Isolated node (`df == 1`) returns Hop 1 cleanly with zero bridge expansion crash
    with patch.dict(os.environ, {"SAG2_DISABLE_REMOTE_SCORER": "1"}, clear=False):
        res_iso = sag2_retriever.sag2_search("SolitaryHyperNode99", data_dir=tie_dir, H=2, top_k=5)
    assert len(res_iso["evidence"]) == 1
    assert res_iso["evidence"][0]["doc_id"] == 99
    assert res_iso["evidence"][0]["tags"] == []
    assert res_iso["sag2_trace"]["hop2_count"] == 0

    # 3) Equal-score deterministic tie-break sorting:
    #    Expected canonical order: article#1 -> article#2 -> hotspot#3 -> prompt#5 -> forum#10
    expected_order = [
        ("article", 1),
        ("article", 2),
        ("hotspot", 3),
        ("prompt", 5),
        ("forum", 10),
    ]

    def _equal_tie_scorer(_q: str, cands: List[Dict[str, Any]], _prior: List[str]) -> Dict[str, float]:
        return {c["passage_id"]: 0.85 for c in cands}

    for _ in range(3):
        res_tie = sag2_retriever.sag2_search(
            "TieBreakKernel",
            data_dir=tie_dir,
            H=1,
            top_k=10,
            custom_scorer=_equal_tie_scorer,
        )
        actual_order = [(ev["doc_type"], ev["doc_id"]) for ev in res_tie["evidence"]]
        assert actual_order == expected_order, f"Non-deterministic tie-break order: {actual_order}"

    # 4) Corrupted NaN/Inf scorer outputs never crash and clamp cleanly to [0.0, 1.0]
    def _nan_scorer(_q: str, cands: List[Dict[str, Any]], _prior: List[str]) -> Dict[str, Any]:
        return {
            c["passage_id"]: (float("nan") if i % 2 == 0 else float("inf"))
            for i, c in enumerate(cands)
        }

    res_nan = sag2_retriever.sag2_search("TieBreakKernel", data_dir=tie_dir, H=1, top_k=5, custom_scorer=_nan_scorer)
    assert len(res_nan["evidence"]) == 5
    for ev in res_nan["evidence"]:
        assert 0.0 <= ev["score"] <= 1.0

    # 5) Fast grouped tie-break within same doc_type orders by ascending doc_id deterministically
    grouped_art = sag2_retriever.search_passages_grouped_fast(tie_db, "TieBreakKernel", ["article"], limit=5)
    assert [r["doc_id"] for r in grouped_art["article"]] == [1, 2]


# ---------------------------------------------------------------------------
# 4. Strict ?mode=ro Read-Only Guard, Zero -wal/-shm & < 30ms Latency Benchmark
# ---------------------------------------------------------------------------


def test_strict_readonly_no_wal_shm_and_under_30ms_latency_benchmark(tmp_path: Path):
    """5,000+ passage benchmark: strict ?mode=ro, zero -wal/-shm, zero byte mutation, < 30ms latency."""
    # Public contract guards
    assert sag2_retriever.JEV_MODEL == "jev-1.13-free"
    sig = inspect.signature(sag2_retriever.search_passages_grouped_fast)
    assert list(sig.parameters.keys()) == ["db_path", "fts_query", "requested_types", "limit"]

    sag2_dir = tmp_path / "sag2_bench_w21"
    sag2_dir.mkdir(parents=True, exist_ok=True)
    dbp = sag2_dir / "sag2_corpus.db"

    conn = sqlite3.connect(str(dbp))
    conn.execute("PRAGMA journal_mode = DELETE")
    sag2_indexer._init_corpus_schema(conn)

    # Seed 500 hotspots * 10 passages + 20 articles * 5 passages = 5,100 passages
    docs: List[tuple] = []
    passages: List[tuple] = []
    fts_rows: List[tuple] = []
    rid = 0

    frontier_bodies = [
        "DeepSeek-V4.1 sparse MLA FP8-E4M3 quantization arXiv:2610.22588v2 C++20 kernel " * 6,
        "Qwen3.8-235B BitNet-b1.58 SM-2 FlashAttention-3 vLLM-0.8.5 benchmark " * 6,
        "distributed storage compaction checkpoint kernel scheduler latency metrics " * 8,
    ]
    frontier_toks = [sag2_retriever.tokenize_for_fts(b) for b in frontier_bodies]

    for i in range(1, 501):
        dk = f"hotspot:{i}"
        variant = 0 if i % 10 == 0 else (1 if i % 10 == 5 else 2)
        title = (
            f"Hotspot {i} DeepSeek-V4.1 FP8-E4M3 arXiv:2610.22588v2"
            if variant == 0
            else (f"Hotspot {i} Qwen3.8-235B BitNet-b1.58 SM-2" if variant == 1 else f"Hotspot {i} Systems Note")
        )
        t_tok = sag2_retriever.tokenize_for_fts(title)
        docs.append((dk, "hotspot", i, f"h-{i}", f"/hotspots/{i}", title, f"Summary {i}", "AI模型", "前沿", "[]", 90.0, 100, 10, 2, "2026-12-19", frontier_bodies[variant], len(frontier_bodies[variant]), 10))
        for c in range(10):
            rid += 1
            passages.append(
                (rid, f"{dk}#p{c}", dk, "hotspot", i, f"h-{i}", f"/hotspots/{i}", title, f"Sec {c}", c, "AI模型", "前沿", "[]", "2026-12-19", frontier_bodies[variant], 0, len(frontier_bodies[variant]), 0, frontier_toks[variant])
            )
            fts_rows.append((rid, t_tok, f"sec {c}", frontier_toks[variant]))

    for i in range(1, 21):
        dk = f"article:{i}"
        variant = 0 if i <= 4 else 2
        title = f"Article {i} DeepSeek-V4.1 C++20 Kernel" if variant == 0 else f"Article {i} Engineering Note"
        t_tok = sag2_retriever.tokenize_for_fts(title)
        docs.append((dk, "article", i, f"a-{i}", f"/articles/a-{i}", title, f"Art {i}", "工程实践", "", "[]", 0.0, 200, 20, 3, "2026-12-19", frontier_bodies[variant], len(frontier_bodies[variant]), 5))
        for c in range(5):
            rid += 1
            passages.append(
                (rid, f"{dk}#p{c}", dk, "article", i, f"a-{i}", f"/articles/a-{i}", title, f"Part {c}", c, "工程实践", "", "[]", "2026-12-19", frontier_bodies[variant], 0, len(frontier_bodies[variant]), 0, frontier_toks[variant])
            )
            fts_rows.append((rid, t_tok, f"part {c}", frontier_toks[variant]))

    conn.executemany(
        """
        INSERT INTO sag2_documents (
            doc_key, doc_type, doc_id, slug, url, title, summary, category, topic_tag,
            tags_json, heat_score, view_count, like_count, comment_count, published_at,
            content_md, char_count, passage_count
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        """,
        docs,
    )
    conn.executemany(
        """
        INSERT INTO sag2_passages (
            rowid, passage_id, doc_key, doc_type, doc_id, slug, url, title, heading,
            chunk_index, category, topic_tag, tags_json, published_at, body,
            char_start, char_end, is_comment, body_tok
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        """,
        passages,
    )
    conn.executemany(
        "INSERT INTO sag2_passages_fts (rowid, title_tok, heading_tok, body_tok) VALUES (?,?,?,?)",
        fts_rows,
    )
    conn.execute("INSERT INTO sag2_meta (key, value) VALUES ('total_passages', ?)", (str(rid),))
    conn.execute("INSERT INTO sag2_meta (key, value) VALUES ('total_documents', ?)", (str(len(docs)),))
    conn.commit()
    conn.close()

    assert rid == 5100
    sha_before = _sha256_file(dbp)
    assert not Path(f"{dbp}-wal").exists()
    assert not Path(f"{dbp}-shm").exists()

    # Verify strict read-only connection enforces PRAGMA query_only=1 and blocks every write
    ro_conn = sag2_retriever._open_readonly_db(dbp)
    try:
        assert str(ro_conn.execute("PRAGMA journal_mode").fetchone()[0]).lower() == "delete"
        assert ro_conn.execute("PRAGMA query_only").fetchone()[0] == 1
        for mut_sql in (
            "INSERT INTO sag2_meta (key, value) VALUES ('hack', '1')",
            "UPDATE sag2_documents SET title = 'pwned' WHERE doc_id = 1",
            "DELETE FROM sag2_documents WHERE doc_id = 1",
            "CREATE TABLE evil (id INT)",
        ):
            with pytest.raises(sqlite3.OperationalError):
                ro_conn.execute(mut_sql)
    finally:
        ro_conn.close()

    # Prime covering-index cache once
    prime = sag2_retriever.search_passages_grouped_fast(dbp, "DeepSeek-V4.1", ["article", "hotspot"], limit=6)
    assert len(prime["article"]) == 4
    assert len(prime["hotspot"]) == 6

    # Benchmark frontier technical queries on 5,100 passages -> EVERY query must stay < 30ms!
    bench_queries = [
        "DeepSeek-V4.1",
        "FP8-E4M3",
        "arXiv:2610.22588v2",
        "arXiv:2610.22588",
        "C++20",
        "Qwen3.8-235B",
        "BitNet-b1.58",
        "SM-2",
    ]
    for q in bench_queries:
        t0 = time.perf_counter()
        res = sag2_retriever.search_passages_grouped_fast(dbp, q, ["article", "hotspot"], limit=6)
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        assert res["hotspot"], f"Expected hits for benchmark query {q!r}"
        assert elapsed_ms < 30.0, f"Latency regression on {q!r}: {elapsed_ms:.2f}ms (limit < 30ms)"

    # Also run sag2_search in offline read-only mode
    with patch.dict(os.environ, {"SAG2_DISABLE_REMOTE_SCORER": "1"}, clear=False):
        t0 = time.perf_counter()
        sr = sag2_retriever.sag2_search("arXiv:2610.22588v2", data_dir=sag2_dir, H=1, top_k=6)
        sag2_ms = (time.perf_counter() - t0) * 1000.0
        assert sr["evidence"]
        assert sag2_ms < 100.0, f"sag2_search too slow on 5,100 passages: {sag2_ms:.2f}ms"

    # Zero -wal / -shm sidecars created & byte-for-byte identical DB file
    assert not Path(f"{dbp}-wal").exists(), "Read-only query must NEVER create -wal file"
    assert not Path(f"{dbp}-shm").exists(), "Read-only query must NEVER create -shm file"
    assert _sha256_file(dbp) == sha_before, "sag2_corpus.db bytes mutated during read-only queries!"
