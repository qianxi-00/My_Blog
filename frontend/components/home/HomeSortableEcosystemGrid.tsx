import React, { useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import * as m from 'motion/react-m';
import { Download, RotateCcw } from 'lucide-react';
import { Icons } from '../Icons';
import { SpotlightCard, SPRING_CARD, SPRING_TABS, useMotion } from '../motion';
import {
  DragHandleButton,
  SortableGrid,
  applyPersistedOrder,
} from '../motion/SortablePrimitives';

export type EcosystemCategory = 'all' | 'sandbox' | 'research' | 'knowledge' | 'workbench';

export interface EngineeringSuiteCard {
  key: string;
  category: Exclude<EcosystemCategory, 'all'>;
  featuredInCompact?: boolean;
  to: string;
  route: string;
  tag: string;
  title: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
  iconWrap: string;
  hoverBorder: string;
  accentText: string;
}

export interface EcosystemCompanionLink {
  readonly to: string;
  readonly label: string;
  readonly icon: React.ComponentType<{ className?: string }>;
}

const ECOSYSTEM_FILTER_TABS: ReadonlyArray<{ key: EcosystemCategory; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'sandbox', label: '交互沙盒与计算' },
  { key: 'research', label: '论文评测与拆解' },
  { key: 'knowledge', label: '图谱雷达与专著' },
  { key: 'workbench', label: '工作台与助记订阅' },
];

export interface HomeSortableEcosystemGridProps {
  cards: readonly EngineeringSuiteCard[];
  companionLinks: readonly EcosystemCompanionLink[];
  ecosystemFilter: EcosystemCategory;
  onFilterChange: (nextFilter: EcosystemCategory) => void;
  ecosystemCompact: boolean;
  ecosystemOrder?: readonly string[];
  onOrderChange: (nextOrder: string[]) => void;
  onResetOrder: () => void;
}

export function isCustomEcosystemOrder(
  cards: readonly EngineeringSuiteCard[],
  ecosystemOrder?: readonly string[] | null,
): boolean {
  if (!ecosystemOrder || ecosystemOrder.length === 0) return false;
  const resolved = applyPersistedOrder(cards, (card) => card.key, ecosystemOrder);
  return cards.some((card, idx) => resolved[idx]?.key !== card.key);
}

export const HomeSortableEcosystemGrid: React.FC<HomeSortableEcosystemGridProps> = ({
  cards,
  companionLinks,
  ecosystemFilter,
  onFilterChange,
  ecosystemCompact,
  ecosystemOrder,
  onOrderChange,
  onResetOrder,
}) => {
  const { effectiveLevel, allowSpringLayout } = useMotion();

  const getCardId = useCallback((card: EngineeringSuiteCard) => card.key, []);

  const ecosystemCounts = useMemo<Record<EcosystemCategory, number>>(
    () => ({
      all: cards.length,
      sandbox: cards.filter((c) => c.category === 'sandbox').length,
      research: cards.filter((c) => c.category === 'research').length,
      knowledge: cards.filter((c) => c.category === 'knowledge').length,
      workbench: cards.filter((c) => c.category === 'workbench').length,
    }),
    [cards],
  );

  const orderedAllCards = useMemo(
    () => applyPersistedOrder(cards, getCardId, ecosystemOrder),
    [cards, getCardId, ecosystemOrder],
  );

  const visibleCards = useMemo(() => {
    if (ecosystemFilter !== 'all') {
      return orderedAllCards.filter((card) => card.category === ecosystemFilter);
    }
    if (ecosystemCompact) {
      return orderedAllCards.filter((card) => card.featuredInCompact);
    }
    return orderedAllCards;
  }, [orderedAllCards, ecosystemFilter, ecosystemCompact]);

  const canDrag = ecosystemFilter === 'all' && !ecosystemCompact;
  const isCustomized = useMemo(
    () => isCustomEcosystemOrder(cards, ecosystemOrder),
    [cards, ecosystemOrder],
  );

  const handleReorder = useCallback(
    (nextCards: EngineeringSuiteCard[]) => {
      onOrderChange(nextCards.map((card) => card.key));
    },
    [onOrderChange],
  );

  const handleDragHandleClick = useCallback((e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  return (
    <div className="space-y-3.5 min-w-0">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 min-w-0">
        <div
          role="tablist"
          aria-label="筛选极客能力生态模块"
          className="flex flex-wrap items-center gap-1.5 min-w-0"
        >
          {ECOSYSTEM_FILTER_TABS.map((tab) => {
            const active = ecosystemFilter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onFilterChange(tab.key)}
                className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
                  active
                    ? 'border-transparent text-white dark:text-slate-900'
                    : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/40 hover:text-primary-600 dark:hover:text-primary-400'
                }`}
              >
                {active && (
                  <m.span
                    layoutId={allowSpringLayout ? 'home-eco-tab' : undefined}
                    transition={effectiveLevel === 'off' ? { duration: 0 } : SPRING_TABS}
                    aria-hidden="true"
                    className="absolute inset-0 rounded-lg bg-slate-900 dark:bg-white shadow-sm"
                  />
                )}
                <span className="relative z-10 inline-flex items-center gap-1.5">
                  <span>{tab.label}</span>
                  <span
                    className={`text-[10px] font-mono tabular-nums px-1.5 py-0.2 rounded-md ${
                      active
                        ? 'bg-white/15 dark:bg-slate-900/15 text-current'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {ecosystemCounts[tab.key]}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0 min-w-0">
          {isCustomized && (
            <button
              type="button"
              data-testid="reset-ecosystem-order"
              onClick={onResetOrder}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-primary-300 dark:hover:border-primary-500/40 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-primary-600 dark:hover:text-primary-400 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3 shrink-0" />
              <span>重置默认排布</span>
            </button>
          )}
          <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500 truncate">
            按 ? 唤出 24 组极客快捷键 HUD
          </span>
        </div>
      </div>

      <SortableGrid
        items={visibleCards}
        getId={getCardId}
        disabled={!canDrag}
        onReorder={handleReorder}
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 min-w-0"
        itemClassName="h-full min-w-0"
        renderOverlay={(card) => {
          const CardIcon = card.icon;
          return (
            <div className="w-[260px] rounded-2xl border border-primary-300/80 dark:border-primary-500/50 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md p-4 flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2 min-w-0">
                <span
                  className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 ${card.iconWrap}`}
                >
                  <CardIcon className="w-4 h-4" />
                </span>
                <span className="text-[10px] font-mono tracking-wider text-slate-400 dark:text-slate-500 uppercase truncate">
                  {card.tag}
                </span>
              </div>
              <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                {card.title}
              </div>
              <div className={`text-[11px] font-mono truncate ${card.accentText}`}>{card.route}</div>
            </div>
          );
        }}
        renderItem={(card, _index, meta) => {
          const CardIcon = card.icon;
          return (
            <m.div
              layout={allowSpringLayout && !meta.isDragging ? 'position' : false}
              transition={effectiveLevel === 'off' ? { duration: 0 } : SPRING_CARD}
              className="h-full min-w-0"
            >
              <SpotlightCard
                className={`group/eco relative h-full card-lift rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 ${card.hoverBorder} min-w-0 max-w-full overflow-hidden transition-colors`}
              >
                {canDrag && (
                  <DragHandleButton
                    ariaLabel={`拖拽调整「${card.title}」位置`}
                    onClick={handleDragHandleClick}
                    className="absolute top-2.5 right-2.5 z-20 opacity-45 sm:opacity-35 group-hover/eco:opacity-100 focus-visible:opacity-100"
                  />
                )}
                <Link
                  to={card.to}
                  className="group relative z-10 h-full p-4 flex flex-col justify-between gap-3 no-underline hover:no-underline min-w-0 max-w-full text-left w-full"
                >
                  <div className="space-y-2.5 min-w-0">
                    <div
                      className={`flex items-center justify-between gap-2 min-w-0 ${
                        canDrag ? 'pr-6' : ''
                      }`}
                    >
                      <span
                        className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${card.iconWrap}`}
                      >
                        <CardIcon className="w-4 h-4" />
                      </span>
                      <span className="text-[10px] font-mono tracking-wider text-slate-400 dark:text-slate-500 uppercase truncate">
                        {card.tag}
                      </span>
                    </div>
                    <div className="space-y-1 min-w-0">
                      <h3 className="text-sm sm:text-[15px] font-bold text-slate-900 dark:text-white leading-snug break-words group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors">
                        {card.title}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed line-clamp-2 break-words">
                        {card.desc}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800/80 text-[11px] font-mono">
                    <span className="text-slate-400 dark:text-slate-500 truncate">{card.route}</span>
                    <span
                      className={`inline-flex items-center gap-1 font-semibold shrink-0 ${card.accentText}`}
                    >
                      进入
                      <Icons.ArrowRight className="w-3 h-3 transition-transform duration-150 group-hover:translate-x-0.5" />
                    </span>
                  </div>
                </Link>
              </SpotlightCard>
            </m.div>
          );
        }}
      />

      {/* 其余 4 大生态入口与离线飞行阅读仓胶囊条（保持上方 4×4 方阵严格零缺角） */}
      <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500 mr-1 shrink-0">
            扩展工具:
          </span>
          {companionLinks.map((item) => {
            const ItemIcon = item.icon;
            return (
              <Link
                key={item.to}
                to={item.to}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-primary-300 dark:hover:border-primary-500/40 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-primary-600 dark:hover:text-primary-400 no-underline hover:no-underline transition-colors whitespace-nowrap"
              >
                <ItemIcon className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </div>
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent('devlog:open-offline-vault'))}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-cyan-200/80 dark:border-cyan-500/30 bg-cyan-50/70 dark:bg-cyan-500/10 hover:border-cyan-400 dark:hover:border-cyan-400/50 text-xs font-medium text-cyan-700 dark:text-cyan-300 transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>离线飞行阅读仓</span>
        </button>
      </div>
    </div>
  );
};

export default HomeSortableEcosystemGrid;
