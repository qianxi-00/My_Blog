"""
聊天 Pydantic 模型
"""

from datetime import datetime
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator


ChatRole = Literal["user", "assistant", "system"]


class ChatMessageBase(BaseModel):
    """聊天消息基础模型"""
    role: ChatRole = Field(..., description="角色: user, assistant, system")
    content: str = Field(..., min_length=1, description="消息内容")


class ChatMessageCreate(BaseModel):
    """发送消息请求模型"""
    session_id: Optional[str] = Field(None, description="会话 ID，为空则创建新会话")
    content: str = Field(..., min_length=1, max_length=5000, description="消息内容")
    enable_thinking: bool = Field(False, description="是否开启深度思考")
    enable_web_search: bool = Field(False, description="是否开启实时联网搜索")
    attachment_ids: List[str] = Field(default_factory=list, description="本轮附带的已就绪附件 ID 列表")


class ChatAttachmentResponse(BaseModel):
    """聊天多模态附件响应模型"""
    id: str
    session_id: Optional[str] = None
    scope: str = "chat"
    filename: str
    kind: str
    mime_type: str
    size_bytes: int
    parse_status: str = "pending"
    parse_engine: Optional[str] = None
    token_estimate: int = 0
    page_count: Optional[int] = None
    error_msg: Optional[str] = None
    is_ephemeral: bool = False
    expires_at: Optional[datetime] = None
    preview_url: str = ""
    created_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


class ChatAsrResponse(BaseModel):
    """语音转文字响应模型"""
    text: str
    model_used: str
    duration_ms: int = 0


class ChatMessageResponse(BaseModel):
    """聊天消息响应模型"""
    id: int
    session_id: Optional[str] = None
    role: str
    content: str
    thinking_content: Optional[str] = None
    tool_trace: Optional[List[Dict[str, Any]]] = None
    attachments: List[Dict[str, Any]] = Field(default_factory=list)
    token_usage: Optional[Dict[str, Any]] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class ChatSessionResponse(BaseModel):
    """聊天会话响应模型"""
    id: str
    title: Optional[str] = None
    is_ephemeral: bool = False
    expires_at: Optional[datetime] = None
    synced_to_admin: bool = False
    last_context_tokens: int = 0
    enable_thinking: bool = False
    enable_web_search: bool = False
    created_at: datetime
    updated_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


class MyChatSessionItem(BaseModel):
    """登录用户与小魄罗的永久同步会话列表项"""
    id: str
    title: Optional[str] = None
    message_count: int = 0
    is_ephemeral: bool = False
    expires_at: Optional[datetime] = None
    synced_to_admin: bool = False
    last_context_tokens: int = 0
    enable_thinking: bool = False
    enable_web_search: bool = False
    created_at: datetime
    updated_at: Optional[datetime] = None


class ChatSessionWithMessages(ChatSessionResponse):
    """包含消息的聊天会话响应模型"""
    messages: List[ChatMessageResponse] = Field(default_factory=list)


class PromptLabRequest(BaseModel):
    """Prompt 实验室请求模型"""
    prompt: str = Field(..., min_length=1, description="Prompt 内容")
    input_text: Optional[str] = Field(None, description="输入文本/变量")
    max_tokens: int = Field(1000, ge=1, le=4000, description="最大 token 数")
    temperature: float = Field(0.7, ge=0, le=2, description="温度参数")


class PromptLabResponse(BaseModel):
    """Prompt 实验室响应模型"""
    result: str = Field(..., description="AI 生成结果")
    prompt_tokens: int = Field(0, description="Prompt Token 数")
    completion_tokens: int = Field(0, description="生成 Token 数")
    total_tokens: int = Field(0, description="总 Token 数")


class PromptLabStreamRequest(BaseModel):
    """Prompt 实验室 SSE 流式试跑请求模型"""
    prompt: str = Field(..., min_length=1, max_length=20000, description="Prompt 模板或正文")
    input_text: Optional[str] = Field(None, max_length=20000, description="附加输入文本")
    variables: Dict[str, str] = Field(default_factory=dict, description="模板变量映射")
    enable_thinking: bool = Field(False, description="是否开启深度思考")
    temperature: float = Field(0.7, ge=0.0, le=2.0, description="温度参数")
    max_tokens: int = Field(1800, ge=64, le=8000, description="最大生成 token 数")


PromptOptimizeGoal = Literal["clarity", "structured", "concise", "agent"]


class PromptOptimizeRequest(BaseModel):
    """AI 提示词优化师 SSE 流式请求模型"""
    prompt: str = Field(..., min_length=1, max_length=20000, description="待优化的原始 Prompt")
    goal: PromptOptimizeGoal = Field("structured", description="优化目标: clarity / structured / concise / agent")
    context: Optional[str] = Field(None, max_length=4000, description="可选的使用场景或补充约束")


ChatSessionBucket = Literal[
    "today",
    "last_7_days",
    "last_30_days",
    "last_year",
    "older",
    "empty_or_untitled",
    "all",
]


class ChatSessionBatchDeleteRequest(BaseModel):
    """前台同步对话批量删除请求（仅限登录用户本人名下会话）"""
    session_ids: List[str] = Field(default_factory=list, description="勾选要删除的会话 ID 列表")
    bucket: Optional[ChatSessionBucket] = Field(
        None,
        description="按时间分组或无用条件批量清理：today / last_7_days / last_30_days / last_year / older / empty_or_untitled / all",
    )
    tz_offset_minutes: int = Field(
        480,
        ge=-720,
        le=840,
        description="客户端相对 UTC 的分钟偏移（默认 +480 即东八区 CST）",
    )


class ChatSessionBatchDeleteResponse(BaseModel):
    """前台同步对话批量删除响应"""
    deleted_count: int = 0
    deleted_ids: List[str] = Field(default_factory=list)
    message: str = "批量删除完成"


PaperCriticLens = Literal["mechanism", "reviewer2", "deslop", "blueprint"]


class PaperCriticStreamRequest(BaseModel):
    """论文/技术稿件四棱镜只读拆解 SSE 请求模型（严禁外部 URL 抓取，杜绝 SSRF）。"""

    model_config = ConfigDict(extra="forbid")

    content: Optional[str] = Field(
        None,
        max_length=12000,
        description="待拆解的技术稿件或论文节选正文（最多 12,000 字符）",
    )
    article_id: Optional[int] = Field(
        None,
        ge=1,
        description="站内已发布原创文章 ID（后端物理只读查正文）",
    )
    hotspot_id: Optional[int] = Field(
        None,
        ge=1,
        description="站内已发布热点/论文解读 ID（后端物理只读查正文）",
    )
    title: Optional[str] = Field(
        None,
        max_length=240,
        description="可选的稿件标题上下文",
    )
    lens: PaperCriticLens = Field(
        "mechanism",
        description="审视透镜: mechanism / reviewer2 / deslop / blueprint",
    )
    enable_thinking: bool = Field(False, description="是否开启深度思考")
    temperature: float = Field(0.4, ge=0.0, le=1.5, description="生成温度")
    max_tokens: int = Field(2600, ge=256, le=6000, description="最大生成 token 数")

    @model_validator(mode="after")
    def _validate_source(self) -> "PaperCriticStreamRequest":
        import re as _re

        if self.article_id is not None and self.hotspot_id is not None:
            raise ValueError("article_id 与 hotspot_id 不能同时传入，请只选择一个站内来源")

        cleaned = (self.content or "").strip()
        if cleaned and _re.fullmatch(r"https?://\S+", cleaned, flags=_re.IGNORECASE):
            raise ValueError("出于安全只读策略，不支持抓取外部 URL，请直接粘贴正文或选择站内已发布文章")

        if not cleaned and self.article_id is None and self.hotspot_id is None:
            raise ValueError("请粘贴待拆解正文（<= 12,000 字符），或传入站内已发布 article_id / hotspot_id")

        return self


