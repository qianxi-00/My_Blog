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

/** 从 Markdown 原文提取标题，供目录导航降级回退使用 */
export const extractHeadingsFromMarkdown = (markdown: string): MarkdownHeadingItem[] => {
  if (!markdown) return [];
  // 先剥掉 fenced code block，防止代码块里的 `# 注释` 被误收集成目录项
  const stripped = markdown.replace(/```[\s\S]*?```/g, '');
  const headingRegex = /^(#{1,6})\s+(.+)$/gm;
  const headings: MarkdownHeadingItem[] = [];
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
      id: buildHeadingIdFromText(text),
    });
  }

  return headings;
};
