/**
 * 个人中心 Tab 4: 我的 Prompt（投稿、修订、0ms 快筛、变量计数、SKILL.md 复制与手册导出）
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Braces,
  Check,
  Copy,
  Download,
  FileJson,
  FileText,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { ListSkeleton } from '../Skeleton';
import { useConfirm } from '../ConfirmDialog';
import { useToast } from '../Toast';
import { MyPrompt, deleteMyPrompt, getMyPrompts, updateMyPrompt } from '../../api/users';
import { compilePromptPlaybookBundle, compileToSkillMd } from '../../utils/agentSkillCompiler';
import { downloadTextFile } from '../../utils/aihotTools';
import { errorText } from '../../utils/errors';
import { extractPromptVariables } from '../../utils/promptTemplates';
import { PROMPT_STATUS_BADGES, USER_INPUT_CLASS } from './UserShared';

const PROMPT_CATEGORIES = ['Dev', 'Writing', 'Business', 'Academic', 'Thinking', 'Growth', 'Other'] as const;

const PROMPT_CATEGORY_LABELS: Record<string, string> = {
  Dev: 'Dev 开发',
  Writing: 'Writing 写作',
  Business: 'Business 商业',
  Academic: 'Academic 学术',
  Thinking: 'Thinking 思维',
  Growth: 'Growth 成长',
  Other: 'Other 其他',
};

/**
 * 0ms 本地关键词与分类快筛个人提示词（匹配标题、简介、正文与分类）。
 */
export function filterMyPrompts(
  items: ReadonlyArray<MyPrompt>,
  keyword: string,
  category: string = 'all',
): MyPrompt[] {
  const normalizedCat = (category || 'all').trim();
  const trimmed = (keyword || '').trim().toLowerCase();
  const tokens = trimmed ? trimmed.split(/\s+/).filter(Boolean) : [];

  return items.filter((item) => {
    if (normalizedCat && normalizedCat !== 'all' && item.category !== normalizedCat) {
      return false;
    }
    if (tokens.length === 0) return true;
    const haystack = [item.title || '', item.description || '', item.content || '', item.category || '']
      .join(' ')
      .toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}

/**
 * 安全写入剪贴板（优先 navigator.clipboard，回退至 textarea execCommand）。
 */
async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 降级到 textarea 复制方案
  }
  try {
    if (typeof document === 'undefined') return false;
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function buildDateStamp(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10).replace(/-/g, '');
}

const PromptsTab: React.FC<{ onAuthError: (e: any) => boolean }> = ({ onAuthError }) => {
  const { showToast } = useToast();
  const { confirm, confirmDialog } = useConfirm();
  const [prompts, setPrompts] = useState<MyPrompt[]>([]);
  const [loading, setLoading] = useState(true);
  const [actingId, setActingId] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [copiedSkillId, setCopiedSkillId] = useState<number | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const [editData, setEditData] = useState({
    title: '',
    description: '',
    content: '',
    category: 'Dev',
  });

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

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

  const availableCategories = useMemo(() => {
    const present = new Set<string>(PROMPT_CATEGORIES);
    for (const p of prompts) {
      if (p.category) present.add(p.category);
    }
    return Array.from(present);
  }, [prompts]);

  const filteredPrompts = useMemo(
    () => filterMyPrompts(prompts, searchQuery, categoryFilter),
    [prompts, searchQuery, categoryFilter],
  );

  const variableCountMap = useMemo(() => {
    const map = new Map<number, number>();
    for (const p of prompts) {
      map.set(p.id, extractPromptVariables(p.content).length);
    }
    return map;
  }, [prompts]);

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

  const handleCopySkillMd = async (p: MyPrompt) => {
    const compiled = compileToSkillMd({
      id: p.id,
      title: p.title,
      description: p.description,
      category: p.category,
      rawTemplate: p.content,
      source: 'DevLog 个人中心提示词库',
    });
    const ok = await copyTextToClipboard(compiled.content);
    if (!ok) {
      showToast('复制失败，请检查浏览器剪贴板权限', 'error');
      return;
    }
    setCopiedSkillId(p.id);
    if (copiedTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(copiedTimerRef.current);
    }
    if (typeof window !== 'undefined') {
      copiedTimerRef.current = window.setTimeout(() => setCopiedSkillId(null), 2000);
    }
    showToast(`已复制「${p.title}」的 SKILL.md 技能包`, 'success');
  };

  const handleExportPlaybook = (format: 'md' | 'json') => {
    if (filteredPrompts.length === 0) {
      showToast('当前筛选结果为空，暂无可导出的提示词', 'info');
      return;
    }
    const bundle = compilePromptPlaybookBundle(
      filteredPrompts.map((p) => ({
        id: p.id,
        title: p.title,
        description: p.description,
        category: p.category,
        content: p.content,
        source: 'DevLog 个人提示词库',
      })),
      {
        scopeLabel: categoryFilter === 'all' ? '我的提示词' : `我的提示词 · ${categoryFilter}`,
        searchTerm: searchQuery.trim() || undefined,
      },
    );
    const stamp = buildDateStamp();
    const filename =
      format === 'md' ? `devlog-my-prompts-playbook-${stamp}.md` : `devlog-my-prompts-playbook-${stamp}.json`;
    const content = format === 'md' ? bundle.markdown : bundle.json;
    const mimeType = format === 'md' ? 'text/markdown;charset=utf-8' : 'application/json;charset=utf-8';
    const ok = downloadTextFile(filename, content, mimeType);
    if (ok) {
      showToast(`已导出 ${filteredPrompts.length} 条提示词手册（.${format}）`, 'success');
    } else {
      showToast('导出失败，请稍后重试', 'error');
    }
  };

  const hasActiveFilter = Boolean(searchQuery.trim()) || categoryFilter !== 'all';

  return (
    <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            我提交的 Prompt
            <span className="ml-2 text-xs font-mono font-normal text-slate-400 tabular-nums">
              {hasActiveFilter ? `(${filteredPrompts.length} / ${prompts.length})` : `(${prompts.length})`}
            </span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            待审核或被驳回的提示词可随时修改重新提审，支持一键编译为 SKILL.md 技能包
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <button
            type="button"
            data-testid="prompts-export-md"
            onClick={() => handleExportPlaybook('md')}
            disabled={loading || filteredPrompts.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-400 dark:hover:border-sky-600 disabled:opacity-45 transition-colors"
            title="导出当前筛选范围为 Markdown 提示词手册"
          >
            <Download className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
            <FileText className="w-3.5 h-3.5" />
            <span>导出手册 .md</span>
          </button>
          <button
            type="button"
            data-testid="prompts-export-json"
            onClick={() => handleExportPlaybook('json')}
            disabled={loading || filteredPrompts.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-400 dark:hover:border-sky-600 disabled:opacity-45 transition-colors"
            title="导出当前筛选范围为 JSON 技能资产包"
          >
            <FileJson className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
            <span>导出手册 .json</span>
          </button>
          <Link
            to="/prompts"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-400 dark:hover:border-sky-600 transition-colors shrink-0 w-fit"
          >
            <Sparkles className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
            前往 Prompt 库
          </Link>
        </div>
      </div>

      {/* 0ms 关键词与分类即时快筛条 */}
      {!loading && prompts.length > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-wrap">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              data-testid="prompts-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="0ms 快筛标题、简介、正文或分类…"
              aria-label="筛选我的 Prompt"
              className="w-full rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 pl-8 pr-8 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="清空搜索"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <select
            data-testid="prompts-category-filter"
            aria-label="按分类筛选 Prompt"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 transition-colors"
          >
            <option value="all">全部分类</option>
            {availableCategories.map((cat) => (
              <option key={cat} value={cat}>
                {PROMPT_CATEGORY_LABELS[cat] || cat}
              </option>
            ))}
          </select>

          {hasActiveFilter && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setCategoryFilter('all');
              }}
              className="px-2.5 py-1.5 rounded-lg text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              重置筛选
            </button>
          )}
        </div>
      )}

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
      ) : filteredPrompts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 py-12 text-center space-y-2">
          <Search className="w-7 h-7 mx-auto text-slate-300 dark:text-slate-600" />
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
            未找到匹配的 Prompt
          </p>
          <p className="text-xs text-slate-400 dark:text-slate-500">
            尝试调整关键词或切换分类筛选条件
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredPrompts.map((p) => {
            const badge = PROMPT_STATUS_BADGES[p.status] || PROMPT_STATUS_BADGES.pending;
            const manageable = p.status === 'pending' || p.status === 'rejected';
            const varCount = variableCountMap.get(p.id) ?? 0;
            const isCopied = copiedSkillId === p.id;
            return (
              <div
                key={p.id}
                data-testid={`prompt-item-${p.id}`}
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
                      <span className="px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        {p.category}
                      </span>
                      <span
                        data-testid={`prompt-var-count-${p.id}`}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-mono tabular-nums ${
                          varCount > 0
                            ? 'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/25'
                            : 'bg-slate-100 text-slate-500 border-slate-200/80 dark:bg-slate-800/80 dark:text-slate-400 dark:border-slate-700'
                        }`}
                        title={
                          varCount > 0
                            ? `检测到 ${varCount} 个可填槽模板参数变量`
                            : '无模板占位变量，可直接复制使用'
                        }
                      >
                        <Braces className="w-3 h-3" />
                        {varCount > 0 ? `${varCount} 变量` : '即用'}
                      </span>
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

                  <div className="flex items-center gap-2 flex-wrap shrink-0">
                    <button
                      type="button"
                      data-testid={`prompt-copy-skill-${p.id}`}
                      onClick={() => void handleCopySkillMd(p)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                        isCopied
                          ? 'border-emerald-300 dark:border-emerald-600/60 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-sky-400 dark:hover:border-sky-600'
                      }`}
                      title="编译并复制为 Claude Code / Codex / Antigravity 标准 SKILL.md 技能包"
                    >
                      {isCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{isCopied ? '已复制' : '复制 SKILL.md'}</span>
                    </button>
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
                        {PROMPT_CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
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
