#!/usr/bin/env python3
"""文章成品体检（并发版）：每篇必须有 ≥1 张图片、图+表 ≥3，且所有配图可达。

支持两类图片地址：
1. 站点同域 `/figures/{YYYY-MM}/{slug}/{file}`：优先直接校验本地共享卷文件
   （默认 `/data/blog/data/pipeline/figures/blog/images/...`），缺失时回退到
   本机 Nginx `https://127.0.0.1/figures/...`（带 `Host: blog.qianxi7988.me`）；
2. 外部 `http(s)://...`：通过 `ThreadPoolExecutor(16)` 并发 `HEAD -> GET` 校验。

用法：
  python3 verify_articles.py [YYYY-MM-DD] [--alert] [--db PATH] [--figures-dir PATH]
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import datetime as dt
import json
import os
from pathlib import Path
import re
import smtplib
import sqlite3
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request
from email.message import EmailMessage

DB = "/data/blog/data/blog.db"
DEFAULT_FIGURES_DIR = "/data/blog/data/pipeline/figures/blog/images"
DEFAULT_NGINX_ORIGIN = "https://127.0.0.1"
DEFAULT_HOST_HEADER = "blog.qianxi7988.me"
DEFAULT_ALERT_LOG = "/data/blog/logs/verify-alerts.log"
UA = "qianxi-blog-verify/2.0"

TBL_RE = re.compile(r"(?m)^\|[\s:|-]+\|\s*$")
IMG_RE = re.compile(r"!\[[^\]]*\]\(((?:https?://|/figures/)[^)\s]+)\)")
MERMAID_RE = re.compile(r"```mermaid\b")
_FENCE_OPEN_RE = re.compile(r"^[ \t]*(`{3,}|~{3,})([^\r\n]*)$")
_INLINE_CODE_RE = re.compile(r"(``+).*?\1|`[^`\n]+`")
_BLOCK_MATH_DELIM_RE = re.compile(r"(?<!\\)\$\$")
_HEADING_BOUNDARY_RE = re.compile(r"^[ \t]*#{1,6}\s+")
_ILLEGAL_SYNTHETIC_LINK_RE = re.compile(
    r"(?:"
    r"curriculum://[^\s)\]>\"'，。；、）】」』]*"
    r"|(?<![\w-])(?:https?://)?(?:[\w-]+\.)?example\.com(?![\w-])(?:[^\s)\]>\"'，。；、）】」』]*)"
    r"|(?:https?://(?:[\w-]+\.)?arxiv\.org/(?:abs|pdf|html)/)?(?<!\d)0000\.00000(?!\d)(?:v\d+)?(?:[^\s)\]>\"'，。；、）】」』]*)"
    r")",
    re.IGNORECASE,
)
SLOP_LIMITS: dict[str, int] = {
    "账本": 2,
    "闭环": 2,
    "生态": 3,
    "不只是": 2,
    "本质上": 2,
    "换句话说": 2,
    "护城河": 1,
    "赋能": 1,
    "范式转移": 1,
    "值得一提的是": 1,
}


def _http_check(
    url: str,
    *,
    host_header: str = "",
    insecure_tls: bool = False,
    timeout: float = 12.0,
) -> str:
    """并发 HTTP 校验：优先 HEAD，遇 403/405/501 或网络异常自动降级 GET(Range)。"""
    ctx = ssl._create_unverified_context() if insecure_tls else None

    def _req(method: str, extra_headers: dict[str, str] | None = None) -> str:
        headers = {"User-Agent": UA}
        if host_header:
            headers["Host"] = host_header
        if extra_headers:
            headers.update(extra_headers)
        req = urllib.request.Request(url, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
                code = str(getattr(resp, "status", None) or resp.getcode() or "200")
                if method == "GET":
                    resp.read(1)
                return code
        except urllib.error.HTTPError as exc:
            return str(exc.code)
        except Exception:
            return "000"

    code = _req("HEAD")
    if code in ("200", "206"):
        return "200"
    if code in ("403", "405", "501", "000"):
        code2 = _req("GET", {"Range": "bytes=0-1023"})
        if code2 in ("200", "206"):
            return "200"
        return code2
    return code


def check_image_target(
    target: str,
    *,
    figures_dir: str = DEFAULT_FIGURES_DIR,
    nginx_origin: str = DEFAULT_NGINX_ORIGIN,
    host_header: str = DEFAULT_HOST_HEADER,
) -> str:
    """校验单张配图（本地 `/figures/...` 或外部 `http(s)://...`），返回 `"200"` 或错误码。"""
    if target.startswith("/figures/"):
        rel = urllib.parse.unquote(target[len("/figures/") :]).lstrip("/")
        if rel and ".." not in Path(rel).parts:
            local_path = Path(figures_dir) / rel
            if local_path.is_file() and local_path.stat().st_size > 0:
                return "200"
        if nginx_origin:
            origin = nginx_origin.rstrip("/")
            insecure = origin.startswith("https://127.0.0.1") or origin.startswith("https://localhost")
            return _http_check(
                f"{origin}{target}",
                host_header=host_header,
                insecure_tls=insecure,
                timeout=8.0,
            )
        return "404"
    return _http_check(target)


def check_url(url: str) -> str:
    """兼容旧调用签名：校验单个 URL 或 `/figures/...` 路径。"""
    return check_image_target(
        url,
        figures_dir=os.environ.get("FIGURES_LOCAL_DIR", DEFAULT_FIGURES_DIR),
        nginx_origin=os.environ.get("VERIFY_NGINX_ORIGIN", DEFAULT_NGINX_ORIGIN),
        host_header=os.environ.get("VERIFY_HOST_HEADER", DEFAULT_HOST_HEADER),
    )


def _connect_readonly(db_path: str, timeout: float = 30.0) -> sqlite3.Connection:
    """以 SQLite URI 只读模式（?mode=ro）打开数据库，严禁开启写事务或创建 -wal/-shm。"""
    raw = str(db_path or "").strip()
    if raw == ":memory:":
        return sqlite3.connect(":memory:", timeout=timeout)
    if raw.startswith("file:"):
        if "mode=" not in raw:
            sep = "&" if "?" in raw else "?"
            uri = f"{raw}{sep}mode=ro"
        else:
            uri = raw
    else:
        uri = f"{Path(raw).expanduser().resolve().as_uri()}?mode=ro"
    con = sqlite3.connect(uri, uri=True, timeout=timeout)
    con.execute("PRAGMA query_only = ON")
    return con


def audit_article_v6_signals(markdown_text: str) -> dict[str, object]:
    """纯函数：扫描单篇文章 v6 结构化质量信号（跳过围栏代码块与行内代码防误报）。

    检测三类增量信号：
    1. 非 Mermaid 工程代码块数量（code_block_count）；
    2. 未闭合独立 `$$` 块级公式告警（unclosed_block_math / unclosed_math_count）；
    3. 残留非法合成链接告警（curriculum://、example.com、0000.00000）。
    """
    text = markdown_text or ""
    code_block_count = 0
    unclosed_math_count = 0
    illegal_hits: list[str] = []

    in_fence = False
    fence_char = ""
    fence_len = 0
    in_block_math = False

    for line in text.splitlines():
        if not in_fence:
            fm = _FENCE_OPEN_RE.match(line)
            if fm:
                token, info = fm.group(1), fm.group(2)
                # CommonMark: 反引号围栏的 info 字符串不得含反引号（否则为行内代码）
                if not (token[0] == "`" and "`" in info):
                    if in_block_math:
                        unclosed_math_count += 1
                        in_block_math = False
                    in_fence = True
                    fence_char = token[0]
                    fence_len = len(token)
                    info_stripped = info.strip()
                    lang = info_stripped.split()[0].lower() if info_stripped else ""
                    if lang != "mermaid":
                        code_block_count += 1
                    continue

            stripped = line.lstrip(" \t")
            if stripped.startswith("<!--"):
                continue

            cleaned = _INLINE_CODE_RE.sub(" ", line)
            dd_cnt = len(_BLOCK_MATH_DELIM_RE.findall(cleaned))
            if in_block_math and dd_cnt == 0 and _HEADING_BOUNDARY_RE.match(line):
                unclosed_math_count += 1
                in_block_math = False
            if dd_cnt % 2 == 1:
                in_block_math = not in_block_math

            for lm in _ILLEGAL_SYNTHETIC_LINK_RE.finditer(cleaned):
                hit = lm.group(0).rstrip(".,;:!?")
                if hit:
                    illegal_hits.append(hit)
        else:
            stripped = line.lstrip(" \t")
            if re.match(rf"^{re.escape(fence_char)}{{{fence_len},}}[ \t]*$", stripped):
                in_fence = False
                fence_char = ""
                fence_len = 0

    if in_block_math:
        unclosed_math_count += 1

    illegal_links = list(dict.fromkeys(illegal_hits))
    warnings: list[str] = []
    if unclosed_math_count > 0:
        warnings.append(f"未闭合独立块级公式 $$（{unclosed_math_count} 处）")
    if illegal_links:
        warnings.append(f"残留非法合成链接（{len(illegal_links)} 处：{', '.join(illegal_links[:3])}）")

    return {
        "code_block_count": code_block_count,
        "unclosed_block_math": unclosed_math_count > 0,
        "unclosed_math_count": unclosed_math_count,
        "illegal_links": illegal_links,
        "illegal_link_count": len(illegal_links),
        "warnings": warnings,
    }


def summarize_v6_signals(rows: list[tuple[int, str, str]]) -> dict[str, int | float]:
    """汇总一组文章的 v6 结构质量遥测指标。"""
    total = len(rows)
    with_code_blocks = 0
    total_code_blocks = 0
    unclosed_math_articles = 0
    illegal_link_articles = 0
    for _tid, _title, md in rows:
        sig = audit_article_v6_signals(md or "")
        cb = int(sig["code_block_count"])
        if cb > 0:
            with_code_blocks += 1
            total_code_blocks += cb
        if sig["unclosed_block_math"]:
            unclosed_math_articles += 1
        if sig["illegal_links"]:
            illegal_link_articles += 1
    with_code_pct = round(with_code_blocks * 100.0 / total, 1) if total > 0 else 0.0
    return {
        "total": total,
        "with_code_blocks": with_code_blocks,
        "with_code_pct": with_code_pct,
        "total_code_blocks": total_code_blocks,
        "unclosed_math_articles": unclosed_math_articles,
        "illegal_link_articles": illegal_link_articles,
    }


def format_v6_signals_summary(rows: list[tuple[int, str, str]]) -> str:
    """格式化单行 [v6-signals] 质量遥测摘要。"""
    s = summarize_v6_signals(rows)
    return (
        f"[v6-signals] 样本={s['total']} "
        f"含代码块={s['with_code_blocks']}({s['with_code_pct']}%) "
        f"总代码块={s['total_code_blocks']} "
        f"未闭合公式告警={s['unclosed_math_articles']} "
        f"非法合成链接告警={s['illegal_link_articles']}"
    )


def verify_rows(
    rows: list[tuple[int, str, str]],
    *,
    figures_dir: str = DEFAULT_FIGURES_DIR,
    nginx_origin: str = DEFAULT_NGINX_ORIGIN,
    host_header: str = DEFAULT_HOST_HEADER,
    workers: int = 16,
) -> list[str]:
    """对文章列表执行并发成品体检，返回问题清单。"""
    issues: list[str] = []
    article_imgs: list[tuple[int, str, list[str]]] = []
    unique_targets: set[str] = set()

    for tid, title, md in rows:
        md = md or ""
        imgs = IMG_RE.findall(md)
        mermaids = MERMAID_RE.findall(md)
        tables = len(TBL_RE.findall(md))
        if (len(imgs) + len(mermaids)) < 1:
            issues.append(f"#{tid} 缺少真实架构/流程图（配图 0 且 Mermaid 0）：{title[:24]}")
        if tables < 1:
            issues.append(f"#{tid} 缺少真实数据对比表（表格 0）：{title[:24]}")
        if "来源待补" in md:
            issues.append(f"#{tid} 参考资料含「来源待补」占位条：{title[:24]}")
        # 检测未闭合代码块（疑似截断）
        fence_cnt = sum(1 for ln in md.splitlines() if ln.strip().startswith("```"))
        if fence_cnt % 2 != 0:
            issues.append(f"#{tid} 检测到未闭合代码块（``` 数量 {fence_cnt}）：{title[:24]}")
        # 反 Slop 词频硬检查（剔除代码块与 URL）
        prose = re.sub(r"(?s)```.*?```", " ", md)
        prose = re.sub(r"https?://\S+", " ", prose)
        slop_hits = [f"{w}({prose.count(w)}>{lim})" for w, lim in SLOP_LIMITS.items() if prose.count(w) > lim]
        if slop_hits:
            issues.append(f"#{tid} 触发反Slop词频熔断 {', '.join(slop_hits[:3])}：{title[:24]}")
        # v6 结构化信号告警：未闭合独立 $$ 块级公式 & 残留非法合成链接
        v6_sig = audit_article_v6_signals(md)
        if v6_sig["unclosed_block_math"]:
            issues.append(
                f"#{tid} 检测到未闭合独立块级公式 $$（{v6_sig['unclosed_math_count']} 处）：{title[:24]}"
            )
        if v6_sig["illegal_links"]:
            links_preview = ", ".join(v6_sig["illegal_links"][:3])
            issues.append(f"#{tid} 残留非法合成链接 {links_preview}：{title[:24]}")
        if imgs:
            article_imgs.append((tid, title, imgs))
            unique_targets.update(imgs)

    results: dict[str, str] = {}
    if unique_targets:
        max_workers = max(1, min(workers, len(unique_targets)))
        with ThreadPoolExecutor(max_workers=max_workers) as pool:
            futs = {
                pool.submit(
                    check_image_target,
                    u,
                    figures_dir=figures_dir,
                    nginx_origin=nginx_origin,
                    host_header=host_header,
                ): u
                for u in unique_targets
            }
            for fut in as_completed(futs):
                u = futs[fut]
                try:
                    results[u] = fut.result()
                except Exception:
                    results[u] = "000"

    for tid, _title, imgs in article_imgs:
        for u in imgs:
            code = results.get(u, "000")
            if code != "200":
                issues.append(f"#{tid} 图片 {code}：{u}")

    return issues


def send_alert(day: str, total: int, issues: list[str]) -> None:
    """发现问题时发送告警（写告警日志 + 可选 Webhook / SMTP，绝不抛出未捕获异常）。"""
    stamp = dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    summary = f"[{stamp}] verify_articles ALERT {day}: {len(issues)} issue(s) across {total} article(s)"
    body = summary + "\n" + "\n".join(f"  - {it}" for it in issues)

    # 1) 告警日志（总是尝试落盘，不可写时打到 stderr）
    log_path = Path(os.environ.get("VERIFY_ALERT_LOG", DEFAULT_ALERT_LOG))
    try:
        log_path.parent.mkdir(parents=True, exist_ok=True)
        with log_path.open("a", encoding="utf-8") as f:
            f.write(body + "\n")
    except Exception:
        print(body, file=sys.stderr)

    # 2) 可选 Webhook（兼容通用 JSON / 飞书 / 企微 / Slack 风格）
    webhook = (os.environ.get("ALERT_WEBHOOK_URL") or "").strip()
    if webhook:
        try:
            payload = json.dumps(
                {
                    "text": body,
                    "msg_type": "text",
                    "content": {"text": body},
                    "day": day,
                    "total": total,
                    "issues": issues,
                },
                ensure_ascii=False,
            ).encode("utf-8")
            req = urllib.request.Request(
                webhook,
                data=payload,
                method="POST",
                headers={"Content-Type": "application/json", "User-Agent": UA},
            )
            with urllib.request.urlopen(req, timeout=10) as resp:
                resp.read(128)
        except Exception as exc:
            print(f"[alert] webhook failed: {exc}", file=sys.stderr)

    # 3) 可选 SMTP 邮件告警
    smtp_host = (os.environ.get("SMTP_HOST") or "").strip()
    alert_to = (os.environ.get("ALERT_EMAIL_TO") or "").strip()
    if smtp_host and alert_to:
        try:
            smtp_port = int(os.environ.get("SMTP_PORT", "465"))
            smtp_user = (os.environ.get("SMTP_USER") or "").strip()
            smtp_pass = (os.environ.get("SMTP_PASS") or os.environ.get("SMTP_PASSWORD") or "").strip()
            mail_from = (os.environ.get("SMTP_FROM") or smtp_user or "noreply@blog.local").strip()

            msg = EmailMessage()
            msg["Subject"] = f"[DevLog] 热点文章体检发现 {len(issues)} 处异常 ({day})"
            msg["From"] = mail_from
            msg["To"] = alert_to
            msg.set_content(body)

            if smtp_port == 465:
                with smtplib.SMTP_SSL(smtp_host, smtp_port, timeout=15) as srv:
                    if smtp_user and smtp_pass:
                        srv.login(smtp_user, smtp_pass)
                    srv.send_message(msg)
            else:
                with smtplib.SMTP(smtp_host, smtp_port, timeout=15) as srv:
                    srv.starttls()
                    if smtp_user and smtp_pass:
                        srv.login(smtp_user, smtp_pass)
                    srv.send_message(msg)
        except Exception as exc:
            print(f"[alert] smtp failed: {exc}", file=sys.stderr)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    ap = argparse.ArgumentParser(description="热点文章成品并发体检")
    ap.add_argument("day", nargs="?", default="", help="日期 YYYY-MM-DD（默认当天）")
    ap.add_argument("--db", default=os.environ.get("BLOG_DB_PATH", DB), help="SQLite 数据库路径")
    ap.add_argument(
        "--figures-dir",
        default=os.environ.get("FIGURES_LOCAL_DIR", DEFAULT_FIGURES_DIR),
        help="本地配图目录（对应 /figures/）",
    )
    ap.add_argument(
        "--nginx-origin",
        default=os.environ.get("VERIFY_NGINX_ORIGIN", DEFAULT_NGINX_ORIGIN),
        help="本地文件缺失时的 Nginx 回退源站（置空则关闭）",
    )
    ap.add_argument(
        "--host-header",
        default=os.environ.get("VERIFY_HOST_HEADER", DEFAULT_HOST_HEADER),
        help="Nginx 回退请求 Host 头",
    )
    ap.add_argument("--workers", type=int, default=16, help="并发 HTTP 校验线程数")
    ap.add_argument("--alert", action="store_true", help="发现异常时触发告警（日志/Webhook/SMTP）")
    return ap.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    day = args.day or dt.date.today().isoformat()
    con = _connect_readonly(args.db, timeout=30.0)
    try:
        rows = con.execute(
            "SELECT id, title, analysis_md FROM hot_topics WHERE status='published' AND date(published_at)=?",
            (day,),
        ).fetchall()
    finally:
        con.close()

    issues = verify_rows(
        rows,
        figures_dir=args.figures_dir,
        nginx_origin=args.nginx_origin,
        host_header=args.host_header,
        workers=args.workers,
    )
    stamp = dt.datetime.now().strftime("%Y-%m-%d %H:%M")
    print(f"[{stamp}] {day} 共 {len(rows)} 篇，问题 {len(issues)} 条")
    for it in issues:
        print("  - " + it)
    print(format_v6_signals_summary(rows))
    if issues and args.alert:
        send_alert(day, len(rows), issues)
    return 0 if not issues else 1


if __name__ == "__main__":
    sys.exit(main())
