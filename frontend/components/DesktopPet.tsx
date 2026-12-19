import React, { Suspense, useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  ChevronsDownUp,
  ChevronsUpDown,
  Cloud,
  Clock,
  LogIn,
  Square,
  Trash2,
} from 'lucide-react';
import { Icons } from './Icons';
import { ChatMessage } from '../types';
import {
  ChatAttachmentItem,
  ChatSession,
  ChatSessionWithMessages,
  ContextUsage,
  MyChatSessionItem,
  Sag2Trace,
  ToolTraceRecord,
  WebSearchResultItem,
  batchDeleteChatSessions,
  createChatSession,
  deleteChatSession,
  extractSag2Trace,
  extractWebResults,
  getChatHistory,
  getMyChatSessions,
  normalizeContextUsage,
  parseJsonField,
  streamAgenticChat,
} from '../api/chat';
import { createForumThread, getForumCategories } from '../api/forum';
import { useConfirm } from './ConfirmDialog';
import { useToast } from './Toast';
import { useAuth } from '../contexts/AuthContext';
import {
  AttachmentBadgeList,
  ChatReasoningChain,
  CollapsibleMessage,
  ReasoningToolStep,
} from './chat/ChatReasoningChain';
import {
  ChatComposerExtras,
  formatCompactTokens,
  useChatAttachments,
} from './chat/ChatComposerExtras';
import {
  SESSION_BUCKET_LABELS,
  SessionBatchDeleteBucket,
  getLocalTzOffsetMinutes,
  groupSessionsByTime,
  parseSessionDate,
} from '../utils/sessionBuckets';

// 仅在真正打开桌宠聊天气泡渲染回复时才按需加载 503KB gzipped 的 Markdown/KaTeX/Highlight 包
const MarkdownContent = React.lazy(() => import('./MarkdownContent'));

type PetChatMessage = ChatMessage & {
  thinking?: string;
  toolSteps?: ReasoningToolStep[];
  sag2Traces?: Sag2Trace[];
  webResults?: WebSearchResultItem[];
  attachments?: ChatAttachmentItem[];
  streaming?: boolean;
  elapsedMs?: number;
};

type PetVariant = {
  id: string;
  label: string;
  src: string;
};

type PetThemeId = 'cute' | 'minimal';

type PanelSize = { width: number; height: number };

type PetTheme = {
  id: PetThemeId;
  label: string;
  panelBg: string;
  panelHeaderBg: string;
  panelBorder: string;
  panelShadow: string;
  messageUserBg: string;
  messageAssistantBg: string;
  messageAssistantText: string;
  messageAssistantBorder: string;
  bubbleBg: string;
  bubbleText: string;
  bubbleShadow: string;
  bubbleTail: string;
  avatarBg: string;
  avatarBorder: string;
  avatarShadow: string;
  avatarGlow: string;
  accent: string;
};

const FALLBACK_PET_SRC = '/images/codex-pets/guga/poster.webp';

const PET_VARIANTS: PetVariant[] = [
  { id: 'guga', label: '咕嘎', src: '/images/codex-pets/guga/poster.webp' },
  { id: 'duodong', label: '多栋', src: '/images/codex-pets/duodong/poster.webp' },
  { id: 'stlulu', label: 'Lulu', src: '/images/codex-pets/stlulu/poster.webp' },
  { id: 'kimlet-hover-clap', label: 'Kimlet', src: '/images/codex-pets/kimlet-hover-clap/poster.webp' }
];

const PET_THEMES: Record<PetThemeId, PetTheme> = {
  cute: {
    id: 'cute',
    label: '软萌',
    panelBg: 'bg-white/80 dark:bg-slate-800/80 backdrop-blur-xl',
    panelHeaderBg: 'bg-gradient-to-r from-pink-400/90 via-rose-400/90 to-amber-300/90 dark:from-rose-500/90 dark:via-pink-500/90 dark:to-amber-400/90',
    panelBorder: 'border border-white/60 dark:border-rose-100/10',
    panelShadow: 'shadow-[0_20px_60px_rgba(251,113,133,0.25)]',
    messageUserBg: 'bg-gradient-to-r from-pink-400 to-rose-400 text-white',
    messageAssistantBg: 'bg-white/90 dark:bg-slate-700/80',
    messageAssistantText: 'text-slate-700 dark:text-slate-100',
    messageAssistantBorder: 'border border-white/70 dark:border-rose-100/10',
    bubbleBg: 'bg-white/95 dark:bg-slate-800/95 backdrop-blur-xl',
    bubbleText: 'text-slate-700 dark:text-slate-100',
    bubbleShadow: 'shadow-[0_12px_36px_rgba(251,113,133,0.25)]',
    bubbleTail: 'bg-white/95 dark:bg-slate-800/95',
    avatarBg: 'bg-gradient-to-br from-rose-100/90 to-amber-100/90 dark:from-slate-700 dark:to-slate-600',
    avatarBorder: 'border border-white/70 dark:border-rose-100/10',
    avatarShadow: 'shadow-[0_16px_40px_rgba(251,113,133,0.35)]',
    avatarGlow: 'bg-rose-300/40 dark:bg-rose-400/15',
    accent: 'text-rose-500'
  },
  minimal: {
    id: 'minimal',
    label: '克制',
    panelBg: 'bg-white/85 dark:bg-slate-900/80 backdrop-blur-lg',
    panelHeaderBg: 'bg-gradient-to-r from-slate-700/90 via-slate-800/90 to-slate-900/90 dark:from-slate-900/90 dark:via-slate-800/90 dark:to-slate-700/90',
    panelBorder: 'border border-slate-200/70 dark:border-slate-700/60',
    panelShadow: 'shadow-[0_18px_48px_rgba(15,23,42,0.18)]',
    messageUserBg: 'bg-gradient-to-r from-slate-700 to-slate-800 text-white',
    messageAssistantBg: 'bg-white/90 dark:bg-slate-800/80',
    messageAssistantText: 'text-slate-700 dark:text-slate-200',
    messageAssistantBorder: 'border border-slate-200/80 dark:border-slate-600/60',
    bubbleBg: 'bg-white/95 dark:bg-slate-800/95 backdrop-blur-lg',
    bubbleText: 'text-slate-700 dark:text-slate-200',
    bubbleShadow: 'shadow-[0_10px_28px_rgba(15,23,42,0.18)]',
    bubbleTail: 'bg-white/95 dark:bg-slate-800/95',
    avatarBg: 'bg-gradient-to-br from-slate-100 to-slate-200 dark:from-slate-700 dark:to-slate-600',
    avatarBorder: 'border border-slate-200/80 dark:border-slate-600/60',
    avatarShadow: 'shadow-[0_14px_32px_rgba(15,23,42,0.2)]',
    avatarGlow: 'bg-slate-300/30 dark:bg-slate-500/15',
    accent: 'text-slate-500'
  }
};

const STORAGE_KEYS = {
  position: 'pet_position',
  variant: 'pet_variant',
  chatSession: 'chat_session_id',
  theme: 'pet_theme',
  panelSize: 'pet_panel_size'
} as const;

type BubbleReason = 'welcome' | 'idle' | 'scroll' | 'copy' | 'article' | 'back' | 'carousel';

const FUN_BUBBLE_POOLS: Record<BubbleReason, readonly string[]> = {
  welcome: [
    '嗨，我在这里哦～点我就能随时聊天！',
    '欢迎光临 DevLog！想找哪篇技术文直接问我～',
    '按 Cmd+K（Ctrl+K）可以全站秒搜文章与热点哦！',
    '首页新增了 AI 工具额度重置监控，去瞧瞧吗？',
    '今天也在追 AI 前沿吗？小魄罗全程陪读～'
  ],
  scroll: [
    '滑得这么认真！要不要我帮你总结一下重点？',
    '读过半啦，累了就点我给你来段「太长不看」～',
    '硬核读者认证！看到干货记得点个赞鼓励一下～',
    '信息密度有点高？戳我帮你提炼核心结论！'
  ],
  article: [
    '这篇内容挺有料，看不懂的公式尽管问我～',
    '阅读时点右侧「目录」可以秒跳感兴趣的小节！',
    '对这篇观点有疑惑？点我立绘就能直接追问细节～',
    '读完意犹未尽的话，欢迎去评论区或论坛「问千禧」交流！'
  ],
  copy: [
    '复制成功～需要我帮你逐行解释这段内容吗？',
    '灵感已打包带走！有问题随时叫醒小魄罗～',
    '代码或公式拿走不谢，卡住了记得点我解惑～'
  ],
  idle: [
    '是在思考架构还是在发呆呀？戳我聊两句～',
    '站太久小魄罗要打瞌睡啦，有啥问题快问我！',
    '小彩蛋：点我左上角 ✨ 可以切换变装和皮肤哦～',
    '逛累了可以去「AI 情报中心」看看今天圈内大事～',
    '听说给文章点赞和写评论会让人心情变好～'
  ],
  back: [
    '欢迎回来～我还乖乖蹲在这里等你呢！',
    '忙完回来啦？接着继续刚才的技术探索吧～',
    '茶还没凉，刚刚想到新问题随时戳我聊！'
  ],
  carousel: [
    '小贴士：AI 情报中心每 30 分钟更新一次前沿动态与日报～',
    '遇到解决不了的问题？对话里也能一键转到论坛「问千禧」！',
    '偷偷告诉你：我可以拖拽到屏幕任意舒服的角落哦～',
    '冷知识：Prompt 仓库里藏着不少现成好用的提示词模板～',
    '长按我拖拽换个姿势，点我立绘就能召唤全站知识库～',
    '模型天梯榜支持 2~4 个主流大模型并排参数对比啦～',
    '每天都有新鲜 arXiv 论文精读入库，记得常回来看看～'
  ]
};

const DEBUG_QUERY_KEY = 'petDebug';
const DEBUG_STORAGE_KEY = 'pet_debug';
const SAFE_TOP_DESKTOP = 72;
const SAFE_BOTTOM_DESKTOP = 64;
const SAFE_BOTTOM_MOBILE = 96;
const DEFAULT_PANEL_SIZE: PanelSize = { width: 520, height: 560 };
const MIN_PANEL_SIZE: PanelSize = { width: 360, height: 380 };
const MAX_PANEL_SIZE: PanelSize = { width: 760, height: 760 };

const splitReferences = (content: string) => {
  const match = content.match(/参考文章[:：]/);
  if (!match || match.index === undefined) {
    return { main: content, refs: '' };
  }
  const main = content.slice(0, match.index).trim();
  const refs = content.slice(match.index).replace(/^参考文章[:：]\s*/g, '').trim();
  return { main, refs };
};

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

/** 判断是否为文章/热点阅读详情页（自动切换右下角克制迷你胶囊态，绝不遮挡左侧 TOC 与正文） */
export const isReadingDetailRoute = (pathname: string): boolean =>
  /^\/(?:hotspots\/\d+|articles\/\d+|article\/[^/]+)(?:\/)?$/.test(pathname || '');

const clampPosition = (
  x: number,
  y: number,
  viewportWidth: number,
  viewportHeight: number,
  size: number,
  safeTop: number,
  safeBottom: number
) => {
  const paddingX = 12;
  const minX = paddingX;
  const maxX = Math.max(paddingX, viewportWidth - size - paddingX);
  const minY = Math.max(safeTop, 12);
  const maxY = Math.max(minY, viewportHeight - size - safeBottom);
  return {
    x: clamp(x, minX, maxX),
    y: clamp(y, minY, maxY)
  };
};

const clampPanelSize = (size: PanelSize, viewportWidth: number, viewportHeight: number): PanelSize => {
  const maxWidth = Math.min(MAX_PANEL_SIZE.width, Math.max(MIN_PANEL_SIZE.width, viewportWidth - 48));
  const maxHeight = Math.min(MAX_PANEL_SIZE.height, Math.max(MIN_PANEL_SIZE.height, viewportHeight - SAFE_TOP_DESKTOP - 48));
  return {
    width: Math.round(clamp(size.width, MIN_PANEL_SIZE.width, maxWidth)),
    height: Math.round(clamp(size.height, MIN_PANEL_SIZE.height, maxHeight))
  };
};

const formatTime = (date: Date) => date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

const getSafeSrc = (src: string, failedSet: Set<string>, fallback: string) => {
  if (!src) return fallback;
  if (failedSet.has(src)) return fallback;
  return src;
};

/** 思考中的三点动画（原来在两处重复） */
const TypingDots: React.FC = () => (
    <span className="animate-pulse text-slate-400 dark:text-slate-500 flex items-center gap-2">
        <span>思考中</span>
        <span className="flex gap-1">
            <span className="w-1.5 h-1.5 bg-rose-400 rounded-full animate-bounce" style={{ animationDelay: '0ms' }}></span>
            <span className="w-1.5 h-1.5 bg-rose-400 rounded-full animate-bounce" style={{ animationDelay: '150ms' }}></span>
            <span className="w-1.5 h-1.5 bg-rose-400 rounded-full animate-bounce" style={{ animationDelay: '300ms' }}></span>
        </span>
    </span>
);

/**
 * 一条消息气泡。
 *
 * 之前桌面悬浮窗和移动端弹窗各写了一份几乎一模一样的渲染（含头像、气泡圆角、
 * Markdown 渲染、参考文章卡片），改样式很容易只改一处。现在只此一份。
 */
/**
 * 「问倒了转人工」：看板娘答不上来时，把这轮对话一键落成「问千禧」的论坛帖。
 *
 * 复用游客发帖管线（POST /forum/threads，蜜罐/限流全生效），零后端改动；
 * 版块 id 动态取第一个活跃版块（论坛收缩为单版「问千禧」后即它）。
 * 组装规则：标题=访客最后的问题，正文=最近一轮问答 + 来源说明。
 */
const EscalateToQianxi: React.FC<{ messages: ChatMessage[]; theme: PetTheme }> = ({ messages, theme }) => {
    const [open, setOpen] = useState(false);
    const [nickname, setNickname] = useState('');
    const [sending, setSending] = useState(false);
    const [result, setResult] = useState<{ id: number } | null>(null);
    const [error, setError] = useState('');

    // 最近一轮：最后一条用户消息 + 其后最后一条助手回答
    const lastUser = [...messages].reverse().find(m => m.role === 'user');
    const lastAssistant = [...messages].reverse().find(m => m.role === 'assistant');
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
        } catch (e: any) {
            setError(e?.response?.data?.detail || e?.message || '提交失败，稍后再试');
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
        <div className={`mt-1.5 rounded-lg ${theme.messageAssistantBorder} bg-white/70 dark:bg-slate-800/60 px-3 py-2.5 text-xs ${theme.messageAssistantText}`}>
            <div className="font-semibold mb-1.5">把这个问题转成「问千禧」的提问帖</div>
            <div className="text-slate-500 dark:text-slate-400 mb-2 break-words">「{question}」</div>
            <div className="flex gap-2">
                <input
                    type="text"
                    value={nickname}
                    onChange={e => setNickname(e.target.value)}
                    placeholder="你的昵称（可选）"
                    maxLength={50}
                    className="flex-1 min-w-0 rounded-md border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-700 px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary-400"
                />
                <button
                    type="button"
                    onClick={submit}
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

const mergePetWebResults = (
    prev: WebSearchResultItem[],
    next: WebSearchResultItem[]
): WebSearchResultItem[] => {
    if (!next.length) return prev;
    const seen = new Set(prev.map((item) => item.url));
    const merged = [...prev];
    for (const item of next) {
        if (!item?.url || seen.has(item.url)) continue;
        seen.add(item.url);
        merged.push(item);
    }
    return merged;
};

/** 从 /chat/session/{id}/history 还原完整消息（含 thinking_content / tool_trace / sag2Traces / webResults / attachments / context_usage） */
const hydrateHistoryMessages = (
    hist: ChatSessionWithMessages
): { messages: PetChatMessage[]; latestUsage: ContextUsage | null } => {
    let latestUsage: ContextUsage | null = null;
    const restored: PetChatMessage[] = (hist.messages || []).map((m, idx) => {
        const usage = normalizeContextUsage(m.token_usage ?? m.token_usage_json);
        if (usage) latestUsage = usage;

        const attachments =
            (Array.isArray(m.attachments) && m.attachments.length > 0
                ? m.attachments
                : parseJsonField<ChatAttachmentItem[]>(m.attachments_json)) || undefined;

        const traceRecords =
            (Array.isArray(m.tool_trace) && m.tool_trace.length > 0
                ? m.tool_trace
                : parseJsonField<ToolTraceRecord[]>(m.tool_trace_json)) || [];

        const toolSteps: ReasoningToolStep[] = [];
        const sag2Traces: Sag2Trace[] = [];
        let webResults: WebSearchResultItem[] = [];

        if (Array.isArray(traceRecords)) {
            traceRecords.forEach((rec, rIdx) => {
                if (!rec || typeof rec !== 'object') return;
                const rawName = String(rec.name || 'tool').replace(/^mcp__sag2__/, '');
                const argVal = rec.arguments ?? rec.input;
                const argStr =
                    typeof argVal === 'string'
                        ? argVal
                        : argVal !== undefined && argVal !== null
                          ? JSON.stringify(argVal)
                          : undefined;
                const tr = extractSag2Trace(rec.sag2_trace ?? rec.result);
                if (tr) sag2Traces.push(tr);
                const wRes =
                    Array.isArray(rec.web_results) && rec.web_results.length > 0
                        ? rec.web_results
                        : extractWebResults(rec.result, rawName);
                if (wRes.length > 0) {
                    webResults = mergePetWebResults(webResults, wRes);
                }
                toolSteps.push({
                    id: rec.tool_call_id || `h-${m.id ?? idx}-${rIdx}`,
                    name: rawName,
                    arguments: argStr,
                    result: rec.result,
                    summary: rec.summary,
                    ok: rec.ok !== false,
                    status: rec.ok === false ? 'error' : 'ok',
                    kind:
                        rec.kind ||
                        (rawName.includes('web_')
                            ? 'web'
                            : rawName.startsWith('sag2_')
                              ? 'sag2'
                              : 'tool'),
                    sag2_trace: tr,
                    web_results: wRes.length ? wRes : undefined,
                });
            });
        }

        return {
            id: String(m.id ?? idx),
            role: m.role as 'user' | 'assistant' | 'system',
            content: m.content || '',
            timestamp: new Date(m.created_at),
            thinking: m.thinking_content || undefined,
            toolSteps: toolSteps.length ? toolSteps : undefined,
            sag2Traces: sag2Traces.length ? sag2Traces : undefined,
            webResults: webResults.length ? webResults : undefined,
            attachments: attachments && attachments.length ? attachments : undefined,
            streaming: false,
        };
    });

    if (!latestUsage && hist.last_context_tokens && hist.last_context_tokens > 0) {
        latestUsage = {
            prompt_tokens: hist.last_context_tokens,
            completion_tokens: 0,
            total_tokens: hist.last_context_tokens,
            max_context_tokens: 500_000,
            usage_ratio: Math.min(1, hist.last_context_tokens / 500_000),
            estimated: true,
        };
    }

    return { messages: restored, latestUsage };
};

const ChatBubble: React.FC<{
    msg: PetChatMessage;
    theme: PetTheme;
    avatarSrc: string;
    currentVariantSrc: string;
    failedImages: React.MutableRefObject<Set<string>>;
    onAvatarError: () => void;
    messages: PetChatMessage[];
    showEscalate?: boolean;
    onNavigate?: () => void;
    chainForceExpanded?: boolean | null;
    msgForceCollapsed?: boolean | null;
    collapseVersion?: number;
}> = ({
    msg,
    theme,
    avatarSrc,
    currentVariantSrc,
    failedImages,
    onAvatarError,
    messages,
    showEscalate,
    onNavigate,
    chainForceExpanded = null,
    msgForceCollapsed = null,
    collapseVersion = 0,
}) => {
    const isUser = msg.role === 'user';
    const hasChain = Boolean(
        !isUser &&
            ((msg.thinking && msg.thinking.trim().length > 0) ||
                (msg.toolSteps && msg.toolSteps.length > 0) ||
                (msg.sag2Traces && msg.sag2Traces.length > 0) ||
                (msg.webResults && msg.webResults.length > 0))
    );

    return (
        <div className={`flex gap-2.5 ${isUser ? 'justify-end' : 'justify-start'}`}>
            {!isUser && (
                <div className={`w-7 h-7 rounded-full ${theme.messageAssistantBg} ${theme.messageAssistantBorder} flex items-center justify-center flex-shrink-0 shadow-sm overflow-hidden p-1 mt-0.5`}>
                    <img
                        src={avatarSrc}
                        alt="小魄罗"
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
            <div className={`min-w-0 max-w-[87%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed shadow-sm break-words ${isUser
                ? `${theme.messageUserBg} rounded-tr-sm`
                : `${theme.messageAssistantBg} ${theme.messageAssistantText} rounded-tl-sm ${theme.messageAssistantBorder}`
                }`}>
                {/* 用户附件徽章（点击图片走 Portal 原图预览） */}
                {isUser && msg.attachments && msg.attachments.length > 0 && (
                    <AttachmentBadgeList attachments={msg.attachments} compact inverted />
                )}

                {/* 助手统一检索与思考链路总胶囊 */}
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
                        metaLabel={
                            msg.attachments?.length ? `含 ${msg.attachments.length} 个附件` : undefined
                        }
                    >
                        <span className="whitespace-pre-wrap break-words">{msg.content}</span>
                    </CollapsibleMessage>
                ) : (
                    msg.content ? (
                        <CollapsibleMessage
                            content={msg.content}
                            collapsible={!msg.streaming && (msg.content.length > 120 || msg.content.split('\n').length > 3)}
                            forceCollapsed={msgForceCollapsed}
                            forceVersion={collapseVersion}
                            compact
                            metaLabel={hasChain ? '含检索链路' : undefined}
                        >
                            {(() => {
                                const { main, refs } = splitReferences(msg.content || '');
                                return (
                                    <div className="space-y-2">
                                        <Suspense fallback={<div className="whitespace-pre-wrap break-words text-sm leading-relaxed">{main}</div>}>
                                            <MarkdownContent variant="chat" allowHtml={false}>
                                                {main}
                                            </MarkdownContent>
                                        </Suspense>
                                        {refs && (
                                            <div className={`rounded-lg ${theme.messageAssistantBorder} bg-white/70 dark:bg-slate-800/60 px-2.5 py-1.5 text-xs ${theme.messageAssistantText}`}>
                                                <div className={`font-semibold ${theme.messageAssistantText} mb-0.5 flex items-center gap-1`}>
                                                    <span aria-hidden>📚</span>参考文章
                                                </div>
                                                <Suspense fallback={<div className="whitespace-pre-wrap break-words text-xs">{refs}</div>}>
                                                    <MarkdownContent variant="chat" allowHtml={false}>
                                                        {refs}
                                                    </MarkdownContent>
                                                </Suspense>
                                            </div>
                                        )}
                                    </div>
                                );
                            })()}
                        </CollapsibleMessage>
                    ) : null
                )}

                {/* 十一期证据评估门：答案没引用来源时的软警示 */}
                {!isUser && msg.evidenceWarning && (
                    <div className="mt-1.5 rounded-md bg-amber-50/80 dark:bg-amber-900/20 border border-amber-100 dark:border-amber-800/40 px-2.5 py-1.5 text-[11px] text-amber-600 dark:text-amber-400">
                        ⚠️ {msg.evidenceWarning}
                    </div>
                )}
                {/* 只在最后一条助手回复上给入口，历史消息不打扰 */}
                {!isUser && showEscalate && msg.content && !msg.streaming && (
                    <EscalateToQianxi messages={messages} theme={theme} />
                )}
            </div>
        </div>
    );
};

const DesktopPet: React.FC = () => {
  const { isAuthenticated } = useAuth();
  const { showToast } = useToast();
  const [isOpen, setIsOpen] = useState(false);
  const [session, setSession] = useState<ChatSession | null>(null);
  // 检修补丁：统一确认弹窗（清空聊天用它，替换原生 window.confirm）
  const { confirm, confirmDialog } = useConfirm();
  const [messages, setMessages] = useState<PetChatMessage[]>([
    {
      id: '1',
      role: 'assistant',
      content: '嗨！我是咕嘎～ 有什么可以帮你的吗？',
      timestamp: new Date()
    }
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const petInputRef = useRef<HTMLTextAreaElement | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);

  // 双开关（默认均关闭）+ 实时 500K 上下文 + 全局折叠控制
  const [enableThinking, setEnableThinking] = useState(false);
  const [enableWebSearch, setEnableWebSearch] = useState(false);
  const [contextUsage, setContextUsage] = useState<ContextUsage | null>(null);
  const [allCollapsed, setAllCollapsed] = useState(false);
  const [collapseVersion, setCollapseVersion] = useState(0);
  const [chainForceExpanded, setChainForceExpanded] = useState<boolean | null>(null);
  const [msgForceCollapsed, setMsgForceCollapsed] = useState<boolean | null>(null);

  const {
    attachments,
    isDraggingOver,
    addFiles,
    removeAttachment,
    clearAttachments,
    handlePaste,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    readyAttachmentIds,
    readyAttachmentItems,
    hasPendingAttachments,
    pendingAttachmentTokens,
  } = useChatAttachments({
    sessionId: session?.id,
    scope: 'chat',
    onToast: showToast,
  });

  const handleToggleAllCollapse = () => {
    const nextCollapsed = !allCollapsed;
    setAllCollapsed(nextCollapsed);
    setChainForceExpanded(!nextCollapsed);
    setMsgForceCollapsed(nextCollapsed);
    setCollapseVersion((v) => v + 1);
  };

  // 发送清空输入后，把多行输入框高度重置回单行（桌面/移动共用一个 ref，互斥渲染）
  useEffect(() => {
    if (!input && petInputRef.current) petInputRef.current.style.height = 'auto';
  }, [input]);
  // 最后一条助手消息的 id：「问倒了转人工」入口只挂在它身上
  const lastAssistantId = useMemo(
    () => [...messages].reverse().find(m => m.role === 'assistant')?.id,
    [messages]
  );
  // 登录用户跨设备双向同步历史（GET /api/v1/chat/sessions/mine）
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyList, setHistoryList] = useState<MyChatSessionItem[] | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);

  const refreshHistoryList = useCallback(async () => {
    if (!isAuthenticated) {
      setHistoryList([]);
      return;
    }
    setHistoryLoading(true);
    try {
      setHistoryList(await getMyChatSessions());
    } catch {
      setHistoryList([]);
    } finally {
      setHistoryLoading(false);
    }
  }, [isAuthenticated]);

  const toggleHistory = async () => {
    if (historyOpen) { setHistoryOpen(false); return; }
    setHistoryOpen(true);
    await refreshHistoryList();
  };

  const openSessionById = useCallback(async (sessionId: string) => {
    setHistoryOpen(false);
    setHistoryLoading(true);
    try {
      const hist = await getChatHistory(sessionId);
      setSession(hist);
      localStorage.setItem(STORAGE_KEYS.chatSession, hist.id);
      const { messages: restored, latestUsage } = hydrateHistoryMessages(hist);
      setMessages(
        restored.length
          ? restored
          : [{ id: '1', role: 'assistant' as const, content: '（历史会话已恢复，继续问我吧～）', timestamp: new Date() }]
      );
      setContextUsage(latestUsage);
      setAllCollapsed(false);
      setChainForceExpanded(null);
      setMsgForceCollapsed(null);
      if (typeof hist.enable_thinking === 'boolean') setEnableThinking(hist.enable_thinking);
      if (typeof hist.enable_web_search === 'boolean') setEnableWebSearch(hist.enable_web_search);
    } catch {
      showToast('加载同步会话失败，请稍后重试', 'error');
    } finally {
      setHistoryLoading(false);
    }
  }, [showToast]);

  const resumeSession = async (item: MyChatSessionItem) => {
    await openSessionById(item.id);
  };

  const handleDeleteHistoryItem = async (e: React.MouseEvent, item: MyChatSessionItem) => {
    e.stopPropagation();
    const ok = await confirm({
      title: '删除同步对话',
      message: `确定删除「${item.title || '未命名对话'}」吗？删除后跨设备同步记录也将一并移除。`,
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await deleteChatSession(item.id);
      setHistoryList((prev) => (prev ? prev.filter((s) => s.id !== item.id) : prev));
      if (session?.id === item.id) {
        setSession(null);
        setContextUsage(null);
        localStorage.removeItem(STORAGE_KEYS.chatSession);
        setMessages([{
          id: '1',
          role: 'assistant',
          content: '嗨！我是咕嘎～ 有什么可以帮你的吗？',
          timestamp: new Date(),
        }]);
      }
      showToast('对话已删除', 'success');
    } catch {
      showToast('删除对话失败', 'error');
    }
  };

  const handleBatchDeleteHistoryBucket = async (bucket: SessionBatchDeleteBucket, countHint?: number) => {
    const label = SESSION_BUCKET_LABELS[bucket];
    const ok = await confirm({
      title: `批量清理「${label}」`,
      message:
        countHint !== undefined
          ? `确定批量删除「${label}」中的 ${countHint} 条同步对话吗？删除后无法恢复。`
          : `确定批量清理「${label}」中的同步对话吗？删除后无法恢复。`,
      confirmText: '确认清理',
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await batchDeleteChatSessions({
        bucket,
        tz_offset_minutes: getLocalTzOffsetMinutes(),
      });
      const deletedSet = new Set(res.deleted_ids);
      setHistoryList((prev) => (prev ? prev.filter((s) => !deletedSet.has(s.id)) : prev));
      if (session?.id && deletedSet.has(session.id)) {
        setSession(null);
        setContextUsage(null);
        localStorage.removeItem(STORAGE_KEYS.chatSession);
        setMessages([{
          id: '1',
          role: 'assistant',
          content: '嗨！我是咕嘎～ 有什么可以帮你的吗？',
          timestamp: new Date(),
        }]);
      }
      showToast(res.message || `已清理 ${res.deleted_count} 条对话`, 'success');
    } catch {
      showToast('批量清理失败', 'error');
    }
  };

  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 0,
    height: typeof window !== 'undefined' ? window.innerHeight : 0,
  }));
  const [position, setPosition] = useState({ x: 24, y: 24 });
  const [isDragging, setIsDragging] = useState(false);
  const [variantId, setVariantId] = useState('default');
  const [petThemeId, setPetThemeId] = useState<PetThemeId>('cute');
  const latestPositionRef = useRef({ x: 24, y: 24 });
  const [bubbleVisible, setBubbleVisible] = useState(false);
  const [bubbleText, setBubbleText] = useState('');
  const [skinMenuSource, setSkinMenuSource] = useState<'top' | 'bottom' | null>(null);
  const [debugEnabled, setDebugEnabled] = useState(false);
  const [debugOpen, setDebugOpen] = useState(false);
  const [debugLogs, setDebugLogs] = useState<Array<{ time: string; reason: string }>>([]);
  const [debugBadge, setDebugBadge] = useState(0);
  const [imageErrorTick, setImageErrorTick] = useState(0);
  const location = useLocation();
  const [drawerMode, setDrawerMode] = useState<'partial' | 'full'>('partial');
  const [drawerDrag, setDrawerDrag] = useState(0);
  const [drawerDragging, setDrawerDragging] = useState(false);
  const [panelSize, setPanelSize] = useState<PanelSize>(DEFAULT_PANEL_SIZE);
  const [panelResizing, setPanelResizing] = useState(false);
  const failedImageRef = useRef(new Set<string>());
  const drawerStartRef = useRef(0);
  const panelResizeRef = useRef({ active: false, startX: 0, startY: 0, startWidth: DEFAULT_PANEL_SIZE.width, startHeight: DEFAULT_PANEL_SIZE.height, direction: 'right' as 'left' | 'right' });

  const bubbleTimerRef = useRef<number | null>(null);
  const idleTimerRef = useRef<number | null>(null);
  const dragStateRef = useRef({ active: false, startX: 0, startY: 0, originX: 0, originY: 0, moved: false, allowClick: true });
  const bubbleStatsRef = useRef({ count: 0, lastAt: 0 });
  const bubbleCursorRef = useRef<Record<string, number>>({});
  const lastBubbleTextRef = useRef<string>('');
  const triggerFlagsRef = useRef({ welcome: false, scroll: false, copy: false, article: false, idle: false, back: false });
  const skinMenuRef = useRef<HTMLDivElement>(null);

  const isMobile = viewport.width > 0 && viewport.width < 768;
  const isReadingDetail = useMemo(
    () => isReadingDetailRoute(location.pathname),
    [location.pathname],
  );
  const avatarSize = isMobile ? 64 : 88;

  const currentVariant = useMemo(
    () => PET_VARIANTS.find((item) => item.id === variantId) || PET_VARIANTS[0],
    [variantId]
  );

  const currentTheme = PET_THEMES[petThemeId] || PET_THEMES.cute;

  const safeTop = isMobile ? 12 : SAFE_TOP_DESKTOP;
  const safeBottom = isMobile ? SAFE_BOTTOM_MOBILE : SAFE_BOTTOM_DESKTOP;

  const fallbackSrc = FALLBACK_PET_SRC;
  const avatarSrc = useMemo(
    () => getSafeSrc(currentVariant.src, failedImageRef.current, fallbackSrc),
    [currentVariant.src, fallbackSrc, imageErrorTick]
  );

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    latestPositionRef.current = position;
  }, [position]);

  const clearBubbleTimer = () => {
    if (bubbleTimerRef.current) {
      window.clearTimeout(bubbleTimerRef.current);
      bubbleTimerRef.current = null;
    }
  };

  const hideBubble = () => {
    clearBubbleTimer();
    setBubbleVisible(false);
  };

  const recordDebug = (reason: string) => {
    if (!debugEnabled) return;
    const time = formatTime(new Date());
    setDebugLogs((prev) => [{ time, reason }, ...prev].slice(0, 20));
    setDebugBadge((prev) => prev + 1);
  };

  const toggleSkinMenu = (source: 'top' | 'bottom') => {
    setSkinMenuSource((prev) => (prev === source ? null : source));
  };
  const closeSkinMenu = () => setSkinMenuSource(null);

  const pickNextFunBubble = useCallback((reason: BubbleReason) => {
    const pool = FUN_BUBBLE_POOLS[reason] || FUN_BUBBLE_POOLS.carousel;
    const cursor = bubbleCursorRef.current[reason] ?? 0;
    bubbleCursorRef.current[reason] = cursor + 1;
    let candidate = pool[cursor % pool.length];
    if (candidate === lastBubbleTextRef.current) {
      const altPool = FUN_BUBBLE_POOLS.carousel;
      candidate = altPool[(cursor + 1) % altPool.length];
    }
    return candidate;
  }, []);

  const showBubble = useCallback(
    (reason: BubbleReason, options?: { minCooldownMs?: number }) => {
      if (isMobile || isReadingDetail || isOpen || isDragging) return false;
      const now = Date.now();
      const cooldownMs = options?.minCooldownMs ?? 18000;
      if (now - bubbleStatsRef.current.lastAt < cooldownMs) return false;

      const nextText = pickNextFunBubble(reason);
      bubbleStatsRef.current.count += 1;
      bubbleStatsRef.current.lastAt = now;
      lastBubbleTextRef.current = nextText;

      setBubbleText(nextText);
      setBubbleVisible(true);
      recordDebug(`bubble:${reason}`);

      clearBubbleTimer();
      bubbleTimerRef.current = window.setTimeout(() => {
        setBubbleVisible(false);
      }, 7000);
      return true;
    },
    [isMobile, isReadingDetail, isOpen, isDragging, pickNextFunBubble],
  );

  useEffect(() => {
    const updateViewport = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    updateViewport();
    window.addEventListener('resize', updateViewport);
    return () => window.removeEventListener('resize', updateViewport);
  }, []);

  useEffect(() => {
    if (!viewport.width || !viewport.height) return;

    const storedVariant = localStorage.getItem(STORAGE_KEYS.variant);
    if (storedVariant) {
      setVariantId(storedVariant);
    }

    const storedTheme = localStorage.getItem(STORAGE_KEYS.theme) as PetThemeId | null;
    if (storedTheme && PET_THEMES[storedTheme]) {
      setPetThemeId(storedTheme);
    }

    const storedPanelSize = localStorage.getItem(STORAGE_KEYS.panelSize);
    if (storedPanelSize) {
      try {
        const parsed = JSON.parse(storedPanelSize) as PanelSize;
        if (Number.isFinite(parsed.width) && Number.isFinite(parsed.height)) {
          setPanelSize(clampPanelSize(parsed, viewport.width, viewport.height));
        }
      } catch (_e) {
        localStorage.removeItem(STORAGE_KEYS.panelSize);
      }
    }

    const storedPosition = localStorage.getItem(STORAGE_KEYS.position);
    if (storedPosition) {
      try {
        const parsed = JSON.parse(storedPosition) as { x: number; y: number };
        const clamped = clampPosition(parsed.x, parsed.y, viewport.width, viewport.height, avatarSize, safeTop, safeBottom);
        setPosition(clamped);
      } catch (error) {
        localStorage.removeItem(STORAGE_KEYS.position);
      }
    } else {
      const defaultX = 24;
      const defaultY = viewport.height - avatarSize - safeBottom;
      setPosition(clampPosition(defaultX, defaultY, viewport.width, viewport.height, avatarSize, safeTop, safeBottom));
    }

    const queryParams = new URLSearchParams(window.location.search);
    const queryDebug = queryParams.get(DEBUG_QUERY_KEY);
    const storedDebug = localStorage.getItem(DEBUG_STORAGE_KEY);
    const enabled = queryDebug === '1' || storedDebug === '1';
    if (queryDebug === '1') {
      localStorage.setItem(DEBUG_STORAGE_KEY, '1');
    }
    setDebugEnabled(enabled);
  }, [viewport.width, viewport.height, avatarSize, safeTop, safeBottom]);

  useEffect(() => {
    if (!viewport.width || !viewport.height || isMobile) return;
    setPanelSize((prev) => clampPanelSize(prev, viewport.width, viewport.height));
  }, [viewport.width, viewport.height, isMobile]);

  useEffect(() => {
    if (isMobile) return;
    localStorage.setItem(STORAGE_KEYS.panelSize, JSON.stringify(panelSize));
  }, [panelSize, isMobile]);

  useEffect(() => {
    if (!viewport.width || !viewport.height) return;
    setPosition((prev) => clampPosition(prev.x, prev.y, viewport.width, viewport.height, avatarSize, safeTop, safeBottom));
  }, [viewport.width, viewport.height, avatarSize, safeTop, safeBottom]);

  useEffect(() => {
    if (!viewport.width || !viewport.height || isMobile) return;
    setPanelSize((prev) => clampPanelSize(prev, viewport.width, viewport.height));
  }, [viewport.width, viewport.height, isMobile]);

  useEffect(() => {
    if (isMobile) return;
    localStorage.setItem(STORAGE_KEYS.panelSize, JSON.stringify(panelSize));
  }, [panelSize, isMobile]);

  useEffect(() => {
    PET_VARIANTS.forEach((variant) => {
      if (!variant.src) return;
      const img = new Image();
      img.onload = () => {
        if (failedImageRef.current.has(variant.src)) {
          failedImageRef.current.delete(variant.src);
          setImageErrorTick((tick) => tick + 1);
        }
      };
      img.onerror = () => {
        failedImageRef.current.add(variant.src);
        setImageErrorTick((tick) => tick + 1);
      };
      img.src = variant.src;
    });
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages, isOpen]);

  useEffect(() => {
    if (isOpen) {
      hideBubble();
      recordDebug('panel:open');
      closeSkinMenu();
    }
  }, [isOpen]);

  useEffect(() => {
    if (!skinMenuSource) return;

    const handleOutsideClick = (event: MouseEvent) => {
      if (skinMenuRef.current && !skinMenuRef.current.contains(event.target as Node)) {
        closeSkinMenu();
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [skinMenuSource]);

  // 切换到移动端宽度或进入阅读详情页时立即收起气泡，绝不干扰正文与 TOC
  useEffect(() => {
    if ((isMobile || isReadingDetail) && bubbleVisible) {
      hideBubble();
    }
  }, [isMobile, isReadingDetail, bubbleVisible]);

  // 首次挂载后 3.2s 弹出欢迎趣味气泡（纯本地轮播文案，零模型消耗；移动端禁用）
  useEffect(() => {
    if (isMobile || triggerFlagsRef.current.welcome) return;
    if (isOpen || isDragging) return;
    const timer = window.setTimeout(() => {
      if (showBubble('welcome', { minCooldownMs: 0 })) {
        triggerFlagsRef.current.welcome = true;
      }
    }, 3200);
    return () => window.clearTimeout(timer);
  }, [isMobile, isOpen, isDragging, showBubble]);

  // 最小化期间定时温和轮播趣味文案（每 32s 轮换一次，不重复上一条；移动端禁用）
  useEffect(() => {
    if (isMobile || isOpen || isDragging) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        showBubble('carousel', { minCooldownMs: 25000 });
      }
    }, 32000);
    return () => window.clearInterval(interval);
  }, [isMobile, isOpen, isDragging, showBubble]);

  // 监听 SPA 路由变化，进入文章/热点详情页时弹出阅读小贴士（移动端禁用）
  useEffect(() => {
    if (isMobile || isOpen || isDragging) return;
    const path = location.pathname || '';
    if (path.includes('/article/') || path.includes('/articles/') || path.includes('/hotspots/')) {
      if (!triggerFlagsRef.current.article) {
        if (showBubble('article', { minCooldownMs: 12000 })) {
          triggerFlagsRef.current.article = true;
        }
      }
    }
  }, [location.pathname, isMobile, isOpen, isDragging, showBubble]);

  useEffect(() => {
    if (isMobile) return;
    const handleScroll = () => {
      if (isOpen || isDragging || triggerFlagsRef.current.scroll) return;
      const scrollHeight = document.documentElement.scrollHeight;
      const scrollTop = window.scrollY || document.documentElement.scrollTop;
      const progress = (scrollTop + window.innerHeight) / Math.max(scrollHeight, 1);
      if (progress > 0.6) {
        if (showBubble('scroll', { minCooldownMs: 15000 })) {
          triggerFlagsRef.current.scroll = true;
        }
      }
    };

    const handleCopy = () => {
      if (isOpen || isDragging || triggerFlagsRef.current.copy) return;
      if (showBubble('copy', { minCooldownMs: 12000 })) {
        triggerFlagsRef.current.copy = true;
      }
    };

    const handleVisibility = () => {
      if (isOpen || isDragging) return;
      if (document.visibilityState === 'visible' && !triggerFlagsRef.current.back) {
        if (showBubble('back', { minCooldownMs: 18000 })) {
          triggerFlagsRef.current.back = true;
        }
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    document.addEventListener('copy', handleCopy);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.removeEventListener('scroll', handleScroll);
      document.removeEventListener('copy', handleCopy);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [isMobile, isOpen, isDragging, showBubble]);

  useEffect(() => {
    if (isMobile) return;
    const resetIdleTimer = () => {
      if (idleTimerRef.current) {
        window.clearTimeout(idleTimerRef.current);
      }
      if (isOpen || isDragging) return;
      idleTimerRef.current = window.setTimeout(() => {
        if (!triggerFlagsRef.current.idle) {
          if (showBubble('idle', { minCooldownMs: 18000 })) {
            triggerFlagsRef.current.idle = true;
          }
        }
      }, 22000);
    };

    const activityEvents: Array<keyof WindowEventMap> = ['mousemove', 'keydown', 'scroll', 'touchstart'];
    activityEvents.forEach((event) => window.addEventListener(event, resetIdleTimer, { passive: true }));
    resetIdleTimer();

    return () => {
      activityEvents.forEach((event) => window.removeEventListener(event, resetIdleTimer));
      if (idleTimerRef.current) {
        window.clearTimeout(idleTimerRef.current);
      }
    };
  }, [isMobile, isOpen, isDragging, showBubble]);

  const initSession = async () => {
    try {
      const storedSessionId = localStorage.getItem(STORAGE_KEYS.chatSession);
      if (storedSessionId) {
        const history = await getChatHistory(storedSessionId);
        setSession(history);
        const { messages: restored, latestUsage } = hydrateHistoryMessages(history);
        if (restored.length > 0) {
          setMessages(restored);
        }
        if (latestUsage) setContextUsage(latestUsage);
        if (typeof history.enable_thinking === 'boolean') setEnableThinking(history.enable_thinking);
        if (typeof history.enable_web_search === 'boolean') setEnableWebSearch(history.enable_web_search);
      }
    } catch (error) {
      localStorage.removeItem(STORAGE_KEYS.chatSession);
    }
  };

  useEffect(() => {
    if (isOpen && !session) {
      void initSession();
    }
  }, [isOpen]);

  const handleStopStream = () => {
    streamAbortRef.current?.abort();
    streamAbortRef.current = null;
    setLoading(false);
  };

  const handleVoiceTranscript = (text: string) => {
    setInput((prev) => {
      const next = prev.trim() ? `${prev.trim()} ${text}` : text;
      requestAnimationFrame(() => {
        if (petInputRef.current) {
          petInputRef.current.focus();
          petInputRef.current.style.height = 'auto';
          petInputRef.current.style.height = `${Math.min(petInputRef.current.scrollHeight, 112)}px`;
        }
      });
      return next;
    });
  };

  // textOverride：外部唤起（文章页导读卡 poro-ask 事件）直接指定问题，
  // 不依赖 input state 的渲染时序——打开面板和发送可能发生在同一拍
  const handleSend = async (textOverride?: string) => {
    if (loading) return;
    if (!textOverride && hasPendingAttachments) {
      showToast('附件仍在解析中，请稍候片刻再发送', 'info');
      return;
    }

    const rawText = (textOverride ?? input).trim();
    const attachIds = textOverride ? [] : [...readyAttachmentIds];
    const attachSnapshots = textOverride ? [] : [...readyAttachmentItems];
    const contentToSend = rawText || (attachIds.length > 0 ? '请结合我上传的附件进行分析与解答。' : '');
    if (!contentToSend) return;

    const userMessage: PetChatMessage = {
      id: Date.now().toString(),
      role: 'user',
      content: contentToSend,
      attachments: attachSnapshots.length > 0 ? attachSnapshots : undefined,
      timestamp: new Date()
    };

    setMessages(prev => [...prev, userMessage]);
    if (!textOverride) {
      setInput('');
      clearAttachments();
    }
    setLoading(true);

    const startedAt = Date.now();
    const controller = new AbortController();
    streamAbortRef.current = controller;

    try {
      let currentSession = session;

      if (!currentSession) {
        currentSession = await createChatSession(`与${currentVariant.label}的对话`);
        setSession(currentSession);
        localStorage.setItem(STORAGE_KEYS.chatSession, currentSession.id);
      }

      const aiMessageId = (Date.now() + 1).toString();
      const aiMessage: PetChatMessage = {
        id: aiMessageId,
        role: 'assistant',
        content: '',
        thinking: '',
        toolSteps: [],
        sag2Traces: [],
        webResults: [],
        streaming: true,
        timestamp: new Date()
      };
      setMessages(prev => [...prev, aiMessage]);

      const patchAi = (patch: Partial<PetChatMessage>) => {
        setMessages(prev => prev.map(msg => (msg.id === aiMessageId ? { ...msg, ...patch } : msg)));
      };

      let fullContent = '';
      let stepCounter = 0;

      await streamAgenticChat(
        currentSession.id,
        contentToSend,
        (event) => {
          switch (event.type) {
            case 'ready': {
              setSession((prev) =>
                prev
                  ? {
                      ...prev,
                      id: event.session_id || prev.id,
                      is_ephemeral: event.is_ephemeral ?? prev.is_ephemeral,
                      expires_at: event.expires_at ?? prev.expires_at,
                      synced_to_admin: event.synced ?? prev.synced_to_admin,
                    }
                  : prev
              );
              break;
            }
            case 'reasoning': {
              setMessages(prev => prev.map(msg => {
                if (msg.id !== aiMessageId) return msg;
                return { ...msg, thinking: (msg.thinking || '') + (event.content || '') };
              }));
              break;
            }
            case 'tool_start': {
              stepCounter += 1;
              const rawName = String(event.name || 'tool').replace(/^mcp__sag2__/, '');
              const step: ReasoningToolStep = {
                id: event.tool_call_id || `tool-${stepCounter}-${Date.now()}`,
                name: rawName,
                arguments: event.input,
                status: 'running',
                kind:
                  event.kind ||
                  (rawName.includes('web_')
                    ? 'web'
                    : rawName.startsWith('sag2_')
                      ? 'sag2'
                      : 'tool'),
              };
              setMessages(prev => prev.map(msg => {
                if (msg.id !== aiMessageId) return msg;
                return { ...msg, toolSteps: [...(msg.toolSteps || []), step] };
              }));
              break;
            }
            case 'tool_result': {
              const rawName = String(event.name || 'tool').replace(/^mcp__sag2__/, '');
              setMessages(prev => prev.map(msg => {
                if (msg.id !== aiMessageId) return msg;
                const steps = msg.toolSteps || [];
                const targetIdx = event.tool_call_id
                  ? steps.findIndex((s) => s.id === event.tool_call_id)
                  : (() => {
                      const rev = [...steps].reverse().findIndex(
                        (s) => s.name === rawName && s.status === 'running'
                      );
                      return rev === -1 ? -1 : steps.length - 1 - rev;
                    })();
                const nextSteps =
                  targetIdx === -1
                    ? steps
                    : steps.map((s, idx) =>
                        idx === targetIdx
                          ? {
                              ...s,
                              status: event.ok ? ('ok' as const) : ('error' as const),
                              ok: event.ok,
                              summary: event.summary,
                              result: event.result,
                              sag2_trace: event.sag2_trace || s.sag2_trace,
                              web_results: event.web_results || s.web_results,
                            }
                          : s
                      );
                return { ...msg, toolSteps: nextSteps };
              }));
              break;
            }
            case 'sag2_trace': {
              setMessages(prev => prev.map(msg => {
                if (msg.id !== aiMessageId) return msg;
                return { ...msg, sag2Traces: [...(msg.sag2Traces || []), event.trace] };
              }));
              break;
            }
            case 'web_results': {
              setMessages(prev => prev.map(msg => {
                if (msg.id !== aiMessageId) return msg;
                return { ...msg, webResults: mergePetWebResults(msg.webResults || [], event.results) };
              }));
              break;
            }
            case 'context_usage': {
              setContextUsage(event.usage);
              break;
            }
            case 'text': {
              fullContent += event.content;
              patchAi({ content: fullContent });
              break;
            }
            case 'evidence_warning': {
              patchAi({ evidenceWarning: event.message });
              break;
            }
            case 'error': {
              fullContent = fullContent || event.message;
              patchAi({ content: fullContent, streaming: false });
              break;
            }
            case 'done': {
              if (event.context_usage) {
                setContextUsage(event.context_usage);
              }
              setMessages(prev => prev.map(msg => {
                if (msg.id !== aiMessageId) return msg;
                const traces =
                  msg.sag2Traces && msg.sag2Traces.length > 0
                    ? msg.sag2Traces
                    : event.sag2_traces || [];
                return {
                  ...msg,
                  sag2Traces: traces,
                  streaming: false,
                  elapsedMs: Date.now() - startedAt,
                };
              }));
              if (isAuthenticated) {
                void refreshHistoryList();
              }
              break;
            }
          }
        },
        {
          enable_thinking: enableThinking,
          enable_web_search: enableWebSearch,
          attachment_ids: attachIds,
          signal: controller.signal,
        }
      );
      recordDebug('chat:stream_done');
    } catch (error: any) {
      const aborted = controller.signal.aborted;
      const errorMessage = aborted
        ? '已停止生成'
        : error?.message || '抱歉，我遇到了一些问题。请确保后端服务正常运行。';
      setMessages(prev => {
        const lastMsg = prev[prev.length - 1];
        if (lastMsg && lastMsg.role === 'assistant') {
          return prev.map(msg =>
            msg.id === lastMsg.id
              ? {
                  ...msg,
                  content: msg.content || errorMessage,
                  streaming: false,
                  elapsedMs: Date.now() - startedAt,
                }
              : msg
          );
        }
        return [...prev, {
          id: (Date.now() + 2).toString(),
          role: 'assistant',
          content: errorMessage,
          streaming: false,
          timestamp: new Date()
        }];
      });
    } finally {
      streamAbortRef.current = null;
      setLoading(false);
      setMessages(prev => prev.map(msg => (msg.streaming ? { ...msg, streaming: false } : msg)));
    }
  };

  const handleClearChat = async () => {
    // 检修补丁：原生 window.confirm 换统一 ConfirmDialog（深色模式下白框撕裂）
    const ok = await confirm({
      title: '开启新对话',
      message: isAuthenticated
        ? '当前对话已云端同步保存，确定开启一段全新对话吗？'
        : '当前临时对话将被清空，看板娘会重新开场。确定吗？',
      confirmText: isAuthenticated ? '新对话' : '清空',
      danger: !isAuthenticated,
    });
    if (ok) {
      streamAbortRef.current?.abort();
      setMessages([{
        id: '1',
        role: 'assistant',
        content: `嗨！我是${currentVariant.label}～ 有什么可以帮你的吗？`,
        timestamp: new Date()
      }]);
      setSession(null);
      setContextUsage(null);
      setEnableThinking(false);
      setEnableWebSearch(false);
      setAllCollapsed(false);
      setChainForceExpanded(null);
      setMsgForceCollapsed(null);
      clearAttachments();
      localStorage.removeItem(STORAGE_KEYS.chatSession);
      recordDebug('chat:clear');
    }
  };

  const handlePointerDown = (event: React.PointerEvent, allowClick: boolean) => {
    if (event.button !== 0) return;
    if (isMobile) {
      if (allowClick) {
        setIsOpen((prev) => !prev);
      }
      return;
    }
    event.preventDefault();
    dragStateRef.current = {
      active: true,
      startX: event.clientX,
      startY: event.clientY,
      originX: position.x,
      originY: position.y,
      moved: false,
      allowClick
    };

    const handlePointerMove = (moveEvent: PointerEvent) => {
      if (!dragStateRef.current.active || !viewport.width || !viewport.height) return;
      const dx = moveEvent.clientX - dragStateRef.current.startX;
      const dy = moveEvent.clientY - dragStateRef.current.startY;
      if (!dragStateRef.current.moved && Math.hypot(dx, dy) > 3) {
        dragStateRef.current.moved = true;
        setIsDragging(true);
      }
      const next = clampPosition(
        dragStateRef.current.originX + dx,
        dragStateRef.current.originY + dy,
        viewport.width,
        viewport.height,
        avatarSize,
        safeTop,
        safeBottom
      );
      setPosition(next);
    };

    const handlePointerUp = () => {
      dragStateRef.current.active = false;
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);

      if (dragStateRef.current.moved) {
        setIsDragging(false);
        localStorage.setItem(STORAGE_KEYS.position, JSON.stringify(latestPositionRef.current));
        return;
      }

      if (dragStateRef.current.allowClick) {
        setIsOpen((prev) => !prev);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp, { once: true });
  };

  const handleBubbleClick = () => {
    hideBubble();
    setIsOpen(true);
    recordDebug('bubble:click');
  };

  const handleThemeSelect = (nextTheme: PetThemeId) => {
    setPetThemeId(nextTheme);
    localStorage.setItem(STORAGE_KEYS.theme, nextTheme);
    recordDebug(`theme:${nextTheme}`);
  };

  const handleVariantSelect = (variant: PetVariant) => {
    setVariantId(variant.id);
    localStorage.setItem(STORAGE_KEYS.variant, variant.id);
    closeSkinMenu();
    recordDebug(`variant:${variant.id}`);
  };

  const panelWidth = isMobile ? Math.min(viewport.width, 420) : panelSize.width;
  const panelHeight = isMobile ? Math.min(Math.round(viewport.height * 0.78), 620) : panelSize.height;

  const drawerHeight = drawerMode === 'full' ? viewport.height : panelHeight;

  // 十期 B3：文章页「可追问导读卡」经 window CustomEvent 唤起——打开面板并直接
  // 发送问题。用 ref 拿最新的 handleSend（它闭包了 session/loading），effect 只挂一次。
  const handleSendRef = useRef(handleSend);
  handleSendRef.current = handleSend;
  const openSessionByIdRef = useRef(openSessionById);
  openSessionByIdRef.current = openSessionById;

  useEffect(() => {
    const win = window as Window & {
      __poroMounted?: boolean;
      __pendingPoroAction?: 'toggle' | 'open' | null;
    };
    win.__poroMounted = true;

    if (win.__pendingPoroAction === 'open') {
      win.__pendingPoroAction = null;
      setIsOpen(true);
    } else if (win.__pendingPoroAction === 'toggle') {
      win.__pendingPoroAction = null;
      setIsOpen((prev) => !prev);
    }

    const onPoroToggle = () => {
      setIsOpen((prev) => !prev);
    };
    const onPoroAsk = (e: Event) => {
      const question = (e as CustomEvent<{ question?: string }>).detail?.question;
      if (!question) return;
      setIsOpen(true);
      void handleSendRef.current(question);
    };
    const onPoroOpenSession = (e: Event) => {
      const sessionId = (e as CustomEvent<{ sessionId?: string }>).detail?.sessionId;
      if (!sessionId) return;
      setIsOpen(true);
      void openSessionByIdRef.current(sessionId);
    };
    window.addEventListener('poro-toggle', onPoroToggle);
    window.addEventListener('poro-ask', onPoroAsk);
    window.addEventListener('poro-open-session', onPoroOpenSession);
    return () => {
      win.__poroMounted = false;
      window.removeEventListener('poro-toggle', onPoroToggle);
      window.removeEventListener('poro-ask', onPoroAsk);
      window.removeEventListener('poro-open-session', onPoroOpenSession);
    };
  }, []);

  useEffect(() => {
    if (isMobile && isOpen) {
      document.body.style.overflow = 'hidden';
      setDrawerMode('partial');
      setDrawerDrag(0);
      return () => {
        document.body.style.overflow = '';
        setDrawerDrag(0);
      };
    }
    return undefined;
  }, [isMobile, isOpen]);

  const panelDirection = useMemo(() => {
    if (!viewport.width || !viewport.height) return 'right';
    if (isMobile) return 'drawer';
    if (isReadingDetail) return 'left';
    const centerX = position.x + avatarSize / 2;
    return centerX > viewport.width / 2 ? 'left' : 'right';
  }, [viewport.width, viewport.height, position.x, avatarSize, isMobile, isReadingDetail]);

  const bubbleDirection = useMemo(() => {
    if (!viewport.width || !viewport.height) return 'right';
    const centerX = position.x + avatarSize / 2;
    const centerY = position.y + avatarSize / 2;
    const isLeft = centerX <= viewport.width / 2;
    const isTop = centerY <= viewport.height / 2;
    if (isTop && isLeft) return 'right-bottom';
    if (isTop && !isLeft) return 'left-bottom';
    if (!isTop && isLeft) return 'right-top';
    return 'left-top';
  }, [viewport.width, viewport.height, position.x, position.y, avatarSize]);

  const handlePanelResizePointerDown = (event: React.PointerEvent, direction: 'left' | 'right') => {
    if (isMobile) return;
    event.preventDefault();
    event.stopPropagation();
    panelResizeRef.current = {
      active: true,
      startX: event.clientX,
      startY: event.clientY,
      startWidth: panelSize.width,
      startHeight: panelSize.height,
      direction
    };
    setPanelResizing(true);
    recordDebug('panel:resize-start');

    const handleMove = (moveEvent: PointerEvent) => {
      const state = panelResizeRef.current;
      if (!state.active) return;
      const deltaX = state.direction === 'right' ? moveEvent.clientX - state.startX : state.startX - moveEvent.clientX;
      const deltaY = moveEvent.clientY - state.startY;
      setPanelSize(clampPanelSize({
        width: state.startWidth + deltaX,
        height: state.startHeight + deltaY
      }, viewport.width, viewport.height));
    };

    const handleUp = () => {
      panelResizeRef.current.active = false;
      setPanelResizing(false);
      recordDebug('panel:resize-end');
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp, { once: true });
  };

  const handleDrawerPointerDown = (event: React.PointerEvent) => {
    if (!isMobile) return;
    event.preventDefault();
    event.stopPropagation();
    drawerStartRef.current = event.clientY;
    setDrawerDragging(true);

    const handleMove = (moveEvent: PointerEvent) => {
      const delta = moveEvent.clientY - drawerStartRef.current;
      setDrawerDrag(delta);
    };

    const handleUp = (upEvent: PointerEvent) => {
      const delta = upEvent.clientY - drawerStartRef.current;
      setDrawerDragging(false);
      setDrawerDrag(0);
      if (delta < -80) {
        setDrawerMode('full');
        recordDebug('drawer:full');
      } else if (delta > 80) {
        setIsOpen(false);
        recordDebug('drawer:close');
      }
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp, { once: true });
  };

  const renderSyncStatusStrip = (closeOnNav = false) => (
    <div className="px-3 py-1.5 border-b border-slate-200/70 dark:border-slate-700/70 bg-slate-50/90 dark:bg-slate-900/80 flex items-center justify-between gap-2 text-[11px] shrink-0">
      {isAuthenticated ? (
        <>
          <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300 font-medium truncate">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
            <Cloud className="w-3 h-3 shrink-0" />
            <span className="truncate">已开启云端双向同步</span>
          </span>
          <button
            type="button"
            onClick={() => void toggleHistory()}
            className="shrink-0 inline-flex items-center gap-1 text-[10.5px] font-medium text-sky-600 dark:text-sky-400 hover:underline"
          >
            <Clock className="w-3 h-3" />
            历史会话
          </button>
        </>
      ) : (
        <>
          <span className="text-slate-500 dark:text-slate-400 truncate">
            临时对话 · 24小时后自动清理（含附件）
          </span>
          <Link
            to="/login"
            onClick={() => {
              if (closeOnNav) setIsOpen(false);
            }}
            className="shrink-0 inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-0.5 text-[10.5px] font-medium text-slate-700 dark:text-slate-200 hover:border-sky-400 hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
          >
            <LogIn className="w-3 h-3" />
            登录同步
          </Link>
        </>
      )}
    </div>
  );

  const renderHistoryPopover = (isMobileSheet = false) => {
    const groupedHistory = groupSessionsByTime(historyList || [], 'all');
    return (
      <div
        className={
          isMobileSheet
            ? `px-3 py-2.5 border-b border-slate-200/80 dark:border-slate-700/80 bg-white/95 dark:bg-slate-900/95 max-h-64 overflow-y-auto`
            : `absolute top-[86px] right-3 z-30 w-76 max-h-80 overflow-y-auto rounded-xl ${currentTheme.panelBorder} bg-white/95 dark:bg-slate-900/95 backdrop-blur-md ${currentTheme.panelShadow} p-2`
        }
      >
        <div className="text-xs font-medium text-slate-600 dark:text-slate-300 px-2 py-1 flex items-center justify-between border-b border-slate-100 dark:border-slate-800 mb-1 gap-2">
          <span>跨设备同步会话</span>
          <div className="flex items-center gap-1.5">
            {isAuthenticated && historyList && historyList.length > 0 && (
              <button
                type="button"
                onClick={() => void handleBatchDeleteHistoryBucket('empty_or_untitled')}
                className="text-[10.5px] text-slate-400 hover:text-rose-500 transition-colors"
                title="清理标题为“新对话”或空消息的无用会话"
              >
                清空无用
              </button>
            )}
            <button
              type="button"
              onClick={() => setHistoryOpen(false)}
              className="text-slate-400 hover:text-slate-700 dark:hover:text-white px-1"
            >
              ✕
            </button>
          </div>
        </div>
        {historyLoading ? (
          <div className="text-xs text-slate-400 px-2 py-3 animate-pulse">加载中…</div>
        ) : !isAuthenticated ? (
          <div className="px-2 py-3 space-y-2 text-xs text-slate-500 dark:text-slate-400">
            <p>登录后可永久保存并跨设备续聊你的历史对话。</p>
            <Link
              to="/login"
              onClick={() => {
                setHistoryOpen(false);
                setIsOpen(false);
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-slate-900 dark:bg-sky-500 text-white dark:text-slate-950 px-2.5 py-1 text-[11px] font-medium"
            >
              前往登录
            </Link>
          </div>
        ) : groupedHistory.length === 0 ? (
          <div className="text-xs text-slate-400 px-2 py-3">暂无同步历史对话，发一条消息即自动保存</div>
        ) : (
          <div className="space-y-2">
            {groupedHistory.map((group) => (
              <div key={group.key} className="space-y-0.5">
                <div className="flex items-center justify-between px-2 py-0.5 text-[10.5px] text-slate-400 dark:text-slate-500">
                  <span>
                    {group.label} · {group.items.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleBatchDeleteHistoryBucket(group.key, group.items.length)}
                    className="text-[10px] hover:text-rose-500 transition-colors"
                  >
                    清空本组
                  </button>
                </div>
                {group.items.map((item) => {
                  const active = session?.id === item.id;
                  const dt = parseSessionDate(item.updated_at || item.created_at);
                  return (
                    <div
                      key={item.id}
                      className={`group flex items-center gap-1 rounded-lg transition-colors ${
                        active
                          ? 'bg-sky-50/90 dark:bg-sky-500/15'
                          : 'hover:bg-slate-100 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void resumeSession(item)}
                        className="flex-1 min-w-0 text-left px-2 py-1.5 text-xs text-slate-700 dark:text-slate-200"
                      >
                        <div className="font-medium truncate">{item.title || '未命名对话'}</div>
                        <div className="text-slate-400 dark:text-slate-500 text-[10px] tabular-nums flex items-center gap-1.5">
                          <span>{item.message_count} 条</span>
                          {item.last_context_tokens ? (
                            <span className="font-mono">· {formatCompactTokens(item.last_context_tokens)}</span>
                          ) : null}
                          <span>
                            ·{' '}
                            {dt
                              ? dt.toLocaleString('zh-CN', {
                                  month: 'numeric',
                                  day: 'numeric',
                                  hour: 'numeric',
                                  minute: 'numeric',
                                })
                              : '刚刚'}
                          </span>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => void handleDeleteHistoryItem(e, item)}
                        title="删除对话"
                        className="shrink-0 p-1.5 mr-1 rounded text-slate-400 opacity-70 group-hover:opacity-100 hover:text-rose-500 transition-colors"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  const renderPetComposer = () => (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`p-2.5 ${currentTheme.panelBg} border-t border-slate-200/70 dark:border-slate-700/70 transition-colors space-y-2`}
    >
      <ChatComposerExtras
        enableThinking={enableThinking}
        onToggleThinking={() => setEnableThinking((v) => !v)}
        enableWebSearch={enableWebSearch}
        onToggleWebSearch={() => setEnableWebSearch((v) => !v)}
        attachments={attachments}
        onAddFiles={addFiles}
        onRemoveAttachment={removeAttachment}
        onVoiceTranscript={handleVoiceTranscript}
        contextUsage={contextUsage}
        pendingAttachmentTokens={pendingAttachmentTokens}
        disabled={loading}
        compact
        onToast={showToast}
      />

      <div
        className={`relative rounded-xl border transition-all ${
          isDraggingOver
            ? 'border-sky-500 ring-2 ring-sky-500/25 bg-sky-50/40 dark:bg-sky-950/30'
            : 'border-slate-200/80 dark:border-slate-700/70 bg-white/80 dark:bg-slate-900/80 focus-within:border-sky-400 dark:focus-within:border-sky-500'
        }`}
        style={{ writingMode: 'horizontal-tb', textOrientation: 'mixed' }}
      >
        <textarea
          rows={1}
          ref={petInputRef}
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            e.target.style.height = 'auto';
            e.target.style.height = `${Math.min(e.target.scrollHeight, 112)}px`;
          }}
          onPaste={handlePaste}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void handleSend();
            }
          }}
          placeholder={
            isDraggingOver
              ? '松手即可上传图片 / PDF / 音频…'
              : hasPendingAttachments
                ? '附件解析中，就绪后即可发送…'
                : '问点什么…（支持 Ctrl+V 粘贴截图 / Enter 发送）'
          }
          disabled={loading}
          className="w-full pl-3.5 pr-11 py-2 bg-transparent text-sm transition-all disabled:opacity-50 text-slate-800 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none resize-none overflow-y-auto max-h-28"
        />
        {loading ? (
          <button
            type="button"
            onClick={handleStopStream}
            title="停止生成"
            className="absolute right-1.5 bottom-1.5 p-1.5 bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-300 dark:hover:bg-slate-600 transition-colors"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void handleSend()}
            disabled={hasPendingAttachments || (!input.trim() && readyAttachmentIds.length === 0)}
            title="发送"
            className="absolute right-1.5 bottom-1.5 p-1.5 bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 rounded-lg transition-colors disabled:opacity-40"
          >
            <Icons.Send className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );

  // 移动端（< 768px）：彻底隐藏悬浮圆球与气泡，避免遮挡正文/热力图/底部按钮；
  // 仅在点击顶栏 AI 按钮或触发 poro-toggle/poro-ask 时挂载全宽底抽屉。
  if (isMobile) {
    return (
      <>
        {isOpen && (
          <div
            className="fixed inset-0 z-[60] overflow-hidden"
            role="dialog"
            aria-modal="true"
            aria-label="小魄罗 AI 助手"
            style={{ writingMode: 'horizontal-tb', textOrientation: 'mixed' }}
          >
            <button
              type="button"
              aria-label="关闭小魄罗对话"
              className="absolute inset-0 bg-slate-900/40 backdrop-blur-[2px]"
              onClick={() => setIsOpen(false)}
            />
            <div
              className={`absolute bottom-0 left-0 right-0 w-full max-w-full rounded-t-2xl ${currentTheme.panelBg} ${currentTheme.panelShadow} ${currentTheme.panelBorder} flex flex-col overflow-hidden pb-[env(safe-area-inset-bottom)] ${drawerDragging ? 'transition-none' : 'transition-all duration-200'}`}
              style={{
                height: drawerHeight,
                maxHeight: '100dvh',
                transform: `translateY(${Math.max(drawerDrag, 0)}px)`,
              }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <div
                className={`flex flex-col gap-2 px-3.5 pt-2.5 pb-2 text-white shrink-0 ${currentTheme.panelHeaderBg}`}
                onPointerDown={handleDrawerPointerDown}
              >
                <div className="flex justify-center">
                  <div className="h-1 w-10 rounded-full bg-white/70" />
                </div>
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <img
                      src={avatarSrc}
                      alt="小魄罗"
                      className="w-7 h-7 rounded-full bg-white/80 p-0.5 shrink-0"
                      onError={() => {
                        if (!failedImageRef.current.has(currentVariant.src)) {
                          failedImageRef.current.add(currentVariant.src);
                          setImageErrorTick((tick) => tick + 1);
                        }
                      }}
                    />
                    <span className="font-bold truncate">小魄罗</span>
                    <span className="text-xs opacity-80 shrink-0">{currentVariant.label}</span>
                  </div>
                  <div
                    className="flex items-center gap-0.5 shrink-0"
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    {messages.length > 2 && (
                      <button
                        type="button"
                        onClick={handleToggleAllCollapse}
                        className="hover:bg-white/20 p-1.5 rounded transition-colors"
                        title={allCollapsed ? '全部展开' : '全部收起'}
                        aria-label={allCollapsed ? '全部展开' : '全部收起'}
                      >
                        {allCollapsed ? (
                          <ChevronsUpDown className="w-4 h-4" />
                        ) : (
                          <ChevronsDownUp className="w-4 h-4" />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void toggleHistory()}
                      className="hover:bg-white/20 p-1.5 rounded transition-colors"
                      title="同步历史"
                      aria-label="同步历史"
                    >
                      <Icons.Clock className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleThemeSelect(petThemeId === 'cute' ? 'minimal' : 'cute')}
                      className="hover:bg-white/20 p-1.5 rounded transition-colors"
                      title="切换风格"
                      aria-label="切换风格"
                    >
                      {petThemeId === 'cute' ? <Icons.Moon className="w-4 h-4" /> : <Icons.Sun className="w-4 h-4" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleSkinMenu('top')}
                      className="hover:bg-white/20 p-1.5 rounded transition-colors"
                      title="变装"
                      aria-label="变装"
                    >
                      <Icons.Sparkles className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleClearChat()}
                      className="hover:bg-white/20 p-1.5 rounded transition-colors"
                      title="开启新对话"
                      aria-label="开启新对话"
                    >
                      <Icons.RefreshCw className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsOpen(false)}
                      className="hover:bg-white/20 p-1.5 rounded transition-colors"
                      title="关闭"
                      aria-label="关闭"
                    >
                      <Icons.ChevronDown className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>

              {renderSyncStatusStrip(true)}

              {historyOpen && renderHistoryPopover(true)}

              {skinMenuSource === 'top' && (
                <div className={`px-3.5 py-2.5 shrink-0 ${currentTheme.panelBorder}`}>
                  <div className="text-xs text-slate-500 dark:text-slate-300 mb-2">风格与变装</div>
                  <div className="grid grid-cols-2 gap-2 mb-2">
                    {(Object.values(PET_THEMES) as PetTheme[]).map((theme) => (
                      <button
                        key={theme.id}
                        type="button"
                        onClick={() => handleThemeSelect(theme.id)}
                        className={`flex items-center justify-center gap-1 rounded-lg border px-2 py-1 text-xs transition-colors ${petThemeId === theme.id
                          ? 'border-rose-300 bg-rose-50/70 dark:bg-slate-700/70'
                          : 'border-slate-200/70 dark:border-slate-600/60 hover:border-rose-200'}
                        `}
                      >
                        <span className={theme.accent}>●</span>
                        <span className="text-slate-700 dark:text-slate-200">{theme.label}</span>
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {PET_VARIANTS.map((variant) => (
                      <button
                        key={variant.id}
                        type="button"
                        onClick={() => handleVariantSelect(variant)}
                        className={`flex flex-col items-center gap-1 rounded-lg border px-1.5 py-1.5 text-xs transition-colors min-w-0 ${variant.id === currentVariant.id
                          ? 'border-rose-300 bg-rose-50/70 dark:bg-slate-700/70'
                          : 'border-slate-200/70 dark:border-slate-600/60 hover:border-rose-200'}
                        `}
                      >
                        <img
                          src={getSafeSrc(variant.src, failedImageRef.current, fallbackSrc)}
                          alt={variant.label}
                          className="w-7 h-7 object-contain"
                          onError={() => {
                            if (!failedImageRef.current.has(variant.src)) {
                              failedImageRef.current.add(variant.src);
                              setImageErrorTick((tick) => tick + 1);
                            }
                          }}
                        />
                        <span className="text-slate-700 dark:text-slate-200 truncate max-w-full">{variant.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div
                className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-3 py-3 space-y-3.5 bg-gradient-to-b from-slate-50/40 to-white/80 dark:from-slate-900/40 dark:to-slate-800/70"
                style={{ writingMode: 'horizontal-tb', textOrientation: 'mixed' }}
              >
                {messages.map((msg) => (
                  <ChatBubble
                    key={msg.id}
                    msg={msg}
                    theme={currentTheme}
                    avatarSrc={avatarSrc}
                    currentVariantSrc={currentVariant.src}
                    failedImages={failedImageRef}
                    onAvatarError={() => setImageErrorTick((tick) => tick + 1)}
                    messages={messages}
                    showEscalate={msg.id === lastAssistantId}
                    onNavigate={() => setIsOpen(false)}
                    chainForceExpanded={chainForceExpanded}
                    msgForceCollapsed={msgForceCollapsed}
                    collapseVersion={collapseVersion}
                  />
                ))}
                <div ref={messagesEndRef} />
              </div>

              {renderPetComposer()}
            </div>
          </div>
        )}
        {confirmDialog}
      </>
    );
  }

  return (
    <div
      className={`fixed z-40 flex flex-col gap-3 transition-colors duration-300 ${
        isReadingDetail ? 'right-5 bottom-5 items-end' : 'items-start'
      }`}
      style={
        isReadingDetail
          ? { pointerEvents: 'auto', writingMode: 'horizontal-tb', textOrientation: 'mixed' }
          : { left: position.x, top: position.y, pointerEvents: 'auto', writingMode: 'horizontal-tb', textOrientation: 'mixed' }
      }
    >
      {isOpen && (
        <div
          className={`absolute bottom-full ${panelDirection === 'left' ? 'right-0' : 'left-0'} mb-3 ${currentTheme.panelBg} rounded-2xl ${currentTheme.panelShadow} ${currentTheme.panelBorder} flex flex-col overflow-hidden transition-all duration-200 ${isDragging || panelResizing ? 'opacity-90 scale-[0.99]' : 'opacity-100 scale-100'}`}
          style={{ width: panelWidth, height: panelHeight }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            aria-label="拖拽缩放聊天框"
            title="拖拽缩放聊天框"
            className={`absolute bottom-2 ${panelDirection === 'left' ? 'left-2 cursor-nesw-resize' : 'right-2 cursor-nwse-resize'} z-20 h-5 w-5 rounded-md bg-white/70 dark:bg-slate-700/70 border border-slate-200/80 dark:border-slate-600/70 shadow-sm hover:bg-white dark:hover:bg-slate-600 transition-colors`}
            onPointerDown={(event) => handlePanelResizePointerDown(event, panelDirection === 'left' ? 'left' : 'right')}
          >
            <span className={`absolute bottom-1 ${panelDirection === 'left' ? 'left-1' : 'right-1'} h-2.5 w-2.5 border-b-2 ${panelDirection === 'left' ? 'border-l-2' : 'border-r-2'} border-slate-400 dark:border-slate-300`} />
          </button>
          <div
            className={`${currentTheme.panelHeaderBg} px-4 py-3 flex justify-between items-center text-white cursor-move transition-colors pet-drag-handle`}
            onPointerDown={(event) => handlePointerDown(event, false)}
          >
            <div className="flex items-center gap-2 min-w-0">
              <img src={avatarSrc} alt="小魄罗" className="w-7 h-7 rounded-full bg-white/80 p-0.5 shrink-0" onError={() => {
                if (!failedImageRef.current.has(currentVariant.src)) {
                  failedImageRef.current.add(currentVariant.src);
                  setImageErrorTick((tick) => tick + 1);
                }
              }} />
              <span className="font-bold truncate">小魄罗</span>
              <span className="text-xs opacity-75 shrink-0">{currentVariant.label}</span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {messages.length > 2 && (
                <button
                  type="button"
                  onClick={handleToggleAllCollapse}
                  className="hover:bg-white/20 p-1.5 rounded transition-colors"
                  title={allCollapsed ? '全部展开' : '全部收起'}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  {allCollapsed ? (
                    <ChevronsUpDown className="w-4 h-4" />
                  ) : (
                    <ChevronsDownUp className="w-4 h-4" />
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => void toggleHistory()}
                className="hover:bg-white/20 p-1.5 rounded transition-colors"
                title="我的同步历史（登录后可用）"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <Icons.Clock className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => handleThemeSelect(petThemeId === 'cute' ? 'minimal' : 'cute')}
                className="hover:bg-white/20 p-1.5 rounded transition-colors"
                title="切换风格"
                onPointerDown={(e) => e.stopPropagation()}
              >
                {petThemeId === 'cute' ? <Icons.Moon className="w-4 h-4" /> : <Icons.Sun className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => toggleSkinMenu('top')}
                className="hover:bg-white/20 p-1.5 rounded transition-colors"
                title="变装"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <Icons.Sparkles className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => void handleClearChat()}
                className="hover:bg-white/20 p-1.5 rounded transition-colors"
                title="开启新对话"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <Icons.RefreshCw className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="hover:bg-white/20 p-1.5 rounded transition-colors"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <Icons.ChevronDown className="w-4 h-4" />
              </button>
            </div>
          </div>

          {renderSyncStatusStrip(false)}

          {historyOpen && renderHistoryPopover(false)}

          {skinMenuSource === 'top' && (
            <div
              ref={skinMenuRef}
              className={`absolute top-[86px] right-3 z-30 w-52 rounded-xl ${currentTheme.panelBorder} ${currentTheme.panelBg} ${currentTheme.panelShadow} p-2`}
            >
              <div className="text-xs text-slate-500 dark:text-slate-300 px-2 py-1">风格与变装</div>
              <div className="grid grid-cols-2 gap-2 mb-2">
                {(Object.values(PET_THEMES) as PetTheme[]).map((theme) => (
                  <button
                    key={theme.id}
                    onClick={() => handleThemeSelect(theme.id)}
                    className={`flex items-center justify-center gap-1 rounded-lg border px-2 py-1 text-xs transition-colors ${petThemeId === theme.id
                      ? 'border-rose-300 bg-rose-50/70 dark:bg-slate-700/70'
                      : 'border-slate-200/70 dark:border-slate-600/60 hover:border-rose-200'}
                    `}
                  >
                    <span className={theme.accent}>●</span>
                    <span className="text-slate-700 dark:text-slate-200">{theme.label}</span>
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {PET_VARIANTS.map((variant) => (
                  <button
                    key={variant.id}
                    onClick={() => handleVariantSelect(variant)}
                    className={`flex flex-col items-center gap-1 rounded-lg border px-2 py-2 text-xs transition-colors ${variant.id === currentVariant.id
                      ? 'border-rose-300 bg-rose-50/70 dark:bg-slate-700/70'
                      : 'border-slate-200/70 dark:border-slate-600/60 hover:border-rose-200'}
                    `}
                  >
                    <img src={getSafeSrc(variant.src, failedImageRef.current, fallbackSrc)} alt={variant.label} className="w-8 h-8 object-contain" onError={() => {
                      if (!failedImageRef.current.has(variant.src)) {
                        failedImageRef.current.add(variant.src);
                        setImageErrorTick((tick) => tick + 1);
                      }
                    }} />
                    <span className="text-slate-700 dark:text-slate-200">{variant.label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5 bg-gradient-to-b from-slate-50/40 to-white/80 dark:from-slate-900/40 dark:to-slate-800/70 transition-colors" style={{ writingMode: 'horizontal-tb', textOrientation: 'mixed' }}>
            {messages.map((msg) => (
              <ChatBubble
                key={msg.id}
                msg={msg}
                theme={currentTheme}
                avatarSrc={avatarSrc}
                currentVariantSrc={currentVariant.src}
                failedImages={failedImageRef}
                onAvatarError={() => setImageErrorTick((tick) => tick + 1)}
                messages={messages}
                showEscalate={msg.id === lastAssistantId}
                chainForceExpanded={chainForceExpanded}
                msgForceCollapsed={msgForceCollapsed}
                collapseVersion={collapseVersion}
              />
            ))}
            <div ref={messagesEndRef} />
          </div>

          {renderPetComposer()}
        </div>
      )}

      <div className="relative">
        {isReadingDetail ? (
          <button
            type="button"
            onClick={() => setIsOpen((prev) => !prev)}
            data-testid="pet-detail-capsule"
            aria-label={isOpen ? '收起小魄罗 AI 伴读' : '打开小魄罗 AI 伴读'}
            title="AI 伴读助手（点击展开问答）"
            className={`group inline-flex items-center gap-2 rounded-full border pl-1.5 pr-3 py-1.5 text-xs font-medium shadow-md transition-all duration-150 ${
              isOpen
                ? 'border-primary-400/70 bg-slate-900 text-white dark:bg-white dark:text-slate-900 dark:border-white'
                : 'border-slate-200/90 dark:border-slate-700/80 bg-white/95 dark:bg-slate-900/95 text-slate-700 dark:text-slate-200 hover:border-primary-400 dark:hover:border-primary-500/60 hover:text-primary-600 dark:hover:text-primary-400'
            }`}
          >
            <span className="relative w-6 h-6 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 flex items-center justify-center overflow-hidden p-0.5 shrink-0">
              <img
                src={avatarSrc}
                alt="小魄罗"
                className="w-full h-full object-contain"
                decoding="async"
                draggable={false}
                onError={() => {
                  if (!failedImageRef.current.has(currentVariant.src)) {
                    failedImageRef.current.add(currentVariant.src);
                    setImageErrorTick((tick) => tick + 1);
                  }
                }}
              />
              <span className="absolute bottom-0 right-0 w-2 h-2 bg-emerald-500 border border-white dark:border-slate-900 rounded-full" />
            </span>
            <span className="whitespace-nowrap">{isOpen ? '收起伴读' : 'AI 伴读'}</span>
          </button>
        ) : (
        <>
        {bubbleVisible && !isOpen && !isDragging && (
          <button
            type="button"
            onClick={handleBubbleClick}
            className={`pet-proactive-bubble absolute z-30 w-max min-w-[140px] max-w-[215px] sm:max-w-[260px] text-left whitespace-normal text-[13px] font-medium leading-snug border border-slate-200/80 dark:border-slate-700/80 fade-up ${currentTheme.bubbleBg} ${currentTheme.bubbleText} ${currentTheme.bubbleShadow} ${bubbleDirection.startsWith('right') ? 'left-full ml-3' : 'right-full mr-3'} ${bubbleDirection.endsWith('top') ? 'bottom-6' : 'top-1/2 -translate-y-1/2'} px-3.5 py-2.5 rounded-2xl ${bubbleDirection.startsWith('right') ? 'rounded-bl-sm' : 'rounded-br-sm'}`}
            style={{ writingMode: 'horizontal-tb', textOrientation: 'mixed' }}
          >
            <span className="block">{bubbleText}</span>
            <span
              aria-hidden="true"
              className={`absolute w-2.5 h-2.5 rotate-45 ${currentTheme.bubbleTail} ${bubbleDirection.startsWith('right') ? '-left-[5px] border-l border-b border-slate-200/80 dark:border-slate-700/80' : '-right-[5px] border-r border-t border-slate-200/80 dark:border-slate-700/80'} ${bubbleDirection.endsWith('top') ? 'bottom-4' : 'top-1/2 -translate-y-1/2'}`}
            ></span>
          </button>
        )}

        <div
          className="pet-avatar-container relative group cursor-pointer"
          onPointerDown={(event) => handlePointerDown(event, true)}
          style={{ cursor: isDragging ? 'grabbing' : isMobile ? 'pointer' : 'grab' }}
        >
          {debugEnabled && (
            <button
              onClick={(event) => {
                event.stopPropagation();
                setDebugOpen((prev) => !prev);
                setDebugBadge(0);
              }}
              className="absolute -top-2 right-0 z-10 w-6 h-6 rounded-full bg-slate-900/80 text-white text-[10px] font-semibold flex items-center justify-center"
              title="调试面板"
            >
              {debugBadge > 9 ? '9+' : debugBadge}
            </button>
          )}

          {!isOpen && (
            <button
              onClick={(event) => {
                event.stopPropagation();
                toggleSkinMenu('bottom');
              }}
              className={`absolute -top-2 -left-2 z-10 w-7 h-7 rounded-full ${currentTheme.panelBg} ${currentTheme.panelBorder} shadow-sm flex items-center justify-center ${currentTheme.messageAssistantText} hover:scale-105 transition-transform`}
              title="切换变装"
            >
              <Icons.Sparkles className="w-3.5 h-3.5" />
            </button>
          )}

          {debugOpen && debugEnabled && (
            <div className={`absolute bottom-full right-0 mb-3 w-56 rounded-xl ${currentTheme.panelBorder} ${currentTheme.panelBg} ${currentTheme.panelShadow} p-3 text-xs ${currentTheme.messageAssistantText}`}>
              <div className="flex items-center justify-between mb-2">
                <span className="font-semibold">触发调试</span>
                <button
                  onClick={() => setDebugOpen(false)}
                  className="text-slate-400 hover:text-slate-600"
                >
                  关闭
                </button>
              </div>
              <div className="mb-2">次数：{debugLogs.length}</div>
              <div className="max-h-32 overflow-y-auto space-y-1">
                {debugLogs.length === 0 && <div className="text-slate-400">暂无记录</div>}
                {debugLogs.map((item, index) => (
                  <div key={`${item.time}-${index}`} className="flex justify-between gap-2">
                    <span className="text-slate-400">{item.time}</span>
                    <span className="truncate">{item.reason}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {skinMenuSource === 'bottom' && !isOpen && (
            <div
              ref={skinMenuRef}
              className={`absolute bottom-full left-0 mb-3 z-20 w-52 rounded-xl ${currentTheme.panelBorder} ${currentTheme.panelBg} ${currentTheme.panelShadow} p-2`}
            >
              <div className="text-xs text-slate-500 dark:text-slate-300 px-2 py-1">风格与变装</div>
              <div className="grid grid-cols-2 gap-2 mb-2">
                {(Object.values(PET_THEMES) as PetTheme[]).map((theme) => (
                  <button
                    key={theme.id}
                    onClick={() => handleThemeSelect(theme.id)}
                    className={`flex items-center justify-center gap-1 rounded-lg border px-2 py-1 text-xs transition-colors ${petThemeId === theme.id
                      ? 'border-rose-300 bg-rose-50/70 dark:bg-slate-700/70'
                      : 'border-slate-200/70 dark:border-slate-600/60 hover:border-rose-200'}
                    `}
                  >
                    <span className={theme.accent}>●</span>
                    <span className="text-slate-700 dark:text-slate-200">{theme.label}</span>
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {PET_VARIANTS.map((variant) => (
                  <button
                    key={variant.id}
                    onClick={() => handleVariantSelect(variant)}
                    className={`flex flex-col items-center gap-1 rounded-lg border px-2 py-2 text-xs transition-colors ${variant.id === currentVariant.id
                      ? 'border-rose-300 bg-rose-50/70 dark:bg-slate-700/70'
                      : 'border-slate-200/70 dark:border-slate-600/60 hover:border-rose-200'}
                    `}
                  >
                    <img src={getSafeSrc(variant.src, failedImageRef.current, fallbackSrc)} alt={variant.label} className="w-8 h-8 object-contain" onError={() => {
                      if (!failedImageRef.current.has(variant.src)) {
                        failedImageRef.current.add(variant.src);
                        setImageErrorTick((tick) => tick + 1);
                      }
                    }} />
                    <span className="text-slate-700 dark:text-slate-200">{variant.label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div
            className={`rounded-full ${currentTheme.avatarBg} flex items-center justify-center ${currentTheme.avatarShadow} transition-transform duration-200 overflow-hidden ${currentTheme.avatarBorder} p-2 ${!isOpen ? 'hover:scale-105' : ''}`}
            style={{ width: avatarSize, height: avatarSize }}
          >
            <img
              src={avatarSrc}
              alt="小魄罗桌宠"
              className="w-full h-full object-contain transition-transform duration-200"
              decoding="async"
              draggable={false}
              onError={() => {
                if (!failedImageRef.current.has(currentVariant.src)) {
                  failedImageRef.current.add(currentVariant.src);
                  setImageErrorTick((tick) => tick + 1);
                }
              }}
            />
          </div>

          <span className="absolute bottom-1 right-1 w-3.5 h-3.5 bg-green-500 border-2 border-white/70 dark:border-slate-700/70 rounded-full shadow-sm"></span>
        </div>
        </>
        )}
      </div>

      {/* 检修补丁：统一确认弹窗（清空聊天记录用） */}
      {confirmDialog}
    </div>
  );
};

export default DesktopPet;
