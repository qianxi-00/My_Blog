/**
 * 统一确认弹窗（Portal 挂载至 document.body，支持 ESC 关闭与锁滚动）
 *
 * 用法：
 *   const { confirm, confirmDialog } = useConfirm();
 *   const ok = await confirm({ title: '删除文章', message: '删除后不可恢复，真的要删吗？', danger: true });
 *   ...
 *   {confirmDialog}
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from './Shared';
import { Icons } from './Icons';

export interface ConfirmOptions {
  title: string;
  message: React.ReactNode;
  confirmText?: string;
  cancelText?: string;
  /** 不可逆/高危操作传 true：确认按钮变实心红 + 警告图标 */
  danger?: boolean;
}

export function useConfirm() {
  const [state, setState] = useState<ConfirmOptions | null>(null);
  const resolverRef = useRef<((value: boolean) => void) | null>(null);

  const confirm = useCallback((options: ConfirmOptions): Promise<boolean> => {
    return new Promise((resolve) => {
      resolverRef.current = resolve;
      setState(options);
    });
  }, []);

  const settle = useCallback((value: boolean) => {
    resolverRef.current?.(value);
    resolverRef.current = null;
    setState(null);
  }, []);

  useEffect(() => {
    if (!state) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        settle(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [state, settle]);

  const confirmDialog =
    state && typeof document !== 'undefined'
      ? createPortal(
          <div
            className="fixed inset-0 z-[120] flex items-center justify-center p-4"
            onClick={() => settle(false)}
            role="dialog"
            aria-modal="true"
            aria-label={state.title}
          >
            <div
              className="fixed inset-0 bg-slate-950/55 dark:bg-black/70 backdrop-blur-[3px]"
              aria-hidden="true"
            />
            <div
              className="relative z-10 w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-2xl overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-5">
                <div className="flex items-start gap-3.5">
                  {state.danger && (
                    <div className="shrink-0 w-9 h-9 rounded-xl bg-rose-50 dark:bg-rose-500/15 border border-rose-200/70 dark:border-rose-500/25 flex items-center justify-center">
                      <Icons.AlertTriangle className="w-4.5 h-4.5 text-rose-600 dark:text-rose-400" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <h3 className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-50">
                      {state.title}
                    </h3>
                    <div className="mt-1.5 text-sm leading-relaxed text-slate-500 dark:text-slate-400">
                      {state.message}
                    </div>
                  </div>
                </div>
              </div>
              <div className="px-5 py-3.5 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-950/60 flex items-center justify-end gap-2">
                {/* danger 场景焦点给"取消"，防止弹窗后误按 Enter 直接执行删除 */}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => settle(false)}
                  autoFocus={state.danger}
                >
                  {state.cancelText || '取消'}
                </Button>
                <Button
                  variant={state.danger ? 'danger' : 'primary'}
                  size="sm"
                  onClick={() => settle(true)}
                  autoFocus={!state.danger}
                >
                  {state.confirmText || '确认'}
                </Button>
              </div>
            </div>
          </div>,
          document.body,
        )
      : null;

  return { confirm, confirmDialog };
}
