/**
 * 零重型依赖的标题 ID 与目录提取工具。
 * 从 MarkdownRenderer.tsx 拆分出来，确保阅读详情页在回退提取 TOC 时
 * 绝不连带加载 XmindViewer / MermaidChart / react-markdown。
 */

export interface MarkdownHeadingItem {
  level: number;
  text: string;
  id: string;
}

/** 根据纯文本生成标题锚点 ID（与后端 prerender_service.py / MarkdownRenderer.tsx 保持一致） */
export const buildHeadingIdFromText = (rawText: string): string => {
  const text = (rawText || '').trim();
  return text
    .toLowerCase()
    .replace(/[^\u0000-\u007F\w\s\u4e00-\u9fa5-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
};

/** 剥离文档开头的 YAML frontmatter，避免 metadata 行泄漏到正文或目录 */
export const stripLeadingFrontmatter = (markdown: string): string => {
  if (!markdown) return '';
  return markdown.replace(/^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '');
};

/** 创建文档级标题锚点 ID 生成器：同名标题按 base / base-2 / base-3 递增去重 */
export const createHeadingIdGenerator = () => {
  const counts = new Map<string, number>();
  const used = new Set<string>();

  return (rawText: string): string => {
    const base = buildHeadingIdFromText(rawText) || 'section';
    let count = (counts.get(base) || 0) + 1;
    let candidate = count === 1 ? base : `${base}-${count}`;

    while (used.has(candidate)) {
      count += 1;
      candidate = `${base}-${count}`;
    }

    counts.set(base, count);
    used.add(candidate);
    return candidate;
  };
};

/** 从 Markdown 原文提取标题，供目录导航降级回退使用 */
export const extractHeadingsFromMarkdown = (markdown: string): MarkdownHeadingItem[] => {
  if (!markdown) return [];
  // 先剥掉开头 YAML frontmatter 与 fenced code block，防止元数据或代码块 `# 注释` 误入目录
  const withoutFrontmatter = stripLeadingFrontmatter(markdown);
  const stripped = withoutFrontmatter
    .replace(/```[\s\S]*?```/g, '')
    .replace(/~~~[\s\S]*?~~~/g, '');
  const headingRegex = /^(#{1,6})\s+(.+)$/gm;
  const headings: MarkdownHeadingItem[] = [];
  const nextHeadingId = createHeadingIdGenerator();
  let match: RegExpExecArray | null;

  while ((match = headingRegex.exec(stripped)) !== null) {
    const level = match[1].length;
    const rawText = match[2].replace(/\s+#+\s*$/, '').trim();

    const text = rawText
      .replace(/\*\*/g, '')
      .replace(/__/g, '')
      .replace(/\*/g, '')
      .replace(/_/g, '')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/<[^>]+>/g, '')
      .trim();

    if (!text) continue;

    headings.push({
      level,
      text,
      id: nextHeadingId(text),
    });
  }

  return headings;
};
