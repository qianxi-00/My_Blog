import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Award,
  BookMarked,
  ChevronRight,
  Clock,
  Download,
  GitFork,
  GraduationCap,
  NotebookPen,
  Star,
  Upload,
} from 'lucide-react';
import { LEARNING_PROGRESS_EVENT } from '../../utils/learningProgress';
import {
  GeekPassportSummary,
  TOTAL_CURRICULUM_LESSONS_DEFAULT,
  downloadPassportJsonFile,
  exportGeekPassportJson,
  importGeekPassportJson,
  readGeekPassportSummary,
} from './passportStorage';

interface GeekPassportCardProps {
  totalLessons?: number | null;
  onNotify: (message: string, type: 'success' | 'error' | 'info') => void;
  onOpenCurriculumTab?: () => void;
}

export const GeekPassportCard: React.FC<GeekPassportCardProps> = React.memo(
  ({ totalLessons, onNotify, onOpenCurriculumTab }) => {
    const resolvedTotalLessons =
      totalLessons && totalLessons > 0 ? totalLessons : TOTAL_CURRICULUM_LESSONS_DEFAULT;
    const [summary, setSummary] = useState<GeekPassportSummary>(() =>
      readGeekPassportSummary(resolvedTotalLessons),
    );
    const [showRecent, setShowRecent] = useState(false);
    const fileInputRef = useRef<HTMLInputElement | null>(null);

    const refresh = useCallback(() => {
      setSummary(readGeekPassportSummary(resolvedTotalLessons));
    }, [resolvedTotalLessons]);

    useEffect(() => {
      refresh();
    }, [refresh]);

    useEffect(() => {
      const onStorageOrProgress = () => refresh();
      window.addEventListener('storage', onStorageOrProgress);
      window.addEventListener(LEARNING_PROGRESS_EVENT, onStorageOrProgress);
      return () => {
        window.removeEventListener('storage', onStorageOrProgress);
        window.removeEventListener(LEARNING_PROGRESS_EVENT, onStorageOrProgress);
      };
    }, [refresh]);

    const handleExport = useCallback(() => {
      const json = exportGeekPassportJson();
      const ok = downloadPassportJsonFile(json);
      if (ok) {
        onNotify('已导出全站本地学习档案（JSON），可在任意设备一键恢复', 'success');
      } else {
        onNotify('导出失败，请检查浏览器下载权限', 'error');
      }
    }, [onNotify]);

    const handleImportFile = useCallback(
      (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        if (file.size > 5 * 1024 * 1024) {
          onNotify('备份文件超过 5MB 上限，请确认文件来源', 'error');
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          const text = typeof reader.result === 'string' ? reader.result : '';
          const res = importGeekPassportJson(text, 'merge');
          if (!res.ok || !res.stats) {
            onNotify(res.error || '导入学习档案失败', 'error');
            return;
          }
          refresh();
          onNotify(
            `已无损合并学习档案：专栏 ${res.stats.lessons} 讲 · 笔记 ${res.stats.notedDocs} 篇 · Fork ${res.stats.promptForks} 个 · 星标 ${res.stats.starredItems} 条`,
            'success',
          );
        };
        reader.onerror = () => {
          onNotify('读取备份文件失败，请重试', 'error');
        };
        reader.readAsText(file, 'utf-8');
      },
      [onNotify, refresh],
    );

    return (
      <section
        aria-label="个人极客知识护照"
        className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 min-w-0"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-slate-100 dark:border-slate-800/80">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-center shrink-0">
              <Award className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  个人极客知识护照
                </h2>
                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-200/70 dark:border-sky-500/30">
                  {summary.rankLabel}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                本地零账号聚合你的专栏打卡、随文笔记、Prompt 派生与星标，支持 JSON 跨设备迁移
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExport}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-200/90 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:border-sky-400 hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>导出档案 JSON</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-emerald-400 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>导入档案</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleImportFile}
              className="hidden"
              aria-label="导入个人极客学习档案 JSON"
            />
          </div>
        </div>

        {/* 5 项本地成长指标 */}
        <div className="mt-3.5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          {/* 1. 56 讲专栏已打卡进度 */}
          <button
            type="button"
            onClick={onOpenCurriculumTab}
            className="text-left rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 hover:border-sky-300 dark:hover:border-sky-600 p-3 transition-colors min-w-0"
          >
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span className="truncate">专栏已打卡</span>
              <GraduationCap className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-1 tabular-nums">
              <span className="text-lg font-bold text-slate-900 dark:text-white">
                {summary.completedLessons}
              </span>
              <span className="text-xs text-slate-400 dark:text-slate-500">
                / {summary.totalLessons} 讲
              </span>
            </div>
            <div className="mt-1.5 h-1 rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-indigo-500 transition-all duration-300"
                style={{ width: `${summary.curriculumPercent}%` }}
              />
            </div>
          </button>

          {/* 2. 已记录研究笔记 */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 p-3 min-w-0">
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span className="truncate">随文研究笔记</span>
              <NotebookPen className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-1 tabular-nums">
              <span className="text-lg font-bold text-slate-900 dark:text-white">
                {summary.notedDocsCount}
              </span>
              <span className="text-xs text-slate-400 dark:text-slate-500">篇</span>
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
              累计 {summary.totalNotesCount} 条批注摘录
            </div>
          </div>

          {/* 3. Prompt 本地派生 Fork */}
          <Link
            to="/prompts"
            className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 hover:border-sky-300 dark:hover:border-sky-600 p-3 transition-colors min-w-0 no-underline hover:no-underline"
          >
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span className="truncate">Prompt 派生 Fork</span>
              <GitFork className="w-3.5 h-3.5 text-sky-500 shrink-0" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-1 tabular-nums">
              <span className="text-lg font-bold text-slate-900 dark:text-white">
                {summary.promptForksCount}
              </span>
              <span className="text-xs text-slate-400 dark:text-slate-500">个</span>
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
              收藏模板 {summary.promptFavoritesCount} 条
            </div>
          </Link>

          {/* 4. 稍后精读星标 */}
          <Link
            to="/ai-hot"
            className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 hover:border-amber-300 dark:hover:border-amber-600 p-3 transition-colors min-w-0 no-underline hover:no-underline"
          >
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span className="truncate">稍后精读星标</span>
              <Star className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-1 tabular-nums">
              <span className="text-lg font-bold text-slate-900 dark:text-white">
                {summary.starredItemsCount}
              </span>
              <span className="text-xs text-slate-400 dark:text-slate-500">条</span>
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
              已阅快讯 {summary.readFeedCount} 条
            </div>
          </Link>

          {/* 5. 最近浏览足迹 */}
          <button
            type="button"
            onClick={() => setShowRecent((v) => !v)}
            className="col-span-2 sm:col-span-1 text-left rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 hover:border-slate-300 dark:hover:border-slate-700 p-3 transition-colors min-w-0"
          >
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span className="truncate">最近浏览足迹</span>
              <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-1 tabular-nums">
              <span className="text-lg font-bold text-slate-900 dark:text-white">
                {summary.recentVisitsCount}
              </span>
              <span className="text-xs text-slate-400 dark:text-slate-500">条</span>
            </div>
            <div className="mt-1 text-[11px] text-sky-600 dark:text-sky-400 truncate flex items-center gap-0.5">
              <span>{summary.recentVisitsCount > 0 ? (showRecent ? '收起足迹' : '点击回看足迹') : '浏览任意文章自动记录'}</span>
              {summary.recentVisitsCount > 0 && <ChevronRight className="w-3 h-3 shrink-0" />}
            </div>
          </button>
        </div>

        {/* 最近浏览快捷回跳抽屉 */}
        {showRecent && summary.recentVisits.length > 0 && (
          <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800/80">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-2 flex items-center gap-1.5">
              <BookMarked className="w-3.5 h-3.5 text-sky-500" />
              <span>最近浏览快速回跳</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {summary.recentVisits.map((visit) => (
                <Link
                  key={visit.path}
                  to={visit.path}
                  className="inline-flex items-center gap-1.5 max-w-full px-2.5 py-1 rounded-lg text-xs border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-slate-700 dark:text-slate-200 hover:border-sky-400 hover:text-sky-600 dark:hover:text-sky-400 transition-colors no-underline hover:no-underline"
                >
                  <span className="truncate max-w-[220px] sm:max-w-[280px]">{visit.title}</span>
                </Link>
              ))}
            </div>
          </div>
        )}
      </section>
    );
  },
);

GeekPassportCard.displayName = 'GeekPassportCard';
