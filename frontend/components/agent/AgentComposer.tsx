import React, { useEffect, useState } from 'react';
import * as m from 'motion/react-m';
import { AnimatePresence } from 'motion/react';
import { ChevronDown, MessageSquare, Send, Square } from 'lucide-react';
import { ContextUsage } from '../../api/agent';
import { ChatComposerExtras, ComposerAttachment } from '../chat/ChatComposerExtras';
import { EASE_EDITORIAL, SPRING_PANEL, useMotion } from '../motion';
import { READONLY_TEMPLATES } from './agentTypes';

interface AgentComposerProps {
  readOnlyAuditMode: boolean;
  input: string;
  sending: boolean;
  enableThinking: boolean;
  enableWebSearch: boolean;
  attachments: ComposerAttachment[];
  readyAttachmentCount: number;
  hasPendingAttachments: boolean;
  pendingAttachmentTokens: number;
  isDraggingOver: boolean;
  contextUsage: ContextUsage | null;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  onInputChange: (value: string, el: HTMLTextAreaElement) => void;
  onSelectTemplate: (prompt: string) => void;
  onToggleThinking: () => void;
  onToggleWebSearch: () => void;
  onAddFiles: (files: FileList | File[]) => void;
  onRemoveAttachment: (localId: string) => void;
  onVoiceTranscript: (text: string) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  onPaste: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: (e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => void;
  onSend: () => void;
  onStop: () => void;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const AgentComposer: React.FC<AgentComposerProps> = React.memo(
  ({
    readOnlyAuditMode,
    input,
    sending,
    enableThinking,
    enableWebSearch,
    attachments,
    readyAttachmentCount,
    hasPendingAttachments,
    pendingAttachmentTokens,
    isDraggingOver,
    contextUsage,
    textareaRef,
    onInputChange,
    onSelectTemplate,
    onToggleThinking,
    onToggleWebSearch,
    onAddFiles,
    onRemoveAttachment,
    onVoiceTranscript,
    onKeyDown,
    onPaste,
    onDragOver,
    onDragLeave,
    onDrop,
    onSend,
    onStop,
    onToast,
  }) => {
    const [templatesOpen, setTemplatesOpen] = useState(false);
    const { effectiveLevel, allowSpringLayout } = useMotion();
    const isOff = effectiveLevel === 'off';

    useEffect(() => {
      if (sending) setTemplatesOpen(false);
    }, [sending]);

    if (readOnlyAuditMode) {
      return (
        <div className="border-t border-slate-200/80 dark:border-slate-800 px-4 sm:px-6 py-3 shrink-0 bg-slate-50/90 dark:bg-slate-900/90 text-center text-xs text-slate-500 dark:text-slate-400">
          只读审计模式 · 不可代发消息（如需继续提问，请切回左侧「我的工作台」）
        </div>
      );
    }

    return (
      <div
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        className="border-t border-slate-200/80 dark:border-slate-800 px-3 sm:px-6 py-2.5 sm:py-3 shrink-0 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md"
      >
        <div className="max-w-4xl mx-auto min-w-0 space-y-2">
          {/* 快捷只读模板条 */}
          <AnimatePresence initial={false}>
            {templatesOpen && (
              <m.div
                key="agent-readonly-templates"
                initial={isOff ? false : { opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={isOff ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, height: 0 }}
                transition={
                  isOff
                    ? { duration: 0 }
                    : { height: SPRING_PANEL, opacity: { duration: 0.16, ease: EASE_EDITORIAL } }
                }
                style={{ overflow: 'hidden' }}
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pb-1">
                  {READONLY_TEMPLATES.map((tpl) => (
                    <m.button
                      key={tpl.title}
                      type="button"
                      whileTap={allowSpringLayout ? { scale: 0.985 } : undefined}
                      onClick={() => {
                        onSelectTemplate(tpl.prompt);
                        setTemplatesOpen(false);
                      }}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:border-sky-400 dark:hover:border-sky-600 text-left text-xs text-slate-700 dark:text-slate-200 transition-colors min-w-0"
                    >
                      <span className="font-medium truncate">{tpl.title}</span>
                      <span className="text-[10px] text-slate-400 shrink-0">{tpl.tag}</span>
                    </m.button>
                  ))}
                </div>
              </m.div>
            )}
          </AnimatePresence>

          {/* 双开关 + 多模态附件 OCR/PDF + 麦克风语音 ASR + 500K 上下文仪 */}
          <div className="min-w-0">
            <ChatComposerExtras
              enableThinking={enableThinking}
              onToggleThinking={onToggleThinking}
              enableWebSearch={enableWebSearch}
              onToggleWebSearch={onToggleWebSearch}
              attachments={attachments}
              onAddFiles={onAddFiles}
              onRemoveAttachment={onRemoveAttachment}
              onVoiceTranscript={onVoiceTranscript}
              contextUsage={contextUsage}
              pendingAttachmentTokens={pendingAttachmentTokens}
              disabled={sending}
              onToast={onToast}
              leftSlot={
                <m.button
                  type="button"
                  whileTap={allowSpringLayout ? { scale: 0.96 } : undefined}
                  onClick={() => setTemplatesOpen((v) => !v)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-sky-400 dark:hover:border-sky-600 transition-colors shrink-0"
                >
                  <MessageSquare className="w-3 h-3 text-sky-600 dark:text-sky-400" />
                  只读模板
                  <ChevronDown
                    className={`w-3 h-3 transition-transform ${templatesOpen ? 'rotate-180' : ''}`}
                  />
                </m.button>
              }
            />
          </div>

          {/* 输入框主体（支持 Ctrl+V 粘贴截图与拖拽文件） */}
          <div
            className={`rounded-xl border transition-all min-w-0 ${
              isDraggingOver
                ? 'border-sky-500 ring-2 ring-sky-500/25 bg-sky-50/40 dark:bg-sky-950/30'
                : 'border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 focus-within:border-sky-500 focus-within:ring-2 focus-within:ring-sky-500/15'
            }`}
          >
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => onInputChange(e.target.value, e.target)}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
              rows={1}
              placeholder={
                isDraggingOver
                  ? '松手即可上传图片 / PDF / 文档 / 音频…'
                  : '输入研读问题，或粘贴截图 / 拖拽文件…（Enter 发送）'
              }
              className="w-full px-3 sm:px-3.5 pt-2.5 sm:pt-3 pb-1.5 bg-transparent text-sm leading-relaxed text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 outline-none resize-none max-h-[180px]"
            />
            <div className="flex items-center justify-between gap-2 px-2.5 pb-2.5 pl-3 sm:pl-3.5 min-w-0">
              <span className="min-w-0 flex-1 text-[11px] text-slate-400 dark:text-slate-500 truncate">
                {hasPendingAttachments
                  ? '附件正在解析，就绪后即可发送…'
                  : '只读沙箱 · OCR / ASR · 500K 上下文'}
              </span>

              {sending ? (
                <m.button
                  type="button"
                  whileTap={allowSpringLayout ? { scale: 0.96 } : undefined}
                  onClick={onStop}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-medium transition-colors shrink-0"
                >
                  <Square className="w-3 h-3 fill-current" />
                  停止
                </m.button>
              ) : (
                <m.button
                  type="button"
                  whileTap={
                    allowSpringLayout && !hasPendingAttachments && (input.trim() || readyAttachmentCount > 0)
                      ? { scale: 0.96 }
                      : undefined
                  }
                  onClick={onSend}
                  disabled={hasPendingAttachments || (!input.trim() && readyAttachmentCount === 0)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-medium transition-colors shrink-0"
                >
                  发送
                  <Send className="w-3.5 h-3.5" />
                </m.button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }
);

AgentComposer.displayName = 'AgentComposer';
export default AgentComposer;
