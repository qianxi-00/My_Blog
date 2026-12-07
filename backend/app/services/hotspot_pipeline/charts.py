"""论文没有可抓取配图时的自绘数据图：把正文里数据最密的那张表画成横向条形图 SVG。

不引入绘图依赖，直接拼 SVG（容器里没有 matplotlib，也不该为一个图加依赖）。
图注写明「据原文表格自绘」，读者能分清这是二次加工的图。
"""
from __future__ import annotations

import datetime as _dt
import json
import re

from .paper_tools import _FIGURE_STAGE, _IMAGE_BRANCH, _IMAGE_PREFIX

_NUM = re.compile(r"^-?\d+(?:\.\d+)?$")
_TBL_ROW = re.compile(r"^\|(.+)\|\s*$")
_TBL_SEP = re.compile(r"^\|[\s:|-]+\|\s*$")


def _cells(line: str) -> list[str]:
    return [c.strip() for c in line.strip().strip("|").split("|")]


def _to_num(s: str):
    s = s.replace(",", "").strip()
    m = re.search(r"-?\d+(?:\.\d+)?", s)
    if not m:
        return None
    try:
        return float(m.group(0))
    except Exception:
        return None


def _pick_table(md: str):
    """挑第一张有 >=3 行数据且存在数值列的表，返回 (表头, 行, 数值列, 所属小节标题)。"""
    lines = md.splitlines()
    anchor = ""
    best = None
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
                    if best is None or len(rows) > len(best[1]):
                        best = (head, rows, ci, anchor)
                    break
            i = j
            continue
        i += 1
    return best


def _esc(s: str) -> str:
    return (s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;"))


def _clip(s: str, n: int) -> str:
    s = re.sub(r"\s+", " ", s).strip()
    return s if len(s) <= n else s[: n - 1] + "…"


def render_bar_chart(head, rows, ci, title: str) -> str:
    label_w, bar_w, row_h, top = 240, 400, 34, 96
    rows = rows[:8]
    vals = [(_to_num(r[ci]) if ci < len(r) else None) for r in rows]
    pairs = [(str(r[0]), v) for r, v in zip(rows, vals) if v is not None]
    if not pairs:
        pairs = [(str(r[0]), 0.0) for r in rows]
    vmax = max((abs(v) for _, v in pairs), default=1.0) or 1.0
    h = top + row_h * len(pairs) + 56
    w = label_w + bar_w + 96
    out = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Microsoft YaHei,sans-serif">',
        f'<rect width="{w}" height="{h}" fill="#ffffff"/>',
        f'<text x="24" y="40" font-size="18" font-weight="600" fill="#1f2937">{_esc(_clip(title, 34))}</text>',
        f'<text x="24" y="66" font-size="12.5" fill="#6b7280">{_esc(_clip(head[ci], 30))}（据原文表格自绘）</text>',
    ]
    for idx, (label, v) in enumerate(pairs):
        y = top + idx * row_h
        bw = max(2.0, abs(v) / vmax * bar_w)
        out.append(f'<text x="24" y="{y + 18}" font-size="13" fill="#374151">{_esc(_clip(label, 26))}</text>')
        out.append(f'<rect x="{label_w}" y="{y + 4}" width="{bw:.1f}" height="20" rx="4" fill="#6366f1" opacity="{0.92 - idx * 0.05:.2f}"/>')
        txt = f"{v:g}"
        out.append(f'<text x="{label_w + bw + 10:.1f}" y="{y + 18}" font-size="12.5" fill="#374151">{_esc(txt)}</text>')
    out.append('</svg>')
    return "\n".join(out)


def render_outline(md: str) -> str | None:
    """没有数值表时的兜底图：把文章的分析路径画成纵向流程块（内容来自正文小节）。"""
    heads = [ln[3:].strip() for ln in md.splitlines() if ln.startswith("## ")]
    heads = [h for h in heads if h != "参考资料"][:8]
    if len(heads) < 3:
        return None
    box_h, gap, top, w = 44, 14, 88, 720
    h = top + len(heads) * (box_h + gap) + 24
    out = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Microsoft YaHei,sans-serif">',
        f'<rect width="{w}" height="{h}" fill="#ffffff"/>',
        '<text x="24" y="40" font-size="18" font-weight="600" fill="#1f2937">全文结构与分析路径</text>',
        '<text x="24" y="66" font-size="12.5" fill="#6b7280">按正文章节顺序（据正文小节自绘）</text>',
    ]
    for idx, head in enumerate(heads):
        y = top + idx * (box_h + gap)
        out.append(f'<rect x="24" y="{y}" width="{w - 48}" height="{box_h}" rx="8" fill="#eef2ff" stroke="#c7d2fe"/>')
        out.append(f'<text x="44" y="{y + 28}" font-size="14" fill="#312e81">{_esc(_clip(head, 46))}</text>')
        if idx < len(heads) - 1:
            out.append(f'<path d="M{w / 2:.0f} {y + box_h} L{w / 2:.0f} {y + box_h + gap}" stroke="#a5b4fc" stroke-width="2" marker-end="url(#a)"/>')
    out.append('<defs><marker id="a" markerWidth="8" markerHeight="8" refX="4" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#a5b4fc"/></marker></defs>')
    out.append('</svg>')
    return "\n".join(out)

def stage_chart(slug: str, md: str) -> str | None:
    """把正文里最像数据表的那张表画成 SVG 并落到共享卷，返回与 stage_figures 同构的 manifest。"""
    picked = _pick_table(md)
    if not picked:
        svg0 = render_outline(md)
        if not svg0:
            return None
        rel0 = f"{_IMAGE_PREFIX}/{_dt.date.today():%Y-%m}/{slug}/outline-1.svg"
        dst0 = _FIGURE_STAGE / rel0
        dst0.parent.mkdir(parents=True, exist_ok=True)
        dst0.write_text(svg0, encoding="utf-8")
        return json.dumps({"staged": [{"rel": rel0, "host_path": str(dst0),
            "raw_url": f"https://raw.githubusercontent.com/qianxi-00/My_image/{_IMAGE_BRANCH}/{rel0}",
            "caption": "全文结构与分析路径（据正文小节自绘）", "bytes": len(svg0.encode("utf-8")),
            "anchor": ""}]}, ensure_ascii=False)
    head, rows, ci, anchor = picked
    svg = render_bar_chart(head, rows, ci, anchor or "关键读数")
    rel = f"{_IMAGE_PREFIX}/{_dt.date.today():%Y-%m}/{slug}/chart-1.svg"
    dst = _FIGURE_STAGE / rel
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_text(svg, encoding="utf-8")
    caption = f"{anchor}｜{_clip(head[0], 16)} 与 {_clip(head[ci], 16)} 对照（据原文表格自绘）"
    return json.dumps({"staged": [{
        "rel": rel,
        "host_path": str(dst),
        "raw_url": f"https://raw.githubusercontent.com/qianxi-00/My_image/{_IMAGE_BRANCH}/{rel}",
        "caption": caption,
        "bytes": len(svg.encode("utf-8")),
        "anchor": anchor,
    }]}, ensure_ascii=False)
