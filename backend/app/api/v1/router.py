"""
API v1 路由聚合
"""

from fastapi import APIRouter, Response

from .auth import router as auth_router
from .admins import router as admins_router
from .users import router as users_router
from .articles import router as articles_router
from .comments import router as comments_router
from .prompts import router as prompts_router
from .chat import router as chat_router
from .upload import router as upload_router
from .stats import router as stats_router
from .settings import router as settings_router
from .subscribe import router as subscribe_router
from .agent import router as agent_router
from .forum import router as forum_router
from .hotspots import router as hotspots_router
from .hotspot_pipeline import router as hotspot_pipeline_router
from .admin_ops import router as admin_ops_router
from .search import router as search_router
from .reactions import router as reactions_router

api_router = APIRouter()

# 注册所有子路由
api_router.include_router(auth_router, prefix="/auth", tags=["认证"])
api_router.include_router(users_router, prefix="/users", tags=["用户"])
api_router.include_router(admins_router, prefix="/admins", tags=["管理员"])
api_router.include_router(articles_router, prefix="/articles", tags=["文章"])
api_router.include_router(comments_router, prefix="/comments", tags=["评论"])
api_router.include_router(prompts_router, prefix="/prompts", tags=["Prompt"])
api_router.include_router(chat_router, prefix="/chat", tags=["AI 聊天"])
api_router.include_router(upload_router, prefix="/upload", tags=["文件上传"])
api_router.include_router(stats_router, prefix="/stats", tags=["统计"])
api_router.include_router(settings_router, prefix="/settings", tags=["站点配置"])
api_router.include_router(subscribe_router, tags=["订阅"])
api_router.include_router(agent_router, prefix="/agent", tags=["AI Agent"])
api_router.include_router(forum_router, prefix="/forum", tags=["论坛"])
api_router.include_router(hotspots_router, prefix="/hotspots", tags=["每日热点"])
# 热点流水线（LangGraph：选题→检索→写作→mermaid校验→审稿→发布）——自带前缀 /hotspot-pipeline
api_router.include_router(hotspot_pipeline_router)
api_router.include_router(admin_ops_router, prefix="/admin/ops", tags=["运维监控"])
api_router.include_router(search_router, prefix="/search", tags=["统一搜索"])
api_router.include_router(reactions_router, prefix="/reactions", tags=["表情反应"])

# Wave 5 可选路由零冲突挂载（compare 自带 /compare 前缀，deck 自带 /deck 前缀）
# 注：feeds.py 已挂载在应用根路径 app/main.py（含 /feed.xml、/rss.xml、/atom.xml、
# /feed.json、/sitemap.xml、/llms.txt 及 /feed/custom.* 与 /api/v1/feeds/custom.*），
# 此处不重复挂载，避免路由冲突与重复前缀。
try:
    from . import compare as _compare_api
    api_router.include_router(_compare_api.router)
except ImportError:
    pass

try:
    from . import deck as _deck_api
    api_router.include_router(_deck_api.router)
except ImportError:
    pass

# Wave 6 可选路由零冲突挂载（radar 自带 /radar 前缀）
try:
    from . import radar as _radar_api
    api_router.include_router(_radar_api.router)
except ImportError:
    pass

# Wave 7 可选路由零冲突挂载（benchmarks 自带 /benchmarks 前缀，roadmaps 自带 /roadmaps 前缀）
try:
    from . import benchmarks as _benchmarks_api
    if getattr(_benchmarks_api.router, "prefix", ""):
        api_router.include_router(_benchmarks_api.router)
    else:
        api_router.include_router(_benchmarks_api.router, prefix="/benchmarks", tags=["Benchmarks"])
except ImportError:
    pass

try:
    from . import roadmaps as _roadmaps_api
    if getattr(_roadmaps_api.router, "prefix", ""):
        api_router.include_router(_roadmaps_api.router)
    else:
        api_router.include_router(_roadmaps_api.router, prefix="/roadmaps", tags=["Roadmaps"])
except ImportError:
    pass

# Wave 8 可选路由零冲突挂载（papers 自带 /papers 前缀，collections 自带 /collections 前缀）
try:
    from . import papers as _papers_api
    if getattr(_papers_api.router, "prefix", ""):
        api_router.include_router(_papers_api.router)
    else:
        api_router.include_router(_papers_api.router, prefix="/papers", tags=["Papers"])
except ImportError:
    pass

try:
    from . import collections as _collections_api
    if getattr(_collections_api.router, "prefix", ""):
        api_router.include_router(_collections_api.router)
    else:
        api_router.include_router(_collections_api.router, prefix="/collections", tags=["Collections"])
except ImportError:
    pass

# Wave 9 可选路由零冲突挂载（briefings 自带 /briefings 前缀或自动补全前缀）
try:
    from . import briefings as _briefings_api
    if getattr(_briefings_api.router, "prefix", ""):
        api_router.include_router(_briefings_api.router)
    else:
        api_router.include_router(_briefings_api.router, prefix="/briefings", tags=["Briefings"])
except ImportError:
    pass


@api_router.get("/health", tags=["Health"])
async def api_v1_health(response: Response):
    """轻量级公开健康探针（零写库、零外部依赖）。"""
    response.headers["Cache-Control"] = "no-store"
    return {"status": "ok"}
