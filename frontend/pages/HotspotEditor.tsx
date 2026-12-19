import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import MDEditor from '@uiw/react-md-editor';
import remarkGfm from 'remark-gfm';
import {
  ArrowLeft,
  BookOpen,
  Calendar,
  ExternalLink,
  EyeOff,
  Flame,
  Globe,
  Save,
  Send,
  Sparkles,
} from 'lucide-react';
import { Button } from '../components/Shared';
import {
  AdminBadge,
  AdminCard,
  AdminPageHeader,
} from '../components/admin/AdminPrimitives';
import {
  getHotspotDetail,
  hideHotspot,
  HotTopicDetail,
  publishHotspot,
  updateHotspot,
} from '../api/hotspots';
import { useToast } from '../components/Toast';
import { useTheme } from '../contexts/ThemeContext';
import { errorText } from '../utils/errors';

const STANDARD_CATEGORIES = ['AI模型', 'AI基础设施', 'AI应用', 'AI安全', 'AI产品'];

const STATUS_OPTIONS: Array<{ label: string; value: 'draft' | 'published' | 'hidden' }> = [
  { label: '草稿', value: 'draft' },
  { label: '已发布', value: 'published' },
  { label: '已隐藏', value: 'hidden' },
];

const STATUS_META = {
  draft: { label: '草稿', tone: 'amber' as const },
  published: { label: '已发布', tone: 'emerald' as const },
  hidden: { label: '已隐藏', tone: 'slate' as const },
};

const FIELD_CLS =
  'w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200/90 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-100 text-sm focus:outline-none focus:border-sky-500 dark:focus:border-sky-400 focus:ring-2 focus:ring-sky-500/20 transition-colors placeholder-slate-400 dark:placeholder-slate-500';

const HotspotEditor: React.FC = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { theme } = useTheme();
  const hotspotId = Number(id);

  useEffect(() => {
    const prevTitle = document.title;
    document.title = '热点编辑 · DevLog 后台';
    return () => {
      document.title = prevTitle;
    };
  }, []);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [hiding, setHiding] = useState(false);
  const [detail, setDetail] = useState<HotTopicDetail | null>(null);

  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [analysisMd, setAnalysisMd] = useState('');
  const [status, setStatus] = useState<'draft' | 'published' | 'hidden'>('draft');
  const [tagsInput, setTagsInput] = useState('');
  const [heatScore, setHeatScore] = useState('0');
  const [primaryCategory, setPrimaryCategory] = useState('');

  useEffect(() => {
    const fetchData = async () => {
      if (!hotspotId || Number.isNaN(hotspotId)) {
        showToast('热点 ID 无效', 'error');
        navigate('/admin/hotspots');
        return;
      }

      setLoading(true);
      try {
        const res = await getHotspotDetail(hotspotId);
        setDetail(res);
        setTitle(res.title || '');
        setSummary(res.summary || '');
        setAnalysisMd(res.analysis_md || '');
        setStatus(res.status || 'draft');
        setTagsInput((res.tags || []).join(', '));
        setHeatScore(String(res.heat_score ?? 0));
        setPrimaryCategory(res.primary_category || '');
      } catch (error) {
        console.error('加载热点详情失败:', error);
        showToast(errorText(error, '加载热点详情失败'), 'error');
        navigate('/admin/hotspots');
      } finally {
        setLoading(false);
      }
    };

    void fetchData();
  }, [hotspotId, navigate, showToast]);

  const handleAnalysisChange = useCallback((val?: string) => {
    setAnalysisMd(val || '');
  }, []);

  const tags = useMemo(
    () =>
      tagsInput
        .split(/[，,]/)
        .map((tag) => tag.trim())
        .filter(Boolean),
    [tagsInput],
  );

  const sourceText = useMemo(() => {
    if (!detail) return '-';
    if (detail.source_domains?.length) return detail.source_domains.join(' · ');
    if (detail.source_types?.length) return detail.source_types.join(' / ');
    return detail.source_type || '-';
  }, [detail]);

  const getPayload = (nextStatus?: 'draft' | 'published' | 'hidden') => ({
    title: title.trim(),
    summary: summary.trim() || undefined,
    analysis_md: analysisMd,
    status: nextStatus || status,
    tags,
    heat_score: Math.round(Number(heatScore) || 0),
    primary_category: primaryCategory.trim() || undefined,
  });

  const syncDetail = (updated: HotTopicDetail) => {
    setDetail(updated);
    setStatus(updated.status);
    setTagsInput((updated.tags || []).join(', '));
    setSummary(updated.summary || '');
    setAnalysisMd(updated.analysis_md || '');
    setHeatScore(String(updated.heat_score ?? 0));
    setPrimaryCategory(updated.primary_category || '');
    setTitle(updated.title || '');
  };

  const handleSave = async (nextStatus?: 'draft' | 'published' | 'hidden') => {
    if (!title.trim()) {
      showToast('请填写热点标题', 'error');
      return;
    }

    setSaving(true);
    try {
      const updated = await updateHotspot(hotspotId, getPayload(nextStatus));
      syncDetail(updated);
      showToast(
        nextStatus === 'published'
          ? '热点已保存并发布'
          : nextStatus === 'hidden'
            ? '热点已保存并隐藏'
            : '热点修改已保存',
        'success',
      );
    } catch (error) {
      showToast(errorText(error, '保存失败'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handlePublish = async () => {
    if (!title.trim()) {
      showToast('请先填写热点标题', 'error');
      return;
    }
    setPublishing(true);
    try {
      await updateHotspot(hotspotId, getPayload());
      const updated = await publishHotspot(hotspotId);
      syncDetail(updated);
      showToast('热点已发布并刷新静态缓存', 'success');
    } catch (error) {
      showToast(errorText(error, '发布失败'), 'error');
    } finally {
      setPublishing(false);
    }
  };

  const handleHide = async () => {
    setHiding(true);
    try {
      await updateHotspot(hotspotId, getPayload());
      const updated = await hideHotspot(hotspotId);
      syncDetail(updated);
      showToast('热点已隐藏', 'success');
    } catch (error) {
      showToast(errorText(error, '隐藏失败'), 'error');
    } finally {
      setHiding(false);
    }
  };

  const formatDate = (value?: string) => (value ? new Date(value).toLocaleString('zh-CN') : '-');
  const busy = saving || publishing || hiding;
  const statusInfo = STATUS_META[status] || STATUS_META.draft;

  if (loading) {
    return (
      <div className="space-y-5">
        <div className="h-16 rounded-xl skeleton" />
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
          <div className="lg:col-span-3 h-[640px] rounded-xl skeleton" />
          <div className="h-[640px] rounded-xl skeleton" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow={`HOTSPOT #${detail?.id ?? hotspotId}`}
        title="编辑热点"
        badge={
          <div className="flex items-center gap-1.5">
            <AdminBadge tone={statusInfo.tone} dot>
              {statusInfo.label}
            </AdminBadge>
            {detail?.series_title && (
              <AdminBadge tone="indigo">
                <BookOpen className="w-3 h-3" />
                {detail.series_title}
                {detail.lesson_order ? ` · 第${detail.lesson_order}讲` : ''}
              </AdminBadge>
            )}
            {typeof detail?.review_score === 'number' && (
              <AdminBadge tone={detail.review_score >= 85 ? 'emerald' : 'amber'}>
                <Sparkles className="w-3 h-3" />
                评审 {detail.review_score} 分
              </AdminBadge>
            )}
          </div>
        }
        subtitle={`创建 ${formatDate(detail?.created_at)} · 更新 ${formatDate(detail?.updated_at)}`}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => navigate('/admin/hotspots')}>
              <ArrowLeft className="w-3.5 h-3.5" />
              返回列表
            </Button>
            {status === 'published' && detail?.id && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => window.open(`/hotspots/${detail.id}`, '_blank', 'noopener,noreferrer')}
              >
                <ExternalLink className="w-3.5 h-3.5" />
                前台查看
              </Button>
            )}
            <Button variant="secondary" size="sm" onClick={() => handleSave()} disabled={busy}>
              <Save className="w-3.5 h-3.5" />
              {saving ? '保存中…' : '保存修改'}
            </Button>
            <Button size="sm" onClick={handlePublish} disabled={busy}>
              <Send className="w-3.5 h-3.5" />
              {publishing ? '发布中…' : '发布'}
            </Button>
            <Button variant="outline" size="sm" onClick={handleHide} disabled={busy}>
              <EyeOff className="w-3.5 h-3.5" />
              {hiding ? '隐藏中…' : '隐藏'}
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
        <div className="lg:col-span-3 space-y-5">
          <AdminCard padding="md" className="space-y-3">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="输入热点标题…"
              className="w-full text-xl sm:text-2xl font-semibold tracking-tight bg-transparent border-none text-slate-900 dark:text-slate-50 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:ring-0"
            />
            <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              {tags.length > 0 ? (
                tags.map((tag) => (
                  <AdminBadge key={tag} tone="slate" size="xs">
                    #{tag}
                  </AdminBadge>
                ))
              ) : (
                <span className="text-xs text-slate-400 dark:text-slate-500">暂无标签，可在右侧添加</span>
              )}
            </div>
          </AdminCard>

          <AdminCard padding="none" className="overflow-hidden">
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                热点分析 Markdown
              </span>
              <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                {analysisMd.length.toLocaleString()} 字符 · 实时预览
              </span>
            </div>
            <div data-color-mode={theme === 'dark' ? 'dark' : 'light'}>
              <MDEditor
                value={analysisMd}
                onChange={handleAnalysisChange}
                height={580}
                preview="live"
                previewOptions={{ remarkPlugins: [remarkGfm] }}
              />
            </div>
          </AdminCard>
        </div>

        <div className="space-y-5">
          <AdminCard padding="md" className="space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 pb-2.5 border-b border-slate-200/80 dark:border-slate-800">
              基础属性
            </h3>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200/80 dark:border-slate-800 p-3">
                <div className="flex items-center gap-1 text-[11px] text-slate-400 dark:text-slate-500">
                  <Flame className="w-3 h-3 text-amber-500" />
                  热度分数
                </div>
                <div className="mt-1 text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                  {Math.round(Number(heatScore) || 0)}
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200/80 dark:border-slate-800 p-3">
                <div className="flex items-center gap-1 text-[11px] text-slate-400 dark:text-slate-500">
                  <Globe className="w-3 h-3 text-sky-500" />
                  引用来源
                </div>
                <div className="mt-1 text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                  {detail?.source_count ?? 0}
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                摘要
              </label>
              <textarea
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                rows={4}
                placeholder="精炼概括核心技术进展与价值…"
                className={`${FIELD_CLS} resize-none`}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                发布状态
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as 'draft' | 'published' | 'hidden')}
                className={FIELD_CLS}
              >
                {STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                主分类
              </label>
              <input
                type="text"
                list="hotspot-standard-categories"
                value={primaryCategory}
                onChange={(e) => setPrimaryCategory(e.target.value)}
                placeholder="如：AI模型 / AI基础设施"
                className={FIELD_CLS}
              />
              <datalist id="hotspot-standard-categories">
                {STANDARD_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                标签（逗号分隔）
              </label>
              <input
                type="text"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                placeholder="Agent, 推理加速, VLA"
                className={FIELD_CLS}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                热度分数
              </label>
              <input
                type="number"
                value={heatScore}
                onChange={(e) => setHeatScore(e.target.value)}
                min={0}
                className={`${FIELD_CLS} tabular-nums`}
              />
            </div>
          </AdminCard>

          <AdminCard padding="md" className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 pb-2.5 border-b border-slate-200/80 dark:border-slate-800">
              元信息
            </h3>
            <dl className="space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-400 dark:text-slate-500 flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5" />
                  选题日期
                </dt>
                <dd className="text-slate-700 dark:text-slate-200 tabular-nums">
                  {detail?.topic_date || '-'}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-2">
                <dt className="text-slate-400 dark:text-slate-500 shrink-0">Slug</dt>
                <dd className="text-slate-700 dark:text-slate-200 font-mono text-[11px] text-right break-all">
                  {detail?.slug || '-'}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-2">
                <dt className="text-slate-400 dark:text-slate-500 shrink-0">来源</dt>
                <dd className="text-slate-700 dark:text-slate-200 text-right break-words">
                  {sourceText}
                </dd>
              </div>
              {detail?.topic_tag && (
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-400 dark:text-slate-500">归一主题</dt>
                  <dd>
                    <AdminBadge tone="sky" size="xs">
                      {detail.topic_tag}
                    </AdminBadge>
                  </dd>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-400 dark:text-slate-500">关联文章</dt>
                <dd className="text-slate-700 dark:text-slate-200 tabular-nums">
                  {detail?.article_id ? `#${detail.article_id}` : '-'}
                </dd>
              </div>
            </dl>
          </AdminCard>
        </div>
      </div>
    </div>
  );
};

export default HotspotEditor;
