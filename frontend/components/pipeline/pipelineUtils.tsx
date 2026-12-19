import React from 'react';
import { CheckCircle2, Clock, Sparkles, XCircle } from 'lucide-react';
import { ReworkMode } from '../../api/adminOps';

export type StatusFilter = 'all' | 'running' | 'polishing' | 'pending' | 'done' | 'failed';
export type ReworkStatusFilter = 'all' | 'pending' | 'running' | 'done' | 'failed';
export type MonitorTab = 'jobs' | 'rework' | 'radar' | 'audit';

export interface ReworkModalTarget {
  kind: 'pipeline_job' | 'rework_job' | 'batch_pipeline' | 'batch_rework';
  id?: number;
  ids?: number[];
  title: string;
  defaultMode: ReworkMode;
  defaultInstruction?: string;
}

export function formatSlotTime(raw?: string | null): string {
  if (!raw) return '—';
  // scheduled_at 存储为 CST 字符串（可能带 T 或空格）
  const normalized = raw.replace('T', ' ').replace(/\.\d+$/, '');
  return normalized.length >= 16 ? normalized.slice(5, 16) : normalized;
}

export function formatUtcTimestamp(raw?: string | null): string {
  if (!raw) return '—';
  const normalized = raw.includes('T') || raw.endsWith('Z') ? raw : `${raw.replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function renderStatusBadge(status: string): React.ReactNode {
  switch (status) {
    case 'done':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-500/25">
          <CheckCircle2 className="w-3 h-3" />
          已完成
        </span>
      );
    case 'running':
      return (
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-200/80 dark:border-sky-500/25">
          <span className="w-1.5 h-1.5 rounded-full bg-sky-500 animate-pulse motion-reduce:animate-none" />
          生成中
        </span>
      );
    case 'polishing':
      return (
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-500/25">
          <Sparkles className="w-3 h-3" />
          待精修
        </span>
      );
    case 'failed':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-200/80 dark:border-rose-500/25">
          <XCircle className="w-3 h-3" />
          失败
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700">
          <Clock className="w-3 h-3" />
          待执行
        </span>
      );
  }
}

export function renderReworkModeBadge(mode: string): React.ReactNode {
  switch (mode) {
    case 'admin_full_rework':
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-500/30">
          彻底回炉
        </span>
      );
    case 'admin_polish':
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-200/80 dark:border-sky-500/30">
          人工精修
        </span>
      );
    case 'auto_polish_draft':
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-500/25">
          草稿升级
        </span>
      );
    case 'legacy_auto_polish':
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700">
          旧文自动翻新
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
          {mode}
        </span>
      );
  }
}
