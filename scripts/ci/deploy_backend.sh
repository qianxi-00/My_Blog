#!/usr/bin/env bash
# CI/CD 后端部署脚本 —— 在生产服务器上执行（由 GitHub Actions 通过 SSH 调用，也可手动跑）。
#
# 用法: bash scripts/ci/deploy_backend.sh <镜像tag后缀>   # 例如 ci-123
#
# 流程: fetch+reset 到 origin/master → 容器内构建镜像 → 镜像自检（import + 技能构建 + Scheme A 预渲染自检）
#       → 切换生产容器（挂载 /data/blog/static-cache，独享高优先级 --cpu-shares 1024）
#       → health check（90s）→ 公网冒烟 → 更新 qianxi-blog:current 标签供独立 worker 容器使用
#       → 任何一步失败：回滚到上一个容器，exit 1（Actions 标红）
#
# 设计约束:
# - 生产密钥（JWT/SMTP 等）只存在于现有容器的 env 里，用 docker inspect 抓取后经
#   临时 env-file（0600）注入新容器，绝不落仓库/日志
# - 所有部署产物用 tag 管理（qianxi-blog:ci-<run_number>），回滚 = 切回 prev 容器
# - 独立 worker 容器 qianxi-hotspot-worker 与前台 Web 解耦；默认只更新 qianxi-blog:current
#   标签，不强杀正在跑的写稿任务（如需立刻切换 worker 镜像可传 RESTART_WORKER=1）
set -euo pipefail

TAG_SUFFIX="${1:-manual-$(date +%Y%m%d%H%M%S)}"
IMAGE="qianxi-blog:${TAG_SUFFIX}"
REPO=/data/blog/repo-tmp
LIVE=qianxi-blog
STATIC_CACHE_DIR=/data/blog/static-cache
RESTART_WORKER="${RESTART_WORKER:-0}"
SYNC_RUNTIME_ENV="${SYNC_RUNTIME_ENV:-0}"

cd "$REPO"
export GIT_SSH_COMMAND="ssh -i /root/.ssh/github_my_blog_deploy_repo -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new"
git fetch origin master
git reset --hard origin/master
echo "  代码: $(git rev-parse --short HEAD) ($(git log -1 --format=%s | head -c 60))"

echo "=== 1/5 构建镜像 $IMAGE ==="
B=$(mktemp -d)
git archive HEAD backend | tar -x -C "$B"
docker build -q -t "$IMAGE" -f "$B/backend/Dockerfile" "$B/backend" >/tmp/ci_build.log 2>&1 \
  || { echo "!! 镜像构建失败"; tail -30 /tmp/ci_build.log; rm -rf "$B"; exit 1; }
rm -rf "$B"

echo "=== 2/5 镜像自检（切换生产前挡住 import/技能/预渲染错误）==="
docker run --rm --entrypoint python3 "$IMAGE" -c "
import sys; sys.path.insert(0,'/app')
import app.main
from app.services.agent.registry import build_all_tools
n = len(build_all_tools('super_admin'))
print('  技能可构建:', n)
assert n > 50, f'技能数异常: {n}'
from app.services.prerender_service import render_markdown_full
html, toc = render_markdown_full('# Selfcheck\n\n\$E=mc^2\$\n\n\`\`\`mermaid\nflowchart LR\n  A-->B\n\`\`\`')
assert toc and toc[0]['id'] == 'selfcheck', f'TOC 异常: {toc}'
assert 'katex' in html and '<svg' in html, 'Scheme A 预渲染自检失败'
print('  Scheme A 预渲染自检 OK (html_len=%d)' % len(html))
" | sed 's/^/  /'

echo "=== 3/5 切换生产容器 ==="
mkdir -p "$STATIC_CACHE_DIR/content/hotspots" \
         "$STATIC_CACHE_DIR/content/articles" \
         "$STATIC_CACHE_DIR/data" \
         "$STATIC_CACHE_DIR/seo/hotspots" \
         "$STATIC_CACHE_DIR/seo/articles" \
         "$STATIC_CACHE_DIR/_template"
if [ -f /var/www/blog/dist/index.html ]; then
  cp -f /var/www/blog/dist/index.html "$STATIC_CACHE_DIR/_template/index.html"
fi

ENVF=$(mktemp /tmp/ci_env.XXXXXX); chmod 600 "$ENVF"
docker inspect "$LIVE" --format '{{range .Config.Env}}{{println .}}{{end}}' > "$ENVF"
grep -q '^JWT_SECRET_KEY=' "$ENVF" || { echo "!! 从现容器抓 env 失败（缺 JWT_SECRET_KEY）"; rm -f "$ENVF"; exit 1; }
# 十九期：runtime.env 增量合并（默认 SYNC_RUNTIME_ENV=0 仅补入新键，保留容器现值）。
# 当显式传 SYNC_RUNTIME_ENV=1 时，用 /data/blog/runtime.env 覆盖容器同名旧键（用于切换模型路由/并发参数）。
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

echo "=== 4/5 health check（最长 90s，失败自动回滚）==="
ok=0
for i in $(seq 1 90); do
  curl -fsS --max-time 2 http://127.0.0.1:8000/health >/dev/null 2>&1 && { ok=1; break; }
  sleep 1
done
if [ "$ok" != "1" ]; then
  echo "!! 新容器 90s 内未通过 health check，回滚到 $PREV"
  docker rm -f "$LIVE" >/dev/null
  docker rename "$PREV" "$LIVE"
  docker start "$LIVE" >/dev/null
  sleep 3
  curl -fsS --max-time 5 http://127.0.0.1:8000/health >/dev/null && echo "  回滚完成，线上已恢复" || echo "  !! 回滚后 health 仍异常，需要人工介入"
  exit 1
fi
echo "  health: $(curl -fsS --max-time 5 http://127.0.0.1:8000/health)"

echo "=== 5/5 公网冒烟、同步宿主脚本 & 更新 worker 镜像标签 ==="
API=$(curl -s -o /dev/null -w '%{http_code}' 'https://blog.qianxi7988.me/api/v1/articles?page=1&page_size=1')
HOME=$(curl -s -o /dev/null -w '%{http_code}' https://blog.qianxi7988.me/)
[ "$API" = "200" ] && [ "$HOME" = "200" ] || { echo "!! 公网冒烟失败 api=$API home=$HOME（容器本地健康，可能是网络层问题）"; exit 1; }
echo "  公网 api=$API home=$HOME"

# 同步宿主机定时任务脚本，消除仓库 scripts/bulk 与 /data/blog/scripts 漂移
mkdir -p /data/blog/scripts
cp -f "$REPO"/scripts/bulk/*.py /data/blog/scripts/
if [ -f "$REPO/scripts/tag_hotspots.py" ]; then
  cp -f "$REPO/scripts/tag_hotspots.py" /data/blog/scripts/
fi
chmod +x /data/blog/scripts/*.py
echo "  宿主脚本已同步至 /data/blog/scripts/"

# 更新稳定标签 qianxi-blog:current，供独立低优容器 qianxi-hotspot-worker.service 使用
docker tag "$IMAGE" qianxi-blog:current
if [ "$RESTART_WORKER" = "1" ] && systemctl is-enabled qianxi-hotspot-worker.service >/dev/null 2>&1; then
  echo "  RESTART_WORKER=1：滚动重启 qianxi-hotspot-worker.service"
  systemctl restart qianxi-hotspot-worker.service
fi

echo "DEPLOY_BACKEND_OK image=$IMAGE prev=$PREV"

# 清理：prev 容器与 ci-* 镜像各保留最近 2 份
docker ps -a --filter "name=^/qianxi-blog-prev-" --format '{{.Names}}' | sort | head -n -2 | xargs -r docker rm -f >/dev/null
docker images qianxi-blog --format '{{.Tag}} {{.ID}}' | grep -E '^(ci-|manual-)' | sort -r | head -n -2 | awk '{print $2}' | xargs -r docker rmi >/dev/null 2>&1 || true
