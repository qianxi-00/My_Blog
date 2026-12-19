import React from 'react';
import { Copy, ShieldCheck, Sparkles, Users } from 'lucide-react';
import MarkdownContent from '../MarkdownContent';
import {
  AttachmentBadgeList,
  ChatReasoningChain,
  CollapsibleMessage,
} from '../chat/ChatReasoningChain';
import { AGENT_PROSE, AgentTurn, READONLY_TEMPLATES } from './agentTypes';

interface AgentTurnCardProps {
  turn: AgentTurn;
  readOnlyAuditMode: boolean;
  enableWebSearch: boolean;
  enableThinking: boolean;
  chainForceExpanded: boolean | null;
  msgForceCollapsed: boolean | null;
  collapseVersion: number;
  onCopy: (text: string, label: string) => void;
}

export const AgentTurnCard: React.FC<AgentTurnCardProps> = React.memo(
  ({
    turn,
    readOnlyAuditMode,
    enableWebSearch,
    enableThinking,
    chainForceExpanded,
    msgForceCollapsed,
    collapseVersion,
    onCopy,
  }) => {
    const hasChain =
      turn.thinking.trim().length > 0 ||
      turn.tools.length > 0 ||
      turn.traces.length > 0 ||
      turn.webResults.length > 0;

    return (
      <div className="group/turn space-y-4">
        {/* 用户消息 */}
        <div className="flex justify-end">
          <div className="max-w-[85%] rounded-xl rounded-br-sm bg-slate-900 dark:bg-slate-100 px-4 py-2.5 text-white dark:text-slate-900 shadow-sm">
            {turn.attachments && turn.attachments.length > 0 && (
              <AttachmentBadgeList attachments={turn.attachments} inverted />
            )}
            <CollapsibleMessage
              content={turn.user}
              forceCollapsed={msgForceCollapsed}
              forceVersion={collapseVersion}
              inverted
              metaLabel={
                turn.attachments?.length ? `含 ${turn.attachments.length} 个附件` : undefined
              }
            >
              <div className="text-[13.5px] leading-relaxed whitespace-pre-wrap break-words">
                {turn.user}
              </div>
            </CollapsibleMessage>
          </div>
        </div>

        {/* 助手回答 */}
        <div className="flex gap-3">
          <div className="shrink-0 w-7 h-7 mt-1 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 flex items-center justify-center border border-slate-800 dark:border-slate-200">
            <Sparkles className="w-3.5 h-3.5" />
          </div>
          <div className="flex-1 min-w-0 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-4 py-3.5 space-y-3">
            {/* 统一检索与思考链路总胶囊 */}
            {hasChain && (
              <ChatReasoningChain
                thinking={turn.thinking}
                toolSteps={turn.tools}
                sag2Traces={turn.traces}
                webResults={turn.webResults}
                isStreaming={turn.streaming}
                hasAnswerText={turn.answer.trim().length > 0}
                forceExpanded={chainForceExpanded}
                forceVersion={collapseVersion}
                elapsedMs={turn.elapsedMs}
              />
            )}

            {/* 最终正文（支持单条消息折叠/展开） */}
            {turn.answer ? (
              <CollapsibleMessage
                content={turn.answer}
                collapsible={
                  !turn.streaming && (turn.answer.length > 160 || turn.answer.split('\n').length > 3)
                }
                forceCollapsed={msgForceCollapsed}
                forceVersion={collapseVersion}
                metaLabel={hasChain ? '含检索与思考链路' : undefined}
              >
                <div className="relative">
                  <MarkdownContent allowHtml={false} className={`!max-w-none ${AGENT_PROSE}`}>
                    {turn.answer}
                  </MarkdownContent>
                  {turn.streaming ? (
                    <span className="inline-block w-[2px] h-4 bg-sky-500 animate-pulse align-middle ml-0.5" />
                  ) : (
                    <div className="mt-3 pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 dark:text-slate-500">
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                        {readOnlyAuditMode ? '社区只读审计快照' : '只读沙箱输出 · 无数据修改'}
                      </span>
                      <button
                        type="button"
                        onClick={() => onCopy(turn.answer, '回答')}
                        title="复制回答"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        <Copy className="w-3 h-3" />
                        复制
                      </button>
                    </div>
                  )}
                </div>
              </CollapsibleMessage>
            ) : (
              turn.streaming && (
                <div className="flex items-center gap-2 py-1 text-xs text-slate-500 dark:text-slate-400">
                  <span className="flex gap-1">
                    <span className="w-1.5 h-1.5 bg-sky-500 rounded-full animate-bounce" />
                    <span className="w-1.5 h-1.5 bg-sky-500 rounded-full animate-bounce [animation-delay:150ms]" />
                    <span className="w-1.5 h-1.5 bg-sky-500 rounded-full animate-bounce [animation-delay:300ms]" />
                  </span>
                  <span>
                    {enableWebSearch
                      ? '正在协同 SAG2 站内超图与实时联网检索…'
                      : enableThinking
                        ? '正在深度思考并检索 SAG2 站内语料…'
                        : '正在调用 SAG2 超图引擎并综合站内证据…'}
                  </span>
                </div>
              )
            )}

            {turn.error && (
              <div className="rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                {turn.error}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }
);

AgentTurnCard.displayName = 'AgentTurnCard';

interface AgentMessageListProps {
  listRef: React.RefObject<HTMLDivElement | null>;
  turns: AgentTurn[];
  readOnlyAuditMode: boolean;
  enableWebSearch: boolean;
  enableThinking: boolean;
  chainForceExpanded: boolean | null;
  msgForceCollapsed: boolean | null;
  collapseVersion: number;
  onSelectTemplate: (prompt: string) => void;
  onCopy: (text: string, label: string) => void;
}

const AgentMessageList: React.FC<AgentMessageListProps> = React.memo(
  ({
    listRef,
    turns,
    readOnlyAuditMode,
    enableWebSearch,
    enableThinking,
    chainForceExpanded,
    msgForceCollapsed,
    collapseVersion,
    onSelectTemplate,
    onCopy,
  }) => (
    <div ref={listRef} className="flex-1 overflow-y-auto">
      {turns.length === 0 ? (
        <div className="min-h-full flex flex-col items-center justify-center px-5 py-10">
          {readOnlyAuditMode ? (
            <div className="text-center space-y-2 max-w-md">
              <Users className="w-10 h-10 mx-auto text-slate-300 dark:text-slate-700" />
              <h2 className="text-base font-semibold text-slate-800 dark:text-slate-100">
                社区用户同步对话审计
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                在左侧选择任意一位已登录社区用户的同步会话，即可只读查看完整对话、上传附件、SAG2 检索链路与上下文用量。
              </p>
            </div>
          ) : (
            <div className="max-w-2xl w-full space-y-6">
              <div className="text-center space-y-2.5">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-600 dark:text-slate-300">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                  <span>物理级只读沙箱 · 多模态 OCR/ASR · 深度思考 / 联网双开关</span>
                </div>
                <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
                  全站知识库深度研读工作台
                </h2>
                <p className="text-xs sm:text-[13px] text-slate-500 dark:text-slate-400 max-w-lg mx-auto leading-relaxed">
                  基于 SAG2 零向量局部超图检索，支持图片/PDF 版面解析、语音输入、500K 长上下文统计，并与前台小魄罗双向同步。
                </p>
              </div>

              {/* 只读快捷指令模板 */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {READONLY_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.title}
                    type="button"
                    onClick={() => onSelectTemplate(tpl.prompt)}
                    className="group text-left p-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-sky-400/80 dark:hover:border-sky-600 hover:shadow-sm transition-all space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors">
                        {tpl.title}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-medium text-slate-500 dark:text-slate-400">
                        {tpl.tag}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed line-clamp-2">
                      {tpl.description}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="px-4 sm:px-6 py-6 space-y-7 max-w-4xl mx-auto">
          {turns.map((turn) => (
            <AgentTurnCard
              key={turn.key}
              turn={turn}
              readOnlyAuditMode={readOnlyAuditMode}
              enableWebSearch={enableWebSearch}
              enableThinking={enableThinking}
              chainForceExpanded={chainForceExpanded}
              msgForceCollapsed={msgForceCollapsed}
              collapseVersion={collapseVersion}
              onCopy={onCopy}
            />
          ))}
        </div>
      )}
    </div>
  )
);

AgentMessageList.displayName = 'AgentMessageList';
export default AgentMessageList;
