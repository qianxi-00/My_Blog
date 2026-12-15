"""热点选题库模型（高产方案 P0）

一张表存近半年可写的 AI 论文/项目选题，worker 从这里领任务。
表由 core/database.py 的 Base.metadata.create_all 自动补建，无需手工迁移。
"""
from __future__ import annotations

from datetime import date, datetime
from typing import Optional

from sqlalchemy import Date, DateTime, Integer, Numeric, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..core.database import Base


class HotspotTopicBank(Base):
    __tablename__ = "hotspot_topic_bank"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="arxiv_list")
    external_id: Mapped[str] = mapped_column(String(64), nullable=False, unique=True, index=True)
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    abstract: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    url: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    published_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    categories: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    topic_genre: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    score: Mapped[float] = mapped_column(Numeric(6, 2), nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(12), nullable=False, default="pending", index=True)
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    # v2 教学路径与技术深度分字段（可空后加列）
    series_key: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    lesson_order: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    syllabus_json: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    tech_depth_score: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)


class HotspotGenJob(Base):
    __tablename__ = "hotspot_gen_jobs"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    topic_id: Mapped[int] = mapped_column(Integer, nullable=False, unique=True, index=True)
    status: Mapped[str] = mapped_column(String(12), nullable=False, default="pending", index=True)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    next_retry_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    worker: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    scheduled_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, index=True)
    started_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    finished_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    hotspot_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)


class HotspotReworkJob(Base):
    """独立精修与回炉队列（承载待精修草稿、人工定向精修/彻底回炉与闲时历史旧文翻新，不污染日配额）"""

    __tablename__ = "hotspot_rework_jobs"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    hotspot_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, index=True)
    topic_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    # auto_polish_draft | admin_polish | admin_full_rework | legacy_auto_polish
    mode: Mapped[str] = mapped_column(String(24), nullable=False, default="admin_polish")
    priority: Mapped[int] = mapped_column(Integer, nullable=False, default=5)
    # pending | running | done | failed
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending", index=True)
    instruction: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    draft_md: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    plan_json: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    publish_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    before_score: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    after_score: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    next_retry_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    worker: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now, nullable=False)
    started_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    finished_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
