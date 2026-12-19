"""二十三期 harness 论文工具层：论文深读 / 配图抽取 / 图床上传。

三件事，都是"让资料真正可用"而不是只给个摘要：
1. `search_papers`：按主题检索 arXiv 近三个月论文，带筛选条件（要技术含量
   的，不要综述灌水）——选题层的输入源（千禧拍板"检索主要要是论文"）
2. `fetch_paper`：读 arXiv HTML 版全文（不是 abstract），抽章节结构 + 候选配图
   URL（figure/table 的图位）——规划层的输入源
3. `publish_figures`：把规划层选定的论文图批量下载 → 推 GitHub 图床 → 返回
   正文可用的 raw URL 清单。**注意执行位置**：容器镜像内没有 git，
   推图必须走宿主（实测 `docker exec` 里 `git` 不存在），所以本模块在容器
   侧只负责下载到 /data 共享卷并产出清单，推图由宿主侧 hook 脚本完成。

图床走 SSH deploy key（服务器已有 /root/.ssh/github_my_image_deploy，实测有
写权限且 raw 匿名可读），不需要 token。图片路径 blog/images/<yyyy-mm>/<slug>/。
"""

from __future__ import annotations

import os
import datetime as _dt
import html as html_mod
import json
import re
import time
from pathlib import Path
from typing import Any

import httpx

_UA = "qianxi-blog-hotspot-pipeline/1.0"
_TIMEOUT = httpx.Timeout(25.0, connect=10.0)

# 图床（GitHub My_image）——SSH deploy key，无 token
_IMAGE_REPO = "git@github.com:qianxi-00/My_image.git"
_IMAGE_BRANCH = "main"
_IMAGE_PREFIX = "blog/images"
_IMAGE_KEY = "/root/.ssh/github_my_image_deploy"
_FIGURE_STAGE = Path("/data/pipeline/figures")


def _today_bj() -> _dt.date:
    """北京时间日期（避免容器 UTC 在 00:00-08:00 CST 跨月时与宿主不一致）。"""
    return _dt.datetime.now(_dt.timezone(_dt.timedelta(hours=8))).date()


def get_figure_url_prefix() -> str:
    """返回正文主配图 URL 前缀，默认同域 `/figures`（可通过 FIGURE_URL_PREFIX 覆写）。"""
    return (os.environ.get("FIGURE_URL_PREFIX") or "/figures").strip().rstrip("/") or "/figures"


def build_figure_url(rel: str) -> str:
    """将暂存相对路径 `blog/images/{YYYY-MM}/{slug}/{file}` 映射为主访问 URL。

    默认产出站点同域路径 `/figures/{YYYY-MM}/{slug}/{file}`（由宿主 Nginx 直出并走 CF CDN），
    同时 _pending manifest 仍保留 rel/host_path 与 backup_url 供 My_image 异步灾备。
    """
    sub = str(rel or "").strip().lstrip("/")
    prefix_strip = _IMAGE_PREFIX.strip("/") + "/"
    if sub.startswith(prefix_strip):
        sub = sub[len(prefix_strip):]
    return f"{get_figure_url_prefix()}/{sub}"


_GITHUB_NON_REPO = frozenset({
    "features", "topics", "login", "logout", "signup", "join", "settings",
    "sponsors", "about", "pricing", "enterprise", "marketplace", "explore",
    "orgs", "organizations", "collections", "events", "issues", "pulls",
    "notifications", "search", "trending", "security", "site", "contact",
    "new", "sessions", "password_reset", "account", "apps", "solutions",
    "team", "docs", "blog", "help", "support", "status", "legal", "privacy",
    "terms", "customer-stories", "readme",
})
# arXiv HTML / ar5iv 页脚固定挂载的渲染工具、反馈仓库与论文占位模板仓库，绝不是论文官方代码库
_GITHUB_NOISE_REPOS = frozenset({
    "brucemiller/latexml",
    "arxiv/html_feedback",
    "arxiv/arxiv-browse",
    "ar5iv/ar5iv",
    "dginev/ar5iv",
    "mathjax/mathjax",
    "katex/katex",
    "user/repo",
    "username/repo",
    "username/repository",
    "owner/repo",
    "org/repo",
    "organization/repo",
    "your-org/your-repo",
    "your_org/your_repo",
    "yourname/yourrepo",
    "author/repo",
    "anonymous/anonymous",
    "anonymous/repo",
    "anon/repo",
    "example/repo",
    "placeholder/repo",
    "foo/bar",
})
_PLACEHOLDER_OWNERS = frozenset({
    "user", "username", "owner", "org", "organization",
    "your-org", "your_org", "yourname", "anonymous", "anon",
    "example", "placeholder", "foo", "xxx",
})
_PLACEHOLDER_REPOS = frozenset({
    "repo", "repository", "project", "your-repo", "your_repo",
    "your-model", "your_model", "model", "dataset", "name",
    "anonymous", "example", "placeholder", "bar", "xxx",
})
_HF_NON_REPO = frozenset({
    "login", "join", "settings", "docs", "blog", "pricing", "enterprise",
    "inference-endpoints", "tasks", "models", "datasets", "spaces", "papers",
    "organizations", "collections", "posts", "chat", "support", "terms",
    "privacy", "about",
})
_ASSET_EXTS = (
    ".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp",
    ".pdf", ".css", ".js", ".ico", ".xml", ".json",
)
_TRAILING_URL_PUNCT = ".,;:)]}>\"'!?。，；：）】》"


def clean_figure_caption(raw: str, max_len: int = 160) -> str:
    """清洗论文原始图注：去掉 LaTeX 残片与断句截断，按词/句边界优雅收尾。"""
    text = html_mod.unescape(str(raw or ""))
    # 去掉残留 HTML 标签与常见 LaTeX 宏碎片
    text = re.sub(r"(?s)<[^>]+>", " ", text)
    text = re.sub(r"\\(?:label|ref|eqref|cite|citep|citet)\{[^}]*\}", "", text)
    text = re.sub(r"\$([^$]{1,40})\$", r"\1", text)
    text = text.replace("$", "")
    text = re.sub(r"\s+", " ", text).strip()
    if not text:
        return ""
    if len(text) <= max_len:
        return text.rstrip(" ,;:(（[")

    # 优先在句末边界截断（至少保留 45% 长度避免过短）
    clipped = text[:max_len]
    min_keep = max(40, int(max_len * 0.45))
    best_end = -1
    for sep in ("。", "！", "？", ". ", "; ", "；"):
        idx = clipped.rfind(sep)
        if idx >= min_keep:
            end_pos = idx + (1 if sep in ("。", "！", "？", "；") else 1)
            if end_pos > best_end:
                best_end = end_pos
    if best_end > 0:
        return clipped[:best_end].strip()

    # 退化到词边界（避免英文单词被腰斩成 "the ro"）
    if re.search(r"[A-Za-z0-9]$", clipped) and len(text) > max_len and re.match(r"[A-Za-z0-9]", text[max_len]):
        sp = clipped.rfind(" ")
        if sp >= min_keep:
            clipped = clipped[:sp]
    # 去掉末尾悬空冠词/介词/标点与未闭合括号
    clipped = re.sub(r"(?:\s+(?:the|a|an|of|in|on|at|to|for|with|and|or|by|from|as|is|are))+$", "", clipped, flags=re.I)
    clipped = clipped.rstrip(" ,;:-—(（[")
    # 配平末尾未闭合的圆括号
    if clipped.count("(") > clipped.count(")"):
        last_open = clipped.rfind("(")
        if last_open >= min_keep:
            clipped = clipped[:last_open].rstrip(" ,;:-—")
    return (clipped + "…") if clipped else text[:max_len]


def _is_placeholder_repo(owner: str, repo: str) -> bool:
    ol, rl = owner.lower(), repo.lower()
    return ol in _PLACEHOLDER_OWNERS and rl in _PLACEHOLDER_REPOS


def _normalize_repo_segment(raw: str, *, strip_git: bool = False) -> str:
    seg = str(raw or "").strip().rstrip(_TRAILING_URL_PUNCT)
    if strip_git:
        seg = re.sub(r"\.git$", "", seg, flags=re.I).rstrip(_TRAILING_URL_PUNCT)
    return seg


def _extract_repo_urls(
    html_or_text: str,
    *,
    limit: int = 8,
    include_hf_papers: bool = False,
) -> list[str]:
    """内部共享提取器：从论文摘要/HTML 正文中提取并规范化 GitHub / HuggingFace 仓库链接。"""
    if not html_or_text:
        return []
    # 剔除 HTML 页眉/页脚/导航/脚本，避免抓取 arXiv HTML 页面的 LaTeXML / html_feedback 等噪音链接
    cleaned = re.sub(r"(?is)<(footer|nav|header|script|style)\b[^>]*>.*?</\1>", " ", html_or_text)
    found: list[str] = []
    seen: set[str] = set()

    # GitHub repositories: https://github.com/{owner}/{repo}
    for m in re.finditer(r"https?://(?:www\.)?github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+)", cleaned, re.I):
        owner = _normalize_repo_segment(m.group(1))
        repo = _normalize_repo_segment(m.group(2), strip_git=True)
        if not owner or not repo:
            continue
        ol, rl = owner.lower(), repo.lower()
        if ol in _GITHUB_NON_REPO or rl.endswith(_ASSET_EXTS):
            continue
        if f"{ol}/{rl}" in _GITHUB_NOISE_REPOS or _is_placeholder_repo(owner, repo):
            continue
        url = f"https://github.com/{owner}/{repo}"
        key = url.lower()
        if key not in seen:
            seen.add(key)
            found.append(url)
            if len(found) >= limit:
                return found

    # HuggingFace models / datasets / spaces (and optionally papers)
    for m in re.finditer(
        r"https?://(?:www\.)?huggingface\.co/(?:(datasets|spaces|papers)/)?([A-Za-z0-9_.-]+)(?:/([A-Za-z0-9_.-]+))?",
        cleaned,
        re.I,
    ):
        kind = (m.group(1) or "").lower()
        part1 = _normalize_repo_segment(m.group(2) or "")
        part2 = _normalize_repo_segment(m.group(3) or "", strip_git=True)
        if not part1:
            continue
        if not kind and part1.lower() in _HF_NON_REPO:
            continue
        if kind == "papers":
            if not include_hf_papers or not re.fullmatch(r"\d{4}\.\d{4,5}", part1):
                continue
            url = f"https://huggingface.co/papers/{part1}"
        elif kind:
            if not part2 or part1.lower() in _HF_NON_REPO or part2.lower().endswith(_ASSET_EXTS):
                continue
            if _is_placeholder_repo(part1, part2):
                continue
            url = f"https://huggingface.co/{kind}/{part1}/{part2}"
        else:
            if not part2 or part2.lower().endswith(_ASSET_EXTS):
                continue
            if _is_placeholder_repo(part1, part2):
                continue
            url = f"https://huggingface.co/{part1}/{part2}"
        key = url.lower()
        if key not in seen:
            seen.add(key)
            found.append(url)
            if len(found) >= limit:
                return found

    return found


def extract_paper_code_repositories(html_or_text: str, limit: int = 8) -> list[str]:
    """从论文摘要与 HTML 正文超链接中精准提取官方开源代码与权重/数据集仓库（GitHub / HuggingFace）。

    自动过滤通用站点路径（login/features/docs）、arXiv 渲染器页脚噪音、占位模板仓库（user/repo 等）
    及非仓库链接（arxiv.org、huggingface.co/papers），并规范化去除末尾标点与 `.git` 后缀。
    """
    return _extract_repo_urls(html_or_text, limit=limit, include_hf_papers=False)


def extract_paper_links(html_or_text: str, limit: int = 6) -> list[str]:
    """从论文 HTML/文本中提取一手代码库与模型页链接（GitHub / HuggingFace，含 HF papers）。"""
    return _extract_repo_urls(html_or_text, limit=limit, include_hf_papers=True)


# OpenAlex 的 arXiv 源 ID（实测：限定它可过滤掉 zenodo/期刊预印本噪音）
# OpenAlex 免费 API key（可选）：runtime.env 的 OPENALEX_API_KEY；不配则走共享 $0.10/天预算
_OPENALEX_KEY = os.environ.get("OPENALEX_API_KEY", "").strip()
_OPENALEX_ARXIV_SOURCE = "S4306400194"


def _get(url: str, **kw) -> httpx.Response:
    """带重试的 GET。

    两类失败分开处理（二十四期实测教训）：
    - 传输层（SSL EOF）：本地与容器都出现过，立即重试一次即可过；
    - **429 限流**：arXiv 会按出口 IP 限流（实测服务器 IP <生产服务器>
      被持续 429 `Rate exceeded.`，等 60s 也不恢复）。429 是正常 HTTP 响应，
      不抛 TransportError，所以原实现完全没重试就把它当成"检索失败"了——
      这是"检索不到论文"的直接原因。这里对 429/503 做指数退避。
    """
    last: Exception | None = None
    for attempt in range(3):
        try:
            r = httpx.get(url, headers={"User-Agent": _UA}, timeout=_TIMEOUT,
                          follow_redirects=True, **kw)
            if r.status_code in (429, 503) and attempt < 2:
                time.sleep(2 ** attempt * 3)  # 3s, 6s
                continue
            return r
        except (httpx.TransportError, httpx.HTTPError) as exc:
            last = exc
            if attempt < 2:
                time.sleep(1)
                continue
    if last is not None:
        raise last
    return r  # type: ignore[possibly-undefined]


# ---------------------------------------------------------------------------
# 论文检索（选题层输入）
# ---------------------------------------------------------------------------

# 只在这些分类里找技术论文（cs.LG 等），避免灌水与纯理论
_TECH_CATEGORIES = (
    "cs.LG", "cs.CL", "cs.AI", "cs.CV", "cs.RO",
    "cs.DC", "cs.SE", "cs.CR", "cs.NE", "stat.ML",
)


def search_papers(
    topic: str,
    months_back: int = 3,
    max_results: int = 8,
    include_categories: str = "",
) -> str:
    """按主题检索 arXiv 近若干月论文（技术类为主），返回带摘要/日期/链接的清单。

    topic: 检索关键词（英文短语效果最好，中文会显著降低召回）
    months_back: 只看最近几个月（0=不限）
    include_categories: 逗号分隔的 arXiv 分类，如 "cs.CL,cs.AI"；留空用默认技术集
    """
    cats = [c.strip() for c in (include_categories or ",".join(_TECH_CATEGORIES[:6])).split(",") if c.strip()]
    cat_clause = " OR ".join(f"cat:{c}" for c in cats)
    try:
        # 必须 https：export.arxiv.org 已把 http 全量 301 到 https
        r = _get(
            "https://export.arxiv.org/api/query",
            params={
                "search_query": f"(all:{topic}) AND ({cat_clause})",
                "start": 0,
                "max_results": max_results,
                "sortBy": "submittedDate",
                "sortOrder": "descending",
            },
        )
        r.raise_for_status()
        entries = re.findall(r"(?s)<entry>(.*?)</entry>", r.text)
        if not entries:
            return "无结果：换英文关键词、放宽分类或去掉近月限制。"
        lines = []
        for e in entries:
            title = re.search(r"(?s)<title>(.*?)</title>", e)
            summary = re.search(r"(?s)<summary>(.*?)</summary>", e)
            pub = re.search(r"<published>(.*?)</published>", e)
            aid = re.search(r"<id>(.*?)</id>", e)
            cats_m = re.findall(r'term="([^"]+)"', e)
            t = re.sub(r"\s+", " ", title.group(1)).strip() if title else "?"
            s = re.sub(r"\s+", " ", summary.group(1)).strip() if summary else ""
            # 近月过滤（如果请求了）
            date = pub.group(1)[:10] if pub else "?"
            if months_back > 0 and date != "?":
                from datetime import date as _d, timedelta
                try:
                    if _d.fromisoformat(date) < _d.today() - timedelta(days=31 * months_back):
                        continue
                except ValueError:
                    pass
            cats_clean = ",".join(dict.fromkeys(cats_m))[:80]
            lines.append(
                f"- {t}\n  [{date}] {cats_clean}\n  {s[:300]}\n  {aid.group(1) if aid else ''}"
            )
        return "\n".join(lines) if lines else "结果都超出近月窗口，试试 months_back=0 或更通用的关键词。"
    except Exception as exc:
        return f"arXiv 检索失败: {exc}"


def _search_hf_papers(query: str, max_results: int, months_back: int) -> str:
    """HuggingFace daily_papers 兜底源：返回 arXiv ID + 标题 + 摘要 + 日期。

    为什么用它兜底（二十四期实测）：arXiv API 按出口 IP 限流后，
    `arxiv.org/html` 全文仍可读、HuggingFace 的每日论文 API 也 200——
    所以"列表检索"断了不等于"论文读不了"。HF 还自带社区热度（upvotes），
    比 arXiv 原始时间序列表更有信号。返回格式与 search_papers 对齐。
    """
    r = _get("https://huggingface.co/api/daily_papers", params={"limit": max(12, max_results)})
    if r.status_code != 200:
        return f"（HuggingFace 兜底源 HTTP {r.status_code}）"
    try:
        items = r.json()
    except Exception as exc:
        return f"（HuggingFace 兜底源解析失败: {exc}）"
    cutoff = _dt.date.today() - _dt.timedelta(days=31 * months_back) if months_back > 0 else None
    lines: list[str] = []
    for it in items:
        p = (it or {}).get("paper") or {}
        aid = str(p.get("id") or "").strip()
        if not re.fullmatch(r"\d{4}\.\d{4,5}", aid):
            continue
        pub = str(p.get("publishedAt") or "")[:10]
        if cutoff and pub:
            try:
                if _dt.date.fromisoformat(pub) < cutoff:
                    continue
            except ValueError:
                pass
        title = re.sub(r"\s+", " ", str(p.get("title") or "?")).strip()
        summ = re.sub(r"\s+", " ", str(p.get("summary") or "")).strip()
        lines.append(
            f"- {title}\n  [{pub}] HF-daily upvotes={p.get('upvotes', 0)}\n  {summ[:300]}\n  https://arxiv.org/abs/{aid}"
        )
        if len(lines) >= max_results:
            break
    return "\n".join(lines) if lines else "（HuggingFace 兜底源无近期论文）"


def _search_openalex(query: str, max_results: int, months_back: int) -> str:
    """OpenAlex 兜底源（第一顺位）：**限定 arXiv 源**做真检索。

    实测定序（二十四期）：
    - 裸 `search=` 会捞进社会学/教育学论文（查 "LLM agent tool use" 返回
      "Employee Creativity"），噪音太大；
    - 加 `title_and_abstract.search` 好一些，但仍混入 zenodo/期刊预印本；
    - **限定 arXiv 源 `locations.source.id:S4306400194` 后结果纯是 arXiv 论文**，
      且 DOI 形如 `10.48550/arxiv.2610.13708` 能可靠反解出 arXiv ID
      ——规划层后续要靠这个 ID 调 fetch_paper 读全文，所以这条最关键。
    """
    since = (_dt.date.today() - _dt.timedelta(days=31 * months_back)).isoformat() if months_back > 0 else ""
    filters = [
        f"title_and_abstract.search:{query}",
        f"locations.source.id:{_OPENALEX_ARXIV_SOURCE}",  # 只要 arXiv 论文
    ]
    if since:
        filters.append(f"from_publication_date:{since}")
    r = _get(
        "https://api.openalex.org/works",
        params={
            "filter": ",".join(filters),
            "per_page": max_results,
            "sort": "publication_date:desc",
            "mailto": "pipeline@blog.local",  # OpenAlex 礼貌池
            # 无 key 时是同 IP 共享 $0.10/天 预算（响应头 x-ratelimit-limit-usd=0.1、
            # x-ratelimit-limit=1000 credits），跑几轮就见底 → 查询返回空。
            # 免费 key 有独立 $1/天 预算，配到 runtime.env 的 OPENALEX_API_KEY 即可。
            **({"api_key": _OPENALEX_KEY} if _OPENALEX_KEY else {}),
        },
    )
    if r.status_code != 200:
        return f"（OpenAlex 兜底源 HTTP {r.status_code}）"
    try:
        results = (r.json() or {}).get("results") or []
    except Exception as exc:
        return f"（OpenAlex 兜底源解析失败: {exc}）"
    lines: list[str] = []
    for w in results[:max_results]:
        title = re.sub(r"\s+", " ", str(w.get("display_name") or "?")).strip()
        date = str(w.get("publication_date") or "?")
        # 摘要：OpenAlex 用倒排索引，重建
        aii = w.get("abstract_inverted_index") or {}
        pos: dict[int, str] = {}
        for word, idxs in aii.items():
            for i in (idxs or [])[:1]:
                pos[i] = word
        summ = " ".join(pos[k] for k in sorted(pos))[:300] if pos else ""
        # arXiv ID：DOI 10.48550/arxiv.<id> 是最可靠的形式（实测），再兜底其它形态
        blob = " ".join([
            str(w.get("doi") or ""),
            json.dumps(w.get("ids") or {}, ensure_ascii=False),
            json.dumps(w.get("locations") or [], ensure_ascii=False),
        ])
        aid = ""
        for pat in (
            r"arxiv[./](\d{4}\.\d{4,5})",
            r"arxiv\.org/(?:abs|pdf|html)/(\d{4}\.\d{4,5})",
        ):
            m = re.search(pat, blob, re.I)
            if m:
                aid = m.group(1)
                break
        ref = f"https://arxiv.org/abs/{aid}" if aid else str(w.get("doi") or w.get("id") or "")
        lines.append(f"- {title}\n  [{date}] OpenAlex/arXiv\n  {summ}\n  {ref}")
    if not lines:
        _rl = " ".join(
            f"{k}={r.headers.get(k)}"
            for k in ("x-ratelimit-limit", "x-ratelimit-credits-used", "x-ratelimit-limit-usd", "x-ratelimit-prepaid-remaining-usd")
            if r.headers.get(k)
        )
        print(f"[hotspot-pipeline] OpenAlex 0 条（query={query[:40]!r} {_rl}）")
        return "（OpenAlex 兜底源无结果）"
    return "\n".join(lines)


def search_papers_multi(
    topic: str,
    months_back: int = 3,
    max_results: int = 6,
) -> tuple[str, str]:
    """多源论文检索：arXiv 优先，被限流时自动切 OpenAlex → HuggingFace。

    返回 (清单文本, 实际使用的源名)。二十四期加：实测服务器出口 IP 被
    arXiv 持续 429/超时，单源会让整条流水线"检索不到论文"而空转。

    兜底顺序有讲究（实测定序）：
    - **OpenAlex 第一顺位**：支持真正的按词检索，实测查
      "speculative decoding kv cache" 第一条就命中 Adaptive DHiSparse；
    - **HuggingFace 第二顺位**：`daily_papers` **不接受查询词**（实测两次
      不同查询返回完全相同的结果），只能给"当日热门论文"，所以它只配做
      "arXiv/OpenAlex 都不行时，至少给规划层一批真实存在的新论文"的兜底。
    """
    arxiv = search_papers(topic, months_back=months_back, max_results=max_results)
    if not arxiv.startswith(("arXiv 检索失败", "无结果", "结果都超出近月窗口")):
        return arxiv, "arxiv"
    print(f"[hotspot-pipeline] arXiv 不可用（{arxiv[:70]}），切 OpenAlex")

    oa = _search_openalex(topic, max_results, months_back)
    if not oa.startswith("（"):
        return oa, "openalex"

    print(f"[hotspot-pipeline] OpenAlex 也不可用（{oa[:60]}），切 HuggingFace 当日论文")
    hf = _search_hf_papers(topic, max_results, months_back)
    if not hf.startswith("（"):
        return hf, "huggingface"

    return f"所有论文源都不可用：arXiv={arxiv[:80]}；OpenAlex={oa[:80]}；HF={hf[:80]}", "none"


# ---------------------------------------------------------------------------
# 论文深读（规划层输入）
# ---------------------------------------------------------------------------

# arXiv 新版 HTML 用 <object data="..."> 嵌图，老版用 <img src="...">，两者都要抓
_FIG_SRC_RE = re.compile(r'<(?:img[^>]+src|object[^>]+data)="([^"]+)"', re.I)
_SEC_HEAD_RE = re.compile(r'<h([1-3])[^>]*>(.*?)</h\1>', re.S)

_SKIP_SECTION_RE = re.compile(
    r"^(?:\d+(?:\.\d+)*\.?\s*)?(?:references|bibliography|acknowledg(?:e)?ments?|"
    r"ethics(?:\s+statement)?|broader\s+impact|impact\s+statement|"
    r"reproducibility(?:\s+statement)?|checklist|author\s+contributions?|"
    r"参考文献|致谢)\b",
    re.I,
)
_APPENDIX_SECTION_RE = re.compile(r"^(?:[A-Z]\.?\s+|appendix\b|supplementary\b|附录)", re.I)


def _replace_math_tags_with_latex(soup_node: Any) -> None:
    """将 LaTeXML / ar5iv HTML 里的 <math> 节点替换为干净的 LaTeX 表达，避免 MathML 乱码。"""
    for math_tag in list(soup_node.find_all("math")):
        latex = (math_tag.get("alttext") or "").strip()
        if not latex:
            ann = math_tag.find("annotation", attrs={"encoding": "application/x-tex"})
            if ann:
                latex = ann.get_text(" ", strip=True)
        if latex:
            latex = re.sub(r"\s+", " ", latex).strip()
            is_block = (math_tag.get("display") or "").lower() == "block" or bool(
                math_tag.find_parent(class_=re.compile(r"ltx_equation"))
            )
            rep = f" $${latex}$$ " if is_block else f" ${latex}$ "
            math_tag.replace_with(rep)
        else:
            txt = re.sub(r"\s+", " ", math_tag.get_text(" ", strip=True)).strip()
            math_tag.replace_with(f" {txt} " if txt else " ")


_ZERO_WIDTH_RE = re.compile(r"[\u200b\u200c\u200d\u2060\ufeff\u00ad]")
_LATEX_SPACE_CMD_RE = re.compile(r"\\(?:hspace|vspace|hphantom|vphantom|phantom)\*?\{[^}]*\}")
_LATEX_GAP_CMD_RE = re.compile(r"\\(?:qquad|quad|enspace|thinspace|medspace|thickspace)\b")
_GFM_SEP_CELL_RE = re.compile(r"^:?-{2,}:?$")


def sanitize_arxiv_table_cell(raw: str, max_len: int = 120) -> str:
    """净化 arXiv HTML 实验表格单元格，避免竖线碎列与 LaTeX 排版噪点污染 GFM 表格。

    处理顺序：
    1. HTML 实体反转义 + 清除零宽字符/软连字符；
    2. 剥离残留 LaTeX 间距命令（\\hspace{...} / \\vspace{...} / \\phantom{...} / \\quad 等）；
    3. 折叠换行与多余空白；
    4. 安全转义所有未转义竖线 `|` -> `\\|`（保留已转义 `\\|` 不二次破坏成 `\\\\|`）；
    5. 按长度上限安全截断，防止截断后遗留孤立反斜杠转义紧邻的列分隔符。
    """
    text = html_mod.unescape(str(raw or ""))
    text = text.replace("\u00a0", " ")
    text = _ZERO_WIDTH_RE.sub("", text)
    text = _LATEX_SPACE_CMD_RE.sub(" ", text)
    text = _LATEX_GAP_CMD_RE.sub(" ", text)
    text = re.sub(r"\s+", " ", text).strip()
    if not text:
        return ""
    # 仅在竖线前方反斜杠数量为偶数时补转义，既保护 P(y|x)/|w|，又不破坏 $\|w\|_2$
    text = re.sub(
        r"(\\*)(\|)",
        lambda m: (m.group(1) + r"\|") if (len(m.group(1)) % 2 == 0) else (m.group(1) + "|"),
        text,
    )
    if max_len and max_len > 0 and len(text) > max_len:
        text = text[:max_len]
        m_bs = re.search(r"\\+$", text)
        if m_bs and len(m_bs.group(0)) % 2 == 1:
            text = text[:-1]
        text = text.rstrip()
    return text


def _split_gfm_row(line: str) -> list[str]:
    """按 GFM 列分隔符拆分单行，跳过已转义 `\\|` 与行内数学 `$...$` 中的竖线。"""
    s = line.strip()
    if s.startswith("|"):
        s = s[1:]
    if s.endswith("|"):
        # 仅当末尾 `|` 未被反斜杠转义时剥离外边框
        m_bs = re.search(r"\\+$", s[:-1])
        if not (m_bs and len(m_bs.group(0)) % 2 == 1):
            s = s[:-1]

    cells: list[str] = []
    buf: list[str] = []
    in_math = False
    i = 0
    n = len(s)
    while i < n:
        ch = s[i]
        if ch == "\\" and i + 1 < n:
            buf.append(ch)
            buf.append(s[i + 1])
            i += 2
            continue
        if ch == "$":
            in_math = not in_math
            buf.append(ch)
            i += 1
            continue
        if ch == "|" and not in_math:
            cells.append("".join(buf))
            buf = []
            i += 1
            continue
        buf.append(ch)
        i += 1
    cells.append("".join(buf))
    return cells


def _is_gfm_separator_cells(cells: list[str]) -> bool:
    non_empty = [c.strip() for c in cells if c.strip()]
    return bool(non_empty) and all(_GFM_SEP_CELL_RE.fullmatch(c) for c in non_empty)


def normalize_extracted_gfm_table(
    table: str | list[list[str]],
    *,
    max_rows: int = 12,
    max_cols: int = 10,
    max_cell_len: int = 120,
) -> str:
    """将提取出的实验表（原始二维单元格或半规范 GFM 文本）规范化为列数严格对齐的 GFM 表格。"""
    raw_rows: list[list[str]] = []
    if isinstance(table, str):
        for raw_line in table.splitlines():
            line = raw_line.strip()
            if not line or "|" not in line:
                continue
            parsed = _split_gfm_row(line)
            if _is_gfm_separator_cells(parsed):
                continue
            raw_rows.append(parsed)
    else:
        raw_rows = [list(r) for r in table]

    rows: list[list[str]] = []
    for raw_r in raw_rows:
        cells = [sanitize_arxiv_table_cell(c, max_len=max_cell_len) for c in raw_r[:max_cols]]
        if any(c.strip() for c in cells):
            rows.append(cells)
        if len(rows) >= max_rows:
            break

    if len(rows) < 2:
        return ""
    width = max(len(r) for r in rows)
    if width < 2:
        return ""
    norm_rows = [r + [""] * (width - len(r)) for r in rows]
    # 确保表头非全空
    header = [c if c else f"Col{i + 1}" for i, c in enumerate(norm_rows[0])]
    sep = ["---"] * width
    md_lines = [
        "| " + " | ".join(header) + " |",
        "| " + " | ".join(sep) + " |",
    ]
    for r in norm_rows[1:]:
        md_lines.append("| " + " | ".join(r) + " |")
    return "\n".join(md_lines)


def _html_table_to_markdown(table_tag: Any, max_rows: int = 12, max_cols: int = 10) -> str:
    """将 arXiv HTML 中的实验结果 <table> 转为列数严格对齐的标准 Markdown 表格。"""
    if table_tag.find("math") is not None:
        _replace_math_tags_with_latex(table_tag)
    rows: list[list[str]] = []
    for tr in table_tag.find_all("tr"):
        if tr.find_parent("table") is not table_tag:
            continue
        cells: list[str] = []
        for cell in tr.find_all(["th", "td"], recursive=False):
            txt = sanitize_arxiv_table_cell(cell.get_text(" ", strip=True), max_len=120)
            try:
                colspan = max(1, min(4, int(cell.get("colspan") or 1)))
            except (TypeError, ValueError):
                colspan = 1
            cells.append(txt)
            for _ in range(colspan - 1):
                cells.append("")
        if any(c.strip() for c in cells):
            rows.append(cells[:max_cols])
        if len(rows) >= max_rows:
            break

    return normalize_extracted_gfm_table(rows, max_rows=max_rows, max_cols=max_cols, max_cell_len=120)


def _classify_section_bucket(heading: str) -> str:
    low = (heading or "").lower()
    if _SKIP_SECTION_RE.search(heading.strip()):
        return "skip"
    if _APPENDIX_SECTION_RE.search(heading.strip()):
        return "appendix"
    if any(k in low for k in ("ablation", "experiment", "evaluation", "result", "benchmark", "comparison", "empirical", "performance", "efficiency", "实验", "消融", "评测")):
        return "experiment"
    if any(k in low for k in ("method", "approach", "architecture", "framework", "model", "algorithm", "design", "formulation", "mechanism", "overview", "preliminar", "problem", "方法", "架构", "机制")):
        return "method"
    if any(k in low for k in ("limitation", "discussion", "conclusion", "future", "局限", "结论", "讨论")):
        return "conclusion"
    if any(k in low for k in ("introduction", "motivation", "background", "引言", "背景")):
        return "intro"
    return "other"


def extract_paper_evidence_from_html(
    doc: str,
    html_url: str = "",
    max_chars: int = 10000,
) -> dict[str, Any]:
    """从 arXiv HTML / ar5iv 解析高信息密度一手证据包（摘要、分章节正文与 LaTeX 公式、真实实验 Markdown 表格、候选配图与代码链接）。"""
    from bs4 import BeautifulSoup

    # 先提取候选配图与内嵌链接（使用原始 HTML 保留完整属性）
    figs: list[tuple[int, str, str]] = []
    for m in re.finditer(r"(?s)<figure.*?</figure>", doc):
        block = m.group(0)
        src = _FIG_SRC_RE.search(block)
        cap = re.search(r"(?s)<figcaption.*?>(.*?)</figcaption>", block)
        caption = clean_figure_caption(cap.group(1), max_len=180) if cap else ""
        if not src:
            continue
        u = src.group(1)
        if not u or any(x in u.lower() for x in ("logo", "icon", "sprite", "author", "eqn", ".gif")):
            continue
        if u.startswith("//"):
            u = "https:" + u
        elif u.startswith("/"):
            u = "https://arxiv.org" + u
        elif not u.startswith("http") and html_url:
            u = html_url.rsplit("/", 1)[0] + "/" + u
        score = 0
        cl = caption.lower()
        for kw in (
            "architecture", "framework", "pipeline", "overview", "图", "架构", "对比",
            "comparison", "ablation", "curve", "result", "accuracy", "流程",
        ):
            if kw in cl:
                score += 1
        figs.append((score, u, caption))
    figs.sort(key=lambda x: -x[0])

    code_repos = extract_paper_code_repositories(doc, limit=6)
    links = extract_paper_links(doc, limit=6)

    soup = BeautifulSoup(doc, "html.parser")
    for junk in soup.find_all(["script", "style", "nav", "footer", "header", "noscript"]):
        junk.decompose()
    # 删除参考文献块，避免噪音混入正文抽取
    for bib in soup.find_all(class_=re.compile(r"ltx_bibliography|ltx_bibitem", re.I)):
        bib.decompose()

    _replace_math_tags_with_latex(soup)

    # 1) 标题与摘要
    title_el = soup.find("h1", class_=re.compile(r"ltx_title", re.I)) or soup.find("h1") or soup.find("title")
    title = re.sub(r"\s+", " ", title_el.get_text(" ", strip=True)).strip() if title_el else ""

    abstract = ""
    abs_el = soup.find(class_=re.compile(r"ltx_abstract", re.I)) or soup.find(id=re.compile(r"abstract", re.I))
    if abs_el:
        raw_abs = re.sub(r"\s+", " ", abs_el.get_text(" ", strip=True)).strip()
        abstract = re.sub(r"^Abstract[:.\s]*", "", raw_abs, flags=re.I).strip()

    # 2) 真实实验表格提取（排除公式排版表 ltx_equation / ltx_eqn_table）
    tables: list[dict[str, Any]] = []
    seen_tbl_sigs: set[str] = set()
    for tbl in soup.find_all("table"):
        cls = " ".join(tbl.get("class") or []).lower()
        if any(bad in cls for bad in ("ltx_equation", "ltx_eqn", "equation", "formula")):
            continue
        if tbl.find_parent(class_=re.compile(r"ltx_equation|ltx_eqn", re.I)):
            continue
        md_tbl = _html_table_to_markdown(tbl, max_rows=12, max_cols=10)
        if not md_tbl:
            continue
        sig = re.sub(r"\s+", "", md_tbl)[:120]
        if sig in seen_tbl_sigs:
            continue
        seen_tbl_sigs.add(sig)
        cap_txt = ""
        fig_parent = tbl.find_parent(["figure", "div"], class_=re.compile(r"ltx_table|table", re.I)) or tbl.find_parent("figure")
        if fig_parent:
            fc = fig_parent.find("figcaption") or fig_parent.find(class_=re.compile(r"ltx_caption", re.I))
            if fc:
                cap_txt = clean_figure_caption(fc.get_text(" ", strip=True), max_len=160)
        num_hits = len(re.findall(r"\b\d+(?:\.\d+)?%?\b", md_tbl))
        tables.append({"caption": cap_txt, "markdown": md_tbl, "num_hits": num_hits})
    # 含真实实验数值的表格优先
    tables.sort(key=lambda t: (-t["num_hits"], -len(t["markdown"])))

    # 3) 章节结构与一手正文段落（含核心公式）
    secs_outline: list[str] = []
    sections: list[dict[str, Any]] = []

    ltx_secs = soup.find_all("section", class_=re.compile(r"ltx_section|ltx_subsection", re.I))
    if ltx_secs:
        for sec in ltx_secs:
            h_tag = sec.find(["h2", "h3", "h4"], recursive=False)
            if not h_tag:
                continue
            name = re.sub(r"\s+", " ", h_tag.get_text(" ", strip=True)).strip()
            if not name or len(name) > 100:
                continue
            bucket = _classify_section_bucket(name)
            if bucket == "skip":
                continue
            lvl = int(h_tag.name[1]) if h_tag.name[1].isdigit() else 2
            secs_outline.append(f"{'  ' * max(0, lvl - 1)}- {name}")

            # 仅收集归属当前 section 的直属段落与公式（不重复收集子 section 内容）
            paras: list[str] = []
            for child in sec.find_all(["p", "table"], recursive=True):
                if child.find_parent("section") is not sec:
                    continue
                if child.find_parent(["figure", "figcaption"]):
                    continue
                if child.name == "table":
                    c_cls = " ".join(child.get("class") or []).lower()
                    if any(eq in c_cls for eq in ("ltx_equation", "ltx_eqn")):
                        eq_txt = re.sub(r"\s+", " ", child.get_text(" ", strip=True)).strip()
                        if eq_txt and len(eq_txt) >= 6:
                            paras.append(f"公式: {eq_txt[:260]}")
                    continue
                if child.find_parent("table") is not None:
                    continue
                p_txt = re.sub(r"\s+", " ", child.get_text(" ", strip=True)).strip()
                if len(p_txt) >= 35:
                    paras.append(p_txt)
            if paras:
                sections.append({
                    "heading": name,
                    "level": lvl,
                    "bucket": bucket,
                    "paragraphs": paras,
                })
    else:
        # 通用 HTML 回退：按 h2/h3 扫描正文段落
        for level, raw in _SEC_HEAD_RE.findall(doc):
            name = html_mod.unescape(re.sub(r"\s+", " ", re.sub(r"(?s)<[^>]+>", "", raw))).strip()
            if name and len(name) < 80 and not _SKIP_SECTION_RE.search(name):
                secs_outline.append(f"{'  ' * (int(level) - 1)}- {name}")
        cur_heading = "正文核心内容"
        cur_bucket = "method"
        cur_paras: list[str] = []
        for el in soup.find_all(["h2", "h3", "p"]):
            if el.find_parent(["figure", "figcaption", "table"]):
                continue
            if el.name in ("h2", "h3"):
                if cur_paras and cur_bucket != "skip":
                    sections.append({"heading": cur_heading, "level": 2, "bucket": cur_bucket, "paragraphs": cur_paras})
                cur_heading = re.sub(r"\s+", " ", el.get_text(" ", strip=True)).strip()[:100]
                cur_bucket = _classify_section_bucket(cur_heading)
                cur_paras = []
            elif cur_bucket != "skip":
                p_txt = re.sub(r"\s+", " ", el.get_text(" ", strip=True)).strip()
                if len(p_txt) >= 35:
                    cur_paras.append(p_txt)
        if cur_paras and cur_bucket != "skip":
            sections.append({"heading": cur_heading, "level": 2, "bucket": cur_bucket, "paragraphs": cur_paras})

    # 4) 按信息密度预算组装 ~max_chars 精炼一手证据包
    bucket_order = ("method", "experiment", "intro", "conclusion", "other", "appendix")
    bucket_budgets = {
        "method": int(max_chars * 0.34),
        "experiment": int(max_chars * 0.24),
        "intro": int(max_chars * 0.10),
        "conclusion": int(max_chars * 0.10),
        "other": int(max_chars * 0.08),
        "appendix": int(max_chars * 0.03),
    }

    evidence_blocks: list[str] = []
    used_body_chars = 0
    body_cap = int(max_chars * 0.68)
    for bkt in bucket_order:
        b_secs = [s for s in sections if s["bucket"] == bkt]
        if not b_secs or used_body_chars >= body_cap:
            continue
        b_budget = min(bucket_budgets[bkt], body_cap - used_body_chars)
        b_used = 0
        for s in b_secs:
            if b_used >= b_budget:
                break
            chunk_lines = [f"### {s['heading']}"]
            # 优先保留含公式/数值/消融结论的高信息密度段落，其次保留首尾关键段
            scored_p: list[tuple[int, int, str]] = []
            for pi, p in enumerate(s["paragraphs"]):
                sc = 0
                if "$" in p or "公式:" in p:
                    sc += 4
                if re.search(r"\b\d+(?:\.\d+)?%|\b\d+(?:\.\d+)?x\b", p, re.I):
                    sc += 3
                if pi == 0:
                    sc += 2
                if re.search(r"ablation|outperform|limitation|complexity|latency|throughput|memory|accuracy|loss|objective", p, re.I):
                    sc += 2
                scored_p.append((sc, pi, p))
            scored_p.sort(key=lambda x: (-x[0], x[1]))
            chosen_idx = sorted(pi for _, pi, _ in scored_p[:4])
            for pi in chosen_idx:
                p_text = s["paragraphs"][pi][:550]
                if b_used + len(p_text) > b_budget and len(chunk_lines) > 1:
                    break
                chunk_lines.append(p_text)
                b_used += len(p_text)
            if len(chunk_lines) > 1:
                block_txt = "\n".join(chunk_lines)
                evidence_blocks.append(block_txt)
                used_body_chars += len(block_txt)

    # 实验对比表格块（最多 4 张表，预算 ~2400 字）
    table_blocks: list[str] = []
    tbl_budget = int(max_chars * 0.24)
    tbl_used = 0
    for idx_t, tb in enumerate(tables[:4], 1):
        cap_hdr = f"### 表 {idx_t}: {tb['caption']}" if tb["caption"] else f"### 实验表 {idx_t}"
        t_chunk = f"{cap_hdr}\n{tb['markdown']}"
        if tbl_used + len(t_chunk) > tbl_budget and table_blocks:
            break
        table_blocks.append(t_chunk)
        tbl_used += len(t_chunk)

    secs_txt = "\n".join(secs_outline[:32]) or "(未识别到章节标题)"
    figs_block = (
        "\n".join(f"- [score={s}] {u}\n  图注: {c}" for s, u, c in figs[:8])
        if figs
        else "（论文 HTML 未识别到可用配图）"
    )
    repo_keys = {u.lower() for u in code_repos}
    extra_links = [u for u in links if u.lower() not in repo_keys]
    repos_block = (
        f"\n\n## 官方开源代码与模型仓库（{len(code_repos)} 条）\n"
        + "\n".join(f"- {u}" for u in code_repos)
    ) if code_repos else ""
    links_block = (
        f"\n\n## 论文内嵌链接（扩展，{len(extra_links)} 条）\n"
        + "\n".join(f"- {u}" for u in extra_links)
    ) if extra_links else ""

    parts: list[str] = [f"# 论文全文 HTML: {html_url or '(inline)'}"]
    if title:
        parts.append(f"标题: {title}")
    if abstract:
        parts.append(f"## 摘要\n{abstract[:1200]}")
    parts.append(f"## 章节结构（{len(secs_outline)} 节）\n{secs_txt}")
    if evidence_blocks:
        parts.append("## 一手正文与核心公式（按章节精炼抽取）\n" + "\n\n".join(evidence_blocks))
    if table_blocks:
        parts.append("## 实验对比表（一手真实表格）\n" + "\n\n".join(table_blocks))
    parts.append(f"## 候选配图（{len(figs)} 张，按信息量排序，取前 8）\n{figs_block}")
    formatted = "\n\n".join(parts) + repos_block + links_block

    return {
        "title": title,
        "abstract": abstract,
        "sections": sections,
        "tables": tables[:4],
        "figures": figs[:8],
        "code_repositories": code_repos,
        "links": links,
        "formatted": formatted[: max_chars + 1500],
    }


def fetch_paper(arxiv_id_or_url: str) -> str:
    """读一篇 arXiv 论文的 HTML 全文版，返回：摘要 + 章节结构 + 一手正文与核心公式 + 真实实验表格 + 候选配图 + 代码链接（约 10,000 字符精炼证据包）。

    优先 arXiv HTML（ar5iv/arxiv html），无 HTML 版时优先抓 arxiv.org/abs 页面（规避 export.arxiv.org 403）。
    """
    aid = arxiv_id_or_url.strip()
    m = re.search(r"(\d{4}\.\d{4,5})(v\d+)?", aid)
    if not m:
        return f"不是有效的 arXiv ID/URL: {arxiv_id_or_url}"
    base = m.group(1)

    html_url = f"https://arxiv.org/html/{base}"
    try:
        r = _get(html_url)
        if r.status_code == 200 and len(r.text) > 12000:
            doc = r.text
        else:
            # 尝试 ar5iv
            r5 = _get(f"https://ar5iv.labs.arxiv.org/html/{base}")
            if r5.status_code == 200 and len(r5.text) > 12000:
                doc = r5.text
                html_url = f"https://ar5iv.labs.arxiv.org/html/{base}"
            else:
                # 无 HTML 版：优先抓 https://arxiv.org/abs/{base}（规避 export.arxiv.org/api 403）
                ab = _get(f"https://arxiv.org/abs/{base}")
                if ab.status_code == 200 and ab.text:
                    t_m = re.search(r'<h1 class="title[^"]*"><span[^>]*>Title:</span>(.*?)</h1>', ab.text, re.S | re.I)
                    s_m = re.search(r'<blockquote class="abstract[^"]*">(.*?)</blockquote>', ab.text, re.S | re.I)
                    t = html_mod.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", t_m.group(1)))).strip() if t_m else base
                    s = html_mod.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", s_m.group(1)))).replace("Abstract:", "").strip() if s_m else ""
                    if s:
                        code_repos = extract_paper_code_repositories(ab.text, limit=4)
                        links = extract_paper_links(ab.text, limit=4)
                        r_txt = ("\n官方代码/模型仓库: " + ", ".join(code_repos)) if code_repos else ""
                        l_txt = ("\n内嵌链接: " + ", ".join(links)) if links else ""
                        return f"[无HTML版，仅摘要] {t}\n{s[:1600]}{r_txt}{l_txt}"
                # 兜底 export API
                ab2 = _get(f"https://export.arxiv.org/api/query?id_list={base}")
                title = re.search(r"(?s)<entry>.*?<title>(.*?)</title>", ab2.text)
                summ = re.search(r"(?s)<entry>.*?<summary>(.*?)</summary>", ab2.text)
                t = re.sub(r"\s+", " ", title.group(1)).strip() if title else base
                s = re.sub(r"\s+", " ", summ.group(1)).strip() if summ else ""
                return f"[无HTML版，仅摘要] {t}\n{s[:1600]}"
    except Exception as exc:
        return f"论文抓取失败: {exc}"

    evidence = extract_paper_evidence_from_html(doc, html_url=html_url, max_chars=10000)
    return str(evidence["formatted"])


# ---------------------------------------------------------------------------
# 图床上传（deploy key，无 token）
# ---------------------------------------------------------------------------

_IMG_OK_RE = re.compile(r"^(?:/figures/|https://raw\.githubusercontent\.com/qianxi-00/My_image/)", re.I)


def _maybe_compress_webp(raw: bytes, ext: str) -> tuple[bytes, str]:
    """对大体积 PNG/JPG 原图（>80KB）尝试无损感知压缩为 WebP；未装 Pillow 或未变小时原样返回。"""
    if ext not in (".png", ".jpg") or len(raw) < 80_000:
        return raw, ext
    try:
        from io import BytesIO
        from PIL import Image  # type: ignore[import-not-found]

        with Image.open(BytesIO(raw)) as im:
            if im.mode not in ("RGB", "RGBA"):
                im = im.convert("RGBA" if "A" in im.getbands() else "RGB")
            buf = BytesIO()
            im.save(buf, format="WEBP", quality=84, method=4)
            webp_bytes = buf.getvalue()
            if webp_bytes and len(webp_bytes) < len(raw) * 0.9:
                return webp_bytes, ".webp"
    except Exception:
        pass
    return raw, ext


def stage_figures(slug: str, figures_json: str) -> str:
    """把规划层选定的论文图下载到共享卷并产出待推清单（容器侧可做，无 git 依赖）。

    figures_json: JSON 数组，每项 {"url": 图直链, "name": 文件名, "caption": 图注}
    返回 JSON 字符串：{"staged":[{rel,url,raw_url,backup_url,caption}], "failed":[...]}，
    其中 url/raw_url 默认走站点同域 /figures/{YYYY-MM}/{slug}/{file}（本地落盘即刻可用，
    由宿主 Nginx 直出并经 CF CDN 缓存），同时保留 rel/host_path/backup_url 供
    push_figures_watch.sh 异步推送至 My_image 作为冷备。
    """
    try:
        items = json.loads(figures_json)
        if not isinstance(items, list):
            return json.dumps({"staged": [], "failed": ["figures_json 不是数组"]}, ensure_ascii=False)
    except Exception as exc:
        return json.dumps({"staged": [], "failed": [f"JSON 解析失败: {exc}"]}, ensure_ascii=False)

    staged, failed = [], []
    for it in items[:6]:  # 单篇最多 6 张，多了页面太碎
        url = str(it.get("url") or "")
        if not url:
            failed.append("(空 url)")
            continue
        try:
            r = _get(url)
            if r.status_code != 200 or len(r.content) < 2000:
                failed.append(f"{url} HTTP {r.status_code} {len(r.content)}B")
                continue
            ctype = r.headers.get("content-type", "")
            ext = ".jpg" if "jpeg" in ctype or "jpg" in ctype else (".svg" if "svg" in ctype else ".png")
            data_bytes, ext = _maybe_compress_webp(r.content, ext)
            name = re.sub(r"[^a-zA-Z0-9_-]+", "-", str(it.get("name") or Path(url.split("?")[0]).stem)).strip("-")[:48] or "fig"
            rel = f"{_IMAGE_PREFIX}/{_today_bj():%Y-%m}/{slug}/{name}{ext}"
            # 下载到共享卷（宿主 /data/blog/data/pipeline/figures/…），宿主 Nginx 与推图脚本共用
            dst = _FIGURE_STAGE / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.write_bytes(data_bytes)
            primary_url = build_figure_url(rel)
            backup_url = f"https://raw.githubusercontent.com/qianxi-00/My_image/{_IMAGE_BRANCH}/{rel}"
            staged.append({
                "rel": rel,
                "host_path": str(dst),
                "url": primary_url,
                "raw_url": primary_url,
                "backup_url": backup_url,
                "caption": clean_figure_caption(str(it.get("caption") or ""), max_len=160),
                "bytes": len(data_bytes),
            })
        except Exception as exc:
            failed.append(f"{url} {type(exc).__name__}: {exc}")
    return json.dumps({"staged": staged, "failed": failed}, ensure_ascii=False)


def push_figures(manifest_json: str) -> str:
    """宿主侧用：把已 staged 的图推上 My_image（git 在宿主，容器内不可用）。

    manifest_json: stage_figures 返回的 JSON。
    返回每张图的 {"rel": raw_url 或 错误} 映射。
    """
    import subprocess

    try:
        data = json.loads(manifest_json)
    except Exception as exc:
        return json.dumps({"ok": False, "error": f"manifest 解析失败: {exc}"}, ensure_ascii=False)
    staged = data.get("staged") or []
    if not staged:
        return json.dumps({"ok": True, "results": [], "note": "无待推图片"})

    work = Path("/tmp/img_push_batch")
    subprocess.run(["rm", "-rf", str(work)], check=False)
    work.mkdir(parents=True, exist_ok=True)
    env = {"GIT_SSH_COMMAND": f"ssh -i {_IMAGE_KEY} -o IdentitiesOnly=yes -o BatchMode=yes",
           "PATH": "/usr/bin:/bin:/usr/local/bin"}
    try:
        for c in (["git", "init", "-q"],
                  ["git", "remote", "add", "origin", _IMAGE_REPO],
                  ["git", "-c", "protocol.version=2", "fetch", "-q", "--depth=1", "origin", _IMAGE_BRANCH],
                  ["git", "reset", "-q", "--hard", f"origin/{_IMAGE_BRANCH}"]):
            subprocess.run(c, cwd=work, check=True, env=env, capture_output=True)
        added = 0
        for item in staged:
            # manifest 是容器写的，host_path 是容器路径（/data/pipeline/…）；
            # 宿主上共享卷挂在 /data/blog/data → 容器 /data，直接用会 is_file()=False
            # 全部静默跳过。这里做一次挂载前缀映射（容器 /data/X → 宿主 /data/blog/data/X）。
            raw = str(item.get("host_path") or "")
            src = Path(raw)
            if not src.is_file() and raw.startswith("/data/"):
                src = Path("/data/blog/data") / raw[len("/data/"):]
            rel = str(item.get("rel") or "")
            if not src.is_file() or not rel:
                continue
            dst = work / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.write_bytes(src.read_bytes())
            subprocess.run(["git", "add", rel], cwd=work, check=True, env=env, capture_output=True)
            added += 1
        if not added:
            return json.dumps({"ok": False, "error": "没有可推的文件（host_path 不存在？）"}, ensure_ascii=False)
        subprocess.run(["git", "config", "user.email", "pipeline@blog.local"], cwd=work, check=True, env=env)
        subprocess.run(["git", "config", "user.name", "hotspot-pipeline"], cwd=work, check=True, env=env)

        # 幂等性（二十四期实测 bug）：同一批图重推时，若上一次已 commit 成功
        # 但 push 失败，这一次 `git add` 后工作区没有变化，`git commit` 会以
        # 非零退出（"nothing to commit"）——原实现 check=True 直接把它当失败，
        # 图片永远推不上去。改成：先问 git 有没有暂存差异，没有就跳过 commit
        # 直接 push（此时要推的正是上一次那个 commit）。
        diff = subprocess.run(["git", "diff", "--cached", "--quiet"], cwd=work, env=env, capture_output=True)
        committed = diff.returncode != 0
        if committed:
            c = subprocess.run(["git", "commit", "-qm", f"img: {added} figure(s) for pipeline"],
                               cwd=work, env=env, capture_output=True, text=True)
            if c.returncode != 0:
                return json.dumps({"ok": False, "error": f"commit 失败: {(c.stderr or c.stdout)[-200:]}"},
                                  ensure_ascii=False)
        p = subprocess.run(["git", "push", "origin", f"HEAD:{_IMAGE_BRANCH}"], cwd=work,
                           env=env, capture_output=True, text=True)
        ok = p.returncode == 0
        return json.dumps({
            "ok": ok,
            "pushed": added,
            "note": "" if committed else "工作区无变化（上一次已提交，本次只补 push）",
            "error": (p.stderr or "")[-300:] if not ok else "",
        }, ensure_ascii=False)
    except Exception as exc:
        return json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False)
    finally:
        subprocess.run(["rm", "-rf", str(work)], check=False)


# ---------------------------------------------------------------------------
# 汇总成 LLM 可用的工具集
# ---------------------------------------------------------------------------

HARNESS_TOOLS = [search_papers, fetch_paper]