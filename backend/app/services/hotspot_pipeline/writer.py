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
import difflib
import os
import re
import weakref
from typing import Any

import yaml
from langchain_core.messages import HumanMessage, SystemMessage

from .graph import RUN_CTX, _chinese_chars, _extract_json, _llm, _log
from .prompts import PRIMARY_CATEGORIES
from .tools import validate_mermaid_blocks

SECTION_WRITER_SYSTEM_PROMPT = """你是《千禧 DevLog》的技术作者，负责撰写文章中的**一个章节**。

读者：AI 从业者、工程师与深度学习者——他们要真正能看懂的底层机制、一手实验数据与可运行/可复现的代码或伪代码，不要资讯转述、空洞 AI 套话或编造算术。
你拿到：整篇写作计划 + 一手事实证据包（论文正文/公式/真实实验表/开源代码）+ 前序章节核心论点摘要（防止重复）+ 本节具体要求。

# 这一节怎么写
- **零寒暄直击痛点**：开头直接进技术正文，**严禁任何时代宏大叙事或寒暄开场**（如「在当今 AI 时代」「随着大模型飞速发展」「本节将介绍…」「综上所述」「总而言之」「首先/其次/最后」「值得注意的是」「不难发现」「由此可见」「值得一提的是」「范式转移」「护城河」「赋能」等 AI 模板套话）；**首句必须直击技术痛点、数学定义或量化瓶颈**；严控高频口头禅（全篇「账本」「闭环」「不只是」「本质上」「换句话说」均不得超过 2 次，「生态」不超过 3 次，「不是/并非……而是…… / 与其说……不如说……」全篇合计不超过 3 次且禁止用于小标题）
- **数学公式统一 `$` 定界符**：行内公式一律用 `$...$`、块级公式一律用 `$$...$$`（禁止输出 `\\(...\\)` / `\\[...\\]` 或用裸代码块包公式）
- 严禁注水凑字！按 target_chars 写清机制与证据即可（达标即止，切忌反复换词复述）；讲清「为什么这样设计、代价是什么、边界在哪里」
- 用 Markdown，可用：段落、列表、**加粗**、代码/伪代码/配置块（`python`/`typescript`/`rust`/`bash`/`yaml` 等）、真实数据表格（| --- |）、mermaid 图
- **代码/伪代码优先**：涉及算法、架构、调度或工程实现时，优先用精炼的真实代码、核心伪代码或配置块讲透机制（带清晰语言标识如 ```python / ```yaml / ```bash），不要只用散文空谈
- **严格锚定原始证据包，严禁编造算术**：引用论文实验数据、消融指标或吞吐/显存数字时必须严格锚定【一手事实证据包】的原始数字；绝对禁止自造「笔者构造 / 示例设定，非论文实测 / 假设某模型耗时 100ms」式假百分比或假数字凑字数！**当原始证据包缺乏具体数值时，坦诚转向时间/空间复杂度分析、精炼算法伪代码或定性机制讨论，并明确标注材料未报告**
- **Mermaid 节点标签强制双引号**：需要 mermaid 时严格用白名单图型（graph/flowchart、sequenceDiagram、classDiagram、stateDiagram-v2、erDiagram、pie、timeline、gantt）；节点 id 只用英文字母数字下划线；**节点标签凡含中文、括号 `()`、冒号 `:`、斜杠 `/`、花括号 `{}` 或数学符号，强制使用英文双引号包裹 `id["Label (O(N))"]`**（如 `A["Attention (MLA)"]`、`B["KV Cache: O(N)"]`）
- 三层事实区分：用「官方/论文明确」「社区观察」「机制分析/工程推论」等措辞标出来（严禁写「笔者推断」）
- 不要写章节标题（## 标记由汇总层统一加，子标题一律用 ### 起），只输出本节正文，并确保章节结尾句子完整、代码块与公式块完整闭合
- 若上下文标注为初学者/纯小白教学线（如 `embodied-zero-to-vla` 或 `beginner`），坚持直觉类比先行、首次出现的英文缩写/专业术语用大白话解释，再给出具体公式或伪代码
- 引用资料时带上可核出处线索（论文 arXiv ID / GitHub owner/repo / 官方文档名 / URL），汇总层会整理成参考资料段
- 引用论文内部编号（Figure/Table 编号）必须与一手材料完全一致；材料未给编号就泛指，禁止自造编号
- 站内延伸串联：若提供了「站内关联历史文章」（路径如 `/hotspots/123` 或 `/articles/45`），在行文自然处用标准 Markdown 链接 `[文章标题](/hotspots/123)` 引用 1-2 篇作延伸参考（严禁使用旧版 `/#/` 路径）
- 图表配额：本节最多 1 张 mermaid、最多 1 个表格；mermaid 只在规划给了 `figure.kind=mermaid` 时画，表格只在规划给了 `figure.kind=table` 时画；信息图/论文图按指令写 80-150 字解读并单独一行放 `<!-- FIGURE: 名称 -->` 占位
- 跨节去重：前序章节已经交代的背景、术语、例子与数字严禁在本节重复展开，直接回指并推进新信息

# 输出格式（严格）
直接输出本节正文 Markdown，不要解释、不要 frontmatter、不要重复章节标题。
"""


# 全站总并发护栏 <= 10（后台工作池全局 LLM 信号量严格收紧至 8，预留 2 给前台 A-RAG/摘要/Agent）：
# - 单篇章节并发：HOTSPOT_SECTION_CONCURRENCY（默认 bulk=3、常规=3，降低 768M 容器内存高压）
# - 进程级全局 LLM 信号量：HOTSPOT_LLM_CONCURRENCY（默认 8），跨 worker 共享
DEFAULT_BULK_SECTION_CONCURRENCY = 3
DEFAULT_REGULAR_SECTION_CONCURRENCY = 3
DEFAULT_GLOBAL_LLM_CONCURRENCY = 8
MAX_CONCURRENT_SECTIONS = int(os.environ.get("HOTSPOT_SECTION_CONCURRENCY", str(DEFAULT_REGULAR_SECTION_CONCURRENCY)))

_IMAGE_FIGURE_KINDS = ("paper", "diagram_flow", "diagram_example", "diagram_compare")

# ---------------------------------------------------------------------------
# 反 AI Slop v3 确定性规则库（供 check_mermaid / harness / bulk / publish 共用）
# ---------------------------------------------------------------------------

STANDARD_PRIMARY_CATEGORIES: tuple[str, ...] = ("AI模型", "AI基础设施", "AI应用", "AI安全", "AI产品")
MAX_BODY_CHARS_SOFT = 7500

# 词频硬熔断表：单篇正文出现次数 > 上限即拦截
SLOP_WORD_LIMITS: dict[str, int] = {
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

CLASSIC_SLOP_MARKERS: tuple[str, ...] = (
    "首先", "其次", "最后", "值得注意的是", "在当今 AI 时代", "综上所述", "总而言之", "不难发现",
)

FABRICATED_ARITHMETIC_MARKERS: tuple[str, ...] = (
    "笔者构造", "示例设定，非论文实测", "示例设定,非论文实测", "非论文实测", "本文自拟示例", "自拟简化样例",
)

CONTRAST_CLICHE_LIMIT = 3
_CONTRAST_CLICHE_RE = re.compile(
    r"(?:不是|并非)[^。\n！？]{1,36}?而是|与其说[^。\n！？]{1,36}?不如说"
)
_META_EDITING_RE = re.compile(
    r"(?:原稿|上一稿|初稿中|本次精修|精修后|按审稿意见|审稿意见要求)"
)

REAL_CODE_LANGUAGES: frozenset[str] = frozenset({
    "python", "py", "typescript", "ts", "javascript", "js", "tsx", "jsx",
    "rust", "rs", "go", "golang", "cpp", "c++", "c", "cuda", "cu",
    "bash", "sh", "shell", "zsh", "yaml", "yml", "json", "toml", "ini",
    "sql", "dockerfile", "makefile", "protobuf", "proto", "graphql",
    "java", "kotlin", "swift", "scala", "pseudocode", "pseudo", "algorithm", "alg",
    "diff", "http", "nginx", "hcl", "xml", "triton", "mojo",
})

_FAKE_SVG_PHRASES: tuple[str, ...] = (
    "原始输入转为结构化",
    "中间状态 #",
    "状态 #",
    "核心推演",
    "样例输入数据",
    "样例输入参数",
    "可验证输出结果",
    "最终输出结果",
    "表征向量",
    "候选动作/分布",
    "从问题动机到工程边界的完整链路",
    "按认知顺序贯通原理与工程落地",
    "步骤 1：输入编码",
    "步骤 1：输入表征",
    "给定具体输入维度/参数样本",
)

_TITLE_CLICKBAIT_RE = re.compile(
    r"[?？]|(?:难道|凭什么|竟然|居然|震惊|一文看懂|彻底颠覆|你还在)"
)

_TITLE_DEDUPE_STOP = frozenset({
    "深度", "解析", "拆解", "机制", "原理", "实战", "架构", "模型", "系统",
    "指南", "方法", "研究", "分析", "对比", "优化", "技术", "方案", "设计",
    "如何", "为什么", "基于", "面向", "一种", "新型", "高效", "框架", "前沿",
    "核心", "工程", "实践", "全面", "详解", "入门", "进阶", "综述", "解读",
    "the", "and", "for", "with", "from", "using", "via", "towards", "deep",
    "model", "models", "system", "framework", "method", "analysis", "study",
})


def resolve_length_budget(
    plan: dict[str, Any] | None = None,
    topic: dict[str, Any] | None = None,
) -> tuple[int, int, int]:
    """按体裁分层返回 (min_chars, target_low, target_high)。

    统一对齐站内体检线（HOTSPOT_SHORT_BODY_CHARS = 4500）：
    - 深度论文 / 教学专栏：常规 min=4500, target=4800~6000；精修模式（_polish）min=4500, target=4800~6200
    - 工具 / 框架 / 开源动态：常规 min=3600, target=4500~5200；精修模式（_polish）min=3600, target=4500~5600
    """
    p = plan or {}
    t = topic or {}
    is_polish = bool(p.get("_polish"))
    deep_budget = (4500, 4800, 6200) if is_polish else (4500, 4800, 6000)
    tool_budget = (3600, 4500, 5600) if is_polish else (3600, 4500, 5200)

    is_curriculum = bool(
        p.get("_curriculum")
        or p.get("series_key")
        or t.get("series_key")
        or str(t.get("source") or "").strip().lower() == "curriculum"
    )
    if is_curriculum:
        return deep_budget

    tier = str(p.get("content_tier") or t.get("content_tier") or "").strip().lower()
    if tier in ("tool", "news", "dynamic"):
        return tool_budget
    if tier in ("paper", "deep", "curriculum"):
        return deep_budget

    source = str(t.get("source") or "").strip().lower()
    raw_ext = str(t.get("external_id") or p.get("_paper_arxiv_id") or "").strip()
    is_arxiv = bool(re.fullmatch(r"\d{4}\.\d{4,5}(?:v\d+)?", raw_ext)) or bool(
        (p.get("anchor_paper") or {}).get("arxiv_id")
    )
    if is_arxiv or source in ("arxiv_list", "hf_daily"):
        return deep_budget
    if source in ("aihot", "github_radar") or raw_ext.startswith(("aihot:", "gh:")):
        return tool_budget
    if str(p.get("blueprint") or "").strip() == "framework_engineering" and not is_arxiv:
        return tool_budget
    return deep_budget


def count_real_code_blocks(markdown: str) -> int:
    """统计正文中真实的非 mermaid 代码/伪代码/配置块数量。"""
    count = 0
    for m in re.finditer(r"(?s)```([A-Za-z0-9_+-]+)[ \t]*\r?\n(.*?)```", markdown or ""):
        lang = m.group(1).strip().lower()
        code = m.group(2)
        if lang not in REAL_CODE_LANGUAGES:
            continue
        non_empty = [ln for ln in code.splitlines() if ln.strip()]
        if len(non_empty) >= 2 or len(code.strip()) >= 30:
            count += 1
    return count


def is_authentic_svg_spec(
    kind: str,
    spec: Any,
    section_headings: list[str] | None = None,
) -> bool:
    """严格校验 SVG 规格是否含真实结构化步骤/指标，拦截假信息图与 ## 标题套壳图。"""
    if kind not in ("diagram_flow", "diagram_example", "diagram_compare"):
        return False
    if not isinstance(spec, dict) or not spec:
        return False

    import json as _json

    try:
        blob = _json.dumps(spec, ensure_ascii=False)
    except Exception:
        return False
    if any(phrase in blob for phrase in _FAKE_SVG_PHRASES):
        return False
    if re.search(r"第\s*\d+\s*环节", blob):
        return False

    if kind == "diagram_flow":
        stages = spec.get("stages")
        if not isinstance(stages, list) or len(stages) < 3:
            return False
        stage_names: list[str] = []
        valid_stages = 0
        for st in stages:
            if not isinstance(st, dict):
                continue
            nm = str(st.get("name") or "").strip()
            dtl = str(st.get("detail") or "").strip()
            if len(nm) >= 2 and len(dtl) >= 6:
                stage_names.append(nm)
                valid_stages += 1
        if valid_stages < 3:
            return False
        if section_headings and len(section_headings) >= 3:
            norm_heads = [re.sub(r"[\s：:]+", "", h).lower() for h in section_headings if h and h.strip()]
            overlap = 0
            for nm in stage_names:
                n_nm = re.sub(r"[\s：:]+", "", nm).lower()
                if any(n_nm and (n_nm in nh or nh.startswith(n_nm)) for nh in norm_heads):
                    overlap += 1
            if overlap * 2 >= len(stage_names):
                return False
        return True

    if kind == "diagram_example":
        in_box = spec.get("input_box") or {}
        out_box = spec.get("output_box") or {}
        steps = spec.get("steps") or []
        if not isinstance(in_box, dict) or not isinstance(out_box, dict) or not isinstance(steps, list):
            return False
        in_val = str(in_box.get("value") or "").strip()
        out_val = str(out_box.get("value") or "").strip()
        if len(in_val) < 4 or len(out_val) < 4 or len(steps) < 2:
            return False
        real_steps = 0
        for st in steps:
            if not isinstance(st, dict):
                continue
            dtl = str(st.get("detail") or "").strip()
            dout = str(st.get("data_out") or "").strip()
            if len(dtl) >= 8 and len(dout) >= 2 and not re.fullmatch(r"(?:中间)?状态\s*#?\d+", dout):
                real_steps += 1
        return real_steps >= 2

    if kind == "diagram_compare":
        metrics = spec.get("metrics") or []
        items = spec.get("items") or []
        if not isinstance(metrics, list) or not isinstance(items, list) or len(metrics) < 2 or len(items) < 2:
            return False
        numeric_vals: list[float] = []
        for it in items:
            if not isinstance(it, dict) or not str(it.get("name") or "").strip():
                return False
            scores = it.get("scores") or []
            if not isinstance(scores, list) or len(scores) < len(metrics):
                return False
            for sc in scores[: len(metrics)]:
                if not isinstance(sc, (int, float)) or isinstance(sc, bool):
                    return False
                numeric_vals.append(float(sc))
        return len(set(numeric_vals)) >= 2

    return False


def _strip_code_and_urls_for_prose(body: str) -> str:
    """剔除代码块、行内代码与 URL，只对自然语言正文做词频与套话检测。"""
    text = re.sub(r"(?s)```.*?```", " ", body or "")
    text = re.sub(r"`[^`\n]+`", " ", text)
    text = re.sub(r"https?://\S+", " ", text)
    return text


def detect_title_issues(title: str, max_chars: int = 28) -> list[str]:
    """标题门禁：<= 28 字，禁反问句标题党，禁冗长双冒号。"""
    t = str(title or "").strip()
    issues: list[str] = []
    if not t:
        return ["frontmatter 缺 title（标题是发布必需字段，不能为空）"]
    if len(t) > max_chars:
        issues.append(
            f"标题 {len(t)} 字 > 上限 {max_chars}——一句话说清技术主题，删掉冗长修饰与副标题"
        )
    if _TITLE_CLICKBAIT_RE.search(t):
        issues.append(f"标题「{t}」含反问句或标题党措辞（禁止问号/夸张诱导词），请改为客观技术陈述句")
    colon_cnt = t.count("：") + t.count(":")
    if colon_cnt >= 2:
        issues.append(f"标题「{t}」含 {colon_cnt} 个冒号（禁止冗长双冒号结构），请精简为单句")
    return issues


_CLOSED_LOOP_DOMAIN_RE = re.compile(
    r"闭环|closed[\s_-]*loop|self[\s_-]*driving\s*lab",
    re.I,
)
_ENUM_LEAD_SLOP_RE_MAP: dict[str, re.Pattern[str]] = {
    "首先": re.compile(r"(?:^|[。！？\n])\s*首先[，,、：:]"),
    "其次": re.compile(r"(?:^|[。！？\n])\s*其次[，,、：:]"),
    "最后": re.compile(r"(?:^|[。！？\n])\s*最后[，,、：:]"),
}
_CURRICULUM_ALLOWED_DISCLOSURE_MARKERS: frozenset[str] = frozenset({
    "非论文实测",
    "示例设定，非论文实测",
    "示例设定,非论文实测",
})


def is_closed_loop_topic(
    plan: dict[str, Any] | None = None,
    bulk_topic: dict[str, Any] | None = None,
    title: str = "",
) -> bool:
    """判断主题本身是否属于闭环控制/闭环评测/自动化闭环实验室等技术领域，避免误杀专业术语「闭环」。"""
    p = plan or {}
    bt = bulk_topic or {}
    probe = " ".join(
        str(x or "")
        for x in (
            title,
            p.get("title"),
            p.get("goal"),
            p.get("summary"),
            p.get("series_key"),
            p.get("series_title"),
            bt.get("title"),
            bt.get("abstract"),
            bt.get("external_id"),
            bt.get("series_key"),
        )
    )
    return bool(_CLOSED_LOOP_DOMAIN_RE.search(probe))


def is_curriculum_context(
    plan: dict[str, Any] | None = None,
    bulk_topic: dict[str, Any] | None = None,
) -> bool:
    """判断当前是否为系统教学专栏课程（允许诚实标注教学算例「非论文实测」）。"""
    p = plan or {}
    bt = bulk_topic or {}
    return bool(
        p.get("_curriculum")
        or p.get("series_key")
        or str(p.get("content_tier") or "") == "curriculum"
        or str(bt.get("source") or "") == "curriculum"
        or bt.get("series_key")
    )


def detect_slop_issues(
    body: str,
    *,
    plan: dict[str, Any] | None = None,
    bulk_topic: dict[str, Any] | None = None,
    title: str = "",
) -> list[str]:
    """反 Slop 词频硬熔断 + 传统 AI 套话 + 虚构算术检测（支持领域术语与教学算例豁免）。"""
    prose = _strip_code_and_urls_for_prose(body)
    issues: list[str] = []

    closed_loop_domain = is_closed_loop_topic(plan, bulk_topic, title=title)
    curriculum_ctx = is_curriculum_context(plan, bulk_topic)

    freq_violations: list[str] = []
    for word, limit in SLOP_WORD_LIMITS.items():
        eff_limit = 12 if (word == "闭环" and closed_loop_domain) else limit
        cnt = prose.count(word)
        if cnt > eff_limit:
            freq_violations.append(f"「{word}」{cnt}次(上限<={eff_limit})")
    if freq_violations:
        issues.append(
            "触发反 Slop 词频硬熔断：" + "、".join(freq_violations) + "——请删除空洞复用词并改用具体技术表述"
        )

    slop_hits: list[str] = []
    for w in CLASSIC_SLOP_MARKERS:
        enum_pat = _ENUM_LEAD_SLOP_RE_MAP.get(w)
        if enum_pat is not None:
            if len(enum_pat.findall(prose)) >= 2:
                slop_hits.append(w)
        elif prose.count(w) >= 2:
            slop_hits.append(w)
    if slop_hits:
        issues.append(f"存在 AI 套话（{'/'.join(slop_hits[:5])}），请改写为自然有因果承接的技术行文")

    contrast_cnt = len(_CONTRAST_CLICHE_RE.findall(prose))
    if contrast_cnt > CONTRAST_CLICHE_LIMIT:
        issues.append(
            f"触发反 Slop 句式熔断：「不是/并非……而是…… / 与其说……不如说……」出现 {contrast_cnt} 次(上限<={CONTRAST_CLICHE_LIMIT})——请改为直接陈述技术机制与实测结论"
        )
    cliche_h2 = [
        h.strip()
        for h in re.findall(r"(?m)^##\s+([^\n]+)$", prose)
        if _CONTRAST_CLICHE_RE.search(h)
    ]
    if cliche_h2:
        issues.append(
            f"二级标题「{cliche_h2[0][:28]}」含「不是/并非……而是……」套话句式，请改为简洁客观的技术小标题"
        )

    meta_hits = list(dict.fromkeys(_META_EDITING_RE.findall(prose)))
    if meta_hits:
        issues.append(
            f"正文残留内部编辑/精修元话术（{'/'.join(meta_hits[:4])}）——请改为面向读者的独立技术文章叙述"
        )

    fab_hits = [
        m
        for m in FABRICATED_ARITHMETIC_MARKERS
        if m in prose and not (curriculum_ctx and m in _CURRICULUM_ALLOWED_DISCLOSURE_MARKERS)
    ]
    if fab_hits:
        issues.append(
            f"检测到疑似虚构推演算术（{'/'.join(fab_hits[:3])}）——请改为引用一手证据包的真实实验数据或精炼算法伪代码"
        )
    return issues


def detect_truncation_issues(body: str) -> list[str]:
    """防截断门禁：检测未闭合代码块、未闭合公式块、半截 Markdown 链接与章节末尾半截句子。"""
    issues: list[str] = []
    text = str(body or "")
    if not text.strip():
        return ["正文为空"]

    # 1) 未闭合围栏代码块
    in_fence = False
    for raw in text.splitlines():
        if raw.strip().startswith("```"):
            in_fence = not in_fence
    if in_fence:
        issues.append("检测到未闭合的代码块（``` 围栏未成对闭合），疑似输出截断")

    # 2) 未闭合块级公式 $$（代码块之外）
    no_code = re.sub(r"(?s)```.*?```", "", text)
    if in_fence:
        # 截去最后一个未闭合的 ``` 之后的内容，避免重复报公式错误
        last_fence = no_code.rfind("```")
        if last_fence >= 0:
            no_code = no_code[:last_fence]
    if no_code.count("$$") % 2 != 0:
        issues.append("检测到未闭合的块级公式（$$ 数量为奇数），疑似输出截断")

    # 3) 未闭合 Markdown 链接（如 `[foo](https://...` 缺右括号）
    for ln in no_code.splitlines():
        s = ln.strip()
        if re.search(r"\[[^\]]+\]\([^)\s]*$", s):
            issues.append(f"检测到未闭合的 Markdown 链接（{s[-40:]}），疑似输出截断")
            break

    # 4) 章节末尾半截句子检测（跳过 ## 参考资料）
    _VALID_END_CHARS = set("。！？!?.”」』》）)]`*_;；…$:")
    _BROKEN_END_CHARS = set("，,、：（([【“「—-+=/")
    sections = re.split(r"(?m)^##\s+", no_code)
    for chunk in sections:
        lines = chunk.splitlines()
        if not lines:
            continue
        heading = lines[0].strip() if len(sections) > 1 else "正文"
        if heading.startswith("参考资料"):
            continue
        body_lines = lines[1:] if len(sections) > 1 else lines
        # 从后往前找最后一条正文自然段
        last_prose = ""
        for raw_ln in reversed(body_lines):
            s = raw_ln.strip()
            if not s:
                continue
            if s.startswith(("|", "![", "---", "<!--", "#", "```", "$$")):
                break
            if s.startswith(("*", "_")) and s.endswith(("*", "_")) and len(s) < 90:
                # 图注行 *...*
                continue
            last_prose = s
            break
        if not last_prose:
            continue
        tail_ch = last_prose[-1]
        if tail_ch in _BROKEN_END_CHARS:
            issues.append(f"章节「{heading[:20]}」末尾疑似半截句子截断（以「{tail_ch}」结尾）：…{last_prose[-28:]}")
        elif (
            len(last_prose) >= 16
            and not last_prose.startswith(("- ", "* ", "> "))
            and not re.match(r"^\d+\.\s", last_prose)
            and re.search(r"[\u4e00-\u9fff]", last_prose)
            and tail_ch not in _VALID_END_CHARS
        ):
            issues.append(f"章节「{heading[:20]}」末尾缺少句末标点，疑似半截句子截断：…{last_prose[-28:]}")

    return issues


def detect_reference_issues(draft_md: str) -> list[str]:
    """参考资料真伪门禁：必含「## 参考资料」段，严禁「来源待补」与无效/非 HTTP(S) 链接。"""
    issues: list[str] = []
    if "来源待补" in (draft_md or ""):
        issues.append("参考资料包含禁止的占位条目「来源待补」，请仅保留真实引用过的有效 HTTP(S) 链接")

    m = re.search(r"(?m)^##\s*(?:参考资料|参考文献|参考来源|References)[^\n]*\r?\n([\s\S]*)$", draft_md or "", re.I)
    if not m:
        issues.append("缺少「## 参考资料」章节（必须保留正文引用的有效 HTTP(S) 参考资料列表）")
        return issues

    tail = m.group(1)
    nxt = re.search(r"(?m)^##\s+", tail)
    ref_chunk = tail[: nxt.start()] if nxt else tail
    valid_cnt = 0
    invalid_urls: list[str] = []
    for raw in ref_chunk.splitlines():
        s = raw.strip()
        if not s or not re.match(r"^(?:[-*]|\d+[.)])\s+", s):
            continue
        lm = re.match(r"^(?:[-*]|\d+[.)])\s+\[(.+)\]\(([^)\s]+)\)", s)
        if lm:
            url = lm.group(2).strip()
            if is_valid_reference_url(url):
                valid_cnt += 1
            else:
                invalid_urls.append(url[:50])
        else:
            if "http://" in s or "https://" in s:
                valid_cnt += 1
            else:
                invalid_urls.append(s[:50])
    if invalid_urls:
        issues.append(f"参考资料存在无效链接（{', '.join(invalid_urls[:3])}），仅允许有效 HTTP(S) 或站内路径")
    if valid_cnt == 0:
        issues.append("参考资料段缺少有效 HTTP(S) 引用链接")
    return issues


def _clean_truncate(text: str, limit: int) -> str:
    """在换行或句末边界安全截断文本，杜绝把英文引语/数字拦腰截成半个词（如 `often comb`）。"""
    s = str(text or "").strip()
    if limit <= 0 or len(s) <= limit:
        return s
    head = s[:limit]
    floor = max(0, int(limit * 0.82))
    for sep in ("\n", "。", ". ", "；", "; "):
        pos = head.rfind(sep)
        if pos >= floor:
            return head[: pos + len(sep)].rstrip()
    # 最后退回到空白边界（最多回退 32 字符，避免把英文单词/指标拦腰截断）
    ws_floor = max(0, min(floor, limit - 32))
    ws = head.rfind(" ")
    if ws >= ws_floor and ws > 0:
        return head[:ws].rstrip()
    return head.rstrip()


def build_evidence_pack(
    plan: dict[str, Any],
    paper_material: str = "",
    research_sources: list[dict[str, Any]] | None = None,
    max_chars: int = 8500,
) -> str:
    """构建结构化一手事实证据包（官方摘要置顶 + 实验表 + 公式 + 正文 + 跨源事实），供分节写作与审稿共享。"""
    parts: list[str] = []
    mat = str(paper_material or plan.get("_paper_material") or "")
    aid = str(plan.get("_paper_arxiv_id") or (plan.get("anchor_paper") or {}).get("arxiv_id") or "").strip()
    anchor_url = str(plan.get("_anchor_url") or (f"https://arxiv.org/abs/{aid}" if aid else "")).strip()
    if anchor_url:
        parts.append(f"主锚一手来源：{anchor_url}")

    # 0) 始终置顶论文官方摘要 / 课程大纲锚点，避免被后续实验表挤出导致审稿误杀真实摘要指标
    bulk_topic = plan.get("_bulk_topic") if isinstance(plan.get("_bulk_topic"), dict) else (RUN_CTX.get("bulk_topic") or {})
    abs_text = str((bulk_topic or {}).get("abstract") or "").strip()
    if not abs_text and mat:
        m_abs = re.search(r"(?:^|\n)(?:##\s*摘要|Abstract[:：]?)\s*\n?([\s\S]{40,1800}?)(?=\n## |\n\n## |\Z)", mat, re.I)
        if m_abs:
            abs_text = m_abs.group(1).strip()
    if abs_text:
        parts.append("【论文官方摘要 / 主题原始描述（一手真相源）】\n" + _clean_truncate(abs_text, 1800))

    # 1) 提取一手实验 Markdown 表格（最多 3 张）
    tables: list[str] = []
    if mat:
        tbl_lines = mat.splitlines()
        i = 0
        while i < len(tbl_lines):
            if (
                tbl_lines[i].strip().startswith("|")
                and i + 1 < len(tbl_lines)
                and re.match(r"^\s*\|[\s:|-]+\|\s*$", tbl_lines[i + 1])
            ):
                block = [tbl_lines[i], tbl_lines[i + 1]]
                j = i + 2
                while j < len(tbl_lines) and tbl_lines[j].strip().startswith("|") and len(block) < 12:
                    block.append(tbl_lines[j])
                    j += 1
                tables.append("\n".join(block))
                i = j
                if len(tables) >= 3:
                    break
                continue
            i += 1
    if tables:
        parts.append("【一手实验对比表】\n" + _clean_truncate("\n\n".join(tables), 2400))

    # 2) 提取关键公式（$$...$$ 或 "公式:" 行）
    formulas: list[str] = []
    if mat:
        for fm_m in re.finditer(r"\$\$([^$]{4,220})\$\$", mat):
            eq = re.sub(r"\s+", " ", fm_m.group(1)).strip()
            if eq and eq not in formulas:
                formulas.append(f"$${eq}$$")
            if len(formulas) >= 6:
                break
        if len(formulas) < 4:
            for ln in mat.splitlines():
                if ln.strip().startswith("公式:") and ln.strip() not in formulas:
                    formulas.append(ln.strip()[:220])
                if len(formulas) >= 6:
                    break
    if formulas:
        parts.append("【一手核心公式】\n" + "\n".join(f"- {f}" for f in formulas))

    # 3) 提取一手高密度段落（正文 + 方法/实验核心句）
    if mat:
        m_body = re.search(r"## 一手正文与核心公式[^\n]*\n([\s\S]*?)(?=\n## |\Z)", mat)
        body_excerpt = _clean_truncate(m_body.group(1).strip() if m_body else mat, 2600)
        if body_excerpt:
            parts.append("【一手正文核心证据】\n" + body_excerpt)

    # 4) 提取开源代码/调研一手事实
    src_list = research_sources if research_sources is not None else (plan.get("_research_sources") or [])
    src_lines: list[str] = []
    for s in (src_list or [])[:10]:
        if not isinstance(s, dict) or not s.get("url"):
            continue
        facts = [_clean_truncate(str(f).strip(), 260) for f in (s.get("facts") or [])[:4] if str(f).strip()]
        line = f"- {s.get('name') or s['url']} ({s['url']})"
        if facts:
            line += "\n  " + "；".join(facts)
        src_lines.append(line)
    if src_lines:
        parts.append("【开源仓库与跨源一手事实】\n" + _clean_truncate("\n".join(src_lines), 2200))

    return _clean_truncate("\n\n".join(parts), max_chars)


_CJK_CONNECTOR_SPLIT_RE = re.compile(r"[的与和及在中对从到以为让把将被之于等]+")


def _tokenize_title_for_dedupe(title: str) -> set[str]:
    """提取标题中英关键词与去连词 CJK bigram，用于语义重叠 Jaccard 拦截。"""
    clean = re.sub(r"[^\w\u4e00-\u9fff]+", " ", str(title or "").lower()).strip()
    tokens: set[str] = set()
    for word in re.findall(r"[a-z0-9][a-z0-9.+-]{1,}", clean):
        if word not in _TITLE_DEDUPE_STOP and len(word) >= 2:
            tokens.add(word)
    for seg in re.findall(r"[\u4e00-\u9fff]{2,}", clean):
        for part in _CJK_CONNECTOR_SPLIT_RE.split(seg):
            if len(part) < 2:
                continue
            for i in range(len(part) - 1):
                bg = part[i : i + 2]
                if bg not in _TITLE_DEDUPE_STOP:
                    tokens.add(bg)
    return tokens


def check_title_duplicate(
    candidate: str,
    existing_titles: list[str],
    *,
    seq_threshold: float = 0.75,
    jaccard_threshold: float = 0.42,
) -> tuple[bool, float, str]:
    """双轨标题查重：SequenceMatcher 字面相似度 + 关键词 bigram/Jaccard 与重叠系数语义拦截。"""
    cand = str(candidate or "").strip()
    if not cand or not existing_titles:
        return False, 0.0, ""
    cand_toks = _tokenize_title_for_dedupe(cand)
    best_score = 0.0
    best_title = ""
    is_dup = False
    for raw in existing_titles:
        other = str(raw or "").strip()
        if not other:
            continue
        other_clean = re.sub(r"^-\s*\[[^\]]+\]\s*", "", other).strip()
        if not other_clean or other_clean.startswith("摘要:"):
            continue
        seq_ratio = difflib.SequenceMatcher(None, cand.lower(), other_clean.lower()).ratio()
        jac = 0.0
        overlap = 0.0
        inter = 0
        if cand_toks:
            other_toks = _tokenize_title_for_dedupe(other_clean)
            if other_toks:
                inter = len(cand_toks & other_toks)
                union = len(cand_toks | other_toks)
                jac = inter / union if union else 0.0
                denom = min(len(cand_toks), len(other_toks))
                overlap = inter / denom if denom else 0.0
        combined = max(seq_ratio, jac, overlap if inter >= 4 else 0.0)
        if combined > best_score:
            best_score = combined
            best_title = other_clean
        if (
            seq_ratio >= seq_threshold
            or (jac >= jaccard_threshold and len(cand_toks) >= 3)
            or (overlap >= 0.60 and inter >= 4)
        ):
            is_dup = True
    return is_dup, round(best_score, 3), best_title


def extract_key_points(
    plan: dict[str, Any] | None,
    body_md: str,
    summary: str = "",
) -> list[str]:
    """提取 3~5 条结构化核心要点数组（供写入 key_points_json={"points": [...]}）。"""
    points: list[str] = []
    seen: set[str] = set()

    def _add(raw: str) -> None:
        s = re.sub(r"\s+", " ", re.sub(r"[*_`#]+", "", str(raw or ""))).strip(" -·•。；;")
        if len(s) < 10:
            return
        key = s[:20].lower()
        if key in seen:
            return
        seen.add(key)
        points.append(s[:140])

    # 1) 优先从 plan.sections 的 key_points / purpose 提取
    for sec in (plan or {}).get("sections") or []:
        if not isinstance(sec, dict):
            continue
        for kp in (sec.get("key_points") or [])[:1]:
            _add(str(kp))
            if len(points) >= 5:
                return points[:5]
        if len(points) < 5 and sec.get("purpose"):
            _add(str(sec["purpose"]))

    # 2) 从正文 ## 小节首句补齐
    if len(points) < 3 and body_md:
        no_code = re.sub(r"(?s)```.*?```", "", body_md)
        for m in re.finditer(r"(?m)^##\s+([^\n]+)\n+([^\n#|>!`]{16,200})", no_code):
            head, first_ln = m.group(1).strip(), m.group(2).strip()
            if head.startswith("参考资料"):
                continue
            sent = re.split(r"[。！？]", first_ln)[0].strip()
            if len(sent) >= 12:
                _add(f"{head[:24]}：{sent}")
            if len(points) >= 5:
                break

    # 3) 摘要兜底确保至少有结构化要点
    if len(points) < 3 and summary:
        for seg in re.split(r"[。；;！!]", summary):
            _add(seg)
            if len(points) >= 3:
                break

    return points[:5]


_DOMAIN_TAG_RULES: tuple[tuple[str, str], ...] = (
    (r"\bmoe\b|mixture[- ]of[- ]experts|混合专家", "MoE"),
    (r"kv[- ]?cache|pagedattention|radixattention", "KV Cache"),
    (r"\b(?:rag|retrieval[- ]augmented)\b|检索增强", "RAG"),
    (r"\bagent(?:ic)?\b|智能体|multi-agent", "Agent"),
    (r"\bmcp\b|model context protocol", "MCP"),
    (r"\bvla\b|vision-language-action|具身智能|embodied|机器人", "具身智能"),
    (r"world model|世界模型", "世界模型"),
    (r"\b(?:grpo|rlvr|rlhf|dpo|ppo)\b|强化学习|后训练", "强化学习"),
    (r"speculative decoding|投机采样|推理引擎|推理优化|vllm|sglang", "推理优化"),
    (r"quantization|fp8|fp4|int4|量化", "量化压缩"),
    (r"multimodal|\bvlm\b|多模态|视频生成|扩散模型|diffusion|flow matching", "多模态"),
    (r"flashattention|triton|cuda|kernel|算子|内核", "GPU内核"),
    (r"alignment|jailbreak|red team|安全对齐|鲁棒", "AI安全"),
    (r"coding agent|swe-bench|代码生成|编程", "AI编程"),
    (r"transformer|attention|mamba|ssm|rope", "模型架构"),
)


def extract_topic_tags(
    fm: dict[str, Any] | None,
    plan: dict[str, Any] | None,
    bulk_topic: dict[str, Any] | None,
    title: str,
    summary: str = "",
    topic_tag: str = "",
) -> list[str]:
    """自动提取 2~5 个高质量标签名，供 publish() 写入 tags 与 hot_topic_tags 关联表。"""
    noise = {"其他", "技术", "未分类", "auto", "none", "null", "ai"}
    tags: list[str] = []
    seen: set[str] = set()

    def _push(raw: str) -> None:
        cleaned = re.sub(r"\s+", " ", str(raw or "")).strip(" #，,、")
        if not cleaned or len(cleaned) < 2 or len(cleaned) > 28:
            return
        if cleaned.lower() in noise or cleaned.lower() in seen:
            return
        seen.add(cleaned.lower())
        tags.append(cleaned)

    _push(topic_tag)
    if isinstance(fm, dict) and isinstance(fm.get("tags"), list):
        for t in fm["tags"]:
            _push(str(t))
    if isinstance(plan, dict):
        _push(str(plan.get("topic_tag") or ""))
        if plan.get("series_title"):
            _push(str(plan["series_title"])[:28])
    if isinstance(bulk_topic, dict):
        _push(str(bulk_topic.get("topic_genre") or ""))

    blob = f"{title} {summary}".lower()
    for pat, label in _DOMAIN_TAG_RULES:
        if re.search(pat, blob, re.I):
            _push(label)
        if len(tags) >= 5:
            break

    if not tags:
        _push("AI前沿")
    return tags[:5]

_GLOBAL_LLM_SEMS: weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, tuple[int, asyncio.Semaphore]] = (
    weakref.WeakKeyDictionary()
)


def get_section_concurrency(plan: dict[str, Any] | None = None) -> int:
    """单篇文章章节并发上限：环境变量优先，否则 bulk=4、常规=3。"""
    raw = (os.environ.get("HOTSPOT_SECTION_CONCURRENCY") or "").strip()
    if raw:
        try:
            return max(1, int(raw))
        except ValueError:
            pass
    is_bulk = bool(
        (plan or {}).get("_bulk")
        or (plan or {}).get("_curriculum")
        or RUN_CTX.get("profile") in ("bulk", "curriculum", "polish")
    )
    return DEFAULT_BULK_SECTION_CONCURRENCY if is_bulk else DEFAULT_REGULAR_SECTION_CONCURRENCY


def get_global_llm_concurrency() -> int:
    raw = (os.environ.get("HOTSPOT_LLM_CONCURRENCY") or "").strip()
    if raw:
        try:
            return max(1, int(raw))
        except ValueError:
            pass
    return DEFAULT_GLOBAL_LLM_CONCURRENCY


def get_global_llm_semaphore() -> asyncio.Semaphore:
    """进程级共享信号量（按事件循环绑定，兼容多 worker 共享与单测多 loop）。"""
    limit = get_global_llm_concurrency()
    loop = asyncio.get_running_loop()
    entry = _GLOBAL_LLM_SEMS.get(loop)
    if entry is None or entry[0] != limit:
        sem = asyncio.Semaphore(limit)
        _GLOBAL_LLM_SEMS[loop] = (limit, sem)
        return sem
    return entry[1]


def _extract_opening_context(sec0_md: str, plan: dict[str, Any]) -> str:
    """从第 1 节（开篇/直觉动机）确定性提取 3-5 条关键锚点与术语，供后续章节顺滑衔接。"""
    text = re.sub(r"(?s)```.*?```", "", str(sec0_md or ""))
    text = re.sub(r"<!--\s*FIGURE:[^>]*-->", "", text)
    # 拆句提取信息密度最高的 4 句（含数字、专有名词或核心论断）
    raw_sents = [s.strip() for s in re.split(r"(?<=[。！？\n])", text) if len(s.strip()) >= 18]
    anchors: list[str] = []
    for sent in raw_sents:
        clean = re.sub(r"\s+", " ", sent).strip(" -*#>")
        if len(clean) < 18 or clean.startswith("|"):
            continue
        anchors.append(clean[:140])
        if len(anchors) >= 4:
            break
    # 提取加粗术语 / 反引号术语（防止后续章节反复重复定义）
    terms = list(dict.fromkeys(
        m.strip()
        for m in re.findall(r"\*\*([^*]{2,28})\*\*|`([^`]{2,28})`", text)
        for m in m
        if m and m.strip()
    ))[:8]
    parts: list[str] = []
    if anchors:
        parts.append("开篇已确立的核心问题与锚点：\n" + "\n".join(f"- {a}" for a in anchors))
    if terms:
        parts.append("开篇已交代的术语（后文直接使用，勿重复基础定义）：" + "、".join(terms))
    if not parts:
        goal = str(plan.get("goal") or plan.get("title") or "").strip()
        if goal:
            parts.append(f"全文主轴：{goal[:180]}")
    return "\n".join(parts)


def _extract_section_summary(heading: str, sec_md: str) -> str:
    """提取单节核心论点、已举实例与关键数字，供后续波次章节去重。"""
    text = re.sub(r"(?s)```.*?```", "", str(sec_md or ""))
    text = re.sub(r"<!--\s*FIGURE:[^>]*-->", "", text)
    sents = [
        re.sub(r"\s+", " ", s).strip(" -*#>")
        for s in re.split(r"(?<=[。！？\n])", text)
        if len(s.strip()) >= 16 and not s.strip().startswith("|")
    ]
    picked = [s[:110] for s in sents[:2]]
    if not picked:
        return ""
    return f"「{heading[:24]}」已展开：" + " ".join(picked)


async def write_sections(plan: dict[str, Any], materials: str, fix_hint: str = "") -> list[dict[str, Any]]:
    """滚动波次协同写所有章节，返回每节结果 [{heading, md, chars, figure_kind}]。

    - Wave 1：先写第 0 节建立开篇锚点与术语表（写入 `plan["_opening_context"]`）；
    - 后续波次（每波最多 `min(conc, 2)` 节）：每完成一波即把前序章节核心论点与已举实例
      写入 `plan["_prior_sections_summary"]`，注入后续章节上下文，消除跨节重复与拼盘感。
    """
    sections = plan.get("sections") or []
    if not isinstance(sections, list) or not sections:
        raise ValueError("规划层没有章节，无法写作")
    conc = get_section_concurrency(plan)
    wave_size = max(1, min(conc, 2))
    _log(
        f"执行层：滚动波次写 {len(sections)} 个章节"
        f"（单篇并发 {conc} / 波宽 {wave_size} / 全局 LLM 上限 {get_global_llm_concurrency()}）"
    )
    sem = asyncio.Semaphore(conc)

    async def run_one(idx: int, section: dict) -> dict[str, Any]:
        async with sem:
            return await _write_one(plan, section, materials, idx, fix_hint)

    # Wave 1：先写第 0 节建立开篇锚点与术语表
    prior_summaries: list[str] = []
    first_res = await run_one(0, sections[0])
    if first_res.get("md"):
        plan["_opening_context"] = _extract_opening_context(str(first_res.get("md") or ""), plan)
        s0 = _extract_section_summary(str(sections[0].get("heading") or "第1节"), str(first_res.get("md") or ""))
        if s0:
            prior_summaries.append(s0)
            plan["_prior_sections_summary"] = "\n".join(f"- {x}" for x in prior_summaries)

    # 后续波次：每波完成后更新 _prior_sections_summary，防止多节重复同一例子/铺垫
    rest_results: list[dict[str, Any]] = []
    for start in range(1, len(sections), wave_size):
        batch_indices = list(range(start, min(start + wave_size, len(sections))))
        tasks = [asyncio.create_task(run_one(i, sections[i])) for i in batch_indices]
        batch_res = list(await asyncio.gather(*tasks))
        rest_results.extend(batch_res)
        for i, res in zip(batch_indices, batch_res):
            if res.get("md"):
                summ = _extract_section_summary(str(sections[i].get("heading") or f"第{i + 1}节"), str(res.get("md") or ""))
                if summ:
                    prior_summaries.append(summ)
        if prior_summaries:
            plan["_prior_sections_summary"] = "\n".join(f"- {x}" for x in prior_summaries[-6:])

    results = [first_res] + rest_results

    # 缺口补写：偶发限流/异常会让个别章节空缺，串行补写
    missing = [i for i, r in enumerate(results) if not r.get("md")]
    if missing:
        _log(f"补写 {len(missing)} 个失败章节: {[str(sections[i].get('heading'))[:14] for i in missing]}")
        for i in missing:
            results[i] = await _write_one(plan, sections[i], materials, i, fix_hint)

    ok = [r for r in results if r.get("md")]
    _log(f"执行层：{len(ok)}/{len(sections)} 章节完成")
    return results


def _match_section_heading(target: str, headings: list[str]) -> int | None:
    """把审稿给出的章节标题匹配到 plan.sections 下标（精确 → 去标点/包含 → 相似度 >= 0.6）。"""
    needle = re.sub(r"^[#\s]+", "", str(target or "")).strip()
    if not needle:
        return None
    norm = re.sub(r"[\s：:「」『』《》\"'()（）]+", "", needle).lower()
    if not norm:
        return None

    for i, h in enumerate(headings):
        if h.strip() == needle:
            return i
    for i, h in enumerate(headings):
        hn = re.sub(r"[\s：:「」『』《》\"'()（）]+", "", h).lower()
        if hn == norm:
            return i
    for i, h in enumerate(headings):
        hn = re.sub(r"[\s：:「」『』《》\"'()（）]+", "", h).lower()
        if len(norm) >= 2 and (norm in hn or hn in norm):
            return i
    best_i, best_r = None, 0.0
    for i, h in enumerate(headings):
        r = difflib.SequenceMatcher(None, norm, re.sub(r"\s+", "", h).lower()).ratio()
        if r > best_r:
            best_i, best_r = i, r
    return best_i if best_r >= 0.6 else None


def select_surgical_targets(
    plan: dict[str, Any],
    prev_results: list[dict[str, Any]] | None,
    review_notes: str = "",
    section_fixes: list[dict[str, Any]] | None = None,
    mermaid_errors: list[str] | None = None,
    is_bulk: bool = False,
    mode: str = "",
) -> dict[int, str] | None:
    """手术刀式局部修订路由器（支持 bulk / curriculum / polish 模式）：
    返回 `{section_idx: fix_note}` 表示只重修这 1-3 节；返回 `None` 走全篇重写。

    回退全篇重写的条件：
    - 常规旧档（非 bulk/curriculum/polish），或没有可复用的上一轮章节结果；
    - review_notes 含「【重写】」；
    - 存在非局部的结构闸全局错误（字数不足 / 标题 / 配图 / 表格缺口）；
    - 无法定位具体章节，或被点名章节 > 50% 或 > 3 节。
    """
    surgical_allowed = (
        is_bulk
        or mode in ("bulk", "curriculum", "polish")
        or bool((plan or {}).get("_curriculum"))
        or bool((plan or {}).get("_polish"))
    )
    if not surgical_allowed:
        return None
    sections = plan.get("sections") or []
    if not sections or not prev_results or len(prev_results) != len(sections):
        return None
    if not all(isinstance(r, dict) and str(r.get("md") or "").strip() for r in prev_results):
        return None
    if "【重写】" in (review_notes or ""):
        return None

    headings = [str((s or {}).get("heading") or "") for s in sections]
    targeted: dict[int, list[str]] = {}

    # 1) 结构闸错误：若是全局缺口（字数/表格/配图/标题/缺代码/缺参考资料），保守回退全篇重写；
    # 若为章节可定位错误（mermaid 语法 / 词频熔断 / AI 套话 / 元话术 / 虚构算术 / 截断），精确定位到 1-3 个肇事章节手术刀修复！
    errs = [str(e) for e in (mermaid_errors or []) if str(e).strip()]
    if errs:
        global_markers = (
            "正文中文字数", "Markdown 表格", "mermaid 图只有", "标题",
            "正文没有配图", "正文配图只有", "需合计至少", "缺少真实代码", "缺少「## 参考资料」",
        )
        if any(any(mk in e for mk in global_markers) for e in errs):
            return None
        for idx, res in enumerate(prev_results):
            sec_md = str(res.get("md") or "")
            if "```mermaid" in sec_md:
                mm = validate_mermaid_blocks(sec_md)
                if mm:
                    targeted.setdefault(idx, []).append("mermaid 校验失败：" + "; ".join(mm[:3]))

        # 定位章节级反 Slop / 截断 / 元话术错误，避免因 1 个词触发全篇 6 节盲重写
        for err in errs:
            # (a) 明确点名章节的截断/标题错误：如 `章节「xxx」末尾...` 或 `二级标题「xxx」...`
            m_sec = re.search(r"(?:章节|二级标题)「([^」]+)」", err)
            if m_sec:
                hit_i = _match_section_heading(m_sec.group(1), headings)
                if hit_i is not None:
                    targeted.setdefault(hit_i, []).append(err)
                    continue

            # (b) 词频熔断 / AI 套话 / 虚构算术 / 元话术 → 按命中次数排序选前 2 节定点清洗
            quoted_words = re.findall(r"「([^」]{2,12})」", err)
            if not quoted_words:
                m_paren = re.search(r"[（(]([^）)]{2,30})[）)]", err)
                if m_paren and any(k in err for k in ("AI 套话", "元话术", "虚构推演算术")):
                    quoted_words = [w.strip() for w in m_paren.group(1).split("/") if w.strip()]
            if quoted_words and any(k in err for k in ("词频硬熔断", "AI 套话", "元话术", "虚构推演算术")):
                scored: list[tuple[int, int]] = []
                for idx, res in enumerate(prev_results):
                    prose = _strip_code_and_urls_for_prose(str(res.get("md") or ""))
                    hits = sum(prose.count(w) for w in quoted_words)
                    if hits > 0:
                        scored.append((hits, idx))
                scored.sort(reverse=True)
                for _, hit_i in scored[:2]:
                    targeted.setdefault(hit_i, []).append(f"定点清理违规措辞：{err}")
                continue

            # (c) 对立排比句式超限 → 选命中 `_CONTRAST_CLICHE_RE` 最多的前 2 节
            if "对立排比" in err or "不是/并非" in err:
                scored_c: list[tuple[int, int]] = []
                for idx, res in enumerate(prev_results):
                    prose = _strip_code_and_urls_for_prose(str(res.get("md") or ""))
                    hits = len(_CONTRAST_CLICHE_RE.findall(prose))
                    if hits > 0:
                        scored_c.append((hits, idx))
                scored_c.sort(reverse=True)
                for _, hit_i in scored_c[:2]:
                    targeted.setdefault(hit_i, []).append(f"改写多余对立排比句式：{err}")
                continue

            # (d) 未闭合代码块/公式块/链接 → 定位到对应章节
            if any(k in err for k in ("未闭合的代码块", "未闭合的块级公式", "未闭合的 Markdown 链接")):
                for idx, res in enumerate(prev_results):
                    if detect_truncation_issues(str(res.get("md") or "")):
                        targeted.setdefault(idx, []).append(err)

    # 2) 优先消费审稿结构化 section_fixes: [{"heading": "...", "issue": "..."}]
    for item in (section_fixes or []):
        if not isinstance(item, dict):
            continue
        idx: int | None = None
        if item.get("section_index") is not None:
            try:
                cand = int(item["section_index"])
                if 0 <= cand < len(sections):
                    idx = cand
            except (TypeError, ValueError):
                pass
        if idx is None:
            idx = _match_section_heading(str(item.get("heading") or ""), headings)
        issue = str(item.get("issue") or item.get("note") or "").strip()
        if idx is not None and issue:
            targeted.setdefault(idx, []).append(issue)

    # 3) 从 review_notes 文本里识别明确点名的章节标题（兼容未填 section_fixes 的审稿返回）
    if review_notes:
        for raw_ln in review_notes.splitlines():
            ln = raw_ln.strip().lstrip("-*• ").strip()
            if not ln:
                continue
            matched_line_idxs: list[int] = []
            for idx, h in enumerate(headings):
                h_clean = h.strip()
                if len(h_clean) < 2:
                    continue
                if (
                    h_clean in ln
                    or f"「{h_clean}」" in ln
                    or f"## {h_clean}" in ln
                ):
                    matched_line_idxs.append(idx)
            for idx in matched_line_idxs:
                if ln not in targeted.get(idx, []):
                    targeted.setdefault(idx, []).append(ln)

    if not targeted:
        return None
    # 超过 50% 或超过 3 节 → 直接全篇重写更省心且一致性更好
    if len(targeted) > len(sections) / 2 or len(targeted) > 3:
        return None

    return {idx: "\n".join(f"- {note}" for note in notes) for idx, notes in sorted(targeted.items())}


async def patch_sections(
    plan: dict[str, Any],
    prev_results: list[dict[str, Any]],
    targets: dict[int, str],
    materials: str,
) -> list[dict[str, Any]]:
    """手术刀式局部修订：只重跑被点名的 1-3 个章节，其余章节原样复用。"""
    sections = plan.get("sections") or []
    merged = [dict(r) for r in prev_results]
    conc = min(get_section_concurrency(plan), max(1, len(targets)))
    names = [str(sections[i].get("heading") or f"第{i + 1}节")[:18] for i in targets]
    _log(f"执行层（局部修订）：仅重修 {len(targets)}/{len(sections)} 节 -> {names}")
    sem = asyncio.Semaphore(conc)

    async def run_patch(idx: int, fix_note: str) -> tuple[int, dict[str, Any]]:
        async with sem:
            existing = str(prev_results[idx].get("md") or "")
            res = await _write_one(
                plan,
                sections[idx],
                materials,
                idx,
                fix_hint=fix_note,
                existing_draft=existing,
            )
            return idx, res

    patched = await asyncio.gather(*[run_patch(i, note) for i, note in targets.items()])
    for idx, res in patched:
        if res.get("md"):
            merged[idx] = res
        else:
            _log(f"局部修订第{idx + 1}节返回空，保留上一稿兜底")
    return merged


async def _llm_with_retry(temperature: float, messages: list, attempts: int = 6) -> str:
    """带全局并发限流与指数退避的 LLM 调用：403/429/限流/超时均释放信号量后退避重试。"""
    from .graph import is_retryable_403_error

    last_exc: Exception | None = None
    sem = get_global_llm_semaphore()
    max_try = max(int(attempts), 6)
    for i in range(max_try):
        try:
            async with sem:
                resp = await _llm(temperature=temperature).ainvoke(messages)
            return resp.content if isinstance(resp.content, str) else str(resp.content)
        except Exception as exc:
            last_exc = exc
            msg = str(exc)
            low = msg.lower()
            if is_retryable_403_error(msg):
                if i == max_try - 1:
                    break
                wait = min(20, 2 * (i + 1))
                _log(f"章节调用遇 403 账号受限（{msg[:60]}）——{wait}s 后自动切号重试({i + 2}/{max_try})")
                await asyncio.sleep(wait)
                continue
            if "429" in msg or "rate_limit" in low or "concurrency" in low:
                wait = min(60, 5 * (2 ** i))
                _log(f"章节调用限流（{msg[:50]}）——{wait}s 后重试({i + 2}/{max_try})")
                await asyncio.sleep(wait)
                continue
            if "timed out" in low or "timeout" in low:
                wait = min(60, 5 * (2 ** i))
                _log(f"章节调用超时（{msg[:50]}）——{wait}s 后重试({i + 2}/{max_try})")
                await asyncio.sleep(wait)
                continue
            if i == max_try - 1:
                break
            await asyncio.sleep(min(15, 2 * (i + 1)))
    raise last_exc  # type: ignore[misc]


def _format_worked_example_contract(plan: dict[str, Any]) -> str:
    we = plan.get("worked_example")
    if not isinstance(we, dict) or not any(we.values()):
        return ""
    lines = ["【全篇统一具体实例推演契约（Worked Example，相关章节必须按此样例展开数值/状态走查，不可换一套互相矛盾的数字）】"]
    if we.get("scenario"):
        lines.append(f"- 场景：{str(we['scenario'])[:200]}")
    if we.get("concrete_input"):
        lines.append(f"- 具体输入：{str(we['concrete_input'])[:240]}")
    steps = we.get("step_by_step") or []
    if isinstance(steps, list) and steps:
        lines.append("- 分步演进：" + " -> ".join(str(st)[:140] for st in steps[:5]))
    if we.get("concrete_output"):
        lines.append(f"- 具体输出：{str(we['concrete_output'])[:240]}")
    return "\n".join(lines) + "\n"


def _format_related_refs_block(plan: dict[str, Any]) -> str:
    refs = plan.get("related_refs") or []
    if not isinstance(refs, list) or not refs:
        return ""
    lines = ["【站内关联历史好文（行文自然处用 `[标题](/hotspots/id)` 或 `[标题](/articles/id)` 引用 1-2 篇作延伸，不要用 `/#/`）】"]
    for item in refs[:6]:
        if isinstance(item, dict):
            path = str(item.get("url") or item.get("path") or "").strip()
            if not path and item.get("id"):
                path = f"/hotspots/{item['id']}"
            title = str(item.get("title") or "").strip()
            if path and title:
                lines.append(f"- [{title}]({path})")
    return ("\n".join(lines) + "\n") if len(lines) > 1 else ""


def _format_diagram_instruction(fig: dict[str, Any]) -> str:
    kind = str(fig.get("kind") or "none")
    name = str(fig.get("name") or "fig1")
    if kind == "paper":
        return (
            f"本节配一张论文原图（图注见上）。写法：先用 80-150 字解读这张图——画的是什么、横纵轴或曲线/对比组说明什么、能得出什么结论——"
            f"再单独一行写占位 <!-- FIGURE: {name} -->，不要写图片链接，正文里用「上图/该图」指代。"
        )
    if kind in ("diagram_flow", "diagram_example", "diagram_compare"):
        kind_desc = {
            "diagram_flow": "系统架构与数据流信息图（SVG）",
            "diagram_example": "具体实例分步推演图（SVG）",
            "diagram_compare": "多方案多指标对比矩阵图（SVG）",
        }[kind]
        spec = fig.get("spec") if isinstance(fig.get("spec"), dict) else {}
        spec_preview = ""
        if spec:
            import json as _json

            try:
                spec_preview = "\n图内已规划的关键内容（文字解读须与图中元素一致）：" + _json.dumps(spec, ensure_ascii=False)[:480]
            except Exception:
                spec_preview = ""
        return (
            f"本节配一张确定性自绘{kind_desc}（图注见上）。写法：先用 80-150 字解读这张图展示的核心结构/步骤/对比结论，"
            f"再单独一行写占位 <!-- FIGURE: {name} -->，不要手写图片链接，正文里用「上图/该图」指代。{spec_preview}"
        )
    return ""


async def _write_one(
    plan: dict,
    section: dict,
    materials: str,
    idx: int,
    fix_hint: str = "",
    existing_draft: str = "",
) -> dict[str, Any]:
    heading = str(section.get("heading") or f"第{idx + 1}节")
    target = int(section.get("target_chars") or 0)
    fig = section.get("figure") or {}
    fig_kind = str(fig.get("kind") or "none")
    key_points = section.get("key_points") or []

    # 蓝图与初学者教学护栏（具身纯小白线 / beginner 课程强制生活类比先行 + 术语释义）
    series_key = str(plan.get("series_key") or "").strip().lower()
    difficulty = str(plan.get("difficulty_level") or "").strip().lower()
    beginner_block = ""
    if series_key == "embodied-zero-to-vla" or difficulty == "beginner":
        beginner_block = (
            "\n【初学者/纯小白教学硬约束（最高优先级）】\n"
            "- 必须先给日常生活可感知的直觉类比，再给具体带数字/输入输出的手算级实例推演，最后才引出正式术语或数学公式；\n"
            "- 严禁未做通俗解释就堆砌英文缩写、数学符号或论文黑话，每个新术语首次出现必须用一句话大白话讲透；\n"
            "- 语气像资深工程师面对面带新人，亲切清晰、逻辑扎实、不端架子也不说空话。\n"
        )

    opening_block = ""
    if idx > 0 and plan.get("_opening_context"):
        opening_block = (
            f"\n【前序开篇已建立的上下文（请自然承接，不要重复开篇已讲过的基础背景）】\n"
            f"{str(plan.get('_opening_context'))[:800]}\n"
        )

    prior_block = ""
    if idx > 0 and plan.get("_prior_sections_summary"):
        prior_block = (
            f"\n【前序章节核心论点与已用案例（严禁重复同一例子或换词复述）】\n"
            f"{str(plan.get('_prior_sections_summary'))[:1100]}\n"
        )

    evidence_block = ""
    if plan.get("_evidence_pack"):
        evidence_block = (
            f"\n【一手事实证据包（所有实验数字、公式、表格与代码事实以此为准，严禁编造算术）】\n"
            f"{str(plan.get('_evidence_pack'))[:8000]}\n"
        )

    we_block = _format_worked_example_contract(plan)
    related_block = _format_related_refs_block(plan)
    fig_instr = _format_diagram_instruction(fig)

    draft_block = (
        f"\n【本节上一稿草稿（请在此基础上定向修订，保留扎实论证与真实数据，删减注水废话）】\n{existing_draft[:5000]}\n"
        if existing_draft
        else ""
    )
    code_deliverable = str(section.get("code_deliverable") or "").strip()
    need_code_block = idx in (1, 2) or bool(section.get("needs_code")) or bool(code_deliverable)
    code_req_line = (
        f"代码/伪代码要求: {code_deliverable}"
        if code_deliverable
        else "代码/伪代码要求: 本节请包含 1 段精炼的真实代码、算法伪代码或配置块（```python / ```yaml / ```bash 等，严禁只画 mermaid）"
    )
    v4_constraints = (
        "【v4 硬核写作硬约束】\n"
        "1. 禁止任何时代宏大叙事寒暄开场，首句直击技术痛点、数学定义或量化瓶颈；\n"
        "2. 引用论文实验数据时严格锚定【一手事实证据包】原始数字，无原始数字时坦诚讨论复杂度或定性机制，严禁编造假百分比；\n"
        '3. Mermaid 节点标签若含括号、冒号、斜杠或数学符号，强制使用双引号包裹 id["Label (O(N))"]。'
    )
    human = f"""文章标题: {plan.get('title')}
文章目标: {plan.get('goal')}
叙事蓝图: {plan.get('blueprint') or '标准深度解析'}
本章任务: 写第 {idx + 1} 节「{heading}」
本章目的: {section.get('purpose')}
建议字数: 约 {target} 汉字（讲清机制与证据即可，切忌注水凑字；不超过 {int(target * 1.35) if target else 1200} 字）
必须覆盖的要点:
{chr(10).join('- ' + str(k) for k in key_points) if key_points else '- （规划未列，自行把握）'}
配图要求: kind={fig_kind}
{('本节不配图：正文禁止出现「这张图/下图/上图/流程如下/以下闭环/图示如下」这类指向图的措辞，直接用文字讲清' ) if fig_kind not in ('mermaid', *_IMAGE_FIGURE_KINDS) else ''} {('图注: ' + str(fig.get('caption'))) if fig.get('caption') else ''}
{('表格要求: 本节必须给出 1 个有真实数据支撑的 Markdown 表格（表头行 + |---| 分隔行），表前给表题、表后一句解读') if fig_kind == 'table' else ''}
{('mermaid 内容要求: ' + str(fig.get('mermaid_draft'))) if fig_kind == 'mermaid' else ''}
{code_req_line if need_code_block else ''}
{v4_constraints}
{fig_instr}{beginner_block}{opening_block}{prior_block}{evidence_block}{we_block}{related_block}
可用论文/课程一手材料（仅供引用事实）:
{materials[:6000]}
{('多方调研资料（全网技术博客 / GitHub / 官方文档；引用时点明出处）:' + chr(10) + str(plan.get('_research_materials') or '')[:4500] + chr(10)) if plan.get('_research_materials') else ''}{draft_block}
{('【本轮必须修的问题（来自结构校验/审稿）】' + chr(10) + fix_hint) if fix_hint else ''}

输出本节正文（Markdown，不要 ## 标题，确保末句与代码块完整闭合）："""

    for attempt in range(2):  # 每节最多 2 次尝试（第二次带自检反馈）
        try:
            md = await _llm_with_retry(
                0.3,
                [SystemMessage(content=SECTION_WRITER_SYSTEM_PROMPT), HumanMessage(content=human)],
            )
            md = _strip_duplicate_heading(md, heading)
            md = sanitize_section_mermaid_blocks(md)
            chars = _chinese_chars(_strip_mermaid(md))
            problems = []
            if re.search(r"(?m)^##\s", md):
                problems.append("本节正文里出现了 ## 二级标题——子标题一律用 ### 起，## 只能由汇总层加")
            if target > 0 and chars < max(200, int(target * 0.70)):
                problems.append(f"字数 {chars} 偏少（建议约 {target} 字）——请补充一手证据或核心机制/代码细节，不要空泛注水")
            if "```mermaid" in md:
                mm = validate_mermaid_blocks(md)
                if mm:
                    problems.append("mermaid 校验失败: " + "; ".join(mm[:3]))
            trunc = detect_truncation_issues(md)
            if trunc:
                problems.append("输出疑似截断: " + "; ".join(trunc[:2]))
            n_mm = len(re.findall(r"\x60\x60\x60mermaid", md))
            if fig.get("kind") != "mermaid" and n_mm:
                problems.append(
                    f"本节配图要求 kind={fig.get('kind', 'none')}，正文却画了 {n_mm} 张 mermaid——删掉，同时把引出这张图的那句改写成陈述句"
                )
            elif fig.get("kind") == "mermaid" and n_mm > 1:
                problems.append(f"本节画了 {n_mm} 张 mermaid，超出每节 1 张配额——只留最必要的一张")
            n_tb = len(re.findall(r"(?m)^\s*\|[\s:|-]+\|\s*$", md))
            if fig.get("kind") != "table" and n_tb:
                problems.append(f"本节没分配表格，正文却有 {n_tb} 个表格——删掉（表格只放在规划给 table 的节）")
            elif fig.get("kind") == "table" and n_tb > 1:
                problems.append(f"本节有 {n_tb} 个表格，每节最多 1 个——只留最必要的一张")
            if fig.get("kind") == "table" and not re.search(r"(?m)^\|[^\n]*\|\s*$\n\|[\s:|-]+\|\s*$", md):
                problems.append("本节配图要求 kind=table，正文却没有 Markdown 表格（表头行 + 分隔行）——补一个真实数据表格")
            if not problems:
                return {"heading": heading, "md": md, "chars": chars, "figure_kind": fig.get("kind", "none")}
            human += f"\n\n【上一稿问题（必须修）】{'; '.join(problems)}\n请重写本节。"
        except Exception as exc:
            _log(f"执行层：第{idx + 1}节生成异常 {exc}")
            break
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


def normalize_primary_category(raw: Any, context_text: str = "") -> str:
    """将分类严格归一到 5 大标准值（AI模型 / AI基础设施 / AI应用 / AI安全 / AI产品），绝不留「其他」或非标变体。"""
    text = str(raw or "").strip()
    if text in STANDARD_PRIMARY_CATEGORIES:
        return text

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
        ("kvcache", "AI基础设施"), ("vllm", "AI基础设施"), ("sglang", "AI基础设施"),
        ("triton", "AI基础设施"), ("cuda", "AI基础设施"), ("kernel", "AI基础设施"),
        # 应用
        ("应用", "AI应用"), ("application", "AI应用"), ("agent", "AI应用"),
        ("coding", "AI应用"), ("编程", "AI应用"), ("agent工程", "AI应用"),
        ("具身", "AI应用"), ("评测", "AI应用"), ("测试", "AI应用"),
        ("智能体", "AI应用"), ("基准", "AI应用"), ("benchmark", "AI应用"),
        ("评估", "AI应用"), ("机器人", "AI应用"), ("仿真", "AI应用"),
        ("vla", "AI应用"), ("rag", "AI应用"), ("mcp", "AI应用"),
        # 产品
        ("产品", "AI产品"), ("product", "AI产品"), ("tool", "AI产品"),
        ("行业", "AI产品"), ("industry", "AI产品"), ("商业", "AI产品"),
        ("产业", "AI产品"), ("开源", "AI产品"), ("生态", "AI产品"),
        # 模型 / 训练 / 研究
        ("多模态", "AI模型"), ("multimodal", "AI模型"),
        ("模型", "AI模型"), ("model", "AI模型"), ("research", "AI模型"),
        ("研究", "AI模型"), ("训练", "AI模型"), ("posttraining", "AI模型"),
        ("知识体系", "AI模型"),
        ("强化学习", "AI模型"), ("微调", "AI模型"), ("算法", "AI模型"),
        ("数据", "AI模型"), ("论文", "AI模型"), ("学术", "AI模型"),
        ("方法论", "AI模型"), ("实验", "AI模型"), ("rl", "AI模型"),
        ("moe", "AI模型"), ("transformer", "AI模型"), ("diffusion", "AI模型"),
    )

    for candidate in (text, str(context_text or "").strip()):
        if not candidate or candidate == "其他":
            continue
        compact = candidate.replace(" ", "").replace("　", "").lower().replace("-", "").replace("_", "")
        for canon in STANDARD_PRIMARY_CATEGORIES:
            if compact == canon.lower():
                return canon
        for kw, canon in keyword_map:
            if kw in compact:
                return canon

    if text and text != "其他":
        _log(f"分类归一兜底: {text!r} → AI模型")
    return "AI模型"


def _normalize_primary_category(raw: Any, context_text: str = "") -> str:
    """兼容旧调用名：严格归一到 5 大标准分类之一。"""
    return normalize_primary_category(raw, context_text=context_text)


def sanitize_reference_url(url: str) -> str:
    """规范化参考资料链接，编码容易截断 Markdown 链接的括号与首尾空白。"""
    cleaned = str(url or "").strip()
    if not cleaned:
        return ""
    return cleaned.replace("(", "%28").replace(")", "%29")


def is_valid_reference_url(url: str) -> bool:
    """严格校验参考资料 URL：只放行公网 http(s)://（含有效 host）或站内 /hotspots/、/articles/ 路径。

    拦截内部合成标识（如 curriculum://embodied-zero-to-vla/01）、纯文本书名或 javascript: 协议，
    避免 Markdown 消毒器拒渲染后把原始 `[标题](curriculum://...)` 裸露到正文参考资料区。
    """
    from urllib.parse import urlparse

    u = str(url or "").strip()
    if not u or any(ch.isspace() for ch in u):
        return False
    if u.startswith(("/hotspots/", "/articles/")):
        return len(u) > len("/articles/")
    parsed = urlparse(u)
    if parsed.scheme.lower() not in ("http", "https"):
        return False
    return bool(parsed.netloc and "." in parsed.netloc)


def _short_source_name(name: str, limit: int = 110) -> str:
    """来源名整形：去掉尾部的 arXiv 残渣与破坏 Markdown 链接的方括号，超长按词/括号边界截断。

    四十三期审稿实测：原先 [ :80 ] 硬截把
    "ChartJudgeBench: … Generation (arXiv:2609." 截成断尾，
    被判「frontmatter 卫生」必改。这里只做**可读**截断，不再留半个括号。
    """
    import re as _re

    name = _re.sub(r"\s+", " ", str(name or "")).strip()
    # 去掉标题末尾的 "(arXiv:xxxx.xxxxx)" / "(arXiv:2609." 这类残渣：正文已给 ID
    name = _re.sub(r"\s*[（(]\s*arXiv:[^)）]*[)）]?\s*$", "", name).strip()
    # 避免 `[Title [cs.LG cs.AI]](https://...)` 中的嵌套方括号破坏 Markdown 链接解析
    name = name.replace("[", "(").replace("]", ")")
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
        return s.startswith(BT + "mermaid") or s.startswith("![") or "<!-- FIGURE:" in s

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
    primary_category = _normalize_primary_category(
        plan.get("primary_category"),
        context_text=f"{title} {summary} {plan.get('topic_tag') or ''}",
    )
    tags = extract_topic_tags({}, plan, {}, title, summary, str(plan.get("topic_tag") or ""))

    # 四十三期：参考资料只收正文真正引用过的来源。
    # 四十四期：图预算的最终保险：全文只留前 4 张 mermaid。
    _mm_budget = [4]

    def _cap_mermaid(md: str) -> str:
        def _repl(m):
            if _mm_budget[0] > 0:
                _mm_budget[0] -= 1
                return m.group(0)
            return ""

        return re.sub(r"```mermaid\r?\n.*?\r?\n```", _repl, md, flags=re.S)

    body_md = "\n".join(str(r.get("md") or "") for r in results)
    clean_sources = []
    for s in sources:
        if not isinstance(s, dict):
            continue
        url = sanitize_reference_url(str(s.get("url") or ""))
        if not is_valid_reference_url(url):
            continue
        clean_sources.append({**s, "url": url})

    src_items = []
    seen_ref_urls: set[str] = set()
    for s in clean_sources:
        url = str(s.get("url") or "")
        name = str(s.get("name") or s.get("title") or "来源")
        if url in seen_ref_urls or not _cited_in_body(name, url, body_md):
            continue
        seen_ref_urls.add(url)
        src_items.append({"name": _short_source_name(name), "url": url})

    # 主锚（clean_sources[0]）定义了本文主题，只要 URL 合法就保留在参考资料首位
    _anchor = None
    if clean_sources:
        _au = str(clean_sources[0].get("url") or "")
        if _au and is_valid_reference_url(_au):
            _anchor = {
                "name": _short_source_name(str(clean_sources[0].get("name") or clean_sources[0].get("title") or "来源")),
                "url": _au,
            }
    if _anchor and all(str(it.get("url") or "") != _anchor["url"] for it in src_items):
        src_items.insert(0, _anchor)
        seen_ref_urls.add(_anchor["url"])
    # 严禁写入「来源待补」占位条，也不再为了凑满 4 条而硬塞正文未引用过的无关链接

    fm: dict[str, Any] = {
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
    if plan.get("blueprint"):
        fm["blueprint"] = str(plan["blueprint"])
    if plan.get("series_key"):
        fm["series_key"] = str(plan["series_key"])
    if plan.get("series_title"):
        fm["series_title"] = str(plan["series_title"])
    if plan.get("lesson_order") is not None:
        try:
            fm["lesson_order"] = int(plan["lesson_order"])
        except (TypeError, ValueError):
            pass
    if plan.get("difficulty_level"):
        fm["difficulty_level"] = str(plan["difficulty_level"])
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
    # 占位符留到汇总层替换成真实图片，残留由 _inject_figures 与 postprocess_draft 统一清理
    text = _tidy_figures(text)
    text = _drop_dangling_refs(text)
    return text


# ---------------------------------------------------------------------------
# 确定性后处理器（10ms、零 LLM 成本）：在 check_mermaid 与 review 前自动消机械瑕疵
# ---------------------------------------------------------------------------

_MERMAID_SKIP_LINE_RE = re.compile(
    r"^\s*(?:%%|subgraph\b|end\b|style\b|classDef\b|class\b|linkStyle\b|click\b|direction\b)"
)
_CJK_OR_SPECIAL_BRACKET_RE = re.compile(r"[\u4e00-\u9fff{}():;/%&+=,<>|@#!?~`]")
_CJK_OR_SPECIAL_CURLY_RE = re.compile(r"[\u4e00-\u9fff()\[\]:;/%&+=,<>|@#!?~`]")
_CJK_OR_SPECIAL_PAREN_RE = re.compile(r"[\u4e00-\u9fff{}\[\]:;/%&+=,<>|@#!?~`]")
_TABLE_CAPTION_RE = re.compile(
    r"^(\s*(?:#{3,6}\s+)?(?:\*\*|\*|__)?(?:(?:本节|下|如下)?表|Table)\s*)(\d+)(\s*(?:[：:.、\-—(（\[].*|\*{1,2}|__)?)\s*$",
    re.I,
)
_MD_TABLE_HEADER_RE = re.compile(r"^\s*\|.+\|\s*$")
_MD_TABLE_SEP_RE = re.compile(r"^\s*\|[\s:|-]+\|\s*$")


def _split_frontmatter_raw(markdown: str) -> tuple[str, str]:
    """按原文切分 frontmatter（包含 --- 分隔符）与正文，保证 YAML 头逐字节不变。"""
    if not markdown.startswith("---"):
        return "", markdown
    m = re.match(r"^---\r?\n.*?\r?\n---(?:\r?\n|$)", markdown, flags=re.S)
    if not m:
        return "", markdown
    return markdown[: m.end()], markdown[m.end() :]


def _in_double_quotes(text: str, pos: int) -> bool:
    """判断 pos 位置是否位于未转义的双引号字符串内部。"""
    in_q = False
    esc = False
    for ch in text[:pos]:
        if esc:
            esc = False
            continue
        if ch == "\\":
            esc = True
            continue
        if ch == '"':
            in_q = not in_q
    return in_q


def _is_mermaid_cylinder_label(s: str) -> bool:
    """判断方括号内文本是否为合法的 Mermaid 圆柱形节点 `[(...)]`。

    仅当首字符 `(` 与尾字符 `)` 构成唯一最外层配对时返回 True；
    形如 `(FP16) Attention (MLA)` 这种首括号在中途闭合的矩形标签返回 False，
    确保不会误把带多组括号的普通标签当成圆柱节点而漏加引号。
    """
    if len(s) < 2 or not (s.startswith("(") and s.endswith(")")):
        return False
    depth = 0
    for idx, ch in enumerate(s):
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth == 0 and idx < len(s) - 1:
                return False
            if depth < 0:
                return False
    return depth == 0


def _is_mermaid_non_rect_bracket_shape(s: str) -> bool:
    """识别 Mermaid 非矩形方括号形状：[(圆柱)]、[/平行四边形/]、[\\梯形\\]、[/梯形\\]、[\\梯形/]。"""
    if len(s) < 2:
        return False
    if _is_mermaid_cylinder_label(s):
        return True
    if (
        (s.startswith("/") and s.endswith("/"))
        or (s.startswith("\\") and s.endswith("\\"))
        or (s.startswith("/") and s.endswith("\\"))
        or (s.startswith("\\") and s.endswith("/"))
    ):
        return True
    return False


_MERMAID_RECT_RISKY_RE = re.compile(r"[(){}:/]")
_MERMAID_RECT_NODE_RE = re.compile(r"(?<![A-Za-z0-9_\[])([A-Za-z0-9_]+)\[([^\]\[\n]+)\]")
_MERMAID_FLOW_HEAD_RE = re.compile(r"^(?:flowchart|graph)(?:\s|$)")
_FENCE_OPEN_RE = re.compile(r"^([ \t]*)(`{3,}|~{3,})([^\r\n]*)$")


def _sanitize_mermaid_rect_nodes_line(line: str) -> str:
    """对单行 flowchart/graph 语句中未加引号且含圆括号/危险符号的矩形节点加双引号。"""
    if not line.strip() or _MERMAID_SKIP_LINE_RE.match(line):
        return line

    def _repl(m: re.Match[str]) -> str:
        if _in_double_quotes(line, m.start()):
            return m.group(0)
        node_id, inner = m.group(1), m.group(2)
        if m.end() < len(line) and line[m.end()] == "]":
            return m.group(0)
        s = inner.strip()
        if not s:
            return m.group(0)
        if s.startswith('"') and s.endswith('"'):
            return m.group(0)
        if _is_mermaid_non_rect_bracket_shape(s):
            return m.group(0)
        if _MERMAID_RECT_RISKY_RE.search(s):
            safe = s.replace('"', "'")
            return f'{node_id}["{safe}"]'
        return m.group(0)

    return _MERMAID_RECT_NODE_RE.sub(_repl, line)


def sanitize_section_mermaid_blocks(section_md: str) -> str:
    """确定性小节 Mermaid 括号语法防炸清洗器（零 LLM 调用、严格幂等）。

    仅扫描小节内的 ```mermaid ... ``` 代码块（完全跳过普通代码块如 ```python / ~~~bash
    与非 flowchart/graph 图型），自动将未加引号且含圆括号等易崩符号的矩形节点
    （如 `A[Attention (MLA)]` → `A["Attention (MLA)"]`）加上双引号；
    严格保留已加引号的 `A["..."]`、圆柱 `A[(DB)]`、子流程 `A[[Sub]]`、
    跑道形 `A([End])`、平行四边形 `A[/IO/]`、菱形 `A{Cond}` 等合法非矩形语法。
    """
    if not section_md or "mermaid" not in section_md.lower():
        return section_md

    lines = section_md.splitlines(keepends=True)
    out: list[str] = []
    i = 0
    n = len(lines)

    while i < n:
        raw = lines[i]
        eol = "\r\n" if raw.endswith("\r\n") else ("\n" if raw.endswith("\n") else "")
        core = raw[: -len(eol)] if eol else raw
        m_open = _FENCE_OPEN_RE.match(core)
        if not m_open:
            out.append(raw)
            i += 1
            continue

        fence_str = m_open.group(2)
        fence_char = fence_str[0]
        fence_len = len(fence_str)
        info = m_open.group(3).strip().lower()
        is_mermaid = info == "mermaid" or info.startswith(("mermaid ", "mermaid\t"))
        close_re = re.compile(rf"^[ \t]*{re.escape(fence_char)}{{{fence_len},}}[ \t]*$")

        block_lines: list[str] = []
        j = i + 1
        found_close = False
        while j < n:
            raw_j = lines[j]
            eol_j = "\r\n" if raw_j.endswith("\r\n") else ("\n" if raw_j.endswith("\n") else "")
            core_j = raw_j[: -len(eol_j)] if eol_j else raw_j
            if close_re.match(core_j):
                found_close = True
                break
            block_lines.append(raw_j)
            j += 1

        out.append(raw)
        if is_mermaid and block_lines:
            head_idx = -1
            head_text = ""
            for bi, bln in enumerate(block_lines):
                stripped = bln.strip()
                if not stripped or stripped.startswith("%%"):
                    continue
                head_idx = bi
                head_text = stripped
                break
            if head_idx >= 0 and _MERMAID_FLOW_HEAD_RE.match(head_text):
                out.extend(block_lines[: head_idx + 1])
                for bln in block_lines[head_idx + 1 :]:
                    beol = "\r\n" if bln.endswith("\r\n") else ("\n" if bln.endswith("\n") else "")
                    bcore = bln[: -len(beol)] if beol else bln
                    out.append(_sanitize_mermaid_rect_nodes_line(bcore) + beol)
            else:
                out.extend(block_lines)
        else:
            out.extend(block_lines)

        if found_close:
            out.append(lines[j])
            i = j + 1
        else:
            i = j

    return "".join(out)


def _quote_mermaid_line(line: str) -> str:
    """对单行 flowchart/graph 语句中含中文或特殊字符的未加引号节点标签自动加引号。"""
    if not line.strip() or _MERMAID_SKIP_LINE_RE.match(line):
        return line

    def _safe(text: str) -> str:
        return text.replace('"', "'")

    # 1) 方括号节点 ID[label]（保留 [[子流程]]、[(数据库)]、[/平行四边形/]、已加引号 ["..."]）
    def _repl_bracket(m: re.Match[str]) -> str:
        if _in_double_quotes(line, m.start()):
            return m.group(0)
        node_id, inner = m.group(1), m.group(2)
        if m.end() < len(line) and line[m.end()] == "]":
            return m.group(0)
        s = inner.strip()
        if not s:
            return m.group(0)
        if s.startswith('"') and s.endswith('"'):
            return m.group(0)
        if _is_mermaid_non_rect_bracket_shape(s):
            return m.group(0)
        if _CJK_OR_SPECIAL_BRACKET_RE.search(s):
            return f'{node_id}["{_safe(s)}"]'
        return m.group(0)

    out = _MERMAID_RECT_NODE_RE.sub(_repl_bracket, line)

    # 2) 花括号判定节点 ID{label}（保留 {{六边形}}、已加引号 {"..."}，跳过已位于引号内的内容）
    def _repl_curly(m: re.Match[str]) -> str:
        if _in_double_quotes(out, m.start()):
            return m.group(0)
        node_id, inner = m.group(1), m.group(2)
        if m.end() < len(out) and out[m.end()] == "}":
            return m.group(0)
        s = inner.strip()
        if not s or (s.startswith('"') and s.endswith('"')):
            return m.group(0)
        if _CJK_OR_SPECIAL_CURLY_RE.search(s):
            return f'{node_id}{{"{_safe(s)}"}}'
        return m.group(0)

    out = re.sub(r"(?<![A-Za-z0-9_\{])([A-Za-z0-9_]+)\{([^\}\{\n]+)\}", _repl_curly, out)

    # 3) 圆括号圆角节点 ID(label)（保留 ((圆形))、([跑道形])、[(数据库)]、已加引号 ("...")，跳过引号内）
    def _repl_paren(m: re.Match[str]) -> str:
        if _in_double_quotes(out, m.start()):
            return m.group(0)
        node_id, inner = m.group(1), m.group(2)
        if m.end() < len(out) and out[m.end()] in (")", "]"):
            return m.group(0)
        s = inner.strip()
        if not s or (s.startswith('"') and s.endswith('"')):
            return m.group(0)
        if s.startswith("[") and s.endswith("]"):
            return m.group(0)
        if _CJK_OR_SPECIAL_PAREN_RE.search(s):
            return f'{node_id}("{_safe(s)}")'
        return m.group(0)

    out = re.sub(r"(?<![A-Za-z0-9_\[\(])([A-Za-z0-9_]+)\(([^\)\(\n]+)\)", _repl_paren, out)
    return out


def fix_mermaid_node_labels(body: str) -> str:
    """自动给 flowchart/graph mermaid 中未加引号的中文/特殊字符节点标签套上双引号。"""
    def _fix_block(m: re.Match[str]) -> str:
        fence_open, code, fence_close = m.group(1), m.group(2), m.group(3)
        lines = code.splitlines(keepends=True)
        head_idx = -1
        head = ""
        for idx, ln in enumerate(lines):
            if ln.strip():
                head_idx = idx
                head = ln.strip()
                break
        if head_idx < 0 or not (head.startswith("flowchart ") or head.startswith("graph ")):
            return m.group(0)
        fixed = list(lines[: head_idx + 1])
        for ln in lines[head_idx + 1 :]:
            eol = "\r\n" if ln.endswith("\r\n") else ("\n" if ln.endswith("\n") else "")
            core = ln[: -len(eol)] if eol else ln
            fixed.append(_quote_mermaid_line(core) + eol)
        return fence_open + "".join(fixed) + fence_close

    return re.sub(r"(```mermaid[ \t]*\r?\n)(.*?)(```)", _fix_block, body, flags=re.S)


def renumber_markdown_tables(body: str) -> str:
    """若正文里的「表 1 / 表 1」编号出现重复或乱序，确定性按出现顺序重排为表 1、表 2…"""
    lines = body.splitlines(keepends=True)
    in_fence = False
    sec_idx = 0
    captions: list[tuple[int, int, str, int, str, str]] = []  # (line_i, sec_idx, prefix, orig_num, suffix, eol)

    for i, raw in enumerate(lines):
        eol = "\r\n" if raw.endswith("\r\n") else ("\n" if raw.endswith("\n") else "")
        ln = raw[: -len(eol)] if eol else raw
        stripped = ln.strip()
        if stripped.startswith("```"):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        if stripped.startswith("## "):
            sec_idx += 1
            continue
        m = _TABLE_CAPTION_RE.match(ln)
        if not m:
            continue
        prefix, num_str, suffix = m.group(1), m.group(2), m.group(3)
        # 裸「表 1」（无冒号说明）只在紧邻 Markdown 表格（前后 3 行内）时视为表题，避免误伤普通句子
        has_punct = bool(re.search(r"[：:.、\-—]", suffix))
        if not has_punct:
            near_table = False
            for j in range(max(0, i - 3), min(len(lines), i + 4)):
                if _MD_TABLE_HEADER_RE.match(lines[j]) and j + 1 < len(lines) and _MD_TABLE_SEP_RE.match(lines[j + 1]):
                    near_table = True
                    break
            if not near_table:
                continue
        captions.append((i, sec_idx, prefix, int(num_str), suffix, eol))

    if len(captions) < 2:
        return body

    orig_nums = [c[3] for c in captions]
    if orig_nums == list(range(1, len(captions) + 1)):
        return body

    # 记录每节的表号变化（仅当该节唯一一张表改号时，保守同步本节内局部指代）
    sec_changes: dict[int, list[tuple[int, int]]] = {}
    for new_num, (line_i, s_idx, prefix, old_num, suffix, eol) in enumerate(captions, 1):
        lines[line_i] = f"{prefix}{new_num}{suffix}{eol}"
        if old_num != new_num:
            sec_changes.setdefault(s_idx, []).append((old_num, new_num))

    # 保守更新同一小节内的局部指代（排除「前文/前述/上文/上述表 N」这类跨节回指）
    single_map = {s: chg[0] for s, chg in sec_changes.items() if len(chg) == 1}
    if single_map:
        caption_lines = {c[0] for c in captions}
        in_fence = False
        cur_sec = 0
        for i, raw in enumerate(lines):
            stripped = raw.strip()
            if stripped.startswith("```"):
                in_fence = not in_fence
                continue
            if in_fence:
                continue
            if stripped.startswith("## "):
                cur_sec += 1
                continue
            if i in caption_lines or cur_sec not in single_map:
                continue
            old_n, new_n = single_map[cur_sec]
            lines[i] = re.sub(
                rf"(?<!前文)(?<!前述)(?<!上文)(?<!上述)(本节表|下表|见表|如表)(\s*){old_n}(?!\d)",
                rf"\g<1>\g<2>{new_n}",
                raw,
            )

    return "".join(lines)


def strip_stray_artifacts(body: str) -> str:
    """清理残留 <!-- FIGURE --> 占位符与悬空未展开的冒号引导句/空子标题。"""
    lines = body.splitlines(keepends=True)
    cleaned_lines: list[str] = []
    in_fence = False

    # 1) 去除代码块之外的残留 <!-- FIGURE ... --> 占位符
    for raw in lines:
        stripped = raw.strip()
        if stripped.startswith("```"):
            in_fence = not in_fence
            cleaned_lines.append(raw)
            continue
        if in_fence:
            cleaned_lines.append(raw)
            continue
        if re.fullmatch(r"<!--\s*FIGURE\b[^>]*-->", stripped, flags=re.I):
            continue
        if re.search(r"<!--\s*FIGURE\b[^>]*-->", raw, flags=re.I):
            raw = re.sub(r"[ \t]*<!--\s*FIGURE\b[^>]*-->[ \t]*", "", raw, flags=re.I)
        cleaned_lines.append(raw)

    # 2) 清理悬空冒号引导句或空子标题（后面仅跟空行，紧接着下一个 # 标题 / --- / EOF）
    in_fence_flags: list[bool] = []
    in_fence = False
    for raw in cleaned_lines:
        if raw.strip().startswith("```"):
            in_fence_flags.append(True)
            in_fence = not in_fence
        else:
            in_fence_flags.append(in_fence)

    def _next_nonblank(start: int) -> str:
        for k in range(start, len(cleaned_lines)):
            s = cleaned_lines[k].strip()
            if s:
                return s
        return ""

    out: list[str] = []
    for i, raw in enumerate(cleaned_lines):
        if in_fence_flags[i]:
            out.append(raw)
            continue
        eol = "\r\n" if raw.endswith("\r\n") else ("\n" if raw.endswith("\n") else "")
        ln = raw[: -len(eol)] if eol else raw
        s = ln.strip()
        if not s:
            out.append(raw)
            continue
        # 去掉包裹加粗/斜体后检查是否以冒号结尾
        unwrapped = re.sub(r"\*{1,2}$", "", s).rstrip()
        ends_colon = unwrapped.endswith("：") or unwrapped.endswith(":")
        # 排除纯 URL / 时间戳 / 表格 / 列表项 / 引用块 / 二级章节大标题（##）
        is_excluded = (
            s.startswith(("## ", "|", "- ", "* ", "> ", "!["))
            or bool(re.match(r"^\d+\.\s", s))
            or unwrapped.endswith(("http:", "https:"))
        )
        if ends_colon and not is_excluded:
            nxt = _next_nonblank(i + 1)
            if (not nxt) or nxt.startswith("#") or nxt == "---":
                # 空子标题（### xxx：）或纯加粗引导行（**要点如下：**）整行删
                if s.startswith("#") or (s.startswith("**") and s.endswith("**")):
                    continue
                # 普通段落：若有多句，仅删最后一句悬空引导句；仅一句则整行删
                sents = re.split(r"(?<=[。！？])", ln)
                if len(sents) > 1:
                    kept = "".join(sents[:-1]).rstrip()
                    if kept:
                        out.append(kept + eol)
                continue
        out.append(raw)

    # 3) 压缩代码块之外的 3+ 连续空行为 2 换行
    final_lines: list[str] = []
    in_fence = False
    blank_run = 0
    for raw in out:
        s = raw.strip()
        if s.startswith("```"):
            in_fence = not in_fence
            blank_run = 0
            final_lines.append(raw)
            continue
        if in_fence:
            final_lines.append(raw)
            continue
        if not s:
            blank_run += 1
            if blank_run <= 1:
                final_lines.append(raw)
            continue
        blank_run = 0
        final_lines.append(raw)

    return "".join(final_lines)


def sanitize_reference_section(body: str) -> str:
    """清理 `## 参考资料` 章节中的无效链接与破坏 Markdown 解析的嵌套方括号。

    - 丢弃目标 URL 不满足 `is_valid_reference_url` 的条目（如 `curriculum://...`、`file://...`）；
    - 将参考资料链接文本内部的 `[` `]` 转为 `(` `)`（如 `[Title [cs.LG]](https://...)`）；
    - 对 URL 里的 `(` `)` 做百分号编码，保证 Markdown 链接恒可正常渲染。
    """
    m = re.search(r"(^##\s*参考资料[^\n]*\r?\n)([\s\S]*)$", body, flags=re.M)
    if not m:
        return body

    header = m.group(1)
    tail = m.group(2)
    # 仅处理到下一个二级标题（若有）
    next_sec = re.search(r"^##\s+", tail, flags=re.M)
    ref_chunk = tail[: next_sec.start()] if next_sec else tail
    after_chunk = tail[next_sec.start() :] if next_sec else ""

    cleaned_lines: list[str] = []
    # 贪婪匹配最后一个 `](url)`，可兼容标题内包含 `[cs.LG cs.AI]` 的脏条目
    link_re = re.compile(r"^(\s*[-*]\s+)\[(.+)\]\(([^)\s]+)\)(\s*)$")

    for raw in ref_chunk.splitlines(keepends=True):
        eol = "\r\n" if raw.endswith("\r\n") else ("\n" if raw.endswith("\n") else "")
        line = raw[: -len(eol)] if eol else raw
        lm = link_re.match(line)
        if not lm:
            # 兜底拦截未闭合或畸形的 curriculum:// 行
            if "curriculum://" in line:
                continue
            cleaned_lines.append(raw)
            continue
        bullet, label, url, trailing = lm.groups()
        norm_url = sanitize_reference_url(url)
        if not is_valid_reference_url(norm_url):
            continue
        safe_label = _short_source_name(label, limit=140)
        cleaned_lines.append(f"{bullet}[{safe_label}]({norm_url}){trailing}{eol}")

    return body[: m.start()] + header + "".join(cleaned_lines) + after_chunk


_THINKING_BLOCK_RE = re.compile(
    r"<\s*(think|thinking|thought|reasoning)\b[^>]*>[\s\S]*?<\s*/\s*\1\s*>",
    re.IGNORECASE,
)
_THINKING_UNCLOSED_PREFIX_RE = re.compile(
    r"^\s*<\s*(?:think|thinking|thought|reasoning)\b[^>]*>[\s\S]*?(?=(?:^---\s*$|^##\s+))",
    re.IGNORECASE | re.MULTILINE,
)


def strip_thinking_blocks(text: str) -> str:
    """硬剥离上游推理模型可能混入正文的 <think>/<thinking>/<thought>/<reasoning> 思考块。"""
    if not text:
        return text
    cleaned = _THINKING_BLOCK_RE.sub("", text)
    cleaned = _THINKING_UNCLOSED_PREFIX_RE.sub("", cleaned)
    # 清理残余孤立开闭思考标签
    cleaned = re.sub(r"</?\s*(?:think|thinking|thought|reasoning)\b[^>]*>", "", cleaned, flags=re.IGNORECASE)
    return cleaned.lstrip("\r\n")


def _strip_leading_body_h1(body: str) -> str:
    """移除正文开头紧随 frontmatter 的冗余一级标题 `# ...`（页面已由 frontmatter.title 渲染主 H1）。

    仅在正文存在 `## ` 二级章节结构且首条非空行是 `# ` 一级标题（且非代码块）时移除，
    防止渲染页在 Hero 标题下方重复出现第二个 4xl H1 并污染目录大纲。
    """
    if not body or "## " not in body:
        return body
    m = re.match(r"^([ \t]*\r?\n)*#[ \t]+[^\r\n]+(?:\r?\n[ \t]*)*", body)
    if not m:
        return body
    rest = body[m.end() :]
    # 保留原始前导空行风格（frontmatter 后常规留一个空行）
    return "\n" + rest.lstrip("\r\n") if body.startswith(("\n", "\r\n")) else rest.lstrip("\r\n")


_INTERNAL_MD_LINK_RE = re.compile(r"(?<!!)\[([^\]]+)\]\((/(?:hotspots|articles)/\d+(?:[#?][^)\s]*)?)\)")


def dedupe_repeated_internal_links(body: str, *, max_per_target: int = 2) -> str:
    """确定性去重站内重复挂链（同一 `/hotspots/{id}` 或 `/articles/{id}` 超过 2 次时，后续仅保留可读锚文本）。

    跳过围栏代码块与末尾 `## 参考资料` 章节，零误伤且幂等。
    """
    if not body or ("/hotspots/" not in body and "/articles/" not in body):
        return body
    seen_counts: dict[str, int] = {}
    out_lines: list[str] = []
    in_fence = False
    in_refs = False
    for raw in body.splitlines(keepends=True):
        s = raw.strip()
        if s.startswith("```"):
            in_fence = not in_fence
            out_lines.append(raw)
            continue
        if not in_fence and re.match(r"^##\s+参考资料\s*$", s):
            in_refs = True
        elif not in_fence and re.match(r"^##\s+\S", s) and in_refs:
            in_refs = False
        if in_fence or in_refs:
            out_lines.append(raw)
            continue

        def _repl(m: re.Match[str]) -> str:
            label, url = m.group(1), m.group(2)
            base_path = url.split("#", 1)[0].split("?", 1)[0].rstrip("/")
            cnt = seen_counts.get(base_path, 0) + 1
            seen_counts[base_path] = cnt
            return m.group(0) if cnt <= max_per_target else label

        out_lines.append(_INTERNAL_MD_LINK_RE.sub(_repl, raw))
    return "".join(out_lines)


def normalize_heading_hierarchy(body: str) -> str:
    """确定性修正 `## ` 章节内跳过 `### ` 直接使用 `#### ` 的层级跳跃（跳过围栏代码块）。"""
    if not body or "#### " not in body:
        return body
    lines = body.splitlines(keepends=True)
    # 先按 `## ` 切块（尊重围栏代码块）
    blocks: list[list[str]] = [[]]
    in_fence = False
    for ln in lines:
        if ln.strip().startswith("```"):
            in_fence = not in_fence
        if not in_fence and re.match(r"^##\s+\S", ln) and blocks[-1]:
            blocks.append([ln])
        else:
            blocks[-1].append(ln)

    out: list[str] = []
    for blk in blocks:
        has_h3 = False
        has_h4 = False
        f = False
        for ln in blk:
            if ln.strip().startswith("```"):
                f = not f
                continue
            if f:
                continue
            if re.match(r"^###\s+\S", ln):
                has_h3 = True
            elif re.match(r"^####\s+\S", ln):
                has_h4 = True
        if has_h4 and not has_h3:
            f = False
            for ln in blk:
                if ln.strip().startswith("```"):
                    f = not f
                    out.append(ln)
                    continue
                if not f and re.match(r"^####(#?)\s+\S", ln):
                    out.append(ln[1:])  # #### -> ###, ##### -> ####
                else:
                    out.append(ln)
        else:
            out.extend(blk)
    return "".join(out)


def postprocess_draft(markdown: str) -> str:
    """汇总后、结构闸与审稿前的确定性 Python 后处理器（10ms、零 LLM 成本）。

    0. 硬剥离任何混入正文的 <think>/<thinking>/<thought>/<reasoning> 思考块；
    1. 保留 YAML frontmatter（同步清洗 sources 中的非公网/合成 URL），剥离紧随其后的冗余正文一级标题 `# ...`；
    2. 自动给 flowchart/graph mermaid 中未加引号的中文/特殊字符节点标签加引号；
    3. 自动重排重复/乱序的 Markdown 表编号（表 1 / 表 1 → 表 1 / 表 2）；
    4. 清理残留 <!-- FIGURE --> 占位符与悬空未展开的冒号引导句/空子标题；
    5. 确定性去重站内重复挂链（同一链接 <= 2 次）与修正 `## -> ####` 跳级标题；
    6. 清洗 `## 参考资料` 中的无效协议链接（如 `curriculum://`）与嵌套方括号。
    """
    if not markdown:
        return markdown
    markdown = strip_thinking_blocks(markdown)
    fm, body = _split_frontmatter_raw(markdown)
    if fm:
        body = _strip_leading_body_h1(body)
    if fm and "curriculum://" in fm:
        # 同步清掉 frontmatter sources 里可能残留的非公网 URL
        try:
            parsed_fm = yaml.safe_load(fm.strip().strip("-").strip())
            if isinstance(parsed_fm, dict) and isinstance(parsed_fm.get("sources"), list):
                parsed_fm["sources"] = [
                    {**s, "url": sanitize_reference_url(str(s.get("url") or ""))}
                    for s in parsed_fm["sources"]
                    if isinstance(s, dict) and is_valid_reference_url(str(s.get("url") or ""))
                ]
                fm = "---\n" + yaml.safe_dump(parsed_fm, allow_unicode=True, sort_keys=False, width=10000).rstrip("\n") + "\n---\n"
        except Exception:
            pass
    body = fix_mermaid_node_labels(body)
    body = renumber_markdown_tables(body)
    body = strip_stray_artifacts(body)
    body = dedupe_repeated_internal_links(body, max_per_target=2)
    body = normalize_heading_hierarchy(body)
    body = sanitize_reference_section(body)
    return fm + body