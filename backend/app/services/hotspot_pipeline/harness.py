"""二十三期 harness：LangGraph 主图——规划 → 章节并发 → 汇总 → 回检 → 入队/发布。

与老流水线的区别（千禧要求"做成真正的 agent harness 形式"）：
- 老：选题 → 一次性检索 → 一口气写整篇 → 闸 → 审稿（首稿常年 4000-5000 字，
  被字数闸打回 3 次才勉强够）
- 新：**规划层**（目标/todolist/章节大纲/配图计划）→ **执行层**（每章一个 agent
  并发写，各有词数预算与自检）→ **汇总层**（拼成整篇 + 插论文原图）→
  **回检层**（复用二十二期字数/标题/mermaid 闸）→ 入队/发布

保留二十一期 loop 闭环（超轮回炉一次）与二十二期质量闸，只是把"写作"从
一个巨型节点换成 harness 的三层。图拓扑：

  plan ─► write_sections ─► assemble ─► check ─► review ─► enqueue ─► publish
   ▲         (并发)                          │        │(revise)  │
   └───────── retry（超轮清盘重来）───────────┘        └────────┘
"""

from __future__ import annotations

import asyncio
import datetime as dt
import re
import time as _perf_time
from pathlib import Path
from typing import Any, Literal

import httpx
import yaml
from langchain_core.messages import HumanMessage, SystemMessage

from .graph import (
    _chinese_chars,
    _llm,
    _log,
    _now_bj,
    _parse_frontmatter,
    _route_after_enqueue,
    ainvoke_llm_guarded,
    async_session_maker,
    check_mermaid,
    enqueue,
    failed,
    polish_queue,
    publish,
    research,
    retry,
    review,
    _route_after_mermaid,
    _route_after_review,
    recent_titles_for_dedupe,
    resolve_rework_model,
    used_arxiv_ids_for_dedupe,
    RUN_CTX,
)
from .planner import plan_article, validate_plan
from .prompts import KNOWLEDGE_TRACKS, POLISH_MAX_TOKENS, POLISH_SYSTEM_PROMPT
from .tools import search_aihot
from .writer import (
    MAX_BODY_CHARS_SOFT,
    assemble,
    build_evidence_pack,
    count_real_code_blocks,
    detect_reference_issues,
    detect_slop_issues,
    detect_title_issues,
    detect_truncation_issues,
    is_authentic_svg_spec,
    is_valid_reference_url,
    patch_sections,
    postprocess_draft,
    resolve_length_budget,
    strip_thinking_blocks,
    select_surgical_targets,
    write_sections,
)
from .lock_and_queue import (
    DEFAULT_LOCK_PATH,
    LOCK_STALE_SECONDS,
    escape_reference_title_brackets,
    format_artifact_contract_telemetry,
    inspect_pipeline_lock,
    is_strict_reference_url,
    release_pipeline_lock,
    sanitize_reference_entries,
    sanitize_reference_markdown,
    sanitize_reference_url_strict,
    try_acquire_pipeline_lock,
    validate_published_artifact_contract,
)
from .paper_tools import extract_paper_links, fetch_paper, search_papers


async def plan_node(state: dict) -> dict:
    """规划层节点：定目标/todolist/章节/配图，支持前沿 bulk 与一期教学 curriculum。"""
    mode = state.get("mode", "hot")
    track_slot = state.get("track_slot", "")
    track_name = KNOWLEDGE_TRACKS.get(track_slot, "")
    if mode == "bulk" or (mode == "curriculum" and bool(RUN_CTX.get("bulk_topic"))):
        # 高产前沿与一期系统教学：选题由 hotspot_topic_bank 预先给定，直接走 v2 蓝图规划
        from .bulk import plan_from_paper
        _recent = RUN_CTX.get("recent_titles") or _PLAN_CTX.get("recent_titles") or ""
        plan = await plan_from_paper(RUN_CTX.get("bulk_topic") or {}, _recent)
        # 确保 bulk / curriculum 同样经过标题长度(<=28)与 slug 兜底，避免标题超限在结构闸反复空转
        plan = _coerce_plan(plan, [])
        tag_label = "curriculum" if plan.get("_curriculum") else "bulk"
        return {
            "plan": plan,
            "topic": str(plan.get("goal") or "")[:200],
            "direction": str(plan.get("summary") or "")[:200],
            "topic_tag": plan.get("topic_tag") or "技术",
            "primary_category": plan.get("primary_category") or "其他",
            "structure_round": 0,
            "log": [f"[{tag_label}] 计划就绪({plan.get('blueprint', '-')}): {plan.get('title')}"],
        }

    if mode == "hot":
        hint = (await search_aihot.ainvoke({"category": "paper"}))[:1500]
    else:
        hist = _PLAN_CTX.get("lesson_history") or "（无）"
        hint = f"知识线: {track_name}。已讲过: {hist[:600]}"

    used_ids = _PLAN_CTX.get("used_arxiv_ids") or set()
    plan = await plan_article(
        topic_hint=hint,
        mode=mode,
        track_name=track_name,
        recent_titles=_PLAN_CTX.get("recent_titles", ""),
        lesson_history=_PLAN_CTX.get("lesson_history", ""),
        used_arxiv_ids=used_ids,
    )
    errs = validate_plan(plan, used_ids)
    if errs:
        _log(f"规划层校验不通过: {errs[:3]}")
        if any("撞题" in e for e in errs):
            _log("检测到锚点论文撞题——重新选题（换论文）")
            plan = await plan_article(
                topic_hint=hint + "\n\n【注意】上次选的锚点论文近 5 天已写过，必须换一篇完全不同的论文。",
                mode=mode,
                track_name=track_name,
                recent_titles=_PLAN_CTX.get("recent_titles", ""),
                lesson_history=_PLAN_CTX.get("lesson_history", ""),
                used_arxiv_ids=used_ids,
            )
            errs = validate_plan(plan, used_ids)
        if errs:
            plan = await _repair_plan(plan, errs)
            remaining = validate_plan(plan, used_ids)
            if remaining:
                _log(f"修复后仍有问题（交由后续闸/审稿）: {remaining[:3]}")
    from .planner import trim_figures as _trim_figures
    plan = _trim_figures(plan)
    from .planner import normalize_structure as _normalize_structure
    plan = _normalize_structure(plan)
    from .planner import ensure_table_quota as _ensure_table_quota
    plan = _ensure_table_quota(plan)
    return {
        "plan": plan,
        "topic": plan.get("goal", "")[:200],
        "direction": plan.get("summary", "")[:200],
        "topic_tag": plan.get("topic_tag", "技术"),
        "primary_category": plan.get("primary_category", "其他"),
        "structure_round": 0,
        "log": [f"规划完成: {plan.get('title', '?')[:40]}（{len(plan.get('sections') or [])} 节）"],
    }


async def _repair_plan(plan: dict, errs: list[str]) -> dict:
    """把校验问题回灌给 LLM 修一次规划；修不动就用程序兜底裁剪。"""
    try:
        resp = await ainvoke_llm_guarded(
            _llm(temperature=0),
            [
                SystemMessage(
                    content=(
                        "你是技术主编。修下面这份写作计划里被程序校验挑出的问题，"
                        "只输出修好的完整 JSON 计划，不要输出任何论文原文或解释。"
                    )
                ),
                HumanMessage(
                    content=f"问题清单:\n- " + "\n- ".join(errs)
                    + f"\n\n原计划（只含 JSON 字段）:\n{yaml.safe_dump(_plan_without_material(plan), allow_unicode=True)[:4000]}"
                ),
            ],
            attempts=2,
            label="repair_plan",
        )
        text = resp.content if isinstance(resp.content, str) else str(resp.content)
        from .graph import _extract_json

        fixed = _extract_json(text)  # 带中文引号修复的健壮解析
        fixed["_paper_material"] = plan.get("_paper_material", "")
        merged = dict(plan)
        merged.update({k: v for k, v in fixed.items() if v not in (None, "", [], {})})
        return _coerce_plan(merged, errs)
    except Exception as exc:
        _log(f"规划修复失败，程序兜底裁剪: {exc}")
        return _coerce_plan(plan, errs)


def _plan_without_material(plan: dict) -> dict:
    """去掉论文材料（几万字符，会把 LLM 带偏成"复述论文"）。"""
    return {k: v for k, v in plan.items() if k != "_paper_material"}


def _coerce_plan(plan: dict, errs: list[str]) -> dict:
    """程序化把计划掰回合规形状（LLM 修不动时的兜底）。

    可程序判定的违规直接改：标题截到 32 字、**缺标题时从 goal/首节兜一个**、
    章节合并到 ≤8、slug 兜底。不可程序判定的（内容质量）保持原样，交后续闸。
    """
    out = dict(plan)
    fixed: list[str] = []

    title = str(out.get("title") or "").strip()
    if not title:
        # 缺标题（实测 10-15 09:20：修复轮返回残缺 JSON，title 丢了，
        # 一路到结构闸变成"标题 0 字"反复回修）。从 goal 或首节标题兜一个，
        # 保证不空；措辞不理想交审稿，总好过整轮空转。
        seed = str(out.get("goal") or "").strip()
        if not seed:
            secs0 = out.get("sections") or []
            seed = str((secs0[0] or {}).get("heading") or "") if secs0 else ""
        seed = re.sub(r"\s+", " ", seed).strip("。.：: ")
        title = seed.split("：")[0].split(":")[0].strip()[:28] or "技术深度解读"
        out["title"] = title
        fixed.append(f"标题缺失，从 goal/首节兜底为 {title!r}")
    elif len(title) > 28:
        # 截到第一个冒号前（"主标题：副标题"式双段结构正是被截的对象）
        head = title.split("：")[0].split(":")[0].strip()
        out["title"] = head if head and len(head) <= 28 else title[:28]
        fixed.append(f"标题截到 {len(out['title'])} 字")

    secs = out.get("sections") or []
    if isinstance(secs, list) and len(secs) > 8:
        # 超出部分并进最后一节，保持阅读顺序且不丢内容
        extra = secs[8:]
        keep = secs[:7]
        tail = dict(keep[-1])
        merged_pts = list(tail.get("key_points") or [])
        for e in extra:
            merged_pts += list(e.get("key_points") or [])
            tail["target_chars"] = int(tail.get("target_chars") or 0) + int(e.get("target_chars") or 0)
        tail["key_points"] = merged_pts[:8]
        keep.append(tail)
        out["sections"] = keep
        fixed.append(f"章节 {len(secs)} → {len(keep)}（尾部并入末节）")

    if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", str(out.get("slug") or "")):
        base = re.sub(r"[^a-z0-9]+", "-", str(out.get("title") or "post").lower()).strip("-")[:40] or "post"
        out["slug"] = base or "post"
        fixed.append("slug 兜底")

    out["_paper_material"] = plan.get("_paper_material", "")
    if fixed:
        _log("程序兜底: " + "；".join(fixed))
    return out


_PREFETCH_UA = "qianxi-blog-hotspot-pipeline/1.0"


def _extract_readme_facts(readme_text: str, limit: int = 4) -> list[str]:
    """从 README Markdown 中提取有信息量的非装饰事实句。"""
    facts: list[str] = []
    for raw_ln in (readme_text or "").splitlines():
        ln = re.sub(r"!\[[^\]]*\]\([^)]+\)", "", raw_ln).strip()
        ln = re.sub(r"<[^>]+>", " ", ln)
        ln = re.sub(r"\s+", " ", ln).strip(" #-*|>`")
        if len(ln) < 28 or ln.startswith(("http://", "https://", "```", "pip install", "git clone")):
            continue
        facts.append(ln[:260])
        if len(facts) >= limit:
            break
    return facts


async def prefetch_paper_sources(plan: dict) -> list[dict]:
    """确定性并行预抓取（<3s）：在 LLM 工具循环前并行抓取论文关联的 GitHub/HF 一手页面。

    优先抓论文 HTML/摘要中直接出现的 GitHub 仓库（repo metadata + raw README）与
    HuggingFace 论文/模型页；若论文未内嵌足够 GitHub 链接，则在同一批 gather 中并行
    发 1 次 GitHub 仓库检索补位。所有网络调用均有紧超时与总超时保护，绝不阻塞主流程。
    """
    t0 = _perf_time.monotonic()
    material = str(plan.get("_paper_material") or "")
    bulk_topic = RUN_CTX.get("bulk_topic") or {}
    aid = str(
        plan.get("_paper_arxiv_id")
        or (plan.get("anchor_paper") or {}).get("arxiv_id")
        or bulk_topic.get("external_id")
        or ""
    ).strip()
    paper_title = str(bulk_topic.get("title") or plan.get("title") or "").strip()
    abstract = str(bulk_topic.get("abstract") or "").strip()

    embedded = extract_paper_links(material + "\n" + abstract, limit=6)
    gh_repos: list[tuple[str, str]] = []
    hf_urls: list[str] = []
    for u in embedded:
        m_gh = re.match(r"https?://github\.com/([^/]+)/([^/]+)$", u, re.I)
        if m_gh and len(gh_repos) < 3:
            gh_repos.append((m_gh.group(1), m_gh.group(2)))
        elif "huggingface.co/" in u.lower() and len(hf_urls) < 2:
            hf_urls.append(u)

    sources: list[dict] = []
    seen_urls: set[str] = set()

    def _add(item: dict | None) -> None:
        if not item:
            return
        u = str(item.get("url") or "").strip()
        if not u or u.lower() in seen_urls:
            return
        seen_urls.add(u.lower())
        sources.append(item)

    timeout = httpx.Timeout(6.0, connect=3.0)
    headers = {"User-Agent": _PREFETCH_UA}
    import os as _os

    _gh_token = (_os.environ.get("GITHUB_TOKEN") or _os.environ.get("GH_TOKEN") or "").strip()
    _gh_api_headers = {"Accept": "application/vnd.github+json"}
    if _gh_token:
        _gh_api_headers["Authorization"] = f"Bearer {_gh_token}"

    async with httpx.AsyncClient(timeout=timeout, follow_redirects=True, headers=headers) as client:
        async def _fetch_github_repo(owner: str, repo: str) -> dict | None:
            api_url = f"https://api.github.com/repos/{owner}/{repo}"
            readme_url = f"https://raw.githubusercontent.com/{owner}/{repo}/HEAD/README.md"
            meta_res, rm_res = await asyncio.gather(
                client.get(api_url, headers=_gh_api_headers),
                client.get(readme_url),
                return_exceptions=True,
            )
            facts: list[str] = []
            canonical = f"https://github.com/{owner}/{repo}"
            if isinstance(meta_res, httpx.Response) and meta_res.status_code == 200:
                try:
                    j = meta_res.json()
                    stars = j.get("stargazers_count")
                    lang = j.get("language") or ""
                    pushed = str(j.get("pushed_at") or "")[:10]
                    desc = str(j.get("description") or "").strip()
                    if desc:
                        facts.append(f"仓库简介：{desc[:220]}")
                    facts.append(f"GitHub 仓库 {owner}/{repo}：stars={stars}，主语言={lang or '未知'}，最近更新={pushed or '未知'}")
                except Exception:
                    pass
            if isinstance(rm_res, httpx.Response) and rm_res.status_code == 200 and rm_res.text:
                facts.extend(_extract_readme_facts(rm_res.text[:6000], limit=3))
            if not facts:
                return None
            return {
                "name": f"GitHub {owner}/{repo}",
                "url": canonical,
                "kind": "official",
                "facts": facts[:5],
            }

        async def _fetch_hf_paper(arxiv_id: str) -> dict | None:
            if not re.fullmatch(r"\d{4}\.\d{4,5}", arxiv_id):
                return None
            try:
                r = await client.get(f"https://huggingface.co/api/papers/{arxiv_id}")
                if r.status_code != 200:
                    return None
                j = r.json() or {}
                facts: list[str] = []
                upvotes = j.get("upvotes")
                if upvotes is not None:
                    facts.append(f"HuggingFace Papers 社区热度：upvotes={upvotes}")
                ai_sum = str(j.get("ai_summary") or "").strip()
                if ai_sum:
                    facts.append(f"HF 论文要点：{ai_sum[:260]}")
                gh = str(j.get("githubRepo") or "").strip()
                if gh:
                    facts.append(f"关联官方代码库：{gh}")
                summ = str(j.get("summary") or "").strip()
                if summ and len(facts) < 3:
                    facts.append(summ[:260])
                if not facts:
                    return None
                return {
                    "name": f"HuggingFace Papers {arxiv_id}",
                    "url": f"https://huggingface.co/papers/{arxiv_id}",
                    "kind": "community",
                    "facts": facts[:4],
                }
            except Exception:
                return None

        async def _fetch_hf_url(url: str) -> dict | None:
            try:
                r = await client.get(url)
                if r.status_code != 200 or not r.text:
                    return None
                clean = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", r.text)
                clean = re.sub(r"(?s)<[^>]+>", " ", clean)
                clean = re.sub(r"\s+", " ", clean).strip()
                if len(clean) < 80:
                    return None
                slug_name = url.split("huggingface.co/", 1)[-1].strip("/")
                return {
                    "name": f"HuggingFace {slug_name[:60]}",
                    "url": url,
                    "kind": "official",
                    "facts": [clean[:280]],
                }
            except Exception:
                return None

        async def _search_github_related(query_text: str) -> list[dict]:
            q = re.sub(r"[^A-Za-z0-9\s\-]", " ", query_text)
            q = " ".join(q.split()[:6]).strip()
            if len(q) < 4:
                return []
            try:
                r = await client.get(
                    "https://api.github.com/search/repositories",
                    params={"q": q, "sort": "stars", "order": "desc", "per_page": 4},
                    headers={"Accept": "application/vnd.github+json"},
                )
                if r.status_code != 200:
                    return []
                out_list: list[dict] = []
                for it in (r.json().get("items") or [])[:3]:
                    full = str(it.get("full_name") or "").strip()
                    if not full:
                        continue
                    desc = str(it.get("description") or "").strip()
                    stars = it.get("stargazers_count", 0)
                    pushed = str(it.get("pushed_at") or "")[:10]
                    out_list.append({
                        "name": f"GitHub {full}",
                        "url": f"https://github.com/{full}",
                        "kind": "community",
                        "facts": [
                            f"GitHub 相关仓库 {full}：stars={stars}，最近更新={pushed}",
                            *( [f"简介：{desc[:220]}"] if desc else [] ),
                        ],
                    })
                return out_list
            except Exception:
                return []

        tasks: list[Any] = []
        for owner, repo in gh_repos:
            tasks.append(_fetch_github_repo(owner, repo))
        if aid:
            tasks.append(_fetch_hf_paper(aid))
        for hu in hf_urls:
            if aid and hu.rstrip("/").endswith(f"/papers/{aid}"):
                continue
            tasks.append(_fetch_hf_url(hu))
        if len(gh_repos) < 2 and paper_title:
            tasks.append(_search_github_related(paper_title))

        if tasks:
            try:
                results = await asyncio.wait_for(asyncio.gather(*tasks, return_exceptions=True), timeout=8.0)
            except asyncio.TimeoutError:
                results = []
            for res in results:
                if isinstance(res, dict):
                    _add(res)
                elif isinstance(res, list):
                    for sub in res:
                        if isinstance(sub, dict):
                            _add(sub)

    elapsed_ms = int((_perf_time.monotonic() - t0) * 1000)
    if sources:
        _log(f"并行预抓取完成：{len(sources)} 份一手来源（{elapsed_ms}ms，内嵌链接 {len(embedded)} 条）")
    return sources


async def _prefetch_related_blog_refs(plan: dict) -> None:
    """用站内检索工具为当前主题补充 2-4 篇关联历史好文，注入 plan['related_refs'] 与 plan['related_ids']。"""
    existing_refs = list(plan.get("related_refs") or [])
    existing_ids = list(plan.get("related_ids") or [])
    if len(existing_refs) >= 3:
        return
    try:
        from .tools import find_related_blog_posts
    except Exception:
        return

    query_parts = [
        str(plan.get("title") or ""),
        str(plan.get("topic_tag") or ""),
        " ".join(str(q) for q in (plan.get("_search_queries") or [])[:2]),
    ]
    query = " ".join(p.strip() for p in query_parts if p and p.strip())[:160]
    if not query:
        return

    try:
        posts = await find_related_blog_posts(query, limit=6)
    except Exception as exc:  # noqa: BLE001
        _log(f"站内关联检索失败（忽略）: {str(exc)[:80]}")
        return

    seen_paths = {str(r.get("url") or r.get("path") or "") for r in existing_refs if isinstance(r, dict)}
    target_id = RUN_CTX.get("target_hotspot_id")
    for post in posts or []:
        if not isinstance(post, dict):
            continue
        url = str(post.get("url") or post.get("path") or "").strip()
        title = str(post.get("title") or "").strip()
        if not url or not title or url in seen_paths:
            continue
        if target_id and url == f"/hotspots/{target_id}":
            continue
        seen_paths.add(url)
        existing_refs.append({"id": post.get("id"), "title": title, "url": url})
        if url.startswith("/hotspots/"):
            try:
                hid = int(post.get("id") or url.rsplit("/", 1)[-1])
                if hid > 0 and hid not in existing_ids and (not target_id or hid != int(target_id)):
                    existing_ids.append(hid)
            except (TypeError, ValueError):
                pass
        if len(existing_refs) >= 5:
            break

    if existing_refs:
        plan["related_refs"] = existing_refs[:6]
    if existing_ids:
        plan["related_ids"] = existing_ids[:8]


async def _gather_research(plan: dict) -> list[dict]:
    """多方自主调研（v2）：前沿与教学课均不再跳过 agentic research！

    1. 先并行预抓取论文内嵌 GitHub/HF 来源 + 站内历史关联好文；
    2. 再运行受控的 LLM 调研工具循环（`max_research_calls = 6..8`），调用
       `web_search` / `search_blog_history` / `fetch_url` / `search_github` 补齐跨源基准、
       开源工程实现细节与站内延伸阅读。
    """
    prefetched: list[dict] = []
    is_curriculum = bool(plan.get("_curriculum"))
    try:
        if is_curriculum:
            await _prefetch_related_blog_refs(plan)
        else:
            prefetched_res, _ = await asyncio.gather(
                prefetch_paper_sources(plan),
                _prefetch_related_blog_refs(plan),
                return_exceptions=True,
            )
            if isinstance(prefetched_res, list):
                prefetched = prefetched_res
    except Exception as exc:  # noqa: BLE001
        _log(f"并行预抓取异常（继续自主调研）: {exc}")

    is_v2 = bool(
        plan.get("_bulk")
        or is_curriculum
        or RUN_CTX.get("profile") in ("bulk", "curriculum", "polish")
    )
    queries = plan.get("_search_queries") or []
    hints_lines: list[str] = []
    if queries:
        hints_lines.append("课程/技术检索词：" + " | ".join(str(q) for q in queries[:5]))
    if plan.get("blueprint"):
        hints_lines.append(f"叙事蓝图：{plan.get('blueprint')}（重点查可验证数值、开源实现与社区实测对比）")
    if plan.get("series_title"):
        hints_lines.append(f"所属教学路径：{plan.get('series_title')} 第 {plan.get('lesson_order') or 1} 讲")

    try:
        research_state: dict[str, Any] = {
            "topic": str(plan.get("title") or ""),
            "direction": str(plan.get("goal") or ""),
            "prefetched_sources": prefetched,
            "research_hints": "\n".join(hints_lines),
        }
        if is_v2:
            # 永不跳过 research：教学课给 8 次预算，前沿预抓取充足给 6 次、否则给 8 次
            research_state["max_research_calls"] = 8 if (is_curriculum or len(prefetched) < 3) else 6
        out = await research(research_state)  # type: ignore[arg-type]
        gathered = [s for s in (out.get("sources") or []) if isinstance(s, dict) and s.get("url")]
        # 把调研中发现的站内 /hotspots/{id} 也并入 related_ids
        rel_ids = list(plan.get("related_ids") or [])
        for s in gathered:
            m = re.search(r"/hotspots/(\d+)\b", str(s.get("url") or ""))
            if m:
                hid = int(m.group(1))
                if hid > 0 and hid not in rel_ids:
                    rel_ids.append(hid)
        if rel_ids:
            plan["related_ids"] = rel_ids[:8]
        return gathered
    except Exception as exc:  # noqa: BLE001
        _log(f"多方调研失败（不影响写作）: {exc}")
        return prefetched


def _research_materials(sources: list[dict]) -> str:
    """把调研到的一手资料压成写作材料块（只要事实要点，不塞整页正文）。"""
    lines: list[str] = []
    for s in sources[:14]:
        url = str(s.get("url") or "").strip()
        if not url:
            continue
        lines.append(f"- {s.get('name') or url} <{url}>")
        for fact in (s.get("facts") or [])[:5]:
            fact = str(fact).strip()
            if fact:
                lines.append(f"  · {fact[:320]}")
    return "\n".join(lines)


async def write_sections_node(state: dict) -> dict:
    """执行层节点：两波协同并发写所有章节（每章一个 agent，信号量限流）。"""
    plan = dict(state.get("plan") or {})
    materials = plan.get("_paper_material", "")

    if not plan.get("_research_done"):
        plan["_research_sources"] = await _gather_research(plan)
        plan["_research_materials"] = _research_materials(plan["_research_sources"])
        plan["_evidence_pack"] = build_evidence_pack(
            plan,
            materials,
            plan.get("_research_sources") or [],
        )
        plan["_research_done"] = True
        if plan["_research_sources"]:
            _log(f"多方调研: {len(plan['_research_sources'])} 份资料")

    prev_results = list(state.get("section_results") or [])
    mermaid_errors = list(state.get("mermaid_errors") or [])
    review_notes = str(state.get("review_notes") or "")
    section_fixes = list(state.get("review_section_fixes") or [])
    is_bulk = bool(
        plan.get("_bulk")
        or plan.get("_curriculum")
        or plan.get("_polish")
        or RUN_CTX.get("profile") in ("bulk", "curriculum", "polish")
        or state.get("mode") in ("bulk", "curriculum", "polish")
    )

    targets = select_surgical_targets(
        plan=plan,
        prev_results=prev_results,
        review_notes=review_notes,
        section_fixes=section_fixes,
        mermaid_errors=mermaid_errors,
        is_bulk=is_bulk,
        mode=str(state.get("mode") or ""),
    )
    if targets:
        results = await patch_sections(plan, prev_results, targets, materials)
        log_msg = f"章节局部修订完成: 仅重修 {len(targets)}/{len(results)} 节"
    else:
        fixes = "\n".join(f"- {e}" for e in mermaid_errors)[:1500]
        notes = review_notes[:800]
        results = await write_sections(plan, materials, fix_hint=f"{fixes}\n{notes}".strip())
        log_msg = f"章节两波写作完成: {len([r for r in results if r.get('md')])}/{len(results)} 节"
    return {
        "plan": plan,
        "section_results": results,
        "review_section_fixes": [],
        "log": [log_msg],
    }


async def assemble_node(state: dict) -> dict:
    """汇总层节点：拼成整篇 + 注入论文原图与多型确定性 SVG 信息图。"""
    plan = state.get("plan") or {}
    results = state.get("section_results") or []
    topic_date = state.get("topic_date") or dt.date.today().isoformat()
    generated_at = dt.datetime.now().isoformat(timespec="seconds")

    # 先拼正文（不含参考资料），据此判定哪些辅助论文真被引用，再定 sources
    body_md = assemble(plan, results, [], topic_date, generated_at, queue_slot=state.get("queue_slot") or "pipeline")
    sources = _plan_sources(plan, draft=body_md)
    draft = assemble(plan, results, sources, topic_date, generated_at, queue_slot=state.get("queue_slot") or "pipeline")

    # 配图注入：论文原图 + diagram_flow/diagram_example/diagram_compare SVG 信息图，并保证 >= 2 张图
    draft, figure_note = await _inject_figures(draft, plan)

    # 确定性后处理（10ms、零 LLM 成本）：表编号连续化 + Mermaid 中文节点自动加引号 + 清理悬空引导句与残留占位
    draft = postprocess_draft(draft)
    # Wave 19：参考资料 4 层纵深消毒（全协议白名单 + 占位域/假 ID 拦截 + 嵌套方括号安全转义）
    draft = sanitize_reference_markdown(draft)
    artifact_report = validate_published_artifact_contract(
        draft,
        plan=plan,
        topic=RUN_CTX.get("bulk_topic"),
    )
    _log(artifact_report["summary"])

    _heads = [str((s or {}).get("heading") or "") for s in (plan.get("sections") or [])]

    return {
        "draft_md": draft,
        "mermaid_errors": [],
        "log": [
            f"汇总成稿: {len(results)} 节" + (f"，{figure_note}" if figure_note else ""),
            "章节顺序: " + " / ".join(_heads),
            artifact_report["summary"],
        ],
    }


def _plan_sources(plan: dict, draft: str = "") -> list[dict]:
    """从计划里凑来源（主锚 + 辅助论文的 arXiv 页）。

    draft 非空时只保留正文真的引用过的论文：二十三期实测审稿连续扣分
    "sources 里列的辅助论文正文完全未引用"——列了不引用比不列更糟。
    """
    src = []
    ap = plan.get("anchor_paper") or {}
    aid = str(ap.get("arxiv_id") or plan.get("_paper_arxiv_id") or "").strip()
    anchor_url = str(plan.get("_anchor_url") or "").strip()
    anchor_name = str(plan.get("_anchor_name") or "").strip()
    body = draft or ""

    def _cited(pid: str) -> bool:
        # 正文里出现论文号（去点）或标题片段即视为已引用
        plain = pid.replace(".", "")
        return pid in body or plain in body

    if aid:
        # 主锚永远列：它定义了本文主题，没引用也必须在来源里（审稿认它），但严禁假占位 arXiv ID
        aid_url = f"https://arxiv.org/abs/{aid}"
        if is_strict_reference_url(aid_url):
            src.append({"name": f"主锚论文 {aid}", "url": aid_url})
    elif anchor_url and is_strict_reference_url(anchor_url):
        src.append({"name": anchor_name or anchor_url, "url": sanitize_reference_url_strict(anchor_url)})
    for s in (plan.get("support_papers") or [])[:4]:
        sid = str(s or "").strip()
        if not sid:
            continue
        if draft and not _cited(sid):
            continue  # 未引用就不列，保持来源与正文一致
        sid_url = f"https://arxiv.org/abs/{sid}"
        if is_strict_reference_url(sid_url):
            src.append({"name": f"辅助论文 {sid}", "url": sid_url})

    # 四十二期：多方调研到的 GitHub / 官方文档 / 技术博客一并进参考资料。
    # 这类来源不做"引用才列"过滤——它们是"这篇还参考了哪些一手材料"，
    # 老图（#680 那批 8 条来源）也是全列；审稿只认"参考资料段逐条带 URL"。
    for s in plan.get("_research_sources") or []:
        url = str(s.get("url") or "").strip()
        if not is_strict_reference_url(url):
            continue
        src.append({"name": str(s.get("name") or url)[:120], "url": url})
    return sanitize_reference_entries(src, allow_internal=True, escape_brackets=False)


_SVG_DIAGRAM_KINDS = ("diagram_flow", "diagram_example", "diagram_compare")


def _insert_image_in_draft(draft: str, img_md: str, anchor: str = "", used_heads: set[str] | None = None) -> tuple[str, str]:
    """把图片插入到指定章节或尚未有图的合适正文小节中，返回 (new_draft, inserted_heading)。"""
    used = used_heads if used_heads is not None else set()
    if anchor:
        m = re.search(rf"^## {re.escape(anchor)}[^\n]*\n(.*?)(?=^## |\Z)", draft, re.M | re.S)
        if m:
            block = m.group(1)
            lines = block.split("\n")
            last_tbl = -1
            for li, ln in enumerate(lines):
                if ln.startswith("|"):
                    last_tbl = li
            if last_tbl >= 0:
                offset = m.start(1) + len("\n".join(lines[: last_tbl + 1]))
                draft = draft[:offset] + "\n\n" + img_md + "\n" + draft[offset:]
            else:
                draft = draft[: m.end(1)] + "\n\n" + img_md + "\n" + draft[m.end(1) :]
            used.add(anchor)
            return draft, anchor

    # 找第一个非参考资料、尚未挂图且尚无图片的正文小节
    matches = list(re.finditer(r"^## ([^\n]+)\n(.*?)(?=^## |\Z)", draft, re.M | re.S))
    preferred: list[re.Match[str]] = []
    fallback: list[re.Match[str]] = []
    for m in matches:
        head = m.group(1).strip()
        if head == "参考资料":
            continue
        if head not in used and "![" not in m.group(2):
            preferred.append(m)
        else:
            fallback.append(m)
    target = (preferred[1] if len(preferred) > 1 else (preferred[0] if preferred else (fallback[0] if fallback else None)))
    if target is not None:
        head = target.group(1).strip()
        draft = draft[: target.end(2)] + "\n\n" + img_md + "\n" + draft[target.end(2) :]
        used.add(head)
        return draft, head

    m0 = re.search(r"^(## .*?)\n", draft, re.M)
    pos = m0.end() if m0 else 0
    return draft[:pos] + "\n" + img_md + "\n" + draft[pos:], ""


def _write_pending_manifest(slug: str, staged_items: list[dict], suffix: str = "") -> None:
    """把已暂存图片清单落入 _pending/ 供宿主 push_figures_watch.sh 异步冷备推图床。"""
    if not staged_items:
        return
    import json as _json
    import time as _time

    try:
        pend = Path("/data/pipeline/figures/_pending")
        pend.mkdir(parents=True, exist_ok=True)
        tag = f"-{suffix}" if suffix else ""
        mf = pend / f"{slug or 'fig'}{tag}-{_time.strftime('%Y%m%d-%H%M%S')}.json"
        mf.write_text(_json.dumps({"staged": staged_items}, ensure_ascii=False), encoding="utf-8")
    except OSError as exc:
        _log(f"写入 figures/_pending 清单失败（单测/只读环境可忽略）: {exc}")


def _ensure_min_svg_images(
    draft: str,
    slug: str,
    plan: dict | None = None,
    *,
    min_imgs: int = 1,
    used_heads: set[str] | None = None,
) -> tuple[str, list[dict]]:
    """v3 反假图保底：彻底禁用把 ## 标题或「原始输入转为结构化表征 -> 中间状态 #1」占位文案画成假 SVG！

    仅当正文 0 配图且存在真实数值 Markdown 对比表时，才尝试用 charts.stage_chart 渲染真实数据条形图；
    无真实数值表则宁缺毋滥，绝不造假。
    """
    import json as _json

    from . import charts as _charts
    from .paper_tools import clean_figure_caption

    staged_extra: list[dict] = []
    cur_imgs = len(re.findall(r"!\[[^\]]*\]\([^)]+\)", draft))
    if cur_imgs >= max(1, min_imgs) or cur_imgs >= 1:
        return draft, staged_extra

    used = used_heads if used_heads is not None else set()
    try:
        man_str = _charts.stage_chart(slug or "chart", draft)
        if man_str:
            items = _json.loads(man_str).get("staged") or []
            if items:
                it = items[0]
                img_u = it.get("url") or it.get("raw_url") or ""
                if img_u and img_u not in draft:
                    cap_clean = clean_figure_caption(str(it.get("caption") or ""), max_len=160)
                    img_md = f"![{cap_clean}]({img_u})\n\n*{cap_clean}*" if cap_clean else f"![]({img_u})"
                    draft, _ = _insert_image_in_draft(
                        draft, img_md, anchor=str(it.get("anchor") or ""), used_heads=used
                    )
                    staged_extra.append(it)
                    _log("基于真实数值对比表补绘 1 张数据条形图 SVG")
    except Exception as exc:  # noqa: BLE001
        _log(f"真实数据条形图补绘失败（忽略）: {str(exc)[:80]}")
    return draft, staged_extra


async def _inject_figures(draft: str, plan: dict) -> tuple[str, str]:
    """把规划里的论文原图 + 多型确定性 SVG 信息图占位替换成真实 Markdown 图片，保证 >= 2 张图。"""
    import json as _json

    from . import charts as _charts
    from .paper_tools import clean_figure_caption, stage_figures

    slug = str(plan.get("slug") or "fig")
    paper_items: list[dict] = []
    svg_items: list[dict] = []
    for s in plan.get("sections") or []:
        if not isinstance(s, dict):
            continue
        f = s.get("figure") or {}
        kind = str(f.get("kind") or "none")
        head = str(s.get("heading") or "")
        if kind == "paper" and f.get("source_url"):
            paper_items.append({
                "url": f["source_url"],
                "name": str(f.get("name") or f"fig{len(paper_items) + 1}"),
                "caption": str(f.get("caption") or ""),
                "anchor": head,
            })
        elif kind in _SVG_DIAGRAM_KINDS and isinstance(f.get("spec"), dict):
            svg_items.append({
                "kind": kind,
                "name": str(f.get("name") or f"svg{len(svg_items) + 1}"),
                "caption": str(f.get("caption") or ""),
                "spec": f["spec"],
                "anchor": head,
            })

    # 额外未挂到具体章节但规划层产出的 SVG 规格（用于补齐 >=2 张图）
    for extra in (plan.get("_svg_diagrams_extra") or []):
        if isinstance(extra, dict) and str(extra.get("kind") or "") in _SVG_DIAGRAM_KINDS and isinstance(extra.get("spec"), dict):
            svg_items.append({
                "kind": str(extra["kind"]),
                "name": str(extra.get("name") or f"svg{len(svg_items) + 1}"),
                "caption": str(extra.get("caption") or ""),
                "spec": extra["spec"],
                "anchor": "",
            })

    all_staged: list[dict] = []
    failed: list = []

    # 1) 暂存论文原图
    if paper_items:
        try:
            manifest = stage_figures(slug, _json.dumps(paper_items))
            data = _json.loads(manifest)
            for st in data.get("staged") or []:
                # 回填规划层 name / anchor 便于精确替换占位符
                cap_st = str(st.get("caption") or "")
                for pi in paper_items:
                    pc = str(pi.get("caption") or "")
                    if pc and cap_st and (pc.startswith(cap_st[:60]) or cap_st.startswith(pc[:60])):
                        st.setdefault("_fig_name", pi["name"])
                        st.setdefault("anchor", pi.get("anchor") or "")
                        break
                all_staged.append(st)
            failed = data.get("failed") or []
        except Exception as exc:  # noqa: BLE001
            _log(f"论文原图暂存失败，继续尝试 SVG 信息图: {exc}")

    # 2) 暂存规划层经过真实性校验的确定性 SVG 信息图（严禁渲染假信息图）
    sec_headings = [
        str((s or {}).get("heading") or "").strip()
        for s in (plan.get("sections") or [])
        if isinstance(s, dict) and str((s or {}).get("heading") or "").strip()
    ]
    if svg_items and hasattr(_charts, "stage_svg_diagram"):
        for sv in svg_items:
            if not is_authentic_svg_spec(sv["kind"], sv["spec"], section_headings=sec_headings):
                _log(f"拦截伪造/占位 SVG 规格 ({sv.get('kind')}:{sv.get('name')})")
                continue
            try:
                man_str = _charts.stage_svg_diagram(
                    slug,
                    sv["name"],
                    sv["kind"],
                    sv["spec"],
                    sv["caption"],
                    anchor=sv.get("anchor") or "",
                )
                if not man_str:
                    continue
                for st in _json.loads(man_str).get("staged") or []:
                    st["_fig_name"] = sv["name"]
                    if sv.get("anchor") and not st.get("anchor"):
                        st["anchor"] = sv["anchor"]
                    all_staged.append(st)
            except Exception as exc:  # noqa: BLE001
                _log(f"SVG 信息图渲染失败 ({sv.get('kind')}): {str(exc)[:100]}")

    # 3) 逐张替换占位符或定位章节插入
    used_heads: set[str] = set()
    for item in all_staged:
        cap = clean_figure_caption(str(item.get("caption") or ""), max_len=160)
        img_u = item.get("url") or item.get("raw_url") or ""
        if not img_u:
            continue
        img_md = f"![{cap}]({img_u})\n\n*{cap}*" if cap else f"![]({img_u})"
        nm = str(item.get("_fig_name") or "")
        tokens = ([f"<!-- FIGURE: {nm} -->"] if nm else []) + ([f"<!-- FIGURE: {cap} -->"] if cap else []) + ["<!-- FIGURE: -->"]
        hit_ph = False
        for tk in tokens:
            if tk in draft:
                draft = draft.replace(tk, img_md, 1)
                if item.get("anchor"):
                    used_heads.add(str(item["anchor"]))
                hit_ph = True
                break
        if hit_ph:
            continue

        draft, inserted_head = _insert_image_in_draft(
            draft, img_md, anchor=str(item.get("anchor") or ""), used_heads=used_heads
        )
        if inserted_head:
            used_heads.add(inserted_head)

    # 4) 论文原图下载全失败且没有其他图时，保留原图热链兜底
    if not all_staged and paper_items:
        p0 = paper_items[0]
        cap0, url0 = clean_figure_caption(p0["caption"], max_len=160), p0["url"]
        img0 = f"![{cap0}]({url0})\n\n*{cap0}*" if cap0 else f"![]({url0})"
        draft, _ = _insert_image_in_draft(draft, img0, anchor=p0.get("anchor") or "", used_heads=used_heads)
        _log("论文原图下载失败，改用原图直链兜底")

    # 5) 仅当 0 配图且存在真实数值对比表时补绘 1 张数据条形图（绝不造假 SVG）
    draft, extra_staged = _ensure_min_svg_images(draft, slug, plan, min_imgs=1, used_heads=used_heads)
    all_staged.extend(extra_staged)

    # 清掉没被替换的占位注释
    draft = re.sub(r"(?m)^[ \t]*<!--\s*FIGURE:[^\n]*?-->[ \t]*\n?", "", draft)

    # 清理内部临时字段后写 _pending 清单给宿主推图床冷备
    clean_staged = [{k: v for k, v in it.items() if not str(k).startswith("_")} for it in all_staged]
    _write_pending_manifest(slug, clean_staged)
    note = f"配图 {len(clean_staged)} 张（含原图与自绘 SVG）已就绪"
    if failed:
        _log(f"{len(failed)} 张论文图下载失败（已由 SVG 补位）")
    return draft, note


# ---------------------------------------------------------------------------
# 回检层：超字数/超轮 → 回规划重来（复用 retry）；review 不过 → 回重写 / 待精修池
# ---------------------------------------------------------------------------


def _route_harness_check(state: dict) -> Literal["sections", "review", "retry", "failed"]:
    """把老图的结构闸路由适配到 harness（老图返回 "write"，harness 里是 "sections"）。"""
    r = _route_after_mermaid(state)
    return "sections" if r == "write" else r  # type: ignore[return-value]


def _route_harness_review(
    state: dict,
) -> Literal["sections", "enqueue", "polish_queue", "retry", "failed", "rework_fix", "review"]:
    """审稿路由适配：revise 回 sections/rework_fix；75-84 满轮转 polish_queue；服务抖动原地重试 review。"""
    r = _route_after_review(state)
    if r == "write":
        if state.get("rework_file"):
            return "rework_fix"
        return "sections"
    return r  # type: ignore[return-value]


async def rework_fix_node(state: dict) -> dict:
    """回炉模式的整篇修：没有规划（无章节可分包），只能拿闸/审稿意见整篇修订。"""
    from .graph import write as _legacy_write

    _log("回炉修：无规划可分包，按闸/审稿意见整篇修订")
    out = await _legacy_write(state)  # type: ignore[arg-type]
    return out


def build_harness_graph():
    """harness 版主图（plan → sections → assemble → check → review → enqueue/polish_queue/publish）。"""
    from langgraph.graph import END, START, StateGraph

    from .graph import PipelineState

    def _route_entry(state: dict) -> Literal["check", "plan"]:
        if state.get("rework_file") and state.get("draft_md"):
            return "check"
        return "plan"

    def _route_check(state: dict) -> Literal["sections", "review", "retry", "failed", "rework_fix"]:
        r = _route_harness_check(state)
        if r == "sections" and state.get("rework_file"):
            return "rework_fix"
        return r

    builder = StateGraph(PipelineState)
    builder.add_node("plan", plan_node)
    builder.add_node("sections", write_sections_node)
    builder.add_node("assemble", assemble_node)
    builder.add_node("rework_fix", rework_fix_node)
    builder.add_node("check", check_mermaid)
    builder.add_node("review", review)
    builder.add_node("polish_queue", polish_queue)
    builder.add_node("retry", retry)
    builder.add_node("failed", failed)
    builder.add_node("enqueue", enqueue)
    builder.add_node("publish", publish)

    builder.add_conditional_edges(START, _route_entry, {"check": "check", "plan": "plan"})
    builder.add_edge("plan", "sections")
    builder.add_edge("sections", "assemble")
    builder.add_edge("assemble", "check")
    builder.add_conditional_edges(
        "check",
        _route_check,
        {"sections": "sections", "review": "review", "retry": "retry", "failed": "failed", "rework_fix": "rework_fix"},
    )
    builder.add_conditional_edges(
        "review",
        _route_harness_review,
        {
            "sections": "sections",
            "enqueue": "enqueue",
            "polish_queue": "polish_queue",
            "retry": "retry",
            "failed": "failed",
            "rework_fix": "rework_fix",
            "review": "review",
        },
    )
    builder.add_edge("polish_queue", END)
    builder.add_edge("rework_fix", "check")
    builder.add_edge("retry", "plan")
    builder.add_edge("failed", END)
    builder.add_conditional_edges("enqueue", _route_after_enqueue, {"publish": "publish", "__end__": END})
    builder.add_edge("publish", END)

    return builder.compile()


async def run_harness(
    mode: str = "hot",
    track_slot: str = "1900",
    publish_flag: bool = False,
    recent_titles: str = "",
    lesson_history: str = "",
    rework_file: str = "",
    bulk_topic: dict | None = None,
    publish_at: str = "",
    target_hotspot_id: int | None = None,
    profile: str = "",
    model_override: str = "",
) -> dict:
    """跑一次 Agentic Editorial Harness（返回最终 state）。"""
    graph = build_harness_graph()
    is_curriculum = bool(
        mode == "curriculum"
        or (bulk_topic and (str(bulk_topic.get("source") or "") == "curriculum" or bool(bulk_topic.get("series_key"))))
    )
    eff_mode = "curriculum" if (is_curriculum and bulk_topic) else mode
    eff_profile = profile or ("curriculum" if is_curriculum else ("bulk" if (bulk_topic or mode == "bulk") else ""))

    initial: dict[str, Any] = {
        "mode": eff_mode,
        "track_slot": track_slot,
        "queue_slot": "pipeline",
        "publish": publish_flag,
        "topic": "",
        "direction": "",
        "primary_category": "其他",
        "sources": [],
        "draft_md": "",
        "mermaid_errors": [],
        "review_verdict": "",
        "review_score": 0,
        "review_notes": "",
        "review_section_fixes": [],
        "topic_tag": "技术",
        "revision_round": 0,
        "structure_round": 0,
        "retry_used": False,
        "review_strikes": 0,
        "polish_pending": False,
        "rework_file": rework_file,
        "hotspot_id": None,
        "failed_reason": "",
        "log": [],
        "plan": {},
        "section_results": [],
    }
    if rework_file:
        p = Path(rework_file)
        if not p.is_file():
            raise FileNotFoundError(f"回炉文件不存在: {rework_file}")
        initial["draft_md"] = p.read_text(encoding="utf-8")
        fm, _ = _parse_frontmatter(initial["draft_md"])
        initial["topic"] = str(fm.get("title") or p.stem)
        initial["direction"] = str(fm.get("summary") or "")[:300]
        _log(f"回炉模式: {p.name}（{initial['topic'][:40]}）")

    global _PLAN_CTX
    _recent_titles = recent_titles or await recent_titles_for_dedupe()
    _lesson_history = lesson_history or _recent_titles
    # bulk 与 regular 模式统一启用近 30 天已用 arXiv ID 硬查重，防止重复翻炒同一论文
    _used_arxiv_ids = await used_arxiv_ids_for_dedupe()
    _PLAN_CTX = {
        "recent_titles": _recent_titles,
        "lesson_history": _lesson_history,
        "used_arxiv_ids": _used_arxiv_ids,
    }
    ctx_token = RUN_CTX.set_task_ctx(
        {
            "bulk_topic": bulk_topic or {},
            "publish_at": publish_at or "",
            "profile": eff_profile,
            "target_hotspot_id": target_hotspot_id,
            "recent_titles": _recent_titles,
            "used_arxiv_ids": _used_arxiv_ids,
            "model_override": model_override or "",
        }
    )
    try:
        return await graph.ainvoke(initial, config={"recursion_limit": 80})
    finally:
        RUN_CTX.reset_task_ctx(ctx_token)
        if not bulk_topic and mode not in ("bulk", "curriculum"):
            _PLAN_CTX = {}


# ---------------------------------------------------------------------------
# 返稿精修与回炉闭环（auto_polish_draft / admin_polish / legacy_auto_polish / admin_full_rework）
# ---------------------------------------------------------------------------

_SLOP_MARKERS = ("首先", "其次", "最后", "值得注意的是", "在当今 AI 时代", "综上所述", "总而言之", "不难发现")


def _deterministic_audit_issues(draft_md: str, plan: dict[str, Any] | None = None) -> list[str]:
    """反 AI Slop v3 零成本确定性硬体检：词频熔断 / 标题门禁 / 截断检测 / 真代码与表图 / 参考资料真伪。"""
    fm, body = _parse_frontmatter(draft_md)
    issues: list[str] = []
    imgs = len(re.findall(r"!\[[^\]]*\]\([^)]+\)", draft_md))
    tbls = len(re.findall(r"(?m)^\|[^\n]*\|\s*$\n\|[\s:|-]+\|\s*$", draft_md))
    mms = len(re.findall(r"```mermaid", draft_md))
    code_blocks = count_real_code_blocks(draft_md)
    chars = _chinese_chars(body)
    min_chars, _, _ = resolve_length_budget(plan, RUN_CTX.get("bulk_topic"))

    if (imgs + mms) < 1:
        issues.append("缺少真实架构/流程图（论文原图或白名单 Mermaid 合计需 >= 1 张）")
    if tbls < 1:
        issues.append("当前真 Markdown 表格为 0 个（需至少 1 个有数据支撑的对比表）")
    if code_blocks < 1:
        issues.append("缺少真实代码/伪代码/配置块（需至少 1 段 python/typescript/rust/bash/yaml 等非 mermaid 代码块）")
    if chars < min_chars:
        issues.append(f"当前正文中文字数 {chars} < 体裁底线 {min_chars}，请补充一手证据与机制细节")
    elif chars > MAX_BODY_CHARS_SOFT:
        issues.append(
            f"当前正文中文字数 {chars} > {MAX_BODY_CHARS_SOFT}（严重超长注水），请保留核心推导、公式、代码与实测表，温和精简至 5000-6200 纯汉字（严禁过度删减导致低于 4500 纯汉字底线）"
        )

    issues.extend(detect_title_issues(str(fm.get("title") or ""), max_chars=28))
    issues.extend(detect_slop_issues(body))
    issues.extend(detect_truncation_issues(body))
    ref_issues = detect_reference_issues(draft_md)
    issues.extend(ref_issues)
    artifact_report = validate_published_artifact_contract(
        draft_md,
        plan=plan,
        topic=RUN_CTX.get("bulk_topic"),
    )
    if artifact_report["invalid_references"] and not any("无效链接" in x or "占位" in x for x in ref_issues):
        bad_preview = ", ".join(artifact_report["invalid_references"][:3])
        issues.append(f"参考资料存在违规/占位链接（{bad_preview}），仅允许真实公网 HTTP(S) 或站内路径")
    return issues


_POLISH_IMG_RE = re.compile(r"!\[([^\]]*)\]\(([^)\s]+)\)")


def extract_valid_polish_images(md: str) -> list[tuple[str, str]]:
    """提取原稿中所有合法真实图片 `(url, full_md_tag)`（排除代码块与假占位链接），用于精修保图校验。"""
    no_code = re.sub(r"(?s)```.*?```", "", str(md or ""))
    out: list[tuple[str, str]] = []
    seen: set[str] = set()
    for m in _POLISH_IMG_RE.finditer(no_code):
        url = m.group(2).strip()
        if not url or url in seen:
            continue
        low = url.lower()
        if any(bad in low for bad in ("example.com", "placeholder", "curriculum://", "0000.00000")):
            continue
        if url.startswith(("/figures/", "/uploads/", "http://", "https://")):
            seen.add(url)
            out.append((url, m.group(0)))
    return out


_DEDUP_IMAGE_HINT_RE = re.compile(
    r"重复|去重|冗余|保留其一|删除其中一张|无法核验|断链|无效图|同内容|信息重叠|同名同内容|插在无关小节",
    re.IGNORECASE,
)


def _is_auto_svg_chart_url(url: str) -> bool:
    low = (url or "").split("?", 1)[0].lower()
    return low.startswith("/figures/") and low.endswith(".svg")


def detect_dropped_polish_images(
    orig_md: str,
    candidate_md: str,
    *,
    allow_dedup: bool = False,
) -> list[str]:
    """精修保图护栏：原稿若含真实配图，严禁精修稿把全部配图删光或无故丢弃论文原图。

    当 `allow_dedup=True`（审稿明确要求去重/清理重复或无效配图）或被删项为自绘 `.svg` 统计图
    且正文仍保留 >=1 张合法配图时，放行局部去重，彻底消除“审稿让删重复图 vs 程序闸禁删”死锁。
    """
    orig_imgs = extract_valid_polish_images(orig_md)
    if not orig_imgs:
        return []
    cand_urls = {u for u, _ in extract_valid_polish_images(candidate_md)}
    missing_all = [tag for u, tag in orig_imgs if u not in cand_urls]
    if not missing_all:
        return []
    kept_any = any(u in cand_urls for u, _ in orig_imgs) or bool(cand_urls)
    if not kept_any:
        return [
            "精修删除了原稿全部合法配图，必须原样保留原稿配图：" + " ； ".join(missing_all[:3])
        ]
    if allow_dedup:
        return []
    missing_paper_figs = [
        tag
        for u, tag in orig_imgs
        if u.startswith("/figures/") and u not in cand_urls and not _is_auto_svg_chart_url(u)
    ]
    if missing_paper_figs:
        return [
            "精修丢失了原稿论文原图，必须原样保留：" + " ； ".join(missing_paper_figs[:3])
        ]
    return []


def _strip_stale_slimming_notes(notes: str) -> str:
    """当上一轮精修已将稿件压短甚至低于底线时，清掉诊断里残留的旧“超长减脂”指令，避免与扩写指令互相矛盾。"""
    if not notes:
        return notes
    kept = [
        ln
        for ln in notes.splitlines()
        if not any(k in ln for k in ("超长减脂", "严重超长注水", "超过 6200", "超过 7500"))
    ]
    return "\n".join(kept).strip()


def _strip_markdown_fences(raw: str) -> str:
    text = strip_thinking_blocks((raw or "").strip()).strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:markdown|md)?\s*\r?\n", "", text, flags=re.I)
        text = re.sub(r"\r?\n```\s*$", "", text)
    return strip_thinking_blocks(text).strip()


_POLISH_SECTION_SYSTEM_PROMPT = """你是《千禧 DevLog》v3 反水文精修主编（手术刀局部章节模式）。你只需精修给定的单个 `##` 二级章节，严格解决指出的问题，同时保持与全文连贯。

硬要求：
1. 只输出修改后的该单个 `## 章节标题` 完整 Markdown（以 `## ` 开头），不要输出 YAML frontmatter、不要输出其他章节、不要输出 `## 参考资料`，也不要输出任何 `<think>` 思考过程或修改说明。
2. 所有实验数字/指标/节号严格以【一手事实证据包】为准；未收录的数字直接删改或降级为客观机制分析，严禁编造，严禁写「原稿」「上一稿」「本次精修」「需回原文核对」「本节不代填」「笔者推断」。
3. 严控 AI 套话与高频词，保留真实代码/表格/合法 Mermaid 与原文有效配图链接（除非明确要求删去重复图）；公式仅用 `$...$` / `$$...$$`，正文禁用 `# 一级标题`；保持实质深度不缩水。"""


def _extract_references_section(md: str) -> str:
    """提取末尾 `## 参考资料` 章节（若存在）。"""
    m = re.search(r"(?m)^##\s*参考资料\s*$", md or "")
    if not m:
        return ""
    return (md or "")[m.start():].strip()


def _restore_missing_references(candidate: str, prev_draft: str) -> tuple[str, bool]:
    """若候选稿在尾部截断丢失 `## 参考资料`（或参考资料中 0 条 http 链接），确定性回补上一稿有效参考资料。"""
    prev_refs = _extract_references_section(prev_draft)
    if not prev_refs or not re.search(r"https?://", prev_refs):
        return candidate, False
    cand_refs = _extract_references_section(candidate)
    if cand_refs and re.search(r"https?://", cand_refs):
        return candidate, False
    # 清理候选稿尾部残留的空/残缺 `## 参考资料`
    cleaned = re.sub(r"(?ms)\n*##\s*参考资料\s*[\s\S]*$", "", candidate or "").rstrip()
    return f"{cleaned}\n\n{prev_refs}\n", True


def _restore_missing_frontmatter(candidate: str, prev_draft: str) -> tuple[str, bool]:
    """若候选稿漏掉了开头的 YAML frontmatter，确定性回补上一稿 frontmatter。"""
    if (candidate or "").lstrip().startswith("---\n"):
        return candidate, False
    m = re.match(r"\A(---\r?\n[\s\S]*?\r?\n---)\s*\r?\n", prev_draft or "")
    if not m:
        return candidate, False
    return f"{m.group(1)}\n\n{(candidate or '').lstrip()}", True


def _is_truncated_polish_output(prev_draft: str, candidate: str) -> tuple[bool, int, int]:
    """判断精修模型输出是否因思考 token 吃满 max_tokens 而发生大幅截断。

    注意：合法的“超长旧文减脂”（如 10000 字压至 5200 字）不能误判为截断，
    因此对比基线封顶在 5200 汉字，既拦死 5200->3051/561 截断死循环，又放行合法减脂。
    """
    prev_cn = _chinese_chars(_parse_frontmatter(prev_draft)[1])
    cand_cn = _chinese_chars(_parse_frontmatter(candidate)[1])
    if prev_cn < 1800:
        return False, cand_cn, prev_cn
    baseline = min(prev_cn, 5200)
    if prev_cn >= 4200:
        min_ok = max(3600, int(baseline * 0.75))
    elif prev_cn >= 3400:
        min_ok = max(2600, int(baseline * 0.72))
    else:
        min_ok = max(1200, int(baseline * 0.68))
    return (cand_cn < min_ok), cand_cn, prev_cn


def _split_markdown_h2_sections(md: str) -> tuple[str, list[tuple[str, str]], str]:
    """按顶层 `## ` 二级标题切分完整 Markdown（自动跳过代码块内的 `## ` 注释），分离 preamble、正文章节与末尾参考资料。"""
    lines = (md or "").splitlines()
    in_fence = False
    preamble_lines: list[str] = []
    raw_sections: list[tuple[str, list[str]]] = []

    for ln in lines:
        stripped = ln.strip()
        if stripped.startswith("```"):
            in_fence = not in_fence
        if not in_fence and re.match(r"^##\s+\S", ln):
            heading = ln[2:].strip()
            raw_sections.append((heading, [ln]))
        elif raw_sections:
            raw_sections[-1][1].append(ln)
        else:
            preamble_lines.append(ln)

    preamble = "\n".join(preamble_lines).rstrip()
    content_sections: list[tuple[str, str]] = []
    refs_tail = ""
    for heading, sec_lines in raw_sections:
        sec_md = "\n".join(sec_lines).strip()
        if heading.strip() == "参考资料" and not refs_tail:
            refs_tail = sec_md
        else:
            content_sections.append((heading, sec_md))
    return preamble, content_sections, refs_tail


def _match_polish_heading(query: str, headings: list[str]) -> int | None:
    import difflib as _difflib

    q = (query or "").strip().lstrip("#").strip()
    if not q:
        return None
    for idx, h in enumerate(headings):
        hc = h.strip()
        if q == hc or q in hc or hc in q:
            return idx
    best_i, best_r = None, 0.0
    for idx, h in enumerate(headings):
        r = _difflib.SequenceMatcher(None, q, h.strip()).ratio()
        if r > best_r:
            best_i, best_r = idx, r
    return best_i if best_r >= 0.6 else None


def _select_polish_section_targets(
    sections: list[tuple[str, str]],
    *,
    section_fixes: list[dict[str, Any]] | None = None,
    notes: str = "",
    instruction: str = "",
    last_errors: list[str] | None = None,
    force_fallback: bool = False,
) -> dict[int, str]:
    """为 `_polish_loop` 选出 1-3 个需要手术刀式局部精修的 `##` 章节；不可适用时返回 `{}`。"""
    if not sections:
        return {}
    if not force_fallback and "【重写】" in (notes or ""):
        return {}
    errs = [str(e) for e in (last_errors or []) if str(e).strip()]
    if not force_fallback and errs:
        global_markers = ("标题", "frontmatter", "正文中文字数", "体裁底线", "删除了原稿全部合法配图")
        if any(any(mk in e for mk in global_markers) for e in errs):
            return {}

    headings = [h for h, _ in sections]
    targeted: dict[int, list[str]] = {}

    for item in (section_fixes or []):
        if not isinstance(item, dict):
            continue
        idx = _match_polish_heading(str(item.get("heading") or ""), headings)
        issue = str(item.get("issue") or item.get("note") or "").strip()
        if idx is not None and issue:
            targeted.setdefault(idx, []).append(issue)

    combined_notes = "\n".join(p for p in (notes, instruction) if p)
    for raw_ln in combined_notes.splitlines():
        ln = raw_ln.strip().lstrip("-*• ").strip()
        if not ln:
            continue
        for idx, h in enumerate(headings):
            hc = h.strip()
            if len(hc) < 2:
                continue
            if hc in ln or f"「{hc}」" in ln or f"## {hc}" in ln:
                if ln not in targeted.get(idx, []):
                    targeted.setdefault(idx, []).append(ln)

    if 1 <= len(targeted) <= 3:
        return {i: "\n".join(f"- {n}" for n in ns) for i, ns in sorted(targeted.items())}

    if not force_fallback:
        return {}

    # 兜底模式（上一轮整篇重写已触发截断）：宁可局部修 1-2 个关键节，绝不再赌整篇截断！
    fallback_note = "\n".join(
        p for p in (instruction.strip(), notes.strip(), "\n".join(f"- {e}" for e in errs if "截断" not in e)) if p
    ).strip() or "按审稿意见核对事实证据、去 AI 套话并修复语法/代码/图表瑕疵。"
    if targeted:
        top_idxs = sorted(targeted.keys(), key=lambda i: len(targeted[i]), reverse=True)[:2]
        return {i: "\n".join(f"- {n}" for n in targeted[i]) for i in sorted(top_idxs)}

    # 优先选含 mermaid 报错的章节，否则选正文最长的 2 节
    if any("mermaid" in e.lower() for e in errs):
        mm_idxs = [i for i, (_, smd) in enumerate(sections) if "```mermaid" in smd][:2]
        if mm_idxs:
            return {i: fallback_note for i in mm_idxs}
    ranked = sorted(range(len(sections)), key=lambda i: _chinese_chars(sections[i][1]), reverse=True)[:2]
    return {i: fallback_note for i in sorted(ranked)}


_SUMMARY_FLAG_RE = re.compile(
    r"(?:frontmatter|summary|摘要)[^\n]{0,36}(?:矛盾|出处|证据包|核对|删|改|脱节|不符|查无|未出现|缺失)",
    re.I,
)


async def _polish_preamble_summary_if_needed(
    *,
    preamble: str,
    notes: str,
    instruction: str,
    evidence_pack: str,
    rnd: int,
) -> tuple[str, bool]:
    """当审稿指出 YAML frontmatter.summary 与证据包/正文脱节时，手术刀式只重写 summary 字段，零影响其他元数据。"""
    if not preamble or not preamble.lstrip().startswith("---"):
        return preamble, False
    combined = f"{instruction}\n{notes}"
    if not _SUMMARY_FLAG_RE.search(combined):
        return preamble, False
    m = re.match(r"\A---\r?\n([\s\S]*?)\r?\n---([\s\S]*)\Z", preamble)
    if not m:
        return preamble, False
    try:
        fm = yaml.safe_load(m.group(1))
    except Exception:
        return preamble, False
    if not isinstance(fm, dict) or not fm.get("summary"):
        return preamble, False

    cur_summary = str(fm.get("summary") or "").strip()
    resp = await ainvoke_llm_guarded(
        _llm(temperature=0.2, max_tokens=1024),
        [
            SystemMessage(
                content=(
                    "你是技术编辑。请只重写 YAML frontmatter 的 summary 一段中文摘要（70-115字，单行纯文本，不要引号、不要前缀、不要解释）。"
                    "所有数字、模型名、基准名严格以【一手事实证据包】为准，删除证据包未收录的具体基准名/数字/算法名。"
                )
            ),
            HumanMessage(
                content=(
                    f"【当前 summary】\n{cur_summary}\n\n"
                    f"【审稿指出的问题】\n{combined[:1500]}\n\n"
                    f"【一手事实证据包】\n{(evidence_pack or '')[:6000]}"
                )
            ),
        ],
        attempts=2,
        label=f"polish-r{rnd}-summary",
    )
    new_sum = _strip_markdown_fences(resp.content if isinstance(resp.content, str) else str(resp.content))
    new_sum = re.sub(r"\s+", " ", new_sum).strip().strip('"').strip("'")
    if not new_sum or len(new_sum) < 20 or len(new_sum) > 220:
        return preamble, False
    fm["summary"] = new_sum
    new_yaml = yaml.safe_dump(fm, allow_unicode=True, sort_keys=False, width=10000).rstrip("\n")
    _log(f"[polish-r{rnd}] 手术刀同步修正 frontmatter.summary ({len(cur_summary)}->{len(new_sum)}字)")
    return f"---\n{new_yaml}\n---{m.group(2)}", True


async def _polish_sections_surgically(
    *,
    preamble: str,
    sections: list[tuple[str, str]],
    refs_tail: str,
    targets: dict[int, str],
    evidence_pack: str,
    instruction: str,
    notes: str = "",
    allow_dedup: bool,
    rnd: int,
) -> tuple[str, int]:
    """手术刀式并发精修 1-3 个被点名的 `##` 章节（必要时同步对齐 frontmatter.summary），其余章节与参考资料零损耗原样保留。"""
    updated = list(sections)
    target_names = [sections[i][0][:18] for i in targets]
    _log(f"[polish-r{rnd}] 启用手术刀局部章节精修: {len(targets)}/{len(sections)} 节 -> {target_names}")

    async def _patch_one(idx: int, fix_note: str) -> tuple[int, str | None]:
        heading, orig_sec = sections[idx]
        orig_cn = _chinese_chars(orig_sec)
        parts = [
            f"目标章节：`## {heading}`（请保持原标题或仅微调去除禁用句式，只输出本节完整 Markdown）",
            f"【本节必须修复的问题】\n{fix_note}",
        ]
        if instruction:
            parts.append(f"【人工定向指令（若涉及本节请一并落实）】\n{instruction[:1200]}")
        if evidence_pack:
            parts.append(f"【一手事实证据包（所有数字/指标/节号严格以此为准）】\n{evidence_pack[:8500]}")
        if allow_dedup:
            parts.append("【配图去重提示】若本节存在审稿明确指出的重复/冗余自绘 SVG 图，可删去重复项。")
        parts.append(f"【本节当前原文】\n{orig_sec}")

        resp = await ainvoke_llm_guarded(
            _llm(temperature=0.35, max_tokens=12288),
            [
                SystemMessage(content=_POLISH_SECTION_SYSTEM_PROMPT),
                HumanMessage(content="\n\n".join(parts)),
            ],
            attempts=3,
            label=f"polish-r{rnd}-sec{idx + 1}",
        )
        out = _strip_markdown_fences(resp.content if isinstance(resp.content, str) else str(resp.content))
        if not out:
            return idx, None
        # 剔除模型误附带的 frontmatter 或参考资料尾巴
        out = re.sub(r"\A---\r?\n[\s\S]*?\r?\n---\s*\r?\n", "", out).strip()
        out = re.sub(r"(?ms)\n*##\s*参考资料\s*[\s\S]*$", "", out).strip()
        if not out.startswith("## "):
            out = f"## {heading}\n\n{out}"
        new_cn = _chinese_chars(out)
        if orig_cn >= 400 and new_cn < max(200, int(orig_cn * 0.45)):
            _log(f"[polish-r{rnd}-sec{idx + 1}] 局部精修返回过短({new_cn}<<{orig_cn})，保留该节原文")
            return idx, None
        return idx, out

    preamble_new, summary_patched = await _polish_preamble_summary_if_needed(
        preamble=preamble,
        notes=notes,
        instruction=instruction,
        evidence_pack=evidence_pack,
        rnd=rnd,
    )
    results = await asyncio.gather(*[_patch_one(i, note) for i, note in targets.items()])
    patched = 1 if summary_patched else 0
    for idx, new_md in results:
        if new_md:
            first_line = new_md.splitlines()[0].strip()
            new_heading = first_line[2:].strip() if first_line.startswith("## ") else sections[idx][0]
            updated[idx] = (new_heading, new_md)
            patched += 1

    blocks = [b for b in [preamble_new, *(smd for _, smd in updated), refs_tail] if b]
    return "\n\n".join(blocks).strip() + "\n", patched


async def _polish_loop(
    *,
    draft_md: str,
    plan: dict[str, Any],
    sources: list[dict[str, Any]],
    instruction: str,
    target_hotspot_id: int | None,
    publish_at: str,
    before_score: int | None = None,
    max_rounds: int = 3,
) -> dict[str, Any]:
    """受控精修闭环：诊断/调研补料 → POLISH_SYSTEM_PROMPT 精修 → SVG 补图 → 结构闸 → 审稿(>=85) → 发布/原地更新。"""
    import json as _json

    fm0, _ = _parse_frontmatter(draft_md)
    title0 = str(plan.get("title") or fm0.get("title") or "技术深度解析").strip()
    slug0 = str(plan.get("slug") or fm0.get("slug") or f"polish-{int(_now_bj().timestamp())}").strip()
    plan = dict(plan)
    plan.setdefault("title", title0)
    plan.setdefault("slug", slug0)
    plan["_polish"] = True

    sources = sanitize_reference_entries(sources, allow_internal=True, escape_brackets=False)

    # 1) 站内关联好文 + 缺口调研补料（如来源不足 4 条或指令要求补数据）
    await _prefetch_related_blog_refs(plan)
    extra_research_block = ""
    if len(sources) < 4 or (instruction and any(k in instruction for k in ("数据", "对比", "参考", "最新", "来源", "基准"))):
        try:
            r_out = await research({
                "topic": title0,
                "direction": str(plan.get("goal") or fm0.get("summary") or title0)[:200],
                "prefetched_sources": sources,
                "max_research_calls": 4,
                "research_hints": f"精修补料重点：{instruction[:160]}" if instruction else "",
            })  # type: ignore[arg-type]
            new_srcs = sanitize_reference_entries(
                [s for s in (r_out.get("sources") or []) if isinstance(s, dict) and s.get("url")],
                allow_internal=True,
                escape_brackets=False,
            )
            if new_srcs:
                sources = new_srcs
                extra_research_block = _research_materials(sources)
        except Exception as exc:  # noqa: BLE001
            _log(f"[polish] 补充调研异常（继续精修）: {str(exc)[:80]}")

    # 1b) 组装与审稿总编完全同源的一手事实证据包，彻底终结“审稿看证据包、精修盲修”脱节
    from .writer import build_evidence_pack as _build_evidence_pack

    evidence_pack = str(plan.get("_evidence_pack") or "").strip()
    if not evidence_pack:
        evidence_pack = _build_evidence_pack(
            plan,
            str(plan.get("_paper_material") or ""),
            sources or plan.get("_research_sources") or [],
            max_chars=8500,
        )
        if evidence_pack:
            plan["_evidence_pack"] = evidence_pack

    # 2) 若无初始分，先跑一次体检诊断（不浪费修订轮次）
    audit_issues = _deterministic_audit_issues(draft_md, plan=plan)
    cur_notes = "\n".join(f"- {x}" for x in audit_issues)
    cur_section_fixes: list[dict[str, Any]] = []
    cur_score = before_score
    if cur_score is None:
        diag = await review({
            "mode": "polish",
            "draft_md": draft_md,
            "plan": plan,
            "revision_round": 0,
            "review_strikes": 0,
        })  # type: ignore[arg-type]
        if diag.get("review_score"):
            cur_score = int(diag["review_score"])
            before_score = cur_score
        if diag.get("review_notes"):
            cur_notes = (cur_notes + "\n" + str(diag["review_notes"])).strip()
        if diag.get("review_section_fixes"):
            cur_section_fixes = list(diag["review_section_fixes"] or [])

    related_refs_text = ""
    if plan.get("related_refs"):
        related_refs_text = "\n".join(
            f"- [{r.get('title')}]({r.get('url') or r.get('path')})"
            for r in (plan.get("related_refs") or [])[:5]
            if isinstance(r, dict) and r.get("title")
        )

    cur_draft = draft_md
    orig_valid_images = extract_valid_polish_images(draft_md)
    orig_images_block = (
        "\n".join(f"- {tag}" for _, tag in orig_valid_images[:6])
        if orig_valid_images
        else ""
    )
    last_score = int(cur_score or 0)
    last_tag = str(plan.get("topic_tag") or fm0.get("topic_tag") or "技术")
    last_cat = str(plan.get("primary_category") or fm0.get("primary_category") or "AI模型")
    last_errors: list[str] = []
    best_draft = cur_draft
    best_score = int(cur_score or 0)
    best_notes = cur_notes
    has_clean_candidate = False
    use_section_patch = False
    bonus_round_used = False
    effective_max_rounds = max_rounds
    rnd = 0

    while rnd < effective_max_rounds:
        rnd += 1
        allow_dedup = bool(_DEDUP_IMAGE_HINT_RE.search(f"{instruction}\n{cur_notes}"))
        candidate = ""
        used_surgical = False
        preamble, h2_sections, refs_tail = _split_markdown_h2_sections(cur_draft)
        if h2_sections and (use_section_patch or cur_section_fixes):
            surgical_targets = _select_polish_section_targets(
                h2_sections,
                section_fixes=cur_section_fixes,
                notes=cur_notes,
                instruction=instruction,
                last_errors=last_errors,
                force_fallback=use_section_patch,
            )
            if surgical_targets:
                cand_s, patched_cnt = await _polish_sections_surgically(
                    preamble=preamble,
                    sections=h2_sections,
                    refs_tail=refs_tail,
                    targets=surgical_targets,
                    evidence_pack=evidence_pack,
                    instruction=instruction,
                    notes=cur_notes,
                    allow_dedup=allow_dedup,
                    rnd=rnd,
                )
                if patched_cnt > 0:
                    candidate = cand_s
                    used_surgical = True

        if not used_surgical:
            human_parts = [
                f"当前精修轮次：第 {rnd}/{effective_max_rounds} 轮（目标：审稿分 >= 85 且通过全部结构程序闸）",
            ]
            if instruction:
                human_parts.append(f"【人工定向修改指令（最高优先级，必须逐条落实）】\n{instruction}")
            if evidence_pack:
                human_parts.append(
                    "【一手事实证据包（与审稿总编同源，所有实验数字/指标/节号/表格严格以此为准；"
                    "证据包未收录的具体数字或节号直接删除或改为机制分析，严禁编造，也严禁写「需回原文核对」「本节不代填」「笔者推断」）】\n"
                    + evidence_pack[:8500]
                )
            if orig_images_block:
                img_rule = (
                    "【原稿已有合法配图（全篇至少保留 1 张真实配图；若审稿指令明确要求删除重复/无效图，可只删重复项，严禁把全部合法配图删光）】"
                    if allow_dedup
                    else "【原稿已有合法配图（论文原图优先保留，严禁删除全部合法配图）】"
                )
                human_parts.append(f"{img_rule}\n{orig_images_block}")
            if cur_notes:
                human_parts.append(f"【审稿/体检诊断意见（逐条修复）】\n{cur_notes}")
            if last_errors:
                human_parts.append("【上一轮程序闸未通过项（必须全部修平）】\n" + "\n".join(f"- {e}" for e in last_errors))
            if extra_research_block:
                human_parts.append(f"【补充调研资料（可用于充实事实与参考资料段）】\n{extra_research_block[:4500]}")
            if related_refs_text:
                human_parts.append(f"【站内延伸参考（自然引用 1-2 篇，使用干净路径）】\n{related_refs_text}")
            human_parts.append(f"【当前待精修完整稿件】\n{cur_draft}")

            resp = await ainvoke_llm_guarded(
                _llm(temperature=0.35, max_tokens=POLISH_MAX_TOKENS),
                [
                    SystemMessage(content=POLISH_SYSTEM_PROMPT),
                    HumanMessage(content="\n\n".join(human_parts)),
                ],
                attempts=3,
                label=f"polish-r{rnd}",
            )
            candidate = _strip_markdown_fences(resp.content if isinstance(resp.content, str) else str(resp.content))

        if not candidate or len(candidate) < 800:
            use_section_patch = True
            last_errors = ["精修模型输出过短或为空，保留原稿并切换局部章节精修"]
            continue

        is_trunc, cand_cn, prev_cn = _is_truncated_polish_output(cur_draft, candidate)
        if is_trunc:
            _log(
                f"[polish-r{rnd}] 检测到输出截断 (cand_cn={cand_cn} << prev_cn={prev_cn})，保留原稿不覆盖并切换局部章节精修"
            )
            use_section_patch = True
            last_errors = [
                f"精修输出截断（{cand_cn} 汉字 << 原稿 {prev_cn} 汉字），已保留原稿改用局部章节精修"
            ]
            continue

        candidate, fm_restored = _restore_missing_frontmatter(candidate, cur_draft)
        if fm_restored:
            _log(f"[polish-r{rnd}] 检测到 frontmatter 缺失，已确定性回补原稿 frontmatter")
        candidate, refs_restored = _restore_missing_references(candidate, cur_draft)
        if refs_restored:
            _log(f"[polish-r{rnd}] 检测到末尾参考资料缺失，已确定性恢复原稿参考资料段")

        # 若 0 配图且存在真实数值对比表，才补绘 1 张数据条形图（绝不造假 SVG）
        candidate, extra_staged = _ensure_min_svg_images(candidate, slug0, plan, min_imgs=1)
        if extra_staged:
            _write_pending_manifest(slug0, extra_staged, suffix=f"polish-r{rnd}")
        candidate = postprocess_draft(candidate)
        candidate = sanitize_reference_markdown(candidate)
        polish_report = validate_published_artifact_contract(
            candidate,
            plan=plan,
            topic=RUN_CTX.get("bulk_topic"),
        )
        _log(f"[polish-r{rnd}] {polish_report['summary']}")

        chk = await check_mermaid({
            "mode": "polish",
            "draft_md": candidate,
            "plan": plan,
            "structure_round": rnd - 1,
            "rework_file": "",
        })  # type: ignore[arg-type]
        cur_draft = str(chk.get("draft_md") or candidate)
        last_errors = list(chk.get("mermaid_errors") or [])
        last_errors.extend(detect_dropped_polish_images(draft_md, cur_draft, allow_dedup=allow_dedup))
        if last_errors:
            if any("< 体裁底线" in e for e in last_errors):
                cur_notes = _strip_stale_slimming_notes(cur_notes)
            _log(f"[polish] 第 {rnd} 轮结构闸未通过（{len(last_errors)} 处），继续下一轮")
            continue

        rev = await review({
            "mode": "polish",
            "draft_md": cur_draft,
            "plan": plan,
            "revision_round": rnd - 1,
            "review_strikes": 0,
        })  # type: ignore[arg-type]
        last_score = int(rev.get("review_score") or 0)
        verdict = str(rev.get("review_verdict") or "revise")
        cur_notes = str(rev.get("review_notes") or "")
        cur_section_fixes = list(rev.get("review_section_fixes") or [])
        use_section_patch = False
        if rev.get("topic_tag"):
            last_tag = str(rev["topic_tag"])
        if last_score >= best_score or not has_clean_candidate:
            best_score = last_score
            best_draft = cur_draft
            best_notes = cur_notes
            has_clean_candidate = True

        if verdict == "pass" and last_score >= 85:
            fm_final, _ = _parse_frontmatter(cur_draft)
            pub_state: dict[str, Any] = {
                "mode": "polish",
                "topic": str(fm_final.get("title") or title0),
                "direction": str(fm_final.get("summary") or "")[:200],
                "primary_category": str(fm_final.get("primary_category") or last_cat),
                "topic_tag": last_tag,
                "sources": list(fm_final.get("sources") or []) + list(sources or []),
                "draft_md": cur_draft,
                "review_score": last_score,
                "plan": plan,
                "publish": True,
                "queue_slot": str(fm_final.get("queue_slot") or "polish"),
                "mermaid_errors": [],
            }
            if target_hotspot_id is None:
                await enqueue(pub_state)  # type: ignore[arg-type]
            pub_out = await publish(pub_state)  # type: ignore[arg-type]
            return {
                "hotspot_id": pub_out.get("hotspot_id"),
                "before_score": before_score,
                "after_score": last_score,
                "draft_md": cur_draft,
                "failed_reason": str(pub_out.get("failed_reason") or ""),
            }

        # 准过线外科收口：满轮次已达 >= 82 分且 0 结构错误、仅剩 1-2 个精确 section_fixes 时，追加 1 轮极速手术刀收口
        if (
            rnd == effective_max_rounds
            and not bonus_round_used
            and not last_errors
            and last_score >= 82
            and 1 <= len(cur_section_fixes) <= 2
        ):
            bonus_round_used = True
            effective_max_rounds += 1
            use_section_patch = True
            _log(f"[polish] 第 {rnd} 轮准过线（score={last_score}, errs=0, fixes={len(cur_section_fixes)}），追加 1 轮手术刀收口")

    reason = (
        f"精修 {max_rounds} 轮后仍未达 85 分发布线（score={last_score}, errs={len(last_errors)}），拒绝覆盖/发布"
    )
    _log(f"[polish] {reason}")
    return {
        "hotspot_id": None,
        "before_score": before_score,
        "after_score": best_score if has_clean_candidate else last_score,
        "draft_md": cur_draft,
        "best_draft_md": best_draft if has_clean_candidate else "",
        "review_notes": best_notes if has_clean_candidate else cur_notes,
        "failed_reason": reason,
    }


async def _load_hotspot_for_rework(hotspot_id: int) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """从数据库读取待精修/回炉的既有热点及其来源列表。"""
    from sqlalchemy import select as _select

    from ...models.hot_topic import HotTopic, HotTopicSource

    async with async_session_maker() as db:
        topic = (await db.execute(_select(HotTopic).where(HotTopic.id == hotspot_id))).scalar_one_or_none()
        if topic is None:
            raise ValueError(f"热点不存在: hot_topic#{hotspot_id}")
        src_rows = (
            await db.execute(_select(HotTopicSource).where(HotTopicSource.topic_id == hotspot_id))
        ).scalars().all()
        topic_dict = {
            "id": topic.id,
            "title": topic.title,
            "slug": topic.slug,
            "summary": topic.summary or "",
            "analysis_md": topic.analysis_md or "",
            "primary_category": topic.primary_category or "AI模型",
            "topic_tag": topic.topic_tag or "技术",
            "series_key": getattr(topic, "series_key", None),
            "series_title": getattr(topic, "series_title", None),
            "lesson_order": getattr(topic, "lesson_order", None),
            "difficulty_level": getattr(topic, "difficulty_level", None),
            "related_ids_json": getattr(topic, "related_ids_json", None),
            "review_score": getattr(topic, "review_score", None),
        }
        sources = [
            {
                "name": s.source_name,
                "url": s.source_url,
                "kind": "official",
                "facts": [],
            }
            for s in src_rows
            if s.source_url
        ]
        return topic_dict, sources


async def _resolve_bank_topic_for_rework(
    rework_job: dict[str, Any],
    existing: dict[str, Any],
    sources: list[dict[str, Any]],
) -> dict[str, Any]:
    """为 admin_full_rework 解析原始 hotspot_topic_bank 记录，或从既有热点构造合成选题。"""
    from sqlalchemy import select as _select

    from ...models.hotspot_bulk import HotspotTopicBank

    topic_id = rework_job.get("topic_id")
    arxiv_id = ""
    for s in sources:
        m = re.search(r"arxiv\.org/(?:abs|pdf|html)/(\d{4}\.\d{4,5})", str(s.get("url") or ""))
        if m:
            arxiv_id = m.group(1)
            break
    if not arxiv_id:
        m = re.search(r"(\d{4}\.\d{4,5})", str(existing.get("analysis_md") or ""))
        if m:
            arxiv_id = m.group(1)

    bank_row = None
    async with async_session_maker() as db:
        if topic_id:
            bank_row = (
                await db.execute(_select(HotspotTopicBank).where(HotspotTopicBank.id == int(topic_id)))
            ).scalar_one_or_none()
        if bank_row is None and existing.get("series_key") and existing.get("lesson_order") is not None:
            bank_row = (
                await db.execute(
                    _select(HotspotTopicBank).where(
                        HotspotTopicBank.series_key == existing["series_key"],
                        HotspotTopicBank.lesson_order == existing["lesson_order"],
                    )
                )
            ).scalar_one_or_none()
        if bank_row is None and arxiv_id:
            bank_row = (
                await db.execute(_select(HotspotTopicBank).where(HotspotTopicBank.external_id == arxiv_id))
            ).scalar_one_or_none()

    instruction = str(rework_job.get("instruction") or "").strip()
    if bank_row is not None:
        out = {
            "source": bank_row.source,
            "external_id": bank_row.external_id,
            "title": bank_row.title,
            "abstract": bank_row.abstract or existing.get("summary") or "",
            "url": bank_row.url or "",
            "topic_genre": bank_row.topic_genre or "",
            "score": float(bank_row.score or 80.0),
            "series_key": getattr(bank_row, "series_key", None) or existing.get("series_key"),
            "lesson_order": getattr(bank_row, "lesson_order", None)
            if getattr(bank_row, "lesson_order", None) is not None
            else existing.get("lesson_order"),
            "syllabus_json": getattr(bank_row, "syllabus_json", None),
        }
    else:
        first_url = str(sources[0]["url"]) if sources else ""
        out = {
            "source": "curriculum" if existing.get("series_key") else ("arxiv_list" if arxiv_id else "rework"),
            "external_id": arxiv_id or f"rework-{existing['id']}",
            "title": existing["title"],
            "abstract": (existing.get("summary") or "") + "\n" + str(existing.get("analysis_md") or "")[:1800],
            "url": first_url,
            "topic_genre": existing.get("topic_tag") or "",
            "score": 85.0,
            "series_key": existing.get("series_key"),
            "series_title": existing.get("series_title"),
            "lesson_order": existing.get("lesson_order"),
            "difficulty_level": existing.get("difficulty_level"),
        }
    if instruction:
        out["extra_instruction"] = instruction
    return out


async def run_polish_or_rework(rework_job: dict[str, Any]) -> dict[str, Any]:
    """执行独立精修/回炉队列任务（4 种模式统一入口，全程走全局信号量与 >=85 硬门槛）。

    Modes:
    - `auto_polish_draft`: 针对未发布 75-84 分草稿做深度精修 → 达 >=85 后发布上线；
    - `admin_polish`: 后台定向返稿精修（结合人工 `instruction` + 审稿诊断）→ 达 >=85 后原地更新；
    - `legacy_auto_polish`: 闲时每日最多 10 篇历史低质旧文自动翻新 → 达 >=85 后原地更新；
    - `admin_full_rework`: 后台彻底回炉重造（完整重跑 Agentic Harness）→ 达 >=85 后原地替换。
    """
    import json as _json

    mode = str(rework_job.get("mode") or "admin_polish").strip()
    instruction = str(rework_job.get("instruction") or "").strip()
    rework_model = resolve_rework_model()
    if rework_model:
        _log(f"[rework] mode={mode} 路由至专用精修模型: {rework_model}")
    before_score = rework_job.get("before_score")
    if before_score is not None:
        try:
            before_score = int(before_score)
        except (TypeError, ValueError):
            before_score = None

    if mode == "auto_polish_draft":
        draft_md = str(rework_job.get("draft_md") or "")
        if not draft_md.strip():
            return {"hotspot_id": None, "before_score": before_score, "after_score": None, "failed_reason": "待精修草稿为空"}
        raw_plan = rework_job.get("plan_json")
        plan: dict[str, Any] = {}
        if isinstance(raw_plan, dict):
            plan = dict(raw_plan)
        elif isinstance(raw_plan, str) and raw_plan.strip():
            try:
                parsed = _json.loads(raw_plan)
                if isinstance(parsed, dict):
                    plan = parsed
            except Exception:
                plan = {}
        fm, _ = _parse_frontmatter(draft_md)
        sources = [s for s in (fm.get("sources") or []) if isinstance(s, dict) and s.get("url")]
        publish_at = str(rework_job.get("publish_at") or "")
        ctx_token = RUN_CTX.set_task_ctx({
            "bulk_topic": plan.get("_bulk_topic") or {},
            "publish_at": publish_at,
            "profile": "polish",
            "target_hotspot_id": None,
            "model_override": rework_model,
        })
        try:
            return await _polish_loop(
                draft_md=draft_md,
                plan=plan,
                sources=sources,
                instruction=instruction,
                target_hotspot_id=None,
                publish_at=publish_at,
                before_score=before_score,
            )
        finally:
            RUN_CTX.reset_task_ctx(ctx_token)

    hotspot_id_raw = rework_job.get("hotspot_id")
    if not hotspot_id_raw:
        if mode == "admin_full_rework" and rework_job.get("topic_id"):
            topic = await _resolve_bank_topic_for_rework(rework_job, {"id": 0, "title": "", "summary": "", "analysis_md": ""}, [])
            is_curr = str(topic.get("source") or "") == "curriculum" or bool(topic.get("series_key"))
            publish_at = str(rework_job.get("publish_at") or "")
            state = await run_harness(
                mode="curriculum" if is_curr else "bulk",
                track_slot="",
                publish_flag=True,
                bulk_topic=topic,
                publish_at=publish_at,
                target_hotspot_id=None,
                profile="curriculum" if is_curr else "bulk",
                model_override=rework_model,
            )
            return {
                "hotspot_id": state.get("hotspot_id"),
                "before_score": before_score,
                "after_score": int(state.get("review_score") or 0) or None,
                "draft_md": str(state.get("draft_md") or ""),
                "failed_reason": str(state.get("failed_reason") or ("" if state.get("hotspot_id") else "回炉未达 85 分发布线")),
            }
        return {"hotspot_id": None, "before_score": before_score, "after_score": None, "failed_reason": f"模式 {mode} 缺少 hotspot_id"}
    hotspot_id = int(hotspot_id_raw)
    existing, sources = await _load_hotspot_for_rework(hotspot_id)
    if before_score is None and existing.get("review_score") is not None:
        before_score = int(existing["review_score"])

    if mode == "admin_full_rework":
        topic = await _resolve_bank_topic_for_rework(rework_job, existing, sources)
        is_curr = str(topic.get("source") or "") == "curriculum" or bool(topic.get("series_key"))
        state = await run_harness(
            mode="curriculum" if is_curr else "bulk",
            track_slot="",
            publish_flag=True,
            bulk_topic=topic,
            publish_at="",
            target_hotspot_id=hotspot_id,
            profile="curriculum" if is_curr else "bulk",
            model_override=rework_model,
        )
        return {
            "hotspot_id": state.get("hotspot_id"),
            "before_score": before_score,
            "after_score": int(state.get("review_score") or 0) or None,
            "draft_md": str(state.get("draft_md") or ""),
            "failed_reason": str(state.get("failed_reason") or ("" if state.get("hotspot_id") else "回炉未达 85 分发布线")),
        }

    # admin_polish / legacy_auto_polish
    plan = {
        "title": existing["title"],
        "slug": existing["slug"],
        "summary": existing["summary"],
        "goal": existing["summary"] or existing["title"],
        "primary_category": existing["primary_category"],
        "topic_tag": existing["topic_tag"],
        "series_key": existing.get("series_key"),
        "series_title": existing.get("series_title"),
        "lesson_order": existing.get("lesson_order"),
        "difficulty_level": existing.get("difficulty_level"),
        "blueprint": "embodied_walkthrough"
        if existing.get("series_key") == "embodied-zero-to-vla"
        else ("beginner_tutorial" if existing.get("series_key") else "mechanism_anatomy"),
    }
    if existing.get("related_ids_json"):
        try:
            plan["related_ids"] = _json.loads(existing["related_ids_json"])
        except Exception:
            pass
    default_legacy_instr = (
        "自动翻新旧文至 v2 >=85 分标准：补齐具体可手算/可跟读的实例推演（Worked Example）、"
        "清理 AI 套话、补足 >=2 张真表格与 >=2 张 Mermaid 图，并串联站内相关技术好文。"
    )
    eff_instr = instruction or (default_legacy_instr if mode == "legacy_auto_polish" else "")
    ctx_token = RUN_CTX.set_task_ctx({
        "bulk_topic": plan,
        "publish_at": "",
        "profile": "polish",
        "target_hotspot_id": hotspot_id,
        "model_override": rework_model,
    })
    try:
        return await _polish_loop(
            draft_md=existing["analysis_md"],
            plan=plan,
            sources=sources,
            instruction=eff_instr,
            target_hotspot_id=hotspot_id,
            publish_at="",
            before_score=before_score,
        )
    finally:
        RUN_CTX.reset_task_ctx(ctx_token)


# 规划层的查重上下文（模块级旁路：PipelineState 没这几个键，塞进去会触发
# LangGraph 的 unknown-key 警告/报错；单飞锁保证并发不会互相污染）
_PLAN_CTX: dict[str, Any] = {}