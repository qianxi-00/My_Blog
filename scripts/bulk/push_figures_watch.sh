#!/usr/bin/env bash
# 论文原图推图床 watcher：容器把 manifest 落 _pending/，这里逐个推 My_image，
# 成功移 _done/，失败重试 3 次后移 _failed/；flock 防并发，失败件 20 分钟后回炉。
set -uo pipefail
ROOT=/data/blog/data/pipeline/figures
PENDING=$ROOT/_pending
DONE=$ROOT/_done
FAILED=$ROOT/_failed
LOG=/data/blog/logs/push-figures.log
mkdir -p "$PENDING" "$DONE" "$FAILED"

exec 9>/data/blog/data/pipeline/.pushfig.lock
flock -n 9 || exit 0

shopt -s nullglob
for mf in "$PENDING"/*.json; do
  [ -f "$mf" ] || continue
  base=$(basename "$mf")
  ok=0
  for attempt in 1 2 3; do
    if /data/blog/scripts/push_figures.sh "$mf" >> "$LOG" 2>&1; then ok=1; break; fi
    echo "$(date -Is) RETRY($attempt) $base" >> "$LOG"
    sleep 6
  done
  if [ "$ok" = "1" ]; then
    mv -f "$mf" "$DONE/$base" 2>/dev/null
    echo "$(date -Is) OK  $base" >> "$LOG"
  else
    mv -f "$mf" "$FAILED/$base" 2>/dev/null
    echo "$(date -Is) FAIL $base（重试 3 次仍失败，20 分钟后自动回炉）" >> "$LOG"
  fi
done

find "$FAILED" -maxdepth 1 -name "*.json" -mmin +20 2>/dev/null | while read -r f; do
  mv -f "$f" "$PENDING/" && echo "$(date -Is) REQUEUE $(basename "$f")" >> "$LOG"
done
