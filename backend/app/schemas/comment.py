"""
评论 Pydantic 模型
"""

from datetime import datetime
from typing import Optional, List

from pydantic import BaseModel, Field, EmailStr, ConfigDict


class CommentBase(BaseModel):
    """评论基础模型"""

    nickname: Optional[str] = Field(None, max_length=50, description="昵称（选填，不填则生成游客昵称）")
    email: Optional[EmailStr] = Field(None, description="邮箱（可选）")
    content: str = Field(..., min_length=1, max_length=2000, description="评论内容")


class CommentCreate(CommentBase):
    """创建评论请求模型"""

    parent_id: Optional[int] = Field(None, description="父评论 ID（回复）")


class CommentTargetCreate(CommentCreate):
    """通用目标评论请求模型（article / hotspot）"""

    target_type: str = Field(..., description="评论目标类型：article / hotspot")
    target_id: int = Field(..., ge=1, description="评论目标 ID")


class AdminReplyCreate(BaseModel):
    """管理员回复请求模型"""

    content: str = Field(..., min_length=1, max_length=2000, description="回复内容")


class CommentLikeRequest(BaseModel):
    """点赞请求"""

    pass  # 只需要评论 ID，由路径参数提供


class CommentReportRequest(BaseModel):
    """举报请求"""

    reason: str = Field(..., description="举报原因")
    description: Optional[str] = Field(None, max_length=500, description="补充说明")


class CommentUpdate(BaseModel):
    """更新评论内容请求"""
    content: str = Field(..., min_length=1, max_length=2000, description="评论内容")


class CommentResponse(BaseModel):
    """评论响应模型"""

    id: int
    article_id: Optional[int] = None
    target_type: str = "article"
    target_id: int
    parent_id: Optional[int] = None
    nickname: str
    avatar_url: Optional[str] = None
    content: str
    is_admin_reply: bool = False
    admin_display_name: Optional[str] = None  # 管理员回复时显示
    # 登录用户评论的身份字段（访客评论为 None，前端优先渲染这些）
    user_id: Optional[int] = None
    username: Optional[str] = None
    user_display_name: Optional[str] = None
    user_role: Optional[str] = None
    status: str
    like_count: int = 0
    is_reported: bool = False
    edited_at: Optional[datetime] = None
    created_at: datetime
    replies: List["CommentResponse"] = Field(default_factory=list)

    model_config = ConfigDict(from_attributes=True)


class CommentListResponse(BaseModel):
    """评论列表响应模型（含回复）"""

    total: int
    comments: List[CommentResponse]


class CommentPendingResponse(BaseModel):
    """待审核/被举报评论响应模型"""

    id: int
    article_id: Optional[int] = None
    article_title: Optional[str] = None  # 兼容旧前端字段
    target_type: str = "article"
    target_id: int
    target_title: Optional[str] = None
    parent_id: Optional[int] = None
    nickname: str
    email: Optional[str] = None
    avatar_url: Optional[str] = None
    content: str
    ip_address: Optional[str] = None
    status: str
    like_count: int = 0
    report_count: int = 0
    is_reported: bool = False
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class CommentReportResponse(BaseModel):
    """举报信息响应"""

    id: int
    comment_id: int
    reason: str
    description: Optional[str] = None
    status: str
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class ReportedCommentResponse(BaseModel):
    """被举报评论的详细响应"""

    comment: CommentPendingResponse
    reports: List[CommentReportResponse]


class CommentAdminStatsResponse(BaseModel):
    """管理员评论统计响应"""

    total: int = 0
    approved: int = 0
    pending: int = 0
    reported: int = 0


class CommentBatchRequest(BaseModel):
    """批量评论治理请求"""

    ids: List[int] = Field(..., min_length=1, max_length=200)
    action: str = Field(..., pattern="^(approve|delete|dismiss_reports)$")


class CommentBatchResponse(BaseModel):
    """批量评论治理响应"""

    action: str
    affected: int
    affected_ids: List[int] = Field(default_factory=list)
    not_found_ids: List[int] = Field(default_factory=list)
    message: str


# 解决循环引用
CommentResponse.model_rebuild()

