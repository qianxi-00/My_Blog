#!/usr/bin/env python3
"""热点选题库采集器（三源均衡版：arXiv 列表 + HuggingFace Daily Papers + AIHOT 高分精选）

数据源：
  1. arXiv 月度列表页 /list/{cat}/{YYYY-MM}?show=2000 + /abs/{id} 补摘要（按分区均衡配额防偏科）
  2. HuggingFace daily_papers（https://huggingface.co/api/daily_papers?limit=100）——社区高赞论文与官方代码库优先加权
  3. 本地 AIHOT 静态精选流（/var/www/blog/dist/data/ai-feed.json）——补充高分产品/开源/模型发布一手事件

输出：写 SQLite 的 hotspot_topic_bank（UNIQUE(external_id) 幂等）。

用法：
  python3 harvest_topics.py --months 6 --per-month 250 --max-abstracts 2000
  python3 harvest_topics.py --sources hf,aihot --dry-run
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
import urllib.request
from collections import defaultdict

DB = os.environ.get("BLOG_DB_PATH", "/data/blog/data/blog.db")
LOG = "/data/blog/logs/harvest-topics.log"
DEFAULT_AIHOT_FEED = "/var/www/blog/dist/data/ai-feed.json"
UA = "Mozilla/5.0 (compatible; QianxiBlogHarvester/2.0; +https://blog.qianxi7988.me)"
CATS = ["cs.LG", "cs.CL", "cs.AI", "cs.CV", "cs.RO", "cs.DC"]

# 优化后的高区分度关键词表：
# - 扩充「训练与数据」词表（解决存量告急问题）
# - 收窄「记忆RAG与Agent」里的宽泛词（去掉裸 memory/planning，避免把 GPU 显存优化划给 Agent）
GENRES = {
    "架构与MoE": [
        "moe", "mixture of experts", "mixture-of-experts", "architecture", "transformer",
        "sparse attention", "linear attention", "diffusion transformer", "state space",
        "mamba", "hybrid architecture", "routing", "residual connection",
    ],
    "训练与数据": [
        "pretrain", "pre-train", "pretraining", "post-train", "post-training", "mid-training",
        "scaling law", "data curation", "data mixture", "data filtering", "dataset",
        "distillation", "curriculum", "synthetic data", "fine-tuning", "finetuning",
        "lora", "sft", "optimizer", "muon", "adamw", "tokenizer", "tokenization",
        "continual learning", "checkpoint", "fp8 training", "training dynamics",
    ],
    "推理优化与系统": [
        "kv cache", "kv-cache", "inference", "serving", "quantization", "speculative decoding",
        "throughput", "latency", "compiler", "kernel", "triton", "cuda", "parallelism",
        "scheduling", "pruning", "compression", "edge deployment", "fp4", "int4", "gpu memory",
    ],
    "强化学习与对齐": [
        "reinforcement learning", "rlhf", "dpo", "grpo", "ppo", "policy gradient",
        "reward model", "verifiable reward", "alignment", "reasoning rl", "test-time scaling",
        "preference optimization", "self-play",
    ],
    "记忆RAG与Agent": [
        "agent memory", "episodic memory", "working memory", "retrieval-augmented", "rag",
        "coding agent", "multi-agent", "tool use", "tool calling", "mcp", "long-context",
        "long context", "autonomous agent", "computer use", "web agent", "agentic",
    ],
    "多模态与生成": [
        "multimodal", "vision-language", "vlm", "video generation", "image generation",
        "speech", "audio", "3d generation", "world model", "embodied", "omni-modal",
    ],
    "评测与安全": [
        "benchmark", "evaluation", "robustness", "hallucination", "interpretability",
        "mechanistic", "privacy", "jailbreak", "prompt injection", "red teaming", "safety",
    ],
}

# 每个月 arXiv 采集时各分区占比上限（防止单一分区占 57% 淹没其余方向）
ARXIV_GENRE_SHARE = {
    "架构与MoE": 0.16,
    "训练与数据": 0.20,
    "推理优化与系统": 0.17,
    "强化学习与对齐": 0.15,
    "记忆RAG与Agent": 0.12,
    "多模态与生成": 0.11,
    "评测与安全": 0.09,
}

EXCLUDE = [
    "physics", "astro", "quantum chemistry", "biology", "clinical",
    "medical imaging", "economics", "finance", "social",
]

AIHOT_ALLOWED_CATEGORIES = {
    "model", "models", "ai-models",
    "product", "products", "ai-products",
    "industry", "firsthand", "opensource", "open-source",
    "模型", "产品", "行业", "一手", "开源",
}


def log(msg: str) -> None:
    line = f"{dt.datetime.now().strftime('%Y-%m-%d %H:%M:%S')} {msg}"
    print(line, flush=True)
    try:
        os.makedirs(os.path.dirname(LOG), exist_ok=True)
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except Exception:
        pass


def get(url: str, timeout: int = 60) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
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


def excluded(title: str) -> bool:
    low = (title or "").lower()
    return any(x in low for x in EXCLUDE)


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
        genre, hits = classify(f"{title} {summary[:400]}")
        if not genre:
            genre = "架构与MoE"

        # 社区热度先验打分：基准 52 + upvotes 加成（最多 26）+ 官方代码库加成（14）+ 摘要加成（6）
        score = round(min(98.0, 52.0 + min(26.0, upvotes * 0.65) + (14.0 if gh_repo else 0.0) + (6.0 if len(summary) >= 150 else 0.0)), 2)

        if aid in existing:
            if not dry_run:
                cur = con.execute(
                    "UPDATE hotspot_topic_bank SET score = CASE WHEN score < ? THEN ? ELSE score END, "
                    "abstract = CASE WHEN (abstract IS NULL OR length(abstract) < 120) AND length(?) >= 120 THEN ? ELSE abstract END "
                    "WHERE external_id = ? AND status = 'pending'",
                    (score, score, summary, summary, aid),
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
        ))

    if not dry_run and inserted_rows:
        con.executemany(
            """INSERT OR IGNORE INTO hotspot_topic_bank
            (source, external_id, title, abstract, url, published_date, categories, topic_genre, score, status, created_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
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
    """从本地已同步的 ai-feed.json 采集高分产品/模型发布/开源事件，丰富非论文选题多样性。"""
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
        # 若原文直链是 arXiv 论文，避免与 arXiv/HF 渠道重复
        m_ax = re.search(r"arxiv\.org/(?:abs|pdf|html)/(\d{4}\.\d{4,5})", orig_url)
        if m_ax and (m_ax.group(1) in seen or m_ax.group(1) in existing):
            continue
        # 跳过无法稳定抓取的微信公众号/纯短视频/推文短链，优先博客/官方文档/GitHub/新闻站
        if any(dom in orig_url.lower() for dom in ("mp.weixin.qq.com", "youtube.com", "youtu.be", "bilibili.com", "x.com/", "twitter.com/")):
            continue

        title = re.sub(r"\s+", " ", str(it.get("title") or "")).strip()
        summary = re.sub(r"\s+", " ", str(it.get("summary") or "")).strip()
        reason = re.sub(r"\s+", " ", str(it.get("reason") or "")).strip()
        if not title or len(summary) < 40:
            continue
        src_name = str((it.get("source") or {}).get("name") or "AIHOT").strip()
        pub_date = str(it.get("publishedAt") or it.get("discoveredAt") or "")[:10] or dt.date.today().isoformat()
        abstract = f"{summary}\n推荐理由（{src_name}）：{reason}" if reason else f"{summary}（来源：{src_name}）"
        bank_score = round(min(97.0, 44.0 + ai_score * 0.58), 2)

        existing.add(ext_id)
        rows.append((
            "aihot",
            ext_id,
            title[:300],
            abstract[:3000],
            orig_url[:500],
            pub_date,
            cat or "product",
            "产品与开源生态",
            bank_score,
            "pending",
            now_str,
        ))

    if not dry_run and rows:
        con.executemany(
            """INSERT OR IGNORE INTO hotspot_topic_bank
            (source, external_id, title, abstract, url, published_date, categories, topic_genre, score, status, created_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
            rows,
        )
        con.commit()
    log(f"aihot_feed scanned={len(candidates)} new={len(rows)} min_score={min_score}")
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
                if hits == 0:
                    continue
                candidates[aid] = (title, genre, ym, cat, hits)
                added += 1
            log(f"list {cat} {ym} items={len(items)} kept={added}")
            time.sleep(1)

    # 按月份 + 分区均衡配额挑选（防止单一分区占 57% 淹没「训练与数据」等稀缺方向）
    by_month_genre: dict[tuple[str, str], list[tuple[int, str, str, str, str]]] = defaultdict(list)
    months_seen: set[str] = set()
    for aid, (title, genre, ym, cat, hits) in candidates.items():
        months_seen.add(ym)
        by_month_genre[(ym, genre)].append((hits, aid, title, genre, cat))

    picked: dict[str, tuple[str, str, str, str, int]] = {}
    for ym in sorted(months_seen, reverse=True):
        month_picked = 0
        # 1) 按目标占比为每个分区保留名额
        for genre, share in ARXIV_GENRE_SHARE.items():
            cap = max(8, int(round(per_month * share)))
            lst = by_month_genre.get((ym, genre), [])
            lst.sort(key=lambda x: -x[0])
            for hits, aid, title, g, cat in lst[:cap]:
                if aid not in picked and month_picked < per_month:
                    picked[aid] = (title, g, ym, cat, hits)
                    month_picked += 1
        # 2) 不足 per_month 时按剩余最高命中补齐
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
        freshness = max(0.0, 40.0 - months_ago * 6.0)
        kw = min(30.0, hits * 10.0)
        has_abs = 10.0 if len(abstract) >= 150 else 0.0
        cat_w = 12.0 if cat in ("cs.LG", "cs.CL", "cs.AI") else 8.0
        score = round(freshness + kw + has_abs + cat_w, 2)
        rows.append((
            "arxiv_list", aid, title[:300], abstract, f"https://arxiv.org/abs/{aid}",
            date or f"{ym}-01", cat, genre, score, "pending", now_str,
        ))
        if len(rows) % 100 == 0:
            log(f"enriched {len(rows)} last={aid}")

    if not dry_run and rows:
        con.executemany(
            """INSERT OR IGNORE INTO hotspot_topic_bank
            (source, external_id, title, abstract, url, published_date, categories, topic_genre, score, status, created_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
            rows,
        )
        con.commit()
    log(f"arxiv_list inserted_or_ignored={len(rows)}")
    return len(rows)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--months", type=int, default=6)
    ap.add_argument("--max-abstracts", type=int, default=1200)
    ap.add_argument("--per-month", type=int, default=250)
    ap.add_argument("--sources", default="arxiv,hf,aihot", help="逗号分隔：arxiv,hf,aihot")
    ap.add_argument("--aihot-feed", default=DEFAULT_AIHOT_FEED)
    ap.add_argument("--aihot-min-score", type=int, default=76)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    sources = {s.strip().lower() for s in args.sources.split(",") if s.strip()}

    con = sqlite3.connect(DB, timeout=30)
    con.execute("PRAGMA busy_timeout=15000")
    con.execute("""CREATE TABLE IF NOT EXISTS hotspot_topic_bank (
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
        created_at DATETIME
    )""")
    con.execute("CREATE INDEX IF NOT EXISTS ix_bank_status_score ON hotspot_topic_bank(status, score DESC)")
    con.commit()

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
