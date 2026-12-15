"""
管理后台 Agent 服务（100% 物理级只读 Agentic-SAG2 版）
优先代理至独立只读沙箱容器 qianxi-agent-sandbox（Claude Agent SDK），
沙箱不可达时自动降级至进程内纯只读 SAG2 工具循环。
"""

from .service import AgentService

__all__ = ["AgentService"]
