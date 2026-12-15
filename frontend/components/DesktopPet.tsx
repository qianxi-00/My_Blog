import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Icons } from './Icons';
import { ChatMessage } from '../types';
import MarkdownContent from './MarkdownContent';
import type { ProcessStep } from './AgentProcessStrip';
import {
  createChatSession,
  streamAgenticChat,
  getChatHistory,
  ChatSession,
  getMyChatSessions,
  MyChatSessionItem,
  Sag2Trace,
  normalizeSitePath,
} from '../api/chat';
import { createForumThread, getForumCategories } from '../api/forum';
import { useConfirm } from './ConfirmDialog';

type PetChatMessage = ChatMessage & {
  sag2Traces?: Sag2Trace[];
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

const PET_TOOL_META: Record<string, { label: string; runningLabel: string }> = {
    sag2_search: { label: 'SAG2 多跳超图检索', runningLabel: 'SAG2 多跳超图检索中…' },
    sag2_read_document: { label: '阅读站内全文', runningLabel: '阅读站内全文中…' },
    sag2_corpus_map: { label: '知识库结构导航', runningLabel: '查阅知识库地图…' },
    list_latest_content: { label: '最新文章与热点', runningLabel: '获取最新内容…' },
    list_popular_content: { label: '高热精选内容', runningLabel: '获取热门精选…' },
    get_site_facts: { label: '站点公开信息', runningLabel: '读取站点信息…' },
    search_blog_articles: { label: '检索博客文章', runningLabel: '检索文章中…' },
    search_blog_hotspots: { label: '检索热点分析', runningLabel: '检索热点中…' },
    read_blog_article: { label: '读取文章全文', runningLabel: '读取文章中…' },
};

const PET_DOC_TYPE_LABEL: Record<string, { label: string; className: string }> = {
    hotspot: { label: '热点', className: 'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30' },
    hot_topic: { label: '热点', className: 'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30' },
    article: { label: '文章', className: 'bg-indigo-50 text-indigo-700 border-indigo-200/80 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/30' },
    prompt: { label: 'Prompt', className: 'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30' },
    forum: { label: '论坛', className: 'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30' },
    thread: { label: '论坛', className: 'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30' },
};

const formatPetScorer = (trace: Sag2Trace): string => {
    const b = (trace.scorer_backend || '').toLowerCase();
    const ms = typeof trace.latency_ms === 'number' ? ` · ${Math.round(trace.latency_ms)}ms` : '';
    if (b.includes('jev')) return `Jev 1.13 Free${ms}`;
    if (b.includes('llm') || b.includes('rank')) return `LLM Output-Rank${ms}`;
    return `BM25${ms}`;
};

/** 前台小魄罗升级版工具状态条：展示 SAG2 多跳检索状态 + 激活桥接词芯片 */
const PetProcessStrip: React.FC<{ steps: ProcessStep[]; traces?: Sag2Trace[] }> = ({ steps, traces }) => {
    const [showReasoning, setShowReasoning] = useState(false);
    const [expanded, setExpanded] = useState(false);

    const reasoningStep = steps.find((s) => s.kind === 'reasoning' && s.reasoningText);
    const toolSteps = steps.filter((s) => s.kind === 'tool');
    const allDone = steps.every((s) => s.status !== 'running');

    const bridgeTerms = useMemo(() => {
        const set = new Set<string>();
        for (const t of traces || []) {
            for (const item of t.activated_bridge_terms || []) {
                const term = typeof item === 'string' ? item : item?.term;
                if (term) set.add(term);
            }
        }
        return Array.from(set).slice(0, 6);
    }, [traces]);

    if (!steps.length) return null;

    if (allDone && !expanded) {
        const hasError = toolSteps.some((s) => s.status === 'error');
        const hasSag2 = toolSteps.some((s) => (s.name || '').startsWith('sag2_'));
        const parts: string[] = [];
        if (toolSteps.length) {
            parts.push(`${hasSag2 ? 'SAG2 多跳检索' : '站内检索'} ${toolSteps.length} 步 ${hasError ? '✗' : '✓'}`);
        }
        if (bridgeTerms.length > 0) {
            parts.push(`已激活桥接词: ${bridgeTerms.slice(0, 3).join(' / ')}`);
        } else if (reasoningStep) {
            parts.push(`思考 ${reasoningStep.reasoningText!.length} 字`);
        }
        return (
            <button
                type="button"
                onClick={() => setExpanded(true)}
                title="点击展开检索过程"
                className="mb-2 flex items-center justify-between gap-2 w-full rounded-lg border border-slate-200/80 dark:border-slate-700/70 bg-slate-50/80 dark:bg-slate-800/70 px-2.5 py-1.5 text-left text-[11px] text-slate-600 dark:text-slate-300 hover:border-sky-300 dark:hover:border-sky-600 transition-colors"
            >
                <span className="truncate">{parts.join(' · ')}</span>
                <Icons.ChevronRight className="w-3 h-3 shrink-0 text-slate-400" />
            </button>
        );
    }

    return (
        <div className="mb-2 rounded-lg border border-slate-200/80 dark:border-slate-700/70 bg-slate-50/80 dark:bg-slate-800/60 px-2.5 py-2 text-[11px] space-y-1.5">
            {reasoningStep && (
                <div>
                    <button
                        type="button"
                        onClick={() => setShowReasoning((v) => !v)}
                        className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
                    >
                        <Icons.ChevronRight className={`w-3 h-3 transition-transform ${showReasoning ? 'rotate-90' : ''}`} />
                        <span className="font-medium">{showReasoning ? '收起思考' : '思考过程'}</span>
                        <span className="opacity-70 tabular-nums">{reasoningStep.reasoningText!.length} 字</span>
                    </button>
                    {showReasoning && (
                        <pre className="mt-1 max-h-36 overflow-y-auto whitespace-pre-wrap text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                            {reasoningStep.reasoningText}
                        </pre>
                    )}
                </div>
            )}

            <div className="flex flex-wrap gap-1.5">
                {toolSteps.map((step) => {
                    const meta = PET_TOOL_META[step.name || ''] || {
                        label: step.name || '只读工具',
                        runningLabel: `${step.name || '工具'}执行中…`,
                    };
                    const running = step.status === 'running';
                    return (
                        <span
                            key={step.id}
                            title={step.input ? `${step.name}(${step.input})` : step.name}
                            className={`inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 transition-colors ${
                                running
                                    ? 'border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-600/60 dark:bg-sky-900/30 dark:text-sky-300'
                                    : step.status === 'error'
                                        ? 'border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-700/60 dark:bg-rose-900/30 dark:text-rose-300'
                                        : 'border-emerald-300/80 bg-emerald-50/80 text-emerald-700 dark:border-emerald-700/60 dark:bg-emerald-900/25 dark:text-emerald-300'
                            }`}
                        >
                            {running && <span className="w-1.5 h-1.5 rounded-full bg-sky-500 animate-pulse shrink-0" />}
                            <span className="font-medium truncate">
                                {running ? meta.runningLabel : meta.label}
                            </span>
                            {step.status === 'ok' && <span>✓</span>}
                            {step.status === 'error' && <span>✗</span>}
                            {step.summary && !running && (
                                <span className="text-[10px] opacity-75 truncate max-w-[96px]">{step.summary}</span>
                            )}
                        </span>
                    );
                })}
            </div>

            {bridgeTerms.length > 0 && (
                <div className="flex flex-wrap items-center gap-1 pt-0.5">
                    <span className="text-[10px] text-slate-400 dark:text-slate-500">已激活桥接词:</span>
                    {bridgeTerms.map((term) => (
                        <span
                            key={term}
                            className="inline-flex items-center rounded-full border border-indigo-200/80 bg-indigo-50/80 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300"
                        >
                            {term}
                        </span>
                    ))}
                </div>
            )}

            {allDone && (
                <button
                    type="button"
                    onClick={() => setExpanded(false)}
                    className="text-[10px] text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                    收起过程
                </button>
            )}
        </div>
    );
};

/** 紧凑可折叠 SAG2 证据与站内引用条（点击通过 BrowserRouter 直达站内内容，绝不使用 /#/） */
const PetSag2EvidenceStrip: React.FC<{ traces: Sag2Trace[]; onNavigate?: () => void }> = ({
    traces,
    onNavigate,
}) => {
    const [open, setOpen] = useState(false);

    const { citations, bridgeTerms, latestTrace } = useMemo(() => {
        const citMap = new Map<
            string,
            { url: string; title: string; doc_type: string; hop?: number; score?: number; bridge_term?: string | null }
        >();
        const terms = new Set<string>();

        for (const tr of traces) {
            for (const bt of tr.activated_bridge_terms || []) {
                const name = typeof bt === 'string' ? bt : bt?.term;
                if (name) terms.add(name);
            }
            const sourceList =
                tr.final_evidence && tr.final_evidence.length > 0
                    ? tr.final_evidence
                    : [
                          ...(tr.hop1_seeds || []).map((s) => ({ ...s, hop: 1 })),
                          ...(tr.hop2_discoveries || []).map((d) => ({ ...d, hop: 2 })),
                      ];
            for (const item of sourceList) {
                if (!item.url) continue;
                const path = normalizeSitePath(item.url);
                const prev = citMap.get(path);
                if (!prev || (item.score ?? 0) > (prev.score ?? 0)) {
                    citMap.set(path, {
                        url: path,
                        title: item.title || path,
                        doc_type: (item.doc_type || 'article').toLowerCase(),
                        hop: item.hop,
                        score: item.score,
                        bridge_term: (item as any).bridge_term,
                    });
                }
            }
        }
        return {
            citations: Array.from(citMap.values()).slice(0, 8),
            bridgeTerms: Array.from(terms).slice(0, 8),
            latestTrace: traces[traces.length - 1],
        };
    }, [traces]);

    if (!citations.length && !bridgeTerms.length) return null;

    return (
        <div className="mt-2 rounded-lg border border-slate-200/80 dark:border-slate-700/70 bg-white/80 dark:bg-slate-900/60 overflow-hidden text-xs">
            <button
                type="button"
                onClick={() => setOpen((v) => !v)}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
            >
                <div className="flex items-center gap-1.5 min-w-0">
                    <Icons.ChevronRight
                        className={`w-3 h-3 text-slate-400 shrink-0 transition-transform ${open ? 'rotate-90' : ''}`}
                    />
                    <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
                        SAG2 站内引用 ({citations.length})
                    </span>
                    {latestTrace && (
                        <span className="hidden sm:inline-flex items-center rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
                            {formatPetScorer(latestTrace)}
                        </span>
                    )}
                </div>
                <span className="text-[10px] text-slate-400 shrink-0">{open ? '收起' : '展开'}</span>
            </button>

            {open && (
                <div className="px-2.5 pb-2.5 pt-1.5 space-y-2 border-t border-slate-100 dark:border-slate-800">
                    {bridgeTerms.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1">
                            <span className="text-[10px] text-slate-400 dark:text-slate-500">桥接词:</span>
                            {bridgeTerms.map((term) => (
                                <span
                                    key={term}
                                    className="rounded-full bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200/70 dark:border-indigo-500/25 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 dark:text-indigo-300"
                                >
                                    {term}
                                </span>
                            ))}
                        </div>
                    )}
                    <div className="space-y-1">
                        {citations.map((cit) => {
                            const typeMeta = PET_DOC_TYPE_LABEL[cit.doc_type] || PET_DOC_TYPE_LABEL.article;
                            return (
                                <Link
                                    key={cit.url}
                                    to={cit.url}
                                    onClick={onNavigate}
                                    className="group flex items-center gap-1.5 rounded-md border border-slate-200/70 dark:border-slate-700/70 bg-slate-50/70 dark:bg-slate-800/50 px-2 py-1 hover:border-sky-400 dark:hover:border-sky-600 transition-colors"
                                >
                                    <span
                                        className={`shrink-0 rounded border px-1 py-0.5 text-[9.5px] font-medium ${typeMeta.className}`}
                                    >
                                        {typeMeta.label}
                                    </span>
                                    <span className="flex-1 truncate text-[11.5px] text-slate-700 dark:text-slate-200 group-hover:text-sky-600 dark:group-hover:text-sky-400">
                                        {cit.title}
                                    </span>
                                    {cit.hop && (
                                        <span className="shrink-0 font-mono text-[9.5px] text-slate-400">
                                            H{cit.hop}
                                        </span>
                                    )}
                                    <Icons.ChevronRight className="w-3 h-3 shrink-0 text-slate-300 group-hover:text-sky-500" />
                                </Link>
                            );
                        })}
                    </div>
                </div>
            )}
        </div>
    );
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
}> = ({ msg, theme, avatarSrc, currentVariantSrc, failedImages, onAvatarError, messages, showEscalate, onNavigate }) => {
    const isUser = msg.role === 'user';
    return (
        <div className={`flex gap-3 ${isUser ? 'justify-end' : 'justify-start'}`}>
            {!isUser && (
                <div className={`w-8 h-8 rounded-full ${theme.messageAssistantBg} ${theme.messageAssistantBorder} flex items-center justify-center flex-shrink-0 shadow-sm overflow-hidden p-1`}>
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
            <div className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed shadow-sm break-words ${isUser
                ? `${theme.messageUserBg} rounded-tr-sm`
                : `${theme.messageAssistantBg} ${theme.messageAssistantText} rounded-tl-sm ${theme.messageAssistantBorder}`
                }`}>
                {!isUser && !msg.content && <TypingDots />}
                {!isUser && msg.process && msg.process.length > 0 && (
                    <PetProcessStrip steps={msg.process} traces={msg.sag2Traces} />
                )}
                {isUser ? (
                    <span className="whitespace-pre-wrap break-words">{msg.content}</span>
                ) : (
                    (() => {
                        const { main, refs } = splitReferences(msg.content || '');
                        return (
                            <div className="space-y-2">
                                {/* variant="chat" 走气泡专用的紧凑组件集：
                                    原来的 [&_code]:text-slate-100 补丁会把行内 code 一起染成
                                    浅色，白底气泡上基本看不清 */}
                                <MarkdownContent variant="chat" allowHtml={false}>
                                    {main}
                                </MarkdownContent>
                                {refs && (
                                    <div className={`rounded-lg ${theme.messageAssistantBorder} bg-white/70 dark:bg-slate-800/60 px-2.5 py-1.5 text-xs ${theme.messageAssistantText}`}>
                                        <div className={`font-semibold ${theme.messageAssistantText} mb-0.5 flex items-center gap-1`}>
                                            <span aria-hidden>📚</span>参考文章
                                        </div>
                                        <MarkdownContent variant="chat" allowHtml={false}>
                                            {refs}
                                        </MarkdownContent>
                                    </div>
                                )}
                            </div>
                        );
                    })()
                )}
                {!isUser && msg.sag2Traces && msg.sag2Traces.length > 0 && (
                    <PetSag2EvidenceStrip traces={msg.sag2Traces} onNavigate={onNavigate} />
                )}
                {/* 十一期证据评估门：答案没引用来源时的软警示 */}
                {!isUser && msg.evidenceWarning && (
                    <div className="mt-1.5 rounded-md bg-amber-50/80 dark:bg-amber-900/20 border border-amber-100 dark:border-amber-800/40 px-2.5 py-1.5 text-[11px] text-amber-600 dark:text-amber-400">
                        ⚠️ {msg.evidenceWarning}
                    </div>
                )}
                {/* 只在最后一条助手回复上给入口，历史消息不打扰 */}
                {!isUser && showEscalate && msg.content && (
                    <EscalateToQianxi messages={messages} theme={theme} />
                )}
            </div>
        </div>
    );
};

const DesktopPet: React.FC = () => {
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

  // 发送清空输入后，把多行输入框高度重置回单行（桌面/移动共用一个 ref，互斥渲染）
  useEffect(() => {
    if (!input && petInputRef.current) petInputRef.current.style.height = 'auto';
  }, [input]);
  // 最后一条助手消息的 id：「问倒了转人工」入口只挂在它身上
  const lastAssistantId = useMemo(
    () => [...messages].reverse().find(m => m.role === 'assistant')?.id,
    [messages]
  );
  // 十期「我的提问历史」：登录用户跨会话恢复（游客后端 401 → 空列表）
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyList, setHistoryList] = useState<MyChatSessionItem[] | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);

  const toggleHistory = async () => {
    if (historyOpen) { setHistoryOpen(false); return; }
    setHistoryOpen(true);
    if (historyList !== null) return;  // 已拉过一次，不重复请求
    setHistoryLoading(true);
    try {
      setHistoryList(await getMyChatSessions());
    } catch {
      setHistoryList([]);
    } finally {
      setHistoryLoading(false);
    }
  };

  const resumeSession = async (item: MyChatSessionItem) => {
    setHistoryOpen(false);
    setHistoryLoading(true);
    try {
      const hist = await getChatHistory(item.id);
      setSession({
        id: item.id,
        title: hist.title || item.title || '历史会话',
        created_at: item.created_at,
        updated_at: item.updated_at ?? null,
      });
      localStorage.setItem(STORAGE_KEYS.chatSession, item.id);
      const restored = (hist.messages || []).map((m: any, i: number) => ({
        id: String(m.id ?? i), role: m.role, content: m.content, timestamp: new Date(m.created_at),
      }));
      setMessages(restored.length ? restored : [{
        id: '1', role: 'assistant' as const, content: '（历史会话已恢复，继续问我吧～）', timestamp: new Date(),
      }]);
    } catch {
      // 恢复失败保持现状，别把当前对话弄丢
    } finally {
      setHistoryLoading(false);
    }
  };

  const [viewport, setViewport] = useState({ width: 0, height: 0 });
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

  const isMobile = viewport.width > 0 && viewport.width < 640;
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
      if (isOpen || isDragging) return false;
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
    [isOpen, isDragging, pickNextFunBubble],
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

  // 首次挂载后 3.2s 弹出欢迎趣味气泡（纯本地轮播文案，零模型消耗）
  useEffect(() => {
    if (triggerFlagsRef.current.welcome) return;
    if (isOpen || isDragging) return;
    const timer = window.setTimeout(() => {
      if (showBubble('welcome', { minCooldownMs: 0 })) {
        triggerFlagsRef.current.welcome = true;
      }
    }, 3200);
    return () => window.clearTimeout(timer);
  }, [isOpen, isDragging, showBubble]);

  // 最小化期间定时温和轮播趣味文案（每 32s 轮换一次，不重复上一条）
  useEffect(() => {
    if (isOpen || isDragging) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        showBubble('carousel', { minCooldownMs: 25000 });
      }
    }, 32000);
    return () => window.clearInterval(interval);
  }, [isOpen, isDragging, showBubble]);

  // 监听 SPA 路由变化，进入文章/热点详情页时弹出阅读小贴士
  useEffect(() => {
    if (isOpen || isDragging) return;
    const path = location.pathname || '';
    if (path.includes('/article/') || path.includes('/articles/') || path.includes('/hotspots/')) {
      if (!triggerFlagsRef.current.article) {
        if (showBubble('article', { minCooldownMs: 12000 })) {
          triggerFlagsRef.current.article = true;
        }
      }
    }
  }, [location.pathname, isOpen, isDragging, showBubble]);

  useEffect(() => {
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
  }, [isOpen, isDragging, showBubble]);

  useEffect(() => {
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
  }, [isOpen, isDragging, showBubble]);

  const initSession = async () => {
    try {
      const storedSessionId = localStorage.getItem(STORAGE_KEYS.chatSession);
      if (storedSessionId) {
        const history = await getChatHistory(storedSessionId);
        setSession(history);
        if (history.messages && history.messages.length > 0) {
          setMessages(history.messages.map(m => ({
            id: m.id.toString(),
            role: m.role as 'user' | 'assistant',
            content: m.content,
            timestamp: new Date(m.created_at)
          })));
        }
      }
    } catch (error) {
      localStorage.removeItem(STORAGE_KEYS.chatSession);
    }
  };

  useEffect(() => {
    if (isOpen && !session) {
      initSession();
    }
  }, [isOpen]);

  // textOverride：外部唤起（文章页导读卡 poro-ask 事件）直接指定问题，
  // 不依赖 input state 的渲染时序——打开面板和发送可能发生在同一拍
  const handleSend = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || loading) return;

    const contentToSend = text;
    const userMessage: ChatMessage = {
      id: Date.now().toString(),
      role: 'user',
      content: contentToSend,
      timestamp: new Date()
    };

    setMessages(prev => [...prev, userMessage]);
    setInput('');
    setLoading(true);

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
        timestamp: new Date()
      };
      setMessages(prev => [...prev, aiMessage]);

      const patchAi = (patch: Partial<PetChatMessage>) => {
        setMessages(prev => prev.map(msg => (msg.id === aiMessageId ? { ...msg, ...patch } : msg)));
      };
      const appendProcess = (steps: ProcessStep[]) => {
        setMessages(prev => prev.map(msg => {
          if (msg.id !== aiMessageId) return msg;
          return { ...msg, process: [...(msg.process || []), ...steps] };
        }));
      };
      const appendTrace = (trace: Sag2Trace) => {
        setMessages(prev => prev.map(msg => {
          if (msg.id !== aiMessageId) return msg;
          const existing = msg.sag2Traces || [];
          return { ...msg, sag2Traces: [...existing, trace] };
        }));
      };

      let fullContent = '';
      let stepCounter = 0;
      let lastReasoningId: string | null = null;

      await streamAgenticChat(currentSession.id, contentToSend, (event) => {
        switch (event.type) {
          case 'reasoning': {
            if (lastReasoningId) {
              setMessages(prev => prev.map(msg => {
                if (msg.id !== aiMessageId || !msg.process) return msg;
                return {
                  ...msg,
                  process: msg.process.map(step => {
                    if (step.id !== lastReasoningId) return step;
                    return { ...step, reasoningText: (step.reasoningText || '') + (event.content || '') };
                  }),
                };
              }));
            } else {
              stepCounter += 1;
              lastReasoningId = `reasoning-${stepCounter}-${Date.now()}`;
              appendProcess([{ id: lastReasoningId, kind: 'reasoning', reasoningText: event.content || '' }]);
            }
            break;
          }
          case 'tool_start': {
            lastReasoningId = null;
            stepCounter += 1;
            appendProcess([{
              id: `tool-${stepCounter}-${Date.now()}`,
              kind: 'tool',
              name: event.name,
              input: event.input,
              status: 'running',
            }]);
            break;
          }
          case 'tool_result': {
            stepCounter += 1;
            // 关闭最近一个同名 running 工具步骤
            setMessages(prev => prev.map(msg => {
              if (msg.id !== aiMessageId || !msg.process) return msg;
              const runningIdx = [...msg.process].reverse().findIndex(
                step => step.kind === 'tool' && step.name === event.name && step.status === 'running'
              );
              if (runningIdx === -1) return msg;
              const idx = msg.process.length - 1 - runningIdx;
              const process = msg.process.map((step, i) => (
                i === idx ? { ...step, status: event.ok ? ('ok' as const) : ('error' as const), summary: event.summary } : step
              ));
              return { ...msg, process };
            }));
            break;
          }
          case 'sag2_trace': {
            appendTrace(event.trace);
            break;
          }
          case 'text': {
            fullContent += event.content;
            patchAi({ content: fullContent });
            break;
          }
          case 'evidence_warning': {
            // 十一期证据评估门：后端判定"用了检索但答案没引用来源"的软警示
            patchAi({ evidenceWarning: event.message });
            break;
          }
          case 'error': {
            fullContent = fullContent || event.message;
            patchAi({ content: fullContent });
            break;
          }
          case 'done': {
            if (event.sag2_traces && event.sag2_traces.length > 0) {
              setMessages(prev => prev.map(msg => {
                if (msg.id !== aiMessageId) return msg;
                if (msg.sag2Traces && msg.sag2Traces.length > 0) return msg;
                return { ...msg, sag2Traces: event.sag2_traces };
              }));
            }
            break;
          }
        }
      });
      recordDebug('chat:stream_done');

    } catch (error: any) {
      console.error(error);
      const errorMessage = error.message || '抱歉，我遇到了一些问题。请确保后端服务正常运行。';
      setMessages(prev => {
        const lastMsg = prev[prev.length - 1];
        if (lastMsg.role === 'assistant' && lastMsg.content === '') {
          return prev.map(msg => msg.id === lastMsg.id ? { ...msg, content: errorMessage } : msg);
        }
        return [...prev, {
          id: (Date.now() + 2).toString(),
          role: 'assistant',
          content: errorMessage,
          timestamp: new Date()
        }];
      });
    } finally {
      setLoading(false);
    }
  };

  const handleClearChat = async () => {
    // 检修补丁：原生 window.confirm 换统一 ConfirmDialog（深色模式下白框撕裂）
    const ok = await confirm({
      title: '清空聊天记录',
      message: '当前对话将被清空，看板娘会重新开场。确定吗？',
      confirmText: '清空',
      danger: true,
    });
    if (ok) {
      setMessages([{
        id: '1',
        role: 'assistant',
        content: `嗨！我是${currentVariant.label}～ 有什么可以帮你的吗？`,
        timestamp: new Date()
      }]);
      setSession(null);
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

  const panelWidth = isMobile ? Math.min(viewport.width * 0.92, 420) : panelSize.width;
  const panelHeight = isMobile ? Math.min(viewport.height * 0.7, 560) : panelSize.height;

  const drawerHeight = drawerMode === 'full' ? viewport.height : panelHeight;

  // 十期 B3：文章页「可追问导读卡」经 window CustomEvent 唤起——打开面板并直接
  // 发送问题。用 ref 拿最新的 handleSend（它闭包了 session/loading），effect 只挂一次。
  const handleSendRef = useRef(handleSend);
  handleSendRef.current = handleSend;
  useEffect(() => {
    const onPoroAsk = (e: Event) => {
      const question = (e as CustomEvent<{ question?: string }>).detail?.question;
      if (!question) return;
      setIsOpen(true);
      handleSendRef.current(question);
    };
    window.addEventListener('poro-ask', onPoroAsk);
    return () => window.removeEventListener('poro-ask', onPoroAsk);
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
    const centerX = position.x + avatarSize / 2;
    return centerX > viewport.width / 2 ? 'left' : 'right';
  }, [viewport.width, viewport.height, position.x, avatarSize, isMobile]);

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

  return (
    <div
      className="fixed z-40 flex flex-col items-start gap-3 transition-colors duration-300"
      style={{ left: position.x, top: position.y, pointerEvents: isOpen && isMobile ? 'none' : 'auto', writingMode: 'horizontal-tb', textOrientation: 'mixed' }}
    >
      {isOpen && !isMobile && (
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
            className={`${currentTheme.panelHeaderBg} p-4 flex justify-between items-center text-white cursor-move transition-colors pet-drag-handle`}
            onPointerDown={(event) => handlePointerDown(event, false)}
          >
            <div className="flex items-center gap-2">
              <img src={avatarSrc} alt="小魄罗" className="w-7 h-7 rounded-full bg-white/80 p-0.5" onError={() => {
                if (!failedImageRef.current.has(currentVariant.src)) {
                  failedImageRef.current.add(currentVariant.src);
                  setImageErrorTick((tick) => tick + 1);
                }
              }} />
              <span className="font-bold">小魄罗</span>
              <span className="text-xs opacity-75">{currentVariant.label}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={toggleHistory}
                className="hover:bg-white/20 p-1.5 rounded transition-colors"
                title="我的提问历史（登录后可用）"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <Icons.Clock className="w-4 h-4" />
              </button>
              <button
                onClick={() => handleThemeSelect(petThemeId === 'cute' ? 'minimal' : 'cute')}
                className="hover:bg-white/20 p-1.5 rounded transition-colors"
                title="切换风格"
                onPointerDown={(e) => e.stopPropagation()}
              >
                {petThemeId === 'cute' ? <Icons.Moon className="w-4 h-4" /> : <Icons.Sun className="w-4 h-4" />}
              </button>
              <button
                onClick={() => toggleSkinMenu('top')}
                className="hover:bg-white/20 p-1.5 rounded transition-colors"
                title="变装"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <Icons.Sparkles className="w-4 h-4" />
              </button>
              <button
                onClick={handleClearChat}
                className="hover:bg-white/20 p-1.5 rounded transition-colors"
                title="清空聊天"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <Icons.RefreshCw className="w-4 h-4" />
              </button>
              <button
                onClick={() => setIsOpen(false)}
                className="hover:bg-white/20 p-1.5 rounded transition-colors"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <Icons.ChevronDown className="w-4 h-4" />
              </button>
            </div>
          </div>

          {historyOpen && (
            <div
              className={`absolute top-14 right-3 z-20 w-64 max-h-72 overflow-y-auto rounded-xl ${currentTheme.panelBorder} ${currentTheme.panelBg} ${currentTheme.panelShadow} p-2`}
            >
              <div className="text-xs text-slate-500 dark:text-slate-300 px-2 py-1 flex justify-between">
                <span>我的提问历史</span>
                <button onClick={() => setHistoryOpen(false)} className="hover:text-slate-800 dark:hover:text-white">✕</button>
              </div>
              {historyLoading ? (
                <div className="text-xs text-slate-400 px-2 py-3 animate-pulse">加载中...</div>
              ) : !historyList || historyList.length === 0 ? (
                <div className="text-xs text-slate-400 px-2 py-3">登录后可查看并继续你和小魄罗的历史对话</div>
              ) : (
                historyList.map(item => (
                  <button
                    key={item.id}
                    onClick={() => resumeSession(item)}
                    className={`w-full text-left rounded-lg px-2 py-1.5 text-xs ${currentTheme.messageAssistantText} hover:bg-slate-100 dark:hover:bg-slate-700/60 transition-colors`}
                  >
                    <div className="font-medium truncate">{item.title || '未命名对话'}</div>
                    <div className="opacity-60 text-[10px]">
                      {item.message_count} 条 · {new Date(item.created_at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })}
                    </div>
                  </button>
                ))
              )}
            </div>
          )}

          {skinMenuSource === 'top' && (
            <div
              ref={skinMenuRef}
              className={`absolute top-14 right-3 z-20 w-52 rounded-xl ${currentTheme.panelBorder} ${currentTheme.panelBg} ${currentTheme.panelShadow} p-2`}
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

          <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-gradient-to-b from-slate-50/40 to-white/80 dark:from-slate-900/40 dark:to-slate-800/70 transition-colors" style={{ writingMode: 'horizontal-tb', textOrientation: 'mixed' }}>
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
              />
            ))}
            <div ref={messagesEndRef} />
          </div>

          <div className={`p-3 ${currentTheme.panelBg} ${currentTheme.panelBorder} transition-colors`}>
            <div className="relative" style={{ writingMode: 'horizontal-tb', textOrientation: 'mixed' }}>
              <textarea
                rows={1}
                ref={petInputRef}
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  e.target.style.height = 'auto';
                  e.target.style.height = `${Math.min(e.target.scrollHeight, 112)}px`;
                }}
                onKeyDown={(e) => {
                  // 检修补丁：isComposing 保护——中文输入法按 Enter 选候选词不发送
                  // （AgentChat 早有同款，两处 textarea 漏抄）
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder="问点什么…（Enter 发送，Shift+Enter 换行）"
                disabled={loading}
                className="w-full pl-4 pr-12 py-2.5 bg-white/70 dark:bg-slate-900/70 border-transparent focus:bg-white dark:focus:bg-slate-700 focus:border-rose-300 focus:ring-2 focus:ring-rose-100/60 dark:focus:ring-rose-900/40 rounded-xl text-sm transition-all disabled:opacity-50 dark:text-white resize-none overflow-y-auto max-h-28"
              />
              <button
                onClick={() => handleSend()}
                disabled={loading}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-2 bg-gradient-to-r from-rose-400 to-amber-300 dark:from-rose-500 dark:to-amber-400 text-white rounded-lg hover:shadow-lg hover:shadow-rose-200/50 dark:hover:shadow-rose-900/50 transition-all disabled:opacity-50"
              >
                <Icons.Send className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {isOpen && isMobile && (
        <div className="fixed inset-0 z-[60]">
          <button
            className="absolute inset-0 bg-slate-900/30 backdrop-blur-sm"
            onClick={() => setIsOpen(false)}
          ></button>
          <div
            className={`absolute bottom-0 left-0 w-full rounded-t-2xl ${currentTheme.panelBg} ${currentTheme.panelShadow} ${currentTheme.panelBorder} flex flex-col overflow-hidden ${drawerDragging ? 'transition-none' : 'transition-all'}`}
            style={{ height: drawerHeight, paddingBottom: 'env(safe-area-inset-bottom)', transform: `translateY(${Math.max(drawerDrag, 0)}px)` }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div
              className={`flex flex-col gap-2 px-4 pt-3 pb-2 text-white ${currentTheme.panelHeaderBg}`}
              onPointerDown={handleDrawerPointerDown}
            >
              <div className="flex justify-center">
                <div className="h-1.5 w-10 rounded-full bg-white/70"></div>
              </div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <img src={avatarSrc} alt="小魄罗" className="w-7 h-7 rounded-full bg-white/80 p-0.5" onError={() => {
                    if (!failedImageRef.current.has(currentVariant.src)) {
                      failedImageRef.current.add(currentVariant.src);
                      setImageErrorTick((tick) => tick + 1);
                    }
                  }} />
                  <span className="font-bold">小魄罗</span>
                  <span className="text-xs opacity-80">{currentVariant.label}</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleThemeSelect(petThemeId === 'cute' ? 'minimal' : 'cute')}
                    className="hover:bg-white/20 p-1.5 rounded transition-colors"
                  >
                    {petThemeId === 'cute' ? <Icons.Moon className="w-4 h-4" /> : <Icons.Sun className="w-4 h-4" />}
                  </button>
                  <button
                    onClick={() => toggleSkinMenu('top')}
                    className="hover:bg-white/20 p-1.5 rounded transition-colors"
                  >
                    <Icons.Sparkles className="w-4 h-4" />
                  </button>
                  <button
                    onClick={handleClearChat}
                    className="hover:bg-white/20 p-1.5 rounded transition-colors"
                  >
                    <Icons.RefreshCw className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => setIsOpen(false)}
                    className="hover:bg-white/20 p-1.5 rounded transition-colors"
                  >
                    <Icons.ChevronDown className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>

            {skinMenuSource === 'top' && (
              <div className={`px-4 py-3 ${currentTheme.panelBorder}`}>
                <div className="text-xs text-slate-500 dark:text-slate-300 mb-2">风格与变装</div>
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
                <div className="grid grid-cols-4 gap-2">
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

            <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4 bg-gradient-to-b from-slate-50/40 to-white/80 dark:from-slate-900/40 dark:to-slate-800/70" style={{ writingMode: 'horizontal-tb', textOrientation: 'mixed' }}>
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
                />
              ))}
              <div ref={messagesEndRef} />
            </div>

            <div className={`p-3 ${currentTheme.panelBg} ${currentTheme.panelBorder}`}>
              <div className="relative" style={{ writingMode: 'horizontal-tb', textOrientation: 'mixed' }}>
                <textarea
                  rows={1}
                  ref={petInputRef}
                  value={input}
                  onChange={(e) => {
                    setInput(e.target.value);
                    e.target.style.height = 'auto';
                    e.target.style.height = `${Math.min(e.target.scrollHeight, 112)}px`;
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      handleSend();
                    }
                  }}
                  placeholder="问点什么…（Enter 发送，Shift+Enter 换行）"
                  disabled={loading}
                  className="w-full pl-4 pr-12 py-2.5 bg-white/70 dark:bg-slate-900/70 border-transparent focus:bg-white dark:focus:bg-slate-700 focus:border-rose-300 focus:ring-2 focus:ring-rose-100/60 dark:focus:ring-rose-900/40 rounded-xl text-sm transition-all disabled:opacity-50 dark:text-white resize-none overflow-y-auto max-h-28"
                />
                <button
                  onClick={() => handleSend()}
                  disabled={loading}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-2 bg-gradient-to-r from-rose-400 to-amber-300 dark:from-rose-500 dark:to-amber-400 text-white rounded-lg hover:shadow-lg hover:shadow-rose-200/50 dark:hover:shadow-rose-900/50 transition-all disabled:opacity-50"
                >
                  <Icons.Send className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="relative">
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
            className={`rounded-full ${currentTheme.avatarBg} flex items-center justify-center ${currentTheme.avatarShadow} transition-all duration-300 overflow-hidden ${currentTheme.avatarBorder} p-2 ${!isOpen ? 'hover:scale-110' : ''}`}
            style={{ width: avatarSize, height: avatarSize }}
          >
            <img
              src={avatarSrc}
              alt="小魄罗桌宠"
              className={`w-full h-full object-contain ${!isOpen && !isDragging ? 'animate-bounce' : ''}`}
              style={{ animationDuration: '3s' }}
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

          <div className={`absolute inset-0 rounded-full ${currentTheme.avatarGlow} blur-xl -z-10 transition-all`}></div>
        </div>
      </div>

      {/* 检修补丁：统一确认弹窗（清空聊天记录用） */}
      {confirmDialog}
    </div>
  );
};

export default DesktopPet;
