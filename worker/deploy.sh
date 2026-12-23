#!/bin/bash
# 오늘날씨 비교 기상 서버 배포 (Cloudflare API 직접 호출, wrangler 불필요)
# 필요: CLOUDFLARE_API_TOKEN (Workers 스크립트·KV 편집 권한), CF_ACCOUNT_ID
set -euo pipefail
cd "$(dirname "$0")"
A="${CF_ACCOUNT_ID:?CF_ACCOUNT_ID 필요}"; T="${CLOUDFLARE_API_TOKEN:?CLOUDFLARE_API_TOKEN 필요}"
API="https://api.cloudflare.com/client/v4/accounts/$A"
NAME=today-weather
H=(-H "Authorization: Bearer $T")
# KV 네임스페이스(없으면 만듦)
NS=$(curl -s "${H[@]}" "$API/storage/kv/namespaces?per_page=100" | python3 -c "import json,sys;r=[n['id'] for n in json.load(sys.stdin)['result'] if n['title']=='today-weather-wx'];print(r[0] if r else '')")
if [ -z "$NS" ]; then
  NS=$(curl -s "${H[@]}" -H "Content-Type: application/json" -X POST "$API/storage/kv/namespaces" -d '{"title":"today-weather-wx"}' | python3 -c "import json,sys;print(json.load(sys.stdin)['result']['id'])")
fi
echo "KV: $NS"
# 스크립트 업로드 (대시보드에서 넣은 MET_CONTACT 같은 변수는 keep_bindings 로 유지)
META=$(printf '{"main_module":"index.js","compatibility_date":"2025-09-01","bindings":[{"type":"kv_namespace","name":"WX","namespace_id":"%s"}],"keep_bindings":["plain_text","secret_text"]}' "$NS")
curl -s "${H[@]}" -X PUT "$API/workers/scripts/$NAME" \
  -F "metadata=$META;type=application/json" \
  -F "index.js=@src/index.js;type=application/javascript+module" \
  -F "grib2.js=@src/grib2.js;type=application/javascript+module" | python3 -c "import json,sys;d=json.load(sys.stdin);print('upload',d['success'],d.get('errors'))"
# workers.dev 주소 켜기, 5분 주기 배치
curl -s "${H[@]}" -H "Content-Type: application/json" -X POST "$API/workers/scripts/$NAME/subdomain" -d '{"enabled":true,"previews_enabled":false}' | python3 -c "import json,sys;d=json.load(sys.stdin);print('subdomain',d['success'],d.get('errors'))"
curl -s "${H[@]}" -H "Content-Type: application/json" -X PUT "$API/workers/scripts/$NAME/schedules" -d '[{"cron":"*/5 * * * *"}]' | python3 -c "import json,sys;d=json.load(sys.stdin);print('cron',d['success'],d.get('errors'))"
SUB=$(curl -s "${H[@]}" "$API/workers/subdomain" | python3 -c "import json,sys;print(json.load(sys.stdin)['result']['subdomain'])")
echo "https://$NAME.$SUB.workers.dev"
