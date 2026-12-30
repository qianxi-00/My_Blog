"""
每日热点 Pydantic 模型
"""

from datetime import date, datetime
from decimal import Decimal
from typing import Optional, List, Dict, Any

from pydantic import BaseModel, Field, ConfigDict


class HotTopicSourceResponse(BaseModel):
    id: int
    source_type: str
    source_name: str
    source_domain: Optional[str] = None
    source_url: str
    original_title: Optional[str] = None
    published_at: Optional[datetime] = None
    content_snippet: Optional[str] = None
    quality_score: Decimal = Decimal("0")
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class SeriesLessonItem(BaseModel):
    id: int
    title: str
    slug: str
    lesson_order: Optional[int] = None
    difficulty_level: Optional[str] = None


class HotTopicSeriesInfo(BaseModel):
    series_key: str
    series_title: str
    total_lessons: int = 0
    published_count: int = 0
    current_order: Optional[int] = None
    lessons: List[SeriesLessonItem] = Field(default_factory=list)
    prev_lesson: Optional[SeriesLessonItem] = None
    next_lesson: Optional[SeriesLessonItem] = None


class RelatedHotspotItem(BaseModel):
    id: int
    title: str
    slug: str
    primary_category: Optional[str] = None
    topic_tag: Optional[str] = None


class LearningPathItem(BaseModel):
    series_key: str
    title: str
    subtitle: Optional[str] = None
    description: Optional[str] = None
    phase: str = "phase1"
    phase_label: str = "一期"
    difficulty_level: Optional[str] = None
    beginner_friendly: bool = False
    primary_category: Optional[str] = None
    total_lessons: int = 0
    published_count: int = 0
    completed: bool = False
    lessons: List[SeriesLessonItem] = Field(default_factory=list)


class LearningPathOverview(BaseModel):
    phase: str = "phase1"
    total_tracks: int = 0
    total_lessons: int = 0
    published_lessons: int = 0
    phase1_completed: bool = False
    tracks: List[LearningPathItem] = Field(default_factory=list)


class HotTopicListItem(BaseModel):
    id: int
    topic_date: date
    title: str
    slug: str
    summary: Optional[str] = None
    heat_score: Decimal = Decimal("0")
    status: str
    primary_category: Optional[str] = None
    # 十六期：LLM 归一主题标签（归档页按主题分组用）
    topic_tag: Optional[str] = None
    series_key: Optional[str] = None
    series_title: Optional[str] = None
    lesson_order: Optional[int] = None
    difficulty_level: Optional[str] = None
    review_score: Optional[int] = None
    published_at: Optional[datetime] = None
    article_id: Optional[int] = None
    comment_count: int = 0
    source_count: int = 0
    tags: List[str] = Field(default_factory=list)
    source_type: Optional[str] = None
    source_types: List[str] = Field(default_factory=list)
    source_domains: List[str] = Field(default_factory=list)
    created_at: Optional[datetime] = None


class HotTopicDetailResponse(BaseModel):
    id: int
    topic_date: date
    title: str
    slug: str
    summary: Optional[str] = None
    analysis_md: Optional[str] = None
    key_points_json: Optional[Dict[str, Any]] = None
    heat_score: Decimal = Decimal("0")
    status: str
    primary_category: Optional[str] = None
    topic_tag: Optional[str] = None
    series_key: Optional[str] = None
    series_title: Optional[str] = None
    lesson_order: Optional[int] = None
    difficulty_level: Optional[str] = None
    review_score: Optional[int] = None
    series_info: Optional[HotTopicSeriesInfo] = None
    related_hotspots: List[RelatedHotspotItem] = Field(default_factory=list)
    published_at: Optional[datetime] = None
    article_id: Optional[int] = None
    comment_count: int = 0
    source_count: int = 0
    source_type: Optional[str] = None
    source_types: List[str] = Field(default_factory=list)
    source_domains: List[str] = Field(default_factory=list)
    tags: List[str] = Field(default_factory=list)
    sources: List[HotTopicSourceResponse] = Field(default_factory=list)
    rendered_html: Optional[str] = None
    toc: List[Dict[str, Any]] = Field(default_factory=list)
    prev: Optional[Dict[str, Any]] = None
    next: Optional[Dict[str, Any]] = None
    created_at: datetime
    updated_at: datetime


class HotTopicFacetCount(BaseModel):
    name: str
    count: int


class HotTopicArchiveCount(BaseModel):
    month: str
    count: int


class HotTopicMetaResponse(BaseModel):
    total_published: int = 0
    featured_ids: List[int] = Field(default_factory=list)
    category_counts: List[HotTopicFacetCount] = Field(default_factory=list)
    topic_tag_counts: List[HotTopicFacetCount] = Field(default_factory=list)
    tag_counts: List[HotTopicFacetCount] = Field(default_factory=list)
    source_type_counts: List[HotTopicFacetCount] = Field(default_factory=list)
    source_domain_counts: List[HotTopicFacetCount] = Field(default_factory=list)
    archive_month_counts: List[HotTopicArchiveCount] = Field(default_factory=list)


class HotTopicSourceCreateInput(BaseModel):
    source_type: str = Field("manual", description="rss/api/manual")
    source_name: str = Field(..., min_length=1, max_length=100)
    source_url: str = Field(..., min_length=1, max_length=1000)
    source_domain: Optional[str] = Field(None, max_length=120)
    original_title: Optional[str] = Field(None, max_length=300)
    published_at: Optional[datetime] = None
    content_snippet: Optional[str] = None
    quality_score: Optional[float] = Field(None, ge=0)


class HotTopicCreateRequest(BaseModel):
    topic_date: date
    title: str = Field(..., min_length=1, max_length=220)
    slug: str = Field(..., min_length=1, max_length=220)
    summary: Optional[str] = None
    analysis_md: Optional[str] = None
    key_points_json: Optional[Dict[str, Any]] = None
    heat_score: Optional[float] = Field(0, ge=0)
    primary_category: Optional[str] = Field(None, max_length=50)
    tag_names: List[str] = Field(default_factory=list)
    sources: List[HotTopicSourceCreateInput] = Field(default_factory=list)
    status: str = Field("draft", description="draft/published/hidden/scheduled")
    published_at: Optional[datetime] = None
    auto_publish: bool = False
    upsert_strategy: str = Field("error", description="error/update")


class HotTopicUpdateRequest(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=220)
    summary: Optional[str] = None
    analysis_md: Optional[str] = None
    key_points_json: Optional[Dict[str, Any]] = None
    heat_score: Optional[float] = Field(None, ge=0)
    primary_category: Optional[str] = Field(None, max_length=50)
    tag_names: Optional[List[str]] = None
    status: Optional[str] = Field(None, description="draft/published/hidden/scheduled")
    published_at: Optional[datetime] = None


class HotspotSourceInput(BaseModel):
    source_type: str = Field("rss", description="rss/api/manual")
    source_name: str
    source_url: str
    source_domain: Optional[str] = None


class HotTopicTaskRunRequest(BaseModel):
    topic_date: Optional[date] = None
    auto_publish: bool = False
    sources: Optional[List[HotspotSourceInput]] = None


class HotTopicTaskRunResponse(BaseModel):
    job_id: int
    status: str
    source_count: int
    candidate_count: int
    selected_count: int
    created_topic_ids: List[int]
    errors: List[str] = Field(default_factory=list)


class HotFetchJobResponse(BaseModel):
    id: int
    run_date: date
    trigger_mode: str
    status: str
    source_count: int
    candidate_count: int
    selected_count: int
    error_message: Optional[str] = None
    started_at: datetime
    finished_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


class HotTopicPublishRequest(BaseModel):
    published_at: Optional[datetime] = None


class HotTopicDomainCount(BaseModel):
    domain: str
    count: int


class HotTopicSeriesCount(BaseModel):
    slug: str
    title: str
    count: int


class HotTopicAdminStatsResponse(BaseModel):
    total: int = 0
    published: int = 0
    scheduled: int = 0
    draft: int = 0
    hidden: int = 0
    today_published: int = 0
    curriculum_count: int = 0
    avg_review_score: Optional[float] = None
    categories: List[HotTopicFacetCount] = Field(default_factory=list)
    source_domains: List[HotTopicDomainCount] = Field(default_factory=list)
    series: List[HotTopicSeriesCount] = Field(default_factory=list)


class HotTopicBatchRequest(BaseModel):
    ids: List[int] = Field(..., min_length=1, max_length=200)
    action: str = Field(..., pattern="^(publish|hide|draft|delete)$")


class HotTopicBatchResponse(BaseModel):
    action: str
    affected: int
    affected_ids: List[int] = Field(default_factory=list)
    not_found_ids: List[int] = Field(default_factory=list)
    message: str

