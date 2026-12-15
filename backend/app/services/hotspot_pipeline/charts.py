"""多模板确定性 SVG 信息图与数据图引擎（纯 Python、零外部依赖、严格 XML 合法）。

覆盖五类自绘 SVG：
1. `render_architecture_flow_svg(spec)`：多阶段系统架构与数据流图（含模块徽章、创新高亮、流转标签与底部结论条）
2. `render_worked_example_svg(spec)`：具体实例分步推演图（输入样例 → 步骤链与中间数据 → 输出结果）
3. `render_comparison_matrix_svg(spec)`：多方案多指标分组对比矩阵/条形图（自动归一化并高亮优胜项）
4. `render_bar_chart(head, rows, ci, title)`：从正文数值表自动提取的横向对比条形图（向后兼容）
5. `render_outline(md)`：按正文章节提取的分析路径流程图（向后兼容）

所有自绘图共用同一套 THEME 卡片画布（显式浅色圆角卡片 + 边框阴影），
确保在浅色与深色页面主题下都清晰易读，并通过 xml.etree.ElementTree 严格校验。
"""
from __future__ import annotations

import json
import re
from typing import Any
import xml.etree.ElementTree as ET

from .paper_tools import _FIGURE_STAGE, _IMAGE_BRANCH, _IMAGE_PREFIX, _today_bj, build_figure_url

# 自绘图统一视觉：保留全部旧键向后兼容，新增语义色板供多模板信息图使用
THEME: dict[str, Any] = {
    "width": 720,
    "font": "-apple-system,BlinkMacSystemFont,Segoe UI,PingFang SC,Microsoft YaHei,sans-serif",
    "mono": "ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace",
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
    "surface": "#f8fafc",
    "surface_alt": "#f1f5f9",
    "muted": "#64748b",
    "primary": "#4f46e5",
    "primary_soft": "#eef2ff",
    "primary_border": "#6366f1",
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
_XML_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")
_LOWER_IS_BETTER_RE = re.compile(
    r"(延迟|时延|耗时|显存|内存|成本|费用|开销|误差|困惑度|错误率|latency|time|ms|memory|vram|cost|loss|error|ppl|perplexity)",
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
    """估算字符相对中文全角字符的视觉宽度（用于准确换行防溢出）。"""
    code = ord(ch)
    if (
        0x2E80 <= code <= 0x9FFF
        or 0xF900 <= code <= 0xFAFF
        or 0xFF00 <= code <= 0xFFEF
        or 0x3000 <= code <= 0x303F
    ):
        return 1.0
    if ch.isupper() or ch.isdigit() or ch in "@#%WMOQ":
        return 0.64
    if ch == " ":
        return 0.34
    return 0.54


def _text_units(text: str) -> float:
    return sum(_char_units(ch) for ch in text)


def _clip(s: Any, n: int) -> str:
    text = _clean_text(s)
    if len(text) <= n:
        return text
    return text[: max(1, n - 1)] + "…"


def _clip_units(s: Any, max_units: float) -> str:
    text = _clean_text(s)
    if _text_units(text) <= max_units:
        return text
    acc: list[str] = []
    used = 0.0
    limit = max(1.0, max_units - 1.0)
    for ch in text:
        u = _char_units(ch)
        if used + u > limit:
            break
        acc.append(ch)
        used += u
    return "".join(acc).rstrip() + "…"


def _wrap_text(text: Any, max_units: float, max_lines: int = 3) -> list[str]:
    """中英文混排自适应换行：中文按字断、英文优先按空格断，超出 max_lines 末尾优雅加省略号。"""
    cleaned = _clean_text(text)
    if not cleaned:
        return []
    max_units = max(4.0, float(max_units))
    lines: list[str] = []
    cur = ""
    cur_u = 0.0
    i = 0
    n = len(cleaned)

    while i < n:
        ch = cleaned[i]
        # 收集连续 ASCII 词块（如 "Transformer", "128x64", "FP16"）尽量不断词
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
                # 超长连续英文/路径按字符切
                for sub_ch in token:
                    su = _char_units(sub_ch)
                    if cur and cur_u + su > max_units:
                        lines.append(cur.rstrip())
                        cur = sub_ch
                        cur_u = su
                    else:
                        cur += sub_ch
                        cur_u += su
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
    fill_val = fill or THEME["text"]
    ff = f' font-family="{_esc(font_family)}"' if font_family else ""
    fw = f' font-weight="{font_weight}"' if font_weight != "400" else ""
    ta = f' text-anchor="{anchor}"' if anchor != "start" else ""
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
) -> list[str]:
    """生成带圆角卡片背景、柔和页头栏、阴影与箭头定义的 SVG 开头部。"""
    w = int(width or THEME["width"])
    tag_clean = _clean_text(tag)
    title_max_units = (w - (170 if tag_clean else 56)) / 18.0
    sub_max_units = (w - 56) / 12.5

    out = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}" font-family="{_esc(THEME["font"])}">',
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
        f'<text x="34" y="39" font-size="18" font-weight="700" fill="{THEME["title"]}">{_esc(_clip_units(title, title_max_units))}</text>',
        f'<text x="34" y="61" font-size="12.5" fill="{THEME["sub"]}">{_esc(_clip_units(sub, sub_max_units))}</text>',
    ]
    if tag_clean:
        pill_w = max(72, int(_text_units(tag_clean) * 11.5 + 24))
        px = w - 22 - pill_w
        out.append(
            f'<rect x="{px}" y="22" width="{pill_w}" height="24" rx="12" fill="{THEME["primary_soft"]}" stroke="{THEME["line"]}" stroke-width="1"/>'
        )
        out.append(
            f'<text x="{px + pill_w / 2:.1f}" y="38" font-size="11.5" font-weight="600" fill="{THEME["primary"]}" text-anchor="middle">{_esc(tag_clean)}</text>'
        )
    return out


def _validate_svg_xml(svg: str) -> bool:
    if not svg or "<svg" not in svg or "</svg>" not in svg:
        return False
    try:
        root = ET.fromstring(svg)
        return root.tag.endswith("svg")
    except ET.ParseError:
        return False


# ---------------------------------------------------------------------------
# 现有模板（100% 向后兼容 + 视觉抛光）
# ---------------------------------------------------------------------------


def render_bar_chart(head, rows, ci, title: str) -> str:
    w = int(THEME["width"])
    label_w, bar_w, row_h, top = 236, 386, 38, 98
    rows = rows[:8]
    pairs = [(str(r[0]), _to_num(r[ci]) if ci < len(r) else None) for r in rows]
    pairs = [(a, v) for a, v in pairs if v is not None]
    if not pairs:
        return ""
    vmax = max((abs(v) for _, v in pairs), default=1.0) or 1.0
    h = top + row_h * len(pairs) + 28
    metric_name = str(head[ci]) if ci < len(head) else "数值"
    out = _svg_open(h, title, f"{metric_name}（据原文表格自绘）", width=w, tag="数据对比")
    for idx, (label, v) in enumerate(pairs):
        y = top + idx * row_h
        bw = max(4.0, abs(v) / vmax * bar_w)
        # 底层柔和轨道
        out.append(
            f'<rect x="{label_w}" y="{y + 5}" width="{bar_w}" height="20" rx="5" fill="{THEME["surface_alt"]}"/>'
        )
        out.append(
            f'<text x="24" y="{y + 19}" font-size="13" fill="{THEME["text"]}">{_esc(_clip_units(label, 15.5))}</text>'
        )
        out.append(
            f'<rect x="{label_w}" y="{y + 5}" width="{bw:.1f}" height="20" rx="5" fill="{THEME["bar"]}" opacity="{max(0.55, 0.95 - idx * 0.05):.2f}"/>'
        )
        val_x = label_w + bw + 8
        out.append(
            f'<text x="{val_x:.1f}" y="{y + 19}" font-size="12.5" font-weight="600" fill="{THEME["title"]}">{_esc(f"{v:g}")}</text>'
        )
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
    out = _svg_open(h, "全文结构与分析路径", "按正文章节顺序（据正文小节自绘）", width=w, tag="阅读路径")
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
            f'<text x="72" y="{y + 28}" font-size="14" font-weight="600" fill="{THEME["title"]}">{_esc(_clip_units(head, 42))}</text>'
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
    inner_units = max(8.5, (card_w - 24) / 12.2)
    title_units = max(7.5, (card_w - 24) / 13.8)

    # 预排版每行卡片文字，动态计算每行统一卡片高度
    row_layouts: list[dict[str, Any]] = []
    for row in rows_of_stages:
        cards_info = []
        max_card_h = 128
        for g_idx, st in row:
            name_lines = _wrap_text(st["name"], title_units, max_lines=2)
            detail_lines = _wrap_text(st["detail"], inner_units, max_lines=4)
            badge_h = 24 if st["badge"] else 0
            needed = 38 + badge_h + len(name_lines) * 19 + (8 if detail_lines else 0) + len(detail_lines) * 17 + 16
            max_card_h = max(max_card_h, needed)
            cards_info.append((g_idx, st, name_lines, detail_lines))
        row_layouts.append({"cards": cards_info, "height": max_card_h})

    row_gap = 56
    body_h = sum(rl["height"] for rl in row_layouts) + (len(row_layouts) - 1) * row_gap
    takeaway_lines = _wrap_text(takeaway, (w - 132) / 12.5, max_lines=2) if takeaway else []
    footer_h = (24 + len(takeaway_lines) * 18) if takeaway_lines else 0
    footer_gap = 26 if footer_h else 0
    h = top_y + body_h + footer_gap + footer_h + 24

    out = _svg_open(h, title, subtitle, width=w, tag="架构与数据流")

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
                    short_lbl = _clip_units(lbl, 9.5)
                    lx = (ax1 + ax2) / 2.0
                    lw = max(46.0, _text_units(short_lbl) * 9.5 + 12)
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

    # 预计算每个块的高度
    blocks: list[dict[str, Any]] = []
    if input_box:
        val_lines = _wrap_text(input_box["value"], (card_w - 116) / 12.5, max_lines=3)
        bh = max(62, 34 + len(val_lines) * 18 + 12)
        blocks.append({"type": "input", "label": input_box["label"], "lines": val_lines, "h": bh})

    for idx, st in enumerate(steps, 1):
        det_lines = _wrap_text(st["detail"], (card_w - 86) / 12.5, max_lines=3)
        out_lines = _wrap_text(st["data_out"], (card_w - 116) / 11.8, max_lines=2) if st["data_out"] else []
        out_h = (12 + len(out_lines) * 16 + 10) if out_lines else 0
        bh = max(66, 36 + len(det_lines) * 18 + (8 if out_h else 0) + out_h + 12)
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
        val_lines = _wrap_text(output_box["value"], (card_w - 116) / 12.5, max_lines=3)
        bh = max(62, 34 + len(val_lines) * 18 + 12)
        blocks.append({"type": "output", "label": output_box["label"], "lines": val_lines, "h": bh})

    total_h = top_y + sum(b["h"] for b in blocks) + max(0, len(blocks) - 1) * gap_y + 24
    out = _svg_open(total_h, title, subtitle, width=w, tag="实例推演")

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
    bar_track_w = max(160, right_w - bar_label_w - 86)

    row_gap = 12
    per_metric_h = 24
    row_heights: list[int] = []
    for it in items:
        note_lines = _wrap_text(it["note"], (left_col_w - 28) / 11.5, max_lines=2) if it["note"] else []
        left_h = 44 + len(note_lines) * 16 + (16 if it["highlight"] else 0)
        right_h = len(metrics) * per_metric_h + 18
        row_heights.append(max(68, left_h, right_h))

    body_h = sum(row_heights) + max(0, len(items) - 1) * row_gap
    takeaway_lines = _wrap_text(takeaway, (w - 132) / 12.5, max_lines=2) if takeaway else []
    footer_h = (24 + len(takeaway_lines) * 18) if takeaway_lines else 0
    footer_gap = 20 if footer_h else 0
    total_h = start_y + body_h + footer_gap + footer_h + 22

    out = _svg_open(total_h, title, subtitle, width=w, tag="多维对比")

    # 渲染指标图例
    lx = float(pad_x)
    for mi, meta in enumerate(metrics):
        color = series_colors[mi % len(series_colors)]
        lbl = _clip_units(meta["name"], 11)
        out.append(f'<rect x="{lx:.1f}" y="{legend_y}" width="10" height="10" rx="3" fill="{color}"/>')
        out.append(
            f'<text x="{lx + 15:.1f}" y="{legend_y + 9.5}" font-size="11.5" font-weight="600" fill="{THEME["text"]}">{_esc(lbl)}</text>'
        )
        lx += 24 + _text_units(lbl) * 11.5 + 14
        if lx > w - 110:
            break

    cur_y = start_y
    for ii, it in enumerate(items):
        rh = row_heights[ii]
        is_hl = it["highlight"]
        card_fill = THEME["winner_bg"] if is_hl else THEME["surface"]
        card_stroke = THEME["winner_border"] if is_hl else THEME["border"]
        sw = "1.8" if is_hl else "1.1"
        out.append(
            f'<rect x="{pad_x}" y="{cur_y}" width="{w - 2 * pad_x}" height="{rh}" rx="11" fill="{card_fill}" stroke="{card_stroke}" stroke-width="{sw}" filter="url(#cardShadow)"/>'
        )

        # 左列：方案名 + 最优徽章 + 备注
        name_y = cur_y + 25
        out.append(
            f'<text x="{pad_x + 14}" y="{name_y}" font-size="14" font-weight="700" fill="{THEME["title"]}">{_esc(_clip_units(it["name"], 14))}</text>'
        )
        sub_y = name_y + 18
        if is_hl:
            out.append(
                f'<rect x="{pad_x + 14}" y="{name_y + 8}" width="58" height="18" rx="9" fill="{THEME["primary"]}"/>'
            )
            out.append(
                f'<text x="{pad_x + 43}" y="{name_y + 20.5}" font-size="10.5" font-weight="700" fill="#ffffff" text-anchor="middle">综合优胜</text>'
            )
            sub_y = name_y + 38
        if it["note"]:
            note_lines = _wrap_text(it["note"], (left_col_w - 28) / 11.2, max_lines=2)
            out.append(
                _render_multiline(
                    pad_x + 14,
                    sub_y,
                    note_lines,
                    line_height=15.5,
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
                f'<text x="{right_x}" y="{my + 12.5:.1f}" font-size="11.5" fill="{THEME["muted"]}">{_esc(_clip_units(meta["name"], 9.2))}</text>'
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
                    f'<text x="{track_x + bar_track_w + 10}" y="{my + 12.5:.1f}" font-size="11.8" font-weight="{"700" if is_best else "500"}" fill="{color if is_best else THEME["title"]}">{_esc(_clip_units(val_display, 10))}</text>'
                )
            else:
                pill_txt = _clip_units(val_text or "—", 24)
                pw = min(bar_track_w + 72, max(56.0, _text_units(pill_txt) * 11.2 + 18))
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
    """把正文里数据最密的那张表画成 SVG 并落到共享卷，返回与 stage_figures 同构的 manifest。"""
    picked = _pick_table(md)
    if not picked:
        svg0 = render_outline(md)
        if not svg0:
            return None
        return _stage(svg0, slug, "outline-1", "全文结构与分析路径（据正文小节自绘）")
    head, rows, ci, anchor = picked
    svg = render_bar_chart(head, rows, ci, anchor or "关键读数")
    if not svg:
        svg0 = render_outline(md)
        if not svg0:
            return None
        return _stage(svg0, slug, "outline-1", "全文结构与分析路径（据正文小节自绘）")
    caption = f"{anchor}｜{_clip(head[0], 16)} 与 {_clip(head[ci], 16)} 对照（据原文表格自绘）"
    return _stage(svg, slug, "chart-1", caption, anchor)


def stage_outline(slug: str, md: str) -> str | None:
    """再补一张结构图（图+表合计不足 3 时的兜底）。"""
    svg = render_outline(md)
    if not svg:
        return None
    return _stage(svg, slug, "outline-2", "全文结构与分析路径（据正文小节自绘）")
