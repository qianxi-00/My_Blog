"""
文章 API
"""

from typing import Any, Dict, List, Optional, Tuple
from datetime import datetime
import asyncio
import hashlib
import json
import logging
import re

from fastapi import APIRouter, Depends, HTTPException, status, Query, UploadFile, File, BackgroundTasks, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import String, and_, case, cast, delete, select, func, or_
from sqlalchemy.orm import joinedload, load_only, noload, selectinload

from ...core.cache import build_public_json_response, set_private_no_store
from ...core.database import get_db
from ...core.deps import get_current_admin, get_current_admin_optional
from ...core.config import settings
from ...core.redis import (
    CacheKeys,
    cache_delete,
    cache_delete_pattern,
    cache_get_bytes,
    cache_set_bytes,
)
from ...models.user import User
from ...models.article import Article, ArticleBody, Tag, ArticleTag, ArticleLike
from ...models.hot_topic import HotTopic, HotTopicTag
from ...models.subscriber import Subscriber
from ...schemas.article import (
    ArticleAdminStatsResponse,
    ArticleBatchRequest,
    ArticleBatchResponse,
    ArticleCategoryFacet,
    ArticleCreate, ArticleUpdate, ArticlePublish,
    ArticleResponse, ArticleListResponse, TagResponse,
    ArchiveGroup, ArchiveItem, CategoryCount,
    SummaryGenerateRequest, SummaryGenerateResponse,
    ArticleSeriesItem, ArticleReviewAction,
)
from ...schemas.common import PaginatedResponse
from ...services.cache_purge import purge_article, schedule_purge
from ...services.hot_topic_service import _GENERIC_HOTSPOT_TAGS, _extract_title_features
from ...services.markdown_service import parse_markdown, extract_frontmatter, estimate_read_time
from ...services.email_service import email_service
from ...services.notification_service import create_notification
from ...services.openai_service import OpenAIService
from ...services.sag2.sync_hook import schedule_sag2_sync
from ...core.prompt import SYSTEM_PROMPT_ARTICLE_SUMMARY

logger = logging.getLogger(__name__)
router = APIRouter()

ARTICLE_PUBLIC_MAX_AGE = 30
ARTICLE_PUBLIC_S_MAXAGE = 180
ARTICLE_PUBLIC_SWR = 300
ARTICLE_LIST_CACHE_TTL = 120
ARTICLE_FEATURED_CACHE_TTL = 120
ARTICLE_RELATED_CACHE_TTL = 120

_SERIES_PREFIX_RE = re.compile(r"^\s*[【\[（(]([^】\]）)]{2,24})[】\]）)]")
_GENERIC_SERIES_PREFIXES: frozenset[str] = frozenset({
    "论文解读", "论文精读", "论文笔记", "技术笔记", "学习笔记", "读书笔记",
    "实战", "教程", "指南", "原理", "源码解析", "深度解析", "总结", "综述", "随笔",
})


def _build_public_article_response(
    request: Request,
    payload_bytes: bytes,
    etag: str,
) -> Response:
    """统一输出公开文章列表/精选/推荐响应（Cache-Control + 弱 ETag + 304）。"""
    return build_public_json_response(
        request,
        payload_bytes,
        etag,
        max_age=ARTICLE_PUBLIC_MAX_AGE,
        s_maxage=ARTICLE_PUBLIC_S_MAXAGE,
        swr=ARTICLE_PUBLIC_SWR,
    )


def _extract_series_prefix(title: Optional[str]) -> Optional[str]:
    """提取标题开头系列前缀（如【强化学习】、【论文解读】、[LLM架构]）。"""
    if not title:
        return None
    m = _SERIES_PREFIX_RE.match(title)
    if not m:
        return None
    prefix = m.group(1).strip()
    return prefix or None


def _strip_generic_series_prefix(title: Optional[str]) -> str:
    """剥离泛化格式前缀（如【论文解读】、【笔记】），防止跨字 bigram 造成无相关误匹配。"""
    raw = (title or "").strip()
    if not raw:
        return ""
    m = _SERIES_PREFIX_RE.match(raw)
    if m and m.group(1).strip() in _GENERIC_SERIES_PREFIXES:
        return raw[m.end() :].strip()
    return raw


def _truncate_excerpt(value: Optional[str], max_chars: int = 180) -> Optional[str]:
    if not value:
        return None
    cleaned = " ".join(value.split())
    if len(cleaned) <= max_chars:
        return cleaned
    return cleaned[: max_chars - 1].rstrip() + "…"


_AUTHOR_PUBLIC_COLUMNS = (
    User.id,
    User.username,
    User.display_name,
    User.avatar_url,
    User.bio,
    User.qq,
    User.wechat,
    User.github,
    User.bilibili,
    User.email,
    User.role,
)


def _article_scalar_options():
    """显式禁用 Article 全部默认 selectin 关联，供纯标量读写/维护端点使用。"""
    return (
        noload(Article.author),
        noload(Article.tags),
        noload(Article.comments),
        noload(Article.images),
        noload(Article.likes),
    )


def _article_list_options():
    """文章列表显式列投影：禁止读取 content_md / content_html / toc_html / ai_intro 及多余关联。

    author 走多对一 joinedload（与主表合并为 1 条 SQL），tags 走单次 selectinload，
    comments/images/likes 强制 noload，将单次列表请求锁定在常数级 <=3 条 SQL。
    """
    return (
        load_only(
            Article.id,
            Article.title,
            Article.slug,
            Article.summary,
            Article.cover_image,
            Article.category,
            Article.author_id,
            Article.status,
            Article.review_note,
            Article.is_pinned,
            Article.published_at,
            Article.read_time_minutes,
            Article.view_count,
            Article.like_count,
            Article.comment_count,
            Article.created_at,
        ),
        joinedload(Article.author).load_only(*_AUTHOR_PUBLIC_COLUMNS),
        selectinload(Article.tags),
        noload(Article.comments),
        noload(Article.images),
        noload(Article.likes),
    )


def _article_detail_options():
    """文章详情关联选项：author 走单次 joinedload，避免 comments/images/likes 触发无用 selectin 查询。"""
    return (
        joinedload(Article.author).load_only(*_AUTHOR_PUBLIC_COLUMNS),
        selectinload(Article.tags),
        noload(Article.comments),
        noload(Article.images),
        noload(Article.likes),
    )


async def _resolve_or_create_tags(db: AsyncSession, tag_names: List[str]) -> List[Tag]:
    """批量查询并按需创建标签，消除逐条 select(Tag) 的 N+1 循环查询。"""
    ordered_names = list(dict.fromkeys(name.strip() for name in tag_names if name and name.strip()))
    if not ordered_names:
        return []
    existing_rows = (
        await db.execute(select(Tag).where(Tag.name.in_(ordered_names)))
    ).scalars().all()
    existing_map = {t.name: t for t in existing_rows}
    new_tags: List[Tag] = []
    for name in ordered_names:
        if name not in existing_map:
            tag = Tag(name=name)
            db.add(tag)
            existing_map[name] = tag
            new_tags.append(tag)
    if new_tags:
        await db.flush()
    return [existing_map[name] for name in ordered_names]


def _parse_toc_json(raw: Any) -> List[Dict[str, Any]]:
    if not raw:
        return []
    if isinstance(raw, list):
        return raw
    if isinstance(raw, str):
        try:
            parsed = json.loads(raw)
            return parsed if isinstance(parsed, list) else []
        except Exception:
            return []
    return []


async def _get_article_body(db: AsyncSession, article_id: int) -> Optional[ArticleBody]:
    result = await db.execute(select(ArticleBody).where(ArticleBody.article_id == article_id))
    return result.scalar_one_or_none()


async def _get_adjacent_articles(
    db: AsyncSession,
    article: Article,
) -> Tuple[Optional[Dict[str, Any]], Optional[Dict[str, Any]]]:
    """基于复合索引快速点查上一篇（更新）/ 下一篇（更旧）已发布文章。"""
    ref_dt = article.published_at or article.created_at
    if ref_dt is None:
        return None, None

    prev_stmt = (
        select(Article.id, Article.title, Article.slug)
        .where(Article.status == "published")
        .where(Article.published_at.isnot(None))
        .where(
            or_(
                Article.published_at > ref_dt,
                and_(Article.published_at == ref_dt, Article.id > article.id),
            )
        )
        .order_by(Article.published_at.asc(), Article.created_at.asc(), Article.id.asc())
        .limit(1)
    )
    next_stmt = (
        select(Article.id, Article.title, Article.slug)
        .where(Article.status == "published")
        .where(Article.published_at.isnot(None))
        .where(
            or_(
                Article.published_at < ref_dt,
                and_(Article.published_at == ref_dt, Article.id < article.id),
            )
        )
        .order_by(Article.published_at.desc(), Article.created_at.desc(), Article.id.desc())
        .limit(1)
    )
    prev_row = (await db.execute(prev_stmt)).first()
    next_row = (await db.execute(next_stmt)).first()
    prev_item = {"id": prev_row.id, "title": prev_row.title, "slug": prev_row.slug} if prev_row else None
    next_item = {"id": next_row.id, "title": next_row.title, "slug": next_row.slug} if next_row else None
    return prev_item, next_item


async def _invalidate_article_caches(article_id: int = None, slug: Optional[str] = None):
    """清除文章相关缓存"""
    await cache_delete_pattern("articles:list:*")
    await cache_delete_pattern("articles:featured:*")
    await cache_delete_pattern("articles:popular:*")
    await cache_delete_pattern("articles:related:*")
    await cache_delete_pattern("articles:series:*")
    await cache_delete_pattern("articles:slug:*")
    await cache_delete(CacheKeys.ARTICLES_TAGS)
    await cache_delete(CacheKeys.ARTICLES_CATEGORIES)
    await cache_delete(CacheKeys.ARTICLES_ARCHIVES)
    await cache_delete(CacheKeys.STATS_HOME_BOOTSTRAP)
    await cache_delete(CacheKeys.STATS_PUBLIC_OVERVIEW)
    if article_id:
        await cache_delete(CacheKeys.article_detail(article_id))
        await cache_delete(f"{CacheKeys.article_detail(article_id)}:md")
    if slug:
        await cache_delete(CacheKeys.article_slug(slug))
        await cache_delete(f"{CacheKeys.article_slug(slug)}:md")


async def _best_effort_materialize_article(db: AsyncSession, article_id: Optional[int] = None) -> None:
    try:
        from ...services import prerender_service
        if article_id is not None:
            await prerender_service.materialize_article(db, article_id)
        else:
            await prerender_service.materialize_global_snapshots(db)
    except ImportError:
        pass
    except Exception as exc:
        logger.warning("materialize_article(%s) 失败: %s", article_id, exc)
    if article_id is not None:
        schedule_sag2_sync("article", int(article_id))


def get_user_identifier(request: Request) -> str:
    """获取用户唯一标识（IP + User-Agent 的 hash）"""
    ip = request.client.host if request.client else "unknown"
    ua = request.headers.get("user-agent", "")
    raw = f"{ip}:{ua}"
    return hashlib.md5(raw.encode()).hexdigest()[:32]


@router.get("", response_model=PaginatedResponse[ArticleListResponse])
async def get_articles(
    request: Request,
    response: Response,
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=100),
    category: Optional[str] = None,
    tag: Optional[str] = None,
    status_filter: Optional[str] = Query(None, alias="status"),
    search: Optional[str] = None,
    sort_by: Optional[str] = Query(None, description="排序方式: time(默认按时间), views(按浏览量), likes(按点赞量)"),
    sort_order: Optional[str] = Query(None, description="排序方向: desc(降序,默认), asc(升序)"),
    db: AsyncSession = Depends(get_db),
    admin: Optional[User] = Depends(get_current_admin_optional)
):
    """
    获取文章列表（分页）
    公开已发布列表走 LocalVersionedBytesCache + 弱 ETag 304；管理员或私有状态严格 private, no-store 隔离
    """
    norm_status = (status_filter or "").strip().lower() or None
    norm_category = (category or "").strip() or None
    norm_tag = (tag or "").strip() or None
    norm_search = (search or "").strip() or None
    norm_sort_by = (sort_by or "").strip().lower() or None
    norm_sort_order = (sort_order or "").strip().lower() or None

    is_private_query = admin is not None or (norm_status is not None and norm_status != "published")
    cache_key: Optional[str] = None
    if is_private_query:
        set_private_no_store(response)
    else:
        cache_key = CacheKeys.articles_list(
            page=page,
            page_size=page_size,
            category=norm_category,
            tag=norm_tag,
            search=norm_search,
            sort_by=norm_sort_by,
            sort_order=norm_sort_order,
        )
        hit = await cache_get_bytes(cache_key)
        if hit is not None:
            return _build_public_article_response(request, hit[0], hit[1])

    # 先按轻量条件统计总数与排序分页，严禁把大正文包进 count 子查询
    base_id_query = select(Article.id)
    query = select(Article).options(*_article_list_options())

    # 权限过滤：非管理员只能看已发布的文章
    if admin is None:
        base_id_query = base_id_query.where(Article.status == "published")
        query = query.where(Article.status == "published")
    elif norm_status:
        base_id_query = base_id_query.where(Article.status == norm_status)
        query = query.where(Article.status == norm_status)

    # 分类过滤
    if norm_category:
        base_id_query = base_id_query.where(Article.category == norm_category)
        query = query.where(Article.category == norm_category)

    # 标签过滤
    if norm_tag:
        base_id_query = base_id_query.join(ArticleTag).join(Tag).where(Tag.name == norm_tag)
        query = query.join(ArticleTag).join(Tag).where(Tag.name == norm_tag)

    # 搜索
    if norm_search:
        search_cond = or_(
            Article.title.ilike(f"%{norm_search}%"),
            Article.summary.ilike(f"%{norm_search}%")
        )
        base_id_query = base_id_query.where(search_cond)
        query = query.where(search_cond)

    # 排序
    is_asc = norm_sort_order == "asc"
    if norm_sort_by == "views":
        query = query.order_by(Article.view_count.asc() if is_asc else Article.view_count.desc())
    elif norm_sort_by == "likes":
        query = query.order_by(Article.like_count.asc() if is_asc else Article.like_count.desc())
    else:
        if is_asc:
            query = query.order_by(Article.published_at.asc(), Article.created_at.asc())
        else:
            query = query.order_by(Article.published_at.desc(), Article.created_at.desc())

    # 统计总数
    if norm_tag:
        total = await db.scalar(select(func.count()).select_from(base_id_query.subquery())) or 0
    else:
        total = await db.scalar(base_id_query.with_only_columns(func.count(Article.id))) or 0

    # 分页（total==0 时跳过列表与标签查询）
    if int(total) == 0:
        articles = []
    else:
        offset = (page - 1) * page_size
        query = query.offset(offset).limit(page_size)
        result = await db.execute(query)
        articles = result.scalars().all()

    resp = PaginatedResponse(
        data=[ArticleListResponse.model_validate(a) for a in articles],
        total=int(total),
        page=page,
        page_size=page_size,
        total_pages=(int(total) + page_size - 1) // page_size
    )
    if cache_key:
        raw_bytes, etag = await cache_set_bytes(
            cache_key,
            resp.model_dump(mode="json"),
            ttl=ARTICLE_LIST_CACHE_TTL,
        )
        return _build_public_article_response(request, raw_bytes, etag)
    return resp


@router.get("/featured", response_model=List[ArticleListResponse])
async def get_featured_articles(
    request: Request,
    response: Response,
    limit: int = Query(6, ge=1, le=20),
    db: AsyncSession = Depends(get_db),
    admin: Optional[User] = Depends(get_current_admin_optional),
):
    """
    获取精选原创文章（置顶优先 + 浏览/点赞综合排序，跳过冗余 COUNT(*)）
    公开请求走 LocalVersionedBytesCache + 弱 ETag 304；管理员走 private, no-store 隔离
    """
    cache_key: Optional[str] = None
    if admin is not None:
        set_private_no_store(response)
    else:
        cache_key = f"articles:featured:{limit}"
        hit = await cache_get_bytes(cache_key)
        if hit is not None:
            return _build_public_article_response(request, hit[0], hit[1])

    result = await db.execute(
        select(Article)
        .options(*_article_list_options())
        .where(Article.status == "published")
        .order_by(
            Article.is_pinned.desc(),
            Article.view_count.desc(),
            Article.like_count.desc(),
            Article.published_at.desc(),
            Article.id.desc(),
        )
        .limit(limit)
    )
    articles = result.scalars().all()
    items = [ArticleListResponse.model_validate(a) for a in articles]

    if cache_key:
        raw_bytes, etag = await cache_set_bytes(
            cache_key,
            [item.model_dump(mode="json") for item in items],
            ttl=ARTICLE_FEATURED_CACHE_TTL,
        )
        return _build_public_article_response(request, raw_bytes, etag)
    return items


@router.get("/popular", response_model=List[ArticleListResponse])
async def get_popular_articles(
    request: Request,
    response: Response,
    limit: int = Query(6, ge=1, le=20),
    db: AsyncSession = Depends(get_db),
    admin: Optional[User] = Depends(get_current_admin_optional),
):
    """
    获取热门原创文章（按浏览量与点赞量排序，跳过冗余 COUNT(*)）
    公开请求走 LocalVersionedBytesCache + 弱 ETag 304；管理员走 private, no-store 隔离
    """
    cache_key: Optional[str] = None
    if admin is not None:
        set_private_no_store(response)
    else:
        cache_key = f"articles:popular:{limit}"
        hit = await cache_get_bytes(cache_key)
        if hit is not None:
            return _build_public_article_response(request, hit[0], hit[1])

    result = await db.execute(
        select(Article)
        .options(*_article_list_options())
        .where(Article.status == "published")
        .order_by(
            Article.view_count.desc(),
            Article.like_count.desc(),
            Article.published_at.desc(),
            Article.id.desc(),
        )
        .limit(limit)
    )
    articles = result.scalars().all()
    items = [ArticleListResponse.model_validate(a) for a in articles]

    if cache_key:
        raw_bytes, etag = await cache_set_bytes(
            cache_key,
            [item.model_dump(mode="json") for item in items],
            ttl=ARTICLE_FEATURED_CACHE_TTL,
        )
        return _build_public_article_response(request, raw_bytes, etag)
    return items


@router.get("/tags", response_model=List[TagResponse])
async def get_tags(
    request: Request,
    db: AsyncSession = Depends(get_db)
):
    """
    获取所有标签（仅返回至少有一篇已发布文章的标签）
    """
    hit = await cache_get_bytes(CacheKeys.ARTICLES_TAGS)
    if hit is not None:
        return build_public_json_response(request, hit[0], hit[1])

    from sqlalchemy import column, table
    article_tags = table("article_tags", column("article_id"), column("tag_id"))

    subquery = (
        select(article_tags.c.tag_id)
        .join(Article, Article.id == article_tags.c.article_id)
        .where(Article.status == "published")
        .distinct()
    )

    result = await db.execute(
        select(Tag).where(Tag.id.in_(subquery)).order_by(Tag.name)
    )
    tags = result.scalars().all()
    resp = [TagResponse.model_validate(t).model_dump(mode="json") for t in tags]
    raw_bytes, etag = await cache_set_bytes(CacheKeys.ARTICLES_TAGS, resp, ttl=300)
    return build_public_json_response(request, raw_bytes, etag)


@router.get("/categories", response_model=List[CategoryCount])
async def get_categories(
    request: Request,
    db: AsyncSession = Depends(get_db)
):
    """
    获取所有分类及文章数
    """
    hit = await cache_get_bytes(CacheKeys.ARTICLES_CATEGORIES)
    if hit is not None:
        return build_public_json_response(request, hit[0], hit[1])

    result = await db.execute(
        select(Article.category, func.count(Article.id))
        .where(Article.status == "published")
        .where(Article.category.isnot(None))
        .group_by(Article.category)
    )
    categories = result.all()
    resp = [CategoryCount(category=c[0], count=int(c[1])).model_dump(mode="json") for c in categories]
    raw_bytes, etag = await cache_set_bytes(CacheKeys.ARTICLES_CATEGORIES, resp, ttl=300)
    return build_public_json_response(request, raw_bytes, etag)


@router.get("/archives", response_model=List[ArchiveGroup])
async def get_archives(
    request: Request,
    db: AsyncSession = Depends(get_db)
):
    """
    获取归档数据（按年月分组）
    """
    hit = await cache_get_bytes(CacheKeys.ARTICLES_ARCHIVES)
    if hit is not None:
        return build_public_json_response(request, hit[0], hit[1])

    # 显式列投影：只取 5 个归档字段，绝不读 5MB content_md/content_html/toc_html 及关联表
    result = await db.execute(
        select(Article.id, Article.title, Article.slug, Article.published_at, Article.category)
        .where(Article.status == "published")
        .order_by(Article.published_at.desc(), Article.created_at.desc())
    )
    rows = result.all()

    archives_dict: Dict[Tuple[int, int], List[ArchiveItem]] = {}
    for row in rows:
        if row.published_at:
            key = (row.published_at.year, row.published_at.month)
            archives_dict.setdefault(key, []).append(ArchiveItem(
                id=row.id,
                title=row.title,
                slug=row.slug,
                published_at=row.published_at,
                category=row.category
            ))

    resp = [
        ArchiveGroup(year=key[0], month=key[1], articles=items).model_dump(mode="json")
        for key, items in sorted(archives_dict.items(), reverse=True)
    ]
    raw_bytes, etag = await cache_set_bytes(CacheKeys.ARTICLES_ARCHIVES, resp, ttl=600)
    return build_public_json_response(request, raw_bytes, etag)


@router.get("/series/{category}", response_model=List[ArticleSeriesItem])
async def get_series_articles(
    category: str,
    request: Request,
    db: AsyncSession = Depends(get_db)
):
    """
    获取指定分类下的系列文章列表
    """
    cache_key = f"articles:series:{category}"
    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return build_public_json_response(request, hit[0], hit[1])

    result = await db.execute(
        select(Article.id, Article.title, Article.slug, Article.published_at, Article.category)
        .where(Article.status == "published")
        .where(Article.category == category)
        .order_by(Article.published_at.asc())
    )
    articles = result.all()

    resp = [
        ArticleSeriesItem(
            id=a.id,
            title=a.title,
            slug=a.slug,
            published_at=a.published_at,
            category=a.category
        ).model_dump(mode="json")
        for a in articles
    ]

    raw_bytes, etag = await cache_set_bytes(cache_key, resp, ttl=600)
    return build_public_json_response(request, raw_bytes, etag)


@router.get("/review/pending", response_model=PaginatedResponse[ArticleListResponse])
async def get_pending_review_articles(
    response: Response,
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin)
):
    """
    待审核用户投稿列表（2026-09-24 用户系统改造）
    注意：本路由必须注册在 /{article_id} 之前，否则 "review" 会被当成文章 ID
    """
    set_private_no_store(response)
    total = (await db.execute(
        select(func.count(Article.id)).where(Article.status == "pending_review")
    )).scalar() or 0

    if int(total) == 0:
        articles = []
    else:
        query = (
            select(Article)
            .options(*_article_list_options())
            .where(Article.status == "pending_review")
            .order_by(Article.updated_at.asc(), Article.id.asc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
        articles = (await db.execute(query)).scalars().all()

    return PaginatedResponse(
        data=[ArticleListResponse.model_validate(a) for a in articles],
        total=int(total),
        page=page,
        page_size=page_size,
        total_pages=(int(total) + page_size - 1) // page_size
    )


@router.get("/admin/stats", response_model=ArticleAdminStatsResponse)
async def get_articles_admin_stats(
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """管理员文章全库统计（无缓存）"""
    set_private_no_store(response)

    status_str = cast(Article.status, String)
    agg = (
        await db.execute(
            select(
                func.count(Article.id),
                func.sum(case((status_str == "published", 1), else_=0)),
                func.sum(case((status_str == "draft", 1), else_=0)),
                func.sum(case((status_str == "pending_review", 1), else_=0)),
                func.sum(case((status_str == "archived", 1), else_=0)),
                func.sum(case((status_str == "rejected", 1), else_=0)),
                func.sum(case((status_str == "scheduled", 1), else_=0)),
                func.coalesce(func.sum(Article.view_count), 0),
                func.coalesce(func.sum(Article.like_count), 0),
            )
        )
    ).one()

    cat_rows = (
        await db.execute(
            select(Article.category, func.count(Article.id))
            .where(Article.category.is_not(None), Article.category != "")
            .group_by(Article.category)
            .order_by(func.count(Article.id).desc(), Article.category.asc())
        )
    ).all()

    return ArticleAdminStatsResponse(
        total=int(agg[0] or 0),
        published=int(agg[1] or 0),
        draft=int(agg[2] or 0),
        pending=int(agg[3] or 0),
        archived=int(agg[4] or 0),
        rejected=int(agg[5] or 0),
        scheduled=int(agg[6] or 0),
        total_views=int(agg[7] or 0),
        total_likes=int(agg[8] or 0),
        categories=[
            ArticleCategoryFacet(name=str(name), count=int(cnt or 0))
            for name, cnt in cat_rows
            if name
        ],
    )


@router.post("/admin/batch", response_model=ArticleBatchResponse)
async def batch_articles_action(
    payload: ArticleBatchRequest,
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """管理员批量治理文章（发布 / 转草稿 / 下架归档 / 删除）"""
    set_private_no_store(response)

    unique_ids = list(dict.fromkeys(int(i) for i in payload.ids if int(i) > 0))
    if not unique_ids:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="ids 不能为空")

    stmt = select(Article).where(Article.id.in_(unique_ids))
    if payload.action == "delete":
        # 删除需保留 comments/likes/tags 的 ORM 级联删除，仅跳过无关的 author/images
        stmt = stmt.options(noload(Article.author), noload(Article.images))
    elif payload.action == "publish":
        stmt = stmt.options(*_article_scalar_options())
    else:
        stmt = stmt.options(
            load_only(Article.id, Article.slug, Article.status, Article.is_pinned),
            *_article_scalar_options(),
        )
    rows = (await db.execute(stmt)).scalars().all()
    by_id = {int(a.id): a for a in rows}
    affected_ids = [i for i in unique_ids if i in by_id]
    not_found_ids = [i for i in unique_ids if i not in by_id]
    slug_map = {int(a.id): a.slug for a in rows}

    if affected_ids:
        now = datetime.now()
        if payload.action == "publish":
            for aid in affected_ids:
                art = by_id[aid]
                if not art.content_html and art.content_md:
                    content_html, toc_html = parse_markdown(art.content_md)
                    art.content_html = content_html
                    art.toc_html = toc_html
                    art.read_time_minutes = estimate_read_time(art.content_md)
                art.status = "published"
                art.review_note = None
                if art.published_at is None:
                    art.published_at = now
        elif payload.action == "draft":
            for aid in affected_ids:
                by_id[aid].status = "draft"
        elif payload.action == "archive":
            # 生产库 articles.status 有 SQLite CHECK 约束仅允许
            # ('draft', 'pending_review', 'published', 'rejected', 'scheduled')，
            # 归档动作安全落为 draft 并取消置顶，确保零 IntegrityError。
            for aid in affected_ids:
                art = by_id[aid]
                art.status = "draft"
                art.is_pinned = False
        elif payload.action == "delete":
            await db.execute(delete(ArticleBody).where(ArticleBody.article_id.in_(affected_ids)))
            for aid in affected_ids:
                await db.delete(by_id[aid])

        await db.commit()
        db.expire_all()
        for aid in affected_ids:
            await _invalidate_article_caches(aid, slug_map.get(aid))
            schedule_purge(purge_article(aid, slug_map.get(aid)))
        if payload.action != "delete" and len(affected_ids) <= 10:
            for aid in affected_ids:
                await _best_effort_materialize_article(db, aid)
        for aid in affected_ids:
            schedule_sag2_sync("article", aid)
        await _best_effort_materialize_article(db, None)

    labels = {
        "publish": "发布",
        "draft": "转为草稿",
        "archive": "下架归档",
        "delete": "删除",
    }
    return ArticleBatchResponse(
        action=payload.action,
        affected=len(affected_ids),
        affected_ids=affected_ids,
        not_found_ids=not_found_ids,
        message=f"已批量{labels.get(payload.action, payload.action)} {len(affected_ids)} 篇文章",
    )


@router.put("/{article_id}/review", response_model=ArticleResponse)
async def review_article(
    article_id: int,
    review_data: ArticleReviewAction,
    background_tasks: BackgroundTasks,
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin)
):
    """
    审核用户投稿（通过 / 驳回）

    - approve：渲染 markdown、补 published_at、置 published，并按既有发布流程通知订阅者
    - reject：必须带 review_note，置 rejected（用户可在用户中心看到驳回理由并重新编辑）
    """
    set_private_no_store(response)
    action = (review_data.action or "").strip().lower()
    if action not in ("approve", "reject"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="action 只支持 approve / reject"
        )
    if action == "reject" and not (review_data.review_note or "").strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="驳回必须填写理由"
        )

    result = await db.execute(
        select(Article)
        .options(*_article_detail_options())
        .where(Article.id == article_id)
    )
    article = result.scalar_one_or_none()

    if not article:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="文章不存在"
        )
    if article.status != "pending_review":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="只有待审核的文章可以审核"
        )

    if action == "approve":
        content_html, toc_html = parse_markdown(article.content_md)
        article.content_html = content_html
        article.toc_html = toc_html
        article.read_time_minutes = estimate_read_time(article.content_md)
        article.status = "published"
        article.published_at = datetime.now()
        article.review_note = None

        # 与 /publish 保持一致：新文章通知订阅者
        if email_service.is_configured():
            subscribers_result = await db.execute(
                select(Subscriber).where(
                    Subscriber.is_active == True,
                    Subscriber.is_frozen == False
                )
            )
            subscribers = subscribers_result.scalars().all()
            if subscribers:
                article_url = f"{settings.SITE_URL}/#/articles/{article.id}"
                article_summary = article.summary or (
                    article.content_md[:200] + "..." if article.content_md else ""
                )
                for subscriber in subscribers:
                    background_tasks.add_task(
                        email_service.send_new_article_notification,
                        subscriber.email,
                        subscriber.unsubscribe_token,
                        article.title,
                        article_summary,
                        article_url
                    )
    else:
        article.status = "rejected"
        article.review_note = review_data.review_note.strip()

    if article.author_id:
        if action == "approve":
            await create_notification(
                db,
                user_id=article.author_id,
                type="article_review",
                title=f"你的投稿文章《{article.title}》已审核通过并发布",
                snippet=article.summary or "点击查看已发布的文章",
                link=f"/articles/{article.id}",
                actor=admin,
                target_type="article",
                target_id=article.id,
            )
        else:
            await create_notification(
                db,
                user_id=article.author_id,
                type="article_review",
                title=f"你的投稿文章《{article.title}》未通过审核",
                snippet=f"驳回理由：{article.review_note}",
                link="/user",
                actor=admin,
                target_type="article",
                target_id=article.id,
            )

    await db.commit()
    await _invalidate_article_caches(article.id, article.slug)
    await _best_effort_materialize_article(db, article.id)
    schedule_purge(purge_article(article.id, article.slug))

    result = await db.execute(
        select(Article)
        .options(*_article_detail_options())
        .where(Article.id == article.id)
    )
    article = result.scalar_one()
    body = await _get_article_body(db, article.id)
    return _article_response(article, admin, body=body)


def _article_response(
    article: Article,
    admin: Optional[User],
    body: Optional[ArticleBody] = None,
    prev_item: Optional[Dict[str, Any]] = None,
    next_item: Optional[Dict[str, Any]] = None,
    include_md: bool = False,
) -> ArticleResponse:
    """构造文章详情响应。

    公开访客不下发遗留的 content_html / toc_html（改为由预渲染表提供 rendered_html / toc）。
    当公开请求已具备非空预渲染 rendered_html 且未显式传 include_md=true 时，精简省略重复的
    原始 content_md，大幅降低详情包体积；管理员与 include_md=true 始终返回完整 Markdown。
    """
    resp = ArticleResponse.model_validate(article)
    if body is not None:
        if body.content_md:
            resp.content_md = body.content_md
        resp.rendered_html = body.rendered_html
        resp.toc = _parse_toc_json(body.toc_json)
    if not resp.read_time_minutes and resp.content_md:
        resp.read_time_minutes = estimate_read_time(resp.content_md)
    resp.prev = prev_item
    resp.next = next_item
    if admin is None:
        resp.content_html = None
        resp.toc_html = None
        if not include_md and resp.rendered_html and resp.rendered_html.strip():
            resp.content_md = ""
    return resp


@router.get("/slug/{slug}", response_model=ArticleResponse)
async def get_article_by_slug(
    slug: str,
    request: Request,
    response: Response,
    include_md: bool = Query(False, description="是否包含原始 Markdown（默认在存在预渲染 HTML 时精简省略）"),
    db: AsyncSession = Depends(get_db),
    admin: Optional[User] = Depends(get_current_admin_optional)
):
    """
    按 slug 获取文章详情（纯只读 GET，浏览量改由 POST /api/v1/stats/beacon 异步批量落盘）
    """
    cache_key: Optional[str] = None
    if admin is not None:
        set_private_no_store(response)
    else:
        base_key = CacheKeys.article_slug(slug)
        cache_key = f"{base_key}:md" if include_md else base_key
        hit = await cache_get_bytes(cache_key)
        if hit is not None:
            return build_public_json_response(request, hit[0], hit[1])

    result = await db.execute(
        select(Article)
        .options(*_article_detail_options())
        .where(Article.slug == slug)
    )
    article = result.scalar_one_or_none()

    if not article:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="文章不存在"
        )

    if admin is None and article.status != "published":
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="文章不存在"
        )

    body = await _get_article_body(db, article.id)
    prev_item, next_item = await _get_adjacent_articles(db, article)
    resp = _article_response(
        article,
        admin,
        body=body,
        prev_item=prev_item,
        next_item=next_item,
        include_md=include_md,
    )
    if cache_key:
        raw_bytes, etag = await cache_set_bytes(cache_key, resp.model_dump(mode="json"), ttl=300)
        return build_public_json_response(request, raw_bytes, etag)
    return resp


@router.get("/{article_id}/related")
async def get_related_articles(
    article_id: int,
    request: Request,
    article_limit: int = Query(4, ge=0, le=8, description="最多返回的同脉络原创文章篇数"),
    hotspot_limit: int = Query(2, ge=0, le=6, description="最多返回的高分互补前沿论文精读篇数"),
    db: AsyncSession = Depends(get_db),
):
    """
    原创长文智能跨库延伸推荐（纯标量轻量 SQL <15ms，120s 字节缓存 + 弱 ETag 304）。

    综合共同标签重合、系列前缀（如【强化学习】、【论文解读】）、分类与标题技术词匹配，
    返回 Top 4 同脉络已发布原创深文 + Top 2 高分互补已发布前沿论文精读（hot_topics），
    零正文大字段读取、严格 status=='published'。
    """
    cache_key = f"articles:related:{article_id}:{article_limit}:{hotspot_limit}"
    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return _build_public_article_response(request, hit[0], hit[1])

    # 1. 纯标量查询目标文章（绝不触碰 content_md/content_html/toc_html/ai_intro 及关联表）
    target_row = (
        await db.execute(
            select(
                Article.id,
                Article.title,
                Article.slug,
                Article.category,
                Article.status,
                Article.published_at,
            ).where(Article.id == article_id)
        )
    ).first()
    if target_row is None or target_row.status != "published":
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="文章不存在",
        )

    # 2. 纯标量索引查询目标文章标签
    cur_tag_rows = (
        await db.execute(
            select(Tag.id, Tag.name)
            .select_from(ArticleTag)
            .join(Tag, Tag.id == ArticleTag.tag_id)
            .where(ArticleTag.article_id == article_id)
        )
    ).all()

    cur_series_prefix = _extract_series_prefix(target_row.title)
    cur_series_norm = cur_series_prefix.lower() if cur_series_prefix else None
    cur_category = (target_row.category or "").strip() or None
    cur_category_norm = cur_category.lower() if cur_category else None

    source_en_tokens, source_zh_bigrams = _extract_title_features(_strip_generic_series_prefix(target_row.title))
    tag_weights: Dict[int, float] = {}
    tag_names_by_id: Dict[int, str] = {}
    cur_tag_names_lower: set[str] = set()
    for tid, tname in cur_tag_rows:
        clean_name = (tname or "").strip()
        norm_name = clean_name.lower()
        if not norm_name:
            continue
        itid = int(tid)
        tag_names_by_id[itid] = clean_name
        cur_tag_names_lower.add(norm_name)
        is_generic = norm_name in _GENERIC_HOTSPOT_TAGS
        tag_weights[itid] = 3.0 if is_generic else 18.0
        if not is_generic:
            t_en, t_zh = _extract_title_features(clean_name)
            source_en_tokens |= t_en
            source_zh_bigrams |= t_zh

    # 3. 同脉络原创深文候选（纯标量投影 + 1 次批量标签查询，零正文大字段）
    related_articles_out: List[Dict[str, Any]] = []
    if article_limit > 0:
        cand_article_rows = (
            await db.execute(
                select(
                    Article.id,
                    Article.title,
                    Article.slug,
                    Article.summary,
                    Article.category,
                    Article.published_at,
                    Article.read_time_minutes,
                    Article.view_count,
                    Article.like_count,
                    Article.is_pinned,
                )
                .where(Article.status == "published")
                .where(Article.id != article_id)
                .order_by(Article.published_at.desc(), Article.id.desc())
                .limit(200)
            )
        ).all()

        cand_tags_map: Dict[int, List[Tuple[int, str]]] = {}
        if cand_article_rows:
            cand_aids = [int(r.id) for r in cand_article_rows]
            cand_tag_rows = (
                await db.execute(
                    select(ArticleTag.article_id, Tag.id, Tag.name)
                    .select_from(ArticleTag)
                    .join(Tag, Tag.id == ArticleTag.tag_id)
                    .where(ArticleTag.article_id.in_(cand_aids))
                )
            ).all()
            for aid, tid, tname in cand_tag_rows:
                clean_name = (tname or "").strip()
                if clean_name:
                    cand_tags_map.setdefault(int(aid), []).append((int(tid), clean_name))

        scored_articles: List[Tuple[float, float, int, Dict[str, Any]]] = []
        for row in cand_article_rows:
            cid = int(row.id)
            sem = 0.0
            reasons: List[str] = []

            # 维度 1：系列前缀完全匹配（如【强化学习】、【论文解读】）
            cand_series = _extract_series_prefix(row.title)
            if cur_series_norm and cand_series and cand_series.lower() == cur_series_norm:
                sem += 24.0
                reasons.append(f"同系列·{cand_series}")

            # 维度 2：共同标签重合
            cand_tags = cand_tags_map.get(cid, [])
            specific_matched_names: List[str] = []
            generic_matched_names: List[str] = []
            for tid, tname in cand_tags:
                w = tag_weights.get(tid)
                if w is None:
                    continue
                sem += w
                if w >= 10.0:
                    specific_matched_names.append(tname)
                else:
                    generic_matched_names.append(tname)
            if len(specific_matched_names) >= 2:
                sem += 6.0
            for tname in (specific_matched_names + generic_matched_names)[:2]:
                reasons.append(f"共同标签·{tname}")

            # 维度 3：同分类
            cand_cat = (row.category or "").strip() or None
            if cur_category_norm and cand_cat and cand_cat.lower() == cur_category_norm:
                sem += 8.0
                reasons.append(f"同分类·{cand_cat}")

            # 维度 4：标题技术词与中文 bigram 语义匹配
            cand_en, cand_zh = _extract_title_features(_strip_generic_series_prefix(row.title))
            title_sem = 0.0
            if source_en_tokens and cand_en:
                en_overlap = len(source_en_tokens & cand_en)
                if en_overlap > 0:
                    title_sem += min(24.0, en_overlap * 8.0)
            if source_zh_bigrams and cand_zh:
                zh_inter = len(source_zh_bigrams & cand_zh)
                if zh_inter > 0:
                    zh_union = len(source_zh_bigrams | cand_zh)
                    jaccard = zh_inter / max(1, zh_union)
                    title_sem += min(18.0, zh_inter * 3.5) + jaccard * 10.0
            if title_sem > 0.0:
                sem += title_sem
                if title_sem >= 4.0:
                    reasons.append("核心技术词关联")

            if sem < 3.0:
                continue

            tie = (
                (0.3 if row.is_pinned else 0.0)
                + min(int(row.view_count or 0), 5000) * 0.0002
                + min(int(row.like_count or 0), 500) * 0.002
            )
            pub_ts = row.published_at.timestamp() if row.published_at else 0.0
            scored_articles.append(
                (
                    sem + tie,
                    pub_ts,
                    cid,
                    {
                        "id": cid,
                        "title": row.title,
                        "slug": row.slug,
                        "summary": _truncate_excerpt(row.summary),
                        "category": cand_cat,
                        "published_at": row.published_at.isoformat() if row.published_at else None,
                        "read_time_minutes": row.read_time_minutes,
                        "view_count": int(row.view_count or 0),
                        "like_count": int(row.like_count or 0),
                        "tags": [tname for _, tname in cand_tags],
                        "series_prefix": cand_series,
                        "match_reasons": reasons[:3],
                        "score": round(sem + tie, 2),
                    },
                )
            )

        scored_articles.sort(key=lambda item: (-item[0], -item[1], -item[2]))
        related_articles_out = [item[3] for item in scored_articles[:article_limit]]

    # 4. 跨库高分互补前沿论文精读候选（hot_topics，纯标量投影，走 ix_hot_topics_status_review_pub 覆盖索引）
    related_hotspots_out: List[Dict[str, Any]] = []
    if hotspot_limit > 0:
        ht_shared_tag_scores: Dict[int, float] = {}
        ht_shared_specific_counts: Dict[int, int] = {}
        ht_matched_tag_names: Dict[int, List[str]] = {}
        if tag_weights:
            ht_tag_rows = (
                await db.execute(
                    select(HotTopicTag.topic_id, HotTopicTag.tag_id)
                    .where(HotTopicTag.tag_id.in_(list(tag_weights.keys())))
                )
            ).all()
            for htid, tid in ht_tag_rows:
                hid = int(htid)
                itid = int(tid)
                w = tag_weights.get(itid, 0.0)
                ht_shared_tag_scores[hid] = ht_shared_tag_scores.get(hid, 0.0) + w
                if w >= 10.0:
                    ht_shared_specific_counts[hid] = ht_shared_specific_counts.get(hid, 0) + 1
                tname = tag_names_by_id.get(itid)
                if tname:
                    names = ht_matched_tag_names.setdefault(hid, [])
                    if tname not in names:
                        names.append(tname)

        top_ht_tag_ids = [
            hid
            for hid, _ in sorted(ht_shared_tag_scores.items(), key=lambda kv: (-kv[1], -kv[0]))[:60]
        ]

        hotspot_scalar_cols = (
            HotTopic.id,
            HotTopic.title,
            HotTopic.slug,
            HotTopic.summary,
            HotTopic.primary_category,
            HotTopic.topic_tag,
            HotTopic.series_key,
            HotTopic.series_title,
            HotTopic.review_score,
            HotTopic.heat_score,
            HotTopic.topic_date,
            HotTopic.published_at,
            HotTopic.article_id,
        )
        ht_candidates_by_id: Dict[int, Any] = {}

        if top_ht_tag_ids:
            tag_ht_rows = (
                await db.execute(
                    select(*hotspot_scalar_cols)
                    .where(HotTopic.status == "published")
                    .where(HotTopic.id.in_(top_ht_tag_ids))
                    .limit(60)
                )
            ).all()
            for row in tag_ht_rows:
                if row.article_id != article_id:
                    ht_candidates_by_id[int(row.id)] = row

        high_score_ht_rows = (
            await db.execute(
                select(*hotspot_scalar_cols)
                .where(HotTopic.status == "published")
                .order_by(HotTopic.review_score.desc(), HotTopic.published_at.desc())
                .limit(160)
            )
        ).all()
        for row in high_score_ht_rows:
            hid = int(row.id)
            if row.article_id != article_id and hid not in ht_candidates_by_id:
                ht_candidates_by_id[hid] = row

        scored_hotspots: List[Tuple[float, float, float, int, Dict[str, Any]]] = []
        domain_prefix_norm = (
            cur_series_norm
            if (cur_series_prefix and cur_series_prefix not in _GENERIC_SERIES_PREFIXES)
            else None
        )
        for hid, row in ht_candidates_by_id.items():
            sem = 0.0
            reasons: List[str] = []

            # 维度 1：跨库共同标签重合
            tag_score = ht_shared_tag_scores.get(hid, 0.0)
            if tag_score > 0.0:
                sem += tag_score
                if ht_shared_specific_counts.get(hid, 0) >= 2:
                    sem += 6.0
                for tname in ht_matched_tag_names.get(hid, [])[:2]:
                    reasons.append(f"共同标签·{tname}")

            # 维度 2：topic_tag / primary_category / 专栏与系列前缀对齐
            cand_topic_tag = (row.topic_tag or "").strip() or None
            cand_cat = (row.primary_category or "").strip() or None
            cand_series_title = (row.series_title or "").strip() or None

            topic_tag_norm = cand_topic_tag.lower() if cand_topic_tag else None
            if topic_tag_norm and (
                topic_tag_norm == cur_category_norm
                or topic_tag_norm == cur_series_norm
                or topic_tag_norm in cur_tag_names_lower
            ):
                sem += 12.0
                reasons.append(f"同主题·{cand_topic_tag}")
            elif cur_category_norm and cand_cat and cand_cat.lower() == cur_category_norm:
                sem += 5.0
                reasons.append(f"同领域·{cand_cat}")

            if domain_prefix_norm:
                ht_haystack = f"{row.title or ''} {cand_series_title or ''}".lower()
                if domain_prefix_norm in ht_haystack:
                    sem += 10.0
                    if f"同主题·{cand_topic_tag}" not in reasons:
                        reasons.append(f"同专题·{cur_series_prefix}")

            # 维度 3：标题与标签技术词跨库语义匹配
            ht_text = " ".join(p for p in (row.title, cand_topic_tag, cand_series_title) if p)
            cand_en, cand_zh = _extract_title_features(ht_text)
            title_sem = 0.0
            if source_en_tokens and cand_en:
                en_overlap = len(source_en_tokens & cand_en)
                if en_overlap > 0:
                    title_sem += min(24.0, en_overlap * 8.0)
            if source_zh_bigrams and cand_zh:
                zh_inter = len(source_zh_bigrams & cand_zh)
                if zh_inter > 0:
                    zh_union = len(source_zh_bigrams | cand_zh)
                    jaccard = zh_inter / max(1, zh_union)
                    title_sem += min(18.0, zh_inter * 3.5) + jaccard * 10.0
            if title_sem > 0.0:
                sem += title_sem
                if title_sem >= 4.0:
                    reasons.append("前沿技术互补")

            if sem < 3.0:
                continue

            # 高分前沿论文精读质量加权（仅作用于通过语义门槛的候选，严禁高分不相关文章越界）
            rev = float(row.review_score) if row.review_score is not None else 0.0
            heat = float(row.heat_score) if row.heat_score is not None else 0.0
            quality_boost = (
                (min(max(rev, 0.0), 100.0) / 100.0) * 6.0
                + (3.0 if rev >= 85.0 else 0.0)
                + min(max(heat, 0.0), 100.0) * 0.02
            )
            if rev >= 85.0:
                reasons = reasons[:2] + [f"高分精读·{int(round(rev))}分"]
            else:
                reasons = reasons[:3]

            total_score = sem + quality_boost
            scored_hotspots.append(
                (
                    total_score,
                    rev,
                    heat,
                    hid,
                    {
                        "id": hid,
                        "title": row.title,
                        "slug": row.slug,
                        "summary": _truncate_excerpt(row.summary),
                        "primary_category": cand_cat,
                        "topic_tag": cand_topic_tag,
                        "series_key": row.series_key,
                        "series_title": cand_series_title,
                        "review_score": int(row.review_score) if row.review_score is not None else None,
                        "heat_score": float(row.heat_score) if row.heat_score is not None else 0.0,
                        "topic_date": row.topic_date.isoformat() if row.topic_date else None,
                        "published_at": row.published_at.isoformat() if row.published_at else None,
                        "match_reasons": reasons,
                        "score": round(total_score, 2),
                    },
                )
            )

        scored_hotspots.sort(key=lambda item: (-item[0], -item[1], -item[2], -item[3]))
        related_hotspots_out = [item[4] for item in scored_hotspots[:hotspot_limit]]

    payload = {
        "article_id": int(target_row.id),
        "series_prefix": cur_series_prefix,
        "articles": related_articles_out,
        "hotspots": related_hotspots_out,
        "total_articles": len(related_articles_out),
        "total_hotspots": len(related_hotspots_out),
    }
    raw_bytes, etag = await cache_set_bytes(cache_key, payload, ttl=ARTICLE_RELATED_CACHE_TTL)
    return _build_public_article_response(request, raw_bytes, etag)


@router.get("/{article_id}", response_model=ArticleResponse)
async def get_article(
    article_id: int,
    request: Request,
    response: Response,
    include_md: bool = Query(False, description="是否包含原始 Markdown（默认在存在预渲染 HTML 时精简省略）"),
    db: AsyncSession = Depends(get_db),
    admin: Optional[User] = Depends(get_current_admin_optional)
):
    """
    获取文章详情（纯只读 GET，严禁同步写 view_count 抢占 SQLite 写锁）
    """
    cache_key: Optional[str] = None
    if admin is not None:
        set_private_no_store(response)
    else:
        base_key = CacheKeys.article_detail(article_id)
        cache_key = f"{base_key}:md" if include_md else base_key
        hit = await cache_get_bytes(cache_key)
        if hit is not None:
            return build_public_json_response(request, hit[0], hit[1])

    result = await db.execute(
        select(Article)
        .options(*_article_detail_options())
        .where(Article.id == article_id)
    )
    article = result.scalar_one_or_none()

    if not article:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="文章不存在"
        )

    # 非管理员只能查看已发布的文章
    if admin is None and article.status != "published":
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="文章不存在"
        )

    body = await _get_article_body(db, article.id)
    prev_item, next_item = await _get_adjacent_articles(db, article)
    resp = _article_response(
        article,
        admin,
        body=body,
        prev_item=prev_item,
        next_item=next_item,
        include_md=include_md,
    )
    if cache_key:
        raw_bytes, etag = await cache_set_bytes(cache_key, resp.model_dump(mode="json"), ttl=300)
        return build_public_json_response(request, raw_bytes, etag)
    return resp


@router.post("/{article_id}/like")
async def like_article(
    article_id: int,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db)
):
    """点赞文章"""
    set_private_no_store(response)
    result = await db.execute(
        select(Article)
        .options(load_only(Article.id, Article.slug, Article.status, Article.like_count), noload(Article.author), noload(Article.tags), noload(Article.comments), noload(Article.images), noload(Article.likes))
        .where(Article.id == article_id)
        .where(Article.status == "published")
    )
    article = result.scalar_one_or_none()

    if not article:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="文章不存在"
        )

    user_id = get_user_identifier(request)

    result = await db.execute(
        select(ArticleLike.id)
        .where(ArticleLike.article_id == article_id)
        .where(ArticleLike.user_identifier == user_id)
        .limit(1)
    )
    existing_like = result.scalar_one_or_none()

    if existing_like:
        await db.delete(existing_like)
        article.like_count = max(0, article.like_count - 1)
        await db.commit()
        await _invalidate_article_caches(article.id, article.slug)
        return {"message": "已取消点赞", "like_count": article.like_count, "liked": False}
    else:
        like = ArticleLike(article_id=article_id, user_identifier=user_id)
        db.add(like)
        article.like_count += 1
        await db.commit()
        await _invalidate_article_caches(article.id, article.slug)
        return {"message": "点赞成功", "like_count": article.like_count, "liked": True}


@router.get("/{article_id}/like-status")
async def get_article_like_status(
    article_id: int,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db)
):
    """获取文章点赞状态（与访客 IP/UA 相关，严禁公共缓存）"""
    set_private_no_store(response)
    user_id = get_user_identifier(request)

    result = await db.execute(
        select(ArticleLike.id)
        .where(ArticleLike.article_id == article_id)
        .where(ArticleLike.user_identifier == user_id)
        .limit(1)
    )
    existing_like = result.scalar_one_or_none()

    result = await db.execute(
        select(Article.like_count).where(Article.id == article_id)
    )
    like_count = result.scalar() or 0

    return {"liked": existing_like is not None, "like_count": like_count}


@router.post("", response_model=ArticleResponse)
async def create_article(
    article_data: ArticleCreate,
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin)
):
    """
    创建文章
    """
    set_private_no_store(response)
    # 解析 Markdown
    content_html, toc_html = parse_markdown(article_data.content_md)
    
    # 计算阅读时间（使用梯队式计算）
    read_time = estimate_read_time(article_data.content_md)
    
    # 创建文章
    article = Article(
        title=article_data.title,
        summary=article_data.summary,
        content_md=article_data.content_md,
        content_html=content_html,
        toc_html=toc_html,
        cover_image=article_data.cover_image,
        category=article_data.category,
        author_id=admin.id,
        status=article_data.status,
        is_pinned=article_data.is_pinned,
        scheduled_at=article_data.scheduled_at,
        read_time_minutes=read_time
    )
    
    # 如果直接发布
    if article_data.status == "published":
        article.published_at = datetime.now()
    
    db.add(article)
    await db.flush()  # 获取 article.id
    
    # 处理标签
    # NOTE: 必须先预加载 tags 关系，否则在异步环境中访问 article.tags 会触发懒加载
    # 导致 MissingGreenlet 错误 (https://sqlalche.me/e/20/xd2s)
    if article_data.tags:
        # 重新查询文章并预加载 author/tags 关系（禁用 comments/images/likes 默认 selectin）
        result = await db.execute(
            select(Article)
            .options(*_article_detail_options())
            .where(Article.id == article.id)
        )
        article = result.scalar_one()

        for tag in await _resolve_or_create_tags(db, article_data.tags):
            article.tags.append(tag)
    
    await db.commit()
    await db.refresh(article)
    
    # 重新加载关联
    result = await db.execute(
        select(Article)
        .options(*_article_detail_options())
        .execution_options(populate_existing=True)
        .where(Article.id == article.id)
    )
    article = result.scalar_one()
    
    await _invalidate_article_caches(article.id, article.slug)
    await _best_effort_materialize_article(db, article.id)
    schedule_purge(purge_article(article.id, article.slug))
    body = await _get_article_body(db, article.id)
    return _article_response(article, admin, body=body)


@router.put("/{article_id}", response_model=ArticleResponse)
async def update_article(
    article_id: int,
    article_data: ArticleUpdate,
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin)
):
    """
    更新文章（作者或超级管理员）
    """
    set_private_no_store(response)
    result = await db.execute(
        select(Article)
        .options(*_article_detail_options())
        .where(Article.id == article_id)
    )
    article = result.scalar_one_or_none()
    
    if not article:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="文章不存在"
        )
    
    # 权限检查
    if admin.role != "super_admin" and article.author_id != admin.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="权限不足"
        )
    
    # 更新字段
    update_data = article_data.model_dump(exclude_unset=True)
    
    # 处理 Markdown 更新
    if "content_md" in update_data:
        content_html, toc_html = parse_markdown(update_data["content_md"])
        article.content_html = content_html
        article.toc_html = toc_html
        article.read_time_minutes = estimate_read_time(update_data["content_md"])
    
    # 处理标签
    if "tags" in update_data:
        # 清除现有标签
        article.tags.clear()

        # 批量查询/创建新标签
        for tag in await _resolve_or_create_tags(db, update_data.pop("tags") or []):
            article.tags.append(tag)
    
    # 更新其他字段
    for field, value in update_data.items():
        setattr(article, field, value)
    
    await db.commit()
    await db.refresh(article)
    
    # 重新加载关联
    result = await db.execute(
        select(Article)
        .options(*_article_detail_options())
        .execution_options(populate_existing=True)
        .where(Article.id == article.id)
    )
    article = result.scalar_one()
    
    await _invalidate_article_caches(article.id, article.slug)
    await _best_effort_materialize_article(db, article.id)
    schedule_purge(purge_article(article.id, article.slug))
    body = await _get_article_body(db, article.id)
    return _article_response(article, admin, body=body)


@router.delete("/{article_id}")
async def delete_article(
    article_id: int,
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin)
):
    """
    删除文章（作者或超级管理员）
    """
    set_private_no_store(response)
    result = await db.execute(
        select(Article)
        .options(noload(Article.author), noload(Article.images))
        .where(Article.id == article_id)
    )
    article = result.scalar_one_or_none()
    
    if not article:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="文章不存在"
        )
    
    # 权限检查
    if admin.role != "super_admin" and article.author_id != admin.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="权限不足"
        )
    
    article_slug = article.slug
    await db.execute(delete(ArticleBody).where(ArticleBody.article_id == article_id))
    await db.delete(article)
    await db.commit()
    
    await _invalidate_article_caches(article_id, article_slug)
    await _best_effort_materialize_article(db, None)
    schedule_sag2_sync("article", article_id)
    schedule_purge(purge_article(article_id, article_slug))
    return {"message": "删除成功"}


@router.post("/{article_id}/publish", response_model=ArticleResponse)
async def publish_article(
    article_id: int,
    publish_data: ArticlePublish,
    background_tasks: BackgroundTasks,
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin)
):
    """
    发布文章（作者或超级管理员）
    """
    set_private_no_store(response)
    result = await db.execute(
        select(Article)
        .options(*_article_detail_options())
        .where(Article.id == article_id)
    )
    article = result.scalar_one_or_none()
    
    if not article:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="文章不存在"
        )
    
    # 权限检查
    if admin.role != "super_admin" and article.author_id != admin.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="权限不足"
        )
    
    # 检查是否是首次发布（用于决定是否发送通知）
    is_first_publish = article.status != "published"
    
    if publish_data.scheduled_at:
        # 定时发布
        article.status = "scheduled"
        article.scheduled_at = publish_data.scheduled_at
    else:
        # 立即发布
        article.status = "published"
        article.published_at = datetime.now()
        
        # 首次发布时，向订阅者发送邮件通知
        if is_first_publish and email_service.is_configured():
            # 获取所有活跃且未被冻结的订阅者
            subscribers_result = await db.execute(
                select(Subscriber).where(
                    Subscriber.is_active == True,
                    Subscriber.is_frozen == False
                )
            )
            subscribers = subscribers_result.scalars().all()
            
            if subscribers:
                # 构建文章 URL
                article_url = f"{settings.SITE_URL}/#/articles/{article.id}"
                article_summary = article.summary or (article.content_md[:200] + "..." if article.content_md else "")
                
                # 使用后台任务异步发送邮件
                for subscriber in subscribers:
                    background_tasks.add_task(
                        email_service.send_new_article_notification,
                        subscriber.email,
                        subscriber.unsubscribe_token,
                        article.title,
                        article_summary,
                        article_url
                    )
                print(f"📧 已安排向 {len(subscribers)} 位订阅者发送新文章通知")
    
    await db.commit()
    await db.refresh(article)
    
    await _invalidate_article_caches(article.id, article.slug)
    await _best_effort_materialize_article(db, article.id)
    schedule_purge(purge_article(article.id, article.slug))
    body = await _get_article_body(db, article.id)
    return _article_response(article, admin, body=body)


@router.post("/upload-markdown", response_model=ArticleResponse)
async def upload_markdown(
    response: Response,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin)
):
    """
    上传 Markdown 文件创建文章
    """
    set_private_no_store(response)
    if not file.filename.endswith(".md"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="请上传 .md 文件"
        )
    
    # 读取文件内容
    content = await file.read()
    content_md = content.decode("utf-8")
    
    # 提取 frontmatter
    frontmatter, body = extract_frontmatter(content_md)
    
    # 获取分类和标题，用于构建保存路径
    category = frontmatter.get("category")
    title = frontmatter.get("title", file.filename.replace(".md", ""))
    
    # ---------------------------------------------------------
    # 新增：保存原始 Markdown 文件到本地 Articles 目录
    # ---------------------------------------------------------
    import os
    import re
    
    # 1. 构建目录路径
    # 如果有分类，存入 Articles/{Category}/，否则存入 Articles/Uncategorized/
    save_dir_name = category if category else "Uncategorized"
    # 清理目录名非法字符
    save_dir_name = re.sub(r'[\\/*?:"<>|]', "", save_dir_name).strip()
    if not save_dir_name:
        save_dir_name = "Uncategorized"
        
    # APP所在路径 `f:\My_Blog\backend\app\api\v1`
    # 项目根目录 `f:\My_Blog` -> 向后退 4 层
    base_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", ".."))
    articles_dir = os.path.join(base_dir, "Articles", save_dir_name)
    
    # 确保目录存在
    os.makedirs(articles_dir, exist_ok=True)
    
    # 2. 构建文件名
    # 清理文件名非法字符
    safe_title = re.sub(r'[\\/*?:"<>|]', "", title).strip()
    if not safe_title:
        safe_title = "Untitled"
    file_name = f"{safe_title}.md"
    file_path = os.path.join(articles_dir, file_name)
    
    # 3. 写入文件（覆盖模式，确保是最新上传的原始内容）
    try:
        with open(file_path, "wb") as f:
            f.write(content) # 直接写入原始二进制内容，保持完全一致
        print(f"✅ 已保存原文归档: {file_path}")
    except Exception as e:
        print(f"❌ 保存原文归档失败: {e}")
        # 仅打印错误，不阻断文章创建流程
        
    # ---------------------------------------------------------
    
    # 解析 Markdown
    content_html, toc_html = parse_markdown(body)
    
    # 创建文章
    article = Article(
        title=title,
        summary=frontmatter.get("summary") or frontmatter.get("description"),
        content_md=body,
        content_html=content_html,
        toc_html=toc_html,
        cover_image=frontmatter.get("cover") or frontmatter.get("cover_image"),
        category=category,
        author_id=admin.id,
        status="draft",
        read_time_minutes=estimate_read_time(body)
    )
    
    db.add(article)
    await db.flush()
    
    # 处理标签
    tags = frontmatter.get("tags", [])
    if isinstance(tags, str):
        tags = [t.strip() for t in tags.split(",")]

    resolved_tags = await _resolve_or_create_tags(db, [t for t in tags if t])
    if resolved_tags:
        result = await db.execute(
            select(Article)
            .options(*_article_detail_options())
            .where(Article.id == article.id)
        )
        article = result.scalar_one()
        for tag in resolved_tags:
            article.tags.append(tag)
    
    await db.commit()
    await db.refresh(article)
    
    # 重新加载关联
    result = await db.execute(
        select(Article)
        .options(*_article_detail_options())
        .execution_options(populate_existing=True)
        .where(Article.id == article.id)
    )
    article = result.scalar_one()
    
    await _invalidate_article_caches(article.id, article.slug)
    await _best_effort_materialize_article(db, article.id)
    schedule_purge(purge_article(article.id, article.slug))
    article_body = await _get_article_body(db, article.id)
    return _article_response(article, admin, body=article_body)


@router.post("/generate-summary", response_model=SummaryGenerateResponse)
async def generate_summary(
    request: SummaryGenerateRequest,
    admin: User = Depends(get_current_admin)
):
    """
    使用 LLM 生成文章摘要
    
    需要管理员权限
    """
    # 预处理内容：移除图片、链接、代码块等干扰因素，有助于 LLM 更好地把握核心内容
    import re
    content = request.content_md
    
    # 1. 移除代码块 (fenced code blocks)
    content = re.sub(r'```[\s\S]*?```', '', content)
    # 2. 移除行内代码
    content = re.sub(r'`[^`]+`', '', content)
    # 3. 移除 Markdown 图片
    content = re.sub(r'!\[.*?\]\(.*?\)', '', content)
    # 4. 移除 Markdown 链接（只保留链接文本）
    content = re.sub(r'\[(.*?)\]\(.*?\)', r'\1', content)
    # 5. 移除 HTML 标签
    content = re.sub(r'<[^>]+>', '', content)
    # 6. 合并多余换行
    content = re.sub(r'\n{2,}', '\n\n', content).strip()
    
    # 构建 prompt
    system_prompt = SYSTEM_PROMPT_ARTICLE_SUMMARY
    
    # 调用 OpenAI API
    openai_service = OpenAIService()
    
    try:
        summary = await openai_service.chat(
            messages=[{"role": "user", "content": f"请为以下文章内容生成摘要：\n\n{content}"}],
            system_prompt=system_prompt,
            max_tokens=150,  # 减少 token 数以限制输出长度
            temperature=0.5,  # 适中的温度，平衡创意与准确度
            model=settings.ZHAIYAO_MODEL  # 使用专用模型
        )
        
        # 清理可能的多余内容
        summary = summary.strip()
        # 移除可能的首尾引号
        if summary.startswith('"') and summary.endswith('"'):
            summary = summary[1:-1]
        
        return SummaryGenerateResponse(summary=summary)
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"摘要生成失败: {str(e)}"
        )
        return SummaryGenerateResponse(summary=summary)
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"摘要生成失败: {str(e)}"
        )


@router.post("/{article_id}/generate-intro")
async def generate_ai_intro(
    article_id: int,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """
    [十期 B3] 生成「可追问导读卡」内容：太长不看 + 3 个引导问题。

    红线：生成只落 ai_intro 字段并**撤销采纳**（adopted=False）——站长必须过目
    （AI 拆解错一个符号会砸全站 AI 的信任），认可后走 PUT /articles/{id} 传
    ai_intro_adopted=true 才对访客渲染。重新生成永远回到未采纳态。
    """
    import json as _json

    article = (
        await db.execute(
            select(Article)
            .options(
                load_only(
                    Article.id,
                    Article.title,
                    Article.content_md,
                    Article.ai_intro,
                    Article.ai_intro_adopted,
                ),
                *_article_scalar_options(),
            )
            .where(Article.id == article_id)
        )
    ).scalar_one_or_none()
    if not article:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="文章不存在")
    if not article.content_md:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="文章无正文，无法生成导读")

    # 预处理与 generate-summary 同法：剥掉代码块/链接等干扰因素
    import re as _re
    content = article.content_md
    content = _re.sub(r'```[\s\S]*?```', '', content)
    content = _re.sub(r'`[^`]+`', '', content)
    content = _re.sub(r'!\[.*?\]\(.*?\)', '', content)
    content = _re.sub(r'\[(.*?)\]\(.*?\)', r'\1', content)
    content = _re.sub(r'<[^>]+>', '', content)
    content = _re.sub(r'\n{2,}', '\n\n', content).strip()
    # 截断：导读只需要文章骨架，超长正文对 LLM 是浪费
    content = content[:12000]

    openai_service = OpenAIService()
    raw = await openai_service.chat(
        messages=[{
            "role": "user",
            "content": (
                "请为下面这篇技术博客文章生成导读卡内容，严格输出 JSON（不要输出其他任何文字）：\n"
                '{"summary": "一句话导读，40-70字，说清这篇文章解决什么问题", '
                '"questions": ["基于文章内容的追问引导1", "追问引导2", "追问引导3"]}\n'
                "追问引导的问题要能引导读者深入文章核心（原理/取舍/适用场景），用读者口吻。\n\n"
                f"文章标题：{article.title}\n\n{content}"
            ),
        }],
        system_prompt="你是技术博客的导读编辑。只输出合法 JSON。",
        max_tokens=300,
        temperature=0.4,
        model=settings.ZHAIYAO_MODEL,
    )

    # 容错解析：剥掉模型可能包的 markdown 围栏
    cleaned = (raw or "").strip()
    if cleaned.startswith("```"):
        cleaned = _re.sub(r'^```(?:json)?\s*|\s*```$', '', cleaned).strip()
    try:
        parsed = _json.loads(cleaned)
        summary = str(parsed.get("summary") or "").strip()
        questions = [str(q).strip() for q in (parsed.get("questions") or []) if str(q).strip()][:3]
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"导读生成失败（LLM 输出无法解析）: {str(e)[:120]}")

    if not summary or not questions:
        raise HTTPException(status_code=500, detail="导读生成失败（内容为空）")

    from datetime import datetime as _dt
    article.ai_intro = _json.dumps(
        {"summary": summary, "questions": questions, "generated_at": _dt.utcnow().isoformat()},
        ensure_ascii=False,
    )
    article.ai_intro_adopted = False  # 生成即撤销采纳，强制重新过目
    await db.commit()

    return {"article_id": article.id, "summary": summary, "questions": questions, "adopted": False}


@router.post("/fix-read-time", dependencies=[Depends(get_current_admin)])
async def fix_read_time(db: AsyncSession = Depends(get_db)):
    """
    [维护] 重新计算所有文章的阅读时间
    """
    result = await db.execute(
        select(Article).options(
            load_only(Article.id, Article.title, Article.content_md, Article.read_time_minutes),
            *_article_scalar_options(),
        )
    )
    articles = result.scalars().all()

    count = 0
    updated_titles = []
    
    for article in articles:
        if article.content_md:
            old_time = article.read_time_minutes
            new_time = estimate_read_time(article.content_md)
            
            if old_time != new_time:
                article.read_time_minutes = new_time
                count += 1
                updated_titles.append(f"{article.title} ({old_time}->{new_time})")
    
    if count > 0:
        await db.commit()
    
    return {
        "message": f"已更新 {count} 篇文章的阅读时间",
        "updated": updated_titles
    }
