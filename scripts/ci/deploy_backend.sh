#!/usr/bin/env bash
# CI/CD 后端与独立只读沙箱部署脚本 —— 在生产服务器上执行（由 GitHub Actions 通过 SSH 调用，也可手动跑）。
#
# 用法: bash scripts/ci/deploy_backend.sh <镜像tag后缀>   # 例如 ci-123
#
# 流程: fetch+reset 到 origin/master
#       → 构建 qianxi-blog 镜像 & 只读安全契约/预渲染自检
#       → 构建 qianxi-agent-sandbox 独立只读沙箱镜像 & PreToolUse 安全自检
#       → 切换 qianxi-blog 生产容器 + 90s health check（失败自动回滚）
#       → 若 /data/blog/data/sag2/sag2_corpus.db 尚未初始化则触发首建
#       → 拉起 qianxi-agent-sandbox（--read-only --cap-drop=ALL --security-opt=no-new-privileges
#         --memory=384m --cpus=0.75 -v /data/blog/data/sag2:/workspace/corpus:ro --network blog-net）
#         仅注入安全白名单环境变量（严禁挂载 blog.db，严禁注入 JWT/SMTP/DEEPSEEK/ANYSEARCH 密钥）
#       → 公网冒烟、同步宿主脚本 & 更新 worker 镜像标签
set -euo pipefail

TAG_SUFFIX="${1:-manual-$(date +%Y%m%d%H%M%S)}"
IMAGE="qianxi-blog:${TAG_SUFFIX}"
SANDBOX_IMAGE="qianxi-agent-sandbox:${TAG_SUFFIX}"
REPO=/data/blog/repo-tmp
LIVE=qianxi-blog
SANDBOX_LIVE=qianxi-agent-sandbox
STATIC_CACHE_DIR=/data/blog/static-cache
SAG2_HOST_DIR=/data/blog/data/sag2
RESTART_WORKER="${RESTART_WORKER:-0}"
SYNC_RUNTIME_ENV="${SYNC_RUNTIME_ENV:-0}"

cd "$REPO"
export GIT_SSH_COMMAND="ssh -i /root/.ssh/github_my_blog_deploy_repo -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new"
git fetch origin master
git reset --hard origin/master
echo "  代码: $(git rev-parse --short HEAD) ($(git log -1 --format=%s | head -c 60))"

echo "=== 1/6 构建主后端镜像 $IMAGE ==="
B=$(mktemp -d)
git archive HEAD backend | tar -x -C "$B"
docker build -q -t "$IMAGE" -f "$B/backend/Dockerfile" "$B/backend" >/tmp/ci_build.log 2>&1 \
  || { echo "!! 主后端镜像构建失败"; tail -30 /tmp/ci_build.log; rm -rf "$B"; exit 1; }
rm -rf "$B"

echo "=== 2/6 镜像安全契约自检（零写库工具契约 + Scheme A 预渲染）==="
docker run --rm --entrypoint python3 "$IMAGE" -c "
import sys, pathlib
sys.path.insert(0, '/app')
import app.main
from app.services.agent.registry import build_all_tools
expected = {'sag2_search', 'sag2_read_document', 'sag2_corpus_map', 'sag2_site_analytics'}
for role in ('admin', 'super_admin'):
    names = {t['function']['name'] for t in build_all_tools(role)}
    assert names == expected, f'{role} 工具集违规: {names}'
    assert 'execute_sql' not in names and 'call_api' not in names
assert not pathlib.Path('/app/app/services/agent/tools/execute_sql.py').exists()
assert not pathlib.Path('/app/app/services/agent/tools/call_api.py').exists()
print('  只读 SAG2 契约自检 OK (tools=%d, zero write/sql/api)' % len(expected))
from app.services.sag2 import sag2_retriever
assert sag2_retriever.JEV_MODEL == 'jev-1.13-free'
print('  SAG2 检索引擎自检 OK (JEV_MODEL=%s)' % sag2_retriever.JEV_MODEL)
from app.services.prerender_service import render_markdown_full
html, toc = render_markdown_full('# Selfcheck\n\n\$E=mc^2\$\n\n\`\`\`mermaid\nflowchart LR\n  A-->B\n\`\`\`')
assert toc and toc[0]['id'] == 'selfcheck', f'TOC 异常: {toc}'
assert 'katex' in html and '<svg' in html, 'Scheme A 预渲染自检失败'
print('  Scheme A 预渲染自检 OK (html_len=%d)' % len(html))
" | sed 's/^/  /'

echo "=== 3/6 构建并自检独立只读沙箱镜像 $SANDBOX_IMAGE ==="
SB=$(mktemp -d)
git archive HEAD sandbox backend/app/services/sag2/sag2_retriever.py | tar -x -C "$SB"
docker build -q -t "$SANDBOX_IMAGE" -f "$SB/sandbox/Dockerfile" "$SB" >/tmp/ci_sandbox_build.log 2>&1 \
  || { echo "!! 沙箱镜像构建失败"; tail -30 /tmp/ci_sandbox_build.log; rm -rf "$SB"; exit 1; }
rm -rf "$SB"

docker run --rm --read-only --cap-drop=ALL --security-opt=no-new-privileges \
  --tmpfs /tmp:rw,noexec,nosuid,size=32m --tmpfs /run/claude:rw,noexec,nosuid,size=16m \
  --entrypoint python3 "$SANDBOX_IMAGE" -c "
import asyncio, os, sandbox_server
assert sandbox_server.CLAUDE_SDK_AVAILABLE, 'claude-agent-sdk 未正确安装'
async def check():
    r1 = await sandbox_server.strict_readonly_guard({'tool_name': 'Write', 'tool_input': {'file_path': '/tmp/x'}})
    r2 = await sandbox_server.strict_readonly_guard({'tool_name': 'Bash', 'tool_input': {'command': 'rm -rf /tmp/x'}})
    r3 = await sandbox_server.strict_readonly_guard({'tool_name': 'mcp__sag2__sag2_search', 'tool_input': {'question': 'RAG'}})
    r4 = await sandbox_server.strict_readonly_guard({'tool_name': 'WebFetch', 'tool_input': {'url': 'https://example.com'}})
    r5 = await sandbox_server.strict_readonly_guard({'tool_name': 'mcp__sag2__web_search_live', 'tool_input': {'query': 'DeepSeek'}})
    assert r1['hookSpecificOutput']['permissionDecision'] == 'deny'
    assert r2['hookSpecificOutput']['permissionDecision'] == 'deny'
    assert r3['hookSpecificOutput']['permissionDecision'] == 'allow'
    assert r4['hookSpecificOutput']['permissionDecision'] == 'deny'
    assert r5['hookSpecificOutput']['permissionDecision'] == 'allow'
asyncio.run(check())
assert not os.path.exists('/data/blog.db'), '沙箱镜像不应包含 blog.db'
print('  qianxi-agent-sandbox 只读沙箱自检 OK (uid=%d, sdk=ok)' % os.getuid())
" | sed 's/^/  /'

echo "=== 4/6 切换主后端容器 & 触发 SAG2 语料初始化 ==="
mkdir -p "$STATIC_CACHE_DIR/content/hotspots" \
         "$STATIC_CACHE_DIR/content/articles" \
         "$STATIC_CACHE_DIR/data" \
         "$STATIC_CACHE_DIR/seo/hotspots" \
         "$STATIC_CACHE_DIR/seo/articles" \
         "$STATIC_CACHE_DIR/_template" \
         "$SAG2_HOST_DIR/docs" \
         "/data/blog/data/chat_uploads/ephemeral" \
         "/data/blog/data/chat_uploads/permanent"
if [ -f /var/www/blog/dist/index.html ]; then
  cp -f /var/www/blog/dist/index.html "$STATIC_CACHE_DIR/_template/index.html"
fi

ENVF=$(mktemp /tmp/ci_env.XXXXXX); chmod 600 "$ENVF"
docker inspect "$LIVE" --format '{{range .Config.Env}}{{println .}}{{end}}' > "$ENVF"
grep -q '^JWT_SECRET_KEY=' "$ENVF" || { echo "!! 从现容器抓 env 失败（缺 JWT_SECRET_KEY）"; rm -f "$ENVF"; exit 1; }

# 十九期：runtime.env 增量合并（默认 SYNC_RUNTIME_ENV=0 仅补入新键，保留容器现值）。
if [ -f /data/blog/runtime.env ]; then
  cut -d= -f1 "$ENVF" | sort -u > /tmp/ci_env_keys.$$
  added=0
  updated=0
  while IFS= read -r line; do
    key="${line%%=*}"
    case "$key" in ''|\#*) continue;; esac
    if grep -qx "$key" /tmp/ci_env_keys.$$; then
      if [ "$SYNC_RUNTIME_ENV" = "1" ]; then
        ENVF_TMP=$(mktemp /tmp/ci_env_tmp.XXXXXX); chmod 600 "$ENVF_TMP"
        grep -v "^${key}=" "$ENVF" > "$ENVF_TMP" || true
        printf '%s\n' "$line" >> "$ENVF_TMP"
        mv -f "$ENVF_TMP" "$ENVF"
        updated=$((updated+1))
        echo "  同步覆盖键: $key"
      fi
    else
      printf '%s\n' "$line" >> "$ENVF"
      echo "$key" >> /tmp/ci_env_keys.$$
      added=$((added+1))
      echo "  补入新键: $key"
    fi
  done < /data/blog/runtime.env
  rm -f /tmp/ci_env_keys.$$
  echo "  runtime.env 合并完成: added=$added updated=$updated (SYNC_RUNTIME_ENV=$SYNC_RUNTIME_ENV)"
fi

if ! grep -q '^MATERIALIZE_DIR=' "$ENVF"; then
  echo "MATERIALIZE_DIR=/data/static-cache" >> "$ENVF"
fi
if ! grep -q '^SAG2_DATA_DIR=' "$ENVF"; then
  echo "SAG2_DATA_DIR=/data/sag2" >> "$ENVF"
fi
if ! grep -q '^AGENT_SANDBOX_URL=' "$ENVF"; then
  echo "AGENT_SANDBOX_URL=http://${SANDBOX_LIVE}:7865" >> "$ENVF"
fi

# 为主后端与沙箱准备严格白名单环境变量文件（绝不传递 JWT_SECRET_KEY / SMTP / DEEPSEEK / ANYSEARCH / SILICONFLOW / PADDLEOCR 等敏感密钥）
SB_ENVF=$(mktemp /tmp/ci_sandbox_env.XXXXXX); chmod 600 "$SB_ENVF"
_get_env_val() {
  local k="$1"
  local v
  v="$(grep -m1 "^${k}=" "$ENVF" 2>/dev/null | cut -d= -f2- || true)"
  if [ -z "$v" ] && [ -f /data/blog/runtime.env ]; then
    v="$(grep -m1 "^${k}=" /data/blog/runtime.env 2>/dev/null | cut -d= -f2- || true)"
  fi
  printf '%s' "$v"
}
SB_OPENAI_KEY="$(_get_env_val OPENAI_API_KEY)"
SB_ANTHROPIC_KEY="$(_get_env_val ANTHROPIC_API_KEY)"
[ -n "$SB_ANTHROPIC_KEY" ] || SB_ANTHROPIC_KEY="$SB_OPENAI_KEY"
SB_ANTHROPIC_BASE="$(_get_env_val ANTHROPIC_BASE_URL)"
[ -n "$SB_ANTHROPIC_BASE" ] || SB_ANTHROPIC_BASE="http://magpie:3425"
SB_OPENAI_BASE="$(_get_env_val OPENAI_API_BASE)"
[ -n "$SB_OPENAI_BASE" ] || SB_OPENAI_BASE="http://magpie:3425/v1"
SB_JEV_KEY="$(_get_env_val JEV_API_KEY)"
SB_TOKEN="$(_get_env_val SANDBOX_INTERNAL_TOKEN)"
SB_MODEL="$(_get_env_val SANDBOX_CLAUDE_MODEL)"
[ -n "$SB_MODEL" ] || SB_MODEL="group/blog-main"

{
  printf 'ANTHROPIC_BASE_URL=%s\n' "$SB_ANTHROPIC_BASE"
  [ -n "$SB_ANTHROPIC_KEY" ] && printf 'ANTHROPIC_API_KEY=%s\n' "$SB_ANTHROPIC_KEY"
  printf 'OPENAI_API_BASE=%s\n' "$SB_OPENAI_BASE"
  [ -n "$SB_OPENAI_KEY" ] && printf 'OPENAI_API_KEY=%s\n' "$SB_OPENAI_KEY"
  [ -n "$SB_JEV_KEY" ] && printf 'JEV_API_KEY=%s\n' "$SB_JEV_KEY"
  [ -n "$SB_TOKEN" ] && printf 'SANDBOX_INTERNAL_TOKEN=%s\n' "$SB_TOKEN"
  printf 'SANDBOX_CLAUDE_MODEL=%s\n' "$SB_MODEL"
  printf 'BLOG_INTERNAL_URL=http://%s:7860\n' "$LIVE"
  printf 'SAG2_DATA_DIR=/workspace/corpus\n'
} > "$SB_ENVF"

docker stop "$LIVE" >/dev/null
PREV="qianxi-blog-prev-$(date +%s)"
docker rename "$LIVE" "$PREV"
docker run -d --name "$LIVE" --restart unless-stopped --network blog-net \
  --cpu-shares 1024 --memory 1536m --cpus 2 \
  --env-file "$ENVF" \
  -v /data/blog/data:/data \
  -v "$STATIC_CACHE_DIR:/data/static-cache" \
  -p 127.0.0.1:8000:7860 \
  "$IMAGE" \
  uvicorn app.main:app --host 0.0.0.0 --port 7860 --workers 2 --proxy-headers --forwarded-allow-ips='*' >/dev/null
rm -f "$ENVF"

echo "=== 5/6 主后端 health check（最长 90s，失败自动回滚）& SAG2 首建 ==="
ok=0
for i in $(seq 1 90); do
  curl -fsS --max-time 2 http://127.0.0.1:8000/health >/dev/null 2>&1 && { ok=1; break; }
  sleep 1
done
if [ "$ok" != "1" ]; then
  echo "!! 新容器 90s 内未通过 health check，回滚到 $PREV"
  rm -f "$SB_ENVF"
  docker rm -f "$LIVE" >/dev/null
  docker rename "$PREV" "$LIVE"
  docker start "$LIVE" >/dev/null
  sleep 3
  curl -fsS --max-time 5 http://127.0.0.1:8000/health >/dev/null && echo "  回滚完成，线上已恢复" || echo "  !! 回滚后 health 仍异常，需要人工介入"
  exit 1
fi
echo "  health: $(curl -fsS --max-time 5 http://127.0.0.1:8000/health)"

if [ ! -f "$SAG2_HOST_DIR/sag2_corpus.db" ]; then
  echo "  未发现 SAG2 脱敏语料库，触发首次原子构建..."
  docker exec "$LIVE" python3 -m app.services.sag2.sag2_indexer --rebuild \
    --source-db /data/blog.db --data-dir /data/sag2 | sed 's/^/  /'
else
  echo "  SAG2 语料库已存在: $(ls -lh "$SAG2_HOST_DIR/sag2_corpus.db" | awk '{print $5, $6, $7, $8}')"
fi
# 确保脱敏语料目录与文件对沙箱非 root 用户（uid=10001）全部只读可遍历
chmod -R a+rX "$SAG2_HOST_DIR"

echo "=== 6/6 启动只读沙箱 $SANDBOX_LIVE、公网冒烟 & 同步脚本 ==="
SB_PREV=""
if docker ps -a --format '{{.Names}}' | grep -qx "$SANDBOX_LIVE"; then
  docker stop "$SANDBOX_LIVE" >/dev/null 2>&1 || true
  SB_PREV="qianxi-agent-sandbox-prev-$(date +%s)"
  docker rename "$SANDBOX_LIVE" "$SB_PREV"
fi

# 物理级只读沙箱启动：--read-only + --cap-drop=ALL + no-new-privileges + 仅 :ro 挂载脱敏语料目录 + 零宿主机端口暴露
docker run -d --name "$SANDBOX_LIVE" --restart unless-stopped \
  --network blog-net \
  --read-only \
  --cap-drop=ALL \
  --security-opt=no-new-privileges \
  --tmpfs /tmp:rw,noexec,nosuid,size=64m \
  --tmpfs /run/claude:rw,noexec,nosuid,size=32m \
  --memory=384m --cpus=0.75 \
  --env-file "$SB_ENVF" \
  -v "$SAG2_HOST_DIR:/workspace/corpus:ro" \
  "$SANDBOX_IMAGE" >/dev/null
rm -f "$SB_ENVF"

sb_ok=0
for i in $(seq 1 45); do
  if docker exec "$SANDBOX_LIVE" python3 -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:7865/health', timeout=2).read()" >/dev/null 2>&1; then
    sb_ok=1
    break
  fi
  sleep 1
done
if [ "$sb_ok" != "1" ]; then
  echo "!! 沙箱容器 45s 内未通过 health check，回滚沙箱（主站不受影响，自动降级只读兜底）"
  docker logs --tail 30 "$SANDBOX_LIVE" 2>&1 | sed 's/^/  [sandbox] /' || true
  docker rm -f "$SANDBOX_LIVE" >/dev/null 2>&1 || true
  if [ -n "$SB_PREV" ]; then
    docker rename "$SB_PREV" "$SANDBOX_LIVE"
    docker start "$SANDBOX_LIVE" >/dev/null 2>&1 || true
  fi
  exit 1
fi
echo "  sandbox health: $(docker exec "$SANDBOX_LIVE" python3 -c "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:7865/health', timeout=3).read().decode())")"

API=$(curl -s -o /dev/null -w '%{http_code}' 'https://blog.qianxi7988.me/api/v1/articles?page=1&page_size=1')
HOME=$(curl -s -o /dev/null -w '%{http_code}' https://blog.qianxi7988.me/)
[ "$API" = "200" ] && [ "$HOME" = "200" ] || { echo "!! 公网冒烟失败 api=$API home=$HOME（容器本地健康，可能是网络层问题）"; exit 1; }
echo "  公网 api=$API home=$HOME"

# 同步宿主机定时任务脚本，消除仓库 scripts/bulk 与 /data/blog/scripts 漂移
mkdir -p /data/blog/scripts /data/blog/data/benchmarks
cp -f "$REPO"/scripts/bulk/*.py /data/blog/scripts/
if [ -f "$REPO/scripts/tag_hotspots.py" ]; then
  cp -f "$REPO/scripts/tag_hotspots.py" /data/blog/scripts/
fi
if [ -f "$REPO/scripts/sync_benchmarks_snapshot.py" ]; then
  cp -f "$REPO/scripts/sync_benchmarks_snapshot.py" /data/blog/scripts/
fi
chmod +x /data/blog/scripts/*.py
echo "  宿主脚本已同步至 /data/blog/scripts/"

# 更新稳定标签 qianxi-blog:current，供独立低优容器 qianxi-hotspot-worker.service / blog-hotspot-worker.service 使用
docker tag "$IMAGE" qianxi-blog:current
docker tag "$SANDBOX_IMAGE" qianxi-agent-sandbox:current
if [ "$RESTART_WORKER" = "1" ]; then
  for worker_svc in qianxi-hotspot-worker.service blog-hotspot-worker.service; do
    if systemctl is-active --quiet "$worker_svc" 2>/dev/null || systemctl is-enabled --quiet "$worker_svc" 2>/dev/null; then
      echo "  RESTART_WORKER=1：滚动重启 $worker_svc"
      systemctl restart "$worker_svc"
      break
    fi
  done
fi

echo "DEPLOY_BACKEND_OK image=$IMAGE sandbox_image=$SANDBOX_IMAGE prev=$PREV"

# 清理：prev 容器与 ci-* 镜像各保留最近 2 份
docker ps -a --filter "name=^/qianxi-blog-prev-" --format '{{.Names}}' | sort | head -n -2 | xargs -r docker rm -f >/dev/null
docker ps -a --filter "name=^/qianxi-agent-sandbox-prev-" --format '{{.Names}}' | sort | head -n -2 | xargs -r docker rm -f >/dev/null
docker images qianxi-blog --format '{{.Tag}} {{.ID}}' | grep -E '^(ci-|manual-)' | sort -r | head -n -2 | awk '{print $2}' | xargs -r docker rmi >/dev/null 2>&1 || true
docker images qianxi-agent-sandbox --format '{{.Tag}} {{.ID}}' | grep -E '^(ci-|manual-)' | sort -r | head -n -2 | awk '{print $2}' | xargs -r docker rmi >/dev/null 2>&1 || true
