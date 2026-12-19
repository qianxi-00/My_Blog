import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useInRouterContext, useNavigate } from 'react-router-dom';
import { ArrowUpRight, Check, Link2 } from 'lucide-react';
import { ChatMessage } from '../../types';
import { createForumThread, getForumCategories } from '../../api/forum';
import { copyToClipboard } from '../../utils/helpers';
import {
  AttachmentBadgeList,
  ChatReasoningChain,
  CollapsibleMessage,
} from '../chat/ChatReasoningChain';
import { PetChatMessage, PetTheme, splitReferences } from './petConfig';
import {
  InternalCitation,
  cleanMarkdownForCopy,
  extractInternalCitations,
  resolveInternalSitePath,
} from './petLinks';

export const PORO_WORKSPACE_MEMOS_KEY = 'devlog:workspace-memos:v1';
export const PORO_WORKSPACE_MEMOS_EVENT = 'devlog-workspace-memos-changed';
const MAX_PORO_WORKSPACE_MEMOS = 200;
const MAX_PORO_MEMO_CHARS = 4000;

export interface PoroWorkspaceMemoItem {
  id: string;
  content: string;
  tags: string[];
  pinned?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PinPoroMemoInput {
  question?: string;
  answer: string;
  sourcePath?: string;
  sourceTitle?: string;
  extraTags?: string[];
  storage?: Storage | null;
}

export interface PinPoroMemoResult {
  status: 'added' | 'duplicate' | 'invalid' | 'error';
  item: PoroWorkspaceMemoItem | null;
  memos: PoroWorkspaceMemoItem[];
}

export interface PoroExportOptions {
  messages: ReadonlyArray<PetChatMessage>;
  sessionTitle?: string | null;
  sourcePath?: string;
  sourceTitle?: string;
  includeThinking?: boolean;
  exportedAt?: Date;
}

function getSafeStorage(explicit?: Storage | null): Storage | null {
  if (explicit !== undefined) return explicit;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // 隐私模式或受限环境静默降级
  }
  return null;
}

function stableMemoHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function extractPoroMemoTags(content: string, extraTags?: string[]): string[] {
  const found = new Set<string>();
  const add = (raw: string) => {
    const clean = String(raw || '')
      .trim()
      .replace(/^#+/, '')
      .slice(0, 24);
    if (clean) found.add(clean);
  };
  for (const t of extraTags || []) add(t);
  const hashTagRe = /(?:^|[\s，。；、])#([\u4e00-\u9fffA-Za-z0-9_-]{1,24})/g;
  let m: RegExpExecArray | null;
  while ((m = hashTagRe.exec(content || '')) !== null) {
    if (m[1]) add(m[1]);
    if (found.size >= 8) break;
  }
  return Array.from(found).slice(0, 8);
}

function isValidPoroMemoRecord(val: unknown): val is PoroWorkspaceMemoItem {
  if (!val || typeof val !== 'object') return false;
  const r = val as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    r.id.trim().length > 0 &&
    typeof r.content === 'string' &&
    r.content.trim().length > 0
  );
}

function sortPoroMemos(memos: PoroWorkspaceMemoItem[]): PoroWorkspaceMemoItem[] {
  return [...memos].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    return (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || '');
  });
}

function readSafeWorkspaceMemos(storage: Storage | null): PoroWorkspaceMemoItem[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(PORO_WORKSPACE_MEMOS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const clean: PoroWorkspaceMemoItem[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (!isValidPoroMemoRecord(item) || seen.has(item.id)) continue;
      seen.add(item.id);
      const createdAt =
        typeof item.createdAt === 'string' && item.createdAt ? item.createdAt : new Date().toISOString();
      const updatedAt =
        typeof item.updatedAt === 'string' && item.updatedAt ? item.updatedAt : createdAt;
      clean.push({
        id: item.id,
        content: item.content.trim(),
        tags: Array.isArray(item.tags)
          ? item.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).slice(0, 8)
          : [],
        pinned: Boolean(item.pinned),
        createdAt,
        updatedAt,
      });
    }
    return sortPoroMemos(clean).slice(0, MAX_PORO_WORKSPACE_MEMOS);
  } catch {
    return [];
  }
}

export function findPrecedingUserPrompt(
  messages: ReadonlyArray<PetChatMessage>,
  assistantMsgId: string,
): string {
  const idx = messages.findIndex((m) => m.id === assistantMsgId);
  const start = idx >= 0 ? idx - 1 : messages.length - 1;
  for (let i = start; i >= 0; i -= 1) {
    if (messages[i].role === 'user') {
      return (messages[i].content || '').trim();
    }
  }
  return '';
}

export function buildPoroMemoId(question: string, answer: string, sourcePath?: string): string {
  const key = `${(sourcePath || '').trim()}::${(question || '').trim()}::${cleanMarkdownForCopy(answer).slice(0, 600)}`;
  return `memo_poro_${stableMemoHash(key)}`;
}

export function formatPoroWorkspaceMemoContent(input: {
  question?: string;
  answer: string;
  sourcePath?: string;
  sourceTitle?: string;
}): string {
  const cleanQuestion = (input.question || '').replace(/\s+/g, ' ').trim().slice(0, 280);
  const cleanAnswer = cleanMarkdownForCopy(input.answer);
  const cleanPath = (input.sourcePath || '').trim();
  const cleanTitle = (input.sourceTitle || '')
    .replace(/\s*[·\-|]\s*(DevLog|千禧博客).*$/i, '')
    .replace(/[\[\]]/g, '')
    .trim();

  const headerLines: string[] = [];
  if (cleanQuestion) {
    headerLines.push(`**提问**：${cleanQuestion}`);
  }
  const footerLine = cleanPath
    ? `\n\n来源：[${cleanTitle || cleanPath}](${cleanPath})`
    : '';
  const prefix = `${headerLines.length ? `${headerLines.join('\n')}\n\n` : ''}**小魄罗解答**：\n`;
  const maxAnswerLen = Math.max(200, MAX_PORO_MEMO_CHARS - prefix.length - footerLine.length);
  const clippedAnswer =
    cleanAnswer.length > maxAnswerLen
      ? `${cleanAnswer.slice(0, maxAnswerLen - 1).trimEnd()}…`
      : cleanAnswer;

  return `${prefix}${clippedAnswer}${footerLine}`.slice(0, MAX_PORO_MEMO_CHARS).trim();
}

/**
 * 将单条小魄罗 AI 回答幂等钉入 `localStorage['devlog:workspace-memos:v1']`，
 * 与 `/workspace` 聚合引擎数据结构 100% 对齐，并对损坏 JSON 自动自愈。
 */
export function pinPoroAnswerToWorkspaceMemo(input: PinPoroMemoInput): PinPoroMemoResult {
  const cleanAnswer = cleanMarkdownForCopy(input.answer || '');
  if (!cleanAnswer) {
    return { status: 'invalid', item: null, memos: [] };
  }
  const storage = getSafeStorage(input.storage);
  if (!storage) {
    return { status: 'error', item: null, memos: [] };
  }

  const existing = readSafeWorkspaceMemos(storage);
  const id = buildPoroMemoId(input.question || '', cleanAnswer, input.sourcePath);
  const content = formatPoroWorkspaceMemoContent({
    question: input.question,
    answer: cleanAnswer,
    sourcePath: input.sourcePath,
    sourceTitle: input.sourceTitle,
  });

  const duplicate = existing.find((m) => m.id === id || m.content.trim() === content);
  if (duplicate) {
    return { status: 'duplicate', item: duplicate, memos: existing };
  }

  const now = new Date().toISOString();
  const created: PoroWorkspaceMemoItem = {
    id,
    content,
    tags: extractPoroMemoTags(content, ['小魄罗', ...(input.extraTags || [])]),
    pinned: true,
    createdAt: now,
    updatedAt: now,
  };
  const next = sortPoroMemos([created, ...existing]).slice(0, MAX_PORO_WORKSPACE_MEMOS);

  try {
    storage.setItem(PORO_WORKSPACE_MEMOS_KEY, JSON.stringify(next));
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent(PORO_WORKSPACE_MEMOS_EVENT, { detail: { memos: next } }));
    }
    return { status: 'added', item: created, memos: next };
  } catch {
    return { status: 'error', item: null, memos: existing };
  }
}

function formatExportDateTime(raw?: Date | string | number | null): string {
  if (raw == null) return '';
  const dt = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(dt.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())} ${pad(dt.getHours())}:${pad(dt.getMinutes())}:${pad(dt.getSeconds())}`;
}

function escapeYamlScalar(value: string): string {
  return (value || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ').trim();
}

export function buildPoroExportFilename(title?: string | null, date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const datePart = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const cleanSlug = (title || '')
    .replace(/\s*[·\-|]\s*(DevLog|千禧博客).*$/i, '')
    .replace(/[\\/:*?"<>|#%]+/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 36);
  return cleanSlug ? `poro-memo-${cleanSlug}-${datePart}.md` : `poro-memo-${datePart}.md`;
}

/**
 * 将当前小魄罗多轮会话编译为干净的 Obsidian/Logseq 兼容 Markdown 研究问答纪要。
 * 包含 YAML Frontmatter、时间戳、可选 `<details>` 思考链路折叠块与去重引用汇总。
 */
export function compilePoroSessionMarkdown(options: PoroExportOptions): string {
  const {
    messages,
    sessionTitle,
    sourcePath,
    sourceTitle,
    includeThinking = true,
    exportedAt = new Date(),
  } = options;

  const hasUserTurn = messages.some((m) => m.role === 'user' && (m.content || '').trim().length > 0);
  const validMessages = messages.filter((m) => {
    const hasBody = Boolean((m.content || '').trim() || (m.thinking || '').trim());
    if (!hasBody) return false;
    if (hasUserTurn && m.id === '1' && m.role === 'assistant') return false;
    return true;
  });

  const cleanSourceTitle = (sourceTitle || '')
    .replace(/\s*[·\-|]\s*(DevLog|千禧博客).*$/i, '')
    .trim();
  const cleanSessionTitle = (sessionTitle || '').trim();
  const docTitle = cleanSessionTitle || cleanSourceTitle || '小魄罗 AI 研究问答纪要';
  const userTurnCount = validMessages.filter((m) => m.role === 'user').length;
  const origin = typeof window !== 'undefined' ? window.location.origin : undefined;

  const lines: string[] = [
    '---',
    `title: "${escapeYamlScalar(docTitle)}"`,
    ...(sourcePath ? [`source: "${escapeYamlScalar(sourcePath)}"`] : []),
    `exported_at: "${exportedAt.toISOString()}"`,
    `turns: ${userTurnCount}`,
    'tags:',
    '  - DevLog',
    '  - 小魄罗',
    '  - 研究纪要',
    '---',
    '',
    `# ${docTitle}`,
    '',
    `- **导出时间**：${formatExportDateTime(exportedAt)}`,
    ...(sourcePath
      ? [`- **所在页面**：[${cleanSourceTitle || sourcePath}](${sourcePath})`]
      : []),
    `- **问答轮次**：${userTurnCount} 轮（共 ${validMessages.length} 条记录）`,
    '',
  ];

  const allCitations = new Map<string, { label: string; href: string; kind?: string }>();
  let qNum = 0;
  let aNum = 0;

  for (const msg of validMessages) {
    const timeStr = formatExportDateTime(msg.timestamp);
    const timeSuffix = timeStr ? ` · ${timeStr}` : '';
    const cleanBody = cleanMarkdownForCopy(msg.content || '');

    if (msg.role === 'user') {
      qNum += 1;
      lines.push(`## Q${qNum} · 提问${timeSuffix}`, '');
      if (msg.attachments && msg.attachments.length > 0) {
        const names = msg.attachments.map((a) => a.filename || a.kind).join('、');
        lines.push(`> 📎 附件：${names}`, '');
      }
      if (cleanBody) lines.push(cleanBody, '');
      continue;
    }

    aNum += 1;
    lines.push(`## A${aNum} · 小魄罗解答${timeSuffix}`, '');

    if (includeThinking && msg.thinking && msg.thinking.trim()) {
      lines.push(
        '<details>',
        '<summary>🧠 思考链路（点击展开）</summary>',
        '',
        cleanMarkdownForCopy(msg.thinking),
        '',
        '</details>',
        '',
      );
    }

    if (cleanBody) {
      lines.push(cleanBody, '');
    }

    const turnLinks: Array<{ label: string; href: string }> = [];
    const seenTurn = new Set<string>();
    for (const cite of extractInternalCitations(cleanBody, origin)) {
      if (!seenTurn.has(cite.path)) {
        seenTurn.add(cite.path);
        turnLinks.push({ label: cite.label, href: cite.path });
      }
      if (!allCitations.has(cite.path)) {
        allCitations.set(cite.path, { label: cite.label, href: cite.path, kind: cite.kindLabel });
      }
    }
    for (const web of msg.webResults || []) {
      const url = (web.url || '').trim();
      if (!url || !/^https?:\/\//i.test(url)) continue;
      const label = (web.title || url).replace(/[\[\]]/g, '').trim() || url;
      if (!seenTurn.has(url)) {
        seenTurn.add(url);
        turnLinks.push({ label, href: url });
      }
      if (!allCitations.has(url)) {
        allCitations.set(url, { label, href: url, kind: '外链' });
      }
    }
    if (turnLinks.length > 0) {
      lines.push(
        `> **引用链接**：${turnLinks.map((item) => `[${item.label}](${item.href})`).join(' · ')}`,
        '',
      );
    }
  }

  if (allCitations.size > 0) {
    lines.push('---', '', '## 🔗 本次对话引用汇总', '');
    for (const cite of allCitations.values()) {
      lines.push(`- [${cite.label}](${cite.href})${cite.kind ? `（${cite.kind}）` : ''}`);
    }
    lines.push('');
  }

  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

// 仅在真正打开桌宠聊天气泡渲染回复时才按需加载 Markdown/KaTeX/Highlight 包
const MarkdownContent = React.lazy(() => import('../MarkdownContent'));

const TypingDots: React.FC = () => (
  <span className="animate-pulse text-slate-400 dark:text-slate-500 flex items-center gap-2">
    <span>思考中</span>
    <span className="flex gap-1">
      <span
        className="w-1.5 h-1.5 bg-rose-400 rounded-full animate-bounce"
        style={{ animationDelay: '0ms' }}
      />
      <span
        className="w-1.5 h-1.5 bg-rose-400 rounded-full animate-bounce"
        style={{ animationDelay: '150ms' }}
      />
      <span
        className="w-1.5 h-1.5 bg-rose-400 rounded-full animate-bounce"
        style={{ animationDelay: '300ms' }}
      />
    </span>
  </span>
);

const EscalateToQianxi: React.FC<{ messages: ChatMessage[]; theme: PetTheme }> = ({
  messages,
  theme,
}) => {
  const [open, setOpen] = useState(false);
  const [nickname, setNickname] = useState('');
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ id: number } | null>(null);
  const [error, setError] = useState('');

  const lastUser = [...messages].reverse().find((m) => m.role === 'user');
  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant');
  const question = (lastUser?.content || '').trim().slice(0, 80) || '看板娘对话里的问题';

  const submit = async () => {
    if (sending) return;
    setSending(true);
    setError('');
    try {
      const cats = await getForumCategories();
      const target = cats[0];
      if (!target) throw new Error('「问千禧」版块暂不可用');
      const answer = (lastAssistant?.content || '').slice(0, 1500);
      const content = [
        '> 这个问题来自首页看板娘「小魄罗」的对话——访客问了一圈没解决，转给千禧本人。',
        '',
        '**访客的问题**',
        '',
        (lastUser?.content || '').trim(),
        '',
        '**小魄罗当时给出的回答**（供千禧参考，可能不完整）',
        '',
        answer || '（无回答记录）',
        '',
        '---',
        '*如果你也卡在同样的问题上，欢迎在楼下补充你的环境与报错。*',
      ].join('\n');
      const thread = await createForumThread({
        category_id: target.id,
        title: question,
        content,
        nickname: nickname.trim() || undefined,
        honeypot: '',
      });
      setResult({ id: thread.id });
    } catch (e: unknown) {
      const errObj = e as { response?: { data?: { detail?: string } }; message?: string };
      setError(errObj?.response?.data?.detail || errObj?.message || '提交失败，稍后再试');
    } finally {
      setSending(false);
    }
  };

  if (result) {
    return (
      <div className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
        ✅ 已转给千禧：{' '}
        <Link
          to={`/forum/threads/${result.id}`}
          className={`underline underline-offset-2 ${theme.messageAssistantText} font-medium hover:opacity-80`}
        >
          查看这个提问 →
        </Link>
      </div>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-1.5 text-[11px] text-slate-400 dark:text-slate-500 hover:text-primary-500 dark:hover:text-primary-400 transition-colors"
      >
        没能解决？把这问题留给千禧 →
      </button>
    );
  }

  return (
    <div
      className={`mt-1.5 rounded-lg ${theme.messageAssistantBorder} bg-white/70 dark:bg-slate-800/60 px-3 py-2.5 text-xs ${theme.messageAssistantText}`}
    >
      <div className="font-semibold mb-1.5">把这个问题转成「问千禧」的提问帖</div>
      <div className="text-slate-500 dark:text-slate-400 mb-2 break-words">「{question}」</div>
      <div className="flex gap-2">
        <input
          type="text"
          value={nickname}
          onChange={(e) => setNickname(e.target.value)}
          placeholder="你的昵称（可选）"
          maxLength={50}
          className="flex-1 min-w-0 rounded-md border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-700 px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary-400"
        />
        <button
          type="button"
          onClick={() => void submit()}
          disabled={sending}
          className="rounded-md bg-primary-500 hover:bg-primary-600 disabled:opacity-50 text-white px-3 py-1.5 text-xs font-medium transition-colors"
        >
          {sending ? '提交中...' : '转给千禧'}
        </button>
      </div>
      {error && <div className="mt-1.5 text-red-500 text-[11px]">{error}</div>}
      <div className="mt-1.5 text-[10px] text-slate-400 dark:text-slate-500">
        走论坛发帖通道，无需注册；对话上下文会附在帖子里，千禧本人会回。
      </div>
    </div>
  );
};

const RouterAwareLinkInterceptor: React.FC<{
  onNavigate?: () => void;
  children: React.ReactNode;
}> = ({ onNavigate, children }) => {
  const navigate = useNavigate();

  const handleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    const target = event.target as HTMLElement | null;
    const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!anchor) return;
    const rawHref = anchor.getAttribute('href');
    const origin = typeof window !== 'undefined' ? window.location.origin : undefined;
    const internalPath = resolveInternalSitePath(rawHref, origin);
    if (!internalPath) return;

    event.preventDefault();
    navigate(internalPath);
    onNavigate?.();
  };

  return <div onClick={handleClick}>{children}</div>;
};

const InternalLinkInterceptor: React.FC<{
  onNavigate?: () => void;
  children: React.ReactNode;
}> = ({ onNavigate, children }) => {
  const inRouter = useInRouterContext();
  if (!inRouter) {
    return <div>{children}</div>;
  }
  return <RouterAwareLinkInterceptor onNavigate={onNavigate}>{children}</RouterAwareLinkInterceptor>;
};

const InternalCitationCapsules: React.FC<{
  citations: InternalCitation[];
  onNavigate?: () => void;
}> = ({ citations, onNavigate }) => {
  const inRouter = useInRouterContext();
  if (!citations.length) return null;

  return (
    <div
      data-testid="pet-internal-citations"
      className="mt-2 pt-2 border-t border-slate-200/70 dark:border-slate-600/50 space-y-1.5"
    >
      <div className="flex items-center gap-1 text-[10px] font-medium text-slate-400 dark:text-slate-400">
        <Link2 className="w-3 h-3 shrink-0" />
        <span>站内引用直达</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {citations.map((cite) => {
          const pillClass =
            'group inline-flex items-center gap-1 max-w-full rounded-full border border-slate-200/85 dark:border-slate-600/70 bg-white/85 dark:bg-slate-800/80 px-2 py-0.5 text-[11px] text-slate-700 dark:text-slate-200 hover:border-primary-400 dark:hover:border-primary-500/70 hover:text-primary-600 dark:hover:text-primary-300 transition-colors';
          const content = (
            <>
              <span className="shrink-0 rounded bg-slate-100 dark:bg-slate-700/80 px-1 py-0.2 text-[9.5px] font-semibold text-slate-500 dark:text-slate-300">
                {cite.kindLabel}
              </span>
              <span className="truncate max-w-[180px]">{cite.label}</span>
              <ArrowUpRight className="w-3 h-3 shrink-0 text-slate-400 group-hover:text-primary-500 transition-colors" />
            </>
          );

          if (inRouter) {
            return (
              <Link
                key={cite.path}
                to={cite.path}
                onClick={() => onNavigate?.()}
                className={pillClass}
                title={`无刷新直达：${cite.path}`}
              >
                {content}
              </Link>
            );
          }

          return (
            <a
              key={cite.path}
              href={cite.path}
              className={pillClass}
              title={`直达：${cite.path}`}
            >
              {content}
            </a>
          );
        })}
      </div>
    </div>
  );
};

export interface PetChatBubbleProps {
  msg: PetChatMessage;
  theme: PetTheme;
  avatarSrc: string;
  currentVariantSrc: string;
  failedImages: React.MutableRefObject<Set<string>>;
  onAvatarError: () => void;
  messages: PetChatMessage[];
  showEscalate?: boolean;
  onNavigate?: () => void;
  onToast?: (message: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
  sourcePath?: string;
  sourceTitle?: string;
  chainForceExpanded?: boolean | null;
  msgForceCollapsed?: boolean | null;
  collapseVersion?: number;
}

export const PetChatBubble: React.FC<PetChatBubbleProps> = ({
  msg,
  theme,
  avatarSrc,
  currentVariantSrc,
  failedImages,
  onAvatarError,
  messages,
  showEscalate,
  onNavigate,
  onToast,
  sourcePath,
  sourceTitle,
  chainForceExpanded = null,
  msgForceCollapsed = null,
  collapseVersion = 0,
}) => {
  const isUser = msg.role === 'user';
  const [copiedMarkdown, setCopiedMarkdown] = useState(false);
  const [pinnedToWorkspace, setPinnedToWorkspace] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setPinnedToWorkspace(false);
  }, [msg.id]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const hasChain = Boolean(
    !isUser &&
      ((msg.thinking && msg.thinking.trim().length > 0) ||
        (msg.toolSteps && msg.toolSteps.length > 0) ||
        (msg.sag2Traces && msg.sag2Traces.length > 0) ||
        (msg.webResults && msg.webResults.length > 0)),
  );

  const internalCitations = useMemo(() => {
    if (isUser || !msg.content) return [];
    const origin = typeof window !== 'undefined' ? window.location.origin : undefined;
    return extractInternalCitations(msg.content, origin);
  }, [isUser, msg.content]);

  const handleCopyMarkdown = async () => {
    const cleanText = cleanMarkdownForCopy(msg.content || '');
    if (!cleanText) return;
    const ok = await copyToClipboard(cleanText);
    if (ok) {
      setCopiedMarkdown(true);
      onToast?.('已复制 Markdown 内容', 'success');
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedMarkdown(false);
        copyTimerRef.current = null;
      }, 1800);
    } else {
      onToast?.('复制失败，请手动选中复制', 'error');
    }
  };

  const handlePinToWorkspace = () => {
    const question = findPrecedingUserPrompt(messages, msg.id);
    const resolvedPath =
      sourcePath ||
      (typeof window !== 'undefined' ? `${window.location.pathname}${window.location.search}` : '');
    const resolvedTitle = sourceTitle || (typeof document !== 'undefined' ? document.title : '');
    const result = pinPoroAnswerToWorkspaceMemo({
      question,
      answer: msg.content || '',
      sourcePath: resolvedPath,
      sourceTitle: resolvedTitle,
    });
    if (result.status === 'added') {
      setPinnedToWorkspace(true);
      onToast?.('已钉入 /workspace 研究备忘', 'success');
    } else if (result.status === 'duplicate') {
      setPinnedToWorkspace(true);
      onToast?.('该条回答已在 /workspace 研究备忘中', 'info');
    } else if (result.status === 'error') {
      onToast?.('写入研究备忘失败，请检查浏览器存储权限', 'error');
    }
  };

  return (
    <div className={`flex gap-2.5 ${isUser ? 'justify-end' : 'justify-start'}`}>
      {!isUser && (
        <div
          className={`w-7 h-7 rounded-full ${theme.messageAssistantBg} ${theme.messageAssistantBorder} flex items-center justify-center flex-shrink-0 shadow-sm overflow-hidden p-1 mt-0.5`}
        >
          <img
            src={avatarSrc}
            alt="小魄罗"
            loading="lazy"
            decoding="async"
            className="w-full h-full object-contain"
            onError={() => {
              if (!failedImages.current.has(currentVariantSrc)) {
                failedImages.current.add(currentVariantSrc);
                onAvatarError();
              }
            }}
          />
        </div>
      )}
      <div
        className={`min-w-0 max-w-[87%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed shadow-sm break-words ${
          isUser
            ? `${theme.messageUserBg} rounded-tr-sm`
            : `${theme.messageAssistantBg} ${theme.messageAssistantText} rounded-tl-sm ${theme.messageAssistantBorder}`
        }`}
      >
        {isUser && msg.attachments && msg.attachments.length > 0 && (
          <AttachmentBadgeList attachments={msg.attachments} compact inverted />
        )}

        {hasChain && (
          <ChatReasoningChain
            thinking={msg.thinking}
            toolSteps={msg.toolSteps}
            sag2Traces={msg.sag2Traces}
            webResults={msg.webResults}
            isStreaming={Boolean(msg.streaming)}
            hasAnswerText={Boolean(msg.content && msg.content.trim().length > 0)}
            forceExpanded={chainForceExpanded}
            forceVersion={collapseVersion}
            compact
            onNavigate={onNavigate}
            elapsedMs={msg.elapsedMs}
          />
        )}

        {!isUser && !msg.content && <TypingDots />}

        {isUser ? (
          <CollapsibleMessage
            content={msg.content}
            forceCollapsed={msgForceCollapsed}
            forceVersion={collapseVersion}
            compact
            inverted
            metaLabel={msg.attachments?.length ? `含 ${msg.attachments.length} 个附件` : undefined}
          >
            <span className="whitespace-pre-wrap break-words">{msg.content}</span>
          </CollapsibleMessage>
        ) : msg.content ? (
          <CollapsibleMessage
            content={msg.content}
            collapsible={
              !msg.streaming &&
              (msg.content.length > 120 || msg.content.split('\n').length > 3)
            }
            forceCollapsed={msgForceCollapsed}
            forceVersion={collapseVersion}
            compact
            metaLabel={hasChain ? '含检索链路' : undefined}
          >
            {(() => {
              const { main, refs } = splitReferences(msg.content || '');
              return (
                <InternalLinkInterceptor onNavigate={onNavigate}>
                  <div className="space-y-2">
                    <Suspense
                      fallback={
                        <div className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                          {main}
                        </div>
                      }
                    >
                      <MarkdownContent variant="chat" allowHtml={false}>
                        {main}
                      </MarkdownContent>
                    </Suspense>
                    {refs && (
                      <div
                        className={`rounded-lg ${theme.messageAssistantBorder} bg-white/70 dark:bg-slate-800/60 px-2.5 py-1.5 text-xs ${theme.messageAssistantText}`}
                      >
                        <div
                          className={`font-semibold ${theme.messageAssistantText} mb-0.5 flex items-center gap-1`}
                        >
                          <span aria-hidden>📚</span>参考文章
                        </div>
                        <Suspense
                          fallback={
                            <div className="whitespace-pre-wrap break-words text-xs">{refs}</div>
                          }
                        >
                          <MarkdownContent variant="chat" allowHtml={false}>
                            {refs}
                          </MarkdownContent>
                        </Suspense>
                      </div>
                    )}
                  </div>
                </InternalLinkInterceptor>
              );
            })()}
          </CollapsibleMessage>
        ) : null}

        {!isUser && !msg.streaming && internalCitations.length > 0 && (
          <InternalCitationCapsules citations={internalCitations} onNavigate={onNavigate} />
        )}

        {!isUser && msg.evidenceWarning && (
          <div className="mt-1.5 rounded-md bg-amber-50/80 dark:bg-amber-900/20 border border-amber-100 dark:border-amber-800/40 px-2.5 py-1.5 text-[11px] text-amber-600 dark:text-amber-400">
            ⚠️ {msg.evidenceWarning}
          </div>
        )}

        {!isUser && Boolean(msg.content?.trim()) && !msg.streaming && (
          <div className="mt-2 pt-1.5 border-t border-slate-200/60 dark:border-slate-600/40 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleCopyMarkdown()}
                data-testid="pet-copy-markdown-btn"
                aria-label={copiedMarkdown ? '已复制 Markdown' : '复制 Markdown'}
                title="一键复制干净 Markdown 回答原文"
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium border transition-colors cursor-pointer ${
                  copiedMarkdown
                    ? 'border-emerald-300/80 dark:border-emerald-500/40 bg-emerald-50/80 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                    : 'border-slate-200/80 dark:border-slate-600/60 bg-white/70 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-300'
                }`}
              >
                {copiedMarkdown ? (
                  <>
                    <Check className="w-3 h-3 shrink-0" />
                    <span>已复制 Markdown</span>
                  </>
                ) : (
                  <span>📋 复制 Markdown</span>
                )}
              </button>
              <button
                type="button"
                onClick={handlePinToWorkspace}
                data-testid="pet-pin-workspace-btn"
                aria-label={pinnedToWorkspace ? '已存入工作台' : '存入工作台'}
                title="将该轮问答与当前页面来源钉入 /workspace 研究备忘"
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium border transition-colors cursor-pointer ${
                  pinnedToWorkspace
                    ? 'border-amber-300/80 dark:border-amber-500/40 bg-amber-50/80 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'border-slate-200/80 dark:border-slate-600/60 bg-white/70 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 hover:border-amber-300 dark:hover:border-amber-500/50 hover:text-amber-600 dark:hover:text-amber-300'
                }`}
              >
                {pinnedToWorkspace ? (
                  <>
                    <Check className="w-3 h-3 shrink-0" />
                    <span>已存入工作台</span>
                  </>
                ) : (
                  <span>📌 存入工作台</span>
                )}
              </button>
            </div>
          </div>
        )}

        {!isUser && showEscalate && msg.content && !msg.streaming && (
          <EscalateToQianxi messages={messages} theme={theme} />
        )}
      </div>
    </div>
  );
};
