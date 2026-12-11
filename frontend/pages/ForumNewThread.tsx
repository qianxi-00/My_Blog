/**
 * ForumNewThread — 发起技术讨论页
 * 支持登录态身份自动绑定 & 游客混合发帖体验、可视化版块选择卡与 ForumMarkdownEditor
 */
import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Check,
  Loader2,
  LogIn,
  Send,
  Sparkles,
} from 'lucide-react';
import Avatar from '../components/Avatar';
import ForumMarkdownEditor from '../components/ForumMarkdownEditor';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/Toast';
import { createForumThread, ForumCategory, getForumCategories } from '../api/forum';
import { errorText } from '../utils/errors';

const INPUT_CLS =
  'w-full rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-950/70 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 disabled:opacity-60 transition-colors motion-reduce:transition-none';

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
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [nickname, setNickname] = useState('');
  const [email, setEmail] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [submitting, setSubmitting] = useState(false);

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

  const canSubmit =
    Boolean(categoryId) && title.trim().length > 0 && content.trim().length > 0 && !submitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    setSubmitting(true);
    try {
      const thread = await createForumThread({
        category_id: categoryId as number,
        title: title.trim(),
        content: content.trim(),
        ...(!isAuthenticated
          ? {
              nickname: nickname.trim() || undefined,
              email: email.trim() || undefined,
            }
          : {}),
        honeypot: honeypot.trim() || undefined,
      });

      showToast('讨论发布成功', 'success');
      navigate(`/forum/threads/${thread.id}`);
    } catch (err: any) {
      showToast(errorText(err, '发布失败，请检查输入后重试'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const displayName = user?.display_name || user?.username || '';

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
      {/* Back breadcrumb */}
      <div className="mb-6">
        <Link
          to="/forum"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors motion-reduce:transition-none"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          返回技术社区
        </Link>
      </div>

      {/* Header */}
      <div className="mb-6">
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
          发起新讨论
        </h1>
        <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
          分享技术方案、架构疑问或实践复盘，支持完整 Markdown 与代码块高亮。
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-7 space-y-6"
      >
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
                <span>登录后可编辑帖子、点赞并接收回复站内通知</span>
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

        {/* Visual Category Selector Cards */}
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
            placeholder="用一句话清晰概括你的问题或主题..."
            maxLength={200}
            required
          />
        </div>

        {/* Body Editor */}
        <div>
          <label
            htmlFor="thread-content"
            className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
          >
            讨论正文 <span className="text-rose-500">*</span>
          </label>
          <ForumMarkdownEditor
            id="thread-content"
            value={content}
            onChange={setContent}
            allowImageUpload={isAuthenticated}
            minHeightClass="min-h-[280px]"
            placeholder="详细描述背景、复现步骤、代码片段或你的思考..."
          />
        </div>

        {/* Submit bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
          <span className="text-xs text-slate-400 dark:text-slate-500">
            发布即表示认同社区友善交流规范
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
