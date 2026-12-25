"""Wave 19 热点写稿流水线单飞锁自愈、参考资料 4 层纵深消毒与成品图文结构复核器综合单测。

覆盖：
1. 单飞文件锁健康度诊断与僵死锁自愈（`inspect_pipeline_lock` / `try_acquire_pipeline_lock` / `release_pipeline_lock`）：
   - 无锁、新鲜锁（< 3h 严格互斥）、边界（== 10800s）、超 3h 僵死锁自动回收与原子重建；
   - JSON / 旧版文本元数据解析、损坏/二进制/空字节/截断锁文件容错、目录路径与 OSError 零未捕获异常；
2. 参考资料 4 层纵深消毒器（`is_strict_reference_url` / `escape_reference_title_brackets` / `sanitize_reference_markdown`）：
   - 严格拦截 `curriculum://`、`javascript:`、`data:`、`vbscript:`、`file://`、`example.com`、`0000.00000`、`github.com/user/repo`、内网 IP；
   - 自动转义标题中嵌套与未配对的方括号 `[...]`（幂等不双重转义）；
   - 同步消毒 YAML frontmatter `sources` 与 `## 参考资料`，代码块 100% 零误伤；
3. v2 高产档成品图文结构完整性复核器（`validate_published_artifact_contract`）：
   - 精确计数有效中文字数（排除 frontmatter 与代码块中文）、Mermaid 块、真实 GFM 表格（排除代码块伪表与空表壳）、
     非 Mermaid 代码块、配图与真实 HTTP 参考资料；
   - 精准区分 `publish` / `polish_pending` / `revise` 三态分流；
4. `harness.py` & `bulk.py` 集成与向后兼容契约（导出符号、`LOCK_STALE_SECONDS = 3 * 3600`、`BULK_MIN_CHARS`、`_now_bj()`、`RUN_CTX`）。
"""

from __future__ import annotations

import asyncio
import datetime as dt
import json
import os
import sys
import time
from pathlib import Path
from unittest.mock import AsyncMock

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = REPO_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.services.hotspot_pipeline import bulk, harness, lock_and_queue  # noqa: E402


# ---------------------------------------------------------------------------
# 1. 单飞文件锁健康度诊断与僵死锁自愈（Windows / Linux 双平台安全）
# ---------------------------------------------------------------------------


def test_lock_absent_and_fresh_mutex_and_metadata_parsing(tmp_path: Path):
    lock_file = tmp_path / ".run.lock"
    assert lock_and_queue.LOCK_STALE_SECONDS == 3 * 3600
    assert harness.LOCK_STALE_SECONDS == 3 * 3600

    # 1) 锁不存在 -> 健康且未锁
    empty_diag = lock_and_queue.inspect_pipeline_lock(lock_file)
    assert empty_diag["exists"] is False
    assert empty_diag["locked"] is False
    assert empty_diag["healthy"] is True
    assert empty_diag["stale"] is False
    assert empty_diag["error"] is None

    # 2) 原子抢占成功，解析 PID / host / acquired_at
    base_ts = 1_800_000_000.0
    acquired, diag1 = lock_and_queue.try_acquire_pipeline_lock(
        lock_file,
        now_ts=base_ts,
        pid=4242,
        host="qianxi-worker-01",
    )
    assert acquired is True
    assert lock_file.is_file()
    assert diag1["exists"] is True
    assert diag1["locked"] is True
    assert diag1["healthy"] is True
    assert diag1["stale"] is False
    assert diag1["pid"] == 4242
    assert diag1["host"] == "qianxi-worker-01"
    assert diag1["acquired_at"] is not None

    # 3) 40 分钟与恰好 3 小时（10800s）均守住互斥，绝不误删活锁
    os.utime(lock_file, (base_ts, base_ts))
    for elapsed in (40 * 60, 2 * 3600 + 59 * 60, 3 * 3600):
        acq_again, diag_busy = lock_and_queue.try_acquire_pipeline_lock(
            lock_file,
            now_ts=base_ts + elapsed,
            pid=9999,
            host="other-worker",
        )
        assert acq_again is False
        assert diag_busy["locked"] is True
        assert diag_busy["stale"] is False
        assert diag_busy["reclaimed"] is False
        assert diag_busy["pid"] == 4242

    # 4) 正常释放
    assert lock_and_queue.release_pipeline_lock(lock_file) is True
    assert not lock_file.exists()
    # 重复释放不抛异常
    assert lock_and_queue.release_pipeline_lock(lock_file) is False


def test_stale_lock_over_3h_auto_reclaim_and_reacquire(tmp_path: Path):
    lock_file = tmp_path / ".run.lock"
    base_ts = 1_800_000_000.0
    # 兼容旧版 "{pid} {iso}" 纯文本锁格式
    lock_file.write_text("12345 2026-12-19T08:00:00", encoding="utf-8")
    os.utime(lock_file, (base_ts, base_ts))

    # 3 小时 + 5 秒 -> 判定僵死
    diag_stale = lock_and_queue.inspect_pipeline_lock(
        lock_file,
        now_ts=base_ts + lock_and_queue.LOCK_STALE_SECONDS + 5,
        auto_reclaim=False,
    )
    assert diag_stale["exists"] is True
    assert diag_stale["stale"] is True
    assert diag_stale["should_reclaim"] is True
    assert diag_stale["healthy"] is False
    assert diag_stale["reclaimed"] is False
    assert diag_stale["pid"] == 12345
    assert diag_stale["acquired_at"] == "2026-12-19T08:00:00"
    assert lock_file.is_file()

    # try_acquire_pipeline_lock 自动回收僵死锁并原子重建为当前进程所有
    acquired, diag_new = lock_and_queue.try_acquire_pipeline_lock(
        lock_file,
        now_ts=base_ts + lock_and_queue.LOCK_STALE_SECONDS + 5,
        pid=7788,
        host="qianxi-blog-2",
    )
    assert acquired is True
    assert diag_new["pid"] == 7788
    assert diag_new["host"] == "qianxi-blog-2"
    assert diag_new["stale"] is False
    assert diag_new["healthy"] is True


def test_corrupted_lock_files_json_format_and_oserror_tolerance(tmp_path: Path, monkeypatch):
    base_ts = 1_800_000_000.0

    # 1) JSON 元数据锁文件正常解析
    json_lock = tmp_path / "json.lock"
    json_lock.write_text(
        json.dumps({"pid": 31415, "host": "prod-node", "acquired_at": "2026-12-19T12:00:00Z"}),
        encoding="utf-8",
    )
    os.utime(json_lock, (base_ts, base_ts))
    d_json = lock_and_queue.inspect_pipeline_lock(json_lock, now_ts=base_ts + 60)
    assert d_json["corrupted"] is False
    assert d_json["healthy"] is True
    assert d_json["pid"] == 31415
    assert d_json["host"] == "prod-node"

    # 2) 损坏锁文件（空文件 / 非法 UTF-8 二进制 / 截断 JSON / 垃圾文本）零异常容错
    bad_payloads = [
        b"",
        b"\xff\xfe\x00\x01corrupt-binary",
        b'{"pid": ',
        b"not-a-pid-at-all",
    ]
    for idx, payload in enumerate(bad_payloads):
        bad_lock = tmp_path / f"corrupt_{idx}.lock"
        bad_lock.write_bytes(payload)
        os.utime(bad_lock, (base_ts, base_ts))

        # 新鲜损坏锁：标记 corrupted=True, healthy=False，但未超 3h 不强删
        d_fresh = lock_and_queue.inspect_pipeline_lock(bad_lock, now_ts=base_ts + 30, auto_reclaim=True)
        assert d_fresh["corrupted"] is True
        assert d_fresh["healthy"] is False
        assert d_fresh["stale"] is False
        assert d_fresh["reclaimed"] is False
        assert bad_lock.is_file()

        # 超过 3h 后：可安全自动回收
        d_old = lock_and_queue.inspect_pipeline_lock(
            bad_lock,
            now_ts=base_ts + lock_and_queue.LOCK_STALE_SECONDS + 10,
            auto_reclaim=True,
        )
        assert d_old["corrupted"] is True
        assert d_old["stale"] is True
        assert d_old["reclaimed"] is True
        assert not bad_lock.exists()

    # 3) 锁路径是目录或 stat/open 触发 OSError 时均零未捕获异常
    dir_as_lock = tmp_path / "dir_lock"
    dir_as_lock.mkdir()
    d_dir = lock_and_queue.inspect_pipeline_lock(dir_as_lock)
    assert d_dir["healthy"] is False
    assert d_dir["corrupted"] is True
    assert d_dir["error"] is not None

    # 模拟权限不足 OSError
    perm_lock = tmp_path / "perm.lock"
    perm_lock.write_text("123 2026-12-19T00:00:00", encoding="utf-8")
    real_open = Path.open

    def _boom_open(self, *args, **kwargs):
        if self == perm_lock:
            raise PermissionError("simulated permission denied")
        return real_open(self, *args, **kwargs)

    monkeypatch.setattr(Path, "open", _boom_open)
    d_perm = lock_and_queue.inspect_pipeline_lock(perm_lock)
    assert d_perm["healthy"] is False
    assert d_perm["corrupted"] is True
    assert "simulated permission denied" in (d_perm["error"] or "")


# ---------------------------------------------------------------------------
# 2. 参考资料 4 层纵深消毒与协议白名单加固
# ---------------------------------------------------------------------------


def test_four_layer_reference_url_whitelist_blocks_unsafe_and_placeholders():
    valid_urls = [
        "https://arxiv.org/abs/2612.01234",
        "https://arxiv.org/pdf/2501.09876v2",
        "https://github.com/vllm-project/vllm",
        "https://huggingface.co/deepseek-ai/DeepSeek-V3",
        "https://pytorch.org/docs/stable/generated/torch.nn.functional.scaled_dot_product_attention.html",
        "/hotspots/42",
        "/articles/rag-eval-guide",
    ]
    for url in valid_urls:
        assert lock_and_queue.is_strict_reference_url(url) is True, f"应放行真实链接: {url}"

    blocked_urls = [
        "",
        "   ",
        "curriculum://embodied-zero-to-vla/01",
        "javascript:alert(1)",
        "JAVASCRIPT:void(0)",
        "data:text/html,<script>alert(1)</script>",
        "vbscript:msgbox(1)",
        "file:///etc/passwd",
        "file:///C:/Windows/win.ini",
        "ftp://files.arxiv.org/paper.pdf",
        "placeholder://todo",
        "todo://fix-later",
        "https://example.com/blog/post",
        "https://docs.example.com/v1",
        "https://example.org/demo",
        "https://example.net/test",
        "https://arxiv.org/abs/0000.00000",
        "https://arxiv.org/pdf/0000.00000v1",
        "https://arxiv.org/abs/1234.56789",
        "https://arxiv.org/",
        "https://github.com/user/repo",
        "https://github.com/your-org/your-repo",
        "http://localhost:8000/api",
        "http://127.0.0.1:7860/health",
        "http://10.0.0.5/internal",
        "http://192.168.1.10/admin",
        "http://169.254.169.254/latest/meta-data/",
        "DeepSeek-V3 Technical Report (arXiv:2412.19437)",
        "https://arxiv.org/abs/2612.01234\nInjected",
        "/../etc/passwd",
        "/admin/secret",
    ]
    for url in blocked_urls:
        assert lock_and_queue.is_strict_reference_url(url) is False, f"必须拦截非法/占位链接: {url}"

    # allow_internal=False 时站内路径也被拒绝（用于纯外网抓取保护）
    assert lock_and_queue.is_strict_reference_url("/hotspots/42", allow_internal=False) is False
    # URL 括号编码规范化
    assert (
        lock_and_queue.sanitize_reference_url_strict("https://en.wikipedia.org/wiki/Attention_(machine_learning)")
        == "https://en.wikipedia.org/wiki/Attention_%28machine_learning%29"
    )


def test_escape_reference_title_brackets_and_four_layer_markdown_sanitization():
    # 1) 嵌套与未配对方括号安全转义 + 幂等性
    t1 = lock_and_queue.escape_reference_title_brackets("FlashSparse [cs.LG [2026 预印本")
    assert t1 == r"FlashSparse \[cs.LG \[2026 预印本"
    # 二次调用完全幂等（不重复转义 \\[）
    assert lock_and_queue.escape_reference_title_brackets(t1) == t1

    t2 = lock_and_queue.escape_reference_title_brackets("Sparse Attention [ICML 2026]]")
    assert t2 == r"Sparse Attention \[ICML 2026\]\]"
    assert lock_and_queue.escape_reference_title_brackets(t2) == t2

    # 2) 全文档 4 层消毒：frontmatter sources + ## 参考资料 + 代码块零误伤
    dirty_doc = (
        "---\n"
        "title: 块稀疏长上下文推理剖析\n"
        "sources:\n"
        "  - name: 伪课程链接\n"
        "    url: curriculum://embodied-zero-to-vla/01\n"
        "  - name: XSS 链接\n"
        "    url: javascript:alert(1)\n"
        "  - name: 示例域名\n"
        "    url: https://example.com/fake\n"
        "  - name: 假论文\n"
        "    url: https://arxiv.org/abs/0000.00000\n"
        "  - name: 真实主锚\n"
        "    url: https://arxiv.org/abs/2612.01234\n"
        "---\n\n"
        "## 核心实现\n\n"
        "```python\n"
        '# 代码块中的示例地址必须原样保留\n'
        'MOCK = "https://example.com/api"\n'
        'SYNTH = "curriculum://demo/01"\n'
        "```\n\n"
        "## 参考资料\n\n"
        "- [课程内部标识](curriculum://agent-engineering/02)\n"
        "- [恶意脚本](javascript:alert(1))\n"
        "- [内嵌数据](data:text/html;base64,PHNjcmlwdD4=)\n"
        "- [旧脚本协议](vbscript:msgbox(1))\n"
        "- [本地文件](file:///etc/passwd)\n"
        "- [占位域名](https://example.com/docs/intro)\n"
        "- [假论文 ID](https://arxiv.org/abs/0000.00000)\n"
        "- [来源待补](https://arxiv.org/abs/2612.09999)\n"
        "- [FlashSparse [cs.LG [未闭合括号](https://arxiv.org/abs/2612.01234)\n"
        "- [FlashSparse 重复条目](https://arxiv.org/abs/2612.01234)\n"
        "- [vLLM [Block Manager]](https://github.com/vllm-project/vllm)\n"
        "- [站内延伸 #17](/hotspots/17)\n"
    )

    cleaned = lock_and_queue.sanitize_reference_markdown(dirty_doc)

    # 代码块内示例 URL 100% 保留
    assert 'MOCK = "https://example.com/api"' in cleaned
    assert 'SYNTH = "curriculum://demo/01"' in cleaned

    # Frontmatter 与参考资料段内一切违规协议/占位符全部清零
    ref_part = cleaned.split("## 参考资料", 1)[1]
    fm_part = cleaned.split("---\n\n", 1)[0]
    for bad in ("curriculum://", "javascript:", "data:", "vbscript:", "file://", "example.com", "0000.00000", "来源待补"):
        assert bad not in ref_part, f"参考资料段残留违规内容: {bad}"
        assert bad not in fm_part, f"frontmatter 残留违规内容: {bad}"

    # 嵌套/未配对方括号安全转义且去重
    assert r"- [FlashSparse \[cs.LG \[未闭合括号](https://arxiv.org/abs/2612.01234)" in ref_part
    assert ref_part.count("https://arxiv.org/abs/2612.01234") == 1
    assert r"- [vLLM \[Block Manager\]](https://github.com/vllm-project/vllm)" in ref_part
    assert "- [站内延伸 #17](/hotspots/17)" in ref_part

    # 幂等性校验
    assert lock_and_queue.sanitize_reference_markdown(cleaned) == cleaned


# ---------------------------------------------------------------------------
# 3. v2 高产档成品图文结构完整性复核器（validate_published_artifact_contract）
# ---------------------------------------------------------------------------


def _build_artifact_draft(
    *,
    prose_repeat: int = 160,
    mermaid_count: int = 2,
    table_count: int = 2,
    code_count: int = 1,
    image_count: int = 1,
    http_ref_count: int = 4,
    extra_bad_refs: list[str] | None = None,
    code_with_fake_table_and_cn: bool = False,
) -> str:
    prose_unit = "块稀疏注意力通过分块索引降低高带宽显存访问延迟并维持长程依赖精度，实测压缩四倍显存。"  # 40 CN chars
    prose = prose_unit * prose_repeat

    parts = [
        "---\n"
        "title: 块稀疏注意力长上下文推理内核解析\n"
        "slug: flashsparse-kernel\n"
        "summary: 块稀疏注意力内核解析\n"
        "---\n",
        "## 核心机制与瓶颈\n",
        prose,
    ]
    for i in range(image_count):
        parts.append(f"![架构图 {i + 1}](/figures/2026-12/demo/fig{i + 1}.svg)")
    for i in range(mermaid_count):
        parts.append(
            f"```mermaid\nflowchart LR\n  A{i}[\"输入特征\"] --> B{i}[\"稀疏路由\"]\n```"
        )
    for i in range(table_count):
        parts.append(
            f"**表 {i + 1}：实验对比**\n\n"
            "| 方法 | RULER-128K | 显存 |\n"
            "| --- | ---: | ---: |\n"
            f"| Full-{i} | 90.2% | 16.8GB |\n"
            f"| Sparse-{i} | 89.4% | 4.0GB |"
        )
    for i in range(code_count):
        parts.append(
            "```python\n"
            f"def route_blocks_{i}(scores, top_k=16):\n"
            "    return scores.topk(top_k, dim=-1).indices\n"
            "```"
        )
    if code_with_fake_table_and_cn:
        # 代码块内塞入大量中文注释与伪表格，复核器绝不能误算进有效中文字数或真实 GFM 表格数！
        parts.append(
            "~~~yaml\n"
            "# " + ("这是代码块内部注释汉字绝不能计入正文有效中文字数" * 40) + "\n"
            "# | 伪表头1 | 伪表头2 |\n"
            "# | --- | --- |\n"
            "# | 1 | 2 |\n"
            "key: value\n"
            "enabled: true\n"
            "~~~"
        )

    ref_lines = ["## 参考资料\n"]
    for i in range(http_ref_count):
        ref_lines.append(f"- [参考论文 {i + 1}](https://arxiv.org/abs/2612.0123{i})")
    for bad in extra_bad_refs or []:
        ref_lines.append(bad)
    parts.append("\n".join(ref_lines))
    return "\n\n".join(parts) + "\n"


def test_validate_published_artifact_contract_exact_counts_and_strict_v2():
    # 1) 满配高产档成品（strict_v2=True: >=4800 中文字, >=2 Mermaid, >=2 表格, >=1 代码块, >=1 配图, >=4 HTTP 参考）
    full_draft = _build_artifact_draft(
        prose_repeat=130,  # 130 * 40 = 5200+ CN chars
        mermaid_count=2,
        table_count=2,
        code_count=1,
        image_count=1,
        http_ref_count=4,
    )
    report = lock_and_queue.validate_published_artifact_contract(full_draft, strict_v2=True)
    assert report["passed"] is True
    assert report["meets_agents_contract"] is True
    assert report["recommended_action"] == "publish"
    assert report["issues"] == []
    m = report["metrics"]
    assert m["chinese_chars"] >= 4800
    assert m["mermaid_blocks"] == 2
    assert m["gfm_tables"] == 2
    assert m["code_blocks"] == 1
    assert m["image_count"] == 1
    assert m["http_references"] == 4
    assert m["invalid_references_count"] == 0
    assert "[artifact:PASS]" in report["summary"]

    # 2) 代码块里的中文与伪 GFM 表格绝不 inflate 正文字数和表格计数，且 ~~~yaml 计为非 Mermaid 代码块
    tricky_draft = _build_artifact_draft(
        prose_repeat=10,  # 仅 ~400 有效中文字
        mermaid_count=1,
        table_count=1,
        code_count=1,
        image_count=0,
        http_ref_count=2,
        code_with_fake_table_and_cn=True,
    )
    rep_tricky = lock_and_queue.validate_published_artifact_contract(tricky_draft)
    assert rep_tricky["metrics"]["gfm_tables"] == 1  # 代码块里的伪表不被计入
    assert rep_tricky["metrics"]["mermaid_blocks"] == 1
    assert rep_tricky["metrics"]["code_blocks"] == 2  # python + ~~~yaml
    assert rep_tricky["metrics"]["chinese_chars"] < 700  # 代码块里的 880 个中文注释不被计入
    assert rep_tricky["passed"] is False
    assert rep_tricky["recommended_action"] == "revise"


def test_validate_published_artifact_contract_polish_pending_vs_revise_routing():
    # 1) 仅缺 1 张 Mermaid 与 1 条 HTTP 参考（无严重缺陷、字数/代码达标、无非法链接）-> 精准分流 polish_pending
    near_pass = _build_artifact_draft(
        prose_repeat=80,  # 3200 CN chars >= 2400
        mermaid_count=1,  # < 2
        table_count=2,
        code_count=1,
        image_count=1,
        http_ref_count=3,  # < 4
    )
    rep_polish = lock_and_queue.validate_published_artifact_contract(near_pass)
    assert rep_polish["passed"] is False
    assert rep_polish["recommended_action"] == "polish_pending"
    assert any("Mermaid" in x for x in rep_polish["issues"])
    assert any("参考资料" in x for x in rep_polish["issues"])
    assert "[artifact:POLISH_PENDING]" in rep_polish["summary"]

    # 2) 缺代码块或含非法占位参考链接 -> 精准判为 revise（不允许带病进入 polish_pending/publish）
    bad_refs_draft = _build_artifact_draft(
        prose_repeat=80,
        mermaid_count=2,
        table_count=2,
        code_count=1,
        image_count=1,
        http_ref_count=4,
        extra_bad_refs=[
            "- [占位站点](https://example.com/fake)",
            "- [课程协议](curriculum://embodied-zero-to-vla/01)",
        ],
    )
    rep_bad = lock_and_queue.validate_published_artifact_contract(bad_refs_draft)
    assert rep_bad["passed"] is False
    assert rep_bad["recommended_action"] == "revise"
    assert rep_bad["metrics"]["invalid_references_count"] == 2
    assert any("example.com" in u for u in rep_bad["invalid_references"])

    no_code_draft = _build_artifact_draft(
        prose_repeat=80,
        mermaid_count=2,
        table_count=2,
        code_count=0,
        image_count=1,
        http_ref_count=4,
    )
    rep_no_code = lock_and_queue.validate_published_artifact_contract(no_code_draft)
    assert rep_no_code["passed"] is False
    assert rep_no_code["recommended_action"] == "revise"
    assert any("非 Mermaid 代码块" in x for x in rep_no_code["issues"])


# ---------------------------------------------------------------------------
# 4. harness.py & bulk.py 集成回归与向后兼容契约
# ---------------------------------------------------------------------------


def test_harness_plan_sources_assemble_node_and_backward_compat_exports(monkeypatch):
    # 1) 关键导出符号、常量与 CST _now_bj() / RUN_CTX 契约 100% 保持向后兼容
    assert bulk.BULK_MIN_CHARS == 4500
    assert bulk.BULK_TARGET_CHARS == 5400
    assert bulk.TOOL_MIN_CHARS == 3600
    assert bulk.BULK_MAX_MERMAID == 4
    assert harness.LOCK_STALE_SECONDS == 3 * 3600
    bj_now = harness._now_bj()
    assert isinstance(bj_now, dt.datetime)
    assert bj_now.utcoffset() == dt.timedelta(hours=8)  # 与既有 graph/harness._now_bj() CST +08:00 契约一致

    # bulk._fetch_web_article 拒绝对占位域与危险协议发起网络抓取
    assert bulk._fetch_web_article("https://example.com/fake") == ""
    assert bulk._fetch_web_article("curriculum://embodied-zero-to-vla/01") == ""
    assert bulk._fetch_web_article("javascript:alert(1)") == ""
    assert bulk._fetch_web_article("file:///etc/passwd") == ""

    # 2) harness._plan_sources 4 层纵深过滤：拦截假 arXiv ID / example.com / javascript: / curriculum:// / data:
    plan = {
        "title": "FlashSparse 块稀疏长上下文推理",
        "slug": "flashsparse-demo",
        "summary": "摘要内容",
        "primary_category": "AI基础设施",
        "topic_tag": "推理与部署",
        "_paper_arxiv_id": "0000.00000",  # 假占位 arXiv ID 必须被拦
        "support_papers": ["2612.01234", "1234.56789"],
        "_research_sources": [
            {"name": "坏课程", "url": "curriculum://agent-engineering/01"},
            {"name": "XSS", "url": "javascript:alert(1)"},
            {"name": "Data URI", "url": "data:text/plain,hello"},
            {"name": "VBScript", "url": "vbscript:msgbox(1)"},
            {"name": "本地文件", "url": "file:///etc/passwd"},
            {"name": "示例域名", "url": "https://example.com/article"},
            {"name": "vLLM 官方", "url": "https://github.com/vllm-project/vllm"},
            {"name": "vLLM 重复", "url": "https://github.com/vllm-project/vllm"},
            {"name": "站内延伸", "url": "/hotspots/88"},
        ],
    }
    planned = harness._plan_sources(plan, draft="正文引用了 2612.01234 与 1234.56789 以及 vllm")
    urls = [s["url"] for s in planned]
    assert urls == [
        "https://arxiv.org/abs/2612.01234",
        "https://github.com/vllm-project/vllm",
        "/hotspots/88",
    ]

    # 3) harness.assemble_node 端到端产出 4 层消毒稿件并写入 [artifact:...] 遥测日志
    monkeypatch.setattr(harness, "_inject_figures", AsyncMock(side_effect=lambda d, p: (d, "配图 0 张")))
    state = {
        "plan": {
            "title": "块稀疏推理加速机制",
            "slug": "sparse-infer",
            "summary": "摘要",
            "primary_category": "AI基础设施",
            "topic_tag": "推理与部署",
            "sections": [{"heading": "核心机制"}],
            "_research_sources": [
                {"name": "恶意链接", "url": "javascript:alert(1)"},
                {"name": "占位站", "url": "https://example.com/foo"},
                {"name": "真实仓库 [vLLM]", "url": "https://github.com/vllm-project/vllm"},
            ],
        },
        "section_results": [
            {
                "heading": "核心机制",
                "md": (
                    "通过块稀疏索引减少高带宽显存读写。\n\n"
                    "```python\ndef select_topk(x, k=8):\n    return x.topk(k).indices\n```"
                ),
            }
        ],
        "topic_date": "2026-12-19",
        "queue_slot": "pipeline",
    }
    out = asyncio.run(harness.assemble_node(state))
    assert "javascript:" not in out["draft_md"]
    assert "example.com" not in out["draft_md"]
    assert "https://github.com/vllm-project/vllm" in out["draft_md"]
    assert any("[artifact:" in line for line in out["log"])

    # 4) harness._deterministic_audit_issues 也能检出隐藏在参考资料里的 example.com / 0000.00000
    bad_draft = _build_artifact_draft(
        prose_repeat=80,
        mermaid_count=1,
        table_count=1,
        code_count=1,
        image_count=1,
        http_ref_count=2,
        extra_bad_refs=["- [示例](https://example.com/test)", "- [假论文](https://arxiv.org/abs/0000.00000)"],
    )
    audit_issues = harness._deterministic_audit_issues(bad_draft, plan={"_bulk": True})
    assert any("example.com" in iss or "0000.00000" in iss for iss in audit_issues)
