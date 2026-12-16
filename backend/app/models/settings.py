"""
站点配置模型
"""

from datetime import datetime
from typing import Optional

from sqlalchemy import String, DateTime, Text, Enum, func
from sqlalchemy.orm import Mapped, mapped_column

from ..core.database import Base


class SiteSetting(Base):
    """站点配置表"""
    
    __tablename__ = "site_settings"
    
    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    
    key: Mapped[str] = mapped_column(String(50), unique=True, nullable=False, index=True)
    value: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    
    type: Mapped[str] = mapped_column(
        Enum("string", "json", "number", "boolean", name="setting_type_enum"),
        nullable=False,
        default="string"
    )
    
    description: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime,
        default=func.now(),
        onupdate=func.now(),
        nullable=True
    )
    
    def __repr__(self) -> str:
        return f"<SiteSetting(key='{self.key}', type='{self.type}')>"


LEGACY_DOMAIN_WHITELIST = "gmail.com,163.com,126.com,qq.com,icloud.com,foxmail.com"

# 预置配置项常量
DEFAULT_SETTINGS = [
    {"key": "site_title", "value": "DevLog", "type": "string", "description": "站点标题"},
    {"key": "site_description", "value": "记录技术与生活的点滴", "type": "string", "description": "站点描述"},
    {"key": "admin_avatar", "value": "", "type": "string", "description": "管理员头像 URL"},
    {"key": "admin_bio", "value": "专注 AI 技术分享与博客系统维护", "type": "string", "description": "管理员简介"},
    {"key": "contact_email", "value": "qianxi0725@foxmail.com", "type": "string", "description": "联系邮箱"},
    {"key": "contact_wechat", "value": "k1964055097", "type": "string", "description": "微信号"},
    {"key": "contact_github", "value": "https://github.com/qianxi-00", "type": "string", "description": "GitHub 链接"},
    {"key": "contact_qq", "value": "1964055097", "type": "string", "description": "QQ 号"},
    {"key": "contact_bilibili", "value": "https://space.bilibili.com/1512128202?spm_id_from=333.1007.0.0", "type": "string", "description": "B站链接"},
    {"key": "contact_douyin", "value": "ck1964055097", "type": "string", "description": "抖音号"},
    # 2026-09-24 用户系统：注册开关（缺省开启；管理后台通过 PUT /settings/user_registration_enabled 改）
    # type 必须是 Enum 合法值 "boolean"（写 "bool" 会在 SQLAlchemy Enum 校验时 LookupError）
    {"key": "user_registration_enabled", "value": "true", "type": "boolean", "description": "开放用户注册"},
    # 2026-09-26 二期：邮箱认证（注册/重置密码强制；type 用 Enum 合法的 "boolean"）
    {"key": "email_verification_required", "value": "true", "type": "boolean", "description": "注册需要邮箱验证码验证"},
    {"key": "email_domain_whitelist", "value": "", "type": "string", "description": "允许的邮箱域名（逗号分隔；留空表示允许所有合法邮箱域名）"},
    {"key": "email_domain_blacklist", "value": "", "type": "string", "description": "禁止的邮箱域名（逗号分隔）"},
]
