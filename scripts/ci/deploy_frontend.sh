#!/usr/bin/env bash
# CI/CD 前端部署脚本 —— 在生产服务器上执行（由 GitHub Actions 通过 SSH 调用，也可手动跑）。
#
# 用法: bash scripts/ci/deploy_frontend.sh <runner构建产物tar.gz的绝对路径>
#
# ⚠️ 红线：本脚本不在服务器上构建。前端构建在 GitHub runner 上完成（frontend-checks
#   job → upload-artifact → deploy job 下载打包 → scp 上传到本机），服务器只做：
#   解包 → 结构校验（挡"传了旧包/坏包/半包"——md5 校验只防"包不同"，结构校验
#   防"包本身不对"）→ 原子替换 dist → 保留线上内容目录与预压缩 .gz 产物 → 同步 SEO index 模板
#   → 公网验证 → 可选 Cloudflare index.html 边缘刷新 → 失败回滚。
#
#   （2026-10-08 之前此脚本在服务器上 npm ci + build——宿主机 1G 内存被构建挤爆
#    会伤线上服务，按千禧拍板改为 runner 构建、服务器零构建。）
set -euo pipefail

PKG="${1:-}"
LIVE=/var/www/blog/dist
STATIC_CACHE_DIR=/data/blog/static-cache

# 保留策略（可用环境变量覆盖）
KEEP_DAYS="${KEEP_DAYS:-3}"            # 旧 chunk（含 .gz）最多在 dist 里留几天
ASSETS_CAP_MB="${ASSETS_CAP_MB:-64}"   # dist/assets 体积上限，超了从最老的旧 chunk 删起
BACKUP_KEEP="${BACKUP_KEEP:-3}"        # /data/My_Blog/_backup/ci-fe-* 保留份数

[ -n "$PKG" ] && [ -f "$PKG" ] || { echo "!! 用法: deploy_frontend.sh <产物tar.gz路径>"; exit 1; }
PKG_SIZE=$(stat -c%s "$PKG")
echo "  产物包: $PKG ($PKG_SIZE B)"

echo "=== 1/5 解包 + 结构校验 ==="
T=$(mktemp -d /tmp/ci_fe.XXXXXX)
NEW="$T/dist"
mkdir -p "$NEW"
tar -xzf "$PKG" -C "$NEW"

# 校验一：必备文件
[ -f "$NEW/index.html" ] || { echo "!! 产物缺 index.html（上传失败或坏包），中止"; exit 1; }
# 校验二：index.html 引用的主 chunk 必须真实存在（挡"半包"）
M=$(grep -o '/assets/index-[A-Za-z0-9_-]*\.js' "$NEW/index.html" | head -1)
[ -n "$M" ] && [ -f "$NEW$M" ] || { echo "!! index.html 引用的主 chunk $M 不在包里（半包），中止"; exit 1; }
# 校验三：产物文件数下限（正常 vite build ≥ 30 个文件；含 .gz 时更多）
FILE_COUNT=$(find "$NEW" -type f | wc -l)
[ "$FILE_COUNT" -ge 30 ] || { echo "!! 产物仅 $FILE_COUNT 个文件（正常应 ≥30），疑似半包，中止"; exit 1; }
GZ_COUNT=$(find "$NEW/assets" -maxdepth 1 -type f -name '*.gz' 2>/dev/null | wc -l || true)
echo "  结构 OK：$FILE_COUNT 个文件（含预压缩 .gz $GZ_COUNT 个），主 chunk $M"

echo "=== 2/5 组装新 dist（保留线上内容目录 + 未过期旧 chunk 及其 .gz）==="
TS=$(date +%Y%m%d-%H%M%S)
mkdir -p "/data/My_Blog/_backup/ci-fe-$TS"
cp -a "$LIVE"/. "/data/My_Blog/_backup/ci-fe-$TS"/ 2>/dev/null || true
for d in uploads data .well-known live2d; do
  if [ -d "$LIVE/$d" ]; then
    rm -rf "$NEW/$d"
    cp -a "$LIVE/$d" "$NEW/$d"
    echo "  保留 $d ($(find "$LIVE/$d" -type f 2>/dev/null | wc -l) 文件)"
  fi
done

# 本次构建自带的 chunk 名单（含 .js/.css 及其 .gz）——裁剪时绝不碰它们
FRESH="$T/fresh-assets.txt"
: > "$FRESH"
if [ -d "$NEW/assets" ]; then
  find "$NEW/assets" -maxdepth 1 -type f -printf '%f\n' | sort > "$FRESH"
fi

# 携带旧 chunk（含 .js/.css/.gz）：本次构建已不再引用、但仍在保留期内的 assets 文件一并带进新 dist。
CARRIED=0
if [ -d "$LIVE/assets" ] && [ -d "$NEW/assets" ]; then
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    b="${f##*/}"
    if grep -qxF "$b" "$FRESH"; then continue; fi
    cp -a "$f" "$NEW/assets/$b"
    CARRIED=$((CARRIED + 1))
  done < <(find "$LIVE/assets" -maxdepth 1 -type f -mtime -"$KEEP_DAYS" 2>/dev/null || true)
fi
echo "  携带未过期旧 chunk（含 .gz）$CARRIED 个（保留 ${KEEP_DAYS} 天）"

# 体积上限：携带多了就从最老的旧 chunk 删起（本次构建自带的永不删；删主文件时一并清理 .gz）
if [ -d "$NEW/assets" ]; then
  CUR_MB=$(( $(du -sk "$NEW/assets" | cut -f1) / 1024 ))
  if [ "$CUR_MB" -gt "$ASSETS_CAP_MB" ]; then
    OVER_KB=$(( (CUR_MB - ASSETS_CAP_MB) * 1024 ))
    find "$NEW/assets" -maxdepth 1 -type f -printf '%T@\t%s\t%p\n' | sort -n | \
    while IFS=$'\t' read -r _ sz p; do
      if [ "$OVER_KB" -le 0 ]; then break; fi
      b="${p##*/}"
      if grep -qxF "$b" "$FRESH"; then continue; fi
      [ -f "$p" ] || continue
      rm -f "$p"
      OVER_KB=$(( OVER_KB - sz / 1024 ))
      if [ -f "${p}.gz" ] && ! grep -qxF "${b}.gz" "$FRESH"; then
        gz_sz=$(stat -c%s "${p}.gz" 2>/dev/null || echo 0)
        rm -f "${p}.gz"
        OVER_KB=$(( OVER_KB - gz_sz / 1024 ))
      fi
    done
    echo "  assets 超 ${ASSETS_CAP_MB}MB，已裁剪至 $(du -sh "$NEW/assets" | cut -f1)"
  fi
fi

echo "=== 3/5 原子替换 & 同步 SEO 模板 ==="
mv "$LIVE" "/var/www/blog/dist.old-fe-$TS"
mv "$NEW" "$LIVE"
chown -R www-data:www-data "$LIVE"

# 同步最新 index.html 到独立目录 /data/blog/static-cache/_template/index.html，
# 供后端 Phase 3 SEO 静态页生成器引用（避免 bind-mount dist 目录导致原子 mv 后 inode 漂移）
if [ -d "$STATIC_CACHE_DIR" ] || mkdir -p "$STATIC_CACHE_DIR/_template" 2>/dev/null; then
  mkdir -p "$STATIC_CACHE_DIR/_template"
  TMP_TPL="$STATIC_CACHE_DIR/_template/.index.html.$$"
  cp -f "$LIVE/index.html" "$TMP_TPL"
  chmod 0644 "$TMP_TPL"
  mv -f "$TMP_TPL" "$STATIC_CACHE_DIR/_template/index.html"

  # 同步刷新已落盘的 SEO 静态页 (/data/blog/static-cache/seo/{hotspots,articles}/*.html + .gz)
  # 中的 Vite 入口 JS/CSS/modulepreload 标签，避免直达文章/热点 URL 继续加载旧版前端包
  if [ -d "$STATIC_CACHE_DIR/seo" ] && command -v python3 >/dev/null 2>&1; then
    python3 - "$LIVE/index.html" "$STATIC_CACHE_DIR/seo" <<'PY' || echo "  ⚠️ SEO 静态页资源标签刷新失败（不阻断发布）"
import gzip, os, re, sys
from pathlib import Path

tpl_html = Path(sys.argv[1]).read_text(encoding="utf-8")
seo_root = Path(sys.argv[2])

asset_re = re.compile(
    r'^\s*(?:<script\s+type="module"[^>]*src="/assets/[^"]+"[^>]*></script>'
    r'|<link\s+rel="(?:modulepreload|stylesheet)"[^>]*href="/assets/[^"]+"[^>]*>)\s*$',
    re.MULTILINE,
)
new_tags = asset_re.findall(tpl_html)
if not new_tags:
    sys.exit(0)
replacement_block = "\n".join(new_tags)

updated = 0
for sub in ("hotspots", "articles"):
    d = seo_root / sub
    if not d.is_dir():
        continue
    for p in d.glob("*.html"):
        raw = p.read_text(encoding="utf-8")
        old_tags = asset_re.findall(raw)
        if not old_tags or old_tags == new_tags:
            continue
        # Remove old asset lines and insert the fresh block before </head>
        cleaned = asset_re.sub("", raw)
        cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
        if "</head>" not in cleaned:
            continue
        new_html = cleaned.replace("</head>", f"{replacement_block}\n</head>", 1)
        data = new_html.encode("utf-8")
        tmp = p.with_name(f".{p.name}.{os.getpid()}.tmp")
        tmp.write_bytes(data)
        os.chmod(tmp, 0o644)
        os.replace(tmp, p)
        gz = p.with_name(f"{p.name}.gz")
        tmp_gz = p.with_name(f".{p.name}.gz.{os.getpid()}.tmp")
        tmp_gz.write_bytes(gzip.compress(data, compresslevel=6))
        os.chmod(tmp_gz, 0o644)
        os.replace(tmp_gz, gz)
        updated += 1

print(f"  SEO 静态页资源标签已同步更新: {updated} 篇")
PY
  fi
fi

echo "=== 4/5 验证 & 可选 Cloudflare 边缘刷新 ==="
HOME_CODE=$(curl -s -o /dev/null -w '%{http_code}' https://blog.qianxi7988.me/)
CHUNK_CODE=$(curl -s -o /dev/null -w '%{http_code}' "https://blog.qianxi7988.me$M")
if [ "$HOME_CODE" != "200" ] || [ "$CHUNK_CODE" != "200" ]; then
  echo "!! 公网冒烟失败 home=$HOME_CODE chunk=$CHUNK_CODE，恢复旧目录"
  rm -rf "$LIVE"; mv "/var/www/blog/dist.old-fe-$TS" "$LIVE"
  exit 1
fi
echo "  生效 chunk: $M (home=$HOME_CODE chunk=$CHUNK_CODE)"

# 可选：若服务器环境或 /data/blog/cloudflare.env 配了 CF_ZONE_ID + CF_API_TOKEN，自动刷新首页边缘缓存
if [ -z "${CF_ZONE_ID:-}" ] && [ -f /data/blog/cloudflare.env ]; then
  # shellcheck disable=SC1091
  set -a; source /data/blog/cloudflare.env; set +a
fi
if [ -n "${CF_ZONE_ID:-}" ] && [ -n "${CF_API_TOKEN:-}" ]; then
  CF_RES=$(curl -sS --max-time 10 -X POST \
    "https://api.cloudflare.com/client/v4/zones/${CF_ZONE_ID}/purge_cache" \
    -H "Authorization: Bearer ${CF_API_TOKEN}" \
    -H "Content-Type: application/json" \
    --data '{"files":["https://blog.qianxi7988.me/","https://blog.qianxi7988.me/index.html"]}' || true)
  if echo "$CF_RES" | grep -q '"success":true'; then
    echo "  Cloudflare 首页边缘缓存已刷新"
  else
    echo "  ⚠️ Cloudflare 缓存刷新失败（不阻断发布）"
  fi
fi

# 顺带抽查一个携带过来的旧 chunk —— 验不到等于没做（抽查失败不阻断发布）
if [ "$CARRIED" -gt 0 ] && [ -s "$FRESH" ]; then
  OLD_B=$(find "$LIVE/assets" -maxdepth 1 -type f ! -name '*.gz' -printf '%f\n' | sort \
          | grep -vxF -f "$FRESH" | head -1 || true)
  if [ -n "${OLD_B:-}" ]; then
    OLD_CODE=$(curl -s -o /dev/null -w '%{http_code}' "https://blog.qianxi7988.me/assets/$OLD_B")
    echo "  旧 chunk 抽查: /assets/$OLD_B → $OLD_CODE"
    [ "$OLD_CODE" = "200" ] || echo "  ⚠️ 旧 chunk 抽查非 200（不影响本次发布，但保留机制可能没生效）"
  fi
fi
echo "DEPLOY_FRONTEND_OK $M"

echo "=== 5/5 清理 ==="
rm -rf "$T"
# 旧 dist 目录保留最近 2 份（回滚路径：mv dist.old-fe-<TS> dist）
ls -d /var/www/blog/dist.old-fe-* 2>/dev/null | sort | head -n -2 | xargs -r rm -rf || true
# _backup 全量副本保留最近 BACKUP_KEEP 份
ls -d /data/My_Blog/_backup/ci-fe-* 2>/dev/null | sort | head -n -"$BACKUP_KEEP" | xargs -r rm -rf || true
echo "  保留 dist.old-fe-* $(ls -d /var/www/blog/dist.old-fe-* 2>/dev/null | wc -l) 份 / _backup/ci-fe-* $(ls -d /data/My_Blog/_backup/ci-fe-* 2>/dev/null | wc -l) 份"
