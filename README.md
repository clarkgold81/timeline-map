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
| 업로드 | 드래그&드롭 · 파일 선택 (`<input type="file" accept=".json,application/json,text/json,text/plain,application/octet-stream,*/*">`). 파일명·MIME으로 미리 거부하지 않고 내용을 읽어 판단(안드로이드 선택기 대응). 33.6MB(3,595 세그먼트) 파일을 약 **90ms**에 파싱 |
| 업로드 상태 | 진행 바 · 드로어 안에 계속 남는 결과/오류 배너(`#uploadNote`) · `File.text()` 실패 시 `FileReader` 폴백 · rAF가 멈춰 있어도 `setTimeout` 폴백으로 진행 |
| 로컬 캐시 자동 복원 (v16) | 한 번 고른 타임라인을 **브라우저 `IndexedDB`(`timeline-map-cache-v1`)에만 저장**해 다음 접속 때 다시 고르지 않아도 즉시 열림. `timeline` 저장소에는 33.6MB 원본 JSON 문자열 대신 **이미 파싱된 경량 데이터셋(`dataset`)** + `fileName` + `fileSize` + `savedAt`을 저장하고, **`photos` 저장소**에는 사진 위치 핀 배열(`{t, lat, lng, name, kind, size}`)을 저장. 페이지 로드 시 캐시가 있으면 데모 없이 바로 복원하고 `#uploadNote` 배너에 `저장된 기록 불러옴: <파일명> · <날짜/시간>` + **`데모 보기 / 저장 삭제`** 버튼 표시, 없으면 기존처럼 가상 세계 일주 데모. 새 파일을 올리면 캐시를 덮어쓰고, 업로드 카드의 **`데모로 되돌리기 (캐시 삭제)`** 버튼으로 IndexedDB를 비우고 데모로 복귀(`저장된 파일 캐시를 지웠습니다.`). 사진 핀은 새로고침 후 좌표·시각·파일명으로 복원되며 `캐시됨 (썸네일 재선택 가능)`으로 표시(같은 사진을 다시 고르면 그 핀에 썸네일 재연결). 시크릿 모드·`QuotaExceededError`에서도 토스트 안내만 하고 앱은 계속 동작 |
| 파싱 | `semanticSegments`의 `timelinePath` · `activity` · `visit`만 사용, **`rawSignals`는 아예 읽지 않음** (문자열에서 `semanticSegments` 배열 블록만 잘라 `JSON.parse`) · 아이폰 `location-history.json`처럼 **최상위가 배열**인 파일도 지원 (`timelinePath` 점 시각은 `time` 또는 `durationMinutesOffsetFromStartTime` 폴백). **v24: 좌표 파서 `parseGeo()` 통합** — 아이폰의 `"geo:37.5665,126.9780"`, 안드로이드의 `"37.5665°, 126.9780°"`·`"37.5665, 126.9780"`, `[lat,lng]`, `{lat,lng}`, `{latitudeE7,longitudeE7}`, `{latLng:…}`, `{placeLocation:…}` 전부 인식. UTF-8 BOM 제거. 구형 Takeout `timelineObjects`(`placeVisit`·`activitySegment`)와 `Records.json`(`locations:[{latitudeE7,longitudeE7,timestamp}]`)도 자동 변환. 0건이면 오류 배너에 **최상위 타입·개수·첫 항목 키 목록(값 제외)** 을 표시 |
| 이동수단 (v27) | **딱 3종 — `도보`(walking, #6EE7A0) · `차량·대중교통`(vehicle, #C792EA) · `항공·배`(flight, #FF7A59)**. ① 도보 = `WALKING`·`ON_FOOT`·`RUNNING`·`HIKING`·`JOGGING`(러닝·등산 포함) ② 차량·대중교통 = `IN_SUBWAY`·`IN_TRAIN`·`IN_RAIL_VEHICLE`·`IN_TRAM`·`IN_BUS`·`IN_PASSENGER_VEHICLE`·`CYCLING`·`MOTORCYCLING`·`DRIVING` 등 지상 교통 전부 ③ 항공·배 = `FLYING`·`IN_FLIGHT`·`IN_FERRY`·`SAILING`·`BOAT`·`SHIP` 등 항공·선박. 미분류(`UNKNOWN`)는 `차량·대중교통`으로 묶고, 예전 IndexedDB 캐시의 `running`/`subway`/`train`/`bus`/`car`/`cycling`/`moto`/`other` 등 옛 키는 `normalizeModes()`가 열자마자 3종으로 자동 변환한다. 범례·필터·통계 목록에는 항상 이 3종만 표시 |
| 방문지 | 방문(`visit`)을 **100m 근접 클러스터**로 묶고 방문 횟수 **Top 10** · 클릭 시 확대 + 상세 팝업 |
| 집 제외 (v12) | `자주 간 곳` 카드 안 **`집 제외` 토글**(기본 켜짐) — `visit.topCandidate.semanticType`이 `TYPE_HOME`/`HOME`/`INFERRED_HOME`이거나 `userLocationProfile.frequentPlaces`의 `HOME` 또는 이름·라벨이 `집`/`Home`인 클러스터를 `isHome`으로 판별해 Top 10 목록과 지도 위 클러스터 원·라벨에서 숨김(이동 경로·재생 선은 그대로). 끄면 `집 포함`으로 다시 모두 표시. 각 항목의 **`집으로 숨기기`** 버튼으로 다른 장소를 수동으로 집 취급할 수도 있음(해제 가능). 설정은 `localStorage`(`timeline-map.home.exclude.v12` · `timeline-map.home.manual.v12`)에 저장 |
| 재생 (v20) | **하루당 초 스테퍼 단독 UI: `하루당 [−] 1.0초 [+]`** — 버튼 한 번에 0.1초씩 증감(0.1초~10.0초, 기본 1.0초, 소수 1자리 고정 표시, 정수 텐스 계산). v20에서 속도 기준 토글(km당 모드)을 완전히 제거해 하루당 하나만 남겼다. 꾹 누르면 400ms 뒤 85ms 간격으로 연속 증감하고, 한계값(`0.1초`/`10.0초`)에서는 해당 버튼이 비활성화된다. **하루 내 거리 비례 분할**: 일반 이동(`!long`)은 그날의 `daySec`을 이동 거리(`a.dist`, km) 비율로 나눠 갖는다 — `dur_i = daySec × (dist_i ÷ Σdist_normal)`. 예: 하루당 1.0초 · 0.5km 도보 + 9.5km 지하철 → 50ms + 950ms = 1,000ms. 거리 합이 0인 예외일은 `daySec ÷ 일반 이동 수` 균등 분할, 거리 0km 이동은 0ms로 즉시 다음 이동으로 넘어간다(NaN/Infinity 없음). **나라 이동(비행·≥500km, `long`)은 `3.0초` 고정(`LONG_MOVE_MIN_SEC = 3.0`)** — `daySec`과 무관하게(1.0초든 10.0초든) 정확히 3,000ms를 별도로 확보해 로컬 이동의 `daySec`을 잡아먹지 않는다(비행이 있는 날 = 비행 `3,000ms` + 로컬 이동 거리 비례 합계 `daySec`). 데모 비행일 2026-05-12 실측: 비행 3,000ms + 로컬 이동 합계 1,000ms. 속도 힌트는 `하루 1.0초 (거리 비례 · 비행 3.0초)`. 선택 기간(전체·월별·하루)의 실제 이동(`activity`)을 **로컬 날짜(`YYYY-MM-DD`)별로 묶어** 이동이 1건 이상 있는 날(active days)만 시간순으로 재생한다. 하루 안의 빈 체류 시간과 이동이 0건인 빈 날짜는 건너뛴다. 스크러버는 활성 날짜 기준 `(dayIdx + 하루 진행률) / 활성 날짜 수`, HUD는 `일 3 / 207 · 이동 12 / 1,113`(모바일 ≤600px에서는 `3 / 207일 · 이동 12`로 축약). 속도는 `localStorage`(`timeline-map.day.sec.v17`)에 저장. |
| 엔딩 아웃트로 (v17) | 마지막 이동이 끝나면 즉시 멈추지 않고 **`3.0초`(`OUTRO_MS = 3000`) 동안 `easeInOutCubic` 곡선으로 현재 카메라 → 선택 기간의 모든 동선이 한 화면에 들어오는 fit 뷰로 줌아웃**한다. 아웃트로 중에는 완료된 전체 동선(`progress = 1.0`, 누적 km 유지)이 그려지고, 3.0초가 끝나면 정확히 목표 뷰에서 멈추며 재생 버튼이 `▶`로 돌아온다. 아웃트로 도중 재생/일시정지·스크러버·지도 드래그/휠·기간/이동수단 필터 변경 시 즉시 취소되고 사용자 조작이 우선한다. 지도 `minZoom`을 0으로 낮춰 모바일에서도 전 세계 동선이 여백과 함께 온전히 들어온다. |
| 재생 (v14 → v17 균등 분할 → v18 거리 비례 분할 → v20 하루당 단독 UI → v21 지명·이징 → v22 80% 이징) | 이동 1회당 초 스테퍼(v14)의 0.1초 업/다운 스테퍼 UI·꾹 누르기·정수 텐스 계산은 v17·v18·v20에 그대로 유지된다. v18부터 하루 배분은 `daySec ÷ K` 균등 분할을 일반 이동 거리 비례(`daySec × dist_i ÷ Σdist`)로 대체했고, v20에서 속도 기준 토글(km당 모드)을 제거해 `하루당 [−] 1.0초 [+]` 단독 UI로 정리했다. 나라 이동(비행·≥500km)은 `3.0초` 고정으로 별도 확보한다. |
| 기간 필터 (v25) | **전체 / 연도별 > 월별 > 일별 계층 선택** — 재생바의 `전체` 버튼 + `연도별`(`yearSel`) · `월별`(`monthSel`) · `일별`(`daySel`) 드롭다운. 데이터에 있는 **연도 목록을 자동 추출**해 연도를 고르면 월별 드롭다운에는 그 해의 월만, 월을 고르면 일별에는 그 연·월의 날만 표시된다(단일 연도 데이터도 연도 칩 정상 표시). `state.period = { mode: 'year'|'month'|'day'|'all', year, month, day }`, 연도 모드에서 통계·이동수단·자주 간 곳·지도 맞춤·재생·공유 카드·15초 릴스가 모두 그 연도로 필터링된다 |
| 카메라 줌 확대 (v15) | **v14 대비 `0.5× · 1× · 2× · 4×` 모든 배수를 정확히 `+1.0` 레벨(2배) 더 확대** — `1×`(기본) = `ZOOM_OUT 0.0` (v12의 1×와 동일, v14의 2×와 같은 화면). 단계: `0.5×` = 1.0(cap 12) · **`1×` = 0.0(cap 13)** · `2×` = -1.0(cap 14) · `4×` = -2.0(cap 15). v14 스테퍼/집 제외/HEIC/정중앙 0.00px/KeepTileLayer ±6는 그대로 |
| 카메라 줌 (v10 → v17 기준) | 재생바의 컴팩트 드롭다운 **`줌 1×`** — **v15: `1×`(기본) = `ZOOM_OUT = 0.0`(v12의 1×와 동일, v14보다 정확히 2배 확대한 화면)** · `0.5×`(1.0, v14의 1×) · `2×`(-1.0, v14의 4×) · `4×`(-2.0). 배수는 `2^(줌 레벨 오프셋)`으로 모든 줌 목표·상한·맞춤 줌에 일관되게 적용(1× 기준 대비 0.5× +1.0 · 2× −1.0 · 4× −2.0). 변경 즉시 자동 추적 목표 줌과 현재 뷰가 부드럽게 반응. v17에서 `◎ 자동 추적` 버튼은 제거(항상 자동 추적). `localStorage`(`timeline-map.zoom.mult.v10`)에 저장해 새로고침 후에도 유지 |
| 카메라 줌 전환 (v11) | v8(느긋)과 v9(빠릿)의 **중간** 속도로 이동하는 느낌을 살림 — `tauZoomOut` 280/320/370/430ms(v9 160/180/200/240 · v8 400/460/540/640), `tauZoomIn` 220/250/290/330ms(v9 120/140/160/180 · v8 320/360/420/480), 줌 변화 속도 상한 2·3초/이동 18/18 · 1초/이동 10/10 · 0.5초/이동 6.5/7 · 0.3초/이동 5/5.5, 비행 중 tau 상한 260/220ms. 정중앙 고정·비행 3초·줌 선택(1× 기본)·타일 유지(±6)는 v10 그대로 |
| 자동 추적 카메라 (v21 → **v25 임계 감쇠 스프링**) | **시네마틱 자동 추적 — 항상 켜짐(버튼 없음)**. v25부터 팬·줌 모두 **위치+속도 상태(`camVx`,`camVy`,`camVz`)를 가진 임계 감쇠 스프링(ω = 2π / smoothTime, 오버슈트 0)** — 일반 `0.30s`(ω≈20.94), 비행·≥500km `0.20s`(ω≈31.42), 줌도 같은 스프링 리듬. **하드 스냅(30% 즉시 텔레포트) 제거**, **하드 클램프(22% 픽셀 벽) 제거** → 22%를 넘으면 복원력이 부드럽게 커지는 소프트 게인(`softGain 0.35`)만 작용. **Web Mercator 정규 좌표([0,1]²)에서 직접 적분**해 위도 왜곡 없음. 먼 순간이동은 잠시 줌아웃(`farFrac 0.9`, 최대 2.5레벨)해 활공하고, 프레임당 96px 속도 상한으로 1프레임 튐을 막는다. `camVx=camVy=camVz=0` 스냅은 재생 시작·일시정지·스크러버·시점 이동 때만 |
| 현재 위치 지명 (v21) | 지도 좌상단 HUD 카드에 **`📍 서울 관악구`** 형태의 한 줄 현재 위치/이동 지명을 실시간 표시·갱신한다. **100% 브라우저 내부 오프라인 판별** — 내장 지명 테이블 **201곳**(한국 112: 서울 25개 자치구 + 인천 9 + 경기 주요 시 33 + 전국 주요 도시 45 / 해외 89: 도쿄·오사카·방콕·두바이·파리·런던·뉴욕·샌프란시스코 등 `demo-data.js`의 모든 방문 도시 포함)과의 거리 계산만 하며 외부 역지오코딩 API 호출은 **0건**(GPS 좌표 외부 전송 없음). 규칙: ① 나라 이동(비행·≥500km, `isLongMove`) 중에는 **`출발지 → 도착지`**(예: `인천공항 → 도쿄`, `도쿄 → 방콕`, `파리 → 런던`) ② 일반 이동·도착 시 가장 가까운 내장 지명(한국 시/구 반경 ~12km, 해외 도시 ~60km, 그 밖은 가장 가까운 지명 ~200km 폴백). 클러스터에 명시적 이름이 있고 집 제외 ON의 `집`이 아니면 **`서울 종로구 · 광화문 광장`**처럼 보조 표시 ③ 엔딩 아웃트로 중에는 **`전체 동선 · 143일`**(실제 파일 207일) 요약 유지. 성능: 직전 계산 좌표와 **0.002°(~200m) 미만** 차이이고 같은 상태면 계산·DOM 쓰기 스킵, 텍스트가 같으면 DOM 쓰기 스킵. UI: `.hud-loc` 한 줄(`white-space: nowrap`, `text-overflow: ellipsis`, `max-width: min(250px, calc(50vw - 40px))` — 320/390 모바일에서 지도 중앙 마커를 가리지 않게 폭 제한) |
| 통계 | 총 이동 거리 · 기간 · 기록 일수 · 활동 · 방문 · 방문지, 이동수단별 막대, 월별 막대, 자주 간 곳 Top 10, 일자별 타임라인 |
| 공유 이미지 카드 (v22 → v25) | **플레이 완료(엔딩 3.0초 전체 줌아웃 아웃트로 종료) 직후 `#shareCard` 바텀시트가 자동으로 슬라이드 업** — 카드 안에서 이미지 `공유하기`/`저장`/`다시 보기`, 그리고 **`🎬 15초 릴스`** 생성. (v25: 상단 헤더의 `이미지 공유`·`PNG 저장` 버튼은 제거 — 공유 카드는 아웃트로 완료로 열린다) |
| 공유 이미지 카드 (v22) | **플레이 완료(엔딩 3.0초 전체 줌아웃 아웃트로 종료) 직후 `#shareCard` 바텀시트가 슬라이드 업**되고, 헤더의 **`이미지 공유`** 버튼으로 언제든 다시 열 수 있다. **`1080×1920`(9:16 인스타 스토리·카톡·X 최적화) PNG를 100% 브라우저 안에서 오프스크린 `<canvas>`로 생성**(외부 업로드 0건). 디자인: 다크 에디토리얼 — 상단 `2026 나의 이동 기록` 타이틀 + 기간(`YYYY.MM.DD — YYYY.MM.DD`), 중앙 전체 동선 미니뷰(카메라 줌아웃과 같은 전체 범위, 이동수단별 네온 경로 + 출발/도착 마커 + 주요 방문지 라벨), 하단 3개 통계 카드(**총 이동 거리 · 기록일 · 이동 횟수**), **`집 제외` 반영 주요 방문 지명 Top 3**(내장 지명 테이블, 같은 지명은 방문 횟수 합산 — 집 제외 ON이면 `집` 노출 0), 작은 `timeline-map` 워터마크. 배경 타일은 `crossOrigin='anonymous'` Esri Dark Gray 타일을 시도하고, 로드 실패·`getImageData` tainted 감지 시 **다크 벡터 격자 배경 + 경로 + 지명 폴백**으로 `toBlob()` 100% 성공을 보장한다. 버튼: **`공유하기`**(`navigator.canShare({files})` 지원 시 Web Share API 시트, 미지원 시 PNG 다운로드 + 토스트) · **`저장`**(`timeline-recap.png`) · **`다시 보기`**(모달 닫고 처음부터 재생) · 닫기(×/배경/Esc) |
| 요약 릴스 15초/30초 (v22 → v23 → v24 → v25 720p → **v26 길이 선택**) | 공유 카드 안 **`🎬 15초 릴스`** → `MediaRecorder` + 오프스크린 **`720×1280`**(릴스/스토리 표준, 1080×1920 대비 픽셀 2.25배 감소) `<canvas>` · **24fps** · **2.5Mbps** · **`captureStream(0)` + `frame.requestFrame()` 수동 프레임 공급**(초당 24장 이상 인코더에 밀어 넣지 않음, 미지원 시 `captureStream(24)` 폴백). 코덱 순서는 WebM VP9 → VP8 → WebM → MP4(avc1) → MP4 유지(실측으로 720p24·2.5Mbps에서 VP9이 4×/6× 스로틀·실데이터 모두 15초 완주 확인). **15.8초 벽시계 조기 종료 제거** → 애니메이션이 15.0초 엔드카드까지 그린 뒤 마지막 프레임을 `requestFrame()`하고 **450ms 드레인 대기 후 `requestData()` → `stop()`**, 45초 비상 타이머는 최후 수단. **화면 가림/2.5초 이상 프레임 정지**는 그 시도를 버리고 돌아왔을 때 새 스트림으로 **처음부터 다시 녹화**(v24 pause/resume은 안드로이드에서 중간에 잘려 교체). Duration은 EBML을 훑어 잰 실측 마지막 프레임 시각으로만 기록, 0.8초 이상 짧으면 자동 1회 재시도 후에는 배지에 `⚠ 6.2초`처럼 정직하게 표시 + **`이유: <stopReason> · 벽시계 X초 · 그린 프레임 N장 · 코덱 · 캡처방식`** 진단 배너. 구성(15초): 0~11초 동선 재생(봄 카메라도 같은 임계 감쇠 스프링) → 11~13초 줌아웃 → 13~15초 요약 엔드카드 페이드인. **v26: 공유 카드의 `릴스 길이 [ 15초 | 30초 ]` 세그먼트로 길이 선택** — 15초(재생 11 + 줌아웃 2 + 엔드카드 2) / 30초(재생 24 + 줌아웃 3 + 엔드카드 3 = 30.0초), 선택값은 `localStorage`(`timeline-map.reel.len.v26`)에 기억, 버튼 라벨 `🎬 15초 릴스`/`🎬 30초 릴스` 즉시 변경, 저장 파일명 `timeline-recap-15s.webm`/`timeline-recap-30s.webm`, 비상 타이머 `길이×3`(45초/90초), 끊김 판정 `길이−0.8초`(14.2초/29.2초) |

| 안내 섹션 (v26) | 지도·재생 화면 아래(스크롤해야 보이는 영역)에 다크 테마 아코디언 카드 3개 — **① 사용 방법**(안드로이드/아이폰 타임라인 내보내기 → 파일 불러오기 → 연도>월>일 기간 보기 → 15초/30초 릴스 저장) · **② 자주 묻는 질문 6개**(서버 전송 여부 · 파일 크기/속도 · 아이폰 `location-history.json` · 저장 기록 삭제 · 릴스 끊김 · 지원 브라우저) · **③ 개인정보 처리방침**(브라우저 메모리·IndexedDB에서만 처리, 지도 타일 Esri/OSM, 브라우저 저장, 쿠키·광고 미사용·추후 도입 시 갱신, GitHub Issues 문의). 접혀 있어도 내용은 HTML에 그대로 들어 있음. 사이드바 하단 링크(`#guide`)로 바로 이동, `320/390/1280px` 가로 넘침 0 |
| 반응형 | 320px ~ 1440px. 모바일에서는 분석 패널이 드로어로 열림, 가로 넘침 없음 |
| 지도 스타일 | 우상단 `다크 / 기본` 토글. 타일 실패 시 자동 폴백(다크 → OSM 기본 → Esri Street) + 안내. 확대·축소 중 빈 화면이 없도록 **깜박임 방지 타일 레이어**(전체 무효화·로딩 취소 금지, 새 레벨이 채워질 때까지 이전 레벨 타일을 스케일해 유지, 레벨 전환 스로틀, `keepBuffer` 6) + **항상 깔린 저줌 베이스**(Esri Dark Gray, 줌 4 타일을 확대해 표시) |

### 프라이버시 설계 (100% 로컬)

- **파일은 브라우저 안에서만** `File.text()` → 메모리 파싱 → Canvas/Leaflet 렌더로 처리됩니다. 업로드·분석·광고 스크립트 없음, 외부 폰트 없음.
- 네트워크 요청은 **지도 타일뿐**(Esri · OpenStreetMap). 좌표가 어떤 서버로도 전송되지 않으며, 역지오코딩도 하지 않습니다. (v21 지도 상단 위치 지명도 브라우저에 내장된 201곳 지명 테이블과의 로컬 거리 계산만 사용합니다 — 외부 API 요청 0건. v22 공유 이미지 카드·15초 릴스도 100% 브라우저 안에서 생성되며, 이미지/영상은 어디로도 자동 전송되지 않고 사용자가 `공유하기`를 누를 때만 OS 공유 시트로 넘깁니다.)
- **파일은 내 기기 브라우저(IndexedDB)에만 저장되며 서버로 전송되지 않습니다.** (v16) 파싱된 타임라인 데이터셋은 브라우저의 `IndexedDB` 데이터베이스 `timeline-map-cache-v1`의 `timeline` 저장소에만 저장됩니다(사진 기능은 v25에서 제거). `photos` 저장소에만 남고, 업로드 카드의 `데모로 되돌리기 (캐시 삭제)` 또는 배너의 `저장 삭제`로 언제든 지울 수 있습니다. localStorage에는 **설정값만**(카메라 줌 배수 `timeline-map.zoom.mult.v10`, 집 제외 토글 `timeline-map.home.exclude.v12`, 수동 집 지정 좌표 키 `timeline-map.home.manual.v12`, 하루당 초 `timeline-map.day.sec.v17`, 릴스 길이 `timeline-map.reel.len.v26`) 저장합니다.
- 기본 화면의 데모 데이터는 **창작한 가상의 샘플**이며 실제 사용자 데이터와 무관합니다.

---

## v30 아이폰 location-history.json 파싱 보강 · 빈 파일 진단 (2027-01-02)

- **`세그먼트(배열) 0개` 오류의 원인**: 아이폰에서 올린 파일이 유효한 JSON이지만 **최상위 배열이 비어 있는 `[]`**(2~4바이트)인 경우다. v29까지는 `Array.isArray(full)` 분기에서 `s2 = full`(길이 0) → `buildDataset`이 활동·방문·경로 0건 → `finalize`가 `읽을 수 있는 위치 기록이 없어요 · 세그먼트(배열) 0개`를 던졌다(좌표·시각 파싱 실패가 아니다). 2024년 이후 Google 지도 타임라인은 기기(폰)에만 저장되므로, **그 아이폰의 Google 지도 타임라인이 꺼져 있거나 기록이 없으면 빈 `[]` 파일이 내보내진다**.
- **빈 파일 전용 안내**: `[]`·`["semanticSegments": []]`·0바이트 파일은 이제 원인과 해결 방법을 바로 보여준다 — `빈 타임라인 파일이에요 — 기록 0개 · 배열 0개 · 파일 4 B · 루트:배열 0개 · 인코딩:UTF-8 · 파싱:정상 — Google 지도 앱에서 타임라인이 켜져 있고 기록이 보이는 아이폰에서 다시 내보내 주세요`. 0바이트는 `파일이 0 B예요 — 아직 다운로드되지 않았거나(아이클라우드 구름 아이콘) …`.
- **파서 보강**:
  - 좌표 `parseGeo()` — `geo:37.5,127.0` · `geo:37.5, 127.0` · `geo:37.5,127.0;crs=wgs84` · `geo:37.5,127.0?z=17` · `37.5°, 127.0°` · `37.5° N, 127.0° E` · `33.8° S, 151.2° E` · `[lat,lng]` · `{lat,lng}` · `{latitude,longitude}` · `{latitudeE7,longitudeE7}` · `{latE7,lngE7}` · `{latLng:…}` · `{placeLocation:…}` · `{point:…}` · `{geo:…}` · 중첩 객체(깊이 4) 전부.
  - 시각 `toMs()` — ISO `Z` / `+09:00` / `-10:00`, 밀리초 유무, 공백 구분(`YYYY-MM-DD HH:MM`), `+0900`, epoch **초(10자리)·밀리초(13자리)·마이크로초** (숫자·숫자 문자열 모두). `startTimeTimezoneUtcOffsetMinutes` / `endTimeTimezoneUtcOffsetMinutes`(문자열에 오프셋이 없을 때) 적용.
  - 구조 `resolveTimelineRoot()` — 최상위 배열(아이폰) · 중첩 배열 `[[…]]` · 래퍼 키 `semanticSegments` · `timelineObjects` · `locations` · `segments` · `entries` · `timeline` · `data` · `locationHistory` · `records` · `history` · `items`(내용이 타임라인 형태일 때) · 중첩 객체(깊이 4). 키 이름이 달라도 배열/객체 안이 세그먼트·기록 모양이면 인식.
  - 항목 — `activity.start`/`end`(+`startLocation`/`endLocation`), `visit.topCandidate.placeLocation`(+`location`, 대문자 `placeID`), `timelinePath[].point`(+`{lat,…}`), `durationMinutesOffsetFromStartTime`(문자열/숫자·`minutesOffsetFromStartTime`), `distanceMeters`(문자열/숫자·쉼표).
  - 이동수단 — 아이폰의 소문자 문장형 `type`(`"walking"`, `"in passenger vehicle"`, `"in bus"`, `"flying"` …)을 대문자 키로 정규화해 3종(도보/차량·대중교통/항공·배)에 동일 분류.
  - 파일 읽기 — `<input accept>`에 `text/json`·`*/*` 추가(iOS 파일 선택기가 UTI를 좁혀 JSON을 못 고르는 경우 대비). UTF-16LE/BE BOM 파일은 ArrayBuffer로 다시 읽어 디코딩. UTF-8 BOM·제로폭 문자·앞뒤 제어문자·후행 쉼표·앞쪽 안내문이 붙은 JSON도 허용.
  - 구형 Takeout `timelineObjects`도 `startTimestampMs`/`endTimestampMs`(ms 숫자) 지원.
- **진단 배너(개인정보 0)**: 값(좌표·주소·이름)은 절대 쓰지 않고 `파일 크기 · 루트:배열 N개 | 루트:객체 {키…} · 첫항목:{키…} · 인코딩:UTF-8 · 파싱:정상|실패`와 JSON 실패 시 `첫문자:0x..`만 표시. 예: `타임라인 기록을 찾지 못했어요 · 파일 113 B · 루트:객체 {exportInfo, items} · exportInfo:{version} · items[1] 첫항목:{kind, payload} · 인코딩:UTF-8 · 파싱:정상`.
- **검사 훅**: `window.__tl.parse(text, meta)` — 상태를 바꾸지 않고 파싱 결과/진단만 반환.
- **검증**: iOS 형식 11개 항목 혼합(오프셋·epoch 문자열·`geo:` 변형·소문자 이동수단, 도보 6.2 / 차량 9.1 / 항공 325km, 집 제외 1곳) · 좌표 변형 14종 · 래퍼 8종 · 중첩 배열 · `Records.json`(`latitudeE7`/`latE7`) · `timelineObjects` · 오프셋 분(`09:00` → KST 2026-07-01) · BOM/제어문자/후행 쉼표 · UTF-16LE 업로드 · 빈 배열/빈 semanticSegments/0바이트/비JSON/모르는 모양(배너 문구) · 실제 안드로이드 33.6MB 파일 회귀(활동 1,113건 · 방문 813회 · 145곳 · 207일 · 3,147.06km, 도보 789.1 / 차량·대중교통 2,357.9) · v29 백그라운드 일시정지 · v28 모바일 320/360/390/412 겹침 0 · 15초/30초 릴스 선택 · v29→v30 자동 새로고침(version.json).
- 캐시 버스팅 `styles.css?v=30` · `app.js?v=30` · `version.json` `{ "version": 30 }`.

---

## v29 백그라운드 자동 일시정지 (2027-01-01)

- **다른 앱으로 이동하거나 백그라운드로 가면 재생이 그 자리에서 멈춘다**: `document`의 `visibilitychange`(`document.hidden === true`) · `freeze`, `window`의 `pagehide`를 새 리스너(`onMainPlaybackVisibilityChange` · `onMainPlaybackPageHide` · `onMainPlaybackFreeze`)로 받아, 본편 재생 중(`state.playing`, 엔딩 아웃트로 포함)이면 `pausePlaybackForBackground()`가 즉시 `stopPlayback()`하고 예약된 `requestAnimationFrame` tick을 `cancelAnimationFrame`으로 끊는다. 재생 위치(`state.playPos`)·현재 시각(`state.t`)·카메라 위치는 그대로 두고, 진행바·HUD·재생 버튼(`aria-label="재생"`)만 멈춘 상태로 맞춘다.
- **돌아왔을 때 자동으로 다시 재생하지 않는다**: `visible`·`resume`에서 본편은 아무 일도 하지 않고, 사용자가 `▶`를 눌렀을 때만 멈춘 위치에서 이어진다(끝/아웃트로에서 멈춘 경우 기존 규칙대로 처음부터).
- **릴스 녹화와 분리**: v25의 릴스 화면 가림 처리(`onReelVisibilityChange` → 시도 폐기 → 복귀 시 처음부터 재녹화)는 그대로 두고, 본편 일시정지는 별도 리스너로만 동작해 릴스 상태(`reel`)를 건드리지 않는다. `__tl.snapshot().bgPauseCount`로 자동 일시정지 횟수를 확인할 수 있다.
- 캐시 버스팅 `styles.css?v=29` · `app.js?v=29` · `version.json` `{ "version": 29 }`.

---

## v28 모바일 검수 · 겹침 수정 · 성능 (2027-01-01)

- **이동수단 막대 겹침 수정(최우선)**: `차량·대중교통`처럼 긴 라벨이 고정 64px 그리드 열을 넘쳐 보라색 막대 위에 겹치던 문제를 **2단 그리드**로 바꿔 없앴다 — 윗줄 `라벨 + 수치`(`minmax(0,1fr) auto`), 아랫줄 `전체 폭 막대`(`grid-template-areas:"label val" "track track"`). 어떤 폭(320px~)·어떤 라벨 길이에서도 겹침 0. 라벨에는 말줄임(`text-overflow:ellipsis`) 안전장치.
- **모바일 전 화면 전수 검수(320·360·390·412px)**: 초기·재생 중·드로어(개요/이동수단/월별/자주 간 곳/일자별)·공유 카드(15초/30초)·릴스 진행·릴스 완료·안내 섹션(FAQ 펼침)의 **Bounding Box 겹침 0건 · 텍스트 넘침/잘림 0건 · 가로 스크롤 0px**.
- **터치 타깃 40×40px 이상(≤1023px)**: 아이콘 버튼 42 · `.btn` 42 · `.btn-sm` 40 · 재생/이전/다음/초기화/범위 버튼 40~42 · 연도/월/일 셀렉트·`전체` 40 · 하루당 스테퍼 40 · 스크러버 40 · 지도 스타일 토글 40 · Leaflet 줌 ± 40 · 집 제외/집으로 숨기기 40 · 장소·일자 행 44 · 릴스 길이 세그먼트 40 · 공유 카드 버튼 40~42 · FAQ 요약 44. 인라인 텍스트 링크(`파일 선택`·`전체 보기`·`사용 방법…`·`이미지로 보기`)는 레이아웃을 유지한 채 보이지 않는 `::after`로 40px 터치 영역을 확장(`elementFromPoint` 4점 검증).
- **월별 이동 모바일 6열×2행 그리드(≤600px)**: 12개월을 한 줄에 16~21px 폭으로 밀어 넣어 값(`10.4k`)이 옆 칸을 침범하던 문제 해결 — 칸 폭 ≥ 40px, 값·월 라벨이 칸 안에 들어온다. 모바일 드로어 폭은 `min(calc(100vw - 24px), 360px)`로 살짝 넓혀 카드 여백 확보.
- **자주 간 곳(≤340px)**: `최근 12월 30일` → `12.30`으로 줄여 320px에서도 설명이 잘리지 않는다(`innerWidth` 변경 시 자동 재렌더).
- **성능 — drawCanvas 약 2배 빨라짐**: ① 활동 좌표의 Web Mercator 정규 좌표를 `Float64Array`(`a._mx`,`a._my`)로 1회 캐시하고 프레임마다 `merc*S - pixelOrigin` 곱·뺄셈만(Leaflet `latLngToContainerPoint` 삼각함수·`L.Point` 할당 제거, 실측 오차 ≤ 0.5px) ② `proj`/`shiftFor`/`lngVisible` 클로저·`paths` 객체·`labelQueue`/`labelRects` 배열·`Path2D`(이동수단 3개 재사용 풀) 매 프레임 할당 제거 ③ 라벨 폭 `measureText` 문자열 캐시 ④ 화면 밖 클러스터는 방문 집계 전에 컬링 ⑤ `clusterKey()` 결과 클러스터에 1회 캐시(매 프레임 `toFixed` 문자열 생성 제거). 실측(390×844·DPR2·CPU 4× 스로틀·33.6MB 실제 Timeline.json): `drawCanvas` 평균 4.38→2.24ms(중간 구간) · 4.72→2.49ms(후반) · 아웃트로 5.50→2.51ms, p95 6.8→3.8ms.
- **DOM 갱신 스로틀**: `updateTimeUI()`가 같은 문자열이면 DOM 쓰기 생략, 재생 중 진행바(`scrubber.value`·`--p`)·진행 라벨·`hudMove`·`hudKm`는 **≈12Hz(80~90ms)** 로 제한하고 일시정지·끝 프레임에서 정확값으로 강제 갱신. `hudMoveText`의 `toLocaleString` 매 프레임 호출 제거(값별 캐시). `updateHudCursor`는 모드/장소가 같으면 style·textContent 쓰기 생략. 실측 4초 창: Layout 220→105회, RecalcStyle 344→197회, Script 705→510ms, JS+스타일+레이아웃/프레임 10.8→7.6ms.
- **KeepTileLayer 타일 상한**: `_pruneTiles`에 `maxKeptTiles`(기본 180) 상한을 추가해 줌·팬을 오래 반복해도 타일 DOM·메모리가 무한정 쌓이지 않게 함(스트레스 3회전 최대 DOM 70장). `_updateOpacity` 페이드 rAF는 bound 함수 1회만 생성. 정지 시 rAF 0회 유지 확인.
- **죽은 코드 정리**: CSS `.privacy-pill`·`.top-actions`·`.chk`·`.pp-noimg`·`.pp-iso`·`.iso-badge`·`.tl-hide`·`.leaflet-pane.tl-overlay-pane`·`#btnDemo`·`#btnPng` 제거, JS `fmtFullDateTime`·`isHomeSemType`·`setFollow`·`lerpN`·`periodBounds` 제거.
- 캐시 버스팅 `styles.css?v=28` · `app.js?v=28` · `version.json` `{ "version": 28 }`.

---

## v27 이동수단 3종 통합 + 자동 최신 버전 갱신 (2027-01-01)

- **이동수단 딱 3종**: `도보`(walking, `#6EE7A0`) · `차량·대중교통`(vehicle, `#C792EA`) · `항공·배`(flight, `#FF7A59`). 러닝·등산·조깅 → 도보, 지하철·기차·트램·버스·차량·자전거·오토바이 → 차량·대중교통, 비행·여객선·배 → 항공·배. 파서(`modeOf`) · 데모 · 캐시 정규화(`normalizeModes`) · 범례 · 필터 · 통계 막대 · 지도 색/굵기 · 카메라 줌 · 공유 카드 · 릴스 전 구간이 같은 3종을 쓴다. 미분류(`UNKNOWN`)와 `activity`가 없는 경로-only 파일은 `차량·대중교통`으로 묶어 목록·범례·통계가 항상 3종을 넘지 않는다. 예전 IndexedDB 캐시의 `running`/`subway`/`train`/`bus`/`car`/`cycling`/`moto`/`other` 키는 열자마자 자동 변환된다.
- **자동 최신 버전 갱신**: `version.json`(`{ "version": 27 }`) + `index.html` `<head>`의 캐시 방지 메타 태그(`Cache-Control: no-cache, no-store, must-revalidate` · `Pragma: no-cache` · `Expires: 0`) + 인라인 부트스트랩 스크립트(22줄, `window.__APP_VERSION = 27`). 페이지 로드 시와 `visibilitychange`(탭 다시 보일 때)마다 `version.json?t=<ms>`를 `cache:'no-store'`로 확인해 서버 `version`이 현재 빌드와 다르면 `sessionStorage`(`timeline-map.reloaded.v<새버전>`) 가드로 **세션당 딱 1회** `location.replace(...?_r=<새버전>)` 자동 새로고침한다. 새 HTML을 받은 뒤에는 `history.replaceState`로 `_r` 파라미터를 지워 주소를 원래 URL로 되돌린다. 오프라인·요청 실패·404는 조용히 무시하고 앱은 기존 그대로 동작한다.
- **속도 힌트 문구**: `하루 1.0초 (거리 비례 · 비행 3.0초)` → `하루 1.0초 (거리 비례 · 항공·배 3.0초)`.
- **배포 규칙**: 배포할 때마다 `version.json`의 `version` + `index.html`의 `window.__APP_VERSION` + 캐시 버스팅 `styles.css?v=N` · `app.js?v=N`을 **함께 +1**한다.
- 캐시 버스팅 `styles.css?v=27` · `app.js?v=27`.

---

## v26 릴스 길이 선택 + 안내 섹션 (2027-01-01)

- **릴스 길이 `15초 | 30초` 선택**: 공유 카드 `.share-reel` 안에 `릴스 길이` 세그먼트(`[data-reel-len]`) 추가 — 기본 15초, `localStorage` 키 `timeline-map.reel.len.v26`에 기억. 녹화 중에는 잠금(비활성). 선택 즉시 버튼 라벨·안내 문구가 `🎬 15초 릴스`/`🎬 30초 릴스`로 바뀐다.
- **단계 타임라인(`REEL_TIMINGS`)**: 15초 = 재생 `11초` + 아웃트로 줌아웃 `2초` + 엔드카드 `2초`(페이드 1.0초) / 30초 = 재생 `24초` + 줌아웃 `3초` + 엔드카드 `3초`(페이드 1.5초). 각 녹화 시도(`att.timing`)에 길이를 고정한다.
- **연동 상수**: 비상 타이머 `REEL_SAFETY_FACTOR=3` → 45초/90초, 끊김 판정 `totalMs − REEL_TRUNC_MS(800)` → 14.2초/29.2초, 진행률·종료 조건은 `tMs >= att.timing.totalMs`.
- **파일명·공유 제목**: `timeline-recap-15s.webm`(mp4 폴백 시 `.mp4`) / `timeline-recap-30s.webm`, 공유 제목 `… · 15초 릴스`/`… · 30초 릴스`. 길이를 바꿔도 이미 만든 영상의 파일명·배지·저장 링크는 그 영상의 실제 길이(`doneLen`)를 유지하고, 안내 배너로 알린다.
- **안내 섹션**: `#guide` — 사용 방법 · 자주 묻는 질문(6) · 개인정보 처리방침을 `<details>` 아코디언 카드 3개로 페이지 아래에 추가(사용 방법은 기본 열림, FAQ 안의 질문은 중첩 `<details>`). `body` 세로 스크롤 허용(`html{height:100%}`, `body{min-height:100%;overflow-x:hidden}`), `#app`은 `100dvh` 그대로라 첫 화면(지도·재생바)은 변하지 않는다. 사이드바 하단 `#linkGuide` 링크로 바로 이동(모바일 드로어는 닫힘).
- 캐시 버스팅 `styles.css?v=26` · `app.js?v=26`.

---

## v25 한 번에 정리 (2026-01-01)

- **릴스 720p·끝까지 녹화**: `720×1280` · 24fps · 2.5Mbps · `captureStream(0)`+`requestFrame()` 수동 공급, 15.0초 애니메이션 완료 후 450ms 드레인 → `requestData()`→`stop()`, 45초 비상 타이머, 화면 가림/프레임 정지 시 처음부터 재녹화, `reel.info()`에 `stopReason`·`wallMs`·`drawnFrames`·`requestedFrames`·`captureMode`·`actualMs`·`mime` 로깅 + 끊김 배너 진단 한 줄.
- **임계 감쇠 스프링 카메라**: 하드 스냅/클램프 제거, `camVx/camVy/camVz` 위치+속도 스프링(ω=2π/smoothTime, 일반 0.30s·비행 0.20s, 줌 동일), Web Mercator 직접 적분, 소프트 게인, 먼 이동 줌아웃 활공, 프레임당 96px 속도 상한. 릴스 팔로우 카메라도 같은 스프링(`followSpring`).
- **연도별 > 월별 > 일별 기간 선택**: `year` 모드 추가(`state.period.mode='year'`) — 데이터의 연도 자동 추출, 계층 드롭다운, 연도 기준 통계·지도·재생·공유·릴스.
- **화면·기능 대정리**: 상단 `내 파일 올리기`·`데모`·`이미지 공유`·`PNG 저장` 버튼과 브랜드 부제/프라이버시 문구 제거(업로드 카드의 `파일 선택`/드래그&드롭은 유지, 공유 카드는 아웃트로 완료로 열림). 사진 업로드·EXIF·핀·photo-locations.json·`exif.js` 전부 제거. 버스·차량·자전거·오토바이 4종 → **`차량·대중교통`** 하나로 통합.

---

## 2. 폴더 구조

```
web-apps/timeline-map/
├── index.html            화면 구조 (헤더 · 사이드바 · 지도 · 재생바)
├── styles.css            다크 테마 · 반응형 (320/390/1280)
├── app.js                파싱 · 집계 · Canvas 렌더 · 재생 · UI · 공유 카드/릴스
├── demo-data.js          가상의 세계 일주 데모 Timeline (8개 도시 · 장거리 비행 8편 · 12개월)
├── vendor/leaflet/       Leaflet 1.9.4 (BSD-2, 오프라인 벤더링)
├── version.json          현재 배포 버전 `{ "version": 28 }` — index.html 인라인 스크립트가 이 값을 읽어 자동 새로고침
└── README.md
```

빌드 스텝 없음. 모든 경로가 상대 경로라서 `https://아이디.github.io/저장소이름/` 같은 하위 경로에서도 그대로 동작합니다.

---

## 3. 내보내기 파일 준비 (Google 지도 앱)

- **안드로이드**: 설정 → 위치 → 위치 서비스 → 타임라인 → **타임라인 데이터 내보내기** → `Timeline.json` 저장
- **아이폰**: Google 지도 앱 → 프로필 → 설정 → 개인 콘텐츠 → **타임라인 데이터 내보내기** → 파일에 저장 → `location-history.json`

이 웹 앱에서 첫 화면 왼쪽 패널(모바일은 ☰ 분석 패널)의 **파일 선택** 또는 화면에 드래그&드롭

형식:
- 안드로이드 `Timeline.json`: `{ "semanticSegments": [ { "startTime", "endTime", "timelinePath" | "activity" | "visit" }, ... ], "rawSignals": [...], "userLocationProfile": {"frequentPlaces": [...]} }`
- 아이폰 `location-history.json`(v24): 최상위가 배열 `[ { "startTime", "endTime", "visit" | "activity" | "timelinePath" }, ... ]` — 좌표가 `"geo:37.5665,126.9780"` 문자열이어도 자동 인식(`visit.topCandidate.placeLocation`, `activity.start`/`end`, `timelinePath[].point`), `timelinePath` 점 시각이 `durationMinutesOffsetFromStartTime`이어도 자동 처리. `placeID`(대문자 ID)도 인식
- 구형 Takeout: `{ "timelineObjects": [ { "placeVisit": … } | { "activitySegment": … } ] }` / `{ "locations": [ { "latitudeE7", "longitudeE7", "timestamp" | "timestampMs" } ] }`(Records.json)도 자동 변환
- 지원하지 않는 형식이면 오류 배너에 `최상위 객체 {…} · items[2] 첫 항목 {kind, payload}`처럼 **키 이름·개수만**(좌표 등 값 제외) 표시해 캡처만으로 원인을 알 수 있습니다
- `visit.topCandidate.semanticType`이 `INFERRED_HOME`/`INFERRED_WORK`이고 `frequentPlaces`에 `HOME`/`WORK` 라벨이 있으면 클러스터를 **집 / 직장**으로 표시합니다. (집·직장이 100m 안이면 `집·직장`)
- Google 내보내기에는 장소 **이름**이 없으므로 나머지는 `장소 1`, `장소 2`… 로 표시됩니다(팝업에 좌표·머문 시간·처음/마지막 방문 표시). `topCandidate.name` 필드가 있으면 그 이름을 사용합니다.
- `timelinePath` 점은 같은 시간대의 `activity` 구간 안에 들어가는 점만 실제 경로로 이어 그립니다(나머지 정지 중 점은 무시). `activity`가 하나도 없는 파일이면 `timelinePath` 전체를 `차량·대중교통` 경로로 그립니다(v27).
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
- 캐시 버스팅: `index.html`의 `styles.css?v=29`, `app.js?v=29` · `version.json` + `window.__APP_VERSION` + `?v=N` 함께 증가.

---

## 7. 조작법 요약

| 동작 | 방법 |
|---|---|
| 재생/일시정지 | ▶ 버튼 또는 `Space` (입력칸 밖) |
| 속도 | `하루당 [−] 1.0초 [+]` 스테퍼 — 버튼 한 번에 `0.1초`씩 증감(`0.1초`~`10.0초`, 기본 `1.0초`), 꾹 누르면 연속 증감. 일반 이동은 거리 비례 분배(`하루당 × 거리 ÷ 일반 이동 거리 합`, 거리 합 0이면 균등 분할), 나라 이동(비행·≥500km)은 `daySec`과 무관하게 `3.0초` 고정 |
| 카메라 줌 | 재생바 `줌 1× ▾` 드롭다운 — `0.5×` / `1×`(기본) / `2×` / `4×`. 자동 추적은 항상 켜짐(버튼 없음)이며, 일시정지 중 자유롭게 지도를 움직이다 `▶`를 누르면 즉시 현재 위치 추적으로 복귀 |
| 기간 | `전체` / `연도별` / `월별` / `일별` 드롭다운(연도 > 월 > 일 계층) · 월별 막대 클릭 · 일자별 타임라인 클릭 |
| 날짜 이동 | ⏮ ⏭ (하루 보기에서는 기록 있는 이전/다음 날짜로, 전체·월별에서는 커서를 이전/다음 기록 날짜로) |
| 위치 이동 | 스크러버 드래그, ↺(처음으로), ⤢ 범위(현재 기간 전체 보기) — 이동하면 해당 시점 위치로 즉시 정중앙 동기화 |
| 현재 위치 지명 | 지도 좌상단 HUD **`📍 서울 관악구`** — 재생 내내 실시간 갱신(나라 이동 중 `인천공항 → 도쿄`, 아웃트로 중 `전체 동선 · N일`), 외부 API 없이 내장 지명 201곳으로 판별 |
| 이동수단 필터 | 사이드바 `이동수단` 막대 클릭(숨김/표시), `전체 보기`로 초기화. 필터 시 통계에도 반영 |
| 자주 간 곳 | Top 10 클릭 → 확대 + 흰 테두리 강조 + 정보 팝업 · 카드 헤더 **`집 제외`/`집 포함`** 토글로 집 방문지 숨김/표시 · 항목의 `집으로 숨기기`로 수동 집 지정 |
| 배경 지도 | 우상단 `다크 / 기본` |
| 공유 카드 | 엔딩 아웃트로가 끝나면 자동으로 열림 → 이미지 `공유하기`/`저장`/`다시 보기`, `🎬 15초 릴스` 생성 · `릴스 공유하기` / `릴스 저장` |



| 로컬 캐시 | 타임라인을 한 번 올리면 이 브라우저(IndexedDB)에만 저장되어 다음 접속 때 자동으로 열림 · 배너의 `저장 삭제` · 업로드 카드의 `저장된 기록 삭제` |

---

## 8. 확장 포인트 (향후)

- **애드센스**: `index.html`에 `<ins class="adsbygoogle">` 슬롯과 스크립트 한 줄 추가. 개인정보 처리방침·쿠키 동의 문구를 함께 넣고, "파일 내용은 서버로 전송되지 않음" 설명은 그대로 유지.
- **MP4 리캡 내보내기**: 재생 중인 `<canvas>`(타일은 지도 캔버스에 합성한 오프스크린 캔버스)를 `canvas.captureStream(30)` + `MediaRecorder('video/webm;codecs=vp9')`로 녹화하거나, 프레임별로 `drawCanvas()` 후 `Blob`을 모아 ffmpeg.wasm으로 mp4 변환. `exportPng()`의 합성 로직(타일 + 오버레이 + HUD)을 그대로 프레임 함수로 재사용하면 됩니다.
- **역지오코딩(선택)**: 좌표를 외부 API로 보내야 하므로 반드시 사용자 동의 토글을 두고, 기본값은 꺼짐. 프라이버시 문구를 "파일은 브라우저 안에서만 처리"에서 "선택한 좌표만 역지오코딩을 위해 전송"으로 바꿔 표기.
- **PWA/오프라인**: `manifest.webmanifest` + Service Worker로 앱 셸과 최근 타일 캐시.
- **다국어**: UI 문자열을 `I18N` 객체로 모아 `navigator.language`로 선택.
- **다른 내보내기 형식**: 구형 Google Takeout `Records.json`(위치 기록 배열) 어댑터를 `parseTimelineText` 앞단에 추가.
- **테스트 훅**: 콘솔에서 `__tl.snapshot()`(v25: `period.year`, `years`, `panEase.type='critically-damped-spring'` 등), `__tl.setPeriod({mode:'day', day:'2026-07-10'})`, `__tl.setTime(ms)`, `__tl.play()`, `__tl.pause()`, `__tl.loadText(json)` 등으로 상태를 확인·조작할 수 있습니다. v22: `__tl.share.open()`, `__tl.share.model()`, `__tl.share.buildImage()`, `__tl.share.taintCheck()`, `__tl.reel.start()`, `__tl.reel.info()`, `__tl.reel.videoInfo()` (검증용). v23: `__tl.reel.info()`에 `mimeList` · `attempts` · `stage` · `saveHref` · `saveDownload` 추가, `__tl.reel.mimeList()`, `__tl.reel.save()` v24: `__tl.reel.info()`에 `actualMs` · `truncated` · `pauseCount` · `truncRetries` 추가, `__tl.reel.stopNow()`, `__tl.reel.webmMs(u8)` v26: `__tl.reel.setLen(15|30)`, `__tl.reel.lenInfo()`, `__tl.reel.info()`에 `len` · `runLen` · `doneLen` · `totalMs` · `playMs` · `zoomMs` · `safetyMs` · `truncMs` · `lenKey` · `lenSaved` · `btnText` · `seg` 추가

---

## 9. 알려진 한계

- 실제 Google 내보내기에는 장소 이름이 없어 대부분 `장소 N`으로 보입니다. (역지오코딩 없이 프라이버시를 지키기 위한 선택)
- v21 HUD 현재 위치 지명은 내장 지명 테이블(201곳)의 대표 좌표와 최근접 거리 계산이라, 자치구 경계 바로 옆이나 테이블에 없는 소도시는 가장 가까운 시/구명으로 표시됩니다(예: 표에 없는 경기 외곽 → 인접 시).
- `activity` 거리(`distanceMeters`)가 없는 파일은 시작·끝 직선거리로 대체합니다.
- 비행(`FLYING`)은 대권 항로 곡선으로 근사합니다.

- 지도 타일은 인터넷이 필요합니다. 오프라인에서는 경로 오버레이만 표시됩니다.
- v22 공유 이미지 카드는 타일을 못 불러오거나 캔버스가 오염(tainted)되면 자동으로 다크 벡터 격자 배경으로 폴백합니다(경로·지명·통계는 그대로).
- 요약 릴스(v22~v26)는 `MediaRecorder` + `canvas.captureStream`이 필요하며(최신 Chrome·Edge·Firefox·Safari, HTTPS) 선택한 길이만큼(15초 또는 30초) 실제로 실시간 녹화합니다. 미지원 브라우저에서는 `🎬 15초 릴스`/`🎬 30초 릴스` 버튼이 비활성되고 안내 문구가 표시되며, 공유 이미지 카드는 그대로 동작합니다. v23부터 결과 파일은 먼저 **WebM(VP9/VP8)**으로 만들어지고, WebM을 지원하지 않는 브라우저(iOS Safari 등)나 WebM 녹화가 실패한 경우에만 **MP4(H.264)**로 자동 전환됩니다. 실패(코덱 오류·빈 파일·stop 무응답) 시 공유 카드 안 빨간 배너에 사유가 표시됩니다. v24까지는 녹화 중 다른 앱으로 전환하면 일시정지→이어녹화였으나, v25부터 그 시도를 버리고 처음부터 다시 녹화합니다. 다만 페이지가 브라우저에 의해 완전히 종료·새로고침되면 그때까지의 녹화는 사라지므로, 15초 동안은 탭을 닫지 마세요. 실제 길이는 저장 파일의 Duration 헤더에 실측값으로만 기록됩니다. v26: 30초 릴스는 30초 동안 화면을 켜 둔 채 기다려야 하며(화면이 가려지면 그 시도는 버리고 돌아왔을 때 처음부터 다시 녹화), 저장 파일 크기는 약 6~7MB(2.5Mbps)입니다.
