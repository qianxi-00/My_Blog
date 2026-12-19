#!/usr/bin/env python3
"""热点选题库采集器（v2 硬核 AI 技术四源版：arXiv + HuggingFace Daily + AIHOT 纯技术流 + GitHub 前沿框架雷达）

数据源：
  1. arXiv 月度列表页 /list/{cat}/{YYYY-MM}?show=2000 + /abs/{id} 补摘要（按 7 大硬核分区均衡配额防偏科）
  2. HuggingFace daily_papers（https://huggingface.co/api/daily_papers?limit=100）——社区高赞论文与官方代码库优先加权
  3. 本地 AIHOT 静态精选流（/var/www/blog/dist/data/ai-feed.json）——严选开源框架/模型架构/系统机制，剔除融资与纯产品公关稿
  4. GitHub 前沿开源框架雷达（GitHub Search API + README 实质内容校验，离线/限流时安全降级跳过）

输出：写 SQLite 的 hotspot_topic_bank（UNIQUE(external_id) 幂等）。

用法：
  python3 harvest_topics.py --months 6 --per-month 250 --max-abstracts 2000
  python3 harvest_topics.py --sources hf,aihot,github --dry-run
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import sqlite3
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

DB = os.environ.get("BLOG_DB_PATH", "/data/blog/data/blog.db")
LOG = "/data/blog/logs/harvest-topics.log"
DEFAULT_AIHOT_FEED = "/var/www/blog/dist/data/ai-feed.json"
UA = "Mozilla/5.0 (compatible; QianxiBlogHarvester/3.0; +https://blog.qianxi7988.me)"
CATS = ["cs.LG", "cs.CL", "cs.AI", "cs.CV", "cs.RO", "cs.DC"]

# v2 七大硬核 AI 技术分区（中英双语关键词，同时支撑 arXiv/HF/GitHub 与中文 AIHOT 纯技术条目）
GENRES: dict[str, list[str]] = {
    "Agent工程与框架": [
        "agent harness", "agentic", "mcp", "model context protocol", "tool use", "tool calling",
        "function calling", "agent memory", "episodic memory", "working memory", "context engineering",
        "multi-agent", "sandbox", "coding agent", "computer use", "computer-use", "web agent",
        "gui agent", "autonomous agent", "langgraph", "react agent", "swe-bench", "browser agent",
        "retrieval-augmented", "rag", "trajectory", "智能体", "多智能体", "上下文工程", "工具调用",
    ],
    "模型架构与基础设计": [
        "moe", "mixture of experts", "mixture-of-experts", "mla", "multi-head latent attention",
        "gqa", "grouped-query attention", "linear attention", "sparse attention",
        "native sparse attention", "mamba", "state space", "ssm", "hybrid architecture",
        "dit", "diffusion transformer", "tokenizer", "tokenization", "scaling law",
        "rope", "rotary position", "transformer", "pretrain", "pre-train", "pretraining",
        "mid-training", "optimizer", "muon", "residual connection", "deltanet", "architecture",
        "routing", "混合专家", "注意力机制", "模型架构", "位置编码", "基础模型", "开源模型",
    ],
    "具身智能与世界模型": [
        "vla", "vision-language-action", "embodied", "humanoid", "manipulation", "locomotion",
        "sim2real", "sim-to-real", "isaac sim", "isaac lab", "mujoco", "diffusion policy",
        "action chunking", "world model", "lerobot", "bimanual", "dexterous", "robotics",
        "robotic", "teleoperation", "visuomotor", "quadruped", "具身智能", "机器人", "世界模型", "机械臂",
    ],
    "推理优化与系统工程": [
        "kv cache", "kv-cache", "pagedattention", "prefill-decode", "disaggregated serving",
        "speculative decoding", "eagle", "multi-token prediction", "vllm", "sglang",
        "radixattention", "fp8", "fp4", "int4", "quantization", "triton", "cuda", "kernel",
        "flashattention", "tensor parallel", "expert parallel", "pipeline parallel", "parallelism",
        "serving", "inference", "gpu memory", "continuous batching", "chunked prefill",
        "compiler", "throughput", "latency", "pruning", "compression", "edge deployment",
        "推理引擎", "推理优化", "量化", "内核", "显存", "吞吐", "投机采样", "长上下文部署",
    ],
    "强化学习与后训练": [
        "grpo", "rlvr", "verifiable reward", "ppo", "dpo", "rlhf", "prm", "process reward",
        "test-time scaling", "test-time compute", "self-play", "reinforcement learning",
        "policy gradient", "preference optimization", "post-training", "post-train",
        "reasoning rl", "reward model", "actor-critic", "direct preference", "alignment",
        "fine-tuning", "finetuning", "lora", "sft", "distillation", "synthetic data",
        "强化学习", "后训练", "推理模型", "奖励模型", "偏好优化", "蒸馏",
    ],
    "多模态与生成机制": [
        "vlm", "vision-language", "multimodal", "omni-modal", "video generation",
        "image generation", "spatial intelligence", "unified understanding", "flow matching",
        "rectified flow", "3d vae", "visual token", "anyres", "siglip", "clip",
        "speech", "audio", "3d generation", "text-to-video", "text-to-image",
        "多模态", "视频生成", "图像生成", "扩散模型", "视觉语言", "空间智能",
    ],
    "前沿AI框架与评测安全": [
        "benchmark", "evaluation", "mechanistic interpretability", "interpretability",
        "prompt injection", "jailbreak", "red teaming", "hallucination", "robustness",
        "safety", "privacy", "verifier", "formal verification", "ai framework",
        "open-source framework", "evaluation harness", "评测基准", "可解释性", "安全对齐", "开源框架",
    ],
}

# 每个月 arXiv 采集时各分区占比上限（与 enqueue_jobs.py 的 FRONTIER_GENRE_MIX 对齐）
ARXIV_GENRE_SHARE: dict[str, float] = {
    "Agent工程与框架": 0.24,
    "模型架构与基础设计": 0.20,
    "具身智能与世界模型": 0.14,
    "推理优化与系统工程": 0.14,
    "强化学习与后训练": 0.12,
    "多模态与生成机制": 0.10,
    "前沿AI框架与评测安全": 0.06,
}

# 剔除非 AI 通用算法创新的垂类临床/天文/传统金融/气象套壳噪声
EXCLUDE = [
    "physics", "astrophys", "astro", "astronomy", "cosmology", "quantum chemistry",
    "molecular dynamics", "genomic", "histopatholog", "radiology", "mri segmentation",
    "ct scan", "ultrasound", "electrocardiogram", "clinical trial", "clinical",
    "patient cohort", "medical imaging", "pathology", "oncology", "cardiology",
    "biology", "economics", "econometric", "stock price", "stock market",
    "portfolio optimization", "cryptocurrency", "finance", "financial forecasting",
    "social media sentiment", "crop yield", "soil moisture", "traffic flow prediction",
]

# 命中核心 AI 算法/系统机制关键词时免除误杀
ALGO_BREAKTHROUGH_GUARD = [
    "transformer", "mixture of experts", "mixture-of-experts", "kv cache", "kv-cache",
    "speculative decoding", "grpo", "rlvr", "diffusion policy", "vision-language-action",
    "world model", "agentic", "multi-agent", "flashattention", "mamba", "flow matching",
    "pagedattention", "mechanistic interpretability", "sparse attention", "linear attention",
]

# 仅命中单个泛词时视作低信噪比灌水预印本（需 >=2 词组合或具备强机制突破词才保留）
GENERIC_SINGLE_KEYWORDS = frozenset({
    "architecture", "routing", "inference", "benchmark", "evaluation", "safety",
    "privacy", "robustness", "hallucination", "alignment", "fine-tuning", "finetuning",
    "distillation", "synthetic data", "serving", "latency", "throughput", "pruning",
    "compression", "compiler", "transformer", "audio", "speech", "clip", "sandbox",
    "trajectory", "rag", "parallelism", "lora", "sft", "multimodal", "robotics", "robotic",
    "ai framework", "open-source framework",
})

# 一手开源代码与实证基准加权信号
CODE_SIGNAL_RE = re.compile(
    r"github\.com/[a-z0-9_.-]+/[a-z0-9_.-]+|huggingface\.co/[a-z0-9_.-]+|code\s+is\s+available|open[- ]source\s+(?:code|implementation|weights|model)",
    re.I,
)
EMPIRICAL_SIGNAL_RE = re.compile(
    r"\b(?:ablation|benchmark|outperforms?|state-of-the-art|sota|speedup|throughput|latency\s+reduction|empirical\s+evaluation|experiments?\s+show)\b",
    re.I,
)

# AIHOT 纯公关/融资/榜单口水战过滤词
AIHOT_PR_REJECT = [
    "融资", "估值", "亿美元", "亿元人民币", "上市", "ipo", "裁员", "起诉", "诉讼",
    "专利战", "涨价", "降价促销", "会员订阅", "股价", "市值", "收购传闻", "高管离职",
    "人事变动", "口水战", "登顶榜单", "广告营销", "融资轮",
    "funding round", "valuation", "series a", "series b", "series c", "lawsuit",
    "layoff", "pricing tier", "ipo filing", "acquired for",
]

# AIHOT 必须具备的硬核技术信号（开源仓库 / 技术报告 / 架构 / 推理 / 智能体 / 具身 / RL 机制）
AIHOT_TECH_SIGNALS = [
    "开源", "架构", "内核", "kernel", "推理", "inference", "量化", "fp8", "fp4", "int4",
    "moe", "mla", "attention", "kv cache", "kv-cache", "triton", "cuda", "vllm", "sglang",
    "agent", "智能体", "mcp", "sandbox", "沙盒", "harness", "框架", "framework", "sdk",
    "rl", "grpo", "rlvr", "ppo", "dpo", "后训练", "强化学习", "蒸馏", "benchmark", "评测",
    "vla", "具身", "机器人", "世界模型", "world model", "diffusion", "flow matching",
    "multimodal", "多模态", "vlm", "技术报告", "technical report", "论文", "paper",
    "github.com", "huggingface.co", "arxiv.org",
]

AIHOT_ALLOWED_CATEGORIES = {
    "model", "models", "ai-models",
    "opensource", "open-source",
    "research", "paper", "tech", "engineering", "framework",
    "product", "products", "ai-products", "firsthand", "industry",
    "模型", "开源", "技术", "研究", "论文", "一手", "产品", "行业",
}

GITHUB_RADAR_QUERIES = [
    ("agent framework OR mcp OR coding-agent OR multi-agent", "Agent工程与框架"),
    ("vllm OR sglang OR inference-engine OR speculative-decoding OR fp8", "推理优化与系统工程"),
    ("embodied-ai OR robotics vla OR lerobot OR world-model", "具身智能与世界模型"),
    ("grpo OR rlhf OR post-training OR verifiable-rewards llm", "强化学习与后训练"),
    ("diffusion-transformer OR flow-matching OR multimodal vlm", "多模态与生成机制"),
]

GITHUB_SKIP_NAME_PATTERNS = (
    "awesome-", "curated-", "papers-list", "reading-list", "prompt-list", "cheatsheet",
)


def log(msg: str) -> None:
    line = f"{dt.datetime.now().strftime('%Y-%m-%d %H:%M:%S')} {msg}"
    print(line, flush=True)
    try:
        os.makedirs(os.path.dirname(LOG), exist_ok=True)
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except Exception:
        pass


def get(url: str, timeout: int = 60, headers: dict[str, str] | None = None) -> str:
    req_headers = {"User-Agent": UA}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = r.read()
    return raw.decode("utf-8", errors="ignore")


def month_list(months: int) -> list[str]:
    today = dt.date.today()
    out = []
    seen = set()
    for i in range(months):
        y = today.year
        m = today.month - i
        while m <= 0:
            m += 12
            y -= 1
        ym = f"{y:04d}-{m:02d}"
        if ym not in seen:
            seen.add(ym)
            out.append(ym)
    return out


def parse_listing(html: str) -> list[tuple[str, str]]:
    items = []
    for chunk in html.split("<dt>")[1:]:
        m = re.search(r"/abs/(\d{4}\.\d{4,5})", chunk)
        if not m:
            continue
        aid = m.group(1)
        t = re.search(r"list-title mathjax'><span class='descriptor'>Title:</span>\s*(.*?)\s*</div>", chunk, re.S)
        title = re.sub(r"\s+", " ", t.group(1)).strip() if t else ""
        if title:
            items.append((aid, title))
    return items


def classify(text: str) -> tuple[str, int]:
    low = (text or "").lower()
    best, hits = "", 0
    for g, kws in GENRES.items():
        n = sum(1 for k in kws if k in low)
        if n > hits:
            best, hits = g, n
    return best, hits


def is_low_signal_single_hit(title: str, hits: int) -> bool:
    """过滤纯单泛词灌水预印本：hits>=2 直接通过；hits==1 时若唯一命中的只是泛词则剔除。"""
    if hits <= 0:
        return True
    if hits >= 2:
        return False
    low = (title or "").lower()
    matched = [k for kws in GENRES.values() for k in kws if k in low]
    if not matched:
        return True
    # 至少命中一个非泛化的高信噪比技术词（如 grpo/vla/pagedattention/flashattention 等）才放行
    return all(k in GENERIC_SINGLE_KEYWORDS for k in matched)


def compute_quality_bonus(
    title: str,
    abstract: str = "",
    *,
    github_repo: str = "",
    hf_upvotes: int = 0,
) -> tuple[float, int]:
    """对带开源代码、HF 高赞、实证基准/消融结论的高价值选题加权，返回 (score_bonus, depth_bonus)。"""
    blob = f"{title} {abstract}"
    score_bonus = 0.0
    depth_bonus = 0
    if github_repo or CODE_SIGNAL_RE.search(blob):
        score_bonus += 12.0
        depth_bonus += 10
    if EMPIRICAL_SIGNAL_RE.search(blob):
        score_bonus += 6.0
        depth_bonus += 6
    if hf_upvotes >= 50:
        score_bonus += 10.0
        depth_bonus += 8
    elif hf_upvotes >= 20:
        score_bonus += 6.0
        depth_bonus += 5
    return score_bonus, depth_bonus


def resolve_github_token() -> str:
    """自动读取 GITHUB_TOKEN 或 GH_TOKEN，防止 GitHub Search API 匿名 403 限流。"""
    return (os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN") or "").strip()


def excluded(title: str) -> bool:
    low = (title or "").lower()
    if any(g in low for g in ALGO_BREAKTHROUGH_GUARD):
        return False
    return any(x in low for x in EXCLUDE)


def is_aihot_technical(title: str, summary: str, reason: str, url: str) -> tuple[bool, str, int]:
    """严格判定 AIHOT 条目是否具备实质技术机制，剔除纯融资/公关/套壳新闻。"""
    blob = f"{title} {summary} {reason}".lower()
    url_low = (url or "").lower()
    if any(pr in blob for pr in AIHOT_PR_REJECT):
        return False, "", 0
    has_tech_signal = any(sig in blob or sig in url_low for sig in AIHOT_TECH_SIGNALS)
    if not has_tech_signal:
        return False, "", 0
    genre, hits = classify(blob)
    if hits == 0 or not genre:
        return False, "", 0
    return True, genre, hits


def _ensure_bank_schema(con: sqlite3.Connection) -> None:
    con.execute(
        """CREATE TABLE IF NOT EXISTS hotspot_topic_bank (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            source VARCHAR(16) NOT NULL,
            external_id VARCHAR(64) NOT NULL UNIQUE,
            title VARCHAR(300) NOT NULL,
            abstract TEXT,
            url VARCHAR(500),
            published_date DATE,
            categories VARCHAR(200),
            topic_genre VARCHAR(32),
            score NUMERIC(6,2) DEFAULT 0,
            status VARCHAR(12) DEFAULT 'pending',
            created_at DATETIME,
            series_key VARCHAR(64),
            lesson_order INTEGER,
            syllabus_json TEXT,
            tech_depth_score INTEGER
        )"""
    )
    existing_cols = {row[1] for row in con.execute("PRAGMA table_info(hotspot_topic_bank)").fetchall()}
    for col, ddl in (
        ("series_key", "VARCHAR(64)"),
        ("lesson_order", "INTEGER"),
        ("syllabus_json", "TEXT"),
        ("tech_depth_score", "INTEGER"),
    ):
        if col not in existing_cols:
            con.execute(f"ALTER TABLE hotspot_topic_bank ADD COLUMN {col} {ddl}")
    con.execute("CREATE INDEX IF NOT EXISTS ix_bank_status_score ON hotspot_topic_bank(status, score DESC)")
    con.commit()


def used_external_ids(con: sqlite3.Connection) -> set[str]:
    ids = set()
    for (url,) in con.execute("SELECT source_url FROM hot_topic_sources WHERE source_url IS NOT NULL"):
        u = str(url or "")
        m = re.search(r"arxiv\.org/(?:abs|pdf|html)/(\d{4}\.\d{4,5})", u)
        if m:
            ids.add(m.group(1))
        if u:
            ids.add(u.strip().lower())
    for (slug,) in con.execute("SELECT slug FROM hot_topics"):
        if slug:
            ids.add("slug:" + slug)
    return ids


def fetch_abstract(aid: str) -> tuple[str, str]:
    try:
        html = get(f"https://arxiv.org/abs/{aid}", timeout=30)
    except Exception as exc:
        return "", f"fetch_failed:{str(exc)[:60]}"
    m = re.search(r'<blockquote class="abstract mathjax">(.*?)</blockquote>', html, re.S)
    abstract = ""
    if m:
        abstract = re.sub(r"<[^>]+>", " ", m.group(1))
        abstract = re.sub(r"\s+", " ", abstract).replace("Abstract:", "").strip()
        for _a, _b in (("&#39;", chr(39)), ("&quot;", chr(34)), ("&amp;", "&"), ("&lt;", "<"), ("&gt;", ">")):
            abstract = abstract.replace(_a, _b)
    d = re.search(r"Submitted on (\d{1,2} \w+ \d{4})", html)
    date = ""
    if d:
        try:
            date = dt.datetime.strptime(d.group(1), "%d %B %Y").strftime("%Y-%m-%d")
        except Exception:
            date = ""
    return abstract, date


def harvest_hf_daily(
    con: sqlite3.Connection,
    seen: set[str],
    existing: set[str],
    limit: int = 100,
    dry_run: bool = False,
) -> tuple[int, int]:
    """采集 HuggingFace Daily Papers：社区高赞论文优先加权，并对已有 pending 论文提权。"""
    try:
        raw = get(f"https://huggingface.co/api/daily_papers?limit={limit}", timeout=30)
        items = json.loads(raw)
        if not isinstance(items, list):
            return 0, 0
    except Exception as exc:
        log(f"hf_daily_failed: {str(exc)[:100]}")
        return 0, 0

    now_str = dt.datetime.now().isoformat(timespec="seconds")
    inserted_rows = []
    boosted = 0
    for it in items:
        p = (it or {}).get("paper") or {}
        aid = str(p.get("id") or "").strip()
        if not re.fullmatch(r"\d{4}\.\d{4,5}", aid):
            continue
        if aid in seen:
            continue
        title = re.sub(r"\s+", " ", str(p.get("title") or "")).strip()
        if not title or excluded(title):
            continue
        summary = re.sub(r"\s+", " ", str(p.get("summary") or p.get("ai_summary") or "")).strip()
        upvotes = int(p.get("upvotes") or it.get("upvotes") or 0)
        gh_repo = str(p.get("githubRepo") or "").strip()
        pub_date = str(p.get("publishedAt") or it.get("publishedAt") or "")[:10] or dt.date.today().isoformat()
        genre, hits = classify(f"{title} {summary[:500]}")
        if not genre:
            genre = "模型架构与基础设计"

        q_score_bonus, q_depth_bonus = compute_quality_bonus(
            title, summary, github_repo=gh_repo, hf_upvotes=upvotes
        )
        score = round(
            min(
                99.0,
                50.0
                + min(24.0, upvotes * 0.65)
                + (6.0 if len(summary) >= 150 else 0.0)
                + q_score_bonus,
            ),
            2,
        )
        tech_depth = min(99, int(round(58 + hits * 6 + min(10, upvotes * 0.25) + q_depth_bonus)))

        if aid in existing:
            if not dry_run:
                cur = con.execute(
                    "UPDATE hotspot_topic_bank SET score = CASE WHEN score < ? THEN ? ELSE score END, "
                    "topic_genre = ?, "
                    "tech_depth_score = CASE WHEN tech_depth_score IS NULL OR tech_depth_score < ? THEN ? ELSE tech_depth_score END, "
                    "abstract = CASE WHEN (abstract IS NULL OR length(abstract) < 120) AND length(?) >= 120 THEN ? ELSE abstract END "
                    "WHERE external_id = ? AND status = 'pending'",
                    (score, score, genre, tech_depth, tech_depth, summary, summary, aid),
                )
                boosted += cur.rowcount
            continue

        existing.add(aid)
        extra_note = f" [HF upvotes={upvotes}" + (f", GitHub={gh_repo}" if gh_repo else "") + "]"
        inserted_rows.append((
            "hf_daily",
            aid,
            title[:300],
            (summary + extra_note)[:3000],
            f"https://arxiv.org/abs/{aid}",
            pub_date,
            f"hf_upvotes:{upvotes}",
            genre,
            score,
            "pending",
            now_str,
            tech_depth,
        ))

    if not dry_run and inserted_rows:
        con.executemany(
            """INSERT OR IGNORE INTO hotspot_topic_bank
            (source, external_id, title, abstract, url, published_date, categories, topic_genre, score, status, created_at, tech_depth_score)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
            inserted_rows,
        )
        con.commit()
    log(f"hf_daily fetched={len(items)} new={len(inserted_rows)} boosted_existing={boosted}")
    return len(inserted_rows), boosted


def harvest_aihot_feed(
    con: sqlite3.Connection,
    seen: set[str],
    existing: set[str],
    feed_path: str = DEFAULT_AIHOT_FEED,
    min_score: int = 76,
    max_items: int = 40,
    dry_run: bool = False,
) -> int:
    """从本地 ai-feed.json 严选具备架构/开源框架/系统机制细节的技术条目，剔除融资与纯产品公关稿。"""
    if not feed_path or not os.path.isfile(feed_path):
        log(f"aihot_feed_skip: file not found ({feed_path})")
        return 0
    try:
        data = json.loads(open(feed_path, encoding="utf-8").read())
    except Exception as exc:
        log(f"aihot_feed_parse_failed: {str(exc)[:100]}")
        return 0

    candidates = list(data.get("selected") or [])
    now_str = dt.datetime.now().isoformat(timespec="seconds")
    rows = []
    rejected_pr = 0
    for it in candidates:
        if len(rows) >= max_items:
            break
        if not isinstance(it, dict):
            continue
        item_id = str(it.get("id") or "").strip()
        if not item_id:
            continue
        ext_id = f"aihot:{item_id}"
        if ext_id in existing:
            continue
        ai_score = int(it.get("score") or 0)
        if ai_score < min_score:
            continue
        cat = str(it.get("category") or "").strip().lower()
        if cat and cat not in AIHOT_ALLOWED_CATEGORIES:
            continue
        links = it.get("links") or {}
        orig_url = str(links.get("original") or links.get("aihot") or "").strip()
        if not orig_url or orig_url.lower() in seen:
            continue
        m_ax = re.search(r"arxiv\.org/(?:abs|pdf|html)/(\d{4}\.\d{4,5})", orig_url)
        if m_ax and (m_ax.group(1) in seen or m_ax.group(1) in existing):
            continue
        if any(dom in orig_url.lower() for dom in ("mp.weixin.qq.com", "youtube.com", "youtu.be", "bilibili.com", "x.com/", "twitter.com/")):
            continue

        title = re.sub(r"\s+", " ", str(it.get("title") or "")).strip()
        summary = re.sub(r"\s+", " ", str(it.get("summary") or "")).strip()
        reason = re.sub(r"\s+", " ", str(it.get("reason") or "")).strip()
        if not title or len(summary) < 40:
            continue

        ok, genre, hits = is_aihot_technical(title, summary, reason, orig_url)
        if not ok:
            rejected_pr += 1
            continue

        src_name = str((it.get("source") or {}).get("name") or "AIHOT").strip()
        pub_date = str(it.get("publishedAt") or it.get("discoveredAt") or "")[:10] or dt.date.today().isoformat()
        abstract = f"{summary}\n推荐理由（{src_name}）：{reason}" if reason else f"{summary}（来源：{src_name}）"
        bank_score = round(min(97.0, 44.0 + ai_score * 0.58), 2)
        tech_depth = min(96, int(round(58 + hits * 8 + max(0, ai_score - 75) * 0.6)))

        existing.add(ext_id)
        rows.append((
            "aihot",
            ext_id,
            title[:300],
            abstract[:3000],
            orig_url[:500],
            pub_date,
            cat or "tech",
            genre,
            bank_score,
            "pending",
            now_str,
            tech_depth,
        ))

    if not dry_run and rows:
        con.executemany(
            """INSERT OR IGNORE INTO hotspot_topic_bank
            (source, external_id, title, abstract, url, published_date, categories, topic_genre, score, status, created_at, tech_depth_score)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
            rows,
        )
        con.commit()
    log(f"aihot_feed scanned={len(candidates)} new={len(rows)} rejected_non_tech={rejected_pr} min_score={min_score}")
    return len(rows)


def _fetch_github_readme(full_name: str, default_branch: str) -> str:
    for fname in ("README.md", "readme.md"):
        raw_url = f"https://raw.githubusercontent.com/{full_name}/{default_branch}/{fname}"
        try:
            text = get(raw_url, timeout=15)
            if text and len(text.strip()) >= 200:
                cleaned = re.sub(r"<[^>]+>", " ", text)
                cleaned = re.sub(r"!\[[^\]]*\]\([^)]*\)", " ", cleaned)
                cleaned = re.sub(r"\s+", " ", cleaned).strip()
                return cleaned[:1600]
        except Exception:
            continue
    return ""


def harvest_github_radar(
    con: sqlite3.Connection,
    seen: set[str],
    existing: set[str],
    max_items: int = 25,
    min_stars: int = 300,
    dry_run: bool = False,
) -> int:
    """前沿开源框架雷达：采集近期活跃且 README 有实质工程内容的 AI Agent/推理/具身/RL 仓库。"""
    since_date = (dt.date.today() - dt.timedelta(days=45)).isoformat()
    headers = {"Accept": "application/vnd.github+json"}
    gh_token = resolve_github_token()
    if gh_token:
        headers["Authorization"] = f"Bearer {gh_token}"

    now_str = dt.datetime.now().isoformat(timespec="seconds")
    rows = []
    scanned = 0

    for query_terms, fallback_genre in GITHUB_RADAR_QUERIES:
        if len(rows) >= max_items:
            break
        q = f"({query_terms}) stars:>={min_stars} pushed:>={since_date}"
        api_url = (
            "https://api.github.com/search/repositories?"
            + urllib.parse.urlencode({"q": q, "sort": "stars", "order": "desc", "per_page": "10"})
        )
        try:
            payload = json.loads(get(api_url, timeout=20, headers=headers))
            items = payload.get("items") or []
        except Exception as exc:
            log(f"github_radar_skip query={fallback_genre}: {str(exc)[:90]}")
            continue

        for repo in items:
            if len(rows) >= max_items:
                break
            scanned += 1
            if not isinstance(repo, dict):
                continue
            full_name = str(repo.get("full_name") or "").strip()
            html_url = str(repo.get("html_url") or "").strip()
            if not full_name or not html_url:
                continue
            if any(pat in full_name.lower() for pat in GITHUB_SKIP_NAME_PATTERNS):
                continue
            ext_id = f"gh:{full_name.lower()}"[:64]
            if ext_id in existing or html_url.lower() in seen:
                continue

            desc = re.sub(r"\s+", " ", str(repo.get("description") or "")).strip()
            topics = " ".join(str(t) for t in (repo.get("topics") or []))
            stars = int(repo.get("stargazers_count") or 0)
            lang = str(repo.get("language") or "").strip()
            branch = str(repo.get("default_branch") or "main").strip()
            pushed_at = str(repo.get("pushed_at") or "")[:10] or dt.date.today().isoformat()

            if len(desc) < 25 or excluded(f"{full_name} {desc}"):
                continue

            readme_excerpt = _fetch_github_readme(full_name, branch)
            if len(readme_excerpt) < 240:
                continue

            classify_text = f"{full_name} {desc} {topics} {readme_excerpt[:600]}"
            genre, hits = classify(classify_text)
            if hits == 0:
                genre = fallback_genre

            title = f"{full_name}: {desc}"[:300]
            abstract = (
                f"开源项目 {full_name}（Stars={stars}, Language={lang or 'N/A'}）：{desc}\n"
                f"README 摘要：{readme_excerpt[:1200]}"
            )[:3000]
            score = round(min(96.0, 58.0 + min(24.0, stars / 400.0) + min(12.0, hits * 3.0)), 2)
            tech_depth = min(96, int(round(66 + hits * 5 + min(12, stars / 600.0))))

            existing.add(ext_id)
            rows.append((
                "github_radar",
                ext_id,
                title,
                abstract,
                html_url[:500],
                pushed_at,
                f"github:{lang or 'multi'},stars:{stars}"[:200],
                genre,
                score,
                "pending",
                now_str,
                tech_depth,
            ))
        time.sleep(0.6)

    if not dry_run and rows:
        con.executemany(
            """INSERT OR IGNORE INTO hotspot_topic_bank
            (source, external_id, title, abstract, url, published_date, categories, topic_genre, score, status, created_at, tech_depth_score)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
            rows,
        )
        con.commit()
    log(f"github_radar scanned={scanned} new={len(rows)}")
    return len(rows)


def harvest_arxiv_lists(
    con: sqlite3.Connection,
    seen: set[str],
    existing: set[str],
    months: int,
    per_month: int,
    max_abstracts: int,
    dry_run: bool = False,
) -> int:
    candidates: dict[str, tuple[str, str, str, str, int]] = {}
    for ym in month_list(months):
        for cat in CATS:
            url = f"https://arxiv.org/list/{cat}/{ym}?skip=0&show=2000"
            try:
                html = get(url, timeout=120)
            except Exception as exc:
                log(f"list_failed {cat} {ym} {str(exc)[:80]}")
                continue
            items = parse_listing(html)
            added = 0
            for aid, title in items:
                if aid in seen or aid in existing or aid in candidates:
                    continue
                if excluded(title):
                    continue
                genre, hits = classify(title)
                if is_low_signal_single_hit(title, hits):
                    continue
                candidates[aid] = (title, genre, ym, cat, hits)
                added += 1
            log(f"list {cat} {ym} items={len(items)} kept={added}")
            time.sleep(1)

    by_month_genre: dict[tuple[str, str], list[tuple[int, str, str, str, str]]] = defaultdict(list)
    months_seen: set[str] = set()
    for aid, (title, genre, ym, cat, hits) in candidates.items():
        months_seen.add(ym)
        by_month_genre[(ym, genre)].append((hits, aid, title, genre, cat))

    picked: dict[str, tuple[str, str, str, str, int]] = {}
    for ym in sorted(months_seen, reverse=True):
        month_picked = 0
        for genre, share in ARXIV_GENRE_SHARE.items():
            cap = max(8, int(round(per_month * share)))
            lst = by_month_genre.get((ym, genre), [])
            lst.sort(key=lambda x: -x[0])
            for hits, aid, title, g, cat in lst[:cap]:
                if aid not in picked and month_picked < per_month:
                    picked[aid] = (title, g, ym, cat, hits)
                    month_picked += 1
        if month_picked < per_month:
            rest = []
            for genre in GENRES:
                for item in by_month_genre.get((ym, genre), []):
                    if item[1] not in picked:
                        rest.append(item)
            rest.sort(key=lambda x: -x[0])
            for hits, aid, title, g, cat in rest:
                if month_picked >= per_month:
                    break
                picked[aid] = (title, g, ym, cat, hits)
                month_picked += 1

    log(f"arxiv balanced candidates={len(picked)}")
    rows = []
    budget = max_abstracts
    now_str = dt.datetime.now().isoformat(timespec="seconds")
    for aid, (title, genre, ym, cat, hits) in picked.items():
        abstract, date = "", ""
        if budget > 0:
            abstract, date = fetch_abstract(aid)
            budget -= 1
            time.sleep(0.5)
        try:
            md = dt.datetime.strptime(ym, "%Y-%m")
            months_ago = max(0, (dt.date.today().year - md.year) * 12 + dt.date.today().month - md.month)
        except Exception:
            months_ago = 6
        freshness = max(0.0, 36.0 - months_ago * 6.0)
        kw = min(28.0, hits * 9.0)
        has_abs = 8.0 if len(abstract) >= 150 else 0.0
        cat_w = 10.0 if cat in ("cs.LG", "cs.CL", "cs.AI", "cs.RO") else 6.0
        q_score_bonus, q_depth_bonus = compute_quality_bonus(title, abstract)
        score = round(min(98.0, freshness + kw + has_abs + cat_w + q_score_bonus), 2)
        tech_depth = min(98, int(round(50 + hits * 7 + (10 if len(abstract) >= 200 else 0) + q_depth_bonus)))
        rows.append((
            "arxiv_list", aid, title[:300], abstract, f"https://arxiv.org/abs/{aid}",
            date or f"{ym}-01", cat, genre, score, "pending", now_str, tech_depth,
        ))
        if len(rows) % 100 == 0:
            log(f"enriched {len(rows)} last={aid}")

    if not dry_run and rows:
        con.executemany(
            """INSERT OR IGNORE INTO hotspot_topic_bank
            (source, external_id, title, abstract, url, published_date, categories, topic_genre, score, status, created_at, tech_depth_score)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
            rows,
        )
        con.commit()
    log(f"arxiv_list inserted_or_ignored={len(rows)}")
    return len(rows)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default="", help="SQLite 数据库路径（默认读 BLOG_DB_PATH）")
    ap.add_argument("--months", type=int, default=6)
    ap.add_argument("--max-abstracts", type=int, default=1200)
    ap.add_argument("--per-month", type=int, default=250)
    ap.add_argument("--sources", default="arxiv,hf,aihot,github", help="逗号分隔：arxiv,hf,aihot,github")
    ap.add_argument("--aihot-feed", default=DEFAULT_AIHOT_FEED)
    ap.add_argument("--aihot-min-score", type=int, default=76)
    ap.add_argument("--github-max-items", type=int, default=25)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    db_path = args.db or os.environ.get("BLOG_DB_PATH", DB)
    sources = {s.strip().lower() for s in args.sources.split(",") if s.strip()}

    con = sqlite3.connect(db_path, timeout=30)
    con.execute("PRAGMA busy_timeout=15000")
    _ensure_bank_schema(con)

    seen = used_external_ids(con)
    existing = {r[0] for r in con.execute("SELECT external_id FROM hotspot_topic_bank")}
    log(f"start sources={sorted(sources)} months={args.months} existing_bank={len(existing)} used={len(seen)}")

    if "hf" in sources:
        harvest_hf_daily(con, seen, existing, limit=100, dry_run=args.dry_run)
    if "aihot" in sources:
        harvest_aihot_feed(
            con, seen, existing,
            feed_path=args.aihot_feed,
            min_score=args.aihot_min_score,
            dry_run=args.dry_run,
        )
    if "github" in sources:
        harvest_github_radar(
            con, seen, existing,
            max_items=args.github_max_items,
            dry_run=args.dry_run,
        )
    if "arxiv" in sources:
        harvest_arxiv_lists(
            con, seen, existing,
            months=args.months,
            per_month=args.per_month,
            max_abstracts=args.max_abstracts,
            dry_run=args.dry_run,
        )

    total = con.execute("SELECT COUNT(*) FROM hotspot_topic_bank WHERE status='pending'").fetchone()[0]
    log(f"done pending_total={total} dry_run={args.dry_run}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
