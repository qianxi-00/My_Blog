/**
 * 双端共享聊天输入增强组件（ChatComposerExtras + useChatAttachments + ContextMeter）
 *
 * 包含：
 * - 「深度思考」/「联网搜索」切换胶囊（默认关闭）
 * - 多模态附件上传（点击回形针 / Ctrl+V 粘贴截图 / 拖拽上传）+ PaddleOCR-VL / ASR 轮询状态芯片
 * - 浏览器 MediaRecorder 麦克风录音 + 硅基流动免费双 ASR 即时转文字
 * - 实时 500K 上下文占用仪（环形 SVG + 悬停明细）
 *
 * Linear / Vercel 极简工程风，100% 亮/暗双色适配，ZERO alert()。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as m from 'motion/react-m';
import {
  AlertCircle,
  Brain,
  Check,
  FileAudio,
  FileCode,
  FileText,
  Globe,
  Image as ImageIcon,
  Loader2,
  Mic,
  Paperclip,
  Square,
  X,
} from 'lucide-react';
import {
  AttachmentKind,
  AttachmentParseStatus,
  ChatAttachmentItem,
  ContextUsage,
} from '../../api/agent';
import {
  fetchAttachmentBlobUrl,
  getChatAttachment,
  transcribeAudio,
  uploadChatAttachment,
} from '../../api/chat';
import { errorText } from '../../utils/errors';
import { SPRING_BOUNCE, useMotion } from '../motion';

export const ACCEPTED_FILE_TYPES =
  'image/png,image/jpeg,image/webp,image/gif,.pdf,.md,.txt,.docx,.py,.ts,.tsx,.js,.jsx,.json,.yaml,.yml,.csv,.sql,.html,.css,audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,audio/ogg,audio/webm,audio/flac,.mp3,.wav,.m4a,.ogg,.webm,.flac';

export interface ComposerAttachment {
  localId: string;
  id?: string;
  filename: string;
  kind: AttachmentKind;
  mime_type?: string | null;
  size_bytes?: number;
  localPreviewUrl?: string | null;
  preview_url?: string | null;
  raw_url?: string | null;
  parse_status: 'uploading' | AttachmentParseStatus;
  parse_engine?: string | null;
  token_estimate?: number;
  page_count?: number | null;
  error_msg?: string | null;
  raw?: ChatAttachmentItem;
}

const inferAttachmentKind = (file: File): AttachmentKind => {
  const mime = (file.type || '').toLowerCase();
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(ext)) {
    return 'image';
  }
  if (mime === 'application/pdf' || ext === 'pdf') {
    return 'pdf';
  }
  if (mime.startsWith('audio/') || ['mp3', 'wav', 'm4a', 'ogg', 'webm', 'flac', 'aac'].includes(ext)) {
    return 'audio';
  }
  return 'document';
};

export const formatCompactTokens = (tokens: number): string => {
  if (!Number.isFinite(tokens) || tokens <= 0) return '0';
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M`;
  if (tokens >= 10_000) return `${(tokens / 1_000).toFixed(1)}K`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}K`;
  return String(Math.round(tokens));
};

export const useChatAttachments = (opts: {
  sessionId?: string | null;
  scope: 'chat' | 'agent';
  maxCount?: number;
  onToast?: (msg: string, type?: 'success' | 'error' | 'info') => void;
}) => {
  const { sessionId, scope, maxCount = 6, onToast } = opts;
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const pollTimersRef = useRef<Map<string, ReturnType<typeof setInterval>>>(new Map());
  const mountedRef = useRef(true);
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pollTimersRef.current.forEach((timer) => clearInterval(timer));
      pollTimersRef.current.clear();
    };
  }, []);

  const stopPolling = useCallback((localId: string) => {
    const timer = pollTimersRef.current.get(localId);
    if (timer) {
      clearInterval(timer);
      pollTimersRef.current.delete(localId);
    }
  }, []);

  const startPolling = useCallback(
    (localId: string, attachmentId: string) => {
      stopPolling(localId);
      let attempts = 0;
      const timer = setInterval(async () => {
        attempts += 1;
        if (!mountedRef.current || attempts > 120) {
          stopPolling(localId);
          if (mountedRef.current && attempts > 120) {
            setAttachments((prev) =>
              prev.map((item) =>
                item.localId === localId && (item.parse_status === 'pending' || item.parse_status === 'running')
                  ? { ...item, parse_status: 'failed', error_msg: '解析超时，请重试' }
                  : item
              )
            );
          }
          return;
        }
        try {
          const latest = await getChatAttachment(attachmentId);
          if (!mountedRef.current) return;
          setAttachments((prev) =>
            prev.map((item) =>
              item.localId === localId
                ? {
                    ...item,
                    id: latest.id,
                    kind: latest.kind || item.kind,
                    parse_status: latest.parse_status,
                    parse_engine: latest.parse_engine,
                    token_estimate: latest.token_estimate,
                    page_count: latest.page_count,
                    preview_url: latest.preview_url || latest.raw_url || item.preview_url,
                    raw_url: latest.raw_url || latest.preview_url || item.raw_url,
                    error_msg: latest.error_msg,
                    raw: latest,
                  }
                : item
            )
          );
          if (latest.parse_status === 'ready' || latest.parse_status === 'failed') {
            stopPolling(localId);
            if (latest.parse_status === 'failed' && latest.error_msg) {
              onToast?.(`「${latest.filename}」解析失败：${latest.error_msg}`, 'error');
            }
          }
        } catch {
          // 轮询遇到短暂网络抖动继续下一次
        }
      }, 1500);
      pollTimersRef.current.set(localId, timer);
    },
    [stopPolling, onToast]
  );

  const addFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList || []).filter(Boolean);
      if (files.length === 0) return;

      const available = Math.max(0, maxCount - attachments.length);
      if (available <= 0) {
        onToast?.(`单轮最多附带 ${maxCount} 个文件`, 'info');
        return;
      }

      const toUpload = files.slice(0, available);
      if (files.length > available) {
        onToast?.(`已截取前 ${available} 个文件（单轮上限 ${maxCount} 个）`, 'info');
      }

      for (const file of toUpload) {
        const localId = `att-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const kind = inferAttachmentKind(file);
        const localPreviewUrl = kind === 'image' ? URL.createObjectURL(file) : null;

        const placeholder: ComposerAttachment = {
          localId,
          filename: file.name || (kind === 'image' ? 'screenshot.png' : 'attachment'),
          kind,
          mime_type: file.type,
          size_bytes: file.size,
          localPreviewUrl,
          parse_status: 'uploading',
        };

        setAttachments((prev) => [...prev, placeholder]);

        void (async () => {
          try {
            const res = await uploadChatAttachment(file, {
              sessionId: sessionIdRef.current,
              scope,
            });
            if (!mountedRef.current) return;
            setAttachments((prev) =>
              prev.map((item) =>
                item.localId === localId
                  ? {
                      ...item,
                      id: res.id,
                      filename: res.filename || item.filename,
                      kind: res.kind || item.kind,
                      mime_type: res.mime_type ?? item.mime_type,
                      size_bytes: res.size_bytes ?? item.size_bytes,
                      preview_url: res.preview_url || res.raw_url || null,
                      raw_url: res.raw_url || res.preview_url || null,
                      parse_status: res.parse_status,
                      parse_engine: res.parse_engine,
                      token_estimate: res.token_estimate,
                      page_count: res.page_count,
                      error_msg: res.error_msg,
                      raw: res,
                    }
                  : item
              )
            );
            if (res.parse_status === 'pending' || res.parse_status === 'running') {
              startPolling(localId, res.id);
            } else if (res.parse_status === 'failed') {
              onToast?.(`「${res.filename}」解析失败：${res.error_msg || '未知错误'}`, 'error');
            }
          } catch (error: any) {
            if (!mountedRef.current) return;
            const msg = errorText(error, '上传失败');
            setAttachments((prev) =>
              prev.map((item) =>
                item.localId === localId
                  ? { ...item, parse_status: 'failed', error_msg: msg }
                  : item
              )
            );
            onToast?.(`「${file.name}」上传失败：${msg}`, 'error');
          }
        })();
      }
    },
    [attachments.length, maxCount, onToast, scope, startPolling]
  );

  const removeAttachment = useCallback(
    (localId: string) => {
      stopPolling(localId);
      setAttachments((prev) => {
        const target = prev.find((a) => a.localId === localId);
        if (target?.localPreviewUrl) {
          try {
            URL.revokeObjectURL(target.localPreviewUrl);
          } catch {}
        }
        return prev.filter((a) => a.localId !== localId);
      });
    },
    [stopPolling]
  );

  const clearAttachments = useCallback(() => {
    pollTimersRef.current.forEach((timer) => clearInterval(timer));
    pollTimersRef.current.clear();
    setAttachments((prev) => {
      prev.forEach((a) => {
        if (a.localPreviewUrl) {
          try {
            URL.revokeObjectURL(a.localPreviewUrl);
          } catch {}
        }
      });
      return [];
    });
  }, []);

  const handlePaste = useCallback(
    (e: React.ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items || items.length === 0) return;
      const files: File[] = [];
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length > 0) {
        e.preventDefault();
        void addFiles(files);
      }
    },
    [addFiles]
  );

  const handleDragOver = useCallback((e: React.DragEvent) => {
    if (e.dataTransfer?.types?.includes('Files')) {
      e.preventDefault();
      e.stopPropagation();
      setIsDraggingOver(true);
    }
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setIsDraggingOver(false);
    }
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setIsDraggingOver(false);
      if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
        void addFiles(e.dataTransfer.files);
      }
    },
    [addFiles]
  );

  const readyAttachmentIds = useMemo(
    () =>
      attachments
        .filter((a) => a.parse_status === 'ready' && Boolean(a.id))
        .map((a) => a.id as string),
    [attachments]
  );

  const readyAttachmentItems = useMemo<ChatAttachmentItem[]>(
    () =>
      attachments
        .filter((a) => a.parse_status === 'ready' && Boolean(a.id))
        .map(
          (a) =>
            a.raw || {
              id: a.id as string,
              filename: a.filename,
              kind: a.kind,
              mime_type: a.mime_type,
              size_bytes: a.size_bytes,
              preview_url: a.preview_url,
              raw_url: a.raw_url,
              parse_status: 'ready',
              parse_engine: a.parse_engine,
              token_estimate: a.token_estimate,
              page_count: a.page_count,
            }
        ),
    [attachments]
  );

  const hasPendingAttachments = useMemo(
    () =>
      attachments.some(
        (a) =>
          a.parse_status === 'uploading' ||
          a.parse_status === 'pending' ||
          a.parse_status === 'running'
      ),
    [attachments]
  );

  const pendingAttachmentTokens = useMemo(
    () =>
      attachments
        .filter((a) => a.parse_status === 'ready')
        .reduce((sum, a) => sum + (a.token_estimate || 0), 0),
    [attachments]
  );

  return {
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
  };
};

/* ============================================================================
 * 实时 500K 上下文占用仪（环形 SVG + 悬停明细）
 * ========================================================================== */

export const ContextMeter: React.FC<{
  usage?: ContextUsage | null;
  pendingAttachmentTokens?: number;
  compact?: boolean;
}> = ({ usage, pendingAttachmentTokens = 0, compact = false }) => {
  const [tooltipOpen, setTooltipOpen] = useState(false);

  const maxTokens = usage?.max_context_tokens || 500_000;
  const baseTotal = usage?.total_tokens || 0;
  const displayTotal = baseTotal + pendingAttachmentTokens;
  const ratio = Math.min(1, Math.max(0, displayTotal / maxTokens));
  const pct = ratio * 100;
  const pctLabel = pct > 0 && pct < 1 ? '<1%' : `${Math.round(pct)}%`;

  const tone =
    pct >= 85
      ? {
          stroke: 'stroke-rose-500',
          text: 'text-rose-600 dark:text-rose-400',
          border: 'border-rose-200/80 dark:border-rose-500/30',
          bg: 'bg-rose-50/70 dark:bg-rose-500/10',
        }
      : pct >= 60
        ? {
            stroke: 'stroke-amber-500',
            text: 'text-amber-600 dark:text-amber-400',
            border: 'border-amber-200/80 dark:border-amber-500/30',
            bg: 'bg-amber-50/70 dark:bg-amber-500/10',
          }
        : {
            stroke: 'stroke-sky-500',
            text: 'text-slate-600 dark:text-slate-300',
            border: 'border-slate-200/80 dark:border-slate-800',
            bg: 'bg-white dark:bg-slate-900',
          };

  const radius = 6.5;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - ratio);

  const systemTokens = usage?.system_tokens ?? 0;
  const historyTokens =
    usage?.history_tokens ??
    Math.max(0, (usage?.prompt_tokens || 0) - systemTokens - (usage?.attachment_tokens || 0));
  const attachTokens = (usage?.attachment_tokens ?? 0) + pendingAttachmentTokens;
  const outputTokens = usage?.completion_tokens ?? 0;
  const reasoningTokens = usage?.reasoning_tokens ?? 0;
  const toolTokens = usage?.tool_tokens ?? 0;

  return (
    <div
      className="relative inline-flex items-center"
      onMouseEnter={() => setTooltipOpen(true)}
      onMouseLeave={() => setTooltipOpen(false)}
    >
      <button
        type="button"
        onClick={() => setTooltipOpen((v) => !v)}
        aria-label="500K 上下文窗口占用明细"
        className={`inline-flex items-center gap-1.5 rounded-lg border transition-colors tabular-nums ${
          compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-1 text-[11px]'
        } ${tone.border} ${tone.bg} ${tone.text}`}
      >
        <svg className="w-3.5 h-3.5 -rotate-90 shrink-0" viewBox="0 0 18 18" aria-hidden="true">
          <circle
            cx="9"
            cy="9"
            r={radius}
            fill="none"
            strokeWidth="2.2"
            className="stroke-slate-200 dark:stroke-slate-700"
          />
          <circle
            cx="9"
            cy="9"
            r={radius}
            fill="none"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            className={`${tone.stroke} transition-all duration-300`}
          />
        </svg>
        <span className="font-mono font-medium">
          {formatCompactTokens(displayTotal)} / {formatCompactTokens(maxTokens)}
        </span>
        <span className="opacity-70">· {pctLabel}</span>
      </button>

      {tooltipOpen && (
        <div
          className={`absolute bottom-full right-0 mb-2 z-40 w-56 rounded-xl border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg p-3 text-[11px] text-slate-600 dark:text-slate-300 space-y-2`}
        >
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-1.5">
            <span className="font-semibold text-slate-900 dark:text-slate-100">500K 上下文用量</span>
            <span className={`font-mono font-semibold tabular-nums ${tone.text}`}>{pctLabel}</span>
          </div>
          <div className="space-y-1 font-mono tabular-nums text-[10.5px]">
            <div className="flex justify-between">
              <span className="text-slate-400 dark:text-slate-500 font-sans">系统提示词</span>
              <span>{formatCompactTokens(systemTokens)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400 dark:text-slate-500 font-sans">对话历史</span>
              <span>{formatCompactTokens(historyTokens)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400 dark:text-slate-500 font-sans">附件上下文</span>
              <span>{formatCompactTokens(attachTokens)}</span>
            </div>
            {toolTokens > 0 && (
              <div className="flex justify-between">
                <span className="text-slate-400 dark:text-slate-500 font-sans">工具返回</span>
                <span>{formatCompactTokens(toolTokens)}</span>
              </div>
            )}
            {reasoningTokens > 0 && (
              <div className="flex justify-between">
                <span className="text-slate-400 dark:text-slate-500 font-sans">深度思考</span>
                <span>{formatCompactTokens(reasoningTokens)}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-slate-400 dark:text-slate-500 font-sans">模型输出</span>
              <span>{formatCompactTokens(outputTokens)}</span>
            </div>
          </div>
          <div className="pt-1 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[10px] text-slate-400 dark:text-slate-500">
            <span>{usage?.estimated ? '实时估算值' : usage ? '模型真实 usage' : '待首次对话统计'}</span>
            <span className="font-mono">
              {displayTotal.toLocaleString()} / {maxTokens.toLocaleString()}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};

/* ============================================================================
 * 附件缩略芯片（待发送区）
 * ========================================================================== */

const ComposerAttachmentChip: React.FC<{
  item: ComposerAttachment;
  onRemove: (localId: string) => void;
  compact?: boolean;
}> = ({ item, onRemove, compact }) => {
  const [authThumbUrl, setAuthThumbUrl] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    if (item.kind !== 'image' || item.localPreviewUrl || !item.id) return;
    fetchAttachmentBlobUrl(item.id, item.preview_url || item.raw_url)
      .then((u) => {
        if (alive) setAuthThumbUrl(u);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [item.id, item.kind, item.localPreviewUrl, item.preview_url, item.raw_url]);

  const thumbSrc = item.localPreviewUrl || authThumbUrl;
  const isBusy =
    item.parse_status === 'uploading' ||
    item.parse_status === 'pending' ||
    item.parse_status === 'running';
  const isFailed = item.parse_status === 'failed';
  const isReady = item.parse_status === 'ready';

  const statusLabel = (() => {
    if (item.parse_status === 'uploading') return '上传中…';
    if (item.parse_status === 'pending' || item.parse_status === 'running') {
      if (item.kind === 'audio') return '语音转写中…';
      if (item.kind === 'image' || item.kind === 'pdf') return 'PaddleOCR 解析中…';
      return '解析中…';
    }
    if (isFailed) return '解析失败';
    const tok = item.token_estimate ? ` · ${formatCompactTokens(item.token_estimate)} tok` : '';
    return `已就绪${tok}`;
  })();

  const statusTone = isFailed
    ? 'text-rose-600 dark:text-rose-400'
    : isReady
      ? 'text-emerald-600 dark:text-emerald-400'
      : 'text-sky-600 dark:text-sky-400';

  return (
    <div
      title={isFailed && item.error_msg ? `${item.filename}：${item.error_msg}` : item.filename}
      className={`group inline-flex items-center gap-2 rounded-lg border transition-colors max-w-[240px] ${
        isFailed
          ? 'border-rose-200 dark:border-rose-800/80 bg-rose-50/70 dark:bg-rose-950/30'
          : 'border-slate-200/90 dark:border-slate-700/80 bg-white dark:bg-slate-900'
      } ${compact ? 'px-2 py-1' : 'px-2.5 py-1.5'}`}
    >
      {item.kind === 'image' && thumbSrc ? (
        <img
          src={thumbSrc}
          alt={item.filename}
          className={`${compact ? 'w-6 h-6' : 'w-7 h-7'} rounded object-cover shrink-0 border border-slate-200/70 dark:border-slate-700`}
        />
      ) : (
        <div
          className={`${
            compact ? 'w-6 h-6' : 'w-7 h-7'
          } rounded bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0 text-slate-500 dark:text-slate-400`}
        >
          {item.kind === 'image' ? (
            <ImageIcon className="w-3.5 h-3.5" />
          ) : item.kind === 'audio' ? (
            <FileAudio className="w-3.5 h-3.5" />
          ) : item.kind === 'pdf' ? (
            <FileText className="w-3.5 h-3.5" />
          ) : (
            <FileCode className="w-3.5 h-3.5" />
          )}
        </div>
      )}

      <div className="min-w-0 flex-1">
        <div className="text-[11px] font-medium text-slate-800 dark:text-slate-100 truncate">
          {item.filename}
        </div>
        <div className={`flex items-center gap-1 text-[10px] font-medium ${statusTone}`}>
          {isBusy && <Loader2 className="w-2.5 h-2.5 animate-spin shrink-0" />}
          {isReady && <Check className="w-2.5 h-2.5 shrink-0" />}
          {isFailed && <AlertCircle className="w-2.5 h-2.5 shrink-0" />}
          <span className="truncate">{statusLabel}</span>
        </div>
      </div>

      <button
        type="button"
        onClick={() => onRemove(item.localId)}
        title="移除附件"
        className="p-0.5 rounded text-slate-400 hover:text-rose-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};

/* ============================================================================
 * 聊天输入增强条（附件条 + 双开关 + 上传 + 麦克风语音 + 500K 上下文仪）
 * ========================================================================== */

export interface ChatComposerExtrasProps {
  enableThinking: boolean;
  onToggleThinking: () => void;
  enableWebSearch: boolean;
  onToggleWebSearch: () => void;
  attachments: ComposerAttachment[];
  onAddFiles: (files: FileList | File[]) => void;
  onRemoveAttachment: (localId: string) => void;
  onVoiceTranscript: (text: string) => void;
  contextUsage?: ContextUsage | null;
  pendingAttachmentTokens?: number;
  disabled?: boolean;
  compact?: boolean;
  onToast?: (msg: string, type?: 'success' | 'error' | 'info') => void;
  /** 左侧额外插槽（如 AgentChat 的「只读模板」按钮） */
  leftSlot?: React.ReactNode;
}

export const ChatComposerExtras: React.FC<ChatComposerExtrasProps> = ({
  enableThinking,
  onToggleThinking,
  enableWebSearch,
  onToggleWebSearch,
  attachments,
  onAddFiles,
  onRemoveAttachment,
  onVoiceTranscript,
  contextUsage,
  pendingAttachmentTokens = 0,
  disabled = false,
  compact = false,
  onToast,
  leftSlot,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isOff = effectiveLevel === 'off';

  // 麦克风录音与 ASR 状态
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const cleanupRecording = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    mediaRecorderRef.current = null;
    setRecording(false);
    setRecordSeconds(0);
  }, []);

  useEffect(() => {
    return () => {
      try {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.stop();
        }
      } catch {}
      cleanupRecording();
    };
  }, [cleanupRecording]);

  const startRecording = async () => {
    if (disabled || transcribing) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      onToast?.('当前浏览器不支持麦克风录音，请改用上传音频文件', 'error');
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      onToast?.('当前环境不支持 MediaRecorder 录音', 'error');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];

      const mimeCandidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
      const chosenMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
      const recorder = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        const mimeType = recorder.mimeType || chosenMime || 'audio/webm';
        const ext = mimeType.includes('mp4') ? 'm4a' : mimeType.includes('ogg') ? 'ogg' : 'webm';
        const blob = new Blob(chunksRef.current, { type: mimeType });
        chunksRef.current = [];
        cleanupRecording();

        if (blob.size < 100) {
          onToast?.('录音时间太短，未识别到语音内容', 'info');
          return;
        }

        setTranscribing(true);
        try {
          const res = await transcribeAudio(blob, `voice-${Date.now()}.${ext}`);
          const text = (res.text || '').trim();
          if (text) {
            onVoiceTranscript(text);
            const modelName = res.model_used || res.model || 'ASR';
            const shortModel = modelName.includes('/') ? modelName.split('/').pop() : modelName;
            const ms = typeof res.duration_ms === 'number' ? ` · ${(res.duration_ms / 1000).toFixed(1)}s` : '';
            onToast?.(`语音转写完成（${shortModel}${ms}）`, 'success');
          } else {
            onToast?.('未识别到有效语音内容，请重试', 'info');
          }
        } catch (err: any) {
          onToast?.(`语音转写失败：${errorText(err, '服务暂不可用')}`, 'error');
        } finally {
          setTranscribing(false);
        }
      };

      recorder.start();
      setRecording(true);
      setRecordSeconds(0);
      timerRef.current = setInterval(() => {
        setRecordSeconds((s) => {
          if (s >= 59) {
            recorder.stop();
            return 60;
          }
          return s + 1;
        });
      }, 1000);
    } catch (err: any) {
      cleanupRecording();
      onToast?.(`无法开启麦克风：${errorText(err, '请检查浏览器麦克风权限')}`, 'error');
    }
  };

  const stopRecording = () => {
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      } else {
        cleanupRecording();
      }
    } catch {
      cleanupRecording();
    }
  };

  const formatRecordTimer = (sec: number) =>
    `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;

  return (
    <div className={compact ? 'space-y-1.5' : 'space-y-2'}>
      {/* 待发送附件预览条 */}
      {attachments.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {attachments.map((item) => (
            <ComposerAttachmentChip
              key={item.localId}
              item={item}
              onRemove={onRemoveAttachment}
              compact={compact}
            />
          ))}
        </div>
      )}

      {/* 控制栏：双开关 + 文件上传 + 麦克风语音 + 500K 上下文仪 */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          {leftSlot}

          {/* 深度思考开关 */}
          <m.button
            type="button"
            disabled={disabled}
            onClick={onToggleThinking}
            aria-pressed={enableThinking}
            whileTap={allowSpringLayout && !disabled ? { scale: 0.95 } : undefined}
            transition={isOff ? { duration: 0 } : SPRING_BOUNCE}
            title="开启深度思考（调用模型原生 reasoning 推理链，默认关闭以获得极速响应）"
            className={`inline-flex items-center gap-1 rounded-lg border font-medium transition-colors disabled:opacity-50 ${
              compact ? 'px-2 py-0.5 text-[10.5px]' : 'px-2.5 py-1 text-[11px]'
            } ${
              enableThinking
                ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-500/40 dark:bg-indigo-500/15 dark:text-indigo-300 shadow-[inset_0_0_0_1px_rgba(99,102,241,0.12)]'
                : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
            }`}
          >
            <Brain className={compact ? 'w-3 h-3 shrink-0' : 'w-3.5 h-3.5 shrink-0'} />
            <span>深度思考</span>
            {enableThinking && (
              <m.span
                aria-hidden="true"
                initial={isOff ? false : { scale: 0, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={isOff ? { duration: 0 } : SPRING_BOUNCE}
                className="w-1.5 h-1.5 rounded-full bg-indigo-500 dark:bg-indigo-400 shrink-0"
              />
            )}
          </m.button>

          {/* 联网搜索开关 */}
          <m.button
            type="button"
            disabled={disabled}
            onClick={onToggleWebSearch}
            aria-pressed={enableWebSearch}
            whileTap={allowSpringLayout && !disabled ? { scale: 0.95 } : undefined}
            transition={isOff ? { duration: 0 } : SPRING_BOUNCE}
            title="开启实时联网搜索（在 SAG2 站内检索基础上动态挂载只读联网检索，默认关闭）"
            className={`inline-flex items-center gap-1 rounded-lg border font-medium transition-colors disabled:opacity-50 ${
              compact ? 'px-2 py-0.5 text-[10.5px]' : 'px-2.5 py-1 text-[11px]'
            } ${
              enableWebSearch
                ? 'border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-500/40 dark:bg-sky-500/15 dark:text-sky-300 shadow-[inset_0_0_0_1px_rgba(14,165,233,0.12)]'
                : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
            }`}
          >
            <Globe className={compact ? 'w-3 h-3 shrink-0' : 'w-3.5 h-3.5 shrink-0'} />
            <span>联网搜索</span>
            {enableWebSearch && (
              <m.span
                aria-hidden="true"
                initial={isOff ? false : { scale: 0, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={isOff ? { duration: 0 } : SPRING_BOUNCE}
                className="w-1.5 h-1.5 rounded-full bg-sky-500 dark:bg-sky-400 shrink-0"
              />
            )}
          </m.button>

          {/* 上传图片/文件 */}
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={ACCEPTED_FILE_TYPES}
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onAddFiles(e.target.files);
              }
              e.target.value = '';
            }}
            className="hidden"
          />
          <button
            type="button"
            disabled={disabled}
            onClick={() => fileInputRef.current?.click()}
            title="上传图片、PDF（PaddleOCR-VL）、文档/代码或音频（也支持 Ctrl+V 粘贴截图与拖拽）"
            className={`inline-flex items-center gap-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700 hover:text-slate-900 dark:hover:text-slate-100 font-medium transition-colors disabled:opacity-50 ${
              compact ? 'px-2 py-0.5 text-[10.5px]' : 'px-2.5 py-1 text-[11px]'
            }`}
          >
            <Paperclip className={compact ? 'w-3 h-3 shrink-0' : 'w-3.5 h-3.5 shrink-0'} />
            {!compact && <span>上传文件</span>}
          </button>

          {/* 语音输入（麦克风录音） */}
          <button
            type="button"
            disabled={disabled || transcribing}
            onClick={recording ? stopRecording : () => void startRecording()}
            title={
              recording
                ? '点击停止录音并转为文字'
                : transcribing
                  ? '正在语音转写…'
                  : '语音输入（硅基流动免费双 ASR 即时转文字）'
            }
            className={`inline-flex items-center gap-1 rounded-lg border font-medium transition-colors disabled:opacity-50 ${
              compact ? 'px-2 py-0.5 text-[10.5px]' : 'px-2.5 py-1 text-[11px]'
            } ${
              recording
                ? 'border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-300'
                : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            {transcribing ? (
              <>
                <Loader2 className={`${compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} animate-spin shrink-0`} />
                <span>转写中…</span>
              </>
            ) : recording ? (
              <>
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse shrink-0" />
                <Square className="w-2.5 h-2.5 fill-current shrink-0" />
                <span className="font-mono tabular-nums">{formatRecordTimer(recordSeconds)}</span>
              </>
            ) : (
              <>
                <Mic className={compact ? 'w-3 h-3 shrink-0' : 'w-3.5 h-3.5 shrink-0'} />
                {!compact && <span>语音输入</span>}
              </>
            )}
          </button>
        </div>

        {/* 500K 上下文占用仪 */}
        <ContextMeter
          usage={contextUsage}
          pendingAttachmentTokens={pendingAttachmentTokens}
          compact={compact}
        />
      </div>
    </div>
  );
};

export default ChatComposerExtras;
