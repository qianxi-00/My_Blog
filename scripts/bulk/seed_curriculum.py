#!/usr/bin/env python3
"""一至四期 20 条结构化教学路径入库脚本（幂等写入 hotspot_topic_bank + 站内历史好文智能预匹配）。

功能：
1. 加载 backend/app/services/hotspot_pipeline/curriculum_catalog.py 中的 20 条路径（236 讲，含 phase1..phase4）。
2. 查询 blog.db 中已发布的 hot_topics 与 articles，为每讲匹配 2–4 篇最相关的站内历史好文，
   写入 syllabus_json（含 related_ids 与 related_refs），便于正文自然串联与侧栏延伸阅读。
3. 幂等写入/更新 hotspot_topic_bank（source='curriculum', score=95.0, tech_depth_score=95）。
   已写完（status='used'）或已跳过的讲次保留原状态不被重置，仅新增缺失讲次或刷新 pending 讲次大纲。

用法：
  python3 seed_curriculum.py [--db /data/blog/data/blog.db] [--track embodied-zero-to-vla] [--dry-run]
"""
from __future__ import annotations

import argparse
import datetime as dt
import importlib.util
import json
import os
import sqlite3
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any, Dict, List, Tuple


def _load_curriculum_catalog():
    """直接按文件路径加载 curriculum_catalog.py，避免触发 hotspot_pipeline/__init__.py 依赖（如 langchain_core），
    确保宿主机纯标准库 Python 可直接执行。"""
    candidates: List[Path] = []
    env_backend = os.environ.get("BLOG_BACKEND_PATH", "").strip()
    if env_backend:
        candidates.append(Path(env_backend))
    here = Path(__file__).resolve()
    # 仓库内：scripts/bulk/seed_curriculum.py -> parents[2]/backend
    if len(here.parents) >= 3:
        candidates.append(here.parents[2] / "backend")
    # 宿主机 / 容器内兜底路径
    candidates.extend(
        [
            Path("/data/blog/repo-tmp/backend"),
            Path("/data/blog/ops-repo/backend"),
            Path("/app"),
        ]
    )

    rel_path = Path("app") / "services" / "hotspot_pipeline" / "curriculum_catalog.py"
    searched: List[str] = []
    for base in candidates:
        target = base / rel_path
        searched.append(str(target))
        if target.is_file():
            spec = importlib.util.spec_from_file_location("_curriculum_catalog_standalone", target)
            if spec is None or spec.loader is None:
                continue
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            return mod

    raise FileNotFoundError(
        "curriculum_catalog.py not found in any candidate path: " + ", ".join(searched)
    )


_catalog = _load_curriculum_catalog()
ALL_LESSONS = _catalog.ALL_LESSONS
CURRICULUM_TRACKS = _catalog.CURRICULUM_TRACKS
get_track_meta = _catalog.get_track_meta

DEFAULT_DB = os.environ.get("BLOG_DB_PATH", "/data/blog/data/blog.db")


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
    con.execute("CREATE INDEX IF NOT EXISTS ix_hotspot_topic_bank_series_key ON hotspot_topic_bank(series_key)")
    con.commit()


def _table_exists(con: sqlite3.Connection, table: str) -> bool:
    row = con.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
        (table,),
    ).fetchone()
    return row is not None


def _load_published_corpus(con: sqlite3.Connection) -> List[Dict[str, Any]]:
    """读取站内已发布热点与正式文章，供历史延伸阅读匹配。"""
    corpus: List[Dict[str, Any]] = []

    if _table_exists(con, "hot_topics"):
        cols = {row[1] for row in con.execute("PRAGMA table_info(hot_topics)").fetchall()}
        has_series = "series_key" in cols
        has_score = "review_score" in cols
        has_tag = "topic_tag" in cols
        has_cat = "primary_category" in cols
        has_heat = "heat_score" in cols
        has_summary = "summary" in cols

        select_parts = [
            "id",
            "title",
            "summary" if has_summary else "'' AS summary",
            "primary_category" if has_cat else "'' AS primary_category",
            "topic_tag" if has_tag else "'' AS topic_tag",
            "heat_score" if has_heat else "0 AS heat_score",
            "review_score" if has_score else "NULL AS review_score",
        ]
        where_parts = ["status = 'published'"] if "status" in cols else ["1=1"]
        if has_series:
            where_parts.append("(series_key IS NULL OR series_key = '')")

        sql = f"SELECT {', '.join(select_parts)} FROM hot_topics WHERE {' AND '.join(where_parts)} ORDER BY id DESC"
        for row in con.execute(sql).fetchall():
            hid, title, summary, cat, tag, heat, rev = row
            if not title:
                continue
            corpus.append(
                {
                    "kind": "hotspot",
                    "id": int(hid),
                    "title": str(title).strip(),
                    "summary": str(summary or "").strip()[:240],
                    "category": str(cat or "").strip(),
                    "tag": str(tag or "").strip(),
                    "url": f"/hotspots/{int(hid)}",
                    "quality": float(rev if rev is not None else (heat or 60.0)),
                }
            )

    if _table_exists(con, "articles"):
        cols = {row[1] for row in con.execute("PRAGMA table_info(articles)").fetchall()}
        has_summary = "summary" in cols
        has_cat = "category" in cols
        has_views = "view_count" in cols
        where_clause = "WHERE status = 'published'" if "status" in cols else ""
        sum_col = "summary" if has_summary else "''"
        cat_col = "category" if has_cat else "''"
        view_col = "view_count" if has_views else "0"
        sql = f"SELECT id, title, {sum_col}, {cat_col}, {view_col} FROM articles {where_clause} ORDER BY id DESC"
        for row in con.execute(sql).fetchall():
            aid, title, summary, cat, views = row
            if not title:
                continue
            corpus.append(
                {
                    "kind": "article",
                    "id": int(aid),
                    "title": str(title).strip(),
                    "summary": str(summary or "").strip()[:240],
                    "category": str(cat or "").strip(),
                    "tag": str(cat or "").strip(),
                    "url": f"/articles/{int(aid)}",
                    "quality": min(95.0, 70.0 + float(views or 0) * 0.05),
                }
            )

    return corpus


def _match_related_posts(
    lesson: Dict[str, Any],
    corpus: List[Dict[str, Any]],
    usage_counts: Dict[Tuple[str, int], int],
    max_refs: int = 4,
) -> Tuple[List[int], List[Dict[str, Any]]]:
    """为单讲匹配 2–4 篇站内已发布同主题好文（优先 hot_topics，避免同专栏过度重复）。"""
    if not corpus:
        return [], []

    keywords = [k.strip().lower() for k in (lesson.get("legacy_keywords") or []) if k and k.strip()]
    # 从标题提取额外英文/缩写词作为次级信号
    title_low = str(lesson.get("title") or "").lower()
    topic_tag = str(lesson.get("topic_tag") or "").lower()

    scored: List[Tuple[float, Dict[str, Any]]] = []
    for item in corpus:
        t_low = item["title"].lower()
        s_low = item["summary"].lower()
        meta_low = f"{item['category']} {item['tag']}".lower()

        hit_score = 0.0
        for idx, kw in enumerate(keywords):
            # 靠前的关键词区分度更高
            w = 1.35 if idx < 2 else 1.0
            if kw in t_low:
                hit_score += 3.2 * w
            elif kw in s_low:
                hit_score += 1.6 * w
            elif kw in meta_low:
                hit_score += 1.2 * w

        if topic_tag and topic_tag in meta_low:
            hit_score += 1.0
        # 避免匹配到同名文章
        if t_low == title_low:
            continue
        if hit_score <= 0.0:
            continue

        # 轻度质量加成 + 轻微偏好 hot_topics（因为 related_ids_json 主要索引 hot_topics.id）
        quality_bonus = min(2.0, float(item.get("quality") or 0.0) / 50.0)
        kind_bonus = 0.6 if item["kind"] == "hotspot" else 0.0
        reuse_penalty = usage_counts[(item["kind"], item["id"])] * 0.75
        total = hit_score + quality_bonus + kind_bonus - reuse_penalty
        scored.append((total, item))

    scored.sort(key=lambda x: (-x[0], -x[1]["quality"], -x[1]["id"]))

    picked_refs: List[Dict[str, Any]] = []
    related_hotspot_ids: List[int] = []
    seen_keys: set[Tuple[str, int]] = set()

    for _, item in scored:
        key = (item["kind"], item["id"])
        if key in seen_keys:
            continue
        seen_keys.add(key)
        usage_counts[key] += 1
        picked_refs.append(
            {
                "kind": item["kind"],
                "id": item["id"],
                "title": item["title"],
                "url": item["url"],
                "summary": item["summary"][:140],
            }
        )
        if item["kind"] == "hotspot":
            related_hotspot_ids.append(item["id"])
        if len(picked_refs) >= max_refs:
            break

    return related_hotspot_ids, picked_refs


def _build_abstract(lesson: Dict[str, Any], related_refs: List[Dict[str, Any]]) -> str:
    parts = [
        f"【专栏】{lesson['series_title']} · 第 {lesson['lesson_order']} 讲（难度：{lesson['difficulty_level']}）",
        f"【学习目标】{lesson['learning_goal']}",
        f"【必含具体推演实例】{lesson['worked_example_spec']}",
        f"【配图与可视化提示】{lesson['visual_spec_hint']}",
    ]
    if related_refs:
        titles = "；".join(f"{r['title']}({r['url']})" for r in related_refs[:3])
        parts.append(f"【站内延伸阅读】{titles}")
    return "\n".join(parts)[:3000]


def seed_curriculum(
    db_path: str,
    *,
    track_filter: str = "",
    dry_run: bool = False,
) -> Dict[str, int]:
    if track_filter:
        meta = get_track_meta(track_filter)
        if not meta:
            raise ValueError(f"Unknown series_key: {track_filter}")
        lessons = list(meta["lessons"])
    else:
        lessons = list(ALL_LESSONS)

    con = sqlite3.connect(db_path, timeout=30)
    con.execute("PRAGMA busy_timeout=15000")
    try:
        _ensure_bank_schema(con)
        corpus = _load_published_corpus(con)
        usage_counts: Dict[Tuple[str, int], int] = defaultdict(int)
        today_str = dt.date.today().isoformat()
        now_str = dt.datetime.now().isoformat(timespec="seconds")

        existing_map = {
            row[0]: row[1]
            for row in con.execute("SELECT external_id, status FROM hotspot_topic_bank").fetchall()
        }

        inserted = 0
        updated = 0
        preserved = 0
        matched_total = 0

        for lesson in lessons:
            related_ids, related_refs = _match_related_posts(lesson, corpus, usage_counts, max_refs=4)
            matched_total += len(related_refs)

            syllabus_payload = dict(lesson)
            syllabus_payload["related_ids"] = related_ids
            syllabus_payload["related_refs"] = related_refs
            syllabus_json = json.dumps(syllabus_payload, ensure_ascii=False)
            abstract = _build_abstract(lesson, related_refs)
            categories = f"{lesson['primary_category']},{lesson['topic_tag']}"
            url = f"curriculum://{lesson['series_key']}/{lesson['lesson_order']:02d}"
            ext_id = lesson["external_id"]

            if ext_id not in existing_map:
                inserted += 1
                if not dry_run:
                    con.execute(
                        """INSERT INTO hotspot_topic_bank (
                            source, external_id, title, abstract, url, published_date,
                            categories, topic_genre, score, status, created_at,
                            series_key, lesson_order, syllabus_json, tech_depth_score
                        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                        (
                            "curriculum",
                            ext_id,
                            lesson["title"][:300],
                            abstract,
                            url,
                            today_str,
                            categories[:200],
                            lesson["topic_genre"][:32],
                            95.0,
                            "pending",
                            now_str,
                            lesson["series_key"],
                            int(lesson["lesson_order"]),
                            syllabus_json,
                            95,
                        ),
                    )
            elif existing_map[ext_id] == "pending":
                updated += 1
                if not dry_run:
                    con.execute(
                        """UPDATE hotspot_topic_bank
                        SET source = 'curriculum',
                            title = ?,
                            abstract = ?,
                            url = ?,
                            categories = ?,
                            topic_genre = ?,
                            score = 95.0,
                            series_key = ?,
                            lesson_order = ?,
                            syllabus_json = ?,
                            tech_depth_score = 95
                        WHERE external_id = ? AND status = 'pending'""",
                        (
                            lesson["title"][:300],
                            abstract,
                            url,
                            categories[:200],
                            lesson["topic_genre"][:32],
                            lesson["series_key"],
                            int(lesson["lesson_order"]),
                            syllabus_json,
                            ext_id,
                        ),
                    )
            else:
                preserved += 1

        if not dry_run:
            con.commit()

        return {
            "tracks": len({l["series_key"] for l in lessons}),
            "lessons": len(lessons),
            "inserted": inserted,
            "updated": updated,
            "preserved": preserved,
            "corpus_size": len(corpus),
            "matched_refs_total": matched_total,
        }
    finally:
        con.close()


def main() -> int:
    ap = argparse.ArgumentParser(description="一至四期教学路径幂等入库与历史好文预匹配")
    ap.add_argument("--db", default=DEFAULT_DB, help="SQLite 数据库路径（默认读 BLOG_DB_PATH 或 /data/blog/data/blog.db）")
    ap.add_argument("--track", default="", help="仅导入单条 series_key（留空导入全部 20 条）")
    ap.add_argument("--phase", default="", help="仅导入指定期次（phase1/phase2/phase3/phase4）")
    ap.add_argument("--dry-run", action="store_true", help="仅预演匹配与统计，不写库")
    args = ap.parse_args()

    phase_filter = args.phase.strip()
    if phase_filter and not args.track.strip():
        stats = {"tracks": 0, "lessons": 0, "inserted": 0, "updated": 0, "preserved": 0, "corpus_size": 0, "matched_refs_total": 0}
        for t in CURRICULUM_TRACKS:
            if t.get("phase") != phase_filter:
                continue
            sub = seed_curriculum(args.db, track_filter=t["series_key"], dry_run=args.dry_run)
            for k in ("tracks", "lessons", "inserted", "updated", "preserved", "matched_refs_total"):
                stats[k] += sub[k]
            stats["corpus_size"] = max(stats["corpus_size"], sub["corpus_size"])
    else:
        stats = seed_curriculum(args.db, track_filter=args.track.strip(), dry_run=args.dry_run)
    prefix = "[dry-run] " if args.dry_run else ""
    print(
        f"{prefix}seed_curriculum ok: tracks={stats['tracks']} lessons={stats['lessons']} "
        f"inserted={stats['inserted']} updated={stats['updated']} preserved={stats['preserved']} "
        f"corpus={stats['corpus_size']} matched_refs={stats['matched_refs_total']}"
    )
    if args.dry_run:
        for t in CURRICULUM_TRACKS:
            if args.track and t["series_key"] != args.track:
                continue
            if phase_filter and t.get("phase") != phase_filter:
                continue
            print(f"  - [{t.get('phase', 'phase1')}] {t['series_key']} ({t['series_title']}): {t['total_lessons']} lessons [{t['difficulty_range']}]")
    return 0


if __name__ == "__main__":
    sys.exit(main())
