#!/usr/bin/env python3
"""热点选题库采集器（高产方案 P0）

数据源（全部走 arxiv.org 主站，绕开被封的 export.arxiv.org API）：
  1. arXiv 月度列表页 /list/{cat}/{YYYY-MM}?show=2000 —— 拿 arXiv ID + 标题
  2. arXiv 摘要页 /abs/{id} —— 补摘要（限速 2 req/s）
  3. HuggingFace daily_papers —— 当日热点补充

输出：写 SQLite 的 hotspot_topic_bank（UNIQUE(external_id) 幂等）。

用法：
  python3 harvest_topics.py --months 6 --max-abstracts 1200
  python3 harvest_topics.py --months 6 --dry-run
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import sqlite3
import sys
import time
import urllib.error
import urllib.request

DB = "/data/blog/data/blog.db"
LOG = "/data/blog/logs/harvest-topics.log"
UA = "Mozilla/5.0 (compatible; QianxiBlogHarvester/1.0; +https://blog.qianxi7988.me)"
CATS = ["cs.LG", "cs.CL", "cs.AI", "cs.CV", "cs.RO", "cs.DC"]

GENRES = {
    "架构与MoE": ["moe", "mixture of experts", "architecture", "transformer", "attention", "diffusion transformer", "state space", "mamba", "hybrid"],
    "训练与数据": ["pretrain", "pre-training", "scaling law", "data curation", "data mixture", "distillation", "curriculum", "synthetic data", "rlhf", "dpo", "post-train"],
    "推理优化与系统": ["kv cache", "inference", "serving", "quantization", "speculative", "throughput", "latency", "compiler", "kernel", "parallel", "scheduling"],
    "强化学习与对齐": ["reinforcement learning", "rl ", "policy gradient", "reward model", "grpo", "ppo", "alignment", "safety", "jailbreak"],
    "记忆RAG与Agent": ["memory", "retrieval", "rag", "agent", "tool use", "long-context", "long context", "planning", "multi-agent"],
    "多模态与生成": ["multimodal", "vision-language", "vlm", "video generation", "image generation", "speech", "audio", "3d generation"],
    "评测与安全": ["benchmark", "evaluation", "eval ", "robustness", "hallucination", "interpretability", "privacy", "attack"],
}
EXCLUDE = ["physics", "astro", "quantum chemistry", "biology", "clinical", "medical imaging", "economics", "finance", "social"]


def log(msg: str) -> None:
    line = f"{dt.datetime.now().strftime('%Y-%m-%d %H:%M:%S')} {msg}"
    print(line, flush=True)
    try:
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
    for i in range(months):
        d = today.replace(day=1) - dt.timedelta(days=31 * i)
        out.append(d.strftime("%Y-%m"))
    return out


def parse_listing(html: str) -> list[tuple[str, str]]:
    items = []
    for chunk in html.split("<dt>")[1:]:
        m = re.search(r'/abs/(\d{4}\.\d{4,5})', chunk)
        if not m:
            continue
        aid = m.group(1)
        t = re.search(r"list-title mathjax'><span class='descriptor'>Title:</span>\s*(.*?)\s*</div>", chunk, re.S)
        title = re.sub(r"\s+", " ", t.group(1)).strip() if t else ""
        if title:
            items.append((aid, title))
    return items


def classify(title: str) -> tuple[str, int]:
    low = title.lower()
    best, hits = "", 0
    for g, kws in GENRES.items():
        n = sum(1 for k in kws if k in low)
        if n > hits:
            best, hits = g, n
    return best, hits


def excluded(title: str) -> bool:
    low = title.lower()
    return any(x in low for x in EXCLUDE)


def used_arxiv_ids(con: sqlite3.Connection) -> set[str]:
    ids = set()
    for (url,) in con.execute("SELECT source_url FROM hot_topic_sources WHERE source_url LIKE '%arxiv%'"):
        m = re.search(r"(\d{4}\.\d{4,5})", url or "")
        if m:
            ids.add(m.group(1))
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


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--months", type=int, default=6)
    ap.add_argument("--max-abstracts", type=int, default=1200)
    ap.add_argument("--per-month", type=int, default=250)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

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

    seen = used_arxiv_ids(con)
    existing = {r[0] for r in con.execute("SELECT external_id FROM hotspot_topic_bank")}
    log(f"start months={args.months} existing_bank={len(existing)} used_arxiv={len(seen)}")

    candidates: dict[str, tuple[str, str, str]] = {}
    for ym in month_list(args.months):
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
                candidates[aid] = (title, genre, ym)
                added += 1
            log(f"list {cat} {ym} items={len(items)} kept={added}")
            time.sleep(1)

    # 按月份分组，每月只保留关键词命中最多的 per-month 条（避免只富化最新一个月）
    by_month = {}
    for aid, (title, genre, ym) in candidates.items():
        _, hits = classify(title)
        by_month.setdefault(ym, []).append((hits, aid, title, genre, ym))
    picked = {}
    for ym, lst in by_month.items():
        lst.sort(key=lambda x: -x[0])
        for _, aid, title, genre, ym2 in lst[: args.per_month]:
            picked[aid] = (title, genre, ym2)
    candidates = picked
    log(f"candidates={len(candidates)}")

    rows = []
    budget = args.max_abstracts
    for aid, (title, genre, ym) in candidates.items():
        abstract, date = "", ""
        if budget > 0:
            abstract, date = fetch_abstract(aid)
            budget -= 1
            time.sleep(0.5)
        # 打分：新鲜度 40 + 关键词 30 + 有摘要 10 + 分类权重 20
        try:
            md = dt.datetime.strptime(ym, "%Y-%m")
            months_ago = max(0, (dt.date.today().year - md.year) * 12 + dt.date.today().month - md.month)
        except Exception:
            months_ago = 6
        freshness = max(0.0, 40.0 - months_ago * 6.0)
        _, hits = classify(title)
        kw = min(30.0, hits * 10.0)
        has_abs = 10.0 if abstract else 0.0
        cat_w = 20.0 if "cs.LG" in title or True else 0.0
        score = round(freshness + kw + has_abs + cat_w, 2)
        rows.append((("arxiv_list"), aid, title, abstract, f"https://arxiv.org/abs/{aid}", date or f"{ym}-01",
                     "", genre, score, "pending", dt.datetime.now().isoformat(timespec="seconds")))
        if len(rows) % 100 == 0:
            log(f"enriched {len(rows)} last={aid}")

    if args.dry_run:
        log(f"dry-run rows={len(rows)} sample={rows[:2]}")
        return 0

    con.executemany("""INSERT OR IGNORE INTO hotspot_topic_bank
        (source, external_id, title, abstract, url, published_date, categories, topic_genre, score, status, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)""", rows)
    con.commit()
    total = con.execute("SELECT COUNT(*) FROM hotspot_topic_bank WHERE status='pending'").fetchone()[0]
    log(f"done inserted_or_ignored={len(rows)} pending_total={total}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
