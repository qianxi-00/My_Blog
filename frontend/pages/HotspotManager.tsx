import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowUpDown,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Flame,
  Globe,
  Layers,
  Microscope,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  TrendingUp,
  Upload,
  X,
} from 'lucide-react';
import { Button } from '../components/Shared';
import {
  AdminBadge,
  AdminBatchBar,
  AdminCard,
  AdminEmptyState,
  AdminModal,
  AdminPageHeader,
  AdminPagination,
  AdminSlideOver,
  AdminStatCard,
  AdminTabs,
  AdminToolbar,
} from '../components/admin/AdminPrimitives';
import {
  batchHotspots,
  deleteHotspot,
  getHotspotAdminStats,
  getHotspotDetail,
  getHotspots,
  hideHotspot,
  HotspotAdminStats,
  HotspotBatchAction,
  HotspotSortBy,
  HotspotSortOrder,
  HotTopicDetail,
  HotTopicListItem,
  publishHotspot,
  updateHotspot,
} from '../api/hotspots';
import {
  batchReworkHotspots,
  extractApiError,
  reworkHotspot,
  ReworkMode,
} from '../api/adminOps';
import { errorText } from '../utils/errors';
import { sanitizeCsvCell } from '../utils/aihotTools';
import { useConfirm } from '../components/ConfirmDialog';
import { useToast } from '../components/Toast';
import { TH, TD } from '../constants';

type StatusFilter = 'all' | 'published' | 'scheduled' | 'draft' | 'hidden';
export type HotspotQualityTier = 'all' | 'hall' | 'high' | 'needs_polish' | 'curriculum';

export interface HotspotQualityStats {
  total: number;
  scoredCount: number;
  avgScore: number | null;
  hallCount: number;
  highCount: number;
  highOrAboveCount: number;
  needsPolishCount: number;
  curriculumCount: number;
  highRatePct: number;
}

export const HOTSPOT_QUALITY_TIERS: ReadonlyArray<{ id: HotspotQualityTier; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'hall', label: '🏆 90+ 殿堂' },
  { id: 'high', label: '✅ 85–89 高分' },
  { id: 'needs_polish', label: '⚠️ <85 待精修' },
  { id: 'curriculum', label: '📚 教学专栏' },
];

export function isHotspotCurriculum(
  item: Pick<HotTopicListItem, 'series_key' | 'series_title' | 'lesson_order'>,
): boolean {
  return Boolean(
    item.series_key ||
      item.series_title ||
      (typeof item.lesson_order === 'number' && item.lesson_order > 0),
  );
}

export function filterHotspotsByQualityTier(
  items: ReadonlyArray<HotTopicListItem>,
  tier: HotspotQualityTier,
): HotTopicListItem[] {
  if (tier === 'all') return [...items];
  return items.filter((item) => {
    const score = typeof item.review_score === 'number' ? item.review_score : null;
    if (tier === 'hall') return score !== null && score >= 90;
    if (tier === 'high') return score !== null && score >= 85 && score < 90;
    if (tier === 'needs_polish') return score === null || score < 85;
    if (tier === 'curriculum') return isHotspotCurriculum(item);
    return true;
  });
}

export function computeHotspotQualityStats(
  items: ReadonlyArray<HotTopicListItem>,
): HotspotQualityStats {
  let scoredCount = 0;
  let scoreSum = 0;
  let hallCount = 0;
  let highCount = 0;
  let needsPolishCount = 0;
  let curriculumCount = 0;

  for (const item of items) {
    if (isHotspotCurriculum(item)) curriculumCount += 1;
    if (typeof item.review_score === 'number' && Number.isFinite(item.review_score)) {
      scoredCount += 1;
      scoreSum += item.review_score;
      if (item.review_score >= 90) hallCount += 1;
      else if (item.review_score >= 85) highCount += 1;
      else needsPolishCount += 1;
    } else {
      needsPolishCount += 1;
    }
  }

  const highOrAboveCount = hallCount + highCount;
  return {
    total: items.length,
    scoredCount,
    avgScore: scoredCount > 0 ? Math.round((scoreSum / scoredCount) * 10) / 10 : null,
    hallCount,
    highCount,
    highOrAboveCount,
    needsPolishCount,
    curriculumCount,
    highRatePct: scoredCount > 0 ? Math.round((highOrAboveCount / scoredCount) * 100) : 0,
  };
}

export function buildHotspotsCsv(rows: ReadonlyArray<HotTopicListItem>): string {
  const headers = [
    'ID',
    '标题',
    '主分类',
    '状态',
    '评审分',
    '热度',
    '教学专栏',
    '讲次',
    '标签',
    '来源域名',
    '来源数',
    '发布时间',
    '前台链接',
    '拆解诊所链接',
  ];
  const lines = [headers.map(sanitizeCsvCell).join(',')];
  for (const item of rows) {
    const cells = [
      item.id,
      item.title,
      item.primary_category || '未分类',
      STATUS_META[item.status]?.label || item.status,
      typeof item.review_score === 'number' ? Math.round(item.review_score) : '未评分',
      Math.round(item.heat_score ?? 0),
      item.series_title || '',
      item.lesson_order ?? '',
      resolveDisplayTags(item).join(' | '),
      (item.source_domains || []).join(' | '),
      item.source_count ?? 0,
      item.published_at || '',
      `/hotspots/${item.id}`,
      `/deconstruct?hotspot_id=${item.id}`,
    ];
    lines.push(cells.map(sanitizeCsvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function buildHotspotsJson(
  rows: ReadonlyArray<HotTopicListItem>,
  meta?: { qualityTier?: HotspotQualityTier; exportedAt?: string },
): string {
  const stats = computeHotspotQualityStats(rows);
  return JSON.stringify(
    {
      exported_at: meta?.exportedAt || new Date().toISOString(),
      quality_tier: meta?.qualityTier || 'all',
      total: rows.length,
      summary: {
        avg_review_score: stats.avgScore,
        high_rate_pct: stats.highRatePct,
        hall_count: stats.hallCount,
        high_count: stats.highCount,
        needs_polish_count: stats.needsPolishCount,
        curriculum_count: stats.curriculumCount,
      },
      items: rows.map((item) => ({
        id: item.id,
        title: item.title,
        slug: item.slug,
        primary_category: item.primary_category || null,
        status: item.status,
        review_score: item.review_score ?? null,
        heat_score: Math.round(item.heat_score ?? 0),
        series_key: item.series_key || null,
        series_title: item.series_title || null,
        lesson_order: item.lesson_order ?? null,
        tags: resolveDisplayTags(item),
        source_domains: item.source_domains || [],
        source_count: item.source_count ?? 0,
        published_at: item.published_at || null,
        preview_url: `/hotspots/${item.id}`,
        deconstruct_url: `/deconstruct?hotspot_id=${item.id}`,
      })),
    },
    null,
    2,
  );
}

function triggerHotspotDownload(content: string, filename: string, mimeType: string) {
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

const PAGE_SIZE = 15;
const DEFAULT_CATEGORIES = ['AI模型', 'AI基础设施', 'AI应用', 'AI安全', 'AI产品'];

const STATUS_META: Record<
  HotTopicListItem['status'],
  { label: string; tone: 'emerald' | 'sky' | 'amber' | 'slate' }
> = {
  published: { label: '已发布', tone: 'emerald' },
  scheduled: { label: '待发排期', tone: 'sky' },
  draft: { label: '草稿', tone: 'amber' },
  hidden: { label: '已隐藏', tone: 'slate' },
};

const SELECT_CLS =
  'h-9 px-2.5 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs sm:text-sm text-slate-700 dark:text-slate-200 focus:outline-none focus:border-sky-500 dark:focus:border-sky-400 focus:ring-2 focus:ring-sky-500/20 transition-colors';

function formatShortDateTime(value?: string | null) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd} ${hh}:${mi}`;
}

function reviewScoreTone(score?: number | null): 'emerald' | 'sky' | 'amber' | 'slate' {
  if (typeof score !== 'number') return 'slate';
  if (score >= 85) return 'emerald';
  if (score >= 80) return 'sky';
  return 'amber';
}

function resolveDisplayTags(item: HotTopicListItem): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (val?: string | null) => {
    const clean = (val || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };
  if (item.topic_tag) push(item.topic_tag);
  (item.tags || []).forEach(push);
  return out;
}

function resolveSourceSummary(item: HotTopicListItem): { primary: string; extra: number } {
  const domains = (item.source_domains || []).filter(Boolean);
  if (domains.length > 0) {
    return { primary: domains[0], extra: Math.max(0, domains.length - 1) };
  }
  const types = (item.source_types || []).filter((t) => t && t.toLowerCase() !== 'manual');
  if (types.length > 0) {
    return { primary: types[0], extra: Math.max(0, types.length - 1) };
  }
  if (item.source_type && item.source_type.toLowerCase() !== 'manual') {
    return { primary: item.source_type, extra: 0 };
  }
  return { primary: item.source_count > 0 ? 'web' : '—', extra: 0 };
}

const HotspotManager: React.FC = () => {
  const { confirm, confirmDialog } = useConfirm();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  useEffect(() => {
    const prevTitle = document.title;
    document.title = '热点管理 · DevLog 后台';
    return () => {
      document.title = prevTitle;
    };
  }, []);

  const [items, setItems] = useState<HotTopicListItem[]>([]);
  const [stats, setStats] = useState<HotspotAdminStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [total, setTotal] = useState(0);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [batchLoading, setBatchLoading] = useState(false);
  const [qualityTier, setQualityTier] = useState<HotspotQualityTier>('all');

  // Inline quick edits
  const [editingTimeId, setEditingTimeId] = useState<number | null>(null);
  const [editingTimeValue, setEditingTimeValue] = useState('');
  const [savingTime, setSavingTime] = useState(false);

  const [editingHeatId, setEditingHeatId] = useState<number | null>(null);
  const [editingHeatValue, setEditingHeatValue] = useState('');
  const [savingHeat, setSavingHeat] = useState(false);

  // Row more menu
  const [openMenuId, setOpenMenuId] = useState<number | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  // Quick Preview SlideOver
  const [previewId, setPreviewId] = useState<number | null>(null);
  const [previewDetail, setPreviewDetail] = useState<HotTopicDetail | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  // Rework modal (single or batch)
  const [reworkTarget, setReworkTarget] = useState<HotTopicListItem | null>(null);
  const [reworkBatchIds, setReworkBatchIds] = useState<number[] | null>(null);
  const [reworkMode, setReworkMode] = useState<ReworkMode>('admin_polish');
  const [reworkInstruction, setReworkInstruction] = useState('');
  const [reworkSubmitting, setReworkSubmitting] = useState(false);

  // URL-driven query state
  const page = Math.max(1, Number(searchParams.get('page') || 1));
  const selectedStatus = (searchParams.get('status') as StatusFilter) || 'all';
  const search = searchParams.get('search') || '';
  const selectedCategory = searchParams.get('category') || 'all';
  const selectedSeries = searchParams.get('series_slug') || 'all';
  const curriculumOnly = searchParams.get('curriculum_only') === '1';
  const publishedToday = searchParams.get('published_today') === '1';
  const selectedDomain = searchParams.get('source_domain') || 'all';
  const sortBy = (searchParams.get('sort_by') as HotspotSortBy) || 'published_at';
  const sortOrder = (searchParams.get('sort_order') as HotspotSortOrder) || 'desc';

  const [keyword, setKeyword] = useState(search);

  useEffect(() => {
    setKeyword(search);
  }, [search]);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setOpenMenuId(null);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  const updateParams = useCallback(
    (updates: Record<string, string | null>) => {
      const next = new URLSearchParams(searchParams);
      Object.entries(updates).forEach(([key, value]) => {
        if (value === null || value === '' || value === 'all') next.delete(key);
        else next.set(key, value);
      });
      if (!('page' in updates)) next.delete('page');
      setSearchParams(next);
    },
    [searchParams, setSearchParams],
  );

  const loadStats = useCallback(async () => {
    try {
      const res = await getHotspotAdminStats();
      setStats(res);
    } catch (error) {
      console.error('获取热点统计失败:', error);
    }
  }, []);

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const params: Parameters<typeof getHotspots>[0] = {
        page,
        page_size: PAGE_SIZE,
        admin: true,
        sort_by: sortBy,
        sort_order: sortOrder,
      };
      if (selectedStatus !== 'all') params.status = selectedStatus;
      if (search.trim()) params.search = search.trim();
      if (selectedCategory !== 'all') params.primary_category = selectedCategory;
      if (selectedSeries !== 'all') params.series_slug = selectedSeries;
      else if (curriculumOnly) params.curriculum_only = true;
      if (publishedToday) params.published_today = true;
      if (selectedDomain !== 'all') params.source_domain = selectedDomain;

      const res = await getHotspots(params);
      setItems(res.data || []);
      setTotal(res.total || 0);
    } catch (error) {
      console.error('获取热点列表失败:', error);
      showToast(errorText(error, '获取热点列表失败'), 'error');
      setItems([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [
    page,
    selectedStatus,
    search,
    selectedCategory,
    selectedSeries,
    curriculumOnly,
    publishedToday,
    selectedDomain,
    sortBy,
    sortOrder,
    showToast,
  ]);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadList(), loadStats()]);
  }, [loadList, loadStats]);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  useEffect(() => {
    void loadList();
    setSelectedIds([]);
  }, [loadList]);

  // Preview drawer fetch
  useEffect(() => {
    if (previewId == null) {
      setPreviewDetail(null);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    getHotspotDetail(previewId)
      .then((res) => {
        if (!cancelled) setPreviewDetail(res);
      })
      .catch((err) => {
        if (!cancelled) {
          showToast(errorText(err, '获取热点详情失败'), 'error');
          setPreviewId(null);
        }
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [previewId, showToast]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    updateParams({ search: keyword.trim() || null });
  };

  const toggleSort = (field: HotspotSortBy) => {
    const nextOrder: HotspotSortOrder =
      sortBy === field && sortOrder === 'desc' ? 'asc' : 'desc';
    updateParams({ sort_by: field, sort_order: nextOrder });
  };

  const renderSortIcon = (field: HotspotSortBy) => {
    if (sortBy !== field) {
      return <ArrowUpDown className="w-3 h-3 text-slate-300 dark:text-slate-600" />;
    }
    return (
      <span className="text-[11px] font-semibold text-sky-600 dark:text-sky-400">
        {sortOrder === 'desc' ? '↓' : '↑'}
      </span>
    );
  };

  const filteredItems = useMemo(
    () => filterHotspotsByQualityTier(items, qualityTier),
    [items, qualityTier],
  );
  const pageQualityStats = useMemo(() => computeHotspotQualityStats(items), [items]);
  const viewQualityStats = useMemo(
    () => computeHotspotQualityStats(filteredItems),
    [filteredItems],
  );

  const handleExportHotspots = useCallback(
    (format: 'csv' | 'json') => {
      if (filteredItems.length === 0) {
        showToast('当前筛选清单为空，暂无可导出数据', 'error');
        return;
      }
      const dateTag = new Date().toISOString().slice(0, 10);
      if (format === 'csv') {
        const csv = buildHotspotsCsv(filteredItems);
        triggerHotspotDownload(
          csv,
          `devlog-hotspots-${qualityTier}-${dateTag}.csv`,
          'text/csv;charset=utf-8',
        );
      } else {
        const json = buildHotspotsJson(filteredItems, { qualityTier });
        triggerHotspotDownload(
          json,
          `devlog-hotspots-${qualityTier}-${dateTag}.json`,
          'application/json;charset=utf-8',
        );
      }
      showToast(
        `已导出 ${filteredItems.length} 条热点清单 (.${format})`,
        'success',
      );
    },
    [filteredItems, qualityTier, showToast],
  );

  const allCurrentPageSelected =
    filteredItems.length > 0 && filteredItems.every((item) => selectedIds.includes(item.id));

  const handleToggleAll = () => {
    if (allCurrentPageSelected) {
      setSelectedIds((prev) =>
        prev.filter((id) => !filteredItems.some((item) => item.id === id)),
      );
      return;
    }
    setSelectedIds((prev) =>
      Array.from(new Set([...prev, ...filteredItems.map((item) => item.id)])),
    );
  };

  const handleToggleOne = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((itemId) => itemId !== id) : [...prev, id],
    );
  };

  const handleStartEditTime = (item: HotTopicListItem) => {
    setEditingTimeId(item.id);
    const base = item.published_at ? new Date(item.published_at) : new Date();
    const localIso = new Date(base.getTime() - base.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16);
    setEditingTimeValue(localIso);
  };

  const handleSaveTime = async (id: number) => {
    if (!editingTimeValue) return;
    setSavingTime(true);
    try {
      await updateHotspot(id, { published_at: new Date(editingTimeValue).toISOString() });
      setEditingTimeId(null);
      setEditingTimeValue('');
      showToast('发布时间已更新', 'success');
      await refreshAll();
    } catch (error) {
      showToast(errorText(error, '修改发布时间失败'), 'error');
    } finally {
      setSavingTime(false);
    }
  };

  const handleStartEditHeat = (item: HotTopicListItem) => {
    setEditingHeatId(item.id);
    setEditingHeatValue(String(Math.round(item.heat_score ?? 0)));
  };

  const handleSaveHeat = async (id: number) => {
    setSavingHeat(true);
    try {
      await updateHotspot(id, { heat_score: Math.round(Number(editingHeatValue) || 0) });
      setEditingHeatId(null);
      setEditingHeatValue('');
      showToast('热度已更新', 'success');
      await loadList();
    } catch (error) {
      showToast(errorText(error, '修改热度失败'), 'error');
    } finally {
      setSavingHeat(false);
    }
  };

  const handleQuickToggleStatus = async (item: HotTopicListItem, action: 'publish' | 'hide') => {
    setOpenMenuId(null);
    try {
      if (action === 'publish') {
        await publishHotspot(item.id);
        showToast(`热点 #${item.id} 已发布`, 'success');
      } else {
        await hideHotspot(item.id);
        showToast(`热点 #${item.id} 已隐藏`, 'success');
      }
      await refreshAll();
      if (previewId === item.id) {
        const updated = await getHotspotDetail(item.id);
        setPreviewDetail(updated);
      }
    } catch (error) {
      showToast(errorText(error, '更新状态失败'), 'error');
    }
  };

  const handleDelete = async (id: number, title: string) => {
    setOpenMenuId(null);
    const ok = await confirm({
      title: '删除热点',
      message: `确定要删除热点「${title}」吗？此操作会同时删除其评论记录，且不可恢复。`,
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await deleteHotspot(id);
      if (previewId === id) setPreviewId(null);
      setSelectedIds((prev) => prev.filter((itemId) => itemId !== id));
      showToast('热点已删除', 'success');
      await refreshAll();
    } catch (error) {
      showToast(errorText(error, '删除失败'), 'error');
    }
  };

  const handleBatchGovernance = async (action: HotspotBatchAction) => {
    if (selectedIds.length === 0) return;
    const labels: Record<HotspotBatchAction, { title: string; verb: string; danger: boolean }> = {
      publish: { title: '批量发布热点', verb: '发布', danger: false },
      hide: { title: '批量隐藏热点', verb: '隐藏', danger: true },
      draft: { title: '批量转为草稿', verb: '转为草稿', danger: false },
      delete: { title: '批量删除热点', verb: '永久删除', danger: true },
    };
    const meta = labels[action];
    const ok = await confirm({
      title: meta.title,
      message: `确定要${meta.verb}已选中的 ${selectedIds.length} 条热点吗？${
        action === 'delete' ? '删除后不可恢复。' : ''
      }`,
      confirmText: `确认${meta.verb}`,
      danger: meta.danger,
    });
    if (!ok) return;

    setBatchLoading(true);
    try {
      const res = await batchHotspots(selectedIds, action);
      showToast(res.message || `已${meta.verb} ${res.affected} 条热点`, 'success');
      setSelectedIds([]);
      await refreshAll();
    } catch (error) {
      showToast(errorText(error, `批量${meta.verb}失败`), 'error');
    } finally {
      setBatchLoading(false);
    }
  };

  const openSingleRework = (item: HotTopicListItem) => {
    setOpenMenuId(null);
    setReworkBatchIds(null);
    setReworkTarget(item);
    setReworkMode('admin_polish');
    setReworkInstruction('');
  };

  const openBatchRework = () => {
    if (selectedIds.length === 0) return;
    setReworkTarget(null);
    setReworkBatchIds([...selectedIds]);
    setReworkMode('admin_polish');
    setReworkInstruction('');
  };

  const closeReworkModal = () => {
    if (reworkSubmitting) return;
    setReworkTarget(null);
    setReworkBatchIds(null);
    setReworkInstruction('');
  };

  const handleSubmitRework = async (e: React.FormEvent) => {
    e.preventDefault();
    setReworkSubmitting(true);
    try {
      if (reworkBatchIds && reworkBatchIds.length > 0) {
        const res = await batchReworkHotspots({
          hotspot_ids: reworkBatchIds,
          mode: reworkMode,
          instruction: reworkInstruction.trim() || undefined,
        });
        showToast(res.message || `已提交 ${res.created_count} 条热点进入精修队列`, 'success');
        setSelectedIds([]);
        setReworkBatchIds(null);
        setReworkInstruction('');
      } else if (reworkTarget) {
        const res = await reworkHotspot(reworkTarget.id, {
          mode: reworkMode,
          instruction: reworkInstruction.trim() || undefined,
        });
        showToast(
          res.message ||
            (res.deduped
              ? `热点 #${reworkTarget.id} 已在精修队列中`
              : `热点 #${reworkTarget.id} 已加入高优${
                  reworkMode === 'admin_full_rework' ? '彻底回炉' : '返稿精修'
                }队列`),
          'success',
        );
        setReworkTarget(null);
        setReworkInstruction('');
      }
    } catch (err) {
      showToast(extractApiError(err, '提交返稿精修失败'), 'error');
    } finally {
      setReworkSubmitting(false);
    }
  };

  const categoryOptions = useMemo(() => {
    if (stats?.categories?.length) return stats.categories;
    return DEFAULT_CATEGORIES.map((name) => ({ name, count: 0 }));
  }, [stats]);

  const seriesOptions = useMemo(() => stats?.series || [], [stats]);
  const domainOptions = useMemo(() => (stats?.source_domains || []).slice(0, 30), [stats]);

  const hasActiveFilters = Boolean(
    search ||
      selectedCategory !== 'all' ||
      selectedSeries !== 'all' ||
      curriculumOnly ||
      publishedToday ||
      selectedDomain !== 'all' ||
      selectedStatus !== 'all' ||
      qualityTier !== 'all',
  );

  const resetAllFilters = () => {
    setKeyword('');
    setQualityTier('all');
    setSearchParams(new URLSearchParams());
  };

  const statusTabs = useMemo(
    () => [
      { id: 'all', label: '全部', count: stats?.total },
      { id: 'published', label: '已发布', count: stats?.published },
      { id: 'scheduled', label: '待发排期', count: stats?.scheduled },
      { id: 'draft', label: '草稿', count: stats?.draft },
      { id: 'hidden', label: '已隐藏', count: stats?.hidden },
    ],
    [stats],
  );

  const publishRate =
    stats && stats.total > 0 ? Math.round((stats.published / stats.total) * 100) : 0;

  return (
    <div className="space-y-5 pb-16">
      <AdminPageHeader
        eyebrow="CONTENT / HOTSPOTS"
        title="热点管理"
        badge={
          stats ? (
            <AdminBadge tone="sky" size="xs">
              全库 {stats.total.toLocaleString()} 篇
            </AdminBadge>
          ) : undefined
        }
        subtitle="全量聚合统计、教学路径专栏管理、服务端精准排序与批量质量治理。"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={filteredItems.length === 0}
              onClick={() => handleExportHotspots('csv')}
              title="导出当前筛选清单 (.csv)"
              data-testid="hotspot-export-csv-btn"
            >
              <Download className="w-3.5 h-3.5" />
              导出 CSV
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={filteredItems.length === 0}
              onClick={() => handleExportHotspots('json')}
              title="导出当前筛选清单 (.json)"
              data-testid="hotspot-export-json-btn"
            >
              <Download className="w-3.5 h-3.5" />
              导出 JSON
            </Button>
            <Button variant="outline" size="sm" onClick={() => navigate('/hotspots')}>
              <ExternalLink className="w-3.5 h-3.5" />
              前台查看
            </Button>
            <Button size="sm" onClick={() => navigate('/admin/hotspots/upload')}>
              <Upload className="w-3.5 h-3.5" />
              上传热点
            </Button>
          </div>
        }
      />

      {/* Top 5 real KPI cards (mutually exclusive smart filters) */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
        <AdminStatCard
          label="全库总热点"
          value={stats ? stats.total.toLocaleString() : '—'}
          subtext={stats ? `${stats.categories.length} 个标准分类` : '加载统计中…'}
          icon={<Layers className="w-4 h-4" />}
          tone="default"
          active={
            !publishedToday &&
            !curriculumOnly &&
            selectedStatus === 'all' &&
            selectedSeries === 'all'
          }
          onClick={() =>
            updateParams({
              status: null,
              published_today: null,
              curriculum_only: null,
              series_slug: null,
            })
          }
        />
        <AdminStatCard
          label="已发布"
          value={stats ? stats.published.toLocaleString() : '—'}
          subtext={stats ? `占全库 ${publishRate}%` : '公开可见'}
          icon={<CheckCircle2 className="w-4 h-4" />}
          tone="emerald"
          active={
            !publishedToday &&
            !curriculumOnly &&
            selectedSeries === 'all' &&
            selectedStatus === 'published'
          }
          onClick={() =>
            updateParams({
              status:
                !publishedToday && !curriculumOnly && selectedStatus === 'published'
                  ? null
                  : 'published',
              published_today: null,
              curriculum_only: null,
              series_slug: null,
            })
          }
        />
        <AdminStatCard
          label="草稿 / 已隐藏"
          value={stats ? (stats.draft + stats.hidden).toLocaleString() : '—'}
          subtext={stats ? `草稿 ${stats.draft} · 隐藏 ${stats.hidden}` : '待处理内容'}
          icon={<EyeOff className="w-4 h-4" />}
          tone="amber"
          active={
            !publishedToday &&
            !curriculumOnly &&
            selectedSeries === 'all' &&
            (selectedStatus === 'draft' || selectedStatus === 'hidden')
          }
          onClick={() => {
            const isActive =
              !publishedToday &&
              !curriculumOnly &&
              selectedSeries === 'all' &&
              (selectedStatus === 'draft' || selectedStatus === 'hidden');
            const defaultTarget: StatusFilter =
              (stats?.draft ?? 0) > 0 || (stats?.hidden ?? 0) === 0 ? 'draft' : 'hidden';
            updateParams({
              status: isActive ? null : defaultTarget,
              published_today: null,
              curriculum_only: null,
              series_slug: null,
              sort_by: 'published_at',
              sort_order: 'desc',
            });
          }}
        />
        <AdminStatCard
          label="今日已发布"
          value={stats ? stats.today_published.toLocaleString() : '—'}
          subtext={publishedToday ? '已筛选今日发布 · 点击取消' : '点击筛选今日发布'}
          icon={<TrendingUp className="w-4 h-4" />}
          tone="sky"
          active={publishedToday}
          onClick={() =>
            updateParams(
              publishedToday
                ? {
                    published_today: null,
                    status: null,
                  }
                : {
                    published_today: '1',
                    status: 'published',
                    curriculum_only: null,
                    series_slug: null,
                    sort_by: 'published_at',
                    sort_order: 'desc',
                  },
            )
          }
        />
        <AdminStatCard
          label="教学专栏 & 均分"
          value={stats ? `${stats.curriculum_count} 讲` : '—'}
          subtext={
            stats?.avg_review_score != null
              ? `均分 ${Number(stats.avg_review_score).toFixed(1)} · ${
                  curriculumOnly || selectedSeries !== 'all' ? '已筛选专栏' : '点击筛选专栏'
                }`
              : '点击筛选教学专栏'
          }
          icon={<BookOpen className="w-4 h-4" />}
          tone="indigo"
          active={curriculumOnly || selectedSeries !== 'all'}
          onClick={() => {
            const isCurriculumActive = curriculumOnly || selectedSeries !== 'all';
            updateParams(
              isCurriculumActive
                ? {
                    curriculum_only: null,
                    series_slug: null,
                    sort_by: 'published_at',
                    sort_order: 'desc',
                  }
                : {
                    curriculum_only: '1',
                    series_slug: null,
                    status: null,
                    published_today: null,
                    sort_by: 'lesson_order',
                    sort_order: 'asc',
                  },
            );
          }}
        />
      </div>

      {/* Tabs + Filters Toolbar */}
      <AdminToolbar
        search={
          <form onSubmit={handleSearch} className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜索标题、摘要、标签…"
              className="w-full h-9 pl-9 pr-8 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
            />
            {keyword && (
              <button
                type="button"
                onClick={() => {
                  setKeyword('');
                  updateParams({ search: null });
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
            <select
              aria-label="主分类筛选"
              value={selectedCategory}
              onChange={(e) => updateParams({ category: e.target.value })}
              className={`${SELECT_CLS} w-full sm:w-auto`}
            >
              <option value="all">全部分类</option>
              {categoryOptions.map((cat) => (
                <option key={cat.name} value={cat.name}>
                  {cat.name}
                  {cat.count > 0 ? ` (${cat.count})` : ''}
                </option>
              ))}
            </select>

            <select
              aria-label="教学路径专栏筛选"
              value={selectedSeries !== 'all' ? selectedSeries : curriculumOnly ? '__curriculum__' : 'all'}
              onChange={(e) => {
                const v = e.target.value;
                if (v === '__curriculum__') {
                  updateParams({ curriculum_only: '1', series_slug: null });
                } else if (v === 'all') {
                  updateParams({ curriculum_only: null, series_slug: null });
                } else {
                  updateParams({ curriculum_only: null, series_slug: v });
                }
              }}
              className={`${SELECT_CLS} w-full sm:w-auto sm:max-w-[200px]`}
            >
              <option value="all">全部专栏 / 路径</option>
              <option value="__curriculum__">
                全部教学专栏{stats ? ` (${stats.curriculum_count})` : ''}
              </option>
              {seriesOptions.map((s) => (
                <option key={s.slug} value={s.slug}>
                  {s.title} ({s.count})
                </option>
              ))}
            </select>

            <select
              aria-label="来源域名筛选"
              value={selectedDomain}
              onChange={(e) => updateParams({ source_domain: e.target.value })}
              className={`${SELECT_CLS} w-full sm:w-auto sm:max-w-[170px]`}
            >
              <option value="all">全部来源域名</option>
              {domainOptions.map((d) => (
                <option key={d.domain} value={d.domain}>
                  {d.domain} ({d.count})
                </option>
              ))}
            </select>

            <select
              aria-label="排序方式"
              value={`${sortBy}:${sortOrder}`}
              onChange={(e) => {
                const [nextField, nextOrder] = e.target.value.split(':') as [
                  HotspotSortBy,
                  HotspotSortOrder,
                ];
                updateParams({ sort_by: nextField, sort_order: nextOrder });
              }}
              className={`${SELECT_CLS} w-full sm:w-auto`}
            >
              <option value="published_at:desc">最新发布</option>
              <option value="published_at:asc">最早发布</option>
              <option value="heat_score:desc">热度最高</option>
              <option value="review_score:desc">评审分最高</option>
              <option value="review_score:asc">评审分最低（查漏）</option>
              <option value="lesson_order:asc">专栏讲次正序</option>
              <option value="created_at:desc">最新入库</option>
            </select>
          </>
        }
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" variant="secondary" onClick={handleSearch}>
              搜索
            </Button>
            {hasActiveFilters && (
              <Button size="sm" variant="ghost" onClick={resetAllFilters}>
                <RotateCcw className="w-3.5 h-3.5" />
                重置
              </Button>
            )}
          </div>
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800/80">
          <div className="max-w-full overflow-x-auto">
            <AdminTabs
              items={statusTabs}
              activeId={selectedStatus}
              onChange={(id) =>
                updateParams({
                  status: id === 'all' ? null : id,
                  published_today: id === 'published' ? (publishedToday ? '1' : null) : null,
                })
              }
            />
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {publishedToday && (
              <AdminBadge tone="sky" size="xs">
                仅今日发布
              </AdminBadge>
            )}
            {(curriculumOnly || selectedSeries !== 'all') && (
              <AdminBadge tone="indigo" size="xs">
                教学专栏筛选中
              </AdminBadge>
            )}
            <span>
              命中 <span className="font-semibold text-slate-800 dark:text-slate-200">{total.toLocaleString()}</span> 篇
            </span>
            {selectedIds.length > 0 && (
              <span className="text-sky-600 dark:text-sky-400 font-medium">
                · 已选 {selectedIds.length} 篇
              </span>
            )}
          </div>
        </div>

        {/* Quality Tier Quick-Filter Capsules + Live View Telemetry Strip */}
        <div
          data-testid="hotspot-quality-filter-bar"
          className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {HOTSPOT_QUALITY_TIERS.map((tier) => {
              const active = qualityTier === tier.id;
              const tierCount =
                tier.id === 'all'
                  ? pageQualityStats.total
                  : tier.id === 'hall'
                    ? pageQualityStats.hallCount
                    : tier.id === 'high'
                      ? pageQualityStats.highCount
                      : tier.id === 'needs_polish'
                        ? pageQualityStats.needsPolishCount
                        : pageQualityStats.curriculumCount;
              return (
                <button
                  key={tier.id}
                  type="button"
                  data-testid={`hotspot-tier-${tier.id}`}
                  aria-pressed={active}
                  onClick={() => setQualityTier(active && tier.id !== 'all' ? 'all' : tier.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                    active
                      ? 'bg-slate-900 dark:bg-sky-500/20 text-white dark:text-sky-200 border-slate-900 dark:border-sky-400/50'
                      : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200/85 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <span>{tier.label}</span>
                  <span
                    className={`text-[11px] tabular-nums ${
                      active ? 'opacity-85' : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {tierCount}
                  </span>
                </button>
              );
            })}
          </div>

          <div
            data-testid="hotspot-quality-stats-bar"
            className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums"
          >
            <span>
              视图{' '}
              <strong className="font-semibold text-slate-800 dark:text-slate-200">
                {viewQualityStats.total}
              </strong>{' '}
              篇
            </span>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span>
              均分{' '}
              <strong className="font-semibold text-slate-800 dark:text-slate-200">
                {viewQualityStats.avgScore !== null ? `${viewQualityStats.avgScore.toFixed(1)} 分` : '—'}
              </strong>
            </span>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <AdminBadge
              tone={
                viewQualityStats.highRatePct >= 80
                  ? 'emerald'
                  : viewQualityStats.highRatePct >= 50
                    ? 'sky'
                    : 'amber'
              }
              size="xs"
            >
              85+ 高分占比 {viewQualityStats.highRatePct}%
            </AdminBadge>
          </div>
        </div>
      </AdminToolbar>

      {/* Main Table */}
      <AdminCard padding="none" className="overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="h-14 rounded-lg skeleton" />
            ))}
          </div>
        ) : filteredItems.length === 0 ? (
          <AdminEmptyState
            icon={<Layers className="w-5 h-5" />}
            title="没有匹配的热点"
            description="尝试调整关键词、质量分档、分类、专栏或来源域名筛选条件。"
            action={
              hasActiveFilters ? (
                <Button size="sm" variant="outline" onClick={resetAllFilters}>
                  重置全部筛选
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <div className="md:hidden px-3.5 py-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 text-[11px] text-slate-400 dark:text-slate-500 flex items-center justify-between">
              <span>热点管理列表</span>
              <span>左右滑动查看完整列 →</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1060px] text-left border-collapse">
              <thead className="bg-slate-50/90 dark:bg-slate-900/80 border-b border-slate-200/85 dark:border-slate-800">
                <tr>
                  <th className={`${TH} w-11`}>
                    <input
                      type="checkbox"
                      checked={allCurrentPageSelected}
                      onChange={handleToggleAll}
                      aria-label="全选当前页"
                      className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-sky-600 focus:ring-sky-500/30"
                    />
                  </th>
                  <th className={`${TH} w-[36%]`}>热点标题与摘要</th>
                  <th className={`${TH} w-[22%]`}>分类 / 标签 / 来源</th>
                  <th className={`${TH} w-[13%]`}>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => toggleSort('heat_score')}
                        className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100"
                      >
                        热度 {renderSortIcon('heat_score')}
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleSort('review_score')}
                        className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100"
                      >
                        评审 {renderSortIcon('review_score')}
                      </button>
                    </div>
                  </th>
                  <th className={`${TH} w-[9%]`}>状态</th>
                  <th className={`${TH} w-[12%]`}>
                    <button
                      type="button"
                      onClick={() => toggleSort('published_at')}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap"
                    >
                      发布时间 {renderSortIcon('published_at')}
                    </button>
                  </th>
                  <th className={`${TH} w-[13%] text-right`}>操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredItems.map((item) => {
                  const displayTags = resolveDisplayTags(item);
                  const srcInfo = resolveSourceSummary(item);
                  const statusMeta = STATUS_META[item.status] || STATUS_META.draft;
                  const isSelected = selectedIds.includes(item.id);
                  const heatInt = Math.round(item.heat_score ?? 0);

                  return (
                    <tr
                      key={item.id}
                      className={`align-top transition-colors ${
                        isSelected
                          ? 'bg-sky-50/50 dark:bg-sky-500/10'
                          : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className={TD}>
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => handleToggleOne(item.id)}
                          aria-label={`选择热点 #${item.id}`}
                          className="mt-1 h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-sky-600 focus:ring-sky-500/30"
                        />
                      </td>

                      {/* Title & Summary */}
                      <td className={TD}>
                        <div className="space-y-1.5 min-w-0">
                          <div className="flex items-start gap-2">
                            <button
                              type="button"
                              onClick={() => setPreviewId(item.id)}
                              className="text-left font-medium text-sm text-slate-900 dark:text-slate-100 hover:text-sky-600 dark:hover:text-sky-400 line-clamp-2 leading-snug transition-colors"
                            >
                              {item.title}
                            </button>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                            <span className="font-mono">#{item.id}</span>
                            <span>·</span>
                            <span>{item.topic_date || '—'}</span>
                            {item.series_title && (
                              <AdminBadge tone="indigo" size="xs">
                                <BookOpen className="w-2.5 h-2.5" />
                                {item.series_title}
                                {item.lesson_order ? ` · L${item.lesson_order}` : ''}
                              </AdminBadge>
                            )}
                          </div>
                          {item.summary && (
                            <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
                              {item.summary}
                            </p>
                          )}
                        </div>
                      </td>

                      {/* Category / Tags / Source Domain */}
                      <td className={TD}>
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {item.primary_category ? (
                              <AdminBadge tone="sky" size="xs">
                                {item.primary_category}
                              </AdminBadge>
                            ) : (
                              <AdminBadge tone="slate" size="xs">
                                未分类
                              </AdminBadge>
                            )}
                            <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                              <Globe className="w-3 h-3 text-slate-400 shrink-0" />
                              <span className="truncate max-w-[120px]" title={(item.source_domains || []).join(', ')}>
                                {srcInfo.primary}
                              </span>
                              {srcInfo.extra > 0 && (
                                <span className="text-slate-400">+{srcInfo.extra}</span>
                              )}
                              {item.source_count > 0 && (
                                <span className="text-slate-400 dark:text-slate-500 tabular-nums">
                                  ({item.source_count}源)
                                </span>
                              )}
                            </span>
                          </div>

                          <div className="flex flex-wrap gap-1">
                            {displayTags.length > 0 ? (
                              displayTags.slice(0, 4).map((tag) => (
                                <span
                                  key={tag}
                                  className="px-1.5 py-0.5 rounded text-[11px] bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-slate-700/70 whitespace-nowrap"
                                >
                                  #{tag}
                                </span>
                              ))
                            ) : (
                              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                                —
                              </span>
                            )}
                            {displayTags.length > 4 && (
                              <span className="text-[11px] text-slate-400">
                                +{displayTags.length - 4}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Heat & Review Score */}
                      <td className={TD}>
                        <div className="flex flex-col gap-1.5">
                          {editingHeatId === item.id ? (
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                value={editingHeatValue}
                                onChange={(e) => setEditingHeatValue(e.target.value)}
                                min={0}
                                className="w-16 h-7 px-2 rounded-md border border-sky-400 bg-white dark:bg-slate-950 text-xs tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none"
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') void handleSaveHeat(item.id);
                                  if (e.key === 'Escape') setEditingHeatId(null);
                                }}
                                autoFocus
                              />
                              <button
                                type="button"
                                disabled={savingHeat}
                                onClick={() => handleSaveHeat(item.id)}
                                className="p-1 rounded bg-sky-600 text-white hover:bg-sky-500 disabled:opacity-50"
                                title="保存热度"
                              >
                                <Check className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingHeatId(null)}
                                className="p-1 rounded text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                                title="取消"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleStartEditHeat(item)}
                              title="点击编辑热度"
                              className="inline-flex items-center gap-1 w-fit px-2 py-0.5 rounded-md bg-slate-100/80 dark:bg-slate-800 hover:bg-slate-200/70 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 tabular-nums transition-colors"
                            >
                              <Flame className="w-3 h-3 text-amber-500" />
                              {heatInt}
                            </button>
                          )}

                          <div>
                            {typeof item.review_score === 'number' ? (
                              <AdminBadge tone={reviewScoreTone(item.review_score)} size="xs">
                                <span className="tabular-nums">{Math.round(item.review_score)} 分</span>
                              </AdminBadge>
                            ) : (
                              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                                未评分
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Status */}
                      <td className={`${TD} whitespace-nowrap`}>
                        <AdminBadge tone={statusMeta.tone} dot size="xs">
                          {statusMeta.label}
                        </AdminBadge>
                      </td>

                      {/* Published At */}
                      <td className={`${TD} text-xs text-slate-500 dark:text-slate-400`}>
                        {editingTimeId === item.id ? (
                          <div className="space-y-1.5 min-w-[164px]">
                            <input
                              type="datetime-local"
                              value={editingTimeValue}
                              onChange={(e) => setEditingTimeValue(e.target.value)}
                              className="w-full h-7 px-2 rounded-md border border-sky-400 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
                            />
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={savingTime}
                                onClick={() => handleSaveTime(item.id)}
                                className="px-2 py-0.5 rounded bg-sky-600 text-white text-[11px] hover:bg-sky-500 disabled:opacity-50"
                              >
                                保存
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingTimeId(null)}
                                className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[11px] text-slate-500"
                              >
                                取消
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleStartEditTime(item)}
                            title="点击修改发布时间"
                            className="text-left tabular-nums hover:text-sky-600 dark:hover:text-sky-400 transition-colors whitespace-nowrap"
                          >
                            {formatShortDateTime(item.published_at)}
                          </button>
                        )}
                      </td>

                      {/* Single-row crisp action group */}
                      <td className={`${TD} text-right whitespace-nowrap`}>
                        <div
                          className="inline-flex flex-wrap items-center justify-end gap-1 relative"
                          ref={openMenuId === item.id ? menuContainerRef : undefined}
                        >
                          <button
                            type="button"
                            onClick={() => setPreviewId(item.id)}
                            title="快速预览"
                            aria-label="快速预览"
                            className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <a
                            href={`/hotspots/${item.id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="前台新窗预览"
                            aria-label={`前台新窗预览热点 #${item.id}`}
                            data-testid={`hotspot-preview-link-${item.id}`}
                            className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-500/10 transition-colors no-underline"
                          >
                            <ExternalLink className="w-4 h-4" />
                          </a>
                          <Link
                            to={`/deconstruct?hotspot_id=${item.id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="论文拆解与反 Slop 诊所"
                            aria-label={`论文拆解热点 #${item.id}`}
                            data-testid={`hotspot-deconstruct-${item.id}`}
                            className="p-1.5 rounded-lg text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-500/10 transition-colors no-underline"
                          >
                            <Microscope className="w-4 h-4" />
                          </Link>
                          <Link
                            to={`/admin/hotspots/${item.id}/edit`}
                            title="编辑正文"
                            aria-label="编辑正文"
                            className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-500/10 transition-colors no-underline"
                          >
                            <Pencil className="w-4 h-4" />
                          </Link>
                          <button
                            type="button"
                            onClick={() => openSingleRework(item)}
                            title="返稿精修 / 回炉"
                            aria-label="返稿精修"
                            className="p-1.5 rounded-lg text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-500/10 transition-colors"
                          >
                            <Sparkles className="w-4 h-4" />
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              setOpenMenuId((cur) => (cur === item.id ? null : item.id))
                            }
                            title="更多操作"
                            aria-label="更多操作"
                            className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                          >
                            <MoreHorizontal className="w-4 h-4" />
                          </button>

                          {openMenuId === item.id && (
                            <div
                              role="menu"
                              className="absolute right-0 top-full mt-1 w-40 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl py-1 z-30 text-left"
                            >
                              {item.status === 'published' && (
                                <a
                                  href={`/hotspots/${item.id}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={() => setOpenMenuId(null)}
                                  className="w-full px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2 no-underline hover:no-underline"
                                >
                                  <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
                                  前台打开
                                </a>
                              )}
                              {item.status !== 'published' ? (
                                <button
                                  type="button"
                                  onClick={() => handleQuickToggleStatus(item, 'publish')}
                                  className="w-full px-3 py-1.5 text-xs text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 flex items-center gap-2"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  立即发布
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleQuickToggleStatus(item, 'hide')}
                                  className="w-full px-3 py-1.5 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                                >
                                  <EyeOff className="w-3.5 h-3.5 text-slate-400" />
                                  隐藏热点
                                </button>
                              )}
                              <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                              <button
                                type="button"
                                onClick={() => handleDelete(item.id, item.title)}
                                className="w-full px-3 py-1.5 text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 flex items-center gap-2"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                永久删除
                              </button>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}

        <AdminPagination
          page={page}
          pageSize={PAGE_SIZE}
          total={total}
          onPageChange={(nextPage) => updateParams({ page: String(nextPage) })}
        />
      </AdminCard>

      {/* Floating multi-select batch bar */}
      <AdminBatchBar
        selectedCount={selectedIds.length}
        onClear={() => setSelectedIds([])}
        label="篇热点已选"
      >
        <button
          type="button"
          disabled={batchLoading}
          onClick={() => handleBatchGovernance('publish')}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-xs font-medium transition-colors disabled:opacity-50"
        >
          <CheckCircle2 className="w-3.5 h-3.5" />
          批量发布
        </button>
        <button
          type="button"
          disabled={batchLoading}
          onClick={() => handleBatchGovernance('hide')}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-700/80 hover:bg-slate-700 text-slate-200 text-xs font-medium transition-colors disabled:opacity-50"
        >
          <EyeOff className="w-3.5 h-3.5" />
          批量隐藏
        </button>
        <button
          type="button"
          disabled={batchLoading}
          onClick={openBatchRework}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 text-xs font-medium transition-colors disabled:opacity-50"
        >
          <Sparkles className="w-3.5 h-3.5" />
          批量入炉精修
        </button>
        <button
          type="button"
          disabled={batchLoading}
          onClick={() => handleBatchGovernance('delete')}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 text-xs font-medium transition-colors disabled:opacity-50"
        >
          <Trash2 className="w-3.5 h-3.5" />
          批量删除
        </button>
      </AdminBatchBar>

      {/* Quick Preview SlideOver (Portal-mounted) */}
      <AdminSlideOver
        open={previewId !== null}
        onClose={() => setPreviewId(null)}
        size="lg"
        title={previewDetail?.title || (previewId ? `热点 #${previewId}` : '热点预览')}
        subtitle={
          previewDetail
            ? `#${previewDetail.id} · ${previewDetail.topic_date || '—'} · Slug: ${previewDetail.slug}`
            : undefined
        }
        badge={
          previewDetail ? (
            <AdminBadge
              tone={(STATUS_META[previewDetail.status] || STATUS_META.draft).tone}
              dot
              size="xs"
            >
              {(STATUS_META[previewDetail.status] || STATUS_META.draft).label}
            </AdminBadge>
          ) : undefined
        }
        footer={
          previewDetail && (
            <>
              {previewDetail.status === 'published' && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    window.open(`/hotspots/${previewDetail.id}`, '_blank', 'noopener,noreferrer')
                  }
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  前台打开
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const target = previewDetail;
                  setPreviewId(null);
                  openSingleRework(target);
                }}
              >
                <Sparkles className="w-3.5 h-3.5" />
                返稿精修
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  handleQuickToggleStatus(
                    previewDetail,
                    previewDetail.status === 'published' ? 'hide' : 'publish',
                  )
                }
              >
                {previewDetail.status === 'published' ? '隐藏' : '立即发布'}
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  const targetId = previewDetail.id;
                  setPreviewId(null);
                  navigate(`/admin/hotspots/${targetId}/edit`);
                }}
              >
                <Pencil className="w-3.5 h-3.5" />
                进入编辑器
              </Button>
            </>
          )
        }
      >
        {previewLoading || !previewDetail ? (
          <div className="space-y-3 py-4">
            <div className="h-6 w-2/3 rounded skeleton" />
            <div className="h-20 rounded-xl skeleton" />
            <div className="h-64 rounded-xl skeleton" />
          </div>
        ) : (
          <div className="space-y-5">
            {/* Meta pills */}
            <div className="flex flex-wrap items-center gap-2">
              {previewDetail.primary_category && (
                <AdminBadge tone="sky">{previewDetail.primary_category}</AdminBadge>
              )}
              {previewDetail.series_title && (
                <AdminBadge tone="indigo">
                  <BookOpen className="w-3 h-3" />
                  {previewDetail.series_title}
                  {previewDetail.lesson_order ? ` · 第${previewDetail.lesson_order}讲` : ''}
                </AdminBadge>
              )}
              <AdminBadge tone="slate">
                <Flame className="w-3 h-3 text-amber-500" />
                热度 {Math.round(previewDetail.heat_score ?? 0)}
              </AdminBadge>
              {typeof previewDetail.review_score === 'number' && (
                <AdminBadge tone={reviewScoreTone(previewDetail.review_score)}>
                  评审 {Math.round(previewDetail.review_score)} 分
                </AdminBadge>
              )}
              <AdminBadge tone="slate">
                <Calendar className="w-3 h-3" />
                {formatShortDateTime(previewDetail.published_at)}
              </AdminBadge>
            </div>

            {/* Tags */}
            {resolveDisplayTags(previewDetail).length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {resolveDisplayTags(previewDetail).map((tag) => (
                  <span
                    key={tag}
                    className="px-2 py-0.5 rounded-md text-xs bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-slate-700/70"
                  >
                    #{tag}
                  </span>
                ))}
              </div>
            )}

            {/* Summary */}
            {previewDetail.summary && (
              <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 p-4">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                  核心摘要
                </div>
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  {previewDetail.summary}
                </p>
              </div>
            )}

            {/* Sources */}
            {(previewDetail.sources?.length || 0) > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  参考来源 ({previewDetail.sources!.length})
                </div>
                <div className="space-y-1.5">
                  {previewDetail.sources!.slice(0, 8).map((src) => (
                    <a
                      key={src.id}
                      href={src.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-sky-300 dark:hover:border-sky-500/40 text-xs transition-colors no-underline hover:no-underline"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                          {src.original_title || src.source_name || src.source_url}
                        </div>
                        <div className="text-[11px] text-slate-400 truncate">
                          {src.source_domain || src.source_type}
                        </div>
                      </div>
                      <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    </a>
                  ))}
                </div>
              </div>
            )}

            {/* Markdown preview excerpt */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  正文概览
                </span>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {(previewDetail.analysis_md || '').length.toLocaleString()} 字符
                </span>
              </div>
              <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-slate-700 dark:text-slate-300 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 p-4 max-h-96 overflow-y-auto custom-scrollbar">
                {(previewDetail.analysis_md || '暂无正文内容').slice(0, 4000)}
                {(previewDetail.analysis_md || '').length > 4000 ? '\n\n…（进入编辑器查看完整正文）' : ''}
              </pre>
            </div>
          </div>
        )}
      </AdminSlideOver>

      {/* Rework Modal (Portal-mounted via AdminModal) */}
      <AdminModal
        open={Boolean(reworkTarget || (reworkBatchIds && reworkBatchIds.length > 0))}
        onClose={closeReworkModal}
        title={reworkBatchIds ? `批量入炉精修（${reworkBatchIds.length} 篇）` : '提交返稿精修 / 彻底回炉'}
        subtitle={
          reworkBatchIds
            ? `已选中 ${reworkBatchIds.length} 篇热点，将按高优先级加入流水线精修队列`
            : reworkTarget
              ? `#${reworkTarget.id} · ${reworkTarget.title}`
              : undefined
        }
        size="md"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={reworkSubmitting}
              onClick={closeReworkModal}
            >
              取消
            </Button>
            <Button
              type="submit"
              form="hotspot-rework-form"
              size="sm"
              disabled={reworkSubmitting}
            >
              {reworkSubmitting
                ? '提交中…'
                : reworkMode === 'admin_full_rework'
                  ? '确认彻底回炉'
                  : '确认入队精修'}
            </Button>
          </>
        }
      >
        <form id="hotspot-rework-form" onSubmit={handleSubmitRework} className="space-y-4">
          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              处理模式
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setReworkMode('admin_polish')}
                className={`rounded-xl border p-3 text-left transition-colors ${
                  reworkMode === 'admin_polish'
                    ? 'border-sky-500 bg-sky-50/80 dark:bg-sky-500/15'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  返稿精修（推荐）
                </div>
                <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  基于现有正文定向打磨实例推演、补图增表与去八股，保留原 ID 与链接原地替换。
                </div>
              </button>

              <button
                type="button"
                onClick={() => setReworkMode('admin_full_rework')}
                className={`rounded-xl border p-3 text-left transition-colors ${
                  reworkMode === 'admin_full_rework'
                    ? 'border-amber-500 bg-amber-50/80 dark:bg-amber-500/15'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  彻底回炉重造
                </div>
                <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  重新联网调研、重写蓝图并生成全新多型 SVG 图表，达 85+ 分后原地替换。
                </div>
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="rework-instruction-input"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              修改意见 / 重点方向（可选）
            </label>
            <textarea
              id="rework-instruction-input"
              rows={4}
              value={reworkInstruction}
              onChange={(e) => setReworkInstruction(e.target.value)}
              placeholder="例如：补充一个带具体数值的 Worked Example；增加一张架构对比 SVG；去掉结尾套话…"
              className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
            />
          </div>
        </form>
      </AdminModal>

      {confirmDialog}
    </div>
  );
};

export default HotspotManager;
