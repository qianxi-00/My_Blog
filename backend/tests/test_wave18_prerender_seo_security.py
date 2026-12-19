"""Wave 18 Backend Tests: Modular Prerender Helpers, LaTeX Backslash Immunity & SEO/JSON-LD XSS Hardening.

Covers:
1. LaTeX backslash immunity in `build_seo_html`, `materialize_hotspot`, and `materialize_article`:
   - Titles & summaries containing `\\hat{v}`, `\\alpha`, `\\1`, `\\g<0>`, `\\u`, `\\x`, `\\N{...}`
     never raise `re.error` and preserve exact formulas in meta tags & JSON-LD.
2. Stored-XSS hardening in HTML shell & JSON-LD:
   - Titles & summaries containing `</script><script>alert(1)</script>`, `</SCRIPT>`,
     `<!-- evil -->`, `" onclick="alert(2)`, `' onfocus='alert(3)` cannot break out of
     `<script type="application/ld+json">` or any `<meta>` / `<link>` attribute.
   - Unsafe `image_url` (`javascript:...`) falls back to site logo; unsafe tags inside
     `rendered_html` are stripped by defense-in-depth sanitization.
3. Exact Canonical URL, OpenGraph, and Schema.org `TechArticle` JSON-LD:
   - Both `/articles/{id}` and `/hotspots/{id}` static SEO HTML shells (using both fallback
     template and real `frontend/index.html` containing a root canonical tag) emit
     EXACTLY ONE `<link rel="canonical" href="https://blog.qianxi7988.me/...">`,
     matching `og:url`, `og:type="article"`, and RFC 8259 valid `TechArticle` JSON-LD.
4. Modularity & 100% backward-compatibility contract:
   - `prerender_helpers.py` is stdlib-only (zero SQLAlchemy/FastAPI imports, zero DB writes).
   - `prerender_service.py` is significantly slimmed while preserving all legacy symbols.
"""

from __future__ import annotations

import ast
import asyncio
import gzip
import json
import os
import sys
from contextlib import asynccontextmanager
from datetime import date, datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
from typing import Any, Dict, List, Tuple

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.database import Base
from app.core.security import get_password_hash
from app.models.article import Article, Tag
from app.models.hot_topic import HotTopic
from app.models.user import User
from app.services import prerender_helpers, prerender_service


class _HeadAndSecurityInspector(HTMLParser):
    """Parse generated HTML shell to inspect tags, attributes, canonical links, and JSON-LD."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.meta_tags: List[Dict[str, str]] = []
        self.canonical_hrefs: List[str] = []
        self.scripts: List[Tuple[Dict[str, str], str]] = []
        self.dangerous_attrs: List[Tuple[str, str, str]] = []
        self.titles: List[str] = []
        self._in_title = False
        self._title_buf: List[str] = []
        self._in_script = False
        self._script_attrs: Dict[str, str] = {}
        self._script_buf: List[str] = []

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, str | None]]) -> None:
        lower = tag.lower()
        attr_dict = {k.lower(): (v or "") for k, v in attrs if k}

        for k, v in attr_dict.items():
            if k.startswith("on"):
                self.dangerous_attrs.append((lower, k, v))

        if lower == "meta":
            self.meta_tags.append(attr_dict)
        elif lower == "link" and attr_dict.get("rel", "").lower() == "canonical":
            self.canonical_hrefs.append(attr_dict.get("href", ""))
        elif lower == "title":
            self._in_title = True
            self._title_buf = []
        elif lower == "script":
            self._in_script = True
            self._script_attrs = attr_dict
            self._script_buf = []

    def handle_startendtag(self, tag: str, attrs: List[Tuple[str, str | None]]) -> None:
        self.handle_starttag(tag, attrs)
        if tag.lower() == "script" and self._in_script:
            self.scripts.append((self._script_attrs, "".join(self._script_buf)))
            self._in_script = False

    def handle_endtag(self, tag: str) -> None:
        lower = tag.lower()
        if lower == "title" and self._in_title:
            self.titles.append("".join(self._title_buf))
            self._in_title = False
        elif lower == "script" and self._in_script:
            self.scripts.append((self._script_attrs, "".join(self._script_buf)))
            self._in_script = False

    def handle_data(self, data: str) -> None:
        if self._in_title:
            self._title_buf.append(data)
        if self._in_script:
            self._script_buf.append(data)


def _inspect_html(raw_html: str) -> _HeadAndSecurityInspector:
    parser = _HeadAndSecurityInspector()
    parser.feed(raw_html)
    parser.close()
    return parser


def _find_meta(inspector: _HeadAndSecurityInspector, attr_name: str, attr_value: str) -> List[str]:
    return [
        m.get("content", "")
        for m in inspector.meta_tags
        if m.get(attr_name, "").lower() == attr_value.lower()
    ]


def _extract_json_ld_blocks(inspector: _HeadAndSecurityInspector) -> List[Tuple[str, Dict[str, Any]]]:
    blocks: List[Tuple[str, Dict[str, Any]]] = []
    for attrs, body in inspector.scripts:
        if attrs.get("type", "").lower() == "application/ld+json":
            blocks.append((body, json.loads(body)))
    return blocks


@asynccontextmanager
async def _isolated_db(tmp_path: Path, name: str = "wave18_prerender.db"):
    db_file = tmp_path / name
    engine = create_async_engine(
        f"sqlite+aiosqlite:///{db_file}",
        connect_args={"check_same_thread": False},
    )
    session_maker = async_sessionmaker(
        engine,
        class_=AsyncSession,
        expire_on_commit=False,
        autocommit=False,
        autoflush=False,
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    prev_sag2 = os.environ.get("SAG2_DISABLE_AUTO_SYNC")
    prev_py = os.environ.get("PRERENDER_FORCE_PYTHON")
    os.environ["SAG2_DISABLE_AUTO_SYNC"] = "1"
    os.environ["PRERENDER_FORCE_PYTHON"] = "1"
    try:
        yield session_maker
    finally:
        if prev_sag2 is None:
            os.environ.pop("SAG2_DISABLE_AUTO_SYNC", None)
        else:
            os.environ["SAG2_DISABLE_AUTO_SYNC"] = prev_sag2
        if prev_py is None:
            os.environ.pop("PRERENDER_FORCE_PYTHON", None)
        else:
            os.environ["PRERENDER_FORCE_PYTHON"] = prev_py
        await engine.dispose()


def test_latex_backslash_sequences_never_crash_prerender(tmp_path: Path):
    """验证标题与摘要包含 \\hat{v}、\\alpha、\\1、\\u、\\x、\\g<0> 等反斜杠序列时零 re.error 崩溃。"""
    tricky_title = r"Flow Matching 速度场 $\hat{v}_\theta(x_t, t)$ 与 \alpha \1 \g<0> \u \x 稳定性"
    tricky_desc = (
        r"深入推导 **\hat{v}_t = \alpha \cdot \1 + \u003c + \x27 + \N{GREEK SMALL LETTER ALPHA}** "
        r"在高维潜空间中的收敛界，避免 `re.sub` 反斜杠转义异常。"
    )

    # 同时测试默认兜底模板、真实生产 frontend/index.html 模板、极简无 meta 模板
    templates = {
        "fallback": None,
        "prod_index": (REPO_ROOT / "frontend" / "index.html").read_text(encoding="utf-8"),
        "minimal": "<!DOCTYPE html><html><head></head><body><div id=\"root\"></div></body></html>",
    }

    for mode, tpl_text in templates.items():
        base_dir = tmp_path / f"tpl_{mode}"
        if tpl_text is not None:
            tpl_file = base_dir / "_template" / "index.html"
            tpl_file.parent.mkdir(parents=True, exist_ok=True)
            tpl_file.write_text(tpl_text, encoding="utf-8")

        html_bytes = prerender_service.build_seo_html(
            base_dir=base_dir,
            title=tricky_title,
            description=tricky_desc,
            canonical_path="/hotspots/9001",
            rendered_html=r"<p>公式 $\hat{v}_t$ 与 \1 \u \x 渲染正常。</p>",
            published_iso="2026-12-20T00:00:00+00:00",
            category="AI模型",
            tags=[r"\hat{v}", "Flow-Matching", r"\1"],
        )
        html_text = html_bytes.decode("utf-8")
        inspector = _inspect_html(html_text)

        assert len(inspector.titles) == 1, f"{mode}: 应仅含一个 <title>"
        assert r"\hat{v}" in inspector.titles[0]
        assert r"\1" in inspector.titles[0]
        assert r"\u" in inspector.titles[0]
        assert r"\x" in inspector.titles[0]

        descs = _find_meta(inspector, "name", "description")
        assert len(descs) == 1 and r"\hat{v}_t" in descs[0] and r"\1" in descs[0]

        og_titles = _find_meta(inspector, "property", "og:title")
        og_descs = _find_meta(inspector, "property", "og:description")
        og_urls = _find_meta(inspector, "property", "og:url")
        og_types = _find_meta(inspector, "property", "og:type")
        assert len(og_titles) == 1 and r"\hat{v}" in og_titles[0]
        assert len(og_descs) == 1 and r"\alpha" in og_descs[0]
        assert og_urls == ["https://blog.qianxi7988.me/hotspots/9001"]
        assert og_types == ["article"]
        assert inspector.canonical_hrefs == ["https://blog.qianxi7988.me/hotspots/9001"]

        ld_blocks = _extract_json_ld_blocks(inspector)
        assert len(ld_blocks) == 1
        _raw_ld, parsed_ld = ld_blocks[0]
        assert parsed_ld["@type"] == "TechArticle"
        assert parsed_ld["headline"] == tricky_title
        assert r"\hat{v}_t" in parsed_ld["description"]
        assert parsed_ld["url"] == "https://blog.qianxi7988.me/hotspots/9001"


def test_seo_html_and_json_ld_block_stored_xss_completely(tmp_path: Path):
    """验证标题/摘要/正文含 </script><script>alert(1)</script>、<!-- 与 \" onclick=\" 时 100% 零 XSS 逃逸。"""
    evil_title = '漏洞分析 </script><script>alert(1)</script> </SCRIPT> " onclick="alert(2)" \' onfocus=\'alert(3)'
    evil_desc = '<!-- comment --> </script><script>alert(4)</script> " onmouseover="alert(5)" & <b>raw</b>'
    evil_body = (
        '<p>安全正文</p>'
        '<script>alert("body-xss")</script>'
        '<img src="https://cdn.example.com/ok.png" onerror="alert(6)" />'
        '<a href="javascript:alert(7)" onclick="alert(8)">link</a>'
    )

    # 先验证 safe_json_ld 纯函数严格转义 + RFC 8259 可逆解析
    ld_raw = prerender_helpers.safe_json_ld({
        "headline": evil_title,
        "description": evil_desc,
        "line_sep": "a\u2028b\u2029c",
    })
    assert "</script>" not in ld_raw.lower()
    assert "<script" not in ld_raw.lower()
    assert "<!--" not in ld_raw
    assert "-->" not in ld_raw
    assert "<" not in ld_raw and ">" not in ld_raw and "&" not in ld_raw
    assert "\u2028" not in ld_raw and "\u2029" not in ld_raw
    roundtrip = json.loads(ld_raw)
    assert roundtrip["headline"] == evil_title
    assert roundtrip["description"] == evil_desc
    assert roundtrip["line_sep"] == "a\u2028b\u2029c"

    # 再验证完整 build_seo_html 输出（使用默认兜底模板，无内联业务脚本，便于全文档断言）
    html_bytes = prerender_service.build_seo_html(
        base_dir=tmp_path / "empty-tpl",
        title=evil_title,
        description=evil_desc,
        canonical_path="/articles/404",
        rendered_html=evil_body,
        image_url="javascript:alert(9)",
        tags=['</script><script>alert(10)</script>', '" onclick="alert(11)'],
    )
    html_text = html_bytes.decode("utf-8")

    # 原始文本绝不能出现可执行的闭合或注入片段
    assert "</script><script>" not in html_text.lower()
    assert "<script>alert" not in html_text.lower()
    assert 'alert("body-xss")' not in html_text
    assert "javascript:alert" not in html_text.lower()

    # HTMLParser 结构级断言：全页面零 on* 事件属性，且仅含 1 个 application/ld+json 脚本
    inspector = _inspect_html(html_text)
    assert inspector.dangerous_attrs == [], f"检测到未转义的危险事件属性: {inspector.dangerous_attrs}"
    assert len(inspector.scripts) == 1, f"存在意外的 <script> 逃逸标签: {inspector.scripts}"
    script_attrs, script_body = inspector.scripts[0]
    assert script_attrs.get("type") == "application/ld+json"
    assert "</script" not in script_body.lower()
    assert "<!--" not in script_body
    assert "<" not in script_body and ">" not in script_body

    parsed_ld = json.loads(script_body)
    assert parsed_ld["@context"] == "https://schema.org"
    assert parsed_ld["@type"] == "TechArticle"
    assert parsed_ld["headline"] == evil_title
    assert parsed_ld["image"] == "https://blog.qianxi7988.me/logo.png"

    # 不安全 image_url 必须回落到站点默认 logo
    assert _find_meta(inspector, "property", "og:image") == ["https://blog.qianxi7988.me/logo.png"]
    assert "安全正文" in html_text


def test_materialize_article_and_hotspot_emit_exact_canonical_og_and_tech_article(tmp_path: Path):
    """端到端验证 materialize_article、materialize_hotspot 与 refresh_static_hotspot_metadata 的精确 Canonical、og:url 与 TechArticle JSON-LD。"""

    async def _run() -> None:
        static_dir = tmp_path / "static-cache"
        # 挂载真实生产 frontend/index.html（本身已含根路径 canonical），验证不会出现重复 canonical！
        prod_tpl = (REPO_ROOT / "frontend" / "index.html").read_text(encoding="utf-8")
        tpl_target = static_dir / "_template" / "index.html"
        tpl_target.parent.mkdir(parents=True, exist_ok=True)
        tpl_target.write_text(prod_tpl, encoding="utf-8")

        async with _isolated_db(tmp_path, "wave18_e2e.db") as sm:
            now = datetime.now(timezone.utc)
            async with sm() as db:
                pw_hash = await get_password_hash("Pass123456!")
                author = User(
                    username="qianxi_w18",
                    email="qianxi-w18@example.com",
                    password_hash=pw_hash,
                    display_name="千禧",
                    role="super_admin",
                    status="active",
                )
                tag = Tag(name="KV-Cache", slug="kv-cache")
                db.add_all([author, tag])
                await db.flush()

                article = Article(
                    title=r"MLA 低秩压缩推导：$\hat{c}_t^{KV}$ 与 \1 工程优化",
                    slug="mla-low-rank-kv-cache-w18",
                    summary=r"拆解 \hat{c}_t^{KV} 与 </script><script>alert(1)</script> 的边界安全处理。",
                    content_md="# 原理推导\n\n公式 $\\hat{c}_t^{KV}$ 与测试正文。",
                    category="AI基础设施",
                    cover_image="/uploads/mla-cover.png",
                    author_id=author.id,
                    status="published",
                    read_time_minutes=10,
                    published_at=now,
                    created_at=now,
                )
                article.tags.append(tag)

                hotspot = HotTopic(
                    topic_date=date(2026, 12, 20),
                    title=r"Titans 快权重更新 $\hat{v}_t$ 深度拆解",
                    slug="titans-fast-weight-w18",
                    summary=r"解析 \alpha \hat{v}_t \1 \u \x 梯度写入与 \" onclick=\"evil() 防御。",
                    analysis_md="## 架构拆解\n![diagram](https://cdn.example.com/titans.png)\n快权重更新细节。",
                    key_points_json={"points": ["测试时梯度记忆"]},
                    heat_score=95.0,
                    review_score=93,
                    status="published",
                    primary_category="AI模型",
                    topic_tag="记忆架构",
                    published_at=now,
                    created_at=now,
                )
                db.add_all([article, hotspot])
                await db.commit()

                await prerender_service.materialize_article(
                    db, article.id, refresh_globals=False, materialize_dir=static_dir
                )
                await prerender_service.materialize_hotspot(
                    db, hotspot.id, refresh_globals=False, refresh_siblings=False, materialize_dir=static_dir
                )

                # 1. 原创文章静态 SEO HTML 壳校验
                art_seo_path = static_dir / "seo" / "articles" / f"{article.id}.html"
                art_seo_gz = static_dir / "seo" / "articles" / f"{article.id}.html.gz"
                assert art_seo_path.is_file() and art_seo_gz.is_file()
                art_html = art_seo_path.read_text(encoding="utf-8")
                assert gzip.decompress(art_seo_gz.read_bytes()).decode("utf-8") == art_html

                expected_art_url = f"https://blog.qianxi7988.me/articles/{article.id}"
                art_insp = _inspect_html(art_html)
                assert art_insp.canonical_hrefs == [expected_art_url]
                assert _find_meta(art_insp, "property", "og:url") == [expected_art_url]
                assert _find_meta(art_insp, "property", "og:type") == ["article"]
                assert _find_meta(art_insp, "property", "og:image") == ["https://blog.qianxi7988.me/uploads/mla-cover.png"]
                assert art_insp.dangerous_attrs == []
                assert "</script><script>" not in art_html.lower()

                art_ld_blocks = _extract_json_ld_blocks(art_insp)
                assert len(art_ld_blocks) == 1
                art_ld_raw, art_ld = art_ld_blocks[0]
                assert "<" not in art_ld_raw and ">" not in art_ld_raw
                assert art_ld["@context"] == "https://schema.org"
                assert art_ld["@type"] == "TechArticle"
                assert art_ld["url"] == expected_art_url
                assert art_ld["mainEntityOfPage"]["@id"] == expected_art_url
                assert art_ld["author"]["name"] == "千禧"
                assert art_ld["publisher"]["@type"] == "Organization"
                assert art_ld["articleSection"] == "AI基础设施"
                assert "KV-Cache" in art_ld["keywords"]

                # 2. 热点文章静态 SEO HTML 壳校验
                hs_seo_path = static_dir / "seo" / "hotspots" / f"{hotspot.id}.html"
                hs_seo_gz = static_dir / "seo" / "hotspots" / f"{hotspot.id}.html.gz"
                assert hs_seo_path.is_file() and hs_seo_gz.is_file()
                hs_html = hs_seo_path.read_text(encoding="utf-8")
                assert gzip.decompress(hs_seo_gz.read_bytes()).decode("utf-8") == hs_html

                expected_hs_url = f"https://blog.qianxi7988.me/hotspots/{hotspot.id}"
                hs_insp = _inspect_html(hs_html)
                assert hs_insp.canonical_hrefs == [expected_hs_url]
                assert _find_meta(hs_insp, "property", "og:url") == [expected_hs_url]
                assert _find_meta(hs_insp, "property", "og:type") == ["article"]
                assert _find_meta(hs_insp, "property", "og:image") == ["https://cdn.example.com/titans.png"]
                assert hs_insp.dangerous_attrs == []

                hs_ld_blocks = _extract_json_ld_blocks(hs_insp)
                assert len(hs_ld_blocks) == 1
                hs_ld_raw, hs_ld = hs_ld_blocks[0]
                assert "<" not in hs_ld_raw and ">" not in hs_ld_raw
                assert hs_ld["@type"] == "TechArticle"
                assert hs_ld["url"] == expected_hs_url
                assert hs_ld["mainEntityOfPage"]["@id"] == expected_hs_url
                assert hs_ld["articleSection"] == "AI模型"

                # 3. 验证 refresh_static_hotspot_metadata(refresh_seo_html=True) 刷新后仍满足上述全部约束
                summary = await prerender_service.refresh_static_hotspot_metadata(
                    db,
                    topic_ids=[hotspot.id],
                    materialize_dir=static_dir,
                    refresh_seo_html=True,
                    refresh_globals=False,
                )
                assert summary["errors"] == 0
                assert summary["seo_refreshed"] == 1
                refreshed_insp = _inspect_html(hs_seo_path.read_text(encoding="utf-8"))
                assert refreshed_insp.canonical_hrefs == [expected_hs_url]
                assert _find_meta(refreshed_insp, "property", "og:url") == [expected_hs_url]
                assert _extract_json_ld_blocks(refreshed_insp)[0][1]["@type"] == "TechArticle"

    asyncio.run(_run())


def test_prerender_helpers_modularity_and_backward_compatibility():
    """验证 prerender_helpers.py 纯函数零 DB 依赖，且 prerender_service.py 显著瘦身并 100% 向后兼容。"""
    helpers_path = BACKEND_DIR / "app" / "services" / "prerender_helpers.py"
    service_path = BACKEND_DIR / "app" / "services" / "prerender_service.py"

    helpers_src = helpers_path.read_text(encoding="utf-8")
    service_lines = service_path.read_text(encoding="utf-8").splitlines()

    # 1. prerender_helpers.py 严禁依赖 SQLAlchemy/FastAPI 或含写库片段
    tree = ast.parse(helpers_src)
    imported_roots = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                imported_roots.add(alias.name.split(".")[0])
        elif isinstance(node, ast.ImportFrom) and node.module:
            imported_roots.add(node.module.split(".")[0])
    for forbidden_dep in ("sqlalchemy", "fastapi", "starlette", "httpx"):
        assert forbidden_dep not in imported_roots, f"prerender_helpers.py 不应导入 {forbidden_dep}"
    for forbidden_sql in ("db.add(", "db.delete(", "db.commit(", "INSERT INTO", "DELETE FROM"):
        assert forbidden_sql not in helpers_src

    # 2. prerender_service.py 显著瘦身（原 2,291 行 -> 抽离后 < 1,900 行）
    assert len(service_lines) < 1900, f"prerender_service.py 瘦身不足，当前 {len(service_lines)} 行"

    # 3. 既有公共与内部符号 100% 向后兼容
    required_symbols = (
        "SITE_ORIGIN",
        "DEFAULT_MATERIALIZE_DIR",
        "get_materialize_dir",
        "_get_seo_template_path",
        "build_heading_id",
        "_allocate_unique_heading_id",
        "strip_leading_frontmatter",
        "normalize_markdown_payload",
        "compute_content_hash",
        "sanitize_rendered_html",
        "render_markdown_full",
        "atomic_write_with_gzip",
        "remove_materialized_file",
        "_dump_json_bytes",
        "_safe_json_ld",
        "safe_json_ld",
        "_dedup_preserve_order",
        "build_seo_html",
        "materialize_hotspot",
        "materialize_article",
        "materialize_global_snapshots",
        "refresh_static_hotspot_metadata",
        "get_series_sibling_ids",
        "refresh_series_siblings",
        "refresh_hotspot_neighbors",
        "_cli_main",
    )
    for sym in required_symbols:
        assert hasattr(prerender_service, sym), f"prerender_service 缺失兼容导出符号: {sym}"

    # 4. Canonical URL 归一化边界用例
    assert prerender_helpers.build_canonical_url("/articles/42") == "https://blog.qianxi7988.me/articles/42"
    assert prerender_helpers.build_canonical_url("hotspots/1370") == "https://blog.qianxi7988.me/hotspots/1370"
    assert (
        prerender_helpers.build_canonical_url("https://blog.qianxi7988.me/articles/7")
        == "https://blog.qianxi7988.me/articles/7"
    )
    assert prerender_helpers.build_canonical_url("//evil.example/x") == "https://blog.qianxi7988.me/evil.example/x"
