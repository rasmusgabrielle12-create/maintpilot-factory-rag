#!/bin/zsh
set -eu

# Publish only this demo's public assets, never credentials or original app data.
demo_source_dir="$(cd "$(dirname "$0")" && pwd)"
demo_runtime_dir="${HOME}/Library/Caches/MaintPilot-twin-demo"
demo_service_label="local.maintpilot.twin-demo"
mkdir -p "$demo_runtime_dir/site"
for demo_asset in index.html styles.css app.js equipment-models.js equipment-internals.js factory-finish.js demo-domain.js alarm-disposition.js point-quality.js disposition-ui.js; do
  cp "$demo_source_dir/$demo_asset" "$demo_runtime_dir/site/$demo_asset"
done
if launchctl list "$demo_service_label" >/dev/null 2>&1; then
  launchctl remove "$demo_service_label"
fi
launchctl submit -l "$demo_service_label" \
  -o "$demo_runtime_dir/server.log" -e "$demo_runtime_dir/error.log" \
  -- /usr/bin/python3 -m http.server 4176 --bind 127.0.0.1 \
  --directory "$demo_runtime_dir/site"
for demo_attempt in {1..10}; do
  if curl --fail --silent --max-time 2 http://127.0.0.1:4176/app.js >/dev/null; then
    print '演示服务已启动：http://127.0.0.1:4176/?v=26'
    exit 0
  fi
  sleep 1
done
print -u2 "启动检查未通过，请查看 $demo_runtime_dir/error.log"
exit 1
