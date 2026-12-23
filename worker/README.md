# 오늘날씨 비교 날씨 서버 (Cloudflare Worker)

주소: https://today-weather.k-rebirth7-03a.workers.dev (계정 03a42754…, 스크립트 이름 `today-weather`, KV `today-weather-wx`)

| 경로 | 내용 |
|---|---|
| `GET /v1/met?lat=&lon=` | 노르웨이 기상청 MET Norway Locationforecast 2.0 compact 를 그대로 전달. 좌표 소수점 4자리, User-Agent 에 앱 이름+연락처, 응답 `Expires` 전에는 다시 묻지 않고(인스턴스 메모리 캐시), 만료 뒤에는 `If-Modified-Since` 로 확인 |
| `GET /v1/gfs?lat=&lon=` | 미국 NOAA GFS 0.25° 한국 영역 배치 자료에서 지점 시계열(3시간 간격, 168시간). 기온 °C, 직전 3시간 강수량 mm, 전운량 %, 눈 여부. 배치가 없거나 30시간보다 오래되면 503 → 앱은 미국 행을 숨김 |
| `GET /v1/health` | 배치 상태 |
| `POST /v1/batch` | 점검용 수동 배치 1회(1분에 한 번) |
| cron `*/5 * * * *` | 6시간 간격 GFS 런(00/06/12/18Z, 런 시각 + 4시간 30분 뒤부터)을 NOMADS grib filter 에서 한국 영역(북위 33~39°, 동경 124~132°)·필요 변수(2m 기온, 누적 강수, 전운량, 눈)만 잘라 받아 KV 에 JSON 으로 저장. 무료 요금제 한도(호출당 CPU 10ms, 외부 요청 50개)에 맞춰 한 번에 8스텝씩, 57스텝을 8번에 나눠 처리 |

요청 경로에서는 GRIB 를 받지도 해독하지도 않는다. GRIB 해독은 배치에서만(`src/grib2.js`, NOMADS 가 잘라 준 단순 패킹 격자만 지원 — eccodes 와 값이 정확히 같은 것을 확인함).

## 환경변수
- `MET_CONTACT`: MET User-Agent 에 붙는 연락처(대시보드 > Workers > today-weather > 설정 > 변수). 배포 스크립트는 이 값을 건드리지 않는다(`keep_bindings`).

## 배포
```
CF_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... ./deploy.sh
```
## 로컬 시험
- `node test_grib.mjs <파일.grib2>` : GRIB 메시지 목록
- `node test_batch.mjs` : 모의 KV 로 실제 NOMADS 런 전체 배치 + 지점 조회
