"""Wave 19 tests for safe `data-mermaid-source` preservation in `markdown_service.py`."""

from __future__ import annotations

import html as html_mod

from bs4 import BeautifulSoup

from app.services.markdown_service import (
    attach_mermaid_source_attr,
    build_mermaid_container_html,
    escape_mermaid_source_attr,
    parse_markdown,
)


def test_parse_markdown_escapes_mermaid_source_with_xss_payloads():
    raw_mermaid = (
        'flowchart LR\n'
        '  A["报价 & <script>alert(1)</script> \\" onclick=\\"evil()"] --> B[\'单引号 & <b>bold</b>\']\n'
        '  B --> C["结束节点"]'
    )
    md = (
        "# 架构说明\n\n"
        "```mermaid\n"
        f"{raw_mermaid}\n"
        "```\n\n"
        "```python\n"
        'print("hello & <world>")\n'
        "```\n"
    )

    rendered_html, toc_html = parse_markdown(md)

    # Zero raw <script> tag or attribute breakout in raw HTML output
    assert "<script>" not in rendered_html.lower()
    assert "</script>" not in rendered_html.lower()
    assert 'onclick="evil()"' not in rendered_html
    assert "&lt;script&gt;" in rendered_html
    assert "&quot;" in rendered_html
    assert "&amp;" in rendered_html
    assert "&#x27;" in rendered_html

    soup = BeautifulSoup(rendered_html, "html.parser")
    assert soup.find("script") is None

    box = soup.find("div", class_="mermaid-chart-container")
    assert box is not None
    assert "onclick" not in box.attrs
    assert "onerror" not in box.attrs
    assert box.get("data-mermaid-source") == raw_mermaid
    assert box.get("data-mermaid") == raw_mermaid
    assert toc_html is not None


def test_build_and_attach_mermaid_source_preserves_bm_svg_and_classes():
    raw_mermaid = (
        'sequenceDiagram\n'
        '  User->>API: POST "a&b" " onerror="alert(1)" <img src=x onerror=alert(1)>'
    )
    inner_svg = (
        '<svg class="bm-mermaid-svg" viewBox="0 0 640 200">'
        '<defs><marker id="bm-d1-arrow"></marker></defs>'
        '<text x="10" y="20">Demo</text>'
        "</svg>"
    )

    built = build_mermaid_container_html(raw_mermaid, svg_html=inner_svg)
    assert "<img" not in built
    assert '" onerror="alert(1)"' not in built

    soup = BeautifulSoup(built, "html.parser")
    assert soup.find("img") is None
    box = soup.find("div", class_="mermaid-chart-container")
    assert box is not None
    assert "onerror" not in box.attrs
    assert "shadow-sm" in box.get("class", [])
    assert box.find("svg", class_="bm-mermaid-svg") is not None
    assert box.get("data-mermaid-source") == raw_mermaid

    # Attach to legacy SSR container HTML without duplicating attributes
    legacy_ssr = (
        '<div class="flex justify-center my-8 p-6 bg-white rounded-xl mermaid-chart-container">'
        f"{inner_svg}"
        "</div>"
    )
    attached = attach_mermaid_source_attr(legacy_ssr, raw_mermaid)
    reattached = attach_mermaid_source_attr(attached, "flowchart TD\n  X --> Y")

    soup_reattached = BeautifulSoup(reattached, "html.parser")
    box2 = soup_reattached.find("div", class_="mermaid-chart-container")
    assert box2 is not None
    assert box2.find("svg", class_="bm-mermaid-svg") is not None
    assert box2.get("data-mermaid-source") == "flowchart TD\n  X --> Y"
    assert reattached.count("data-mermaid-source=") == 1


def test_parse_markdown_respects_nested_fences_multiple_diagrams_and_crlf():
    md = (
        "## 多图与嵌套围栏测试\r\n\r\n"
        "````markdown\r\n"
        "```mermaid\r\n"
        "flowchart LR\r\n"
        "  ExampleOnly --> Ignored\r\n"
        "```\r\n"
        "````\r\n\r\n"
        "```mermaid\r\n"
        "flowchart TD\r\n"
        "  Start --> End\r\n"
        "```\r\n\r\n"
        "```mermaid\r\n"
        "   \r\n"
        "```\r\n\r\n"
        "~~~mermaid\r\n"
        "stateDiagram-v2\r\n"
        "  [*] --> Ready\r\n"
        "~~~\r\n"
    )

    rendered_html, _ = parse_markdown(md)
    soup = BeautifulSoup(rendered_html, "html.parser")
    containers = soup.find_all("div", class_="mermaid-chart-container")

    # Outer ```markdown example is NOT converted; empty mermaid block is skipped -> exactly 2 diagrams
    assert len(containers) == 2
    assert containers[0].get("data-mermaid-source") == "flowchart TD\n  Start --> End"
    assert containers[1].get("data-mermaid-source") == "stateDiagram-v2\n  [*] --> Ready"


def test_escape_mermaid_source_attr_roundtrip_and_empty_handling():
    assert escape_mermaid_source_attr("   \r\n\t ") == ""
    tricky = 'graph TD\r\n  A["1 < 2 & 3 > 0 \'ok\'"] --> B'
    escaped = escape_mermaid_source_attr(tricky)
    assert "\n" not in escaped
    assert "\r" not in escaped
    assert html_mod.unescape(escaped) == 'graph TD\n  A["1 < 2 & 3 > 0 \'ok\'"] --> B'


def test_sanitize_rendered_html_preserves_data_mermaid_source_safely():
    from app.services.prerender_helpers import sanitize_rendered_html

    source = 'flowchart LR\n  A["<script>alert(1)</script> & MLA"] --> B'
    escaped = escape_mermaid_source_attr(source)
    raw_html = (
        f'<div class="mermaid-chart-container" data-mermaid-source="{escaped}" '
        f'data-mermaid="{escaped}" onclick="alert(1)">'
        '<svg class="bm-mermaid-svg" viewBox="0 0 100 40"><rect width="100" height="40" /></svg>'
        '<script>alert(2)</script></div>'
    )
    cleaned = sanitize_rendered_html(raw_html)
    assert "<script" not in cleaned.lower()
    assert "onclick=" not in cleaned.lower()
    assert "data-mermaid-source=" in cleaned
    assert "data-mermaid=" in cleaned

    soup = BeautifulSoup(cleaned, "html.parser")
    box = soup.find("div", class_="mermaid-chart-container")
    assert box is not None
    assert box.get("data-mermaid-source") == source
    assert box.get("data-mermaid") == source

