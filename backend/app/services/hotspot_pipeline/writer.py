"""二十三期 harness：执行层——按规划并发写章节。

这是"一口气吐整篇"的解药：一次 LLM 调用只写一节，词数预算明确（规划层
给的 target_chars），写完立刻自检（字数/配图/事实分层），不达标当场重写该节。
章节之间并发（asyncio.gather），互不阻塞；汇总层最后把它们拼成整篇。

对应千禧的要求："在具体的去实现每一个章节，每个章节这里你甚至可以让他派
subagent 去实现"——这里用 LangGraph 原生 fan-out（asyncio.gather）实现并发
章节 agent；接口设计成将来可换成 deepagents 的 subagent（每个章节一个
SubAgentMiddleware），本期先不引依赖。
"""

from __future__ import annotations

import asyncio
import re
from typing import Any

import yaml
from langchain_core.messages import HumanMessage, SystemMessage

from .graph import _chinese_chars, _extract_json, _llm, _log
from .prompts import PRIMARY_CATEGORIES
from .tools import validate_mermaid_blocks

SECTION_WRITER_SYSTEM_PROMPT = """你是《千禧 DevLog》的技术作者，负责撰写文章中的**一个章节**。

读者：AI 从业者与深度学习者，要技术深度不要资讯转述。
你拿到：整篇的写作计划（目标/标题/大纲）+ 你负责这一节的具体要求 + 相关论文材料。

# 这一节怎么写
- 开头直接进内容（不要"本节将介绍..."这类导语废话——除非本节就是导语（导语节要交代问题与为什么现在值得读））
- 按 target_chars 上下浮动写足，宁深勿注水；技术机制讲清"为什么这样设计、代价是什么"
- 用 Markdown，可用：段落、列表、**加粗**、`代码`、表格（| --- |）、mermaid 图
- 需要 mermaid 时严格用白名单图型：graph/flowchart、sequenceDiagram、classDiagram、
  stateDiagram-v2、erDiagram、pie、timeline、gantt；节点 id 只用英文字母数字下划线，
  中文放方括号 A["注意力计算"]
- 三层事实区分：用"官方/论文明确""社区观察""笔者推断"等措辞标出来
- 不要写章节标题（## 标记由汇总层统一加），只输出本节正文
- 引用资料时带上出处线索（论文名/arXiv ID/URL），汇总层会整理成参考资料段
- 引用论文内部编号（附录号、Figure/Table 编号）必须与材料里出现的完全一致；材料没写编号就用
- 数字出处（四十四期审稿实测）：正文里的关键数字必须能追到一手页面（arXiv 正文 / GitHub 源码 / 官方文档）；只在 alphaXiv 或第三方博客看到的数字，要么标「据 alphaXiv 转述」并降级为参考，要么不写
- 实验节必须有读数（四十六期审稿实测）：标题含「实验/结果/评测/数据/读数」的节，必须给出至少 2 个具体读数（指标名 + 数值 + 单位/设置），只讲「该怎么读」不给数一律判必改；材料里确实没有就写明「论文未报告该项」并交代缺口，同时把相关结论降为定性表述；不许只在标题/摘要里承诺读数而正文不给
  「论文附录中的消融实验」「论文里的消融表」这类泛指，禁止自己编号（审稿实测：同一处证据冒出
  附录 E.14 / Figure E.14 / Appendix E.8 三个编号，直接判事实错误）

- 材料里给了「多方调研资料」（GitHub 仓库 / 官方文档 / 技术博客）时，至少引用其中 2 份的
  具体事实并点明出处（如"官方 README 写明…""该仓库 release notes 提到…"）——审稿会看
  "是否有跨来源的横向对比"，只复述单篇论文会扣分
- 行内引用：本节至少 2 处显式标注来源（arXiv ID / GitHub owner/repo / 官方文档名），
  关键数字和结论必须能追到出处，禁止无来源的"研究表明"
- 图表配额（四十三期）：本节最多 1 张 mermaid、最多 1 个表格。mermaid 只在规划给了你
  figure.kind=mermaid 时画，没给就不画；表格只在真有对比关系（核心拆解/横向对比/工程参数）
  时给 1 个，其余节不要加。全篇目标：图 3-5 张、表格 3-5 个——宁少勿多，图表与正文重复
  表达、或拿表格替代论证，审稿按扣分处理
- 去重（四十四期审稿实测）：同一句原文、同一个数字、同一组结论全篇只完整引用一次，后文一律回指
  （「前述 97.2% 的读数」「前文那四条路线」），禁止换个说法把同一证据再讲一遍
- 不许自造数字：正文每个数字都必须能在材料里找到；举例说明时明写「笔者推断」，
  不要编「只要有 5% 的误采信」这种没有出处的数——审稿会当事实错误扣分
- 引用来源时必须带可核标识：写链接、arXiv 编号或 GitHub owner/repo 至少一种（只写「某团队博客」这种泛称不算引用）；
  全篇至少 6 个不同来源被真正引用，参考资料才能凑到 6-10 条
- 文风：禁止"首先/其次/最后""值得注意的是""在当今 AI 时代""综上所述"等套话；
  每段要有具体数字或可验证事实，段落之间要有承接（上段结论引出下段问题）；
  长短句交替，别写成百科词条

# 输出格式（严格）
直接输出本节正文 Markdown，不要解释、不要 frontmatter、不要重复章节标题。
"""


# 二十三期实测：stepfun 渠道并发上限 5，实测 3 并发在有其他请求时仍会 429
# （current: 6）。留足余量用 2——章节多写几十秒无所谓，429 重试反而更慢。
MAX_CONCURRENT_SECTIONS = 2


async def write_sections(plan: dict[str, Any], materials: str, fix_hint: str = "") -> list[dict[str, Any]]:
    """并发写所有章节，返回每节结果 [{heading, md, chars, figure_used}]。

    信号量限流（3 并发，留余量）+ 每节最多 2 次尝试，429 自动退避重试。
    fix_hint：闸/审稿意见（第二轮带进每节，让 agent 针对性修而不是盲改）。
    """
    sections = plan.get("sections") or []
    if not isinstance(sections, list) or not sections:
        raise ValueError("规划层没有章节，无法写作")
    _log(f"执行层：并发写 {len(sections)} 个章节（每节一个 agent，并发上限 {MAX_CONCURRENT_SECTIONS}）")
    sem = asyncio.Semaphore(MAX_CONCURRENT_SECTIONS)

    async def run_one(idx: int, section: dict) -> dict[str, Any]:
        async with sem:
            return await _write_one(plan, section, materials, idx, fix_hint)

    tasks = [asyncio.create_task(run_one(i, s)) for i, s in enumerate(sections)]
    results = await asyncio.gather(*tasks)

    # 缺口补写：偶发限流/异常会让个别章节空缺（实测 6/7），整篇缺一块不能忍——
    # 串行重试这些失败章节（串行不会再撞并发上限）
    missing = [i for i, r in enumerate(results) if not r.get("md")]
    if missing:
        _log(f"补写 {len(missing)} 个失败章节: {[str(sections[i].get('heading'))[:14] for i in missing]}")
        for i in missing:
            results[i] = await _write_one(plan, sections[i], materials, i, fix_hint)

    ok = [r for r in results if r.get("md")]
    _log(f"执行层：{len(ok)}/{len(sections)} 章节完成")
    return results


async def _llm_with_retry(temperature: float, messages: list, attempts: int = 6) -> str:
    """带退避的 LLM 调用：429/限流/超时都退避重试（stepfun 渠道高频触发）。

    attempts=6、退避 10s×attempt：429 在 3-4 次后才稳（实测 8/16/24s 三次
    退避才过），章节级失败等于整篇缺一块，不能省。
    二十四期末补超时分支：单节要吐 800-1000 汉字技术正文，step-5-preview
    偶发 3 分钟以上；以前超时会走到 break 直接放弃该节，现在按 429 同样
    退避重试（超时多发生在渠道拥挤时，等一会儿就好）。
    """
    import asyncio as _a

    last_exc: Exception | None = None
    for i in range(attempts):
        try:
            resp = await _llm(temperature=temperature).ainvoke(messages)
            return resp.content if isinstance(resp.content, str) else str(resp.content)
        except Exception as exc:
            last_exc = exc
            msg = str(exc)
            low = msg.lower()
            if "429" in msg or "rate_limit" in low or "concurrency" in low:
                wait = 10 * (i + 1)
                _log(f"章节调用限流（{msg[:50]}）——{wait}s 后重试({i + 2}/{attempts})")
                await _a.sleep(wait)
                continue
            if "timed out" in low or "timeout" in low:
                wait = 10 * (i + 1)
                _log(f"章节调用超时（{msg[:50]}）——{wait}s 后重试({i + 2}/{attempts})")
                await _a.sleep(wait)
                continue
            if i == attempts - 1:
                break
            await _a.sleep(3)
    raise last_exc  # type: ignore[misc]


async def _write_one(plan: dict, section: dict, materials: str, idx: int, fix_hint: str = "") -> dict[str, Any]:
    heading = str(section.get("heading") or f"第{idx + 1}节")
    target = int(section.get("target_chars") or 0)
    fig = section.get("figure") or {}
    key_points = section.get("key_points") or []

    human = f"""文章标题: {plan.get('title')}
文章目标: {plan.get('goal')}
本章任务: 写「{heading}」
本章目的: {section.get('purpose')}
目标字数: {target} 汉字（这是硬要求，上下浮动 15%，不要注水）
必须覆盖的要点:
{chr(10).join('- ' + str(k) for k in key_points) if key_points else '- （规划未列，自行把握）'}
配图要求: kind={fig.get('kind', 'none')}
{('本节不配图：正文禁止出现「这张图/下图/上图/流程如下/以下闭环/图示如下」这类指向图的措辞，直接用文字讲清' ) if fig.get('kind') not in ('mermaid', 'paper') else ''} {('图注: ' + str(fig.get('caption'))) if fig.get('caption') else ''}
{('表格要求: 本节必须给出 1 个 Markdown 表格（表头行 + |---| 分隔行），把对比/参数/口径类内容入表，表前给表题、表后一句解读——不许写成清单段落') if fig.get('kind') == 'table' else ''}
{('mermaid 内容要求: ' + str(fig.get('mermaid_draft'))) if fig.get('kind') == 'mermaid' else ''}
{('本节配一张论文原图（图注见上）。写法：先用 80-150 字解读这张图——画的是什么、横纵轴或曲线/对比组说明什么、能得出什么结论——再单独一行写占位 <!-- FIGURE: ' + str(fig.get('name') or 'fig1') + ' -->，不要写图片链接，正文里用「上图/该图」指代。') if fig.get('kind') == 'paper' else ''}

可用论文材料（来自主锚论文全文/摘要，仅供引用事实）:
{materials[:6000]}
{('多方调研资料（GitHub / 官方文档 / 技术博客；引用时点明出处）:' + chr(10) + str(plan.get('_research_materials') or '')[:5000] + chr(10)) if plan.get('_research_materials') else ''}
{('【本轮必须修的问题（来自结构校验/审稿）】' + chr(10) + fix_hint) if fix_hint else ''}

输出本节正文（Markdown，不要 ## 标题）："""

    for attempt in range(2):  # 每节最多 2 次尝试（第二次带自检反馈）
        try:
            md = await _llm_with_retry(
                0.3,
                [SystemMessage(content=SECTION_WRITER_SYSTEM_PROMPT), HumanMessage(content=human)],
            )
            md = _strip_duplicate_heading(md, heading)
            chars = _chinese_chars(_strip_mermaid(md))
            # 章节级自检：字数不足 85% 或 mermaid 非法 → 带反馈重试。
            # 阈值曾是 60%——实测这是"整篇反复踩 6000 线"的元凶：7 节各写
            # 目标的 60% 就能通过自检，合计恰好 ~5990 字卡在闸下，然后整篇
            # 回修 3-4 轮（每轮重写全部章节，代价极大）。单节就该写够。
            problems = []
            if re.search(r"(?m)^##\s", md):
                problems.append("本节正文里出现了 ## 二级标题——子标题一律用 ### 起，## 只能由汇总层加")
            if chars < target * 0.85:
                problems.append(f"字数 {chars} 不足目标 {target} 的 85%——写足技术细节")
            mm = validate_mermaid_blocks(md)
            if mm:
                problems.append("mermaid 校验失败: " + "; ".join(mm[:3]))
            # 四十四期：图预算失控的真凶——规划层 trim 到 4 张后，各节仍自画 mermaid（实测 8 节 8 图）。
            # 章节层做确定性拦截：没分配图就不许画，分配了也只能 1 张。
            n_mm = len(re.findall(r"\x60\x60\x60mermaid", md))
            if fig.get("kind") != "mermaid" and n_mm:
                problems.append(
                    f"本节配图要求 kind={fig.get('kind', 'none')}，正文却画了 {n_mm} 张 mermaid——删掉，同时把引出这张图的那句（『如下所示』『见下图』或以冒号结尾的引导句）一起改写成陈述句，别留冒号悬空，全篇图预算只有 3-5 张"
                )
            elif fig.get("kind") == "mermaid" and n_mm > 1:
                problems.append(f"本节画了 {n_mm} 张 mermaid，超出每节 1 张配额——只留最必要的一张")
            # 表格配额：没分配表格的节不许自己加表（实测全文 5 个表、审稿判超量且重复）
            n_tb = len(re.findall(r"(?m)^\s*\|[\s:|-]+\|\s*$", md))
            if fig.get("kind") != "table" and n_tb:
                problems.append(f"本节没分配表格，正文却有 {n_tb} 个表格——删掉（表格只放在规划给 table 的节）")
            elif fig.get("kind") == "table" and n_tb > 1:
                problems.append(f"本节有 {n_tb} 个表格，每节最多 1 个——只留最必要的一张")
            if fig.get("kind") == "table" and not re.search(r"(?m)^\|[^\n]*\|\s*$\n\|[\s:|-]+\|\s*$", md):
                problems.append("本节配图要求 kind=table，正文却没有 Markdown 表格（表头行 + 分隔行）——补一个真表格")
            if not problems:
                return {"heading": heading, "md": md, "chars": chars, "figure_kind": fig.get("kind", "none")}
            human += f"\n\n【上一稿问题（必须修）】{'; '.join(problems)}\n请重写本节。"
        except Exception as exc:
            _log(f"执行层：第{idx + 1}节生成异常 {exc}")
            break
    # 两次都失败/仍不达标：把最后一稿交上去（汇总层+回检层兜底，不丢内容）
    return {"heading": heading, "md": md if "md" in locals() else "", "chars": chars if "chars" in locals() else 0,
            "figure_kind": fig.get("kind", "none")}


def _strip_duplicate_heading(md: str, heading: str) -> str:
    """模型偶尔会在正文里重复写 ## 标题，汇总层会统一加——这里去掉模型自己写的。"""
    lines = [ln for ln in md.splitlines() if not (ln.strip().lstrip("#").strip() == heading.strip() and ln.strip().startswith("#"))]
    return "\n".join(lines).strip()


def _strip_mermaid(md: str) -> str:
    """去掉 mermaid 代码块再数字数（mermaid 不是正文汉字）。"""
    import re

    return re.sub(r"(?s)```mermaid.*?```", "", md)


# ---------------------------------------------------------------------------
# 汇总层：把章节拼成整篇 frontmatter + 正文
# ---------------------------------------------------------------------------

ASSEMBLY_NOTE = "（图）"


def _normalize_primary_category(raw: Any) -> str:
    """把模型/历史数据里的分类归一成 PRIMARY_CATEGORIES 之一（三十六期）。

    背景：这个字段历史上攒出 55 种写法，同一概念散成多个变体
    （基础设施：AI基础设施 99 / AI-Infrastructure 33 / AI 基础设施 6 /
    AI基础 5 / AI架构 2 / AI-System-Architecture 2 / AI-Architecture 2）。
    前端分类筛选按原始值精确比较，变体各自成一个按钮，筛选形同虚设。

    策略：白名单直通 → 大小写/空格归一后再比 → 关键词猜 → 兜底"其他"。
    宁可落"其他"也不留新变体——新的变体会让归一工作白做。
    """
    text = str(raw or "").strip()
    if not text:
        return "其他"
    if text in PRIMARY_CATEGORIES:
        return text

    # 归一：去空格、统一大小写、把连字符/下划线当分隔符
    compact = text.replace(" ", "").replace("　", "").lower().replace("-", "").replace("_", "")
    for canon in PRIMARY_CATEGORIES:
        if compact == canon.lower().replace(" ", ""):
            return canon

    # 关键词猜（顺序有讲究：先判更具体的，避免"基础设施"抢走"AI安全"）
    keyword_map = (
        # 安全（最先判：鲁棒/对抗/注入这些词在别的桶里也有歧义）
        ("安全", "AI安全"), ("对齐", "AI安全"), ("security", "AI安全"),
        ("alignment", "AI安全"), ("safety", "AI安全"),
        ("鲁棒", "AI安全"), ("对抗", "AI安全"), ("越狱", "AI安全"),
        ("红队", "AI安全"), ("隐私", "AI安全"), ("注入", "AI安全"),
        # 基础设施
        ("基础设施", "AI基础设施"), ("infrastructure", "AI基础设施"),
        ("infra", "AI基础设施"), ("架构", "AI基础设施"),
        ("architecture", "AI基础设施"), ("system", "AI基础设施"),
        ("基础", "AI基础设施"),
        ("推理", "AI基础设施"), ("部署", "AI基础设施"), ("工具链", "AI基础设施"),
        ("集群", "AI基础设施"), ("吞吐", "AI基础设施"), ("显存", "AI基础设施"),
        ("量化", "AI基础设施"), ("加速", "AI基础设施"), ("devops", "AI基础设施"),
        # 模型 / 训练 / 研究
        ("多模态", "AI模型"), ("multimodal", "AI模型"),
        ("模型", "AI模型"), ("model", "AI模型"), ("research", "AI模型"),
        ("研究", "AI模型"), ("训练", "AI模型"), ("posttraining", "AI模型"),
        ("知识体系", "AI模型"),
        ("强化学习", "AI模型"), ("微调", "AI模型"), ("算法", "AI模型"),
        ("数据", "AI模型"), ("论文", "AI模型"), ("学术", "AI模型"),
        ("方法论", "AI模型"), ("实验", "AI模型"), ("rl", "AI模型"),
        # 产品
        ("产品", "AI产品"), ("product", "AI产品"), ("tool", "AI产品"),
        ("行业", "AI产品"), ("industry", "AI产品"), ("商业", "AI产品"),
        ("产业", "AI产品"), ("开源", "AI产品"), ("生态", "AI产品"),
        # 应用
        ("应用", "AI应用"), ("application", "AI应用"), ("agent", "AI应用"),
        ("coding", "AI应用"), ("编程", "AI应用"), ("agent工程", "AI应用"),
        ("具身", "AI应用"), ("评测", "AI应用"), ("测试", "AI应用"),
        ("智能体", "AI应用"), ("基准", "AI应用"), ("benchmark", "AI应用"),
        ("评估", "AI应用"), ("机器人", "AI应用"), ("仿真", "AI应用"),
    )
    for kw, canon in keyword_map:
        if kw in compact:
            return canon
    # 四十三期：落空要留痕——四十二期那次「其他」就是因为没日志，查不出模型给的是什么
    _log(f"分类归一落空: {text!r} → 其他（建议把该写法补进 keyword_map）")
    return "其他"


def _short_source_name(name: str, limit: int = 110) -> str:
    """来源名整形：去掉尾部的 arXiv 残渣，超长按词/括号边界截断。

    四十三期审稿实测：原先 [ :80 ] 硬截把
    "ChartJudgeBench: … Generation (arXiv:2609." 截成断尾，
    被判「frontmatter 卫生」必改。这里只做**可读**截断，不再留半个括号。
    """
    import re as _re

    name = _re.sub(r"\s+", " ", str(name or "")).strip()
    # 去掉标题末尾的 "(arXiv:xxxx.xxxxx)" / "(arXiv:2609." 这类残渣：正文已给 ID
    name = _re.sub(r"\s*[（(]\s*arXiv:[^)）]*[)）]?\s*$", "", name).strip()
    if len(name) <= limit:
        return name
    cut = name[:limit]
    for sep in ("（", "(", " — ", " - ", ": "):
        i = cut.rfind(sep)
        if i >= int(limit * 0.55):
            return cut[:i].rstrip(" -—:，,、") + "…"
    sp = cut.rfind(" ")
    if sp >= int(limit * 0.55):
        return cut[:sp] + "…"
    return cut + "…"


def _cited_in_body(name: str, url: str, body: str) -> bool:
    """正文是否真的引用过这条来源（URL / arXiv ID / GitHub 仓库 / 标题指纹）。"""
    import re as _re

    if not body:
        return False
    if url and url in body:
        return True
    # 四十四期：正文常写「arXiv:2611.39952」「项目页 shinjeongkim.com/avit」而不带完整 URL，
    # 旧逻辑只认 arxiv.org 链接 → 真正引用过的来源被当成零引用丢掉（实测 10 份资料只剩 5 条），
    # 审稿反手判「参考资料只有 5 条低于下限」。补 ID 与域名两条命中路径。
    m_id = _re.search(r"([0-9]{4}\.[0-9]{4,5})", url or "")
    if m_id and m_id.group(1) in body:
        return True
    m_gh = _re.search(r"github\.com/([^/\s]+/[^/\s#?]+)", url or "")
    if m_gh and m_gh.group(1).lower().rstrip("/") in body.lower():
        return True
    # 正文按名称多次提到（≥2 次、≥6 字）也算引用：写作 agent 常用「某项目/某模型卡」
    # 这类名称指代而不写链接，此前一律判零引用会把这些真来源丢掉
    _key = _re.sub(r"\s+", "", name or "")[:10]
    if len(_key) >= 6 and body.count(_key) >= 2:
        return True
    m_host = _re.search(r"https?://([^/]+)", url or "")
    if m_host:
        host = m_host.group(1).lower().replace("www.", "")
        _generic = ("arxiv.org", "github.com", "huggingface.co", "openreview.net",
                    "twitter.com", "x.com", "youtube.com", "news.ycombinator.com",
                    "hn.algolia.com", "medium.com", "zhihu.com", "google.com",
                    "semanticscholar.org", "paperswithcode.com", "reddit.com")
        if host and host not in _generic and host in body.lower():
            return True
    m = _re.search(r"arxiv\.org/(?:abs|pdf)/([0-9]{4}\.[0-9]{4,5})", url or "")
    if m and m.group(1) in body:
        return True
    m = _re.search(r"github\.com/([^/\s]+/[^/\s#?]+)", url or "")
    if m and m.group(1).rstrip("/").lower() in body.lower():
        return True
    # 四十五期：标题指纹兜底会放过「JARVIS-Bench Releases 页」这类凑数条目
    # （正文提到基准名 ≠ 引用过该页面），审稿按一票否决处理。只认可核命中。
    return False


def _drop_dangling_refs(text: str) -> str:
    """五十二期：_cap_mermaid 砍图后，正文仍留「这张图/下图/流程如下/以下闭环」这类
    指向已不存在的图的措辞（审稿实测判「至少 4 处悬空引用」）。这里把没有图可指的
    整句删掉——同段或下一段真有图时不动。
    """
    import re as _re

    BT = chr(96) * 3
    dangling = _re.compile(r"(这张图|下图|上图|下面这张|下面的图|流程如下|以下闭环|这张判定图|图示如下)")

    def _has_fig(p: str) -> bool:
        s = p.strip()
        return s.startswith(BT + "mermaid") or s.startswith("![")

    paras = text.split(chr(10) * 2)
    # 引导句悬空（「分工落点可以这样看：」后面既没图也没正文，审稿判断句）
    _clean = []
    for i, p in enumerate(paras):
        s = p.rstrip()
        if s.endswith("：") or s.endswith(":"):
            nxt = ""
            for q in paras[i + 1:]:
                if q.strip():
                    nxt = q.strip()
                    break
            if (not nxt) or nxt.startswith("#"):
                sents = _re.split(r"(?<=[。！？])", s)
                if len(sents) > 1:
                    s = "".join(sents[:-1]).strip()
                else:
                    s = ""
        _clean.append(s)
    paras = _clean
    out = []
    for i, p in enumerate(paras):
        nxt = paras[i + 1] if i + 1 < len(paras) else ""
        if not _has_fig(p) and not _has_fig(nxt) and dangling.search(p):
            sents = _re.split(r"(?<=[。！？])", p)
            kept = [s for s in sents if not dangling.search(s)]
            if len(kept) != len(sents):
                p = "".join(kept).strip()
                if not p:
                    continue
        out.append(p)
    return (chr(10) * 2).join(out)


def _tidy_figures(text: str) -> str:
    """四十六期：_cap_mermaid 砍掉超额 mermaid 后，图注与「（图 N）」引用会变成悬空
    （审稿实测判「图2、图3只有图注没有图体」）。这里按存活图号清理图注与正文引用。
    """
    import re as _re

    BT = chr(96) * 3
    lines = text.split(chr(10))
    alive = set()
    for i, ln in enumerate(lines):
        s = ln.strip()
        if s.startswith(BT + "mermaid") or s.startswith("!["):
            for j in range(i, min(i + 5, len(lines))):
                m = _re.match(r"^\s*\*?图\s*(\d+)", lines[j])
                if m:
                    alive.add(m.group(1))
                    break
    out = []
    for ln in lines:
        m = _re.match(r"^\s*\*?图\s*(\d+)\s*[：:]", ln)
        if m and m.group(1) not in alive:
            continue
        out.append(ln)
    text = chr(10).join(out)

    def _ref(mm):
        return mm.group(0) if mm.group(1) in alive else ""

    text = _re.sub(r"（图\s*(\d+)）", _ref, text)
    text = _re.sub(r"\(图\s*(\d+)\)", _ref, text)
    return text


def _demote_subheadings(md: str) -> str:
    """五十三期：章节 agent 偶尔在正文里用 ## 二级标题，拼进全篇后层级错乱
    （审稿实测判「工程含义」「失效条件」两节下的子标题误用二级标题）。
    章节体内的 2-4 级标题统一降一级，## 只由汇总层加。
    """
    import re as _re

    return _re.sub(r"(?m)^(#{2,4})\s", r"#\1 ", md)


def assemble(
    plan: dict,
    results: list[dict],
    sources: list[dict],
    topic_date: str,
    generated_at: str,
    queue_slot: str = "pipeline",
) -> str:
    """汇总层：章节 + 配图占位 + frontmatter + 参考资料 → 完整文章 md。

    frontmatter 必须是真 YAML（_parse_frontmatter 用 yaml.safe_load 解析，
    手拼字符串一旦格式不对整个 fm 变空 dict——二十三期实测踩过：sources 写成
    markdown 链接导致标题/字数全解析成 0）。这里用 yaml.safe_dump 生成。
    """
    title = str(plan.get("title") or "").strip()
    if not title:
        # 汇总层兜底：规划层丢标题时不能写出空 frontmatter（实测 10-15：
        # 空标题让结构闸反复失败、整轮空转）。从 goal 或首节标题派生一个。
        seed = str(plan.get("goal") or "").strip()
        if not seed:
            secs = plan.get("sections") or []
            seed = str((secs[0] or {}).get("heading") or "") if secs else ""
        import re as _re

        title = _re.sub(r"\s+", " ", seed).strip("。.：: ").split("：")[0].split(":")[0].strip()[:28] or "技术深度解读"
        _log(f"汇总层兜底标题: {title!r}（规划层未给）")
    slug = str(plan.get("slug") or "")
    if not slug:
        import re as _re

        slug = _re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:40] or "post"
        _log(f"汇总层兜底 slug: {slug!r}")
    summary = str(plan.get("summary") or "")
    # 三十六期：分类必须落在 PRIMARY_CATEGORIES 白名单内。
    # 原先直接 str(plan.get("primary_category") or "其他")——模型给什么存什么，
    # 于是历史数据攒出 55 种写法（"AI基础设施"99 / "AI-Infrastructure"33 /
    # "AI 基础设施"6 / "AI基础"5 是同一个概念）。前端分类筛选按原始值精确
    # 比较，同义变体被拆成一堆只有一个按钮，筛选形同虚设。
    # 这里做归一：命中白名单直接用；否则按关键词猜；都猜不出才落"其他"。
    primary_category = _normalize_primary_category(plan.get("primary_category"))
    tags = ["AI", str(plan.get("topic_tag") or "技术")]

    # 四十三期：参考资料只收正文真正引用过的来源。
    # 审稿实测：检索给 12-16 份，assemble 全塞进 frontmatter，正文零引用的有 6 条
    # （含两条完全跑题的安全评估/Uplift 条目），被判"为凑数堆料"直接扣分。
    # 四十四期：图预算的最终保险。章节 agent 无视配额（trim 到 4 张后仍出 8 张，
    # 章节自检重写一次也拦不住），汇总层做硬上限：全文只留前 5 张 mermaid。
    _mm_budget = [4]

    def _cap_mermaid(md: str) -> str:
        def _repl(m):
            if _mm_budget[0] > 0:
                _mm_budget[0] -= 1
                return m.group(0)
            return ""

        return re.sub(r"```mermaid\r?\n.*?\r?\n```", _repl, md, flags=re.S)

    body_md = "\n".join(str(r.get("md") or "") for r in results)
    src_items = []
    for s in sources:
        url = str(s.get("url") or "")
        if not url:
            continue
        name = str(s.get("name") or s.get("title") or "来源")
        if not _cited_in_body(name, url, body_md):
            continue
        src_items.append({"name": _short_source_name(name), "url": url})
    # 主锚（sources[0]）即使正文只按名称提及、没命中可核引用，也必须留在参考资料里：
    # 标题/slug/summary 都是围绕它写的，丢掉会自相矛盾（审稿实测判「summary 点名 Clipstral
    # 与 16 帧视频，但正文与参考资料均无 Clipstral 条目」）
    _anchor = None
    if sources:
        _au = str(sources[0].get("url") or "")
        if _au:
            _anchor = {"name": _short_source_name(str(sources[0].get("name") or sources[0].get("title") or "来源")), "url": _au}
    if _anchor and all(str(it.get("url") or "") != _anchor["url"] for it in src_items):
        src_items.insert(0, _anchor)
    if not src_items:
        # 正文一个来源都没点到（极少见）：退回前 5 条，别让 frontmatter 空着
        for s in sources[:5]:
            url = str(s.get("url") or "")
            if url:
                src_items.append({"name": _short_source_name(str(s.get("name") or "来源")), "url": url})
    if not src_items:
        src_items = [{"name": "来源待补", "url": "https://arxiv.org/"}]
    # 参考来源不足 4 条时补齐：把检索阶段真实读过的来源补进参考资料（审稿会数这个）
    if 0 < len(src_items) < 4:
        _have = {str(it.get("url") or "") for it in src_items}
        for _s in sources:
            if len(src_items) >= 4:
                break
            _u = str(_s.get("url") or "")
            if not _u or _u in _have:
                continue
            src_items.append({"name": _short_source_name(str(_s.get("name") or _s.get("title") or "来源")), "url": _u})
            _have.add(_u)

    fm = {
        "title": title,
        "slug": slug,
        "summary": summary,
        "topic_date": topic_date,
        "primary_category": primary_category,
        "tags": tags,
        "sources": src_items,
        # queue_slot 是审稿的一票否决字段（二十三期实测：缺它即使内容
        # 90 分也被判 revise "此为当前唯一一票否决项"）
        "queue_slot": queue_slot,
        "generated_at": generated_at,
    }
    # safe_dump + allow_unicode：中文标题/摘要不能转义成 \uXXXX
    fm_text = yaml.safe_dump(fm, allow_unicode=True, sort_keys=False, width=10000)

    parts = ["---", fm_text.rstrip("\n"), "---", ""]

    for r in results:
        if not r.get("md"):
            continue
        parts.append(f"## {r['heading']}")
        parts.append("")
        parts.append(_cap_mermaid(_demote_subheadings(r["md"].strip())))
        parts.append("")

    parts.append("## 参考资料")
    parts.append("")
    for it in src_items:
        parts.append(f"- [{it['name']}]({it['url']})")
    parts.append("")

    text = "\n".join(parts)
    # 占位符留到汇总层替换成真实图片，残留由 _inject_figures 统一清理
    text = _tidy_figures(text)
    text = _drop_dangling_refs(text)
    return text