/**
 * ForumNewThread — 极客发帖工作台 2.0
 * 支持：
 * - 读取 URL 参数 (?ref_type=article|hotspot&ref_id=...&ref_title=...) 自动绑定「针对《xxx》发起专题讨论」卡片
 * - 帖型选择（架构思辨 / 论文复现 / 性能调优 / 开源Show）
 * - Markdown 分屏实时预览编辑器（编辑 / 分屏实时预览 / 纯预览 + 工具栏 + 截图粘贴上传）
 * - 一键开启「📊 附加技术路线投票」（2~5 个技术路线选项 + 快捷示例填充）
 */
import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  Bold,
  BookOpen,
  Check,
  Code,
  Code2,
  Columns2,
  Eye,
  ImagePlus,
  Italic,
  Link2,
  List,
  Loader2,
  LogIn,
  PencilLine,
  Plus,
  Quote,
  Send,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import api, { getFileUrl } from '../api/config';
import { ForumCategory, ForumThreadDetail, getForumCategories } from '../api/forum';
import { uploadImage } from '../api/upload';
import Avatar from '../components/Avatar';
import { useToast } from '../components/Toast';
import { useAuth } from '../contexts/AuthContext';
import { errorText } from '../utils/errors';
import { invalidateCache } from '../utils/swrCache';

const LazyMarkdownContent = React.lazy(() => import('../components/MarkdownContent'));

const INPUT_CLS =
  'w-full rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-950/70 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 disabled:opacity-60 transition-colors motion-reduce:transition-none';

type ThreadKind = '架构思辨' | '论文复现' | '性能调优' | '开源Show';

const THREAD_KIND_OPTIONS: Array<{
  value: ThreadKind;
  desc: string;
  activeCls: string;
  dotCls: string;
}> = [
  {
    value: '架构思辨',
    desc: '技术路线对比与设计权衡',
    activeCls:
      'border-indigo-500 bg-indigo-50/80 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 ring-1 ring-indigo-500/20',
    dotCls: 'bg-indigo-500',
  },
  {
    value: '论文复现',
    desc: '实验复现记录与消融验证',
    activeCls:
      'border-sky-500 bg-sky-50/80 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 ring-1 ring-sky-500/20',
    dotCls: 'bg-sky-500',
  },
  {
    value: '性能调优',
    desc: '吞吐、延迟与显存压测排查',
    activeCls:
      'border-amber-500 bg-amber-50/80 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 ring-1 ring-amber-500/20',
    dotCls: 'bg-amber-500',
  },
  {
    value: '开源Show',
    desc: '自研工具、Demo 与项目分享',
    activeCls:
      'border-emerald-500 bg-emerald-50/80 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500/20',
    dotCls: 'bg-emerald-500',
  },
];

type EditorViewMode = 'edit' | 'split' | 'preview';

const MAX_CONTENT_LEN = 20000;

const ForumNewThread: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user, isAuthenticated } = useAuth();
  const { showToast } = useToast();

  const [categories, setCategories] = useState<ForumCategory[]>([]);
  const [loadingCats, setLoadingCats] = useState(true);

  const initialCatParam = Number(searchParams.get('category_id') || '');
  const [categoryId, setCategoryId] = useState<number | ''>(
    Number.isFinite(initialCatParam) && initialCatParam > 0 ? initialCatParam : '',
  );

  // 原文双向溯源 URL 自动绑定 (?ref_type=article|hotspot&ref_id=142&ref_title=...)
  const rawRefType = searchParams.get('ref_type');
  const parsedRefType: 'article' | 'hotspot' | null =
    rawRefType === 'article' || rawRefType === 'hotspot' ? rawRefType : null;
  const parsedRefIdNum = Number(searchParams.get('ref_id') || '');
  const parsedRefId =
    parsedRefType && Number.isFinite(parsedRefIdNum) && parsedRefIdNum > 0 ? parsedRefIdNum : null;
  const parsedRefTitle = (searchParams.get('ref_title') || '').trim();

  const [refBound, setRefBound] = useState<boolean>(Boolean(parsedRefType && parsedRefId));
  const [refTitle, setRefTitle] = useState<string>(parsedRefTitle);

  const initialKindParam = (searchParams.get('thread_kind') || '').trim();
  const [threadKind, setThreadKind] = useState<ThreadKind | ''>(
    THREAD_KIND_OPTIONS.some((o) => o.value === initialKindParam)
      ? (initialKindParam as ThreadKind)
      : parsedRefType
        ? '架构思辨'
        : '',
  );

  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [nickname, setNickname] = useState('');
  const [email, setEmail] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // 分屏实时预览编辑器状态（桌面端默认 split，窄屏默认 edit）
  const [viewMode, setViewMode] = useState<EditorViewMode>(() =>
    typeof window !== 'undefined' && window.innerWidth >= 1024 ? 'split' : 'edit',
  );
  const [uploadingImg, setUploadingImg] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // 技术路线投票构建器
  const [pollEnabled, setPollEnabled] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState<string[]>(['', '']);

  useEffect(() => {
    let alive = true;
    setLoadingCats(true);
    getForumCategories()
      .then((res) => {
        if (!alive) return;
        setCategories(res);
        setCategoryId((prev) => {
          if (prev && res.some((c) => c.id === prev)) return prev;
          const defaultCat = res.find((c) => c.is_default) || res[0];
          return defaultCat ? defaultCat.id : '';
        });
      })
      .catch((err) => {
        if (alive) showToast(errorText(err, '获取社区版块失败'), 'error');
      })
      .finally(() => {
        if (alive) setLoadingCats(false);
      });
    return () => {
      alive = false;
    };
  }, [showToast]);

  // 当 URL 未带 ref_title 但带了 ref_type + ref_id 时，静默尝试拉取原文标题
  useEffect(() => {
    if (!parsedRefType || !parsedRefId || parsedRefTitle) return;
    let alive = true;
    const url =
      parsedRefType === 'article' ? `/articles/${parsedRefId}` : `/hotspots/${parsedRefId}`;
    api
      .get<{ title?: string }>(url)
      .then((res) => {
        if (alive && res.data?.title) setRefTitle(res.data.title);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [parsedRefType, parsedRefId, parsedRefTitle]);

  // 投票校验
  const pollValidation = useMemo(() => {
    if (!pollEnabled) return { valid: true, message: '', cleanedOptions: [] as string[] };
    const q = pollQuestion.trim();
    const cleaned = Array.from(
      new Set(pollOptions.map((o) => o.trim()).filter((o) => o.length > 0)),
    );
    if (!q) return { valid: false, message: '请填写投票议题', cleanedOptions: cleaned };
    if (cleaned.length < 2) {
      return { valid: false, message: '至少需要 2 个互不相同的有效选项', cleanedOptions: cleaned };
    }
    if (cleaned.length > 5) {
      return { valid: false, message: '最多支持 5 个选项', cleanedOptions: cleaned };
    }
    return { valid: true, message: '', cleanedOptions: cleaned };
  }, [pollEnabled, pollQuestion, pollOptions]);

  const canSubmit =
    Boolean(categoryId) &&
    title.trim().length > 0 &&
    content.trim().length > 0 &&
    pollValidation.valid &&
    !submitting;

  // Markdown 编辑器工具栏辅助函数
  const applyWrap = (before: string, after = '', defaultText = '') => {
    if (submitting) return;
    if (viewMode === 'preview') setViewMode('edit');

    const el = textareaRef.current;
    if (!el) {
      setContent((prev) => `${prev}${before}${defaultText}${after}`.slice(0, MAX_CONTENT_LEN));
      return;
    }
    const start = el.selectionStart ?? content.length;
    const end = el.selectionEnd ?? content.length;
    const selected = content.slice(start, end) || defaultText;
    const inserted = `${before}${selected}${after}`;
    const next = (content.slice(0, start) + inserted + content.slice(end)).slice(0, MAX_CONTENT_LEN);
    setContent(next);

    const cursorStart = start + before.length;
    const cursorEnd = cursorStart + selected.length;
    requestAnimationFrame(() => {
      if (!textareaRef.current) return;
      textareaRef.current.focus();
      textareaRef.current.setSelectionRange(cursorStart, cursorEnd);
    });
  };

  const applyLinePrefix = (prefix: string, fallbackText: string) => {
    if (submitting) return;
    if (viewMode === 'preview') setViewMode('edit');

    const el = textareaRef.current;
    if (!el) {
      const sep = content && !content.endsWith('\n') ? '\n' : '';
      setContent((prev) => `${prev}${sep}${prefix}${fallbackText}`.slice(0, MAX_CONTENT_LEN));
      return;
    }
    const start = el.selectionStart ?? content.length;
    const end = el.selectionEnd ?? content.length;
    const selected = content.slice(start, end);
    const body = selected
      ? selected
          .split('\n')
          .map((line) => `${prefix}${line}`)
          .join('\n')
      : `${prefix}${fallbackText}`;
    const needLeadingNewline = start > 0 && content[start - 1] !== '\n';
    const inserted = `${needLeadingNewline ? '\n' : ''}${body}`;
    const next = (content.slice(0, start) + inserted + content.slice(end)).slice(0, MAX_CONTENT_LEN);
    setContent(next);

    const caret = start + inserted.length;
    requestAnimationFrame(() => {
      if (!textareaRef.current) return;
      textareaRef.current.focus();
      textareaRef.current.setSelectionRange(caret, caret);
    });
  };

  const handleImageFile = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      showToast('请选择图片文件（PNG / JPG / GIF / WebP）', 'error');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      showToast('单张图片大小不能超过 10MB', 'error');
      return;
    }
    setUploadingImg(true);
    try {
      const uploaded = await uploadImage(file);
      const url = getFileUrl(uploaded.url);
      const alt = (uploaded.filename || file.name || 'image').replace(/[\[\]]/g, '');
      applyWrap(`\n![${alt}](${url})\n`, '', '');
      showToast('图片已上传并插入', 'success');
    } catch (err: any) {
      showToast(errorText(err, '图片上传失败，请稍后重试'), 'error');
    } finally {
      setUploadingImg(false);
    }
  };

  const handlePaste: React.ClipboardEventHandler<HTMLTextAreaElement> = (e) => {
    if (!isAuthenticated || submitting || uploadingImg) return;
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          void handleImageFile(file);
          return;
        }
      }
    }
  };

  const handleApplyPollPreset = () => {
    setPollEnabled(true);
    setPollQuestion('2026 大模型后训练你更看好哪条路线？');
    setPollOptions(['GRPO', 'PPO', 'DPO', 'RLOO']);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        category_id: categoryId as number,
        title: title.trim(),
        content: content.trim(),
        thread_kind: threadKind || undefined,
        honeypot: honeypot.trim() || undefined,
      };
      if (!isAuthenticated) {
        payload.nickname = nickname.trim() || undefined;
        payload.email = email.trim() || undefined;
      }
      if (refBound && parsedRefType && parsedRefId) {
        payload.ref_type = parsedRefType;
        payload.ref_id = parsedRefId;
        if (refTitle.trim()) payload.ref_title = refTitle.trim();
      }
      if (pollEnabled) {
        payload.poll = {
          question: pollQuestion.trim(),
          options: pollValidation.cleanedOptions,
        };
      }

      const res = await api.post<ForumThreadDetail>('/forum/threads', payload);
      invalidateCache('forum:');
      showToast('技术讨论发布成功', 'success');
      navigate(`/forum/threads/${res.data.id}`);
    } catch (err: any) {
      showToast(errorText(err, '发布失败，请检查输入后重试'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const displayName = user?.display_name || user?.username || '';
  const refUrl =
    parsedRefType && parsedRefId
      ? parsedRefType === 'article'
        ? `/articles/${parsedRefId}`
        : `/hotspots/${parsedRefId}`
      : null;
  const toolbarBtnCls =
    'inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-40 disabled:pointer-events-none transition-colors motion-reduce:transition-none';

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 overflow-x-hidden">
      {/* Back breadcrumb */}
      <div className="mb-5">
        <Link
          to="/forum"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors motion-reduce:transition-none"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          返回极客技术社区
        </Link>
      </div>

      {/* Header */}
      <div className="mb-6">
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
          发起技术讨论
        </h1>
        <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
          支持 Markdown 分屏实时预览、代码块高亮与 2~5 项技术路线立场投票。
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-7 space-y-6"
      >
        {/* Auto-Bound Source Reference Banner */}
        {refBound && parsedRefType && parsedRefId && refUrl && (
          <div className="rounded-xl border border-primary-200/90 dark:border-primary-800/70 bg-gradient-to-r from-primary-50/80 via-sky-50/50 to-transparent dark:from-primary-950/50 dark:via-slate-900 dark:to-slate-900 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-primary-700 dark:text-primary-300">
                  {parsedRefType === 'article' ? (
                    <BookOpen className="h-3.5 w-3.5" />
                  ) : (
                    <Zap className="h-3.5 w-3.5 text-amber-500" />
                  )}
                  <span>
                    原文双向绑定 · {parsedRefType === 'article' ? '原创文章' : 'AI 热点'} #{parsedRefId}
                  </span>
                </div>
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 break-words">
                  针对《{refTitle || `内容 #${parsedRefId}`}》发起专题讨论
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  发布后将自动建立双向溯源胶囊，读者可从原文与社区帖子一键互跳。
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Link
                  to={refUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-primary-300/80 dark:border-primary-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-primary-700 dark:text-primary-300 hover:bg-primary-50 dark:hover:bg-primary-950/60"
                >
                  查看原文
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
                <button
                  type="button"
                  onClick={() => setRefBound(false)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="h-3.5 w-3.5" />
                  解除关联
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Hybrid Identity Section */}
        {isAuthenticated && user ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 px-4 py-3">
            <div className="flex items-center gap-3 min-w-0">
              <Avatar
                name={displayName}
                avatarUrl={user.avatar_url}
                className="w-8 h-8 text-xs"
              />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                    {displayName}
                  </span>
                  <span className="text-xs font-mono text-slate-400 dark:text-slate-500 truncate">
                    @{user.username}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  已绑定当前账号发布，收到回复或采纳将同步至站内通知。
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary-200/80 dark:border-primary-900/70 bg-primary-50/60 dark:bg-primary-950/30 px-4 py-3">
              <div className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                <Sparkles className="h-4 w-4 text-primary-500 shrink-0" />
                <span>登录后可编辑帖子、粘贴上传截图、点赞并接收站内回复通知</span>
              </div>
              <Link
                to="/login?redirect=/forum/new"
                className="inline-flex items-center gap-1.5 rounded-md bg-primary-500 hover:bg-primary-600 px-3 py-1.5 text-xs font-medium text-white transition-colors motion-reduce:transition-none shrink-0"
              >
                <LogIn className="h-3.5 w-3.5" />
                去登录
              </Link>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="guest-nickname"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                >
                  游客昵称{' '}
                  <span className="font-normal text-slate-400 dark:text-slate-500">（选填）</span>
                </label>
                <input
                  id="guest-nickname"
                  type="text"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  className={INPUT_CLS}
                  placeholder="留空自动生成游客编号"
                  maxLength={50}
                />
              </div>
              <div>
                <label
                  htmlFor="guest-email"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                >
                  联系邮箱{' '}
                  <span className="font-normal text-slate-400 dark:text-slate-500">
                    （选填，不公开）
                  </span>
                </label>
                <input
                  id="guest-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={INPUT_CLS}
                  placeholder="name@example.com"
                />
              </div>
            </div>
          </div>
        )}

        {/* Honeypot */}
        <div className="hidden" aria-hidden="true">
          <input
            tabIndex={-1}
            autoComplete="off"
            value={honeypot}
            onChange={(e) => setHoneypot(e.target.value)}
          />
        </div>

        {/* Visual Category Selector */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              选择版块 <span className="text-rose-500">*</span>
            </label>
            {loadingCats && (
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                <Loader2 className="h-3 w-3 animate-spin" />
                加载版块中
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {categories.map((cat) => {
              const selected = categoryId === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategoryId(cat.id)}
                  className={`relative rounded-xl border p-3.5 text-left transition-colors motion-reduce:transition-none ${
                    selected
                      ? 'border-primary-500 bg-primary-50/70 dark:bg-primary-950/40 ring-1 ring-primary-500/20'
                      : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        aria-hidden="true"
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{
                          backgroundColor: cat.color || (selected ? '#0ea5e9' : '#94a3b8'),
                        }}
                      />
                      <span
                        className={`text-sm font-medium truncate ${
                          selected
                            ? 'text-primary-700 dark:text-primary-300'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {cat.name}
                      </span>
                    </span>
                    {selected ? (
                      <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-primary-500 text-white shrink-0">
                        <Check className="h-2.5 w-2.5" />
                      </span>
                    ) : (
                      <span className="font-mono text-[11px] tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
                        {cat.thread_count ?? 0}
                      </span>
                    )}
                  </div>
                  {cat.description && (
                    <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400 line-clamp-2">
                      {cat.description}
                    </p>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Thread Kind Selector */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              帖型标签{' '}
              <span className="font-normal text-slate-400 dark:text-slate-500">（选填，便于社区精准检索）</span>
            </label>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
            {THREAD_KIND_OPTIONS.map((opt) => {
              const active = threadKind === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setThreadKind((prev) => (prev === opt.value ? '' : opt.value))}
                  className={`rounded-xl border px-3 py-2.5 text-left transition-colors motion-reduce:transition-none ${
                    active
                      ? opt.activeCls
                      : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/30 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <span aria-hidden="true" className={`h-2 w-2 rounded-full ${opt.dotCls}`} />
                    <span>{opt.value}</span>
                  </div>
                  <p className="mt-1 text-[11px] opacity-75 line-clamp-1">{opt.desc}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Title */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label
              htmlFor="thread-title"
              className="text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              讨论标题 <span className="text-rose-500">*</span>
            </label>
            <span className="font-mono text-[11px] tabular-nums text-slate-400 dark:text-slate-500">
              {title.length} / 200
            </span>
          </div>
          <input
            id="thread-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className={INPUT_CLS}
            placeholder={
              refBound && refTitle
                ? `围绕《${refTitle}》提出你的核心观点、复现结果或架构疑问...`
                : '用一句话清晰概括你的技术议题、方案对比或排查问题...'
            }
            maxLength={200}
            required
          />
        </div>

        {/* Split-Screen Live Markdown Preview Editor */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label
              htmlFor="thread-content"
              className="text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              讨论正文 <span className="text-rose-500">*</span>
            </label>
            <span className="text-[11px] text-slate-400 dark:text-slate-500">
              支持分屏实时预览 · GFM 表格与代码块
            </span>
          </div>

          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden focus-within:border-primary-500/80 focus-within:ring-2 focus-within:ring-primary-500/15 transition-colors motion-reduce:transition-none">
            {/* Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60">
              <div
                role="tablist"
                aria-label="编辑器视图模式"
                className="inline-flex items-center rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'edit'}
                  onClick={() => setViewMode('edit')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    viewMode === 'edit'
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <PencilLine className="h-3.5 w-3.5" />
                  编辑
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'split'}
                  onClick={() => setViewMode('split')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    viewMode === 'split'
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Columns2 className="h-3.5 w-3.5" />
                  分屏预览
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'preview'}
                  onClick={() => setViewMode('preview')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    viewMode === 'preview'
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Eye className="h-3.5 w-3.5" />
                  预览
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-0.5">
                <button
                  type="button"
                  title="加粗"
                  aria-label="加粗"
                  disabled={submitting || viewMode === 'preview'}
                  onClick={() => applyWrap('**', '**', '加粗文本')}
                  className={toolbarBtnCls}
                >
                  <Bold className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="斜体"
                  aria-label="斜体"
                  disabled={submitting || viewMode === 'preview'}
                  onClick={() => applyWrap('*', '*', '斜体文本')}
                  className={toolbarBtnCls}
                >
                  <Italic className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="行内代码"
                  aria-label="行内代码"
                  disabled={submitting || viewMode === 'preview'}
                  onClick={() => applyWrap('`', '`', 'code')}
                  className={toolbarBtnCls}
                >
                  <Code className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="代码块"
                  aria-label="代码块"
                  disabled={submitting || viewMode === 'preview'}
                  onClick={() => applyWrap('\n```python\n', '\n```\n', '# 最小复现或基准代码')}
                  className={toolbarBtnCls}
                >
                  <Code2 className="h-3.5 w-3.5" />
                </button>
                <span aria-hidden="true" className="mx-1 h-4 w-px bg-slate-200 dark:bg-slate-800" />
                <button
                  type="button"
                  title="引用"
                  aria-label="引用"
                  disabled={submitting || viewMode === 'preview'}
                  onClick={() => applyLinePrefix('> ', '引用要点')}
                  className={toolbarBtnCls}
                >
                  <Quote className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="无序列表"
                  aria-label="无序列表"
                  disabled={submitting || viewMode === 'preview'}
                  onClick={() => applyLinePrefix('- ', '要点')}
                  className={toolbarBtnCls}
                >
                  <List className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="插入链接"
                  aria-label="插入链接"
                  disabled={submitting || viewMode === 'preview'}
                  onClick={() => applyWrap('[', '](https://)', '参考链接')}
                  className={toolbarBtnCls}
                >
                  <Link2 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title={isAuthenticated ? '上传图片（亦支持粘贴截图）' : '插入图片链接'}
                  aria-label={isAuthenticated ? '上传图片' : '插入图片链接'}
                  disabled={submitting || uploadingImg || viewMode === 'preview'}
                  onClick={() => {
                    if (!isAuthenticated) {
                      showToast('登录后可直接上传图片；游客可使用 ![描述](图片链接) 插入', 'info');
                      applyWrap('![图片描述](', ')', 'https://');
                      return;
                    }
                    fileInputRef.current?.click();
                  }}
                  className={toolbarBtnCls}
                >
                  {uploadingImg ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-primary-500" />
                  ) : (
                    <ImagePlus className="h-3.5 w-3.5" />
                  )}
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/gif,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) void handleImageFile(file);
                  }}
                />
              </div>
            </div>

            {/* Editor / Split / Preview Panes */}
            <div
              className={
                viewMode === 'split'
                  ? 'grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 dark:divide-slate-800'
                  : ''
              }
            >
              {viewMode !== 'preview' && (
                <div className="min-w-0">
                  <textarea
                    id="thread-content"
                    ref={textareaRef}
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    onPaste={handlePaste}
                    placeholder="详细描述背景、基准数据、代码片段或你的核心论点（支持 Markdown）..."
                    maxLength={MAX_CONTENT_LEN}
                    disabled={submitting}
                    className="block w-full min-h-[300px] lg:min-h-[340px] resize-y bg-white dark:bg-slate-900 px-4 py-3 text-sm leading-relaxed text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none disabled:opacity-60 font-mono"
                  />
                </div>
              )}

              {viewMode !== 'edit' && (
                <div className="min-w-0 min-h-[260px] lg:min-h-[340px] max-h-[520px] overflow-y-auto px-4 py-3.5 bg-slate-50/35 dark:bg-slate-950/35">
                  {viewMode === 'split' && (
                    <div className="mb-2 text-[10px] font-mono uppercase tracking-wider text-slate-400 dark:text-slate-500">
                      Live Preview
                    </div>
                  )}
                  {content.trim() ? (
                    <Suspense
                      fallback={
                        <div className="flex items-center gap-2 py-8 justify-center text-xs text-slate-400">
                          <Loader2 className="h-4 w-4 animate-spin text-primary-500" />
                          正在渲染实时预览...
                        </div>
                      }
                    >
                      <article className="prose prose-slate dark:prose-invert max-w-none text-sm">
                        <LazyMarkdownContent allowHtml={false} className="!max-w-none">
                          {content}
                        </LazyMarkdownContent>
                      </article>
                    </Suspense>
                  ) : (
                    <div className="py-12 text-center text-xs text-slate-400 dark:text-slate-500">
                      在左侧输入 Markdown，此处将实时渲染排版、表格与代码高亮
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Footer status strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-1.5 border-t border-slate-200/70 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-950/50 text-[11px] text-slate-500 dark:text-slate-400">
              <span>
                Markdown 渲染默认禁用原始 HTML
                {isAuthenticated ? ' · 支持粘贴截图上传' : ''}
              </span>
              <span className="font-mono tabular-nums">
                {content.length.toLocaleString()} / {MAX_CONTENT_LEN.toLocaleString()}
              </span>
            </div>
          </div>
        </div>

        {/* Optional Tech Stance Poll Builder */}
        <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-violet-500 shrink-0" />
              <div>
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  附加技术路线投票（Stance Poll）
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  附带 2~5 个技术路线选项，支持社区读者一键表态并实时展示占比。
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {!pollEnabled && (
                <button
                  type="button"
                  onClick={handleApplyPollPreset}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-violet-400 hover:text-violet-600 dark:hover:text-violet-300 transition-colors"
                >
                  <Sparkles className="h-3 w-3" />
                  示例模板
                </button>
              )}
              <button
                type="button"
                onClick={() => setPollEnabled((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  pollEnabled
                    ? 'border-violet-400 dark:border-violet-600 bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-violet-400'
                }`}
              >
                <BarChart3 className="h-3.5 w-3.5" />
                {pollEnabled ? '收起投票' : '📊 附加技术路线投票'}
              </button>
            </div>
          </div>

          {pollEnabled && (
            <div className="mt-4 pt-4 border-t border-slate-200/70 dark:border-slate-800 space-y-3">
              <div>
                <label
                  htmlFor="poll-question"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  投票议题 <span className="text-rose-500">*</span>
                </label>
                <input
                  id="poll-question"
                  type="text"
                  value={pollQuestion}
                  onChange={(e) => setPollQuestion(e.target.value)}
                  className={INPUT_CLS}
                  placeholder="例如：2026 大模型后训练你更看好哪条路线？"
                  maxLength={200}
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    路线选项（2~5 项）
                  </label>
                  <button
                    type="button"
                    onClick={handleApplyPollPreset}
                    className="text-[11px] text-violet-600 dark:text-violet-400 hover:underline"
                  >
                    填入 GRPO / PPO / DPO / RLOO 示例
                  </button>
                </div>

                {pollOptions.map((opt, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <span className="w-6 text-center font-mono text-xs text-slate-400 shrink-0">
                      {idx + 1}.
                    </span>
                    <input
                      type="text"
                      value={opt}
                      onChange={(e) => {
                        const val = e.target.value;
                        setPollOptions((prev) => prev.map((item, i) => (i === idx ? val : item)));
                      }}
                      className={INPUT_CLS}
                      placeholder={`路线选项 ${idx + 1}（如 GRPO / PPO / DPO）`}
                      maxLength={80}
                    />
                    {pollOptions.length > 2 && (
                      <button
                        type="button"
                        aria-label={`移除选项 ${idx + 1}`}
                        onClick={() =>
                          setPollOptions((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-slate-400 hover:border-rose-300 hover:text-rose-500 shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  {pollOptions.length < 5 ? (
                    <button
                      type="button"
                      onClick={() => setPollOptions((prev) => [...prev, ''])}
                      className="inline-flex items-center gap-1 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-violet-400 hover:text-violet-600 dark:hover:text-violet-300"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      添加选项（{pollOptions.length}/5）
                    </button>
                  ) : (
                    <span className="text-[11px] text-slate-400">已达上限 5 个选项</span>
                  )}

                  {!pollValidation.valid && (
                    <span className="text-xs text-rose-500">{pollValidation.message}</span>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Submit bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
          <span className="text-xs text-slate-400 dark:text-slate-500">
            发布即表示认同社区理性思辨与友善交流规范
          </span>
          <div className="flex items-center gap-2.5">
            <Link
              to="/forum"
              className="inline-flex items-center justify-center rounded-lg border border-slate-200/90 dark:border-slate-800 px-4 py-2 text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors motion-reduce:transition-none"
            >
              取消
            </Link>
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-primary-500 hover:bg-primary-600 active:bg-primary-700 px-5 py-2 text-sm font-medium text-white shadow-sm disabled:opacity-50 disabled:cursor-not-allowed transition-colors motion-reduce:transition-none"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              {submitting ? '发布中...' : '发布讨论'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};

export default ForumNewThread;
