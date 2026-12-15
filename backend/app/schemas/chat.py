"""
聊天 Pydantic 模型
"""

from datetime import datetime
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field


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

