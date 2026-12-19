"""
轻量极客表情反应模型（Geek Emoji Reactions）
支持文章（article）、热点精读（hotspot）、论坛讨论（forum_thread）四类表情反应。
隐私红线：actor_hash 仅存 SHA-256 脱敏摘要，绝不落明文 IP。
"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import DateTime, Index, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..core.database import Base

REACTION_TARGET_TYPES: tuple[str, ...] = ("article", "hotspot", "forum_thread")
REACTION_TYPES: tuple[str, ...] = ("fire", "brain", "tool", "bulb")


class ContentReaction(Base):
    """全站内容轻量表情反应表"""

    __tablename__ = "content_reactions"
    __table_args__ = (
        UniqueConstraint(
            "target_type",
            "target_id",
            "reaction_type",
            "actor_hash",
            name="uq_content_reactions_target_actor",
        ),
        Index("ix_content_reactions_target", "target_type", "target_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    target_type: Mapped[str] = mapped_column(String(24), nullable=False)
    target_id: Mapped[int] = mapped_column(Integer, nullable=False)
    reaction_type: Mapped[str] = mapped_column(String(16), nullable=False)
    actor_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now, nullable=False)
