import React, { useEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import * as m from 'motion/react-m';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { RollingNumber, SPRING_TABS, useMotion } from '../motion';

// ============================================================================
// Shared Body Scroll Lock (reference-counted for stacked modals / drawers)
// ============================================================================
let scrollLockCount = 0;
let savedBodyOverflow = '';

function lockBodyScroll() {
  if (typeof document === 'undefined') return;
  if (scrollLockCount === 0) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  scrollLockCount += 1;
}

function unlockBodyScroll() {
  if (typeof document === 'undefined') return;
  scrollLockCount = Math.max(0, scrollLockCount - 1);
  if (scrollLockCount === 0) {
    document.body.style.overflow = savedBodyOverflow;
  }
}

export function useBodyScrollLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    lockBodyScroll();
    return () => unlockBodyScroll();
  }, [active]);
}

// ============================================================================
// Types
// ============================================================================
export type AdminBadgeTone = 'slate' | 'emerald' | 'amber' | 'rose' | 'sky' | 'indigo';
export type AdminStatTone = 'default' | 'slate' | 'emerald' | 'amber' | 'rose' | 'sky' | 'indigo';

export interface AdminPageHeaderProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  badge?: React.ReactNode;
  actions?: React.ReactNode;
  eyebrow?: React.ReactNode;
  className?: string;
}

export interface AdminStatCardProps {
  label: React.ReactNode;
  value: React.ReactNode;
  subtext?: React.ReactNode;
  icon?: React.ReactNode;
  tone?: AdminStatTone;
  active?: boolean;
  onClick?: () => void;
  className?: string;
}

export interface AdminToolbarProps {
  search?: React.ReactNode;
  filters?: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}

export interface AdminTabItem {
  id: string;
  label: React.ReactNode;
  count?: number;
  icon?: React.ReactNode;
}

export interface AdminTabsProps {
  items: AdminTabItem[];
  activeId: string;
  onChange: (id: string) => void;
  variant?: 'pill' | 'underline';
  layoutId?: string;
  className?: string;
}

export interface AdminBadgeProps {
  tone?: AdminBadgeTone;
  dot?: boolean;
  size?: 'xs' | 'sm';
  children: React.ReactNode;
  className?: string;
}

export interface AdminPaginationProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  className?: string;
}

export interface AdminEmptyStateProps {
  icon?: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

export interface AdminModalProps {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  description?: React.ReactNode;
  badge?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  children: React.ReactNode;
  footer?: React.ReactNode;
  closeOnBackdrop?: boolean;
  className?: string;
}

export interface AdminSlideOverProps {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  badge?: React.ReactNode;
  headerExtra?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  children: React.ReactNode;
  footer?: React.ReactNode;
  closeOnBackdrop?: boolean;
  className?: string;
}

export interface AdminCardProps {
  children: React.ReactNode;
  padding?: 'none' | 'sm' | 'md' | 'lg';
  className?: string;
}

export interface AdminBatchBarProps {
  selectedCount: number;
  onClear: () => void;
  children: React.ReactNode;
  label?: React.ReactNode;
  className?: string;
}

// ============================================================================
// AdminPageHeader
// ============================================================================
export const AdminPageHeader: React.FC<AdminPageHeaderProps> = ({
  title,
  subtitle,
  badge,
  actions,
  eyebrow,
  className = '',
}) => {
  return (
    <div
      className={`flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-200/80 dark:border-slate-800/80 ${className}`}
    >
      <div className="min-w-0 space-y-1">
        {eyebrow && (
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            {eyebrow}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
            {title}
          </h1>
          {badge}
        </div>
        {subtitle && (
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-3xl leading-relaxed">
            {subtitle}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
      )}
    </div>
  );
};

// ============================================================================
// AdminStatCard
// ============================================================================
const STAT_TONE_STYLES: Record<
  AdminStatTone,
  {
    iconBg: string;
    valueText: string;
    activeRing: string;
    dot: string;
  }
> = {
  default: {
    iconBg: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300',
    valueText: 'text-slate-900 dark:text-slate-50',
    activeRing: 'border-slate-900 dark:border-slate-200 ring-1 ring-slate-900/10 dark:ring-slate-200/20',
    dot: 'bg-slate-400',
  },
  slate: {
    iconBg: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300',
    valueText: 'text-slate-900 dark:text-slate-50',
    activeRing: 'border-slate-900 dark:border-slate-200 ring-1 ring-slate-900/10 dark:ring-slate-200/20',
    dot: 'bg-slate-400',
  },
  emerald: {
    iconBg: 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    valueText: 'text-slate-900 dark:text-slate-50',
    activeRing: 'border-emerald-500/80 dark:border-emerald-400/70 ring-1 ring-emerald-500/20',
    dot: 'bg-emerald-500',
  },
  amber: {
    iconBg: 'bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400',
    valueText: 'text-slate-900 dark:text-slate-50',
    activeRing: 'border-amber-500/80 dark:border-amber-400/70 ring-1 ring-amber-500/20',
    dot: 'bg-amber-500',
  },
  rose: {
    iconBg: 'bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400',
    valueText: 'text-slate-900 dark:text-slate-50',
    activeRing: 'border-rose-500/80 dark:border-rose-400/70 ring-1 ring-rose-500/20',
    dot: 'bg-rose-500',
  },
  sky: {
    iconBg: 'bg-sky-50 dark:bg-sky-500/10 text-sky-600 dark:text-sky-400',
    valueText: 'text-slate-900 dark:text-slate-50',
    activeRing: 'border-sky-500/80 dark:border-sky-400/70 ring-1 ring-sky-500/20',
    dot: 'bg-sky-500',
  },
  indigo: {
    iconBg: 'bg-indigo-50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400',
    valueText: 'text-slate-900 dark:text-slate-50',
    activeRing: 'border-indigo-500/80 dark:border-indigo-400/70 ring-1 ring-indigo-500/20',
    dot: 'bg-indigo-500',
  },
};

export const AdminStatCard: React.FC<AdminStatCardProps> = ({
  label,
  value,
  subtext,
  icon,
  tone = 'default',
  active = false,
  onClick,
  className = '',
}) => {
  const styles = STAT_TONE_STYLES[tone] || STAT_TONE_STYLES.default;
  const interactive = typeof onClick === 'function';
  const Comp = interactive ? 'button' : 'div';

  return (
    <Comp
      type={interactive ? 'button' : undefined}
      onClick={onClick}
      className={`group text-left w-full rounded-xl border bg-white dark:bg-slate-900/90 px-4 py-3.5 transition-all duration-150 ${
        active
          ? styles.activeRing
          : 'border-slate-200/85 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
      } ${
        interactive
          ? 'cursor-pointer hover:bg-slate-50/60 dark:hover:bg-slate-800/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40'
          : ''
      } ${className}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
            {tone !== 'default' && (
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${styles.dot}`} />
            )}
            <span className="truncate">{label}</span>
          </div>
          <div
            className={`mt-1.5 text-2xl font-semibold tracking-tight tabular-nums leading-none ${styles.valueText}`}
          >
            {typeof value === 'number' && Number.isFinite(value) ? (
              <RollingNumber value={value} />
            ) : (
              value
            )}
          </div>
          {subtext && (
            <div className="mt-2 text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
              {subtext}
            </div>
          )}
        </div>
        {icon && (
          <div
            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-transform duration-150 ${
              interactive ? 'group-hover:scale-105' : ''
            } ${styles.iconBg}`}
          >
            {icon}
          </div>
        )}
      </div>
    </Comp>
  );
};

// ============================================================================
// AdminToolbar
// ============================================================================
export const AdminToolbar: React.FC<AdminToolbarProps> = ({
  search,
  filters,
  actions,
  children,
  className = '',
}) => {
  return (
    <div
      className={`rounded-xl border border-slate-200/85 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-3.5 space-y-3 ${className}`}
    >
      {(search || filters || actions) && (
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
            {search && <div className="w-full sm:w-64 lg:w-72 shrink-0">{search}</div>}
            {filters && <div className="flex flex-wrap items-center gap-2">{filters}</div>}
          </div>
          {actions && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
          )}
        </div>
      )}
      {children}
    </div>
  );
};

// ============================================================================
// AdminTabs
// ============================================================================
export const AdminTabs: React.FC<AdminTabsProps> = ({
  items,
  activeId,
  onChange,
  variant = 'pill',
  layoutId,
  className = '',
}) => {
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const autoId = useId();
  const isOff = effectiveLevel === 'off';
  const resolvedLayoutId =
    layoutId || `admin-tabs-${variant}-${items.map((item) => item.id).join('-')}-${autoId}`;

  if (variant === 'underline') {
    return (
      <div
        role="tablist"
        className={`flex items-center gap-1 border-b border-slate-200/80 dark:border-slate-800 overflow-x-auto ${className}`}
      >
        {items.map((item) => {
          const isActive = item.id === activeId;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onChange(item.id)}
              className={`relative inline-flex items-center gap-1.5 px-3 py-2.5 text-sm font-medium whitespace-nowrap transition-colors ${
                isActive
                  ? 'text-slate-900 dark:text-white'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {item.icon && <span className="shrink-0">{item.icon}</span>}
              <span>{item.label}</span>
              {typeof item.count === 'number' && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[11px] font-medium tabular-nums ${
                    isActive
                      ? 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {item.count}
                </span>
              )}
              {isActive && (
                <m.span
                  layoutId={allowSpringLayout ? resolvedLayoutId : undefined}
                  transition={isOff ? { duration: 0 } : SPRING_TABS}
                  aria-hidden="true"
                  className="absolute left-2 right-2 bottom-0 h-0.5 rounded-full bg-sky-600 dark:bg-sky-400"
                />
              )}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      role="tablist"
      className={`inline-flex flex-wrap items-center gap-1 p-1 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-100/75 dark:bg-slate-900/90 ${className}`}
    >
      {items.map((item) => {
        const isActive = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(item.id)}
            className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium whitespace-nowrap transition-colors ${
              isActive
                ? 'text-slate-900 dark:text-white'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {isActive && (
              <m.span
                layoutId={allowSpringLayout ? resolvedLayoutId : undefined}
                transition={isOff ? { duration: 0 } : SPRING_TABS}
                aria-hidden="true"
                className="absolute inset-0 rounded-lg bg-white dark:bg-slate-800 shadow-sm ring-1 ring-slate-200/80 dark:ring-slate-700/80"
              />
            )}
            <span className="relative z-10 inline-flex items-center gap-1.5">
              {item.icon && <span className="shrink-0">{item.icon}</span>}
              <span>{item.label}</span>
              {typeof item.count === 'number' && (
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[11px] tabular-nums ${
                    isActive
                      ? 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                      : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {item.count}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
};

// ============================================================================
// AdminBadge
// ============================================================================
const BADGE_TONE_STYLES: Record<AdminBadgeTone, { wrap: string; dot: string }> = {
  slate: {
    wrap: 'bg-slate-100 dark:bg-slate-800/90 text-slate-700 dark:text-slate-300 border-slate-200/80 dark:border-slate-700/80',
    dot: 'bg-slate-400',
  },
  emerald: {
    wrap: 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200/75 dark:border-emerald-500/25',
    dot: 'bg-emerald-500',
  },
  amber: {
    wrap: 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-200/75 dark:border-amber-500/25',
    dot: 'bg-amber-500',
  },
  rose: {
    wrap: 'bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-200/75 dark:border-rose-500/25',
    dot: 'bg-rose-500',
  },
  sky: {
    wrap: 'bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-200/75 dark:border-sky-500/25',
    dot: 'bg-sky-500',
  },
  indigo: {
    wrap: 'bg-indigo-50 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-200/75 dark:border-indigo-500/25',
    dot: 'bg-indigo-500',
  },
};

export const AdminBadge: React.FC<AdminBadgeProps> = ({
  tone = 'slate',
  dot = false,
  size = 'sm',
  children,
  className = '',
}) => {
  const palette = BADGE_TONE_STYLES[tone] || BADGE_TONE_STYLES.slate;
  const sizeClass =
    size === 'xs'
      ? 'px-1.5 py-0.5 text-[11px] leading-tight'
      : 'px-2 py-0.5 text-xs leading-5';

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md font-medium border whitespace-nowrap ${sizeClass} ${palette.wrap} ${className}`}
    >
      {dot && <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${palette.dot}`} />}
      {children}
    </span>
  );
};

// ============================================================================
// AdminPagination
// ============================================================================
export const AdminPagination: React.FC<AdminPaginationProps> = ({
  page,
  pageSize,
  total,
  onPageChange,
  className = '',
}) => {
  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
  if (total === 0) return null;

  const start = (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);

  const buildPages = (): Array<number | 'ellipsis'> => {
    if (totalPages <= 7) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    const pages: Array<number | 'ellipsis'> = [1];
    const left = Math.max(2, page - 1);
    const right = Math.min(totalPages - 1, page + 1);

    if (left > 2) pages.push('ellipsis');
    for (let p = left; p <= right; p += 1) pages.push(p);
    if (right < totalPages - 1) pages.push('ellipsis');
    pages.push(totalPages);
    return pages;
  };

  const pages = buildPages();

  return (
    <div
      className={`flex flex-col sm:flex-row items-center justify-between gap-3 px-4 py-3 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 text-xs text-slate-500 dark:text-slate-400 ${className}`}
    >
      <div className="tabular-nums">
        显示第 <span className="font-medium text-slate-700 dark:text-slate-200">{start}–{end}</span> 条，共{' '}
        <span className="font-medium text-slate-700 dark:text-slate-200">{total.toLocaleString()}</span> 条
      </div>

      {totalPages > 1 && (
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
            aria-label="上一页"
            className="inline-flex items-center justify-center h-8 px-2.5 rounded-lg border border-slate-200/85 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none transition-colors"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>

          {pages.map((p, idx) =>
            p === 'ellipsis' ? (
              <span key={`e-${idx}`} className="px-1.5 text-slate-400 dark:text-slate-500 select-none">
                …
              </span>
            ) : (
              <button
                key={p}
                type="button"
                onClick={() => onPageChange(p)}
                aria-current={p === page ? 'page' : undefined}
                className={`inline-flex items-center justify-center min-w-[32px] h-8 px-2 rounded-lg text-xs font-medium tabular-nums transition-colors ${
                  p === page
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border border-slate-900 dark:border-slate-100'
                    : 'border border-slate-200/85 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {p}
              </button>
            ),
          )}

          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
            aria-label="下一页"
            className="inline-flex items-center justify-center h-8 px-2.5 rounded-lg border border-slate-200/85 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none transition-colors"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};

// ============================================================================
// AdminEmptyState
// ============================================================================
export const AdminEmptyState: React.FC<AdminEmptyStateProps> = ({
  icon,
  title,
  description,
  action,
  className = '',
}) => {
  return (
    <div
      className={`flex flex-col items-center justify-center text-center py-14 px-6 ${className}`}
    >
      {icon && (
        <div className="w-11 h-11 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-center text-slate-400 dark:text-slate-500 mb-3.5">
          {icon}
        </div>
      )}
      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
      {description && (
        <p className="mt-1.5 text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-md leading-relaxed">
          {description}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
};

// ============================================================================
// AdminCard
// ============================================================================
const CARD_PADDING = {
  none: '',
  sm: 'p-3.5',
  md: 'p-5',
  lg: 'p-6',
};

export const AdminCard: React.FC<AdminCardProps> = ({
  children,
  padding = 'md',
  className = '',
}) => {
  return (
    <div
      className={`rounded-xl border border-slate-200/85 dark:border-slate-800 bg-white dark:bg-slate-900/90 ${CARD_PADDING[padding]} ${className}`}
    >
      {children}
    </div>
  );
};

// ============================================================================
// AdminModal (Portal to document.body, ESC close, body scroll lock)
// ============================================================================
const MODAL_SIZES: Record<NonNullable<AdminModalProps['size']>, string> = {
  sm: 'max-w-sm',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
  '2xl': 'max-w-5xl',
};

export const AdminModal: React.FC<AdminModalProps> = ({
  open,
  onClose,
  title,
  subtitle,
  description,
  badge,
  size = 'md',
  children,
  footer,
  closeOnBackdrop = true,
  className = '',
}) => {
  useBodyScrollLock(open);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const resolvedSubtitle = subtitle ?? description;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
    >
      <div
        className="fixed inset-0 bg-slate-950/55 dark:bg-black/70 backdrop-blur-[3px] transition-opacity"
        onClick={closeOnBackdrop ? onClose : undefined}
        aria-hidden="true"
      />
      <div
        className={`relative z-10 w-full ${MODAL_SIZES[size]} max-h-[90vh] flex flex-col rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden ${className}`}
        onClick={(e) => e.stopPropagation()}
      >
        {(title || resolvedSubtitle || badge) && (
          <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-slate-200/80 dark:border-slate-800 shrink-0">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                {title && (
                  <h3 className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-50">
                    {title}
                  </h3>
                )}
                {badge}
              </div>
              {resolvedSubtitle && (
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  {resolvedSubtitle}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <div className="px-5 py-4 overflow-y-auto flex-1 custom-scrollbar">{children}</div>

        {footer && (
          <div className="px-5 py-3.5 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-950/60 flex items-center justify-end gap-2 shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
};

// ============================================================================
// AdminSlideOver (Portal to document.body, right-hand drawer, ESC close, lock)
// ============================================================================
const SLIDEOVER_SIZES: Record<NonNullable<AdminSlideOverProps['size']>, string> = {
  sm: 'max-w-md',
  md: 'max-w-xl',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
};

export const AdminSlideOver: React.FC<AdminSlideOverProps> = ({
  open,
  onClose,
  title,
  subtitle,
  badge,
  headerExtra,
  size = 'md',
  children,
  footer,
  closeOnBackdrop = true,
  className = '',
}) => {
  useBodyScrollLock(open);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex justify-end"
      role="dialog"
      aria-modal="true"
    >
      <div
        className="fixed inset-0 bg-slate-950/50 dark:bg-black/70 backdrop-blur-[3px] transition-opacity"
        onClick={closeOnBackdrop ? onClose : undefined}
        aria-hidden="true"
      />
      <div
        className={`relative z-10 w-full ${SLIDEOVER_SIZES[size]} h-full flex flex-col bg-white dark:bg-slate-950 border-l border-slate-200/90 dark:border-slate-800 shadow-2xl ${className}`}
        onClick={(e) => e.stopPropagation()}
      >
        {(title || subtitle || badge || headerExtra) && (
          <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200/80 dark:border-slate-800 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md shrink-0">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                {title && (
                  <h2 className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-50 truncate">
                    {title}
                  </h2>
                )}
                {badge}
              </div>
              {subtitle && (
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 truncate">
                  {subtitle}
                </div>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {headerExtra}
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭抽屉"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-5 py-4 custom-scrollbar">{children}</div>

        {footer && (
          <div className="px-5 py-3.5 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80 flex items-center justify-end gap-2 shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
};

// ============================================================================
// AdminBatchBar (Portal-mounted floating bottom batch action bar)
// ============================================================================
export const AdminBatchBar: React.FC<AdminBatchBarProps> = ({
  selectedCount,
  onClear,
  children,
  label,
  className = '',
}) => {
  if (selectedCount <= 0 || typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[80] max-w-[calc(100vw-2rem)]">
      <div
        className={`flex flex-wrap items-center gap-2.5 px-4 py-2.5 rounded-2xl border border-slate-700/80 dark:border-slate-700 bg-slate-900/95 dark:bg-slate-900/95 text-slate-100 shadow-2xl backdrop-blur-md ${className}`}
      >
        <div className="flex items-center gap-2 pr-2 border-r border-slate-700/80 text-xs sm:text-sm">
          <span className="inline-flex items-center justify-center min-w-[22px] h-5 px-1.5 rounded-md bg-sky-500 text-white text-xs font-semibold tabular-nums">
            {selectedCount}
          </span>
          <span className="text-slate-200 whitespace-nowrap">{label ?? '项已选择'}</span>
          <button
            type="button"
            onClick={onClear}
            className="text-xs text-slate-400 hover:text-white underline-offset-2 hover:underline transition-colors ml-1"
          >
            清空
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">{children}</div>
      </div>
    </div>,
    document.body,
  );
};
