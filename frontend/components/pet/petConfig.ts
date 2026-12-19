import { ChatMessage } from '../../types';
import { ChatAttachmentItem, Sag2Trace, WebSearchResultItem } from '../../api/chat';
import { ReasoningToolStep } from '../chat/ChatReasoningChain';

export type PetChatMessage = ChatMessage & {
  thinking?: string;
  toolSteps?: ReasoningToolStep[];
  sag2Traces?: Sag2Trace[];
  webResults?: WebSearchResultItem[];
  attachments?: ChatAttachmentItem[];
  streaming?: boolean;
  elapsedMs?: number;
};

export type PetVariant = {
  id: string;
  label: string;
  /** 仅引用轻量静态封面（~25–34KB），严禁预加载 MB 级精灵图 */
  src: string;
};

export type PetThemeId = 'cute' | 'minimal';

export type PanelSize = { width: number; height: number };

export type PetTheme = {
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

export const FALLBACK_PET_SRC = '/images/codex-pets/guga/poster.webp';

export const PET_VARIANTS: readonly PetVariant[] = [
  { id: 'guga', label: '咕嘎', src: '/images/codex-pets/guga/poster.webp' },
  { id: 'duodong', label: '多栋', src: '/images/codex-pets/duodong/poster.webp' },
  { id: 'stlulu', label: 'Lulu', src: '/images/codex-pets/stlulu/poster.webp' },
  { id: 'kimlet-hover-clap', label: 'Kimlet', src: '/images/codex-pets/kimlet-hover-clap/poster.webp' },
];

export const PET_THEMES: Record<PetThemeId, PetTheme> = {
  cute: {
    id: 'cute',
    label: '软萌',
    panelBg: 'bg-white/80 dark:bg-slate-800/80 backdrop-blur-xl',
    panelHeaderBg:
      'bg-gradient-to-r from-pink-400/90 via-rose-400/90 to-amber-300/90 dark:from-rose-500/90 dark:via-pink-500/90 dark:to-amber-400/90',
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
    accent: 'text-rose-500',
  },
  minimal: {
    id: 'minimal',
    label: '克制',
    panelBg: 'bg-white/85 dark:bg-slate-900/80 backdrop-blur-lg',
    panelHeaderBg:
      'bg-gradient-to-r from-slate-700/90 via-slate-800/90 to-slate-900/90 dark:from-slate-900/90 dark:via-slate-800/90 dark:to-slate-700/90',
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
    accent: 'text-slate-500',
  },
};

export const STORAGE_KEYS = {
  position: 'pet_position',
  variant: 'pet_variant',
  chatSession: 'chat_session_id',
  theme: 'pet_theme',
  panelSize: 'pet_panel_size',
} as const;

export type BubbleReason = 'welcome' | 'idle' | 'scroll' | 'copy' | 'article' | 'back' | 'carousel';

export const FUN_BUBBLE_POOLS: Record<BubbleReason, readonly string[]> = {
  welcome: [
    '嗨，我在这里哦～点我就能随时聊天！',
    '欢迎光临 DevLog！想找哪篇技术文直接问我～',
    '按 Cmd+K（Ctrl+K）可以全站秒搜文章与热点哦！',
    '首页新增了 AI 工具额度重置监控，去瞧瞧吗？',
    '今天也在追 AI 前沿吗？小魄罗全程陪读～',
  ],
  scroll: [
    '滑得这么认真！要不要我帮你总结一下重点？',
    '读过半啦，累了就点我给你来段「太长不看」～',
    '硬核读者认证！看到干货记得点个赞鼓励一下～',
    '信息密度有点高？戳我帮你提炼核心结论！',
  ],
  article: [
    '这篇内容挺有料，看不懂的公式尽管问我～',
    '阅读时点右侧「目录」可以秒跳感兴趣的小节！',
    '对这篇观点有疑惑？点我立绘就能直接追问细节～',
    '读完意犹未尽的话，欢迎去评论区或论坛「问千禧」交流！',
  ],
  copy: [
    '复制成功～需要我帮你逐行解释这段内容吗？',
    '灵感已打包带走！有问题随时叫醒小魄罗～',
    '代码或公式拿走不谢，卡住了记得点我解惑～',
  ],
  idle: [
    '是在思考架构还是在发呆呀？戳我聊两句～',
    '站太久小魄罗要打瞌睡啦，有啥问题快问我！',
    '小彩蛋：点我左上角 ✨ 可以切换变装和皮肤哦～',
    '逛累了可以去「AI 情报中心」看看今天圈内大事～',
    '听说给文章点赞和写评论会让人心情变好～',
  ],
  back: [
    '欢迎回来～我还乖乖蹲在这里等你呢！',
    '忙完回来啦？接着继续刚才的技术探索吧～',
    '茶还没凉，刚刚想到新问题随时戳我聊！',
  ],
  carousel: [
    '小贴士：AI 情报中心每 30 分钟更新一次前沿动态与日报～',
    '遇到解决不了的问题？对话里也能一键转到论坛「问千禧」！',
    '偷偷告诉你：我可以拖拽到屏幕任意舒服的角落哦～',
    '冷知识：Prompt 仓库里藏着不少现成好用的提示词模板～',
    '长按我拖拽换个姿势，点我立绘就能召唤全站知识库～',
    '模型天梯榜支持 2~4 个主流大模型并排参数对比啦～',
    '每天都有新鲜 arXiv 论文精读入库，记得常回来看看～',
  ],
};

export const DEBUG_QUERY_KEY = 'petDebug';
export const DEBUG_STORAGE_KEY = 'pet_debug';
export const SAFE_TOP_DESKTOP = 72;
export const SAFE_BOTTOM_DESKTOP = 64;
export const SAFE_BOTTOM_MOBILE = 96;
export const DEFAULT_PANEL_SIZE: PanelSize = { width: 520, height: 560 };
export const MIN_PANEL_SIZE: PanelSize = { width: 360, height: 380 };
export const MAX_PANEL_SIZE: PanelSize = { width: 760, height: 760 };

export const splitReferences = (content: string) => {
  const match = content.match(/参考文章[:：]/);
  if (!match || match.index === undefined) {
    return { main: content, refs: '' };
  }
  const main = content.slice(0, match.index).trim();
  const refs = content.slice(match.index).replace(/^参考文章[:：]\s*/g, '').trim();
  return { main, refs };
};

export const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

/** 判断是否为文章/热点阅读详情页（自动切换右下角克制迷你胶囊态，绝不遮挡左侧 TOC 与正文） */
export const isReadingDetailRoute = (pathname: string): boolean =>
  /^\/(?:hotspots\/\d+|articles\/\d+|article\/[^/]+)(?:\/)?$/.test(pathname || '');

export const clampPosition = (
  x: number,
  y: number,
  viewportWidth: number,
  viewportHeight: number,
  size: number,
  safeTop: number,
  safeBottom: number,
) => {
  const paddingX = 12;
  const minX = paddingX;
  const maxX = Math.max(paddingX, viewportWidth - size - paddingX);
  const minY = Math.max(safeTop, 12);
  const maxY = Math.max(minY, viewportHeight - size - safeBottom);
  return {
    x: clamp(x, minX, maxX),
    y: clamp(y, minY, maxY),
  };
};

export const clampPanelSize = (
  size: PanelSize,
  viewportWidth: number,
  viewportHeight: number,
): PanelSize => {
  const maxWidth = Math.min(MAX_PANEL_SIZE.width, Math.max(MIN_PANEL_SIZE.width, viewportWidth - 48));
  const maxHeight = Math.min(
    MAX_PANEL_SIZE.height,
    Math.max(MIN_PANEL_SIZE.height, viewportHeight - SAFE_TOP_DESKTOP - 48),
  );
  return {
    width: Math.round(clamp(size.width, MIN_PANEL_SIZE.width, maxWidth)),
    height: Math.round(clamp(size.height, MIN_PANEL_SIZE.height, maxHeight)),
  };
};

export const formatTime = (date: Date) =>
  date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export const getSafeSrc = (src: string, failedSet: Set<string>, fallback: string) => {
  if (!src) return fallback;
  if (failedSet.has(src)) return fallback;
  return src;
};
