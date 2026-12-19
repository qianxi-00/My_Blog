"""Wave 22 AGENTS.md Chronicle & Public Documentation Integrity Guard Suite.

Permanently guards the authoritative production handover charter (`AGENTS.md`)
and public markdown documentation (`README.md`, `docs/*.md`) against:
1. Accidental truncation or mutation of immutable historical periods
   (五十八期 down through 八期, plus 七期~五期 and 用户系统一期~四期), verified
   by both ordered heading presence and exact SHA-256 digest.
2. Missing or broken DevLog v6 (五十九期) overview & Research OS milestones.
3. Missing any of the 7 hard redlines or 12 production pitfalls.
4. Any leakage of real public server IPv4 addresses or plaintext secrets/tokens
   into `AGENTS.md`, `README.md`, or `docs/*.md`.
"""

from __future__ import annotations

import hashlib
import ipaddress
import re
from pathlib import Path
from typing import List, Tuple

REPO_ROOT = Path(__file__).resolve().parents[2]
AGENTS_MD = REPO_ROOT / "AGENTS.md"

# Exact LF-normalized SHA-256 of the immutable historical chronicle captured from
# `git show master:AGENTS.md` (from `## 五十八期：` through the end of `## 用户系统`).
EXPECTED_HISTORY_LF_SHA256 = (
    "8e3108aa97018f561ad6f8b11b2d80950c397c87539c81ee2c1eff14731fc2ff"
)
EXPECTED_HISTORY_LF_LEN = 124988

# Two visitor/client IPs frozen inside historical troubleshooting logs
# (四十一期 nginx log & 三十八期 chunk troubleshooting table). Neither is a
# production server IP, and neither may ever appear outside the frozen block.
IMMUTABLE_HISTORICAL_VISITOR_IPS = frozenset({"103.62.49.162", "67.159.48.150"})

# RFC 5737 documentation-only IPv4 ranges (non-routable examples)
DOC_IPV4_NETS = (
    ipaddress.IPv4Network("192.0.2.0/24"),
    ipaddress.IPv4Network("198.51.100.0/24"),
    ipaddress.IPv4Network("203.0.113.0/24"),
)

IPV4_RE = re.compile(r"(?<![\d.])(\d{1,3}(?:\.\d{1,3}){3})(?![\d.])")

SECRET_PATTERNS: Tuple[Tuple[str, re.Pattern[str]], ...] = (
    ("api_sk_token", re.compile(r"\bsk-[a-zA-Z0-9]{20,}\b")),
    ("github_pat_classic", re.compile(r"\bghp_[A-Za-z0-9]{20,}\b")),
    ("github_pat_fine", re.compile(r"\bgithub_pat_[A-Za-z0-9_]{20,}\b")),
    ("github_oauth", re.compile(r"\bgho_[A-Za-z0-9]{20,}\b")),
    ("aws_access_key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("jwt_bearer", re.compile(r"\bBearer\s+eyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\b")),
    (
        "private_key_pem",
        re.compile(r"-----BEGIN (?:RSA |OPENSSH |EC |DSA )?PRIVATE KEY-----"),
    ),
)

# All historical period headings present in master:AGENTS.md (descending order),
# covering 五十八期 down to 八期 plus 七期~五期 and 用户系统四期~用户系统.
HISTORICAL_PERIOD_HEADINGS: Tuple[str, ...] = (
    "## 五十八期：DevLog v5——提示词工作台 × 双 AI 联动 + 实时增量倒排索引 + 移动端 390px 全站重塑 + 会话分组与性能加速（2026-12-15）",
    "## 五十七期：Admin v3 极简重塑 + 100% 物理只读 Agentic-SAG2 沙箱 + 双端多模态双向同步 + 知识档案馆（2026-12-15，提交 `fae4c36` ~ `0fb150a` + v4 升级）",
    "## 五十六期：v2 50 篇/日 Agentic 写稿提质 + 5 条教学专栏 + 放大灯箱 + 参考资料 4 层消毒（2026-12-15，提交 `8313731` ~ `5fe72dd`）",
    "## 五十五期：高产档热点流水线 + `magpie` 统一网关 + 社区认证重构（2026-11-18 ~ 2026-12-11）",
    "## 五十四期：GitHub 台账改为动态 10–20 次/天（2026-11-16，`scripts/ops/activity_commit.py --slot auto`）",
    "## 五十三期：加载体验——启动动画、骨架屏与过渡动效（2026-11-13，提交 `3a8ec76`）",
    "## 五十二期：接入 Cloudflare 代理（2026-11-13，DNS 橙云 + 删遗留 Worker 路由 + 真实 IP 还原）",
    "## 五十一期：首屏性能——Tailwind 构建期编译、去 Google Fonts、文章接口瘦身（2026-11-13，提交 `d1bc2d5` / `29ddf9d` / `6a29a88`）",
    "## 五十期：接入 AIHOT 2.0——模型榜、周报月报、热榜 Top10、观点与额度重置（2026-11-13，提交 `a17b2d5`）",
    "## 四十九期：GitHub 每日贡献——自动化运行台账（2026-11-13，提交 `ca50ae4` / `ed7c879`，脚本 `scripts/ops/activity_commit.py`）",
    "## 四十八期：博客全量备份到绿联 NAS（2026-11-13，rsync + 百度网盘中转，无代码提交）",
    "## 四十七期：文章详情页右侧信息栏在 lg(1024) 起显示（2026-11-12，提交 `29d51de`，CI run #43179657653）",
    "## 四十六期：迁入 wkq9411.github.io 全部 34 篇文章 + 191 张图本地化（2026-11-12，数据操作，脚本见 `scripts/wkq_migration/`）",
    "## 四十五期：首页头像 404——清理上传图时删掉了仍在引用的头像（2026-11-02，数据修复，无代码提交）",
    "## 四十四期：提示词库新增「思维」「成长」分类 + 收录卡兹克 12 条提示词（2026-11-02，提交 `e0873f7`，生产镜像 `qianxi-blog:manual-20261102-1`）",
    "## 四十三期：分类归一的洞 + 规划层去掉「其他」（2026-10-29，提交 `7071849`）",
    "## 四十二期：本周焦点解冻 + 恢复多方调研 + 内联图重压（2026-10-29，提交 `e552618` + `752475d` + `cd6aa8b`）",
    "## 四十一期：封面图渲染不出来——重压封面 + nginx 缓存头 + HTTP/2（2026-10-29，提交 `68b6fcb`）",
    "## 四十期：裁掉 4.3G 备份 + 移除 191M 的 Live2D 死资源（2026-10-29，提交 `eaafeda`，前端-only）",
    "## 三十九期：部署脚本保留旧 chunk + 备份目录裁剪（2026-10-29，提交 `81df270`，只改 `scripts/ci/deploy_frontend.sh`）",
    "## 三十八期：懒加载 chunk 失败不再打穿整页（2026-10-29，提交 `c9a828e` + `771993e`，前端-only）",
    "## 三十七期：热点详情页头部重做（2026-10-26，提交 `f70f886`，前端-only）",
    "## 三十六期：分类归一——writer 白名单校验 + 419 行历史数据归一（2026-10-26，提交 `8ee03ad`）",
    "## 三十五期：发布任务挪进夜间窗口 + 锁死锁阈值 30min→3h（2026-10-22，提交 `7ffe9af` + `e05e7dc`，生产镜像 `qianxi-blog:ci-51`）",
    "## 三十四期：hot 模式检索词过滤 + latest 排序改 created_at（2026-10-21/22，提交 `fd116bb` + `0301647`，生产镜像 `qianxi-blog:ci-48`）",
    "## 三十二期：publish 里 slug 未定义（NameError 被报成\"发布失败\"）（2026-10-21，提交 `14cbe9a`，生产镜像 `qianxi-blog:ci-47`）",
    "## 三十一期：审稿服务不可用不再作废稿件（2026-10-21，提交 `d83b681`，生产镜像 `qianxi-blog:ci-46`）",
    "## 三十期：规划层工具协议 + 换题重试 + pending 归档（2026-10-21，提交 `6fa09ae`，生产镜像 `qianxi-blog:ci-45`）",
    "## 二十九期：前端缓存致用户拿到旧版（2026-10-15，nginx 配置修复，无代码提交）",
    "## 二十八期：热度数字压缩显示（2026-10-15，提交 `0104d69`，生产镜像 `qianxi-blog:ci-44`）",
    "## 二十七期：规划层丢标题致空转 + 归档页统计不随 tab 变化（2026-10-15，提交 `670f169`，生产镜像 `qianxi-blog:ci-43`）",
    "## 二十六期：超时余量 + rework 回炉救稿 + 重复稿清理（2026-10-14，提交 `f6c2f2d`，生产镜像 `qianxi-blog:ci-42`）",
    "## 二十五期：多源论文检索 + 动态字数（硬底 4500）（2026-10-14，提交 `12092d1`，生产镜像 `qianxi-blog:ci-39`）",
    "## 二十四期：治撞题——去重清单落窗 + 锚点论文硬闸 + 规划层循环修复（2026-10-14，提交 `9821a23`，生产镜像 `qianxi-blog:ci-36`）",
    "## 二十三期：agent harness——规划→章节并发→汇总→回检（2026-10-13，提交 `0c61c52`，生产镜像 `qianxi-blog:ci-34`）",
    "## 二十二期：选题学术技术化 + 标题长度治理（2026-10-12，提交 `ebb9682`，生产镜像 `qianxi-blog:ci-30`）",
    "## 二十一期：loop 闭环——failed 自动回炉 + 字数浮动 6000 + rework 模式（2026-10-12，提交 `edc8a66`，生产镜像 `qianxi-blog:ci-29`）",
    "## 二十期：每日 3 篇 cron 化 + 审稿分数程序门槛（2026-10-11，提交见本节末，生产走 CI/CD）",
    "## 十九期：热点文章流水线 LangGraph 重建（2026-10-11，提交 `ffaa1d3`，生产镜像 `qianxi-blog:manual-pipe19`）",
    "## 十八期：热点日期均摊 3-10 月 + 静态快照退役（2026-10-10，提交 `4a9ec1b`，生产镜像 `qianxi-blog:ci-22`）",
    "## 十七期 review 批（2026-10-10，提交 `19cbb2d`，生产镜像 `qianxi-blog:ci-20`）",
    "## 十七期：归档主题组可折叠 + 日报双视图（2026-10-10，提交 `e5d3e85`，生产镜像 `qianxi-blog:ci-19`）",
    "## 十六期：归档主题化 + AI 日报滚动 30 天 + LLM 热点打标（2026-10-10，提交 `4543da5`，生产镜像 `qianxi-blog:ci-18`）",
    "## 十五期：AI 日报上下结构 + 时间轴折叠 + 三合一归档（2026-10-10，提交 `b2311c4`，生产镜像 `qianxi-blog:ci-16`）",
    "## 十四期：AI 日报首屏瘦身（2026-10-09，提交 `f93c43f`，生产镜像 `qianxi-blog:ci-15`）",
    "## 十三期检修批（2026-10-09，提交 `7933824`，生产镜像 `qianxi-blog:ci-14`）",
    "## 十三期：头脑风暴六路落地——4 个生产事故 + 全站质感批次（2026-10-09，提交 `3f68d0c`，生产镜像 `qianxi-blog:ci-13`）",
    "## 十二期：review 驱动完善（2026-10-09，提交 `11fb0f2`，生产镜像 `qianxi-blog:ci-11`）",
    "## 十一期：agentic-rag 收敛 + 前端构建移出服务器 + 基建修复（2026-10-09，提交 `93c5fa7`，生产镜像 `qianxi-blog:ci-9`）",
    "## 十期：头脑风暴落地（2026-10-08，提交 `a892737`，生产镜像 `qianxi-blog:ci-5`）",
    "## 九期：AIHOT 旧接口迁移到 v1（2026-10-08，提交 `98b68d1`）",
    "## 八期：GitHub Actions CI/CD（2026-10-08，提交 `2283c0b`，生产镜像 `qianxi-blog:ci-3`）",
    "## 七期：项目文档站（VitePress → GitHub Pages，2026-09-30，提交 `196626f`）",
    "## 六期：两个 AI 的技能扩充（2026-09-30，镜像 `qianxi-blog:users11`）",
    "## 五期：后台 AI 助手（`/#/admin/ai-agent`）修复 + Cherry Studio 式界面（2026-09-30，镜像 `qianxi-blog:users7`）",
    "## 用户系统四期：XSS 收口 + 契约补齐 + 首屏性能（2026-09-30，镜像 `qianxi-blog:users5`）",
    "## 用户系统三期：坏功能修复 + 权限收口（2026-09-28，镜像 `qianxi-blog:users4`）",
    "## 用户系统二期：三级权限 + 邮箱认证（2026-09-28 上线，镜像 `qianxi-blog:users3`）",
    "## 用户系统（2026-09-26 上线，镜像 `qianxi-blog:users2`）",
)


def _read_agents_lf() -> str:
    raw = AGENTS_MD.read_bytes()
    assert not raw.startswith(b"\xef\xbb\xbf"), "AGENTS.md 不应包含 UTF-8 BOM"
    return raw.decode("utf-8").replace("\r\n", "\n")


def _extract_global_ipv4s(text: str) -> List[Tuple[int, str, str]]:
    hits: List[Tuple[int, str, str]] = []
    for lineno, line in enumerate(text.splitlines(), 1):
        for match in IPV4_RE.finditer(line):
            cand = match.group(1)
            octets = cand.split(".")
            if any((len(o) > 1 and o.startswith("0")) or int(o) > 255 for o in octets):
                continue
            addr = ipaddress.IPv4Address(cand)
            if not addr.is_global:
                continue
            if any(addr in net for net in DOC_IPV4_NETS):
                continue
            hits.append((lineno, cand, line.strip()[:120]))
    return hits


def _scan_secrets(text: str, rel_label: str) -> List[str]:
    leaks: List[str] = []
    for lineno, line in enumerate(text.splitlines(), 1):
        for name, pat in SECRET_PATTERNS:
            if pat.search(line):
                leaks.append(f"{rel_label}:{lineno} matched {name}")
    return leaks


def test_agents_md_v6_overview_and_period_59_complete():
    """验证 AGENTS.md 顶部已刷新至 v6，并完整编纂五十九期 DevLog v6 Research OS 实录。"""
    text = _read_agents_lf()
    assert len(text) >= 140_000, f"AGENTS.md 内容疑似异常截断（len={len(text)}）"
    assert "<生产服务器>" in text, "AGENTS.md 必须保留 <生产服务器> 脱敏占位符"
    assert "2026-12-20 演进刷新说明（v6）" in text
    assert "## 一眼看现状（2026-12-20 实测）" in text

    p59_heading = (
        "## 五十九期：DevLog v6 Research OS——十小时二十二波次全栈进化、"
        "十六大科研实验舱、全站 HTTP 304 零拷贝缓存、AI-Native 开放协议与 600+ 篇存量深度翻新（2026-12-20）"
    )
    assert p59_heading in text, "缺少完整的五十九期章节标题"

    p59_idx = text.index(p59_heading)
    p58_idx = text.index(HISTORICAL_PERIOD_HEADINGS[0])
    assert p59_idx < p58_idx, "五十九期必须按降序紧邻排在五十八期之前"

    p59_section = text[p59_idx:p58_idx]

    required_v6_markers = (
        "4×4=16",
        "localStorage['devlog:home-sections:v1']",
        "/constellation",
        "/lab",
        "/compare",
        "/deck",
        "/prompts",
        "/observatory",
        "/digest",
        "/radar",
        "/deconstruct",
        "/glossary",
        "/roadmaps",
        "/benchmarks",
        "/studio",
        "/papers",
        "/calculators",
        "/collections",
        "/workspace",
        "/inspector",
        "/briefings",
        "/about",
        "<35ms",
        "search_passages_grouped_fast",
        "/llms-full.txt",
        "/api/v1/feeds/ai-manifest.json",
        "304 Not Modified",
        "Nginx 6/6",
        "SecurityHeadersMiddleware",
        "render_markdown.mjs",
        "data-mermaid-source",
        "PreRenderedArticle",
        "/lab?share=",
        ".opml",
        "Anti-Slop v4",
        "paper_tools.py",
        "planner.py",
        "writer.py",
        "quality_gates.py",
        "lock_and_queue.py",
        "HOTSPOT_WORKERS=2",
        "57/57",
        "600+",
        "235",
        "840+",
        "1,266+",
        "1,180+",
    )
    missing = [m for m in required_v6_markers if m not in p59_section]
    assert missing == [], f"五十九期正文缺少关键 DevLog v6 实测记录项: {missing}"


def test_agents_md_preserves_seven_redlines_and_twelve_pitfalls():
    """验证七条硬红线与十二个高频踩坑清单 100% 原样保留。"""
    text = _read_agents_lf()

    # 1) 七条硬红线
    redlines_start = text.index("## 动手前必读（七条硬红线）")
    redlines_end = text.index("## 迁移背景与历史红线（2026-09-24）")
    redlines_block = text[redlines_start:redlines_end]
    for i in range(1, 8):
        assert f"\n{i}. **" in redlines_block, f"七条硬红线缺少第 {i} 条"
    for keyword in (
        "selfcheck_skills.py",
        "PRAGMA journal_mode = DELETE",
        "_now_bj()",
        "RESTART_WORKER=0",
        "npm ci",
        "严禁写入服务器 IP",
    ):
        assert keyword in redlines_block, f"七条硬红线缺少核心约束: {keyword}"

    # 2) 十二个高频踩坑清单
    pitfalls_start = text.index("### 十二个高频踩坑清单（来自生产交接，切勿复踩）")
    pitfalls_end = text.index("## 定时任务与常驻服务")
    pitfalls_block = text[pitfalls_start:pitfalls_end]
    required_pitfalls = (
        "1. **时区坑**",
        "2. **双目录坑**",
        "3. **容器缺工具**",
        "4. **写稿高峰谨慎重启 worker**",
        "5. **CRLF 行尾**",
        "6. **远端补丁引号地狱**",
        "7. **LangGraph 自定义键丢失**",
        "8. **arXiv API 403**",
        "9. **占位符与图注匹配**",
        "10. **`UNIQUE(topic_id)` 静默占额**",
        "11. **SQLite 并发与只读沙箱 WAL 陷阱**",
        "12. **前端同步、SEO 静态壳与 CF 橙云**",
    )
    missing_pitfalls = [p for p in required_pitfalls if p not in pitfalls_block]
    assert missing_pitfalls == [], f"十二个高频踩坑清单缺失项: {missing_pitfalls}"


def test_agents_md_historical_periods_58_to_8_zero_loss_exact_hash():
    """验证八期~五十八期（含七期~五期与用户系统四期）标题严格有序，且正文 100% 零损保留。"""
    text = _read_agents_lf()

    # 1) 逐一验证历史期次标题存在且严格按降序排列
    prev_pos = -1
    for heading in HISTORICAL_PERIOD_HEADINGS:
        pos = text.find(heading)
        assert pos != -1, f"历史期次标题丢失: {heading}"
        assert pos > prev_pos, f"历史期次顺序错乱: {heading}"
        prev_pos = pos

    # 2) 提取从 `## 五十八期：` 到 `## AI 链路` 之前的整段历史正文，核对精确 SHA-256 与长度
    hist_start = text.index(HISTORICAL_PERIOD_HEADINGS[0])
    ai_chain_match = re.search(r"^## AI 链路（", text[hist_start:], re.MULTILINE)
    assert ai_chain_match is not None, "AGENTS.md 缺少 `## AI 链路` 章节"
    hist_block = text[hist_start : hist_start + ai_chain_match.start()]

    actual_len = len(hist_block)
    actual_sha256 = hashlib.sha256(hist_block.encode("utf-8")).hexdigest()
    assert actual_len == EXPECTED_HISTORY_LF_LEN, (
        f"历史期次（五十八期~用户系统）字符长度发生偏移: expected={EXPECTED_HISTORY_LF_LEN}, actual={actual_len}"
    )
    assert actual_sha256 == EXPECTED_HISTORY_LF_SHA256, (
        "历史期次（五十八期~用户系统）正文 SHA-256 校验失败，禁止修改或截断任何历史期次！"
    )


def test_agents_md_zero_public_server_ips_and_zero_plaintext_secrets():
    """断言 AGENTS.md 0 处公网服务器 IPv4（现行概览/五十九期/底部运维区 0 公网 IP）与 0 处明文密钥。"""
    text = _read_agents_lf()

    # 1) 切分当前维护区（头部概览 + 五十九期 + 底部运维区）与冻结历史区
    hist_start = text.index(HISTORICAL_PERIOD_HEADINGS[0])
    ai_chain_match = re.search(r"^## AI 链路（", text[hist_start:], re.MULTILINE)
    assert ai_chain_match is not None
    hist_end = hist_start + ai_chain_match.start()

    maintained_top = text[:hist_start]
    frozen_history = text[hist_start:hist_end]
    maintained_bottom = text[hist_end:]

    top_ips = _extract_global_ipv4s(maintained_top)
    bottom_ips = _extract_global_ipv4s(maintained_bottom)
    assert top_ips == [], f"AGENTS.md 顶部概览/五十九期出现公网 IPv4: {top_ips}"
    assert bottom_ips == [], f"AGENTS.md 底部运维区出现公网 IPv4: {bottom_ips}"

    # 冻结历史区仅允许两条既有访客日志客户端 IP，严禁任何其他公网 IP
    unexpected_hist_ips = [
        item for item in _extract_global_ipv4s(frozen_history)
        if item[1] not in IMMUTABLE_HISTORICAL_VISITOR_IPS
    ]
    assert unexpected_hist_ips == [], (
        f"AGENTS.md 历史区出现非白名单公网 IPv4: {unexpected_hist_ips}"
    )

    # 2) 全文 0 处明文密钥 / Token / 私钥
    secret_leaks = _scan_secrets(text, "AGENTS.md")
    assert secret_leaks == [], f"AGENTS.md 检测到疑似明文密钥: {secret_leaks}"


def test_public_docs_markdown_zero_public_ips_and_zero_plaintext_secrets():
    """附带只读巡检公开文档 README.md 与 docs/*.md，断言 0 公网 IPv4 与 0 明文密钥。"""
    doc_files: List[Path] = []
    readme = REPO_ROOT / "README.md"
    if readme.exists():
        doc_files.append(readme)
    docs_dir = REPO_ROOT / "docs"
    if docs_dir.exists():
        doc_files.extend(sorted(docs_dir.rglob("*.md")))

    assert len(doc_files) >= 1, "未发现公开 Markdown 文档"

    ip_hits: List[str] = []
    secret_leaks: List[str] = []
    for path in doc_files:
        rel = path.relative_to(REPO_ROOT).as_posix()
        content = path.read_text(encoding="utf-8", errors="ignore")
        for lineno, cand, snippet in _extract_global_ipv4s(content):
            ip_hits.append(f"{rel}:{lineno}: {cand} ({snippet})")
        secret_leaks.extend(_scan_secrets(content, rel))

    assert ip_hits == [], "公开文档检测到疑似硬编码公网 IPv4:\n" + "\n".join(ip_hits)
    assert secret_leaks == [], "公开文档检测到疑似明文密钥:\n" + "\n".join(secret_leaks)
