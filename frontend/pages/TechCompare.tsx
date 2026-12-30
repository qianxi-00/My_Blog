import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  Award,
  BookOpen,
  Bot,
  Check,
  Code2,
  Compass,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FlaskConical,
  GraduationCap,
  Layers,
  Microscope,
  Pin,
  Plus,
  RefreshCw,
  Scale,
  Search,
  Share2,
  Shuffle,
  Sparkles,
  Table2,
  Tag as TagIcon,
  Trash2,
  X,
} from 'lucide-react';
import api from '../api/config';
import { useToast } from '../components/Toast';
import { copyToClipboard, formatCompactNumber } from '../utils/helpers';
import { usePageMeta } from '../utils/pageMeta';
import * as m from 'motion/react-m';
import { RollingNumber, SpotlightCard, SPRING_TABS, useMotion } from '../components/motion';
import {
  ALL_COMPARE_PRESETS,
  ARTICLE_RADAR_AXES,
  COMPARE_PRESETS,
  CONTENDER_PALETTE,
  CompareCatalogItem,
  CompareMatrixItem,
  CompareMatrixPayload,
  ComparePreset,
  ComparePresetId,
  RADAR_AXES,
  buildPoroVerdictPrompt,
  computeRadarPolygonPoints,
  exportMatrixToMarkdown,
  exportPresetToMarkdown,
  getComparePreset,
  isComparePresetId,
  parseCompareIdsParam,
  pointsToSvgString,
  serializeCompareIdsParam,
} from '../utils/comparePresets';
import {
  buildCompareLatexBooktabs,
  downloadCompareMarkdownReport,
  pinCompareToWorkspaceMemo,
  type CompareExportInput,
} from '../utils/academicExport';

type ArenaMode = 'preset' | 'matrix';
type CatalogKindFilter = 'all' | 'article' | 'curriculum' | 'hotspot';

interface RadarSeriesItem {
  id: string;
  label: string;
  color: string;
  values: number[];
}

interface CompareRadarSvgProps {
  title: string;
  subtitle?: string;
  axes: ReadonlyArray<{ key: string; label: string; shortLabel: string }>;
  series: ReadonlyArray<RadarSeriesItem>;
}

const CompareRadarSvg: React.FC<CompareRadarSvgProps> = ({
  title,
  subtitle,
  axes,
  series,
}) => {
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const size = 320;
  const cx = size / 2;
  const cy = size / 2;
  const maxR = 104;
  const ringLevels = [20, 40, 60, 80, 100];

  const axisSpokes = useMemo(() => {
    const ones = axes.map(() => 100);
    return computeRadarPolygonPoints(ones, cx, cy, maxR);
  }, [axes, cx, cy, maxR]);

  const labelPoints = useMemo(() => {
    const ones = axes.map(() => 100);
    return computeRadarPolygonPoints(ones, cx, cy, maxR + 26);
  }, [axes, cx, cy, maxR]);

  return (
    <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
            <Scale className="w-4 h-4 text-primary-500" />
            {title}
          </h3>
          {subtitle && (
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>
          )}
        </div>
        {focusedId && (
          <button
            type="button"
            onClick={() => setFocusedId(null)}
            className="text-[11px] font-medium text-primary-600 dark:text-primary-400 hover:underline"
          >
            显示全部叠加
          </button>
        )}
      </div>

      {/* 交互图例：点击可高亮单条路线 */}
      <div className="flex flex-wrap gap-1.5 mb-3">
        {series.map((s) => {
          const isDimmed = focusedId !== null && focusedId !== s.id;
          const isActive = focusedId === s.id;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => setFocusedId((prev) => (prev === s.id ? null : s.id))}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-all ${
                isActive
                  ? 'border-slate-900 dark:border-white bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                  : isDimmed
                    ? 'border-slate-200 dark:border-slate-800 text-slate-400 dark:text-slate-600 opacity-60'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-600'
              }`}
            >
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: s.color }}
              />
              <span className="truncate max-w-[140px]">{s.label}</span>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-[minmax(0,300px)_1fr] gap-4 items-center">
        <div className="flex justify-center">
          <svg
            viewBox={`0 0 ${size} ${size}`}
            className="w-full max-w-[290px] h-auto overflow-visible"
            role="img"
            aria-label={title}
            data-compare-radar="1"
          >
            {/* 同心五边形刻度网 */}
            {ringLevels.map((lvl) => {
              const pts = computeRadarPolygonPoints(
                axes.map(() => lvl),
                cx,
                cy,
                maxR,
              );
              return (
                <polygon
                  key={lvl}
                  points={pointsToSvgString(pts)}
                  fill="none"
                  className={
                    lvl === 100
                      ? 'stroke-slate-300 dark:stroke-slate-700'
                      : 'stroke-slate-200/80 dark:stroke-slate-800'
                  }
                  strokeWidth={lvl === 100 ? 1.2 : 0.9}
                  strokeDasharray={lvl === 100 ? undefined : '3 3'}
                />
              );
            })}

            {/* 轴线 */}
            {axisSpokes.map((pt, idx) => (
              <line
                key={axes[idx].key}
                x1={cx}
                y1={cy}
                x2={pt.x}
                y2={pt.y}
                className="stroke-slate-200 dark:stroke-slate-800"
                strokeWidth="1"
              />
            ))}

            {/* 中心参考分值 */}
            {[40, 80].map((lvl) => (
              <text
                key={lvl}
                x={cx + 4}
                y={cy - (lvl / 100) * maxR + 3}
                className="fill-slate-400 dark:fill-slate-500 text-[9px] font-mono"
              >
                {lvl}
              </text>
            ))}

            {/* 方案叠加多边形 */}
            {series.map((s) => {
              const pts = computeRadarPolygonPoints(s.values, cx, cy, maxR);
              const isDimmed = focusedId !== null && focusedId !== s.id;
              const isHighlighted = focusedId === s.id;
              return (
                <g key={s.id} style={{ opacity: isDimmed ? 0.16 : 1 }} className="transition-opacity">
                  <polygon
                    points={pointsToSvgString(pts)}
                    fill={s.color}
                    fillOpacity={isHighlighted ? 0.28 : 0.14}
                    stroke={s.color}
                    strokeWidth={isHighlighted ? 2.6 : 2}
                    strokeLinejoin="round"
                  />
                  {pts.map((p, idx) => (
                    <circle
                      key={`${s.id}-${idx}`}
                      cx={p.x}
                      cy={p.y}
                      r={isHighlighted ? 4 : 3}
                      fill={s.color}
                      stroke="#ffffff"
                      strokeWidth="1.2"
                    >
                      <title>{`${s.label} · ${axes[idx].label}: ${p.value}/100`}</title>
                    </circle>
                  ))}
                </g>
              );
            })}

            {/* 外圈维度中文标签 */}
            {labelPoints.map((pt, idx) => {
              const cos = Math.cos(pt.angle);
              const anchor = Math.abs(cos) < 0.2 ? 'middle' : cos > 0 ? 'start' : 'end';
              return (
                <text
                  key={axes[idx].key}
                  x={pt.x}
                  y={pt.y + 4}
                  textAnchor={anchor}
                  className="fill-slate-700 dark:fill-slate-300 text-[11px] font-medium"
                >
                  {axes[idx].label}
                </text>
              );
            })}
          </svg>
        </div>

        {/* 右侧精准数值对比条 */}
        <div className="space-y-3 min-w-0">
          {axes.map((axis, axisIdx) => {
            const maxInAxis = Math.max(1, ...series.map((s) => s.values[axisIdx] ?? 0));
            return (
              <div key={axis.key} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    {axis.label}
                  </span>
                  <span className="text-[11px] font-mono text-slate-400">0–100</span>
                </div>
                <div className="space-y-1">
                  {series.map((s) => {
                    const val = s.values[axisIdx] ?? 0;
                    const isLeader = series.length > 1 && val === maxInAxis;
                    return (
                      <div key={s.id} className="flex items-center gap-2 text-[11px]">
                        <span className="w-20 sm:w-24 truncate text-slate-500 dark:text-slate-400 shrink-0">
                          {s.label}
                        </span>
                        <div className="flex-1 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{ width: `${val}%`, backgroundColor: s.color }}
                          />
                        </div>
                        <span
                          className={`w-8 text-right font-mono tabular-nums shrink-0 ${
                            isLeader
                              ? 'font-semibold text-slate-900 dark:text-white'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {val}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

const KIND_BADGE: Record<CompareCatalogItem['kind'], { label: string; cls: string }> = {
  article: {
    label: '原创文章',
    cls: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800/70',
  },
  curriculum: {
    label: '教学专栏',
    cls: 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/50 dark:text-violet-300 dark:border-violet-800/70',
  },
  hotspot: {
    label: 'AI 热点',
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/70',
  },
};

const TechCompare: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { showToast } = useToast();
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isMotionOff = effectiveLevel === 'off';

  // 解析 URL 初始态：若带 ?ids=... 则直达自由 PK 台，否则展示 8 大巅峰预设（2×4 对称满格）
  const initialIds = useMemo(() => parseCompareIdsParam(searchParams.get('ids')), [searchParams]);
  const initialPresetId: ComparePresetId = useMemo(() => {
    const raw = searchParams.get('preset');
    return isComparePresetId(raw) ? raw : COMPARE_PRESETS[0].id;
  }, [searchParams]);

  const [mode, setMode] = useState<ArenaMode>(() => (initialIds.length > 0 ? 'matrix' : 'preset'));
  const [activePresetId, setActivePresetId] = useState<ComparePresetId>(initialPresetId);
  const [selectedIds, setSelectedIds] = useState<string[]>(initialIds);

  // 站内文章目录与横向对比矩阵状态
  const [catalog, setCatalog] = useState<CompareCatalogItem[]>([]);
  const [catalogCounts, setCatalogCounts] = useState<{
    total: number;
    article: number;
    curriculum: number;
    hotspot: number;
  } | null>(null);
  const [catalogLoading, setCatalogLoading] = useState<boolean>(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [kindFilter, setKindFilter] = useState<CatalogKindFilter>('all');

  const [matrixData, setMatrixData] = useState<CompareMatrixPayload | null>(null);
  const [matrixLoading, setMatrixLoading] = useState<boolean>(false);
  const [matrixError, setMatrixError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const activePreset: ComparePreset = useMemo(
    () => getComparePreset(activePresetId),
    [activePresetId],
  );

  // 动态路由级 SEO <title> / Description / OG 同步
  usePageMeta({
    title: mode === 'matrix' ? '站内文章自由 PK 矩阵' : `${activePreset.title} · AI 架构对决`,
    description:
      mode === 'matrix'
        ? '跨站内原创长文与前沿论文的交互式多维指标横向 PK 对比矩阵与雷达图分析。'
        : activePreset.tagline || 'AI 核心架构、优化器与推理引擎五维工程权衡雷达与选型裁决台。',
  });

  // 同步外部 URL 变化（例如浏览器前进/后退）
  useEffect(() => {
    const urlIds = parseCompareIdsParam(searchParams.get('ids'));
    const urlPreset = searchParams.get('preset');
    if (urlIds.length > 0) {
      setMode('matrix');
      setSelectedIds((prev) =>
        prev.join(',') === urlIds.join(',') ? prev : urlIds,
      );
    } else if (isComparePresetId(urlPreset)) {
      setMode('preset');
      setActivePresetId(urlPreset);
    }
  }, [searchParams]);

  // 更新 URL 参数辅助函数
  const syncUrl = useCallback(
    (nextMode: ArenaMode, presetId: ComparePresetId, ids: string[]) => {
      const next = new URLSearchParams();
      if (nextMode === 'matrix' && ids.length > 0) {
        next.set('ids', serializeCompareIdsParam(ids));
      } else {
        next.set('preset', presetId);
      }
      setSearchParams(next, { replace: true });
    },
    [setSearchParams],
  );

  // 拉取可对比站内高价值目录（一次缓存，预设关联与自由 PK 共享）
  const loadCatalog = useCallback(async () => {
    setCatalogLoading(true);
    setCatalogError(null);
    try {
      const resp = await api.get<{
        items: CompareCatalogItem[];
        counts: { total: number; article: number; curriculum: number; hotspot: number };
      }>('/compare/catalog');
      setCatalog(Array.isArray(resp.data?.items) ? resp.data.items : []);
      setCatalogCounts(resp.data?.counts ?? null);
    } catch {
      setCatalogError('目录加载失败，请稍后重试');
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  // 自由 PK 模式下：选中 >= 2 篇（或 URL 传入 >= 1 篇）时拉取对比矩阵
  const idsQueryString = useMemo(() => serializeCompareIdsParam(selectedIds), [selectedIds]);

  const loadMatrix = useCallback(async (idsParam: string) => {
    if (!idsParam) {
      setMatrixData(null);
      setMatrixError(null);
      return;
    }
    setMatrixLoading(true);
    setMatrixError(null);
    try {
      const resp = await api.get<CompareMatrixPayload>('/compare/matrix', {
        params: { ids: idsParam },
      });
      setMatrixData(resp.data);
    } catch {
      setMatrixError('横向矩阵拉取失败，请检查所选文章或稍后重试');
    } finally {
      setMatrixLoading(false);
    }
  }, []);

  useEffect(() => {
    if (mode !== 'matrix') return;
    if (!idsQueryString) {
      setMatrixData(null);
      return;
    }
    void loadMatrix(idsQueryString);
  }, [mode, idsQueryString, loadMatrix]);

  const handleSelectPreset = (id: ComparePresetId) => {
    setActivePresetId(id);
    setMode('preset');
    syncUrl('preset', id, selectedIds);
  };

  const handleSwitchMode = (nextMode: ArenaMode) => {
    setMode(nextMode);
    if (nextMode === 'matrix') {
      // 若尚未选文章且目录已就绪，自动预挑前 2 篇热门文章让用户立刻看到对比效果
      if (selectedIds.length === 0 && catalog.length >= 2) {
        const starters = catalog.slice(0, 2).map((c) => c.uid);
        setSelectedIds(starters);
        syncUrl('matrix', activePresetId, starters);
        return;
      }
      syncUrl('matrix', activePresetId, selectedIds);
    } else {
      syncUrl('preset', activePresetId, selectedIds);
    }
  };

  const toggleCandidate = (uid: string) => {
    setSelectedIds((prev) => {
      let next: string[];
      if (prev.includes(uid)) {
        next = prev.filter((id) => id !== uid);
      } else {
        if (prev.length >= 4) {
          showToast('最多同时并排对比 4 篇文章，请先移除 1 篇', 'info');
          return prev;
        }
        next = [...prev, uid];
      }
      syncUrl('matrix', activePresetId, next);
      return next;
    });
  };

  const handleRandomBattle = () => {
    if (catalog.length < 2) return;
    const pool = [...catalog.slice(0, Math.min(40, catalog.length))];
    const picked: string[] = [];
    while (picked.length < 3 && pool.length > 0) {
      const idx = Math.floor(Math.random() * pool.length);
      picked.push(pool.splice(idx, 1)[0].uid);
    }
    setSelectedIds(picked);
    setMode('matrix');
    syncUrl('matrix', activePresetId, picked);
  };

  const handleCopyMarkdown = async () => {
    const md =
      mode === 'preset'
        ? exportPresetToMarkdown(activePreset)
        : exportMatrixToMarkdown(matrixData?.items || [], matrixData?.comparison);
    if (!md) {
      showToast('请先选择至少 1 篇文章后再导出', 'info');
      return;
    }
    const ok = await copyToClipboard(md);
    if (ok) {
      setCopiedKey('md');
      showToast('已复制 Markdown 选型对比表，可直接粘贴到文档/飞书/GitHub', 'success');
      window.setTimeout(() => setCopiedKey(null), 1800);
    } else {
      showToast('复制失败，请检查浏览器剪贴板权限', 'error');
    }
  };

  const buildCurrentExportInput = (): CompareExportInput | null => {
    if (mode === 'preset') {
      return { mode: 'preset', preset: activePreset };
    }
    const items = matrixData?.items || [];
    if (items.length === 0) return null;
    return { mode: 'matrix', items, comparison: matrixData?.comparison };
  };

  const handleCopyLatexBooktabs = async () => {
    const input = buildCurrentExportInput();
    const tex = input ? buildCompareLatexBooktabs(input) : '';
    if (!tex) {
      showToast('请先选择至少 1 篇文章后再导出 LaTeX', 'info');
      return;
    }
    const ok = await copyToClipboard(tex);
    if (ok) {
      setCopiedKey('latex');
      showToast('已复制 Overleaf booktabs 三线表，可直接粘贴到论文 LaTeX 源码', 'success');
      window.setTimeout(() => setCopiedKey(null), 1800);
    } else {
      showToast('复制失败，请检查浏览器剪贴板权限', 'error');
    }
  };

  const handleDownloadMarkdownReport = () => {
    const input = buildCurrentExportInput();
    if (!input || !downloadCompareMarkdownReport(input)) {
      showToast('请先选择至少 1 篇文章后再导出 .md 报告', 'info');
      return;
    }
    showToast('已下载含选型结论摘要的 Markdown 对比报告 (.md)', 'success');
  };

  const handlePinToWorkspace = () => {
    const input = buildCurrentExportInput();
    if (!input) {
      showToast('请先选择至少 1 篇文章后再存入备忘', 'info');
      return;
    }
    const res = pinCompareToWorkspaceMemo(input);
    if (res.status === 'duplicate') {
      showToast('该对比备忘已存在于 /workspace 笔记仓，无需重复保存', 'info');
    } else if (res.status === 'added') {
      showToast('已钉入 /workspace 第二大脑备忘仓，可随时回顾或转为闪卡', 'success');
    } else {
      showToast('当前无可保存内容', 'info');
    }
  };

  const handleCopyShareLink = async () => {
    const query =
      mode === 'matrix' && idsQueryString
        ? `?ids=${encodeURIComponent(idsQueryString)}`
        : `?preset=${encodeURIComponent(activePresetId)}`;
    const shareUrl = `${window.location.origin}/compare${query}`;
    const ok = await copyToClipboard(shareUrl);
    if (ok) {
      setCopiedKey('url');
      showToast('已复制对决分享链接', 'success');
      window.setTimeout(() => setCopiedKey(null), 1800);
    }
  };

  const handleAskPoroVerdict = () => {
    const question =
      mode === 'preset'
        ? buildPoroVerdictPrompt('preset', { preset: activePreset })
        : buildPoroVerdictPrompt('matrix', { items: matrixData?.items || [] });
    window.dispatchEvent(new CustomEvent('poro-ask', { detail: { question } }));
    showToast('已将当前对决维度发给小魄罗，请查看右下角 AI 裁决', 'info');
  };

  // 为当前预设匹配站内关联深度文章（点击可直接一键送入自由 PK 台）
  const presetRelatedCatalog = useMemo(() => {
    if (catalog.length === 0) return [];
    const kws = activePreset.searchKeywords.map((k) => k.toLowerCase());
    const scored = catalog
      .map((item) => {
        const hay = `${item.title} ${item.summary} ${item.tags.join(' ')} ${item.series_title || ''}`.toLowerCase();
        let score = 0;
        for (const kw of kws) {
          if (hay.includes(kw)) score += 1;
        }
        return { item, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || (b.item.review_score || 0) - (a.item.review_score || 0));
    return scored.slice(0, 4).map((x) => x.item);
  }, [catalog, activePreset]);

  const handleSendRelatedToPk = () => {
    if (presetRelatedCatalog.length < 2) return;
    const uids = presetRelatedCatalog.slice(0, 3).map((x) => x.uid);
    setSelectedIds(uids);
    setMode('matrix');
    syncUrl('matrix', activePresetId, uids);
  };

  // 自由 PK 目录本地极速搜索过滤
  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return catalog.filter((item) => {
      if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
      if (!q) return true;
      const hay = `${item.title} ${item.summary} ${item.category} ${item.tags.join(' ')} ${item.series_title || ''} ${item.uid}`.toLowerCase();
      return hay.includes(q);
    });
  }, [catalog, kindFilter, searchQuery]);

  const selectedCatalogMap = useMemo(() => {
    const map = new Map<string, CompareCatalogItem>();
    for (const c of catalog) map.set(c.uid, c);
    return map;
  }, [catalog]);

  // 预设模式雷达系列
  const presetRadarSeries: RadarSeriesItem[] = useMemo(
    () =>
      activePreset.contenders.map((c) => ({
        id: c.id,
        label: c.shortName,
        color: c.color,
        values: RADAR_AXES.map((axis) => c.radar[axis.key]),
      })),
    [activePreset],
  );

  // 自由 PK 模式雷达系列
  const matrixRadarSeries: RadarSeriesItem[] = useMemo(() => {
    const items = matrixData?.items || [];
    return items.map((it, idx) => ({
      id: it.uid,
      label: it.title.length > 14 ? `${it.title.slice(0, 14)}…` : it.title,
      color: CONTENDER_PALETTE[idx % CONTENDER_PALETTE.length],
      values: ARTICLE_RADAR_AXES.map((axis) => it.radar[axis.key] ?? 0),
    }));
  }, [matrixData]);

  const matrixItems: CompareMatrixItem[] = matrixData?.items || [];

  return (
    <div className="min-h-screen bg-slate-50/70 dark:bg-slate-950 pb-20">
      {/* 顶部 Hero 与双模式切换 */}
      <section className="border-b border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-slate-900/60">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
            <div className="space-y-2 min-w-0">
              <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200/70 dark:border-slate-700/70">
                <Scale className="w-3.5 h-3.5 text-primary-500" />
                <span>Architecture & Paper Battle Matrix</span>
                {catalogCounts && (
                  <span className="text-slate-400 dark:text-slate-500">
                    · 已接入 <RollingNumber value={catalogCounts.total} /> 篇精选候选
                  </span>
                )}
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                AI 架构与论文横向对决引擎
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 max-w-3xl leading-relaxed">
                将 2026 八大核心 AI 技术路线（2×4 满格方阵）与站内硬核原创 / 56 讲专栏 / 高分论文精读置于同一张结构化选型矩阵，
                以五维雷达图、工程权衡表与一手信源直击选型边界。
              </p>
            </div>

            {/* 模式切换 */}
            <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 self-start lg:self-auto shrink-0">
              <button
                type="button"
                onClick={() => handleSwitchMode('preset')}
                className={`relative inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium transition-all ${
                  mode === 'preset'
                    ? 'text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {mode === 'preset' && (
                  <m.span layoutId={allowSpringLayout ? 'compare-mode-tab' : undefined} transition={isMotionOff ? { duration: 0 } : SPRING_TABS} aria-hidden="true" className="absolute inset-0 rounded-lg bg-white dark:bg-slate-900 shadow-sm" />
                )}
                <Award className="relative z-10 w-4 h-4 text-amber-500" />
                <span className="relative z-10">8 大巅峰路线对决</span>
              </button>
              <button
                type="button"
                onClick={() => handleSwitchMode('matrix')}
                className={`relative inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium transition-all ${
                  mode === 'matrix'
                    ? 'text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {mode === 'matrix' && (
                  <m.span layoutId={allowSpringLayout ? 'compare-mode-tab' : undefined} transition={isMotionOff ? { duration: 0 } : SPRING_TABS} aria-hidden="true" className="absolute inset-0 rounded-lg bg-white dark:bg-slate-900 shadow-sm" />
                )}
                <Layers className="relative z-10 w-4 h-4 text-primary-500" />
                <span className="relative z-10">站内文章自由 PK</span>
                {selectedIds.length > 0 && (
                  <span className="relative z-10 ml-0.5 px-1.5 py-0.5 text-[10px] font-mono rounded-full bg-primary-100 dark:bg-primary-900/60 text-primary-700 dark:text-primary-300">
                    {selectedIds.length}
                  </span>
                )}
              </button>
            </div>
          </div>
        </div>
      </section>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 space-y-6">
        {/* ================================================================ */}
        {/* 模式 1：8 大 2026 巅峰技术路线一键对决预设（2×4 对称满格）          */}
        {/* ================================================================ */}
        {mode === 'preset' && (
          <>
            {/* 2×4 = 8 大对称预设导航卡片 */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3" data-compare-preset-grid="2x4">
              {ALL_COMPARE_PRESETS.map((preset, idx) => {
                const active = preset.id === activePreset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectPreset(preset.id)}
                    className={`text-left rounded-xl p-3 border transition-all min-w-0 ${
                      active
                        ? 'border-primary-500 bg-primary-50/70 dark:bg-primary-950/35 shadow-sm ring-1 ring-primary-500/20'
                        : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/60 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px] font-mono text-slate-400 dark:text-slate-500">
                      <span>0{idx + 1}</span>
                      <span className="truncate">{preset.category}</span>
                    </div>
                    <div
                      className={`mt-1 text-xs sm:text-sm font-semibold truncate ${
                        active
                          ? 'text-primary-700 dark:text-primary-300'
                          : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {preset.title}
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {preset.contenders.map((c) => c.shortName).join(' vs ')}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* 当前预设头部裁决 + 操作条 */}
            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 sm:p-6 space-y-4">
              <div className="flex flex-col gap-3">
                <div className="space-y-1.5 min-w-0 w-full">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                      {activePreset.category}
                    </span>
                    <span className="text-xs font-mono text-slate-400 min-w-0 break-words">
                      {activePreset.tagline}
                    </span>
                  </div>
                  <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white min-w-0 break-words">
                    {activePreset.title}
                  </h2>
                </div>

                {/* 动作按钮组 */}
                <div className="flex flex-wrap items-center gap-2 w-full min-w-0 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                  <button
                    type="button"
                    onClick={handleAskPoroVerdict}
                    data-poro-verdict="1"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium bg-slate-900 hover:bg-slate-800 text-white dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100 transition-colors shadow-sm"
                  >
                    <Bot className="w-4 h-4" />
                    <span>让小魄罗深度裁决选型边界</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyMarkdown}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    {copiedKey === 'md' ? (
                      <Check className="w-4 h-4 text-emerald-500" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                    <span>导出 Markdown</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyLatexBooktabs}
                    data-compare-action="copy-latex"
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-medium border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/70 dark:hover:bg-indigo-950/70 transition-colors"
                  >
                    {copiedKey === 'latex' ? (
                      <Check className="w-4 h-4 text-emerald-500" />
                    ) : (
                      <FileText className="w-4 h-4" />
                    )}
                    <span>📄 复制 LaTeX 三线表 (booktabs)</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadMarkdownReport}
                    data-compare-action="download-md"
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    <Download className="w-4 h-4" />
                    <span>⬇ 导出对比 .md</span>
                  </button>
                  <button
                    type="button"
                    onClick={handlePinToWorkspace}
                    data-compare-action="pin-workspace"
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-medium border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100/70 dark:hover:bg-amber-950/70 transition-colors"
                  >
                    <Pin className="w-4 h-4" />
                    <span>📌 存入 /workspace 备忘</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyShareLink}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    {copiedKey === 'url' ? (
                      <Check className="w-4 h-4 text-emerald-500" />
                    ) : (
                      <Share2 className="w-4 h-4" />
                    )}
                    <span>分享链接</span>
                  </button>
                  {activePreset.labPresetId && (
                    <Link
                      to={`/lab?preset=${activePreset.labPresetId}`}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-medium border border-primary-200 dark:border-primary-800/70 bg-primary-50/70 dark:bg-primary-950/40 text-primary-700 dark:text-primary-300 hover:bg-primary-100/70 dark:hover:bg-primary-950/70 transition-colors"
                    >
                      <FlaskConical className="w-4 h-4" />
                      <span>去实验室仿真</span>
                    </Link>
                  )}
                  {activePreset.ctaLink && (
                    <Link
                      to={activePreset.ctaLink.to}
                      data-compare-cta-link="1"
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-medium border border-violet-200 dark:border-violet-800/70 bg-violet-50/70 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 hover:bg-violet-100/70 dark:hover:bg-violet-950/70 transition-colors"
                    >
                      {activePreset.ctaLink.variant === 'inspector' ? (
                        <Microscope className="w-4 h-4" />
                      ) : (
                        <Compass className="w-4 h-4" />
                      )}
                      <span>{activePreset.ctaLink.label}</span>
                    </Link>
                  )}
                </div>
              </div>

              {/* 架构师一句话裁决 */}
              <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-900/70 bg-emerald-50/60 dark:bg-emerald-950/30 px-4 py-3 flex items-start gap-2.5">
                <Sparkles className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                  <span className="font-semibold text-emerald-800 dark:text-emerald-300 mr-1.5">
                    2026 选型裁决：
                  </span>
                  {activePreset.verdict}
                </p>
              </div>
            </div>

            {/* 五维 SVG 雷达图 + 选手定位卡片 */}
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
              <div className="xl:col-span-7">
                <CompareRadarSvg
                  title="五维工程能力雷达图"
                  subtitle="点击上方图例可单独聚焦某条技术路线（收敛效率 / 显存友好 / 实现简洁 / 扩展上限 / 工程成熟度）"
                  axes={RADAR_AXES}
                  series={presetRadarSeries}
                />
              </div>

              <div className="xl:col-span-5 space-y-3">
                {activePreset.contenders.map((c) => (
                  <div
                    key={c.id}
                    className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-3 h-3 rounded-full shrink-0"
                          style={{ backgroundColor: c.color }}
                        />
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {c.name}
                        </h3>
                      </div>
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                        {c.badge}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {c.positioning}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-[11px]">
                      <div className="rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 px-2.5 py-1.5 text-emerald-800 dark:text-emerald-300">
                        <span className="font-semibold">最佳适用：</span>
                        {c.bestFor}
                      </div>
                      <div className="rounded-lg bg-rose-50/70 dark:bg-rose-950/30 px-2.5 py-1.5 text-rose-800 dark:text-rose-300">
                        <span className="font-semibold">慎用边界：</span>
                        {c.avoidWhen}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* 硬核工程维度横向对比表 */}
            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 overflow-hidden">
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Table2 className="w-4 h-4 text-primary-500" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    核心工程维度横向矩阵
                  </h3>
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  ★ 标记该维度占优路线
                </span>
              </div>
              <div className="overflow-x-auto">
                <table
                  className={`w-full text-left border-collapse ${
                    activePreset.contenders.length >= 4 ? 'min-w-[820px]' : 'min-w-[680px]'
                  }`}
                >
                  <thead>
                    <tr className="bg-slate-50/90 dark:bg-slate-800/60 border-b border-slate-200/80 dark:border-slate-800">
                      <th className="py-3 px-4 text-xs font-semibold text-slate-500 dark:text-slate-400 w-40">
                        对比维度
                      </th>
                      {activePreset.contenders.map((c) => (
                        <th key={c.id} className="py-3 px-4 text-xs font-semibold text-slate-900 dark:text-white">
                          <div className="flex items-center gap-2">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: c.color }}
                            />
                            <span>{c.name}</span>
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/80 text-xs sm:text-[13px]">
                    {activePreset.dimensions.map((dim) => (
                      <tr
                        key={dim.key}
                        className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30 transition-colors"
                      >
                        <td className="py-3.5 px-4 font-medium text-slate-700 dark:text-slate-300 align-top">
                          {dim.label}
                        </td>
                        {activePreset.contenders.map((c) => {
                          const isWinner = dim.winnerIds?.includes(c.id);
                          return (
                            <td
                              key={c.id}
                              className={`py-3.5 px-4 align-top leading-relaxed ${
                                isWinner
                                  ? 'text-slate-900 dark:text-white bg-emerald-50/35 dark:bg-emerald-950/15'
                                  : 'text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              <div className="flex items-start gap-1.5">
                                {isWinner && (
                                  <span
                                    className="text-emerald-600 dark:text-emerald-400 font-bold shrink-0"
                                    title="该维度占优"
                                  >
                                    ★
                                  </span>
                                )}
                                <span>{dim.values[c.id] || '—'}</span>
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* 站内关联深度精读 → 一键送入自由 PK 台 */}
            {presetRelatedCatalog.length > 0 && (
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <BookOpen className="w-4 h-4 text-primary-500" />
                      站内关联深度文章（实时匹配）
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      基于本路线关键词从站内原创与专栏自动检索，可一键拉入自由 PK 台比对公式/代码/信源
                    </p>
                  </div>
                  {presetRelatedCatalog.length >= 2 && (
                    <button
                      type="button"
                      onClick={handleSendRelatedToPk}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-primary-600 hover:bg-primary-700 text-white transition-colors"
                    >
                      <Layers className="w-3.5 h-3.5" />
                      <span>一键送入自由 PK 台对比</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {presetRelatedCatalog.map((item) => {
                    const badge = KIND_BADGE[item.kind];
                    return (
                      <SpotlightCard
                        key={item.uid}
                        className="rounded-xl border border-slate-200/70 dark:border-slate-800 p-3 flex items-start justify-between gap-3 hover:border-primary-300 dark:hover:border-primary-800 transition-colors"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium border ${badge.cls}`}>
                              {badge.label}
                            </span>
                            <span className="text-[11px] font-mono text-slate-400">{item.uid}</span>
                            {item.review_score && (
                              <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                                {item.review_score}分
                              </span>
                            )}
                          </div>
                          <Link
                            to={item.url}
                            className="block text-sm font-medium text-slate-900 dark:text-white hover:text-primary-600 dark:hover:text-primary-400 line-clamp-1"
                          >
                            {item.title}
                          </Link>
                          <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1">
                            {item.summary || item.category}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const next = selectedIds.includes(item.uid)
                              ? selectedIds
                              : [...selectedIds, item.uid].slice(0, 4);
                            setSelectedIds(next);
                            setMode('matrix');
                            syncUrl('matrix', activePresetId, next);
                          }}
                          className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>PK</span>
                        </button>
                      </SpotlightCard>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}

        {/* ================================================================ */}
        {/* 模式 2：站内文章自由 PK 台（2~4 篇任意原创/专栏/热点并排比武）     */}
        {/* ================================================================ */}
        {mode === 'matrix' && (
          <div className="space-y-6">
            {/* 已选槽位控制栏 + 候选检索器 */}
            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 sm:p-5 space-y-4">
              <div className="flex flex-col gap-3">
                <div className="min-w-0 w-full">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2 min-w-0 break-words">
                    <Layers className="w-4 h-4 text-primary-500 shrink-0" />
                    站内文章自由 PK 选台（已选 {selectedIds.length} / 4 篇）
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 break-words">
                    支持挑选任意 2~4 篇原创文章、56 讲教学专栏或高分 AI 热点，实时提取公式/代码/结论/信源并排比武
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 w-full min-w-0">
                  <button
                    type="button"
                    onClick={handleRandomBattle}
                    disabled={catalog.length < 2}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50"
                  >
                    <Shuffle className="w-3.5 h-3.5" />
                    <span>随机挑 3 篇比武</span>
                  </button>
                  {selectedIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedIds([]);
                        setMatrixData(null);
                        syncUrl('matrix', activePresetId, []);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>清空</span>
                    </button>
                  )}
                </div>
              </div>

              {/* 已选文章槽位 Chips */}
              <div className="flex flex-wrap gap-2">
                {selectedIds.length === 0 ? (
                  <span className="text-xs text-slate-400 dark:text-slate-500 py-1">
                    尚未选择对比文章，请在下方目录点击至少 2 篇加入 PK 台。
                  </span>
                ) : (
                  selectedIds.map((uid, idx) => {
                    const cat = selectedCatalogMap.get(uid);
                    const mat = matrixItems.find((m) => m.uid === uid);
                    const title = mat?.title || cat?.title || uid;
                    const color = CONTENDER_PALETTE[idx % CONTENDER_PALETTE.length];
                    return (
                      <span
                        key={uid}
                        className="inline-flex items-center gap-2 pl-2.5 pr-1.5 py-1 rounded-full text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 max-w-full"
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: color }}
                        />
                        <span className="font-mono text-[11px] text-slate-400 shrink-0">{uid}</span>
                        <span className="truncate max-w-[200px] sm:max-w-[240px]">{title}</span>
                        <button
                          type="button"
                          aria-label={`移除 ${title}`}
                          onClick={() => toggleCandidate(uid)}
                          className="p-0.5 rounded-full hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    );
                  })
                )}
              </div>

              {/* 搜索框 + 类型筛选 */}
              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="搜索标题、标签、专栏名或 ID（如 MLA / GRPO / Agent / a:142）..."
                    className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
                  />
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {(
                    [
                      ['all', '全部'],
                      ['article', '原创文章'],
                      ['curriculum', '教学专栏'],
                      ['hotspot', '高分热点'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setKindFilter(key)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                        kindFilter === key
                          ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 候选文章列表 */}
              {catalogLoading ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <div
                      key={n}
                      className="h-20 rounded-xl bg-slate-100 dark:bg-slate-800/70 animate-pulse"
                    />
                  ))}
                </div>
              ) : catalogError ? (
                <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50/60 dark:bg-rose-950/30 p-4 flex items-center justify-between gap-3 text-xs text-rose-700 dark:text-rose-300">
                  <span>{catalogError}</span>
                  <button
                    type="button"
                    onClick={() => void loadCatalog()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800 font-medium"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    重试
                  </button>
                </div>
              ) : (
                <div className="max-h-72 overflow-y-auto pr-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {filteredCatalog.slice(0, 60).map((item) => {
                    const isPicked = selectedIds.includes(item.uid);
                    const badge = KIND_BADGE[item.kind];
                    return (
                      <button
                        key={item.uid}
                        type="button"
                        onClick={() => toggleCandidate(item.uid)}
                        className={`text-left rounded-xl p-3 border transition-all min-w-0 ${
                          isPicked
                            ? 'border-primary-500 bg-primary-50/60 dark:bg-primary-950/35 ring-1 ring-primary-500/20'
                            : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium border shrink-0 ${badge.cls}`}>
                              {badge.label}
                            </span>
                            <span className="text-[10px] font-mono text-slate-400 shrink-0">
                              {item.uid}
                            </span>
                            {item.review_score && (
                              <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400 shrink-0">
                                {item.review_score}分
                              </span>
                            )}
                          </div>
                          <span
                            className={`w-5 h-5 rounded-full inline-flex items-center justify-center shrink-0 ${
                              isPicked
                                ? 'bg-primary-600 text-white'
                                : 'bg-slate-200/80 dark:bg-slate-800 text-slate-500'
                            }`}
                          >
                            {isPicked ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                          </span>
                        </div>
                        <div className="mt-1.5 text-xs font-semibold text-slate-900 dark:text-white line-clamp-1">
                          {item.title}
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="truncate">{item.series_title || item.category}</span>
                          <span className="font-mono shrink-0">
                            {formatCompactNumber(item.word_count, 1)}字 · {item.read_time_minutes}m
                          </span>
                        </div>
                      </button>
                    );
                  })}
                  {filteredCatalog.length === 0 && (
                    <div className="col-span-full py-8 text-center text-xs text-slate-400">
                      未找到匹配「{searchQuery}」的站内文章，试试切换分类或关键词。
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 自由 PK 横向矩阵结果区 */}
            {matrixLoading ? (
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-8 text-center space-y-2">
                <RefreshCw className="w-5 h-5 text-primary-500 animate-spin mx-auto" />
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  正在标量提取核心结论、公式代码信号与一手参考信源…
                </p>
              </div>
            ) : matrixError ? (
              <div className="rounded-2xl border border-rose-200 dark:border-rose-900 bg-rose-50/60 dark:bg-rose-950/30 p-5 flex items-center justify-between gap-3 text-sm text-rose-700 dark:text-rose-300">
                <span>{matrixError}</span>
                <button
                  type="button"
                  onClick={() => void loadMatrix(idsQueryString)}
                  className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800 text-xs font-medium"
                >
                  重新拉取
                </button>
              </div>
            ) : matrixItems.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/60 dark:bg-slate-900/40 p-10 text-center space-y-2">
                <Scale className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
                <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                  从上方选择 2~4 篇文章开启实时横向比武
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  将自动生成五维信息密度雷达图、标签交集/差集与并排结构化矩阵。
                </p>
              </div>
            ) : (
              <>
                {/* 自由 PK 操作条 */}
                <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 px-4 py-3">
                  <div className="text-xs text-slate-600 dark:text-slate-300 min-w-0 break-words">
                    当前正在并排对比 <span className="font-bold text-slate-900 dark:text-white">{matrixItems.length}</span> 篇站内内容
                    {matrixItems.length === 1 && (
                      <span className="ml-2 text-amber-600 dark:text-amber-400">
                        （再多选 1~3 篇可解锁跨篇交集与对决比较）
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 w-full min-w-0">
                    <button
                      type="button"
                      onClick={handleAskPoroVerdict}
                      data-poro-verdict="1"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-slate-900 hover:bg-slate-800 text-white dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100"
                    >
                      <Bot className="w-3.5 h-3.5" />
                      <span>让小魄罗深度裁决选型边界</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyMarkdown}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>导出 Markdown</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyLatexBooktabs}
                      data-compare-action="copy-latex"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/70 dark:hover:bg-indigo-950/70"
                    >
                      {copiedKey === 'latex' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <FileText className="w-3.5 h-3.5" />
                      )}
                      <span>📄 复制 LaTeX 三线表 (booktabs)</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadMarkdownReport}
                      data-compare-action="download-md"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>⬇ 导出对比 .md</span>
                    </button>
                    <button
                      type="button"
                      onClick={handlePinToWorkspace}
                      data-compare-action="pin-workspace"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100/70 dark:hover:bg-amber-950/70"
                    >
                      <Pin className="w-3.5 h-3.5" />
                      <span>📌 存入 /workspace 备忘</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyShareLink}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      <span>复制 PK 链接</span>
                    </button>
                  </div>
                </div>

                {/* 五维内容雷达图 + 技术标签交集/差集 */}
                <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
                  <div className="xl:col-span-7">
                    <CompareRadarSvg
                      title="文章信息密度与结构五维雷达"
                      subtitle="基于正文标量特征实时计算（内容深度 / 公式推导 / 工程代码 / 图表结构 / 信源扎实）"
                      axes={ARTICLE_RADAR_AXES}
                      series={matrixRadarSeries}
                    />
                  </div>

                  <div className="xl:col-span-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 sm:p-5 space-y-4">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <TagIcon className="w-4 h-4 text-primary-500" />
                        技术标签交集与差集洞察
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        快速看清多篇文章共同聚焦的底层主题与各自独有视角
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                        共同交集标签（≥ 2 篇共有）
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {(matrixData?.comparison.shared_tags || []).length > 0 ? (
                          matrixData!.comparison.shared_tags.map((tag) => (
                            <span
                              key={tag}
                              className="px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/70"
                            >
                              #{tag}
                            </span>
                          ))
                        ) : (
                          <span className="text-xs text-slate-400">
                            暂无重合标签，这组文章属于跨领域互补组合
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <div className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        各篇独有差集标签
                      </div>
                      {matrixItems.map((it, idx) => {
                        const uniq = matrixData?.comparison.unique_tags_by_uid[it.uid] || [];
                        const color = CONTENDER_PALETTE[idx % CONTENDER_PALETTE.length];
                        return (
                          <div key={it.uid} className="space-y-1">
                            <div className="flex items-center gap-1.5 text-xs">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: color }}
                              />
                              <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                                {it.title}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-1 pl-3.5">
                              {uniq.length > 0 ? (
                                uniq.map((t) => (
                                  <span
                                    key={t}
                                    className="px-2 py-0.5 rounded-md text-[11px] bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                                  >
                                    #{t}
                                  </span>
                                ))
                              ) : (
                                <span className="text-[11px] text-slate-400">全部标签已被交集覆盖</span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* 并排结构化对决矩阵表 */}
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 overflow-hidden">
                  <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                      <FileText className="w-4 h-4 text-primary-500" />
                      并排结构化深度比武表
                    </h3>
                    <span className="text-[11px] text-slate-400 font-mono">
                      {matrixItems.map((i) => i.uid).join(' vs ')}
                    </span>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[720px] text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50/90 dark:bg-slate-800/60 border-b border-slate-200/80 dark:border-slate-800">
                          <th className="py-3.5 px-4 text-xs font-semibold text-slate-500 dark:text-slate-400 w-36 align-top">
                            对比维度
                          </th>
                          {matrixItems.map((it, idx) => {
                            const color = CONTENDER_PALETTE[idx % CONTENDER_PALETTE.length];
                            const badge = KIND_BADGE[it.kind];
                            return (
                              <th key={it.uid} className="py-3.5 px-4 align-top">
                                <div className="space-y-1.5">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span
                                      className="w-2.5 h-2.5 rounded-full shrink-0"
                                      style={{ backgroundColor: color }}
                                    />
                                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium border ${badge.cls}`}>
                                      {badge.label}
                                    </span>
                                    <span className="text-[10px] font-mono text-slate-400">{it.uid}</span>
                                  </div>
                                  <Link
                                    to={it.url}
                                    className="block text-sm font-bold text-slate-900 dark:text-white hover:text-primary-600 dark:hover:text-primary-400 leading-snug"
                                  >
                                    {it.title}
                                  </Link>
                                  {it.series_title && (
                                    <div className="inline-flex items-center gap-1 text-[11px] text-violet-600 dark:text-violet-400">
                                      <GraduationCap className="w-3.5 h-3.5" />
                                      <span>
                                        {it.series_title}
                                        {it.lesson_order ? ` · 第 ${it.lesson_order} 讲` : ''}
                                      </span>
                                    </div>
                                  )}
                                </div>
                              </th>
                            );
                          })}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/80 text-xs sm:text-[13px]">
                        {/* 1. 核心定位与摘要 */}
                        <tr>
                          <td className="py-3.5 px-4 font-medium text-slate-700 dark:text-slate-300 align-top">
                            核心定位 / 摘要
                          </td>
                          {matrixItems.map((it) => (
                            <td key={it.uid} className="py-3.5 px-4 align-top text-slate-600 dark:text-slate-300 leading-relaxed">
                              {it.summary || '暂无摘要'}
                            </td>
                          ))}
                        </tr>

                        {/* 2. 30s 核心结论 */}
                        <tr>
                          <td className="py-3.5 px-4 font-medium text-slate-700 dark:text-slate-300 align-top">
                            30s 核心结论
                          </td>
                          {matrixItems.map((it) => (
                            <td key={it.uid} className="py-3.5 px-4 align-top">
                              {it.key_conclusions.length > 0 ? (
                                <ul className="space-y-1.5 list-disc pl-4 text-slate-700 dark:text-slate-200 leading-relaxed">
                                  {it.key_conclusions.map((pt, i) => (
                                    <li key={i}>{pt}</li>
                                  ))}
                                </ul>
                              ) : (
                                <span className="text-slate-400">暂无结构化结论</span>
                              )}
                            </td>
                          ))}
                        </tr>

                        {/* 3. 关键机制与章节大纲 */}
                        <tr>
                          <td className="py-3.5 px-4 font-medium text-slate-700 dark:text-slate-300 align-top">
                            关键机制脉络
                          </td>
                          {matrixItems.map((it) => (
                            <td key={it.uid} className="py-3.5 px-4 align-top">
                              {it.signals.outline_headings.length > 0 ? (
                                <ol className="space-y-1 text-slate-600 dark:text-slate-300">
                                  {it.signals.outline_headings.map((h, i) => (
                                    <li key={i} className="flex items-start gap-1.5">
                                      <span className="font-mono text-[11px] text-slate-400 shrink-0">
                                        {i + 1}.
                                      </span>
                                      <span>{h}</span>
                                    </li>
                                  ))}
                                </ol>
                              ) : (
                                <span className="text-slate-400">单节短文</span>
                              )}
                            </td>
                          ))}
                        </tr>

                        {/* 4. 公式与代码信号 */}
                        <tr>
                          <td className="py-3.5 px-4 font-medium text-slate-700 dark:text-slate-300 align-top">
                            公式 / 代码 / 图表
                          </td>
                          {matrixItems.map((it) => {
                            const langs = Object.entries(it.signals.code_languages);
                            return (
                              <td key={it.uid} className="py-3.5 px-4 align-top space-y-2">
                                <div className="flex flex-wrap gap-1.5 text-[11px] font-mono">
                                  <span
                                    className={`px-2 py-0.5 rounded-md border ${
                                      it.signals.has_math
                                        ? 'bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800'
                                        : 'bg-slate-50 dark:bg-slate-800/60 text-slate-400 border-slate-200 dark:border-slate-700'
                                    }`}
                                  >
                                    公式 {it.signals.formula_count}
                                  </span>
                                  <span className="px-2 py-0.5 rounded-md border bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700">
                                    代码 {it.signals.code_block_count}
                                  </span>
                                  <span className="px-2 py-0.5 rounded-md border bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700">
                                    表格 {it.signals.table_count}
                                  </span>
                                  <span className="px-2 py-0.5 rounded-md border bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700">
                                    Mermaid {it.signals.mermaid_count}
                                  </span>
                                </div>
                                {langs.length > 0 && (
                                  <div className="flex flex-wrap items-center gap-1 text-[11px]">
                                    <Code2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                    {langs.map(([lang, cnt]) => (
                                      <span
                                        key={lang}
                                        className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-slate-600 dark:text-slate-300"
                                      >
                                        {lang}×{cnt}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </td>
                            );
                          })}
                        </tr>

                        {/* 5. 阅读时长与信息密度 */}
                        <tr>
                          <td className="py-3.5 px-4 font-medium text-slate-700 dark:text-slate-300 align-top">
                            体量与信息密度
                          </td>
                          {matrixItems.map((it) => (
                            <td key={it.uid} className="py-3.5 px-4 align-top space-y-2">
                              <div className="flex items-baseline justify-between gap-2">
                                <span className="font-mono font-bold text-slate-900 dark:text-white">
                                  <RollingNumber value={it.metrics.info_density_score} />
                                  <span className="text-[11px] font-normal text-slate-400"> / 100 密度</span>
                                </span>
                                {it.metrics.review_score !== null && it.metrics.review_score !== undefined && (
                                  <span className="text-[11px] font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                                    审稿 <RollingNumber value={it.metrics.review_score} /> 分
                                  </span>
                                )}
                              </div>
                              <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-primary-500"
                                  style={{ width: `${Math.min(100, it.metrics.info_density_score)}%` }}
                                />
                              </div>
                              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                {formatCompactNumber(it.metrics.char_count, 1)} 字 · 约 {it.metrics.read_time_minutes} 分钟 · {it.metrics.evidence_elements} 处硬核证据
                              </div>
                            </td>
                          ))}
                        </tr>

                        {/* 6. 一手参考信源 */}
                        <tr>
                          <td className="py-3.5 px-4 font-medium text-slate-700 dark:text-slate-300 align-top">
                            一手参考信源
                          </td>
                          {matrixItems.map((it) => (
                            <td key={it.uid} className="py-3.5 px-4 align-top">
                              {it.references.length > 0 ? (
                                <ul className="space-y-1.5">
                                  {it.references.slice(0, 5).map((ref, idx) => (
                                    <li key={`${ref.url}-${idx}`} className="min-w-0">
                                      <a
                                        href={ref.url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-start gap-1 text-xs text-primary-600 dark:text-primary-400 hover:underline break-all"
                                      >
                                        <ExternalLink className="w-3 h-3 shrink-0 mt-0.5" />
                                        <span className="line-clamp-1">{ref.title || ref.domain}</span>
                                      </a>
                                      <div className="text-[10px] font-mono text-slate-400 pl-4 truncate">
                                        {ref.domain}
                                      </div>
                                    </li>
                                  ))}
                                </ul>
                              ) : (
                                <span className="text-xs text-slate-400">站内原创推演（无外链信源）</span>
                              )}
                            </td>
                          ))}
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default TechCompare;
