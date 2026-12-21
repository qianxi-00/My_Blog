"""
数据库连接模块
使用 SQLAlchemy 2.0 异步引擎
"""

from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine, async_sessionmaker
from sqlalchemy.orm import DeclarativeBase

from .config import settings


# 创建异步数据库引擎
db_url = settings.database_url
engine_kwargs = {}

# SQLite 不走 MySQL 风格的池参数默认值太少，这里显式放大：
# aiosqlite 每个连接占一个后台线程，20+30 足够个人博客的并发读，不会压爆内存。
if not db_url.startswith("sqlite"):
    engine_kwargs.update({
        "pool_pre_ping": True,
        "pool_size": 10,
        "max_overflow": 20,
    })
else:
    # aiosqlite 方言默认 NullPool（无池）；显式启用有界异步池
    from sqlalchemy.pool import AsyncAdaptedQueuePool

    # SQLite 需要设置 check_same_thread=False；timeout 是驱动层锁等待秒数
    engine_kwargs["connect_args"] = {"check_same_thread": False, "timeout": 30}
    engine_kwargs["poolclass"] = AsyncAdaptedQueuePool
    engine_kwargs.update({
        "pool_pre_ping": True,
        "pool_size": 20,
        "max_overflow": 30,
    })

engine = create_async_engine(
    db_url,
    echo=settings.DEBUG,
    **engine_kwargs,
)


if db_url.startswith("sqlite"):
    @event.listens_for(engine.sync_engine, "connect")
    def _set_sqlite_pragma(dbapi_conn, _record):
        """WAL 模式：写不再阻塞读（默认 delete 模式下每次 view_count+1 都会锁全库）。

        journal_mode=WAL 是文件级持久设置；busy_timeout 兜底写冲突时的快速失败。
        synchronous=NORMAL 是 WAL 下的常规性能档，掉电最多丢最后一次事务。
        """
        cursor = dbapi_conn.cursor()
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA synchronous=NORMAL")
        cursor.execute("PRAGMA busy_timeout=30000")
        cursor.execute("PRAGMA cache_size=-65536")
        cursor.execute("PRAGMA mmap_size=268435456")
        cursor.execute("PRAGMA temp_store=MEMORY")
        cursor.execute("PRAGMA wal_autocheckpoint=2000")
        cursor.close()

# 创建异步会话工厂
async_session_maker = async_sessionmaker(
    engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autocommit=False,
    autoflush=False,
)


async def dispose_engine() -> None:
    """显式释放连接池。

    一些 MySQL 异步驱动在解释器退出 / 事件循环关闭时，如果仍有连接未释放，
    可能会出现 "Event loop is closed" 的噪声日志。

    FastAPI 正常运行时会在 lifespan 中调用 close_db()，此处主要用于脚本/测试。
    """

    await engine.dispose()


class Base(DeclarativeBase):
    """
    ORM 模型基类
    所有模型类都应继承此类
    """
    pass


async def get_db() -> AsyncSession:
    """
    获取数据库会话的依赖注入函数
    用于 FastAPI 的 Depends
    """
    async with async_session_maker() as session:
        try:
            yield session
        finally:
            # ⚠️ 这里**不要**加显式 rollback。
            # 2026-09-30 踩过：为了治一次 "database is locked"（事后查明那次其实是我
            # 自己的演练容器 DATABASE_URL 没隔离、连到了生产库，**不是产品缺陷**），
            # 在这里加了 `await session.rollback()`。结果 StreamingResponse 的依赖清理
            # 是在响应**开始发送后**就执行的、不等生成器跑完，于是 session 在 SSE
            # 生成器第一行之前就被 rollback+close，ORM 对象当场 detached，
            # agent / chat 两条流式接口全部报
            # "Instance <...> is not bound to a Session"（线上实踩两次才定位到）。
            # async with 的 __aexit__ 本来就会 close 并回滚，这里保持原样即可。
            await session.close()


async def init_db():
    """
    初始化数据库
    创建所有表（开发环境使用，生产环境应使用 Alembic 迁移）
    """
    # 确保全部 ORM 模型注册到 Base.metadata（含 ChatAttachment 等新增表）
    from ..models import (  # noqa: F401
        admin,
        agent,
        article,
        bookmark,
        chat,
        chat_attachment,
        comment,
        email_code,
        forum,
        hot_topic,
        hotspot_bulk,
        image,
        notification,
        prompt,
        reaction,
        settings as _settings_model,
        stats,
        subscriber,
        user,
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    # create_all 只建新表，不会给已存在的表补列，这里补齐后加的可空列。
    await ensure_schema_columns()


# 后加列清单：表名 -> [(列名, 列定义)]
# 每加一个"给已有表补的列"就往这里加一条，别再写一次性迁移脚本。
_ADDED_COLUMNS: dict[str, list[tuple[str, str]]] = {
    # 2026-09-30：chat_sessions 补归属，修"任何人可删任意会话 / 往他人会话写消息"
    # 2026-12-15：补 24h 匿名过期、双向同步、500K 上下文与双开关持久化列
    "chat_sessions": [
        ("user_id", "INTEGER"),
        ("owner_ip", "VARCHAR(64)"),
        ("is_ephemeral", "BOOLEAN DEFAULT 0"),
        ("expires_at", "DATETIME"),
        ("synced_to_admin", "BOOLEAN DEFAULT 0"),
        ("last_context_tokens", "INTEGER DEFAULT 0"),
        ("enable_thinking", "BOOLEAN DEFAULT 0"),
        ("enable_web_search", "BOOLEAN DEFAULT 0"),
    ],
    "chat_messages": [
        ("thinking_content", "TEXT"),
        ("tool_trace_json", "TEXT"),
        ("attachments_json", "TEXT"),
        ("token_usage_json", "TEXT"),
    ],
    "agent_sessions": [
        ("source", "VARCHAR(24) DEFAULT 'admin'"),
        ("linked_chat_session_id", "VARCHAR(36)"),
        ("admin_id", "INTEGER"),
        ("last_context_tokens", "INTEGER DEFAULT 0"),
    ],
    "agent_messages": [
        ("thinking_content", "TEXT"),
        ("attachments_json", "TEXT"),
        ("token_usage_json", "TEXT"),
    ],
    # 2026-10-08 十期 B3「可追问导读卡」：LLM 生成、站长采纳后才对访客可见。
    # ai_intro 存 JSON 字符串 {summary, questions[], generated_at}；adopted 由
    # 管理员（或 AI 助手走 ArticleUpdate）置 true，文章页只渲染已采纳的。
    "articles": [
        ("ai_intro", "TEXT"),
        ("ai_intro_adopted", "BOOLEAN DEFAULT 0"),
    ],
    # 2026-11-18 用户体系与社区重构
    "users": [
        ("has_password", "BOOLEAN DEFAULT 1"),
        ("username_customized", "BOOLEAN DEFAULT 1"),
        ("website", "VARCHAR(255)"),
    ],
    "forum_categories": [
        ("description", "TEXT"),
        ("icon", "VARCHAR(50)"),
        ("color", "VARCHAR(30)"),
        ("is_default", "BOOLEAN DEFAULT 0"),
    ],
    "forum_threads": [
        ("user_id", "INTEGER"),
        ("edited_at", "DATETIME"),
        ("like_count", "INTEGER DEFAULT 0"),
        ("is_solved", "BOOLEAN DEFAULT 0"),
        ("accepted_post_id", "INTEGER"),
        ("is_featured", "BOOLEAN DEFAULT 0"),
        ("is_hidden", "BOOLEAN DEFAULT 0"),
        ("report_count", "INTEGER DEFAULT 0"),
        ("is_reported", "BOOLEAN DEFAULT 0"),
        ("ref_type", "VARCHAR(20)"),
        ("ref_id", "INTEGER"),
        ("ref_title", "VARCHAR(240)"),
        ("thread_kind", "VARCHAR(32)"),
        ("poll_json", "TEXT"),
    ],
    "forum_posts": [
        ("user_id", "INTEGER"),
        ("edited_at", "DATETIME"),
        ("like_count", "INTEGER DEFAULT 0"),
        ("is_hidden", "BOOLEAN DEFAULT 0"),
        ("report_count", "INTEGER DEFAULT 0"),
        ("is_reported", "BOOLEAN DEFAULT 0"),
    ],
    "comments": [
        ("edited_at", "DATETIME"),
    ],
    # 2026-12-15 v2 教学路径、历史关联与审稿分数回溯
    "hot_topics": [
        ("series_key", "VARCHAR(64)"),
        ("series_title", "VARCHAR(120)"),
        ("lesson_order", "INTEGER"),
        ("difficulty_level", "VARCHAR(24)"),
        ("related_ids_json", "TEXT"),
        ("review_score", "INTEGER"),
    ],
    "hotspot_topic_bank": [
        ("series_key", "VARCHAR(64)"),
        ("lesson_order", "INTEGER"),
        ("syllabus_json", "TEXT"),
        ("tech_depth_score", "INTEGER"),
    ],
    "hotspot_gen_jobs": [
        ("next_retry_at", "DATETIME"),
    ],
}

# 兼容别名（便于测试或运维脚本引用）
_SCHEMA_COLUMNS = _ADDED_COLUMNS


# 复合覆盖索引清单：(索引名, 表名, 列定义)
_COMPOSITE_INDEXES: list[tuple[str, str, str]] = [
    ("ix_hot_topics_status_created_id", "hot_topics", "status, created_at DESC, id DESC"),
    ("ix_hot_topics_status_cat_created_id", "hot_topics", "status, primary_category, created_at DESC, id DESC"),
    ("ix_hot_topics_status_heat_pub_id", "hot_topics", "status, heat_score DESC, published_at DESC, id DESC"),
    ("ix_hot_topics_status_date_id", "hot_topics", "status, topic_date DESC, id DESC"),
    ("ix_hot_topics_status_topic_tag_created_id", "hot_topics", "status, topic_tag, created_at DESC, id DESC"),
    ("ix_hot_topics_series_lesson", "hot_topics", "series_key, lesson_order"),
    ("ix_hotspot_rework_jobs_status_prio_id", "hotspot_rework_jobs", "status, priority DESC, id ASC"),
    ("ix_articles_status_pub_created", "articles", "status, published_at DESC, created_at DESC"),
    ("ix_comments_target_status_id", "comments", "target_type, status, target_id"),
    ("ix_chat_attachments_ephemeral_exp", "chat_attachments", "is_ephemeral, expires_at"),
    ("ix_chat_sessions_ephemeral_exp", "chat_sessions", "is_ephemeral, expires_at"),
    ("ix_forum_threads_public_list", "forum_threads", "status, is_hidden, is_pinned DESC, last_post_at DESC"),
    ("ix_forum_threads_ref", "forum_threads", "ref_type, ref_id, status, is_hidden"),
    ("ix_forum_threads_status_kind_updated", "forum_threads", "status, thread_kind, updated_at DESC"),
    ("ix_content_reactions_target", "content_reactions", "target_type, target_id"),
    # Wave 5 复合覆盖索引加固（热点质量分筛选、文章置顶排序、分类归档、评论与点赞热路径）
    ("ix_hot_topics_status_review_pub", "hot_topics", "status, review_score DESC, published_at DESC"),
    ("ix_articles_status_pinned_created", "articles", "status, is_pinned DESC, created_at DESC"),
    ("ix_articles_status_cat_pub", "articles", "status, category, published_at DESC"),
    ("ix_comments_target_lookup", "comments", "target_type, target_id, status, created_at"),
    ("ix_comments_status_created", "comments", "status, created_at DESC"),
    ("ix_comments_reported_created", "comments", "is_reported, created_at DESC"),
    ("ix_article_likes_article_user", "article_likes", "article_id, user_identifier"),
    ("ix_comment_likes_comment_user", "comment_likes", "comment_id, user_identifier"),
]


async def _ensure_sqlite_fts5(conn) -> None:
    """幂等创建 hot_topics_fts 虚拟表、同步触发器并在索引为空时回填。"""
    from sqlalchemy import text

    await conn.execute(text(
        """
        CREATE VIRTUAL TABLE IF NOT EXISTS hot_topics_fts USING fts5(
            title,
            summary,
            analysis_md,
            content='hot_topics',
            content_rowid='id',
            tokenize='trigram'
        )
        """
    ))
    await conn.execute(text(
        """
        CREATE TRIGGER IF NOT EXISTS hot_topics_fts_ai AFTER INSERT ON hot_topics BEGIN
            INSERT INTO hot_topics_fts(rowid, title, summary, analysis_md)
            VALUES (new.id, new.title, new.summary, new.analysis_md);
        END
        """
    ))
    await conn.execute(text(
        """
        CREATE TRIGGER IF NOT EXISTS hot_topics_fts_ad AFTER DELETE ON hot_topics BEGIN
            INSERT INTO hot_topics_fts(hot_topics_fts, rowid, title, summary, analysis_md)
            VALUES ('delete', old.id, old.title, old.summary, old.analysis_md);
        END
        """
    ))
    await conn.execute(text(
        """
        CREATE TRIGGER IF NOT EXISTS hot_topics_fts_au AFTER UPDATE OF title, summary, analysis_md ON hot_topics BEGIN
            INSERT INTO hot_topics_fts(hot_topics_fts, rowid, title, summary, analysis_md)
            VALUES ('delete', old.id, old.title, old.summary, old.analysis_md);
            INSERT INTO hot_topics_fts(rowid, title, summary, analysis_md)
            VALUES (new.id, new.title, new.summary, new.analysis_md);
        END
        """
    ))

    # 外部内容 FTS5 不能靠 SELECT count(*) FROM hot_topics_fts 判断是否已建索引（那会直接读主表）；
    # 必须检查 shadow 表 hot_topics_fts_docsize。
    fts_rows = (await conn.execute(text("SELECT count(*) FROM hot_topics_fts_docsize"))).scalar() or 0
    if fts_rows == 0:
        topic_rows = (await conn.execute(text("SELECT count(*) FROM hot_topics"))).scalar() or 0
        if topic_rows > 0:
            await conn.execute(text("INSERT INTO hot_topics_fts(hot_topics_fts) VALUES('rebuild')"))


async def ensure_schema_columns(target_engine=None) -> None:
    """
    幂等补齐"后加的可空列"、垂直正文表、复合覆盖索引与 FTS5 全文索引。

    注意：这个函数在 lifespan 里**无条件**调用（不挂在 settings.DEBUG 门控下）——
    生产是 DEBUG=false，只挂 init_db 的话新代码上线会直接 500（列不存在）。
    """
    from sqlalchemy import text
    # 确保全部 ORM 模型（含新增表与垂直正文表）已注册到 Base.metadata，再跑 create_all
    from ..models import (  # noqa: F401
        admin,
        agent,
        article,
        bookmark,
        chat,
        chat_attachment,
        comment,
        email_code,
        forum,
        hot_topic,
        hotspot_bulk,
        image,
        notification,
        prompt,
        reaction,
        settings as _settings_model,
        stats,
        subscriber,
        user,
    )

    active_engine = target_engine or engine

    try:
        async with active_engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
    except Exception as e:
        print(f"❌ create_all 补建新表失败: {e}")
        raise

    is_sqlite = str(active_engine.url).startswith("sqlite")

    async with active_engine.begin() as conn:
        for table, columns in _ADDED_COLUMNS.items():
            existing = {
                row[1]
                for row in (await conn.execute(text(f"PRAGMA table_info({table})"))).fetchall()
            }
            if not existing:
                # 表还不存在（全新库）：上面 create_all 已按模型建好带列的表
                continue
            for name, ddl in columns:
                if name in existing:
                    continue
                await conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}"))
                # 补索引（跳过大文本 TEXT 列，避免无意义索引膨胀）
                if not ddl.strip().upper().startswith("TEXT"):
                    await conn.execute(
                        text(f"CREATE INDEX IF NOT EXISTS ix_{table}_{name} ON {table} ({name})")
                    )

        # 复合覆盖索引（幂等）
        for idx_name, table_name, cols in _COMPOSITE_INDEXES:
            await conn.execute(
                text(f"CREATE INDEX IF NOT EXISTS {idx_name} ON {table_name} ({cols})")
            )

        # content_reactions 复合唯一索引（幂等兜底，防止历史库缺失唯一约束导致重复反应）
        await conn.execute(
            text(
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_content_reactions_target_actor "
                "ON content_reactions (target_type, target_id, reaction_type, actor_hash)"
            )
        )

        # forum_poll_votes 复合唯一索引（幂等兜底，防止历史库缺失唯一约束导致同一访客重复投票）
        await conn.execute(
            text(
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_forum_poll_vote_thread_actor "
                "ON forum_poll_votes (thread_id, actor_hash)"
            )
        )

        # SQLite FTS5 全文索引（幂等建表 + 触发器 + 首次空索引回填）
        if is_sqlite:
            try:
                await _ensure_sqlite_fts5(conn)
            except Exception as e:
                print(f"⚠️ FTS5 初始化跳过（将自动回退 LIKE 检索）: {e}")


async def close_db():
    """
    关闭数据库连接
    应用关闭时调用
    """
    await engine.dispose()
