"""多模板确定性 SVG 信息图与数据图引擎（纯 Python、零外部依赖、严格 XML 合法与无障碍）。

覆盖六类自绘 SVG：
1. `render_architecture_flow_svg(spec)`：多阶段系统架构与数据流图（含模块徽章、创新高亮、流转标签与底部结论条）
2. `render_worked_example_svg(spec)`：具体实例分步推演图（输入样例 → 步骤链与中间数据 → 输出结果）
3. `render_comparison_matrix_svg(spec)`：多方案多指标分组对比矩阵/条形图（自动归一化并高亮优胜项）
4. `render_quantitative_benchmark_svg(spec)`：高精度带网格线与数值标注的真实定量对比横向条形/增量图
5. `render_bar_chart(head, rows, ci, title)`：从正文数值表自动提取的横向对比条形图（向后兼容）
6. `render_outline(md)`：按正文章节提取的分析路径流程图（向后兼容）

所有自绘图共用同一套 THEME 卡片画布（显式浅色圆角卡片 + 边框阴影 + `role="img"`/`<title>`/`<desc>` 无障碍语义），
确保在浅色与深色页面主题下都清晰易读，并通过 xml.etree.ElementTree 严格校验。
"""
from __future__ import annotations

import json
import math
import re
from typing import Any
import unicodedata
import xml.etree.ElementTree as ET

from .paper_tools import _FIGURE_STAGE, _IMAGE_BRANCH, _IMAGE_PREFIX, _today_bj, build_figure_url

# 自绘图统一视觉：保留全部旧键向后兼容，新增语义色板供多模板信息图使用
THEME: dict[str, Any] = {
    "width": 720,
    "font": "Inter, -apple-system, 'PingFang SC', 'Microsoft YaHei', monospace",
    "mono": "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
    "bg": "#ffffff",
    "title": "#1f2937",
    "sub": "#6b7280",
    "text": "#374151",
    "bar": "#6366f1",
    "bar_soft": "#eef2ff",
    "line": "#c7d2fe",
    "accent": "#a5b4fc",
    # 扩展语义色板
    "border": "#e2e8f0",
    "grid": "#e2e8f0",
    "axis": "#94a3b8",
    "surface": "#f8fafc",
    "surface_alt": "#f1f5f9",
    "muted": "#64748b",
    "primary": "#4f46e5",
    "primary_soft": "#eef2ff",
    "primary_border": "#6366f1",
    "positive": "#059669",
    "negative": "#e11d48",
    "input_bg": "#f0f9ff",
    "input_border": "#0284c7",
    "input_text": "#0369a1",
    "output_bg": "#ecfdf5",
    "output_border": "#059669",
    "output_text": "#047857",
    "winner_bg": "#eef2ff",
    "winner_border": "#4f46e5",
    "footer_bg": "#f8fafc",
    "series": ["#4f46e5", "#0284c7", "#059669", "#d97706", "#e11d48"],
}

_NUM = re.compile(r"^-?\d+(?:\.\d+)?$")
_TBL_ROW = re.compile(r"^\|(.+)\|\s*$")
_TBL_SEP = re.compile(r"^\|[\s:|-]+\|\s*$")
# 剥离 XML 1.0 非法控制字符、C1 控制符、非法 UTF-16 代理项与 BOM 尾部非字符
_XML_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ud800-\udfff\ufffe\uffff]")
_LOWER_IS_BETTER_RE = re.compile(
    r"(延迟|时延|耗时|显存|内存|成本|费用|开销|误差|困惑度|错误率|latency|time|ms|μs|us|ns|memory|vram|cost|loss|error|ppl|perplexity)",
    re.I,
)
_HIGHER_OVERRIDE_RE = re.compile(
    r"(带宽|吞吐|容量|上限|准确率|成功率|得分|加速|倍数|bandwidth|throughput|tok/s|tokens/s|fps|qps|speedup|acc|score)",
    re.I,
)
_REMOTE_URL_RE = re.compile(r"(https?://|@import\s+url\s*\()", re.I)
_NON_METRIC_COL_RE = re.compile(
    r"^(年份|时间|日期|序号|编号|排名|版本|模型|方法|方案|名称|备注|说明|来源|链接|year|date|rank|version|method|model|name|note|desc|source|id|#)$",
    re.I,
)


def _cells(line: str) -> list[str]:
    return [c.strip() for c in line.strip().strip("|").split("|")]


def _to_num(s: Any) -> float | None:
    if isinstance(s, bool):
        return None
    if isinstance(s, (int, float)):
        return float(s)
    text = str(s or "").replace(",", "").strip()
    m = re.search(r"-?\d+(?:\.\d+)?", text)
    if not m:
        return None
    try:
        return float(m.group(0))
    except Exception:
        return None


def _pick_table(md: str, skip_anchors: set[str] | None = None):
    """挑有 >=2 行数据且存在数值列的表，返回 (表头, 行, 数值列, 所属小节标题)。"""
    lines = md.splitlines()
    anchor = ""
    best = None
    skip_anchors = skip_anchors or set()
    i = 0
    while i < len(lines):
        line = lines[i]
        if line.startswith("## "):
            anchor = line[3:].strip()
        if _TBL_ROW.match(line) and i + 1 < len(lines) and _TBL_SEP.match(lines[i + 1]):
            head = _cells(line)
            rows, j = [], i + 2
            while j < len(lines) and _TBL_ROW.match(lines[j]):
                rows.append(_cells(lines[j]))
                j += 1
            for ci in range(1, len(head)):
                vals = [_to_num(r[ci]) if ci < len(r) else None for r in rows]
                if sum(1 for v in vals if v is not None) >= 2:
                    if anchor not in skip_anchors and (best is None or len(rows) > len(best[1])):
                        best = (head, rows, ci, anchor)
                    break
            i = j
            continue
        i += 1
    return best


def _clean_text(s: Any) -> str:
    text = _XML_CTRL_RE.sub("", str(s or ""))
    return re.sub(r"\s+", " ", text).strip()


def _esc(s: Any) -> str:
    text = _XML_CTRL_RE.sub("", str(s or ""))
    return (
        text.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
        .replace("'", "&#39;")
    )


def _char_units(ch: str) -> float:
    """估算字符相对中文全角字符（1.0 em）的视觉宽度：CJK 双宽 + ASCII 精细单宽估算。"""
    if not ch:
        return 0.0
    eaw = unicodedata.east_asian_width(ch)
    if eaw in ("W", "F"):
        return 1.0
    if eaw == "A":
        # 希腊字母、省略号、破折号、星标等在中文/学术字体中偏宽，保守按 0.86 防越界
        return 0.86
    if ch == " ":
        return 0.34
    if ch in "ilIjtfr1.,:;!|'`":
        return 0.38
    if ch in "WM@#%&mw":
        return 0.78
    if ch.isupper() or ch.isdigit():
        return 0.66
    return 0.56


def _text_units(text: str) -> float:
    return sum(_char_units(ch) for ch in text)


def estimate_visual_width(text: Any, font_size: float = 12.0, *, bold: bool = False) -> float:
    """估算中英混排文本在 SVG 中的视觉像素宽度（px），用于严格防重叠排版。"""
    cleaned = _clean_text(text)
    if not cleaned:
        return 0.0
    factor = 1.08 if bold else 1.02
    return _text_units(cleaned) * float(font_size) * factor


def _clip(s: Any, n: int) -> str:
    text = _clean_text(s)
    if len(text) <= n:
        return text
    return text[: max(1, n - 1)] + "…"


def _clip_units(s: Any, max_units: float) -> str:
    text = _clean_text(s)
    max_u = max(1.0, float(max_units))
    if _text_units(text) <= max_u:
        return text
    ellipsis_u = _char_units("…")
    limit = max(0.5, max_u - ellipsis_u)
    acc: list[str] = []
    used = 0.0
    for ch in text:
        u = _char_units(ch)
        if used + u > limit:
            break
        acc.append(ch)
        used += u
    clipped = "".join(acc).rstrip()
    return (clipped + "…") if clipped else "…"


def _split_long_ascii_token(token: str, max_units: float) -> list[str]:
    """超长连续英文/模型名（如 DeepSeek-V4.1-1214-Instruct-FP8）优先在连字符/斜杠处切分。"""
    parts = re.split(r"(?<=[-/_])", token)
    chunks: list[str] = []
    cur = ""
    cur_u = 0.0
    for part in parts:
        if not part:
            continue
        pu = _text_units(part)
        if pu > max_units:
            if cur:
                chunks.append(cur)
                cur = ""
                cur_u = 0.0
            for ch in part:
                cu = _char_units(ch)
                if cur and cur_u + cu > max_units:
                    chunks.append(cur)
                    cur = ch
                    cur_u = cu
                else:
                    cur += ch
                    cur_u += cu
        elif cur and cur_u + pu > max_units:
            chunks.append(cur)
            cur = part
            cur_u = pu
        else:
            cur += part
            cur_u += pu
    if cur:
        chunks.append(cur)
    return chunks


def _wrap_text(text: Any, max_units: float, max_lines: int = 3) -> list[str]:
    """中英文混排自适应换行：CJK 双宽按字断、ASCII 词块优先按空格/连字符断，超出 max_lines 末尾优雅加省略号。"""
    cleaned = _clean_text(text)
    if not cleaned:
        return []
    max_units = max(4.0, float(max_units))
    if max_lines <= 1:
        return [_clip_units(cleaned, max_units)]
    lines: list[str] = []
    cur = ""
    cur_u = 0.0
    i = 0
    n = len(cleaned)

    while i < n:
        ch = cleaned[i]
        # 收集连续 ASCII 词块（如 "Transformer", "128x64", "DeepSeek-V4.1"）尽量不断词
        if re.match(r"[A-Za-z0-9_./+-]", ch):
            j = i
            while j < n and re.match(r"[A-Za-z0-9_./+-]", cleaned[j]):
                j += 1
            token = cleaned[i:j]
            tok_u = _text_units(token)
            if cur and cur_u + tok_u > max_units:
                lines.append(cur.rstrip())
                cur = ""
                cur_u = 0.0
            if tok_u > max_units:
                for piece in _split_long_ascii_token(token, max_units):
                    pu = _text_units(piece)
                    if cur and cur_u + pu > max_units:
                        lines.append(cur.rstrip())
                        cur = piece
                        cur_u = pu
                    else:
                        cur += piece
                        cur_u += pu
            else:
                cur += token
                cur_u += tok_u
            i = j
            continue

        if ch == " " and not cur:
            i += 1
            continue

        u = _char_units(ch)
        if cur and cur_u + u > max_units:
            lines.append(cur.rstrip())
            cur = "" if ch == " " else ch
            cur_u = 0.0 if ch == " " else u
        else:
            cur += ch
            cur_u += u
        i += 1

    if cur.strip():
        lines.append(cur.rstrip())

    if len(lines) > max_lines:
        kept = lines[: max_lines - 1]
        tail_joined = " ".join(lines[max_lines - 1 :])
        kept.append(_clip_units(tail_joined, max_units))
        return kept
    return lines


def wrap_mixed_text(
    text: Any,
    max_px: float,
    font_size: float = 12.0,
    *,
    max_lines: int = 2,
    bold: bool = False,
) -> list[str]:
    """按目标像素宽度做中英混合自适应换行/截断。"""
    factor = 1.08 if bold else 1.02
    max_units = max(4.0, float(max_px) / (float(font_size) * factor))
    return _wrap_text(text, max_units, max_lines=max_lines)


def _render_multiline(
    x: float,
    y: float,
    lines: list[str],
    *,
    line_height: float = 18.0,
    font_size: float = 12.5,
    fill: str | None = None,
    font_weight: str = "400",
    anchor: str = "start",
    font_family: str | None = None,
) -> str:
    if not lines:
        return ""
    fill_val = _esc(fill or THEME["text"])
    ff = f' font-family="{_esc(font_family)}"' if font_family else ""
    fw = f' font-weight="{_esc(font_weight)}"' if font_weight != "400" else ""
    ta = f' text-anchor="{_esc(anchor)}"' if anchor != "start" else ""
    parts = [f'<text x="{x:.1f}" y="{y:.1f}" font-size="{font_size}" fill="{fill_val}"{fw}{ta}{ff}>']
    for idx, ln in enumerate(lines):
        dy = "0" if idx == 0 else f"{line_height:.1f}"
        parts.append(f'<tspan x="{x:.1f}" dy="{dy}">{_esc(ln)}</tspan>')
    parts.append("</text>")
    return "".join(parts)


def _svg_open(
    h: int,
    title: str,
    sub: str,
    *,
    width: int | None = None,
    tag: str = "",
    desc: str = "",
) -> list[str]:
    """生成带圆角卡片背景、柔和页头栏、阴影、箭头定义与完整无障碍元数据的 SVG 开头部。"""
    w = int(width or THEME["width"])
    title_clean = _clean_text(title) or "学术数据信息图"
    sub_clean = _clean_text(sub)
    desc_clean = _clean_text(desc) or (f"{title_clean}：{sub_clean}" if sub_clean else f"{title_clean}（矢量学术信息图）")
    tag_clean = _clip_units(tag, 12.0) if _clean_text(tag) else ""

    pill_w = max(72, int(estimate_visual_width(tag_clean, 11.5, bold=True) + 24)) if tag_clean else 0
    title_avail_px = w - 34 - (pill_w + 36 if tag_clean else 24)
    title_max_units = max(6.0, title_avail_px / (18.0 * 1.08))
    sub_max_units = max(8.0, (w - 58) / (12.5 * 1.04))

    out = [
        f'<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="svg-title svg-desc" width="{w}" height="{h}" viewBox="0 0 {w} {h}" font-family="{_esc(THEME["font"])}">',
        f'<title id="svg-title">{_esc(title_clean)}</title>',
        f'<desc id="svg-desc">{_esc(desc_clean)}</desc>',
        "<defs>",
        '<filter id="cardShadow" x="-4%" y="-4%" width="108%" height="112%">',
        '<feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#0f172a" flood-opacity="0.06"/>',
        "</filter>",
        '<marker id="arrowHead" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">',
        '<path d="M 1 1 L 9 5 L 1 9 z" fill="#94a3b8"/>',
        "</marker>",
        '<marker id="arrowHeadAccent" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">',
        f'<path d="M 1 1 L 9 5 L 1 9 z" fill="{THEME["primary"]}"/>',
        "</marker>",
        "</defs>",
        # 显式圆角白色卡片底 + 细边框（深浅双主题页面均清晰可读）
        f'<rect x="1" y="1" width="{w - 2}" height="{h - 2}" rx="14" fill="{THEME["bg"]}" stroke="{THEME["border"]}" stroke-width="1.5"/>',
        # 顶部柔和页头栏
        f'<path d="M 15 2 H {w - 15} A 13 13 0 0 1 {w - 2} 15 V 78 H 2 V 15 A 13 13 0 0 1 15 2 Z" fill="{THEME["surface"]}"/>',
        f'<line x1="2" y1="78" x2="{w - 2}" y2="78" stroke="{THEME["border"]}" stroke-width="1"/>',
        # 左侧装饰竖条
        f'<rect x="20" y="19" width="4" height="42" rx="2" fill="{THEME["primary"]}"/>',
        f'<text x="34" y="39" font-size="18" font-weight="700" fill="{THEME["title"]}">{_esc(_clip_units(title_clean, title_max_units))}</text>',
        f'<text x="34" y="61" font-size="12.5" fill="{THEME["sub"]}">{_esc(_clip_units(sub_clean, sub_max_units))}</text>',
    ]
    if tag_clean:
        px = w - 22 - pill_w
        out.append(
            f'<rect x="{px}" y="22" width="{pill_w}" height="24" rx="12" fill="{THEME["primary_soft"]}" stroke="{THEME["line"]}" stroke-width="1"/>'
        )
        out.append(
            f'<text x="{px + pill_w / 2:.1f}" y="38" font-size="11.5" font-weight="600" fill="{THEME["primary"]}" text-anchor="middle">{_esc(tag_clean)}</text>'
        )
    return out


def _validate_svg_xml(svg: str) -> bool:
    """严格校验 SVG XML 合法性、无障碍节点、零脚本与零远程字体/外部资源请求。"""
    if not svg or "<svg" not in svg or "</svg>" not in svg:
        return False
    try:
        root = ET.fromstring(svg)
    except ET.ParseError:
        return False
    if not root.tag.endswith("svg"):
        return False
    if root.attrib.get("role") != "img":
        return False

    has_title = False
    has_desc = False
    for elem in root.iter():
        local_tag = elem.tag.rsplit("}", 1)[-1].lower()
        if local_tag in ("script", "foreignobject"):
            return False
        if local_tag == "style" and elem.text and _REMOTE_URL_RE.search(elem.text):
            return False
        if local_tag == "title" and (elem.text or "").strip():
            has_title = True
        elif local_tag == "desc" and (elem.text or "").strip():
            has_desc = True
        for attr_k, attr_v in elem.attrib.items():
            k_local = attr_k.rsplit("}", 1)[-1].lower()
            if k_local.startswith("on"):
                return False
            if k_local in ("href", "style") and _REMOTE_URL_RE.search(str(attr_v)):
                return False
    return has_title and has_desc


# ---------------------------------------------------------------------------
# 现有模板（100% 向后兼容 + 视觉抛光）
# ---------------------------------------------------------------------------


def _nice_axis_max(vmax: float) -> float:
    """生成学术出版友好的坐标轴上限（如 89.4 -> 100，16.8 -> 20，2.7 -> 3.0）。"""
    val = abs(float(vmax))
    if val <= 0:
        return 1.0
    exp = math.floor(math.log10(val))
    base = 10.0 ** exp
    frac = val / base
    for step in (1.0, 1.2, 1.5, 2.0, 2.5, 3.0, 4.0, 5.0, 6.0, 8.0, 10.0):
        if frac <= step + 1e-9:
            return step * base
    return 10.0 * base


def _format_num(v: float) -> str:
    if abs(v) < 1e-12:
        return "0"
    if abs(v - round(v)) < 1e-9:
        return str(int(round(v)))
    if abs(v) >= 100:
        return f"{v:.1f}".rstrip("0").rstrip(".")
    return f"{v:.2f}".rstrip("0").rstrip(".")


def render_bar_chart(head, rows, ci, title: str) -> str:
    w = int(THEME["width"])
    label_x = 24
    label_w = 216
    val_col_w = 96
    bar_x = label_x + label_w + 12
    bar_w = max(240, w - bar_x - val_col_w - 20)
    top = 98
    rows = rows[:8]
    pairs: list[tuple[str, float, str]] = []
    for r in rows:
        if not r:
            continue
        raw_cell = str(r[ci]) if ci < len(r) else ""
        val = _to_num(raw_cell)
        if val is not None:
            pairs.append((_clean_text(r[0]), val, _clean_text(raw_cell)))
    if not pairs:
        return ""

    vmax = max((abs(v) for _, v, _ in pairs), default=1.0) or 1.0
    axis_max = _nice_axis_max(vmax)
    metric_name = _clean_text(head[ci]) if ci < len(head) else "数值"
    row_layouts: list[tuple[str, list[str], float, int]] = []
    for label, v, _ in pairs:
        lbl_lines = wrap_mixed_text(label, label_w - 8, 12.5, max_lines=2)
        rh = 44 if len(lbl_lines) > 1 else 38
        row_layouts.append((label, lbl_lines, v, rh))

    plot_h = sum(rh for _, _, _, rh in row_layouts)
    axis_h = 26
    h = top + plot_h + axis_h + 24
    desc = f"横向对比条形图：{metric_name}，共 {len(pairs)} 项实测数据"
    out = _svg_open(h, title, f"{metric_name}（据原文表格自绘）", width=w, tag="数据对比", desc=desc)

    # 垂直网格线与刻度
    tick_count = 4
    grid_bottom = top + plot_h
    for ti in range(tick_count + 1):
        frac = ti / tick_count
        gx = bar_x + frac * bar_w
        tv = axis_max * frac
        dash = ' stroke-dasharray="3 3"' if ti > 0 else ""
        stroke_c = THEME["axis"] if ti == 0 else THEME["grid"]
        out.append(
            f'<line x1="{gx:.1f}" y1="{top - 4}" x2="{gx:.1f}" y2="{grid_bottom + 4}" stroke="{stroke_c}" stroke-width="1"{dash}/>'
        )
        out.append(
            f'<text x="{gx:.1f}" y="{grid_bottom + 18}" font-size="10.5" fill="{THEME["muted"]}" text-anchor="middle">{_esc(_format_num(tv))}</text>'
        )

    cur_y = top
    for idx, (_label, lbl_lines, v, rh) in enumerate(row_layouts):
        bw = max(4.0, min(1.0, abs(v) / axis_max) * bar_w)
        bar_y = cur_y + (rh - 20) / 2.0
        # 底层柔和轨道
        out.append(
            f'<rect x="{bar_x}" y="{bar_y:.1f}" width="{bar_w}" height="20" rx="5" fill="{THEME["surface_alt"]}"/>'
        )
        if len(lbl_lines) == 1:
            out.append(
                f'<text x="{label_x}" y="{bar_y + 14.5:.1f}" font-size="12.5" fill="{THEME["text"]}">{_esc(lbl_lines[0])}</text>'
            )
        else:
            out.append(
                _render_multiline(
                    label_x,
                    cur_y + 16.0,
                    lbl_lines,
                    line_height=15.0,
                    font_size=12.0,
                    fill=THEME["text"],
                )
            )
        out.append(
            f'<rect x="{bar_x}" y="{bar_y:.1f}" width="{bw:.1f}" height="20" rx="5" fill="{THEME["bar"]}" opacity="{max(0.55, 0.95 - idx * 0.05):.2f}"/>'
        )
        val_x = bar_x + bar_w + 10
        val_str = _clip_units(f"{v:g}", (val_col_w - 8) / 13.0)
        out.append(
            f'<text x="{val_x:.1f}" y="{bar_y + 14.5:.1f}" font-size="12.5" font-weight="600" fill="{THEME["title"]}">{_esc(val_str)}</text>'
        )
        cur_y += rh

    out.append("</svg>")
    return "\n".join(out)


def render_outline(md: str) -> str | None:
    """没有数值表时的兜底图：把文章的分析路径画成纵向流程块。"""
    heads = [ln[3:].strip() for ln in md.splitlines() if ln.startswith("## ")]
    heads = [h for h in heads if h != "参考资料"][:8]
    if len(heads) < 3:
        return None
    box_h, gap, top = 46, 16, 98
    w = int(THEME["width"])
    h = top + len(heads) * (box_h + gap) + 18
    desc = f"全文分析路径流程图，包含 {len(heads)} 个主要章节节点"
    out = _svg_open(h, "全文结构与分析路径", "按正文章节顺序（据正文小节自绘）", width=w, tag="阅读路径", desc=desc)
    head_max_units = (w - 24 - 72 - 16) / (14.0 * 1.08)
    for idx, head in enumerate(heads):
        y = top + idx * (box_h + gap)
        out.append(
            f'<rect x="24" y="{y}" width="{w - 48}" height="{box_h}" rx="10" fill="{THEME["bar_soft"]}" stroke="{THEME["line"]}" stroke-width="1.2"/>'
        )
        out.append(
            f'<circle cx="48" cy="{y + box_h / 2:.1f}" r="13" fill="{THEME["primary"]}"/>'
        )
        out.append(
            f'<text x="48" y="{y + box_h / 2 + 4.5:.1f}" font-size="11.5" font-weight="700" fill="#ffffff" text-anchor="middle">{idx + 1:02d}</text>'
        )
        out.append(
            f'<text x="72" y="{y + 28}" font-size="14" font-weight="600" fill="{THEME["title"]}">{_esc(_clip_units(head, head_max_units))}</text>'
        )
        if idx < len(heads) - 1:
            out.append(
                f'<line x1="{w / 2:.1f}" y1="{y + box_h + 1}" x2="{w / 2:.1f}" y2="{y + box_h + gap - 2}" stroke="{THEME["accent"]}" stroke-width="2" marker-end="url(#arrowHeadAccent)"/>'
            )
    out.append("</svg>")
    return "\n".join(out)


# ---------------------------------------------------------------------------
# 新增 3 套多模板确定性 SVG 信息图渲染器
# ---------------------------------------------------------------------------


def _normalize_stage_arrows(stages: list[dict[str, Any]], arrows_raw: Any) -> dict[int, str]:
    """提取阶段 i -> i+1 之间的流转数据标签。"""
    labels: dict[int, str] = {}
    if isinstance(arrows_raw, list):
        for idx, item in enumerate(arrows_raw):
            if isinstance(item, str) and item.strip():
                labels[idx] = _clean_text(item)
            elif isinstance(item, dict):
                lbl = _clean_text(item.get("label") or item.get("text") or item.get("data") or "")
                if not lbl:
                    continue
                src_i = item.get("from")
                if isinstance(src_i, int):
                    labels[src_i] = lbl
                else:
                    labels[idx] = lbl
    for idx, st in enumerate(stages[:-1]):
        if idx not in labels:
            dout = _clean_text(st.get("data_out") or st.get("output") or "")
            if dout:
                labels[idx] = dout
    return labels


def render_architecture_flow_svg(spec: dict[str, Any]) -> str:
    """模板 1：多阶段系统架构与数据流图（横向 2-4 阶段或双行 5-6 阶段卡片流 + 结论栏）。"""
    if not isinstance(spec, dict):
        return ""
    raw_stages = spec.get("stages") or spec.get("nodes") or []
    if not isinstance(raw_stages, list):
        return ""

    stages: list[dict[str, Any]] = []
    for item in raw_stages[:6]:
        if isinstance(item, str) and item.strip():
            stages.append({"name": _clean_text(item), "detail": "", "badge": "", "highlight": False})
        elif isinstance(item, dict):
            name = _clean_text(item.get("name") or item.get("title") or item.get("label") or "")
            detail = _clean_text(item.get("detail") or item.get("desc") or item.get("description") or "")
            badge = _clean_text(item.get("badge") or item.get("tag") or "")
            if not name and not detail:
                continue
            stages.append(
                {
                    "name": name or _clip_units(detail, 12),
                    "detail": detail,
                    "badge": badge,
                    "highlight": bool(item.get("highlight")),
                    "data_out": _clean_text(item.get("data_out") or ""),
                }
            )
    if len(stages) < 2:
        return ""

    title = _clean_text(spec.get("title") or "系统架构与核心数据流")
    subtitle = _clean_text(spec.get("subtitle") or "模块职责、张量/消息流转与关键创新节点")
    takeaway = _clean_text(spec.get("takeaway") or spec.get("footer") or "")
    arrow_labels = _normalize_stage_arrows(stages, spec.get("arrows"))

    w = 840
    pad_x = 24
    top_y = 104
    single_row = len(stages) <= 4
    rows_of_stages: list[list[tuple[int, dict[str, Any]]]] = (
        [[(i, s) for i, s in enumerate(stages)]]
        if single_row
        else [[(i, s) for i, s in enumerate(stages[:3])], [(i + 3, s) for i, s in enumerate(stages[3:])]]
    )

    cols = max(len(r) for r in rows_of_stages)
    gap_x = 46 if cols <= 3 else 36
    card_w = (w - 2 * pad_x - (cols - 1) * gap_x) / cols
    inner_units = max(8.0, (card_w - 24) / (12.0 * 1.05))
    title_units = max(7.0, (card_w - 24) / (13.8 * 1.08))

    # 预排版每行卡片文字，动态计算每行统一卡片高度（严格对齐实际绘制坐标防截断）
    row_layouts: list[dict[str, Any]] = []
    for row in rows_of_stages:
        cards_info = []
        max_card_h = 128
        for g_idx, st in row:
            name_lines = _wrap_text(st["name"], title_units, max_lines=2)
            detail_lines = _wrap_text(st["detail"], inner_units, max_lines=4)
            needed = 52 + len(name_lines) * 19 + (4 + len(detail_lines) * 17 if detail_lines else 0) + 18
            max_card_h = max(max_card_h, needed)
            cards_info.append((g_idx, st, name_lines, detail_lines))
        row_layouts.append({"cards": cards_info, "height": max_card_h})

    row_gap = 56
    body_h = sum(rl["height"] for rl in row_layouts) + (len(row_layouts) - 1) * row_gap
    takeaway_lines = _wrap_text(takeaway, (w - 132) / (12.5 * 1.06), max_lines=2) if takeaway else []
    footer_h = (24 + len(takeaway_lines) * 18) if takeaway_lines else 0
    footer_gap = 26 if footer_h else 0
    h = top_y + body_h + footer_gap + footer_h + 24

    desc = f"{title}：{len(stages)} 阶段架构流转图（{' -> '.join(s['name'] for s in stages)}）"
    out = _svg_open(h, title, subtitle, width=w, tag="架构与数据流", desc=desc)

    cur_y = top_y
    for r_idx, rl in enumerate(row_layouts):
        cards = rl["cards"]
        card_h = rl["height"]
        row_total_w = len(cards) * card_w + (len(cards) - 1) * gap_x
        start_x = (w - row_total_w) / 2.0

        for c_idx, (g_idx, st, name_lines, detail_lines) in enumerate(cards):
            cx = start_x + c_idx * (card_w + gap_x)
            cy = cur_y
            is_hl = st["highlight"]
            fill = THEME["primary_soft"] if is_hl else THEME["surface"]
            stroke = THEME["primary_border"] if is_hl else "#cbd5e1"
            sw = "2" if is_hl else "1.2"

            out.append(
                f'<rect x="{cx:.1f}" y="{cy:.1f}" width="{card_w:.1f}" height="{card_h:.1f}" rx="12" fill="{fill}" stroke="{stroke}" stroke-width="{sw}" filter="url(#cardShadow)"/>'
            )
            # 顶部步骤编号与可选徽章
            num_fill = THEME["primary"] if is_hl else "#475569"
            out.append(
                f'<rect x="{cx + 12:.1f}" y="{cy + 12:.1f}" width="26" height="20" rx="6" fill="{num_fill}"/>'
            )
            out.append(
                f'<text x="{cx + 25:.1f}" y="{cy + 26:.1f}" font-size="11" font-weight="700" fill="#ffffff" text-anchor="middle">{g_idx + 1:02d}</text>'
            )
            if st["badge"]:
                badge_txt = _clip_units(st["badge"], max(5.0, (card_w - 58) / 10.5))
                bw = min(card_w - 54, max(44.0, _text_units(badge_txt) * 10.5 + 14))
                bx = cx + card_w - 12 - bw
                b_bg = "#dbeafe" if is_hl else "#e2e8f0"
                b_fg = "#1d4ed8" if is_hl else "#334155"
                out.append(
                    f'<rect x="{bx:.1f}" y="{cy + 12:.1f}" width="{bw:.1f}" height="20" rx="10" fill="{b_bg}"/>'
                )
                out.append(
                    f'<text x="{bx + bw / 2:.1f}" y="{cy + 25.5:.1f}" font-size="10.5" font-weight="600" fill="{b_fg}" text-anchor="middle">{_esc(badge_txt)}</text>'
                )

            text_y = cy + 52
            out.append(
                _render_multiline(
                    cx + 12,
                    text_y,
                    name_lines,
                    line_height=19.0,
                    font_size=13.8,
                    fill=THEME["title"],
                    font_weight="700",
                )
            )
            if detail_lines:
                det_y = text_y + len(name_lines) * 19.0 + 4
                out.append(
                    _render_multiline(
                        cx + 12,
                        det_y,
                        detail_lines,
                        line_height=17.0,
                        font_size=12.0,
                        fill=THEME["text"],
                    )
                )

            # 同行右侧连接箭头与数据标签
            if c_idx < len(cards) - 1:
                ax1 = cx + card_w + 3
                ax2 = cx + card_w + gap_x - 5
                ay = cy + card_h / 2.0
                out.append(
                    f'<line x1="{ax1:.1f}" y1="{ay:.1f}" x2="{ax2:.1f}" y2="{ay:.1f}" stroke="{THEME["primary_border"]}" stroke-width="2" marker-end="url(#arrowHeadAccent)"/>'
                )
                lbl = arrow_labels.get(g_idx, "")
                if lbl:
                    max_lbl_units = min(8.5, max(4.2, (gap_x + 14) / 10.2))
                    short_lbl = _clip_units(lbl, max_lbl_units)
                    lx = (ax1 + ax2) / 2.0
                    lw = min(gap_x + 22.0, max(42.0, estimate_visual_width(short_lbl, 10.0, bold=True) + 12))
                    out.append(
                        f'<rect x="{lx - lw / 2:.1f}" y="{ay - 25:.1f}" width="{lw:.1f}" height="18" rx="9" fill="#ffffff" stroke="{THEME["line"]}" stroke-width="1"/>'
                    )
                    out.append(
                        f'<text x="{lx:.1f}" y="{ay - 12.5:.1f}" font-size="10" font-weight="600" fill="{THEME["primary"]}" text-anchor="middle">{_esc(short_lbl)}</text>'
                    )

        # 双行模式下的行间衔接箭头（第 1 行末 -> 第 2 行首）
        if r_idx < len(row_layouts) - 1:
            next_cards = row_layouts[r_idx + 1]["cards"]
            next_row_w = len(next_cards) * card_w + (len(next_cards) - 1) * gap_x
            next_start_x = (w - next_row_w) / 2.0
            last_cx = start_x + (len(cards) - 1) * (card_w + gap_x) + card_w / 2.0
            first_next_cx = next_start_x + card_w / 2.0
            mid_y = cur_y + card_h + row_gap / 2.0
            y1 = cur_y + card_h + 2
            y2 = cur_y + card_h + row_gap - 4
            out.append(
                f'<path d="M {last_cx:.1f} {y1:.1f} V {mid_y:.1f} H {first_next_cx:.1f} V {y2:.1f}" fill="none" stroke="{THEME["primary_border"]}" stroke-width="2" stroke-dasharray="5 3" marker-end="url(#arrowHeadAccent)"/>'
            )
            bridge_lbl = arrow_labels.get(cards[-1][0], "")
            if bridge_lbl:
                short_b = _clip_units(bridge_lbl, 24)
                bw = max(84.0, _text_units(short_b) * 10.5 + 18)
                out.append(
                    f'<rect x="{w / 2 - bw / 2:.1f}" y="{mid_y - 10:.1f}" width="{bw:.1f}" height="20" rx="10" fill="#ffffff" stroke="{THEME["line"]}" stroke-width="1"/>'
                )
                out.append(
                    f'<text x="{w / 2:.1f}" y="{mid_y + 4:.1f}" font-size="10.5" font-weight="600" fill="{THEME["primary"]}" text-anchor="middle">{_esc(short_b)}</text>'
                )

        cur_y += card_h + row_gap

    # 底部核心结论栏
    if takeaway_lines:
        fy = top_y + body_h + footer_gap
        out.append(
            f'<rect x="{pad_x}" y="{fy:.1f}" width="{w - 2 * pad_x}" height="{footer_h:.1f}" rx="10" fill="{THEME["footer_bg"]}" stroke="{THEME["border"]}" stroke-width="1.2"/>'
        )
        out.append(
            f'<rect x="{pad_x + 12}" y="{fy + 10:.1f}" width="66" height="22" rx="6" fill="{THEME["primary"]}"/>'
        )
        out.append(
            f'<text x="{pad_x + 45}" y="{fy + 25:.1f}" font-size="11.5" font-weight="700" fill="#ffffff" text-anchor="middle">核心结论</text>'
        )
        out.append(
            _render_multiline(
                pad_x + 90,
                fy + 25,
                takeaway_lines,
                line_height=18.0,
                font_size=12.5,
                fill=THEME["title"],
                font_weight="500",
            )
        )

    out.append("</svg>")
    return "\n".join(out)


def render_worked_example_svg(spec: dict[str, Any]) -> str:
    """模板 2：具体实例分步推演图（输入样例 → 分步计算/状态变化 → 输出结果）。"""
    if not isinstance(spec, dict):
        return ""

    def _parse_io_box(raw: Any, fallback_label: str) -> dict[str, str] | None:
        if isinstance(raw, dict):
            val = _clean_text(raw.get("value") or raw.get("content") or raw.get("text") or "")
            lbl = _clean_text(raw.get("label") or raw.get("title") or fallback_label)
            return {"label": lbl, "value": val} if val else None
        if isinstance(raw, str) and raw.strip():
            return {"label": fallback_label, "value": _clean_text(raw)}
        return None

    input_box = _parse_io_box(spec.get("input_box") or spec.get("concrete_input"), "输入样例")
    output_box = _parse_io_box(spec.get("output_box") or spec.get("concrete_output"), "最终输出")

    raw_steps = spec.get("steps") or spec.get("step_by_step") or []
    steps: list[dict[str, str]] = []
    if isinstance(raw_steps, list):
        for idx, item in enumerate(raw_steps[:6], 1):
            if isinstance(item, str) and item.strip():
                steps.append({"title": f"步骤 {idx}", "detail": _clean_text(item), "data_out": ""})
            elif isinstance(item, dict):
                st_title = _clean_text(item.get("title") or item.get("name") or f"步骤 {idx}")
                st_detail = _clean_text(item.get("detail") or item.get("desc") or item.get("description") or "")
                st_out = _clean_text(item.get("data_out") or item.get("output") or item.get("result") or "")
                if not st_detail and not st_out and not item.get("title"):
                    continue
                steps.append({"title": st_title, "detail": st_detail, "data_out": st_out})

    if not steps and not input_box and not output_box:
        return ""

    title = _clean_text(spec.get("title") or "具体实例分步推演")
    subtitle = _clean_text(spec.get("subtitle") or spec.get("scenario") or "带具体数值与状态变化的端到端走查")

    w = 800
    pad_x = 24
    card_w = w - 2 * pad_x
    gap_y = 22
    top_y = 98

    # 预计算每个块的高度（严格匹配绘制坐标防止底部截断）
    blocks: list[dict[str, Any]] = []
    if input_box:
        val_lines = _wrap_text(input_box["value"], (card_w - 116) / (12.5 * 1.04), max_lines=3)
        bh = max(64, 47 + len(val_lines) * 18 + 10)
        blocks.append({"type": "input", "label": input_box["label"], "lines": val_lines, "h": bh})

    for idx, st in enumerate(steps, 1):
        det_lines = _wrap_text(st["detail"], (card_w - 86) / (12.5 * 1.04), max_lines=3)
        out_lines = _wrap_text(st["data_out"], (card_w - 116) / (11.8 * 1.06), max_lines=2) if st["data_out"] else []
        out_h = (len(out_lines) * 16 + 10) if out_lines else 0
        bh = max(68, 48 + len(det_lines) * 18 + (4 + out_h if out_h else 0) + 14)
        blocks.append(
            {
                "type": "step",
                "idx": idx,
                "title": st["title"],
                "det_lines": det_lines,
                "out_lines": out_lines,
                "out_h": out_h,
                "h": bh,
            }
        )

    if output_box:
        val_lines = _wrap_text(output_box["value"], (card_w - 116) / (12.5 * 1.04), max_lines=3)
        bh = max(64, 47 + len(val_lines) * 18 + 10)
        blocks.append({"type": "output", "label": output_box["label"], "lines": val_lines, "h": bh})

    total_h = top_y + sum(b["h"] for b in blocks) + max(0, len(blocks) - 1) * gap_y + 24
    desc = f"{title}：端到端实例推演图，包含 {len(steps)} 个推演步骤"
    out = _svg_open(total_h, title, subtitle, width=w, tag="实例推演", desc=desc)

    cur_y = top_y
    for b_idx, blk in enumerate(blocks):
        bh = blk["h"]
        btype = blk["type"]
        if btype == "input":
            out.append(
                f'<rect x="{pad_x}" y="{cur_y}" width="{card_w}" height="{bh}" rx="11" fill="{THEME["input_bg"]}" stroke="{THEME["input_border"]}" stroke-width="1.4" filter="url(#cardShadow)"/>'
            )
            out.append(
                f'<rect x="{pad_x}" y="{cur_y}" width="6" height="{bh}" rx="3" fill="{THEME["input_border"]}"/>'
            )
            out.append(
                f'<rect x="{pad_x + 18}" y="{cur_y + 12}" width="60" height="20" rx="6" fill="{THEME["input_border"]}"/>'
            )
            out.append(
                f'<text x="{pad_x + 48}" y="{cur_y + 26}" font-size="11" font-weight="700" fill="#ffffff" text-anchor="middle">INPUT</text>'
            )
            out.append(
                f'<text x="{pad_x + 88}" y="{cur_y + 26}" font-size="13.5" font-weight="700" fill="{THEME["input_text"]}">{_esc(_clip_units(blk["label"], 42))}</text>'
            )
            out.append(
                _render_multiline(
                    pad_x + 88,
                    cur_y + 47,
                    blk["lines"],
                    line_height=18.0,
                    font_size=12.5,
                    fill=THEME["title"],
                )
            )
        elif btype == "output":
            out.append(
                f'<rect x="{pad_x}" y="{cur_y}" width="{card_w}" height="{bh}" rx="11" fill="{THEME["output_bg"]}" stroke="{THEME["output_border"]}" stroke-width="1.4" filter="url(#cardShadow)"/>'
            )
            out.append(
                f'<rect x="{pad_x}" y="{cur_y}" width="6" height="{bh}" rx="3" fill="{THEME["output_border"]}"/>'
            )
            out.append(
                f'<rect x="{pad_x + 18}" y="{cur_y + 12}" width="66" height="20" rx="6" fill="{THEME["output_border"]}"/>'
            )
            out.append(
                f'<text x="{pad_x + 51}" y="{cur_y + 26}" font-size="11" font-weight="700" fill="#ffffff" text-anchor="middle">OUTPUT</text>'
            )
            out.append(
                f'<text x="{pad_x + 94}" y="{cur_y + 26}" font-size="13.5" font-weight="700" fill="{THEME["output_text"]}">{_esc(_clip_units(blk["label"], 42))}</text>'
            )
            out.append(
                _render_multiline(
                    pad_x + 94,
                    cur_y + 47,
                    blk["lines"],
                    line_height=18.0,
                    font_size=12.5,
                    fill=THEME["title"],
                    font_weight="500",
                )
            )
        else:
            out.append(
                f'<rect x="{pad_x}" y="{cur_y}" width="{card_w}" height="{bh}" rx="11" fill="{THEME["surface"]}" stroke="{THEME["border"]}" stroke-width="1.3" filter="url(#cardShadow)"/>'
            )
            # 圆形步骤号
            out.append(
                f'<circle cx="{pad_x + 30}" cy="{cur_y + 26}" r="14" fill="{THEME["primary"]}"/>'
            )
            out.append(
                f'<text x="{pad_x + 30}" y="{cur_y + 30.5}" font-size="12" font-weight="700" fill="#ffffff" text-anchor="middle">{blk["idx"]}</text>'
            )
            out.append(
                f'<text x="{pad_x + 56}" y="{cur_y + 28}" font-size="14" font-weight="700" fill="{THEME["title"]}">{_esc(_clip_units(blk["title"], 44))}</text>'
            )
            det_y = cur_y + 48
            if blk["det_lines"]:
                out.append(
                    _render_multiline(
                        pad_x + 56,
                        det_y,
                        blk["det_lines"],
                        line_height=18.0,
                        font_size=12.5,
                        fill=THEME["text"],
                    )
                )
            if blk["out_lines"]:
                oy = det_y + len(blk["det_lines"]) * 18.0 + 4
                pill_h = len(blk["out_lines"]) * 16 + 10
                out.append(
                    f'<rect x="{pad_x + 56}" y="{oy:.1f}" width="{card_w - 74}" height="{pill_h:.1f}" rx="7" fill="{THEME["primary_soft"]}" stroke="{THEME["line"]}" stroke-width="1"/>'
                )
                out.append(
                    f'<text x="{pad_x + 68}" y="{oy + 17:.1f}" font-size="11.5" font-weight="700" fill="{THEME["primary"]}">→</text>'
                )
                out.append(
                    _render_multiline(
                        pad_x + 86,
                        oy + 17,
                        blk["out_lines"],
                        line_height=16.0,
                        font_size=11.8,
                        fill=THEME["title"],
                        font_family=THEME["mono"],
                    )
                )

        # 向下箭头
        if b_idx < len(blocks) - 1:
            ax = w / 2.0
            out.append(
                f'<line x1="{ax:.1f}" y1="{cur_y + bh + 2}" x2="{ax:.1f}" y2="{cur_y + bh + gap_y - 3}" stroke="{THEME["primary_border"]}" stroke-width="2" marker-end="url(#arrowHeadAccent)"/>'
            )

        cur_y += bh + gap_y

    out.append("</svg>")
    return "\n".join(out)


def render_comparison_matrix_svg(spec: dict[str, Any]) -> str:
    """模板 3：多方案多指标分组视觉对比图（自动按指标归一化条形/标签矩阵 + 优胜高亮）。"""
    if not isinstance(spec, dict):
        return ""
    raw_metrics = spec.get("metrics") or spec.get("dimensions") or []
    raw_items = spec.get("items") or spec.get("methods") or []
    if not isinstance(raw_metrics, list) or not isinstance(raw_items, list):
        return ""

    metrics: list[dict[str, Any]] = []
    for m in raw_metrics[:5]:
        if isinstance(m, str) and m.strip():
            name = _clean_text(m)
            metrics.append(
                {
                    "name": name,
                    "unit": "",
                    "higher_is_better": not bool(_LOWER_IS_BETTER_RE.search(name)),
                }
            )
        elif isinstance(m, dict):
            name = _clean_text(m.get("name") or m.get("label") or "")
            if not name:
                continue
            hib = m.get("higher_is_better")
            if hib is None:
                hib = not bool(_LOWER_IS_BETTER_RE.search(name))
            metrics.append(
                {
                    "name": name,
                    "unit": _clean_text(m.get("unit") or ""),
                    "higher_is_better": bool(hib),
                }
            )
    if not metrics:
        return ""

    items: list[dict[str, Any]] = []
    for it in raw_items[:6]:
        if not isinstance(it, dict):
            continue
        name = _clean_text(it.get("name") or it.get("method") or it.get("label") or "")
        scores = it.get("scores") or it.get("values") or []
        if not name or not isinstance(scores, list) or not scores:
            continue
        padded = list(scores[: len(metrics)]) + [""] * max(0, len(metrics) - len(scores))
        items.append(
            {
                "name": name,
                "scores": padded,
                "note": _clean_text(it.get("note") or it.get("summary") or ""),
                "highlight": bool(it.get("highlight") or it.get("winner")),
            }
        )
    if len(items) < 2:
        return ""

    # 判断每个指标是数值型还是定性标签，并找出各指标最优项
    num_metrics: list[bool] = []
    metric_max: list[float] = []
    metric_winners: list[set[int]] = []
    win_counts = [0] * len(items)

    for mi, meta in enumerate(metrics):
        nums = [_to_num(it["scores"][mi]) for it in items]
        valid = [(ii, v) for ii, v in enumerate(nums) if v is not None]
        is_num = len(valid) >= 2
        num_metrics.append(is_num)
        if is_num:
            vmax = max(abs(v) for _, v in valid) or 1.0
            metric_max.append(vmax)
            best_val = max(v for _, v in valid) if meta["higher_is_better"] else min(v for _, v in valid)
            winners = {ii for ii, v in valid if abs(v - best_val) < 1e-9}
            metric_winners.append(winners)
            for wi in winners:
                win_counts[wi] += 1
        else:
            metric_max.append(1.0)
            metric_winners.append(set())

    # 若未显式指定 highlight，则自动高亮胜出指标最多的方案（唯一最高或并列首位）
    if not any(it["highlight"] for it in items) and max(win_counts) > 0:
        top_wins = max(win_counts)
        for ii, c in enumerate(win_counts):
            if c == top_wins:
                items[ii]["highlight"] = True
                break

    title = _clean_text(spec.get("title") or "多方案多维度对比矩阵")
    subtitle = _clean_text(spec.get("subtitle") or "按各指标量纲独立归一化对比，星标表示该项最优")
    takeaway = _clean_text(spec.get("takeaway") or "")
    series_colors: list[str] = THEME["series"]

    w = 820
    pad_x = 24
    legend_y = 94
    # 图例行
    start_y = 126
    left_col_w = 216
    right_x = pad_x + left_col_w + 14
    right_w = w - pad_x - right_x - 16
    bar_label_w = 112
    val_reserve_w = 104
    bar_track_w = max(144, right_w - bar_label_w - val_reserve_w)

    row_gap = 12
    per_metric_h = 24
    row_layouts: list[tuple[list[str], list[str], int]] = []
    for it in items:
        name_lines = wrap_mixed_text(it["name"], left_col_w - 28, 13.5, max_lines=2, bold=True)
        note_lines = wrap_mixed_text(it["note"], left_col_w - 28, 11.2, max_lines=2) if it["note"] else []
        left_h = (
            26
            + len(name_lines) * 17
            + (24 if it["highlight"] else 4)
            + (len(note_lines) * 15 + 6 if note_lines else 0)
            + 10
        )
        right_h = len(metrics) * per_metric_h + 18
        row_layouts.append((name_lines, note_lines, max(70, left_h, right_h)))

    body_h = sum(rh for _, _, rh in row_layouts) + max(0, len(items) - 1) * row_gap
    takeaway_lines = _wrap_text(takeaway, (w - 132) / (12.5 * 1.06), max_lines=2) if takeaway else []
    footer_h = (24 + len(takeaway_lines) * 18) if takeaway_lines else 0
    footer_gap = 20 if footer_h else 0
    total_h = start_y + body_h + footer_gap + footer_h + 22

    desc = f"{title}：{len(items)} 个方案在 {len(metrics)} 项指标上的对比矩阵"
    out = _svg_open(total_h, title, subtitle, width=w, tag="多维对比", desc=desc)

    # 渲染指标图例（绘制前预判右边界，严防溢出）
    lx = float(pad_x)
    for mi, meta in enumerate(metrics):
        color = series_colors[mi % len(series_colors)]
        lbl = _clip_units(meta["name"], 11)
        item_w = 20 + estimate_visual_width(lbl, 11.5, bold=True) + 14
        if lx + item_w > w - pad_x:
            break
        out.append(f'<rect x="{lx:.1f}" y="{legend_y}" width="10" height="10" rx="3" fill="{color}"/>')
        out.append(
            f'<text x="{lx + 15:.1f}" y="{legend_y + 9.5}" font-size="11.5" font-weight="600" fill="{THEME["text"]}">{_esc(lbl)}</text>'
        )
        lx += item_w

    cur_y = start_y
    metric_lbl_max_units = (bar_label_w - 10) / (11.5 * 1.04)
    val_disp_max_units = (val_reserve_w - 10) / (11.8 * 1.08)
    for ii, it in enumerate(items):
        name_lines, note_lines, rh = row_layouts[ii]
        is_hl = it["highlight"]
        card_fill = THEME["winner_bg"] if is_hl else THEME["surface"]
        card_stroke = THEME["winner_border"] if is_hl else THEME["border"]
        sw = "1.8" if is_hl else "1.1"
        out.append(
            f'<rect x="{pad_x}" y="{cur_y}" width="{w - 2 * pad_x}" height="{rh}" rx="11" fill="{card_fill}" stroke="{card_stroke}" stroke-width="{sw}" filter="url(#cardShadow)"/>'
        )

        # 左列：方案名（自动支持双行防碰撞分隔线）+ 最优徽章 + 备注
        name_y = cur_y + 24
        out.append(
            _render_multiline(
                pad_x + 14,
                name_y,
                name_lines,
                line_height=17.0,
                font_size=13.5,
                fill=THEME["title"],
                font_weight="700",
            )
        )
        after_name_y = name_y + (len(name_lines) - 1) * 17
        sub_y = after_name_y + 18
        if is_hl:
            out.append(
                f'<rect x="{pad_x + 14}" y="{after_name_y + 7}" width="58" height="18" rx="9" fill="{THEME["primary"]}"/>'
            )
            out.append(
                f'<text x="{pad_x + 43}" y="{after_name_y + 19.5}" font-size="10.5" font-weight="700" fill="#ffffff" text-anchor="middle">综合优胜</text>'
            )
            sub_y = after_name_y + 38
        if note_lines:
            out.append(
                _render_multiline(
                    pad_x + 14,
                    sub_y,
                    note_lines,
                    line_height=15.0,
                    font_size=11.2,
                    fill=THEME["muted"],
                )
            )

        # 分隔竖线
        div_x = pad_x + left_col_w
        out.append(
            f'<line x1="{div_x}" y1="{cur_y + 10}" x2="{div_x}" y2="{cur_y + rh - 10}" stroke="{THEME["border"]}" stroke-width="1"/>'
        )

        # 右列：各指标分组条形或定性徽章
        m_start_y = cur_y + (rh - len(metrics) * per_metric_h) / 2.0 + 4
        for mi, meta in enumerate(metrics):
            my = m_start_y + mi * per_metric_h
            color = series_colors[mi % len(series_colors)]
            raw_val = it["scores"][mi]
            val_text = _clean_text(raw_val)
            if meta["unit"] and val_text and meta["unit"] not in val_text:
                val_text = f"{val_text}{meta['unit']}"
            is_best = ii in metric_winners[mi]

            out.append(
                f'<text x="{right_x}" y="{my + 12.5:.1f}" font-size="11.5" fill="{THEME["muted"]}">{_esc(_clip_units(meta["name"], metric_lbl_max_units))}</text>'
            )
            track_x = right_x + bar_label_w
            if num_metrics[mi]:
                num_v = _to_num(raw_val)
                out.append(
                    f'<rect x="{track_x}" y="{my + 2:.1f}" width="{bar_track_w}" height="13" rx="4" fill="#e2e8f0" opacity="0.6"/>'
                )
                if num_v is not None:
                    ratio = min(1.0, max(0.04, abs(num_v) / metric_max[mi]))
                    bw = max(6.0, ratio * bar_track_w)
                    out.append(
                        f'<rect x="{track_x}" y="{my + 2:.1f}" width="{bw:.1f}" height="13" rx="4" fill="{color}" opacity="{1.0 if is_best else 0.78}"/>'
                    )
                val_display = ("★ " + val_text) if is_best else val_text
                out.append(
                    f'<text x="{track_x + bar_track_w + 10}" y="{my + 12.5:.1f}" font-size="11.8" font-weight="{"700" if is_best else "500"}" fill="{color if is_best else THEME["title"]}">{_esc(_clip_units(val_display, val_disp_max_units))}</text>'
                )
            else:
                pill_max_w = bar_track_w + val_reserve_w - 8
                pill_txt = _clip_units(val_text or "—", max(8.0, (pill_max_w - 20) / 11.8))
                pw = min(pill_max_w, max(56.0, estimate_visual_width(pill_txt, 11.2, bold=True) + 20))
                out.append(
                    f'<rect x="{track_x}" y="{my:.1f}" width="{pw:.1f}" height="18" rx="9" fill="#ffffff" stroke="{color}" stroke-width="1"/>'
                )
                out.append(
                    f'<text x="{track_x + 10}" y="{my + 12.5:.1f}" font-size="11.2" font-weight="600" fill="{THEME["title"]}">{_esc(pill_txt)}</text>'
                )

        cur_y += rh + row_gap

    if takeaway_lines:
        fy = start_y + body_h + footer_gap
        out.append(
            f'<rect x="{pad_x}" y="{fy:.1f}" width="{w - 2 * pad_x}" height="{footer_h:.1f}" rx="10" fill="{THEME["footer_bg"]}" stroke="{THEME["border"]}" stroke-width="1.2"/>'
        )
        out.append(
            f'<rect x="{pad_x + 12}" y="{fy + 10:.1f}" width="66" height="22" rx="6" fill="{THEME["primary"]}"/>'
        )
        out.append(
            f'<text x="{pad_x + 45}" y="{fy + 25:.1f}" font-size="11.5" font-weight="700" fill="#ffffff" text-anchor="middle">对比结论</text>'
        )
        out.append(
            _render_multiline(
                pad_x + 90,
                fy + 25,
                takeaway_lines,
                line_height=18.0,
                font_size=12.5,
                fill=THEME["title"],
                font_weight="500",
            )
        )

    out.append("</svg>")
    return "\n".join(out)


# ---------------------------------------------------------------------------
# 真实正文定量指标抽取 + 顶会出版级定量基准横向条形/增量图引擎
# ---------------------------------------------------------------------------

_FRONTMATTER_RE = re.compile(r"\A---\s*\n.*?\n---\s*(?:\n|\Z)", re.S)
_FENCED_CODE_RE = re.compile(r"```.*?```", re.S)
_REF_SECTION_RE = re.compile(r"^##\s*(参考资料|参考文献|References|Bibliography)\b.*$", re.I | re.M)
_HEADER_UNIT_RE = re.compile(
    r"[(（\[]\s*(%|ms|s|μs|us|ns|x|×|倍|GB|MB|TB|KB|tok/s|tokens/s|FPS|QPS|分|pts|points)\s*[)）\]]",
    re.I,
)
_QUANT_CELL_RE = re.compile(
    r"(?<![A-Za-z0-9_.])([+-]?\d+(?:,\d{3})*(?:\.\d+)?)\s*(%|ms|μs|us|ns|s(?![A-Za-z])|×|x(?![A-Za-z])|倍|TB|GB|MB|KB|tokens/s|tok/s|FPS|QPS|分)",
    re.I,
)
_DATE_OR_VER_RE = re.compile(r"(?:\b\d{4}[-/.]\d{1,2}(?:[-/.]\d{1,2})?\b|\bv\d+(?:\.\d+)+\b|\b\d{4}\.\d{4,5}\b)", re.I)
_PROSE_BULLET_QUANT_RE = re.compile(
    r"^\s*(?:[-*•]|\d+[.)])\s*([^:：\n|]{2,42}?)\s*[:：]\s*(?:约|约为|达|达到|为)?\s*([+-]?\d+(?:,\d{3})*(?:\.\d+)?)\s*(%|ms|μs|us|s(?![A-Za-z])|×|x(?![A-Za-z])|倍|TB|GB|MB|tokens/s|tok/s|分)",
    re.I,
)
_PROSE_INLINE_QUANT_RE = re.compile(
    r"([A-Za-z][A-Za-z0-9_.+-]{1,28}(?:\s+[A-Za-z0-9_.+\u4e00-\u9fff-]{1,16})?|[\u4e00-\u9fff][\u4e00-\u9fffA-Za-z0-9_.-]{1,18})\s*(?:达到|降至|提升至|压缩至|约为|约|为|耗时|延迟|得分|准确率|成功率|显存|吞吐|加速|[:：=])\s*([+-]?\d+(?:,\d{3})*(?:\.\d+)?)\s*(%|ms|μs|us|s(?![A-Za-z])|×|x(?![A-Za-z])|倍|TB|GB|MB|tokens/s|tok/s|分)",
    re.I,
)
_PROSE_STOP_LABELS = {
    "其中", "约", "约为", "共", "总计", "平均", "最高", "最低", "对比", "相比",
    "此外", "同时", "另外", "目前", "例如", "比如", "但是", "然而", "因此", "所以",
    "高达", "超过", "低于", "大于", "小于", "提升", "降低", "减少", "增加", "压缩",
    "加速", "延迟", "时延", "耗时", "显存", "内存", "吞吐", "准确率", "成功率", "得分",
    "分数", "基线", "方案", "模型", "方法", "结果", "指标", "数据", "实验", "测试",
}
_UNIT_FAMILY_LABELS = {
    "percent": ("核心指标百分比对比", "%"),
    "time": ("推理与响应耗时对比", "ms"),
    "multiplier": ("加速比 / 压缩倍数对比", "x"),
    "memory": ("显存 / 内存占用对比", "GB"),
    "throughput": ("系统吞吐性能对比", "tok/s"),
    "score": ("基准评测分数对比", "分"),
}


def _strip_md_inline(text: Any) -> str:
    s = _clean_text(text)
    s = re.sub(r"!\[([^\]]*)\]\([^)]*\)", r"\1", s)
    s = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", s)
    s = re.sub(r"[`*_~]+", "", s)
    return _clean_text(s)


def _strip_md_non_content(md_text: str) -> str:
    s = _FRONTMATTER_RE.sub("", md_text or "")
    s = _FENCED_CODE_RE.sub("", s)
    m_ref = _REF_SECTION_RE.search(s)
    if m_ref:
        s = s[: m_ref.start()]
    return s


def _normalize_unit_token(raw_unit: str) -> tuple[str, str, float]:
    """返回 (unit_family, canonical_unit, scale_to_canonical)。"""
    u = (raw_unit or "").strip()
    ul = u.lower()
    if u == "%":
        return "percent", "%", 1.0
    if ul in ("x", "×", "倍"):
        return "multiplier", "x", 1.0
    if ul == "ms":
        return "time", "ms", 1.0
    if ul == "s":
        return "time", "ms", 1000.0
    if ul in ("μs", "us"):
        return "time", "ms", 0.001
    if ul == "ns":
        return "time", "ms", 1e-6
    if ul == "gb":
        return "memory", "GB", 1.0
    if ul == "mb":
        return "memory", "GB", 1.0 / 1024.0
    if ul == "tb":
        return "memory", "GB", 1024.0
    if ul == "kb":
        return "memory", "GB", 1.0 / (1024.0 * 1024.0)
    if ul in ("tok/s", "tokens/s"):
        return "throughput", "tok/s", 1.0
    if ul in ("fps", "qps"):
        return "throughput", ul.upper(), 1.0
    if ul in ("分", "pts", "points"):
        return "score", "分" if u == "分" else ul, 1.0
    return "plain", u, 1.0


def _infer_higher_is_better(metric_name: str, unit: str = "") -> bool:
    combined = f"{metric_name} {unit}".strip()
    if _HIGHER_OVERRIDE_RE.search(metric_name):
        return True
    if _LOWER_IS_BETTER_RE.search(combined):
        return False
    if unit.lower() in ("ms", "μs", "us", "ns", "gb", "mb", "tb"):
        return False
    return True


def _parse_quant_cell(cell_text: str, header_unit: str = "") -> tuple[float, str, str, str, bool] | None:
    """解析表格单元格中的可核验定量数值，返回 (value, family, unit, raw_display, has_explicit_unit)。"""
    cleaned = _strip_md_inline(cell_text)
    if not cleaned or cleaned in ("-", "—", "N/A", "n/a", "None", "null"):
        return None
    if _DATE_OR_VER_RE.search(cleaned):
        return None

    m = _QUANT_CELL_RE.search(cleaned)
    if m:
        num_str = m.group(1).replace(",", "")
        unit_raw = m.group(2)
        try:
            val = float(num_str)
        except ValueError:
            return None
        fam, canon_u, scale = _normalize_unit_token(unit_raw)
        return val * scale, fam, canon_u, f"{num_str}{unit_raw}", True

    # 无显式单元格单位时，仅接受纯数值或带表头单位的数值（排除裸 4 位年份）
    bare = re.fullmatch(r"([+-]?\d+(?:,\d{3})*(?:\.\d+)?)", cleaned)
    if not bare:
        return None
    try:
        val = float(bare.group(1).replace(",", ""))
    except ValueError:
        return None
    if not header_unit and 1990 <= val <= 2035 and abs(val - round(val)) < 1e-9:
        return None
    fam, canon_u, scale = _normalize_unit_token(header_unit)
    return val * scale, fam, canon_u, cleaned, bool(header_unit)


def _format_metric_value(value: float, unit: str) -> str:
    num_s = _format_num(value)
    if not unit:
        return num_s
    if unit in ("%", "x", "分", "ms", "s", "GB", "MB", "TB"):
        return f"{num_s}{unit}"
    return f"{num_s} {unit}"


def _choose_display_scale(unit_family: str, canon_unit: str, values: list[float]) -> tuple[str, float]:
    """针对已归一到 ms / GB 的同族数值，自动选择可读性最佳的展示量纲（如全 >=1000ms 转 s）。"""
    if not values:
        return canon_unit, 1.0
    abs_vals = [abs(v) for v in values if abs(v) > 0]
    if not abs_vals:
        return canon_unit, 1.0
    if unit_family == "time" and canon_unit == "ms":
        if min(abs_vals) >= 1000.0:
            return "s", 0.001
        if max(abs_vals) < 1.0:
            return "μs", 1000.0
    if unit_family == "memory" and canon_unit == "GB":
        if max(abs_vals) < 1.0:
            return "MB", 1024.0
    return canon_unit, 1.0


def extract_quantitative_metrics_from_markdown(md_text: str) -> dict[str, Any] | None:
    """从真实 Markdown 正文/实验表中抽取可核验定量对比指标（>=2 组真实数值）。

    严格遵守反假图铁律：
    - 忽略 frontmatter、代码块与参考资料；
    - 仅当正文表格或定量描述中存在 >=2 组同量纲可核验百分比/倍数/延迟/显存/吞吐/分数对比时返回结构化规格；
    - 无真实定量对比时一律返回 None，绝不伪造任何数字或占位项。
    """
    if not isinstance(md_text, str) or not md_text.strip():
        return None
    body = _strip_md_non_content(md_text)
    if not body.strip():
        return None

    lines = body.splitlines()
    anchor = ""
    best_table_candidate: tuple[float, dict[str, Any]] | None = None

    # 1) 优先从 Markdown 实验对比表抽取（精度最高）
    i = 0
    while i < len(lines):
        line = lines[i]
        if line.startswith("## "):
            anchor = _strip_md_inline(line[3:])
        if _TBL_ROW.match(line) and i + 1 < len(lines) and _TBL_SEP.match(lines[i + 1]):
            head = [_strip_md_inline(c) for c in _cells(line)]
            rows: list[list[str]] = []
            j = i + 2
            while j < len(lines) and _TBL_ROW.match(lines[j]):
                rows.append(_cells(lines[j]))
                j += 1

            for ci in range(1, len(head)):
                col_name = head[ci]
                hm = _HEADER_UNIT_RE.search(col_name)
                header_unit = hm.group(1) if hm else ""
                is_non_metric_col = bool(_NON_METRIC_COL_RE.match(col_name))

                parsed_rows: list[tuple[str, float, str, str, str, bool]] = []
                seen_labels: set[str] = set()
                for r in rows[:10]:
                    if not r or ci >= len(r):
                        continue
                    lbl = _strip_md_inline(r[0])
                    if not lbl or lbl.lower() in seen_labels:
                        continue
                    parsed = _parse_quant_cell(r[ci], header_unit=header_unit)
                    if not parsed:
                        continue
                    val, fam, canon_u, raw_disp, has_unit = parsed
                    seen_labels.add(lbl.lower())
                    parsed_rows.append((lbl, val, fam, canon_u, raw_disp, has_unit))

                if len(parsed_rows) < 2:
                    continue
                explicit_unit_cnt = sum(1 for item in parsed_rows if item[5])
                if is_non_metric_col and explicit_unit_cnt < 2:
                    continue

                # 统一到同一量纲族（优先占多数的显式单位族）
                fam_counts: dict[str, int] = {}
                for _, _, fam, _, _, _ in parsed_rows:
                    fam_counts[fam] = fam_counts.get(fam, 0) + 1
                dom_fam = max(fam_counts.items(), key=lambda kv: (kv[0] != "plain", kv[1]))[0]
                aligned = [x for x in parsed_rows if x[2] == dom_fam or dom_fam == "plain"]
                if len(aligned) < 2:
                    continue

                canon_unit = next((x[3] for x in aligned if x[3]), header_unit)
                disp_unit, disp_scale = _choose_display_scale(dom_fam, canon_unit, [x[1] for x in aligned])
                clean_metric = _HEADER_UNIT_RE.sub("", col_name).strip(" -—:：") or col_name or "实验指标"

                items: list[dict[str, Any]] = []
                base_val = aligned[0][1] * disp_scale
                for idx_r, (lbl, val, _, _, _, _) in enumerate(aligned):
                    scaled_v = val * disp_scale
                    delta = (scaled_v - base_val) if idx_r > 0 else None
                    items.append(
                        {
                            "label": lbl,
                            "value": round(scaled_v, 4),
                            "raw": _format_metric_value(scaled_v, disp_unit),
                            "unit": disp_unit,
                            "delta": round(delta, 4) if delta is not None else None,
                        }
                    )

                distinct_vals = len({round(it["value"], 6) for it in items})
                score = (
                    len(items) * 3.0
                    + (8.0 if dom_fam != "plain" else 0.0)
                    + (4.0 if explicit_unit_cnt >= 2 else 0.0)
                    + (3.0 if distinct_vals >= 2 else -2.0)
                    + (2.0 if _HIGHER_OVERRIDE_RE.search(col_name) or _LOWER_IS_BETTER_RE.search(col_name) else 0.0)
                )
                title_str = f"{anchor}：{clean_metric}" if anchor else f"{clean_metric}定量对比"
                candidate = {
                    "title": title_str,
                    "metric": clean_metric,
                    "unit": disp_unit,
                    "higher_is_better": _infer_higher_is_better(clean_metric, disp_unit),
                    "source_kind": "table",
                    "anchor": anchor,
                    "items": items,
                }
                if best_table_candidate is None or score > best_table_candidate[0]:
                    best_table_candidate = (score, candidate)

            i = j
            continue
        i += 1

    if best_table_candidate is not None:
        return best_table_candidate[1]

    # 2) 无数值表时，仅抽取正文里带显式单位的同类可核验定量对比（>=2 组不同命名实体）
    family_buckets: dict[str, list[tuple[str, float, str, str]]] = {}
    cur_anchor = ""
    for raw_ln in lines:
        ln = raw_ln.strip()
        if not ln:
            continue
        if ln.startswith("## "):
            cur_anchor = _strip_md_inline(ln[3:])
            continue
        if ln.startswith("#") or _TBL_ROW.match(ln):
            continue

        matches: list[tuple[str, str, str]] = []
        mb = _PROSE_BULLET_QUANT_RE.match(ln)
        if mb:
            matches.append((mb.group(1), mb.group(2), mb.group(3)))
        else:
            for mi in _PROSE_INLINE_QUANT_RE.finditer(ln):
                matches.append((mi.group(1), mi.group(2), mi.group(3)))

        for raw_lbl, num_s, unit_raw in matches:
            lbl = _strip_md_inline(raw_lbl).strip("，。；：:、 ")
            # 去掉句首引导词（如 "在 RULER 上，" -> 保留尾部实体）
            if "，" in lbl:
                lbl = lbl.rsplit("，", 1)[-1].strip()
            if "," in lbl:
                lbl = lbl.rsplit(",", 1)[-1].strip()
            if not lbl or len(lbl) < 2 or len(lbl) > 36:
                continue
            if lbl in _PROSE_STOP_LABELS or re.fullmatch(r"(?:第?\d+[步节项个组]?|\d+)", lbl):
                continue
            try:
                val = float(num_s.replace(",", ""))
            except ValueError:
                continue
            fam, canon_u, scale = _normalize_unit_token(unit_raw)
            if fam == "plain":
                continue
            bucket = family_buckets.setdefault(fam, [])
            if any(existing[0].lower() == lbl.lower() for existing in bucket):
                continue
            bucket.append((lbl, val * scale, canon_u, cur_anchor))

    best_fam = None
    best_entries: list[tuple[str, float, str, str]] = []
    for fam, entries in family_buckets.items():
        if len(entries) >= 2 and len(entries) > len(best_entries):
            best_fam = fam
            best_entries = entries[:8]

    if not best_fam or len(best_entries) < 2:
        return None

    default_metric, default_unit = _UNIT_FAMILY_LABELS.get(best_fam, ("定量指标对比", ""))
    canon_u = best_entries[0][2] or default_unit
    disp_unit, disp_scale = _choose_display_scale(best_fam, canon_u, [e[1] for e in best_entries])
    first_anchor = next((e[3] for e in best_entries if e[3]), "")
    base_val = best_entries[0][1] * disp_scale
    items = []
    for idx_e, (lbl, val, _, _) in enumerate(best_entries):
        scaled_v = val * disp_scale
        delta = (scaled_v - base_val) if idx_e > 0 else None
        items.append(
            {
                "label": lbl,
                "value": round(scaled_v, 4),
                "raw": _format_metric_value(scaled_v, disp_unit),
                "unit": disp_unit,
                "delta": round(delta, 4) if delta is not None else None,
            }
        )
    return {
        "title": f"{first_anchor}：{default_metric}" if first_anchor else default_metric,
        "metric": default_metric,
        "unit": disp_unit,
        "higher_is_better": _infer_higher_is_better(default_metric, disp_unit),
        "source_kind": "prose",
        "anchor": first_anchor,
        "items": items,
    }


def render_quantitative_benchmark_svg(
    spec_or_md: dict[str, Any] | list[dict[str, Any]] | str | None,
    *,
    title: str = "",
    subtitle: str = "",
    metric: str = "",
    unit: str = "",
    higher_is_better: bool | None = None,
    takeaway: str = "",
) -> str:
    """模板 4：高精度带网格线与数值标注的横向定量对比/增量瀑布 SVG。

    仅在真实存在 >=2 组可核验数值对比时渲染；若无真实数字一律返回空字符串，严守反假图铁律。
    """
    if spec_or_md is None:
        return ""
    spec: dict[str, Any]
    if isinstance(spec_or_md, str):
        extracted = extract_quantitative_metrics_from_markdown(spec_or_md)
        if not extracted:
            return ""
        spec = extracted
    elif isinstance(spec_or_md, list):
        spec = {"items": spec_or_md}
    elif isinstance(spec_or_md, dict):
        spec = spec_or_md
    else:
        return ""

    raw_items = spec.get("items") or spec.get("bars") or spec.get("data") or []
    if not isinstance(raw_items, list):
        return ""

    resolved_unit = _clean_text(unit or spec.get("unit") or "")
    parsed_items: list[dict[str, Any]] = []
    for it in raw_items[:10]:
        if not isinstance(it, dict):
            continue
        lbl = _strip_md_inline(it.get("label") or it.get("name") or it.get("method") or "")
        val = _to_num(it.get("value") if "value" in it else it.get("score"))
        if not lbl or val is None or not math.isfinite(val):
            continue
        item_u = _clean_text(it.get("unit") or resolved_unit)
        if not resolved_unit and item_u:
            resolved_unit = item_u
        parsed_items.append(
            {
                "label": lbl,
                "value": float(val),
                "unit": item_u or resolved_unit,
                "highlight": bool(it.get("highlight") or it.get("winner")),
            }
        )
    if len(parsed_items) < 2:
        return ""

    resolved_metric = _clean_text(metric or spec.get("metric") or "实测指标")
    if higher_is_better is None:
        hib_raw = spec.get("higher_is_better")
        resolved_hib = _infer_higher_is_better(resolved_metric, resolved_unit) if hib_raw is None else bool(hib_raw)
    else:
        resolved_hib = bool(higher_is_better)

    values = [it["value"] for it in parsed_items]
    best_val = max(values) if resolved_hib else min(values)
    winner_indices = {idx for idx, it in enumerate(parsed_items) if abs(it["value"] - best_val) < 1e-9}
    has_negative = any(v < 0 for v in values)

    resolved_title = _clean_text(title or spec.get("title") or f"{resolved_metric}定量基准对比")
    dir_text = "越高越优" if resolved_hib else "越低越优"
    dir_arrow = "↑" if resolved_hib else "↓"
    resolved_sub = _clean_text(
        subtitle
        or spec.get("subtitle")
        or f"基于正文实测数据自绘（{resolved_metric} · {dir_arrow} {dir_text}）"
    )

    resolved_takeaway = _clean_text(takeaway or spec.get("takeaway") or "")
    if not resolved_takeaway:
        best_idx = min(winner_indices)
        worst_val = min(values) if resolved_hib else max(values)
        best_item = parsed_items[best_idx]
        spread = abs(best_item["value"] - worst_val)
        if spread > 1e-9:
            resolved_takeaway = (
                f"最优项 {best_item['label']}（{_format_metric_value(best_item['value'], best_item['unit'])}），"
                f"较最弱项相差 {_format_metric_value(spread, resolved_unit)}"
            )

    w = 820
    pad_x = 24
    label_col_w = 224
    val_col_w = 138
    plot_x = pad_x + label_col_w + 14
    plot_w = w - pad_x - plot_x - val_col_w - 8

    meta_y = 96
    plot_top = 122

    # 预排版左侧模型/方法名（中英混合双行自适应防碰撞）
    row_layouts: list[tuple[dict[str, Any], list[str], int]] = []
    for it in parsed_items:
        lbl_lines = wrap_mixed_text(it["label"], label_col_w - 10, 12.5, max_lines=2, bold=True)
        rh = 46 if len(lbl_lines) > 1 else 38
        row_layouts.append((it, lbl_lines, rh))

    plot_h = sum(rh for _, _, rh in row_layouts)
    axis_h = 30
    takeaway_lines = _wrap_text(resolved_takeaway, (w - 132) / (12.5 * 1.06), max_lines=2) if resolved_takeaway else []
    footer_h = (24 + len(takeaway_lines) * 18) if takeaway_lines else 0
    footer_gap = 18 if footer_h else 0
    total_h = plot_top + plot_h + axis_h + footer_gap + footer_h + 22

    tag_label = "增量瀑布" if has_negative else "定量基准"
    desc = (
        f"{resolved_title}：共对比 {len(parsed_items)} 项真实定量数据，"
        f"指标为 {resolved_metric}（{dir_text}），最优项为 {parsed_items[min(winner_indices)]['label']} "
        f"{_format_metric_value(best_val, resolved_unit)}"
    )
    out = _svg_open(total_h, resolved_title, resolved_sub, width=w, tag=tag_label, desc=desc)

    # 顶部指标元信息栏
    meta_txt = f"指标：{resolved_metric}" + (f"（单位：{resolved_unit}）" if resolved_unit else "")
    out.append(
        f'<text x="{pad_x}" y="{meta_y + 12}" font-size="12" font-weight="600" fill="{THEME["text"]}">{_esc(_clip_units(meta_txt, 38))}</text>'
    )
    badge_txt = f"{dir_arrow} {dir_text}"
    badge_w = max(78.0, estimate_visual_width(badge_txt, 11.0, bold=True) + 20)
    badge_x = w - pad_x - badge_w
    badge_bg = THEME["output_bg"] if resolved_hib else THEME["input_bg"]
    badge_fg = THEME["output_text"] if resolved_hib else THEME["input_text"]
    badge_bd = THEME["output_border"] if resolved_hib else THEME["input_border"]
    out.append(
        f'<rect x="{badge_x:.1f}" y="{meta_y - 3}" width="{badge_w:.1f}" height="21" rx="10.5" fill="{badge_bg}" stroke="{badge_bd}" stroke-width="1"/>'
    )
    out.append(
        f'<text x="{badge_x + badge_w / 2:.1f}" y="{meta_y + 11.5}" font-size="11" font-weight="600" fill="{badge_fg}" text-anchor="middle">{_esc(badge_txt)}</text>'
    )

    # 坐标轴刻度与垂直虚线网格
    if has_negative:
        max_abs = _nice_axis_max(max(abs(v) for v in values) or 1.0)
        axis_min, axis_max = -max_abs, max_abs
        ticks = [-max_abs, -max_abs / 2.0, 0.0, max_abs / 2.0, max_abs]
    else:
        axis_min = 0.0
        axis_max = _nice_axis_max(max(values) or 1.0)
        ticks = [axis_max * k / 4.0 for k in range(5)]

    axis_span = (axis_max - axis_min) or 1.0

    def _x_of(v: float) -> float:
        ratio = max(0.0, min(1.0, (v - axis_min) / axis_span))
        return plot_x + ratio * plot_w

    zero_x = _x_of(0.0)
    grid_bottom = plot_top + plot_h
    for tv in ticks:
        gx = _x_of(tv)
        is_zero = abs(tv) < 1e-9
        dash = "" if is_zero else ' stroke-dasharray="3 3"'
        stroke_c = THEME["axis"] if is_zero else THEME["grid"]
        sw = "1.3" if is_zero else "1"
        out.append(
            f'<line x1="{gx:.1f}" y1="{plot_top - 4}" x2="{gx:.1f}" y2="{grid_bottom + 4}" stroke="{stroke_c}" stroke-width="{sw}"{dash}/>'
        )
        tick_lbl = _format_metric_value(tv, resolved_unit) if is_zero or len(resolved_unit) <= 2 else _format_num(tv)
        out.append(
            f'<text x="{gx:.1f}" y="{grid_bottom + 20}" font-size="10.5" fill="{THEME["muted"]}" text-anchor="middle">{_esc(tick_lbl)}</text>'
        )
    # 底部坐标轴横线
    out.append(
        f'<line x1="{plot_x}" y1="{grid_bottom + 4}" x2="{plot_x + plot_w}" y2="{grid_bottom + 4}" stroke="{THEME["axis"]}" stroke-width="1"/>'
    )

    # 绘制每一行（斑马底纹 + 防碰撞左标签 + 轨道与柱条 + 右侧数值/增量标注）
    base_val = parsed_items[0]["value"]
    val_max_units = (val_col_w - 8) / (11.8 * 1.08)
    cur_y = plot_top
    for idx, (it, lbl_lines, rh) in enumerate(row_layouts):
        is_best = idx in winner_indices
        if idx % 2 == 1:
            out.append(
                f'<rect x="{pad_x}" y="{cur_y}" width="{w - 2 * pad_x}" height="{rh}" rx="6" fill="{THEME["surface"]}" opacity="0.72"/>'
            )

        bar_h = 20.0
        bar_y = cur_y + (rh - bar_h) / 2.0
        # 左侧标签
        lbl_fill = THEME["primary"] if is_best else THEME["title"]
        lbl_weight = "700" if is_best else "500"
        if len(lbl_lines) == 1:
            out.append(
                f'<text x="{pad_x + 6}" y="{bar_y + 14.5:.1f}" font-size="12.5" font-weight="{lbl_weight}" fill="{lbl_fill}">{_esc(lbl_lines[0])}</text>'
            )
        else:
            out.append(
                _render_multiline(
                    pad_x + 6,
                    cur_y + 17.0,
                    lbl_lines,
                    line_height=15.5,
                    font_size=12.0,
                    fill=lbl_fill,
                    font_weight=lbl_weight,
                )
            )

        # 底层轨道
        out.append(
            f'<rect x="{plot_x}" y="{bar_y:.1f}" width="{plot_w}" height="{bar_h:.1f}" rx="5" fill="{THEME["surface_alt"]}" opacity="0.85"/>'
        )

        val = it["value"]
        vx = _x_of(val)
        bx = min(zero_x, vx)
        bw = max(4.0, abs(vx - zero_x))
        if has_negative:
            is_favorable = (val >= 0 and resolved_hib) or (val <= 0 and not resolved_hib)
            bar_fill = THEME["positive"] if is_favorable else THEME["negative"]
            bar_op = "0.96" if is_best else "0.78"
        else:
            bar_fill = THEME["primary"] if is_best else "#818cf8"
            bar_op = "1.0" if is_best else "0.74"

        out.append(
            f'<rect x="{bx:.1f}" y="{bar_y:.1f}" width="{bw:.1f}" height="{bar_h:.1f}" rx="5" fill="{bar_fill}" opacity="{bar_op}"/>'
        )

        # 右侧数值 + 相对基线变化标注（固定落于独立右侧列，绝不与柱条重叠）
        val_txt = _format_metric_value(val, it["unit"])
        delta_suffix = ""
        if idx > 0 and abs(val - base_val) > 1e-9:
            diff = val - base_val
            sign = "+" if diff > 0 else "-"
            delta_suffix = f" ({sign}{_format_num(abs(diff))}{it['unit'] if len(it['unit']) <= 2 else ''})"
        display_val = f"{'★ ' if is_best else ''}{val_txt}{delta_suffix}"
        if estimate_visual_width(display_val, 11.8, bold=is_best) > val_col_w - 6:
            display_val = f"{'★ ' if is_best else ''}{val_txt}"
        out.append(
            f'<text x="{plot_x + plot_w + 10:.1f}" y="{bar_y + 14.5:.1f}" font-size="11.8" font-weight="{"700" if is_best else "500"}" fill="{THEME["primary"] if is_best else THEME["title"]}">{_esc(_clip_units(display_val, val_max_units))}</text>'
        )
        cur_y += rh

    if takeaway_lines:
        fy = plot_top + plot_h + axis_h + footer_gap
        out.append(
            f'<rect x="{pad_x}" y="{fy:.1f}" width="{w - 2 * pad_x}" height="{footer_h:.1f}" rx="10" fill="{THEME["footer_bg"]}" stroke="{THEME["border"]}" stroke-width="1.2"/>'
        )
        out.append(
            f'<rect x="{pad_x + 12}" y="{fy + 10:.1f}" width="66" height="22" rx="6" fill="{THEME["primary"]}"/>'
        )
        out.append(
            f'<text x="{pad_x + 45}" y="{fy + 25:.1f}" font-size="11.5" font-weight="700" fill="#ffffff" text-anchor="middle">实测结论</text>'
        )
        out.append(
            _render_multiline(
                pad_x + 90,
                fy + 25,
                takeaway_lines,
                line_height=18.0,
                font_size=12.5,
                fill=THEME["title"],
                font_weight="500",
            )
        )

    out.append("</svg>")
    svg = "\n".join(out)
    return svg if _validate_svg_xml(svg) else ""


# ---------------------------------------------------------------------------
# 落盘与 Manifest 统一出口
# ---------------------------------------------------------------------------

_DIAGRAM_KIND_RENDERERS = {
    "diagram_flow": render_architecture_flow_svg,
    "architecture_flow": render_architecture_flow_svg,
    "architecture": render_architecture_flow_svg,
    "flow": render_architecture_flow_svg,
    "diagram_example": render_worked_example_svg,
    "worked_example": render_worked_example_svg,
    "example": render_worked_example_svg,
    "diagram_compare": render_comparison_matrix_svg,
    "comparison_matrix": render_comparison_matrix_svg,
    "comparison": render_comparison_matrix_svg,
    "compare": render_comparison_matrix_svg,
    "diagram_benchmark": render_quantitative_benchmark_svg,
    "quantitative_benchmark": render_quantitative_benchmark_svg,
    "benchmark": render_quantitative_benchmark_svg,
}


def _stage(svg: str, slug: str, name: str, caption: str, anchor: str = "") -> str:
    rel = f"{_IMAGE_PREFIX}/{_today_bj():%Y-%m}/{slug}/{name}.svg"
    dst = _FIGURE_STAGE / rel
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_text(svg, encoding="utf-8")
    primary_url = build_figure_url(rel)
    backup_url = f"https://raw.githubusercontent.com/qianxi-00/My_image/{_IMAGE_BRANCH}/{rel}"
    return json.dumps(
        {
            "staged": [
                {
                    "rel": rel,
                    "host_path": str(dst),
                    "url": primary_url,
                    "raw_url": primary_url,
                    "backup_url": backup_url,
                    "caption": caption,
                    "bytes": len(svg.encode("utf-8")),
                    "anchor": anchor,
                }
            ]
        },
        ensure_ascii=False,
    )


def stage_svg_diagram(
    slug: str,
    name: str,
    kind: str,
    spec: dict[str, Any],
    caption: str,
    anchor: str = "",
) -> str | None:
    """渲染指定类型的确定性 SVG 信息图，校验 XML 合法性后落盘，返回与 stage_chart 同构的 manifest JSON。"""
    norm_kind = str(kind or "").strip().lower()
    renderer = _DIAGRAM_KIND_RENDERERS.get(norm_kind)
    if renderer is None or not isinstance(spec, dict):
        return None
    svg = renderer(spec)
    if not _validate_svg_xml(svg):
        return None
    safe_slug = re.sub(r"[^A-Za-z0-9._-]+", "-", str(slug or "diagram")).strip("-") or "diagram"
    raw_name = str(name or norm_kind).strip()
    if raw_name.lower().endswith(".svg"):
        raw_name = raw_name[:-4]
    safe_name = re.sub(r"[^A-Za-z0-9._-]+", "-", raw_name).strip("-") or norm_kind
    final_caption = _clean_text(caption or spec.get("title") or norm_kind)
    return _stage(svg, safe_slug, safe_name, final_caption, anchor)


def stage_chart(slug: str, md: str) -> str | None:
    """把正文里真实数值对比表或可核验定量指标画成 SVG 并落到共享卷；无真实数值时返回 None（绝不回退 render_outline 造假图）。"""
    picked = _pick_table(md)
    if picked:
        head, rows, ci, anchor = picked
        svg = render_bar_chart(head, rows, ci, anchor or "关键读数")
        if svg and _validate_svg_xml(svg):
            caption = f"{anchor}｜{_clip(head[0], 16)} 与 {_clip(head[ci], 16)} 对照（据原文表格自绘）"
            return _stage(svg, slug, "chart-1", caption, anchor)

    extracted = extract_quantitative_metrics_from_markdown(md)
    if not extracted:
        return None
    svg = render_quantitative_benchmark_svg(extracted)
    if not svg or not _validate_svg_xml(svg):
        return None
    anchor = str(extracted.get("anchor") or "")
    metric_name = _clip(extracted.get("metric") or "核心指标", 18)
    caption = f"{anchor}｜{metric_name} 定量对比（据原文实测数据自绘）" if anchor else f"{metric_name} 定量对比（据原文实测数据自绘）"
    return _stage(svg, slug, "chart-1", caption, anchor)


def stage_outline(slug: str, md: str) -> str | None:
    """再补一张结构图（图+表合计不足 3 时的兜底）。"""
    svg = render_outline(md)
    if not svg:
        return None
    return _stage(svg, slug, "outline-2", "全文结构与分析路径（据正文小节自绘）")
