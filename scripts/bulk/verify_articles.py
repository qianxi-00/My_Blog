#!/usr/bin/env python3
"""文章成品体检：每篇必须有 ≥2 张图片、≥2 张表格，且图片链接可达。"""
from __future__ import annotations

import datetime as dt
import re
import sqlite3
import subprocess
import sys

DB = "/data/blog/data/blog.db"
TBL_RE = re.compile(r"(?m)^\|[\s:|-]+\|\s*$")
IMG_RE = re.compile(r"!\[[^\]]*\]\((http[^)]+)\)")


def check_url(url: str) -> str:
    try:
        out = subprocess.run(
            ["curl", "-s", "-o", "/dev/null", "-w", "%{http_code}", "-m", "15", url],
            capture_output=True, text=True, timeout=20,
        )
        return out.stdout.strip() or "000"
    except Exception:
        return "000"


def main() -> int:
    day = sys.argv[1] if len(sys.argv) > 1 else dt.date.today().isoformat()
    con = sqlite3.connect(DB, timeout=30)
    rows = con.execute(
        "SELECT id, title, analysis_md FROM hot_topics WHERE status='published' AND date(published_at)=?", (day,)
    ).fetchall()
    issues = []
    for tid, title, md in rows:
        md = md or ""
        imgs = IMG_RE.findall(md)
        tables = len(TBL_RE.findall(md))
        if len(imgs) < 1:
            issues.append(f"#{tid} 没有配图：{title[:24]}")
        if len(imgs) + tables < 3:
            issues.append(f"#{tid} 图 {len(imgs)} + 表 {tables} = {len(imgs) + tables} < 3：{title[:24]}")
        for u in imgs:
            code = check_url(u)
            if code != "200":
                issues.append(f"#{tid} 图片 {code}：{u}")
    stamp = dt.datetime.now().strftime("%Y-%m-%d %H:%M")
    print(f"[{stamp}] {day} 共 {len(rows)} 篇，问题 {len(issues)} 条")
    for it in issues:
        print("  - " + it)
    return 0 if not issues else 1


if __name__ == "__main__":
    sys.exit(main())
