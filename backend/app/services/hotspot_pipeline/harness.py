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
    _parse_frontmatter,
    _route_after_enqueue,
    check_mermaid,
    enqueue,
    failed,
    publish,
    research,
    retry,
    review,
    _route_after_mermaid,
    _route_after_review,
    recent_titles_for_dedupe,
    used_arxiv_ids_for_dedupe,
    RUN_CTX,
)
from .planner import plan_article, validate_plan
from .prompts import KNOWLEDGE_TRACKS
from .tools import search_aihot
from .writer import assemble, patch_sections, postprocess_draft, select_surgical_targets, write_sections
from .paper_tools import extract_paper_links, fetch_paper, search_papers


async def plan_node(state: dict) -> dict:
    """规划层节点：定目标/todolist/章节/配图，选题=锚定主锚论文。"""
    mode = state.get("mode", "hot")
    track_slot = state.get("track_slot", "")
    # KNOWLEDGE_TRACKS 是 slot→线名 的 str 映射
    track_name = KNOWLEDGE_TRACKS.get(track_slot, "")
    if mode == "bulk":
        # 高产档：选题由 hotspot_topic_bank 预先给定，跳过检索直接读论文出计划
        from .bulk import plan_from_paper
        _recent = RUN_CTX.get("recent_titles") or _PLAN_CTX.get("recent_titles") or ""
        plan = await plan_from_paper(RUN_CTX.get("bulk_topic") or {}, _recent)
        return {
            "plan": plan,
            "topic": str(plan.get("goal") or "")[:200],
            "direction": str(plan.get("summary") or "")[:200],
            "topic_tag": plan.get("topic_tag") or "技术",
            "primary_category": plan.get("primary_category") or "其他",
            "structure_round": 0,
            "log": [f"[bulk] 计划就绪: {plan.get('title')}"]
        }

    if mode == "hot":
        # hot 模式：从 AIHOT 池取线索（但选题主体是论文）。
        # @tool 装饰后是 StructuredTool，必须 .invoke 不能直接调用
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
        # 撞题（锚点论文重复）不能靠"修一次"糊过去——必须换论文重选。
        # 实测：把它交给 _repair_plan 时，模型只会改标题措辞，锚点还是那篇。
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
        # 修一次 + 程序兜底。兜底后仍不合法（只有内容类问题）才继续往下走：
        # 让结构闸与审稿去判，而不是在这里浪费整条管线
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
    materials = plan.get("_paper_material", "")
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
    """把校验问题回灌给 LLM 修一次规划；修不动就用程序兜底裁剪。

    二十三期实测：修复轮 LLM 常把论文材料原文吐回来当"修复结果"（JSON 解析
    直接炸）。此时不能"保留原计划"带病往下走——超 32 字标题和 9 节都会一路
    带到审稿扣分。程序裁剪是更可靠的最后一道。
    """
    try:
        resp = await _llm(temperature=0).ainvoke([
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
        ])
        text = resp.content if isinstance(resp.content, str) else str(resp.content)
        from .graph import _extract_json

        fixed = _extract_json(text)  # 带中文引号修复的健壮解析
        fixed["_paper_material"] = plan.get("_paper_material", "")
        # 修复轮也可能返回"残缺 JSON"（实测 10-15 09:20：模型吐出的计划
        # 缺 title/slug，解析成功所以不走 except 分支，缺字段就带病下行，
        # 一路到结构闸变成"标题 0 字"反复回修）。所以修复结果也要过一遍
        # 程序兜底——它专门负责补/裁可程序判定的字段。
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
    elif len(title) > 32:
        # 截到第一个冒号前（"主标题：副标题"式双段结构正是被截的对象）
        head = title.split("：")[0].split(":")[0].strip()
        out["title"] = head if head and len(head) <= 32 else title[:32]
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

    async with httpx.AsyncClient(timeout=timeout, follow_redirects=True, headers=headers) as client:
        async def _fetch_github_repo(owner: str, repo: str) -> dict | None:
            api_url = f"https://api.github.com/repos/{owner}/{repo}"
            readme_url = f"https://raw.githubusercontent.com/{owner}/{repo}/HEAD/README.md"
            meta_res, rm_res = await asyncio.gather(
                client.get(api_url, headers={"Accept": "application/vnd.github+json"}),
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


async def _gather_research(plan: dict) -> list[dict]:
    """多方调研：先确定性并行预抓取（<3s），再按需用 LLM 工具循环补齐缺口。

    高产档（bulk）：若主锚论文 + 预抓取来源已 >= 4 条，直接跳过串行 LLM 调研循环；
    不足 4 条时仅用低预算（<=6 次工具调用）补齐缺口，大幅削减等待与 token 消耗。
    常规/课程档：保留完整调研深度，同时把预抓取来源注入起点避免重复抓取。
    """
    prefetched: list[dict] = []
    try:
        prefetched = await prefetch_paper_sources(plan)
    except Exception as exc:  # noqa: BLE001
        _log(f"并行预抓取异常（回退常规调研）: {exc}")

    is_bulk = bool(plan.get("_bulk") or RUN_CTX.get("profile") == "bulk")
    has_anchor = bool(
        plan.get("_paper_arxiv_id")
        or (plan.get("anchor_paper") or {}).get("arxiv_id")
        or (RUN_CTX.get("bulk_topic") or {}).get("external_id")
    )
    total_distinct = len(prefetched) + (1 if has_anchor else 0)
    if is_bulk and total_distinct >= 4:
        _log(f"[bulk] 预抓取已凑齐 {total_distinct} 份来源（含主锚），跳过串行 LLM 调研循环")
        return prefetched

    try:
        research_state: dict[str, Any] = {
            "topic": str(plan.get("title") or ""),
            "direction": str(plan.get("goal") or ""),
            "prefetched_sources": prefetched,
        }
        if is_bulk:
            gap = max(1, 4 - total_distinct)
            research_state["max_research_calls"] = min(6, max(4, gap * 2 + 2))
        out = await research(research_state)  # type: ignore[arg-type]
        return [s for s in (out.get("sources") or []) if isinstance(s, dict) and s.get("url")]
    except Exception as exc:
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
    """执行层节点：并发写所有章节（每章一个 agent，信号量限流）。

    每次重写章节都重置 structure_round —— 结构闸的"轮次"指的是"第几稿"，
    章节重写就是新一稿；不重置会让第二稿直接撞超轮上限（老图每次 write 都是
    整篇重写所以看不出来）。
    """
    plan = dict(state.get("plan") or {})
    materials = plan.get("_paper_material", "")

    # 四十二期：二十三期 harness 重写时把老图的 research 节点（GitHub / arXiv /
    # 任意网页 / AIHOT 四个工具，产 5-8 份一手资料）整个丢了，只剩主锚论文一条
    # 来源——实测 #709~#716 每篇都只有 1 条来源，审稿"是否有跨来源的横向对比"
    # 根本没法满足。这里在写作之前补一次调研，事实要点并进写作材料。
    # 只在第一稿做；回修重写章节时复用结果，不重复烧钱。
    if not plan.get("_research_done"):
        plan["_research_sources"] = await _gather_research(plan)
        plan["_research_materials"] = _research_materials(plan["_research_sources"])
        plan["_research_done"] = True
        if plan["_research_sources"]:
            _log(f"多方调研: {len(plan['_research_sources'])} 份资料")

    prev_results = list(state.get("section_results") or [])
    mermaid_errors = list(state.get("mermaid_errors") or [])
    review_notes = str(state.get("review_notes") or "")
    section_fixes = list(state.get("review_section_fixes") or [])
    is_bulk = bool(plan.get("_bulk") or RUN_CTX.get("profile") == "bulk" or state.get("mode") == "bulk")

    targets = select_surgical_targets(
        plan=plan,
        prev_results=prev_results,
        review_notes=review_notes,
        section_fixes=section_fixes,
        mermaid_errors=mermaid_errors,
        is_bulk=is_bulk,
    )
    if targets:
        results = await patch_sections(plan, prev_results, targets, materials)
        log_msg = f"章节局部修订完成: 仅重修 {len(targets)}/{len(results)} 节"
    else:
        # 回修时带上闸/审稿意见：让章节 agent 知道这轮要修什么
        fixes = "\n".join(f"- {e}" for e in mermaid_errors)[:1500]
        notes = review_notes[:800]
        results = await write_sections(plan, materials, fix_hint=f"{fixes}\n{notes}".strip())
        log_msg = f"章节并发写作完成: {len([r for r in results if r.get('md')])}/{len(results)} 节"
    return {
        "plan": plan,
        "section_results": results,
        "review_section_fixes": [],
        "structure_round": 0,
        "log": [log_msg],
    }


async def assemble_node(state: dict) -> dict:
    """汇总层节点：拼成整篇 + 插入论文原图（下载暂存，给宿主推）。"""
    plan = state.get("plan") or {}
    results = state.get("section_results") or []
    topic_date = state.get("topic_date") or dt.date.today().isoformat()
    generated_at = dt.datetime.now().isoformat(timespec="seconds")

    # 先拼正文（不含参考资料），据此判定哪些辅助论文真被引用，再定 sources
    body_md = assemble(plan, results, [], topic_date, generated_at, queue_slot=state.get("queue_slot") or "pipeline")
    sources = _plan_sources(plan, draft=body_md)
    draft = assemble(plan, results, sources, topic_date, generated_at, queue_slot=state.get("queue_slot") or "pipeline")

    # 配图占位替换：把 <!-- FIGURE: xxx --> 换成真实 markdown 图（推图在宿主做，先用 raw URL）
    draft, figure_note = await _inject_figures(draft, plan)
    # 图 + 表合计不足 3 个时再补一张自绘结构图（图的下界已由 _inject_figures 保证）
    _imgs = len(re.findall(r"!\[[^\]]*\]\([^)]+\)", draft))
    _tbls = len(re.findall(r"(?m)^\|[^\n]*\|\s*$\n\|[\s:|-]+\|\s*$", draft))
    if _imgs + _tbls < 3:
        import json as _json2
        import time as _time2
        from pathlib import Path as _Path2

        from .charts import stage_outline as _stage_outline

        _extra = _stage_outline(plan.get("slug") or "chart", draft)
        if _extra:
            _it = (_json2.loads(_extra).get("staged") or [{}])[0]
            _img_url = _it.get("url") or _it.get("raw_url")
            if _img_url:
                _cap = str(_it.get("caption") or "")
                _img = f"![{_cap}]({_img_url})\n\n*{_cap}*"
                _m = re.search(r"^(## .*?)\n", draft, re.M)
                _pos = _m.end() if _m else 0
                draft = draft[: _pos] + "\n" + _img + "\n" + draft[_pos:]
                _pend = _Path2("/data/pipeline/figures/_pending")
                _pend.mkdir(parents=True, exist_ok=True)
                (_pend / f"{plan.get('slug') or 'chart'}-extra-{int(_time2.time())}.json").write_text(_extra, encoding="utf-8")
                _log("图+表不足 3 个，补一张自绘结构图")

    # 确定性后处理（10ms、零 LLM 成本）：表编号连续化 + Mermaid 中文节点自动加引号 + 清理悬空引导句与残留占位
    draft = postprocess_draft(draft)

    _heads = [str((s or {}).get("heading") or "") for s in (plan.get("sections") or [])]
    try:
        _dbg = Path("/data/blog/data/pipeline/debug")
        _dbg.mkdir(parents=True, exist_ok=True)
        _dp = _dbg.joinpath(f"draft-{int(dt.datetime.now().timestamp())}.md")
        _dp.write_text("<!-- PLAN HEADS: " + " | ".join(_heads) + " -->", encoding="utf-8")
        with _dp.open("a", encoding="utf-8") as _f:
            _f.write(chr(10) + draft)
    except Exception:
        pass

    return {
        "draft_md": draft,
        "mermaid_errors": [],
        "log": [f"汇总成稿: {len(results)} 节" + (f"，{figure_note}" if figure_note else ""),
                "章节顺序: " + " / ".join(_heads)],
    }


def _plan_sources(plan: dict, draft: str = "") -> list[dict]:
    """从计划里凑来源（主锚 + 辅助论文的 arXiv 页）。

    draft 非空时只保留正文真的引用过的论文：二十三期实测审稿连续扣分
    "sources 里列的辅助论文正文完全未引用"——列了不引用比不列更糟。
    """
    src = []
    ap = plan.get("anchor_paper") or {}
    aid = str(ap.get("arxiv_id") or plan.get("_paper_arxiv_id") or "").strip()
    body = draft or ""

    def _cited(pid: str) -> bool:
        # 正文里出现论文号（去点）或标题片段即视为已引用
        plain = pid.replace(".", "")
        return pid in body or plain in body

    if aid:
        # 主锚永远列：它定义了本文主题，没引用也必须在来源里（审稿认它）
        src.append({"name": f"主锚论文 {aid}", "url": f"https://arxiv.org/abs/{aid}"})
    for s in (plan.get("support_papers") or [])[:4]:
        sid = str(s or "").strip()
        if not sid:
            continue
        if draft and not _cited(sid):
            continue  # 未引用就不列，保持来源与正文一致
        src.append({"name": f"辅助论文 {sid}", "url": f"https://arxiv.org/abs/{sid}"})

    # 四十二期：多方调研到的 GitHub / 官方文档 / 技术博客一并进参考资料。
    # 这类来源不做"引用才列"过滤——它们是"这篇还参考了哪些一手材料"，
    # 老图（#680 那批 8 条来源）也是全列；审稿只认"参考资料段逐条带 URL"。
    for s in plan.get("_research_sources") or []:
        url = str(s.get("url") or "").strip()
        if not url or any(x.get("url") == url for x in src):
            continue
        src.append({"name": str(s.get("name") or url)[:120], "url": url})
    return src


async def _inject_figures(draft: str, plan: dict) -> tuple[str, str]:
    """把规划里的 paper 图占位替换成真实 markdown 图片。

    流程（容器内做不了 git）：stage_figures 下载到共享卷 → manifest 落
    _pending/ → 宿主 cron push_figures_watch.sh 推 My_image → raw URL 变 200。
    推送失败时 raw URL 404，宿主侧 _failed/ 留档可人工重推。
    """
    import json as _json

    from .paper_tools import stage_figures

    # 按章节顺序建占位符映射：slug 相同，同 caption 出现在多节时按序消耗
    by_cap: dict[str, list[dict]] = {}
    for s in plan.get("sections") or []:
        f = s.get("figure") or {}
        if f.get("kind") == "paper" and f.get("source_url"):
            cap = str(f.get("caption") or "")
            by_cap.setdefault(cap, []).append(
                {"url": f["source_url"], "name": f.get("name") or f"fig{len(by_cap)}", "caption": cap}
            )
    if not by_cap:
        # 论文没有可抓取配图 → 用正文里数据最密的表格自绘一张（用户允许自己生成）
        from .charts import stage_chart as _stage_chart

        _man = _stage_chart(plan.get("slug") or "chart", draft)
        if not _man:
            return draft, ""
        _log("论文无可引用配图，改用正文表格自绘数据图")
        items: list[dict] = []
        manifest = _man
        try:
            data = _json.loads(manifest)
        except Exception as exc:
            _log(f"自绘配图清单解析失败: {exc}")
            return draft, ""
        staged = data.get("staged") or []
        failed: list = []
    else:
        items = [it for group in by_cap.values() for it in group]
        manifest = stage_figures(plan.get("slug") or "fig", _json.dumps(items))
        try:
            data = _json.loads(manifest)
        except Exception as exc:
            _log(f"配图清单解析失败，跳过论文原图: {exc}")
            return draft, ""
        staged = data.get("staged") or []
        failed = data.get("failed") or []
    if not staged:
        # 推图失败也要有图：直接引用论文原图地址（arXiv 允许热链）
        plan_figs = [
            (str((s.get("figure") or {}).get("caption") or ""), str((s.get("figure") or {}).get("source_url") or ""))
            for s in (plan.get("sections") or [])
            if (s.get("figure") or {}).get("kind") == "paper" and (s.get("figure") or {}).get("source_url")
        ]
        if plan_figs:
            cap0, url0 = plan_figs[0]
            img0 = f"![{cap0}]({url0})\n\n*{cap0}*" if cap0 else f"![]({url0})"
            m0 = re.search(r"^(## .*?)\n", draft, re.M)
            pos = m0.end() if m0 else 0
            draft = draft[:pos] + "\n" + img0 + "\n" + draft[pos:]
            _log("推图失败，改用论文原图直链兜底")
            return draft, f"论文原图全部下载失败（{len(failed)}），已用直链兜底"
        # 论文本身没有可引用配图 → 用正文数据表自绘一张（用户允许自己生成）
        from .charts import stage_chart as _stage_chart
        _man = _stage_chart(plan.get("slug") or "chart", draft)
        if _man:
            staged = _json.loads(_man).get("staged") or []
            manifest = _man
            _log("论文无可引用配图，改用正文表格自绘数据图")
        if not staged:
            return draft, (f"论文原图全部下载失败（{len(failed)}）" if failed else "")

    # 逐张替换占位符：先精确匹配 caption，再按 caption 前缀定位章节插到节末兜底
    used: set[int] = set()
    def _fig_name(cap: str) -> str:
        for it in items:
            c = str(it.get("caption") or "")
            if c and cap and (c.startswith(cap[:60]) or cap.startswith(c[:60])):
                return str(it.get("name") or "")
        return ""

    used_heads: set[str] = set()
    for item in staged:
        cap = str(item.get("caption") or "")
        img_u = item.get("url") or item.get("raw_url") or ""
        img_md = f"![{cap}]({img_u})\n\n*{cap}*" if cap else f"![]({img_u})"
        nm = _fig_name(cap)
        tokens = ([f"<!-- FIGURE: {nm} -->"] if nm else []) + ([f"<!-- FIGURE: {cap} -->"] if cap else []) + ["<!-- FIGURE: -->"]
        hit_ph = False
        for tk in tokens:
            if tk in draft:
                draft = draft.replace(tk, img_md, 1)
                used.add(id(item))
                hit_ph = True
                break
        if hit_ph:
            continue
        anc = str(item.get("anchor") or "")
        if anc:
            m = re.search(rf"^## {re.escape(anc)}[^\n]*\n", draft, re.M)
            if m:
                rs = m.end()
                nxt = re.search(r"^## ", draft[rs:], re.M)
                re_ = rs + (nxt.start() if nxt else len(draft) - rs)
                block = draft[rs:re_]
                last_tbl = -1
                for li, ln in enumerate(block.split("\n")):
                    if ln.startswith("|"):
                        last_tbl = li
                pos = rs + (len("\n".join(block.split("\n")[: last_tbl + 1])) if last_tbl >= 0 else 0)
                draft = draft[:pos] + "\n" + img_md + "\n" + draft[pos:]
                used.add(id(item))
                continue
        hit = False
        for sec in plan.get("sections") or []:
            f = sec.get("figure") or {}
            fc = str(f.get("caption") or "")
            if f.get("kind") != "paper" or not fc:
                continue
            # 推图清单把图注截到 160 字，整串比较永远不相等，按前 60 字认亲
            if not (fc.startswith(cap[:60]) or cap.startswith(fc[:60])):
                continue
            head = str(sec.get("heading") or "")
            if head in used_heads:
                continue
            m = re.search(rf"^## {re.escape(head)}[^\n]*\n(.*?)(?=^## |\Z)", draft, re.M | re.S)
            if m:
                draft = draft[: m.end(1)] + "\n\n" + img_md + "\n" + draft[m.end(1) :]
                hit = True
                used_heads.add(head)
            break
        if not hit:
            _log(f"配图未找到插入位置（可能被后续回修改掉）：{cap[:40]}")

    # 最后一道保险：整篇仍然一张图都没有 → 把第一张挂到首节
    if staged and "![" not in draft:
        first = staged[0]
        cap0 = str(first.get("caption") or "")
        url0 = first.get("url") or first.get("raw_url") or ""
        img0 = f"![{cap0}]({url0})\n\n*{cap0}*" if cap0 else f"![]({url0})"
        m0 = re.search(r"^(## .*?)\n", draft, re.M)
        pos = m0.end() if m0 else 0
        draft = draft[:pos] + "\n" + img0 + "\n" + draft[pos:]
        _log("配图兜底：挂到首节")

    # 清掉没被替换的占位注释（论文图抓取失败会残留），属发表级瑕疵
    draft = re.sub(r"(?m)^[ \t]*<!--\s*FIGURE:[^\n]*?-->[ \t]*\n?", "", draft)

    # 排队待宿主推图床：容器里没有 git，宿主脚本也不在容器挂载内
    # （容器只挂 /data/blog/data → /data），所以容器侧只负责把 manifest
    # 落进共享卷的 _pending/，宿主 cron（push_figures_watch.sh，每 2 分钟）
    # 逐个推送并移到 _done/。推送与出稿解耦，不再依赖容器能看到钩子。
    import time as _time

    pend = Path("/data/pipeline/figures/_pending")
    pend.mkdir(parents=True, exist_ok=True)
    mf = pend / f"{plan.get('slug') or 'fig'}-{_time.strftime('%Y%m%d-%H%M%S')}.json"
    mf.write_text(manifest, encoding="utf-8")
    note = f"论文原图 {len(staged)} 张已排队待推图床（宿主 cron 2 分钟内处理）"

    if failed:
        _log(f"{len(failed)} 张论文图下载失败")
    return draft, note


# ---------------------------------------------------------------------------
# 回检层：超字数/超轮 → 回规划重来（复用 retry）；review 不过 → 回重写
# ---------------------------------------------------------------------------


def _route_harness_check(state: dict) -> Literal["sections", "review", "retry", "failed"]:
    """把老图的结构闸路由适配到 harness（老图返回 "write"，harness 里是 "sections"）。"""
    r = _route_after_mermaid(state)
    return "sections" if r == "write" else r  # type: ignore[return-value]


def _route_harness_review(state: dict) -> Literal["sections", "enqueue", "retry", "failed", "rework_fix", "review"]:
    """审稿 revise 适配：老图返回 "write" → harness 重写章节。

    回炉模式没有 plan（没有章节可分包），只能整篇重写——走老图的 write。
    三十期：老图新增 "review" 自环（审稿服务不可用 → 原地重试），
    这里原样透传，不映射成 sections——审稿抖动不该触发章节重写。
    """
    r = _route_after_review(state)
    if r == "write":
        if state.get("rework_file"):
            return "rework_fix"
        return "sections"
    return r  # type: ignore[return-value]


async def rework_fix_node(state: dict) -> dict:
    """回炉模式的整篇修：没有规划（无章节可分包），只能拿闸/审稿意见整篇重写。

    直接复用老图的 write 节点——它读 state["draft_md"] + mermaid_errors +
    review_notes 做修订，不依赖 plan。
    """
    from .graph import write as _legacy_write

    _log("回炉修：无规划可分包，按闸/审稿意见整篇修订")
    out = await _legacy_write(state)  # type: ignore[arg-type]
    return out


def build_harness_graph():
    """harness 版主图（在老图基础上把 write 拆成 plan/sections/assemble 三段）。"""
    from langgraph.graph import END, START, StateGraph

    from .graph import PipelineState

    def _route_entry(state: dict) -> Literal["check", "plan"]:
        """回炉模式：已有底稿就跳过规划+写作，直进结构闸（闸→审→发短链）。

        二十四期末补：harness 以前没有这个入口分支，传 rework_file 会被
        无视、白跑一遍完整选题流程。
        """
        if state.get("rework_file") and state.get("draft_md"):
            return "check"
        return "plan"

    def _route_check(state: dict) -> Literal["sections", "review", "retry", "failed", "rework_fix"]:
        """结构闸路由：老图 "write" → harness 重写章节。

        回炉模式（无 plan、无章节可分包）→ rework_fix 整篇修。
        """
        r = _route_harness_check(state)
        if r == "sections" and state.get("rework_file"):
            return "rework_fix"
        return r

    builder = StateGraph(PipelineState)
    builder.add_node("plan", plan_node)
    builder.add_node("sections", write_sections_node)
    builder.add_node("assemble", assemble_node)
    builder.add_node("rework_fix", rework_fix_node)   # 回炉整篇修（无规划时用）
    builder.add_node("check", check_mermaid)      # 复用二十二期字数/标题/mermaid 闸
    builder.add_node("review", review)            # 复用二十期审稿（含 85 分门槛）
    builder.add_node("retry", retry)              # 复用二十一期回炉
    builder.add_node("failed", failed)
    builder.add_node("enqueue", enqueue)
    builder.add_node("publish", publish)

    builder.add_conditional_edges(START, _route_entry, {"check": "check", "plan": "plan"})
    builder.add_edge("plan", "sections")
    builder.add_edge("sections", "assemble")
    builder.add_edge("assemble", "check")
    builder.add_conditional_edges(
        "check", _route_check,
        {"sections": "sections", "review": "review", "retry": "retry", "failed": "failed",
         "rework_fix": "rework_fix"},
    )
    builder.add_conditional_edges(
        "review", _route_harness_review,
        # 审稿 revise → 回章节重写（不是整篇重写！只重写被判不合格的章节更省）
        # 三十期：review 自环 = 审稿服务不可用时原地重试，不动稿件
        {"sections": "sections", "enqueue": "enqueue", "retry": "retry", "failed": "failed",
         "rework_fix": "rework_fix", "review": "review"},
    )
    builder.add_edge("rework_fix", "check")   # 修完回闸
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
) -> dict:
    """跑一次 harness（返回最终 state）。recent_titles/lesson_history 供规划层查重。

    rework_file 非空 = 回炉：拿存量稿做底稿，跳过规划层直接进汇总/回检
    （闸→审→发短链）。二十四期末补：以前这个参数在 state 里占了位但
    从没被使用，harness 模式传 rework 会被静默忽略、白跑一遍完整流程。
    """
    graph = build_harness_graph()
    initial: dict[str, Any] = {
        "mode": mode,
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
        "rework_file": rework_file,
        "hotspot_id": None,
        "failed_reason": "",
        "log": [],
        # harness 专用中间态
        "plan": {},
        "section_results": [],
    }
    # 回炉：读底稿，从 frontmatter 取 topic/direction（老图 run_pipeline 同款逻辑）
    if rework_file:
        p = Path(rework_file)
        if not p.is_file():
            raise FileNotFoundError(f"回炉文件不存在: {rework_file}")
        initial["draft_md"] = p.read_text(encoding="utf-8")
        fm, _ = _parse_frontmatter(initial["draft_md"])
        initial["topic"] = str(fm.get("title") or p.stem)
        initial["direction"] = str(fm.get("summary") or "")[:300]
        _log(f"回炉模式: {p.name}（{initial['topic'][:40]}）")
    # 查重清单自己查（已发布 DB + 队列存稿），不靠调用方传——二十一期修的
    # "同题 5 变体堆积"能力不能因为换了入口就丢。
    # 注意：这里曾被重复定义的第二份 run_harness 覆盖成"用调用方传入的空字符串"，
    # 导致去重清单长期为空、撞题频发（10-14 用户报障根因）。只保留这一份。
    global _PLAN_CTX
    _recent_titles = recent_titles or await recent_titles_for_dedupe()
    _lesson_history = lesson_history or await recent_titles_for_dedupe(limit=40)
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
            "profile": "bulk" if (bulk_topic or mode == "bulk") else "",
            "recent_titles": _recent_titles,
        }
    )
    try:
        return await graph.ainvoke(initial)
    finally:
        RUN_CTX.reset_task_ctx(ctx_token)
        if not bulk_topic and mode != "bulk":
            _PLAN_CTX = {}


# 规划层的查重上下文（模块级旁路：PipelineState 没这几个键，塞进去会触发
# LangGraph 的 unknown-key 警告/报错；单飞锁保证并发不会互相污染）
_PLAN_CTX: dict[str, Any] = {}