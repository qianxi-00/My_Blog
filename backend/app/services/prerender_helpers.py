"""Pure, stdlib-only helper utilities for Scheme A pre-rendering & static SEO HTML generation.

Extracted from `prerender_service.py` to keep database orchestration separate from:
1. Heading ID parity, Markdown frontmatter/newline normalization, and content hashing.
2. Strict allowlist XSS HTML sanitization (`sanitize_rendered_html`) preserving KaTeX,
   highlight.js, and inline Mermaid SVGs.
3. Atomic disk materialization (`.json`/`.html` + pre-compressed `.gz`).
4. Hardened SEO HTML shell generation:
   - Plain-text summary cleaning (`clean_plain_text_summary`)
   - Backslash-immune regex replacement (`safe_regex_replace`) preventing `re.error` on
     LaTeX sequences such as `\\hat{v}`, `\\alpha`, `\\1`, `\\u`, `\\x`
   - Canonical URL & OpenGraph (`og:title`, `og:description`, `og:url`, `og:type`, `og:image`)
     tag upsert without duplicates
   - XSS-hardened Schema.org `TechArticle` JSON-LD serialization (`safe_json_ld`,
     `build_tech_article_json_ld`) escaping `</script>`, `<!--`, `-->`, `<`, `>`, `&`,
     and U+2028/U+2029 while preserving 100% RFC 8259 valid JSON.
"""

from __future__ import annotations

import datetime as dt
import gzip
import hashlib
import html as html_mod
import json
import logging
import os
import re
import tempfile
from decimal import Decimal
from html.parser import HTMLParser
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Paths, Origin & Deduplication Helpers
# ---------------------------------------------------------------------------

SITE_ORIGIN = os.environ.get("SITE_ORIGIN", "https://blog.qianxi7988.me").rstrip("/")
DEFAULT_MATERIALIZE_DIR = "/data/static-cache"


def get_materialize_dir() -> Path:
    """Return configured root directory for static materialized JSON/HTML files."""
    raw = os.environ.get("MATERIALIZE_DIR", "").strip() or DEFAULT_MATERIALIZE_DIR
    return Path(raw)


def _get_seo_template_path(base_dir: Path) -> Optional[Path]:
    candidates = [
        Path(os.environ["SEO_INDEX_HTML_PATH"]) if os.environ.get("SEO_INDEX_HTML_PATH") else None,
        base_dir / "_template" / "index.html",
        Path("/var/www/blog/dist/index.html"),
    ]
    for path in candidates:
        if path and path.is_file():
            return path
    return None


get_seo_template_path = _get_seo_template_path


def _dedup_preserve_order(values: Iterable[Optional[str]]) -> List[str]:
    seen: set[str] = set()
    out: List[str] = []
    for v in values or []:
        if not v:
            continue
        cleaned = str(v).strip()
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            out.append(cleaned)
    return out


dedup_preserve_order = _dedup_preserve_order


# ---------------------------------------------------------------------------
# Heading ID Parity & Markdown Payload Normalization
# ---------------------------------------------------------------------------

_HEADING_STRIP_RE = re.compile(r"[^\u0000-\u007F\w\s\u4e00-\u9fa5-]")
_LEADING_FRONTMATTER_RE = re.compile(
    r"^\ufeff?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)"
)
_CTRL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]+")
_ALL_CTRL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f]+")
_MD_FENCE_LINE_RE = re.compile(r"```[A-Za-z0-9_+-]*")
_MD_IMAGE_RE = re.compile(r"!\[([^\]]*)\]\([^)]+\)")
_MD_LINK_RE = re.compile(r"\[([^\]]+)\]\([^)]+\)")
_MD_INLINE_CODE_RE = re.compile(r"`([^`]+)`")
_MD_HEADING_PREFIX_RE = re.compile(r"(?m)^\s{0,3}#{1,6}\s+")
_MD_QUOTE_PREFIX_RE = re.compile(r"(?m)^\s{0,3}>\s?")
_MD_EMPHASIS_RE = re.compile(r"\*\*|__|~~")
_IMG_SRC_RE = re.compile(r"""<img\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')""", re.IGNORECASE)


def build_heading_id(text_input: str) -> str:
    """Exact parity with `buildHeadingId()` in frontend/components/MarkdownRenderer.tsx."""
    cleaned = (text_input or "").strip().lower()
    cleaned = _HEADING_STRIP_RE.sub("", cleaned)
    cleaned = re.sub(r"\s+", "-", cleaned)
    cleaned = re.sub(r"-+", "-", cleaned)
    return cleaned.strip("-")


def _allocate_unique_heading_id(
    base_id: str, used_ids: set[str], counts: Dict[str, int]
) -> str:
    """Allocate a per-document unique heading ID: base, base-2, base-3, ..."""
    base = base_id or "section"
    count = counts.get(base, 0) + 1
    candidate = base if count == 1 else f"{base}-{count}"
    while candidate in used_ids:
        count += 1
        candidate = f"{base}-{count}"
    counts[base] = count
    used_ids.add(candidate)
    return candidate


def strip_leading_frontmatter(value: Optional[str]) -> str:
    """Strip leading YAML frontmatter (`---\\n...\\n---`) so metadata never leaks into HTML/TOC."""
    if not value:
        return ""
    return _LEADING_FRONTMATTER_RE.sub("", value, count=1)


def normalize_markdown_payload(value: Optional[str]) -> str:
    """Unescape double-encoded newline payloads and strip leading YAML frontmatter."""
    if not value:
        return ""
    text_val = value
    if ("\n" not in text_val and "\r" not in text_val) and ("\\n" in text_val or "\\r" in text_val):
        text_val = text_val.replace("\\r\\n", "\n").replace("\\n", "\n").replace("\\r", "\n")
    return strip_leading_frontmatter(text_val)


def compute_content_hash(md: Optional[str]) -> str:
    normalized = normalize_markdown_payload(md)
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def clean_plain_text_summary(
    text: Optional[str],
    *,
    fallback: str = "",
    max_length: int = 200,
) -> str:
    """Normalize a Markdown/plain summary into a single-line SEO description.

    Preserves LaTeX backslash sequences (`\\hat{v}`, `\\alpha`, `\\1`, `\\u`, `\\x`)
    without regex template errors; HTML/JSON-LD escaping is applied at output boundaries.
    """
    raw = strip_leading_frontmatter(text or "").strip()
    if not raw:
        raw = strip_leading_frontmatter(fallback or "").strip()
    if not raw:
        return ""

    cleaned = _CTRL_CHARS_RE.sub(" ", raw)
    cleaned = _MD_FENCE_LINE_RE.sub(" ", cleaned)
    cleaned = _MD_IMAGE_RE.sub(lambda m: m.group(1), cleaned)
    cleaned = _MD_LINK_RE.sub(lambda m: m.group(1), cleaned)
    cleaned = _MD_INLINE_CODE_RE.sub(lambda m: m.group(1), cleaned)
    cleaned = _MD_HEADING_PREFIX_RE.sub("", cleaned)
    cleaned = _MD_QUOTE_PREFIX_RE.sub("", cleaned)
    cleaned = _MD_EMPHASIS_RE.sub("", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if max_length > 0:
        return cleaned[:max_length]
    return cleaned


def _clean_single_line_title(title: Optional[str]) -> str:
    cleaned = _ALL_CTRL_CHARS_RE.sub(" ", title or "")
    return re.sub(r"\s+", " ", cleaned).strip()


# ---------------------------------------------------------------------------
# Strict XSS Allowlist HTML Sanitizer (stdlib HTMLParser, defense in depth)
# ---------------------------------------------------------------------------

_DROP_CONTENT_TAGS = frozenset({
    "script", "style", "iframe", "object", "embed", "applet",
    "form", "input", "textarea", "select", "option",
    "meta", "link", "base", "foreignobject", "noscript", "template",
})

_VOID_TAGS = frozenset({
    "br", "hr", "img", "source", "col", "wbr", "area", "track",
})

_ALLOWED_TAGS = frozenset({
    # Standard prose HTML
    "div", "span", "p", "br", "hr", "wbr",
    "h1", "h2", "h3", "h4", "h5", "h6",
    "ul", "ol", "li", "dl", "dt", "dd",
    "blockquote", "pre", "code", "kbd", "samp", "var",
    "strong", "b", "em", "i", "u", "s", "del", "ins", "mark", "sub", "sup", "small", "abbr", "cite", "q",
    "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption", "colgroup", "col",
    "figure", "figcaption", "img", "picture", "source", "video", "audio",
    "a", "details", "summary", "section", "article", "header", "footer", "aside", "nav", "time",
    "button",  # strictly constrained to code-copy buttons in sanitizer
    # KaTeX MathML
    "math", "semantics", "mrow", "mi", "mo", "mn", "ms", "mtext", "mspace",
    "msqrt", "mroot", "mfrac", "msup", "msub", "msubsup",
    "mover", "munder", "munderover", "mtable", "mtr", "mtd",
    "mpadded", "mphantom", "menclose", "mstyle", "merror", "annotation", "mmultiscripts", "mprescripts", "none",
    # Inline SVG (Mermaid + KaTeX)
    "svg", "g", "defs", "marker", "path", "rect", "circle", "ellipse",
    "line", "polyline", "polygon", "text", "tspan", "title", "desc",
    "clippath", "lineargradient", "radialgradient", "stop", "use",
})

_SAFE_GLOBAL_ATTRS = frozenset({
    "id", "class", "title", "dir", "lang", "role", "tabindex",
    "aria-hidden", "aria-label", "aria-labelledby", "aria-describedby",
})

_SAFE_TAG_ATTRS: Dict[str, frozenset[str]] = {
    "a": frozenset({"href", "target", "rel", "data-xmind"}),
    "img": frozenset({"src", "alt", "width", "height", "loading", "decoding"}),
    "video": frozenset({"src", "poster", "controls", "preload", "width", "height", "playsinline", "muted", "loop"}),
    "audio": frozenset({"src", "controls", "preload", "muted", "loop"}),
    "source": frozenset({"src", "type", "media", "srcset"}),
    "ol": frozenset({"start", "reversed", "type"}),
    "th": frozenset({"colspan", "rowspan", "scope", "align"}),
    "td": frozenset({"colspan", "rowspan", "align"}),
    "col": frozenset({"span"}),
    "colgroup": frozenset({"span"}),
    "details": frozenset({"open"}),
    "button": frozenset({"type", "data-code-copy"}),
    "div": frozenset({"data-mermaid", "data-mermaid-source"}),
    "time": frozenset({"datetime"}),
    # KaTeX / MathML attributes
    "math": frozenset({"xmlns", "display"}),
    "annotation": frozenset({"encoding"}),
    "mo": frozenset({"stretchy", "fence", "separator", "lspace", "rspace", "symmetric", "maxsize", "minsize", "movablelimits"}),
    "mspace": frozenset({"width", "height", "depth"}),
    "mpadded": frozenset({"width", "height", "depth", "lspace", "voffset"}),
    "mtable": frozenset({"columnalign", "rowalign", "columnspacing", "rowspacing", "displaystyle"}),
    "mtd": frozenset({"columnalign", "rowalign", "columnspan", "rowspan"}),
    "mstyle": frozenset({"displaystyle", "scriptlevel", "mathvariant"}),
    "mi": frozenset({"mathvariant"}),
    "mtext": frozenset({"mathvariant"}),
    "mfrac": frozenset({"linethickness"}),
    # SVG attributes
    "svg": frozenset({"xmlns", "viewbox", "width", "height", "preserveaspectratio", "focusable"}),
    "g": frozenset({"transform", "fill", "stroke", "opacity", "clip-path", "data-id", "data-label", "data-shape"}),
    "marker": frozenset({"markerwidth", "markerheight", "refx", "refy", "orient", "markerunits", "viewbox"}),
    "path": frozenset({"d", "fill", "stroke", "stroke-width", "stroke-dasharray", "stroke-linecap", "stroke-linejoin", "opacity", "transform", "marker-start", "marker-end", "fill-rule", "clip-rule"}),
    "rect": frozenset({"x", "y", "width", "height", "rx", "ry", "fill", "stroke", "stroke-width", "stroke-dasharray", "opacity", "transform"}),
    "circle": frozenset({"cx", "cy", "r", "fill", "stroke", "stroke-width", "opacity", "transform"}),
    "ellipse": frozenset({"cx", "cy", "rx", "ry", "fill", "stroke", "stroke-width", "opacity", "transform"}),
    "line": frozenset({"x1", "y1", "x2", "y2", "stroke", "stroke-width", "stroke-dasharray", "stroke-linecap", "opacity", "marker-start", "marker-end"}),
    "polyline": frozenset({"points", "fill", "stroke", "stroke-width", "stroke-dasharray", "stroke-linecap", "stroke-linejoin", "opacity", "marker-start", "marker-end", "data-from", "data-to", "data-style", "data-arrow-start", "data-arrow-end"}),
    "polygon": frozenset({"points", "fill", "stroke", "stroke-width", "stroke-linejoin", "opacity"}),
    "text": frozenset({"x", "y", "dx", "dy", "text-anchor", "dominant-baseline", "font-size", "font-weight", "font-style", "font-family", "fill", "stroke", "opacity", "transform", "letter-spacing"}),
    "tspan": frozenset({"x", "y", "dx", "dy", "fill", "font-size", "font-weight", "font-style", "text-anchor"}),
    "clippath": frozenset({"clippathunits"}),
    "lineargradient": frozenset({"x1", "y1", "x2", "y2", "gradientunits", "gradienttransform"}),
    "radialgradient": frozenset({"cx", "cy", "r", "fx", "fy", "gradientunits"}),
    "stop": frozenset({"offset", "stop-color", "stop-opacity"}),
    "use": frozenset({"href", "x", "y", "width", "height", "transform"}),
}

_SVG_ATTR_CASE_MAP = {
    "viewbox": "viewBox",
    "preserveaspectratio": "preserveAspectRatio",
    "markerwidth": "markerWidth",
    "markerheight": "markerHeight",
    "refx": "refX",
    "refy": "refY",
    "markerunits": "markerUnits",
    "clippathunits": "clipPathUnits",
    "gradientunits": "gradientUnits",
    "gradienttransform": "gradientTransform",
}

_SVG_TAG_CASE_MAP = {
    "clippath": "clipPath",
    "lineargradient": "linearGradient",
    "radialgradient": "radialGradient",
}

_DANGEROUS_STYLE_RE = re.compile(
    r"(expression\s*\(|javascript\s*:|vbscript\s*:|@import|behavior\s*:|-moz-binding|url\s*\(\s*['\"]?\s*(?!#))",
    re.IGNORECASE,
)


def _is_safe_url(value: str, *, local_fragment_only: bool = False) -> bool:
    if not value:
        return False
    trimmed = value.strip()
    if not trimmed:
        return False
    if local_fragment_only:
        return trimmed.startswith("#")
    if trimmed.startswith(("/", "#", "./", "../")):
        return not re.match(r"^//\s*javascript:", trimmed, re.IGNORECASE)
    normalized = re.sub(r"[\x00-\x1f\s]+", "", trimmed).lower()
    if normalized.startswith(("javascript:", "vbscript:", "file:")):
        return False
    if normalized.startswith("data:"):
        return bool(re.match(r"^data:image/(png|jpeg|jpg|gif|webp);base64,", normalized))
    if ":" in normalized:
        return normalized.startswith(("http://", "https://", "mailto:", "tel:"))
    return True


def _sanitize_style(style_val: str) -> Optional[str]:
    if not style_val:
        return None
    if _DANGEROUS_STYLE_RE.search(style_val):
        return None
    return style_val.strip()


class _StrictHtmlSanitizer(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=False)
        self._out: List[str] = []
        self._drop_depth = 0
        self._drop_stack: List[str] = []

    def _emit_tag(self, tag: str, attrs: List[Tuple[str, Optional[str]]], self_closing: bool) -> None:
        lower_tag = tag.lower()
        if self._drop_depth > 0:
            if lower_tag in _DROP_CONTENT_TAGS and not self_closing:
                self._drop_depth += 1
                self._drop_stack.append(lower_tag)
            return

        if lower_tag in _DROP_CONTENT_TAGS:
            if not self_closing and lower_tag not in _VOID_TAGS:
                self._drop_depth += 1
                self._drop_stack.append(lower_tag)
            return

        if lower_tag not in _ALLOWED_TAGS:
            return

        # Only allow code-copy <button> elements (block arbitrary interactive buttons)
        attr_map = {k.lower(): v for k, v in attrs if k}
        if lower_tag == "button" and attr_map.get("data-code-copy") != "1":
            if not self_closing:
                self._drop_depth += 1
                self._drop_stack.append("button")
            return

        allowed_for_tag = _SAFE_TAG_ATTRS.get(lower_tag, frozenset())
        rendered_attrs: List[str] = []

        for raw_k, raw_v in attrs:
            if not raw_k:
                continue
            k = raw_k.lower()
            if k.startswith("on") or k in ("srcdoc", "formaction"):
                continue

            if k == "style":
                if lower_tag in ("span", "div", "svg", "g", "path", "rect", "circle", "line", "text", "p", "td", "th", "table", "math", "mstyle", "mspace", "mpadded"):
                    safe_style = _sanitize_style(raw_v or "")
                    if safe_style:
                        rendered_attrs.append(f'style="{html_mod.escape(safe_style, quote=True)}"')
                continue

            if k not in _SAFE_GLOBAL_ATTRS and k not in allowed_for_tag:
                continue

            val = "" if raw_v is None else raw_v

            if k in ("href", "src", "poster"):
                if not _is_safe_url(val, local_fragment_only=(lower_tag == "use")):
                    continue
            elif k in ("marker-start", "marker-end", "clip-path"):
                if val and not re.match(r"^url\(#[A-Za-z0-9_:-]+\)$", val.strip()):
                    continue
            elif lower_tag == "button" and k == "type":
                val = "button"

            out_k = _SVG_ATTR_CASE_MAP.get(k, k)
            if raw_v is None and k in ("controls", "open", "muted", "loop", "playsinline", "reversed"):
                rendered_attrs.append(out_k)
            else:
                rendered_attrs.append(f'{out_k}="{html_mod.escape(val, quote=True)}"')

        out_tag = _SVG_TAG_CASE_MAP.get(lower_tag, lower_tag)
        attr_str = (" " + " ".join(rendered_attrs)) if rendered_attrs else ""
        if self_closing or lower_tag in _VOID_TAGS:
            self._out.append(f"<{out_tag}{attr_str} />")
        else:
            self._out.append(f"<{out_tag}{attr_str}>")

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        self._emit_tag(tag, attrs, self_closing=False)

    def handle_startendtag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        self._emit_tag(tag, attrs, self_closing=True)

    def handle_endtag(self, tag: str) -> None:
        lower_tag = tag.lower()
        if self._drop_depth > 0:
            if self._drop_stack and self._drop_stack[-1] == lower_tag:
                self._drop_stack.pop()
                self._drop_depth -= 1
            return
        if lower_tag in _VOID_TAGS or lower_tag not in _ALLOWED_TAGS:
            return
        out_tag = _SVG_TAG_CASE_MAP.get(lower_tag, lower_tag)
        self._out.append(f"</{out_tag}>")

    def handle_data(self, data: str) -> None:
        if self._drop_depth > 0:
            return
        self._out.append(data)

    def handle_entityref(self, name: str) -> None:
        if self._drop_depth > 0:
            return
        self._out.append(f"&{name};")

    def handle_charref(self, name: str) -> None:
        if self._drop_depth > 0:
            return
        self._out.append(f"&#{name};")

    def get_html(self) -> str:
        return "".join(self._out)


def sanitize_rendered_html(html_str: str) -> str:
    """Strictly sanitize pre-rendered HTML while preserving KaTeX, hljs, and Mermaid SVGs."""
    if not html_str:
        return ""
    parser = _StrictHtmlSanitizer()
    parser.feed(html_str)
    parser.close()
    return parser.get_html()


# ---------------------------------------------------------------------------
# Atomic Disk Materialization (.json/.html + pre-compressed .gz)
# ---------------------------------------------------------------------------


def atomic_write_with_gzip(path: Path, data: bytes, *, compress_level: int = 6) -> None:
    """Atomically write `path` and its pre-compressed `.gz` sibling via os.replace."""
    path.parent.mkdir(parents=True, exist_ok=True)
    gz_path = path.with_name(path.name + ".gz")
    gz_bytes = gzip.compress(data, compresslevel=compress_level, mtime=0)

    def _write_one(target: Path, payload: bytes) -> None:
        fd, tmp_name = tempfile.mkstemp(prefix=f".{target.name}.", dir=str(target.parent))
        try:
            with os.fdopen(fd, "wb") as fp:
                fp.write(payload)
            os.chmod(tmp_name, 0o644)
            os.replace(tmp_name, target)
        except Exception:
            try:
                os.unlink(tmp_name)
            except OSError:
                pass
            raise

    _write_one(path, data)
    _write_one(gz_path, gz_bytes)


def remove_materialized_file(path: Path) -> None:
    """Remove a materialized file and its `.gz` sibling if present."""
    for candidate in (path, path.with_name(path.name + ".gz")):
        try:
            candidate.unlink()
        except FileNotFoundError:
            pass
        except OSError as exc:
            logger.warning("Failed removing stale materialized file %s: %s", candidate, exc)


def _json_default(obj: Any) -> Any:
    if isinstance(obj, (dt.datetime, dt.date)):
        return obj.isoformat()
    if isinstance(obj, Decimal):
        return float(obj)
    raise TypeError(f"Object of type {type(obj).__name__} is not JSON serializable")


def _dump_json_bytes(payload: Any) -> bytes:
    return json.dumps(
        payload,
        ensure_ascii=False,
        separators=(",", ":"),
        default=_json_default,
    ).encode("utf-8")


# ---------------------------------------------------------------------------
# Hardened SEO HTML Shell, Canonical URL, OpenGraph & JSON-LD Helpers
# ---------------------------------------------------------------------------

_FALLBACK_SEO_TEMPLATE = """<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>千禧的个人博客 — AI 与大模型实战笔记</title>
  <meta name="description" content="千禧的 AI / 大模型学习笔记" />
  <meta property="og:title" content="千禧的个人博客" />
  <meta property="og:description" content="千禧的 AI / 大模型学习笔记" />
  <meta property="og:type" content="website" />
  <meta property="og:url" content="https://blog.qianxi7988.me" />
  <meta property="og:image" content="https://blog.qianxi7988.me/logo.png" />
  <link rel="icon" href="/logo.png" type="image/png" />
</head>
<body>
  <div id="root"></div>
</body>
</html>
"""

_TITLE_TAG_RE = re.compile(r"<title\b[^>]*>[\s\S]*?</title>", re.IGNORECASE)
_CANONICAL_LINK_RE = re.compile(
    r"""<link\b[^>]*\brel\s*=\s*(?:"canonical"|'canonical')[^>]*>""",
    re.IGNORECASE,
)
_JSON_LD_SCRIPT_RE = re.compile(
    r"""<script\b[^>]*\btype\s*=\s*(?:"application/ld\+json"|'application/ld\+json')[^>]*>[\s\S]*?</script>""",
    re.IGNORECASE,
)
_ROOT_DIV_RE = re.compile(r"""<div\b[^>]*\bid\s*=\s*(?:"root"|'root')[^>]*>\s*</div>""", re.IGNORECASE)
_HEAD_CLOSE_RE = re.compile(r"</head>", re.IGNORECASE)

_JSON_LD_ESCAPE_TABLE = str.maketrans({
    "<": "\\u003c",
    ">": "\\u003e",
    "&": "\\u0026",
    "\u2028": "\\u2028",
    "\u2029": "\\u2029",
})


def safe_regex_replace(
    pattern: str | re.Pattern[str],
    replacement: str,
    text: str,
    *,
    count: int = 0,
    flags: int = 0,
) -> Tuple[str, int]:
    """Regex substitution using a callable replacement so backslashes never trigger `re.error`.

    Completely immune to LaTeX sequences (`\\hat`, `\\alpha`, `\\1`, `\\u`, `\\x`, `\\g<0>`)
    inside dynamic replacement strings.
    """
    if isinstance(pattern, re.Pattern):
        return pattern.subn(lambda _m: replacement, text, count=count)
    return re.subn(pattern, lambda _m: replacement, text, count=count, flags=flags)


def _inject_before_head_close(html_text: str, snippet: str) -> str:
    if not snippet:
        return html_text
    block = snippet if snippet.endswith("\n") else snippet + "\n"
    updated, count = safe_regex_replace(_HEAD_CLOSE_RE, f"{block}</head>", html_text, count=1)
    if count > 0:
        return updated
    return f"{block}{html_text}"


def normalize_canonical_path(canonical_path: str, *, site_origin: Optional[str] = None) -> str:
    """Normalize a relative route path (e.g. `/articles/42`, `/hotspots/1370`)."""
    origin = (site_origin or SITE_ORIGIN).rstrip("/")
    cleaned = _ALL_CTRL_CHARS_RE.sub("", (canonical_path or "").strip())
    if origin and cleaned.startswith(origin):
        cleaned = cleaned[len(origin) :]
    cleaned = cleaned.lstrip("/")
    if not cleaned:
        return "/"
    return f"/{cleaned}"


def build_canonical_url(canonical_path: str, *, site_origin: Optional[str] = None) -> str:
    """Build an exact absolute canonical URL (`https://blog.qianxi7988.me/articles/{id}`)."""
    origin = (site_origin or SITE_ORIGIN).rstrip("/")
    path = normalize_canonical_path(canonical_path, site_origin=origin)
    return f"{origin}{path}"


def resolve_og_image_url(image_url: Optional[str], *, site_origin: Optional[str] = None) -> str:
    """Resolve and validate an OpenGraph/JSON-LD image URL, falling back to site logo."""
    origin = (site_origin or SITE_ORIGIN).rstrip("/")
    default_img = f"{origin}/logo.png"
    raw = _ALL_CTRL_CHARS_RE.sub("", (image_url or "").strip())
    if not raw:
        return default_img
    if raw.startswith("//"):
        return default_img
    if raw.startswith("/"):
        return f"{origin}{raw}"
    lower = raw.lower()
    if lower.startswith(("https://", "http://")) and _is_safe_url(raw):
        return raw
    return default_img


def extract_first_image_url(rendered_html: Optional[str]) -> Optional[str]:
    """Return the first safe `<img src="...">` URL from rendered HTML, if any."""
    if not rendered_html:
        return None
    for match in _IMG_SRC_RE.finditer(rendered_html):
        raw_src = (match.group(1) or match.group(2) or "").strip()
        candidate = html_mod.unescape(raw_src)
        if candidate and _is_safe_url(candidate) and not candidate.lower().startswith("data:"):
            return candidate
    return None


def upsert_title_tag(html_text: str, page_title: str) -> str:
    """Safely replace or inject `<title>...</title>` with escaped content (LaTeX-safe)."""
    tag = f"<title>{html_mod.escape(page_title, quote=True)}</title>"
    updated, count = safe_regex_replace(_TITLE_TAG_RE, tag, html_text, count=1)
    if count > 0:
        return updated
    return _inject_before_head_close(html_text, f"  {tag}")


def upsert_meta_tag(
    html_text: str,
    *,
    attr_name: str,
    attr_value: str,
    content: str,
) -> str:
    """Safely replace or inject a `<meta name/property="..." content="..." />` tag."""
    esc_val = html_mod.escape(attr_value, quote=True)
    esc_content = html_mod.escape(content, quote=True)
    tag = f'<meta {attr_name}="{esc_val}" content="{esc_content}" />'
    pattern = re.compile(
        rf"""<meta\b[^>]*\b{re.escape(attr_name)}\s*=\s*(?:"{re.escape(attr_value)}"|'{re.escape(attr_value)}')[^>]*>""",
        re.IGNORECASE,
    )
    updated, count = safe_regex_replace(pattern, tag, html_text, count=1)
    if count > 0:
        return updated
    return _inject_before_head_close(html_text, f"  {tag}")


def upsert_canonical_link(html_text: str, canonical_url: str) -> str:
    """Ensure exactly one `<link rel="canonical" href="..." />` exists in `<head>`."""
    esc_url = html_mod.escape(canonical_url, quote=True)
    tag = f'<link rel="canonical" href="{esc_url}" />'
    matches = list(_CANONICAL_LINK_RE.finditer(html_text))
    if not matches:
        return _inject_before_head_close(html_text, f"  {tag}")

    # Replace first occurrence and drop any stale duplicate canonical links
    updated, _ = safe_regex_replace(_CANONICAL_LINK_RE, tag, html_text, count=1)
    if len(matches) > 1:
        first_end = updated.find(tag) + len(tag)
        tail = _CANONICAL_LINK_RE.sub("", updated[first_end:])
        updated = updated[:first_end] + tail
    return updated


def apply_opengraph_meta(
    html_text: str,
    *,
    og_title: str,
    og_description: str,
    og_url: str,
    og_image: str,
    og_type: str = "article",
) -> str:
    """Upsert standard OpenGraph meta tags (`og:title`, `og:description`, `og:type`, `og:url`, `og:image`)."""
    out = upsert_meta_tag(html_text, attr_name="property", attr_value="og:title", content=og_title)
    out = upsert_meta_tag(out, attr_name="property", attr_value="og:description", content=og_description)
    out = upsert_meta_tag(out, attr_name="property", attr_value="og:type", content=og_type)
    out = upsert_meta_tag(out, attr_name="property", attr_value="og:url", content=og_url)
    out = upsert_meta_tag(out, attr_name="property", attr_value="og:image", content=og_image)
    return out


def safe_json_ld(data: Dict[str, Any]) -> str:
    """Serialize JSON-LD safely for embedding inside `<script type="application/ld+json">`.

    Escapes `</` -> `<\\/` and Unicode-escapes `<` (`\\u003c`), `>` (`\\u003e`), `&` (`\\u0026`),
    and U+2028/U+2029 so neither `</script>` breakout nor `<!--` HTML comment injection can
    ever occur while remaining 100% valid RFC 8259 JSON for `json.loads()`.
    """
    raw = json.dumps(data, ensure_ascii=False, separators=(",", ":"), default=_json_default)
    return raw.replace("</", "<\\/").translate(_JSON_LD_ESCAPE_TABLE)


_safe_json_ld = safe_json_ld


def build_tech_article_json_ld(
    *,
    title: str,
    description: str,
    canonical_url: str,
    image_url: str,
    author_name: str = "千禧",
    published_iso: Optional[str] = None,
    updated_iso: Optional[str] = None,
    category: Optional[str] = None,
    tags: Optional[Iterable[str]] = None,
    article_type: str = "TechArticle",
    site_origin: Optional[str] = None,
) -> Dict[str, Any]:
    """Build a Schema.org `TechArticle` structured-data payload."""
    origin = (site_origin or SITE_ORIGIN).rstrip("/")
    clean_tags = dedup_preserve_order(tags or [])
    payload: Dict[str, Any] = {
        "@context": "https://schema.org",
        "@type": article_type or "TechArticle",
        "headline": title,
        "description": description,
        "url": canonical_url,
        "mainEntityOfPage": {
            "@type": "WebPage",
            "@id": canonical_url,
        },
        "image": image_url,
        "inLanguage": "zh-CN",
        "author": {
            "@type": "Person",
            "name": author_name or "千禧",
            "url": origin,
        },
        "publisher": {
            "@type": "Organization",
            "name": "千禧的个人博客",
            "url": origin,
            "logo": {
                "@type": "ImageObject",
                "url": f"{origin}/logo.png",
            },
        },
    }
    if published_iso:
        payload["datePublished"] = published_iso
    if updated_iso:
        payload["dateModified"] = updated_iso
    elif published_iso:
        payload["dateModified"] = published_iso
    if category:
        payload["articleSection"] = category
    if clean_tags:
        payload["keywords"] = clean_tags
    return payload


def build_seo_html(
    *,
    base_dir: Path,
    title: str,
    description: str,
    canonical_path: str,
    rendered_html: str,
    published_iso: Optional[str] = None,
    updated_iso: Optional[str] = None,
    author_name: str = "千禧",
    image_url: Optional[str] = None,
    category: Optional[str] = None,
    tags: Optional[Iterable[str]] = None,
    article_type: str = "TechArticle",
    site_origin: Optional[str] = None,
) -> bytes:
    """Build a hardened static SEO HTML shell around the live SPA index.html template."""
    origin = (site_origin or SITE_ORIGIN).rstrip("/")
    tpl_path = _get_seo_template_path(base_dir)
    template = tpl_path.read_text(encoding="utf-8") if tpl_path else _FALLBACK_SEO_TEMPLATE

    title_clean = _clean_single_line_title(title)
    page_title = f"{title_clean} — 千禧的个人博客" if title_clean else "千禧的个人博客"
    desc_clean = clean_plain_text_summary(description, fallback=title_clean, max_length=200)
    canonical_url = build_canonical_url(canonical_path, site_origin=origin)
    og_image = resolve_og_image_url(image_url, site_origin=origin)
    clean_tags = dedup_preserve_order(tags or [])

    html_out = upsert_title_tag(template, page_title)
    html_out = upsert_meta_tag(html_out, attr_name="name", attr_value="description", content=desc_clean)
    html_out = apply_opengraph_meta(
        html_out,
        og_title=page_title,
        og_description=desc_clean,
        og_url=canonical_url,
        og_image=og_image,
        og_type="article",
    )
    if re.search(r"""<meta\b[^>]*\bname\s*=\s*(?:"twitter:image"|'twitter:image')""", html_out, re.IGNORECASE):
        html_out = upsert_meta_tag(html_out, attr_name="name", attr_value="twitter:image", content=og_image)

    html_out = upsert_canonical_link(html_out, canonical_url)
    if clean_tags:
        html_out = upsert_meta_tag(
            html_out,
            attr_name="name",
            attr_value="keywords",
            content=", ".join(clean_tags),
        )

    ld_payload = build_tech_article_json_ld(
        title=title_clean,
        description=desc_clean,
        canonical_url=canonical_url,
        image_url=og_image,
        author_name=author_name,
        published_iso=published_iso,
        updated_iso=updated_iso,
        category=category,
        tags=clean_tags,
        article_type=article_type,
        site_origin=origin,
    )
    ld_script = f'  <script type="application/ld+json">{safe_json_ld(ld_payload)}</script>'
    if _JSON_LD_SCRIPT_RE.search(html_out):
        html_out, _ = safe_regex_replace(_JSON_LD_SCRIPT_RE, ld_script.strip(), html_out, count=1)
    else:
        html_out = _inject_before_head_close(html_out, ld_script)

    esc_heading = html_mod.escape(title_clean, quote=True)
    esc_desc = html_mod.escape(desc_clean, quote=True)
    safe_body = sanitize_rendered_html(rendered_html or "")
    seo_article = (
        '<div id="root">'
        '<article id="seo-prerendered-content" class="max-w-4xl mx-auto px-4 py-8 prose">'
        f"<h1>{esc_heading}</h1>"
        + (f"<p>{esc_desc}</p>" if desc_clean else "")
        + safe_body
        + "</article>"
        "</div>"
    )
    html_out, _ = safe_regex_replace(_ROOT_DIV_RE, seo_article, html_out, count=1)
    return html_out.encode("utf-8")


__all__ = [
    "SITE_ORIGIN",
    "DEFAULT_MATERIALIZE_DIR",
    "get_materialize_dir",
    "get_seo_template_path",
    "_get_seo_template_path",
    "dedup_preserve_order",
    "_dedup_preserve_order",
    "_HEADING_STRIP_RE",
    "_LEADING_FRONTMATTER_RE",
    "build_heading_id",
    "_allocate_unique_heading_id",
    "strip_leading_frontmatter",
    "normalize_markdown_payload",
    "compute_content_hash",
    "clean_plain_text_summary",
    "_DROP_CONTENT_TAGS",
    "_VOID_TAGS",
    "_ALLOWED_TAGS",
    "_SAFE_GLOBAL_ATTRS",
    "_SAFE_TAG_ATTRS",
    "_SVG_ATTR_CASE_MAP",
    "_SVG_TAG_CASE_MAP",
    "_DANGEROUS_STYLE_RE",
    "_is_safe_url",
    "_sanitize_style",
    "_StrictHtmlSanitizer",
    "sanitize_rendered_html",
    "atomic_write_with_gzip",
    "remove_materialized_file",
    "_json_default",
    "_dump_json_bytes",
    "_FALLBACK_SEO_TEMPLATE",
    "safe_regex_replace",
    "normalize_canonical_path",
    "build_canonical_url",
    "resolve_og_image_url",
    "extract_first_image_url",
    "upsert_title_tag",
    "upsert_meta_tag",
    "upsert_canonical_link",
    "apply_opengraph_meta",
    "safe_json_ld",
    "_safe_json_ld",
    "build_tech_article_json_ld",
    "build_seo_html",
]
