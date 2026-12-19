/**
 * Prompt 管理页面（Linear/Vercel 极简工程风）
 * - 顶部 4 张真实全库 KPI 卡 + 4 状态页签（全部 / 已通过 / 待审核 / 已驳回）
 * - 搜索、7 大分类胶囊筛选、服务端排序、卡片/列表双视图
 * - 多选批量通过/驳回/删除 + 右侧 AdminSlideOver 编辑器与 Markdown 实时预览 + 一键复制
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import MDEditor from '@uiw/react-md-editor';
import {
  Braces,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Eye,
  Heart,
  LayoutGrid,
  List,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  approvePrompt,
  batchPrompts,
  createPrompt,
  deletePrompt,
  getAdminPrompts,
  getPromptAdminStats,
  Prompt,
  PromptAdminSort,
  PromptAdminSourceFilter,
  PromptAdminStats,
  PromptAdminStatusFilter,
  PromptBatchAction,
  PromptCategory,
  rejectPrompt,
  updatePrompt,
} from '../api/prompts';
import { notifyAdminPendingUpdated } from '../api/adminOps';
import { Button } from '../components/Shared';
import {
  AdminBadge,
  AdminBadgeTone,
  AdminBatchBar,
  AdminCard,
  AdminEmptyState,
  AdminPageHeader,
  AdminPagination,
  AdminSlideOver,
  AdminStatCard,
  AdminTabs,
  AdminToolbar,
} from '../components/admin/AdminPrimitives';
import { errorText } from '../utils/errors';
import { sanitizeCsvCell } from '../utils/aihotTools';
import { extractPromptVariables } from '../utils/promptTemplates';
import { useConfirm } from '../components/ConfirmDialog';
import { useToast } from '../components/Toast';
import { useTheme } from '../contexts/ThemeContext';
import { TH, TD } from '../constants';

const PAGE_SIZE = 18;
const CATEGORIES: PromptCategory[] = [
  'Dev',
  'Writing',
  'Business',
  'Academic',
  'Thinking',
  'Growth',
  'Other',
];

const CATEGORY_TONES: Record<PromptCategory, AdminBadgeTone> = {
  Dev: 'sky',
  Writing: 'indigo',
  Business: 'emerald',
  Academic: 'amber',
  Thinking: 'sky',
  Growth: 'rose',
  Other: 'slate',
};

const STATUS_META: Record<Prompt['status'], { label: string; tone: AdminBadgeTone }> = {
  approved: { label: '已通过', tone: 'emerald' },
  pending: { label: '待审核', tone: 'amber' },
  rejected: { label: '已驳回', tone: 'rose' },
};

const SOURCE_META: Record<string, { label: string; tone: AdminBadgeTone }> = {
  coze: { label: 'Coze 同步', tone: 'indigo' },
  admin: { label: '管理员', tone: 'sky' },
  user: { label: '社区投稿', tone: 'amber' },
  import: { label: '批量导入', tone: 'slate' },
};

const FIELD_CLS =
  'w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200/90 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-100 text-sm focus:outline-none focus:border-sky-500 dark:focus:border-sky-400 focus:ring-2 focus:ring-sky-500/20 transition-colors placeholder-slate-400 dark:placeholder-slate-500';

interface PromptFormData {
  title: string;
  description: string;
  content: string;
  category: PromptCategory;
  use_count: number;
  like_count: number;
}

const emptyForm: PromptFormData = {
  title: '',
  description: '',
  content: '',
  category: 'Dev',
  use_count: 0,
  like_count: 0,
};

function resolveSourceBadge(prompt: Prompt) {
  const key = (prompt.source || '').toLowerCase();
  if (key && SOURCE_META[key]) return SOURCE_META[key];
  if (prompt.submitted_by && prompt.submitted_by.toLowerCase().includes('coze')) {
    return SOURCE_META.coze;
  }
  if (prompt.submitted_by) return { label: `投稿 · ${prompt.submitted_by}`, tone: 'amber' as const };
  if (prompt.author?.display_name || prompt.author?.username) {
    return {
      label: prompt.author.display_name || prompt.author.username,
      tone: 'slate' as const,
    };
  }
  return SOURCE_META.admin;
}

export type PromptTemplateKindFilter = 'all' | 'parameterized' | 'static';

export interface PromptVariableSummary {
  count: number;
  variables: string[];
  kind: 'parameterized' | 'static';
}

export function inspectPromptTemplateVariables(
  content?: string | null,
): PromptVariableSummary {
  const extracted = extractPromptVariables(content || '');
  const variables = extracted.map((v) => v.key);
  return {
    count: variables.length,
    variables,
    kind: variables.length > 0 ? 'parameterized' : 'static',
  };
}

export function filterPromptsClientSide(
  items: ReadonlyArray<Prompt>,
  opts: {
    keyword?: string;
    category?: string;
    templateKind?: PromptTemplateKindFilter;
  },
): Prompt[] {
  const kw = (opts.keyword || '').trim().toLowerCase();
  const cat = opts.category || 'all';
  const kind = opts.templateKind || 'all';

  return items.filter((item) => {
    if (cat !== 'all' && item.category !== cat) return false;
    const summary = inspectPromptTemplateVariables(item.content);
    if (kind === 'parameterized' && summary.count === 0) return false;
    if (kind === 'static' && summary.count > 0) return false;
    if (kw) {
      const haystack = `${item.title}\n${item.description || ''}\n${item.content}\n${summary.variables.join(' ')}`.toLowerCase();
      if (!haystack.includes(kw)) return false;
    }
    return true;
  });
}

export function buildPromptsCsv(rows: ReadonlyArray<Prompt>): string {
  const headers = [
    'ID',
    '标题',
    '分类',
    '状态',
    '来源',
    '模板类型',
    '变量数',
    '变量列表',
    '使用次数',
    '点赞数',
    '简短描述',
    'Prompt正文',
    '创建时间',
  ];
  const lines = [headers.map(sanitizeCsvCell).join(',')];
  for (const prompt of rows) {
    const varSummary = inspectPromptTemplateVariables(prompt.content);
    const srcBadge = resolveSourceBadge(prompt);
    const cells = [
      prompt.id,
      prompt.title,
      prompt.category,
      STATUS_META[prompt.status]?.label || prompt.status,
      srcBadge.label,
      varSummary.kind === 'parameterized' ? '参数化模板' : '静态指令',
      varSummary.count,
      varSummary.variables.join(' | '),
      prompt.use_count ?? prompt.usage_count ?? 0,
      prompt.like_count ?? 0,
      prompt.description || '',
      prompt.content,
      prompt.created_at || '',
    ];
    lines.push(cells.map(sanitizeCsvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function buildPromptsJson(
  rows: ReadonlyArray<Prompt>,
  meta?: { exportedAt?: string },
): string {
  let parameterizedCount = 0;
  let staticCount = 0;
  const serialized = rows.map((prompt) => {
    const varSummary = inspectPromptTemplateVariables(prompt.content);
    if (varSummary.kind === 'parameterized') parameterizedCount += 1;
    else staticCount += 1;
    return {
      id: prompt.id,
      title: prompt.title,
      description: prompt.description || '',
      category: prompt.category,
      status: prompt.status,
      source: prompt.source || resolveSourceBadge(prompt).label,
      template_kind: varSummary.kind,
      variable_count: varSummary.count,
      variables: varSummary.variables,
      use_count: prompt.use_count ?? prompt.usage_count ?? 0,
      like_count: prompt.like_count ?? 0,
      content: prompt.content,
      created_at: prompt.created_at,
      updated_at: prompt.updated_at,
    };
  });
  return JSON.stringify(
    {
      exported_at: meta?.exportedAt || new Date().toISOString(),
      total: rows.length,
      summary: {
        parameterized_count: parameterizedCount,
        static_count: staticCount,
      },
      items: serialized,
    },
    null,
    2,
  );
}

function triggerPromptDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const PromptManager: React.FC = () => {
  const { confirm, confirmDialog } = useConfirm();
  const { showToast } = useToast();
  const { theme } = useTheme();

  useEffect(() => {
    const prevTitle = document.title;
    document.title = '提示词管理 · DevLog 后台';
    return () => {
      document.title = prevTitle;
    };
  }, []);

  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [stats, setStats] = useState<PromptAdminStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [total, setTotal] = useState(0);

  // Filters
  const [statusTab, setStatusTab] = useState<PromptAdminStatusFilter>('all');
  const [sourceFilter, setSourceFilter] = useState<PromptAdminSourceFilter>('all');
  const [category, setCategory] = useState<string>('all');
  const [templateKind, setTemplateKind] = useState<PromptTemplateKindFilter>('all');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<PromptAdminSort>('latest');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [page, setPage] = useState(1);

  // Multi-select
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [batchLoading, setBatchLoading] = useState(false);

  // SlideOver editor / preview
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingPrompt, setEditingPrompt] = useState<Prompt | null>(null);
  const [drawerTab, setDrawerTab] = useState<'edit' | 'preview'>('edit');
  const [formData, setFormData] = useState<PromptFormData>(emptyForm);
  const [saving, setSaving] = useState(false);

  const [copiedId, setCopiedId] = useState<number | null>(null);

  const loadStats = useCallback(async () => {
    try {
      const res = await getPromptAdminStats();
      setStats(res);
    } catch (err) {
      console.error('获取 Prompt 统计失败:', err);
    }
  }, []);

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getAdminPrompts({
        status: statusTab,
        source: sourceFilter === 'all' ? undefined : sourceFilter,
        category: category === 'all' ? undefined : category,
        search: search || undefined,
        sort,
        page,
        page_size: PAGE_SIZE,
      });
      setPrompts(res.data || []);
      setTotal(res.total || 0);
    } catch (error) {
      console.error('获取 Prompt 列表失败:', error);
      showToast(errorText(error, '获取 Prompt 列表失败'), 'error');
      setPrompts([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [statusTab, sourceFilter, category, search, sort, page, showToast]);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadList(), loadStats()]);
    notifyAdminPendingUpdated();
  }, [loadList, loadStats]);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  useEffect(() => {
    void loadList();
    setSelectedIds([]);
  }, [loadList]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setSearch(searchInput.trim());
  };

  const resetFilters = () => {
    setSearchInput('');
    setSearch('');
    setCategory('all');
    setTemplateKind('all');
    setStatusTab('all');
    setSourceFilter('all');
    setSort('latest');
    setPage(1);
  };

  const handleCopyPrompt = async (prompt: Pick<Prompt, 'id' | 'content'>) => {
    try {
      await navigator.clipboard.writeText(prompt.content);
      setCopiedId(prompt.id);
      showToast('已复制 Prompt 内容到剪贴板', 'success');
      window.setTimeout(() => setCopiedId((cur) => (cur === prompt.id ? null : cur)), 1800);
    } catch {
      showToast('复制失败，请手动选中复制', 'error');
    }
  };

  const handleApprove = async (id: number) => {
    try {
      await approvePrompt(id);
      showToast('已审核通过', 'success');
      if (editingPrompt?.id === id) {
        setEditingPrompt((prev) => (prev ? { ...prev, status: 'approved' } : prev));
      }
      await refreshAll();
    } catch (error) {
      showToast(errorText(error, '审核 Prompt 失败'), 'error');
    }
  };

  const handleReject = async (id: number) => {
    try {
      await rejectPrompt(id);
      showToast('已驳回该 Prompt', 'success');
      if (editingPrompt?.id === id) {
        setEditingPrompt((prev) => (prev ? { ...prev, status: 'rejected' } : prev));
      }
      await refreshAll();
    } catch (error) {
      showToast(errorText(error, '驳回 Prompt 失败'), 'error');
    }
  };

  const handleDelete = async (id: number, title: string) => {
    const ok = await confirm({
      title: '删除 Prompt',
      message: `确定要永久删除 Prompt「${title}」吗？删除后不可恢复。`,
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await deletePrompt(id);
      if (editingPrompt?.id === id) closeDrawer();
      setSelectedIds((prev) => prev.filter((itemId) => itemId !== id));
      showToast('Prompt 已删除', 'success');
      await refreshAll();
    } catch (error) {
      showToast(errorText(error, '删除 Prompt 失败'), 'error');
    }
  };

  const handleBatchAction = async (action: PromptBatchAction) => {
    if (selectedIds.length === 0) return;
    const labels: Record<PromptBatchAction, { title: string; verb: string; danger: boolean }> = {
      approve: { title: '批量通过 Prompt', verb: '通过', danger: false },
      reject: { title: '批量驳回 Prompt', verb: '驳回', danger: false },
      delete: { title: '批量删除 Prompt', verb: '永久删除', danger: true },
    };
    const meta = labels[action];
    const ok = await confirm({
      title: meta.title,
      message: `确认要${meta.verb}已选中的 ${selectedIds.length} 条 Prompt 吗？`,
      confirmText: `确认${meta.verb}`,
      danger: meta.danger,
    });
    if (!ok) return;

    setBatchLoading(true);
    try {
      const res = await batchPrompts(selectedIds, action);
      showToast(res.message || `已${meta.verb} ${res.affected} 条 Prompt`, 'success');
      setSelectedIds([]);
      await refreshAll();
    } catch (error) {
      showToast(errorText(error, `批量${meta.verb}失败`), 'error');
    } finally {
      setBatchLoading(false);
    }
  };

  const openCreateDrawer = () => {
    setEditingPrompt(null);
    setFormData(emptyForm);
    setDrawerTab('edit');
    setDrawerOpen(true);
  };

  const openEditDrawer = (prompt: Prompt, initialTab: 'edit' | 'preview' = 'edit') => {
    setEditingPrompt(prompt);
    setFormData({
      title: prompt.title,
      description: prompt.description || '',
      content: prompt.content,
      category: prompt.category,
      use_count: prompt.use_count ?? prompt.usage_count ?? 0,
      like_count: prompt.like_count ?? 0,
    });
    setDrawerTab(initialTab);
    setDrawerOpen(true);
  };

  const closeDrawer = () => {
    setDrawerOpen(false);
    setEditingPrompt(null);
    setFormData(emptyForm);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title.trim() || !formData.content.trim()) {
      showToast('请填写标题和 Prompt 内容', 'error');
      return;
    }

    setSaving(true);
    try {
      if (editingPrompt) {
        await updatePrompt(editingPrompt.id, {
          title: formData.title.trim(),
          description: formData.description.trim() || undefined,
          content: formData.content,
          category: formData.category,
          use_count: formData.use_count,
          like_count: formData.like_count,
        });
        showToast('Prompt 已更新', 'success');
      } else {
        await createPrompt({
          title: formData.title.trim(),
          description: formData.description.trim() || undefined,
          content: formData.content,
          category: formData.category,
        });
        showToast('Prompt 已创建并发布', 'success');
      }
      closeDrawer();
      await refreshAll();
    } catch (error) {
      showToast(errorText(error, '保存失败'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const categoryCountMap = useMemo(() => {
    const map = new Map<string, number>();
    (stats?.categories || []).forEach((c) => map.set(c.name, c.count));
    return map;
  }, [stats]);

  const variableSummaryMap = useMemo(() => {
    const map = new Map<number, PromptVariableSummary>();
    for (const p of prompts) {
      map.set(p.id, inspectPromptTemplateVariables(p.content));
    }
    return map;
  }, [prompts]);

  const templateKindCounts = useMemo(() => {
    let parameterized = 0;
    let staticOnly = 0;
    for (const p of prompts) {
      const info = variableSummaryMap.get(p.id);
      if (info && info.count > 0) parameterized += 1;
      else staticOnly += 1;
    }
    return { total: prompts.length, parameterized, staticOnly };
  }, [prompts, variableSummaryMap]);

  const displayedPrompts = useMemo(
    () =>
      filterPromptsClientSide(prompts, {
        keyword: searchInput,
        templateKind,
      }),
    [prompts, searchInput, templateKind],
  );

  const editorVariableSummary = useMemo(
    () => inspectPromptTemplateVariables(formData.content),
    [formData.content],
  );

  const handleExportPrompts = useCallback(
    (format: 'json' | 'csv') => {
      if (displayedPrompts.length === 0) {
        showToast('当前视图为空，暂无可导出的提示词', 'error');
        return;
      }
      const dateTag = new Date().toISOString().slice(0, 10);
      if (format === 'json') {
        const json = buildPromptsJson(displayedPrompts);
        triggerPromptDownload(
          json,
          `devlog-prompts-backup-${dateTag}.json`,
          'application/json;charset=utf-8',
        );
      } else {
        const csv = buildPromptsCsv(displayedPrompts);
        triggerPromptDownload(
          csv,
          `devlog-prompts-backup-${dateTag}.csv`,
          'text/csv;charset=utf-8',
        );
      }
      showToast(
        `已导出 ${displayedPrompts.length} 条提示词资产备份 (.${format})`,
        'success',
      );
    },
    [displayedPrompts, showToast],
  );

  const allSelected =
    displayedPrompts.length > 0 && displayedPrompts.every((p) => selectedIds.includes(p.id));

  const toggleAll = () => {
    if (allSelected) {
      setSelectedIds((prev) =>
        prev.filter((id) => !displayedPrompts.some((p) => p.id === id)),
      );
    } else {
      setSelectedIds((prev) =>
        Array.from(new Set([...prev, ...displayedPrompts.map((p) => p.id)])),
      );
    }
  };

  const toggleOne = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const statusTabs = useMemo(
    () => [
      { id: 'all', label: '全部', count: stats?.total },
      { id: 'approved', label: '已通过', count: stats?.approved },
      { id: 'pending', label: '待审核', count: stats?.pending },
      { id: 'rejected', label: '已驳回', count: stats?.rejected },
    ],
    [stats],
  );

  const hasFilters = Boolean(
    search ||
      searchInput.trim() ||
      category !== 'all' ||
      templateKind !== 'all' ||
      statusTab !== 'all' ||
      sourceFilter !== 'all',
  );

  return (
    <div className="space-y-5 pb-16">
      <AdminPageHeader
        eyebrow="CONTENT / PROMPTS"
        title="Prompt 提示词库"
        badge={
          stats ? (
            <AdminBadge tone="sky" size="xs">
              共 {stats.total} 条
            </AdminBadge>
          ) : undefined
        }
        subtitle="实时无缓存管理社区投稿与 Coze 同步提示词，支持批量审核与侧滑 Markdown 实时预览。"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={displayedPrompts.length === 0}
              onClick={() => handleExportPrompts('json')}
              title="导出提示词资产库 (.json)"
              data-testid="prompt-export-json-btn"
            >
              <Download className="w-3.5 h-3.5" />
              导出 JSON
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={displayedPrompts.length === 0}
              onClick={() => handleExportPrompts('csv')}
              title="导出提示词资产库 (.csv)"
              data-testid="prompt-export-csv-btn"
            >
              <Download className="w-3.5 h-3.5" />
              导出 CSV
            </Button>
            <Button size="sm" onClick={openCreateDrawer}>
              <Plus className="w-3.5 h-3.5" />
              新建 Prompt
            </Button>
          </div>
        }
      />

      {/* Top 4 KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <AdminStatCard
          label="提示词总计"
          value={stats ? stats.total.toLocaleString() : '—'}
          subtext={stats ? `覆盖 ${stats.categories.length} 个分类` : '加载中…'}
          icon={<Sparkles className="w-4 h-4" />}
          tone="default"
          active={statusTab === 'all' && sourceFilter === 'all'}
          onClick={() => {
            setStatusTab('all');
            setSourceFilter('all');
            setPage(1);
          }}
        />
        <AdminStatCard
          label="已通过发布"
          value={stats ? stats.approved.toLocaleString() : '—'}
          subtext={
            stats && stats.total > 0
              ? `通过率 ${Math.round((stats.approved / stats.total) * 100)}%`
              : '前台展示中'
          }
          icon={<CheckCircle2 className="w-4 h-4" />}
          tone="emerald"
          active={statusTab === 'approved' && sourceFilter === 'all'}
          onClick={() => {
            setSourceFilter('all');
            setStatusTab((prev) => (prev === 'approved' ? 'all' : 'approved'));
            setPage(1);
          }}
        />
        <AdminStatCard
          label="待审核队列"
          value={stats ? stats.pending.toLocaleString() : '—'}
          subtext={stats ? `已驳回 ${stats.rejected} 条` : '社区投稿'}
          icon={<Clock className="w-4 h-4" />}
          tone="amber"
          active={statusTab === 'pending' && sourceFilter === 'all'}
          onClick={() => {
            setSourceFilter('all');
            setStatusTab((prev) => (prev === 'pending' ? 'all' : 'pending'));
            setPage(1);
          }}
        />
        <AdminStatCard
          label="Coze 同步 & 调用"
          value={stats ? stats.coze_synced.toLocaleString() : '—'}
          subtext={
            stats
              ? `点击筛选 Coze · 累计用 ${stats.total_usage.toLocaleString()} · 赞 ${stats.total_likes.toLocaleString()}`
              : '自动同步'
          }
          icon={<Zap className="w-4 h-4" />}
          tone="indigo"
          active={sourceFilter === 'coze'}
          onClick={() => {
            const nextSource: PromptAdminSourceFilter = sourceFilter === 'coze' ? 'all' : 'coze';
            setSourceFilter(nextSource);
            if (nextSource === 'coze') setStatusTab('all');
            setPage(1);
          }}
        />
      </div>

      {/* Toolbar */}
      <AdminToolbar
        search={
          <form onSubmit={handleSearch} className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="搜索标题、描述或正文…"
              className="w-full h-9 pl-9 pr-8 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setSearch('');
                  setPage(1);
                }}
                aria-label="清空搜索"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </form>
        }
        filters={
          <>
            <div className="max-w-full overflow-x-auto">
              <AdminTabs
                items={statusTabs}
                activeId={statusTab}
                onChange={(id) => {
                  setStatusTab(id as PromptAdminStatusFilter);
                  setPage(1);
                }}
              />
            </div>
            <select
              aria-label="来源筛选"
              value={sourceFilter}
              onChange={(e) => {
                setSourceFilter(e.target.value as PromptAdminSourceFilter);
                setPage(1);
              }}
              className="w-full sm:w-auto h-9 px-2.5 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs sm:text-sm text-slate-700 dark:text-slate-200 focus:outline-none focus:border-sky-500"
            >
              <option value="all">全部来源</option>
              <option value="coze">Coze 同步{stats ? ` (${stats.coze_synced})` : ''}</option>
              <option value="admin">管理员</option>
              <option value="user">社区投稿</option>
              <option value="import">批量导入</option>
            </select>
            <select
              aria-label="排序方式"
              value={sort}
              onChange={(e) => {
                setSort(e.target.value as PromptAdminSort);
                setPage(1);
              }}
              className="w-full sm:w-auto h-9 px-2.5 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs sm:text-sm text-slate-700 dark:text-slate-200 focus:outline-none focus:border-sky-500"
            >
              <option value="latest">最新创建</option>
              <option value="popular">最多使用</option>
              <option value="likes">最多点赞</option>
            </select>
          </>
        }
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            {hasFilters && (
              <Button size="sm" variant="ghost" onClick={resetFilters}>
                <RotateCcw className="w-3.5 h-3.5" />
                重置
              </Button>
            )}
            <div className="inline-flex rounded-lg border border-slate-200/90 dark:border-slate-800 p-0.5 bg-slate-50 dark:bg-slate-950">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                title="卡片网格视图"
                aria-label="卡片网格视图"
                className={`p-1.5 rounded-md transition-colors ${
                  viewMode === 'grid'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                title="紧凑列表视图"
                aria-label="紧凑列表视图"
                className={`p-1.5 rounded-md transition-colors ${
                  viewMode === 'list'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                }`}
              >
                <List className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        }
      >
        {/* 7 category filter pills */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setCategory('all');
                setPage(1);
              }}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors border ${
                category === 'all'
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100'
                  : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              全部分类
            </button>
            {CATEGORIES.map((cat) => {
              const cnt = categoryCountMap.get(cat);
              const active = category === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    setCategory(active ? 'all' : cat);
                    setPage(1);
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors border ${
                    active
                      ? 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-300 dark:border-sky-500/40'
                      : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <span>{cat}</span>
                  {typeof cnt === 'number' && cnt > 0 && (
                    <span className="text-[11px] opacity-70 tabular-nums">{cnt}</span>
                  )}
                </button>
              );
            })}
          </div>

          {displayedPrompts.length > 0 && (
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={toggleAll}
                className="h-3.5 w-3.5 rounded border-slate-300 dark:border-slate-700 text-sky-600 focus:ring-sky-500/30"
              />
              全选本页
            </label>
          )}
        </div>

        {/* Template Kind Quick-Filter (Parameterized vs Static) */}
        <div
          data-testid="prompt-template-filter-bar"
          className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: '全部结构', count: templateKindCounts.total },
                { id: 'parameterized', label: '🧩 参数化模板', count: templateKindCounts.parameterized },
                { id: 'static', label: '📄 静态指令', count: templateKindCounts.staticOnly },
              ] as const
            ).map((opt) => {
              const active = templateKind === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`prompt-kind-${opt.id}`}
                  aria-pressed={active}
                  onClick={() => setTemplateKind(active && opt.id !== 'all' ? 'all' : opt.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                    active
                      ? 'bg-slate-900 dark:bg-sky-500/20 text-white dark:text-sky-200 border-slate-900 dark:border-sky-400/50'
                      : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200/85 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <span>{opt.label}</span>
                  <span className={`text-[11px] tabular-nums ${active ? 'opacity-85' : 'text-slate-400 dark:text-slate-500'}`}>
                    {opt.count}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            当前视图 <strong className="font-semibold text-slate-800 dark:text-slate-200">{displayedPrompts.length}</strong> 条 · 参数化占比{' '}
            <strong className="font-semibold text-indigo-600 dark:text-indigo-400">
              {templateKindCounts.total > 0
                ? `${Math.round((templateKindCounts.parameterized / templateKindCounts.total) * 100)}%`
                : '0%'}
            </strong>
          </div>
        </div>
      </AdminToolbar>

      {/* Content: Grid or List */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="h-52 rounded-xl skeleton" />
          ))}
        </div>
      ) : displayedPrompts.length === 0 ? (
        <AdminCard>
          <AdminEmptyState
            icon={<Sparkles className="w-5 h-5" />}
            title={statusTab === 'pending' ? '没有待审核的 Prompt' : '暂无匹配的 Prompt'}
            description="可以调整状态、分类、模板结构或关键词筛选，或点击右上角新建一条高质量提示词。"
            action={
              hasFilters ? (
                <Button size="sm" variant="outline" onClick={resetFilters}>
                  清空筛选条件
                </Button>
              ) : (
                <Button size="sm" onClick={openCreateDrawer}>
                  <Plus className="w-3.5 h-3.5" />
                  新建 Prompt
                </Button>
              )
            }
          />
        </AdminCard>
      ) : viewMode === 'grid' ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {displayedPrompts.map((prompt) => {
              const statusMeta = STATUS_META[prompt.status] || STATUS_META.pending;
              const srcBadge = resolveSourceBadge(prompt);
              const selected = selectedIds.includes(prompt.id);
              const usageCount = prompt.use_count ?? prompt.usage_count ?? 0;
              const varInfo =
                variableSummaryMap.get(prompt.id) ||
                inspectPromptTemplateVariables(prompt.content);

              return (
                <div
                  key={prompt.id}
                  className={`cv-auto group min-w-0 flex flex-col rounded-xl border bg-white dark:bg-slate-900/90 p-4 transition-all ${
                    selected
                      ? 'border-sky-500/80 ring-1 ring-sky-500/20'
                      : 'border-slate-200/85 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={() => toggleOne(prompt.id)}
                        aria-label={`选择 Prompt ${prompt.title}`}
                        className="mt-1 h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-sky-600 focus:ring-sky-500/30 shrink-0"
                      />
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => openEditDrawer(prompt, 'preview')}
                          className="text-left text-sm font-semibold text-slate-900 dark:text-slate-100 hover:text-sky-600 dark:hover:text-sky-400 line-clamp-1 transition-colors"
                        >
                          {prompt.title}
                        </button>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1">
                          <AdminBadge tone={CATEGORY_TONES[prompt.category] || 'slate'} size="xs">
                            {prompt.category}
                          </AdminBadge>
                          <AdminBadge tone={statusMeta.tone} dot size="xs">
                            {statusMeta.label}
                          </AdminBadge>
                          <AdminBadge tone={srcBadge.tone} size="xs">
                            {srcBadge.label}
                          </AdminBadge>
                          <span
                            data-testid={`prompt-var-badge-${prompt.id}`}
                            title={
                              varInfo.count > 0
                                ? `参数化模板变量: ${varInfo.variables.join(', ')}`
                                : '无变量占位符（静态指令）'
                            }
                          >
                            <AdminBadge
                              tone={varInfo.count > 0 ? 'indigo' : 'slate'}
                              size="xs"
                            >
                              {varInfo.count > 0 ? (
                                <>
                                  <Braces className="w-2.5 h-2.5" />
                                  {varInfo.count} 变量
                                </>
                              ) : (
                                '静态指令'
                              )}
                            </AdminBadge>
                          </span>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleCopyPrompt(prompt)}
                      title="一键复制 Prompt"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
                    >
                      {copiedId === prompt.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>

                  {prompt.description && (
                    <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 mb-2.5 leading-relaxed">
                      {prompt.description}
                    </p>
                  )}

                  <div
                    onClick={() => openEditDrawer(prompt, 'preview')}
                    className="flex-1 rounded-lg bg-slate-50/90 dark:bg-slate-950/70 border border-slate-200/70 dark:border-slate-800/90 p-3 font-mono text-xs text-slate-600 dark:text-slate-300 line-clamp-4 whitespace-pre-wrap break-words cursor-pointer hover:border-sky-300 dark:hover:border-sky-500/40 transition-colors"
                  >
                    {prompt.content}
                  </div>

                  <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-3 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                      <span title="使用次数">用 {usageCount}</span>
                      <span className="inline-flex items-center gap-0.5" title="点赞数">
                        <Heart className="w-3 h-3" />
                        {prompt.like_count || 0}
                      </span>
                      <span>{new Date(prompt.created_at).toLocaleDateString('zh-CN')}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1">
                      {prompt.status !== 'approved' && (
                        <button
                          type="button"
                          onClick={() => handleApprove(prompt.id)}
                          title="通过审核"
                          className="p-1.5 rounded-lg text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 transition-colors"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {prompt.status === 'pending' && (
                        <button
                          type="button"
                          onClick={() => handleReject(prompt.id)}
                          title="驳回"
                          className="p-1.5 rounded-lg text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-500/10 transition-colors"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openEditDrawer(prompt, 'edit')}
                        title="编辑与预览"
                        className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-500/10 transition-colors"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(prompt.id, prompt.title)}
                        title="删除"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <AdminCard padding="none" className="overflow-hidden">
            <AdminPagination
              page={page}
              pageSize={PAGE_SIZE}
              total={total}
              onPageChange={setPage}
              className="border-t-0"
            />
          </AdminCard>
        </div>
      ) : (
        <AdminCard padding="none" className="overflow-hidden">
          <div className="md:hidden px-3.5 py-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 text-[11px] text-slate-400 dark:text-slate-500 flex items-center justify-between">
            <span>Prompt 列表</span>
            <span>左右滑动查看完整列 →</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-left border-collapse">
              <thead className="bg-slate-50/90 dark:bg-slate-900/80 border-b border-slate-200/85 dark:border-slate-800">
                <tr>
                  <th className={`${TH} w-11`}>
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={toggleAll}
                      aria-label="全选"
                      className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-sky-600"
                    />
                  </th>
                  <th className={`${TH} w-[36%]`}>标题 / 描述</th>
                  <th className={`${TH} w-[14%]`}>分类 / 来源</th>
                  <th className={`${TH} w-[10%]`}>状态</th>
                  <th className={`${TH} w-[14%]`}>使用 / 点赞</th>
                  <th className={`${TH} w-[12%]`}>创建时间</th>
                  <th className={`${TH} w-[14%] text-right`}>操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {displayedPrompts.map((prompt) => {
                  const statusMeta = STATUS_META[prompt.status] || STATUS_META.pending;
                  const srcBadge = resolveSourceBadge(prompt);
                  const selected = selectedIds.includes(prompt.id);
                  const usageCount = prompt.use_count ?? prompt.usage_count ?? 0;
                  const varInfo =
                    variableSummaryMap.get(prompt.id) ||
                    inspectPromptTemplateVariables(prompt.content);

                  return (
                    <tr
                      key={prompt.id}
                      className={`transition-colors ${
                        selected
                          ? 'bg-sky-50/50 dark:bg-sky-500/10'
                          : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className={TD}>
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={() => toggleOne(prompt.id)}
                          aria-label={`选择 ${prompt.title}`}
                          className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-sky-600"
                        />
                      </td>
                      <td className={TD}>
                        <button
                          type="button"
                          onClick={() => openEditDrawer(prompt, 'preview')}
                          className="text-left font-medium text-sm text-slate-900 dark:text-slate-100 hover:text-sky-600 dark:hover:text-sky-400 line-clamp-1"
                        >
                          {prompt.title}
                        </button>
                        <div className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">
                          {prompt.description || prompt.content}
                        </div>
                      </td>
                      <td className={TD}>
                        <div className="flex flex-wrap gap-1">
                          <AdminBadge tone={CATEGORY_TONES[prompt.category] || 'slate'} size="xs">
                            {prompt.category}
                          </AdminBadge>
                          <AdminBadge tone={srcBadge.tone} size="xs">
                            {srcBadge.label}
                          </AdminBadge>
                          <span
                            data-testid={`prompt-var-badge-${prompt.id}`}
                            title={
                              varInfo.count > 0
                                ? `参数化模板变量: ${varInfo.variables.join(', ')}`
                                : '无变量占位符（静态指令）'
                            }
                          >
                            <AdminBadge
                              tone={varInfo.count > 0 ? 'indigo' : 'slate'}
                              size="xs"
                            >
                              {varInfo.count > 0 ? (
                                <>
                                  <Braces className="w-2.5 h-2.5" />
                                  {varInfo.count} 变量
                                </>
                              ) : (
                                '静态指令'
                              )}
                            </AdminBadge>
                          </span>
                        </div>
                      </td>
                      <td className={`${TD} whitespace-nowrap`}>
                        <AdminBadge tone={statusMeta.tone} dot size="xs">
                          {statusMeta.label}
                        </AdminBadge>
                      </td>
                      <td className={`${TD} text-xs text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap`}>
                        用 {usageCount} · 赞 {prompt.like_count || 0}
                      </td>
                      <td className={`${TD} text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap`}>
                        {new Date(prompt.created_at).toLocaleDateString('zh-CN')}
                      </td>
                      <td className={`${TD} text-right whitespace-nowrap`}>
                        <div className="inline-flex flex-wrap items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => handleCopyPrompt(prompt)}
                            title="一键复制"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            {copiedId === prompt.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-500" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                          {prompt.status !== 'approved' && (
                            <button
                              type="button"
                              onClick={() => handleApprove(prompt.id)}
                              title="通过"
                              className="p-1.5 rounded-lg text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {prompt.status === 'pending' && (
                            <button
                              type="button"
                              onClick={() => handleReject(prompt.id)}
                              title="驳回"
                              className="p-1.5 rounded-lg text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-500/10"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditDrawer(prompt, 'edit')}
                            title="编辑"
                            className="p-1.5 rounded-lg text-slate-500 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-500/10"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(prompt.id, prompt.title)}
                            title="删除"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <AdminPagination
            page={page}
            pageSize={PAGE_SIZE}
            total={total}
            onPageChange={setPage}
          />
        </AdminCard>
      )}

      {/* Floating Multi-select Batch Bar */}
      <AdminBatchBar
        selectedCount={selectedIds.length}
        onClear={() => setSelectedIds([])}
        label="条 Prompt 已选"
      >
        <button
          type="button"
          disabled={batchLoading}
          onClick={() => handleBatchAction('approve')}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-xs font-medium transition-colors disabled:opacity-50"
        >
          <CheckCircle2 className="w-3.5 h-3.5" />
          批量通过
        </button>
        <button
          type="button"
          disabled={batchLoading}
          onClick={() => handleBatchAction('reject')}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 text-xs font-medium transition-colors disabled:opacity-50"
        >
          <XCircle className="w-3.5 h-3.5" />
          批量驳回
        </button>
        <button
          type="button"
          disabled={batchLoading}
          onClick={() => handleBatchAction('delete')}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 text-xs font-medium transition-colors disabled:opacity-50"
        >
          <Trash2 className="w-3.5 h-3.5" />
          批量删除
        </button>
      </AdminBatchBar>

      {/* Right-hand SlideOver Editor & Live Markdown Preview */}
      <AdminSlideOver
        open={drawerOpen}
        onClose={closeDrawer}
        size="xl"
        title={editingPrompt ? '编辑 Prompt' : '新建 Prompt'}
        subtitle={
          editingPrompt
            ? `#${editingPrompt.id} · 创建于 ${new Date(editingPrompt.created_at).toLocaleString('zh-CN')}`
            : '新建后将直接审核通过并在前台 Prompt 库展示'
        }
        badge={
          editingPrompt ? (
            <div className="flex items-center gap-1.5">
              <AdminBadge
                tone={(STATUS_META[editingPrompt.status] || STATUS_META.pending).tone}
                dot
                size="xs"
              >
                {(STATUS_META[editingPrompt.status] || STATUS_META.pending).label}
              </AdminBadge>
              <AdminBadge tone={resolveSourceBadge(editingPrompt).tone} size="xs">
                {resolveSourceBadge(editingPrompt).label}
              </AdminBadge>
            </div>
          ) : undefined
        }
        headerExtra={
          formData.content.trim() ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                handleCopyPrompt({ id: editingPrompt?.id ?? -1, content: formData.content })
              }
            >
              <Copy className="w-3.5 h-3.5" />
              复制内容
            </Button>
          ) : undefined
        }
        footer={
          <>
            {editingPrompt && editingPrompt.status !== 'approved' && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleApprove(editingPrompt.id)}
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                通过审核
              </Button>
            )}
            {editingPrompt && editingPrompt.status === 'pending' && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleReject(editingPrompt.id)}
              >
                <XCircle className="w-3.5 h-3.5 text-amber-500" />
                驳回
              </Button>
            )}
            <Button type="button" variant="outline" size="sm" onClick={closeDrawer}>
              取消
            </Button>
            <Button type="submit" form="prompt-drawer-form" size="sm" disabled={saving}>
              {saving ? '保存中…' : editingPrompt ? '保存修改' : '创建并发布'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <AdminTabs
              items={[
                { id: 'edit', label: '编辑表单', icon: <Pencil className="w-3.5 h-3.5" /> },
                { id: 'preview', label: 'Markdown 预览', icon: <Eye className="w-3.5 h-3.5" /> },
              ]}
              activeId={drawerTab}
              onChange={(id) => setDrawerTab(id as 'edit' | 'preview')}
            />
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 tabular-nums">
              <AdminBadge tone={editorVariableSummary.count > 0 ? 'indigo' : 'slate'} size="xs">
                {editorVariableSummary.count > 0
                  ? `参数化 · ${editorVariableSummary.count} 变量`
                  : '静态指令'}
              </AdminBadge>
              <span>{formData.content.length.toLocaleString()} 字符</span>
            </div>
          </div>

          <form id="prompt-drawer-form" onSubmit={handleSubmit} className="space-y-4">
            {drawerTab === 'edit' ? (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                      标题 <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      value={formData.title}
                      onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                      className={FIELD_CLS}
                      placeholder="例如：代码架构审查专家"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                      分类
                    </label>
                    <select
                      value={formData.category}
                      onChange={(e) =>
                        setFormData({ ...formData, category: e.target.value as PromptCategory })
                      }
                      className={FIELD_CLS}
                    >
                      {CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    简短描述
                  </label>
                  <input
                    type="text"
                    value={formData.description}
                    onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                    className={FIELD_CLS}
                    placeholder="一句话说明适用场景与输出效果…"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    Prompt 正文（支持 Markdown） <span className="text-rose-500">*</span>
                  </label>
                  <textarea
                    value={formData.content}
                    onChange={(e) => setFormData({ ...formData, content: e.target.value })}
                    rows={14}
                    className={`${FIELD_CLS} font-mono text-xs leading-relaxed resize-y`}
                    placeholder="输入完整的系统提示词或模板（支持 Markdown 标题、代码块、变量占位符）…"
                    required
                  />
                </div>

                {editingPrompt && (
                  <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                        使用次数
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={formData.use_count}
                        onChange={(e) =>
                          setFormData({ ...formData, use_count: parseInt(e.target.value, 10) || 0 })
                        }
                        className={`${FIELD_CLS} tabular-nums`}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                        点赞数
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={formData.like_count}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            like_count: parseInt(e.target.value, 10) || 0,
                          })
                        }
                        className={`${FIELD_CLS} tabular-nums`}
                      />
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="space-y-4">
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/70 p-4 space-y-1.5">
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                      {formData.title || '（未填写标题）'}
                    </h3>
                    <AdminBadge tone={CATEGORY_TONES[formData.category] || 'slate'} size="xs">
                      {formData.category}
                    </AdminBadge>
                  </div>
                  {formData.description && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {formData.description}
                    </p>
                  )}
                </div>

                <div
                  data-color-mode={theme === 'dark' ? 'dark' : 'light'}
                  className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5"
                >
                  <MDEditor.Markdown
                    source={formData.content || '*暂无 Prompt 内容*'}
                    style={{ background: 'transparent', fontSize: '14px' }}
                  />
                </div>
              </div>
            )}
          </form>
        </div>
      </AdminSlideOver>

      {confirmDialog}
    </div>
  );
};

export default PromptManager;
