"""Agentic-SAG2 Zero-Vector Multi-Hop Retrieval Engine (Read-Only).

1:1 engineering implementation of:
  SAG2: Embedding-Free Multi-Hop Retrieval with BM25 and Decision Models
  (arXiv:2610.22588v2 — Algorithm 1, Eq. 2-4, and Appendix G Output-Rank Protocol)

Design constraints:
- 100% self-contained: stdlib + jieba + httpx/urllib ONLY (zero SQLAlchemy / FastAPI / app imports),
  so `sandbox/Dockerfile` can copy and import this module directly inside the lightweight
  read-only sandbox container.
- STRICT READ-ONLY DB ACCESS: every SQLite connection opens `sag2_corpus.db` via
  `sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)` and immediately executes
  `PRAGMA query_only = ON`.
- HARD-LOCKED Jev decision model: `JEV_MODEL = "jev-1.13-free"` is a module constant and
  can NEVER be overridden by callers or environment variables when using `JEV_API_KEY`.
- All returned internal URLs use canonical BrowserRouter paths (`/hotspots/{id}`,
  `/articles/{slug_or_id}`, `/prompts/{id}`, `/forum/threads/{id}`).
"""

from __future__ import annotations

import asyncio
import heapq
import json
import logging
import math
import os
import re
import sqlite3
import threading
import time
import unicodedata
import urllib.error
import urllib.request
from collections import Counter
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Optional, Sequence, Tuple

try:
    import httpx  # type: ignore
except ImportError:  # pragma: no cover
    httpx = None  # type: ignore

try:
    import jieba  # type: ignore

    jieba.setLogLevel(logging.WARNING)
except ImportError:  # pragma: no cover
    jieba = None  # type: ignore

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Hard-Locked Decision Scorer Constants & Configuration
# ---------------------------------------------------------------------------

JEV_API_URL = "https://opencode.ai/inference/systemone/v1/systemone"
# HARD-LOCKED: NEVER allow callers or env vars to override the model for JEV_API_KEY.
JEV_MODEL = "jev-1.13-free"

DEFAULT_SAG2_DATA_DIR = "/data/sag2"
CORPUS_DB_FILENAME = "sag2_corpus.db"
ANALYTICS_SNAPSHOT_FILENAME = "analytics_snapshot.json"

DEFAULT_LLM_BASE = "http://magpie:3425/v1"
DEFAULT_LLM_MODEL = "group/blog-main"

# Default SAG2 Algorithm 1 parameters tuned for ~8,500 passages
DEFAULT_B = 36
DEFAULT_K = 6
DEFAULT_L = 12
DEFAULT_F = 5
DEFAULT_H = 1
DEFAULT_TOP_K = 12

# BM25 FTS5 column weights: (title_tok, heading_tok, body_tok)
FTS_BM25_WEIGHTS = (2.0, 2.0, 1.0)

# Deterministic document-type priority for equal-score tie-breaking (lower = higher priority)
_DOC_TYPE_PRIORITY: Dict[str, int] = {
    "article": 0,
    "hotspot": 1,
    "prompt": 2,
    "forum": 3,
}

# ---------------------------------------------------------------------------
# Stopwords & Modified Jieba + Tech-Phrase Preserver Tokenizer
# ---------------------------------------------------------------------------

EN_STOPWORDS = frozenset({
    "a", "an", "and", "are", "as", "at", "be", "been", "being", "but", "by",
    "can", "could", "did", "do", "does", "doing", "done", "each", "etc",
    "few", "for", "from", "further", "had", "has", "have", "having", "he",
    "her", "here", "hers", "herself", "him", "himself", "his", "how", "i",
    "if", "in", "into", "is", "it", "its", "itself", "just", "may", "me",
    "might", "more", "most", "must", "my", "myself", "no", "nor", "not",
    "now", "of", "off", "on", "once", "only", "or", "other", "our", "ours",
    "ourselves", "out", "over", "own", "same", "she", "should", "so", "some",
    "such", "than", "that", "the", "their", "theirs", "them", "themselves",
    "then", "there", "these", "they", "this", "those", "through", "to", "too",
    "under", "until", "up", "very", "was", "we", "were", "what", "when",
    "where", "which", "while", "who", "whom", "why", "will", "with", "would",
    "you", "your", "yours", "yourself", "yourselves", "also", "about", "after",
    "all", "any", "because", "before", "between", "both", "during", "even",
    "get", "got", "make", "many", "much", "need", "new", "one", "two", "use",
    "used", "using", "via", "well", "without", "within", "still", "since",
    "however", "therefore", "thus", "hence", "http", "https", "www", "com",
    "org", "net", "html", "true", "false", "null", "none",
})

ZH_STOPWORDS = frozenset({
    "的", "了", "在", "是", "我", "有", "和", "就", "不", "人", "都", "一",
    "一个", "上", "也", "很", "到", "说", "要", "去", "你", "会", "着", "没有",
    "看", "好", "自己", "这", "那", "中", "为", "来", "以", "与", "及", "或",
    "对", "把", "被", "将", "从", "而", "但", "但是", "然而", "如果", "因为",
    "所以", "虽然", "而且", "并且", "或者", "以及", "还是", "不仅", "不仅如此",
    "可以", "可能", "能够", "需要", "应该", "必须", "通过", "进行", "使用",
    "采用", "基于", "关于", "对于", "由于", "随着", "目前", "当前", "已经",
    "正在", "同时", "此外", "另外", "因此", "从而", "进而", "其中", "包括",
    "例如", "比如", "等等", "主要", "核心", "关键", "重要", "常见", "一般",
    "通常", "基本", "整体", "具体", "实际", "相关", "对应", "不同", "相同",
    "各种", "所有", "每个", "哪些", "什么", "怎么", "如何", "为什么", "是否",
    "能否", "多少", "怎样", "这里", "那里", "这个", "那个", "这些", "那些",
    "本文", "文章", "我们", "大家", "他们", "它们", "如下", "以下", "上述",
    "上面", "下面", "之前", "之后", "之间", "之上", "之下", "之中", "之内",
    "方面", "情况", "时候", "问题", "方式", "方法", "过程", "结果", "内容",
    "部分", "直接", "完全", "非常", "更加", "进一步", "显著", "明显", "有效",
    "之", "其", "所", "于", "乃", "即", "若", "则", "故", "且", "仍", "再",
    "更", "最", "多", "少", "大", "小", "新", "旧", "高", "低", "长", "短",
    "先", "后", "内", "外", "前", "间", "次", "种", "类", "个", "条", "篇",
    "页", "步", "点", "项", "组", "套", "份", "些", "每", "各", "某", "本",
    "该", "此", "彼", "吗", "呢", "吧", "啊", "哦", "嗯", "呀", "啦", "嘛",
})

STOPWORDS = EN_STOPWORDS | ZH_STOPWORDS

# Markdown / HTML cleanup regexes for clean tokenization
_MD_CODE_FENCE_RE = re.compile(r"```[a-zA-Z0-9_+-]*\n?")
_MD_IMG_RE = re.compile(r"!\[([^\]]*)\]\([^)]+\)")
_MD_LINK_RE = re.compile(r"\[([^\]]+)\]\([^)]+\)")
_HTML_TAG_RE = re.compile(r"<[^>]+>")
_URL_RE = re.compile(r"https?://[^\s)\]>\"']+")

# Compound technical token patterns (matched after NFKC + lowercase):
# 0. arXiv colon identifiers: arxiv:2610.22588v2, arxiv:2610.22588
# 1. Dotted acronyms: a.h.g., u.s.a., i.e.
# 2. Language / operator forms with optional version suffix: c++, c++20, c++23, g++14
# 3. Hyphen/dot/underscore/plus compound tech tokens: kv-cache, deepseek-v4.1, qwen3.8-235b, fp8-e4m3, bitnet-b1.58, sm-2
# 4. Alphanumeric unit/model tokens: 10hz, 8bit, 32k, fp8, bf16, int4, v4
_ARXIV_COLON_RE = re.compile(
    r"(?<![a-z0-9])arxiv\s*:\s*(\d{4}\.\d{4,5}(?:v\d+)?)(?![a-z0-9])"
)
_ARXIV_ID_RE = re.compile(r"^\d{4}\.\d{4,5}(?:v\d+)?$")

_COMPOUND_TECH_RE = re.compile(
    r"(?<![a-z0-9])("
    r"(?:[a-z]\.){2,}"
    r"|[a-z][a-z0-9]*\+\+(?:[a-z0-9]+(?:[-_.][a-z0-9]+)*)?"
    r"|[a-z0-9]+(?:[-_.+][a-z0-9]+)+"
    r"|\d+(?:\.\d+)?[a-z]{1,8}"
    r"|[a-z]{1,6}\d+(?:\.\d+)?"
    r")(?![a-z0-9])"
)

_HYPHEN_GROUP_SPLIT_RE = re.compile(r"[-_+/]+")
_SUBWORD_SPLIT_RE = re.compile(r"[-_.+/]+")
_CLEAN_TOKEN_RE = re.compile(r"^[a-z0-9\u4e00-\u9fff][a-z0-9\u4e00-\u9fff\-_.+]*$")
_HAS_ALNUM_OR_CJK_RE = re.compile(r"[a-zA-Z0-9\u4e00-\u9fff]")
_CJK_CHAR_RE = re.compile(r"[\u4e00-\u9fff]")
_ASCII_WORD_RE = re.compile(r"[a-z0-9]+")
_ASCII_ONLY_RE = re.compile(r"^[a-z0-9\-_.+]+$")
_BARE_DECIMAL_RE = re.compile(r"^\d+(?:\.\d+)+$")
_CTRL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f]+")
_SENTENCE_SPLIT_RE = re.compile(r"(?<=[。！？!?])\s*|(?<=\.)\s+(?=[A-Z0-9\u4e00-\u9fff\"'(])|\n+")


def normalize_text(text: str) -> str:
    """NFKC normalize and strip Markdown/HTML noise while preserving technical text."""
    if not text:
        return ""
    s = unicodedata.normalize("NFKC", str(text))
    s = _MD_IMG_RE.sub(r" \1 ", s)
    s = _MD_LINK_RE.sub(r" \1 ", s)
    s = _URL_RE.sub(" ", s)
    s = _HTML_TAG_RE.sub(" ", s)
    s = _MD_CODE_FENCE_RE.sub(" ", s)
    return s


def _is_valid_token(tok: str) -> bool:
    if not tok:
        return False
    if tok in STOPWORDS:
        return False
    if not _HAS_ALNUM_OR_CJK_RE.search(tok):
        return False
    if not _CLEAN_TOKEN_RE.match(tok):
        return False
    # Reject single ASCII characters, bare short integers, or bare decimals (keep years & unit/tech tokens like 10hz, 0.42ms, v4.1)
    if _ASCII_ONLY_RE.match(tok):
        if len(tok) < 2:
            return False
        if tok.isdigit() and len(tok) < 4:
            return False
        if _BARE_DECIMAL_RE.match(tok) and not _ARXIV_ID_RE.match(tok):
            return False
    return True


def _emit_arxiv_tokens(arxiv_id: str, out: List[str], *, include_prefix: bool) -> None:
    """Emit canonical tokens for arXiv IDs (e.g. `2610.22588v2` -> `arxiv`, `2610.22588v2`, `2610.22588`, ...)."""
    emitted: set[str] = set()

    def _add(tok: str) -> None:
        if tok and tok not in emitted and _is_valid_token(tok):
            emitted.add(tok)
            out.append(tok)

    if include_prefix:
        _add("arxiv")
    _add(arxiv_id)
    if "v" in arxiv_id:
        base_id = arxiv_id.split("v", 1)[0]
        _add(base_id)
    else:
        base_id = arxiv_id
    for part in _SUBWORD_SPLIT_RE.split(arxiv_id):
        if len(part) >= 2:
            _add(part)
    if base_id != arxiv_id:
        for part in _SUBWORD_SPLIT_RE.split(base_id):
            if len(part) >= 2:
                _add(part)


def tokenize_text(text: str) -> List[str]:
    """Modified Jieba + Tech-Phrase Preserver tokenizer.

    1. NFKC normalize + lowercase.
    2. Preserve arXiv identifiers (`arXiv:2610.22588v2`, `arXiv:2610.22588`) and compound tech
       tokens (`kv-cache`, `deepseek-v4.1`, `qwen3.8-235b`, `fp8-e4m3`, `bitnet-b1.58`, `sm-2`,
       `c++20`, `a.h.g.`, etc.) AND emit their >=2-char alphanumeric / dotted subwords so both
       exact compound phrases and component queries match.
    3. Run `jieba.cut_for_search` on the remaining text.
    4. Filter Chinese & English stopwords and punctuation.
    """
    cleaned = normalize_text(text).lower()
    if not cleaned.strip():
        return []

    tokens: List[str] = []

    def _capture_arxiv(match: re.Match[str]) -> str:
        arxiv_id = match.group(1).strip()
        if arxiv_id:
            _emit_arxiv_tokens(arxiv_id, tokens, include_prefix=True)
        return " "

    without_arxiv = _ARXIV_COLON_RE.sub(_capture_arxiv, cleaned)

    def _capture_compound(match: re.Match[str]) -> str:
        raw = match.group(1).strip()
        if not raw:
            return " "
        # Strip stray leading/trailing separators except trailing '.' in dotted acronyms like a.h.g.
        if re.fullmatch(r"(?:[a-z]\.){2,}", raw):
            compound = raw
        else:
            compound = raw.strip("-_.")
            if raw.endswith("++"):
                compound = raw

        if _ARXIV_ID_RE.match(compound):
            _emit_arxiv_tokens(compound, tokens, include_prefix=False)
            return " "

        local_seen: set[str] = set()

        def _add_local(tok: str) -> None:
            if tok and tok not in local_seen and _is_valid_token(tok):
                local_seen.add(tok)
                tokens.append(tok)

        _add_local(compound)

        # Preserve `c++` / `g++` base token when a suffix follows (e.g. `c++20` -> `c++20`, `c++`)
        if "++" in compound:
            pp_idx = compound.find("++")
            base_pp = compound[: pp_idx + 2]
            if base_pp != compound:
                _add_local(base_pp)

        # Preserve dotted sub-compounds across hyphen/underscore/plus (e.g. `deepseek-v4.1` -> `v4.1`, `qwen3.8-235b` -> `qwen3.8`, `bitnet-b1.58` -> `b1.58`)
        if any(sep in compound for sep in ("-", "_", "+")):
            for seg in _HYPHEN_GROUP_SPLIT_RE.split(compound):
                seg = seg.strip("-_.")
                if len(seg) >= 2 and seg != compound:
                    _add_local(seg)

        # Also emit >= 2-char alphanumeric subwords
        parts = _SUBWORD_SPLIT_RE.split(compound)
        if len(parts) > 1:
            for part in parts:
                part = part.strip()
                if len(part) >= 2 and part != compound:
                    _add_local(part)
        return " "

    residual = _COMPOUND_TECH_RE.sub(_capture_compound, without_arxiv)

    if not _CJK_CHAR_RE.search(residual):
        # Fast ASCII path: exact parity with jieba on non-CJK text without triggering
        # a 0.4s-1.5s cold jieba dictionary load on English queries (e.g. "RAG", "Agent").
        raw_cuts = _ASCII_WORD_RE.findall(residual)
    elif jieba is not None:
        raw_cuts = jieba.cut_for_search(residual)
    else:  # pragma: no cover - fallback when jieba is unavailable
        raw_cuts = re.findall(r"[a-z0-9]+|[\u4e00-\u9fff]{2,}|[\u4e00-\u9fff]", residual)

    for seg in raw_cuts:
        tok = seg.strip().strip("-_.+")
        if not tok:
            continue
        if _is_valid_token(tok):
            tokens.append(tok)

    return tokens


def tokenize_for_fts(text: str) -> str:
    """Return space-joined tokenized string ready for SQLite FTS5 indexing."""
    return " ".join(tokenize_text(text))


_TOKENIZER_WARM_STARTED = False
_TOKENIZER_WARM_LOCK = threading.Lock()


def warm_tokenizer_async() -> None:
    """Pre-initialize jieba dictionary in a background daemon thread so first CJK query stays <50ms."""
    global _TOKENIZER_WARM_STARTED
    if jieba is None:
        return
    with _TOKENIZER_WARM_LOCK:
        if _TOKENIZER_WARM_STARTED:
            return
        _TOKENIZER_WARM_STARTED = True

    def _init() -> None:
        try:
            jieba.initialize()
        except Exception:
            pass

    threading.Thread(target=_init, name="sag2-jieba-warmup", daemon=True).start()


def extract_sentences(text: str) -> List[str]:
    """Split prose into non-empty sentences for chunking and Stage 3 sentence-level linking."""
    if not text:
        return []
    norm = unicodedata.normalize("NFKC", str(text)).replace("\r\n", "\n").replace("\r", "\n")
    parts = [p.strip() for p in _SENTENCE_SPLIT_RE.split(norm) if p and p.strip()]
    return parts


# ---------------------------------------------------------------------------
# Path Resolution & Strict Read-Only SQLite Connection
# ---------------------------------------------------------------------------


def get_sag2_data_dir(data_dir: Optional[str | Path] = None) -> Path:
    """Resolve the SAG2 data directory (`SAG2_DATA_DIR`, default `/data/sag2`)."""
    if data_dir is not None:
        return Path(data_dir)
    raw = os.getenv("SAG2_DATA_DIR", "").strip() or DEFAULT_SAG2_DATA_DIR
    return Path(raw)


def get_sag2_db_path(data_dir: Optional[str | Path] = None) -> Path:
    return get_sag2_data_dir(data_dir) / CORPUS_DB_FILENAME


def _open_readonly_db(db_path: str | Path) -> sqlite3.Connection:
    """Open `sag2_corpus.db` in STRICT physical read-only mode.

    HARD SECURITY REQUIREMENT:
    Always uses `sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)` AND executes
    `PRAGMA query_only = ON` immediately. Any write attempt raises `sqlite3.OperationalError`.
    """
    resolved = Path(db_path).resolve()
    if not resolved.is_file():
        raise FileNotFoundError(f"SAG2 corpus database not found at {resolved}")
    db_path_str = str(resolved)
    conn = sqlite3.connect(f"file:{db_path_str}?mode=ro", uri=True, timeout=5.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA query_only = ON")
    return conn


# ---------------------------------------------------------------------------
# URL & Document Type Normalization
# ---------------------------------------------------------------------------

_DOC_TYPE_ALIASES = {
    "article": "article",
    "articles": "article",
    "post": "article",
    "blog": "article",
    "hotspot": "hotspot",
    "hotspots": "hotspot",
    "hot_topic": "hotspot",
    "hot_topics": "hotspot",
    "topic": "hotspot",
    "prompt": "prompt",
    "prompts": "prompt",
    "forum": "forum",
    "forums": "forum",
    "forum_thread": "forum",
    "thread": "forum",
    "threads": "forum",
}


def normalize_doc_type(doc_type: Optional[str]) -> Optional[str]:
    if not doc_type:
        return None
    return _DOC_TYPE_ALIASES.get(str(doc_type).strip().lower())


def build_doc_url(doc_type: str, doc_id: int, slug: Optional[str] = None) -> str:
    """Canonical BrowserRouter URL (zero `/#/` hash paths)."""
    dtype = normalize_doc_type(doc_type) or doc_type
    if dtype == "hotspot":
        return f"/hotspots/{doc_id}"
    if dtype == "article":
        ident = (slug or "").strip() or str(doc_id)
        return f"/articles/{ident}"
    if dtype == "prompt":
        return f"/prompts/{doc_id}"
    if dtype == "forum":
        return f"/forum/threads/{doc_id}"
    return f"/{dtype}/{doc_id}"


# ---------------------------------------------------------------------------
# FTS5 Query Helpers & Safe Metadata Coercion
# ---------------------------------------------------------------------------

_SAFE_PREQUOTED_FTS_RE = re.compile(
    r'^\s*"(?:[^"\x00-\x1f\x7f]|"")+"\s*(?:\s+(?:OR|AND)\s+"(?:[^"\x00-\x1f\x7f]|"")+"\s*)*$'
)


def _fts_quote_term(term: str) -> str:
    cleaned = _CTRL_CHARS_RE.sub(" ", str(term or "")).strip()
    escaped = cleaned.replace('"', '""')
    return f'"{escaped}"'


def _prepare_fts_query(raw_query: str, *, max_terms: int = 24) -> str:
    """Normalize an FTS5 MATCH string so hyphen/dot/colon/plus tech tokens never trigger FTS5 syntax errors.

    - Already-safe quoted boolean expressions (e.g. `"deepseek-v4.1" OR "deepseek"`) pass straight through.
    - Raw user/technical queries (e.g. `DeepSeek-V4.1`, `FP8-E4M3`, `arXiv:2610.22588v2`, `C++20`, `SM-2`)
      are tokenized via `tokenize_text` and wrapped in double-quoted FTS5 OR terms so `-V4` is NEVER
      parsed as FTS5 column exclusion (`NOT V4`) and `arXiv:` NEVER triggers `no such column: arXiv`.
    """
    cleaned = _CTRL_CHARS_RE.sub(" ", str(raw_query or "")).strip()
    if not cleaned or not _HAS_ALNUM_OR_CJK_RE.search(cleaned):
        return ""
    if _SAFE_PREQUOTED_FTS_RE.match(cleaned):
        return cleaned

    terms = tokenize_text(cleaned)
    if not terms:
        terms = [
            t
            for t in re.findall(r"[a-z0-9\-_.+]{2,}|[\u4e00-\u9fff]+", cleaned.lower())
            if _HAS_ALNUM_OR_CJK_RE.search(t)
        ]
    return _build_fts_or_query(terms, max_terms=max_terms)


def _safe_int(raw: Any, default: Optional[int] = 0) -> Optional[int]:
    if raw is None or isinstance(raw, bool):
        return default
    try:
        return int(raw)
    except (TypeError, ValueError):
        try:
            fval = float(raw)
            if math.isfinite(fval):
                return int(fval)
        except (TypeError, ValueError):
            pass
        return default


def _safe_float(raw: Any, default: float = 0.0) -> float:
    if raw is None or isinstance(raw, bool):
        return default
    try:
        val = float(raw)
        return val if math.isfinite(val) else default
    except (TypeError, ValueError):
        return default


def _row_get(row: sqlite3.Row, col: str, default: Any = None) -> Any:
    try:
        return row[col]
    except (IndexError, KeyError):
        return default


def _safe_str_list_from_json(raw: Any) -> List[str]:
    if isinstance(raw, list):
        parsed = raw
    else:
        parsed = _safe_json_loads(raw, [])
    if not isinstance(parsed, list):
        return []
    out: List[str] = []
    for item in parsed:
        if item is None or isinstance(item, (dict, list)):
            continue
        s = str(item).strip()
        if s:
            out.append(s)
    return out


# ---------------------------------------------------------------------------
# Fast Read-Only Grouped FTS5 Search (Unified /api/v1/search Fast Path)
# ---------------------------------------------------------------------------

_PASSAGE_META_CACHE_LOCK = threading.Lock()
# Cache key: (resolved_path_str, st_mtime_ns, st_size, st_ino) -> {rowid: (doc_type, doc_id)}
_PASSAGE_META_CACHE: Dict[Tuple[str, int, int, int], Dict[int, Tuple[str, int]]] = {}
_PASSAGE_META_CACHE_MAX = 4


def _get_passage_meta_map(
    conn: sqlite3.Connection,
    db_path: Path,
) -> Dict[int, Tuple[str, int]]:
    """Load `rowid -> (doc_type, doc_id)` via covering index `ix_sag2_passages_type_id` (cached by file stat)."""
    st = db_path.stat()
    cache_key = (str(db_path), int(st.st_mtime_ns), int(st.st_size), int(st.st_ino))
    with _PASSAGE_META_CACHE_LOCK:
        cached = _PASSAGE_META_CACHE.get(cache_key)
        if cached is not None:
            return cached

    cur = conn.cursor()
    cur.row_factory = None
    meta_map: Dict[int, Tuple[str, int]] = {}
    try:
        for rowid, doc_type, doc_id in cur.execute(
            "SELECT rowid, doc_type, doc_id FROM sag2_passages"
        ):
            rid_val = _safe_int(rowid, None)
            did_val = _safe_int(doc_id, None)
            if rid_val is None or did_val is None or not doc_type:
                continue
            meta_map[rid_val] = (str(doc_type), did_val)
    except sqlite3.DatabaseError as exc:
        logger.warning("SAG2 passage meta map load skipped: %s", exc)
        return {}

    with _PASSAGE_META_CACHE_LOCK:
        if len(_PASSAGE_META_CACHE) >= _PASSAGE_META_CACHE_MAX:
            _PASSAGE_META_CACHE.clear()
        _PASSAGE_META_CACHE[cache_key] = meta_map
    return meta_map


def search_passages_grouped_fast(
    db_path: str | Path,
    fts_query: str,
    requested_types: Sequence[str],
    limit: int,
) -> Dict[str, List[Dict[str, Any]]]:
    """Single-scan strict read-only FTS5 BM25 search grouped by doc_type.

    Avoids the O(4 * N_matches) random B-tree JOINs of per-type queries:
      1. Opens `sag2_corpus.db` with `?mode=ro` + `PRAGMA query_only = ON`.
      2. Maps `(rowid -> (doc_type, doc_id))` via cached covering-index lookup.
      3. Runs ONE pure FTS5 postings scan (zero table JOIN, zero temp sort).
      4. Deduplicates to best BM25 passage per `(doc_type, doc_id)` and selects
         exact top-`limit` per requested `doc_type` with deterministic tie-breaking.
      5. Hydrates ONLY the final `<= len(types) * limit` winning rowids via PK lookup.
    """
    resolved = Path(db_path).resolve()
    norm_types = [t for t in requested_types if t]
    grouped: Dict[str, List[Dict[str, Any]]] = {t: [] for t in norm_types}
    safe_fts_query = _prepare_fts_query(fts_query)
    if not safe_fts_query or not norm_types or limit <= 0:
        return grouped

    requested_set = set(norm_types)
    w_title, w_heading, w_body = FTS_BM25_WEIGHTS

    conn = _open_readonly_db(resolved)
    try:
        conn.execute("PRAGMA cache_size = -16384")
        conn.execute("PRAGMA temp_store = MEMORY")
        try:
            conn.execute("PRAGMA mmap_size = 134217728")
        except sqlite3.DatabaseError:
            pass

        meta_map = _get_passage_meta_map(conn, resolved)
        if not meta_map:
            return grouped

        # Single FTS5 scan with plain tuple cursor (no sqlite3.Row allocation per posting)
        cur = conn.cursor()
        cur.row_factory = None
        fts_sql = (
            f"SELECT rowid, bm25(sag2_passages_fts, {w_title}, {w_heading}, {w_body}) "
            f"FROM sag2_passages_fts "
            f"WHERE sag2_passages_fts MATCH ?"
        )
        best_per_doc: Dict[Tuple[str, int], Tuple[float, int]] = {}
        try:
            for rowid, score in cur.execute(fts_sql, (safe_fts_query,)):
                rid = int(rowid)
                info = meta_map.get(rid)
                if info is None or info[0] not in requested_set:
                    continue
                sc = _safe_float(score, 0.0)
                prev = best_per_doc.get(info)
                if prev is None or sc < prev[0] or (sc == prev[0] and rid < prev[1]):
                    best_per_doc[info] = (sc, rid)
        except sqlite3.DatabaseError as exc:
            logger.warning("SAG2 fast grouped FTS5 query failed for %r: %s", safe_fts_query, exc)
            return grouped

        if not best_per_doc:
            return grouped

        candidates_by_type: Dict[str, List[Tuple[float, int, int]]] = {t: [] for t in norm_types}
        for (dtype, doc_id), (sc, rid) in best_per_doc.items():
            candidates_by_type[dtype].append((sc, doc_id, rid))

        ordered_picks: Dict[str, List[Tuple[float, int, int]]] = {}
        chosen_rowids: List[int] = []
        for dtype in norm_types:
            cands = candidates_by_type[dtype]
            top_cands = heapq.nsmallest(
                limit,
                cands,
                key=lambda item: (round(item[0], 9), item[1], item[2]),
            )
            ordered_picks[dtype] = top_cands
            chosen_rowids.extend(rid for _sc, _did, rid in top_cands)

        if not chosen_rowids:
            return grouped

        placeholders = ",".join("?" for _ in chosen_rowids)
        detail_sql = (
            "SELECT p.rowid, p.doc_type, p.doc_id, p.slug, p.url, p.title, p.heading, "
            "p.category, p.topic_tag, p.published_at, p.body, p.is_comment, "
            "d.summary AS doc_summary, d.heat_score AS doc_heat_score, "
            "d.comment_count AS doc_comment_count "
            "FROM sag2_passages p "
            "LEFT JOIN sag2_documents d ON d.doc_key = p.doc_key "
            f"WHERE p.rowid IN ({placeholders})"
        )
        rows_by_rowid: Dict[int, Dict[str, Any]] = {}
        try:
            for row in conn.execute(detail_sql, chosen_rowids):
                rows_by_rowid[int(row["rowid"])] = dict(row)
        except sqlite3.DatabaseError:
            # Minimal fallback if sag2_documents table is absent in a partial corpus
            fallback_sql = (
                "SELECT rowid, doc_type, doc_id, slug, url, title, heading, "
                "category, topic_tag, published_at, body, is_comment "
                f"FROM sag2_passages WHERE rowid IN ({placeholders})"
            )
            try:
                for row in conn.execute(fallback_sql, chosen_rowids):
                    rec = dict(row)
                    rec.setdefault("doc_summary", None)
                    rec.setdefault("doc_heat_score", 0.0)
                    rec.setdefault("doc_comment_count", 0)
                    rows_by_rowid[int(row["rowid"])] = rec
            except sqlite3.DatabaseError as exc:
                logger.warning("SAG2 fast grouped hydration failed: %s", exc)
                return grouped

        for dtype in norm_types:
            bucket = grouped[dtype]
            for sc, _did, rid in ordered_picks[dtype]:
                rec = rows_by_rowid.get(rid)
                if rec is None:
                    continue
                rec["bm25_score"] = sc
                bucket.append(rec)

        return grouped
    finally:
        conn.close()


def _build_fts_or_query(terms: Sequence[str], max_terms: int = 24) -> str:
    seen: set[str] = set()
    ordered: List[str] = []
    for t in terms:
        t_clean = _CTRL_CHARS_RE.sub(" ", str(t or "")).strip()
        if not t_clean or not _HAS_ALNUM_OR_CJK_RE.search(t_clean) or t_clean in seen:
            continue
        seen.add(t_clean)
        ordered.append(t_clean)
        if len(ordered) >= max_terms:
            break
    if not ordered:
        return ""
    return " OR ".join(_fts_quote_term(t) for t in ordered)


def _safe_json_loads(raw: Optional[str], default: Any) -> Any:
    if not raw:
        return default
    try:
        return json.loads(raw)
    except Exception:
        return default


def _row_to_passage_dict(row: sqlite3.Row, *, bm25_raw: Optional[float] = None) -> Dict[str, Any]:
    tags = _safe_str_list_from_json(_row_get(row, "tags_json"))
    raw_lesson = _row_get(row, "lesson_order")
    return {
        "rowid": _safe_int(_row_get(row, "rowid"), 0) or 0,
        "passage_id": str(_row_get(row, "passage_id") or ""),
        "doc_key": str(_row_get(row, "doc_key") or ""),
        "doc_type": str(_row_get(row, "doc_type") or ""),
        "doc_id": _safe_int(_row_get(row, "doc_id"), 0) or 0,
        "slug": _row_get(row, "slug"),
        "url": str(_row_get(row, "url") or ""),
        "title": str(_row_get(row, "title") or ""),
        "heading": str(_row_get(row, "heading") or ""),
        "chunk_index": _safe_int(_row_get(row, "chunk_index"), 0) or 0,
        "category": _row_get(row, "category"),
        "topic_tag": _row_get(row, "topic_tag"),
        "tags": tags,
        "series_key": _row_get(row, "series_key"),
        "lesson_order": _safe_int(raw_lesson, None) if raw_lesson is not None else None,
        "published_at": _row_get(row, "published_at"),
        "body": str(_row_get(row, "body") or ""),
        "body_tok": str(_row_get(row, "body_tok") or ""),
        "is_comment": bool(_row_get(row, "is_comment")),
        "bm25_raw": _safe_float(bm25_raw, 0.0) if bm25_raw is not None else 0.0,
    }


def _query_fts_passages(
    conn: sqlite3.Connection,
    fts_query: str,
    *,
    limit: int,
    exclude_ids: Optional[set[str]] = None,
    doc_types: Optional[Sequence[str]] = None,
    category: Optional[str] = None,
) -> List[Dict[str, Any]]:
    safe_fts_query = _prepare_fts_query(fts_query)
    if not safe_fts_query or limit <= 0:
        return []

    w_title, w_heading, w_body = FTS_BM25_WEIGHTS
    where_clauses = ["sag2_passages_fts MATCH ?"]
    params: List[Any] = [safe_fts_query]

    norm_types = [t for t in (normalize_doc_type(x) for x in (doc_types or [])) if t]
    if norm_types:
        placeholders = ",".join("?" for _ in norm_types)
        where_clauses.append(f"p.doc_type IN ({placeholders})")
        params.extend(norm_types)

    if category and category.strip():
        where_clauses.append("(p.category = ? OR p.topic_tag = ?)")
        cat_clean = category.strip()
        params.extend([cat_clean, cat_clean])

    # Fetch slightly more if excluding visited IDs so we still get up to `limit` unvisited results
    fetch_limit = limit + (len(exclude_ids) if exclude_ids and len(exclude_ids) < 200 else 64)
    sql = (
        f"SELECT p.*, bm25(sag2_passages_fts, {w_title}, {w_heading}, {w_body}) AS bm25_score "
        f"FROM sag2_passages_fts "
        f"JOIN sag2_passages p ON p.rowid = sag2_passages_fts.rowid "
        f"WHERE {' AND '.join(where_clauses)} "
        f"ORDER BY bm25_score ASC, "
        f"CASE p.doc_type WHEN 'article' THEN 0 WHEN 'hotspot' THEN 1 WHEN 'prompt' THEN 2 WHEN 'forum' THEN 3 ELSE 4 END ASC, "
        f"p.doc_id ASC, p.chunk_index ASC, p.rowid ASC "
        f"LIMIT ?"
    )
    params.append(fetch_limit)

    try:
        rows = conn.execute(sql, params).fetchall()
    except sqlite3.DatabaseError as exc:
        logger.warning("SAG2 FTS5 query error for %r: %s", safe_fts_query, exc)
        return []

    out: List[Dict[str, Any]] = []
    excluded = exclude_ids or set()
    for row in rows:
        pid = str(_row_get(row, "passage_id") or "")
        if not pid or pid in excluded:
            continue
        out.append(_row_to_passage_dict(row, bm25_raw=_row_get(row, "bm25_score")))
        if len(out) >= limit:
            break
    return out


def _load_term_stats(conn: sqlite3.Connection, terms: Iterable[str]) -> Dict[str, Tuple[int, float]]:
    unique_terms = [t for t in set(terms) if t]
    if not unique_terms:
        return {}
    result: Dict[str, Tuple[int, float]] = {}
    # Batch IN queries to respect SQLite variable limit
    batch_size = 500
    try:
        for i in range(0, len(unique_terms), batch_size):
            chunk = unique_terms[i : i + batch_size]
            placeholders = ",".join("?" for _ in chunk)
            rows = conn.execute(
                f"SELECT term, df, idf FROM sag2_term_stats WHERE term IN ({placeholders})",
                chunk,
            ).fetchall()
            for r in rows:
                df_val = _safe_int(r["df"], 0) or 0
                idf_val = _safe_float(r["idf"], 0.0)
                if df_val > 0 and idf_val > 0.0:
                    result[str(r["term"])] = (df_val, idf_val)
    except sqlite3.DatabaseError as exc:
        logger.warning("SAG2 term stats unavailable: %s", exc)
        return {}
    return result


def _get_total_passages(conn: sqlite3.Connection) -> int:
    try:
        row = conn.execute("SELECT value FROM sag2_meta WHERE key = 'total_passages'").fetchone()
        if row and row["value"] is not None:
            parsed = _safe_int(row["value"], None)
            if parsed is not None and parsed >= 0:
                return parsed
    except Exception:
        pass
    try:
        row = conn.execute("SELECT COUNT(*) AS cnt FROM sag2_passages").fetchone()
        return _safe_int(row["cnt"], 0) or 0 if row else 0
    except sqlite3.DatabaseError:
        return 0


# ---------------------------------------------------------------------------
# Stage 2: Shared-Context Decision Scorer (Jev Primary + Appendix G Fallback)
# ---------------------------------------------------------------------------


def _http_post_json(
    url: str,
    headers: Dict[str, str],
    payload: Dict[str, Any],
    timeout: float = 12.0,
) -> Tuple[int, Any]:
    """Minimal HTTP POST JSON helper using httpx if available, else urllib.request."""
    if httpx is not None:
        with httpx.Client(timeout=timeout) as client:
            resp = client.post(url, headers=headers, json=payload)
            try:
                body = resp.json()
            except Exception:
                body = resp.text
            return resp.status_code, body

    data_bytes = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url, data=data_bytes, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            try:
                body = json.loads(raw)
            except Exception:
                body = raw
            return int(resp.status), body
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace") if err.fp else ""
        try:
            body = json.loads(raw)
        except Exception:
            body = raw
        return int(err.code), body


def _format_candidate_for_scorer(p: Dict[str, Any], max_chars: int = 1050) -> str:
    header_parts = [f"[{p['doc_type']}] {p['title']}"]
    if p.get("heading"):
        header_parts.append(f"Section: {p['heading']}")
    if p.get("category"):
        header_parts.append(f"Category: {p['category']}")
    prefix = " | ".join(header_parts)
    body = (p.get("body") or "").strip()
    if len(body) > max_chars:
        body = body[:max_chars] + "..."
    return f"{prefix}\n{body}"


def _parse_noul_value(raw: Any) -> Optional[float]:
    if isinstance(raw, (int, float)) and not isinstance(raw, bool):
        val = float(raw)
    elif isinstance(raw, dict):
        inner = raw.get("noul")
        if inner is None:
            for key in ("probability", "score", "value", "p"):
                if key in raw:
                    inner = raw[key]
                    break
        if isinstance(inner, dict):
            return _parse_noul_value(inner)
        if isinstance(inner, (int, float)) and not isinstance(inner, bool):
            val = float(inner)
        else:
            return None
    else:
        return None
    if math.isnan(val) or math.isinf(val):
        return None
    return max(0.0, min(1.0, val))


def _score_via_jev(
    question: str,
    candidates: List[Dict[str, Any]],
    prior_evidence: List[str],
    *,
    timeout: float = 12.0,
) -> Tuple[Optional[Dict[str, float]], Optional[str]]:
    """PRIMARY scorer: OpenCode System One API hard-locked to `JEV_MODEL = "jev-1.13-free"`."""
    jev_api_key = os.getenv("JEV_API_KEY", "").strip()
    if not jev_api_key:
        return None, "missing_jev_api_key"
    if not candidates:
        return {}, None

    cid_to_pid: Dict[str, str] = {}
    cand_map: Dict[str, str] = {}
    questions_map: Dict[str, Dict[str, str]] = {}

    for idx, cand in enumerate(candidates, start=1):
        cid = f"p{idx}"
        cid_to_pid[cid] = cand["passage_id"]
        cand_map[cid] = _format_candidate_for_scorer(cand)
        questions_map[cid] = {
            "type": "noul",
            "instructions": (
                f"Does candidate {cid} contain direct evidence, a key factual answer, "
                f"or a necessary bridge entity/concept connecting to the answer for the query "
                f"given known_evidence? Output high probability (closer to 1) if useful or "
                f"a critical multi-hop bridge, low (closer to 0) if irrelevant."
            ),
        }

    # HARD-LOCKED JEV_MODEL constant ("jev-1.13-free")
    payload = {
        "model": JEV_MODEL,
        "state": {
            "query": question,
            "known_evidence": prior_evidence[:8],
            "candidates": cand_map,
        },
        "questions": questions_map,
    }
    headers = {
        "Authorization": f"Bearer {jev_api_key}",
        "Content-Type": "application/json",
    }

    try:
        status_code, body = _http_post_json(JEV_API_URL, headers, payload, timeout=timeout)
    except Exception as exc:
        logger.warning("SAG2 Jev System One call failed: %s", exc)
        return None, f"jev_network_error:{type(exc).__name__}"

    if status_code == 429:
        logger.warning("SAG2 Jev System One rate limited (HTTP 429); falling back to Appendix G LLM")
        return None, "jev_http_429"
    if status_code >= 400:
        logger.warning("SAG2 Jev System One HTTP %s; falling back to Appendix G LLM", status_code)
        return None, f"jev_http_{status_code}"
    if not isinstance(body, dict):
        return None, "jev_invalid_response"

    answers = body.get("answers")
    if not isinstance(answers, dict):
        answers = body if all(k in body for k in list(cid_to_pid.keys())[:1]) else {}

    scores: Dict[str, float] = {}
    parsed_count = 0
    for cid, pid in cid_to_pid.items():
        val = _parse_noul_value(answers.get(cid))
        if val is not None:
            scores[pid] = val
            parsed_count += 1
        else:
            scores[pid] = 0.0

    if parsed_count == 0:
        return None, "jev_empty_answers"
    return scores, None


def _parse_ranked_ids(text: str, valid_cids: set[str]) -> List[str]:
    """Extract ordered, deduplicated valid candidate IDs from Appendix G LLM output."""
    if not text:
        return []
    cleaned = text.strip()
    # Strip markdown code fences if present
    cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s*```$", "", cleaned)

    extracted: List[str] = []
    # Try JSON array or object first
    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, list):
            extracted = [str(x).strip() for x in parsed]
        elif isinstance(parsed, dict):
            for key in ("ranked_ids", "ranking", "ids", "relevant", "candidates"):
                if isinstance(parsed.get(key), list):
                    extracted = [str(x).strip() for x in parsed[key]]
                    break
    except Exception:
        # Try finding embedded JSON array
        m = re.search(r"\[[\s\S]*?\]", cleaned)
        if m:
            try:
                arr = json.loads(m.group(0))
                if isinstance(arr, list):
                    extracted = [str(x).strip() for x in arr]
            except Exception:
                pass

    if not extracted:
        extracted = re.findall(r"\bp\d+\b", cleaned)

    ordered: List[str] = []
    seen: set[str] = set()
    for cid in extracted:
        if cid in valid_cids and cid not in seen:
            seen.add(cid)
            ordered.append(cid)
    return ordered


def _score_via_llm_output_rank(
    question: str,
    candidates: List[Dict[str, Any]],
    prior_evidence: List[str],
    *,
    timeout: float = 18.0,
) -> Tuple[Optional[Dict[str, float]], Optional[str]]:
    """AUTOMATIC FALLBACK: Paper Appendix G Output-Rank protocol via OpenAI-compatible chat/completions."""
    if not candidates:
        return {}, None
    if os.getenv("SAG2_DISABLE_REMOTE_SCORER", "").strip() == "1":
        return None, "remote_scorer_disabled"

    llm_base = (
        os.getenv("SAG2_LLM_BASE", "").strip()
        or os.getenv("PIPELINE_API_BASE", "").strip()
        or os.getenv("OPENAI_API_BASE", "").strip()
        or DEFAULT_LLM_BASE
    ).rstrip("/")
    llm_key = (
        os.getenv("SAG2_LLM_API_KEY", "").strip()
        or os.getenv("PIPELINE_API_KEY", "").strip()
        or os.getenv("OPENAI_API_KEY", "").strip()
        or os.getenv("ANTHROPIC_API_KEY", "").strip()
    )
    llm_model = os.getenv("SAG2_LLM_MODEL", "").strip() or DEFAULT_LLM_MODEL

    # Avoid slow pointless network attempts in offline environments when no key & default remote not configured
    if not llm_key and not os.getenv("SAG2_LLM_BASE", "").strip():
        return None, "missing_llm_credentials"

    cid_to_pid: Dict[str, str] = {}
    lines: List[str] = []
    for idx, cand in enumerate(candidates, start=1):
        cid = f"p{idx}"
        cid_to_pid[cid] = cand["passage_id"]
        lines.append(f"<{cid}>\n{_format_candidate_for_scorer(cand, max_chars=750)}\n</{cid}>")

    prior_block = ""
    if prior_evidence:
        prior_block = "Known evidence so far:\n" + "\n".join(
            f"- {ev[:400]}" for ev in prior_evidence[:6]
        ) + "\n\n"

    system_prompt = (
        "You are a precision multi-hop evidence ranker (SAG2 Output-Rank protocol). "
        "Given a user query, optional known evidence, and candidate passages labeled p1..pN, "
        "identify ONLY the passages that directly answer the query OR provide essential "
        "bridge facts/entities needed to reach the answer. Order them from MOST useful to LEAST useful. "
        "Return ONLY a JSON array of candidate IDs, e.g. [\"p3\", \"p1\", \"p7\"]. "
        "Return [] if none are relevant. No explanation."
    )
    user_prompt = (
        f"Query: {question}\n\n"
        f"{prior_block}"
        f"Candidates:\n" + "\n\n".join(lines)
    )

    endpoint = f"{llm_base}/chat/completions"
    headers = {"Content-Type": "application/json"}
    if llm_key:
        headers["Authorization"] = f"Bearer {llm_key}"

    payload = {
        "model": llm_model,
        "temperature": 0,
        "max_tokens": 512,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
    }

    try:
        status_code, body = _http_post_json(endpoint, headers, payload, timeout=timeout)
    except Exception as exc:
        logger.warning("SAG2 Appendix G LLM fallback failed: %s", exc)
        return None, f"llm_network_error:{type(exc).__name__}"

    if status_code >= 400 or not isinstance(body, dict):
        logger.warning("SAG2 Appendix G LLM HTTP %s", status_code)
        return None, f"llm_http_{status_code}"

    choices = body.get("choices") or []
    if not choices:
        return None, "llm_empty_choices"
    msg = choices[0].get("message") or {}
    content = str(msg.get("content") or "")
    ranked_cids = _parse_ranked_ids(content, set(cid_to_pid.keys()))

    scores: Dict[str, float] = {pid: 0.0 for pid in cid_to_pid.values()}
    m = len(ranked_cids)
    if m > 0:
        for i, cid in enumerate(ranked_cids):
            scores[cid_to_pid[cid]] = (m - i) / float(m)
    return scores, None


def _score_via_bm25_fallback(
    candidates: List[Dict[str, Any]],
    *,
    stage1_scores: Optional[Dict[str, float]] = None,
) -> Dict[str, float]:
    """Deterministic local BM25 + bridge-activation fallback scorer when remote models are unavailable."""
    if not candidates:
        return {}

    # FTS5 bm25() returns negative scores (more negative = stronger lexical match).
    bm25_mags = [max(0.0, -_safe_float(c.get("bm25_raw", 0.0), 0.0)) for c in candidates]
    max_bm25 = max(bm25_mags) if bm25_mags else 0.0

    bridge_acts = [max(0.0, _safe_float(c.get("bridge_activation", 0.0), 0.0)) for c in candidates]
    max_bridge = max(bridge_acts) if bridge_acts else 0.0

    scores: Dict[str, float] = {}
    for idx, c in enumerate(candidates):
        pid = c["passage_id"]
        if c.get("hop", 1) == 1:
            if stage1_scores and pid in stage1_scores:
                scores[pid] = _safe_float(stage1_scores[pid], 0.0)
            else:
                mag = max(0.0, -_safe_float(c.get("bm25_raw", 0.0), 0.0))
                if max_bm25 > 0:
                    norm = mag / max_bm25
                else:
                    norm = 1.0 / (1.0 + idx)
                scores[pid] = round(0.15 + 0.85 * norm, 6)
        else:
            # Hop 2+ passage retrieved via activated bridge term
            b_act = max(0.0, _safe_float(c.get("bridge_activation", 0.0), 0.0))
            b_norm = (b_act / max_bridge) if max_bridge > 0 else 0.5
            mag = max(0.0, -_safe_float(c.get("bm25_raw", 0.0), 0.0))
            t_norm = (mag / max_bm25) if max_bm25 > 0 else 0.5
            scores[pid] = round(0.25 + 0.65 * (0.7 * b_norm + 0.3 * t_norm), 6)
    return scores


def _score_candidates(
    question: str,
    candidates: List[Dict[str, Any]],
    prior_evidence: List[str],
    *,
    custom_scorer: Optional[Callable[[str, List[Dict[str, Any]], List[str]], Dict[str, float]]] = None,
    stage1_bm25_cache: Optional[Dict[str, float]] = None,
) -> Tuple[Dict[str, float], str, Optional[str]]:
    """Run Stage 2 / Stage 5 decision scoring with automatic fallback chain:
    custom_scorer (tests) -> Jev (`jev-1.13-free`) -> Appendix G Output-Rank LLM -> BM25 fallback.
    """
    if not candidates:
        return {}, "bm25-fallback", None

    if custom_scorer is not None:
        raw = custom_scorer(question, candidates, prior_evidence)
        raw_map = raw if isinstance(raw, dict) else {}
        clamped = {
            c["passage_id"]: max(0.0, min(1.0, _safe_float(raw_map.get(c["passage_id"], 0.0), 0.0)))
            for c in candidates
        }
        return clamped, "custom", None

    fallback_reasons: List[str] = []

    if os.getenv("SAG2_DISABLE_REMOTE_SCORER", "").strip() != "1":
        jev_scores, jev_err = _score_via_jev(question, candidates, prior_evidence)
        if jev_scores is not None:
            return jev_scores, JEV_MODEL, None
        if jev_err:
            fallback_reasons.append(jev_err)

        llm_scores, llm_err = _score_via_llm_output_rank(question, candidates, prior_evidence)
        if llm_scores is not None:
            return llm_scores, "llm-output-rank", ";".join(fallback_reasons) or None
        if llm_err:
            fallback_reasons.append(llm_err)
    else:
        fallback_reasons.append("remote_scorer_disabled")

    bm25_scores = _score_via_bm25_fallback(candidates, stage1_scores=stage1_bm25_cache)
    return bm25_scores, "bm25-fallback", ";".join(fallback_reasons) or None


# ---------------------------------------------------------------------------
# Stage 3: Paper Eq. 2-3 Local Hypergraph Bridge-Term Activation
# ---------------------------------------------------------------------------


def _activate_bridge_terms(
    conn: sqlite3.Connection,
    seeds: List[Dict[str, Any]],
    seed_scores: Dict[str, float],
    query_terms: Sequence[str],
    used_bridge_terms: set[str],
    *,
    L: int,
    total_passages: int,
) -> List[Dict[str, Any]]:
    """Compute Paper Eq. 2-3 local hypergraph bridge-term activation over seed passages S_r.

    w_r(d) = 0.5 + 0.5 * s_r(d) / max_{d' in S_r} s_r(d')
    g_q(t, d) = max_{u in sent(d), t in tok(u)} sum_{v in tok(u) cap tok(q)} I(v)
    phi_q(t, d) = (1 + ln(tf(t, d))) * I(t) * (1 + g_q(t, d))
    a_r(t) = max_{d in S_r} w_r(d) * phi_q(t, d)
    """
    if not seeds or L <= 0:
        return []

    query_set = set(query_terms)
    s_values = [max(0.0, _safe_float(seed_scores.get(d["passage_id"], 0.0), 0.0)) for d in seeds]
    s_max = max(s_values) if s_values else 0.0

    # Collect all candidate tokens across sentences of all seeds + query terms for a single IDF lookup
    seed_sentences_tokens: List[Tuple[Dict[str, Any], float, List[List[str]], Counter[str]]] = []
    all_needed_terms: set[str] = set(query_set)

    for d in seeds:
        pid = d["passage_id"]
        s_val = max(0.0, _safe_float(seed_scores.get(pid, 0.0), 0.0))
        w_d = 0.5 + 0.5 * (s_val / s_max) if s_max > 0 else 0.5

        combined_text = "\n".join(
            part for part in (d.get("title"), d.get("heading"), d.get("body")) if part
        )
        sents = extract_sentences(combined_text)
        sent_tok_lists: List[List[str]] = []
        tf_counter: Counter[str] = Counter()
        for sent in sents:
            toks = tokenize_text(sent)
            if not toks:
                continue
            sent_tok_lists.append(toks)
            tf_counter.update(toks)
            all_needed_terms.update(toks)

        if tf_counter:
            seed_sentences_tokens.append((d, w_d, sent_tok_lists, tf_counter))

    if not seed_sentences_tokens:
        return []

    term_stats = _load_term_stats(conn, all_needed_terms)
    query_idf = {q: term_stats[q][1] for q in query_set if q in term_stats and term_stats[q][0] > 0}

    # Best activation per candidate bridge term
    # term -> (a_r(t), idf, df, source_passage_id)
    best_activation: Dict[str, Tuple[float, float, int, str]] = {}

    for d, w_d, sent_tok_lists, tf_counter in seed_sentences_tokens:
        pid = d["passage_id"]
        # Compute sentence-level query link g_q(t, d)
        g_q_map: Dict[str, float] = {}
        for toks in sent_tok_lists:
            tok_set = set(toks)
            q_link = sum(query_idf.get(v, 0.0) for v in (tok_set & query_set))
            for t in tok_set:
                prev = g_q_map.get(t)
                if prev is None or q_link > prev:
                    g_q_map[t] = q_link

        for t, tf_val in tf_counter.items():
            if t in query_set or t in used_bridge_terms:
                continue
            if len(t) < 2:
                continue
            stats = term_stats.get(t)
            if not stats:
                continue
            df, idf = stats
            # A hypergraph bridge term must appear in >= 2 passages (df == 1 only occurs
            # inside the seed passage itself and can never retrieve any unvisited passage).
            if df < 2 or not math.isfinite(idf) or idf <= 0.0:
                continue
            # Filter ultra-ubiquitous terms in larger corpora (>50% of all passages)
            if total_passages >= 20 and df > int(total_passages * 0.5):
                continue

            g_q = g_q_map.get(t, 0.0)
            phi = (1.0 + math.log(float(tf_val))) * idf * (1.0 + g_q)
            act = w_d * phi
            if not math.isfinite(act) or act <= 0.0:
                continue

            existing = best_activation.get(t)
            if existing is None or act > existing[0] or (act == existing[0] and pid < existing[3]):
                best_activation[t] = (act, idf, df, pid)

    ranked = sorted(
        best_activation.items(),
        key=lambda item: (-item[1][0], -item[1][1], -len(item[0]), item[0]),
    )[:L]

    return [
        {
            "term": term,
            "activation": round(act, 4),
            "idf": round(idf, 4),
            "df": df,
            "source_passage_id": src_pid,
        }
        for term, (act, idf, df, src_pid) in ranked
    ]


# ---------------------------------------------------------------------------
# Stage 4: Paper Eq. 4 Per-Term FTS5 Retrieval + Rank-by-Rank Interleaving
# ---------------------------------------------------------------------------


def _expand_via_bridge_terms(
    conn: sqlite3.Connection,
    bridge_terms: List[Dict[str, Any]],
    visited_ids: set[str],
    *,
    B: int,
    hop: int,
    doc_types: Optional[Sequence[str]] = None,
    category: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Retrieve unvisited passages per bridge term and merge via Rank-by-Rank Interleaving."""
    if not bridge_terms or B <= 0:
        return []

    per_term_limit = max(8, B)
    per_term_lists: List[Tuple[Dict[str, Any], List[Dict[str, Any]]]] = []
    for bt in bridge_terms:
        term = bt["term"]
        hits = _query_fts_passages(
            conn,
            _fts_quote_term(term),
            limit=per_term_limit,
            exclude_ids=visited_ids,
            doc_types=doc_types,
            category=category,
        )
        if hits:
            per_term_lists.append((bt, hits))

    if not per_term_lists:
        return []

    interleaved: List[Dict[str, Any]] = []
    selected_ids: set[str] = set()
    max_depth = max(len(hits) for _, hits in per_term_lists)

    for rank_idx in range(max_depth):
        for bt, hits in per_term_lists:
            if rank_idx >= len(hits):
                continue
            cand = hits[rank_idx]
            pid = cand["passage_id"]
            if pid in selected_ids or pid in visited_ids:
                continue
            selected_ids.add(pid)
            cand_copy = dict(cand)
            cand_copy["hop"] = hop + 1
            cand_copy["matched_bridge_term"] = bt["term"]
            cand_copy["bridge_activation"] = bt["activation"]
            interleaved.append(cand_copy)
            if len(interleaved) >= B:
                return interleaved

    return interleaved


# ---------------------------------------------------------------------------
# Public Read-Only Retrieval API
# ---------------------------------------------------------------------------


def sag2_search(
    question: str,
    prior_evidence: Optional[List[str]] = None,
    *,
    B: int = DEFAULT_B,
    K: int = DEFAULT_K,
    L: int = DEFAULT_L,
    F: int = DEFAULT_F,
    H: int = DEFAULT_H,
    top_k: int = DEFAULT_TOP_K,
    doc_types: Optional[Sequence[str]] = None,
    category: Optional[str] = None,
    data_dir: Optional[str | Path] = None,
    custom_scorer: Optional[Callable[[str, List[Dict[str, Any]], List[str]], Dict[str, float]]] = None,
) -> Dict[str, Any]:
    """Run full 5-stage SAG2 multi-hop retrieval (arXiv:2610.22588v2 Algorithm 1).

    Returns:
      {
        "query": str,
        "evidence": [...],
        "sag2_trace": {
          "scorer_backend": ...,
          "hop1_count": ...,
          "hop1_seeds": [...],
          "activated_bridge_terms": [...],
          "hop2_discoveries": [...],
          "final_evidence": [...],
          "latency_ms": ...,
          ...
        }
      }
    """
    t0 = time.perf_counter()
    clean_q = (question or "").strip()
    prior_list = [str(x).strip() for x in (prior_evidence or []) if str(x).strip()]

    empty_trace: Dict[str, Any] = {
        "query": clean_q,
        "query_terms": [],
        "scorer_backend": "bm25-fallback",
        "jev_model": JEV_MODEL,
        "fallback_reason": None,
        "params": {"B": B, "K": K, "L": L, "F": F, "H": H},
        "hop1_count": 0,
        "hop1_seeds": [],
        "activated_bridge_terms": [],
        "hop2_count": 0,
        "hop2_discoveries": [],
        "final_evidence": [],
        "latency_ms": 0,
    }
    if not clean_q:
        return {"query": clean_q, "evidence": [], "sag2_trace": empty_trace}

    db_path = get_sag2_db_path(data_dir)
    if not db_path.is_file():
        empty_trace["fallback_reason"] = "corpus_not_built"
        empty_trace["latency_ms"] = int((time.perf_counter() - t0) * 1000)
        return {"query": clean_q, "evidence": [], "sag2_trace": empty_trace}

    query_terms = tokenize_text(clean_q)
    if not query_terms:
        # Fallback: keep raw alphanumeric/CJK segments if every word was a stopword
        query_terms = [
            t
            for t in re.findall(r"[a-z0-9\-_.+]{2,}|[\u4e00-\u9fff]+", clean_q.lower())
            if _HAS_ALNUM_OR_CJK_RE.search(t)
        ]

    dedup_query_terms = list(dict.fromkeys(query_terms))
    empty_trace["query_terms"] = dedup_query_terms
    if not dedup_query_terms:
        empty_trace["latency_ms"] = int((time.perf_counter() - t0) * 1000)
        return {"query": clean_q, "evidence": [], "sag2_trace": empty_trace}

    try:
        conn = _open_readonly_db(db_path)
    except (FileNotFoundError, sqlite3.DatabaseError) as exc:
        logger.warning("SAG2 unable to open read-only corpus DB %s: %s", db_path, exc)
        empty_trace["fallback_reason"] = "corpus_unreadable"
        empty_trace["latency_ms"] = int((time.perf_counter() - t0) * 1000)
        return {"query": clean_q, "evidence": [], "sag2_trace": empty_trace}
    try:
        total_passages = _get_total_passages(conn)
        if total_passages <= 0:
            empty_trace["latency_ms"] = int((time.perf_counter() - t0) * 1000)
            return {"query": clean_q, "evidence": [], "sag2_trace": empty_trace}

        # ---- Stage 1: FTS5 BM25(2.0, 2.0, 1.0) lexical candidate pool C_0 ----
        fts_query = _build_fts_or_query(dedup_query_terms, max_terms=24)
        c0 = _query_fts_passages(
            conn,
            fts_query,
            limit=B,
            doc_types=doc_types,
            category=category,
        )
        if not c0:
            empty_trace["latency_ms"] = int((time.perf_counter() - t0) * 1000)
            return {"query": clean_q, "evidence": [], "sag2_trace": empty_trace}

        rho: Dict[str, int] = {}
        passage_by_id: Dict[str, Dict[str, Any]] = {}
        for idx, p in enumerate(c0, start=1):
            p["hop"] = 1
            p["matched_bridge_term"] = None
            p["bridge_activation"] = 0.0
            rho[p["passage_id"]] = idx
            passage_by_id[p["passage_id"]] = p

        protected_ids = [p["passage_id"] for p in c0[:F]]
        visited_ids: set[str] = set(passage_by_id.keys())

        # ---- Stage 2: Shared-context Decision Scorer on C_0 ----
        s0, backend_used, fallback_reason = _score_candidates(
            clean_q,
            c0,
            prior_list,
            custom_scorer=custom_scorer,
        )

        def _rank_sort_key(
            p: Dict[str, Any], scores_map: Dict[str, float]
        ) -> Tuple[float, float, int, int, int, str]:
            pid = str(p.get("passage_id") or "")
            sc = round(_safe_float(scores_map.get(pid, 0.0), 0.0), 6)
            rrf = 1.0 / (60.0 + float(rho.get(pid, 1000)))
            return (
                -sc,
                -rrf,
                _DOC_TYPE_PRIORITY.get(str(p.get("doc_type") or ""), 99),
                _safe_int(p.get("doc_id"), 0) or 0,
                _safe_int(p.get("chunk_index"), 0) or 0,
                pid,
            )

        c0_sorted = sorted(c0, key=lambda p: _rank_sort_key(p, s0))
        seeds = c0_sorted[:K]
        expanded_seed_ids: set[str] = {p["passage_id"] for p in seeds}
        accumulated_seeds: List[Dict[str, Any]] = list(seeds)

        hop1_seeds_trace = [
            {
                "passage_id": p["passage_id"],
                "doc_type": p["doc_type"],
                "doc_id": p["doc_id"],
                "title": p["title"],
                "url": p["url"],
                "bm25_rank": rho.get(p["passage_id"], 0),
                "score": round(s0.get(p["passage_id"], 0.0), 4),
            }
            for p in seeds
        ]

        # ---- Stage 3 & Stage 4: Local Hypergraph Multi-Hop Expansion ----
        used_bridge_terms: set[str] = set()
        all_bridge_terms_trace: List[Dict[str, Any]] = []
        all_hop_discoveries: List[Dict[str, Any]] = []

        current_seeds = seeds
        current_scores = dict(s0)

        for hop_idx in range(1, max(0, int(H)) + 1):
            bridge_terms = _activate_bridge_terms(
                conn,
                current_seeds,
                current_scores,
                dedup_query_terms,
                used_bridge_terms,
                L=L,
                total_passages=total_passages,
            )
            if not bridge_terms:
                break

            for bt in bridge_terms:
                used_bridge_terms.add(bt["term"])
            all_bridge_terms_trace.extend(bridge_terms)

            hop_candidates = _expand_via_bridge_terms(
                conn,
                bridge_terms,
                visited_ids,
                B=B,
                hop=hop_idx,
                doc_types=doc_types,
                category=category,
            )
            if not hop_candidates:
                break

            for offset_idx, hc in enumerate(hop_candidates, start=1):
                pid = hc["passage_id"]
                visited_ids.add(pid)
                rho.setdefault(pid, 1000 + hop_idx * 100 + offset_idx)
                passage_by_id[pid] = hc
            all_hop_discoveries.extend(hop_candidates)

            if hop_idx < int(H):
                # Score intermediate hop discoveries to pick next-round unexpanded seeds
                next_prior = prior_list + [
                    f"{p['title']}: {p['body'][:260]}" for p in accumulated_seeds[:3]
                ]
                hop_scores, backend_used, hop_fb = _score_candidates(
                    clean_q,
                    hop_candidates,
                    next_prior,
                    custom_scorer=custom_scorer,
                )
                if hop_fb and not fallback_reason:
                    fallback_reason = hop_fb
                current_scores.update(hop_scores)
                unexpanded = [
                    p
                    for p in sorted(
                        hop_candidates,
                        key=lambda x: _rank_sort_key(x, current_scores),
                    )
                    if p["passage_id"] not in expanded_seed_ids
                ]
                current_seeds = unexpanded[:K]
                for p in current_seeds:
                    expanded_seed_ids.add(p["passage_id"])
                    accumulated_seeds.append(p)

        # ---- Stage 5: Shared-Context Final Rescore ----
        # Combine protected lexical hits P + accumulated seeds A + Hop 2+ discoveries
        final_pool: List[Dict[str, Any]] = []
        seen_pool: set[str] = set()

        def _add_to_pool(items: Iterable[Dict[str, Any]], cap: int) -> None:
            for item in items:
                if len(final_pool) >= cap:
                    return
                pid = item["passage_id"]
                if pid not in seen_pool:
                    seen_pool.add(pid)
                    final_pool.append(item)

        pool_cap = max(B, len(accumulated_seeds) + len(protected_ids) + min(B, 24))
        _add_to_pool(accumulated_seeds, pool_cap)
        _add_to_pool((passage_by_id[pid] for pid in protected_ids if pid in passage_by_id), pool_cap)
        _add_to_pool(all_hop_discoveries, pool_cap)
        _add_to_pool(c0_sorted, min(pool_cap, B))

        if all_hop_discoveries:
            stage5_prior = prior_list + [
                f"[Hop1 Seed] {p['title']}: {p['body'][:260]}" for p in accumulated_seeds[:3]
            ]
            final_scores, final_backend, final_fb = _score_candidates(
                clean_q,
                final_pool,
                stage5_prior,
                custom_scorer=custom_scorer,
                stage1_bm25_cache=s0,
            )
            backend_used = final_backend
            if final_fb and not fallback_reason:
                fallback_reason = final_fb
        else:
            final_scores = dict(s0)

        ranked_final = sorted(
            final_pool,
            key=lambda p: _rank_sort_key(p, final_scores),
        )

        # Build output evidence list (top_k)
        evidence_list: List[Dict[str, Any]] = []
        for p in ranked_final[: max(1, int(top_k))]:
            pid = p["passage_id"]
            evidence_list.append({
                "passage_id": pid,
                "doc_key": p["doc_key"],
                "doc_type": p["doc_type"],
                "doc_id": p["doc_id"],
                "slug": p["slug"],
                "url": p["url"],
                "title": p["title"],
                "heading": p["heading"],
                "category": p["category"],
                "topic_tag": p["topic_tag"],
                "tags": p["tags"],
                "series_key": p["series_key"],
                "lesson_order": p["lesson_order"],
                "published_at": p["published_at"],
                "snippet": p["body"],
                "score": round(final_scores.get(pid, 0.0), 4),
                "hop": int(p.get("hop", 1)),
                "matched_bridge_term": p.get("matched_bridge_term"),
                "is_comment": bool(p.get("is_comment", False)),
            })

        # Trace top Hop 2 discoveries sorted by final score
        hop2_ranked = sorted(
            all_hop_discoveries,
            key=lambda p: _rank_sort_key(p, final_scores),
        )
        hop2_trace = [
            {
                "passage_id": p["passage_id"],
                "doc_type": p["doc_type"],
                "doc_id": p["doc_id"],
                "title": p["title"],
                "url": p["url"],
                "bridge_term": p.get("matched_bridge_term") or "",
                "score": round(final_scores.get(p["passage_id"], 0.0), 4),
            }
            for p in hop2_ranked[:12]
        ]

        final_evidence_trace = [
            {
                "passage_id": ev["passage_id"],
                "doc_type": ev["doc_type"],
                "doc_id": ev["doc_id"],
                "title": ev["title"],
                "url": ev["url"],
                "hop": ev["hop"],
                "score": ev["score"],
                "bridge_term": ev["matched_bridge_term"],
            }
            for ev in evidence_list
        ]

        latency_ms = int((time.perf_counter() - t0) * 1000)
        sag2_trace = {
            "query": clean_q,
            "query_terms": dedup_query_terms,
            "scorer_backend": backend_used,
            "jev_model": JEV_MODEL,
            "fallback_reason": fallback_reason,
            "params": {"B": B, "K": K, "L": L, "F": F, "H": H},
            "hop1_count": len(c0),
            "hop1_seeds": hop1_seeds_trace,
            "activated_bridge_terms": all_bridge_terms_trace[:L],
            "hop2_count": len(all_hop_discoveries),
            "hop2_discoveries": hop2_trace,
            "final_evidence": final_evidence_trace,
            "latency_ms": latency_ms,
        }

        return {
            "query": clean_q,
            "evidence": evidence_list,
            "sag2_trace": sag2_trace,
        }
    finally:
        conn.close()


async def asag2_search(
    question: str,
    prior_evidence: Optional[List[str]] = None,
    **kwargs: Any,
) -> Dict[str, Any]:
    """Async wrapper for `sag2_search` using `asyncio.to_thread`."""
    return await asyncio.to_thread(sag2_search, question, prior_evidence, **kwargs)


def sag2_read_document(
    doc_type: str,
    doc_id: int | str,
    offset: int = 0,
    limit: int = 4000,
    *,
    data_dir: Optional[str | Path] = None,
) -> Dict[str, Any]:
    """Read a public document window from `sag2_corpus.db` in strict read-only mode.

    Supports integer `doc_id` or string `slug` (for articles/hotspots).
    """
    dtype = normalize_doc_type(doc_type)
    if not dtype:
        return {"found": False, "error": f"Unsupported doc_type: {doc_type}"}

    db_path = get_sag2_db_path(data_dir)
    if not db_path.is_file():
        return {"found": False, "error": "SAG2 corpus database not built yet"}

    safe_offset = max(0, int(offset or 0))
    safe_limit = max(200, min(20000, int(limit or 4000)))

    conn = _open_readonly_db(db_path)
    try:
        row = None
        try:
            if isinstance(doc_id, int) or (isinstance(doc_id, str) and doc_id.strip().isdigit()):
                row = conn.execute(
                    "SELECT * FROM sag2_documents WHERE doc_type = ? AND doc_id = ?",
                    (dtype, int(str(doc_id).strip())),
                ).fetchone()
            if row is None and isinstance(doc_id, str) and doc_id.strip():
                row = conn.execute(
                    "SELECT * FROM sag2_documents WHERE doc_type = ? AND slug = ?",
                    (dtype, doc_id.strip()),
                ).fetchone()
        except sqlite3.DatabaseError as exc:
            logger.warning("SAG2 read_document query error: %s", exc)
            return {"found": False, "doc_type": dtype, "doc_id": doc_id, "error": str(exc)}

        if row is None:
            return {"found": False, "doc_type": dtype, "doc_id": doc_id}

        content_md = str(_row_get(row, "content_md") or "")
        total_chars = len(content_md)
        chunk = content_md[safe_offset : safe_offset + safe_limit]
        next_offset = safe_offset + len(chunk)
        tags = _safe_str_list_from_json(_row_get(row, "tags_json"))
        raw_lesson = _row_get(row, "lesson_order")

        return {
            "found": True,
            "doc_key": str(_row_get(row, "doc_key") or ""),
            "doc_type": str(_row_get(row, "doc_type") or dtype),
            "doc_id": _safe_int(_row_get(row, "doc_id"), 0) or 0,
            "slug": _row_get(row, "slug"),
            "url": str(_row_get(row, "url") or ""),
            "title": str(_row_get(row, "title") or ""),
            "summary": _row_get(row, "summary") or "",
            "category": _row_get(row, "category"),
            "topic_tag": _row_get(row, "topic_tag"),
            "tags": tags,
            "series_key": _row_get(row, "series_key"),
            "series_title": _row_get(row, "series_title"),
            "lesson_order": _safe_int(raw_lesson, None) if raw_lesson is not None else None,
            "difficulty_level": _row_get(row, "difficulty_level"),
            "published_at": _row_get(row, "published_at"),
            "total_chars": total_chars,
            "offset": safe_offset,
            "limit": safe_limit,
            "has_more": next_offset < total_chars,
            "next_offset": next_offset if next_offset < total_chars else None,
            "content": chunk,
        }
    finally:
        conn.close()


def sag2_corpus_map(
    doc_type: Optional[str] = None,
    category: Optional[str] = None,
    limit: int = 30,
    *,
    series_key: Optional[str] = None,
    sort_by: str = "latest",
    data_dir: Optional[str | Path] = None,
) -> Dict[str, Any]:
    """Browse the public knowledge corpus map: counts, categories, learning paths, and top items."""
    empty_map: Dict[str, Any] = {
        "total_documents": 0,
        "doc_type_counts": {},
        "categories": [],
        "learning_paths": [],
        "items": [],
    }
    db_path = get_sag2_db_path(data_dir)
    if not db_path.is_file():
        return empty_map

    dtype = normalize_doc_type(doc_type) if doc_type else None
    safe_limit = max(1, min(100, int(limit or 30)))

    conn = _open_readonly_db(db_path)
    try:
        try:
            type_rows = conn.execute(
                "SELECT doc_type, COUNT(*) AS cnt FROM sag2_documents GROUP BY doc_type"
            ).fetchall()
            doc_type_counts = {str(r["doc_type"]): int(r["cnt"]) for r in type_rows}
            total_documents = sum(doc_type_counts.values())

            cat_where = ["category IS NOT NULL", "category != ''"]
            cat_params: List[Any] = []
            if dtype:
                cat_where.append("doc_type = ?")
                cat_params.append(dtype)
            cat_rows = conn.execute(
                f"SELECT category, COUNT(*) AS cnt FROM sag2_documents "
                f"WHERE {' AND '.join(cat_where)} "
                f"GROUP BY category ORDER BY cnt DESC, category ASC LIMIT 50",
                cat_params,
            ).fetchall()
            categories = [{"name": str(r["category"]), "count": int(r["cnt"])} for r in cat_rows]

            lp_rows = conn.execute(
                "SELECT series_key, COALESCE(MAX(series_title), series_key) AS series_title, "
                "COUNT(*) AS lesson_count "
                "FROM sag2_documents "
                "WHERE doc_type = 'hotspot' AND series_key IS NOT NULL AND series_key != '' "
                "GROUP BY series_key ORDER BY lesson_count DESC, series_key ASC"
            ).fetchall()
            learning_paths = [
                {
                    "series_key": str(r["series_key"]),
                    "series_title": str(r["series_title"]),
                    "lesson_count": int(r["lesson_count"]),
                }
                for r in lp_rows
            ]

            where_clauses: List[str] = ["1=1"]
            params: List[Any] = []
            if dtype:
                where_clauses.append("doc_type = ?")
                params.append(dtype)
            if category and category.strip():
                cat_clean = category.strip()
                where_clauses.append("(category = ? OR topic_tag = ?)")
                params.extend([cat_clean, cat_clean])
            if series_key and series_key.strip():
                where_clauses.append("series_key = ?")
                params.append(series_key.strip())

            sort_key = (sort_by or "latest").strip().lower()
            if series_key and series_key.strip():
                order_sql = "COALESCE(lesson_order, 999999) ASC, doc_id ASC"
            elif sort_key == "popular":
                order_sql = "view_count DESC, like_count DESC, heat_score DESC, published_at DESC, doc_id ASC"
            elif sort_key in ("heat", "score"):
                order_sql = "heat_score DESC, published_at DESC, doc_id DESC"
            else:
                order_sql = "COALESCE(published_at, updated_at, '') DESC, doc_id DESC"

            item_rows = conn.execute(
                f"SELECT doc_type, doc_id, slug, url, title, summary, category, topic_tag, "
                f"tags_json, series_key, lesson_order, heat_score, view_count, published_at "
                f"FROM sag2_documents WHERE {' AND '.join(where_clauses)} "
                f"ORDER BY {order_sql} LIMIT ?",
                [*params, safe_limit],
            ).fetchall()
        except sqlite3.DatabaseError as exc:
            logger.warning("SAG2 corpus_map query error: %s", exc)
            return empty_map

        items = [
            {
                "doc_type": str(_row_get(r, "doc_type") or ""),
                "doc_id": _safe_int(_row_get(r, "doc_id"), 0) or 0,
                "slug": _row_get(r, "slug"),
                "url": str(_row_get(r, "url") or ""),
                "title": str(_row_get(r, "title") or ""),
                "summary": str(_row_get(r, "summary") or "")[:240],
                "category": _row_get(r, "category"),
                "topic_tag": _row_get(r, "topic_tag"),
                "tags": _safe_str_list_from_json(_row_get(r, "tags_json")),
                "series_key": _row_get(r, "series_key"),
                "lesson_order": _safe_int(_row_get(r, "lesson_order"), None)
                if _row_get(r, "lesson_order") is not None
                else None,
                "heat_score": _safe_float(_row_get(r, "heat_score"), 0.0),
                "view_count": _safe_int(_row_get(r, "view_count"), 0) or 0,
                "published_at": _row_get(r, "published_at"),
            }
            for r in item_rows
        ]

        return {
            "total_documents": total_documents,
            "doc_type_counts": doc_type_counts,
            "categories": categories,
            "learning_paths": learning_paths,
            "items": items,
        }
    finally:
        conn.close()


def sag2_site_analytics(*, data_dir: Optional[str | Path] = None) -> Dict[str, Any]:
    """Read anonymized site analytics snapshot (admin workspace tool; zero PII)."""
    root = get_sag2_data_dir(data_dir)
    snap_path = root / ANALYTICS_SNAPSHOT_FILENAME
    if snap_path.is_file():
        try:
            data = json.loads(snap_path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except Exception as exc:
            logger.warning("Failed reading %s: %s", snap_path, exc)

    # Read-only aggregate fallback from sag2_corpus.db if snapshot JSON isn't present
    db_path = get_sag2_db_path(data_dir)
    if not db_path.is_file():
        return {"generated_at": None, "totals": {}, "note": "SAG2 corpus not built yet"}

    conn = _open_readonly_db(db_path)
    try:
        try:
            type_rows = conn.execute(
                "SELECT doc_type, COUNT(*) AS cnt FROM sag2_documents GROUP BY doc_type"
            ).fetchall()
            counts = {str(r["doc_type"]): int(r["cnt"]) for r in type_rows}
            total_passages = _get_total_passages(conn)
            try:
                vocab_row = conn.execute("SELECT COUNT(*) AS cnt FROM sag2_term_stats").fetchone()
                vocab_size = _safe_int(vocab_row["cnt"], 0) or 0 if vocab_row else 0
            except sqlite3.DatabaseError:
                vocab_size = 0

            hs_cats = conn.execute(
                "SELECT category AS name, COUNT(*) AS count FROM sag2_documents "
                "WHERE doc_type = 'hotspot' AND category IS NOT NULL AND category != '' "
                "GROUP BY category ORDER BY count DESC, name ASC"
            ).fetchall()
            top_hs = conn.execute(
                "SELECT doc_id AS id, title, url, category, heat_score, review_score, published_at "
                "FROM sag2_documents WHERE doc_type = 'hotspot' "
                "ORDER BY heat_score DESC, doc_id DESC LIMIT 10"
            ).fetchall()
            top_art = conn.execute(
                "SELECT doc_id AS id, slug, title, url, category, view_count, like_count, published_at "
                "FROM sag2_documents WHERE doc_type = 'article' "
                "ORDER BY view_count DESC, doc_id DESC LIMIT 10"
            ).fetchall()
        except sqlite3.DatabaseError as exc:
            logger.warning("SAG2 site_analytics fallback query error: %s", exc)
            return {"generated_at": None, "totals": {}, "note": "SAG2 corpus schema unavailable"}

        return {
            "generated_at": None,
            "totals": {
                "articles": counts.get("article", 0),
                "hotspots": counts.get("hotspot", 0),
                "prompts": counts.get("prompt", 0),
                "forum_threads": counts.get("forum", 0),
                "total_documents": sum(counts.values()),
                "total_passages": total_passages,
                "vocab_size": vocab_size,
            },
            "hotspot_categories": [dict(r) for r in hs_cats],
            "top_hotspots_by_heat": [dict(r) for r in top_hs],
            "top_articles_by_views": [dict(r) for r in top_art],
        }
    finally:
        conn.close()


def get_sag2_status(*, data_dir: Optional[str | Path] = None) -> Dict[str, Any]:
    """Return SAG2 corpus health, index statistics, and Jev scorer readiness."""
    root = get_sag2_data_dir(data_dir)
    db_path = root / CORPUS_DB_FILENAME
    docs_dir = root / "docs"
    snap_path = root / ANALYTICS_SNAPSHOT_FILENAME

    status: Dict[str, Any] = {
        "ready": False,
        "data_dir": str(root),
        "db_path": str(db_path),
        "db_exists": db_path.is_file(),
        "db_size_bytes": db_path.stat().st_size if db_path.is_file() else 0,
        "docs_dir_exists": docs_dir.is_dir(),
        "analytics_snapshot_exists": snap_path.is_file(),
        "schema_version": None,
        "built_at": None,
        "updated_at": None,
        "total_documents": 0,
        "total_passages": 0,
        "vocab_size": 0,
        "doc_counts": {},
        "jev_configured": bool(os.getenv("JEV_API_KEY", "").strip()),
        "jev_model": JEV_MODEL,
    }

    if not db_path.is_file():
        return status

    try:
        conn = _open_readonly_db(db_path)
        try:
            meta_rows = conn.execute("SELECT key, value FROM sag2_meta").fetchall()
            meta = {str(r["key"]): str(r["value"]) for r in meta_rows}
            status["schema_version"] = meta.get("schema_version")
            status["built_at"] = meta.get("built_at")
            status["updated_at"] = meta.get("updated_at")
            status["total_documents"] = _safe_int(meta.get("total_documents"), 0) or 0
            status["total_passages"] = _safe_int(meta.get("total_passages"), 0) or 0
            status["vocab_size"] = _safe_int(meta.get("vocab_size"), 0) or 0
            doc_counts = _safe_json_loads(meta.get("doc_counts_json"), {})
            status["doc_counts"] = doc_counts if isinstance(doc_counts, dict) else {}
            status["ready"] = True
        finally:
            conn.close()
    except Exception as exc:
        status["error"] = str(exc)

    return status
