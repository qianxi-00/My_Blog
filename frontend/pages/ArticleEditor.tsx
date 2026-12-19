/**
 * 文章编辑器页面 - 创建/编辑文章
 */
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import MDEditor from '@uiw/react-md-editor';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import {
  ArrowLeft,
  FileText,
  Image as ImageIcon,
  Loader2,
  Pin,
  Plus,
  Save,
  Send,
  Sparkles,
  Tag as TagIcon,
  Upload,
  X,
} from 'lucide-react';
import {
  getArticle,
  createArticle,
  updateArticle,
  publishArticle,
  getTags,
  Tag,
  Article,
  generateSummary,
} from '../api/articles';
import { uploadImage } from '../api/upload';
import { remarkDisableIndentedCodeBlock } from '../utils/remark-plugins';
import { getFileUrl } from '../api/config';
import CoverCropper from '../components/CoverCropper';
import { errorText } from '../utils/errors';
import { useConfirm } from '../components/ConfirmDialog';
import { useToast } from '../components/Toast';
import { useTheme } from '../contexts/ThemeContext';
import { AdminBadge, AdminCard } from '../components/admin/AdminPrimitives';
import { Skeleton } from '../components/Skeleton';

const ArticleEditor: React.FC = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const isEdit = !!id;
  const { confirm, confirmDialog } = useConfirm();
  const { showToast } = useToast();
  const { theme } = useTheme();

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [generatingSummary, setGeneratingSummary] = useState(false);
  const [existingTags, setExistingTags] = useState<Tag[]>([]);
  const [articleStatus, setArticleStatus] = useState<string>('draft');

  // 文件上传引用
  const mdFileRef = useRef<HTMLInputElement>(null);
  const coverFileRef = useRef<HTMLInputElement>(null);

  // Form state
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [summary, setSummary] = useState('');
  const [content, setContent] = useState('');
  const [category, setCategory] = useState('');
  const [coverImage, setCoverImage] = useState('');
  const [selectedTagNames, setSelectedTagNames] = useState<string[]>([]);
  const [newTagInput, setNewTagInput] = useState('');
  const [isPinned, setIsPinned] = useState(false);
  const [cropperImageSrc, setCropperImageSrc] = useState<string>('');

  useEffect(() => {
    const fetchData = async () => {
      setLoading(true);
      try {
        const tagsRes = await getTags();
        setExistingTags(Array.isArray(tagsRes) ? tagsRes : []);

        if (isEdit && id) {
          const article = await getArticle(parseInt(id, 10));
          setTitle(article.title);
          setSlug(article.slug || '');
          setSummary(article.summary || '');
          setContent(article.content_md || '');
          setCategory(article.category || '');
          setCoverImage(article.cover_image || '');
          setSelectedTagNames((article.tags || []).map((t) => t.name));
          setIsPinned(Boolean(article.is_pinned));
          setArticleStatus(article.status || 'draft');
        }
      } catch (error) {
        console.error('加载失败:', error);
        showToast(errorText(error, '加载文章数据失败'), 'error');
      } finally {
        setLoading(false);
      }
    };
    void fetchData();
  }, [id, isEdit, showToast]);

  const handleContentChange = useCallback((val?: string) => {
    setContent(val || '');
  }, []);

  const charCount = useMemo(() => content.replace(/\s+/g, '').length, [content]);

  const handleSave = async (publish: boolean = false) => {
    if (!title.trim() || !content.trim()) {
      showToast('请填写文章标题和正文内容', 'error');
      return;
    }

    setSaving(true);
    try {
      let finalSummary = summary;
      if (publish && !summary.trim()) {
        try {
          setGeneratingSummary(true);
          const result = await generateSummary(content);
          finalSummary = result.summary;
          setSummary(finalSummary);
        } catch (error) {
          console.warn('自动生成摘要失败，继续发布:', error);
        } finally {
          setGeneratingSummary(false);
        }
      }

      const data = {
        title,
        slug: slug || undefined,
        summary: finalSummary || undefined,
        content_markdown: content,
        category: category || undefined,
        cover_image: coverImage || undefined,
        tags: selectedTagNames,
        is_pinned: isPinned,
        // 发布状态不在这里传：后端 articles.py 用 is_first_publish = status != 'published'
        // 判断首次发布并触发邮件通知；这里只负责"保存草稿 = 下架"。
        status: publish ? undefined : 'draft',
      };

      let article: Article;
      if (isEdit && id) {
        article = await updateArticle(parseInt(id, 10), data);
      } else {
        article = await createArticle(data);
      }

      if (publish) {
        await publishArticle(article.id);
        showToast('文章已保存并发布', 'success');
      } else {
        showToast(isEdit ? '文章已保存为草稿（已下架）' : '草稿已保存', 'success');
      }

      navigate('/admin/posts');
    } catch (error) {
      showToast(errorText(error, '保存失败'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      setCropperImageSrc(reader.result as string);
    };
    reader.readAsDataURL(file);
    if (coverFileRef.current) coverFileRef.current.value = '';
  };

  const handleCropComplete = async (croppedBlob: Blob) => {
    setCropperImageSrc('');
    try {
      const file = new File([croppedBlob], 'cover.jpg', { type: 'image/jpeg' });
      const result = await uploadImage(file);
      setCoverImage(result.url);
      showToast('封面图片已上传', 'success');
    } catch (error) {
      showToast(errorText(error, '封面上传失败'), 'error');
    }
  };

  const handleMarkdownUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploading(true);
    const reader = new FileReader();
    reader.onload = async (event) => {
      const rawContent = event.target?.result as string;
      if (!rawContent) {
        setUploading(false);
        return;
      }

      let body = rawContent;
      if (rawContent.startsWith('---')) {
        const endIndex = rawContent.indexOf('---', 3);
        if (endIndex !== -1) {
          const frontmatter = rawContent.substring(3, endIndex);
          body = rawContent.substring(endIndex + 3).trim();
          const titleMatch = frontmatter.match(/title:\s*["']?(.+?)["']?\s*$/m);
          if (titleMatch && !title.trim()) {
            setTitle(titleMatch[1].trim());
          }
        }
      }

      if (!title.trim()) {
        setTitle(file.name.replace(/\.md$/i, ''));
      }

      if (!content.trim()) {
        setContent(body);
        showToast(`已导入 ${file.name}`, 'success');
      } else {
        const replace = await confirm({
          title: '导入内容冲突',
          message: '当前已有内容。点「替换」覆盖现有内容，点「取消」把新内容追加到末尾。',
          confirmText: '替换',
          danger: true,
        });
        if (replace) {
          setContent(body);
          showToast('已替换为导入的 Markdown 内容', 'success');
        } else {
          setContent((prev) => prev + '\n\n---\n\n' + body);
          showToast('已追加导入的 Markdown 内容到末尾', 'success');
        }
      }

      setUploading(false);
      if (mdFileRef.current) {
        mdFileRef.current.value = '';
      }
    };
    reader.onerror = () => {
      showToast('文件读取失败，请重试', 'error');
      setUploading(false);
    };
    reader.readAsText(file, 'UTF-8');
  };

  const handleGenerateSummary = async () => {
    if (!content.trim()) {
      showToast('请先输入文章内容再生成摘要', 'error');
      return;
    }

    setGeneratingSummary(true);
    try {
      const result = await generateSummary(content);
      setSummary(result.summary);
      showToast('AI 摘要已生成', 'success');
    } catch (error) {
      showToast(errorText(error, '摘要生成失败'), 'error');
    } finally {
      setGeneratingSummary(false);
    }
  };

  const addTag = () => {
    const trimmed = newTagInput.trim();
    if (!trimmed) return;
    if (!selectedTagNames.includes(trimmed)) {
      setSelectedTagNames((prev) => [...prev, trimmed]);
    }
    setNewTagInput('');
  };

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto space-y-5" aria-busy="true">
        <Skeleton className="h-14 rounded-xl" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-9 space-y-4">
            <Skeleton className="h-16 rounded-xl" />
            <Skeleton className="h-[520px] rounded-xl" />
          </div>
          <div className="lg:col-span-3 space-y-4">
            <Skeleton className="h-64 rounded-xl" />
            <Skeleton className="h-44 rounded-xl" />
          </div>
        </div>
      </div>
    );
  }

  const statusTone =
    articleStatus === 'published'
      ? 'emerald'
      : articleStatus === 'pending_review'
        ? 'sky'
        : articleStatus === 'scheduled'
          ? 'indigo'
          : 'amber';
  const statusLabel =
    articleStatus === 'published'
      ? '已发布'
      : articleStatus === 'pending_review'
        ? '待审核'
        : articleStatus === 'scheduled'
          ? '定时发布'
          : '草稿';

  return (
    <>
      <div className="max-w-7xl mx-auto space-y-5">
        {/* Sticky Top Action Bar */}
        <div className="sticky top-0 z-20 -mx-1 px-4 py-3 rounded-xl bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border border-slate-200/85 dark:border-slate-800 shadow-sm flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => navigate('/admin/posts')}
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200/85 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors shrink-0"
              title="返回文章列表"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-50 truncate">
                  {isEdit ? '编辑文章' : '新建文章'}
                </h1>
                <AdminBadge tone={statusTone} dot size="xs">
                  {statusLabel}
                </AdminBadge>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                正文字数 {charCount.toLocaleString()} 字
                {isEdit && id ? ` · 文章 #${id}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/admin/posts')}
              className="h-8 px-3 rounded-lg border border-slate-200/85 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => void handleSave(false)}
              disabled={saving}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg border border-slate-200/85 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? '保存中…' : '保存草稿'}
            </button>
            <button
              type="button"
              onClick={() => void handleSave(true)}
              disabled={saving}
              className="inline-flex items-center gap-1.5 h-8 px-4 rounded-lg bg-slate-900 dark:bg-sky-500 hover:bg-slate-800 dark:hover:bg-sky-600 text-white text-xs font-medium disabled:opacity-50 transition-colors"
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              {saving ? '发布中…' : '保存并发布'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Main Editor Area */}
          <div className="lg:col-span-9 space-y-5">
            {/* Title */}
            <AdminCard padding="md">
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="输入文章标题…"
                className="w-full text-xl sm:text-2xl font-semibold tracking-tight bg-transparent border-none text-slate-900 dark:text-slate-50 placeholder-slate-400 dark:placeholder-slate-600 focus:outline-none focus:ring-0"
              />
            </AdminCard>

            {/* Markdown Editor */}
            <AdminCard padding="none" className="overflow-hidden">
              <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
                <div className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
                  <FileText className="w-3.5 h-3.5 text-sky-500" />
                  <span>Markdown 编辑器（支持 GFM 表格与 KaTeX 公式）</span>
                </div>
                <label className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-slate-200/85 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-300 dark:hover:border-sky-600 hover:text-sky-600 dark:hover:text-sky-400 cursor-pointer transition-colors">
                  <Upload className="w-3.5 h-3.5" />
                  导入 .md
                  <input
                    ref={mdFileRef}
                    type="file"
                    accept=".md"
                    onChange={handleMarkdownUpload}
                    className="hidden"
                    disabled={uploading}
                  />
                </label>
              </div>
              {uploading && (
                <div className="px-4 py-2 bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 text-xs flex items-center gap-2 border-b border-sky-200/60 dark:border-sky-500/20">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  正在导入文件，请稍候…
                </div>
              )}
              <div data-color-mode={theme}>
                <MDEditor
                  value={content}
                  onChange={handleContentChange}
                  height={560}
                  preview="live"
                  previewOptions={{
                    remarkPlugins: [remarkGfm, remarkMath, remarkDisableIndentedCodeBlock],
                    rehypePlugins: [rehypeKatex],
                  }}
                />
              </div>
            </AdminCard>
          </div>

          {/* Right Sidebar Panels */}
          <div className="lg:col-span-3 space-y-5">
            {/* Article Meta */}
            <AdminCard padding="md" className="space-y-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 pb-2.5 border-b border-slate-100 dark:border-slate-800">
                文章属性
              </h3>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                  Slug (URL)
                </label>
                <input
                  type="text"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder="auto-generated"
                  className="w-full h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/90 dark:border-slate-800 text-xs font-mono text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-sky-500"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                  分类
                </label>
                <input
                  type="text"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  placeholder="如：AI, Backend, System"
                  className="w-full h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/90 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-sky-500"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
                    摘要
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleGenerateSummary()}
                    disabled={generatingSummary || !content.trim()}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-600 dark:text-sky-400 hover:text-sky-700 dark:hover:text-sky-300 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                    title="根据文章内容自动生成摘要"
                  >
                    {generatingSummary ? (
                      <>
                        <Loader2 className="w-3 h-3 animate-spin" />
                        生成中…
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3 h-3" />
                        AI 生成
                      </>
                    )}
                  </button>
                </div>
                <textarea
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  placeholder="文章简短描述（最多 150 字，留空发布时自动生成）"
                  rows={3}
                  maxLength={150}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/90 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 resize-none focus:outline-none focus:border-sky-500"
                />
                <div className="text-right text-[10px] text-slate-400 tabular-nums">
                  {summary.length} / 150
                </div>
              </div>

              <label
                htmlFor="isPinned"
                className="flex items-center justify-between gap-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-3 py-2.5 cursor-pointer"
              >
                <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                  <Pin className="w-3.5 h-3.5 text-amber-500" />
                  置顶文章
                </span>
                <input
                  type="checkbox"
                  id="isPinned"
                  checked={isPinned}
                  onChange={(e) => setIsPinned(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-sky-600 focus:ring-sky-500"
                />
              </label>
            </AdminCard>

            {/* Cover Image */}
            <AdminCard padding="md" className="space-y-3.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 pb-2.5 border-b border-slate-100 dark:border-slate-800">
                封面图片
              </h3>

              {coverImage ? (
                <div className="relative group rounded-lg overflow-hidden border border-slate-200/80 dark:border-slate-800">
                  <img
                    src={getFileUrl(coverImage)}
                    alt="Cover"
                    className="w-full aspect-video object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => setCoverImage('')}
                    aria-label="移除封面"
                    className="absolute top-2 right-2 p-1.5 rounded-lg bg-slate-950/75 text-white hover:bg-rose-600 transition-colors"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <label className="block cursor-pointer">
                  <div className="border border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-6 text-center hover:border-sky-500 hover:bg-sky-50/40 dark:hover:bg-sky-500/5 transition-all group">
                    <ImageIcon className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-2 group-hover:text-sky-500 transition-colors" />
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300 group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors">
                      点击上传封面图片
                    </span>
                    <span className="block text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
                      支持缩放与比例裁剪
                    </span>
                  </div>
                  <input
                    ref={coverFileRef}
                    type="file"
                    accept="image/*"
                    onChange={handleImageSelect}
                    className="hidden"
                  />
                </label>
              )}
            </AdminCard>

            {/* Tags */}
            <AdminCard padding="md" className="space-y-3.5">
              <div className="flex items-center justify-between pb-2.5 border-b border-slate-100 dark:border-slate-800">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <TagIcon className="w-3.5 h-3.5" />
                  标签
                </h3>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {selectedTagNames.length} 已选
                </span>
              </div>

              {selectedTagNames.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pb-2.5 border-b border-slate-100 dark:border-slate-800">
                  {selectedTagNames.map((tagName) => (
                    <span
                      key={tagName}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-200/80 dark:border-sky-500/30"
                    >
                      {tagName}
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedTagNames((prev) => prev.filter((t) => t !== tagName))
                        }
                        className="hover:text-sky-900 dark:hover:text-white rounded p-0.5 transition-colors"
                        aria-label={`移除标签 ${tagName}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={newTagInput}
                  onChange={(e) => setNewTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && newTagInput.trim()) {
                      e.preventDefault();
                      addTag();
                    }
                  }}
                  placeholder="输入标签名回车添加"
                  className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/90 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-sky-500"
                />
                <button
                  type="button"
                  onClick={addTag}
                  className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-medium transition-colors shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  添加
                </button>
              </div>

              {existingTags.length > 0 && (
                <div>
                  <p className="text-[11px] text-slate-400 dark:text-slate-500 mb-2">
                    快捷选择：
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {existingTags
                      .filter((t) => !selectedTagNames.includes(t.name))
                      .slice(0, 18)
                      .map((tag) => (
                        <button
                          key={tag.id}
                          type="button"
                          onClick={() =>
                            setSelectedTagNames((prev) => [...prev, tag.name])
                          }
                          className="px-2 py-1 rounded-md text-[11px] font-medium bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700 hover:border-sky-300 dark:hover:border-sky-600 hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
                        >
                          + {tag.name}
                        </button>
                      ))}
                  </div>
                </div>
              )}
            </AdminCard>
          </div>
        </div>
      </div>

      {cropperImageSrc && (
        <CoverCropper
          imageSrc={cropperImageSrc}
          onCropComplete={handleCropComplete}
          onCancel={() => setCropperImageSrc('')}
        />
      )}

      {confirmDialog}
    </>
  );
};

export default ArticleEditor;
