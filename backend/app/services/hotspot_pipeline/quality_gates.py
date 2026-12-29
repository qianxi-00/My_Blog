"""热点写稿流水线确定性质量门禁与排版自愈模块（Wave 15）。

高内聚抽离：
1. `heal_markdown_artifacts(markdown_text: str) -> str`
   - 跳过 fenced code blocks（``` / ~~~）与 `<!-- FIGURE -->` 占位符，零误伤；
   - 修复未闭合的独立块级公式 `$$`（防前端 KaTeX 吞段）；
   - 修复 GFM 管道表格分隔行与表头列数偏差 1 列的制表瑕疵（防表格退化为纯文本）；
   - 清理参考资料与正文中的假占位链接（example.com / arxiv 0000.00000 / github user/repo / curriculum://）。
2. `audit_antislop_signals(markdown_text: str) -> dict`
   - 2026 扩展版 Anti-Slop 八股开场白、空洞总结腔、高频堆砌修饰词、口头禅复读与伪证据占位符探测器；
   - 输出 `{"passed": bool, "penalty": int, "issues": list[str], "revision_directives": list[str]}`，
     供 `graph.py` 审稿扣分与局部修订提示链直接消费。
3. `run_structural_quality_gates(...)` / `apply_review_quality_gates(...)`
   - 承接 `graph.py` 中 `check_mermaid` 与 `review` 的确定性质量审计与扣分逻辑，给 `graph.py` 解耦瘦身。
"""

from __future__ import annotations

import re
from typing import Any

# ---------------------------------------------------------------------------
# 1. Markdown 分段与确定性排版自愈器（heal_markdown_artifacts）
# ---------------------------------------------------------------------------

_FRONTMATTER_RE = re.compile(r"\A(---\r?\n.*?\r?\n---\r?\n?)", re.S)
_FENCE_OPEN_RE = re.compile(r"^[ \t]*(`{3,}|~{3,})")
_INLINE_CODE_RE = re.compile(r"`[^`\n]+`")
_UNESCAPED_PIPE_RE = re.compile(r"(?<!\\)\|")
_SEP_CELL_RE = re.compile(r"^:?-{1,}:?$")

# 块级公式闭合前若遇到这些结构边界，说明前一个 $$ 必然未闭合
_MATH_HARD_BOUNDARY_RE = re.compile(
    r"^[ \t]*(?:#{1,6}\s+|<!--|!\[|---+\s*$|\|.*\|)"
)
# 看起来像自然语言叙述段落（含中文句号/逗号且无 LaTeX 反斜杠命令），用于定位未闭合 $$ 的自然收尾点
_PROSE_AFTER_BLANK_RE = re.compile(r"[\u4e00-\u9fff]{4,}.*[。！？，、]")
_STANDALONE_BRACKET_MATH_MULTI_RE = re.compile(
    r"(?m)^[ \t]*\\\[[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*\\\][ \t]*$"
)
_STANDALONE_BRACKET_MATH_SINGLE_RE = re.compile(
    r"(?m)^[ \t]*\\\[[ \t]*([^\r\n]+?)[ \t]*\\\][ \t]*$"
)
_INLINE_PAREN_MATH_RE = re.compile(r"(?<!\\)\\\(([^\r\n]+?)(?<!\\)\\\)")
_MATH_TOKEN_HINT_RE = re.compile(r"\\[A-Za-z]+|[=^_<>±×÷∑∫≈≠≤≥]")

# 假占位 URL 规则（严格针对无真实指向的占位域名/ID/协议，避免误伤正常技术文档）
_FAKE_URL_RE = re.compile(
    r"^(?:"
    r"https?://(?:[\w-]+\.)?example\.(?:com|org|net)(?:[/?#].*)?"
    r"|https?://(?:[\w-]+\.)?arxiv\.org/(?:abs|pdf|html)/(?:0{4}\.0{4,5}|1234\.5678\d?|x{4}\.x{4,5})(?:v\d+)?(?:[/?#].*)?"
    r"|https?://(?:www\.)?github\.com/(?:user|username|owner|org|your[-_]?org|your[-_]?user|xxx|placeholder)/(?:repo|repository|your[-_]?repo|project|yyy|example)(?:[/?#].*)?"
    r"|(?:curriculum|placeholder|todo)://\S*"
    r")$",
    re.I,
)

# 列表项整行仅指向假占位链接（常见于 ## 参考资料），直接整行删除
_BULLET_MD_LINK_RE = re.compile(
    r"^([ \t]*[-*+][ \t]+)\[([^\]]+)\]\(([^)\s]+)\)([ \t]*(?:[—–\-:|·].*)?)$"
)
# 行内 Markdown 链接（不匹配图片 `![...](...)`）
_INLINE_MD_LINK_RE = re.compile(r"(?<!!)\[([^\]]+)\]\(([^)\s]+)\)")
# 正文裸假占位 URL
_BARE_FAKE_URL_RE = re.compile(
    r"(?:"
    r"https?://(?:[\w-]+\.)?example\.(?:com|org|net)(?:[^\s)\]>\"'，。；、]*)"
    r"|https?://(?:[\w-]+\.)?arxiv\.org/(?:abs|pdf|html)/(?:0{4}\.0{4,5}|1234\.5678\d?|x{4}\.x{4,5})(?:v\d+)?(?:[^\s)\]>\"'，。；、]*)"
    r"|https?://(?:www\.)?github\.com/(?:user|username|owner|org|your[-_]?org|your[-_]?user|xxx|placeholder)/(?:repo|repository|your[-_]?repo|project|yyy|example)(?:[^\s)\]>\"'，。；、]*)"
    r"|(?:curriculum|placeholder|todo)://[^\s)\]>\"'，。；、]+"
    r")",
    re.I,
)


def _split_frontmatter_verbatim(text: str) -> tuple[str, str]:
    """切分 YAML frontmatter 并 100% 保留原始换行格式。"""
    m = _FRONTMATTER_RE.match(text)
    if not m:
        return "", text
    return m.group(1), text[m.end() :]


def _split_fenced_segments(body: str) -> list[tuple[bool, str]]:
    """把正文切分为 (is_code_fence, text) 交替片段，确保代码块与 Mermaid 源码零改动。"""
    if not body:
        return []
    segments: list[tuple[bool, str]] = []
    buf: list[str] = []
    in_fence = False
    fence_char = ""
    fence_len = 0

    for line in body.splitlines(keepends=True):
        stripped = line.lstrip(" \t")
        if not in_fence:
            m = _FENCE_OPEN_RE.match(line)
            if m:
                if buf:
                    segments.append((False, "".join(buf)))
                    buf = []
                in_fence = True
                token = m.group(1)
                fence_char = token[0]
                fence_len = len(token)
                buf.append(line)
            else:
                buf.append(line)
        else:
            buf.append(line)
            # 闭合围栏：同字符且长度 >= 开围栏，行尾仅空白
            close_m = re.match(rf"^{re.escape(fence_char)}{{{fence_len},}}[ \t]*\r?\n?$", stripped)
            if close_m:
                segments.append((True, "".join(buf)))
                buf = []
                in_fence = False
                fence_char = ""
                fence_len = 0

    if buf:
        segments.append((in_fence, "".join(buf)))
    return segments


def _is_fake_placeholder_url(url: str) -> bool:
    u = str(url or "").strip().strip("<>")
    if not u:
        return False
    return bool(_FAKE_URL_RE.match(u))


def _clean_fake_links_outside_inline_code(line: str) -> str:
    """在单行非代码块文本中，跳过行内反引号代码后剥离假占位链接。"""
    parts: list[str] = []
    pos = 0
    for m in _INLINE_CODE_RE.finditer(line):
        if m.start() > pos:
            parts.append(_replace_fake_links_in_chunk(line[pos : m.start()]))
        parts.append(m.group(0))
        pos = m.end()
    if pos < len(line):
        parts.append(_replace_fake_links_in_chunk(line[pos:]))
    return "".join(parts)


def _replace_fake_links_in_chunk(chunk: str) -> str:
    def _repl_md_link(m: re.Match[str]) -> str:
        label, url = m.group(1), m.group(2)
        if not _is_fake_placeholder_url(url):
            return m.group(0)
        # 若链接锚文本本身也是假 URL，直接清空；否则保留可读锚文本
        if _is_fake_placeholder_url(label.strip()):
            return ""
        return label

    out = _INLINE_MD_LINK_RE.sub(_repl_md_link, chunk)
    out = _BARE_FAKE_URL_RE.sub("", out)
    # 清理剥离裸链接后可能产生的多余连续空格（不破坏行首缩进）
    leading_ws = len(out) - len(out.lstrip(" \t"))
    prefix = out[:leading_ws]
    rest = re.sub(r"[ \t]{2,}", " ", out[leading_ws:])
    return prefix + rest


def _strip_fake_placeholder_links(segment: str) -> str:
    """清理非代码块片段中的假占位链接与假参考条目，保留 HTML 注释占位符。"""
    out_lines: list[str] = []
    for raw in segment.splitlines(keepends=True):
        eol = ""
        if raw.endswith("\r\n"):
            core, eol = raw[:-2], "\r\n"
        elif raw.endswith("\n"):
            core, eol = raw[:-1], "\n"
        else:
            core = raw

        stripped = core.strip()
        # 绝不触碰 <!-- FIGURE: ... --> 等 HTML 注释
        if stripped.startswith("<!--"):
            out_lines.append(raw)
            continue

        # 参考资料或无序列表整条指向假占位链接时整行剔除
        bm = _BULLET_MD_LINK_RE.match(core)
        if bm and _is_fake_placeholder_url(bm.group(3)):
            continue

        # 仅含裸假 URL 的列表项（如 `- https://example.com/foo`）整行剔除
        bare_bullet = re.match(r"^[ \t]*[-*+][ \t]+(\S+)[ \t]*$", core)
        if bare_bullet and _is_fake_placeholder_url(bare_bullet.group(1)):
            continue

        cleaned = _clean_fake_links_outside_inline_code(core)
        # 若行内清理后行尾多余空白产生，仅在发生变更时修整右空白
        if cleaned != core:
            cleaned = cleaned.rstrip(" \t")
        out_lines.append(cleaned + eol)
    return "".join(out_lines)


def _split_gfm_cells(line: str) -> list[str] | None:
    """按 GFM 规则解析管道表单元格（尊重转义 `\\|`）。"""
    s = line.strip()
    if "|" not in s:
        return None
    if s.startswith("|"):
        s = s[1:]
    if s.endswith("|") and not s.endswith(r"\|"):
        s = s[:-1]
    cells = [c.strip() for c in _UNESCAPED_PIPE_RE.split(s)]
    return cells if cells else None


def _is_gfm_separator_cells(cells: list[str] | None) -> bool:
    if not cells or len(cells) < 2:
        return False
    has_dash_pair = False
    for cell in cells:
        if not cell or not _SEP_CELL_RE.match(cell):
            return False
        if "--" in cell:
            has_dash_pair = True
    return has_dash_pair


def _heal_gfm_tables(segment: str) -> str:
    """自动对齐与表头列数偏差 1 列的 GFM 表格分隔行，避免整张表退化为纯文本。"""
    lines = segment.splitlines(keepends=True)
    if len(lines) < 2:
        return segment

    out: list[str] = list(lines)
    i = 0
    while i < len(out) - 1:
        hdr_raw = out[i]
        sep_raw = out[i + 1]
        hdr_core = hdr_raw.rstrip("\r\n")
        sep_core = sep_raw.rstrip("\r\n")
        sep_eol = sep_raw[len(sep_core) :]

        # 跳过 HTML 注释或空行
        if not hdr_core.strip() or hdr_core.lstrip().startswith("<!--"):
            i += 1
            continue

        sep_cells = _split_gfm_cells(sep_core)
        if not _is_gfm_separator_cells(sep_cells):
            i += 1
            continue

        hdr_cells = _split_gfm_cells(hdr_core)
        # 表头本身不能也是分隔行，且至少 2 列
        if not hdr_cells or len(hdr_cells) < 2 or _is_gfm_separator_cells(hdr_cells):
            i += 1
            continue

        assert sep_cells is not None
        diff = len(hdr_cells) - len(sep_cells)
        if abs(diff) == 1:
            indent_len = len(sep_core) - len(sep_core.lstrip(" \t"))
            indent = sep_core[:indent_len]
            if diff == 1:
                repaired_cells = [*sep_cells, "---"]
            else:
                repaired_cells = sep_cells[: len(hdr_cells)]
            out[i + 1] = f"{indent}| " + " | ".join(repaired_cells) + f" |{sep_eol}"
            i += 2
            continue

        i += 1
    return "".join(out)


def _replace_inline_paren_math_in_line(line: str) -> str:
    """在单行非代码块文本中，跳过行内反引号代码后将 `\\(...\\)` 转为 `$...$`。"""
    if r"\(" not in line:
        return line
    parts: list[str] = []
    pos = 0

    def _repl(m: re.Match[str]) -> str:
        inner = m.group(1).strip()
        if not inner:
            return m.group(0)
        return f"${inner}$"

    for m in _INLINE_CODE_RE.finditer(line):
        if m.start() > pos:
            parts.append(_INLINE_PAREN_MATH_RE.sub(_repl, line[pos : m.start()]))
        parts.append(m.group(0))
        pos = m.end()
    if pos < len(line):
        parts.append(_INLINE_PAREN_MATH_RE.sub(_repl, line[pos:]))
    return "".join(parts)


def _normalize_latex_delimiters(segment: str) -> str:
    """将上游推理模型输出的 LaTeX 定界符 `\\[...\\]` / `\\(...\\)` 规范化为 KaTeX/remark-math 兼容的 `$$...$$` / `$...$`。

    安全约束：
    - 仅由 `heal_markdown_artifacts` 在非围栏代码块片段上调用；
    - 仅转换独立成块的 `\\[...\\]`，绝不触碰 Markdown 链接标题中的转义方括号（如 `[MLA \\[Deep Dive\\]](url)`）；
    - 行内 `\\(...\\)` 严格跳过反引号行内代码与 HTML 注释。
    """
    if r"\[" not in segment and r"\(" not in segment:
        return segment

    default_eol = "\r\n" if "\r\n" in segment else "\n"

    def _repl_multi(m: re.Match[str]) -> str:
        inner = m.group(1).strip("\r\n")
        if not inner.strip() or re.search(r"(?m)^#{1,6}\s+", inner):
            return m.group(0)
        return f"$${default_eol}{inner}{default_eol}$$"

    def _repl_single(m: re.Match[str]) -> str:
        inner = m.group(1).strip()
        if not inner or not _MATH_TOKEN_HINT_RE.search(inner):
            return m.group(0)
        return f"$${default_eol}{inner}{default_eol}$$"

    cur = _STANDALONE_BRACKET_MATH_MULTI_RE.sub(_repl_multi, segment)
    cur = _STANDALONE_BRACKET_MATH_SINGLE_RE.sub(_repl_single, cur)

    if r"\(" not in cur:
        return cur

    out_lines: list[str] = []
    for raw in cur.splitlines(keepends=True):
        if raw.lstrip().startswith("<!--"):
            out_lines.append(raw)
        else:
            out_lines.append(_replace_inline_paren_math_in_line(raw))
    return "".join(out_lines)


def _count_math_delimiters(line: str) -> int:
    """统计一行中（行内代码之外的）块级公式定界符 `$$` 出现次数。"""
    cleaned = _INLINE_CODE_RE.sub("", line)
    return len(re.findall(r"(?<!\\)\$\$", cleaned))


def _heal_block_math(segment: str) -> str:
    """确定性修复未闭合的块级公式 `$$`，防止前端 KaTeX 吞噬后续正文。"""
    lines = segment.splitlines(keepends=True)
    if not lines:
        return segment

    # 检测默认换行风格（保留 \r\n 或 \n）
    default_eol = "\r\n" if "\r\n" in segment else "\n"

    out: list[str] = []
    i = 0
    n = len(lines)
    while i < n:
        raw = lines[i]
        core = raw.rstrip("\r\n")
        eol = raw[len(core) :] or default_eol

        if core.lstrip().startswith("<!--"):
            out.append(raw)
            i += 1
            continue

        cnt = _count_math_delimiters(core)
        if cnt % 2 == 0:
            out.append(raw)
            i += 1
            continue

        # 遇到奇数个 `$$`（通常是开定界符 `$$` 或 `$$ formula`）——向前探测是否在本结构段内正常闭合
        close_idx: int | None = None
        boundary_idx = n
        for j in range(i + 1, n):
            j_core = lines[j].rstrip("\r\n")
            if _MATH_HARD_BOUNDARY_RE.match(j_core):
                boundary_idx = j
                break
            if _count_math_delimiters(j_core) % 2 == 1:
                close_idx = j
                break

        if close_idx is not None:
            # 本块级公式已正常成对闭合，100% 原样保留
            out.extend(lines[i : close_idx + 1])
            i = close_idx + 1
            continue

        # 未闭合块级公式！确定公式正文应在哪一行安全收尾
        stripped = core.strip()
        same_line_formula = ""
        if stripped.startswith("$$"):
            same_line_formula = stripped[2:].strip()
        elif stripped.endswith("$$") and len(stripped) > 2:
            same_line_formula = stripped[:-2].strip()

        # 向后收集属于该公式的内容行，遇到“空行后紧跟中文叙述段”即提前收尾
        formula_end = i
        has_formula_content = bool(same_line_formula)
        j = i + 1
        while j < boundary_idx:
            j_core = lines[j].rstrip("\r\n")
            if not j_core.strip():
                # 探查空行之后的第一个非空行
                k = j + 1
                while k < boundary_idx and not lines[k].strip():
                    k += 1
                if k >= boundary_idx:
                    break
                next_nonempty = lines[k].rstrip("\r\n").strip()
                if has_formula_content and (
                    _PROSE_AFTER_BLANK_RE.search(next_nonempty)
                    or next_nonempty.startswith(("- ", "* ", "> "))
                ):
                    break
                j += 1
                continue
            has_formula_content = True
            formula_end = j
            j += 1

        if not has_formula_content:
            # 孤立的空 `$$` 残留（无公式正文），安全剥离避免吞段
            i += 1
            continue

        # 若前一行非空，补一个空行以保证 KaTeX 独立块级渲染
        if out and out[-1].strip():
            out.append(default_eol)

        if same_line_formula:
            out.append(f"$${eol}")
            out.append(f"{same_line_formula}{eol}")
        else:
            # 确保开头 $$ 独占一行且带换行
            out.append(core + eol)

        # 复制后续公式行
        for k in range(i + 1, formula_end + 1):
            k_raw = lines[k]
            if not k_raw.endswith(("\n", "\r\n")):
                out.append(k_raw + eol)
            else:
                out.append(k_raw)

        # 安全补齐闭合 $$
        next_idx = formula_end + 1
        needs_trailing_blank = next_idx < n and bool(lines[next_idx].strip())
        closing_eol = eol if (next_idx < n or raw.endswith(("\n", "\r\n"))) else ""
        out.append(f"$${closing_eol}")
        if needs_trailing_blank:
            out.append(default_eol)

        i = next_idx

    return "".join(out)


def heal_markdown_artifacts(markdown_text: str) -> str:
    """确定性 Markdown 数学公式、GFM 表格与假链接自愈器（零 LLM 成本、幂等）。

    保证：
    1. Fenced code blocks（``` / ~~~，含 Mermaid）与 `<!-- FIGURE -->` 占位符 100% 原样保留；
    2. 未闭合的独立块级公式 `$$` 自动安全补齐并规范空行包裹，消除前端 KaTeX 吞段；
    3. GFM 管道表格分隔行与表头列数偏差 1 列时按表头有效列数自动对齐；
    4. 参考资料与正文中残留的假占位链接（example.com / arxiv 0000.00000 / github user/repo / curriculum://）自动清理。
    """
    if not markdown_text:
        return markdown_text

    fm, body = _split_frontmatter_verbatim(markdown_text)
    segments = _split_fenced_segments(body)
    healed_parts: list[str] = []
    for is_code, seg in segments:
        if is_code:
            healed_parts.append(seg)
            continue
        cur = _strip_fake_placeholder_links(seg)
        cur = _heal_gfm_tables(cur)
        cur = _normalize_latex_delimiters(cur)
        cur = _heal_block_math(cur)
        healed_parts.append(cur)
    return fm + "".join(healed_parts)


# ---------------------------------------------------------------------------
# 2. 2026 扩展版 Anti-Slop 八股套话与伪证据探测器（audit_antislop_signals）
# ---------------------------------------------------------------------------

# 典型 AI 八股开场白（单次即命中）
ANTISLOP_OPENING_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("在当今人工智能飞速发展的", re.compile(r"在当今(?:人工智能|AI|大模型|科技)(?:飞速|高速|蓬勃)发展(?:的|时代|背景下)")),
    ("让我们一起深入探索", re.compile(r"让我们一起(?:深入)?(?:探索|走进|揭开|剖析)")),
    ("随着人工智能技术的不断发展", re.compile(r"随着(?:人工智能|AI|大模型)技术的(?:不断|快速|飞速)发展")),
    ("本文将带你全面了解", re.compile(r"本文将带你(?:全面|深入|一文)(?:了解|掌握|解析)")),
    ("废话不多说，直接上干货", re.compile(r"废话不多说[，,]?\s*(?:直接上干货|我们直接开始)")),
)

# 空洞总结腔（单次即命中）
ANTISLOP_CLOSING_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("总而言之，本文不仅", re.compile(r"(?:总而言之|综上所述)[，,]?\s*(?:本文|该研究|这项技术|这一方法)不仅")),
    ("展望未来，我们有理由相信", re.compile(r"展望未来[，,]?\s*我们有理由相信")),
    ("开启了全新篇章", re.compile(r"(?:开启了|翻开了)(?:全新|新的)(?:篇章|时代)")),
    ("具有划时代的里程碑意义", re.compile(r"具有(?:划时代|里程碑式?)的(?:重大)?意义")),
    ("必将引领新一轮", re.compile(r"必将(?:引领|掀起)新一轮")),
)

# 高频堆砌修饰/过渡词（超出上限即命中）
ANTISLOP_FILLER_LIMITS: dict[str, int] = {
    "毋庸置疑": 1,
    "显而易见": 1,
    "不言而喻": 1,
    "总而言之": 1,
    "综上所述": 1,
    "值得注意的是": 1,
    "不难发现": 1,
    "换句话说": 2,
}

# 2026 口头禅与账本隐喻超阈值复读（超出上限即命中）
ANTISLOP_CATCHPHRASE_LIMITS: dict[str, int] = {
    "核心账本": 1,
    "算清楚这笔账": 1,
    "算一笔账": 1,
    "工程账本": 1,
    "账本": 2,
    "闭环": 2,
    "护城河": 1,
    "赋能": 1,
    "范式转移": 1,
    "值得一提的是": 1,
}

# 伪证据与未填占位符（单次即严重扣分）
ANTISLOP_PLACEHOLDER_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("[TODO]", re.compile(r"[\[\【]\s*TODO\s*[\]\】]|\bTODO\s*[:：]", re.I)),
    ("[插入数据]", re.compile(r"[\[\【]\s*(?:插入数据|待补充|待填|数据待补|此处插入(?:图表|数据|公式)|来源待补)\s*[\]\】]")),
    ("TBD", re.compile(r"\b(?:TBD|TBA)\b", re.I)),
    ("来源待补", re.compile(r"来源待补")),
    ("虚构推演算术", re.compile(r"笔者构造|示例设定[，,]非论文实测|非论文实测|本文自拟示例|自拟简化样例")),
)

# 对立排比套话（「不是……而是……」「并非……而是……」「与其说……不如说……」，全篇上限 <= 3，禁止进入二级标题）
ANTISLOP_CONTRAST_LIMIT = 3
ANTISLOP_CONTRAST_RE = re.compile(
    r"(?:不是|并非)[^。\n！？]{1,36}?而是|与其说[^。\n！？]{1,36}?不如说"
)
# 内部编辑/精修元话术残留（不得出现在面向读者的成稿中）
ANTISLOP_META_EDITING_RE = re.compile(
    r"(?:原稿|上一稿|初稿中|本次精修|精修后|按审稿意见|审稿意见要求)"
)


def _strip_code_and_urls_for_audit(markdown_text: str) -> str:
    """剔除 frontmatter、围栏代码块、行内代码、HTML 注释与 URL，仅审计自然语言正文。"""
    _, body = _split_frontmatter_verbatim(str(markdown_text or ""))
    prose_parts = [seg for is_code, seg in _split_fenced_segments(body) if not is_code]
    text = "\n".join(prose_parts)
    text = re.sub(r"<!--[\s\S]*?-->", " ", text)
    text = _INLINE_CODE_RE.sub(" ", text)
    text = re.sub(r"https?://\S+", " ", text)
    return text


def audit_antislop_signals(
    markdown_text: str,
    *,
    plan: dict[str, Any] | None = None,
    bulk_topic: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """2026 扩展版 Anti-Slop 八股套话与伪证据探测器（支持闭环领域术语与教学算例豁免）。

    返回契约：
        {
            "passed": bool,
            "penalty": int,
            "issues": list[str],
            "revision_directives": list[str],
        }
    """
    from .writer import is_closed_loop_topic, is_curriculum_context

    prose = _strip_code_and_urls_for_audit(markdown_text)
    if not prose.strip():
        return {"passed": True, "penalty": 0, "issues": [], "revision_directives": []}

    fm_meta, _ = _parse_frontmatter_safe(markdown_text)
    closed_loop_domain = is_closed_loop_topic(
        plan, bulk_topic, title=str(fm_meta.get("title") or "")
    )
    curriculum_ctx = is_curriculum_context(plan, bulk_topic)

    issues: list[str] = []
    directives: list[str] = []
    penalty = 0

    # 1) 八股开场白检测
    opening_hits: list[str] = []
    for label, pat in ANTISLOP_OPENING_PATTERNS:
        m = pat.search(prose)
        if m:
            opening_hits.append(m.group(0))
    if opening_hits:
        dedup = list(dict.fromkeys(opening_hits))
        penalty += min(10, 4 * len(dedup))
        joined = " / ".join(f"「{h}」" for h in dedup[:4])
        issues.append(f"命中 AI 八股开场白/空洞引导：{joined}")
        directives.append(
            f"删除八股开场句式 {joined}，改为首句直入具体技术瓶颈、一手实验指标或核心架构改动。"
        )

    # 2) 空洞总结腔检测
    closing_hits: list[str] = []
    for label, pat in ANTISLOP_CLOSING_PATTERNS:
        m = pat.search(prose)
        if m:
            closing_hits.append(m.group(0))
    if closing_hits:
        dedup = list(dict.fromkeys(closing_hits))
        penalty += min(10, 4 * len(dedup))
        joined = " / ".join(f"「{h}」" for h in dedup[:4])
        issues.append(f"命中空洞总结腔：{joined}")
        directives.append(
            f"删除空洞总结升华句式 {joined}，改写为明确的工程适用边界、性能代价与未解决瓶颈。"
        )

    # 3) 高频堆砌修饰/过渡词
    filler_violations: list[tuple[str, int, int]] = []
    for word, limit in ANTISLOP_FILLER_LIMITS.items():
        cnt = prose.count(word)
        if cnt > limit:
            filler_violations.append((word, cnt, limit))
    if filler_violations:
        penalty += min(9, 3 * len(filler_violations))
        desc = "、".join(f"「{w}」{c}次(上限<={lim})" for w, c, lim in filler_violations)
        issues.append(f"高频修饰/过渡套话堆砌：{desc}")
        directives.append(
            f"削减高频修饰/过渡词（{desc}），将主观断言替换为可核验的因果机制或基准数据对比。"
        )

    # 4) 2026 口头禅 / 账本隐喻复读
    catch_violations: list[tuple[str, int, int]] = []
    covered_subphrases: set[str] = set()
    for phrase, limit in ANTISLOP_CATCHPHRASE_LIMITS.items():
        eff_limit = 12 if (phrase == "闭环" and closed_loop_domain) else limit
        cnt = prose.count(phrase)
        if cnt > eff_limit:
            catch_violations.append((phrase, cnt, eff_limit))
            covered_subphrases.add(phrase)
    if catch_violations:
        penalty += min(12, 4 * len(catch_violations))
        desc = "、".join(f"「{p}」{c}次(上限<={lim})" for p, c, lim in catch_violations)
        issues.append(f"口头禅超阈值复读：{desc}")
        directives.append(
            f"消除复读口头禅（{desc}），改为直接给出显存(GB)/延迟(ms)/吞吐(tok/s)/FLOPs 等具体技术度量。"
        )

    # 5) 对立排比套话（「不是/并非……而是…… / 与其说……不如说……」）超限与标题禁用
    contrast_hits = ANTISLOP_CONTRAST_RE.findall(prose)
    if len(contrast_hits) > ANTISLOP_CONTRAST_LIMIT:
        excess = len(contrast_hits) - ANTISLOP_CONTRAST_LIMIT
        penalty += min(12, 3 + 2 * excess)
        issues.append(
            f"对立排比套话堆砌：「不是/并非……而是…… / 与其说……不如说……共 {len(contrast_hits)} 次(上限<={ANTISLOP_CONTRAST_LIMIT})」"
        )
        directives.append(
            f"删改多余的「不是……而是…… / 并非……而是…… / 与其说……不如说……」句式至全篇 <= {ANTISLOP_CONTRAST_LIMIT} 次，改为直接陈述技术机制与实测数据。"
        )
    cliche_h2 = [
        h.strip()
        for h in re.findall(r"(?m)^##\s+([^\n]+)$", prose)
        if ANTISLOP_CONTRAST_RE.search(h)
    ]
    if cliche_h2:
        penalty += min(8, 4 * len(cliche_h2))
        joined_h2 = " / ".join(f"「{h[:28]}」" for h in cliche_h2[:3])
        issues.append(f"二级标题含对立排比套话：{joined_h2}")
        directives.append(f"改写二级标题 {joined_h2}，去掉「不是……而是……」句式，改为简洁客观的技术小标题。")

    # 6) 内部编辑/精修过程元话术残留检测
    meta_hits = list(dict.fromkeys(ANTISLOP_META_EDITING_RE.findall(prose)))
    if meta_hits:
        penalty += min(10, 5 * len(meta_hits))
        joined_meta = " / ".join(f"「{m}」" for m in meta_hits[:4])
        issues.append(f"正文残留内部编辑/精修元话术：{joined_meta}")
        directives.append(
            f"删除内部编辑过程措辞 {joined_meta}，改为面向读者的自然独立技术文章叙述。"
        )

    # 7) 伪造占位符与未填数据检测（系统教学专栏诚实标注「非论文实测」的算例推演不误杀）
    placeholder_hits: list[str] = []
    for label, pat in ANTISLOP_PLACEHOLDER_PATTERNS:
        m = pat.search(prose)
        if m:
            matched_txt = m.group(0).strip()
            if curriculum_ctx and label == "虚构推演算术" and matched_txt in (
                "非论文实测",
                "示例设定，非论文实测",
                "示例设定,非论文实测",
            ):
                continue
            placeholder_hits.append(matched_txt)
    if placeholder_hits:
        dedup = list(dict.fromkeys(placeholder_hits))
        penalty += min(18, 6 * len(dedup))
        joined = " / ".join(f"「{h}」" for h in dedup[:5])
        issues.append(f"检测到伪证据或未填占位符：{joined}")
        directives.append(
            f"彻底清理伪证据/占位标记 {joined}，必须替换为【一手事实证据包】里的真实读数，若材料未报告则明确标注未公开。"
        )

    penalty = min(30, penalty)
    return {
        "passed": len(issues) == 0,
        "penalty": penalty,
        "issues": issues,
        "revision_directives": directives,
    }


def locate_antislop_section_fixes(
    markdown_text: str,
    *,
    max_sections: int = 3,
) -> list[dict[str, str]]:
    """按 `## 章节名` 逐节扫描 Anti-Slop 信号，输出局部修订清单 `[{"heading", "issue"}]`。"""
    _, body = _split_frontmatter_verbatim(str(markdown_text or ""))
    matches = list(re.finditer(r"(?m)^##\s+([^\n]+)\n([\s\S]*?)(?=^##\s+|\Z)", body))
    fixes: list[dict[str, str]] = []
    for m in matches:
        heading = m.group(1).strip()
        if not heading or heading.startswith("参考资料"):
            continue
        sec_audit = audit_antislop_signals(m.group(2))
        if not sec_audit["passed"]:
            directive = "；".join(sec_audit["revision_directives"][:2])
            fixes.append({"heading": heading, "issue": directive[:260]})
            if len(fixes) >= max_sections:
                break
    return fixes


# ---------------------------------------------------------------------------
# 3. 与 graph.py 对接的结构闸与审稿质量门禁编排函数
# ---------------------------------------------------------------------------


def run_structural_quality_gates(
    draft_md: str,
    *,
    plan: dict[str, Any] | None = None,
    bulk_topic: dict[str, Any] | None = None,
    max_body_chars_soft: int = 7500,
    max_title_chars: int = 28,
) -> tuple[str, list[str], dict[str, Any]]:
    """执行确定性排版自愈 + 后处理 + 8 项结构与反 Slop 硬闸，返回 `(draft, errors, metrics)`。"""
    from .tools import validate_mermaid_blocks
    from .writer import (
        count_real_code_blocks,
        detect_reference_issues,
        detect_slop_issues,
        detect_title_issues,
        detect_truncation_issues,
        postprocess_draft,
        resolve_length_budget,
    )

    healed = heal_markdown_artifacts(draft_md)
    draft = postprocess_draft(healed)

    fm, body = _parse_frontmatter_safe(draft)
    errors: list[str] = []

    min_chars, target_low, target_high = resolve_length_budget(plan or {}, bulk_topic or {})

    table_count = len(re.findall(r"(?m)^\|[^\n]*\|\s*$\n\|[\s:|-]+\|\s*$", draft))
    mermaid_count = len(re.findall(r"```mermaid", draft))
    img_count = len(re.findall(r"!\[[^\]]*\]\([^)]+\)", draft))
    code_count = count_real_code_blocks(draft)

    # 闸 1：若存在 mermaid，必须通过白名单语法校验；且全篇至少 1 张真实架构/流程图（原图或 mermaid）
    if mermaid_count > 0:
        errors += validate_mermaid_blocks(draft)
    if (mermaid_count + img_count) < 1:
        errors.append("缺少真实架构/流程图：需至少 1 张论文原图、真实数据图或白名单 mermaid 流程图")

    # 闸 2：至少 1 个有真实数据支撑的 Markdown 对比表
    if table_count < 1:
        errors.append("Markdown 表格只有 0 个，需至少 1 个有数据/参数支撑的对比表")

    # 闸 3：工程/论文深度文必须包含至少 1 段真实代码/伪代码/配置块（不能全是 mermaid）
    if code_count < 1:
        errors.append(
            "缺少真实代码/伪代码/配置块（需至少 1 段 ```python / ```typescript / ```rust / ```bash / ```yaml 等非 mermaid 代码块）"
        )

    # 闸 4：分层字数底线（深度论文/专栏 >=2400，工具/动态 >=1800），杜绝注水
    chars = len(re.findall(r"[\u4e00-\u9fff]", body))
    if chars < min_chars:
        errors.append(
            f"正文中文字数 {chars} < 体裁底线 {min_chars}，请补充一手实验证据或核心机制拆解（禁止注水凑字）"
        )

    # 闸 5：标题卫生门禁（<= 28 字，禁反问句标题党，禁双冒号）
    title = str(fm.get("title") or "").strip()
    errors += detect_title_issues(title, max_chars=max_title_chars)

    # 闸 6：反 Slop 词频硬熔断 + 传统套话 + 虚构算术拦截（领域术语与教学算例感知）
    errors += detect_slop_issues(body, plan=plan, bulk_topic=bulk_topic, title=title)

    # 闸 7：防截断门禁（未闭合代码块/公式块/半截句子/半截链接）
    errors += detect_truncation_issues(body)

    # 闸 8：参考资料真伪门禁（严禁「来源待补」与无效链接）
    errors += detect_reference_issues(draft)

    metrics = {
        "table_count": table_count,
        "mermaid_count": mermaid_count,
        "img_count": img_count,
        "code_count": code_count,
        "chars": chars,
        "min_chars": min_chars,
        "target_low": target_low,
        "target_high": target_high,
        "title_len": len(title),
        "over_soft_limit": chars > max_body_chars_soft,
    }
    return draft, errors, metrics


def build_review_audit_addendum(
    draft_md: str,
    *,
    body_chars: int,
    max_body_chars_soft: int = 7500,
    plan: dict[str, Any] | None = None,
    bulk_topic: dict[str, Any] | None = None,
) -> tuple[list[str], dict[str, Any]]:
    """为审稿 LLM 生成确定性审计附加提示块（超长减脂 + Anti-Slop 2026 预警，防双重扣分）。"""
    blocks: list[str] = []
    if body_chars > max_body_chars_soft:
        blocks.append(
            f"【超长减脂提醒】当前正文中文字数为 {body_chars}（超过 {max_body_chars_soft} 字上限），"
            "请严查重复铺垫、车轱辘话与注水段落，并扣分要求精简至 5000-6200 纯汉字（切勿砍穿 4500 字底线）！"
        )
    audit = audit_antislop_signals(draft_md, plan=plan, bulk_topic=bulk_topic)
    if not audit["passed"]:
        lines = [
            "【确定性反八股与伪证据审计预警（程序将自动执行门禁扣分，请核查并在 section_fixes 指出精确修改位置，勿在你的打分中重复叠加扣分）】",
            *[f"- 问题：{iss}" for iss in audit["issues"]],
            *[f"- 修订指令：{d}" for d in audit["revision_directives"]],
        ]
        blocks.append("\n".join(lines))
    return blocks, audit


def apply_review_quality_gates(
    verdict: str,
    score: int,
    notes: list[str],
    section_fixes: list[dict[str, Any]],
    *,
    draft_md: str,
    body_chars: int,
    min_score: int,
    max_body_chars_soft: int = 7500,
    antislop_audit: dict[str, Any] | None = None,
) -> tuple[str, int, list[str], list[dict[str, Any]], dict[str, Any]]:
    """在审稿结果上施加确定性 Anti-Slop 扣分、局部去八股指令、超长减脂与发布分数硬门槛。"""
    audit = antislop_audit if antislop_audit is not None else audit_antislop_signals(draft_md)
    out_verdict = verdict
    out_score = int(score)
    out_notes = list(notes)
    out_fixes = list(section_fixes)

    # 1) 2026 Anti-Slop 确定性扣分与精准到句式的去八股修订指令
    if not audit["passed"]:
        penalty = int(audit.get("penalty") or 0)
        if penalty > 0:
            out_score = max(0, out_score - penalty)
        if out_verdict == "pass":
            out_verdict = "revise"
        # 注入精准去八股指令至审稿意见前部（供下一轮 write / patch_sections 消费）
        injected: list[str] = [
            f"【反八股门禁 -{penalty}分】" + "；".join(audit["issues"][:3])
        ]
        for directive in audit["revision_directives"][:4]:
            injected.append(f"【去八股指令】{directive}")
        out_notes = injected + out_notes

        # 按章节定位八股问题，补齐 section_fixes 支撑手术刀局部修订
        existing_headings = {str(f.get("heading") or "").strip() for f in out_fixes if isinstance(f, dict)}
        for sf in locate_antislop_section_fixes(draft_md, max_sections=3):
            if sf["heading"] not in existing_headings and len(out_fixes) < 6:
                out_fixes.append(sf)
                existing_headings.add(sf["heading"])

    # 2) 超长减脂硬扣分：超过软上限强制扣分并要求删冗减脂，同时提醒守住 4500 字底线
    if body_chars > max_body_chars_soft:
        out_score = min(out_score, 82)
        if out_verdict == "pass":
            out_verdict = "revise"
        out_notes.insert(
            0,
            f"【超长减脂】正文 {body_chars} 字超过 {max_body_chars_soft} 字上限，存在冗余注水，请保留核心推导、公式、代码与实测表，温和精简至 5000-6200 纯汉字区间（严禁过度压缩导致低于 4500 纯汉字底线）",
        )

    # 3) 程序质量硬门槛：v2/v3 bulk/curriculum/polish 严格 >= 85 分
    if out_verdict == "pass" and out_score < min_score:
        out_verdict = "revise"
        out_notes.insert(0, f"【程序门槛】审稿分 {out_score} < 发布线 {min_score}——按下列意见润色提质后重交")

    return out_verdict, out_score, out_notes, out_fixes, audit


def _parse_frontmatter_safe(markdown: str) -> tuple[dict[str, Any], str]:
    """轻量独立 frontmatter 解析，避免对 graph.py 产生循环导入。"""
    import yaml

    stripped = (markdown or "").lstrip()
    if not stripped.startswith("---"):
        return {}, markdown or ""
    end = stripped.find("\n---", 3)
    if end == -1:
        return {}, markdown or ""
    try:
        fm = yaml.safe_load(stripped[4:end]) or {}
    except Exception:
        return {}, markdown or ""
    return (fm if isinstance(fm, dict) else {}), stripped[end + 4 :]
