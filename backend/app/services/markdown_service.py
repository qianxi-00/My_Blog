"""
Markdown 解析服务
"""

import html as html_mod
import re
import secrets
from typing import Tuple, Dict, Any, List

import markdown
from markdown.extensions.toc import TocExtension
from markdown.extensions.codehilite import CodeHiliteExtension
from markdown.extensions.fenced_code import FencedCodeExtension
from markdown.extensions.tables import TableExtension
from bs4 import BeautifulSoup
import yaml


_FENCE_OPEN_RE = re.compile(r"^[ \t]{0,3}(`{3,}|~{3,})[ \t]*([^\r\n]*)$")
_MERMAID_CONTAINER_DIV_RE = re.compile(
    r"""(<div\b[^>]*\bclass=(?:"[^"]*\bmermaid-chart-container\b[^"]*"|'[^']*\bmermaid-chart-container\b[^']*')[^>]*)(>)""",
    re.IGNORECASE,
)
_EXISTING_MERMAID_SOURCE_ATTR_RE = re.compile(
    r"""\s+data-mermaid-source=(?:"[^"]*"|'[^']*')""",
    re.IGNORECASE,
)
_MERMAID_CONTAINER_CLASSES = (
    "flex justify-center my-8 p-6 bg-white dark:bg-slate-800 rounded-xl "
    "border border-slate-200 dark:border-slate-700 shadow-sm overflow-x-auto "
    "mermaid-chart-container"
)


def escape_mermaid_source_attr(raw_mermaid_code: str) -> str:
    """Strictly escape raw Mermaid source for safe embedding in HTML attributes."""
    normalized = (raw_mermaid_code or "").replace("\r\n", "\n").replace("\r", "\n").strip()
    if not normalized:
        return ""
    escaped = html_mod.escape(normalized, quote=True)
    # Encode newlines as numeric entities so attributes stay single-line and nl2br-safe.
    return escaped.replace("\n", "&#10;")


def build_mermaid_container_html(raw_mermaid_code: str, svg_html: str = "") -> str:
    """Build a `.mermaid-chart-container` block carrying a strictly escaped `data-mermaid-source`."""
    escaped_source = escape_mermaid_source_attr(raw_mermaid_code)
    if not escaped_source:
        return ""

    inner = (svg_html or "").strip()
    if inner:
        return (
            f'<div class="{_MERMAID_CONTAINER_CLASSES}" '
            f'data-mermaid-source="{escaped_source}">{inner}</div>'
        )

    return (
        f'<div class="mermaid-chart-container mermaid-fallback my-8" '
        f'data-mermaid="{escaped_source}" '
        f'data-mermaid-source="{escaped_source}"></div>'
    )


def attach_mermaid_source_attr(container_html: str, raw_mermaid_code: str) -> str:
    """Attach or update a strictly escaped `data-mermaid-source` on an existing `.mermaid-chart-container`."""
    escaped_source = escape_mermaid_source_attr(raw_mermaid_code)
    if not escaped_source or not container_html:
        return container_html

    def _inject(match: re.Match[str]) -> str:
        opening = _EXISTING_MERMAID_SOURCE_ATTR_RE.sub("", match.group(1))
        return f'{opening} data-mermaid-source="{escaped_source}"{match.group(2)}'

    return _MERMAID_CONTAINER_DIV_RE.sub(_inject, container_html, count=1)


def _extract_mermaid_fences(content: str) -> Tuple[str, List[Tuple[str, str]]]:
    """Replace top-level fenced ```mermaid blocks with unique placeholders before markdown conversion."""
    lines = (content or "").splitlines(keepends=True)
    output_lines: List[str] = []
    placeholders: List[Tuple[str, str]] = []
    nonce = secrets.token_hex(6)

    in_fence = False
    fence_char = ""
    fence_len = 0
    is_mermaid = False
    mermaid_lines: List[str] = []

    for line in lines:
        stripped_end = line.rstrip("\r\n")
        if not in_fence:
            open_match = _FENCE_OPEN_RE.match(stripped_end)
            if open_match:
                marker = open_match.group(1)
                info = (open_match.group(2) or "").strip()
                lang = info.split()[0].lower() if info else ""
                # Per CommonMark, backtick fences cannot contain backticks in info string.
                if marker[0] == "`" and "`" in info:
                    output_lines.append(line)
                    continue
                in_fence = True
                fence_char = marker[0]
                fence_len = len(marker)
                is_mermaid = lang == "mermaid"
                if is_mermaid:
                    mermaid_lines = []
                else:
                    output_lines.append(line)
                continue
            output_lines.append(line)
        else:
            close_candidate = stripped_end.lstrip(" \t")
            is_closing = (
                len(stripped_end) - len(close_candidate) <= 3
                and len(close_candidate) >= fence_len
                and set(close_candidate.rstrip(" \t")) == {fence_char}
            )
            if is_closing:
                if is_mermaid:
                    raw_mermaid = "".join(mermaid_lines)
                    block_html = build_mermaid_container_html(raw_mermaid)
                    if block_html:
                        token = f"DEVLOGMERMAID{nonce}IDX{len(placeholders)}END"
                        placeholders.append((token, block_html))
                        output_lines.append(f"\n{token}\n\n")
                else:
                    output_lines.append(line)
                in_fence = False
                fence_char = ""
                fence_len = 0
                is_mermaid = False
                mermaid_lines = []
            else:
                if is_mermaid:
                    mermaid_lines.append(line)
                else:
                    output_lines.append(line)

    # Unclosed mermaid fence at EOF: preserve original text safely instead of dropping it.
    if in_fence and is_mermaid:
        output_lines.append(f"{fence_char * fence_len}mermaid\n")
        output_lines.extend(mermaid_lines)

    return "".join(output_lines), placeholders


def parse_markdown(content: str) -> Tuple[str, str]:
    """
    解析 Markdown 内容
    
    Args:
        content: Markdown 原文
    
    Returns:
        (html_content, toc_html): 转换后的 HTML 和目录 HTML
    """
    prepared_content, mermaid_placeholders = _extract_mermaid_fences(content)

    # 配置 Markdown 扩展
    md = markdown.Markdown(
        extensions=[
            TocExtension(
                permalink=True,
                permalink_class="anchor-link",
                permalink_title="链接到此标题",
                toc_depth="2-4"
            ),
            CodeHiliteExtension(
                css_class="highlight",
                linenums=False,
                guess_lang=True
            ),
            FencedCodeExtension(),
            TableExtension(),
            "nl2br",  # 换行转 <br>
            "sane_lists",  # 更好的列表处理
        ]
    )
    
    # 转换 HTML
    html_content = md.convert(prepared_content)
    for token, block_html in mermaid_placeholders:
        html_content = html_content.replace(f"<p>{token}</p>", block_html)
        html_content = html_content.replace(token, block_html)
    
    # 获取目录
    toc_html = getattr(md, "toc", "")
    
    # 美化目录
    if toc_html:
        soup = BeautifulSoup(toc_html, "html.parser")
        # 添加样式类
        for ul in soup.find_all("ul"):
            ul["class"] = ul.get("class", []) + ["toc-list"]
        for li in soup.find_all("li"):
            li["class"] = li.get("class", []) + ["toc-item"]
        for a in soup.find_all("a"):
            a["class"] = a.get("class", []) + ["toc-link"]
        toc_html = str(soup)
    
    return html_content, toc_html


def extract_frontmatter(content: str) -> Tuple[Dict[str, Any], str]:
    """
    从 Markdown 内容中提取 frontmatter
    
    支持格式：
    ---
    title: 文章标题
    tags: [tag1, tag2]
    ---
    
    Args:
        content: 完整的 Markdown 内容
    
    Returns:
        (frontmatter_dict, body): frontmatter 字典和正文内容
    """
    # 匹配 YAML frontmatter
    pattern = r"^---\s*\n(.*?)\n---\s*\n(.*)$"
    match = re.match(pattern, content, re.DOTALL)
    
    if match:
        frontmatter_str = match.group(1)
        body = match.group(2)
        
        try:
            frontmatter = yaml.safe_load(frontmatter_str) or {}
        except yaml.YAMLError:
            frontmatter = {}
        
        return frontmatter, body
    
    return {}, content


def estimate_read_time(content: str, words_per_minute: int = 500) -> int:
    """
    估算阅读时间（梯队式计算）
    
    Args:
        content: 文章内容（Markdown 格式）
        words_per_minute: 每分钟阅读字数（中文约 400-600 字/分钟）
    
    Returns:
        阅读分钟数
    """
    # 移除代码块
    text = re.sub(r"```[\s\S]*?```", "", content)
    text = re.sub(r"`[^`]*`", "", text)
    # 移除图片和链接
    text = re.sub(r"!\[.*?\]\(.*?\)", "", text)
    text = re.sub(r"\[.*?\]\(.*?\)", "", text)
    # 移除 HTML 标签和 Markdown 语法
    text = re.sub(r"<[^>]+>", "", text)
    text = re.sub(r"[#*`\[\]()_~>\-|]", "", text)
    # 移除空白
    text = re.sub(r"\s+", "", text)
    
    # 统计总字数（中文字符 + 英文单词）
    chinese_chars = len(re.findall(r"[\u4e00-\u9fff]", text))
    english_words = len(re.findall(r"\b[a-zA-Z]+\b", content))  # 从原始内容统计英文
    
    total_words = chinese_chars + english_words
    
    # 梯队式阅读时间
    if total_words < 1000:
        return 2        # < 1000 字：2 分钟
    elif total_words < 3000:
        return 5        # 1000-3000 字：5 分钟
    elif total_words < 6000:
        return 8        # 3000-6000 字：8 分钟
    elif total_words < 10000:
        return 12       # 6000-10000 字：12 分钟
    elif total_words < 15000:
        return 18       # 10000-15000 字：18 分钟
    else:
        return 25       # > 15000 字：25 分钟
