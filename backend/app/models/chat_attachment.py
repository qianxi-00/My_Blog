"""
聊天与后台 Agent 多模态附件模型
支持图片 / PDF（PaddleOCR-VL-1.8）、文档/代码（本地直读）、音频（硅基流动免费双 ASR），
以及匿名访客 24 小时临时过期物理清理。
"""

from datetime import datetime
from typing import Optional
import uuid

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from ..core.database import Base


def generate_uuid() -> str:
    """生成 UUID 字符串"""
    return str(uuid.uuid4())


class ChatAttachment(Base):
    """AI 对话多模态附件表（前台 DesktopPet 与后台 /admin/ai-agent 共用）"""

    __tablename__ = "chat_attachments"

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=generate_uuid,
    )
    session_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        nullable=True,
        index=True,
    )
    # "chat" | "agent"
    scope: Mapped[str] = mapped_column(
        String(16),
        default="chat",
        nullable=False,
    )
    user_id: Mapped[Optional[int]] = mapped_column(
        Integer,
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    owner_ip: Mapped[Optional[str]] = mapped_column(
        String(64),
        nullable=True,
        index=True,
    )
    # "image" | "pdf" | "document" | "audio"
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(120), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    storage_path: Mapped[str] = mapped_column(String(500), nullable=False)
    public_url: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)

    # "pending" | "running" | "ready" | "failed"
    parse_status: Mapped[str] = mapped_column(
        String(20),
        default="pending",
        nullable=False,
    )
    parse_engine: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    extracted_text: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    token_estimate: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    page_count: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    error_msg: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    is_ephemeral: Mapped[bool] = mapped_column(
        Boolean,
        default=False,
        nullable=False,
        index=True,
    )
    expires_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime,
        nullable=True,
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime,
        default=func.now(),
        nullable=False,
    )

    def __repr__(self) -> str:
        return (
            f"<ChatAttachment(id='{self.id}', kind='{self.kind}', "
            f"status='{self.parse_status}', ephemeral={self.is_ephemeral})>"
        )
