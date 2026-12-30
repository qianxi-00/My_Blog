import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import * as m from 'motion/react-m';
import {
  ArrowRight,
  Award,
  BarChart3,
  Bookmark,
  BookOpen,
  Brain,
  Check,
  CheckCircle2,
  Cloud,
  CloudOff,
  Code2,
  Compass,
  Copy,
  Crown,
  Download,
  Edit3,
  ExternalLink,
  FileDown,
  FileJson,
  FileText,
  Flame,
  GitFork,
  GraduationCap,
  HardDrive,
  Layers,
  Lightbulb,
  Lock,
  Pin,
  Plus,
  Quote,
  Radar,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Tag,
  Target,
  Trash2,
  Upload,
  Workflow,
  X,
  Zap,
} from 'lucide-react';
import api from '../api/config';
import { getLearningPaths, type LearningPath } from '../api/hotspots';
import {
  getMyBookmarks,
  toggleBookmark,
  type BookmarkItem,
  type BookmarkTargetType,
} from '../api/users';
import { useToast } from '../components/Toast';
import { useAuth } from '../contexts/AuthContext';
import { copyToClipboard } from '../utils/helpers';
import { LEARNING_PROGRESS_EVENT } from '../utils/learningProgress';
import {
  OFFLINE_VAULT_CHANGED_EVENT,
  dispatchOpenOfflineVault,
  formatBytes,
} from '../utils/offlineVault';
import { usePageMeta } from '../utils/pageMeta';
import {
  exportPromptForksJson,
  extractPromptVariables,
  type PromptFork,
} from '../utils/promptTemplates';
import { formatVaultTimestamp } from '../utils/personalSnippets';
import {
  RESEARCH_OS_PASSPORT_CHANGED_EVENT,
  RESEARCH_OS_PASSPORT_SCHEMA,
  aggregateResearchOsAchievements,
  buildLabSnippetLaunchUrl,
  buildStudioBlueprintLaunchUrl,
  downloadFullResearchOsPassport,
  importFullResearchOsPassport,
  type ResearchOsAchievementsSnapshot,
  type ResearchOsPassportImportResult,
} from '../utils/researchPassportBundle';
import { type FlashcardItem, triggerTextFileDownload } from '../utils/srsScheduler';
import {
  ROADMAP_PROGRESS_EVENT,
  type RoadmapTrack,
  type RoadmapsApiResponse,
} from '../utils/studyCalendar';
import {
  WORKSPACE_MEMOS_CHANGED_EVENT,
  addWorkspaceMemo,
  aggregateWorkspaceSnapshot,
  buildFlashcardDraftFromNote,
  buildObsidianKnowledgeBundleMarkdown,
  convertWorkspaceNoteToFlashcard,
  deleteWorkspaceNoteEntry,
  downloadObsidianKnowledgeBundle,
  downloadWorkspaceBackupJson,
  importWorkspaceBackupJson,
  removeStarredItem,
  removeWorkspacePromptFork,
  searchWorkspaceNotes,
  togglePinWorkspaceMemo,
  updateWorkspaceNoteEntry,
  type FiveDimKnowledgeRadar,
  type KnowledgeRadarDimensionId,
  type NoteToFlashcardDraft,
  type SrsSevenDayForecast,
  type WorkspaceBackupImportResult,
  type WorkspaceNoteEntry,
  type WorkspaceNoteKindFilter,
} from '../utils/workspaceAggregator';
import {
  RollingNumber,
  SPRING_TABS,
  SpotlightCard,
  useMotion,
} from '../components/motion';
import {
  DragHandleButton,
  SortableList,
  applyPersistedOrder,
} from '../components/motion/SortablePrimitives';

const WORKSPACE_READING_ORDER_STORAGE_KEY = 'devlog:workspace-reading-order:v1';

function readPersistedReadingOrder(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(WORKSPACE_READING_ORDER_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function savePersistedReadingOrder(orderIds: readonly string[]): void {
  if (typeof window === 'undefined') return;
  try {
    if (orderIds.length === 0) {
      window.localStorage.removeItem(WORKSPACE_READING_ORDER_STORAGE_KEY);
    } else {
      window.localStorage.setItem(WORKSPACE_READING_ORDER_STORAGE_KEY, JSON.stringify(orderIds));
    }
  } catch {
    // 忽略隐私模式或配额限制
  }
}

type WorkspaceTab = 'notes' | 'reading' | 'prompts' | 'export';
type ReadingFilter = 'all' | 'cloud' | 'starred' | 'vault';

const VALID_TABS: readonly WorkspaceTab[] = ['notes', 'reading', 'prompts', 'export'];

const BOOKMARK_TYPE_LABELS: Record<BookmarkTargetType, { label: string; cls: string }> = {
  article: {
    label: '原创文章',
    cls: 'bg-blue-50 text-blue-700 border-blue-200/80 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800/60',
  },
  hotspot: {
    label: 'AI 热点',
    cls: 'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60',
  },
  prompt: {
    label: '提示词',
    cls: 'bg-violet-50 text-violet-700 border-violet-200/80 dark:bg-violet-950/50 dark:text-violet-300 dark:border-violet-800/60',
  },
  thread: {
    label: '论坛讨论',
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60',
  },
};

const DECK_TRACK_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'custom', label: '自建闪卡（通用）' },
  { value: 'rl-post-training', label: '强化学习与后训练' },
  { value: 'llm-arch-inference', label: '大模型架构与推理' },
  { value: 'agent-engineering', label: 'Agent 工程架构' },
  { value: 'multimodal-world-models', label: '多模态与世界模型' },
  { value: 'embodied-zero-to-vla', label: '具身智能从零到 VLA' },
];

function formatShortTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const diffMin = Math.max(0, Math.floor((Date.now() - d.getTime()) / 60000));
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay} 天前`;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

interface SrsForecastChartCardProps {
  forecast: SrsSevenDayForecast;
  selectedIdx: number;
  onSelectIdx: (idx: number) => void;
}

const SrsForecastChartCard: React.FC<SrsForecastChartCardProps> = ({
  forecast,
  selectedIdx,
  onSelectIdx,
}) => {
  const safeIdx = Math.min(Math.max(0, selectedIdx), Math.max(0, forecast.days.length - 1));
  const selectedDay = forecast.days[safeIdx] ?? forecast.days[0];
  const maxVal = Math.max(4, forecast.maxDailyDue);
  const chartTop = 26;
  const chartBottom = 136;
  const chartHeight = chartBottom - chartTop;
  const barWidth = 34;
  const slotStep = 54;
  const startX = 32;

  return (
    <div className="rounded-2xl bg-white dark:bg-slate-900/90 border border-slate-200/90 dark:border-slate-800 p-5 flex flex-col justify-between gap-4 shadow-sm min-w-0">
      <div className="flex items-start justify-between gap-2">
        <div className="space-y-0.5 min-w-0">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
            <BarChart3 className="w-4 h-4 shrink-0" />
            <span>未来 7 日 SM-2 复习负载预测</span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            按间隔重复到期窗口预测今日至第 7 天复习压力，点击柱子查看当日构成
          </p>
        </div>
        <div className="flex flex-col items-end gap-1 shrink-0">
          <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold tabular-nums bg-amber-50 text-amber-700 border border-amber-200/70 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/50">
            7 日共 {forecast.totalNext7Days} 张
          </span>
          {forecast.beyond7DaysCount > 0 && (
            <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
              7日后巩固 {forecast.beyond7DaysCount} 张
            </span>
          )}
        </div>
      </div>

      <div className="w-full overflow-hidden">
        <svg
          viewBox="0 0 420 182"
          role="img"
          aria-label="未来 7 日 SM-2 记忆复习负载预测柱状图"
          className="w-full h-auto select-none"
        >
          <defs>
            <linearGradient id="srsBarTodayGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f59e0b" />
              <stop offset="100%" stopColor="#ea580c" />
            </linearGradient>
            <linearGradient id="srsBarFutureGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#6366f1" />
              <stop offset="100%" stopColor="#4f46e5" />
            </linearGradient>
          </defs>

          {/* 水平参考网格线 */}
          {[0, 0.5, 1].map((ratio) => {
            const y = chartBottom - ratio * chartHeight;
            const tickVal = Math.round(maxVal * ratio);
            return (
              <g key={ratio}>
                <line
                  x1={22}
                  y1={y}
                  x2={406}
                  y2={y}
                  stroke="currentColor"
                  className="text-slate-200 dark:text-slate-800"
                  strokeDasharray={ratio === 0 ? undefined : '3 3'}
                  strokeWidth={1}
                />
                {ratio > 0 && (
                  <text
                    x={16}
                    y={y + 3}
                    textAnchor="end"
                    className="fill-slate-400 dark:fill-slate-500 text-[9px] tabular-nums"
                  >
                    {tickVal}
                  </text>
                )}
              </g>
            );
          })}

          {/* 7 日柱状图 */}
          {forecast.days.map((day, idx) => {
            const x = startX + idx * slotStep;
            const centerX = x + barWidth / 2;
            const isSelected = idx === safeIdx;
            const barH =
              day.dueCount > 0
                ? Math.max(10, Math.round((day.dueCount / maxVal) * chartHeight))
                : 4;
            const barY = chartBottom - barH;
            const fill =
              day.dueCount === 0
                ? 'currentColor'
                : day.dayOffset === 0
                  ? 'url(#srsBarTodayGrad)'
                  : 'url(#srsBarFutureGrad)';

            return (
              <g
                key={day.dateKey}
                data-forecast-day={day.dayOffset}
                data-due-count={day.dueCount}
                onClick={() => onSelectIdx(idx)}
                className="cursor-pointer"
              >
                {isSelected && (
                  <rect
                    x={x - 5}
                    y={chartTop - 6}
                    width={barWidth + 10}
                    height={chartHeight + 42}
                    rx={10}
                    className="fill-indigo-50/80 dark:fill-indigo-950/35"
                  />
                )}
                <rect
                  x={x}
                  y={barY}
                  width={barWidth}
                  height={barH}
                  rx={6}
                  fill={fill}
                  className={
                    day.dueCount === 0
                      ? 'text-slate-200 dark:text-slate-700/80'
                      : isSelected
                        ? 'opacity-100'
                        : 'opacity-85 hover:opacity-100 transition-opacity'
                  }
                />
                <text
                  x={centerX}
                  y={barY - 6}
                  textAnchor="middle"
                  className={`text-[11px] font-semibold tabular-nums ${
                    day.dueCount > 0
                      ? day.dayOffset === 0
                        ? 'fill-amber-600 dark:fill-amber-400'
                        : 'fill-indigo-600 dark:fill-indigo-300'
                      : 'fill-slate-400 dark:fill-slate-500'
                  }`}
                >
                  {day.dueCount}
                </text>
                <text
                  x={centerX}
                  y={chartBottom + 16}
                  textAnchor="middle"
                  className={`text-[11px] ${
                    isSelected
                      ? 'fill-slate-900 dark:fill-white font-semibold'
                      : 'fill-slate-600 dark:fill-slate-400'
                  }`}
                >
                  {day.label}
                </text>
                <text
                  x={centerX}
                  y={chartBottom + 30}
                  textAnchor="middle"
                  className="fill-slate-400 dark:fill-slate-500 text-[9px]"
                >
                  {day.dayOffset <= 1 ? day.dateKey.slice(5) : day.shortLabel}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* 选中日负载明细与快速入口 */}
      <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="space-y-0.5 min-w-0">
          <div className="font-semibold text-slate-800 dark:text-slate-100">
            {selectedDay.label}（{selectedDay.dateKey}）预计到期{' '}
            <span className="tabular-nums text-amber-600 dark:text-amber-400">
              {selectedDay.dueCount}
            </span>{' '}
            张
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {forecast.totalNext7Days === 0
              ? '暂无排期复习：去 /deck 开启首轮复习，或在下方将笔记一键转为闪卡'
              : selectedDay.dayOffset === 0
                ? `含已逾期/新自建 ${selectedDay.overdueCount} 张 · 当日排期 ${selectedDay.scheduledCount} 张`
                : `SM-2 排期到期 ${selectedDay.scheduledCount} 张${
                    forecast.peakDay && forecast.peakDay.dueCount > 0
                      ? ` · 本周峰值：${forecast.peakDay.label}（${forecast.peakDay.dueCount} 张）`
                      : ''
                  }`}
          </div>
        </div>
        <Link
          to="/deck"
          className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline shrink-0"
        >
          <span>去 /deck 消化</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>
    </div>
  );
};

interface KnowledgeRadarChartCardProps {
  radar: FiveDimKnowledgeRadar;
  selectedDimId: KnowledgeRadarDimensionId;
  onSelectDimId: (id: KnowledgeRadarDimensionId) => void;
}

const RADAR_LABEL_ANCHORS: ReadonlyArray<{
  x: number;
  y: number;
  anchor: 'start' | 'middle' | 'end';
}> = [
  { x: 190, y: 24, anchor: 'middle' }, // Top: 强化学习与对齐
  { x: 278, y: 98, anchor: 'start' }, // Top-Right: 架构与推理
  { x: 248, y: 212, anchor: 'start' }, // Bottom-Right: 优化器与训练
  { x: 132, y: 212, anchor: 'end' }, // Bottom-Left: 智能体与检索
  { x: 102, y: 98, anchor: 'end' }, // Top-Left: 多模态与具身
];

function getPentagonPoint(
  cx: number,
  cy: number,
  radius: number,
  vertexIndex: number,
): { x: number; y: number } {
  const angleRad = ((vertexIndex * 72 - 90) * Math.PI) / 180;
  return {
    x: Math.round((cx + radius * Math.cos(angleRad)) * 10) / 10,
    y: Math.round((cy + radius * Math.sin(angleRad)) * 10) / 10,
  };
}

const KnowledgeRadarChartCard: React.FC<KnowledgeRadarChartCardProps> = ({
  radar,
  selectedDimId,
  onSelectDimId,
}) => {
  const cx = 190;
  const cy = 128;
  const maxRadius = 74;

  const selectedDim =
    radar.dimensions.find((d) => d.id === selectedDimId) ?? radar.dimensions[0];

  const dataPoints = radar.dimensions.map((dim, idx) => {
    const r = dim.score > 0 ? Math.max(8, (dim.score / 100) * maxRadius) : 4;
    return { dim, ...getPentagonPoint(cx, cy, r, idx) };
  });

  const dataPolygonPoints = dataPoints.map((p) => `${p.x},${p.y}`).join(' ');

  return (
    <div className="rounded-2xl bg-white dark:bg-slate-900/90 border border-slate-200/90 dark:border-slate-800 p-5 flex flex-col justify-between gap-4 shadow-sm min-w-0">
      <div className="flex items-start justify-between gap-2">
        <div className="space-y-0.5 min-w-0">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
            <Radar className="w-4 h-4 shrink-0" />
            <span>个人五维 AI 学科积淀雷达</span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            融合课程打卡、研究笔记与 SM-2 闪卡覆盖度，刻画五大核心方向掌控力
          </p>
        </div>
        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold tabular-nums bg-indigo-50 text-indigo-700 border border-indigo-200/70 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800/60 shrink-0">
          综合 {radar.overallScore}%
        </span>
      </div>

      <div className="w-full overflow-hidden">
        <svg
          viewBox="0 0 380 236"
          role="img"
          aria-label="个人五维 AI 学科积淀雷达图"
          className="w-full h-auto select-none"
        >
          <defs>
            <linearGradient id="knowledgeRadarFill" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#6366f1" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#0ea5e9" stopOpacity="0.22" />
            </linearGradient>
          </defs>

          {/* 4 层同心五边形网格 */}
          {[0.25, 0.5, 0.75, 1].map((level) => {
            const pts = [0, 1, 2, 3, 4]
              .map((idx) => {
                const pt = getPentagonPoint(cx, cy, maxRadius * level, idx);
                return `${pt.x},${pt.y}`;
              })
              .join(' ');
            return (
              <polygon
                key={level}
                points={pts}
                fill="none"
                stroke="currentColor"
                className="text-slate-200 dark:text-slate-800"
                strokeWidth={level === 1 ? 1.2 : 0.9}
                strokeDasharray={level === 1 ? undefined : '2 3'}
              />
            );
          })}

          {/* 5 条径向轴 */}
          {[0, 1, 2, 3, 4].map((idx) => {
            const edge = getPentagonPoint(cx, cy, maxRadius, idx);
            return (
              <line
                key={idx}
                x1={cx}
                y1={cy}
                x2={edge.x}
                y2={edge.y}
                stroke="currentColor"
                className="text-slate-200 dark:text-slate-800"
                strokeWidth={1}
              />
            );
          })}

          {/* 数据覆盖多边形 */}
          <polygon
            data-radar-polygon="true"
            points={dataPolygonPoints}
            fill="url(#knowledgeRadarFill)"
            stroke="#6366f1"
            strokeWidth={2}
            strokeLinejoin="round"
          />

          {/* 5 个顶点与可点击标签 */}
          {dataPoints.map(({ dim, x, y }, idx) => {
            const labelPos = RADAR_LABEL_ANCHORS[idx] ?? RADAR_LABEL_ANCHORS[0];
            const isSelected = dim.id === selectedDim.id;
            return (
              <g
                key={dim.id}
                data-radar-dim={dim.id}
                data-radar-score={dim.score}
                onClick={() => onSelectDimId(dim.id)}
                className="cursor-pointer"
              >
                <circle
                  cx={x}
                  cy={y}
                  r={isSelected ? 5.5 : 4}
                  fill={dim.color}
                  stroke="#ffffff"
                  strokeWidth={1.5}
                />
                <text
                  x={labelPos.x}
                  y={labelPos.y}
                  textAnchor={labelPos.anchor}
                  className={`text-[11px] ${
                    isSelected
                      ? 'fill-indigo-600 dark:fill-indigo-300 font-semibold'
                      : 'fill-slate-700 dark:fill-slate-300 font-medium'
                  }`}
                >
                  {dim.shortLabel}
                </text>
                <text
                  x={labelPos.x}
                  y={labelPos.y + 13}
                  textAnchor={labelPos.anchor}
                  className="fill-slate-400 dark:fill-slate-500 text-[10px] tabular-nums"
                >
                  {dim.score}%
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* 选中维度明细与补强建议 */}
      <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-100">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: selectedDim.color }}
            />
            <span>{selectedDim.label}</span>
            <span className="tabular-nums text-indigo-600 dark:text-indigo-400">
              {selectedDim.score}%
            </span>
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            课程打卡 {selectedDim.courseCompleted}
            {selectedDim.courseTotal > 0 ? `/${selectedDim.courseTotal}` : ''} · 笔记{' '}
            {selectedDim.notesCount} 条 · 闪卡 {selectedDim.cardsTracked} 张（已掌握{' '}
            {selectedDim.cardsMastered}）
          </div>
        </div>
        <Link
          to={selectedDim.recommendedTrackUrl}
          className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline shrink-0"
        >
          <span>去补强</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>
    </div>
  );
};

interface CertHubAndAssetsSectionProps {
  achievements: ResearchOsAchievementsSnapshot;
  onFilterPinnedMemoTag: (tag: string) => void;
}

const CertHubAndAssetsSection: React.FC<CertHubAndAssetsSectionProps> = ({
  achievements,
  onFilterPinnedMemoTag,
}) => {
  const [showAllLabs, setShowAllLabs] = useState(false);
  const [showAllStudios, setShowAllStudios] = useState(false);

  const visibleLabs = showAllLabs
    ? achievements.labSnippets
    : achievements.labSnippets.slice(0, 4);
  const visibleStudios = showAllStudios
    ? achievements.studioBlueprints
    : achievements.studioBlueprints.slice(0, 4);

  return (
    <section
      aria-label="五大专栏学术认证勋章墙与实验资产舱"
      data-workspace-section="cert-hub"
      className="rounded-2xl bg-white dark:bg-slate-900/90 border border-slate-200/90 dark:border-slate-800 p-5 space-y-5 shadow-sm"
    >
      {/* 顶部标题与宗师解锁进度 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
            <GraduationCap className="w-4 h-4 shrink-0" />
            <span>🎓 五大专栏学术认证勋章墙 &amp; 实验资产舱</span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            聚合五大 AI 系统专栏通关认证证书、全栈宗师荣誉徽章，以及个人在 /lab 与 /studio 沉淀的代码与架构资产
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold tabular-nums bg-amber-50 text-amber-700 border border-amber-200/80 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60">
            <Award className="w-3.5 h-3.5" />
            <span>
              已认证 <RollingNumber value={achievements.earnedCoreCount} />/{achievements.totalCoreCount} 大专栏
            </span>
          </span>
          {achievements.highestScorePct > 0 && (
            <span className="px-2.5 py-1 rounded-full text-xs font-semibold tabular-nums bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60">
              最高分 <RollingNumber value={achievements.highestScorePct} suffix="%" />
            </span>
          )}
          <Link
            to="/deck?mode=exam"
            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 transition-colors"
          >
            <span>统考认证大厅</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      {/* 6 枚荣誉勋章网格（5 大专栏 + 全栈综合宗师统考） */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {achievements.certBadges.map((slot) => {
          const { track, earned, cert, examUrl } = slot;
          const isGrand = Boolean(track.isGrandMaster);

          return (
            <div
              key={track.id}
              data-cert-track={track.id}
              data-cert-earned={earned ? 'true' : 'false'}
              className={`rounded-xl p-3.5 border flex flex-col justify-between gap-3 transition-colors min-w-0 ${
                earned
                  ? isGrand
                    ? 'bg-gradient-to-br from-amber-50/90 via-yellow-50/50 to-white dark:from-amber-950/35 dark:via-slate-900 dark:to-slate-900 border-amber-300/90 dark:border-amber-700/70 shadow-sm'
                    : 'bg-gradient-to-br from-indigo-50/60 via-white to-white dark:from-indigo-950/25 dark:via-slate-900/90 dark:to-slate-900 border-indigo-200/90 dark:border-indigo-800/70 shadow-sm'
                  : 'bg-slate-50/70 dark:bg-slate-950/50 border-slate-200/80 dark:border-slate-800/80 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="space-y-2 min-w-0">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border"
                      style={{
                        backgroundColor: earned ? `${track.accentHex}22` : undefined,
                        borderColor: earned ? `${track.accentHex}66` : undefined,
                        color: earned ? track.accentHex : undefined,
                      }}
                    >
                      {isGrand ? (
                        <Crown className={`w-4 h-4 ${earned ? '' : 'text-slate-400'}`} />
                      ) : earned ? (
                        <ShieldCheck className="w-4 h-4" />
                      ) : (
                        <Lock className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {track.title}
                      </h3>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {isGrand
                          ? `5 大专栏进度 ${achievements.earnedCoreCount}/${achievements.totalCoreCount}`
                          : `${track.lessonCount} 讲系统专栏 · ${track.certCodePrefix}`}
                      </div>
                    </div>
                  </div>

                  {earned && cert ? (
                    <span className="px-2 py-0.5 rounded-full text-xs font-bold tabular-nums bg-emerald-100/90 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 shrink-0">
                      {cert.scorePct}%
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-200/70 text-slate-600 dark:bg-slate-800 dark:text-slate-400 shrink-0">
                      待挑战
                    </span>
                  )}
                </div>

                {earned && cert ? (
                  <div className="rounded-lg bg-white/80 dark:bg-slate-950/70 border border-slate-200/70 dark:border-slate-800 px-2.5 py-2 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-mono font-semibold text-indigo-700 dark:text-indigo-300 truncate">
                        {cert.certId}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                        {cert.correctCount}/{cert.totalCount} · {cert.issuedDate}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                      {cert.gradeTier}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
                    {track.tagline}
                  </p>
                )}
              </div>

              <div className="pt-2 border-t border-slate-200/60 dark:border-slate-800/70 flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                  {earned ? '已获防伪荣誉证书' : '得分 ≥ 80% 自动签发'}
                </span>
                <Link
                  to={examUrl}
                  className={`inline-flex items-center gap-1 text-xs font-medium shrink-0 hover:underline ${
                    earned
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-indigo-600 dark:text-indigo-400'
                  }`}
                >
                  <span>{earned ? '回看证书' : '前往统考'}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>
          );
        })}
      </div>

      {/* 实验资产舱：/lab 实验夹 + /studio 蓝图夹 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
        {/* /lab 实验代码夹 */}
        <div
          data-assets-cabin="lab"
          className="rounded-xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800/80 p-4 space-y-3 min-w-0"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Code2 className="w-4 h-4 text-sky-500 shrink-0" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                /lab 个人实验代码夹
              </h3>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold tabular-nums bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300 shrink-0">
                {achievements.labSnippets.length} 份
              </span>
            </div>
            <Link
              to="/lab"
              className="inline-flex items-center gap-1 text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline shrink-0"
            >
              <span>打开 /lab</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {visibleLabs.length === 0 ? (
            <div className="rounded-lg bg-white dark:bg-slate-900/70 border border-dashed border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between gap-3">
              <span>尚未保存 /lab 实验代码，可在浏览器 Python/JS 沙盒中一键存入保险箱。</span>
              <Link
                to="/lab"
                className="px-2.5 py-1 rounded-lg bg-sky-600 text-white font-medium hover:bg-sky-500 shrink-0"
              >
                去写代码
              </Link>
            </div>
          ) : (
            <div className="space-y-2">
              {visibleLabs.map((snippet) => (
                <div
                  key={snippet.id}
                  className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-3 py-2.5 flex items-center justify-between gap-3 hover:border-sky-400 dark:hover:border-sky-600 transition-colors"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold uppercase bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300 shrink-0">
                        {snippet.lang === 'python' ? 'PY' : 'JS'}
                      </span>
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {snippet.title}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      <span>{formatVaultTimestamp(snippet.updatedAt) || '已保存'}</span>
                      {snippet.tags.slice(0, 3).map((tag) => (
                        <span key={tag} className="truncate">
                          #{tag}
                        </span>
                      ))}
                    </div>
                  </div>
                  <Link
                    to={buildLabSnippetLaunchUrl(snippet)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-sky-50 text-sky-700 hover:bg-sky-100 dark:bg-sky-950/50 dark:text-sky-300 dark:hover:bg-sky-950/80 shrink-0"
                  >
                    <span>直达运行</span>
                    <ArrowRight className="w-3 h-3" />
                  </Link>
                </div>
              ))}
              {achievements.labSnippets.length > 4 && (
                <button
                  type="button"
                  onClick={() => setShowAllLabs((v) => !v)}
                  className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
                >
                  {showAllLabs
                    ? '收起实验列表'
                    : `展开全部 ${achievements.labSnippets.length} 份实验代码`}
                </button>
              )}
            </div>
          )}
        </div>

        {/* /studio 架构与公式蓝图夹 */}
        <div
          data-assets-cabin="studio"
          className="rounded-xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800/80 p-4 space-y-3 min-w-0"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Workflow className="w-4 h-4 text-violet-500 shrink-0" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                /studio 架构与公式蓝图夹
              </h3>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold tabular-nums bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300 shrink-0">
                {achievements.studioBlueprints.length} 份
              </span>
            </div>
            <Link
              to="/studio"
              className="inline-flex items-center gap-1 text-xs font-medium text-violet-600 dark:text-violet-400 hover:underline shrink-0"
            >
              <span>打开 /studio</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {visibleStudios.length === 0 ? (
            <div className="rounded-lg bg-white dark:bg-slate-900/70 border border-dashed border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between gap-3">
              <span>尚未保存 /studio 蓝图，可在画廊保存 Mermaid 架构图或 KaTeX 公式对照草稿。</span>
              <Link
                to="/studio"
                className="px-2.5 py-1 rounded-lg bg-violet-600 text-white font-medium hover:bg-violet-500 shrink-0"
              >
                去绘图推导
              </Link>
            </div>
          ) : (
            <div className="space-y-2">
              {visibleStudios.map((bp) => (
                <div
                  key={bp.id}
                  className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-3 py-2.5 flex items-center justify-between gap-3 hover:border-violet-400 dark:hover:border-violet-600 transition-colors"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-violet-50 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300 shrink-0">
                        {bp.mode === 'mermaid' ? '架构图' : '公式推导'}
                      </span>
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {bp.title}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      <span>{formatVaultTimestamp(bp.updatedAt) || '已保存'}</span>
                      {bp.tags.slice(0, 3).map((tag) => (
                        <span key={tag} className="truncate">
                          #{tag}
                        </span>
                      ))}
                    </div>
                  </div>
                  <Link
                    to={buildStudioBlueprintLaunchUrl(bp)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-violet-50 text-violet-700 hover:bg-violet-100 dark:bg-violet-950/50 dark:text-violet-300 dark:hover:bg-violet-950/80 shrink-0"
                  >
                    <span>直达打开</span>
                    <ArrowRight className="w-3 h-3" />
                  </Link>
                </div>
              ))}
              {achievements.studioBlueprints.length > 4 && (
                <button
                  type="button"
                  onClick={() => setShowAllStudios((v) => !v)}
                  className="text-xs font-medium text-violet-600 dark:text-violet-400 hover:underline"
                >
                  {showAllStudios
                    ? '收起蓝图列表'
                    : `展开全部 ${achievements.studioBlueprints.length} 份蓝图草稿`}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Wave 14 跨模块钉入备忘与文献篮贯通条 */}
      {(achievements.pinnedCompareMemosCount > 0 ||
        achievements.pinnedPapersMemosCount > 0 ||
        achievements.paperBasketCount > 0) && (
        <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-slate-600 dark:text-slate-400">
          <span className="font-medium text-slate-500 dark:text-slate-400">跨模块研究联动：</span>
          {achievements.pinnedCompareMemosCount > 0 && (
            <button
              type="button"
              onClick={() => onFilterPinnedMemoTag('架构对比')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200/70 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800/60 hover:bg-indigo-100 dark:hover:bg-indigo-950/70 transition-colors"
            >
              <span>/compare 架构对比备忘 {achievements.pinnedCompareMemosCount} 条</span>
            </button>
          )}
          {achievements.pinnedPapersMemosCount > 0 && (
            <button
              type="button"
              onClick={() => onFilterPinnedMemoTag('文献综述')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/70 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60 hover:bg-emerald-100 dark:hover:bg-emerald-950/70 transition-colors"
            >
              <span>/papers 文献综述备忘 {achievements.pinnedPapersMemosCount} 条</span>
            </button>
          )}
          {achievements.paperBasketCount > 0 && (
            <Link
              to="/papers"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 text-amber-700 border border-amber-200/70 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60 hover:underline"
            >
              <span>文献综述篮 {achievements.paperBasketCount} 篇 →</span>
            </Link>
          )}
        </div>
      )}
    </section>
  );
};

const ResearchWorkspace: React.FC = () => {
  usePageMeta({
    title: '个人科研工作台 · DevLog',
    description:
      'DevLog 个人 AI 研究工作台与第二大脑中枢：一站式聚合 SM-2 待复习闪卡、路线图下一讲、全站随文笔记检索、云端书签、派生 Prompt 与 Obsidian 整库导出。',
  });

  const { isAuthenticated, user } = useAuth();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isMotionOff = effectiveLevel === 'off';

  // 页签与本地刷新版本号（任何本地写操作 +1 触发同步重聚）
  const initialTabParam = searchParams.get('tab') as WorkspaceTab | null;
  const [activeTab, setActiveTab] = useState<WorkspaceTab>(
    initialTabParam && VALID_TABS.includes(initialTabParam) ? initialTabParam : 'notes',
  );
  const [localVersion, setLocalVersion] = useState(0);

  // 远端增强数据（后台并发拉取，绝不阻塞首屏本地渲染）
  const [learningPaths, setLearningPaths] = useState<LearningPath[] | null>(null);
  const [roadmapTracks, setRoadmapTracks] = useState<RoadmapTrack[] | null>(null);
  const [remoteDeckCards, setRemoteDeckCards] = useState<FlashcardItem[] | null>(null);
  const [cloudBookmarks, setCloudBookmarks] = useState<BookmarkItem[]>([]);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  // 快速灵感闪念（Quick Capture Memo）
  const [memoDraft, setMemoDraft] = useState('');
  const [memoTagInput, setMemoTagInput] = useState('');

  // Wave 12: 可视化分析舱选中状态
  const [selectedForecastDayIdx, setSelectedForecastDayIdx] = useState<number>(0);
  const [selectedRadarDimId, setSelectedRadarDimId] =
    useState<KnowledgeRadarDimensionId>('rl-alignment');

  // Tab 1: 全站笔记总库检索、#标签速筛、笔记转闪卡闭环 & 原地编辑/删除确认
  const [noteQuery, setNoteQuery] = useState('');
  const [noteKindFilter, setNoteKindFilter] = useState<WorkspaceNoteKindFilter>('all');
  const [noteTagFilter, setNoteTagFilter] = useState<string | null>(null);
  const [editingNoteKey, setEditingNoteKey] = useState<string | null>(null);
  const [editingNoteText, setEditingNoteText] = useState('');
  const [confirmDeleteNoteKey, setConfirmDeleteNoteKey] = useState<string | null>(null);
  const [flashcardDraft, setFlashcardDraft] = useState<NoteToFlashcardDraft | null>(null);
  const [flashcardTagInput, setFlashcardTagInput] = useState('');
  const [convertedNoteKeys, setConvertedNoteKeys] = useState<Record<string, string>>({});

  // Tab 2: 稍后精读与云端书签筛选 + 拖拽自定义优先级顺序
  const [readingFilter, setReadingFilter] = useState<ReadingFilter>('all');
  const [readingQuery, setReadingQuery] = useState('');
  const [removingBookmarkId, setRemovingBookmarkId] = useState<number | null>(null);
  const [readingOrderIds, setReadingOrderIds] = useState<string[]>(() => readPersistedReadingOrder());

  // Tab 3: 派生 Prompt 检索与展开
  const [promptQuery, setPromptQuery] = useState('');
  const [expandedForkId, setExpandedForkId] = useState<string | null>(null);
  const [confirmDeleteForkId, setConfirmDeleteForkId] = useState<string | null>(null);
  const [copiedForkId, setCopiedForkId] = useState<string | null>(null);

  // Tab 4: Obsidian 导出预览 & JSON 档案导入
  const [showMarkdownPreview, setShowMarkdownPreview] = useState(false);
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [importResult, setImportResult] = useState<WorkspaceBackupImportResult | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Wave 15: 全站 Research OS 数字学术护照导入导出
  const [passportImportResult, setPassportImportResult] =
    useState<ResearchOsPassportImportResult | null>(null);
  const passportFileInputRef = useRef<HTMLInputElement | null>(null);

  // 同步 URL ?tab= 参数变化
  useEffect(() => {
    const param = searchParams.get('tab') as WorkspaceTab | null;
    if (param && VALID_TABS.includes(param) && param !== activeTab) {
      setActiveTab(param);
    }
  }, [searchParams, activeTab]);

  const handleSelectTab = useCallback(
    (tab: WorkspaceTab) => {
      setActiveTab(tab);
      const next = new URLSearchParams(searchParams);
      if (tab === 'notes') {
        next.delete('tab');
      } else {
        next.set('tab', tab);
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const bumpLocal = useCallback(() => {
    setLocalVersion((v) => v + 1);
  }, []);

  // 监听跨页面 / 跨标签页本地存储变更事件
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onSync = () => setLocalVersion((v) => v + 1);
    window.addEventListener('storage', onSync);
    window.addEventListener(LEARNING_PROGRESS_EVENT, onSync);
    window.addEventListener(ROADMAP_PROGRESS_EVENT, onSync);
    window.addEventListener(OFFLINE_VAULT_CHANGED_EVENT, onSync);
    window.addEventListener(WORKSPACE_MEMOS_CHANGED_EVENT, onSync);
    window.addEventListener(RESEARCH_OS_PASSPORT_CHANGED_EVENT, onSync);
    return () => {
      window.removeEventListener('storage', onSync);
      window.removeEventListener(LEARNING_PROGRESS_EVENT, onSync);
      window.removeEventListener(ROADMAP_PROGRESS_EVENT, onSync);
      window.removeEventListener(OFFLINE_VAULT_CHANGED_EVENT, onSync);
      window.removeEventListener(WORKSPACE_MEMOS_CHANGED_EVENT, onSync);
      window.removeEventListener(RESEARCH_OS_PASSPORT_CHANGED_EVENT, onSync);
    };
  }, []);

  // 后台优雅并发拉取远端增强数据（专栏目录、6 大路线图、闪卡池、登录用户云端书签）
  const fetchRemoteEnrichments = useCallback(async () => {
    setIsSyncing(true);
    if (isAuthenticated) {
      setCloudLoading(true);
      setCloudError(null);
    } else {
      setCloudBookmarks([]);
      setCloudError(null);
    }

    const tasks: Promise<void>[] = [
      getLearningPaths()
        .then((res) => {
          if (res?.tracks && Array.isArray(res.tracks)) {
            setLearningPaths(res.tracks);
          }
        })
        .catch(() => {
          // 离线或接口不可用时自动保留 FALLBACK_CURRICULUM_TRACKS
        }),
      api
        .get<RoadmapsApiResponse>('/roadmaps/tracks')
        .then((res) => {
          if (res.data?.tracks && Array.isArray(res.data.tracks)) {
            setRoadmapTracks(res.data.tracks);
          }
        })
        .catch(() => {
          // 离线降级
        }),
      api
        .get<{ cards?: FlashcardItem[] }>('/deck/cards')
        .then((res) => {
          if (Array.isArray(res.data?.cards)) {
            setRemoteDeckCards(res.data.cards);
          }
        })
        .catch(() => {
          // 离线降级：纯本地统计依然可用
        }),
    ];

    if (isAuthenticated) {
      tasks.push(
        getMyBookmarks({ page: 1, page_size: 100 })
          .then((res) => {
            setCloudBookmarks(Array.isArray(res?.data) ? res.data : []);
            setCloudError(null);
          })
          .catch(() => {
            setCloudError('云端书签同步暂不可用，已优先展示本地收藏资产');
          })
          .finally(() => {
            setCloudLoading(false);
          }),
      );
    }

    await Promise.allSettled(tasks);
    setIsSyncing(false);
  }, [isAuthenticated]);

  useEffect(() => {
    void fetchRemoteEnrichments();
  }, [fetchRemoteEnrichments]);

  // 聚合全站第二大脑快照（同步瞬时产出）
  const snapshot = useMemo(() => {
    // localVersion 作为显式依赖驱动本地存储变更重算
    void localVersion;
    return aggregateWorkspaceSnapshot({
      learningPaths,
      roadmapTracks,
      remoteDeckCards,
      cloudBookmarks,
    });
  }, [localVersion, learningPaths, roadmapTracks, remoteDeckCards, cloudBookmarks]);

  // Wave 15: 聚合五大专栏认证勋章墙、/lab 实验夹、/studio 蓝图夹与跨模块研究成就
  const achievements = useMemo(() => {
    void localVersion;
    return aggregateResearchOsAchievements();
  }, [localVersion]);

  // Tab 1 检索结果（支持多词 + 类型 + #标签云速筛）
  const filteredNotes = useMemo(
    () => searchWorkspaceNotes(snapshot.notes, noteQuery, noteKindFilter, noteTagFilter),
    [snapshot.notes, noteQuery, noteKindFilter, noteTagFilter],
  );

  // Tab 2 精读检索过滤（结合用户拖拽持久化优先级顺序）
  const normalizedReadingQuery = readingQuery.trim().toLowerCase();
  const filteredCloudBookmarks = useMemo(() => {
    if (readingFilter !== 'all' && readingFilter !== 'cloud') return [];
    const base = !normalizedReadingQuery
      ? snapshot.reading.cloudBookmarks
      : snapshot.reading.cloudBookmarks.filter((b) =>
          `${b.title} ${b.summary || ''} ${b.target_type}`.toLowerCase().includes(normalizedReadingQuery),
        );
    return applyPersistedOrder(base, (b) => `cloud:${b.id}`, readingOrderIds);
  }, [snapshot.reading.cloudBookmarks, readingFilter, normalizedReadingQuery, readingOrderIds]);

  const filteredStarredItems = useMemo(() => {
    if (readingFilter !== 'all' && readingFilter !== 'starred') return [];
    const base = !normalizedReadingQuery
      ? snapshot.reading.starredItems
      : snapshot.reading.starredItems.filter((item) =>
          `${item.title} ${item.summary || ''} ${item.source || ''} ${item.categoryLabel || ''}`
            .toLowerCase()
            .includes(normalizedReadingQuery),
        );
    return applyPersistedOrder(base, (item) => `star:${item.key}`, readingOrderIds);
  }, [snapshot.reading.starredItems, readingFilter, normalizedReadingQuery, readingOrderIds]);

  const filteredVaultItems = useMemo(() => {
    if (readingFilter !== 'all' && readingFilter !== 'vault') return [];
    const base = !normalizedReadingQuery
      ? snapshot.reading.vaultItems
      : snapshot.reading.vaultItems.filter((item) =>
          `${item.title} ${item.summary || ''} ${item.category || ''} ${item.seriesTitle || ''}`
            .toLowerCase()
            .includes(normalizedReadingQuery),
        );
    return applyPersistedOrder(base, (item) => `vault:${item.key}`, readingOrderIds);
  }, [snapshot.reading.vaultItems, readingFilter, normalizedReadingQuery, readingOrderIds]);

  const updateReadingGroupOrder = useCallback(
    (prefix: 'cloud:' | 'star:' | 'vault:', nextGroupIds: string[]) => {
      setReadingOrderIds((prev) => {
        const preservedOthers = prev.filter((id) => !id.startsWith(prefix));
        const merged = [...preservedOthers, ...nextGroupIds];
        savePersistedReadingOrder(merged);
        return merged;
      });
    },
    [],
  );

  const handleResetReadingOrder = useCallback(() => {
    setReadingOrderIds([]);
    savePersistedReadingOrder([]);
    showToast('已重置稍后精读与书签自定义排序', 'info');
  }, [showToast]);

  // Tab 3 派生 Prompt 过滤
  const filteredForks = useMemo(() => {
    const q = promptQuery.trim().toLowerCase();
    if (!q) return snapshot.promptForks;
    return snapshot.promptForks.filter((f) =>
      `${f.title} ${f.sourceTitle} ${f.sourceCategory} ${f.note || ''} ${f.content}`
        .toLowerCase()
        .includes(q),
    );
  }, [snapshot.promptForks, promptQuery]);

  // Obsidian 导出 Markdown 预览（仅当打开预览或导出时生成）
  const obsidianPreviewMd = useMemo(() => {
    if (!showMarkdownPreview) return '';
    return buildObsidianKnowledgeBundleMarkdown(snapshot);
  }, [showMarkdownPreview, snapshot]);

  // 动作：快速记录一条全局灵感闪念
  const handleQuickCapture = useCallback(
    (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      const content = memoDraft.trim();
      if (!content) {
        showToast('请输入灵感闪念内容后再保存', 'info');
        return;
      }
      const extraTags = memoTagInput
        .split(/[,，\s]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      const { created } = addWorkspaceMemo({ content, tags: extraTags });
      if (created) {
        setMemoDraft('');
        setMemoTagInput('');
        bumpLocal();
        showToast('已记入全站研究笔记总库', 'success');
      }
    },
    [memoDraft, memoTagInput, bumpLocal, showToast],
  );

  // 动作：编辑笔记/闪念
  const handleStartEditNote = useCallback((entry: WorkspaceNoteEntry) => {
    setEditingNoteKey(`${entry.docKey}:${entry.id}`);
    setEditingNoteText(entry.content);
    setConfirmDeleteNoteKey(null);
  }, []);

  const handleSaveEditNote = useCallback(
    (entry: WorkspaceNoteEntry) => {
      if (!editingNoteText.trim()) {
        showToast('笔记内容不能为空', 'info');
        return;
      }
      updateWorkspaceNoteEntry(entry, editingNoteText);
      setEditingNoteKey(null);
      setEditingNoteText('');
      bumpLocal();
      showToast('已更新研究笔记', 'success');
    },
    [editingNoteText, bumpLocal, showToast],
  );

  const handleDeleteNote = useCallback(
    (entry: WorkspaceNoteEntry) => {
      deleteWorkspaceNoteEntry(entry);
      setConfirmDeleteNoteKey(null);
      bumpLocal();
      showToast('已删除该条笔记', 'info');
    },
    [bumpLocal, showToast],
  );

  const handleTogglePinMemo = useCallback(
    (memoId: string) => {
      togglePinWorkspaceMemo(memoId);
      bumpLocal();
    },
    [bumpLocal],
  );

  // Wave 12 动作：点击 #标签云 速筛
  const handleToggleNoteTag = useCallback((tag: string) => {
    setNoteTagFilter((cur) => (cur === tag ? null : tag));
  }, []);

  // Wave 12 动作：「笔记 / 闪念 → /deck 自建闪卡」知识内化闭环
  const handleOpenFlashcardConverter = useCallback((entry: WorkspaceNoteEntry) => {
    const draft = buildFlashcardDraftFromNote(entry);
    setFlashcardDraft(draft);
    setFlashcardTagInput(draft.tags.join(' '));
    setEditingNoteKey(null);
    setConfirmDeleteNoteKey(null);
  }, []);

  const handleCancelFlashcardConverter = useCallback(() => {
    setFlashcardDraft(null);
    setFlashcardTagInput('');
  }, []);

  const handleConfirmConvertToFlashcard = useCallback(() => {
    if (!flashcardDraft) return;
    const question = flashcardDraft.question.trim();
    const answer = flashcardDraft.answer.trim();
    if (!question || !answer) {
      showToast('闪卡正面问题与背面解析均不能为空', 'info');
      return;
    }
    const parsedTags = flashcardTagInput
      .split(/[,，\s]+/)
      .map((t) => t.trim().replace(/^#+/, ''))
      .filter(Boolean);
    try {
      const { created } = convertWorkspaceNoteToFlashcard({
        ...flashcardDraft,
        question,
        answer,
        tags: parsedTags.length > 0 ? parsedTags : flashcardDraft.tags,
      });
      setConvertedNoteKeys((prev) => ({ ...prev, [flashcardDraft.noteKey]: created.id }));
      setFlashcardDraft(null);
      setFlashcardTagInput('');
      bumpLocal();
      showToast('已一键存入 /deck 自建闪卡库，今日 SM-2 复习负载 +1', 'success');
    } catch {
      showToast('创建闪卡失败，请检查问题与解析内容', 'error');
    }
  }, [flashcardDraft, flashcardTagInput, bumpLocal, showToast]);

  const handleCopySingleNote = useCallback(
    async (entry: WorkspaceNoteEntry) => {
      const lines: string[] = [];
      if (entry.quote) {
        lines.push(`> ${entry.quote}`);
      }
      if (entry.content) {
        lines.push(entry.content);
      }
      if (entry.docUrl) {
        lines.push(`来源：[${entry.docTitle}](https://blog.qianxi7988.me${entry.docUrl})`);
      }
      const ok = await copyToClipboard(lines.join('\n\n'));
      showToast(ok ? '已复制 Markdown 片段' : '复制失败，请手动选中复制', ok ? 'success' : 'error');
    },
    [showToast],
  );

  // 动作：取消云端书签 / 取消 AIHot 星标
  const handleRemoveCloudBookmark = useCallback(
    async (bm: BookmarkItem) => {
      setRemovingBookmarkId(bm.id);
      try {
        await toggleBookmark(bm.target_type, bm.target_id);
        setCloudBookmarks((prev) => prev.filter((item) => item.id !== bm.id));
        showToast('已取消云端书签收藏', 'info');
      } catch {
        showToast('取消收藏失败，请稍后重试', 'error');
      } finally {
        setRemovingBookmarkId(null);
      }
    },
    [showToast],
  );

  const handleRemoveStarred = useCallback(
    (key: string) => {
      removeStarredItem(key);
      bumpLocal();
      showToast('已移出 AIHot 稍后精读', 'info');
    },
    [bumpLocal, showToast],
  );

  // 动作：派生 Prompt 操作
  const handleCopyFork = useCallback(
    async (fork: PromptFork) => {
      const ok = await copyToClipboard(fork.content);
      if (ok) {
        setCopiedForkId(fork.id);
        window.setTimeout(() => setCopiedForkId((cur) => (cur === fork.id ? null : cur)), 1600);
        showToast('已复制派生 Prompt 内容', 'success');
      } else {
        showToast('复制失败，请手动选中复制', 'error');
      }
    },
    [showToast],
  );

  const handleDeleteFork = useCallback(
    (forkId: string) => {
      removeWorkspacePromptFork(forkId);
      setConfirmDeleteForkId(null);
      bumpLocal();
      showToast('已删除该派生 Prompt', 'info');
    },
    [bumpLocal, showToast],
  );

  const handleExportForksJson = useCallback(() => {
    const json = exportPromptForksJson(snapshot.promptForks);
    const today = new Date().toISOString().slice(0, 10);
    triggerTextFileDownload(
      `devlog-prompt-forks-${today}.json`,
      json,
      'application/json;charset=utf-8',
    );
    showToast('已导出派生 Prompt JSON 备份', 'success');
  }, [snapshot.promptForks, showToast]);

  // 动作：Obsidian 整库导出 & 全量 JSON 导入导出
  const handleDownloadObsidian = useCallback(() => {
    const ok = downloadObsidianKnowledgeBundle(snapshot);
    showToast(
      ok ? '已下载 Obsidian / Logseq 整库知识包 (.md)' : '导出失败，当前浏览器受限',
      ok ? 'success' : 'error',
    );
  }, [snapshot, showToast]);

  const handleCopyObsidianMarkdown = useCallback(async () => {
    const md = buildObsidianKnowledgeBundleMarkdown(snapshot);
    const ok = await copyToClipboard(md);
    showToast(
      ok ? '已复制整库 Obsidian Markdown 到剪贴板' : '复制失败，请使用下载按钮',
      ok ? 'success' : 'error',
    );
  }, [snapshot, showToast]);

  const handleDownloadJsonBackup = useCallback(() => {
    const ok = downloadWorkspaceBackupJson();
    showToast(
      ok ? '已下载完整个人知识档案 (.json)' : '导出失败，请检查浏览器权限',
      ok ? 'success' : 'error',
    );
  }, [showToast]);

  // Wave 15 动作：导出 / 恢复全站 Research OS 数字学术护照 (.json)
  const handleExportResearchPassport = useCallback(() => {
    const { ok, bundle } = downloadFullResearchOsPassport();
    if (ok) {
      const s = bundle.summary;
      showToast(
        `已导出全站学术护照：证书 ${s.certificates} 张 · 笔记/闪念 ${s.reader_notes + s.workspace_memos} 条 · 实验/蓝图 ${s.lab_snippets + s.studio_blueprints} 份 · 闪卡 ${s.srs_tracked + s.srs_custom_cards} 项`,
        'success',
      );
    } else {
      showToast('导出学术护照失败，请检查浏览器下载权限', 'error');
    }
  }, [showToast]);

  const handleImportResearchPassportFile = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        const res = importFullResearchOsPassport(text);
        setPassportImportResult(res);
        if (res.ok) {
          bumpLocal();
          showToast(res.summaryMessage || '全站学术护照已无损合并到本机工作台', 'success');
        } else {
          showToast(res.error || '导入学术护照失败', 'error');
        }
      } catch {
        const failRes: ResearchOsPassportImportResult = {
          ok: false,
          error: '读取学术护照文件失败，请确认文件完整未损坏',
        };
        setPassportImportResult(failRes);
        showToast(failRes.error || '读取学术护照文件失败', 'error');
      }
    },
    [bumpLocal, showToast],
  );

  const handleFilterPinnedMemoTag = useCallback(
    (tag: string) => {
      handleSelectTab('notes');
      setNoteKindFilter('memo');
      setNoteTagFilter(tag);
    },
    [handleSelectTab],
  );

  const handleImportJsonFile = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        // 自动识别 v2 全站数字学术护照，无缝路由至无损合并恢复器
        let isV2Passport = false;
        try {
          const preview = JSON.parse(text) as { schema?: unknown } | null;
          isV2Passport = Boolean(
            preview && typeof preview === 'object' && preview.schema === RESEARCH_OS_PASSPORT_SCHEMA,
          );
        } catch {
          isV2Passport = false;
        }
        if (isV2Passport) {
          const v2Res = importFullResearchOsPassport(text);
          setPassportImportResult(v2Res);
          if (v2Res.ok && v2Res.stats) {
            setImportResult({
              ok: true,
              stats: {
                lessons: v2Res.stats.lessons,
                notedDocs: 0,
                notes: v2Res.stats.readerNotes,
                promptForks: v2Res.stats.promptForks,
                promptFavorites: 0,
                starredItems: v2Res.stats.starredItems,
                recentVisits: 0,
              },
              workspaceStats: {
                memos: v2Res.stats.memos,
                srsTracked: v2Res.stats.srsTracked,
                customCards: v2Res.stats.srsCustomCards,
                roadmapExtra: v2Res.stats.roadmapExtra,
              },
            });
            bumpLocal();
            showToast(v2Res.summaryMessage || '全站学术护照已无损合并到本机工作台', 'success');
          } else {
            setImportResult({ ok: false, error: v2Res.error || '导入学术护照失败' });
            showToast(v2Res.error || '导入学术护照失败', 'error');
          }
          return;
        }
        const res = importWorkspaceBackupJson(text, importMode);
        setImportResult(res);
        if (res.ok) {
          bumpLocal();
          showToast(
            importMode === 'merge' ? '档案已无损合并到本机工作台' : '档案已覆盖导入本机工作台',
            'success',
          );
        } else {
          showToast(res.error || '导入失败', 'error');
        }
      } catch {
        setImportResult({ ok: false, error: '读取备份文件失败，请确认文件未损坏' });
        showToast('读取备份文件失败', 'error');
      }
    },
    [importMode, bumpLocal, showToast],
  );

  const { srs, learning, reading } = snapshot;
  const nextRec = learning.nextRecommendation;

  const tabsConfig: Array<{
    id: WorkspaceTab;
    label: string;
    shortLabel: string;
    count?: number;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      id: 'notes',
      label: '全站研究笔记总库',
      shortLabel: '笔记总库',
      count: snapshot.notes.length,
      icon: BookOpen,
    },
    {
      id: 'reading',
      label: '稍后精读与云端书签',
      shortLabel: '精读/书签',
      count: reading.totalSavedCount,
      icon: Star,
    },
    {
      id: 'prompts',
      label: '我的派生 Prompt 仓',
      shortLabel: '派生 Prompt',
      count: snapshot.promptForks.length,
      icon: GitFork,
    },
    {
      id: 'export',
      label: '知识库导出与备份',
      shortLabel: '导出/备份',
      icon: FileDown,
    },
  ];

  return (
    <div className="min-h-screen bg-slate-50/70 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 overflow-x-hidden pb-24 md:pb-16">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-6 sm:pt-8 space-y-6">
        {/* 顶部标题与状态条 */}
        <header className="flex flex-col gap-3.5">
          <div className="space-y-1.5 min-w-0">
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-xs font-medium bg-indigo-50 text-indigo-700 border border-indigo-200/70 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800/60">
              <Brain className="w-3.5 h-3.5" />
              <span>Personal Second Brain · Local-First</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white break-words">
              个人 AI 研究工作台
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 max-w-3xl">
              将散落在文章、AI 热点、56 讲专栏、6 大路线图、SM-2 闪卡与 Prompt 实验室里的研究资产收束为一站式个人第二大脑。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full">
            <button
              type="button"
              data-passport-action="export"
              onClick={handleExportResearchPassport}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-500 shadow-sm transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>🛂 导出学术护照 (.json)</span>
            </button>

            <button
              type="button"
              data-passport-action="import"
              onClick={() => passportFileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 hover:border-indigo-400 dark:hover:border-indigo-600 transition-colors"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>恢复学术护照 (.json)</span>
            </button>
            <input
              ref={passportFileInputRef}
              data-passport-input="import"
              type="file"
              accept="application/json,.json"
              onChange={(e) => void handleImportResearchPassportFile(e)}
              className="hidden"
            />

            {isAuthenticated ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60">
                <Cloud className="w-3.5 h-3.5" />
                <span>{user?.display_name || user?.username} · 云端书签已联动</span>
              </span>
            ) : (
              <Link
                to="/login"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:border-indigo-400 dark:hover:border-indigo-600 transition-colors"
              >
                <CloudOff className="w-3.5 h-3.5 text-slate-400" />
                <span>本地模式 · 登录同步云端书签</span>
              </Link>
            )}

            <button
              type="button"
              onClick={() => dispatchOpenOfflineVault({ tab: 'vault' })}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:border-sky-400 dark:hover:border-sky-600 transition-colors"
            >
              <HardDrive className="w-3.5 h-3.5 text-sky-500" />
              <span>离线仓 {reading.vaultStats.count} 篇</span>
            </button>

            <button
              type="button"
              onClick={() => {
                bumpLocal();
                void fetchRemoteEnrichments();
              }}
              disabled={isSyncing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-60"
              aria-label="刷新工作台数据"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>刷新</span>
            </button>
          </div>
        </header>

        {/* Wave 15: 全站学术护照导入恢复结果提示条 */}
        {passportImportResult && (
          <div
            data-passport-status={passportImportResult.ok ? 'ok' : 'error'}
            className={`rounded-xl px-4 py-3 text-xs border flex items-center justify-between gap-3 ${
              passportImportResult.ok
                ? 'bg-emerald-50/90 dark:bg-emerald-950/35 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200'
                : 'bg-rose-50/90 dark:bg-rose-950/35 border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span className="break-words">
                {passportImportResult.ok
                  ? passportImportResult.summaryMessage
                  : `学术护照导入失败：${passportImportResult.error}`}
              </span>
            </div>
            <button
              type="button"
              aria-label="关闭学术护照提示"
              onClick={() => setPassportImportResult(null)}
              className="p-1 rounded-md hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* 顶部「🎯 今日科研焦点舱」 */}
        <section
          aria-label="今日科研焦点舱"
          className="grid grid-cols-1 lg:grid-cols-3 gap-4"
        >
          {/* 焦点卡 1：SM-2 主动回忆闪卡 */}
          <SpotlightCard className="rounded-2xl bg-white dark:bg-slate-900/90 border border-slate-200/90 dark:border-slate-800 p-5 flex flex-col justify-between shadow-sm">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                  <Flame className="w-4 h-4" />
                  SM-2 今日待复习
                </span>
                <span className="text-xs px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200/70 dark:border-amber-800/50 tabular-nums">
                  连续 <RollingNumber value={srs.streakDays} /> 天
                </span>
              </div>

              <div className="flex items-baseline gap-3">
                <RollingNumber
                  value={srs.dueCount}
                  className="text-4xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-white"
                />
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  张待复习 · 今日已刷 <RollingNumber value={srs.reviewedToday} /> 次
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 pt-1 text-center">
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 px-2 py-2 border border-slate-100 dark:border-slate-800">
                  <div className="text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    <RollingNumber value={srs.totalCards} />
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">总卡数</div>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 px-2 py-2 border border-slate-100 dark:border-slate-800">
                  <div className="text-sm font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                    <RollingNumber value={srs.masteredCount} />
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">已掌握</div>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 px-2 py-2 border border-slate-100 dark:border-slate-800">
                  <div className="text-sm font-semibold tabular-nums text-violet-600 dark:text-violet-400">
                    <RollingNumber value={srs.customCardsCount} />
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">自建卡</div>
                </div>
              </div>
            </div>

            <div className="pt-4 mt-4 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2">
              <Link
                to="/deck"
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-medium bg-slate-900 text-white hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 transition-colors"
              >
                <Layers className="w-4 h-4" />
                <span>{srs.dueCount > 0 ? '开始今日闪卡复习' : '进入知识闪卡仓'}</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          </SpotlightCard>

          {/* 焦点卡 2：下一节待攻坚课程/路线图章节 */}
          <SpotlightCard className="rounded-2xl bg-white dark:bg-slate-900/90 border border-slate-200/90 dark:border-slate-800 p-5 flex flex-col justify-between shadow-sm">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                  <Target className="w-4 h-4" />
                  🎯 下一节待攻坚
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  专栏 <RollingNumber value={learning.completedLessons} />/{learning.totalLessons} (<RollingNumber value={learning.curriculumPercent} suffix="%" />)
                </span>
              </div>

              <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-violet-500 transition-all duration-300"
                  style={{ width: `${Math.min(100, Math.max(0, learning.curriculumPercent))}%` }}
                />
              </div>

              <div className="rounded-xl bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200/70 dark:border-indigo-900/60 p-3 space-y-1">
                <div className="flex items-center justify-between gap-2 text-[11px] text-indigo-700 dark:text-indigo-300 font-medium">
                  <span className="truncate">{nextRec.trackTitle}</span>
                  <span className="shrink-0 px-1.5 py-0.5 rounded bg-indigo-100/80 dark:bg-indigo-900/60">
                    {nextRec.stageOrLessonLabel}
                  </span>
                </div>
                <p className="text-sm font-semibold text-slate-900 dark:text-white line-clamp-2 leading-snug">
                  {nextRec.title}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-1">
                  {nextRec.reason}
                  {nextRec.estimatedMinutes ? ` · 约 ${nextRec.estimatedMinutes} 分钟` : ''}
                </p>
              </div>
            </div>

            <div className="pt-4 mt-4 border-t border-slate-100 dark:border-slate-800/80 flex items-center gap-2">
              <Link
                to={nextRec.url}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-medium bg-indigo-600 text-white hover:bg-indigo-500 transition-colors"
              >
                <Compass className="w-4 h-4" />
                <span>继续攻坚</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                to="/roadmaps"
                className="px-3 py-2 rounded-xl text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors shrink-0"
              >
                路线图
              </Link>
            </div>
          </SpotlightCard>

          {/* 焦点卡 3：快速记录全局科研灵感闪念（Quick Capture Memo） */}
          <form
            onSubmit={handleQuickCapture}
            className="rounded-2xl bg-white dark:bg-slate-900/90 border border-slate-200/90 dark:border-slate-800 p-5 flex flex-col justify-between shadow-sm"
          >
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                  <Lightbulb className="w-4 h-4" />
                  灵感闪念速记
                </span>
                <span className="text-[11px] text-slate-400 dark:text-slate-500">
                  Ctrl + Enter 保存
                </span>
              </div>

              <textarea
                value={memoDraft}
                onChange={(e) => setMemoDraft(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                    e.preventDefault();
                    handleQuickCapture();
                  }
                }}
                rows={3}
                maxLength={4000}
                placeholder="记下一条论文洞察、公式推导灵感或工程复现想法…（支持 #GRPO #KV缓存 自动打标）"
                className="w-full rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500 resize-none"
              />

              <div className="flex items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <Tag className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={memoTagInput}
                    onChange={(e) => setMemoTagInput(e.target.value)}
                    placeholder="可选标签（空格或逗号分隔）"
                    className="w-full rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 pl-8 pr-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                  />
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>记入脑库</span>
                </button>
              </div>
            </div>

            <div className="pt-3 mt-3 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>已沉淀 {snapshot.memosCount} 条闪念 · {snapshot.notedDocsCount} 篇文献批注</span>
              <button
                type="button"
                onClick={() => handleSelectTab('export')}
                className="text-indigo-600 dark:text-indigo-400 hover:underline font-medium"
              >
                导出 Obsidian →
              </button>
            </div>
          </form>
        </section>

        {/* Wave 12: 📊 个人认知掌控度可视化分析舱（零依赖原生 SVG） */}
        <section
          aria-label="个人认知掌控度可视化分析舱"
          className="grid grid-cols-1 lg:grid-cols-2 gap-4"
        >
          <SrsForecastChartCard
            forecast={snapshot.srsForecast}
            selectedIdx={selectedForecastDayIdx}
            onSelectIdx={setSelectedForecastDayIdx}
          />
          <KnowledgeRadarChartCard
            radar={snapshot.knowledgeRadar}
            selectedDimId={selectedRadarDimId}
            onSelectDimId={setSelectedRadarDimId}
          />
        </section>

        {/* Wave 15: 🎓 五大专栏学术认证勋章墙 & 实验资产舱 */}
        <CertHubAndAssetsSection
          achievements={achievements}
          onFilterPinnedMemoTag={handleFilterPinnedMemoTag}
        />

        {/* 四大工作区页签导航 */}
        <nav
          role="tablist"
          aria-label="研究工作区页签"
          className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-slate-200 dark:border-slate-800 scrollbar-none"
        >
          {tabsConfig.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleSelectTab(tab.id)}
                className={`relative inline-flex items-center gap-2 px-3.5 py-2.5 rounded-t-xl text-sm font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'text-indigo-700 dark:text-indigo-300'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-slate-100/70 dark:hover:bg-slate-900/40'
                }`}
              >
                {active && (
                  <m.span
                    layoutId={allowSpringLayout ? 'workspace-main-tab' : undefined}
                    transition={isMotionOff ? { duration: 0 } : SPRING_TABS}
                    aria-hidden="true"
                    className="absolute inset-0 rounded-t-xl bg-white dark:bg-slate-900/90 border-b-2 border-indigo-600"
                  />
                )}
                <span className="relative z-10 inline-flex items-center gap-2">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">{tab.label}</span>
                  <span className="sm:hidden">{tab.shortLabel}</span>
                  {typeof tab.count === 'number' && (
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[11px] tabular-nums ${
                        active
                          ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300'
                          : 'bg-slate-200/80 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                      }`}
                    >
                      {tab.count}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </nav>

        {/* ================================================================ */}
        {/* Tab 1: 📓 全站研究笔记总库                                         */}
        {/* ================================================================ */}
        {activeTab === 'notes' && (
          <section className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1 min-w-0 max-w-xl">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={noteQuery}
                  onChange={(e) => setNoteQuery(e.target.value)}
                  placeholder="全文检索所有随文批注、划词金句、章节标题与灵感闪念（支持空格多词）…"
                  className="w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 pl-9 pr-9 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                />
                {noteQuery && (
                  <button
                    type="button"
                    onClick={() => setNoteQuery('')}
                    aria-label="清空搜索词"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    { id: 'all', label: `全部 (${snapshot.notes.length})` },
                    { id: 'note', label: `批注 (${snapshot.readerNotesCount})` },
                    { id: 'quote', label: `金句 (${snapshot.quotesCount})` },
                    { id: 'memo', label: `闪念 (${snapshot.memosCount})` },
                  ] as const
                ).map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setNoteKindFilter(pill.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      noteKindFilter === pill.id
                        ? 'bg-slate-900 text-white dark:bg-indigo-600'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Wave 12: 可点击 #标签 云速筛胶囊 */}
            {snapshot.noteTagCloud.length > 0 && (
              <div
                aria-label="笔记标签速筛"
                className="flex items-center gap-1.5 flex-wrap rounded-xl bg-white/80 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800/80 px-3 py-2"
              >
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1">
                  <Tag className="w-3 h-3" />
                  <span>标签速筛</span>
                </span>
                <button
                  type="button"
                  onClick={() => setNoteTagFilter(null)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors ${
                    noteTagFilter === null
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  全部标签
                </button>
                {snapshot.noteTagCloud.map((item) => {
                  const isActive = noteTagFilter === item.tag;
                  return (
                    <button
                      key={item.tag}
                      type="button"
                      onClick={() => handleToggleNoteTag(item.tag)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors ${
                        isActive
                          ? 'bg-indigo-600 text-white shadow-sm'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-indigo-50 hover:text-indigo-700 dark:hover:bg-indigo-950/60 dark:hover:text-indigo-300'
                      }`}
                    >
                      <span>#{item.tag}</span>
                      <span
                        className={`text-[10px] tabular-nums ${
                          isActive ? 'text-indigo-100' : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {item.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {filteredNotes.length === 0 ? (
              <div className="rounded-2xl bg-white dark:bg-slate-900/80 border border-dashed border-slate-300 dark:border-slate-800 p-10 text-center space-y-3">
                <BookOpen className="w-10 h-10 mx-auto text-slate-300 dark:text-slate-600" />
                <div className="space-y-1">
                  <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                    {snapshot.notes.length === 0
                      ? '你的第二大脑笔记总库还是空的'
                      : '没有匹配当前筛选条件的笔记'}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {snapshot.notes.length === 0
                      ? '可在上方「灵感闪念速记」直接写一条，或在阅读文章/AI 热点时划词摘录并记录推导批注。'
                      : '试试更换关键词或切换回「全部」类型。'}
                  </p>
                </div>
                {snapshot.notes.length === 0 && (
                  <div className="flex items-center justify-center gap-2 pt-2">
                    <Link
                      to="/articles"
                      className="px-3.5 py-2 rounded-xl text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-500"
                    >
                      去精读原创文章
                    </Link>
                    <Link
                      to="/hotspots"
                      className="px-3.5 py-2 rounded-xl text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                    >
                      去探索 AI 热点
                    </Link>
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredNotes.map((entry) => {
                  const uniqueKey = `${entry.docKey}:${entry.id}`;
                  const isEditing = editingNoteKey === uniqueKey;
                  const isConfirmingDelete = confirmDeleteNoteKey === uniqueKey;
                  const isConvertingFlashcard = flashcardDraft?.noteKey === uniqueKey;
                  const isConverted = Boolean(convertedNoteKeys[uniqueKey]);

                  return (
                    <article
                      key={uniqueKey}
                      className="rounded-2xl bg-white dark:bg-slate-900/90 border border-slate-200/90 dark:border-slate-800 p-4 flex flex-col justify-between gap-3 shadow-sm hover:border-indigo-300/80 dark:hover:border-indigo-800/80 transition-colors"
                    >
                      <div className="space-y-2.5 min-w-0">
                        {/* 元信息头 */}
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                            {entry.kind === 'memo' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200/70 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60">
                                <Lightbulb className="w-3 h-3" />
                                灵感闪念
                              </span>
                            ) : entry.kind === 'quote' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-amber-50 text-amber-700 border border-amber-200/70 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60">
                                <Quote className="w-3 h-3" />
                                划词金句
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-indigo-50 text-indigo-700 border border-indigo-200/70 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800/60">
                                <FileText className="w-3 h-3" />
                                随文批注
                              </span>
                            )}

                            {entry.pinned && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[11px] font-medium bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
                                <Pin className="w-3 h-3" />
                                置顶
                              </span>
                            )}

                            {entry.docUrl ? (
                              <Link
                                to={entry.docUrl}
                                className="text-xs font-semibold text-slate-800 dark:text-slate-200 hover:text-indigo-600 dark:hover:text-indigo-400 truncate max-w-[240px]"
                                title={entry.docTitle}
                              >
                                {entry.docTitle}
                              </Link>
                            ) : (
                              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                                {entry.docTitle}
                              </span>
                            )}
                          </div>

                          <span className="text-[11px] text-slate-400 dark:text-slate-500 shrink-0">
                            {formatShortTime(entry.updatedAt || entry.createdAt)}
                          </span>
                        </div>

                        {entry.heading && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            章节：{entry.heading}
                          </div>
                        )}

                        {/* 划词金句展示 */}
                        {entry.quote && (
                          <blockquote className="pl-3 py-1.5 border-l-2 border-amber-400 dark:border-amber-500/80 bg-amber-50/40 dark:bg-amber-950/20 rounded-r-lg text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap break-words">
                            {entry.quote}
                          </blockquote>
                        )}

                        {/* 正文或原地编辑框 */}
                        {isEditing ? (
                          <div className="space-y-2">
                            <textarea
                              value={editingNoteText}
                              onChange={(e) => setEditingNoteText(e.target.value)}
                              rows={3}
                              className="w-full rounded-xl bg-slate-50 dark:bg-slate-950 border border-indigo-300 dark:border-indigo-700 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                            />
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingNoteKey(null)}
                                className="px-2.5 py-1 rounded-lg text-xs text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSaveEditNote(entry)}
                                className="px-3 py-1 rounded-lg text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-500"
                              >
                                保存修改
                              </button>
                            </div>
                          </div>
                        ) : (
                          entry.content && (
                            <p className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-wrap break-words">
                              {entry.content}
                            </p>
                          )
                        )}

                        {/* 标签（支持直接点击触发速筛） */}
                        {entry.tags.length > 0 && (
                          <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                            {entry.tags.map((tag) => {
                              const tagActive = noteTagFilter === tag;
                              return (
                                <button
                                  key={tag}
                                  type="button"
                                  onClick={() => handleToggleNoteTag(tag)}
                                  className={`px-2 py-0.5 rounded-md text-[11px] transition-colors ${
                                    tagActive
                                      ? 'bg-indigo-600 text-white'
                                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-indigo-50 hover:text-indigo-700 dark:hover:bg-indigo-950/60 dark:hover:text-indigo-300'
                                  }`}
                                >
                                  #{tag}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {/* Wave 12: 「笔记 → /deck 闪卡」微调内化面板 */}
                        {isConvertingFlashcard && flashcardDraft && (
                          <div
                            data-flashcard-converter={uniqueKey}
                            className="mt-2 rounded-xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/90 dark:border-amber-800/60 p-3 space-y-2.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 dark:text-amber-300">
                                <Zap className="w-3.5 h-3.5" />
                                <span>转化为 /deck 自建记忆闪卡</span>
                              </span>
                              <button
                                type="button"
                                onClick={handleCancelFlashcardConverter}
                                aria-label="关闭闪卡转化面板"
                                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            <div className="space-y-1">
                              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                                正面问题提示（可微调）
                              </label>
                              <input
                                type="text"
                                aria-label="闪卡正面问题提示"
                                value={flashcardDraft.question}
                                onChange={(e) =>
                                  setFlashcardDraft((prev) =>
                                    prev ? { ...prev, question: e.target.value } : prev,
                                  )
                                }
                                className="w-full rounded-lg bg-white dark:bg-slate-950 border border-amber-200 dark:border-amber-800/80 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                              />
                            </div>

                            <div className="space-y-1">
                              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                                背面解析 / 答案（可微调）
                              </label>
                              <textarea
                                aria-label="闪卡背面解析"
                                value={flashcardDraft.answer}
                                onChange={(e) =>
                                  setFlashcardDraft((prev) =>
                                    prev ? { ...prev, answer: e.target.value } : prev,
                                  )
                                }
                                rows={3}
                                className="w-full rounded-lg bg-white dark:bg-slate-950 border border-amber-200 dark:border-amber-800/80 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500/40 resize-none"
                              />
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <select
                                aria-label="闪卡归属卡组"
                                value={flashcardDraft.deckTrack}
                                onChange={(e) =>
                                  setFlashcardDraft((prev) =>
                                    prev ? { ...prev, deckTrack: e.target.value } : prev,
                                  )
                                }
                                className="w-full rounded-lg bg-white dark:bg-slate-950 border border-amber-200 dark:border-amber-800/80 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                              >
                                {DECK_TRACK_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                              <input
                                type="text"
                                aria-label="闪卡标签"
                                value={flashcardTagInput}
                                onChange={(e) => setFlashcardTagInput(e.target.value)}
                                placeholder="标签（空格或逗号分隔）"
                                className="w-full rounded-lg bg-white dark:bg-slate-950 border border-amber-200 dark:border-amber-800/80 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                              />
                            </div>

                            <div className="flex items-center justify-end gap-2 pt-0.5">
                              <button
                                type="button"
                                onClick={handleCancelFlashcardConverter}
                                className="px-2.5 py-1 rounded-lg text-xs text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                onClick={handleConfirmConvertToFlashcard}
                                className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-500 text-white transition-colors"
                              >
                                <Zap className="w-3 h-3" />
                                <span>存入 /deck 闪卡库</span>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* 底部操作栏 */}
                      <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1 flex-wrap">
                          <button
                            type="button"
                            onClick={() => handleOpenFlashcardConverter(entry)}
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium transition-colors ${
                              isConverted
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60'
                                : 'bg-amber-50 text-amber-700 border border-amber-200/80 hover:bg-amber-100/90 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60 dark:hover:bg-amber-950/70'
                            }`}
                          >
                            <span>{isConverted ? '✓ 已转闪卡' : '⚡ 一键转为记忆闪卡'}</span>
                          </button>
                          {isConverted && (
                            <Link
                              to="/deck?track=custom"
                              className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded-lg text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                            >
                              <span>去 /deck</span>
                              <ArrowRight className="w-3 h-3" />
                            </Link>
                          )}
                          {entry.docUrl && (
                            <Link
                              to={entry.docUrl}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 transition-colors"
                            >
                              <span>跳回原文</span>
                              <ArrowRight className="w-3 h-3" />
                            </Link>
                          )}
                          {entry.source === 'memo' && (
                            <button
                              type="button"
                              onClick={() => handleTogglePinMemo(entry.id)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                            >
                              <Pin className="w-3 h-3" />
                              <span>{entry.pinned ? '取消置顶' : '置顶'}</span>
                            </button>
                          )}
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleCopySingleNote(entry)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                            title="复制为 Markdown"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleStartEditNote(entry)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                            title="编辑笔记"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          {isConfirmingDelete ? (
                            <div className="inline-flex items-center gap-1 pl-1">
                              <button
                                type="button"
                                onClick={() => handleDeleteNote(entry)}
                                className="px-2 py-1 rounded-md text-[11px] font-medium bg-rose-600 text-white hover:bg-rose-500"
                              >
                                确认删除
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteNoteKey(null)}
                                className="px-1.5 py-1 rounded-md text-[11px] text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                取消
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteNoteKey(uniqueKey)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                              title="删除笔记"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* ================================================================ */}
        {/* Tab 2: ⭐ 稍后精读与云端书签                                       */}
        {/* ================================================================ */}
        {activeTab === 'reading' && (
          <section className="space-y-5">
            {/* 筛选与搜索栏 */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1 min-w-0 max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={readingQuery}
                  onChange={(e) => setReadingQuery(e.target.value)}
                  placeholder="筛选云端书签、AIHot 星标快讯与离线阅读仓…"
                  className="w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 pl-9 pr-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                />
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    { id: 'all', label: `全部 (${reading.totalSavedCount})` },
                    { id: 'cloud', label: `云端书签 (${reading.cloudBookmarks.length})` },
                    { id: 'starred', label: `AIHot 星标 (${reading.starredItems.length})` },
                    { id: 'vault', label: `离线阅读仓 (${reading.vaultStats.count})` },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setReadingFilter(item.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      readingFilter === item.id
                        ? 'bg-slate-900 text-white dark:bg-indigo-600'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
                {readingOrderIds.length > 0 && (
                  <button
                    type="button"
                    data-reading-action="reset-order"
                    onClick={handleResetReadingOrder}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-amber-200 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/70 transition-colors"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>重置排序</span>
                  </button>
                )}
              </div>
            </div>

            {/* 离线飞行阅读仓摘要条 */}
            <div className="rounded-2xl bg-gradient-to-r from-sky-50/90 via-indigo-50/70 to-white dark:from-sky-950/30 dark:via-indigo-950/25 dark:to-slate-900 border border-sky-200/70 dark:border-sky-900/60 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-sky-100 dark:bg-sky-900/60 text-sky-600 dark:text-sky-300 flex items-center justify-center shrink-0">
                  <HardDrive className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    离线飞行阅读仓 · 已缓存 {reading.vaultStats.count} 篇（{reading.vaultFormattedSize}）
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-400">
                    原创文章 {reading.vaultStats.articleCount} 篇 · AI 热点/专栏 {reading.vaultStats.hotspotCount} 篇 · 断网/航班环境可直接打开阅读
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => dispatchOpenOfflineVault({ tab: 'vault' })}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white transition-colors shrink-0"
              >
                管理离线阅读仓
              </button>
            </div>

            {/* 云端书签合流区 */}
            {(readingFilter === 'all' || readingFilter === 'cloud') && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-2">
                    <Bookmark className="w-4 h-4 text-indigo-500" />
                    <span>云端同步书签</span>
                    {cloudLoading && (
                      <span className="text-xs font-normal text-slate-400">同步中…</span>
                    )}
                  </h2>
                  {isAuthenticated && (
                    <Link
                      to="/user-center"
                      className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
                    >
                      前往个人中心 →
                    </Link>
                  )}
                </div>

                {!isAuthenticated ? (
                  <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="text-xs text-slate-600 dark:text-slate-400">
                      当前为本地访客模式。登录后将自动并发拉取你在全站收藏的云端书签（文章 / 热点 / 提示词 / 论坛帖）并与本地精读清单合流。
                    </div>
                    <Link
                      to="/login"
                      className="px-3.5 py-1.5 rounded-lg text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-500 shrink-0 text-center"
                    >
                      登录同步
                    </Link>
                  </div>
                ) : cloudError ? (
                  <div className="rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/60 p-3 text-xs text-amber-800 dark:text-amber-300">
                    {cloudError}
                  </div>
                ) : filteredCloudBookmarks.length === 0 ? (
                  <div className="rounded-xl bg-white dark:bg-slate-900 border border-dashed border-slate-200 dark:border-slate-800 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    暂无匹配的云端书签，阅读任意文章、热点或提示词点击收藏即可自动同步至此。
                  </div>
                ) : (
                  <SortableList
                    items={filteredCloudBookmarks}
                    getId={(bm) => `cloud:${bm.id}`}
                    onReorder={(next) =>
                      updateReadingGroupOrder(
                        'cloud:',
                        next.map((bm) => `cloud:${bm.id}`),
                      )
                    }
                    className="space-y-2.5"
                    renderOverlay={(bm) => (
                      <div className="rounded-xl border border-indigo-400 bg-white/95 dark:bg-slate-900/95 px-3.5 py-2.5 text-xs font-semibold text-slate-900 dark:text-white">
                        {bm.title}
                      </div>
                    )}
                    renderItem={(bm) => {
                      const badge = BOOKMARK_TYPE_LABELS[bm.target_type] || BOOKMARK_TYPE_LABELS.article;
                      return (
                        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-4 flex flex-col justify-between gap-2.5">
                          <div className="space-y-1.5 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5">
                                <DragHandleButton ariaLabel={`拖拽调整书签「${bm.title}」优先级`} />
                                <span className={`px-2 py-0.5 rounded-md text-[11px] font-medium border ${badge.cls}`}>
                                  {badge.label}
                                </span>
                              </div>
                              <span className="text-[11px] text-slate-400">
                                {formatShortTime(bm.created_at)}
                              </span>
                            </div>
                            <Link
                              to={bm.link}
                              className="block text-sm font-semibold text-slate-900 dark:text-white hover:text-indigo-600 dark:hover:text-indigo-400 line-clamp-2"
                            >
                              {bm.title}
                            </Link>
                            {bm.summary && (
                              <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                                {bm.summary}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800/80">
                            <Link
                              to={bm.link}
                              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                            >
                              <span>直达正文</span>
                              <ArrowRight className="w-3 h-3" />
                            </Link>
                            <button
                              type="button"
                              disabled={removingBookmarkId === bm.id}
                              onClick={() => void handleRemoveCloudBookmark(bm)}
                              className="text-xs text-slate-400 hover:text-rose-500 transition-colors disabled:opacity-50"
                            >
                              取消收藏
                            </button>
                          </div>
                        </div>
                      );
                    }}
                  />
                )}
              </div>
            )}

            {/* AIHot 稍后精读星标列表 */}
            {(readingFilter === 'all' || readingFilter === 'starred') && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-2">
                    <Star className="w-4 h-4 text-amber-500" />
                    <span>AIHot 稍后精读星标</span>
                  </h2>
                  <Link
                    to="/ai-daily"
                    className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    前往 AI 动态雷达 →
                  </Link>
                </div>

                {filteredStarredItems.length === 0 ? (
                  <div className="rounded-xl bg-white dark:bg-slate-900 border border-dashed border-slate-200 dark:border-slate-800 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    暂无 AIHot 星标快讯，在 `/ai-daily` 点击星标即可收录至此稍后精读。
                  </div>
                ) : (
                  <SortableList
                    items={filteredStarredItems}
                    getId={(item) => `star:${item.key}`}
                    onReorder={(next) =>
                      updateReadingGroupOrder(
                        'star:',
                        next.map((item) => `star:${item.key}`),
                      )
                    }
                    className="space-y-2.5"
                    renderOverlay={(item) => (
                      <div className="rounded-xl border border-amber-400 bg-white/95 dark:bg-slate-900/95 px-3.5 py-2.5 text-xs font-semibold text-slate-900 dark:text-white">
                        {item.title}
                      </div>
                    )}
                    renderItem={(item) => (
                      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-4 flex flex-col justify-between gap-2.5">
                        <div className="space-y-1.5 min-w-0">
                          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <DragHandleButton ariaLabel={`拖拽调整星标「${item.title}」优先级`} />
                              <span className="truncate">
                                {item.categoryLabel ? `[${item.categoryLabel}] ` : ''}
                                {item.source || 'AIHot 情报源'}
                              </span>
                            </div>
                            <span className="shrink-0">{formatShortTime(item.publishedAt)}</span>
                          </div>
                          <p className="text-sm font-semibold text-slate-900 dark:text-white line-clamp-2">
                            {item.title}
                          </p>
                          {item.summary && (
                            <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                              {item.summary}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800/80">
                          {item.url ? (
                            <a
                              href={item.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-xs font-medium text-amber-600 dark:text-amber-400 hover:underline"
                            >
                              <span>打开原文</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          ) : (
                            <span className="text-xs text-slate-400">无外链</span>
                          )}
                          <button
                            type="button"
                            onClick={() => handleRemoveStarred(item.key)}
                            className="text-xs text-slate-400 hover:text-rose-500 transition-colors"
                          >
                            移出星标
                          </button>
                        </div>
                      </div>
                    )}
                  />
                )}
              </div>
            )}

            {/* 离线飞行阅读仓已缓存条目 */}
            {(readingFilter === 'all' || readingFilter === 'vault') && (
              <div className="space-y-3">
                <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-2">
                  <HardDrive className="w-4 h-4 text-sky-500" />
                  <span>离线阅读仓文档索引</span>
                </h2>
                {filteredVaultItems.length === 0 ? (
                  <div className="rounded-xl bg-white dark:bg-slate-900 border border-dashed border-slate-200 dark:border-slate-800 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    离线阅读仓暂无缓存文档，点击上方「管理离线阅读仓」可一键离线整条教学专栏。
                  </div>
                ) : (
                  <SortableList
                    items={filteredVaultItems}
                    getId={(item) => `vault:${item.key}`}
                    onReorder={(next) =>
                      updateReadingGroupOrder(
                        'vault:',
                        next.map((item) => `vault:${item.key}`),
                      )
                    }
                    className="space-y-2"
                    renderOverlay={(item) => (
                      <div className="rounded-xl border border-sky-400 bg-white/95 dark:bg-slate-900/95 px-3.5 py-2 text-xs font-semibold text-slate-900 dark:text-white">
                        {item.title}
                      </div>
                    )}
                    renderItem={(item) => (
                      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-3 flex items-center justify-between gap-2.5 hover:border-sky-400 dark:hover:border-sky-600 transition-colors">
                        <DragHandleButton ariaLabel={`拖拽调整离线文档「${item.title}」顺序`} />
                        <Link
                          to={item.routePath}
                          className="flex-1 min-w-0 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                              <span className="px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 font-medium">
                                {item.kind === 'article' ? '原创' : '热点'}
                              </span>
                              {item.seriesTitle && <span className="truncate">{item.seriesTitle}</span>}
                              <span>· {formatBytes(item.sizeBytes)}</span>
                            </div>
                            <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
                              {item.title}
                            </p>
                          </div>
                          <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
                        </Link>
                      </div>
                    )}
                  />
                )}
              </div>
            )}
          </section>
        )}

        {/* ================================================================ */}
        {/* Tab 3: 🍴 我的派生 Prompt 仓                                       */}
        {/* ================================================================ */}
        {activeTab === 'prompts' && (
          <section className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1 min-w-0 max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={promptQuery}
                  onChange={(e) => setPromptQuery(e.target.value)}
                  placeholder="检索派生 Prompt 标题、分类、备注或正文…"
                  className="w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 pl-9 pr-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-violet-500/40"
                />
              </div>

              <div className="flex items-center gap-2">
                {snapshot.promptForks.length > 0 && (
                  <button
                    type="button"
                    onClick={handleExportForksJson}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>导出 Forks JSON</span>
                  </button>
                )}
                <Link
                  to="/prompts"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-violet-600 text-white hover:bg-violet-500"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>前往提示词工作台</span>
                </Link>
              </div>
            </div>

            {filteredForks.length === 0 ? (
              <div className="rounded-2xl bg-white dark:bg-slate-900/80 border border-dashed border-slate-300 dark:border-slate-800 p-10 text-center space-y-3">
                <GitFork className="w-10 h-10 mx-auto text-slate-300 dark:text-slate-600" />
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  {snapshot.promptForks.length === 0
                    ? '尚未派生任何本地 Prompt 模板'
                    : '未找到匹配的派生 Prompt'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  在 `/prompts` 详情页修改模板并点击「Fork 保存到本地派生仓」后，将在此集中管理。
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredForks.map((fork) => {
                  const vars = extractPromptVariables(fork.content);
                  const expanded = expandedForkId === fork.id;
                  const confirming = confirmDeleteForkId === fork.id;
                  const copied = copiedForkId === fork.id;

                  return (
                    <article
                      key={fork.id}
                      className="rounded-2xl bg-white dark:bg-slate-900/90 border border-slate-200/90 dark:border-slate-800 p-4 flex flex-col justify-between gap-3 shadow-sm"
                    >
                      <div className="space-y-2 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <div className="space-y-1 min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-violet-50 text-violet-700 border border-violet-200/70 dark:bg-violet-950/50 dark:text-violet-300 dark:border-violet-800/60">
                                {fork.sourceCategory || 'Prompt'}
                              </span>
                              {vars.length > 0 && (
                                <span className="px-2 py-0.5 rounded-md text-[11px] bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                  {vars.length} 个变量槽
                                </span>
                              )}
                            </div>
                            <h3 className="text-sm font-semibold text-slate-900 dark:text-white break-words">
                              {fork.title}
                            </h3>
                          </div>
                          <span className="text-[11px] text-slate-400 shrink-0">
                            {formatShortTime(fork.updatedAt || fork.createdAt)}
                          </span>
                        </div>

                        {fork.note && (
                          <p className="text-xs text-slate-600 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/60 rounded-lg px-2.5 py-1.5">
                            备注：{fork.note}
                          </p>
                        )}

                        <pre
                          className={`rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200/70 dark:border-slate-800 p-3 text-xs text-slate-700 dark:text-slate-300 font-mono whitespace-pre-wrap break-words overflow-hidden ${
                            expanded ? '' : 'max-h-32'
                          }`}
                        >
                          {fork.content}
                        </pre>

                        {fork.content.length > 180 && (
                          <button
                            type="button"
                            onClick={() => setExpandedForkId(expanded ? null : fork.id)}
                            className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
                          >
                            {expanded ? '收起正文' : '展开完整模板'}
                          </button>
                        )}
                      </div>

                      <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2">
                        <Link
                          to={`/prompts/${fork.sourcePromptId}`}
                          className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline truncate max-w-[180px]"
                          title={`原模板：${fork.sourceTitle}`}
                        >
                          <span className="truncate">原模板：{fork.sourceTitle}</span>
                        </Link>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleCopyFork(fork)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
                          >
                            {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                            <span>{copied ? '已复制' : '复制'}</span>
                          </button>
                          {confirming ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleDeleteFork(fork.id)}
                                className="px-2 py-1 rounded-md text-[11px] font-medium bg-rose-600 text-white hover:bg-rose-500"
                              >
                                确认
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteForkId(null)}
                                className="px-1.5 py-1 rounded-md text-[11px] text-slate-500"
                              >
                                取消
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteForkId(fork.id)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                              title="删除派生 Prompt"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* ================================================================ */}
        {/* Tab 4: 💾 知识库导出与备份                                         */}
        {/* ================================================================ */}
        {activeTab === 'export' && (
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* 卡 1：Obsidian / Logseq 整库 Markdown 知识包导出 */}
            <div className="rounded-2xl bg-white dark:bg-slate-900/90 border border-slate-200/90 dark:border-slate-800 p-5 space-y-4 shadow-sm">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-violet-100 dark:bg-violet-950/70 text-violet-600 dark:text-violet-300 flex items-center justify-center shrink-0">
                  <FileDown className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    Obsidian / Logseq 整库知识包 (.md)
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    一键将全站所有随文研究笔记、划词金句（标准 <code className="px-1 rounded bg-slate-100 dark:bg-slate-800">&gt; [!quote]</code> Callout）、灵感闪念、派生 Prompt 与精读清单合并为带 YAML Frontmatter 的结构化 Markdown 文件。
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-2.5 border border-slate-100 dark:border-slate-800">
                  <div className="text-base font-bold tabular-nums">{snapshot.readerNotesCount + snapshot.quotesCount}</div>
                  <div className="text-[11px] text-slate-500">随文笔记/金句</div>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-2.5 border border-slate-100 dark:border-slate-800">
                  <div className="text-base font-bold tabular-nums">{snapshot.memosCount}</div>
                  <div className="text-[11px] text-slate-500">灵感闪念</div>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-2.5 border border-slate-100 dark:border-slate-800">
                  <div className="text-base font-bold tabular-nums">{snapshot.promptForks.length}</div>
                  <div className="text-[11px] text-slate-500">派生 Prompt</div>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-2.5 border border-slate-100 dark:border-slate-800">
                  <div className="text-base font-bold tabular-nums">{reading.totalSavedCount}</div>
                  <div className="text-[11px] text-slate-500">精读/离线</div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadObsidian}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-semibold bg-violet-600 hover:bg-violet-500 text-white transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>一键下载 Obsidian .md</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyObsidianMarkdown()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-sm font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
                >
                  <Copy className="w-4 h-4" />
                  <span>复制 Markdown</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowMarkdownPreview((v) => !v)}
                  className="px-3 py-2.5 rounded-xl text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  {showMarkdownPreview ? '隐藏预览' : '预览导出结构'}
                </button>
              </div>

              {showMarkdownPreview && (
                <pre className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 text-xs font-mono text-slate-700 dark:text-slate-300 max-h-64 overflow-auto whitespace-pre-wrap break-words">
                  {obsidianPreviewMd}
                </pre>
              )}
            </div>

            {/* 卡 2：完整 JSON 档案导出与跨设备导入 */}
            <div className="rounded-2xl bg-white dark:bg-slate-900/90 border border-slate-200/90 dark:border-slate-800 p-5 space-y-4 shadow-sm">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-100 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-300 flex items-center justify-center shrink-0">
                  <FileJson className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    跨设备完整 JSON 档案备份与导入
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    完整覆盖 56 讲打卡、路线图进度、全站随文笔记、灵感闪念、SM-2 闪卡与自建卡、派生 Prompt 及星标清单；完全向后兼容「极客知识护照」JSON 格式，绝不触碰任何登录令牌。
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadJsonBackup}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-semibold bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 text-white transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>导出完整 JSON 备份</span>
                </button>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-medium bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:border-indigo-500 transition-colors"
                >
                  <Upload className="w-4 h-4" />
                  <span>选择 JSON 文件导入</span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json,.json"
                  onChange={(e) => void handleImportJsonFile(e)}
                  className="hidden"
                />
              </div>

              {/* 导入策略选择 */}
              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-500 dark:text-slate-400">导入模式：</span>
                <button
                  type="button"
                  onClick={() => setImportMode('merge')}
                  className={`px-2.5 py-1 rounded-lg font-medium border transition-colors ${
                    importMode === 'merge'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-300 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-700'
                      : 'border-slate-200 dark:border-slate-800 text-slate-500'
                  }`}
                >
                  无损合并（推荐）
                </button>
                <button
                  type="button"
                  onClick={() => setImportMode('replace')}
                  className={`px-2.5 py-1 rounded-lg font-medium border transition-colors ${
                    importMode === 'replace'
                      ? 'bg-amber-50 text-amber-700 border-amber-300 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-700'
                      : 'border-slate-200 dark:border-slate-800 text-slate-500'
                  }`}
                >
                  覆盖本机
                </button>
              </div>

              {importResult && (
                <div
                  className={`rounded-xl p-3 text-xs border ${
                    importResult.ok
                      ? 'bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200'
                      : 'bg-rose-50/80 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200'
                  }`}
                >
                  {importResult.ok ? (
                    <div className="space-y-1">
                      <div className="font-semibold inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>导入成功</span>
                      </div>
                      <p>
                        专栏打卡 {importResult.stats?.lessons ?? 0} 讲 · 随文笔记 {importResult.stats?.notes ?? 0} 条 · 派生 Prompt {importResult.stats?.promptForks ?? 0} 个 · 星标 {importResult.stats?.starredItems ?? 0} 条
                        {importResult.workspaceStats
                          ? ` · 灵感闪念 ${importResult.workspaceStats.memos} 条 · 闪卡进度 ${importResult.workspaceStats.srsTracked} 张`
                          : ''}
                      </p>
                    </div>
                  ) : (
                    <span>导入失败：{importResult.error}</span>
                  )}
                </div>
              )}

              <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                <Link to="/deck" className="hover:text-indigo-600 dark:hover:text-indigo-400 hover:underline">
                  去 /deck 导出 Anki .tsv →
                </Link>
                <Link to="/roadmaps" className="hover:text-indigo-600 dark:hover:text-indigo-400 hover:underline">
                  去 /roadmaps 导出学习课表 .ics →
                </Link>
                <Link to="/archives" className="hover:text-indigo-600 dark:hover:text-indigo-400 hover:underline">
                  查看归档与极客护照 →
                </Link>
              </div>
            </div>
          </section>
        )}
      </div>
    </div>
  );
};

export default ResearchWorkspace;
