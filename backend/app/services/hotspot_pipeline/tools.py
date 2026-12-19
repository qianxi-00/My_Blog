"""热点流水线资料检索工具（双擎联网检索 + 匿名开源 API + 站内历史检索）+ mermaid 结构校验。

多源设计（千禧拍板：不绑死 AIHOT，全网/GitHub/站内历史检索均可）：
- web_search：双擎联网检索（AnySearch 双 Key 轮询，备援 DeepSeek 纯工具端点）
- search_github：api.github.com 匿名搜索（10 req/min 限额内使用，一手 README/Release）
- search_arxiv：export.arxiv.org（论文一手来源）
- fetch_url：httpx 抓任意网页正文，遇 403/5xx 或 JS 渲染短页自动降级 extract_url_content
- search_blog_history：检索本站 SQLite 已发布的 hot_topics（FTS5 + LIKE 兜底）与 articles
- search_aihot：AIHOT 实时池（选题热度参考，仅 hot 模式主用）

mermaid 校验（validate_mermaid_blocks）：纯 python 结构自检——前端 mermaid
渲染白名单对齐（图型/节点 id/括号引号配平），挡住绝大多数低级语法错误；
三级防线：生成规范 → 结构校验回修 → 前端渲染失败显示代码框（不崩页）。
"""

from __future__ import annotations

import asyncio
import os
from pathlib import Path
import re
import sqlite3
from typing import Any

import httpx
from langchain_core.tools import tool

from . import web_search as _web_search_mod

# ---------------------------------------------------------------------------
# 网络：容器内直连（博客容器在 blog-net，经 new-api 侧出公网）
# ---------------------------------------------------------------------------

_UA = "qianxi-blog-hotspot-pipeline/1.0"
_TIMEOUT = httpx.Timeout(20.0, connect=10.0)
_FETCH_FALLBACK_MIN_CHARS = 200


def _extract_text(html: str) -> str:
    """极简正文提取：去 script/style/标签，压缩空白，截断防爆上下文。"""
    text = re.sub(r"(?is)<(script|style|nav|header|footer)[^>]*>.*?</\1>", " ", html)
    text = re.sub(r"(?s)<[^>]+>", " ", text)
    # 通用 HTML 实体一把替换（&nbsp; & < > &#39; ... 全覆盖）
    text = re.sub(r"&[a-zA-Z#0-9]+;", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text


def _resolve_sqlite_db_path(db_path: str | None = None) -> str:
    if db_path:
        return db_path
    for env_key in ("BLOG_DB_PATH", "DB_PATH"):
        val = (os.environ.get(env_key) or "").strip()
        if val:
            return val
    try:
        from app.core.config import settings

        if getattr(settings, "DB_PATH", None):
            return str(settings.DB_PATH)
    except Exception:
        pass
    return "/data/blog.db"


def _extract_query_tokens(query: str) -> list[str]:
    """将中英文检索串拆分为去重关键词（兼容 FTS5 与 LIKE 检索）。"""
    cleaned = re.sub(r"[^\w\u4e00-\u9fff.+-]+", " ", (query or "").strip())
    raw_parts = [p.strip() for p in cleaned.split() if len(p.strip()) >= 2]
    tokens: list[str] = []
    seen: set[str] = set()
    for part in raw_parts:
        low = part.lower()
        if low not in seen:
            seen.add(low)
            tokens.append(part)
        # 若中英混合（如 "具身智能VLA"），再抽子词方便命中
        for sub in re.findall(r"[\u4e00-\u9fff]{2,}|[A-Za-z0-9][A-Za-z0-9.+-]{1,}", part):
            sub_low = sub.lower()
            if sub_low not in seen:
                seen.add(sub_low)
                tokens.append(sub)
    return tokens[:8]


def _query_blog_history_sqlite(
    query: str,
    db_path: str | None = None,
    limit: int = 6,
) -> list[dict[str, Any]]:
    """同步只读检索 SQLite 已发布 hot_topics（FTS5 优先 + LIKE 兜底）与 articles。"""
    cleaned = re.sub(r"\s+", " ", str(query or "")).strip()
    if not cleaned:
        return []
    path = Path(_resolve_sqlite_db_path(db_path))
    if not path.is_file():
        return []

    tokens = _extract_query_tokens(cleaned)
    if not tokens:
        tokens = [cleaned]

    con = sqlite3.connect(str(path), timeout=5.0)
    con.row_factory = sqlite3.Row
    try:
        tables = {
            r[0]
            for r in con.execute(
                "SELECT name FROM sqlite_master WHERE type IN ('table', 'view')"
            ).fetchall()
        }
        results: list[dict[str, Any]] = []
        seen_hot_ids: set[int] = set()

        # 1) hot_topics：先试 FTS5（trigram 需 >=3 字符），失败或不足再补 LIKE
        if "hot_topics" in tables:
            fts_ids: list[int] = []
            if "hot_topics_fts" in tables:
                fts_terms = [t for t in ([cleaned] + tokens) if len(t) >= 3]
                if fts_terms:
                    # 优先完整短语，其次 OR 组合词
                    fts_queries = [
                        '"' + cleaned.replace('"', '""') + '"'
                    ] if len(cleaned) >= 3 else []
                    or_terms = [
                        '"' + t.replace('"', '""') + '"'
                        for t in tokens
                        if len(t) >= 3
                    ][:5]
                    if or_terms:
                        or_expr = " OR ".join(or_terms)
                        if or_expr not in fts_queries:
                            fts_queries.append(or_expr)
                    for fq in fts_queries:
                        try:
                            rows = con.execute(
                                "SELECT rowid FROM hot_topics_fts WHERE hot_topics_fts MATCH ? LIMIT ?",
                                (fq, limit * 4),
                            ).fetchall()
                            for r in rows:
                                rid = int(r[0])
                                if rid not in fts_ids:
                                    fts_ids.append(rid)
                            if len(fts_ids) >= limit * 2:
                                break
                        except sqlite3.OperationalError:
                            continue

            hot_rows: list[sqlite3.Row] = []
            if fts_ids:
                placeholders = ",".join("?" for _ in fts_ids)
                hot_rows.extend(
                    con.execute(
                        f"SELECT id, title, summary, topic_tag, primary_category, heat_score, published_at "
                        f"FROM hot_topics WHERE status = 'published' AND id IN ({placeholders}) "
                        f"ORDER BY heat_score DESC, published_at DESC LIMIT ?",
                        [*fts_ids, limit * 3],
                    ).fetchall()
                )
                seen_hot_ids.update(int(r["id"]) for r in hot_rows)

            # LIKE 兜底 / 补齐（覆盖短词 <3 字、无 FTS 表或部分词命中场景）
            if len(hot_rows) < limit:
                like_clauses = []
                like_params: list[Any] = []
                for tok in tokens[:5]:
                    pat = f"%{tok}%"
                    like_clauses.append(
                        "(title LIKE ? OR summary LIKE ? OR topic_tag LIKE ? OR primary_category LIKE ?)"
                    )
                    like_params.extend([pat, pat, pat, pat])
                if like_clauses:
                    sql = (
                        "SELECT id, title, summary, topic_tag, primary_category, heat_score, published_at "
                        "FROM hot_topics WHERE status = 'published' AND ("
                        + " OR ".join(like_clauses)
                        + ") ORDER BY heat_score DESC, published_at DESC LIMIT ?"
                    )
                    for r in con.execute(sql, [*like_params, limit * 4]).fetchall():
                        rid = int(r["id"])
                        if rid not in seen_hot_ids:
                            seen_hot_ids.add(rid)
                            hot_rows.append(r)

            for r in hot_rows:
                title = str(r["title"] or "").strip()
                summary = str(r["summary"] or "").strip()
                tag = str(r["topic_tag"] or r["primary_category"] or "").strip()
                low_title = title.lower()
                low_sum = summary.lower()
                low_tag = tag.lower()
                score = 0.0
                if cleaned.lower() in low_title:
                    score += 8.0
                for tok in tokens:
                    tl = tok.lower()
                    if tl in low_title:
                        score += 4.0
                    if tl in low_tag:
                        score += 2.5
                    if tl in low_sum:
                        score += 1.5
                if int(r["id"]) in fts_ids:
                    score += 2.0
                heat = float(r["heat_score"] or 0.0)
                score += min(heat / 100.0, 1.0)
                results.append(
                    {
                        "kind": "hotspot",
                        "id": int(r["id"]),
                        "title": title,
                        "summary": summary,
                        "topic_tag": tag,
                        "url": f"/hotspots/{int(r['id'])}",
                        "published_at": str(r["published_at"] or "")[:10],
                        "_score": score,
                    }
                )

        # 2) articles（仅 published）
        if "articles" in tables:
            art_clauses = []
            art_params: list[Any] = []
            for tok in tokens[:5]:
                pat = f"%{tok}%"
                art_clauses.append(
                    "(title LIKE ? OR summary LIKE ? OR category LIKE ? OR content_md LIKE ?)"
                )
                art_params.extend([pat, pat, pat, pat])
            if art_clauses:
                sql = (
                    "SELECT id, title, summary, category, view_count, published_at "
                    "FROM articles WHERE status = 'published' AND ("
                    + " OR ".join(art_clauses)
                    + ") ORDER BY view_count DESC, published_at DESC LIMIT ?"
                )
                for r in con.execute(sql, [*art_params, limit * 2]).fetchall():
                    title = str(r["title"] or "").strip()
                    summary = str(r["summary"] or "").strip()
                    cat = str(r["category"] or "").strip()
                    low_title = title.lower()
                    low_sum = summary.lower()
                    low_cat = cat.lower()
                    score = 0.0
                    if cleaned.lower() in low_title:
                        score += 8.0
                    for tok in tokens:
                        tl = tok.lower()
                        if tl in low_title:
                            score += 4.0
                        if tl in low_cat:
                            score += 2.0
                        if tl in low_sum:
                            score += 1.5
                    views = int(r["view_count"] or 0)
                    score += min(views / 1000.0, 0.8)
                    results.append(
                        {
                            "kind": "article",
                            "id": int(r["id"]),
                            "title": title,
                            "summary": summary,
                            "topic_tag": cat,
                            "url": f"/articles/{int(r['id'])}",
                            "published_at": str(r["published_at"] or "")[:10],
                            "_score": score,
                        }
                    )

        results.sort(key=lambda x: (x["_score"], x.get("published_at") or ""), reverse=True)
        trimmed = results[:limit]
        for item in trimmed:
            item.pop("_score", None)
        return trimmed
    finally:
        con.close()


async def find_related_blog_posts(
    query: str,
    limit: int = 6,
    db_path: str | None = None,
) -> list[dict[str, Any]]:
    """异步检索站内已发布的相关热点与文章，返回结构化列表（供 pipeline 与工具共用）。"""
    return await asyncio.to_thread(_query_blog_history_sqlite, query, db_path, limit)


# ---------------------------------------------------------------------------
# 检索工具
# ---------------------------------------------------------------------------


@tool
async def web_search(query: str) -> str:
    """Search the web via dual-engine search (AnySearch primary, DeepSeek tool
    search fallback). Returns top results with title, URL, published date, and
    snippet/content excerpt — ideal for technical blogs, framework docs,
    benchmarks, and engineering write-ups."""
    try:
        items = await _web_search_mod.search_web(query, max_results=6)
        if not items:
            return "未检索到相关网页结果（可尝试精简关键词或改用 search_github / search_arxiv）。"
        lines: list[str] = []
        for it in items:
            title = str(it.get("title") or "").strip()
            url = str(it.get("url") or "").strip()
            pub = str(it.get("published_at") or "")[:10]
            excerpt = str(it.get("snippet") or it.get("content") or "").strip()
            excerpt = re.sub(r"\s+", " ", excerpt)[:280]
            date_tag = f" [{pub}]" if pub else ""
            lines.append(f"- {title}{date_tag}\n  {excerpt}\n  {url}")
        return "\n".join(lines)
    except Exception as exc:
        return f"联网检索失败: {exc}（可换 search_github / search_arxiv / fetch_url）"


@tool
def search_github(query: str) -> str:
    """Search GitHub repositories by keyword. Returns top 8 repos with name,
    description, stars, updated date, and URL — use fetch_url to dig into
    README/releases for primary sources."""
    try:
        headers = {"User-Agent": _UA, "Accept": "application/vnd.github+json"}
        gh_token = (os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN") or "").strip()
        if gh_token:
            headers["Authorization"] = f"Bearer {gh_token}"
        r = httpx.get(
            "https://api.github.com/search/repositories",
            params={"q": query, "sort": "updated", "order": "desc", "per_page": 8},
            headers=headers,
            timeout=_TIMEOUT,
        )
        r.raise_for_status()
        items = r.json().get("items") or []
        if not items:
            return "无结果，建议换关键词。"
        lines = []
        for it in items:
            desc = (it.get("description") or "")[:160]
            lines.append(
                f"- {it['full_name']} ⭐{it['stargazers_count']} 更新:{(it.get('pushed_at') or '')[:10]}"
                f"\n  {desc}\n  https://github.com/{it['full_name']}"
            )
        return "\n".join(lines)
    except Exception as exc:  # 工具失败不阻断管线，回消息让 LLM 换路
        return f"GitHub 搜索失败: {exc}（限额或网络问题，可换 fetch_url 直接抓）"


def _parse_arxiv_search_html(html_text: str, limit: int = 6) -> list[dict[str, str]]:
    """解析 https://arxiv.org/search/ HTML 结果页，规避 export.arxiv.org/api 403 限流。"""
    import html as _html

    from bs4 import BeautifulSoup

    soup = BeautifulSoup(html_text or "", "html.parser")
    out: list[dict[str, str]] = []
    for li in soup.find_all("li", class_=re.compile(r"arxiv-result", re.I)):
        a_abs = li.find("a", href=re.compile(r"/abs/\d{4}\.\d{4,5}"))
        href = str(a_abs.get("href") or "").strip() if a_abs else ""
        m_id = re.search(r"(\d{4}\.\d{4,5})", href)
        if not m_id:
            continue
        aid = m_id.group(1)
        url = f"https://arxiv.org/abs/{aid}"

        t_el = li.find(
            "p",
            class_=lambda c: bool(c) and "title" in (c if isinstance(c, list) else str(c).split()),
        )
        title = re.sub(r"\s+", " ", _html.unescape(t_el.get_text(" ", strip=True))).strip() if t_el else aid

        abs_el = li.find("span", class_=re.compile(r"abstract-full", re.I)) or li.find(
            "span", class_=re.compile(r"abstract-short", re.I)
        )
        summary = ""
        if abs_el:
            summary = re.sub(r"\s+", " ", _html.unescape(abs_el.get_text(" ", strip=True))).strip()
            summary = re.sub(r"\s*(?:△\s*Less|▽\s*More)\s*$", "", summary, flags=re.I).strip()

        date_str = "?"
        sub_m = re.search(r"Submitted\s+(\d{1,2}\s+[A-Za-z]+,?\s+\d{4})", li.get_text(" ", strip=True))
        if sub_m:
            date_str = sub_m.group(1)

        out.append({"id": aid, "title": title, "summary": summary[:260], "date": date_str, "url": url})
        if len(out) >= limit:
            break
    return out


@tool
def search_arxiv(query: str) -> str:
    """Search arXiv papers via https://arxiv.org/search/ HTML (avoiding export.arxiv.org 403),
    with OpenAlex/HF multi-source fallback. Returns top 6 papers with title, abstract snippet,
    date, and abs URL."""
    try:
        r = httpx.get(
            "https://arxiv.org/search/",
            params={
                "query": query,
                "searchtype": "all",
                "abstracts": "show",
                "order": "-announced_date_first",
                "size": "25",
            },
            headers={"User-Agent": _UA},
            timeout=_TIMEOUT,
            follow_redirects=True,
        )
        if r.status_code == 200 and r.text:
            parsed = _parse_arxiv_search_html(r.text, limit=6)
            if parsed:
                return "\n".join(
                    f"- {it['title']} [{it['date']}]\n  {it['summary']}\n  {it['url']}"
                    for it in parsed
                )
    except Exception:
        pass

    # 安全兜底：走 OpenAlex / HuggingFace 多源检索（绝不硬依赖 403 的 export.arxiv.org）
    try:
        from .paper_tools import _search_hf_papers, _search_openalex

        oa = _search_openalex(query, max_results=6, months_back=6)
        if oa and not oa.startswith("（"):
            return oa
        hf = _search_hf_papers(query, max_results=6, months_back=6)
        if hf and not hf.startswith("（"):
            return hf
        return "无结果，建议换关键词或改用 web_search。"
    except Exception as exc:
        return f"arXiv 搜索失败: {exc}"


@tool
def search_aihot(category: str = "") -> str:
    """Fetch AIHOT recent item pool (30-day rolling window). Optional category
    filter: ai-models / ai-products / industry / paper / tip. Returns top 12
    items with title, summary, source and URL — hotspot trend reference."""
    try:
        params = {"mode": "selected", "limit": "12"}
        if category:
            params["category"] = category
        r = httpx.get(
            "https://aihot.news/api/v1/items",
            params=params,
            headers={"User-Agent": _UA, "Accept": "application/json", "Accept-Encoding": "gzip"},
            timeout=_TIMEOUT,
        )
        r.raise_for_status()
        items = r.json().get("items") or []
        if not items:
            return "AIHOT 池无结果。"
        lines = []
        for it in items:
            links = it.get("links") or {}
            src = (it.get("source") or {}).get("name")
            lines.append(
                f"- {(it.get('publishedAt') or '')[:10]} {(it.get('title') or '')[:120]}"
                f"\n  {(it.get('summary') or '')[:160]}\n  来源:{src} {links.get('original') or links.get('aihot') or ''}"
            )
        return "\n".join(lines)
    except Exception as exc:
        return f"AIHOT 拉取失败: {exc}"


@tool
async def fetch_url(url: str) -> str:
    """Fetch a web page and return its main text (up to ~4000 chars). Use for
    GitHub raw README (https://raw.githubusercontent.com/...), official blog
    posts, release notes — automatically falls back to JS-rendered extraction
    when direct HTTP returns 403/5xx or sparse SPA text."""
    direct_text = ""
    direct_exc: Exception | None = None
    needs_fallback = False

    try:
        async with httpx.AsyncClient(
            headers={"User-Agent": _UA},
            timeout=_TIMEOUT,
            follow_redirects=True,
        ) as client:
            r = await client.get(url)
        if r.status_code == 403 or r.status_code >= 500:
            needs_fallback = True
            direct_exc = httpx.HTTPStatusError(
                f"HTTP {r.status_code}", request=r.request, response=r
            )
        else:
            r.raise_for_status()
            direct_text = _extract_text(r.text)
            if len(direct_text) < _FETCH_FALLBACK_MIN_CHARS:
                needs_fallback = True
    except Exception as exc:
        direct_exc = exc
        needs_fallback = True

    if needs_fallback:
        try:
            extracted = await _web_search_mod.extract_url_content(url)
            if extracted and len(extracted.strip()) > len(direct_text):
                return extracted.strip()[:4000]
        except Exception:
            pass

    if direct_text:
        return direct_text[:4000]
    if direct_exc is not None:
        return f"抓取失败: {direct_exc}（403/超时可换 raw 地址或放弃该源）"
    return "页面无可提取正文（可能是纯 JS 渲染页）。"


@tool
async def search_blog_history(query: str) -> str:
    """Search published posts in this blog's local SQLite database (hot_topics
    via FTS5 + LIKE fallback, and published articles). Returns top 6 relevant
    internal posts with title, topic_tag, summary, and clean BrowserRouter path
    (/hotspots/{id} or /articles/{id}) for internal cross-linking."""
    try:
        items = await find_related_blog_posts(query, limit=6)
        if not items:
            return "站内暂未检索到高度相关的历史文章。"
        lines: list[str] = []
        for it in items:
            badge = "热点" if it.get("kind") == "hotspot" else "文章"
            tag = it.get("topic_tag") or "未分类"
            summary = re.sub(r"\s+", " ", str(it.get("summary") or "")).strip()[:160]
            lines.append(
                f"- [{badge}] {it['title']} | 主题:{tag} | 站内链接: {it['url']}"
                + (f"\n  摘要: {summary}" if summary else "")
            )
        return "\n".join(lines)
    except Exception as exc:
        return f"站内历史检索失败: {exc}"


RESEARCH_TOOLS = [
    web_search,
    search_github,
    search_arxiv,
    fetch_url,
    search_blog_history,
    search_aihot,
]
RESEARCH_TOOLS_BY_NAME = {t.name: t for t in RESEARCH_TOOLS}

# ---------------------------------------------------------------------------
# mermaid 结构校验（与前端 mermaid 渲染白名单对齐）
# ---------------------------------------------------------------------------

_MERMAID_ALLOWED_TYPES = (
    "graph ",
    "flowchart ",
    "sequenceDiagram",
    "classDiagram",
    "stateDiagram-v2",
    "erDiagram",
    "pie ",
    "timeline",
    "gantt",
)

_EXPERIMENTAL_TYPES = (
    "mindmap", "journey", "quadrantChart", "gitGraph", "sankey",
    "xychart", "block-beta", "architecture-beta", "packet-beta", "requirementDiagram",
)


def validate_mermaid_blocks(markdown: str) -> list[str]:
    """校验 markdown 里全部 mermaid 代码块。返回错误清单（空 = 通过）。

    与写作提示词的白名单一致：图型合法 / 首行声明 / 括号引号配平 /
    节点 id 纯英数下划线。挡住常见低级错误；语义级问题交给审稿 LLM。
    """
    blocks = re.findall(r"(?s)```mermaid[ \t]*\r?\n(.*?)```", markdown)
    if not blocks:
        return ["未找到 mermaid 代码块（需至少 1 个 ```mermaid ... ```）"]

    errors: list[str] = []
    for i, block in enumerate(blocks, 1):
        lines = [ln.rstrip() for ln in block.strip().splitlines() if ln.strip()]
        if not lines:
            errors.append(f"图{i}: 空代码块")
            continue
        head = lines[0].strip()

        # 1) 图型白名单
        if any(head.startswith(x.rstrip()) for x in _EXPERIMENTAL_TYPES):
            errors.append(f"图{i}: 图型 `{head}` 在实验性白名单外，前端渲染不保证，请换 flowchart/sequenceDiagram 等")
            continue
        if not any(head.startswith(t.rstrip()) or head == t.strip() for t in _MERMAID_ALLOWED_TYPES):
            errors.append(f"图{i}: 首行 `{head}` 不是合法 mermaid 图型声明（白名单：graph/flowchart/sequenceDiagram/classDiagram/stateDiagram-v2/erDiagram/pie/timeline/gantt）")
            continue

        # 2) 括号 / 引号配平（对块内非注释行）
        opens, closes = 0, 0
        for ln in lines[1:]:
            s = ln.strip()
            if s.startswith("%%"):
                continue
            opens += s.count("(") + s.count("[") + s.count("{")
            closes += s.count(")") + s.count("]") + s.count("}")
        if opens != closes:
            errors.append(f"图{i}: 括号/方括号不配平（{opens} 开 {closes} 闭）——请检查节点标签是否漏闭合")

        # 3) flowchart/graph 的节点 id 非法字符（英数下划线，或 A["标签"] 形式）
        if head.split()[0] in ("graph", "flowchart"):
            for ln in lines[1:]:
                s = ln.strip()
                if not s or s.startswith("%%") or s.startswith("subgraph") or s == "end":
                    continue
                m = re.match(r"^([A-Za-z0-9_]+)\s*(-->|---|-.->|-\.->|==>)", s)
                if m and not re.fullmatch(r"[A-Za-z0-9_]+", m.group(1)):
                    errors.append(f"图{i}: 节点 id `{m.group(1)}` 含非法字符（只能英数下划线），中文请放标签：{s[:50]}")
                # 3b) 未加引号的 [] 标签里含 {}：mermaid 会把 {…} 当成节点语法解析并报错。
                # 实测 #674 第 5 图 `A1[量化状态 S_t] --> A2[下一步输入 x_{t+1}]`
                # 括号是配平的（骗过第 2 条检查）但前端报 Syntax error。
                # 已加引号的 ["…{…}"] 是安全的，必须放过（正则用 (?<!") 排除）。
                for label in re.findall(r"\[([^\]\[]+)\]", s):
                    if label.startswith('"'):
                        continue
                    if "{" in label or "}" in label:
                        errors.append(
                            f"图{i}: 节点标签里出现未加引号的 {{}}（如 `{label[:30]}`）——"
                            f"数学下标请写成 A[\"x_(t+1)\"] 或去掉花括号"
                        )
                        break

    return errors
