import React, { Suspense, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChatMessage } from '../../types';
import { createForumThread, getForumCategories } from '../../api/forum';
import {
  AttachmentBadgeList,
  ChatReasoningChain,
  CollapsibleMessage,
} from '../chat/ChatReasoningChain';
import { PetChatMessage, PetTheme, splitReferences } from './petConfig';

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
        (msg.webResults && msg.webResults.length > 0)),
  );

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
              );
            })()}
          </CollapsibleMessage>
        ) : null}

        {!isUser && msg.evidenceWarning && (
          <div className="mt-1.5 rounded-md bg-amber-50/80 dark:bg-amber-900/20 border border-amber-100 dark:border-amber-800/40 px-2.5 py-1.5 text-[11px] text-amber-600 dark:text-amber-400">
            ⚠️ {msg.evidenceWarning}
          </div>
        )}

        {!isUser && showEscalate && msg.content && !msg.streaming && (
          <EscalateToQianxi messages={messages} theme={theme} />
        )}
      </div>
    </div>
  );
};
