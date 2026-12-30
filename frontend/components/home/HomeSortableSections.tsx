import React, { useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { BarChart3, Flame, GripVertical, Hash, Radio, RefreshCw } from 'lucide-react';
import { Icons } from '../Icons';
import { EmptyState } from '../Shared';
import { CardSkeleton } from '../Skeleton';
import { HomeQuotaResetsSection } from '../QuotaResetCards';
import { SpotlightCard, SpringCollapse } from '../motion';
import {
  DragHandleButton,
  SortableList,
  applyPersistedOrder,
} from '../motion/SortablePrimitives';
import { prefetchArticleDetail, type ArticleListItem } from '../../api/articles';
import { prefetchHotspotDetail, type HotTopicListItem } from '../../api/hotspots';
import { getFileUrl } from '../../api/config';

export type HomeSectionKey = 'ecosystem' | 'aihot' | 'articles' | 'hotspots' | 'bottom';

export const DEFAULT_HOME_SECTION_ORDER: readonly HomeSectionKey[] = [
  'ecosystem',
  'aihot',
  'articles',
  'hotspots',
  'bottom',
];

export function normalizeHomeSectionOrder(order?: readonly string[] | null): HomeSectionKey[] {
  return applyPersistedOrder(DEFAULT_HOME_SECTION_ORDER, (key) => key, order);
}

export function isCustomHomeSectionOrder(order?: readonly HomeSectionKey[] | null): boolean {
  if (!order || order.length === 0) return false;
  const normalized = normalizeHomeSectionOrder(order);
  return DEFAULT_HOME_SECTION_ORDER.some((key, idx) => normalized[idx] !== key);
}

export interface HomeSectionDefinition {
  key: HomeSectionKey;
  ariaLabel: string;
  title: string;
  collapsed: boolean;
  sectionClassName?: string;
  bodyClassName?: string;
  renderHeader: (dragHandle: React.ReactNode) => React.ReactNode;
  renderBody: () => React.ReactNode;
}

export interface HomeSortableSectionsProps {
  sections: readonly HomeSectionDefinition[];
  sectionOrder?: readonly HomeSectionKey[];
  onOrderChange: (nextOrder: HomeSectionKey[]) => void;
}

const AIHOT_QUICK_TABS = [
  { label: '精选动态', to: '/aihot/feed', icon: Radio },
  { label: '48h 热点榜', to: '/aihot/hot', icon: Flame },
  { label: '主题追踪', to: '/aihot/topics', icon: Hash },
  { label: '模型榜', to: '/aihot/leaderboard', icon: BarChart3 },
  { label: '额度重置', to: '/aihot/resets', icon: RefreshCw },
] as const;

export const HomeAihotSectionBody: React.FC = () => (
  <>
    <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-3 sm:px-5 sm:py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 min-w-0 max-w-full overflow-hidden">
      <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-3 min-w-0 flex-1">
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-primary-50 dark:bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-200/70 dark:border-primary-500/20 shrink-0 w-fit">
          <Radio className="w-3.5 h-3.5" />
          AI 情报速览
        </span>
        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed break-words sm:truncate min-w-0">
          多源实时动态流、48h 事件榜、模型参数定价对比与额度重置监控一站直达
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 min-w-0 lg:shrink-0">
        {AIHOT_QUICK_TABS.map((item) => {
          const TabIcon = item.icon;
          return (
            <Link
              key={item.to}
              to={item.to}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/40 hover:text-primary-600 dark:hover:text-primary-400 transition-colors no-underline hover:no-underline"
            >
              <TabIcon className="w-3 h-3 text-slate-400 dark:text-slate-500 shrink-0" />
              <span>{item.label}</span>
            </Link>
          );
        })}
        <Link
          to="/aihot"
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold text-primary-600 dark:text-primary-400 hover:bg-primary-50 dark:hover:bg-primary-500/10 transition-colors no-underline hover:no-underline"
        >
          <span>进入情报中心</span>
          <Icons.ArrowRight className="w-3.5 h-3.5 shrink-0" />
        </Link>
      </div>
    </div>

    <HomeQuotaResetsSection />
  </>
);

export const HomeArticlesSectionBody: React.FC<{
  articles: ArticleListItem[];
  loading: boolean;
}> = ({ articles, loading }) => {
  if (loading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4" aria-busy="true">
        {Array.from({ length: 4 }).map((_, idx) => (
          <CardSkeleton key={idx} />
        ))}
      </div>
    );
  }
  if (articles.length === 0) {
    return (
      <EmptyState
        icon={<Icons.FileText className="w-5 h-5" />}
        title="暂无已发布文章"
        description="稍后再来查看最新技术文章"
      />
    );
  }
  return (
    <div className="space-y-4 min-w-0">
      {articles.map((article, idx) => (
        <SpotlightCard
          key={article.id}
          as="article"
          onMouseEnter={() => prefetchArticleDetail(article.id)}
          onFocus={() => prefetchArticleDetail(article.id)}
          className="cv-auto group rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-primary-300/90 dark:hover:border-primary-500/40 transition-colors duration-150 p-4 sm:p-5 flex flex-col md:flex-row gap-4 sm:gap-5 min-w-0 max-w-full overflow-hidden"
        >
          <Link
            to={`/articles/${article.id}`}
            className="relative z-10 w-full md:w-64 lg:w-72 aspect-[16/10] rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-800 shrink-0 block no-underline hover:no-underline"
          >
            {article.cover_image ? (
              <img
                src={getFileUrl(article.cover_image)}
                alt={article.title}
                loading={idx < 2 ? 'eager' : 'lazy'}
                decoding="async"
                fetchPriority={idx < 2 ? 'high' : undefined}
                className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
              />
            ) : (
              <div className="w-full h-full bg-slate-100 dark:bg-slate-800/90 flex flex-col items-center justify-center gap-1 text-slate-400 dark:text-slate-500">
                <span className="text-2xl font-bold text-slate-600 dark:text-slate-300 select-none">
                  {(article.category || '文').charAt(0)}
                </span>
                <span className="text-[11px] font-mono uppercase tracking-wider">
                  {article.category || 'NOTE'}
                </span>
              </div>
            )}
            <span className="absolute top-2.5 left-2.5 bg-white/90 dark:bg-slate-950/90 backdrop-blur-sm px-2 py-0.5 rounded-md text-[11px] font-medium text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-800">
              {article.category || '其它'}
            </span>
          </Link>

          <div className="relative z-10 flex-1 min-w-0 flex flex-col justify-between py-0.5">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2.5 sm:gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400 mb-2 tabular-nums">
                <span>
                  {article.published_at
                    ? new Date(article.published_at).toLocaleDateString('zh-CN')
                    : ''}
                </span>
                <span className="text-slate-300 dark:text-slate-700">/</span>
                <span>{article.read_time_minutes || 5} min 阅读</span>
                <span className="text-slate-300 dark:text-slate-700">/</span>
                <span className="inline-flex items-center gap-1">
                  <Icons.Eye className="w-3.5 h-3.5 text-slate-400" />
                  {article.view_count}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Icons.Heart className="w-3.5 h-3.5 text-slate-400" />
                  {article.like_count}
                </span>
              </div>

              <h3 className="text-base sm:text-xl font-semibold text-slate-900 dark:text-white tracking-tight leading-snug mb-2 break-words">
                <Link
                  to={`/articles/${article.id}`}
                  className="text-slate-900 dark:text-white group-hover:text-primary-600 dark:group-hover:text-primary-400 no-underline hover:no-underline transition-colors"
                >
                  {article.title}
                </Link>
              </h3>

              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2 mb-4 break-words">
                {article.summary}
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                {article.tags.map((tag) => (
                  <Link
                    key={tag.id}
                    to={`/articles?tag=${encodeURIComponent(tag.name)}`}
                    className="text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/60 hover:text-primary-600 dark:hover:text-primary-400 px-2 py-0.5 rounded-md border border-slate-200/80 dark:border-slate-800 no-underline hover:no-underline transition-colors max-w-full truncate"
                  >
                    #{tag.name}
                  </Link>
                ))}
              </div>
              <Link
                to={`/articles/${article.id}`}
                className="inline-flex items-center gap-1 text-xs font-medium text-primary-600 dark:text-primary-400 no-underline hover:no-underline shrink-0"
              >
                阅读全文
                <Icons.ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        </SpotlightCard>
      ))}
    </div>
  );
};

export const HomeHotspotsSectionBody: React.FC<{
  hotspots: HotTopicListItem[];
  loading: boolean;
}> = ({ hotspots, loading }) => {
  if (loading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4" aria-busy="true">
        {Array.from({ length: 4 }).map((_, idx) => (
          <CardSkeleton key={idx} />
        ))}
      </div>
    );
  }
  if (hotspots.length === 0) {
    return (
      <EmptyState
        icon={<Icons.TrendingUp className="w-5 h-5" />}
        title="暂无最新热点"
        description="每日 AI 论文与开源项目解读将自动更新"
      />
    );
  }
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 min-w-0">
      {hotspots.slice(0, 8).map((item, index) => (
        <SpotlightCard
          key={item.id}
          className="cv-auto group card-lift rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-primary-300/90 dark:hover:border-primary-500/40 min-w-0 max-w-full overflow-hidden transition-colors"
        >
          <Link
            to={`/hotspots/${item.id}`}
            onMouseEnter={() => prefetchHotspotDetail(item.id)}
            onFocus={() => prefetchHotspotDetail(item.id)}
            className="relative z-10 h-full p-4 flex flex-col justify-between gap-3 no-underline hover:no-underline min-w-0 max-w-full"
          >
            <div className="space-y-2.5 min-w-0">
              <div className="flex items-center justify-between gap-2 text-[11px] min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  {index < 3 && (
                    <span className="px-1.5 py-0.5 rounded font-semibold tabular-nums bg-primary-50 dark:bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-200/70 dark:border-primary-500/20 shrink-0">
                      0{index + 1}
                    </span>
                  )}
                  <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-medium truncate">
                    {item.primary_category || '未分类'}
                  </span>
                </div>
                <span className="text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                  {item.published_at
                    ? new Date(item.published_at).toLocaleDateString('zh-CN')
                    : item.topic_date}
                </span>
              </div>

              <h3 className="text-sm font-semibold text-slate-900 dark:text-white leading-snug line-clamp-2 break-words group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors">
                {item.title}
              </h3>

              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed line-clamp-3 break-words">
                {item.summary || '暂无摘要'}
              </p>
            </div>

            <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800/80">
              {(item.tags || []).length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {(item.tags || []).slice(0, 2).map((tag) => (
                    <span
                      key={tag}
                      className="px-1.5 py-0.5 rounded text-[11px] bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 text-slate-500 dark:text-slate-400 truncate max-w-[110px]"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-between text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                <span>来源 {item.source_count || 0}</span>
                <span className="inline-flex items-center gap-1 font-medium text-primary-600 dark:text-primary-400">
                  详情
                  <Icons.ArrowRight className="w-3 h-3" />
                </span>
              </div>
            </div>
          </Link>
        </SpotlightCard>
      ))}
    </div>
  );
};

function isTestDomEnvironment(): boolean {
  return (
    typeof navigator !== 'undefined' && /jsdom|happy-dom/i.test(navigator.userAgent || '')
  );
}

export const HomeSortableSections: React.FC<HomeSortableSectionsProps> = ({
  sections,
  sectionOrder,
  onOrderChange,
}) => {
  const getSectionId = useCallback((section: HomeSectionDefinition) => section.key, []);

  const orderedSections = useMemo(
    () => applyPersistedOrder(sections, getSectionId, sectionOrder),
    [sections, getSectionId, sectionOrder],
  );

  const handleReorder = useCallback(
    (nextSections: HomeSectionDefinition[]) => {
      onOrderChange(nextSections.map((section) => section.key));
    },
    [onOrderChange],
  );

  const isTestDom = isTestDomEnvironment();

  return (
    <SortableList
      items={orderedSections}
      getId={getSectionId}
      onReorder={handleReorder}
      orientation="vertical"
      className="space-y-7 sm:space-y-10 min-w-0"
      itemClassName="min-w-0"
      renderOverlay={(section) => (
        <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl border border-primary-300/80 dark:border-primary-500/50 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md">
          <div className="flex items-center gap-2 min-w-0">
            <GripVertical className="w-4 h-4 text-primary-500 shrink-0" />
            <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
              {section.title}
            </span>
          </div>
          <span className="text-[11px] font-mono text-primary-600 dark:text-primary-400 shrink-0">
            拖动调整模块顺序
          </span>
        </div>
      )}
      renderItem={(section) => {
        const dragHandle = (
          <DragHandleButton
            ariaLabel={`拖拽调整「${section.title}」模块顺序`}
            data-testid={`drag-section-${section.key}`}
            className="shrink-0"
          />
        );

        return (
          <section
            aria-label={section.ariaLabel}
            className={section.sectionClassName ?? 'min-w-0'}
          >
            {section.renderHeader(dragHandle)}

            {isTestDom ? (
              !section.collapsed ? (
                <div className={section.bodyClassName}>{section.renderBody()}</div>
              ) : null
            ) : (
              <SpringCollapse open={!section.collapsed} contentClassName={section.bodyClassName}>
                {section.renderBody()}
              </SpringCollapse>
            )}
          </section>
        );
      }}
    />
  );
};

export default HomeSortableSections;
