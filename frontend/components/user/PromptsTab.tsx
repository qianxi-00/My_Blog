/**
 * 个人中心 Tab 4: 我的 Prompt（投稿与修订）
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Sparkles, Trash2 } from 'lucide-react';
import { ListSkeleton } from '../Skeleton';
import { useConfirm } from '../ConfirmDialog';
import { useToast } from '../Toast';
import { MyPrompt, deleteMyPrompt, getMyPrompts, updateMyPrompt } from '../../api/users';
import { errorText } from '../../utils/errors';
import { PROMPT_STATUS_BADGES, USER_INPUT_CLASS } from './UserShared';

const PromptsTab: React.FC<{ onAuthError: (e: any) => boolean }> = ({ onAuthError }) => {
  const { showToast } = useToast();
  const { confirm, confirmDialog } = useConfirm();
  const [prompts, setPrompts] = useState<MyPrompt[]>([]);
  const [loading, setLoading] = useState(true);
  const [actingId, setActingId] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editData, setEditData] = useState({
    title: '',
    description: '',
    content: '',
    category: 'Dev',
  });

  const fetchPrompts = useCallback(async () => {
    setLoading(true);
    try {
      setPrompts(await getMyPrompts());
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '加载 Prompt 列表失败'), 'error');
        setPrompts([]);
      }
    } finally {
      setLoading(false);
    }
  }, [onAuthError, showToast]);

  useEffect(() => {
    void fetchPrompts();
  }, [fetchPrompts]);

  const startEdit = (p: MyPrompt) => {
    setEditingId(p.id);
    setEditData({
      title: p.title,
      description: p.description || '',
      content: p.content,
      category: p.category,
    });
  };

  const handleSave = async (id: number) => {
    if (!editData.title.trim() || !editData.content.trim()) {
      showToast('标题和 Prompt 内容不能为空', 'error');
      return;
    }
    setActingId(id);
    try {
      await updateMyPrompt(id, {
        title: editData.title.trim(),
        description: editData.description.trim() || undefined,
        content: editData.content.trim(),
        category: editData.category,
      });
      setEditingId(null);
      showToast('已保存修改，重新进入待审核状态', 'success');
      await fetchPrompts();
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '保存失败'), 'error');
      }
    } finally {
      setActingId(null);
    }
  };

  const handleDelete = async (id: number) => {
    const ok = await confirm({
      title: '删除 Prompt',
      message: '确定删除这条提示词投稿吗？删除后无法恢复。',
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    setActingId(id);
    try {
      await deleteMyPrompt(id);
      showToast('Prompt 已删除', 'success');
      await fetchPrompts();
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '删除失败'), 'error');
      }
    } finally {
      setActingId(null);
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            我提交的 Prompt
            <span className="ml-2 text-xs font-mono font-normal text-slate-400 tabular-nums">
              ({prompts.length})
            </span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            待审核或被驳回的提示词可随时修改重新提审
          </p>
        </div>
        <Link
          to="/prompts"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-400 dark:hover:border-sky-600 transition-colors shrink-0 w-fit"
        >
          <Sparkles className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
          前往 Prompt 库
        </Link>
      </div>

      {loading ? (
        <ListSkeleton rows={3} />
      ) : prompts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 py-14 text-center space-y-2">
          <Sparkles className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600" />
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
            还没有提交过 Prompt
          </p>
          <p className="text-xs text-slate-400 dark:text-slate-500">
            去 Prompt 库分享你的高效工程提示词（每日最多 3 条）
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {prompts.map((p) => {
            const badge = PROMPT_STATUS_BADGES[p.status] || PROMPT_STATUS_BADGES.pending;
            const manageable = p.status === 'pending' || p.status === 'rejected';
            return (
              <div
                key={p.id}
                className="cv-auto-compact rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 p-4 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`px-2 py-0.5 rounded-full border text-[11px] font-medium ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">{p.category}</span>
                      <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                        {new Date(p.created_at).toLocaleDateString('zh-CN')}
                      </span>
                    </div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {p.status === 'approved' ? (
                        <Link
                          to={`/prompts/${p.id}`}
                          className="hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
                        >
                          {p.title}
                        </Link>
                      ) : (
                        p.title
                      )}
                    </div>
                    <p className="text-xs font-mono text-slate-500 dark:text-slate-400 line-clamp-2">
                      {p.content}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {p.status === 'approved' && (
                      <Link
                        to={`/prompts/${p.id}`}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-400 dark:hover:border-sky-600 transition-colors"
                      >
                        查看
                      </Link>
                    )}
                    {manageable && (
                      <>
                        {editingId !== p.id && (
                          <button
                            type="button"
                            onClick={() => startEdit(p)}
                            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-400 dark:hover:border-sky-600 transition-colors"
                          >
                            编辑
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDelete(p.id)}
                          disabled={actingId === p.id}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200/80 dark:border-rose-900/50 bg-rose-50 dark:bg-rose-950/30 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/60 disabled:opacity-50 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          删除
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {editingId === p.id && (
                  <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 space-y-3">
                    <input
                      type="text"
                      value={editData.title}
                      onChange={(e) => setEditData({ ...editData, title: e.target.value })}
                      className={USER_INPUT_CLASS}
                      placeholder="Prompt 标题"
                    />
                    <input
                      type="text"
                      value={editData.description}
                      onChange={(e) => setEditData({ ...editData, description: e.target.value })}
                      className={USER_INPUT_CLASS}
                      placeholder="一句话简介（可选）"
                    />
                    <textarea
                      rows={4}
                      value={editData.content}
                      onChange={(e) => setEditData({ ...editData, content: e.target.value })}
                      className={`${USER_INPUT_CLASS} font-mono text-xs`}
                      placeholder="Prompt 正文内容"
                    />
                    <div className="flex items-center gap-2 flex-wrap">
                      <select
                        value={editData.category}
                        onChange={(e) => setEditData({ ...editData, category: e.target.value })}
                        className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:border-sky-500"
                      >
                        {['Dev', 'Writing', 'Business', 'Academic', 'Thinking', 'Growth', 'Other'].map(
                          (c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          )
                        )}
                      </select>
                      <button
                        type="button"
                        onClick={() => void handleSave(p.id)}
                        disabled={actingId === p.id}
                        className="px-4 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-medium disabled:opacity-50 transition-colors"
                      >
                        {actingId === p.id ? '保存中…' : '保存并重新提审'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        取消
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {confirmDialog}
    </div>
  );
};

export default PromptsTab;
