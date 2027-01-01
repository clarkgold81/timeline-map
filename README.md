# Timeline Map — 내 1년 이동 지도 (독립 웹 버전)

Google 지도 타임라인 내보내기 파일(안드로이드 **Timeline.json** · 아이폰 **location-history.json**)을 브라우저에서만 읽어
1년의 이동을 실제 지도 위에 재생·분석하는 **정적 웹 앱 MVP**입니다.
빌드 도구·서버·데이터베이스·API 키가 필요 없고, 폴더를 그대로 GitHub Pages / Vercel / Cloudflare Pages에 올리면 끝납니다.

- 라이브 데모 데이터: 가상의 **세계 일주** (서울 → 도쿄 → 방콕 → 두바이 → 파리 → 런던 → 뉴욕 → 샌프란시스코 → 서울, 실제 기록 아님)
- 지도: Leaflet 1.9.4 (로컬 vendored) + Esri World Dark Gray 타일 (키 없음) + OpenStreetMap 기본 지도
- 렌더링: 지도 위 Canvas 오버레이(이동수단별 `Path2D` 배치) — 수만 GPS 점도 가볍게 재생

---

## 1. 기능

| 구분 | 내용 |
|---|---|
| 업로드 | 드래그&드롭 · 파일 선택 (`<input type="file" accept=".json,application/json,application/octet-stream,text/plain">`). 파일명·MIME으로 미리 거부하지 않고 내용을 읽어 판단(안드로이드 선택기 대응). 33.6MB(3,595 세그먼트) 파일을 약 **90ms**에 파싱 |
| 업로드 상태 | 진행 바 · 드로어 안에 계속 남는 결과/오류 배너(`#uploadNote`) · `File.text()` 실패 시 `FileReader` 폴백 · rAF가 멈춰 있어도 `setTimeout` 폴백으로 진행 |
| 로컬 캐시 자동 복원 (v16) | 한 번 고른 타임라인을 **브라우저 `IndexedDB`(`timeline-map-cache-v1`)에만 저장**해 다음 접속 때 다시 고르지 않아도 즉시 열림. `timeline` 저장소에는 33.6MB 원본 JSON 문자열 대신 **이미 파싱된 경량 데이터셋(`dataset`)** + `fileName` + `fileSize` + `savedAt`을 저장하고, **`photos` 저장소**에는 사진 위치 핀 배열(`{t, lat, lng, name, kind, size}`)을 저장. 페이지 로드 시 캐시가 있으면 데모 없이 바로 복원하고 `#uploadNote` 배너에 `저장된 기록 불러옴: <파일명> · <날짜/시간>` + **`데모 보기 / 저장 삭제`** 버튼 표시, 없으면 기존처럼 가상 세계 일주 데모. 새 파일을 올리면 캐시를 덮어쓰고, 업로드 카드의 **`데모로 되돌리기 (캐시 삭제)`** 버튼으로 IndexedDB를 비우고 데모로 복귀(`저장된 파일 캐시를 지웠습니다.`). 사진 핀은 새로고침 후 좌표·시각·파일명으로 복원되며 `캐시됨 (썸네일 재선택 가능)`으로 표시(같은 사진을 다시 고르면 그 핀에 썸네일 재연결). 시크릿 모드·`QuotaExceededError`에서도 토스트 안내만 하고 앱은 계속 동작 |
| 파싱 | `semanticSegments`의 `timelinePath` · `activity` · `visit`만 사용, **`rawSignals`는 아예 읽지 않음** (문자열에서 `semanticSegments` 배열 블록만 잘라 `JSON.parse`) · 아이폰 `location-history.json`처럼 **최상위가 배열**인 파일도 지원 (`timelinePath` 점 시각은 `time` 또는 `durationMinutesOffsetFromStartTime` 폴백). **v24: 좌표 파서 `parseGeo()` 통합** — 아이폰의 `"geo:37.5665,126.9780"`, 안드로이드의 `"37.5665°, 126.9780°"`·`"37.5665, 126.9780"`, `[lat,lng]`, `{lat,lng}`, `{latitudeE7,longitudeE7}`, `{latLng:…}`, `{placeLocation:…}` 전부 인식. UTF-8 BOM 제거. 구형 Takeout `timelineObjects`(`placeVisit`·`activitySegment`)와 `Records.json`(`locations:[{latitudeE7,longitudeE7,timestamp}]`)도 자동 변환. 0건이면 오류 배너에 **최상위 타입·개수·첫 항목 키 목록(값 제외)** 을 표시 |
| 이동수단 | 도보 · 러닝 · 지하철 · 버스 · 차량 · 기차 · 자전거 · 오토바이 · 비행 · 기타 — 색상 구분 + 클릭 필터(숨기기/보이기) |
| 방문지 | 방문(`visit`)을 **100m 근접 클러스터**로 묶고 방문 횟수 **Top 10** · 클릭 시 확대 + 상세 팝업 |
| 집 제외 (v12) | `자주 간 곳` 카드 안 **`집 제외` 토글**(기본 켜짐) — `visit.topCandidate.semanticType`이 `TYPE_HOME`/`HOME`/`INFERRED_HOME`이거나 `userLocationProfile.frequentPlaces`의 `HOME` 또는 이름·라벨이 `집`/`Home`인 클러스터를 `isHome`으로 판별해 Top 10 목록과 지도 위 클러스터 원·라벨에서 숨김(이동 경로·재생 선은 그대로). 끄면 `집 포함`으로 다시 모두 표시. 각 항목의 **`집으로 숨기기`** 버튼으로 다른 장소를 수동으로 집 취급할 수도 있음(해제 가능). 설정은 `localStorage`(`timeline-map.home.exclude.v12` · `timeline-map.home.manual.v12`)에 저장 |
| 재생 (v20) | **하루당 초 스테퍼 단독 UI: `하루당 [−] 1.0초 [+]`** — 버튼 한 번에 0.1초씩 증감(0.1초~10.0초, 기본 1.0초, 소수 1자리 고정 표시, 정수 텐스 계산). v20에서 속도 기준 토글(km당 모드)을 완전히 제거해 하루당 하나만 남겼다. 꾹 누르면 400ms 뒤 85ms 간격으로 연속 증감하고, 한계값(`0.1초`/`10.0초`)에서는 해당 버튼이 비활성화된다. **하루 내 거리 비례 분할**: 일반 이동(`!long`)은 그날의 `daySec`을 이동 거리(`a.dist`, km) 비율로 나눠 갖는다 — `dur_i = daySec × (dist_i ÷ Σdist_normal)`. 예: 하루당 1.0초 · 0.5km 도보 + 9.5km 지하철 → 50ms + 950ms = 1,000ms. 거리 합이 0인 예외일은 `daySec ÷ 일반 이동 수` 균등 분할, 거리 0km 이동은 0ms로 즉시 다음 이동으로 넘어간다(NaN/Infinity 없음). **나라 이동(비행·≥500km, `long`)은 `3.0초` 고정(`LONG_MOVE_MIN_SEC = 3.0`)** — `daySec`과 무관하게(1.0초든 10.0초든) 정확히 3,000ms를 별도로 확보해 로컬 이동의 `daySec`을 잡아먹지 않는다(비행이 있는 날 = 비행 `3,000ms` + 로컬 이동 거리 비례 합계 `daySec`). 데모 비행일 2026-05-12 실측: 비행 3,000ms + 로컬 이동 합계 1,000ms. 속도 힌트는 `하루 1.0초 (거리 비례 · 비행 3.0초)`. 선택 기간(전체·월별·하루)의 실제 이동(`activity`)을 **로컬 날짜(`YYYY-MM-DD`)별로 묶어** 이동이 1건 이상 있는 날(active days)만 시간순으로 재생한다. 하루 안의 빈 체류 시간과 이동이 0건인 빈 날짜는 건너뛴다. 스크러버는 활성 날짜 기준 `(dayIdx + 하루 진행률) / 활성 날짜 수`, HUD는 `일 3 / 207 · 이동 12 / 1,113`(모바일 ≤600px에서는 `3 / 207일 · 이동 12`로 축약). 속도는 `localStorage`(`timeline-map.day.sec.v17`)에 저장. |
| 엔딩 아웃트로 (v17) | 마지막 이동이 끝나면 즉시 멈추지 않고 **`3.0초`(`OUTRO_MS = 3000`) 동안 `easeInOutCubic` 곡선으로 현재 카메라 → 선택 기간의 모든 동선이 한 화면에 들어오는 fit 뷰로 줌아웃**한다. 아웃트로 중에는 완료된 전체 동선(`progress = 1.0`, 누적 km 유지)이 그려지고, 3.0초가 끝나면 정확히 목표 뷰에서 멈추며 재생 버튼이 `▶`로 돌아온다. 아웃트로 도중 재생/일시정지·스크러버·지도 드래그/휠·기간/이동수단 필터 변경 시 즉시 취소되고 사용자 조작이 우선한다. 지도 `minZoom`을 0으로 낮춰 모바일에서도 전 세계 동선이 여백과 함께 온전히 들어온다. |
| 재생 (v14 → v17 균등 분할 → v18 거리 비례 분할 → v20 하루당 단독 UI → v21 지명·이징 → v22 80% 이징) | 이동 1회당 초 스테퍼(v14)의 0.1초 업/다운 스테퍼 UI·꾹 누르기·정수 텐스 계산은 v17·v18·v20에 그대로 유지된다. v18부터 하루 배분은 `daySec ÷ K` 균등 분할을 일반 이동 거리 비례(`daySec × dist_i ÷ Σdist`)로 대체했고, v20에서 속도 기준 토글(km당 모드)을 제거해 `하루당 [−] 1.0초 [+]` 단독 UI로 정리했다. 나라 이동(비행·≥500km)은 `3.0초` 고정으로 별도 확보한다. |
| 기간 필터 | 전체 / 월별(12개월 막대 클릭) / 하루(기록 있는 날 목록). 기간·초기 화면은 맞춤 줌에서 카메라 줌 배수만큼 보여 줌 |
| 카메라 줌 확대 (v15) | **v14 대비 `0.5× · 1× · 2× · 4×` 모든 배수를 정확히 `+1.0` 레벨(2배) 더 확대** — `1×`(기본) = `ZOOM_OUT 0.0` (v12의 1×와 동일, v14의 2×와 같은 화면). 단계: `0.5×` = 1.0(cap 12) · **`1×` = 0.0(cap 13)** · `2×` = -1.0(cap 14) · `4×` = -2.0(cap 15). v14 스테퍼/집 제외/HEIC/정중앙 0.00px/KeepTileLayer ±6는 그대로 |
| 카메라 줌 (v10 → v17 기준) | 재생바의 컴팩트 드롭다운 **`줌 1×`** — **v15: `1×`(기본) = `ZOOM_OUT = 0.0`(v12의 1×와 동일, v14보다 정확히 2배 확대한 화면)** · `0.5×`(1.0, v14의 1×) · `2×`(-1.0, v14의 4×) · `4×`(-2.0). 배수는 `2^(줌 레벨 오프셋)`으로 모든 줌 목표·상한·맞춤 줌에 일관되게 적용(1× 기준 대비 0.5× +1.0 · 2× −1.0 · 4× −2.0). 변경 즉시 자동 추적 목표 줌과 현재 뷰가 부드럽게 반응. v17에서 `◎ 자동 추적` 버튼은 제거(항상 자동 추적). `localStorage`(`timeline-map.zoom.mult.v10`)에 저장해 새로고침 후에도 유지 |
| 카메라 줌 전환 (v11) | v8(느긋)과 v9(빠릿)의 **중간** 속도로 이동하는 느낌을 살림 — `tauZoomOut` 280/320/370/430ms(v9 160/180/200/240 · v8 400/460/540/640), `tauZoomIn` 220/250/290/330ms(v9 120/140/160/180 · v8 320/360/420/480), 줌 변화 속도 상한 2·3초/이동 18/18 · 1초/이동 10/10 · 0.5초/이동 6.5/7 · 0.3초/이동 5/5.5, 비행 중 tau 상한 260/220ms. 정중앙 고정·비행 3초·줌 선택(1× 기본)·타일 유지(±6)는 v10 그대로 |
| 자동 추적 카메라 | **시네마틱 자동 추적 — v17부터 버튼 없이 항상 켜짐**. 재생 중에는 현재 위치를 따라가며 이동수단·거리에 맞춰 동적 줌인·줌아웃한다. **v21: 카메라 팬(중심 lat/lng)에 부드러운 지수 이징**(`alpha = 1 - exp(-dt/tau)`), **v22: 90% → 80% 느낌으로 더 부드럽게 완화** — `TAU_PAN_MS = 200ms`(60fps 프레임당 ~8% · 0.25초에 ~72% 수렴), 나라 이동(비행·≥500km)은 `TAU_PAN_FLIGHT_MS = 140ms`. 커서가 화면 중심에서 뷰포트 최소변의 **22%를 넘지 않도록 소프트 클램프**(`PAN_CLAMP_FRAC = 0.22`), 30%를 넘는 급점프는 즉시 스냅(`PAN_SNAP_FRAC = 0.30`). 일시정지·스크러버 이동·초기화(↺)·이전/다음 날짜·재생 시작·아웃트로 진입 시에는 즉시 정중앙(`0.00px`) 동기화. 일시정지 중에는 지도를 자유롭게 드래그·줌할 수 있고, 다시 `▶`/Spacebar로 재생하면 즉시 현재 이동 위치 추적을 재개한다. **v15 기본 1× = v14의 모든 배수보다 +1.0 레벨(2배) 확대(zoom 0.0)** — **속도 연동 줌 상한**(1× 기본 도시 줌: 2초/일 15.5 · 1초/일 13.0 · 0.5초/일 11.7 · 0.3초/일 10.6, 하루 보기는 +1.5 완화; 사용자 줌 배수만큼 이동). 비행은 출발 도시 → 대권 아크 크루즈 → 도착 도시 3단계. **v20: 일반 이동은 하루당 거리 비례, 비행·장거리(≥500km) 나라 이동은 `3.0초` 고정**. 줌 감쇠 시상수·속도 상한은 v11(중간값) 그대로 |
| 현재 위치 지명 (v21) | 지도 좌상단 HUD 카드에 **`📍 서울 관악구`** 형태의 한 줄 현재 위치/이동 지명을 실시간 표시·갱신한다. **100% 브라우저 내부 오프라인 판별** — 내장 지명 테이블 **201곳**(한국 112: 서울 25개 자치구 + 인천 9 + 경기 주요 시 33 + 전국 주요 도시 45 / 해외 89: 도쿄·오사카·방콕·두바이·파리·런던·뉴욕·샌프란시스코 등 `demo-data.js`의 모든 방문 도시 포함)과의 거리 계산만 하며 외부 역지오코딩 API 호출은 **0건**(GPS 좌표 외부 전송 없음). 규칙: ① 나라 이동(비행·≥500km, `isLongMove`) 중에는 **`출발지 → 도착지`**(예: `인천공항 → 도쿄`, `도쿄 → 방콕`, `파리 → 런던`) ② 일반 이동·도착 시 가장 가까운 내장 지명(한국 시/구 반경 ~12km, 해외 도시 ~60km, 그 밖은 가장 가까운 지명 ~200km 폴백). 클러스터에 명시적 이름이 있고 집 제외 ON의 `집`이 아니면 **`서울 종로구 · 광화문 광장`**처럼 보조 표시 ③ 엔딩 아웃트로 중에는 **`전체 동선 · 143일`**(실제 파일 207일) 요약 유지. 성능: 직전 계산 좌표와 **0.002°(~200m) 미만** 차이이고 같은 상태면 계산·DOM 쓰기 스킵, 텍스트가 같으면 DOM 쓰기 스킵. UI: `.hud-loc` 한 줄(`white-space: nowrap`, `text-overflow: ellipsis`, `max-width: min(250px, calc(50vw - 40px))` — 320/390 모바일에서 지도 중앙 마커를 가리지 않게 폭 제한) |
| 통계 | 총 이동 거리 · 기간 · 기록 일수 · 활동 · 방문 · 방문지, 이동수단별 막대, 월별 막대, 자주 간 곳 Top 10, 일자별 타임라인 |
| 공유 | **현재 화면 PNG 저장** — 타일 + 경로 + 커서 + 날짜/누적 km 카드 + "브라우저에서만 처리" 워터마크. v22부터는 아래 **SNS 공유 이미지 카드**와 **15초 릴스**도 함께 제공 |
| 공유 이미지 카드 (v22) | **플레이 완료(엔딩 3.0초 전체 줌아웃 아웃트로 종료) 직후 `#shareCard` 바텀시트가 슬라이드 업**되고, 헤더의 **`이미지 공유`** 버튼으로 언제든 다시 열 수 있다. **`1080×1920`(9:16 인스타 스토리·카톡·X 최적화) PNG를 100% 브라우저 안에서 오프스크린 `<canvas>`로 생성**(외부 업로드 0건). 디자인: 다크 에디토리얼 — 상단 `2026 나의 이동 기록` 타이틀 + 기간(`YYYY.MM.DD — YYYY.MM.DD`), 중앙 전체 동선 미니뷰(카메라 줌아웃과 같은 전체 범위, 이동수단별 네온 경로 + 출발/도착 마커 + 주요 방문지 라벨), 하단 3개 통계 카드(**총 이동 거리 · 기록일 · 이동 횟수**), **`집 제외` 반영 주요 방문 지명 Top 3**(내장 지명 테이블, 같은 지명은 방문 횟수 합산 — 집 제외 ON이면 `집` 노출 0), 작은 `timeline-map` 워터마크. 배경 타일은 `crossOrigin='anonymous'` Esri Dark Gray 타일을 시도하고, 로드 실패·`getImageData` tainted 감지 시 **다크 벡터 격자 배경 + 경로 + 지명 폴백**으로 `toBlob()` 100% 성공을 보장한다. 버튼: **`공유하기`**(`navigator.canShare({files})` 지원 시 Web Share API 시트, 미지원 시 PNG 다운로드 + 토스트) · **`저장`**(`timeline-recap.png`) · **`다시 보기`**(모달 닫고 처음부터 재생) · 닫기(×/배경/Esc) |
| 15초 요약 릴스 (v22 → v23) | 공유 카드 안 **`🎬 15초 릴스`** 버튼 → `MediaRecorder` + 오프스크린 `1080×1920` `<canvas>`(30fps, 100% 클라이언트 사이드)로 **15초(450 frames @ 30fps)** 세로 영상을 만든다. **v23 코덱 순서: `video/webm;codecs=vp9` → `video/webm;codecs=vp8` → `video/webm` → `video/mp4;codecs=avc1` → `video/mp4`** — Android Chrome이 `video/mp4;codecs=avc1`을 지원한다고 보고하면서도 `stop()`/`onstop`이 누락되거나 잘린 파일을 내는 사례가 있어 WebM을 먼저 쓴다(WebM 미지원 iOS Safari는 자동으로 MP4). `start(250)` 타임슬라이스로 250ms마다 청크를 모으고, `stop()` 후 2.5초 안에 `onstop`이 안 오면 `requestData()` → 1.8초 더 안 오면 남은 청크로 강제 완료, 청크가 0바이트면 **다음 코덱 후보로 자동 폴백**(오류 배너에 실패 사유 표시). 진행률은 프레임 수가 아니라 실제 경과 시간(`performance.now() - startedAt`) 기준이고, 별도 절대 안전 타이머(15.8초)가 타이머가 밀려도 `stop()`을 보장한다. 생성 15초 동안 **Screen Wake Lock**으로 화면 꺼짐을 막는다. 구성: **0~11초** 전체 동선 하이라이트 재생(날짜 `YYYY. M. D. 요일` · 실시간 한국어 지명 · 누적 km · `이동 n / N` HUD + 네온 경로 궤적 + 커서 글로우/트레일 + 부드러운 팬 추적 + CORS 안전 타일/격자 배경) → **11~13초** `easeInOutCubic` 전체 줌아웃(라벨·출발/도착 페이드인) → **13~15초** 공유 이미지와 같은 `1080×1920` 요약 엔드카드(총 거리 · 기록일 · 이동 횟수 · 집 제외 Top 3 지명) 페이드인. 진행 상태 UI: 버튼 아래 진행률 바 + `릴스 생성 중... 42%` → `마무리 인코딩 중… 100%` + **`취소`**. 완료 시 `<video controls playsinline muted>` 미리보기 + 크기 배지(`15초 · 1080×1920 · 4.6 MB · WEBM`) + **`릴스 공유하기`**(`navigator.share({files})` 우선) / **`릴스 저장`**(진짜 `<a href="blob:…" download="timeline-recap.webm">` 링크 — 모바일 크롬에서 직접 탭으로 저장) / `이미지로 보기`. **v24: 화면 가림(다른 앱 전환·화면 꺼짐) 대응** — 페이지가 hidden이 되면 `MediaRecorder.pause()` + 애니메이션 시계 정지, 다시 보이면 `resume()`하고 **멈춘 지점부터 이어서 녹화**(일시정지 시간은 영상 타임라인에서 제외). **WebM Duration은 EBML을 직접 훑어 잰 실제 마지막 프레임 시각**으로만 패치(무조건 15초로 박지 않음) — 실측 길이가 15초보다 0.8초 이상 짧으면 자동으로 한 번 다시 녹화하고, 그래도 짧으면 배지에 `⚠ 6.1초`처럼 정직하게 표시 + `영상이 6.1초에서 끊겼어요` 안내. 배지 길이도 실측값(`15.1초` 등) |
| 보너스 | **로컬 사진 EXIF 일괄 스캔 (v11: JPEG + HEIC/HEIF·AVIF)** — 휴대폰 다중 선택 · PC `폴더째 선택(webkitdirectory)` · JPEG는 파일 앞 **64KB만** `slice(0, 65536)`, HEIC/HEIF·AVIF는 같은 64KB 헤드로 `ftyp`/`meta`를 보고 **`iinf`(Exif item_ID) + `iloc`(오프셋·길이)로 Exif item 부분만 정확히 추가 슬라이스**(전체 파일 로드 0건, Pure JS ISOBMFF 파서) · 진행률 표시 · 이어 추가 + 중복 제거((촬영시각+좌표) 또는 파일명+크기) · 최근 40장만 JPEG 썸네일(ObjectURL) 유지, HEIC는 `HEIC` 배지+촬영시각+파일명 팝업, 250장 초과 시 가벼운 원형 마커 · 추출한 위치만 **`photo-locations.json`**으로 저장/다시 불러오기(타임라인 업로드와 독립) |
| 반응형 | 320px ~ 1440px. 모바일에서는 분석 패널이 드로어로 열림, 가로 넘침 없음 |
| 지도 스타일 | 우상단 `다크 / 기본` 토글. 타일 실패 시 자동 폴백(다크 → OSM 기본 → Esri Street) + 안내. 확대·축소 중 빈 화면이 없도록 **깜박임 방지 타일 레이어**(전체 무효화·로딩 취소 금지, 새 레벨이 채워질 때까지 이전 레벨 타일을 스케일해 유지, 레벨 전환 스로틀, `keepBuffer` 6) + **항상 깔린 저줌 베이스**(Esri Dark Gray, 줌 4 타일을 확대해 표시) |

### 프라이버시 설계 (100% 로컬)

- **파일은 브라우저 안에서만** `File.text()` → 메모리 파싱 → Canvas/Leaflet 렌더로 처리됩니다. 업로드·분석·광고 스크립트 없음, 외부 폰트 없음.
- 네트워크 요청은 **지도 타일뿐**(Esri · OpenStreetMap). 좌표가 어떤 서버로도 전송되지 않으며, 역지오코딩도 하지 않습니다. (v21 지도 상단 위치 지명도 브라우저에 내장된 201곳 지명 테이블과의 로컬 거리 계산만 사용합니다 — 외부 API 요청 0건. v22 공유 이미지 카드·15초 릴스도 100% 브라우저 안에서 생성되며, 이미지/영상은 어디로도 자동 전송되지 않고 사용자가 `공유하기`를 누를 때만 OS 공유 시트로 넘깁니다.)
- **파일은 내 기기 브라우저(IndexedDB)에만 저장되며 서버로 전송되지 않습니다.** (v16) 파싱된 타임라인 데이터셋과 사진 위치 핀은 브라우저의 `IndexedDB` 데이터베이스 `timeline-map-cache-v1`의 `timeline` · `photos` 저장소에만 남고, 업로드 카드의 `데모로 되돌리기 (캐시 삭제)` 또는 배너의 `저장 삭제`로 언제든 지울 수 있습니다. localStorage에는 **설정값만**(카메라 줌 배수 `timeline-map.zoom.mult.v10`, 집 제외 토글 `timeline-map.home.exclude.v12`, 수동 집 지정 좌표 키 `timeline-map.home.manual.v12`, 하루당 초 `timeline-map.day.sec.v17`) 저장합니다.
- 기본 화면의 데모 데이터는 **창작한 가상의 샘플**이며 실제 사용자 데이터와 무관합니다.

---

## 2. 폴더 구조

```
web-apps/timeline-map/
├── index.html            화면 구조 (헤더 · 사이드바 · 지도 · 재생바)
├── styles.css            다크 테마 · 반응형 (320/390/1280)
├── app.js                파싱 · 집계 · Canvas 렌더 · 재생 · UI · PNG 내보내기
├── demo-data.js          가상의 세계 일주 데모 Timeline (8개 도시 · 장거리 비행 8편 · 12개월)
├── exif.js               경량 순수 JS EXIF 파서 — JPEG APP1 + HEIC/HEIF·AVIF ISOBMFF(meta iinf/iloc → Exif item) (GPS · DateTimeOriginal · OffsetTimeOriginal)
├── vendor/leaflet/       Leaflet 1.9.4 (BSD-2, 오프라인 벤더링)
└── README.md
```

빌드 스텝 없음. 모든 경로가 상대 경로라서 `https://아이디.github.io/저장소이름/` 같은 하위 경로에서도 그대로 동작합니다.

---

## 3. 내보내기 파일 준비 (Google 지도 앱)

- **안드로이드**: 설정 → 위치 → 위치 서비스 → 타임라인 → **타임라인 데이터 내보내기** → `Timeline.json` 저장
- **아이폰**: Google 지도 앱 → 프로필 → 설정 → 개인 콘텐츠 → **타임라인 데이터 내보내기** → 파일에 저장 → `location-history.json`

이 웹 앱에서 **[내 파일 올리기]** 또는 첫 화면 왼쪽 패널에 드래그&드롭

형식:
- 안드로이드 `Timeline.json`: `{ "semanticSegments": [ { "startTime", "endTime", "timelinePath" | "activity" | "visit" }, ... ], "rawSignals": [...], "userLocationProfile": {"frequentPlaces": [...]} }`
- 아이폰 `location-history.json`(v24): 최상위가 배열 `[ { "startTime", "endTime", "visit" | "activity" | "timelinePath" }, ... ]` — 좌표가 `"geo:37.5665,126.9780"` 문자열이어도 자동 인식(`visit.topCandidate.placeLocation`, `activity.start`/`end`, `timelinePath[].point`), `timelinePath` 점 시각이 `durationMinutesOffsetFromStartTime`이어도 자동 처리. `placeID`(대문자 ID)도 인식
- 구형 Takeout: `{ "timelineObjects": [ { "placeVisit": … } | { "activitySegment": … } ] }` / `{ "locations": [ { "latitudeE7", "longitudeE7", "timestamp" | "timestampMs" } ] }`(Records.json)도 자동 변환
- 지원하지 않는 형식이면 오류 배너에 `최상위 객체 {…} · items[2] 첫 항목 {kind, payload}`처럼 **키 이름·개수만**(좌표 등 값 제외) 표시해 캡처만으로 원인을 알 수 있습니다
- `visit.topCandidate.semanticType`이 `INFERRED_HOME`/`INFERRED_WORK`이고 `frequentPlaces`에 `HOME`/`WORK` 라벨이 있으면 클러스터를 **집 / 직장**으로 표시합니다. (집·직장이 100m 안이면 `집·직장`)
- Google 내보내기에는 장소 **이름**이 없으므로 나머지는 `장소 1`, `장소 2`… 로 표시됩니다(팝업에 좌표·머문 시간·처음/마지막 방문 표시). `topCandidate.name` 필드가 있으면 그 이름을 사용합니다.
- `timelinePath` 점은 같은 시간대의 `activity` 구간 안에 들어가는 점만 실제 경로로 이어 그립니다(나머지 정지 중 점은 무시). `activity`가 하나도 없는 파일이면 `timelinePath` 전체를 `기타` 경로로 그립니다.
- 날짜 경계·시각 표시는 브라우저의 로컬 시간대를 따릅니다.

---

## 4. 로컬 실행

```bash
cd web-apps/timeline-map
python3 -m http.server 8000
# 브라우저에서 http://localhost:8000 열기
```

> `index.html`을 `file://`로 직접 열어도 대부분 동작하지만, 일부 환경에서는 OSM 타일이 Referer 없음으로 거부될 수 있어 간단한 로컬 서버를 권장합니다.
> 이 폴더 밖으로 나가는 요청은 지도 타일(Esri/OSM)뿐입니다.

---

## 5. 배포 (서버비 0원)

### GitHub Pages
```bash
cd web-apps/timeline-map
git init && git add . && git commit -m "Timeline Map MVP"
gh repo create timeline-map --public --source=. --push
gh api -X POST repos/:owner/timeline-map/pages -f "source[branch]=main" -f "source[path]=/"
# → https://<아이디>.github.io/timeline-map/
```
(또는 저장소 Settings → Pages → Branch `main` / `(root)`)

### Vercel
```bash
cd web-apps/timeline-map
npx vercel --prod        # 또는 vercel.com에서 폴더를 통째로 드래그&드롭
```
Framework Preset: **Other**, Build Command 없음, Output Directory `.`

### Cloudflare Pages
- 대시보드 → Workers & Pages → Create → Pages → **Direct Upload**로 폴더 업로드 (또는 Git 연결, 빌드 명령 비움, 출력 디렉터리 `/`)

### Netlify
- app.netlify.com/drop 에 폴더 드래그&드롭

모두 정적 파일 호스팅이라 비용 0원, 커스텀 도메인 연결도 무료 플랜에서 가능합니다.

---

## 6. 지도 타일 메모

- **다크(기본값)**: Esri `Canvas/World_Dark_Gray_Base` + `World_Dark_Gray_Reference`(라벨). API 키 없이 동작하고 CORS(`access-control-allow-origin: *`)를 보내 PNG 내보내기에도 포함됩니다.
- **기본**: OpenStreetMap 표준 타일 (한국어 지명 포함).
- 원래 계획했던 **CARTO Dark Matter**(`basemaps.cartocdn.com/dark_all/...`)는 지금 API 키 없이 요청하면 `API KEY REQUIRED` 워터마크 타일만 돌려줘서 사용할 수 없습니다. (2026-12-31 확인)
- 타일을 바꾸려면 `app.js`의 `TILE_DEFS` 객체만 수정하면 됩니다. 실패 시 폴백 순서: `dark → osm → street`.
- Esri 타일은 최대 네이티브 줌 16이라 그 이상은 확대(업스케일)해서 보여줍니다(`maxNativeZoom: 16`).
- **깜박임(까맣게 빔) 방지**: Leaflet `Map._resetView`는 `setView(animate:false)`마다 `viewprereset`을 쏘고 GridLayer는 그때마다 `_invalidateAll()`로 모든 타일을 지웁니다. 이 앱은 카메라가 매 프레임 `setView`를 부르므로, `KeepTileLayer`(`L.TileLayer` 확장)로 (1) 전체 무효화·로딩 취소를 막고 (2) 새 레벨 타일이 다 오기 전까지 이전 레벨 타일을 로드 즉시 불투명하게 밑에 유지하며 (3) 빠른 확대·축소 중 타일 레벨 전환을 200ms 스로틀(±2단계 안)합니다. 그 밑에 항상 깔린 저줌 베이스(z4 고정, `maxNativeZoom: 4`)와 배경색 `#1b2026`(Esri 바다톤)이 있어 어떤 순간에도 화면이 비지 않습니다.
- 캐시 버스팅: `index.html`의 `styles.css?v=23`, `app.js?v=23`, `exif.js?v=23`.

---

## 7. 조작법 요약

| 동작 | 방법 |
|---|---|
| 재생/일시정지 | ▶ 버튼 또는 `Space` (입력칸 밖) |
| 속도 | `하루당 [−] 1.0초 [+]` 스테퍼 — 버튼 한 번에 `0.1초`씩 증감(`0.1초`~`10.0초`, 기본 `1.0초`), 꾹 누르면 연속 증감. 일반 이동은 거리 비례 분배(`하루당 × 거리 ÷ 일반 이동 거리 합`, 거리 합 0이면 균등 분할), 나라 이동(비행·≥500km)은 `daySec`과 무관하게 `3.0초` 고정 |
| 카메라 줌 | 재생바 `줌 1× ▾` 드롭다운 — `0.5×` / `1×`(기본) / `2×` / `4×`. 자동 추적은 항상 켜짐(버튼 없음)이며, 일시정지 중 자유롭게 지도를 움직이다 `▶`를 누르면 즉시 현재 위치 추적으로 복귀 |
| 기간 | `전체` / `월별 보기` 드롭다운 또는 월별 막대 / `하루 보기` 드롭다운 또는 일자별 타임라인 |
| 날짜 이동 | ⏮ ⏭ (하루 보기에서는 기록 있는 이전/다음 날짜로, 전체·월별에서는 커서를 이전/다음 기록 날짜로) |
| 위치 이동 | 스크러버 드래그, ↺(처음으로), ⤢ 범위(현재 기간 전체 보기) — 이동하면 해당 시점 위치로 즉시 정중앙 동기화 |
| 현재 위치 지명 | 지도 좌상단 HUD **`📍 서울 관악구`** — 재생 내내 실시간 갱신(나라 이동 중 `인천공항 → 도쿄`, 아웃트로 중 `전체 동선 · N일`), 외부 API 없이 내장 지명 201곳으로 판별 |
| 이동수단 필터 | 사이드바 `이동수단` 막대 클릭(숨김/표시), `전체 보기`로 초기화. 필터 시 통계에도 반영 |
| 자주 간 곳 | Top 10 클릭 → 확대 + 흰 테두리 강조 + 정보 팝업 · 카드 헤더 **`집 제외`/`집 포함`** 토글로 집 방문지 숨김/표시 · 항목의 `집으로 숨기기`로 수동 집 지정 |
| 배경 지도 | 우상단 `다크 / 기본` |
| PNG 저장 | 우상단 `PNG 저장` → `timeline-map-YYYYMMDD.png` 다운로드 |
| 이미지 공유 | 우상단 `이미지 공유`(모바일 아이콘) → 공유 카드 열림(이미지 `공유하기`/`저장`/`다시 보기`), 엔딩 아웃트로가 끝나면 자동으로도 열림 |
| 15초 릴스 | 공유 카드 안 `🎬 15초 릴스` → 진행률 바(취소 가능) → 완료 후 영상 미리보기 · `릴스 공유하기` / `릴스 저장` |
| 사진 핀 | `사진 여러 장 고르기`로 JPEG·HEIC/HEIF(·AVIF) 여러 장 선택 → GPS 있는 사진만 핀 표시, 핀 클릭 시 썸네일(JPEG) 또는 `HEIC` 배지+촬영 시각+파일명 팝업. 새로고침 후에는 IndexedDB 캐시에서 좌표·시각·파일명 핀으로 복원(`캐시됨 (썸네일 재선택 가능)`) |
| 로컬 캐시 | 타임라인을 한 번 올리면 이 브라우저(IndexedDB)에만 저장되어 다음 접속 때 자동으로 열림 · 배너의 `데모 보기`(캐시 유지) / `저장 삭제` · 업로드 카드의 `데모로 되돌리기 (캐시 삭제)` |

---

## 8. 확장 포인트 (향후)

- **애드센스**: `index.html`에 `<ins class="adsbygoogle">` 슬롯과 스크립트 한 줄 추가. 개인정보 처리방침·쿠키 동의 문구를 함께 넣고, "파일 내용은 서버로 전송되지 않음" 설명은 그대로 유지.
- **MP4 리캡 내보내기**: 재생 중인 `<canvas>`(타일은 지도 캔버스에 합성한 오프스크린 캔버스)를 `canvas.captureStream(30)` + `MediaRecorder('video/webm;codecs=vp9')`로 녹화하거나, 프레임별로 `drawCanvas()` 후 `Blob`을 모아 ffmpeg.wasm으로 mp4 변환. `exportPng()`의 합성 로직(타일 + 오버레이 + HUD)을 그대로 프레임 함수로 재사용하면 됩니다.
- **역지오코딩(선택)**: 좌표를 외부 API로 보내야 하므로 반드시 사용자 동의 토글을 두고, 기본값은 꺼짐. 프라이버시 문구를 "파일은 브라우저 안에서만 처리"에서 "선택한 좌표만 역지오코딩을 위해 전송"으로 바꿔 표기.
- **PWA/오프라인**: `manifest.webmanifest` + Service Worker로 앱 셸과 최근 타일 캐시.
- **다국어**: UI 문자열을 `I18N` 객체로 모아 `navigator.language`로 선택.
- **다른 내보내기 형식**: 구형 Google Takeout `Records.json`(위치 기록 배열) 어댑터를 `parseTimelineText` 앞단에 추가.
- **테스트 훅**: 콘솔에서 `__tl.snapshot()`, `__tl.setPeriod({mode:'day', day:'2026-07-10'})`, `__tl.setTime(ms)`, `__tl.play()`, `__tl.pause()`, `__tl.loadText(json)` 등으로 상태를 확인·조작할 수 있습니다. v22: `__tl.share.open()`, `__tl.share.model()`, `__tl.share.buildImage()`, `__tl.share.taintCheck()`, `__tl.reel.start()`, `__tl.reel.info()`, `__tl.reel.videoInfo()` (검증용). v23: `__tl.reel.info()`에 `mimeList` · `attempts` · `stage` · `saveHref` · `saveDownload` 추가, `__tl.reel.mimeList()`, `__tl.reel.save()` v24: `__tl.reel.info()`에 `actualMs` · `truncated` · `pauseCount` · `truncRetries` 추가, `__tl.reel.stopNow()`, `__tl.reel.webmMs(u8)`

---

## 9. 알려진 한계

- 실제 Google 내보내기에는 장소 이름이 없어 대부분 `장소 N`으로 보입니다. (역지오코딩 없이 프라이버시를 지키기 위한 선택)
- v21 HUD 현재 위치 지명은 내장 지명 테이블(201곳)의 대표 좌표와 최근접 거리 계산이라, 자치구 경계 바로 옆이나 테이블에 없는 소도시는 가장 가까운 시/구명으로 표시됩니다(예: 표에 없는 경기 외곽 → 인접 시).
- `activity` 거리(`distanceMeters`)가 없는 파일은 시작·끝 직선거리로 대체합니다.
- 비행(`FLYING`)은 대권 항로 곡선으로 근사합니다.
- 사진 EXIF는 JPEG·HEIC/HEIF·AVIF의 ISOBMFF `Exif` item을 지원합니다(PNG·WebP 미지원, HEIC는 브라우저가 디코딩하지 않아도 위치·시각은 읽고 썸네일 대신 배지 표시).
- 지도 타일은 인터넷이 필요합니다. 오프라인에서는 경로 오버레이만 표시됩니다.
- v22 공유 이미지 카드는 타일을 못 불러오거나 캔버스가 오염(tainted)되면 자동으로 다크 벡터 격자 배경으로 폴백합니다(경로·지명·통계는 그대로).
- v22 15초 릴스는 `MediaRecorder` + `canvas.captureStream`이 필요하며(최신 Chrome·Edge·Firefox·Safari, HTTPS) 실제로 15초 동안 실시간으로 녹화합니다. 미지원 브라우저에서는 `🎬 15초 릴스` 버튼이 비활성되고 안내 문구가 표시되며, 공유 이미지 카드는 그대로 동작합니다. v23부터 결과 파일은 먼저 **WebM(VP9/VP8)**으로 만들어지고, WebM을 지원하지 않는 브라우저(iOS Safari 등)나 WebM 녹화가 실패한 경우에만 **MP4(H.264)**로 자동 전환됩니다. 실패(코덱 오류·빈 파일·stop 무응답) 시 공유 카드 안 빨간 배너에 사유가 표시됩니다. v24: 녹화 중 다른 앱으로 전환하거나 화면이 꺼지면 녹화가 일시정지됐다가 돌아왔을 때 이어집니다. 다만 페이지가 브라우저에 의해 완전히 종료·새로고침되면 그때까지의 녹화는 사라지므로, 15초 동안은 탭을 닫지 마세요. 실제 길이는 저장 파일의 Duration 헤더에 실측값으로만 기록됩니다.
