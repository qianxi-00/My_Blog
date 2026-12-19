import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import MDEditor from '@uiw/react-md-editor';
import remarkGfm from 'remark-gfm';
import { ArrowLeft, Upload } from 'lucide-react';
import { Button } from '../components/Shared';
import {
  AdminBadge,
  AdminCard,
  AdminPageHeader,
} from '../components/admin/AdminPrimitives';
import { createHotspot, HotspotCreatePayload } from '../api/hotspots';
import { useToast } from '../components/Toast';
import { useTheme } from '../contexts/ThemeContext';
import { errorText } from '../utils/errors';

const STANDARD_CATEGORIES = ['AI模型', 'AI基础设施', 'AI应用', 'AI安全', 'AI产品'];

const FIELD_CLS =
  'w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200/90 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-100 text-sm focus:outline-none focus:border-sky-500 dark:focus:border-sky-400 focus:ring-2 focus:ring-sky-500/20 transition-colors placeholder-slate-400 dark:placeholder-slate-500';

const nowLocalInput = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

const HotspotUploadPage: React.FC = () => {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { theme } = useTheme();

  useEffect(() => {
    const prevTitle = document.title;
    document.title = '热点上传 · DevLog 后台';
    return () => {
      document.title = prevTitle;
    };
  }, []);

  const [submitting, setSubmitting] = useState(false);
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [summary, setSummary] = useState('');
  const [analysisMd, setAnalysisMd] = useState('');
  const [topicDate, setTopicDate] = useState(new Date().toISOString().slice(0, 10));
  const [primaryCategory, setPrimaryCategory] = useState('AI基础设施');
  const [heatScore, setHeatScore] = useState('90');
  const [status, setStatus] = useState<'draft' | 'published' | 'hidden'>('draft');
  const [autoPublish, setAutoPublish] = useState(false);
  const [publishedAt, setPublishedAt] = useState(nowLocalInput());
  const [upsertStrategy, setUpsertStrategy] = useState<'error' | 'update'>('error');
  const [tagsInput, setTagsInput] = useState('AI, 热点');
  const [sourcesJson, setSourcesJson] = useState(
    JSON.stringify(
      [
        {
          source_type: 'manual',
          source_name: 'manual',
          source_url: 'https://example.com',
          source_domain: 'example.com',
          original_title: '',
          content_snippet: '',
          quality_score: 90,
        },
      ],
      null,
      2,
    ),
  );
  const [keyPointsJson, setKeyPointsJson] = useState(
    JSON.stringify(
      {
        queue_slot: 'manual',
        generated_at: new Date().toISOString(),
        word_count_estimate: 0,
        has_image: false,
        has_table: false,
        publish_pending: true,
        pipeline_state: 'draft_ready',
      },
      null,
      2,
    ),
  );

  const tags = useMemo(
    () =>
      tagsInput
        .split(/[，,]/)
        .map((item) => item.trim())
        .filter(Boolean),
    [tagsInput],
  );

  const handleSubmit = async () => {
    if (!title.trim() || !slug.trim() || !analysisMd.trim()) {
      showToast('请至少填写标题、slug 和正文 Markdown', 'error');
      return;
    }

    let parsedSources: HotspotCreatePayload['sources'] = [];
    let parsedKeyPoints: Record<string, unknown> | undefined = undefined;

    try {
      parsedSources = JSON.parse(sourcesJson || '[]');
    } catch {
      showToast('来源 JSON 格式不合法，请检查语法', 'error');
      return;
    }

    try {
      parsedKeyPoints = keyPointsJson.trim() ? JSON.parse(keyPointsJson) : undefined;
    } catch {
      showToast('key_points_json 格式不合法，请检查语法', 'error');
      return;
    }

    const payload: HotspotCreatePayload = {
      topic_date: topicDate,
      title: title.trim(),
      slug: slug.trim(),
      summary: summary.trim() || undefined,
      analysis_md: analysisMd,
      key_points_json: parsedKeyPoints,
      heat_score: Math.round(Number(heatScore) || 0),
      primary_category: primaryCategory.trim() || undefined,
      tag_names: tags,
      sources: parsedSources,
      status,
      published_at: publishedAt ? new Date(publishedAt).toISOString() : undefined,
      auto_publish: autoPublish,
      upsert_strategy: upsertStrategy,
    };

    setSubmitting(true);
    try {
      const created = await createHotspot(payload);
      showToast(
        created.status === 'published' ? '热点已创建并发布' : '热点草稿已创建',
        'success',
      );
      navigate(`/admin/hotspots/${created.id}/edit`);
    } catch (error) {
      showToast(errorText(error, '创建热点失败'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="HOTSPOTS / IMPORT"
        title="上传热点文章"
        subtitle="直接创建热点草稿或正式发布；发布对象仅写入 hot_topics，不影响普通技术文章库。"
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => navigate('/admin/hotspots')}>
              <ArrowLeft className="w-3.5 h-3.5" />
              返回热点管理
            </Button>
            <Button size="sm" onClick={handleSubmit} disabled={submitting}>
              <Upload className="w-3.5 h-3.5" />
              {submitting ? '提交中…' : '提交热点'}
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 xl:grid-cols-4 gap-5">
        <div className="xl:col-span-3 space-y-5">
          <AdminCard padding="md" className="space-y-3.5">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="输入热点标题（建议 ≤ 32 字）…"
              className="w-full text-xl sm:text-2xl font-semibold tracking-tight bg-transparent border-none text-slate-900 dark:text-slate-50 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:ring-0"
            />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div>
                <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  唯一 Slug <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder="如：bizgeneval-visual-generation-benchmark"
                  className={`${FIELD_CLS} font-mono text-xs`}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  标签预览
                </label>
                <div className="min-h-[38px] flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800">
                  {tags.length > 0 ? (
                    tags.map((tag) => (
                      <AdminBadge key={tag} tone="slate" size="xs">
                        #{tag}
                      </AdminBadge>
                    ))
                  ) : (
                    <span className="text-xs text-slate-400">暂无标签</span>
                  )}
                </div>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                热点摘要
              </label>
              <textarea
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                rows={3}
                placeholder="精炼概述热点核心结论、技术指标或行业影响…"
                className={`${FIELD_CLS} resize-none`}
              />
            </div>
          </AdminCard>

          <AdminCard padding="none" className="overflow-hidden">
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                热点正文 Markdown <span className="text-rose-500">*</span>
              </span>
              <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                {analysisMd.length.toLocaleString()} 字符 · 实时预览
              </span>
            </div>
            <div data-color-mode={theme === 'dark' ? 'dark' : 'light'}>
              <MDEditor
                value={analysisMd}
                onChange={(val) => setAnalysisMd(val || '')}
                height={560}
                preview="live"
                previewOptions={{ remarkPlugins: [remarkGfm] }}
              />
            </div>
          </AdminCard>
        </div>

        <div className="space-y-5">
          <AdminCard padding="md" className="space-y-3.5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 pb-2.5 border-b border-slate-200/80 dark:border-slate-800">
              发布参数
            </h3>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                主题日期
              </label>
              <input
                type="date"
                value={topicDate}
                onChange={(e) => setTopicDate(e.target.value)}
                className={FIELD_CLS}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                主分类
              </label>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {STANDARD_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setPrimaryCategory(cat)}
                    className={`px-2 py-0.5 rounded-md text-xs border transition-colors ${
                      primaryCategory === cat
                        ? 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-300 dark:border-sky-500/40 font-medium'
                        : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={primaryCategory}
                onChange={(e) => setPrimaryCategory(e.target.value)}
                className={FIELD_CLS}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                标签（逗号分隔）
              </label>
              <input
                type="text"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                placeholder="Agent, 推理加速, 开源"
                className={FIELD_CLS}
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  热度
                </label>
                <input
                  type="number"
                  value={heatScore}
                  onChange={(e) => setHeatScore(e.target.value)}
                  min={0}
                  className={`${FIELD_CLS} tabular-nums`}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  初始状态
                </label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as 'draft' | 'published' | 'hidden')}
                  className={FIELD_CLS}
                >
                  <option value="draft">草稿</option>
                  <option value="published">已发布</option>
                  <option value="hidden">已隐藏</option>
                </select>
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none pt-1">
              <input
                type="checkbox"
                checked={autoPublish}
                onChange={(e) => setAutoPublish(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 text-sky-600 focus:ring-sky-500/30"
              />
              自动发布（提交后直接 published）
            </label>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                发布时间
              </label>
              <input
                type="datetime-local"
                value={publishedAt}
                onChange={(e) => setPublishedAt(e.target.value)}
                className={FIELD_CLS}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                幂等策略
              </label>
              <select
                value={upsertStrategy}
                onChange={(e) => setUpsertStrategy(e.target.value as 'error' | 'update')}
                className={FIELD_CLS}
              >
                <option value="error">slug 冲突时报错</option>
                <option value="update">slug 冲突时更新</option>
              </select>
            </div>
          </AdminCard>

          <AdminCard padding="md" className="space-y-2.5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 pb-2 border-b border-slate-200/80 dark:border-slate-800">
              来源 JSON
            </h3>
            <textarea
              value={sourcesJson}
              onChange={(e) => setSourcesJson(e.target.value)}
              rows={9}
              className={`${FIELD_CLS} font-mono text-[11px] leading-relaxed resize-none`}
            />
          </AdminCard>

          <AdminCard padding="md" className="space-y-2.5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 pb-2 border-b border-slate-200/80 dark:border-slate-800">
              key_points_json
            </h3>
            <textarea
              value={keyPointsJson}
              onChange={(e) => setKeyPointsJson(e.target.value)}
              rows={8}
              className={`${FIELD_CLS} font-mono text-[11px] leading-relaxed resize-none`}
            />
          </AdminCard>
        </div>
      </div>
    </div>
  );
};

export default HotspotUploadPage;
