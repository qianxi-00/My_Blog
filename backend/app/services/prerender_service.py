"""Scheme A Publish-time Pre-rendering & Static Materialization Service.

Provides:
1. `render_markdown_full(md, *, allow_html=False) -> tuple[str, list[dict]]`
   Renders Markdown (GFM + tables + KaTeX + highlight.js + headless Mermaid SVG)
   via a persistent Node 22 worker (`backend/scripts/render_markdown.mjs`) with
   zero browser/Chromium dependency and a pure-Python fallback when Node is
   unavailable (e.g. lightweight CI environments).
2. Strict XSS allowlist HTML sanitization (`sanitize_rendered_html`) preserving
   KaTeX MathML/SVG, highlight.js spans, Mermaid SVGs, and media embeds while
   blocking `<script>`, `<style>`, `<iframe>`, `<foreignObject>`, `on*` events,
   and `javascript:` / unsafe `data:` URLs.
3. Static materialization with atomic writes + pre-compressed `.gz` (level 6)
   for Nginx `gzip_static`:
   - `materialize_hotspot(db, topic_id, *, refresh_globals=True)`
   - `materialize_article(db, article_id, *, refresh_globals=True)`
   - `materialize_global_snapshots(db)`
"""

from __future__ import annotations

import asyncio
import atexit
import datetime as dt
import gzip
import hashlib
import html as html_mod
import json
import logging
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
from decimal import Decimal
from html.parser import HTMLParser
from pathlib import Path
from typing import TYPE_CHECKING, Any, Dict, Iterable, List, Optional, Tuple

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Paths & Configuration
# ---------------------------------------------------------------------------

_THIS_FILE = Path(__file__).resolve()
_BACKEND_ROOT = _THIS_FILE.parents[2]
_RENDER_SCRIPT = _BACKEND_ROOT / "scripts" / "render_markdown.mjs"
_NODE_MODULES_DIR = _BACKEND_ROOT / "scripts" / "node_modules"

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


# ---------------------------------------------------------------------------
# Heading ID parity with frontend/components/MarkdownRenderer.tsx
# ---------------------------------------------------------------------------

_HEADING_STRIP_RE = re.compile(r"[^\u0000-\u007F\w\s\u4e00-\u9fa5-]")
_LEADING_FRONTMATTER_RE = re.compile(
    r"^\ufeff?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)"
)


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
    "div": frozenset({"data-mermaid"}),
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
# Persistent Node 22 Worker (with pure-Python fallback)
# ---------------------------------------------------------------------------


class _NodeRendererWorker:
    """Thread-safe persistent Node worker communicating over NDJSON stdin/stdout."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._proc: Optional[subprocess.Popen[str]] = None
        atexit.register(self.close)

    def _can_use_node(self) -> bool:
        if os.environ.get("PRERENDER_FORCE_PYTHON") == "1":
            return False
        node_bin = os.environ.get("PRERENDER_NODE_BIN", "node")
        return bool(
            shutil.which(node_bin)
            and _RENDER_SCRIPT.is_file()
            and _NODE_MODULES_DIR.is_dir()
        )

    def _ensure_started(self) -> Optional[subprocess.Popen[str]]:
        if self._proc is not None and self._proc.poll() is None:
            return self._proc
        if not self._can_use_node():
            return None
        node_bin = os.environ.get("PRERENDER_NODE_BIN", "node")
        try:
            self._proc = subprocess.Popen(
                [node_bin, str(_RENDER_SCRIPT), "--worker"],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                bufsize=1,
                cwd=str(_RENDER_SCRIPT.parent),
            )
            return self._proc
        except Exception as exc:
            logger.warning("Failed to start Node prerender worker: %s", exc)
            self._proc = None
            return None

    def close(self) -> None:
        with self._lock:
            proc = self._proc
            self._proc = None
        if proc is not None:
            try:
                if proc.stdin:
                    proc.stdin.close()
                proc.terminate()
                proc.wait(timeout=2)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass

    def render(self, md: str, allow_html: bool) -> Optional[Tuple[str, List[Dict[str, Any]]]]:
        payload_line = json.dumps(
            {"md": md, "allow_html": bool(allow_html)},
            ensure_ascii=False,
        ) + "\n"

        with self._lock:
            for attempt in range(2):
                proc = self._ensure_started()
                if proc is None or proc.stdin is None or proc.stdout is None:
                    return None
                try:
                    proc.stdin.write(payload_line)
                    proc.stdin.flush()
                    resp_line = proc.stdout.readline()
                    if not resp_line:
                        raise BrokenPipeError("Empty response from Node worker")
                    data = json.loads(resp_line)
                    if data.get("ok"):
                        return str(data.get("html") or ""), list(data.get("toc") or [])
                    logger.warning("Node prerender returned error: %s", data.get("error"))
                    return None
                except Exception as exc:
                    logger.warning("Node prerender attempt %d failed: %s", attempt + 1, exc)
                    try:
                        proc.kill()
                    except Exception:
                        pass
                    self._proc = None
        return None


_NODE_WORKER = _NodeRendererWorker()


def _extract_toc_fallback(md: str) -> List[Dict[str, Any]]:
    """Fallback heading extractor matching extractHeadingsFromMarkdown()."""
    cleaned_md = strip_leading_frontmatter(md)
    stripped = re.sub(r"```[\s\S]*?```", "", cleaned_md)
    headings: List[Dict[str, Any]] = []
    used_ids: set[str] = set()
    counts: Dict[str, int] = {}
    for match in re.finditer(r"^(#{1,6})\s+(.+)$", stripped, flags=re.MULTILINE):
        level = len(match.group(1))
        raw = re.sub(r"\s+#+\s*$", "", match.group(2)).strip()
        text_clean = re.sub(r"\*\*|__|\*|_", "", raw)
        text_clean = re.sub(r"`([^`]+)`", r"\1", text_clean)
        text_clean = re.sub(r"!\[([^\]]*)\]\([^)]+\)", r"\1", text_clean)
        text_clean = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text_clean)
        text_clean = re.sub(r"<[^>]+>", "", text_clean).strip()
        if not text_clean:
            continue
        hid = _allocate_unique_heading_id(build_heading_id(text_clean), used_ids, counts)
        headings.append({
            "id": hid,
            "text": text_clean,
            "level": level,
        })
    return headings


def _render_python_fallback(md: str, allow_html: bool) -> Tuple[str, List[Dict[str, Any]]]:
    """Pure-Python fallback renderer when Node/node_modules is unavailable."""
    cleaned_md = strip_leading_frontmatter(md)
    toc = _extract_toc_fallback(cleaned_md)

    # Convert mermaid fences to .mermaid-fallback placeholders before markdown conversion
    def _replace_mermaid(match: re.Match[str]) -> str:
        code = match.group(1).strip()
        return f'\n<div class="mermaid-fallback my-8" data-mermaid="{html_mod.escape(code, quote=True)}"></div>\n'

    prepared = re.sub(r"```mermaid\s*\n([\s\S]*?)```", _replace_mermaid, cleaned_md)

    try:
        import markdown as py_markdown  # type: ignore

        md_engine = py_markdown.Markdown(
            extensions=["fenced_code", "tables", "sane_lists"]
        )
        raw_html = md_engine.convert(prepared)
        # Attach matching unique heading IDs
        used_ids: set[str] = set()
        counts: Dict[str, int] = {}

        def _inject_heading_id(m: re.Match[str]) -> str:
            tag, inner = m.group(1), m.group(2)
            plain = re.sub(r"<[^>]+>", "", inner).strip()
            hid = _allocate_unique_heading_id(build_heading_id(plain), used_ids, counts)
            return f'<{tag} id="{html_mod.escape(hid, quote=True)}" class="scroll-mt-24">{inner}</{tag}>'

        raw_html = re.sub(r"<(h[1-6])>([\s\S]*?)</\1>", _inject_heading_id, raw_html)
    except Exception:
        # Ultra-minimal stdlib fallback
        escaped = html_mod.escape(cleaned_md) if not allow_html else cleaned_md
        raw_html = f"<div class=\"markdown-fallback\"><p>{escaped.replace(chr(10) + chr(10), '</p><p>')}</p></div>"

    return sanitize_rendered_html(raw_html), toc


def render_markdown_full(md: str, *, allow_html: bool = False) -> Tuple[str, List[Dict[str, Any]]]:
    """Render Markdown to sanitized HTML + TOC list `[{"id", "text", "level"}]`.

    Uses the persistent headless Node 22 worker (markdown-it + highlight.js +
    KaTeX + beautiful-mermaid SVG) and applies strict Python XSS sanitization.
    Falls back to pure-Python rendering if Node is unavailable.
    """
    normalized = strip_leading_frontmatter(normalize_markdown_payload(md))
    if not normalized.strip():
        return "", []

    result = _NODE_WORKER.render(normalized, allow_html=allow_html)
    if result is not None:
        raw_html, toc = result
        return sanitize_rendered_html(raw_html), toc

    return _render_python_fallback(normalized, allow_html=allow_html)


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
# Phase 3: Static SEO HTML Shell Generator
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


def _safe_json_ld(data: Dict[str, Any]) -> str:
    raw = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    return raw.replace("</", "<\\/")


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
) -> bytes:
    """Build a static SEO HTML shell around the live SPA index.html template."""
    tpl_path = _get_seo_template_path(base_dir)
    template = tpl_path.read_text(encoding="utf-8") if tpl_path else _FALLBACK_SEO_TEMPLATE

    page_title = f"{title} — 千禧的个人博客"
    desc_clean = re.sub(r"\s+", " ", (description or title or "")).strip()[:200]
    canonical_url = f"{SITE_ORIGIN}{canonical_path}"
    og_image = image_url or f"{SITE_ORIGIN}/logo.png"
    if og_image.startswith("/"):
        og_image = f"{SITE_ORIGIN}{og_image}"

    esc_title = html_mod.escape(page_title, quote=True)
    esc_desc = html_mod.escape(desc_clean, quote=True)
    esc_url = html_mod.escape(canonical_url, quote=True)
    esc_img = html_mod.escape(og_image, quote=True)

    html_out = re.sub(r"<title>[\s\S]*?</title>", f"<title>{esc_title}</title>", template, count=1)
    html_out = re.sub(
        r'<meta\s+name="description"\s+content="[^"]*"\s*/?>',
        f'<meta name="description" content="{esc_desc}" />',
        html_out,
        count=1,
    )
    html_out = re.sub(
        r'<meta\s+property="og:title"\s+content="[^"]*"\s*/?>',
        f'<meta property="og:title" content="{esc_title}" />',
        html_out,
        count=1,
    )
    html_out = re.sub(
        r'<meta\s+property="og:description"\s+content="[^"]*"\s*/?>',
        f'<meta property="og:description" content="{esc_desc}" />',
        html_out,
        count=1,
    )
    html_out = re.sub(
        r'<meta\s+property="og:type"\s+content="[^"]*"\s*/?>',
        '<meta property="og:type" content="article" />',
        html_out,
        count=1,
    )
    html_out = re.sub(
        r'<meta\s+property="og:url"\s+content="[^"]*"\s*/?>',
        f'<meta property="og:url" content="{esc_url}" />',
        html_out,
        count=1,
    )
    html_out = re.sub(
        r'<meta\s+property="og:image"\s+content="[^"]*"\s*/?>',
        f'<meta property="og:image" content="{esc_img}" />',
        html_out,
        count=1,
    )

    ld_payload: Dict[str, Any] = {
        "@context": "https://schema.org",
        "@type": "Article",
        "headline": title,
        "description": desc_clean,
        "url": canonical_url,
        "image": og_image,
        "author": {"@type": "Person", "name": author_name},
    }
    if published_iso:
        ld_payload["datePublished"] = published_iso
    if updated_iso:
        ld_payload["dateModified"] = updated_iso
    if category:
        ld_payload["articleSection"] = category
    clean_tags = _dedup_preserve_order(tags or [])
    if clean_tags:
        ld_payload["keywords"] = clean_tags

    keywords_meta = (
        f'  <meta name="keywords" content="{html_mod.escape(", ".join(clean_tags), quote=True)}" />\n'
        if clean_tags
        else ""
    )
    head_extra = (
        f'  <link rel="canonical" href="{esc_url}" />\n'
        f"{keywords_meta}"
        f'  <script type="application/ld+json">{_safe_json_ld(ld_payload)}</script>\n'
        f"</head>"
    )
    html_out = html_out.replace("</head>", head_extra, 1)

    seo_article = (
        '<div id="root">'
        '<article id="seo-prerendered-content" class="max-w-4xl mx-auto px-4 py-8 prose">'
        f"<h1>{html_mod.escape(title)}</h1>"
        + (f"<p>{esc_desc}</p>" if desc_clean else "")
        + rendered_html
        + "</article>"
        "</div>"
    )
    html_out = html_out.replace('<div id="root"></div>', seo_article, 1)
    return html_out.encode("utf-8")


# ---------------------------------------------------------------------------
# Database Helpers & Materializers
# ---------------------------------------------------------------------------


def _register_all_orm_models() -> None:
    """Explicitly import all ORM models so standalone CLI runs never hit unmapped relationships."""
    from ..models import (  # noqa: F401
        admin,
        agent,
        article,
        bookmark,
        chat,
        chat_attachment,
        comment,
        email_code,
        forum,
        hot_topic,
        hotspot_bulk,
        image,
        notification,
        prompt,
        reaction,
        settings as _settings_model,
        stats,
        subscriber,
        user,
    )


async def _load_hotspot_source_counts(
    db: AsyncSession,
    topic_ids: Iterable[int],
) -> Dict[int, int]:
    """Aggregate real row counts in `hot_topic_sources` via batched `GROUP BY topic_id`."""
    from sqlalchemy import func, select
    from ..models.hot_topic import HotTopicSource

    clean_ids = list(dict.fromkeys(int(tid) for tid in topic_ids if tid is not None))
    if not clean_ids:
        return {}

    counts: Dict[int, int] = {}
    for start in range(0, len(clean_ids), 400):
        chunk = clean_ids[start : start + 400]
        rows = (
            await db.execute(
                select(HotTopicSource.topic_id, func.count(HotTopicSource.id))
                .where(HotTopicSource.topic_id.in_(chunk))
                .group_by(HotTopicSource.topic_id)
            )
        ).all()
        for tid, cnt in rows:
            counts[int(tid)] = int(cnt or 0)
    return counts


async def _load_hotspot_sources_map(
    db: AsyncSession,
    topic_ids: Iterable[int],
) -> Dict[int, List[Any]]:
    """Fetch `HotTopicSource` rows directly by `topic_id` (immune to ORM `noload` identity-map cache)."""
    from sqlalchemy import select
    from ..models.hot_topic import HotTopicSource

    clean_ids = list(dict.fromkeys(int(tid) for tid in topic_ids if tid is not None))
    if not clean_ids:
        return {}

    sources_map: Dict[int, List[Any]] = {tid: [] for tid in clean_ids}
    for start in range(0, len(clean_ids), 400):
        chunk = clean_ids[start : start + 400]
        rows = (
            await db.execute(
                select(HotTopicSource)
                .where(HotTopicSource.topic_id.in_(chunk))
                .order_by(HotTopicSource.id.asc())
            )
        ).scalars().all()
        for src in rows:
            sources_map.setdefault(int(src.topic_id), []).append(src)
    return sources_map


def _dedup_preserve_order(values: Iterable[Optional[str]]) -> List[str]:
    seen = set()
    out: List[str] = []
    for v in values or []:
        if not v:
            continue
        cleaned = str(v).strip()
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            out.append(cleaned)
    return out


def _resolve_canonical_hotspot_tags(
    topic: Any,
    extra_tags: Optional[Iterable[str]] = None,
) -> List[str]:
    """Return canonical deduplicated hotspot tags matching `/api/v1/hotspots/{id}`."""
    from ..api.v1.hotspots import _merged_topic_tags

    return _merged_topic_tags(topic, extra_tags=extra_tags)


def _resolve_hotspot_sources_meta(sources: Iterable[Any]) -> Tuple[List[str], List[str]]:
    """Return normalized `(source_domains, source_types)` matching hotspots API."""
    from ..api.v1.hotspots import _normalized_source_domains, _normalized_source_types

    src_list = list(sources or [])
    domains = _normalized_source_domains(src_list)
    types = _normalized_source_types(src_list, domains=domains)
    return domains, types


def _build_hotspot_key_points_payload(topic: Any) -> Dict[str, Any]:
    """Normalize `key_points_json` with cache metadata matching API/static contract."""
    key_points = dict(topic.key_points_json or {}) if isinstance(topic.key_points_json, dict) else {}
    if getattr(topic, "published_at", None):
        key_points.setdefault(
            "last_modified",
            topic.updated_at.isoformat() if getattr(topic, "updated_at", None) else topic.published_at.isoformat(),
        )
        key_points.setdefault("cache_max_age", 300)
    return key_points


async def _table_exists(db: AsyncSession, table_name: str) -> bool:
    from sqlalchemy import text

    try:
        res = await db.execute(
            text("SELECT name FROM sqlite_master WHERE type='table' AND name=:name"),
            {"name": table_name},
        )
        return res.scalar_one_or_none() is not None
    except Exception:
        return False


async def _upsert_hotspot_body(
    db: AsyncSession,
    topic_id: int,
    analysis_md: str,
    rendered_html: str,
    toc: List[Dict[str, Any]],
    content_hash: str,
) -> None:
    from sqlalchemy import text

    if not await _table_exists(db, "hot_topic_bodies"):
        return
    now = dt.datetime.now()
    toc_json = json.dumps(toc, ensure_ascii=False, separators=(",", ":"))
    await db.execute(
        text(
            """
            INSERT INTO hot_topic_bodies (topic_id, analysis_md, rendered_html, toc_json, content_hash, updated_at)
            VALUES (:topic_id, :analysis_md, :rendered_html, :toc_json, :content_hash, :updated_at)
            ON CONFLICT(topic_id) DO UPDATE SET
                analysis_md = excluded.analysis_md,
                rendered_html = excluded.rendered_html,
                toc_json = excluded.toc_json,
                content_hash = excluded.content_hash,
                updated_at = excluded.updated_at
            """
        ),
        {
            "topic_id": topic_id,
            "analysis_md": analysis_md,
            "rendered_html": rendered_html,
            "toc_json": toc_json,
            "content_hash": content_hash,
            "updated_at": now,
        },
    )
    await db.commit()


async def _upsert_article_body(
    db: AsyncSession,
    article_id: int,
    content_md: str,
    rendered_html: str,
    toc: List[Dict[str, Any]],
    content_hash: str,
) -> None:
    from sqlalchemy import text

    if not await _table_exists(db, "article_bodies"):
        return
    now = dt.datetime.now()
    toc_json = json.dumps(toc, ensure_ascii=False, separators=(",", ":"))
    await db.execute(
        text(
            """
            INSERT INTO article_bodies (article_id, content_md, rendered_html, toc_json, content_hash, updated_at)
            VALUES (:article_id, :content_md, :rendered_html, :toc_json, :content_hash, :updated_at)
            ON CONFLICT(article_id) DO UPDATE SET
                content_md = excluded.content_md,
                rendered_html = excluded.rendered_html,
                toc_json = excluded.toc_json,
                content_hash = excluded.content_hash,
                updated_at = excluded.updated_at
            """
        ),
        {
            "article_id": article_id,
            "content_md": content_md,
            "rendered_html": rendered_html,
            "toc_json": toc_json,
            "content_hash": content_hash,
            "updated_at": now,
        },
    )
    await db.commit()


async def _get_hotspot_neighbors(
    db: AsyncSession, topic_created_at: dt.datetime, topic_id: int
) -> Tuple[Optional[Dict[str, Any]], Optional[Dict[str, Any]]]:
    from sqlalchemy import or_, select
    from ..models.hot_topic import HotTopic

    prev_row = (
        await db.execute(
            select(HotTopic.id, HotTopic.title, HotTopic.slug)
            .where(HotTopic.status == "published")
            .where(
                or_(
                    HotTopic.created_at > topic_created_at,
                    (HotTopic.created_at == topic_created_at) & (HotTopic.id > topic_id),
                )
            )
            .order_by(HotTopic.created_at.asc(), HotTopic.id.asc())
            .limit(1)
        )
    ).first()

    next_row = (
        await db.execute(
            select(HotTopic.id, HotTopic.title, HotTopic.slug)
            .where(HotTopic.status == "published")
            .where(
                or_(
                    HotTopic.created_at < topic_created_at,
                    (HotTopic.created_at == topic_created_at) & (HotTopic.id < topic_id),
                )
            )
            .order_by(HotTopic.created_at.desc(), HotTopic.id.desc())
            .limit(1)
        )
    ).first()

    prev_obj = {"id": prev_row[0], "title": prev_row[1], "slug": prev_row[2]} if prev_row else None
    next_obj = {"id": next_row[0], "title": next_row[1], "slug": next_row[2]} if next_row else None
    return prev_obj, next_obj


async def _get_article_neighbors(
    db: AsyncSession, published_at: Optional[dt.datetime], created_at: dt.datetime, article_id: int
) -> Tuple[Optional[Dict[str, Any]], Optional[Dict[str, Any]]]:
    from sqlalchemy import func, or_, select
    from ..models.article import Article

    anchor_ts = published_at or created_at
    ts_expr = func.coalesce(Article.published_at, Article.created_at)

    prev_row = (
        await db.execute(
            select(Article.id, Article.title, Article.slug)
            .where(Article.status == "published")
            .where(
                or_(
                    ts_expr > anchor_ts,
                    (ts_expr == anchor_ts) & (Article.id > article_id),
                )
            )
            .order_by(ts_expr.asc(), Article.id.asc())
            .limit(1)
        )
    ).first()

    next_row = (
        await db.execute(
            select(Article.id, Article.title, Article.slug)
            .where(Article.status == "published")
            .where(
                or_(
                    ts_expr < anchor_ts,
                    (ts_expr == anchor_ts) & (Article.id < article_id),
                )
            )
            .order_by(ts_expr.desc(), Article.id.desc())
            .limit(1)
        )
    ).first()

    prev_obj = {"id": prev_row[0], "title": prev_row[1], "slug": prev_row[2]} if prev_row else None
    next_obj = {"id": next_row[0], "title": next_row[1], "slug": next_row[2]} if next_row else None
    return prev_obj, next_obj


def _trigger_sag2_incremental_sync(db: AsyncSession, doc_type: str, doc_id: int) -> None:
    """Fail-safe non-blocking hook to incrementally sync a published/updated/deleted item into SAG2."""
    if os.environ.get("SAG2_DISABLE_AUTO_SYNC", "").strip() == "1":
        return
    try:
        from .sag2.sag2_indexer import sync_sag2_item_background
        from .sag2.sag2_retriever import get_sag2_data_dir

        # Resolve SQLite source path from active SQLAlchemy bind if available (skip :memory:).
        source_db_path: Optional[Path] = None
        try:
            bind = db.get_bind()
            url = getattr(bind, "url", None)
            db_file = getattr(url, "database", None) if url is not None else None
            if db_file and db_file != ":memory:":
                candidate = Path(str(db_file))
                if candidate.is_file():
                    source_db_path = candidate
        except Exception:
            source_db_path = None

        sag2_dir = get_sag2_data_dir()
        # Only sync if SAG2 data dir already exists or its parent is writable (keeps read-only CI silent)
        if not sag2_dir.exists() and not (sag2_dir.parent.exists() and os.access(sag2_dir.parent, os.W_OK)):
            return

        sync_sag2_item_background(doc_type, int(doc_id), source_db_path=source_db_path)
    except Exception as exc:
        logger.debug("Incremental SAG2 sync skipped for %s:%s: %s", doc_type, doc_id, exc)


async def get_series_sibling_ids(
    db: AsyncSession,
    series_key: Optional[str],
    *,
    exclude_id: Optional[int] = None,
) -> list[int]:
    """查询同一教学专栏下全部已发布章节 ID（可选排除指定 ID）。"""
    skey = (series_key or "").strip()
    if not skey:
        return []
    from sqlalchemy import select
    from ..models.hot_topic import HotTopic

    stmt = (
        select(HotTopic.id)
        .where(HotTopic.status == "published", HotTopic.series_key == skey)
        .order_by(HotTopic.id.asc())
    )
    if exclude_id is not None:
        stmt = stmt.where(HotTopic.id != int(exclude_id))
    rows = (await db.execute(stmt)).scalars().all()
    return [int(r) for r in rows]


async def refresh_series_siblings(
    db: AsyncSession,
    series_key: Optional[str],
    *,
    exclude_id: Optional[int] = None,
    materialize_dir: Optional[Path] = None,
) -> list[int]:
    """轻量级原地刷新同一教学专栏下全部已发布章节的 `series_info`（目录、进度、上一讲/下一讲）。

    避免重跑 Markdown 渲染：若章节静态 JSON 已存在，仅替换 `series_info` 字段并原子回写 `.json` + `.gz`；
    若静态 JSON 缺失，则补做一次完整 `materialize_hotspot(..., refresh_globals=False, refresh_siblings=False)`。
    """
    skey = (series_key or "").strip()
    if not skey:
        return []

    from sqlalchemy import func, select
    from ..models.hot_topic import HotTopic
    from .hot_topic_service import build_series_info

    base_dir = materialize_dir or get_materialize_dir()
    stmt = (
        select(HotTopic)
        .where(HotTopic.status == "published", HotTopic.series_key == skey)
        .order_by(func.coalesce(HotTopic.lesson_order, 999999).asc(), HotTopic.id.asc())
    )
    siblings = (await db.execute(stmt)).scalars().all()
    refreshed_ids: list[int] = []

    for sib in siblings:
        sid = int(sib.id)
        if exclude_id is not None and sid == int(exclude_id):
            continue
        json_path = base_dir / "content" / "hotspots" / f"{sid}.json"
        if json_path.is_file():
            try:
                raw = json.loads(json_path.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    raw["series_info"] = await build_series_info(db, sib)
                    atomic_write_with_gzip(json_path, _dump_json_bytes(raw))
                    refreshed_ids.append(sid)
                    continue
            except Exception as exc:
                logger.warning("refresh_series_siblings 原地更新 hotspot#%s 失败，回退全量物化: %s", sid, exc)
        try:
            await materialize_hotspot(
                db,
                sid,
                refresh_globals=False,
                refresh_siblings=False,
                materialize_dir=base_dir,
            )
            refreshed_ids.append(sid)
        except Exception as exc:
            logger.warning("refresh_series_siblings 全量物化 hotspot#%s 失败: %s", sid, exc)

    return refreshed_ids


async def refresh_hotspot_neighbors(
    db: AsyncSession,
    topic: Any,
    *,
    materialize_dir: Optional[Path] = None,
) -> list[int]:
    """原地更新紧邻前/后热点的 `prev`/`next` 静态 JSON 指针（最多触及 2 个文件，毫秒级）。"""
    if topic is None:
        return []
    from sqlalchemy import select
    from ..models.hot_topic import HotTopic

    base_dir = materialize_dir or get_materialize_dir()
    prev_item, next_item = await _get_hotspot_neighbors(db, topic.created_at, topic.id)
    neighbor_ids = [
        int(item["id"])
        for item in (prev_item, next_item)
        if isinstance(item, dict) and item.get("id")
    ]
    if not neighbor_ids:
        return []

    rows = (
        await db.execute(
            select(HotTopic.id, HotTopic.created_at)
            .where(HotTopic.id.in_(neighbor_ids), HotTopic.status == "published")
        )
    ).all()

    refreshed: list[int] = []
    for nid, n_created_at in rows:
        nid_int = int(nid)
        json_path = base_dir / "content" / "hotspots" / f"{nid_int}.json"
        if not json_path.is_file():
            continue
        try:
            raw = json.loads(json_path.read_text(encoding="utf-8"))
            if not isinstance(raw, dict):
                continue
            n_prev, n_next = await _get_hotspot_neighbors(db, n_created_at, nid_int)
            if raw.get("prev") != n_prev or raw.get("next") != n_next:
                raw["prev"] = n_prev
                raw["next"] = n_next
                atomic_write_with_gzip(json_path, _dump_json_bytes(raw))
                refreshed.append(nid_int)
        except Exception as exc:
            logger.warning("refresh_hotspot_neighbors 更新 hotspot#%s 失败: %s", nid_int, exc)
    return refreshed


async def materialize_hotspot(
    db: AsyncSession,
    topic_id: int,
    *,
    refresh_globals: bool = True,
    refresh_siblings: bool = True,
    series_key_hint: Optional[str] = None,
    materialize_dir: Optional[Path] = None,
) -> None:
    """Pre-render a hotspot, upsert `hot_topic_bodies`, and write static `.json/.html` + `.gz`.

    When `refresh_siblings=True`, also updates `series_info` in all published sibling lessons
    sharing the same `series_key` (and `prev`/`next` on adjacent hotspots) so earlier chapters
    immediately display newly published subsequent lessons.
    """
    _register_all_orm_models()
    from sqlalchemy import func, select
    from sqlalchemy.orm import selectinload
    from ..models.comment import Comment
    from ..models.hot_topic import HotTopic

    base_dir = materialize_dir or get_materialize_dir()
    json_path = base_dir / "content" / "hotspots" / f"{topic_id}.json"
    seo_path = base_dir / "seo" / "hotspots" / f"{topic_id}.html"

    result = await db.execute(
        select(HotTopic)
        .options(selectinload(HotTopic.sources), selectinload(HotTopic.tags))
        .where(HotTopic.id == topic_id)
        .execution_options(populate_existing=True)
    )
    topic = result.scalar_one_or_none()

    if not topic:
        remove_materialized_file(json_path)
        remove_materialized_file(seo_path)
        if refresh_siblings and series_key_hint:
            await refresh_series_siblings(
                db, series_key_hint, exclude_id=topic_id, materialize_dir=base_dir
            )
        if refresh_globals:
            await materialize_global_snapshots(db, materialize_dir=base_dir)
        _trigger_sag2_incremental_sync(db, "hotspot", topic_id)
        return

    normalized_md = normalize_markdown_payload(topic.analysis_md)
    content_hash = compute_content_hash(normalized_md)
    rendered_html, toc = await asyncio.to_thread(
        render_markdown_full, normalized_md, allow_html=False
    )

    await _upsert_hotspot_body(db, topic.id, normalized_md, rendered_html, toc, content_hash)

    effective_series_key = (getattr(topic, "series_key", None) or series_key_hint or "").strip()

    if topic.status != "published":
        remove_materialized_file(json_path)
        remove_materialized_file(seo_path)
        if refresh_siblings:
            if effective_series_key:
                await refresh_series_siblings(
                    db, effective_series_key, exclude_id=topic.id, materialize_dir=base_dir
                )
            await refresh_hotspot_neighbors(db, topic, materialize_dir=base_dir)
        if refresh_globals:
            await materialize_global_snapshots(db, materialize_dir=base_dir)
        _trigger_sag2_incremental_sync(db, "hotspot", topic.id)
        return

    comment_count = (
        await db.scalar(
            select(func.count(Comment.id))
            .where(Comment.target_type == "hotspot")
            .where(Comment.status == "approved")
            .where(Comment.target_id == topic.id)
        )
        or 0
    )
    from .hot_topic_service import (
        build_series_info,
        load_topic_tag_names_map,
        resolve_related_hotspots,
    )

    prev_item, next_item = await _get_hotspot_neighbors(db, topic.created_at, topic.id)
    series_info = await build_series_info(db, topic)
    related_hotspots = await resolve_related_hotspots(db, topic)
    tag_map = await load_topic_tag_names_map(db, [topic.id])
    canonical_tags = _resolve_canonical_hotspot_tags(topic, extra_tags=tag_map.get(topic.id))

    sources_map = await _load_hotspot_sources_map(db, [topic.id])
    source_counts_map = await _load_hotspot_source_counts(db, [topic.id])
    sources = sources_map.get(topic.id) or list(topic.sources or [])
    resolved_source_count = max(
        int(getattr(topic, "source_count", 0) or 0),
        len(sources),
        source_counts_map.get(topic.id, 0),
    )
    source_domains, source_types = _resolve_hotspot_sources_meta(sources)
    key_points = _build_hotspot_key_points_payload(topic)

    payload = {
        "id": topic.id,
        "topic_date": topic.topic_date.isoformat() if topic.topic_date else None,
        "title": topic.title,
        "slug": topic.slug,
        "summary": topic.summary,
        "analysis_md": normalized_md,
        "rendered_html": rendered_html,
        "toc": toc,
        "prev": prev_item,
        "next": next_item,
        "key_points_json": key_points,
        "heat_score": float(topic.heat_score or 0),
        "status": topic.status,
        "primary_category": topic.primary_category,
        "topic_tag": topic.topic_tag,
        "series_key": getattr(topic, "series_key", None),
        "series_title": getattr(topic, "series_title", None),
        "lesson_order": getattr(topic, "lesson_order", None),
        "difficulty_level": getattr(topic, "difficulty_level", None),
        "review_score": getattr(topic, "review_score", None),
        "series_info": series_info,
        "related_hotspots": related_hotspots,
        "published_at": topic.published_at.isoformat() if topic.published_at else None,
        "article_id": topic.article_id,
        "comment_count": int(comment_count),
        "source_count": resolved_source_count,
        "source_type": source_types[0] if source_types else None,
        "source_types": source_types,
        "source_domains": source_domains,
        "tags": canonical_tags,
        "sources": [
            {
                "id": s.id,
                "source_type": s.source_type,
                "source_name": s.source_name,
                "source_domain": s.source_domain,
                "source_url": s.source_url,
                "original_title": s.original_title,
                "published_at": s.published_at.isoformat() if s.published_at else None,
                "content_snippet": s.content_snippet,
                "quality_score": float(s.quality_score or 0),
                "created_at": s.created_at.isoformat() if s.created_at else None,
            }
            for s in sources
        ],
        "created_at": topic.created_at.isoformat() if topic.created_at else None,
        "updated_at": topic.updated_at.isoformat() if topic.updated_at else None,
    }

    atomic_write_with_gzip(json_path, _dump_json_bytes(payload))

    # Extract first image URL for og:image if present
    img_match = re.search(r'<img\b[^>]*\bsrc="([^"]+)"', rendered_html)
    seo_bytes = build_seo_html(
        base_dir=base_dir,
        title=topic.title,
        description=topic.summary or topic.title,
        canonical_path=f"/hotspots/{topic.id}",
        rendered_html=rendered_html,
        published_iso=topic.published_at.isoformat() if topic.published_at else None,
        updated_iso=topic.updated_at.isoformat() if topic.updated_at else None,
        image_url=img_match.group(1) if img_match else None,
        category=topic.primary_category,
        tags=canonical_tags,
    )
    atomic_write_with_gzip(seo_path, seo_bytes)

    if refresh_siblings:
        if effective_series_key:
            await refresh_series_siblings(
                db, effective_series_key, exclude_id=topic.id, materialize_dir=base_dir
            )
        await refresh_hotspot_neighbors(db, topic, materialize_dir=base_dir)

    if refresh_globals:
        await materialize_global_snapshots(db, materialize_dir=base_dir)
    _trigger_sag2_incremental_sync(db, "hotspot", topic.id)


async def materialize_article(
    db: AsyncSession,
    article_id: int,
    *,
    refresh_globals: bool = True,
    materialize_dir: Optional[Path] = None,
) -> None:
    """Pre-render an article, upsert `article_bodies`, and write static `.json/.html` + `.gz`."""
    from sqlalchemy import select
    from sqlalchemy.orm import selectinload
    from ..models.article import Article

    base_dir = materialize_dir or get_materialize_dir()
    json_path = base_dir / "content" / "articles" / f"{article_id}.json"
    seo_path = base_dir / "seo" / "articles" / f"{article_id}.html"

    result = await db.execute(
        select(Article)
        .options(selectinload(Article.author), selectinload(Article.tags))
        .where(Article.id == article_id)
    )
    article = result.scalar_one_or_none()

    if not article:
        remove_materialized_file(json_path)
        remove_materialized_file(seo_path)
        if refresh_globals:
            await materialize_global_snapshots(db, materialize_dir=base_dir)
        _trigger_sag2_incremental_sync(db, "article", article_id)
        return

    normalized_md = normalize_markdown_payload(article.content_md)
    content_hash = compute_content_hash(normalized_md)
    rendered_html, toc = await asyncio.to_thread(
        render_markdown_full, normalized_md, allow_html=True
    )

    await _upsert_article_body(db, article.id, normalized_md, rendered_html, toc, content_hash)

    if article.status != "published":
        remove_materialized_file(json_path)
        remove_materialized_file(seo_path)
        if article.slug:
            remove_materialized_file(base_dir / "content" / "articles" / "slug" / f"{article.slug}.json")
        if refresh_globals:
            await materialize_global_snapshots(db, materialize_dir=base_dir)
        _trigger_sag2_incremental_sync(db, "article", article.id)
        return

    prev_item, next_item = await _get_article_neighbors(
        db, article.published_at, article.created_at, article.id
    )

    author = article.author
    author_dict = {
        "id": author.id,
        "username": author.username,
        "display_name": author.display_name,
        "avatar_url": author.avatar_url,
        "bio": author.bio,
        "qq": author.qq,
        "wechat": author.wechat,
        "github": author.github,
        "bilibili": author.bilibili,
        "email": None if getattr(author, "role", None) == "user" else author.email,
        "role": getattr(author, "role", None),
    }

    payload = {
        "id": article.id,
        "title": article.title,
        "slug": article.slug,
        "summary": article.summary,
        "content_md": normalized_md,
        "content_html": None,
        "toc_html": None,
        "rendered_html": rendered_html,
        "toc": toc,
        "prev": prev_item,
        "next": next_item,
        "cover_image": article.cover_image,
        "category": article.category,
        "author": author_dict,
        "tags": [
            {
                "id": t.id,
                "name": t.name,
                "slug": t.slug,
                "color": t.color,
                "created_at": t.created_at.isoformat() if t.created_at else None,
            }
            for t in (article.tags or [])
        ],
        "status": article.status,
        "review_note": None,
        "is_pinned": bool(article.is_pinned),
        "scheduled_at": article.scheduled_at.isoformat() if article.scheduled_at else None,
        "published_at": article.published_at.isoformat() if article.published_at else None,
        "read_time_minutes": article.read_time_minutes,
        "view_count": int(article.view_count or 0),
        "like_count": int(article.like_count or 0),
        "comment_count": int(article.comment_count or 0),
        "ai_intro": article.ai_intro if article.ai_intro_adopted else None,
        "ai_intro_adopted": bool(article.ai_intro_adopted),
        "created_at": article.created_at.isoformat() if article.created_at else None,
        "updated_at": article.updated_at.isoformat() if article.updated_at else None,
    }

    raw_bytes = _dump_json_bytes(payload)
    atomic_write_with_gzip(json_path, raw_bytes)
    if article.slug:
        atomic_write_with_gzip(
            base_dir / "content" / "articles" / "slug" / f"{article.slug}.json", raw_bytes
        )

    seo_bytes = build_seo_html(
        base_dir=base_dir,
        title=article.title,
        description=article.summary or article.title,
        canonical_path=f"/articles/{article.id}",
        rendered_html=rendered_html,
        published_iso=article.published_at.isoformat() if article.published_at else None,
        updated_iso=article.updated_at.isoformat() if article.updated_at else None,
        author_name=author.display_name or author.username or "千禧",
        image_url=article.cover_image,
        category=article.category,
        tags=[t.name for t in (article.tags or [])],
    )
    atomic_write_with_gzip(seo_path, seo_bytes)

    if refresh_globals:
        await materialize_global_snapshots(db, materialize_dir=base_dir)
    _trigger_sag2_incremental_sync(db, "article", article.id)


async def materialize_global_snapshots(
    db: AsyncSession,
    *,
    materialize_dir: Optional[Path] = None,
) -> None:
    """Materialize `/data/home-bootstrap.json` and `/data/hotspots-meta.json` (+ `.gz`)."""
    _register_all_orm_models()
    from sqlalchemy import desc, func, select
    from sqlalchemy.orm import selectinload
    from ..core.config import settings
    from ..models.admin import Admin
    from ..models.article import Article, ArticleTag, Tag
    from ..models.comment import Comment
    from ..models.hot_topic import HotTopic, HotTopicSource
    from ..models.settings import SiteSetting
    from ..models.user import User

    base_dir = materialize_dir or get_materialize_dir()

    # 1. Public site settings
    settings_rows = (await db.execute(select(SiteSetting))).scalars().all()
    settings_dict = {s.key: s.value for s in settings_rows}

    super_user = (
        await db.execute(
            select(User)
            .where(User.role == "super_admin", User.status == "active")
            .order_by(User.id)
        )
    ).scalars().first()
    legacy_admin = (
        await db.execute(select(Admin).where(Admin.role == "super_admin").order_by(Admin.id))
    ).scalars().first()
    owner = super_user or legacy_admin

    def _as_bool(raw: Optional[str], default: bool = True) -> bool:
        if raw is None:
            return default
        return str(raw).strip().lower() not in ("false", "0", "no", "off")

    def _pick_contact(setting_key: str, owner_attr: Optional[str] = None) -> Optional[str]:
        s_val = (settings_dict.get(setting_key) or "").strip()
        if s_val:
            return s_val
        if owner is not None and owner_attr:
            o_val = (getattr(owner, owner_attr, None) or "").strip()
            if o_val:
                return o_val
        return None

    public_settings = {
        "site_title": settings_dict.get("site_title") or "DevLog",
        "site_description": settings_dict.get("site_description") or "",
        "admin_avatar": (owner.avatar_url if owner and owner.avatar_url else settings_dict.get("admin_avatar", "")) or "",
        "admin_bio": (owner.bio if owner and owner.bio else settings_dict.get("admin_bio", "")) or "",
        "contact": {
            "email": _pick_contact("contact_email", "email"),
            "wechat": _pick_contact("contact_wechat", "wechat"),
            "github": _pick_contact("contact_github", "github"),
            "qq": _pick_contact("contact_qq", "qq"),
            "bilibili": _pick_contact("contact_bilibili", "bilibili"),
            "douyin": _pick_contact("contact_douyin"),
        },
        "registration_enabled": _as_bool(settings_dict.get("user_registration_enabled"), True),
        "email_verification_required": _as_bool(settings_dict.get("email_verification_required"), True),
    }

    # 2. Top 5 published articles
    top_articles = (
        await db.execute(
            select(Article)
            .options(selectinload(Article.author), selectinload(Article.tags))
            .where(Article.status == "published")
            .order_by(desc(Article.is_pinned), desc(Article.published_at), desc(Article.created_at), desc(Article.id))
            .limit(5)
        )
    ).scalars().all()

    articles_list = [
        {
            "id": a.id,
            "title": a.title,
            "slug": a.slug,
            "summary": a.summary,
            "cover_image": a.cover_image,
            "category": a.category,
            "author": {
                "id": a.author.id,
                "username": a.author.username,
                "display_name": a.author.display_name,
                "avatar_url": a.author.avatar_url,
                "bio": a.author.bio,
                "qq": a.author.qq,
                "wechat": a.author.wechat,
                "github": a.author.github,
                "bilibili": a.author.bilibili,
                "email": None if getattr(a.author, "role", None) == "user" else a.author.email,
                "role": getattr(a.author, "role", None),
            },
            "tags": [
                {
                    "id": t.id,
                    "name": t.name,
                    "slug": t.slug,
                    "color": t.color,
                    "created_at": t.created_at.isoformat() if t.created_at else None,
                }
                for t in (a.tags or [])
            ],
            "status": a.status,
            "review_note": None,
            "is_pinned": bool(a.is_pinned),
            "published_at": a.published_at.isoformat() if a.published_at else None,
            "read_time_minutes": a.read_time_minutes,
            "view_count": int(a.view_count or 0),
            "like_count": int(a.like_count or 0),
            "comment_count": int(a.comment_count or 0),
            "created_at": a.created_at.isoformat() if a.created_at else None,
        }
        for a in top_articles
    ]

    # 3. Top 8 latest published hotspots
    top_hotspots = (
        await db.execute(
            select(HotTopic)
            .options(selectinload(HotTopic.sources), selectinload(HotTopic.tags))
            .where(HotTopic.status == "published")
            .order_by(HotTopic.created_at.desc(), HotTopic.id.desc())
            .limit(8)
            .execution_options(populate_existing=True)
        )
    ).scalars().all()

    from .hot_topic_service import load_topic_tag_names_map

    hs_ids = [h.id for h in top_hotspots]
    hs_comments: Dict[int, int] = {}
    hs_tag_map: Dict[int, List[str]] = {}
    hs_sources_map: Dict[int, List[Any]] = {}
    hs_source_counts: Dict[int, int] = {}
    if hs_ids:
        c_rows = (
            await db.execute(
                select(Comment.target_id, func.count(Comment.id))
                .where(Comment.target_type == "hotspot")
                .where(Comment.status == "approved")
                .where(Comment.target_id.in_(hs_ids))
                .group_by(Comment.target_id)
            )
        ).all()
        hs_comments = {int(tid): int(cnt) for tid, cnt in c_rows}
        hs_tag_map = await load_topic_tag_names_map(db, hs_ids)
        hs_sources_map = await _load_hotspot_sources_map(db, hs_ids)
        hs_source_counts = await _load_hotspot_source_counts(db, hs_ids)

    hotspots_list = []
    for h in top_hotspots:
        sources = hs_sources_map.get(h.id) or list(h.sources or [])
        actual_source_count = hs_source_counts.get(h.id, 0)
        resolved_source_count = max(
            int(getattr(h, "source_count", 0) or 0),
            len(sources),
            actual_source_count,
        )
        source_domains, source_types = _resolve_hotspot_sources_meta(sources)
        hotspots_list.append({
            "id": h.id,
            "topic_date": h.topic_date.isoformat() if h.topic_date else None,
            "title": h.title,
            "slug": h.slug,
            "summary": h.summary,
            "heat_score": float(h.heat_score or 0),
            "status": h.status,
            "primary_category": h.primary_category,
            "topic_tag": h.topic_tag,
            "series_key": getattr(h, "series_key", None),
            "series_title": getattr(h, "series_title", None),
            "lesson_order": getattr(h, "lesson_order", None),
            "difficulty_level": getattr(h, "difficulty_level", None),
            "review_score": getattr(h, "review_score", None),
            "published_at": h.published_at.isoformat() if h.published_at else None,
            "article_id": h.article_id,
            "comment_count": hs_comments.get(h.id, 0),
            "source_count": resolved_source_count,
            "tags": _resolve_canonical_hotspot_tags(h, extra_tags=hs_tag_map.get(h.id)),
            "source_type": source_types[0] if source_types else None,
            "source_types": source_types,
            "source_domains": source_domains,
            "created_at": h.created_at.isoformat() if h.created_at else None,
        })

    # 4. Top 8 tags from published articles
    tag_rows = (
        await db.execute(
            select(Tag, func.count(Article.id).label("cnt"))
            .join(ArticleTag, ArticleTag.tag_id == Tag.id)
            .join(Article, Article.id == ArticleTag.article_id)
            .where(Article.status == "published")
            .group_by(Tag.id)
            .order_by(desc("cnt"), Tag.name.asc())
            .limit(8)
        )
    ).all()
    tags_list = [
        {
            "id": t.id,
            "name": t.name,
            "slug": t.slug,
            "color": t.color,
            "created_at": t.created_at.isoformat() if t.created_at else None,
        }
        for t, _ in tag_rows
    ]

    bootstrap_payload = {
        "settings": public_settings,
        "articles": articles_list,
        "hotspots": hotspots_list,
        "tags": tags_list,
    }
    atomic_write_with_gzip(base_dir / "data" / "home-bootstrap.json", _dump_json_bytes(bootstrap_payload))

    # 5. Hotspots Meta snapshot (matches GET /api/v1/hotspots/meta?tag_limit=50&domain_limit=50)
    pub_filter = [HotTopic.status == "published"]
    total_published = int(
        await db.scalar(select(func.count(HotTopic.id)).where(*pub_filter)) or 0
    )
    featured_ids = [
        row[0]
        for row in (
            await db.execute(
                select(HotTopic.id)
                .where(*pub_filter)
                .order_by(
                    HotTopic.heat_score.desc(),
                    HotTopic.published_at.desc(),
                    HotTopic.topic_date.desc(),
                    HotTopic.id.desc(),
                )
                .limit(3)
            )
        ).all()
    ]
    category_counts = [
        {"name": name, "count": int(cnt)}
        for name, cnt in (
            await db.execute(
                select(HotTopic.primary_category, func.count(HotTopic.id))
                .where(*pub_filter, HotTopic.primary_category.isnot(None))
                .group_by(HotTopic.primary_category)
                .order_by(func.count(HotTopic.id).desc(), HotTopic.primary_category.asc())
            )
        ).all()
        if name
    ]
    topic_tag_counts = [
        {"name": name, "count": int(cnt)}
        for name, cnt in (
            await db.execute(
                select(HotTopic.topic_tag, func.count(HotTopic.id))
                .where(*pub_filter, HotTopic.topic_tag.isnot(None))
                .group_by(HotTopic.topic_tag)
                .order_by(func.count(HotTopic.id).desc(), HotTopic.topic_tag.asc())
            )
        ).all()
        if name
    ]
    tag_counts = [
        {"name": name, "count": int(cnt)}
        for name, cnt in (
            await db.execute(
                select(Tag.name, func.count(func.distinct(HotTopic.id)))
                .select_from(HotTopic)
                .join(HotTopic.tags)
                .where(*pub_filter)
                .group_by(Tag.name)
                .order_by(func.count(func.distinct(HotTopic.id)).desc(), Tag.name.asc())
                .limit(50)
            )
        ).all()
        if name
    ]
    source_type_counts = [
        {"name": name, "count": int(cnt)}
        for name, cnt in (
            await db.execute(
                select(HotTopicSource.source_type, func.count(func.distinct(HotTopic.id)))
                .select_from(HotTopic)
                .join(HotTopic.sources)
                .where(*pub_filter, HotTopicSource.source_type != "manual")
                .group_by(HotTopicSource.source_type)
                .order_by(
                    func.count(func.distinct(HotTopic.id)).desc(),
                    HotTopicSource.source_type.asc(),
                )
            )
        ).all()
        if name
    ]
    source_domain_counts = [
        {"name": name, "count": int(cnt)}
        for name, cnt in (
            await db.execute(
                select(HotTopicSource.source_domain, func.count(func.distinct(HotTopic.id)))
                .select_from(HotTopic)
                .join(HotTopic.sources)
                .where(*pub_filter, HotTopicSource.source_domain.isnot(None))
                .group_by(HotTopicSource.source_domain)
                .order_by(
                    func.count(func.distinct(HotTopic.id)).desc(),
                    HotTopicSource.source_domain.asc(),
                )
                .limit(50)
            )
        ).all()
        if name
    ]
    month_expr = (
        func.strftime("%Y-%m", HotTopic.topic_date)
        if settings.DB_TYPE == "sqlite"
        else func.date_format(HotTopic.topic_date, "%Y-%m")
    )
    archive_month_counts = [
        {"month": month, "count": int(cnt)}
        for month, cnt in (
            await db.execute(
                select(month_expr, func.count(HotTopic.id))
                .where(*pub_filter)
                .group_by(month_expr)
                .order_by(month_expr.desc())
            )
        ).all()
        if month
    ]

    meta_payload = {
        "total_published": total_published,
        "featured_ids": featured_ids,
        "category_counts": category_counts,
        "topic_tag_counts": topic_tag_counts,
        "tag_counts": tag_counts,
        "source_type_counts": source_type_counts,
        "source_domain_counts": source_domain_counts,
        "archive_month_counts": archive_month_counts,
    }
    atomic_write_with_gzip(base_dir / "data" / "hotspots-meta.json", _dump_json_bytes(meta_payload))


# ---------------------------------------------------------------------------
# Ultra-fast Pure-Metadata Static JSON Refresher (Zero Node/Markdown Re-render)
# ---------------------------------------------------------------------------


async def refresh_static_hotspot_metadata(
    db: AsyncSession,
    *,
    topic_ids: Optional[Iterable[int]] = None,
    materialize_dir: Optional[Path] = None,
    refresh_seo_html: bool = False,
    refresh_globals: bool = True,
    create_if_missing_from_bodies: bool = True,
    force_write: bool = False,
) -> Dict[str, Any]:
    """超高速纯元数据静态 JSON 刷新器（零 Node/Markdown 渲染，1,260 篇数秒完成）。

    直接保留已有静态 JSON（或 `hot_topic_bodies`）中的 `rendered_html` 与 `toc`，
    全量同步规范 `tags`（直查 `hot_topic_tags` + `_merged_topic_tags`）、
    `key_points_json`、多维语义 `related_hotspots`（Wave 3 语义推荐）、
    `series_info` 与核心标量元数据，并原子更新 `.json` + `.gz`。
    """
    _register_all_orm_models()
    from sqlalchemy import func, select
    from sqlalchemy.orm import load_only, noload
    from ..models.comment import Comment
    from ..models.hot_topic import HotTopic, HotTopicBody, HotTopicSource
    from .hot_topic_service import (
        build_series_info,
        load_topic_tag_names_map,
        resolve_related_hotspots,
    )

    t0 = time.perf_counter()
    base_dir = materialize_dir or get_materialize_dir()
    hotspots_dir = base_dir / "content" / "hotspots"
    seo_dir = base_dir / "seo" / "hotspots"

    target_ids: Optional[List[int]] = None
    if topic_ids is not None:
        target_ids = list(dict.fromkeys(int(i) for i in topic_ids if i is not None and int(i) > 0))
        if not target_ids:
            return {
                "total_checked": 0,
                "updated": 0,
                "created_from_bodies": 0,
                "unchanged": 0,
                "skipped_missing": 0,
                "seo_refreshed": 0,
                "errors": 0,
                "elapsed_ms": 0.0,
            }

    # 显式列投影：严禁拉取大字段 analysis_md，避免全表 IO 放大
    stmt = (
        select(HotTopic)
        .options(
            load_only(
                HotTopic.id,
                HotTopic.topic_date,
                HotTopic.title,
                HotTopic.slug,
                HotTopic.summary,
                HotTopic.key_points_json,
                HotTopic.heat_score,
                HotTopic.status,
                HotTopic.primary_category,
                HotTopic.topic_tag,
                HotTopic.series_key,
                HotTopic.series_title,
                HotTopic.lesson_order,
                HotTopic.difficulty_level,
                HotTopic.review_score,
                HotTopic.related_ids_json,
                HotTopic.published_at,
                HotTopic.article_id,
                HotTopic.created_at,
                HotTopic.updated_at,
            ),
            noload(HotTopic.tags),
            noload(HotTopic.sources),
            noload(HotTopic.article),
            noload(HotTopic.creator),
        )
        .where(HotTopic.status == "published")
        .order_by(HotTopic.id.asc())
    )
    if target_ids is not None:
        stmt = stmt.where(HotTopic.id.in_(target_ids))

    topics = list((await db.execute(stmt)).scalars().all())
    if not topics:
        if refresh_globals:
            await materialize_global_snapshots(db, materialize_dir=base_dir)
        return {
            "total_checked": 0,
            "updated": 0,
            "created_from_bodies": 0,
            "unchanged": 0,
            "skipped_missing": 0,
            "seo_refreshed": 0,
            "errors": 0,
            "elapsed_ms": round((time.perf_counter() - t0) * 1000.0, 1),
        }

    all_ids = [int(t.id) for t in topics]
    tag_map: Dict[int, List[str]] = {}
    comment_counts: Dict[int, int] = {}
    source_counts: Dict[int, int] = await _load_hotspot_source_counts(db, all_ids)

    # 分批（400/批）查标签与评论数，兼容 SQLite 变量上限
    for start in range(0, len(all_ids), 400):
        chunk = all_ids[start : start + 400]
        tag_map.update(await load_topic_tag_names_map(db, chunk))
        c_rows = (
            await db.execute(
                select(Comment.target_id, func.count(Comment.id))
                .where(Comment.target_type == "hotspot")
                .where(Comment.status == "approved")
                .where(Comment.target_id.in_(chunk))
                .group_by(Comment.target_id)
            )
        ).all()
        for tid, cnt in c_rows:
            comment_counts[int(tid)] = int(cnt or 0)

    # 识别缺失静态 JSON 的条目，按需批量查 hot_topic_bodies 与 sources（绝不跑 Node 渲染）
    missing_ids = [
        tid for tid in all_ids if not (hotspots_dir / f"{tid}.json").is_file()
    ]
    bodies_map: Dict[int, HotTopicBody] = {}
    sources_map: Dict[int, List[HotTopicSource]] = {}
    if missing_ids and create_if_missing_from_bodies and await _table_exists(db, "hot_topic_bodies"):
        for start in range(0, len(missing_ids), 400):
            chunk = missing_ids[start : start + 400]
            b_rows = (
                await db.execute(
                    select(HotTopicBody).where(HotTopicBody.topic_id.in_(chunk))
                )
            ).scalars().all()
            for body in b_rows:
                if body.rendered_html and body.rendered_html.strip():
                    bodies_map[int(body.topic_id)] = body
            s_rows = (
                await db.execute(
                    select(HotTopicSource).where(HotTopicSource.topic_id.in_(chunk))
                )
            ).scalars().all()
            for src in s_rows:
                sources_map.setdefault(int(src.topic_id), []).append(src)

    updated_count = 0
    created_count = 0
    unchanged_count = 0
    skipped_missing = 0
    seo_refreshed = 0
    error_count = 0

    for topic in topics:
        tid = int(topic.id)
        json_path = hotspots_dir / f"{tid}.json"
        gz_path = json_path.with_name(json_path.name + ".gz")
        is_new_file = False
        existing_bytes: Optional[bytes] = None
        payload: Optional[Dict[str, Any]] = None

        try:
            if json_path.is_file():
                existing_bytes = json_path.read_bytes()
                parsed = json.loads(existing_bytes.decode("utf-8"))
                if isinstance(parsed, dict):
                    payload = parsed
            elif tid in bodies_map:
                body = bodies_map[tid]
                is_new_file = True
                prev_item, next_item = await _get_hotspot_neighbors(db, topic.created_at, tid)
                src_list = sources_map.get(tid, [])
                src_domains, src_types = _resolve_hotspot_sources_meta(src_list)
                toc_val: List[Dict[str, Any]] = []
                if body.toc_json:
                    try:
                        parsed_toc = json.loads(body.toc_json)
                        if isinstance(parsed_toc, list):
                            toc_val = parsed_toc
                    except Exception:
                        toc_val = []
                payload = {
                    "id": tid,
                    "analysis_md": body.analysis_md or "",
                    "rendered_html": body.rendered_html,
                    "toc": toc_val,
                    "prev": prev_item,
                    "next": next_item,
                    "source_count": len(src_list),
                    "source_type": src_types[0] if src_types else None,
                    "source_types": src_types,
                    "source_domains": src_domains,
                    "sources": [
                        {
                            "id": s.id,
                            "source_type": s.source_type,
                            "source_name": s.source_name,
                            "source_domain": s.source_domain,
                            "source_url": s.source_url,
                            "original_title": s.original_title,
                            "published_at": s.published_at.isoformat() if s.published_at else None,
                            "content_snippet": s.content_snippet,
                            "quality_score": float(s.quality_score or 0),
                            "created_at": s.created_at.isoformat() if s.created_at else None,
                        }
                        for s in src_list
                    ],
                }

            if payload is None:
                skipped_missing += 1
                continue

            canonical_tags = _resolve_canonical_hotspot_tags(topic, extra_tags=tag_map.get(tid))
            key_points = _build_hotspot_key_points_payload(topic)
            related_hotspots = await resolve_related_hotspots(db, topic)
            series_info = await build_series_info(db, topic) if getattr(topic, "series_key", None) else None
            existing_sources = payload.get("sources") if isinstance(payload.get("sources"), list) else []
            resolved_source_count = max(
                int(getattr(topic, "source_count", 0) or 0),
                int(payload.get("source_count") or 0),
                len(existing_sources),
                source_counts.get(tid, 0),
            )

            payload.update({
                "id": tid,
                "topic_date": topic.topic_date.isoformat() if topic.topic_date else payload.get("topic_date"),
                "title": topic.title,
                "slug": topic.slug,
                "summary": topic.summary,
                "key_points_json": key_points,
                "heat_score": float(topic.heat_score or 0),
                "status": topic.status,
                "primary_category": topic.primary_category,
                "topic_tag": topic.topic_tag,
                "series_key": getattr(topic, "series_key", None),
                "series_title": getattr(topic, "series_title", None),
                "lesson_order": getattr(topic, "lesson_order", None),
                "difficulty_level": getattr(topic, "difficulty_level", None),
                "review_score": getattr(topic, "review_score", None),
                "series_info": series_info,
                "related_hotspots": related_hotspots,
                "published_at": topic.published_at.isoformat() if topic.published_at else None,
                "article_id": topic.article_id,
                "comment_count": int(comment_counts.get(tid, 0)),
                "source_count": resolved_source_count,
                "tags": canonical_tags,
                "created_at": topic.created_at.isoformat() if topic.created_at else payload.get("created_at"),
                "updated_at": topic.updated_at.isoformat() if topic.updated_at else payload.get("updated_at"),
            })

            new_bytes = _dump_json_bytes(payload)
            if force_write or is_new_file or existing_bytes != new_bytes or not gz_path.is_file():
                atomic_write_with_gzip(json_path, new_bytes)
                if is_new_file:
                    created_count += 1
                else:
                    updated_count += 1
            else:
                unchanged_count += 1

            if refresh_seo_html and payload.get("rendered_html"):
                rendered_html = str(payload["rendered_html"])
                img_match = re.search(r'<img\b[^>]*\bsrc="([^"]+)"', rendered_html)
                seo_bytes = build_seo_html(
                    base_dir=base_dir,
                    title=topic.title,
                    description=topic.summary or topic.title,
                    canonical_path=f"/hotspots/{tid}",
                    rendered_html=rendered_html,
                    published_iso=topic.published_at.isoformat() if topic.published_at else None,
                    updated_iso=topic.updated_at.isoformat() if topic.updated_at else None,
                    image_url=img_match.group(1) if img_match else None,
                    category=topic.primary_category,
                    tags=canonical_tags,
                )
                atomic_write_with_gzip(seo_dir / f"{tid}.html", seo_bytes)
                seo_refreshed += 1
        except Exception as exc:
            error_count += 1
            logger.warning("refresh_static_hotspot_metadata failed for hotspot#%s: %s", tid, exc)

    if refresh_globals:
        await materialize_global_snapshots(db, materialize_dir=base_dir)

    return {
        "total_checked": len(topics),
        "updated": updated_count,
        "created_from_bodies": created_count,
        "unchanged": unchanged_count,
        "skipped_missing": skipped_missing,
        "seo_refreshed": seo_refreshed,
        "globals_refreshed": bool(refresh_globals),
        "errors": error_count,
        "elapsed_ms": round((time.perf_counter() - t0) * 1000.0, 1),
    }


def _cli_main(argv: Optional[List[str]] = None) -> int:
    """CLI 入口：支持在线秒级刷新 Scheme A 静态缓存元数据（无需重跑 Node 渲染）。"""
    import argparse

    parser = argparse.ArgumentParser(
        description="Scheme A Prerender & Fast Static Metadata Refresher"
    )
    parser.add_argument(
        "--refresh-hotspot-metadata",
        action="store_true",
        help="高速刷新所有已发布热点静态 JSON 的 tags / key_points_json / related_hotspots（零 Node 渲染）",
    )
    parser.add_argument(
        "--materialize-dir",
        type=str,
        default="",
        help="静态缓存根目录（默认读取 MATERIALIZE_DIR 或 /data/static-cache）",
    )
    parser.add_argument(
        "--topic-ids",
        type=str,
        default="",
        help="可选逗号分隔热点 ID（如 1370,1357），留空则刷新全部已发布热点",
    )
    parser.add_argument(
        "--refresh-seo-html",
        action="store_true",
        help="同时基于已有 rendered_html 刷新静态 SEO HTML 壳（不跑 Node）",
    )
    parser.add_argument(
        "--no-globals",
        action="store_true",
        help="跳过刷新 home-bootstrap.json 与 hotspots-meta.json 全局快照",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="即使字节未变化也强制重写 .json 与 .gz",
    )
    args = parser.parse_args(argv)

    if not args.refresh_hotspot_metadata:
        parser.print_help()
        return 0

    parsed_ids: Optional[List[int]] = None
    if args.topic_ids.strip():
        parsed_ids = [
            int(part.strip())
            for part in args.topic_ids.split(",")
            if part.strip().isdigit()
        ]

    mat_dir = Path(args.materialize_dir.strip()) if args.materialize_dir.strip() else None

    async def _run() -> Dict[str, Any]:
        _register_all_orm_models()
        from ..core.database import async_session_maker

        async with async_session_maker() as session:
            return await refresh_static_hotspot_metadata(
                session,
                topic_ids=parsed_ids,
                materialize_dir=mat_dir,
                refresh_seo_html=args.refresh_seo_html,
                refresh_globals=not args.no_globals,
                force_write=args.force,
            )

    summary = asyncio.run(_run())
    print(json.dumps(summary, ensure_ascii=False))
    return 0 if summary.get("errors", 0) == 0 else 1


if __name__ == "__main__":
    raise SystemExit(_cli_main())
