"""
应用配置模块
使用 pydantic-settings 从 .env 文件读取配置
"""

import os.path
from typing import Optional
from urllib.parse import quote_plus

from pydantic import ConfigDict
from pydantic_settings import BaseSettings

# 获取当前文件所在目录，用于定位 .env 文件
PATH = os.path.dirname(os.path.abspath(__file__))
# .env 文件位于 backend 根目录，即 config.py 的上两级
ENV_PATH = os.path.join(PATH, "..", "..", ".env")


class Settings(BaseSettings):
    """应用配置类"""
    
    # ====================================
    # 数据库配置
    # ====================================
    DB_TYPE: str = "sqlite"          # mysql or sqlite
    DB_PATH: str = "/data/blog.db"  # SQLite file path (when DB_TYPE=sqlite)
    DB_HOST: str = "localhost"
    DB_PORT: str = "3306"
    DB_USER: str = "root"
    DB_PASSWORD: str = ""
    DB_NAME: str = "my_blog"
    DB_CHARSET: str = "utf8mb4"
    
    # ====================================
    # 初始超级管理员
    # ====================================
    SUPER_ADMIN_USERNAME: str = "admin"
    SUPER_ADMIN_PASSWORD: str = "admin123"
    
    # ====================================
    # JWT 配置
    # ====================================
    JWT_SECRET_KEY: str = "your-super-secret-jwt-key-change-in-production"
    JWT_ALGORITHM: str = "HS256"
    JWT_ACCESS_TOKEN_EXPIRE_MINUTES: int = 1440  # 默认 24 小时
    
    # ====================================
    # OpenAI API 配置（mynewapi / 主链路）
    # 对齐 OpenClaw agents.defaults.model
    # ====================================
    OPENAI_API_KEY: Optional[str] = None
    OPENAI_API_BASE: str = "https://qianxi7988.me/v1"
    # 主模型：可用 provider/model 或裸 model id（裸 id 默认走 mynewapi）
    OPENAI_MODEL: str = "mynewapi/grok-4.5"
    # 逗号分隔 fallback 链（可写 provider/model）
    OPENAI_MODEL_FALLBACKS: str = (
        "mynewapi/gpt-5.6-terra,"
        "cpa/grok-4.5,"
        "mynewapi/gpt-5.5,"
        "mynewapi/gpt-5.6-luna,"
        "mynewapi/deepseek-ai/deepseek-v4-flash,"
        "mynewapi/stepfun-ai/step-3.7-flash,"
        "mynewapi/minimaxai/minimax-m3,"
        "mynewapi/moonshotai/kimi-k2.6,"
        "mynewapi/deepseek-ai/deepseek-v4-pro,"
        "mynewapi/z-ai/glm-5.2,"
        "mynewapi/minimaxai/minimax-m2.7"
    )
    # 完整链覆盖（若设置则优先于 OPENAI_MODEL + FALLBACKS）
    LLM_MODEL_CHAIN: Optional[str] = None
    ZHAIYAO_MODEL: str = "mynewapi/grok-4.5"  # 摘要默认跟随主模型链；可单独指定

    # CPA 备用 provider（严禁在公开仓库硬编码 IP，统一由环境变量 / runtime.env 注入）
    CPA_API_KEY: Optional[str] = None
    CPA_API_BASE: str = ""

    # ====================================
    # 热点文章流水线（十九期：写作模型；二十期：cron 触发口）
    # 写作长文用 stepfun step-5-preview（千禧 2026-10-10 提供 step_plan 渠道），
    # 独立于 A-RAG 的 grok 链路；cron key 供宿主定时任务鉴权（只落 runtime.env，
    # admin JWT 24h 过期不适合 cron）
    # ====================================
    PIPELINE_API_KEY: Optional[str] = None
    PIPELINE_API_BASE: str = "https://api.stepfun.com/step_plan/v1"
    PIPELINE_MODEL: str = "step-5-preview"
    # 独立精修/回炉专用模型（如 group/blog-rework），配 PIPELINE_REWORK_MODEL_UNTIL (YYYY-MM-DD, CST 含当日) 到期后自动回切 PIPELINE_MODEL
    PIPELINE_REWORK_MODEL: str = ""
    PIPELINE_REWORK_MODEL_UNTIL: str = ""
    # 流水线推理思考档位（传给上游兼容 OpenAI reasoning_effort，默认 high；空字符串不显式传递）
    PIPELINE_REASONING_EFFORT: str = "high"
    PIPELINE_CRON_KEY: Optional[str] = None

    # ====================================
    # 联网搜索（双 Key AnySearch + DeepSeek 纯工具 Search 备援）与旧文翻新配额
    # ====================================
    ANYSEARCH_API_KEYS: str = ""
    ANYSEARCH_API_KEY: str = ""
    ANYSEARCH_API_BASE: str = "https://api.anysearch.com"
    DEEPSEEK_SEARCH_API_KEY: str = ""
    DEEPSEEK_SEARCH_DAILY_CAP: int = 200
    LEGACY_AUTO_POLISH_DAILY_CAP: int = 10
    
    # ====================================
    # Agent AI 配置（管理后台 AI 助手）
    # ====================================
    # Redis（默认关闭，改走进程内 LocalVersionedBytesCache；按需通过环境变量开启）
    REDIS_ENABLED: bool = False
    REDIS_HOST: str = "127.0.0.1"
    REDIS_PORT: int = 63791
    REDIS_PASSWORD: Optional[str] = None
    REDIS_DB: int = 0
    REDIS_CONNECT_TIMEOUT: int = 1
    REDIS_SOCKET_TIMEOUT: int = 1
    
    AGENT_API_KEY: Optional[str] = None
    AGENT_API_BASE: str = "https://qianxi7988.me/v1"
    # Agent 默认复用同一套 OpenClaw 模型链；可单独覆盖
    AGENT_MODEL: str = "mynewapi/grok-4.5"
    AGENT_MODEL_FALLBACKS: Optional[str] = None  # 空则继承 OPENAI_MODEL_FALLBACKS / 默认链
    AGENT_MAX_TOKENS: int = 16000
    AGENT_TEMPERATURE: float = 0.7
    
    # ====================================
    # 文件上传配置
    # ====================================
    UPLOAD_DIR: str = "uploads"
    MAX_UPLOAD_SIZE_MB: int = 10

    # ====================================
    # 多模态解析（PaddleOCR-VL-1.8 / 硅基流动免费双 ASR）与对话附件配置
    # 所有密钥仅从环境变量 / runtime.env 注入，严禁硬编码
    # ====================================
    SILICONFLOW_API_KEY: str = ""
    SILICONFLOW_API_BASE: str = "https://api.siliconflow.cn/v1"
    SILICONFLOW_ASR_PRIMARY_MODEL: str = "XingChenAGI/XingChenGSR-V1.0"
    SILICONFLOW_ASR_FALLBACK_MODEL: str = "FunAudioLLM/SenseVoiceSmall"
    PADDLEOCR_API_TOKEN: str = ""
    PADDLEOCR_API_BASE: str = "https://paddleocr.aistudio-app.com/api/v2/ocr/jobs"
    PADDLEOCR_MODEL: str = "PaddleOCR-VL-1.8"
    CHAT_UPLOAD_DIR: str = "/data/chat_uploads"
    CHAT_MAX_CONTEXT_TOKENS: int = 500000
    CHAT_EPHEMERAL_TTL_HOURS: int = 24
    CHAT_EPHEMERAL_PURGE_INTERVAL_SECONDS: int = 1800
    
    # ====================================
    # 应用配置
    # ====================================
    APP_HOST: str = "0.0.0.0"
    APP_PORT: int = 8000
    # uvicorn 在容器内**实际监听**的端口（docker run 的 CMD 传的是 --port 7860，
    # 8000 只是宿主机映射进来的端口）。Agent 在容器内调本机 API 必须用这个，
    # 用 APP_PORT 会 Connection refused —— 2026-09-30 修，见 services/agent/tools/call_api.py
    SERVER_PORT: int = 7860
    DEBUG: bool = False
    
    # ====================================
    # SMTP 邮件配置
    # ====================================
    SMTP_HOST: str = ""
    SMTP_PORT: int = 465
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM_EMAIL: str = ""
    SMTP_FROM_NAME: str = "千禧的个人博客"
    SMTP_USE_SSL: bool = True
    SMTP_USE_TLS: Optional[bool] = None
    SMTP_TIMEOUT_SECONDS: int = 15
    
    # 站点 URL（用于邮件中的链接）
    SITE_URL: str = "http://localhost:8000"

    # CORS 允许来源白名单（逗号分隔，生产严禁裸配 "*" + allow_credentials=True）
    CORS_ORIGINS: str = (
        "https://blog.qianxi7988.me,"
        "http://localhost:5173,"
        "http://localhost:3000,"
        "http://127.0.0.1:5173,"
        "http://127.0.0.1:3000"
    )
    
    # Pydantic Settings 配置
    model_config = ConfigDict(
        extra="allow",
        env_file=ENV_PATH,
        env_file_encoding="utf-8",
        case_sensitive=False,
    )
    
    @property
    def database_url(self) -> str:
        """构建数据库连接 URL (异步，用于 SQLAlchemy asyncio)"""
        if self.DB_TYPE == "sqlite":
            return f"sqlite+aiosqlite:///{self.DB_PATH}"
        encoded_password = quote_plus(self.DB_PASSWORD)
        return f"mysql+aiomysql://{self.DB_USER}:{encoded_password}@{self.DB_HOST}:{self.DB_PORT}/{self.DB_NAME}?charset={self.DB_CHARSET}"
    
    @property
    def database_url_sync(self) -> str:
        """构建同步数据库连接 URL (用于 Alembic 迁移)"""
        if self.DB_TYPE == "sqlite":
            return f"sqlite:///{self.DB_PATH}"
        encoded_password = quote_plus(self.DB_PASSWORD)
        return f"mysql+pymysql://{self.DB_USER}:{encoded_password}@{self.DB_HOST}:{self.DB_PORT}/{self.DB_NAME}?charset={self.DB_CHARSET}"
    
    @property
    def max_upload_size_bytes(self) -> int:
        """最大上传文件大小（字节）"""
        return self.MAX_UPLOAD_SIZE_MB * 1024 * 1024

    @property
    def cors_origins_list(self) -> list[str]:
        """解析逗号分隔的 CORS 白名单来源列表"""
        origins = [item.strip().rstrip("/") for item in (self.CORS_ORIGINS or "").split(",") if item.strip()]
        return origins or ["https://blog.qianxi7988.me"]


# 全局配置实例
settings = Settings()


if __name__ == "__main__":
    # 测试配置是否正确加载
    print(f"DB_HOST: {settings.DB_HOST}")
    print(f"DB_PORT: {settings.DB_PORT}")
    print(f"DB_USER: {settings.DB_USER}")
    print(f"DB_NAME: {settings.DB_NAME}")
    print(f"Database URL (sync): {settings.database_url_sync}")
    print(f"Super Admin: {settings.SUPER_ADMIN_USERNAME}")
