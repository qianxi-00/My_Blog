"""高产档（bulk）：给定论文直接成稿，跳过选题检索。

选题由 /data/blog/scripts/harvest_topics.py 预采集进 hotspot_topic_bank，
worker 领到 job 后调用这里：fetch_paper 读全文 → 一次 LLM 出 6-7 节计划 →
复用现有 sections/assemble/check/review/publish 节点。
"""
from __future__ import annotations

import asyncio
import json
import re
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage

from .graph import _extract_json, _llm, _log
from .paper_tools import clean_figure_caption, extract_paper_links, fetch_paper
from .planner import ensure_table_quota, normalize_structure, trim_figures

BULK_MIN_CHARS = 3800
BULK_TARGET_CHARS = 4800
BULK_MAX_MERMAID = 4

BULK_PLAN_PROMPT = """你是 AI 技术博客的主编。根据给定论文或一手技术资料，产出可直接执行的写作计划（JSON）。

硬约束：
1. 标题 ≤ 26 个汉字，单句，不要「主标题：副标题」两段式，不要堆修饰词。
2. slug 用小写 kebab-case（英文，≤40 字符），禁止 auto / placeholder。
3. sections 6-7 节，按阅读顺序：导语 → 背景与问题 → 机制拆解（1-2 节）→ 横向对比或工程账 → 风险与局限 → 结论。
   导语 180-260 字，其余每节 700-1000 字，各节 target_chars 合计 4200-5500。
4. 每节 figure 只能是 "mermaid"、"table" 或 "none"；全篇须保证「图片 + 真表格 >= 3 个」且至少 2 张表、至少 2 张不重复的 mermaid；mermaid_draft 必须单行，节点文本一律不要出现双引号（写成 A[安全滤网] --> B[执行器]），节点之间用分号，否则整段 JSON 会因为未转义引号而作废；且至少 2 节的 figure 必须是 none（留给原图或自绘数据图，正文写 <!-- FIGURE: 图注 --> 占位）。
5. 若输入材料里给了候选配图，请在 figure_captions 数组里按顺位为前 2 张图给出简洁、完整的中文自述图注（每条 ≤ 45 汉字，禁止半截英文截断）。
6. 内容必须来自给定一手资料：机制/产品怎么设计、代价是什么、和别的做法差在哪；资料没给的读数不要编。
7. primary_category 只能是 AI基础设施 / AI模型 / AI产品 / AI应用 / AI安全 之一。
8. topic_tag 从这些里选一个：模型发布、推理与部署、多模态、Agent与工具、开源生态、行业与商业、研究论文、训练与数据、安全与对齐、评测与基准。

只输出 JSON：
{"title":"...","slug":"...","summary":"120 字内摘要","goal":"本文要回答的核心问题","primary_category":"AI模型","topic_tag":"研究论文","figure_captions":["图1中文图注","图2中文图注"],"sections":[{"heading":"导语","purpose":"...","target_chars":220,"key_points":["...","..."],"figure":{"kind":"none","caption":"","mermaid_draft":""}}]}"""


def _escape_ctrl_in_strings(text: str) -> str:
    """把 JSON 字符串字面量里的裸换行/制表符转义。

    模型写 mermaid_draft 时常直接换行（A --> B 折成多行），严格 JSON 会解析失败；
    _extract_json 的修复对「字符串内换行」无能为力，所以先就地转义。
    """
    out: list[str] = []
    in_str = False
    esc = False
    for ch in text:
        if in_str:
            if esc:
                out.append(ch)
                esc = False
                continue
            if ch == chr(92):
                out.append(ch)
                esc = True
                continue
            if ch == chr(34):
                in_str = False
                out.append(ch)
                continue
            if ch == chr(10):
                out.append(chr(92) + 'n')
                continue
            if ch == chr(13):
                out.append(chr(92) + 'r')
                continue
            if ch == chr(9):
                out.append(chr(92) + 't')
                continue
            out.append(ch)
            continue
        if ch == chr(34):
            in_str = True
        out.append(ch)
    return ''.join(out)


def _strip_mermaid_draft_fields(text: str) -> str:
    """确定性降级：清空 JSON 中的 mermaid_draft 字符串值并清理尾逗号。

    模型在 mermaid_draft 里写 A["中文"] --> B["中文"] 时未转义双引号，
    会让严格 JSON 解析崩溃；清空 mermaid_draft 即可无损保留其余所有章节计划，
    写作层会按章节 purpose/caption 自行画出合规 mermaid。
    """
    cleaned = re.sub(
        r'("mermaid_draft"\s*:\s*)"(?:.*?)"(?=\s*(?:\}|,\s*"[A-Za-z_][A-Za-z0-9_]*"\s*:))',
        r'\1""',
        text,
        flags=re.S,
    )
    # 兜底清理 JSON 尾逗号（如 },] 或 ",}）
    cleaned = re.sub(r",(\s*[}\]])", r"\1", cleaned)
    return cleaned


def parse_plan_json_with_fallback(raw: str) -> tuple[dict[str, Any], bool]:
    """解析计划 JSON：优先直接解析，失败时剥离 mermaid_draft 字段再解析。

    返回 (plan_dict, used_mermaid_strip_fallback)。
    """
    try:
        return _extract_json(_escape_ctrl_in_strings(raw)), False
    except Exception:
        stripped = _strip_mermaid_draft_fields(raw)
        return _extract_json(_escape_ctrl_in_strings(stripped)), True


FIG_RE = re.compile(r"^- \[score=(\d+)\] (\S+)\s*$\n\s*图注: (.+)$", re.M)


def _parse_figures(material: str) -> list[dict]:
    """从 fetch_paper 的「候选配图」清单里取可用原图（栅格图优先于 svg）。"""
    out = []
    for m in FIG_RE.finditer(material):
        score, url, cap = int(m.group(1)), m.group(2).strip(), clean_figure_caption(m.group(3), max_len=160)
        raster = url.lower().endswith((".png", ".jpg", ".jpeg", ".webp"))
        out.append({"score": score + (3 if raster else 0), "url": url, "caption": cap})
    out.sort(key=lambda x: -x["score"])
    return out


def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", str(text or "")).strip()


def _fetch_web_article(url: str) -> str:
    """抓取非 arXiv 选题（如 AIHOT 产品/开源/模型发布）的一手原文页面要点与内嵌链接。"""
    import html as _html
    import httpx

    if not url or not url.startswith(("http://", "https://")):
        return ""
    try:
        r = httpx.get(
            url,
            headers={"User-Agent": "qianxi-blog-hotspot-pipeline/1.0"},
            timeout=httpx.Timeout(15.0, connect=6.0),
            follow_redirects=True,
        )
        if r.status_code != 200 or not r.text:
            return ""
        doc = r.text
        links = extract_paper_links(doc, limit=6)
        body = re.sub(r"(?is)<(script|style|nav|footer|header|noscript)[^>]*>.*?</\1>", " ", doc)
        body = re.sub(r"(?s)<[^>]+>", "\n", body)
        body = _html.unescape(body)
        lines = [re.sub(r"\s+", " ", ln).strip() for ln in body.splitlines()]
        kept = [ln for ln in lines if len(ln) >= 24][:120]
        text = "\n".join(kept)[:8500]
        if links:
            text += "\n\n## 原文内嵌链接（代码/模型/论文）\n" + "\n".join(f"- {u}" for u in links)
        return text
    except Exception as exc:  # noqa: BLE001
        _log(f"[bulk] fetch_web 失败 {url[:60]}: {str(exc)[:100]}")
        return ""


async def plan_from_paper(topic: dict[str, Any], recent_titles: str = "") -> dict[str, Any]:
    """给定 bank 里的选题（arXiv / HF Daily / AIHOT 精选），读一手全文并产出 bulk 档写作计划。"""
    source = str(topic.get("source") or "arxiv_list").strip().lower()
    raw_ext = str(topic.get("external_id") or "").strip()
    is_arxiv = bool(re.fullmatch(r"\d{4}\.\d{4,5}(?:v\d+)?", raw_ext))
    aid = raw_ext if is_arxiv else ""
    topic_url = str(topic.get("url") or "").strip()
    title = _clean(topic.get("title"))
    abstract = _clean(topic.get("abstract"))[:2500]
    material = ""
    if aid:
        try:
            material = await asyncio.to_thread(fetch_paper, aid)
        except Exception as exc:  # noqa: BLE001
            _log(f"[bulk] fetch_paper 失败 {aid}: {str(exc)[:120]}")
    elif topic_url:
        material = await asyncio.to_thread(_fetch_web_article, topic_url)

    material = str(material or "")[:12000]
    # 空壳选题快速熔断：既未抓到有效全文（或仅返回失败/无HTML提示），又缺足够摘要 → 1 秒跳过，不浪费 3 轮 LLM 重试
    no_fulltext = (
        not material
        or material.startswith(("论文抓取失败", "不是有效的 arXiv", "[无HTML版"))
        or len(material) < 220
    )
    if no_fulltext and len(abstract) < 150:
        raise RuntimeError(f"空壳选题（无有效全文且摘要仅 {len(abstract)} 字，快速跳过）: {raw_ext} {title[:40]}")

    if not material:
        material = f"（未取到全文，仅有摘要）{abstract}"

    dedupe = (
        "近 5 天已发布/在写的标题（不许撞题：不只是不能重复，措辞也要明显不同，"
        "与其中任一条的字面相似度要低于 0.75；撞了就换一个切入角度重写标题）：\n"
        + recent_titles[:2000] + "\n\n"
    ) if recent_titles else ""
    src_header = (
        f"论文 arXiv ID: {aid}\n标题: {title}\n摘要: {abstract}\n\n"
        if aid
        else f"一手来源 ({source}): {topic_url or raw_ext}\n标题: {title}\n摘要与要点: {abstract}\n\n"
    )
    human = (
        src_header
        + dedupe
        + f"一手全文材料（节选，供你判断章节、配图与中文图注）：\n{material[:9000]}\n\n"
        + "请按硬约束产出写作计划 JSON。"
    )
    resp = await _llm(temperature=0.2).ainvoke(
        [SystemMessage(content=BULK_PLAN_PROMPT), HumanMessage(content=human)]
    )
    content = resp.content if isinstance(resp.content, str) else str(resp.content)
    try:
        plan = _extract_json(_escape_ctrl_in_strings(content))
    except Exception as exc_first:  # noqa: BLE001
        # 模型偶尔在 mermaid 里写未转义双引号，重问一次比整篇作废便宜
        _log(f"[bulk] 计划 JSON 解析失败，重问一次: {str(exc_first)[:80]}")
        content2 = ""
        try:
            resp2 = await _llm(temperature=0.0).ainvoke([
                SystemMessage(content=BULK_PLAN_PROMPT),
                HumanMessage(content=human),
                HumanMessage(
                    content=(
                        "你上一次的输出不是合法 JSON：" + str(exc_first)[:120] + "。"
                        "请重新只输出 JSON，任何字符串内不得出现未转义的双引号；"
                        "mermaid_draft 用 A[节点] --> B[节点] 这种不带引号的写法。"
                    )
                ),
            ])
            content2 = resp2.content if isinstance(resp2.content, str) else str(resp2.content)
            plan = _extract_json(_escape_ctrl_in_strings(content2))
        except Exception as exc_second:  # noqa: BLE001
            # 第 3 层确定性降级：剥离含未转义引号的 mermaid_draft 再解析（先试第 2 稿，再试第 1 稿）
            plan = None  # type: ignore[assignment]
            for label, candidate in (("第2稿", content2), ("第1稿", content)):
                if not candidate:
                    continue
                try:
                    plan, _ = parse_plan_json_with_fallback(candidate)
                    _log(f"[bulk] 计划 JSON 第 3 层降级成功（剥离 {label} mermaid_draft）")
                    break
                except Exception:
                    continue
            if not isinstance(plan, dict):
                raise RuntimeError(f"[bulk] 计划 JSON 解析失败: {str(exc_second)[:160]}") from exc_second

    plan.setdefault("title", title[:26])
    plan.setdefault("slug", re.sub(r"[^a-z0-9]+", "-", str(title).lower())[:40].strip("-") or f"topic-{re.sub(r'[^a-z0-9]+', '-', raw_ext.lower()).strip('-')[:24]}")
    plan.setdefault("summary", abstract[:200])
    plan.setdefault("goal", title)
    plan.setdefault("primary_category", "AI产品" if source == "aihot" else "AI模型")
    plan.setdefault("topic_tag", "开源生态" if source == "aihot" else "研究论文")
    secs = plan.get("sections") or []
    # 标题撞车硬拦截：模型偶尔忽略提示词，这里按字面相似度兜一次
    _recent = [t.strip() for t in (recent_titles or "").splitlines() if t.strip()]
    if _recent:
        import difflib
        _t0 = str(plan.get("title") or "")
        _worst = max(((difflib.SequenceMatcher(None, _t0, rt).ratio(), rt) for rt in _recent), default=(0.0, ""))
        if _worst[0] >= 0.75:
            try:
                _r2 = await _llm(temperature=0.7).ainvoke([
                    HumanMessage(content=(
                        "原标题：" + _t0 + "\n与已发布标题「" + str(_worst[1])[:40] + "」太像（相似度 %.2f）。" % _worst[0]
                        + "只输出一个新标题：不超过 22 字，中文，具体到方法或结论，不要序号、不要书名号、不要引号。"
                    )),
                ])
                _nt = str(_r2.content if isinstance(_r2.content, str) else _r2.content).strip().strip(chr(34)).splitlines()[0].strip()
                if _nt and len(_nt) <= 40 and _nt != _t0:
                    _log("[bulk] 标题撞车（%.2f）已改：%s → %s" % (_worst[0], _t0[:18], _nt[:18]))
                    plan["title"] = _nt
            except Exception as _exc:  # noqa: BLE001
                _log("[bulk] 改标题失败: " + str(_exc)[:80])
    if not isinstance(secs, list) or len(secs) < 4:
        raise RuntimeError(f"[bulk] 计划章节数异常: {len(secs) if isinstance(secs, list) else type(secs)}; keys={list(plan.keys())}; head={content[:300]}")
    plan["sections"] = secs
    plan["target_chars"] = int(sum(int(s.get("target_chars") or 0) for s in secs) or BULK_TARGET_CHARS)
    plan["_paper_material"] = material
    plan["_paper_arxiv_id"] = aid
    if topic_url and not aid:
        plan["_anchor_url"] = topic_url
        plan["_anchor_name"] = title[:80]
    plan["_bulk"] = True

    plan = trim_figures(plan, max_mermaid=BULK_MAX_MERMAID)
    plan = normalize_structure(plan)
    plan = ensure_table_quota(plan, minimum=2)  # 结构闸要求 ≥2 张真表格

    # 每篇必须带真实图片：把论文原图挂到 kind=none 的章节上（优先使用规划层给出的完整中文图注）
    zh_caps = [
        clean_figure_caption(str(c), max_len=90)
        for c in (plan.get("figure_captions") or [])
        if str(c or "").strip()
    ]
    figs = _parse_figures(material)
    slots = [i for i, s in enumerate(plan["sections"]) if str((s.get("figure") or {}).get("kind")) == "none"]
    if not figs or not slots:
        # 论文/新闻没有可抓取的配图（无 HTML 版 / 无图位）→ 不再跳题，
        # 由注入层用正文里数据最密的表格自绘一张图顶上
        plan["_chart_fallback"] = True
        figs = []
    placed = 0
    for k, idx in enumerate((slots if figs else [])[:2]):
        if k >= len(figs):
            break
        cap_final = zh_caps[k] if k < len(zh_caps) and len(zh_caps[k]) >= 6 else figs[k]["caption"]
        plan["sections"][idx]["figure"] = {
            "kind": "paper",
            "source_url": figs[k]["url"],
            "caption": cap_final,
            "name": "fig%d" % (k + 1),
        }
        placed += 1
    plan["_figures"] = figs[:placed]
    _log("[bulk] 论文原图 %d 张（候选 %d）" % (placed, len(figs)))
    return plan
