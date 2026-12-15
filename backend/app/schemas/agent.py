"""
Agent AI 助手 Pydantic 模型
"""

from datetime import datetime
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field


AgentRole = Literal["user", "assistant", "system", "tool"]
AgentSessionSource = Literal["admin", "frontend_sync", "community_chat"]


class AgentChatRequest(BaseModel):
    """Agent 聊天请求"""
    session_id: Optional[str] = Field(None, description="会话 ID，为空则创建新会话")
    content: str = Field(..., min_length=1, max_length=20000, description="消息内容")
    enable_thinking: bool = Field(False, description="是否开启深度思考（默认关闭）")
    enable_web_search: bool = Field(False, description="是否开启受控只读联网搜索（默认关闭）")
    attachment_ids: List[str] = Field(default_factory=list, description="本轮关联的已解析附件 ID 列表")


class AgentMessageResponse(BaseModel):
    """Agent 消息响应"""
    id: int
    session_id: str
    role: str
    content: Optional[str] = None
    tool_calls: Optional[Any] = None
    tool_call_id: Optional[str] = None
    tool_name: Optional[str] = None
    thinking_content: Optional[str] = None
    tool_trace: Optional[List[Dict[str, Any]]] = None
    attachments: List[Dict[str, Any]] = Field(default_factory=list)
    token_usage: Optional[Dict[str, Any]] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class AgentSessionResponse(BaseModel):
    """Agent 会话响应（统一支持后台会话、管理员前台同步会话与社区只读审计会话）"""
    id: str
    title: Optional[str] = None
    created_at: datetime
    updated_at: Optional[datetime] = None
    message_count: int = 0
    source: AgentSessionSource = "admin"
    is_read_only_audit: bool = False
    last_context_tokens: int = 0
    enable_thinking: bool = False
    enable_web_search: bool = False
    owner_user_id: Optional[int] = None
    owner_username: Optional[str] = None
    owner_display_name: Optional[str] = None
    linked_chat_session_id: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class AgentSessionRename(BaseModel):
    """会话重命名请求（2026-09-30 补）"""
    title: str = Field(..., min_length=1, max_length=100, description="新会话名")


class AgentSessionWithMessages(AgentSessionResponse):
    """包含消息的 Agent 会话响应"""
    messages: List[AgentMessageResponse] = []


class InternalWebSearchRequest(BaseModel):
    """沙箱内网受控只读联网搜索请求"""
    query: str = Field(..., min_length=1, max_length=500)
    count: int = Field(6, ge=1, le=10)


class InternalWebFetchRequest(BaseModel):
    """沙箱内网受控只读网页抓取请求"""
    url: str = Field(..., min_length=8, max_length=2000)


AgentSessionBucket = Literal[
    "today",
    "last_7_days",
    "last_30_days",
    "last_year",
    "older",
    "empty_or_untitled",
    "all",
]


class AgentSessionBatchDeleteRequest(BaseModel):
    """后台工作台批量删除会话请求（支持勾选 ID 列表或按时间桶一键清理，绝不触碰社区只读会话）"""
    session_ids: List[str] = Field(default_factory=list, description="勾选要删除的会话 ID 列表")
    bucket: Optional[AgentSessionBucket] = Field(
        None,
        description="按时间分组或无用条件批量清理：today / last_7_days / last_30_days / last_year / older / empty_or_untitled / all",
    )
    tz_offset_minutes: int = Field(
        480,
        ge=-720,
        le=840,
        description="客户端相对 UTC 的分钟偏移（默认 +480 即东八区 CST）",
    )


class AgentSessionBatchDeleteResponse(BaseModel):
    """后台工作台批量删除会话响应"""
    deleted_count: int = 0
    deleted_ids: List[str] = Field(default_factory=list)
    skipped_ids: List[str] = Field(default_factory=list)
    message: str = "批量删除完成"


