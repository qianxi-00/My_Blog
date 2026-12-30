import React, { useEffect, useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, ArrowRight, CalendarPlus, Clock } from 'lucide-react';
import { AiResetEvent, AiResetSource, AiResetsPayload, getAiResets } from '../api/aiExtras';
import { RollingNumber, SpotlightCard } from './motion';
import { Skeleton } from './Skeleton';

export const STATUS_LABELS: Record<string, { text: string; tone: string; dot: string }> = {
  announced: {
    text: '已预告',
    tone: 'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/25',
    dot: 'bg-sky-500',
  },
  in_progress: {
    text: '进行中',
    tone: 'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25',
    dot: 'bg-amber-500',
  },
  confirmed: {
    text: '已确认',
    tone: 'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25',
    dot: 'bg-emerald-500',
  },
  likely_completed: {
    text: '可能已完成',
    tone: 'bg-teal-50 text-teal-700 border-teal-200/80 dark:bg-teal-500/10 dark:text-teal-300 dark:border-teal-500/25',
    dot: 'bg-teal-500',
  },
  expired_unconfirmed: {
    text: '过期未确认',
    tone: 'bg-slate-100 text-slate-600 border-slate-200/80 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700',
    dot: 'bg-slate-400',
  },
};

export const PROVIDER_ORDER = ['codex', 'antigravity', 'claude', 'grok-bot'];

export const PROVIDER_META: Record<string, { subtitle: string; monogram: string }> = {
  codex: { subtitle: 'OpenAI Codex 配额与重置卡', monogram: 'CX' },
  antigravity: { subtitle: 'Antigravity 额度刷新与公告', monogram: 'AG' },
  claude: { subtitle: 'Claude / Claude Code 额度重置', monogram: 'CL' },
  'grok-bot': { subtitle: 'Grok Bot 配额刷新动态', monogram: 'GK' },
};

export const statusOfReset = (
  event?: { presentationStatus?: string | null; status?: string | null } | null,
) => {
  if (!event) {
    return {
      text: '暂无事件',
      tone: 'bg-slate-100 text-slate-600 border-slate-200/80 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700',
      dot: 'bg-slate-400',
    };
  }
  const key = event.presentationStatus || event.status || '';
  return (
    STATUS_LABELS[key] || {
      text: key || '已记录',
      tone: 'bg-slate-100 text-slate-600 border-slate-200/80 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700',
      dot: 'bg-slate-400',
    }
  );
};

export const orderResetSources = (sources?: AiResetSource[] | null): AiResetSource[] => {
  const raw = sources || [];
  return [...raw].sort((a, b) => {
    const ia = PROVIDER_ORDER.indexOf(a.key);
    const ib = PROVIDER_ORDER.indexOf(b.key);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
};

export const formatResetTime = (value?: string | null) => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export const formatResetRelative = (value?: string | null) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60000));
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 14) return `${diffDay} 天前`;
  return formatResetTime(value);
};

export const resetEventTimestamp = (event: AiResetEvent): number => {
  const raw = event.updatedAt || event.confirmedAt || event.occurredOn;
  if (!raw) return 0;
  const ts = new Date(raw).getTime();
  return Number.isNaN(ts) ? 0 : ts;
};

export type ResetFreshnessLevel = 'live' | 'stale' | 'archive';

export interface ResetFreshnessInfo {
  level: ResetFreshnessLevel;
  emoji: '🟢' | '🟡' | '⚪';
  label: string;
  ageDays: number | null;
  dotClass: string;
  badgeClass: string;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/**
 * 按真实事件更新时间计算新鲜度，杜绝陈旧历史快照顶着“实时同步”误导访客：
 * - < 24h: 🟢 实时同步
 * - 24h ~ 7d: 🟡 N天前更新
 * - > 7d 或无有效时间: ⚪ 历史快照
 */
export const getResetFreshness = (
  timestamp?: string | null,
  nowMs: number = Date.now(),
): ResetFreshnessInfo => {
  if (!timestamp) {
    return {
      level: 'archive',
      emoji: '⚪',
      label: '历史快照',
      ageDays: null,
      dotClass: 'bg-slate-400',
      badgeClass:
        'bg-slate-100/90 text-slate-600 border-slate-200/80 dark:bg-slate-800/80 dark:text-slate-400 dark:border-slate-700',
    };
  }
  const ts = new Date(timestamp).getTime();
  if (Number.isNaN(ts)) {
    return {
      level: 'archive',
      emoji: '⚪',
      label: '历史快照',
      ageDays: null,
      dotClass: 'bg-slate-400',
      badgeClass:
        'bg-slate-100/90 text-slate-600 border-slate-200/80 dark:bg-slate-800/80 dark:text-slate-400 dark:border-slate-700',
    };
  }

  const diffMs = Math.max(0, nowMs - ts);
  if (diffMs < DAY_MS) {
    return {
      level: 'live',
      emoji: '🟢',
      label: '实时同步',
      ageDays: 0,
      dotClass: 'bg-emerald-500',
      badgeClass:
        'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25',
    };
  }

  const diffDays = Math.max(1, Math.floor(diffMs / DAY_MS));
  if (diffMs <= 7 * DAY_MS) {
    return {
      level: 'stale',
      emoji: '🟡',
      label: `${diffDays}天前更新`,
      ageDays: diffDays,
      dotClass: 'bg-amber-500',
      badgeClass:
        'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25',
    };
  }

  return {
    level: 'archive',
    emoji: '⚪',
    label: '历史快照',
    ageDays: diffDays,
    dotClass: 'bg-slate-400',
    badgeClass:
      'bg-slate-100/90 text-slate-600 border-slate-200/80 dark:bg-slate-800/80 dark:text-slate-400 dark:border-slate-700',
  };
};

export const getSourceRealUpdatedAt = (src: AiResetSource): string | null => {
  const latest = src.events?.[0];
  return latest?.updatedAt || latest?.confirmedAt || latest?.occurredOn || null;
};

const OpenAiLogo: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="currentColor"
    fillRule="evenodd"
    className={className}
    aria-hidden="true"
  >
    <path d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z" />
  </svg>
);

const ClaudeLogo: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <path
      d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"
      fill="#D97757"
      fillRule="nonzero"
    />
  </svg>
);

const GrokLogo: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="currentColor"
    fillRule="evenodd"
    className={className}
    aria-hidden="true"
  >
    <path d="M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815" />
  </svg>
);

const AntigravityLogo: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => {
  const uid = useId().replace(/:/g, '');
  const id = (n: number) => `ag-${uid}-${n}`;

  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <mask id={id(0)} maskUnits="userSpaceOnUse" x="0" y="1" width="24" height="23">
        <path
          d="M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z"
          fill="#fff"
        />
      </mask>
      <g mask={`url(#${id(0)})`}>
        <g filter={`url(#${id(1)})`}>
          <path
            d="M-1.018-3.992c-.408 3.591 2.686 6.89 6.91 7.37 4.225.48 7.98-2.043 8.387-5.633.408-3.59-2.686-6.89-6.91-7.37-4.225-.479-7.98 2.043-8.387 5.633z"
            fill="#FFE432"
          />
        </g>
        <g filter={`url(#${id(2)})`}>
          <path
            d="M15.269 7.747c1.058 4.557 5.691 7.374 10.348 6.293 4.657-1.082 7.575-5.653 6.516-10.21-1.058-4.556-5.691-7.374-10.348-6.292-4.657 1.082-7.575 5.653-6.516 10.21z"
            fill="#FC413D"
          />
        </g>
        <g filter={`url(#${id(3)})`}>
          <path
            d="M-12.443 10.804c1.338 4.703 7.36 7.11 13.453 5.378 6.092-1.733 9.947-6.95 8.61-11.652C8.282-.173 2.26-2.58-3.833-.848-9.925.884-13.78 6.1-12.443 10.804z"
            fill="#00B95C"
          />
        </g>
        <g filter={`url(#${id(4)})`}>
          <path
            d="M-7.608 14.703c3.352 3.424 9.126 3.208 12.896-.483 3.77-3.69 4.108-9.459.756-12.883C2.69-2.087-3.083-1.871-6.853 1.82c-3.77 3.69-4.108 9.458-.755 12.883z"
            fill="#00B95C"
          />
        </g>
        <g filter={`url(#${id(5)})`}>
          <path
            d="M9.932 27.617c1.04 4.482 5.384 7.303 9.7 6.3 4.316-1.002 6.971-5.448 5.93-9.93-1.04-4.483-5.384-7.304-9.7-6.301-4.316 1.002-6.971 5.448-5.93 9.93z"
            fill="#3186FF"
          />
        </g>
        <g filter={`url(#${id(6)})`}>
          <path
            d="M2.572-8.185C.392-3.329 2.778 2.472 7.9 4.771c5.122 2.3 11.042.227 13.222-4.63 2.18-4.855-.205-10.656-5.327-12.955-5.122-2.3-11.042-.227-13.222 4.63z"
            fill="#FBBC04"
          />
        </g>
        <g filter={`url(#${id(7)})`}>
          <path
            d="M-3.267 38.686c-5.277-2.072 3.742-19.117 5.984-24.83 2.243-5.712 8.34-8.664 13.616-6.592 5.278 2.071 11.533 13.482 9.29 19.195-2.242 5.713-23.613 14.298-28.89 12.227z"
            fill="#3186FF"
          />
        </g>
        <g filter={`url(#${id(8)})`}>
          <path
            d="M28.71 17.471c-1.413 1.649-5.1.808-8.236-1.878-3.135-2.687-4.531-6.201-3.118-7.85 1.412-1.649 5.1-.808 8.235 1.878s4.532 6.2 3.119 7.85z"
            fill="#749BFF"
          />
        </g>
        <g filter={`url(#${id(9)})`}>
          <path
            d="M18.163 9.077c5.81 3.93 12.502 4.19 14.946.577 2.443-3.612-.287-9.727-6.098-13.658-5.81-3.931-12.502-4.19-14.946-.577-2.443 3.612.287 9.727 6.098 13.658z"
            fill="#FC413D"
          />
        </g>
        <g filter={`url(#${id(10)})`}>
          <path
            d="M-.915 2.684c-1.44 3.473-.97 6.967 1.05 7.804 2.02.837 4.824-1.3 6.264-4.772 1.44-3.473.97-6.967-1.05-7.804-2.02-.837-4.824 1.3-6.264 4.772z"
            fill="#FFEE48"
          />
        </g>
      </g>
      <defs>
        <filter id={id(1)} x="-3.288" y="-11.917" width="19.838" height="17.587" filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
          <feFlood floodOpacity="0" result="bg" />
          <feBlend in="SourceGraphic" in2="bg" result="shape" />
          <feGaussianBlur stdDeviation="1.117" />
        </filter>
        <filter id={id(2)} x="4.251" y="-13.493" width="38.9" height="38.565" filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
          <feFlood floodOpacity="0" result="bg" />
          <feBlend in="SourceGraphic" in2="bg" result="shape" />
          <feGaussianBlur stdDeviation="5.4" />
        </filter>
        <filter id={id(3)} x="-21.889" y="-10.592" width="40.955" height="36.517" filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
          <feFlood floodOpacity="0" result="bg" />
          <feBlend in="SourceGraphic" in2="bg" result="shape" />
          <feGaussianBlur stdDeviation="4.591" />
        </filter>
        <filter id={id(4)} x="-19.099" y="-10.278" width="36.632" height="36.595" filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
          <feFlood floodOpacity="0" result="bg" />
          <feBlend in="SourceGraphic" in2="bg" result="shape" />
          <feGaussianBlur stdDeviation="4.591" />
        </filter>
        <filter id={id(5)} x=".981" y="8.758" width="33.533" height="34.087" filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
          <feFlood floodOpacity="0" result="bg" />
          <feBlend in="SourceGraphic" in2="bg" result="shape" />
          <feGaussianBlur stdDeviation="4.363" />
        </filter>
        <filter id={id(6)} x="-6.143" y="-21.659" width="35.978" height="35.276" filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
          <feFlood floodOpacity="0" result="bg" />
          <feBlend in="SourceGraphic" in2="bg" result="shape" />
          <feGaussianBlur stdDeviation="3.954" />
        </filter>
        <filter id={id(7)} x="-11.96" y="-.46" width="45.114" height="46.523" filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
          <feFlood floodOpacity="0" result="bg" />
          <feBlend in="SourceGraphic" in2="bg" result="shape" />
          <feGaussianBlur stdDeviation="3.531" />
        </filter>
        <filter id={id(8)} x="10.485" y=".58" width="25.094" height="24.054" filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
          <feFlood floodOpacity="0" result="bg" />
          <feBlend in="SourceGraphic" in2="bg" result="shape" />
          <feGaussianBlur stdDeviation="3.159" />
        </filter>
        <filter id={id(9)} x="5.833" y="-12.467" width="33.508" height="30.007" filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
          <feFlood floodOpacity="0" result="bg" />
          <feBlend in="SourceGraphic" in2="bg" result="shape" />
          <feGaussianBlur stdDeviation="2.669" />
        </filter>
        <filter id={id(10)} x="-8.355" y="-8.876" width="22.194" height="26.151" filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
          <feFlood floodOpacity="0" result="bg" />
          <feBlend in="SourceGraphic" in2="bg" result="shape" />
          <feGaussianBlur stdDeviation="3.303" />
        </filter>
      </defs>
    </svg>
  );
};

export const ProviderBrandIcon: React.FC<{ providerKey: string; fallback: string }> = ({
  providerKey,
  fallback,
}) => {
  switch (providerKey) {
    case 'codex':
      return <OpenAiLogo className="w-[18px] h-[18px] text-slate-900 dark:text-white" />;
    case 'antigravity':
      return <AntigravityLogo className="w-[18px] h-[18px]" />;
    case 'claude':
      return <ClaudeLogo className="w-[18px] h-[18px]" />;
    case 'grok-bot':
      return <GrokLogo className="w-[18px] h-[18px] text-slate-900 dark:text-white" />;
    default:
      return <span>{fallback}</span>;
  }
};

interface QuotaResetCardGridProps {
  sources: AiResetSource[];
  mode: 'interactive' | 'link';
  selectedSource?: string;
  onSelect?: (sourceKey: string) => void;
}

export const QuotaResetCardGrid: React.FC<QuotaResetCardGridProps> = ({
  sources,
  mode,
  selectedSource,
  onSelect,
}) => {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 stagger-in min-w-0">
      {sources.map((src) => {
        const latest = src.events?.[0] || null;
        const status = statusOfReset(latest);
        const realUpdatedAt = getSourceRealUpdatedAt(src);
        const freshness = getResetFreshness(realUpdatedAt);
        const meta = PROVIDER_META[src.key] || {
          subtitle: '配额重置监控',
          monogram: src.label.slice(0, 2).toUpperCase(),
        };
        const isSelected = mode === 'interactive' && selectedSource === src.key;
        const count = src.count ?? src.events.length;

        const cardBody = (
          <>
            <div className="flex items-start justify-between gap-2 min-w-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border text-xs font-bold tracking-tight transition-colors ${
                    isSelected
                      ? 'border-primary-300 bg-white dark:bg-slate-800 dark:border-primary-500/70 ring-2 ring-primary-500/20'
                      : 'border-slate-200/80 dark:border-slate-700/90 bg-slate-50/90 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 group-hover:border-primary-300/80 dark:group-hover:border-primary-500/50 group-hover:bg-white dark:group-hover:bg-slate-800'
                  }`}
                >
                  <ProviderBrandIcon providerKey={src.key} fallback={meta.monogram} />
                </span>
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-slate-900 dark:text-white group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors">
                    {src.label}
                  </div>
                  <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {meta.subtitle}
                  </div>
                </div>
              </div>
              <RollingNumber
                value={count}
                suffix=" 条"
                className="shrink-0 font-mono text-xs font-semibold text-slate-500 dark:text-slate-400"
              />
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium ${freshness.badgeClass}`}
                  title={realUpdatedAt ? `真实记录时间：${formatResetTime(realUpdatedAt)}` : '暂无近期事件'}
                >
                  <span aria-hidden="true">{freshness.emoji}</span>
                  <span>{freshness.label}</span>
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium ${status.tone}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${status.dot}`} />
                  {status.text}
                </span>
              </div>
              <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                {realUpdatedAt ? formatResetRelative(realUpdatedAt) : '暂无记录'}
              </span>
            </div>

            <p className="mt-2.5 text-xs text-slate-600 dark:text-slate-300 line-clamp-2 min-h-[2rem] leading-relaxed break-words">
              {latest?.title || latest?.displayLabel || '近期未检测到新的重置公告。'}
            </p>

            <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
              <span className="inline-flex items-center gap-1 truncate min-w-0">
                <Clock className="w-3 h-3 shrink-0" />
                <span className="truncate">
                  {freshness.level === 'archive' && realUpdatedAt
                    ? `最近记录 ${formatResetTime(realUpdatedAt)}`
                    : `巡检于 ${formatResetTime(src.checkedAt)}`}
                </span>
              </span>
              {mode === 'interactive' ? (
                isSelected && (
                  <span className="font-medium text-primary-600 dark:text-primary-400 shrink-0">已筛选</span>
                )
              ) : (
                <span className="inline-flex items-center gap-0.5 font-medium text-slate-400 dark:text-slate-500 group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors shrink-0">
                  详情
                  <ArrowRight className="w-3 h-3 transition-transform duration-200 group-hover:translate-x-0.5" />
                </span>
              )}
            </div>
          </>
        );

        const outerCardClass = `rounded-xl border card-lift min-w-0 max-w-full overflow-hidden transition-colors ${
          isSelected
            ? 'border-primary-500 bg-primary-50/40 dark:bg-primary-950/20 dark:border-primary-500/80 ring-1 ring-primary-500/20'
            : freshness.level === 'archive'
              ? 'border-slate-200/70 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-900/75 hover:border-slate-300 dark:hover:border-slate-700'
              : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-primary-300/80 dark:hover:border-primary-500/40'
        }`;

        const innerInteractiveClass =
          'group relative z-10 block w-full h-full text-left rounded-xl p-4 min-w-0 max-w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/70 focus-visible:ring-inset';

        if (mode === 'link') {
          return (
            <SpotlightCard key={src.key} className={outerCardClass}>
              <Link
                to={`/aihot/resets?source=${encodeURIComponent(src.key)}`}
                aria-label={`查看 ${src.label} 额度重置详情（${freshness.label}，${status.text}）`}
                className={`${innerInteractiveClass} no-underline hover:no-underline`}
              >
                {cardBody}
              </Link>
            </SpotlightCard>
          );
        }

        return (
          <SpotlightCard key={src.key} className={outerCardClass}>
            <button
              type="button"
              aria-pressed={isSelected}
              aria-label={`筛选 ${src.label} 额度重置记录（${freshness.label}，${status.text}）`}
              onClick={() => onSelect?.(src.key)}
              className={innerInteractiveClass}
            >
              {cardBody}
            </button>
          </SpotlightCard>
        );
      })}
    </div>
  );
};

export const HomeQuotaResetsSection: React.FC = () => {
  const [payload, setPayload] = useState<AiResetsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    getAiResets()
      .then((data) => {
        if (!alive) return;
        setPayload(data);
        setFailed(false);
      })
      .catch(() => {
        if (!alive) return;
        setFailed(true);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const orderedSources = useMemo(() => orderResetSources(payload?.sources), [payload]);

  const freshnessSummary = useMemo(() => {
    let freshestTs = 0;
    let freshestRaw: string | null = null;
    let liveCount = 0;
    let archiveCount = 0;
    for (const src of orderedSources) {
      const raw = getSourceRealUpdatedAt(src);
      const info = getResetFreshness(raw);
      if (info.level === 'live') liveCount += 1;
      if (info.level === 'archive') archiveCount += 1;
      if (raw) {
        const ts = new Date(raw).getTime();
        if (!Number.isNaN(ts) && ts > freshestTs) {
          freshestTs = ts;
          freshestRaw = raw;
        }
      }
    }
    return {
      overall: getResetFreshness(freshestRaw),
      liveCount,
      archiveCount,
    };
  }, [orderedSources]);

  if (!loading && (failed || orderedSources.length === 0)) {
    return null;
  }

  return (
    <div className="space-y-3 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
            <Activity className="w-3.5 h-3.5 text-primary-500" />
            AI 工具额度重置监控
          </span>
          {!loading && orderedSources.length > 0 && (
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium ${freshnessSummary.overall.badgeClass}`}
            >
              <span aria-hidden="true">{freshnessSummary.overall.emoji}</span>
              <span>{freshnessSummary.overall.label}</span>
              {freshnessSummary.archiveCount > 0 && freshnessSummary.liveCount > 0 && (
                <span className="opacity-75">· {freshnessSummary.archiveCount} 项历史快照</span>
              )}
            </span>
          )}
          {payload?.updatedAt && (
            <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              最近巡检 {formatResetTime(payload.updatedAt)}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            to="/ai-resets"
            data-resets-ics-link="1"
            title="前往额度重置页导出 .ics 周期提醒日历"
            aria-label="前往额度重置页导出 .ics 周期提醒日历"
            className="inline-flex items-center gap-1 rounded-md border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/80 dark:bg-slate-800/70 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400 no-underline hover:no-underline transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/70 focus-visible:ring-offset-1 dark:focus-visible:ring-offset-slate-950"
          >
            <CalendarPlus className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span>导出 .ics 日历</span>
          </Link>
          <Link
            to="/aihot/resets"
            className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-primary-600 dark:hover:text-primary-400 no-underline hover:no-underline transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/70 focus-visible:ring-offset-1 dark:focus-visible:ring-offset-slate-950"
          >
            完整时间线
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        </div>
      </div>

      {loading ? (
        <div
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
          aria-busy="true"
          aria-label="正在加载额度重置监控"
        >
          {Array.from({ length: 4 }).map((_, idx) => (
            <div
              key={idx}
              className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
            >
              <div className="flex items-center gap-2.5">
                <Skeleton className="h-8 w-8 rounded-lg shrink-0" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className="h-3.5 w-20" />
                  <Skeleton className="h-2.5 w-28" />
                </div>
              </div>
              <div className="flex items-center justify-between">
                <Skeleton className="h-5 w-16 rounded-md" />
                <Skeleton className="h-3 w-12" />
              </div>
              <div className="space-y-1.5">
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-4/5" />
              </div>
              <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800">
                <Skeleton className="h-3 w-28" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <QuotaResetCardGrid sources={orderedSources} mode="link" />
      )}
    </div>
  );
};
