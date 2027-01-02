/* app.js — Timeline Map
 *
 * Google 지도 타임라인 내보내기(Timeline.json)를 "브라우저 안에서만" 읽어
 * 1년의 이동을 지도 위에 재생·분석하는 독립 정적 웹 앱.
 *  - 파일은 서버로 전송하지 않는다 (네트워크 요청: 지도 타일뿐)
 *  - rawSignals는 건너뛰고 semanticSegments(timelinePath · activity · visit)만 파싱
 *  - 지도: Leaflet + CartoDB Dark Matter 타일(실패 시 OpenStreetMap 기본 타일로 자동 전환)
 *  - 그리기: 지도 위 Canvas 오버레이(Path2D 배치)로 수만 점도 가볍게
 */
(function () {
  'use strict';

  var DAY = 86400000, HOUR = 3600000, TAU = Math.PI * 2;
  var WD = ['일', '월', '화', '수', '목', '금', '토'];
  var FONT = "'Pretendard','Apple SD Gothic Neo','Noto Sans KR',system-ui,-apple-system,sans-serif";

  // v27: 이동수단을 딱 3종으로 통합 — 도보 · 차량·대중교통 · 항공·배
  var MODES = [
    // ① 도보: 걷기·러닝·등산·조깅 등 사람이 직접 걷는 이동 전부
    { id: 'walking', label: '도보', color: '#6EE7A0', types: ['WALKING', 'ON_FOOT', 'RUNNING', 'HIKING', 'JOGGING', 'WALK', 'RUN'] },
    // ② 차량·대중교통: 지하철·기차·트램·버스·승용차·자전거·오토바이 등 지상 교통 전부
    { id: 'vehicle', label: '차량·대중교통', color: '#C792EA', types: ['IN_SUBWAY', 'IN_TRAM', 'IN_TRAIN', 'IN_RAIL_VEHICLE', 'IN_BUS', 'IN_PASSENGER_VEHICLE', 'IN_ROAD_VEHICLE', 'IN_TAXI', 'DRIVING', 'CYCLING', 'IN_BICYCLE', 'MOTORCYCLING'] },
    // ③ 항공·배: 비행기와 여객선·배 등 선박 전부 (id는 기존 flight 키를 그대로 확장)
    { id: 'flight', label: '항공·배', color: '#FF7A59', types: ['FLYING', 'IN_FLIGHT', 'FLIGHT', 'IN_FERRY', 'FERRY', 'SAILING', 'BOAT', 'SHIP', 'WATERCRAFT', 'IN_WATER_VEHICLE'] }
  ];
  var MODE_MAP = {}, TYPE2MODE = {}, MODE_IDX = {};
  MODES.forEach(function (m, mi) {
    MODE_MAP[m.id] = m; MODE_IDX[m.id] = mi;
    m.types.forEach(function (t) { TYPE2MODE[t] = m.id; });
  });
  // 미분류(UNKNOWN 등)는 차량·대중교통으로 묶는다 — 목록·범례·통계에는 항상 3종만 표시
  // v30: 아이폰 내보내기의 type은 "in passenger vehicle" · "walking" · "flying" 같은 소문자 문장형 —
  // 대문자·밑줄 키로 정규화해서 안드로이드와 같은 3종 분류로 맞춘다.
  function normType(t) {
    if (t == null) return 'UNKNOWN';
    var v = String(t).trim().toUpperCase().replace(/[\s\-]+/g, '_');
    return v || 'UNKNOWN';
  }
  function modeOf(type) {
    if (type == null) return 'vehicle';
    var k = normType(type);
    if (TYPE2MODE[k]) return TYPE2MODE[k];
    if (/WALK|RUN|HIK|JOG|FOOT|PEDESTRIAN/.test(k)) return 'walking';
    if (/FLY|FLIGHT|FERRY|BOAT|SHIP|SAIL|WATER|CRUISE/.test(k)) return 'flight';
    return 'vehicle';
  }
  // v27: 예전 IndexedDB 캐시의 모든 옛 이동수단 키(러닝·지하철·기차·기타 등)를 3종으로 자동 변환
  var MODE_ALIAS = {
    running: 'walking', hiking: 'walking', jogging: 'walking', on_foot: 'walking', walk: 'walking', run: 'walking',
    subway: 'vehicle', train: 'vehicle', tram: 'vehicle', bus: 'vehicle', car: 'vehicle', driving: 'vehicle', taxi: 'vehicle', cycling: 'vehicle', bicycle: 'vehicle', moto: 'vehicle', motorcycle: 'vehicle', other: 'vehicle', unknown: 'vehicle',
    airsea: 'flight', ferry: 'flight', boat: 'flight', ship: 'flight', sailing: 'flight', watercraft: 'flight'
  };
  function normalizeModes(ds) {
    if (!ds || !Array.isArray(ds.activities)) return ds;
    var changed = false, i, k;
    for (i = 0; i < ds.activities.length; i++) {
      var a = ds.activities[i];
      if (!a) continue;
      if (MODE_ALIAS[a.mode]) { a.mode = MODE_ALIAS[a.mode]; changed = true; }
      else if (!MODE_MAP[a.mode]) { a.mode = 'vehicle'; changed = true; }
    }
    var statsBad = !ds.modeStats;
    if (ds.modeStats) for (k in ds.modeStats) if (Object.prototype.hasOwnProperty.call(ds.modeStats, k) && !MODE_MAP[k]) { statsBad = true; break; }
    if (changed || statsBad) {
      var ms = {};
      for (i = 0; i < ds.activities.length; i++) {
        var A = ds.activities[i], g = ms[A.mode] || (ms[A.mode] = { count: 0, km: 0 });
        g.count++; g.km += A.dist;
      }
      ds.modeStats = ms;
    }
    return ds;
  }

  // ---------- tiny helpers ----------
  function $(id) { return document.getElementById(id); }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function fmtDayKey(ms) { var d = new Date(ms); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function midnightOf(ms) { var d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); }
  function dayStartFromKey(key) { var p = key.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]).getTime(); }
  function monthRange(key) { var p = key.split('-'); return [new Date(+p[0], +p[1] - 1, 1).getTime(), new Date(+p[0], +p[1], 1).getTime()]; }
  function nextFrame() {
    // 탭이 백그라운드(파일 선택기·다른 앱 전환 등)라 requestAnimationFrame이 멈춰 있어도
    // 업로드 처리가 영원히 걸리지 않도록 rAF와 타이머 중 먼저 오는 쪽으로 진행한다.
    return new Promise(function (r) {
      var done = false;
      function fin() { if (done) return; done = true; r(); }
      try { requestAnimationFrame(fin); } catch (e) {}
      setTimeout(fin, 80);
    });
  }

  function hav(lat1, lng1, lat2, lng2) {
    var R = 6371000, rad = Math.PI / 180;
    var p1 = lat1 * rad, p2 = lat2 * rad;
    var dp = p2 - p1, dl = (lng2 - lng1) * rad;
    var x = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
  }
  function fmtKm(km) {
    if (!isFinite(km) || km <= 0) return '0';
    if (km >= 1000) return Math.round(km).toLocaleString('en-US');
    if (km >= 100) return km.toFixed(0);
    if (km >= 10) return km.toFixed(1);
    return km.toFixed(2);
  }
  function fmtKmShort(km) {
    if (!isFinite(km) || km <= 0) return '0';
    if (km >= 1000) return (km / 1000).toFixed(1) + 'k';
    if (km >= 100) return String(Math.round(km));
    return km.toFixed(1);
  }
  function fmtDur(ms) {
    var m = Math.round(ms / 60000);
    if (m < 60) return m + '분';
    var h = Math.floor(m / 60), mm = m % 60;
    if (h >= 24) { var d = Math.floor(h / 24); return d + '일 ' + (h % 24) + '시간'; }
    return h + '시간' + (mm ? ' ' + mm + '분' : '');
  }
  function fmtDateShort(ms) { var d = new Date(ms); return (d.getMonth() + 1) + '월 ' + d.getDate() + '일'; }
  function fmtDateShortDot(ms) { var d = new Date(ms); return (d.getMonth() + 1) + '.' + d.getDate(); }
  function fmtDateFull(ms) { var d = new Date(ms); return d.getFullYear() + '년 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일 (' + WD[d.getDay()] + ')'; }
  function fmtDateTime(ms) { var d = new Date(ms); return d.getFullYear() + '.' + pad2(d.getMonth() + 1) + '.' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }

  var HEXA = {};
  function hexA(hex, a) {
    var key = hex + a;
    if (HEXA[key]) return HEXA[key];
    var r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
    return (HEXA[key] = 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')');
  }
  // v30: 좌표 표현 통합 파서 — 아이폰 "geo:37.5,127.0"(공백·;crs=·?z= 파라미터 변형 포함), "37.5°, 127.0°", "37.5° N, 127.0° E",
  // 안드로이드 "[lat,lng]", {lat,lng}, {latitude,longitude}, {latitudeE7,longitudeE7}, {latE7,lngE7},
  // {latLng:...}, {placeLocation:...}, {location:...}, {point:...}, {geo:...} 전부 [lat,lng]로 돌려준다.
  function toLLPair(la, ln) {
    la = +la; ln = +ln;
    if (!isFinite(la) || !isFinite(ln)) return null;
    if (Math.abs(la) > 90 || Math.abs(ln) > 180) return null;
    return [la, ln];
  }
  function parseGeo(v, depth) {
    if (v == null) return null;
    if (Array.isArray(v)) {
      if (v.length < 2) return null;
      return toLLPair(v[0], v[1]);
    }
    if (typeof v === 'object') {
      if ((depth || 0) > 4) return null;
      var ll;
      if (v.latitudeE7 != null && v.longitudeE7 != null) return toLLPair(+v.latitudeE7 / 1e7, +v.longitudeE7 / 1e7);
      if (v.latE7 != null && v.lngE7 != null) return toLLPair(+v.latE7 / 1e7, +v.lngE7 / 1e7);
      if (v.latE7 != null && v.lonE7 != null) return toLLPair(+v.latE7 / 1e7, +v.lonE7 / 1e7);
      if (v.lat != null && v.lng != null) { ll = toLLPair(v.lat, v.lng); if (ll) return ll; }
      if (v.lat != null && v.lon != null) { ll = toLLPair(v.lat, v.lon); if (ll) return ll; }
      if (v.latitude != null && v.longitude != null) { ll = toLLPair(v.latitude, v.longitude); if (ll) return ll; }
      if (v.latitude != null && v.lon != null) { ll = toLLPair(v.latitude, v.lon); if (ll) return ll; }
      var subKeys = ['latLng', 'placeLocation', 'location', 'point', 'geo', 'center', 'position', 'coordinates'];
      for (var q = 0; q < subKeys.length; q++) {
        var sub = v[subKeys[q]];
        if (sub != null && sub !== v) { var inner = parseGeo(sub, (depth || 0) + 1); if (inner) return inner; }
      }
      return null;
    }
    if (typeof v !== 'string') return null;
    var s = v.replace(/[\uFEFF\u200B\u200C\u200D\u2060]/g, '').trim();
    if (!s) return null;
    s = s.replace(/^geo:/i, '').trim();
    s = s.replace(/[?#].*$/, ''); // geo:37.5,127.0?z=17 같은 쿼리 제거
    var nums = s.match(/[+-]?\d+(?:\.\d+)?/g);
    if (!nums || nums.length < 2) return null;
    var la = parseFloat(nums[0]), ln = parseFloat(nums[1]);
    if (!isFinite(la) || !isFinite(ln) || Math.abs(la) > 90 || Math.abs(ln) > 180) return null;
    // 남반구·서반구 표기("33.8° S, 151.2° E")가 있으면 부호를 맞춘다
    if (/\d\s*°?\s*S(?![A-Za-z])/i.test(s) && la > 0) la = -la;
    if (/\d\s*°?\s*W(?![A-Za-z])/i.test(s) && ln > 0) ln = -ln;
    return [la, ln];
  }
  function parseLL(s) { return parseGeo(s); }
  // v30: 숫자(epoch 초·ms·µs)·숫자 문자열·ISO 문자열(+09:00/-10:00, 밀리초 유무, 공백 구분)을 모두 ms로.
  // 문자열에 시간대가 없고 offsetMinutes(startTimeTimezoneUtcOffsetMinutes 등)가 있으면 그 오프셋을 붙인다.
  function toMs(v, offsetMinutes) {
    if (v == null) return NaN;
    if (typeof v === 'number') {
      if (!isFinite(v) || v <= 0) return NaN;
      if (v >= 1e8 && v < 1e11) return Math.round(v * 1000);   // epoch 초
      if (v >= 1e11 && v <= 1e14) return Math.round(v);       // epoch 밀리초
      if (v > 1e14 && v < 1e17) return Math.round(v / 1000);  // epoch 마이크로초
      return v;
    }
    var s = String(v).replace(/[\uFEFF\u200B\u200C\u200D\u2060]/g, '').trim();
    if (!s) return NaN;
    if (/^[+-]?\d+(?:\.\d+)?$/.test(s)) return toMs(parseFloat(s), offsetMinutes);
    s = s.replace(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})/, '$1T$2'); // "2026-01-02 10:00" → T
    s = s.replace(/(\.\d{3})\d+/, '$1');                            // 소수점 3자리 초까지만
    s = s.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');                  // +0900 → +09:00
    if (/\d{2}:\d{2}/.test(s) && !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
      var off = offsetMinutes != null && offsetMinutes !== '' ? +offsetMinutes : NaN;
      if (isFinite(off)) {
        var sign = off < 0 ? '-' : '+', a = Math.abs(off), hh = Math.floor(a / 60), mm = a % 60;
        s += sign + (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
      }
    }
    var t = Date.parse(s);
    return isFinite(t) ? t : NaN;
  }
  // v30: 세그먼트의 startTime/endTime + 시간대 오프셋 필드(startTimeTimezoneUtcOffsetMinutes 등)를 함께 읽는다
  function segTimeMs(seg, which) {
    if (!seg) return NaN;
    var v, off;
    if (which === 'end') {
      v = seg.endTime != null ? seg.endTime : (seg.endTimestamp != null ? seg.endTimestamp : seg.endTimestampMs);
      off = seg.endTimeTimezoneUtcOffsetMinutes != null ? seg.endTimeTimezoneUtcOffsetMinutes : (seg.timezoneUtcOffsetMinutes != null ? seg.timezoneUtcOffsetMinutes : seg.utcOffsetMinutes);
    } else {
      v = seg.startTime != null ? seg.startTime : (seg.startTimestamp != null ? seg.startTimestamp : (seg.startTimestampMs != null ? seg.startTimestampMs : seg.timestamp));
      off = seg.startTimeTimezoneUtcOffsetMinutes != null ? seg.startTimeTimezoneUtcOffsetMinutes : (seg.timezoneUtcOffsetMinutes != null ? seg.timezoneUtcOffsetMinutes : seg.utcOffsetMinutes);
    }
    return toMs(v, off);
  }
  function upperBound(arr, v) { var lo = 0, hi = arr.length; while (lo < hi) { var mid = (lo + hi) >> 1; if (arr[mid] <= v) lo = mid + 1; else hi = mid; } return lo; }
  function lowerBound(arr, v) { var lo = 0, hi = arr.length; while (lo < hi) { var mid = (lo + hi) >> 1; if (arr[mid] < v) lo = mid + 1; else hi = mid; } return lo; }

  // ---------- state ----------
  var state = {
    data: null,
    source: 'demo',
    fileName: '',
    fileBytes: 0,
    parseMs: 0,
    period: { mode: 'all', year: '', month: '', day: '' },
    domain: { t0: 0, t1: 1 },
    t: 0,
    playing: false,
    moveSec: 1.0,         // v17: 호환용 별칭 (= daySec)
    daySec: 1.0,          // v17: 하루당 표시 시간(초) — 0.1~10.0, 기본 1.0 (dayTenths / 10)
    speed: 2,             // v17: 카메라 프로파일용 파생 배율 = 2 / daySec
    moves: [],            // v18: 현재 기간의 실제 이동(Trip) 시퀀스 (하루 거리 비례 분배 dur)
    playDays: [],         // v17: 이동이 1건 이상 있는 활성 날짜 그룹 [{key,dateMs,moves,dur,start,index}]
    playEndT: 0,          // v17: 마지막 이동 종료 시각(최대 T1) — 완료 프레임에서 전체 동선 보장
    playPos: 0,           // v17: 이동 시퀀스 재생 위치(ms, 0 ~ totalPlay)
    totalPlay: 0,         // v17: 이동 시퀀스 전체 재생 길이(ms)
    outro: null,          // v17: 엔딩 3.0초 전체 줌아웃 아웃트로 상태
    follow: true,
    hidden: {},
    homeExcluded: true,   // v12: 집(Home) 방문지를 목록·지도에서 기본 제외
    manualHomes: {},      // v12: 사용자가 '집으로 숨기기'로 직접 지정한 클러스터 키
    highlight: null,
    cursor: null,
    kmNow: 0,
    drawCount: 0,
    activeDay: '',
    cached: false,        // v16: IndexedDB 캐시에 내 타임라인(파싱된 데이터셋)이 저장돼 있음
    restored: false,      // v16: 이번 화면이 IndexedDB 캐시에서 자동 복원된 것인지
    restoreMs: 0,         // v16: 캐시 복원 소요 시간(ms)
    lastDrawMs: 0,
    locText: '',          // v21: 지도 상단 실시간 현재 위치 지명 텍스트
    locWrites: 0,         // v21: 위치 지명 DOM 쓰기 횟수(스킵 최적화 확인용)
    locSkips: 0           // v21: 위치 지명 DOM 쓰기 스킵 횟수
  };

  // ---------- v12: 집 제외 토글 + 수동 '집으로 숨기기' 저장 ----------
  var HOME_EXCLUDE_KEY = 'timeline-map.home.exclude.v12';
  var HOME_MANUAL_KEY = 'timeline-map.home.manual.v12';
  (function loadHomePrefs() {
    try {
      var ex = window.localStorage.getItem(HOME_EXCLUDE_KEY);
      if (ex === '0') state.homeExcluded = false;
      else if (ex === '1') state.homeExcluded = true;
      var mh = JSON.parse(window.localStorage.getItem(HOME_MANUAL_KEY) || '[]');
      if (Array.isArray(mh)) for (var hi = 0; hi < mh.length; hi++) if (typeof mh[hi] === 'string' && mh[hi]) state.manualHomes[mh[hi]] = 1;
    } catch (e) {}
  })();
  function saveHomePrefs() {
    try {
      window.localStorage.setItem(HOME_EXCLUDE_KEY, state.homeExcluded ? '1' : '0');
      window.localStorage.setItem(HOME_MANUAL_KEY, JSON.stringify(Object.keys(state.manualHomes)));
    } catch (e) {}
  }

  // ---------- v17: 하루당 표시 시간(초) — 0.1초 스테퍼 (0.1 ~ 10.0초, 기본 1.0초) ----------
  // 선택 기간의 이동을 로컬 날짜별로 묶고, 일반 이동은 하루 daySec을 거리 비례로 배분한다(거리 합 0이면 균등).
  // 부동소수점 오차 없이 정수 텐스(0.1초 = 1) 단위로 계산하고, 저장 키는 v17 전용 키를 쓴다.
  var DAY_SEC_KEY = 'timeline-map.day.sec.v17';
  var DAY_TENTHS_MIN = 1;    // 0.1초
  var DAY_TENTHS_MAX = 100;  // 10.0초
  var DAY_TENTHS_DEFAULT = 10; // 1.0초
  var dayTenths = DAY_TENTHS_DEFAULT;
  function clampDayTenths(t) { return Math.max(DAY_TENTHS_MIN, Math.min(DAY_TENTHS_MAX, Math.round(t))); }
  (function loadDaySecPref() {
    try {
      var raw = window.localStorage.getItem(DAY_SEC_KEY);
      if (raw !== null && raw !== '') {
        var v = parseFloat(raw);
        if (isFinite(v) && v > 0) {
          var t = clampDayTenths(Math.round(v * 10));
          dayTenths = t; state.daySec = t / 10; state.moveSec = state.daySec; state.speed = 2 / state.daySec;
        }
      }
    } catch (e) {}
  })();
  function clusterKey(c) { return c._ck || (c._ck = c.lat.toFixed(4) + ',' + c.lng.toFixed(4)); }
  function isHomeCluster(c) { return !!(c && (c.isHome || state.manualHomes[clusterKey(c)])); }
  function isClusterHidden(c) { return !!(state.homeExcluded && isHomeCluster(c)); }
  function visibleClusters() {
    var d = state.data, out = [];
    if (!d) return out;
    for (var vi = 0; vi < d.clusters.length; vi++) if (!isClusterHidden(d.clusters[vi])) out.push(d.clusters[vi]);
    return out;
  }
  function setHomeExcluded(on) {
    if (state.outro) stopPlayback(); // v17: 아웃트로 중 필터 변경 → 즉시 취소
    state.homeExcluded = !!on;
    saveHomePrefs();
    if (state.homeExcluded && state.highlight && isHomeCluster(state.highlight)) {
      state.highlight = null;
      if (map && map.closePopup) map.closePopup();
    }
    renderTopPlaces();
    scheduleDraw();
  }

  // ---------- DOM refs ----------
  var app, dropzone, fileInput, loadProgress, loadBarFill, loadText, uploadNote;
  var dataBadge, statGrid, periodLabel, modeBars, monthBars, topPlaces, topPlacesMode, btnHomeExclude, dayList, dayCount, legend, sidebar;
  var hudDate, hudTime, hudMode, hudPlace, hudKm, hudMove, hudLoc, hudLocText, timeLabel, scrubber, progLabel, speedHint;
  var speedValue, secDown, secUp;
  var btnPlay, btnAll, yearSel, monthSel, daySel, btnSidebar, backdrop, toastEl, dropOverlay, mapNotice, zoomSel;
  // v22: 공유 이미지 카드 / 15초 릴스 DOM
  var shareCardEl, shareImgEl, shareVideoEl, shareLoadingEl, shareStatusEl;
  var btnShareImg, btnShareClose, btnShareNative, btnShareSave, btnShareReplay;
  var btnReel, btnReelCancel, reelProgressEl, reelBarFillEl, reelTextEl, reelDoneEl, reelSizeEl, btnReelShare, btnReelSave, btnReelBackImg, reelNoteEl, reelNoticeEl;
  // v26: 릴스 길이 세그먼트(15초 | 30초)
  var reelLenBtns = [];

  // ---------- map globals ----------
  var map = null, canvas = null, cctx = null, canvasW = 0, canvasH = 0, canvasDpr = 0;
  var tileLayer = null, tileStyle = 'dark', tileErr = 0, tileOk = 0;
  var drawRaf = 0, rafId = 0, lastNow = 0;
  var noticeTimer = 0, toastTimer = 0;
  var loadSeq = 0; // 파일/데모 로드 순번 — 늦게 끝난 이전 로드가 최신 결과를 덮어쓰지 않게

  // =====================================================================
  // Parsing
  // =====================================================================

  // 큰 문자열에서 "key": [ ... ] (또는 { ... }) 블록만 잘라낸다 — rawSignals는 아예 읽지 않는다
  function extractBlock(text, key) {
    var k = text.indexOf('"' + key + '"');
    if (k < 0) return null;
    var i = k + key.length + 2, n = text.length;
    while (i < n) {
      var c0 = text.charCodeAt(i);
      if (c0 === 32 || c0 === 9 || c0 === 10 || c0 === 13 || c0 === 58) { i++; continue; }
      break;
    }
    var open = text.charAt(i);
    if (open !== '[' && open !== '{') return null;
    var close = open === '[' ? ']' : '}';
    var openCode = open.charCodeAt(0), closeCode = close.charCodeAt(0);
    var start = i, depth = 0, inStr = false, esc = false;
    for (; i < n; i++) {
      var c = text.charCodeAt(i);
      if (inStr) {
        if (esc) esc = false;
        else if (c === 92) esc = true;
        else if (c === 34) inStr = false;
      } else if (c === 34) {
        inStr = true;
      } else if (c === openCode) {
        depth++;
      } else if (c === closeCode) {
        depth--;
        if (depth === 0) return text.slice(start, i + 1);
      }
    }
    return null;
  }

  function extractFrequent(profileObj) {
    var out = [];
    if (!profileObj || !profileObj.frequentPlaces) return out;
    var fp = profileObj.frequentPlaces;
    for (var i = 0; i < fp.length; i++) {
      var f = fp[i];
      if (!f || (f.label !== 'HOME' && f.label !== 'WORK')) continue;
      var ll = parseLL(f.placeLocation);
      if (!ll) continue;
      out.push({ label: f.label, lat: ll[0], lng: ll[1], placeId: f.placeId || '' });
    }
    return out;
  }

  // v24: 오류 배너용 JSON 모양 요약 — 값(좌표·주소 등 민감 정보)은 절대 넣지 않고 키 이름과 개수만 적는다
  function safeKey(k) { k = String(k); return k.length > 32 ? k.slice(0, 32) + '…' : k; }
  function describeJsonKeys(o, max) {
    if (o == null) return String(o);
    if (typeof o !== 'object') return typeof o;
    if (Array.isArray(o)) return '배열 ' + o.length + '개';
    var ks = Object.keys(o);
    var lim = max || 6;
    var out = [];
    for (var i = 0; i < ks.length && i < lim; i++) out.push(safeKey(ks[i]));
    return '{' + out.join(', ') + (ks.length > lim ? ',…' : '') + '}';
  }
  // v30: 실패 배너용 한 줄 진단 — 값(좌표·주소·이름)은 절대 넣지 않고
  // 파일 크기 · 루트 타입/개수 · 최상위 키(≤8) · 첫 항목 키(≤8) · 인코딩 · 파싱 상태만 적는다.
  function jsonDiag(full, meta, parseState) {
    try {
      var parts = [];
      if (meta && typeof meta.fileBytes === 'number' && isFinite(meta.fileBytes)) parts.push('파일 ' + describeBytes(meta.fileBytes));
      if (Array.isArray(full)) {
        parts.push('루트:배열 ' + full.length.toLocaleString('en-US') + '개');
        if (full.length) parts.push('첫항목:' + describeJsonKeys(full[0], 8));
      } else if (full && typeof full === 'object') {
        parts.push('루트:객체 ' + describeJsonKeys(full, 8));
        var ks = Object.keys(full);
        for (var i = 0; i < ks.length && i < 8; i++) {
          var v = full[ks[i]];
          if (Array.isArray(v)) {
            parts.push(safeKey(ks[i]) + '[' + v.length.toLocaleString('en-US') + ']' + (v.length ? ' 첫항목:' + describeJsonKeys(v[0], 8) : ''));
            break;
          }
          if (v && typeof v === 'object') parts.push(safeKey(ks[i]) + ':' + describeJsonKeys(v, 8));
        }
      } else {
        parts.push('루트:' + (full === null ? 'null' : typeof full));
      }
      if (meta && meta.enc) parts.push('인코딩:' + meta.enc);
      if (parseState) parts.push('파싱:' + parseState);
      return parts.join(' · ').slice(0, 230);
    } catch (e) { return ''; }
  }
  function describeJsonShape(full) {
    try {
      var parts = [];
      if (Array.isArray(full)) {
        parts.push('최상위 배열 ' + full.length.toLocaleString('en-US') + '개');
        if (full.length) {
          var first = full[0];
          parts.push('첫 항목 ' + describeJsonKeys(first));
          if (first && typeof first === 'object' && !Array.isArray(first)) {
            var ks = Object.keys(first);
            for (var i = 0; i < ks.length && i < 6; i++) {
              var v = first[ks[i]];
              if (v && typeof v === 'object' && !Array.isArray(v)) {
                parts.push(ks[i] + ' ' + describeJsonKeys(v, 5));
                var k2 = Object.keys(v);
                for (var j = 0; j < k2.length && j < 5; j++) {
                  var v2 = v[k2[j]];
                  if (v2 && typeof v2 === 'object' && !Array.isArray(v2)) { parts.push(k2[j] + ' ' + describeJsonKeys(v2, 6)); break; }
                  if (Array.isArray(v2) && v2.length && v2[0] && typeof v2[0] === 'object') { parts.push(k2[j] + '[' + v2.length + '] ' + describeJsonKeys(v2[0], 5)); break; }
                }
                break;
              }
              if (Array.isArray(v) && v.length && v[0] && typeof v[0] === 'object') { parts.push(ks[i] + '[' + v.length + '] ' + describeJsonKeys(v[0], 5)); break; }
            }
          }
        }
      } else if (full && typeof full === 'object') {
        var gks = Object.keys(full);
        parts.push('최상위 객체 ' + describeJsonKeys(full, 8));
        for (var q = 0; q < gks.length && q < 8; q++) {
          var gv = full[gks[q]];
          if (Array.isArray(gv) && gv.length) {
            parts.push(gks[q] + '[' + gv.length.toLocaleString('en-US') + '] 첫 항목 ' + describeJsonKeys(gv[0], 5));
            break;
          }
        }
      } else {
        parts.push('최상위 ' + (full === null ? 'null' : typeof full));
      }
      return parts.join(' · ').slice(0, 220);
    } catch (e) { return ''; }
  }

  // v24: 구형 Google Takeout Semantic Location History — { timelineObjects: [{ placeVisit }, { activitySegment }] }
  function convertTimelineObjects(objs) {
    var out = [];
    for (var i = 0; i < objs.length; i++) {
      var o = objs[i];
      if (!o || typeof o !== 'object') continue;
      if (o.placeVisit) {
        var pv = o.placeVisit, loc = pv.location || {}, dur = pv.duration || {};
        var ll = parseGeo(loc);
        var st = toMs(dur.startTimestamp != null ? dur.startTimestamp : dur.startTimestampMs), en = toMs(dur.endTimestamp != null ? dur.endTimestamp : dur.endTimestampMs);
        if (!ll || !isFinite(st)) continue;
        out.push({
          startTime: st, endTime: isFinite(en) && en >= st ? en : st,
          visit: { topCandidate: { placeLocation: ll, semanticType: loc.semanticType || 'UNKNOWN', name: typeof loc.name === 'string' ? loc.name : '', placeId: loc.placeId || '' } }
        });
      } else if (o.activitySegment) {
        var asg = o.activitySegment, d2 = asg.duration || {};
        var a = parseGeo(asg.startLocation), b = parseGeo(asg.endLocation);
        var st2 = toMs(d2.startTimestamp != null ? d2.startTimestamp : d2.startTimestampMs), en2 = toMs(d2.endTimestamp != null ? d2.endTimestamp : d2.endTimestampMs);
        if ((!a && !b) || !isFinite(st2)) continue;
        if (!a) a = b; if (!b) b = a;
        var seg = {
          startTime: st2, endTime: isFinite(en2) && en2 >= st2 ? en2 : st2,
          activity: { start: a, end: b, distanceMeters: +asg.distance > 0 ? +asg.distance : 0, topCandidate: { type: asg.activityType || 'UNKNOWN' } }
        };
        var sp = asg.simplifiedRawPath && asg.simplifiedRawPath.points;
        if (sp && sp.length) {
          var tp = [];
          for (var j = 0; j < sp.length; j++) {
            var q = sp[j], ql = parseGeo(q && q.latLng), qt = toMs(q && q.timestamp);
            if (ql && isFinite(qt)) tp.push({ point: ql, time: qt });
          }
          if (tp.length) seg.timelinePath = tp;
        }
        out.push(seg);
      }
    }
    return out;
  }

  // v24: Google Takeout 기록 파일 Records.json — { locations: [{ latitudeE7, longitudeE7, timestamp|timestampMs }] }
  // 30분 이상 끊긴 곳을 기준으로 경로(timelinePath) 묶음으로 바꿔 같은 파이프라인에 태운다.
  function convertRecordsLocations(locs) {
    var pts = [];
    for (var i = 0; i < locs.length; i++) {
      var r = locs[i];
      if (!r || typeof r !== 'object') continue;
      var ll = parseGeo(r);
      if (!ll) continue;
      var t = r.timestamp != null ? toMs(r.timestamp) : (r.timestampMs != null ? toMs(r.timestampMs) : NaN);
      if (!isFinite(t)) continue;
      pts.push({ t: t, lat: ll[0], lng: ll[1] });
    }
    pts.sort(function (p, q) { return p.t - q.t; });
    var out = [], cur = null, prevT = 0;
    for (var k = 0; k < pts.length; k++) {
      var p2 = pts[k];
      if (!cur || p2.t - prevT > 30 * 60000) { cur = { startTime: p2.t, endTime: p2.t, timelinePath: [] }; out.push(cur); }
      cur.endTime = p2.t;
      cur.timelinePath.push({ point: [p2.lat, p2.lng], time: p2.t });
      prevT = p2.t;
    }
    return out;
  }

  // v30: 후행 쉼표(문자열 바깥)를 조용히 제거 — 일부 내보내기·편집기 저장본 대비
  function stripTrailingCommas(s) {
    var out = [], inStr = false, esc = false;
    for (var i = 0; i < s.length; i++) {
      var c = s.charAt(i);
      if (inStr) {
        out.push(c);
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') { inStr = true; out.push(c); continue; }
      if (c === ',') {
        var j = i + 1;
        while (j < s.length) { var cc = s.charCodeAt(j); if (cc === 32 || cc === 9 || cc === 10 || cc === 13) j++; else break; }
        var nc = s.charAt(j);
        if (nc === ']' || nc === '}') continue;
      }
      out.push(c);
    }
    return out.join('');
  }
  function parseJsonLoose(text) {
    try { return { ok: true, value: JSON.parse(text) }; } catch (e) {}
    var s = text.replace(/^[\uFEFF\u200B\u200C\u200D\u2060\s]+/, '');
    if (s !== text) { try { return { ok: true, value: JSON.parse(s) }; } catch (e1) {} }
    // JSON 앞에 안내 문구가 붙은 경우 첫 { 또는 [ 부터
    var i = s.search(/[\[{]/);
    if (i > 0) { try { return { ok: true, value: JSON.parse(s.slice(i)) }; } catch (e2) {} }
    var fixed = stripTrailingCommas(s);
    if (fixed !== s) { try { return { ok: true, value: JSON.parse(fixed) }; } catch (e3) {} }
    if (i > 0) {
      var f2 = stripTrailingCommas(s.slice(i));
      try { return { ok: true, value: JSON.parse(f2) }; } catch (e4) {}
    }
    return { ok: false };
  }
  function flattenNestedArrays(arr) {
    var cur = arr, guard = 0;
    while (guard++ < 4) {
      var hasArr = false;
      for (var i = 0; i < cur.length && i < 16; i++) if (Array.isArray(cur[i])) { hasArr = true; break; }
      if (!hasArr) break;
      var out = [];
      for (var j = 0; j < cur.length; j++) {
        if (Array.isArray(cur[j])) for (var k = 0; k < cur[j].length; k++) out.push(cur[j][k]);
        else out.push(cur[j]);
      }
      cur = out;
    }
    return cur;
  }
  function isSegmentLike(o) {
    return !!(o && typeof o === 'object' && !Array.isArray(o) &&
      (o.visit != null || o.activity != null || o.timelinePath != null || (o.startTime != null && o.endTime != null)));
  }
  function isRecordLike(o) {
    return !!(o && typeof o === 'object' && !Array.isArray(o) &&
      (o.latitudeE7 != null || o.longitudeE7 != null || o.latE7 != null || o.lngE7 != null ||
        (o.lat != null && (o.lng != null || o.lon != null)) || (o.latitude != null && o.longitude != null)));
  }
  function isLegacyObjLike(o) { return !!(o && typeof o === 'object' && (o.placeVisit || o.activitySegment)); }

  // v30: 어떤 변형이 와도 타임라인 세그먼트 배열을 찾아낸다.
  //  최상위 배열(아이폰) · 중첩 배열 · { semanticSegments | timelineObjects | locations | segments | entries | timeline | data ... }
  //  결과: {segments, label} | {empty:true, label} | null
  function resolveTimelineRoot(full) {
    var emptyHit = null;
    var KEYS = ['semanticSegments', 'timelineObjects', 'locations', 'segments', 'entries', 'timeline', 'data', 'locationHistory', 'records', 'history', 'items'];
    function fromArray(arr, keyName, depth) {
      var flat = flattenNestedArrays(arr);
      if (!flat.length) { if (!emptyHit) emptyHit = { label: (keyName || '배열') + ' 0개' }; return null; }
      var segs = 0, recs = 0, legacy = 0, objs = 0;
      for (var i = 0; i < flat.length && i < 30; i++) {
        var it = flat[i];
        if (!it || typeof it !== 'object' || Array.isArray(it)) continue;
        objs++;
        if (isLegacyObjLike(it)) legacy++;
        if (isSegmentLike(it)) segs++;
        if (isRecordLike(it)) recs++;
      }
      if (keyName === 'timelineObjects' || (legacy && legacy >= objs)) return { segments: convertTimelineObjects(flat), label: 'timelineObjects' };
      if (recs && !segs) {
        var rl = 'locations(기록)';
        if (!keyName) rl = 'locations(배열)';
        else if (keyName === 'locations') rl = 'locations(Records.json)';
        else rl = safeKey(keyName) + '(기록)';
        return { segments: convertRecordsLocations(flat), label: rl };
      }
      if (segs) {
        var lab;
        if (!keyName) lab = '세그먼트(배열)';
        else if (keyName === 'semanticSegments') lab = 'semanticSegments';
        else lab = safeKey(keyName) + '(배열)';
        return { segments: flat, label: lab };
      }
      return null;
    }
    function fromObject(o, depth) {
      if (!o || typeof o !== 'object' || Array.isArray(o) || depth > 4) return null;
      for (var i = 0; i < KEYS.length; i++) {
        var k = KEYS[i];
        if (!Object.prototype.hasOwnProperty.call(o, k) || o[k] == null) continue;
        var val = o[k], r = null;
        if (Array.isArray(val)) r = fromArray(val, k, depth + 1);
        else if (typeof val === 'object') r = fromObject(val, depth + 1);
        if (r) return r;
      }
      // 키 이름이 무엇이든 안에 타임라인 형태가 있으면 받아준다(얕은 깊이에서만)
      if (depth === 0) {
        var ks = Object.keys(o);
        for (var j = 0; j < ks.length && j < 12; j++) {
          var v = o[ks[j]];
          if (Array.isArray(v)) { var r2 = fromArray(v, null, depth + 1); if (r2) return r2; }
          else if (v && typeof v === 'object') { var r3 = fromObject(v, depth + 1); if (r3) return r3; }
        }
      }
      return null;
    }
    var res = null;
    if (Array.isArray(full)) res = fromArray(full, null, 0);
    else if (full && typeof full === 'object') res = fromObject(full, 0);
    if (res) return res;
    if (emptyHit) return { empty: true, label: emptyHit.label };
    return null;
  }

  function timelineEmptyError(label, diag) {
    var e = new Error('빈 타임라인 파일이에요 — 기록 0개 · ' + label + ' · ' + diag + ' — Google 지도 앱에서 타임라인이 켜져 있고 기록이 보이는 아이폰에서 다시 내보내 주세요');
    e.timelineEmpty = true;
    return e;
  }

  function parseTimelineText(text, meta) {
    meta = meta || {};
    var rawLen = text ? text.length : 0;
    if (!text || !text.replace(/[\s\uFEFF\u200B\u200C\u200D\u2060\u0000]+/g, '')) {
      var e0 = new Error('파일이 비어 있어요 · 파일 ' + describeBytes(meta.fileBytes != null ? meta.fileBytes : rawLen));
      e0.timelineEmpty = true; throw e0;
    }
    // BOM·제로폭 문자·앞쪽 제어문자 제거 (제어문자는 문자열 안이 아니라 파일 앞뒤에만 있을 수 있는 형태)
    text = text.replace(/^[\uFEFF\u200B\u200C\u200D\u2060\u0000-\u0008\u000B\u000C\u000E-\u001F\s]+/, '');
    text = text.replace(/[\uFEFF\u200B\u200C\u200D\u2060\u0000-\u001F\s]+$/, '');
    var segText = null, profileObj = null;
    var head = text.slice(0, 64);
    if (head.charAt(0) === '{') segText = extractBlock(text, 'semanticSegments');
    var profText = text.indexOf('"userLocationProfile"') >= 0 ? extractBlock(text, 'userLocationProfile') : null;
    if (profText) { try { profileObj = JSON.parse(profText); } catch (e) { profileObj = null; } }
    if (segText) {
      var segs = null;
      try { segs = JSON.parse(segText); } catch (e) { segs = null; }
      if (Array.isArray(segs)) {
        if (!segs.length) throw timelineEmptyError('semanticSegments 0개', (meta.fileBytes != null ? '파일 ' + describeBytes(meta.fileBytes) + ' · ' : '') + (meta.enc ? '인코딩:' + meta.enc + ' · ' : '') + '파싱:정상');
        return { segments: segs, frequent: extractFrequent(profileObj), shape: 'semanticSegments ' + segs.length.toLocaleString('en-US') + '개', label: 'semanticSegments' };
      }
      // 블록을 못 읽으면 아래 전체 JSON.parse로 넘어간다
    }
    var pj = parseJsonLoose(text);
    if (!pj.ok) {
      var firstCh = text ? text.charCodeAt(0) : 0;
      var dgFail = (meta.fileBytes != null ? '파일 ' + describeBytes(meta.fileBytes) + ' · ' : '') + '루트:텍스트 · 첫문자:0x' + firstCh.toString(16).toUpperCase() + (meta.enc ? ' · 인코딩:' + meta.enc : '') + ' · 파싱:실패';
      throw new Error('JSON 파일이 아니에요 · ' + dgFail);
    }
    var full = pj.value;
    var diag = jsonDiag(full, meta, '정상');
    var resolved = resolveTimelineRoot(full);
    if (resolved && resolved.empty) throw timelineEmptyError(resolved.label, diag);
    if (!resolved || !Array.isArray(resolved.segments)) {
      var e1 = new Error('타임라인 기록을 찾지 못했어요 · ' + diag);
      e1.detailed = true; // 일반 안내 문구(파일 종류 확인) 대신 진단을 그대로 보여준다
      throw e1;
    }
    var s2 = resolved.segments;
    if (!s2.length) throw timelineEmptyError(resolved.label, diag);
    var prof2 = full && full.userLocationProfile ? full.userLocationProfile : profileObj;
    return { segments: s2, frequent: extractFrequent(prof2), shape: resolved.label + ' ' + s2.length.toLocaleString('en-US') + '개', label: resolved.label, jsonShape: describeJsonShape(full), diag: diag };
  }

  function buildDataset(parsed, onProgress) {
    return new Promise(function (resolve, reject) {
      var segs = parsed.segments || [];
      var total = segs.length;
      var rawActs = [], rawVisits = [], rawPaths = [];
      var i = 0, CHUNK = 500;
      function step() {
        var end = Math.min(total, i + CHUNK);
        for (; i < end; i++) {
          var s = segs[i];
          if (!s || typeof s !== 'object') continue;
          var st = segTimeMs(s, 'start'), en = segTimeMs(s, 'end');
          if (!isFinite(st)) continue;
          if (!isFinite(en) || en < st) en = st;
          if (s.activity) {
            var ac = s.activity;
            var tc = ac.topCandidate || {};
            // v24: 아이폰은 ac.start="geo:lat,lng", 안드로이드는 ac.start={latLng:"lat°, lng°"} — parseGeo가 둘 다 읽는다
            // v30: startLocation/endLocation(구형) · geo:/공백/파라미터 변형도 같은 파서로
            var a = parseGeo(ac.start != null ? ac.start : ac.startLocation), b = parseGeo(ac.end != null ? ac.end : ac.endLocation);
            if (!a && !b) continue;
            if (!a) a = b; if (!b) b = a;
            var rawType = (tc.type != null && tc.type !== '') ? tc.type : (ac.activityType != null ? ac.activityType : 'UNKNOWN');
            var rawDist = (typeof ac.distanceMeters === 'number') ? ac.distanceMeters : parseFloat(String(ac.distanceMeters == null ? '' : ac.distanceMeters).replace(/,/g, ''));
            rawActs.push({
              type: normType(rawType), mode: modeOf(rawType),
              t0: st, t1: en, dist: rawDist > 0 ? rawDist : 0,
              a: a, b: b
            });
          } else if (s.visit) {
            var vObj = s.visit || {};
            var vc = vObj.topCandidate || {};
            var vl = parseGeo(vc.placeLocation != null ? vc.placeLocation : (vc.location != null ? vc.location : (vObj.placeLocation != null ? vObj.placeLocation : vObj.location)));
            if (!vl) continue;
            var vName = typeof vc.name === 'string' ? vc.name.trim() : (typeof vc.placeName === 'string' ? vc.placeName.trim() : (typeof vObj.name === 'string' ? vObj.name.trim() : ''));
            rawVisits.push({
              t0: st, t1: en, lat: vl[0], lng: vl[1],
              sem: vc.semanticType || vObj.semanticType || 'UNKNOWN', name: vName,
              pid: vc.placeId || vc.placeID || vObj.placeId || vObj.placeID || ''
            });
          } else if (s.timelinePath && s.timelinePath.length) {
            var arr = s.timelinePath, pts = [];
            for (var j = 0; j < arr.length; j++) {
              var it = arr[j];
              var ll = parseGeo(it && (it.point != null ? it.point : it));
              if (!ll) continue;
              // 안드로이드 Timeline.json은 time(ISO·epoch), 아이폰 location-history.json은
              // durationMinutesOffsetFromStartTime(시작 + 분, 문자열/숫자)으로 점 시각을 줄 수 있다
              var tt = toMs(it && it.time);
              if (!isFinite(tt)) {
                var dm = it ? (it.durationMinutesOffsetFromStartTime != null ? it.durationMinutesOffsetFromStartTime : it.minutesOffsetFromStartTime) : null;
                if (dm != null) {
                  var offMin = parseFloat(String(dm).replace(/[^\d.+\-]/g, ''));
                  if (isFinite(offMin)) tt = st + offMin * 60000;
                }
              }
              if (!isFinite(tt)) continue;
              pts.push({ t: tt, lat: ll[0], lng: ll[1] });
            }
            if (pts.length) {
              pts.sort(function (p, q) { return p.t - q.t; });
              rawPaths.push({ t0: Math.min(st, pts[0].t), t1: Math.max(en, pts[pts.length - 1].t), pts: pts });
            }
          }
        }
        if (onProgress) onProgress(total ? i / total : 1, i, total);
        if (i < total) { setTimeout(step, 0); return; }
        try {
          resolve(finalize({ acts: rawActs, visits: rawVisits, paths: rawPaths }, parsed.frequent || [], parsed.shape || ''));
        } catch (e) { reject(e); }
      }
      step();
    });
  }

  function buildArc(a, b, t0, t1, n) {
    var rad = Math.PI / 180;
    function xyz(p) { var la = p[0] * rad, lo = p[1] * rad, c = Math.cos(la); return [c * Math.cos(lo), c * Math.sin(lo), Math.sin(la)]; }
    var A = xyz(a), B = xyz(b);
    var dot = Math.max(-1, Math.min(1, A[0] * B[0] + A[1] * B[1] + A[2] * B[2]));
    var om = Math.acos(dot), so = Math.sin(om) || 1e-9;
    var out = [];
    var prevLng = null;
    for (var i = 0; i <= n; i++) {
      var f = i / n, ka = Math.sin((1 - f) * om) / so, kb = Math.sin(f * om) / so;
      var x = ka * A[0] + kb * B[0], y = ka * A[1] + kb * B[1], z = ka * A[2] + kb * B[2];
      var lat = Math.atan2(z, Math.sqrt(x * x + y * y)) / rad, lng = Math.atan2(y, x) / rad;
      // 날짜변경선(±180°)을 넘는 장거리 비행도 경도가 연속으로 이어지게 이어붙인다
      if (prevLng !== null) {
        while (lng - prevLng > 180) lng -= 360;
        while (lng - prevLng < -180) lng += 360;
      }
      prevLng = lng;
      out.push([lat, lng, t0 + (t1 - t0) * f]);
    }
    return out;
  }

  // v12: 집(Home) 판별 — 명시적 semanticType(TYPE_HOME/HOME/INFERRED_HOME) 또는 라벨 '집'/'Home'
  var HOME_SEM = { TYPE_HOME: 1, HOME: 1, INFERRED_HOME: 1 };
  function isHomeLabel(s) {
    if (!s) return false;
    var t = String(s).replace(/\s+/g, ' ').trim().toLowerCase();
    return t === '집' || t === 'home' || t === '홈' || t === '집 (추정)' || t === '집·직장' || t === 'home (inferred)';
  }

  function finalize(raw, frequent, shape) {
    var i, k;
    // ----- 경로 점(시간순) -----
    var pathPts = [];
    for (i = 0; i < raw.paths.length; i++) {
      var rp = raw.paths[i].pts;
      for (k = 0; k < rp.length; k++) pathPts.push(rp[k]);
    }
    pathPts.sort(function (a, b) { return a.t - b.t; });
    var ptimes = new Float64Array(pathPts.length);
    for (i = 0; i < pathPts.length; i++) ptimes[i] = pathPts[i].t;

    // ----- 방문 클러스터 (100m 근접 묶기) -----
    var visR = raw.visits;
    visR.sort(function (a, b) { return a.t0 - b.t0; });
    var clusters = [];
    for (i = 0; i < visR.length; i++) {
      var v = visR[i];
      var best = null, bestD = 101;
      for (k = 0; k < clusters.length; k++) {
        var c = clusters[k];
        if (Math.abs(c.lat - v.lat) > 0.003 || Math.abs(c.lng - v.lng) > 0.004) continue;
        var dd = hav(c.lat, c.lng, v.lat, v.lng);
        if (dd <= 100 && dd < bestD) { best = c; bestD = dd; }
      }
      if (!best) {
        best = {
          id: clusters.length, lat: v.lat, lng: v.lng, sumLat: 0, sumLng: 0, count: 0, totalMs: 0,
          firstT: v.t0, lastT: v.t1, visits: [], sem: {}, names: {}, label: '', kind: 'place', rank: 0
        };
        clusters.push(best);
      }
      best.count++;
      best.sumLat += v.lat; best.sumLng += v.lng;
      best.lat = best.sumLat / best.count; best.lng = best.sumLng / best.count;
      best.totalMs += Math.max(0, Math.min(v.t1 - v.t0, 16 * HOUR));
      if (v.t0 < best.firstT) best.firstT = v.t0;
      if (v.t1 > best.lastT) best.lastT = v.t1;
      best.sem[v.sem] = (best.sem[v.sem] || 0) + 1;
      if (v.name) best.names[v.name] = (best.names[v.name] || 0) + 1;
      v.cluster = best;
      best.visits.push(v);
    }
    function pickTop(obj) {
      var bk = null, bv = -1;
      for (var key in obj) if (Object.prototype.hasOwnProperty.call(obj, key) && obj[key] > bv) { bv = obj[key]; bk = key; }
      return bk;
    }
    // 1) userLocationProfile의 HOME/WORK 라벨
    for (i = 0; i < frequent.length; i++) {
      var fp = frequent[i], target = null, bd = 121;
      for (k = 0; k < clusters.length; k++) {
        var c2 = clusters[k], d2 = hav(c2.lat, c2.lng, fp.lat, fp.lng);
        if (d2 <= 120 && d2 < bd) { target = c2; bd = d2; }
      }
      if (target) {
        if (fp.label === 'HOME') {
          if (target.kind === 'work') { target.label = '집·직장'; target.kind = 'homework'; } else { target.label = '집'; target.kind = 'home'; }
        } else if (fp.label === 'WORK') {
          if (target.kind === 'home') { target.label = '집·직장'; target.kind = 'homework'; } else { target.label = '직장'; target.kind = 'work'; }
        }
      }
    }
    clusters.sort(function (a, b) { return b.count - a.count || b.totalMs - a.totalMs; });
    var anon = 0;
    for (i = 0; i < clusters.length; i++) {
      var c3 = clusters[i];
      c3.rank = i + 1;
      if (!c3.label) {
        var nm = pickTop(c3.names);
        if (nm) { c3.label = nm; c3.kind = 'named'; }
        else {
          var semTop = pickTop(c3.sem);
          if (semTop === 'INFERRED_HOME') { c3.label = '집 (추정)'; c3.kind = 'home'; }
          else if (semTop === 'TYPE_HOME' || semTop === 'HOME') { c3.label = '집'; c3.kind = 'home'; }
          else if (semTop === 'INFERRED_WORK') { c3.label = '직장 (추정)'; c3.kind = 'work'; }
          else { anon++; c3.label = '장소 ' + anon; c3.kind = 'place'; }
        }
      }
      // v12: 집(Home) 클러스터 판별
      var homeSem = 0;
      for (var sk in c3.sem) if (Object.prototype.hasOwnProperty.call(c3.sem, sk) && HOME_SEM[sk]) homeSem += c3.sem[sk];
      c3.homeVisits = homeSem;
      c3.isHome = c3.kind === 'home' || c3.kind === 'homework' || isHomeLabel(c3.label) || (homeSem > 0 && homeSem * 2 >= c3.count);
      c3.visits.sort(function (a, b) { return a.t0 - b.t0; });
      c3.lat = Math.round(c3.lat * 1e6) / 1e6;
      c3.lng = Math.round(c3.lng * 1e6) / 1e6;
    }
    // v12: 집을 뺀 순위 (지도 라벨·Top 목록용)
    var nhRank = 0;
    for (i = 0; i < clusters.length; i++) clusters[i].rankNoHome = clusters[i].isHome ? 0 : ++nhRank;

    // ----- 이동(activity) + 실제 경로(timelinePath) 합치기 -----
    var acts = [];
    function pushAct(mode, type, t0, t1, dist, aPt, bPt, pts) {
      var minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
      for (var q = 0; q < pts.length; q++) {
        var la = pts[q][0], ln = pts[q][1];
        if (la < minLat) minLat = la; if (la > maxLat) maxLat = la;
        if (ln < minLng) minLng = ln; if (ln > maxLng) maxLng = ln;
      }
      acts.push({ i: acts.length, mode: mode, type: type, t0: t0, t1: t1, dist: dist, pts: pts, minLat: minLat, maxLat: maxLat, minLng: minLng, maxLng: maxLng });
    }
    for (i = 0; i < raw.acts.length; i++) {
      var a = raw.acts[i];
      var pts;
      if (a.mode === 'flight') {
        pts = buildArc(a.a, a.b, a.t0, a.t1, 28);
        if (!(a.dist > 0)) a.dist = hav(a.a[0], a.a[1], a.b[0], a.b[1]);
      } else if (a.t1 <= a.t0 || ptimes.length === 0) {
        pts = [[a.a[0], a.a[1], a.t0], [a.b[0], a.b[1], a.t1]];
        if (!(a.dist > 0)) a.dist = hav(a.a[0], a.a[1], a.b[0], a.b[1]);
      } else {
        var lo = upperBound(ptimes, a.t0);
        var hi = lowerBound(ptimes, a.t1);
        var cnt = hi - lo;
        pts = [[a.a[0], a.a[1], a.t0]];
        if (cnt > 0) {
          var stepK = cnt > 64 ? Math.ceil(cnt / 64) : 1;
          for (var q = lo; q < hi; q += stepK) pts.push([pathPts[q].lat, pathPts[q].lng, pathPts[q].t]);
        }
        pts.push([a.b[0], a.b[1], a.t1]);
        if (!(a.dist > 0)) a.dist = hav(a.a[0], a.a[1], a.b[0], a.b[1]);
      }
      pushAct(a.mode, a.type, a.t0, a.t1, a.dist / 1000, a.a, a.b, pts);
    }
    // activity가 전혀 없는 (경로만 있는) 내보내기라면 timelinePath를 '차량·대중교통' 경로로 살린다 (v27: 3종 통합)
    if (!acts.length && raw.paths.length) {
      for (i = 0; i < raw.paths.length; i++) {
        var P0 = raw.paths[i];
        if (!P0.pts.length) continue;
        var pts3 = [], dist3 = 0;
        for (k = 0; k < P0.pts.length; k++) {
          if (k > 0) dist3 += hav(P0.pts[k - 1].lat, P0.pts[k - 1].lng, P0.pts[k].lat, P0.pts[k].lng);
          pts3.push([P0.pts[k].lat, P0.pts[k].lng, P0.pts[k].t]);
        }
        pushAct('vehicle', 'PATH', P0.t0, P0.t1, dist3 / 1000, P0.pts[0], P0.pts[P0.pts.length - 1], pts3);
      }
    }
    acts.sort(function (a, b) { return a.t0 - b.t0; });

    // ----- 일자 · 월별 집계 -----
    var dayMap = {};
    function addDay(tMs) {
      var key = fmtDayKey(tMs);
      var dObj = dayMap[key];
      if (!dObj) dObj = dayMap[key] = { key: key, dateMs: midnightOf(tMs), km: 0, acts: 0, visits: 0, t0: Infinity, t1: -Infinity, clusterIds: {}, clusterCount: 0 };
      return dObj;
    }
    for (i = 0; i < acts.length; i++) {
      var A = acts[i], dA = addDay(A.t0);
      dA.km += A.dist; dA.acts++;
      if (A.t0 < dA.t0) dA.t0 = A.t0; if (A.t1 > dA.t1) dA.t1 = A.t1;
    }
    for (i = 0; i < visR.length; i++) {
      var V = visR[i], dV = addDay(V.t0);
      dV.visits++;
      if (V.t0 < dV.t0) dV.t0 = V.t0; if (V.t1 > dV.t1) dV.t1 = V.t1;
      if (!dV.clusterIds[V.cluster.id]) { dV.clusterIds[V.cluster.id] = 1; dV.clusterCount++; }
    }
    var days = Object.keys(dayMap).sort().map(function (key) { return dayMap[key]; });
    var monthMap = {};
    days.forEach(function (dd) {
      var mk = dd.key.slice(0, 7);
      var mm = monthMap[mk] || (monthMap[mk] = { key: mk, km: 0, acts: 0, visits: 0, dayCount: 0 });
      mm.km += dd.km; mm.acts += dd.acts; mm.visits += dd.visits; mm.dayCount++;
    });
    var months = Object.keys(monthMap).sort().map(function (key) { return monthMap[key]; });
    // v25: 연도별 집계 — 연도별 > 월별 > 일별 계층 선택의 최상위
    var yearMap = {};
    months.forEach(function (mm) {
      var yk = mm.key.slice(0, 4);
      var yy = yearMap[yk] || (yearMap[yk] = { key: yk, km: 0, acts: 0, visits: 0, dayCount: 0, months: [] });
      yy.km += mm.km; yy.acts += mm.acts; yy.visits += mm.visits; yy.dayCount += mm.dayCount; yy.months.push(mm.key);
    });
    var years = Object.keys(yearMap).sort().map(function (key) { return yearMap[key]; });

    var totalKm = 0, modeStats = {}, t0 = Infinity, t1 = -Infinity;
    for (i = 0; i < acts.length; i++) {
      var A2 = acts[i];
      totalKm += A2.dist;
      var ms = modeStats[A2.mode] || (modeStats[A2.mode] = { count: 0, km: 0 });
      ms.count++; ms.km += A2.dist;
      if (A2.t0 < t0) t0 = A2.t0; if (A2.t1 > t1) t1 = A2.t1;
    }
    for (i = 0; i < visR.length; i++) {
      if (visR[i].t0 < t0) t0 = visR[i].t0; if (visR[i].t1 > t1) t1 = visR[i].t1;
    }
    if (!isFinite(t0) || t1 <= t0) throw new Error('읽을 수 있는 위치 기록이 없어요' + (shape ? ' · ' + shape : ''));

    return {
      activities: acts, visits: visR, clusters: clusters, topClusters: clusters.slice(0, 10),
      homeClusterCount: clusters.filter(function (c4) { return c4.isHome; }).length,
      days: days, dayMap: dayMap, months: months, monthMap: monthMap,
      years: years, yearMap: yearMap,
      totalKm: totalKm, modeStats: modeStats, t0: t0, t1: t1, clusterCount: clusters.length
    };
  }

  // =====================================================================
  // Map setup
  // =====================================================================
  // 무료·API 키 없음 타일. (CARTO Dark Matter는 2025년부터 API 키가 없으면 'API KEY REQUIRED' 워터마크 타일을 돌려줘서 사용할 수 없다)
  var ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
  var TILE_DEFS = {
    dark: {
      base: ESRI + 'Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
      baseOpts: { maxNativeZoom: 16 },
      extra: [{ url: ESRI + 'Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}', opts: { maxNativeZoom: 16, zIndex: 3 } }],
      attribution: 'Tiles &copy; <a href="https://www.esri.com/" target="_blank" rel="noopener">Esri</a> — Esri, HERE, Garmin, &copy; OpenStreetMap contributors'
    },
    osm: {
      base: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      baseOpts: { subdomains: 'abc', maxNativeZoom: 19 },
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
    },
    street: {
      base: ESRI + 'World_Street_Map/MapServer/tile/{z}/{y}/{x}',
      baseOpts: { maxNativeZoom: 18 },
      attribution: 'Tiles &copy; <a href="https://www.esri.com/" target="_blank" rel="noopener">Esri</a> — Esri, HERE, Garmin, &copy; OpenStreetMap contributors'
    }
  };

  function syncTileButtons() {
    var bs = document.querySelectorAll('.map-style button');
    for (var i = 0; i < bs.length; i++) {
      var t = bs[i].getAttribute('data-tile');
      var on = (t === 'dark' && tileStyle === 'dark') || (t === 'osm' && (tileStyle === 'osm' || tileStyle === 'street'));
      bs[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  // ---- 깜박임 방지 타일 레이어 ----
  // Leaflet 기본 GridLayer는 줌 레벨이 바뀔 때마다 (1) 아직 로딩 중인 다른 레벨 타일을 취소·삭제하고
  // (2) 이전 레벨 타일을 새 타일이 다 오기 전에 정리(prune)해 버려서, 빠르게 확대·축소하면 지도가
  // 까맣게 비는 순간이 생긴다. 새 레벨 타일이 화면에 다 차기 전까지는 이전 레벨 타일을 스케일만 맞춰
  // 그대로 밑에 깔아 두고, 다 채워지면 그때 정리한다 → 확대·축소 중 빈 화면 0프레임.
  var KeepTileLayer = L.TileLayer.extend({
    // Leaflet Map._resetView는 setView(animate:false)마다 'viewprereset'을 쏘고, GridLayer는 그걸 받아
    // _invalidateAll()로 모든 타일·레벨을 지워 버린다. 우리 카메라는 매 프레임 setView를 부르므로
    // 그대로 두면 매 프레임 타일이 전부 새로 만들어져(까맣게 백지 → 다시 요청) 반짝인다.
    // viewreset 뒤의 _setView가 필요한 타일만 증분으로 채우므로 전체 무효화는 하지 않는다.
    _invalidateAll: function () { /* 전체 타일 무효화 금지 (프레임마다 새로 만들지 않는다) */ },
    _abortLoading: function () { /* 로딩 중인 이전 레벨 타일도 버리지 않는다 */ },
    // 타일 레벨 전환 스로틀: 빠른 확대·축소 중에 매 프레임 타일 레벨을 갈아타면 요청 폭주 → 도착 전에
    // 이전 요청이 취소돼 빈 화면이 생긴다. 레벨은 잠시 유지(스케일만 맞춰 표시)하고, 1~2단계 넘거나
    // 줌이 멈추면 그때 새 레벨로 넘어간다.
    _setView: function (center, zoom, noPrune, noUpdate) {
      var now = +new Date();
      if (this._lastZoom === undefined) this._lastZoom = zoom;
      if (Math.abs(zoom - this._lastZoom) > 0.015) { this._lastZoomMove = now; this._lastZoom = zoom; }
      var target = Math.round(zoom);
      var clamped = (this.options.maxZoom !== undefined && target > this.options.maxZoom) || (this.options.minZoom !== undefined && target < this.options.minZoom) ? undefined : this._clampZoom(target);
      if (this._tileZoom !== undefined && clamped !== undefined && clamped !== this._tileZoom && !noUpdate) {
        var hold = this.options.levelHoldMs || 0;
        var sinceSwitch = now - (this._lastLevelSwitch || 0);
        var jump = Math.abs(clamped - this._tileZoom);
        if (hold && sinceSwitch < hold && jump <= 2) {
          this._setZoomTransforms(center, zoom);
          this._scheduleLevelCheck(hold - sinceSwitch + 30);
          return;
        }
        this._lastLevelSwitch = now;
      } else if (this._tileZoom === undefined) {
        this._lastLevelSwitch = now;
      }
      L.TileLayer.prototype._setView.call(this, center, zoom, noPrune, noUpdate);
    },
    _scheduleLevelCheck: function (ms) {
      var self = this;
      if (this._levelTimer) return;
      this._levelTimer = setTimeout(function () {
        self._levelTimer = 0;
        if (self._map) { try { self._resetView(); } catch (e) {} }
      }, Math.max(30, ms));
    },
    // 기본 _updateOpacity는 '현재(current)' 타일만 페이드 인 한다. 줌 전환 중 밑에 유지하는
    // 이전 레벨 타일은 로드되는 즉시 불투명하게 보여 줘야 새 타일이 도착하기 전까지 화면이 빈다.
    _updateOpacity: function () {
      var tile, now = +new Date(), fading = false, opaque = false;
      for (tile in this._tiles) {
        var s = this._tiles[tile];
        if (!s.loaded) continue;
        if (s.current) {
          var o = Math.min(1, (now - s.loaded) / 200);
          s.el.style.opacity = o;
          if (o < 1) fading = true;
          else if (s.active) opaque = true;
          else s.active = true;
        } else {
          s.el.style.opacity = 1;
        }
      }
      if (opaque && !this._noPrune) this._pruneTiles();
      if (fading) { if (!this._boundOpacity) this._boundOpacity = this._updateOpacity.bind(this); this._fadeFrame = requestAnimationFrame(this._boundOpacity); }
    },
    _pruneTiles: function () {
      if (!this._map) return;
      var z = this._map.getZoom();
      if (z > this.options.maxZoom || z < this.options.minZoom) { this._removeAllTiles(); return; }
      var tz = this._tileZoom;
      if (tz === undefined) return;
      var k, t, pending = 0;
      for (k in this._tiles) { t = this._tiles[k]; if (t.current && t.coords.z === tz && !t.loaded) pending++; }
      for (k in this._tiles) this._tiles[k].retain = this._tiles[k].current;
      if (pending > 0) {
        // 새 레벨 타일이 아직 다 안 왔을 때: 근처 레벨(±6)의 로드된 타일을 스케일만 맞춰 밑에 깔아 둔다
        // (v9: 빠른 줌아웃이 레벨을 8→3처럼 여러 단계 건너뛰어도 빈 화면이 생기지 않게 유지 범위를 ±3→±6로 넓힘)
        for (k in this._tiles) {
          t = this._tiles[k];
          if (!t.retain && t.loaded && Math.abs(t.coords.z - tz) <= 6) t.retain = true;
        }
      }
      // v28: 유지 타일 상한 — 줌·팬을 오래 반복해도 타일 DOM·메모리가 무한정 쌓이지 않게 한다
      //  (현재 레벨 타일은 항상 유지, 상한을 넘는 오래된 비활성 타일부터 제거)
      var maxKeep = this.options.maxKeptTiles || 180;
      var curN = 0, keepN = 0, excess;
      for (k in this._tiles) { t = this._tiles[k]; if (t.current) curN++; else if (t.retain) keepN++; }
      excess = curN + keepN - maxKeep;
      if (excess > 0) {
        for (k in this._tiles) {
          if (excess <= 0) break;
          t = this._tiles[k];
          if (t.retain && !t.current) { t.retain = false; excess--; }
        }
      }
      for (k in this._tiles) if (!this._tiles[k].retain) this._removeTile(k);
    }
  });

  // 항상 깔려 있는 저줌 베이스(줌 4 타일을 확대해 표시) — 어떤 확대·축소 순간에도 바탕이 비지 않는다.
  // 전 세계가 줌 4 기준 16×16장뿐이라 한 번 받아 두면 타일 요청이 거의 없다. (줌 2로 더 낮추면 확대 배율이
  // 커져 모바일·소프트웨어 래스터에서 프레임이 떨어져서 줌 4가 적정선)
  var UNDERLAY_URL = ESRI + 'Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}';
  var tileBusy = false, tileExtra = [], underLayer = null;
  var TILE_COMMON = { keepBuffer: 6, updateWhenZooming: true, updateWhenIdle: true, updateInterval: 250, levelHoldMs: 200 };
  function ensureUnderlay() {
    if (underLayer || !map) return;
    underLayer = new KeepTileLayer(UNDERLAY_URL, {
      crossOrigin: 'anonymous', minZoom: 0, maxZoom: 19, maxNativeZoom: 4, zIndex: 1, className: 'tl-underlay',
      keepBuffer: 4, updateWhenZooming: true, updateWhenIdle: true, updateInterval: 250, levelHoldMs: 0
    });
    underLayer.on('tileerror', function () {});
    underLayer.addTo(map);
  }

  function clearTiles() {
    if (tileLayer) { try { map.removeLayer(tileLayer); } catch (e) {} tileLayer = null; }
    for (var i = 0; i < tileExtra.length; i++) { try { map.removeLayer(tileExtra[i]); } catch (e) {} }
    tileExtra = [];
  }

  function onTileError(kind) {
    tileErr++;
    if (tileBusy || tileErr < 3 || tileOk > 0) return;
    if (kind === 'dark') {
      tileBusy = true;
      setTileStyle('osm');
      tileBusy = false;
      showNotice('다크 지도 타일을 불러오지 못해 OpenStreetMap 기본 지도로 전환했어요.');
    } else if (kind === 'osm') {
      tileBusy = true;
      setTileStyle('street');
      tileBusy = false;
      showNotice('OpenStreetMap 타일을 불러오지 못해 Esri 기본 지도로 전환했어요.');
    }
  }

  function setTileStyle(kind) {
    if (!map) return;
    if (!TILE_DEFS[kind]) kind = 'osm';
    ensureUnderlay();
    clearTiles();
    var def = TILE_DEFS[kind];
    tileStyle = kind;
    tileErr = 0; tileOk = 0;
    var opts = { crossOrigin: 'anonymous', minZoom: 0, maxZoom: 19, zIndex: 2, attribution: def.attribution };
    for (var tk in TILE_COMMON) opts[tk] = TILE_COMMON[tk];
    if (def.baseOpts) for (var k in def.baseOpts) opts[k] = def.baseOpts[k];
    tileLayer = new KeepTileLayer(def.base, opts);
    tileLayer.on('tileload', function () { tileOk++; });
    tileLayer.on('tileerror', function () { onTileError(kind); });
    tileLayer.addTo(map);
    if (def.extra) {
      def.extra.forEach(function (ex) {
        var eo = { crossOrigin: 'anonymous', minZoom: 0, maxZoom: 19 };
        for (var tk2 in TILE_COMMON) eo[tk2] = TILE_COMMON[tk2];
        eo.keepBuffer = 4;
        if (ex.opts) for (var q in ex.opts) eo[q] = ex.opts[q];
        var l = new KeepTileLayer(ex.url, eo);
        l.on('tileerror', function () {});
        l.addTo(map);
        tileExtra.push(l);
      });
    }
    syncTileButtons();
    scheduleDraw();
  }

  function initMap() {
    map = L.map('map', {
      zoomControl: false, attributionControl: true, minZoom: 0, maxZoom: 19,
      worldCopyJump: true, preferCanvas: true, zoomSnap: 0, wheelPxPerZoomLevel: 110
    });
    map.setView([36.4, 129.0], 6);
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    L.control.scale({ position: 'bottomleft', imperial: false, maxWidth: 130 }).addTo(map);

    map.createPane('tlOverlay');
    var pane = map.getPane('tlOverlay');
    pane.style.zIndex = 450;
    pane.style.pointerEvents = 'none';
    canvas = document.createElement('canvas');
    canvas.className = 'tl-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    pane.appendChild(canvas);

    map.on('move zoom viewreset resize moveend', scheduleDraw);
    map.on('zoomend', function () { scheduleDraw(); });
    map.on('dragstart', function () {
      // v17: 자동 추적 버튼 제거 — 재생 중에는 항상 자동 추적(고정). 일시정지 중에는 자유롭게 드래그 가능.
      if (state.outro) stopPlayback(); // v17: 아웃트로 중 지도 드래그 → 즉시 취소하고 사용자 조작 우선
    });
    // v17: 휠·핀치 줌 — 아웃트로 중이면 즉시 취소하고 사용자 조작 우선 (일시정지 중 자유 확대·축소 가능)
    map.on('zoomstart', function () {
      if (camDriving) return;
      if (state.outro) stopPlayback();
    });

    setTileStyle('dark');

    if (window.ResizeObserver) {
      var t = 0;
      new ResizeObserver(function () {
        clearTimeout(t);
        t = setTimeout(function () { if (map) { map.invalidateSize(); scheduleDraw(); } }, 80);
      }).observe($('mapWrap'));
    } else {
      window.addEventListener('resize', function () { if (map) { map.invalidateSize(); scheduleDraw(); } });
    }
  }

  // =====================================================================
  // Canvas drawing
  // =====================================================================
  function scheduleDraw() {
    if (state.playing) return;
    if (drawRaf) return;
    drawRaf = requestAnimationFrame(function () { drawRaf = 0; drawCanvas(); });
  }

  function lastWithT0LE(arr, T) {
    var lo = 0, hi = arr.length - 1, idx = -1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (arr[mid].t0 <= T) { idx = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return idx;
  }

  function pointAtTime(pts, T) {
    var n = pts.length;
    if (T <= pts[0][2]) return [pts[0][0], pts[0][1]];
    if (T >= pts[n - 1][2]) return [pts[n - 1][0], pts[n - 1][1]];
    var lo = 0, hi = n - 1;
    while (lo + 1 < hi) {
      var mid = (lo + hi) >> 1;
      if (pts[mid][2] <= T) lo = mid; else hi = mid;
    }
    var p0 = pts[lo], p1 = pts[hi], dt = p1[2] - p0[2];
    var f = dt > 0 ? (T - p0[2]) / dt : 0;
    return [p0[0] + (p1[0] - p0[0]) * f, p0[1] + (p1[1] - p0[1]) * f];
  }

  function computeCursor(T, dom) {
    var d = state.data, acts = d.activities, visits = d.visits;
    var idx = lastWithT0LE(acts, T);
    for (var k = idx; k >= Math.max(0, idx - 3); k--) {
      var a = acts[k];
      if (a && T >= a.t0 && T <= a.t1 && a.t1 > dom.t0 && a.t0 < dom.t1) {
        var p = pointAtTime(a.pts, T);
        return { kind: 'act', act: a, mode: a.mode, lat: p[0], lng: p[1], cluster: null };
      }
    }
    var vi = lastWithT0LE(visits, T);
    var v = vi >= 0 ? visits[vi] : null;
    if (v && T >= v.t0 && T <= v.t1 && v.t1 > dom.t0 && v.t0 < dom.t1) {
      return { kind: 'visit', act: null, mode: null, lat: v.cluster.lat, lng: v.cluster.lng, cluster: v.cluster };
    }
    // 움직임·방문 사이의 빈 시간: 직전 기록 위에 머문 것으로 표시
    var bestEnd = -Infinity, res = null;
    if (vi >= 0) {
      for (var q = vi; q >= Math.max(0, vi - 2); q--) {
        var vv = visits[q];
        if (vv.t1 <= T && vv.t1 > bestEnd) { bestEnd = vv.t1; res = { kind: 'idle', act: null, mode: null, lat: vv.cluster.lat, lng: vv.cluster.lng, cluster: vv.cluster }; }
      }
    }
    if (idx >= 0) {
      var aa = acts[idx];
      if (aa.t1 <= T && aa.t1 > bestEnd) {
        var e = aa.pts[aa.pts.length - 1];
        bestEnd = aa.t1;
        res = { kind: 'idle', act: null, mode: null, lat: e[0], lng: e[1], cluster: null };
      }
    }
    if (res && bestEnd >= dom.t0) return res;
    return null;
  }

  // v28: 고속 투영 — 매 프레임 Leaflet latLngToContainerPoint(삼각함수 + L.Point 할당)를 부르지 않고
  //   활동 좌표의 Web Mercator 정규 좌표([0,1]²)를 한 번만 계산해 캐시(Float64Array)한 뒤, 프레임마다 곱·뺄셈만 한다.
  //   컨테이너 픽셀 = merc * (256·2^zoom) + 경도 사본 이동(px) - (pixelOrigin - panePos)
  var dS = 256, dOx = 0, dOy = 0, dShiftPx = 0;
  function ensureMercPts(a) {
    if (a._mx) return;
    var pts = a.pts, n = pts.length, mx = new Float64Array(n), my = new Float64Array(n);
    for (var i = 0; i < n; i++) { mx[i] = (pts[i][1] + 180) / 360; my[i] = mercY(pts[i][0]); }
    a._mx = mx; a._my = my;
  }
  function traceFull(p2, a) {
    ensureMercPts(a);
    var mx = a._mx, my = a._my, n = mx.length, S = dS, ox = dOx + dShiftPx, oy = dOy;
    p2.moveTo(mx[0] * S - ox, my[0] * S - oy);
    for (var i = 1; i < n; i++) p2.lineTo(mx[i] * S - ox, my[i] * S - oy);
  }
  function tracePartial(p2, a, tA, tB) {
    ensureMercPts(a);
    var pts = a.pts, mx = a._mx, my = a._my, n = pts.length, S = dS, ox = dOx + dShiftPx, oy = dOy;
    var sp = pointAtTime(pts, tA), ep = pointAtTime(pts, tB);
    p2.moveTo(mercX(sp[1]) * S - ox, mercY(sp[0]) * S - oy);
    for (var i = 0; i < n; i++) {
      var t = pts[i][2];
      if (t <= tA) continue;
      if (t >= tB) break;
      p2.lineTo(mx[i] * S - ox, my[i] * S - oy);
    }
    p2.lineTo(mercX(ep[1]) * S - ox, mercY(ep[0]) * S - oy);
  }
  // 단일 점 투영(재사용 객체 _pt — 호출 사이에 값을 복사해 쓴다)
  var _pt = { x: 0, y: 0 };
  function setC(lat, lng) { _pt.x = mercX(lng) * dS - dOx - dShiftPx; _pt.y = mercY(lat) * dS - dOy; return _pt; }
  // v28: 프레임 상태(뷰 경계·경도 사본)를 모듈 변수로 — drawCanvas 안에서 클로저를 매 프레임 만들지 않는다
  var fC = 0, fWe = 0, fEa = 0, fWrap = false;
  function shiftFor(midLng) { return Math.round((fC - midLng) / 360) * 360; }
  function lngVisible(minL, maxL) {
    if (fWrap) return true;
    for (var kk = -1; kk <= 1; kk++) { if (maxL + kk * 360 >= fWe && minL + kk * 360 <= fEa) return true; }
    return false;
  }
  // v28: 라벨 폭 캐시(같은 문자열이면 measureText 생략) · 라벨 큐/사각형 풀(매 프레임 배열 할당 제거)
  var labelWCache = {};
  var labelQ = [], labelPool = [], labelQN = 0;
  var labelRects = new Float64Array(128), labelRectN = 0;
  var pathBuf = [null, null, null];
  function labelWidth(ctx, text, strong) {
    var k = (strong ? 'b|' : 'n|') + text;
    var w = labelWCache[k];
    if (w === undefined) { ctx.font = (strong ? '700 ' : '600 ') + '12px ' + FONT; w = labelWCache[k] = ctx.measureText(text).width; }
    return w;
  }
  function cmpLabel(a, b) { return (b.c === state.highlight ? 1e9 : 0) - (a.c === state.highlight ? 1e9 : 0) || a.c.rank - b.c.rank; }

  function drawLabel(ctx, text, x, y, strong) {
    ctx.font = (strong ? '700 ' : '600 ') + '12px ' + FONT;
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = 'rgba(6,10,16,.92)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = strong ? '#FFE7A8' : '#F4F7FB';
    ctx.fillText(text, x, y);
  }

  // =====================================================================
  // v21: 지도 상단 실시간 현재 위치 지명 — 100% 브라우저 내부 오프라인 판별
  //  · 외부 역지오코딩 API 호출 없음(개인 GPS 좌표 외부 전송 0건). 내장 지명 테이블과의 거리 계산만 한다.
  //  · 한국 시/구·자치구 반경 ~12km, 해외 도시 반경 ~60km, 그 밖은 가장 가까운 지명 ~200km까지 폴백.
  // =====================================================================
  var PLACE_RADIUS_KR = 12, PLACE_RADIUS_WORLD = 60, PLACE_RADIUS_FALLBACK = 200;
  var PLACES_KR = [
    // 서울 25개 자치구
    ['서울 종로구', 37.5735, 126.9790], ['서울 중구', 37.5636, 126.9976], ['서울 용산구', 37.5300, 126.9700],
    ['서울 성동구', 37.5550, 127.0400], ['서울 광진구', 37.5384, 127.0822], ['서울 동대문구', 37.5744, 127.0396],
    ['서울 중랑구', 37.6063, 127.0927], ['서울 성북구', 37.5894, 127.0167], ['서울 강북구', 37.6396, 127.0257],
    ['서울 도봉구', 37.6688, 127.0471], ['서울 노원구', 37.6542, 127.0568], ['서울 은평구', 37.6176, 126.9227],
    ['서울 서대문구', 37.5791, 126.9368], ['서울 마포구', 37.5552, 126.9150], ['서울 양천구', 37.5170, 126.8664],
    ['서울 강서구', 37.5509, 126.8495], ['서울 구로구', 37.4955, 126.8877], ['서울 금천구', 37.4569, 126.8956],
    ['서울 영등포구', 37.5264, 126.8963], ['서울 동작구', 37.5124, 126.9393], ['서울 관악구', 37.4784, 126.9516],
    ['서울 서초구', 37.4837, 127.0324], ['서울 강남구', 37.5172, 127.0473], ['서울 송파구', 37.5145, 127.1059],
    ['서울 강동구', 37.5497, 127.1467],
    // 인천
    ['인천공항', 37.4602, 126.4407], ['인천 중구', 37.4738, 126.6217], ['인천 동구', 37.4741, 126.6432],
    ['인천 미추홀구', 37.4636, 126.6505], ['인천 연수구', 37.4195, 126.6565], ['인천 남동구', 37.4475, 126.7316],
    ['인천 부평구', 37.5070, 126.7218], ['인천 계양구', 37.5372, 126.7377], ['인천 서구', 37.5454, 126.6760],
    // 경기 주요 시
    ['수원', 37.2636, 127.0286], ['성남', 37.4200, 127.1265], ['성남 분당', 37.3595, 127.1052],
    ['용인', 37.2411, 127.1776], ['용인 수지', 37.3226, 127.0984], ['고양', 37.6584, 126.8320],
    ['안양', 37.3943, 126.9568], ['부천', 37.5035, 126.7660], ['광명', 37.4786, 126.8644],
    ['과천', 37.4292, 126.9876], ['안산', 37.3219, 126.8309], ['시흥', 37.3805, 126.8028],
    ['화성', 37.1995, 126.8313], ['화성 동탄', 37.2005, 127.0725], ['평택', 36.9940, 127.1129],
    ['남양주', 37.6360, 127.2165], ['의정부', 37.7381, 127.0338], ['하남', 37.5393, 127.2148],
    ['구리', 37.5943, 127.1296], ['군포', 37.3614, 126.9352], ['의왕', 37.3448, 126.9684],
    ['오산', 37.1498, 127.0773], ['이천', 37.2720, 127.4350], ['양주', 37.7853, 127.0456],
    ['파주', 37.7600, 126.7800], ['김포', 37.6153, 126.7156], ['포천', 37.8949, 127.2007],
    ['여주', 37.2983, 127.6378], ['동두천', 37.9036, 127.0605], ['안성', 37.0080, 127.2797],
    ['양평', 37.4917, 127.4877], ['가평', 37.8315, 127.5095], ['경기 광주', 37.4294, 127.2550],
    // 전국 주요 도시
    ['부산', 35.1796, 129.0756], ['대구', 35.8714, 128.6014], ['대전', 36.3504, 127.3845],
    ['광주', 35.1595, 126.8526], ['울산', 35.5384, 129.3114], ['세종', 36.4800, 127.2890],
    ['제주', 33.4996, 126.5312], ['서귀포', 33.2541, 126.5601], ['춘천', 37.8813, 127.7300],
    ['원주', 37.3422, 127.9202], ['강릉', 37.7519, 128.8761], ['속초', 38.2070, 128.5918],
    ['양양', 38.0754, 128.6189], ['동해', 37.5247, 129.1143], ['삼척', 37.4495, 129.1649],
    ['태백', 37.1640, 128.9857], ['청주', 36.6424, 127.4890], ['충주', 36.9910, 127.9259],
    ['천안', 36.8151, 127.1139], ['아산', 36.7898, 127.0019], ['공주', 36.4465, 127.1189],
    ['논산', 36.1872, 127.0987], ['서산', 36.7849, 126.4505], ['전주', 35.8242, 127.1480],
    ['군산', 35.9676, 126.7369], ['익산', 35.9483, 126.9577], ['목포', 34.8118, 126.3922],
    ['여수', 34.7604, 127.6622], ['순천', 34.9506, 127.4872], ['나주', 35.0160, 126.7108],
    ['광양', 34.9407, 127.6955], ['포항', 36.0190, 129.3435], ['경주', 35.8562, 129.2247],
    ['구미', 36.1195, 128.3446], ['안동', 36.5684, 128.7294], ['김천', 36.1398, 128.1136],
    ['영주', 36.8057, 128.6240], ['창원', 35.2280, 128.6811], ['진주', 35.1800, 128.1076],
    ['김해', 35.2342, 128.8894], ['양산', 35.3350, 129.0370], ['거제', 34.8806, 128.6211],
    ['통영', 34.8544, 128.4330], ['사천', 35.0038, 128.0643], ['밀양', 35.5037, 128.7465]
  ];
  var PLACES_WORLD = [
    // 일본·동남아·중화권
    ['도쿄', 35.6762, 139.6503], ['도쿄', 35.7720, 140.3929], ['요코하마', 35.4437, 139.6380], ['오사카', 34.6937, 135.5023],
    ['교토', 35.0116, 135.7681], ['고베', 34.6901, 135.1955], ['나고야', 35.1815, 136.9066], ['후쿠오카', 33.5904, 130.4017],
    ['삿포로', 43.0618, 141.3545], ['오키나와', 26.2124, 127.6809], ['히로시마', 34.3853, 132.4553],
    ['방콕', 13.7563, 100.5018], ['치앙마이', 18.7883, 98.9853], ['푸켓', 7.8804, 98.3923], ['파타야', 12.9236, 100.8825],
    ['싱가포르', 1.3521, 103.8198], ['쿠알라룸푸르', 3.1390, 101.6869], ['홍콩', 22.3193, 114.1694], ['마카오', 22.1987, 113.5439],
    ['타이베이', 25.0330, 121.5654], ['상하이', 31.2304, 121.4737], ['베이징', 39.9042, 116.4074], ['다낭', 16.0544, 108.2022],
    ['호찌민', 10.8231, 106.6297], ['하노이', 21.0285, 105.8542], ['발리', -8.4095, 115.1889], ['마닐라', 14.5995, 120.9842],
    ['세부', 10.3157, 123.8854], ['뭄바이', 19.0760, 72.8777], ['뉴델리', 28.6139, 77.2090],
    // 중동·아프리카
    ['두바이', 25.2048, 55.2708], ['아부다비', 24.4539, 54.3773], ['도하', 25.2854, 51.5310], ['리야드', 24.7136, 46.6753],
    ['텔아비브', 32.0853, 34.7818], ['이스탄불', 41.0082, 28.9784], ['카이로', 30.0444, 31.2357],
    // 유럽
    ['파리', 48.8566, 2.3522], ['런던', 51.5074, -0.1278], ['맨체스터', 53.4808, -2.2426], ['에든버러', 55.9533, -3.1883],
    ['로마', 41.9028, 12.4964], ['밀라노', 45.4642, 9.1900], ['베네치아', 45.4408, 12.3155], ['피렌체', 43.7696, 11.2558],
    ['나폴리', 40.8518, 14.2681], ['바르셀로나', 41.3874, 2.1686], ['마드리드', 40.4168, -3.7038], ['리스본', 38.7223, -9.1393],
    ['베를린', 52.5200, 13.4050], ['뮌헨', 48.1351, 11.5820], ['프랑크푸르트', 50.1109, 8.6821], ['암스테르담', 52.3676, 4.9041],
    ['브뤼셀', 50.8503, 4.3517], ['취리히', 47.3769, 8.5417], ['빈', 48.2082, 16.3738], ['프라하', 50.0755, 14.4378],
    ['부다페스트', 47.4979, 19.0402], ['바르샤바', 52.2297, 21.0122], ['스톡홀름', 59.3293, 18.0686], ['오슬로', 59.9139, 10.7522],
    ['코펜하겐', 55.6761, 12.5683], ['헬싱키', 60.1699, 24.9384], ['아테네', 37.9838, 23.7275], ['모스크바', 55.7558, 37.6173],
    // 북미·남미
    ['뉴욕', 40.7128, -74.0060], ['보스턴', 42.3601, -71.0589], ['워싱턴', 38.9072, -77.0369], ['시카고', 41.8781, -87.6298],
    ['마이애미', 25.7617, -80.1918], ['라스베이거스', 36.1699, -115.1398], ['로스앤젤레스', 34.0522, -118.2437], ['샌프란시스코', 37.7749, -122.4194],
    ['시애틀', 47.6062, -122.3321], ['호놀룰루', 21.3069, -157.8583], ['토론토', 43.6532, -79.3832], ['밴쿠버', 49.2827, -123.1207],
    ['멕시코시티', 19.4326, -99.1332], ['상파울루', -23.5505, -46.6333], ['부에노스아이레스', -34.6037, -58.3816], ['리마', -12.0464, -77.0428],
    ['산티아고', -33.4489, -70.6693],
    // 오세아니아·태평양
    ['시드니', -33.8688, 151.2093], ['멜버른', -37.8136, 144.9631], ['브리즈번', -27.4698, 153.0251], ['퍼스', -31.9505, 115.8605],
    ['오클랜드', -36.8485, 174.7633], ['괌', 13.4443, 144.7937], ['사이판', 15.1778, 145.7509]
  ];
  function placeDistKm(la1, lo1, la2, lo2) {
    var r = Math.PI / 180, dLa = (la2 - la1) * r, dLo = (lo2 - lo1) * r;
    var s = Math.sin(dLa / 2), t = Math.sin(dLo / 2);
    var a = s * s + Math.cos(la1 * r) * Math.cos(la2 * r) * t * t;
    return 12742 * Math.asin(Math.min(1, Math.sqrt(a)));
  }
  function nearestPlaceIn(list, lat, lng) {
    var best = null, bd = Infinity;
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      var d = placeDistKm(lat, lng, p[1], p[2]);
      if (d < bd) { bd = d; best = p; }
    }
    return best ? { name: best[0], dist: bd } : null;
  }
  // 좌표 → 내장 지명(한국 12km → 해외 60km → 그 밖은 가장 가까운 지명 200km 폴백). 없으면 null
  function placeNameAt(lat, lng) {
    if (lat == null || lng == null || !isFinite(lat) || !isFinite(lng)) return null;
    var kr = nearestPlaceIn(PLACES_KR, lat, lng);
    var wd = nearestPlaceIn(PLACES_WORLD, lat, lng);
    if (kr && kr.dist <= PLACE_RADIUS_KR) return kr.name;
    if (wd && wd.dist <= PLACE_RADIUS_WORLD) return wd.name;
    var pick = (kr && wd) ? (kr.dist <= wd.dist ? kr : wd) : (kr || wd);
    if (pick && pick.dist <= PLACE_RADIUS_FALLBACK) return pick.name;
    return null;
  }
  // 클러스터의 명시적 이름(집 제외 ON이면 집 이름은 숨김 · 익명 '장소 N'은 제외)
  function clusterSubName(c) {
    if (!c || !c.label) return '';
    if (c.kind === 'place') return '';
    if (isHomeCluster(c) && state.homeExcluded) return '';
    return c.label;
  }
  // 현재 위치 지명 결정: ① 나라 이동(비행·≥500km)은 '출발지 → 도착지' ② 그 외 가까운 내장 지명(+명시적 장소명 보조)
  function resolveLocationLabel(lat, lng, move, cluster) {
    if (move && move.long && move.a && move.a.pts && move.a.pts.length >= 2) {
      var pts = move.a.pts, p0 = pts[0], p1 = pts[pts.length - 1];
      var o = placeNameAt(p0[0], p0[1]), dt = placeNameAt(p1[0], p1[1]);
      if (o && dt) return o + ' → ' + dt;
      if (o) return o + ' →';
      if (dt) return '→ ' + dt;
    }
    var base = placeNameAt(lat, lng);
    var sub = clusterSubName(cluster);
    if (sub && sub !== base) return base ? base + ' · ' + sub : sub;
    return base || sub || '';
  }
  var locLastLat = null, locLastLng = null, locLastMode = '', locLastTextCached = null;
  function updateLocationHud(cur) {
    if (!hudLoc || !hudLocText) return;
    var txt = '', modeKey;
    if (state.outro) {
      var dc = state.playDays ? state.playDays.length : 0;
      txt = dc ? '전체 동선 · ' + dc + '일' : '전체 동선';
      modeKey = 'outro';
    } else if (cur && cur.lat != null) {
      var mv = null;
      if (cur.kind === 'act' && cur.act && state.moves && state.moves.length) {
        var ps = playState();
        if (ps && ps.move && ps.move.a === cur.act && ps.move.long) mv = ps.move; // 나라 이동만 출발→도착
      }
      txt = resolveLocationLabel(cur.lat, cur.lng, mv, cur.kind === 'act' ? null : cur.cluster);
      modeKey = cur.kind + '|' + (cur.act ? 'a' + (cur.act.t0 || 0) : (cur.cluster ? 'c' + cur.cluster.label : ''));
    } else {
      modeKey = 'none';
    }
    // v21 성능: 직전 계산 좌표와 0.002°(~200m) 미만이고 같은 상태면 계산·DOM 쓰기 모두 스킵
    if (modeKey === locLastMode && cur && cur.lat != null && locLastLat != null &&
        Math.abs(cur.lat - locLastLat) < 0.002 && Math.abs(cur.lng - locLastLng) < 0.002) {
      state.locSkips++;
      return;
    }
    locLastMode = modeKey; locLastLat = cur ? cur.lat : null; locLastLng = cur ? cur.lng : null;
    state.locText = txt;
    if (txt === locLastTextCached) { state.locSkips++; return; }
    locLastTextCached = txt;
    state.locWrites++;
    if (txt) {
      hudLocText.textContent = txt;
      hudLocText.title = txt;
      hudLoc.hidden = false;
    } else {
      hudLocText.textContent = '';
      hudLocText.removeAttribute('title');
      hudLoc.hidden = true;
    }
  }

  // v28: HUD 모드·장소 칩 — 표시 값이 그대로면 DOM 쓰기 생략(재생 중 매 프레임 style/textContent 갱신 제거)
  var hudCurModeKey = '', hudCurPlaceKey = '';
  function updateHudCursor(cur) {
    var mk = 'none';
    if (cur && cur.kind === 'act' && cur.mode && MODE_MAP[cur.mode]) mk = cur.mode;
    else if (cur && cur.kind === 'visit') mk = 'visit';
    if (mk !== hudCurModeKey) {
      hudCurModeKey = mk;
      if (mk === 'none') {
        hudMode.hidden = true;
      } else if (mk === 'visit') {
        hudMode.hidden = false;
        hudMode.firstElementChild.style.background = '#FFD166';
        hudMode.lastElementChild.textContent = '머무는 중';
      } else {
        var md = MODE_MAP[mk];
        hudMode.hidden = false;
        hudMode.firstElementChild.style.background = md.color;
        hudMode.lastElementChild.textContent = md.label;
      }
    }
    var pk = (cur && cur.kind === 'visit' && cur.cluster) ? cur.cluster.label : '';
    if (pk !== hudCurPlaceKey) {
      hudCurPlaceKey = pk;
      if (pk) { hudPlace.hidden = false; hudPlace.textContent = pk; }
      else hudPlace.hidden = true;
    }
  }

  // ---- 최근 동선 꼬리(trail): 재생 중 마지막 약 0.8초(벽시계) 동안 커서가 지나온 자리 ----
  var trailPts = [];
  var TRAIL_MS = 800;
  function updateTrail(cur) {
    var now = performance.now();
    if (!state.playing || !cur || cur.lat == null) { if (trailPts.length) trailPts.length = 0; return; }
    var last = trailPts.length ? trailPts[trailPts.length - 1] : null;
    if (!last || Math.abs(last.lat - cur.lat) > 1e-7 || Math.abs(last.lng - cur.lng) > 1e-7) {
      trailPts.push({ lat: cur.lat, lng: cur.lng, t: now });
    } else {
      last.t = now;
    }
    while (trailPts.length && now - trailPts[0].t > TRAIL_MS) trailPts.shift();
    if (trailPts.length > 48) trailPts.splice(0, trailPts.length - 48);
  }

  function drawCanvas() {
    if (!map || !canvas || !state.data) return;
    var _d0 = performance.now();
    var size = map.getSize(), W = size.x, H = size.y;
    if (W <= 0 || H <= 0) return;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvasW !== W || canvasH !== H || canvasDpr !== dpr) {
      canvasW = W; canvasH = H; canvasDpr = dpr;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    }
    L.DomUtil.setPosition(canvas, map.containerPointToLayerPoint([0, 0]));
    var ctx = cctx || (cctx = canvas.getContext('2d'));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    state.drawCount++;

    var d = state.data, T = state.t, dom = state.domain, hidden = state.hidden;
    var view = map.getBounds();
    var sw = view.getSouth() - 0.02, ne = view.getNorth() + 0.02, we = view.getWest() - 0.02, ea = view.getEast() + 0.02;
    var wrapWorld = (ea - we) >= 359;
    var zoom = map.getZoom();
    // v28: 고속 투영 상태(프레임마다 곱·뺄셈만). 경도가 ±360을 넘어 붙은 좌표(날짜변경선을 넘는 비행 아크 등)는
    // 경로 하나를 통째로 현재 지도 사본에 맞춰 같은 만큼(±360의 정수배)만 옮겨 그린다 — 점마다 따로 돌리면 아크가 끊긴다.
    var S = 256 * Math.pow(2, zoom);
    var pixelOrigin = map.getPixelOrigin();
    var cpl = map.containerPointToLayerPoint([0, 0]);
    dS = S; dOx = pixelOrigin.x + cpl.x; dOy = pixelOrigin.y + cpl.y;
    fWe = we; fEa = ea; fWrap = wrapWorld; fC = map.getCenter().lng;

    state.cursor = computeCursor(T, dom);
    var cur = state.cursor;
    var activeAct = cur && cur.kind === 'act' ? cur.act : null;
    updateTrail(cur);

    // ---- 1) 이동 경로: 이동수단별로 Path2D 하나에 모아 한 번씩 stroke ----
    for (var pb = 0; pb < pathBuf.length; pb++) pathBuf[pb] = null;
    var acts = d.activities, kmNow = 0;
    for (var i = 0; i < acts.length; i++) {
      var a = acts[i];
      if (a.t0 > T) break; // t0 오름차순
      if (a.t1 <= dom.t0 || a.t0 >= dom.t1) continue;
      if (hidden[a.mode]) continue;
      var tA = Math.max(a.t0, dom.t0), tB = Math.min(a.t1, T, dom.t1);
      if (tB < tA) continue;
      var frac = (a.t1 > a.t0) ? Math.max(0, Math.min(1, (tB - a.t0) / (a.t1 - a.t0))) : 1;
      kmNow += a.dist * frac;
      if (a.maxLat < sw || a.minLat > ne || !lngVisible(a.minLng, a.maxLng)) continue;
      var mi = MODE_IDX[a.mode]; if (mi === undefined) mi = 1;
      var p2 = pathBuf[mi] || (pathBuf[mi] = new Path2D());
      dShiftPx = shiftFor((a.minLng + a.maxLng) / 2) / 360 * S;
      if (tA <= a.t0 && tB >= a.t1) traceFull(p2, a);
      else tracePartial(p2, a, tA, tB);
    }
    state.kmNow = kmNow;

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (var pi = 0; pi < pathBuf.length; pi++) {
      var pp = pathBuf[pi];
      if (!pp) continue;
      var md = MODES[pi];
      ctx.strokeStyle = md ? md.color : '#94A3B8';
      ctx.lineWidth = md && md.id === 'flight' ? 2.6 : 3;
      ctx.globalAlpha = 0.88;
      ctx.stroke(pp);
    }
    ctx.globalAlpha = 1;

    if (activeAct && !hidden[activeAct.mode]) {
      var col = (MODE_MAP[activeAct.mode] || MODE_MAP.vehicle).color;
      var ap = new Path2D();
      dShiftPx = shiftFor((activeAct.minLng + activeAct.maxLng) / 2) / 360 * S;
      tracePartial(ap, activeAct, Math.max(activeAct.t0, dom.t0), Math.min(T, activeAct.t1, dom.t1));
      ctx.save();
      ctx.strokeStyle = col; ctx.globalAlpha = 0.22; ctx.lineWidth = 10; ctx.stroke(ap);
      ctx.globalAlpha = 0.38; ctx.lineWidth = 5.5; ctx.stroke(ap);
      ctx.globalAlpha = 0.8; ctx.lineWidth = 1.8; ctx.strokeStyle = '#ffffff'; ctx.stroke(ap);
      ctx.restore();
    }

    // ---- 2) 방문 클러스터 (100m 묶음) ----
    var clusters = d.clusters;
    labelQN = 0;
    for (var ci = 0; ci < clusters.length; ci++) {
      var c = clusters[ci];
      if (isClusterHidden(c)) continue; // v12: 집 제외 중이면 집 클러스터 원·핀·라벨 숨김 (경로는 그대로)
      // v28: 화면 밖 클러스터는 방문 집계 전에 먼저 컬링
      if (c.lat < sw || c.lat > ne || !lngVisible(c.lng, c.lng)) continue;
      var n = 0, inNow = false;
      for (var vi = 0; vi < c.visits.length; vi++) {
        var v = c.visits[vi];
        if (v.t0 > T) break; // 방문은 시간순
        if (v.t1 <= dom.t0 || v.t0 >= dom.t1) continue;
        n++;
        if (T >= v.t0 && T <= v.t1) inNow = true;
      }
      if (!n) continue;
      dShiftPx = shiftFor(c.lng) / 360 * S;
      var pt = setC(c.lat, c.lng);
      var r = 3.2 + Math.min(13, Math.sqrt(n) * 2.3);
      ctx.beginPath(); ctx.arc(pt.x, pt.y, r, 0, TAU);
      ctx.fillStyle = 'rgba(255,196,87,.88)';
      ctx.fill();
      ctx.lineWidth = 1.6; ctx.strokeStyle = 'rgba(10,14,21,.9)'; ctx.stroke();
      if (inNow) {
        var pulse = state.playing ? 0.5 + 0.5 * Math.sin(performance.now() / 260) : 0.4;
        ctx.beginPath(); ctx.arc(pt.x, pt.y, r + 3 + pulse * 3, 0, TAU);
        ctx.strokeStyle = 'rgba(255,209,102,' + (0.75 - pulse * 0.35).toFixed(3) + ')';
        ctx.lineWidth = 2; ctx.stroke();
      }
      if (c === state.highlight) {
        ctx.beginPath(); ctx.arc(pt.x, pt.y, r + 7, 0, TAU);
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.stroke();
        ctx.beginPath(); ctx.arc(pt.x, pt.y, r + 12, 0, TAU);
        ctx.strokeStyle = 'rgba(255,209,102,.55)'; ctx.lineWidth = 1.5; ctx.stroke();
      }
      var rk = state.homeExcluded ? c.rankNoHome : c.rank;
      if (c === state.highlight || zoom >= 13 || (zoom >= 10.5 && rk >= 1 && rk <= 10)) {
        var q = labelPool[labelQN] || (labelPool[labelQN] = { c: null, x: 0, y: 0, r: 0, n: 0 });
        q.c = c; q.x = pt.x; q.y = pt.y; q.r = r; q.n = n;
        labelQ[labelQN++] = q;
      }
    }
    // 라벨은 원 위에 겹침을 피해 그림 (강조 > 많이 간 곳 순) — 풀 배열 재사용, 폭은 캐시
    if (labelQN) {
      labelQ.length = labelQN;
      labelQ.sort(cmpLabel);
      labelRectN = 0;
      for (var qi = 0; qi < labelQN; qi++) {
        var q2 = labelQ[qi];
        var strong = q2.c === state.highlight;
        var tw = labelWidth(ctx, q2.c.label, strong);
        var lx = q2.x + q2.r + 6, ly = q2.y + 1;
        if (lx + tw > W - 8) lx = q2.x - q2.r - 6 - tw;
        if (lx < 4) lx = 4;
        var x1 = lx - 2, y1 = ly - 9, x2 = lx + tw + 2, y2 = ly + 9;
        var hit = false;
        if (!strong) {
          for (var li = 0; li < labelRectN; li++) {
            var o4 = li * 4;
            if (!(x2 < labelRects[o4] || x1 > labelRects[o4 + 2] || y2 < labelRects[o4 + 1] || y1 > labelRects[o4 + 3])) { hit = true; break; }
          }
        }
        if (hit) continue;
        if ((labelRectN + 1) * 4 > labelRects.length) { var nb = new Float64Array(labelRects.length * 2); nb.set(labelRects); labelRects = nb; }
        labelRects[labelRectN * 4] = x1; labelRects[labelRectN * 4 + 1] = y1; labelRects[labelRectN * 4 + 2] = x2; labelRects[labelRectN * 4 + 3] = y2; labelRectN++;
        drawLabel(ctx, q2.c.label, lx, ly, strong);
      }
    }

    // ---- 2.5) 최근 동선 꼬리(trail): 재생 중 방금 지나온 자리를 꼬리처럼 빛나게 ----
    if (trailPts.length >= 2 && cur && cur.lat != null) {
      ctx.save();
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      var tcol = cur.mode && MODE_MAP[cur.mode] ? MODE_MAP[cur.mode].color : '#FFD166';
      var tnow = performance.now();
      for (var ti = 1; ti < trailPts.length; ti++) {
        var tp0 = trailPts[ti - 1], tp1 = trailPts[ti];
        var age = 1 - (tnow - tp1.t) / TRAIL_MS;
        if (age <= 0) continue;
        if (age > 1) age = 1;
        var l0 = tp0.lng;
        while (l0 - tp1.lng > 180) l0 -= 360;
        while (l0 - tp1.lng < -180) l0 += 360;
        dShiftPx = shiftFor(tp1.lng) / 360 * S;
        var ta = setC(tp0.lat, l0), tax = ta.x, tay = ta.y;
        var tb = setC(tp1.lat, tp1.lng), tbx = tb.x, tby = tb.y;
        ctx.strokeStyle = tcol;
        ctx.globalAlpha = 0.12 + 0.5 * age;
        ctx.lineWidth = 2.2 + 6.5 * age;
        ctx.beginPath(); ctx.moveTo(tax, tay); ctx.lineTo(tbx, tby); ctx.stroke();
        ctx.strokeStyle = '#ffffff';
        ctx.globalAlpha = 0.15 + 0.65 * age;
        ctx.lineWidth = 0.8 + 1.6 * age;
        ctx.beginPath(); ctx.moveTo(tax, tay); ctx.lineTo(tbx, tby); ctx.stroke();
      }
      ctx.restore();
    }

    // ---- 3) 현재 위치 커서: 은은한 글로우 + 선명한 흰 테두리 + 파동 ----
    if (cur && cur.lat != null) {
      dShiftPx = shiftFor(cur.lng) / 360 * S;
      var cp = setC(cur.lat, cur.lng), cpx = cp.x, cpy = cp.y;
      var ccol = cur.mode && MODE_MAP[cur.mode] ? MODE_MAP[cur.mode].color : '#FFD166';
      // 이동수단 색 글로우
      var cglow = ctx.createRadialGradient(cpx, cpy, 0, cpx, cpy, 26);
      cglow.addColorStop(0, hexA(ccol, 0.5));
      cglow.addColorStop(0.45, hexA(ccol, 0.2));
      cglow.addColorStop(1, hexA(ccol, 0));
      ctx.beginPath(); ctx.fillStyle = cglow; ctx.arc(cpx, cpy, 26, 0, TAU); ctx.fill();
      if (state.playing) {
        var ph = (performance.now() % 1400) / 1400;
        ctx.beginPath(); ctx.arc(cpx, cpy, 11 + ph * 22, 0, TAU);
        ctx.strokeStyle = hexA(ccol, +(0.8 * (1 - ph)).toFixed(3)); ctx.lineWidth = 3; ctx.stroke();
      }
      // 어두운 받침 → 흰 테두리 → 이동수단 색 심지
      ctx.beginPath(); ctx.arc(cpx, cpy, 12.5, 0, TAU);
      ctx.fillStyle = 'rgba(6,10,16,.5)'; ctx.fill();
      ctx.beginPath(); ctx.arc(cpx, cpy, 10, 0, TAU);
      ctx.fillStyle = '#ffffff'; ctx.fill();
      ctx.lineWidth = 1.6; ctx.strokeStyle = 'rgba(6,10,16,.85)'; ctx.stroke();
      ctx.beginPath(); ctx.arc(cpx, cpy, 5.8, 0, TAU);
      ctx.fillStyle = ccol; ctx.fill();
    }

    updateHudCursor(cur);
    updateLocationHud(cur); // v21: 지도 상단 실시간 현재 위치 지명
    // v28: 누적 km — 값이 바뀔 때만, 재생 중에는 진행바와 같은 박자(≈12Hz)로 DOM 쓰기
    var kmStr = fmtKm(kmNow);
    if (kmStr !== uiLast.hudKm) {
      var nowKm = performance.now();
      if (!state.playing || nowKm - lastProgPaint < 90) { uiLast.hudKm = kmStr; hudKm.textContent = kmStr; }
    }
    syncActiveDay();
    var dms = performance.now() - _d0;
    state.lastDrawMs = Math.round(dms * 10) / 10;
    state.drawMsSum = (state.drawMsSum || 0) + dms;
    state.drawMsN = (state.drawMsN || 0) + 1;
  }

  // =====================================================================
  // Time / playback
  // =====================================================================
  // ---- v20: 하루당 단독 모드 — 하루 거리 비례 분할(day-split) 재생 타임라인 ----
  // 선택 기간의 실제 activity를 로컬 날짜(YYYY-MM-DD)별로 묶어 이동이 1건 이상 있는 날(active days)만 시간순 정렬한다.
  // v20: 속도는 `하루당`(0.1~10.0초, 기본 1.0초) 하나뿐이다.
  // 일반 이동(!long)은 하루 daySec을 이동 거리(a.dist, km) 비율로 나눠 갖는다 — 1.0초/일이면 0.5km≈50ms · 9.5km≈950ms, 합계 = 정확히 daySec.
  // 거리 합이 0인 예외일은 기존처럼 균등 분할(daySec ÷ normalCount), 거리 0km 이동은 0ms로 건너뛴다.
  // v20: 나라 이동(비행·≥500km, long)은 daySec과 무관하게 정확히 3.0초(LONG_MOVE_MIN_SEC) 고정으로 별도 확보 —
  // 로컬 이동의 daySec을 잡아먹지 않는다(daySec가 3.0보다 커도 비행은 3.0초). 비행일 합계 = 3.0초 + 로컬 거리 비례 합계 daySec.
  // 하루 안의 빈 체류 시간과 이동이 0건인 날짜는 재생 목록에 없으므로 자연스럽게 건너뛴다.
  var LONG_MOVE_MIN_SEC = 3.0;
  function buildMoves() {
    var d = state.data, dom = state.domain, list = [], days = [], byKey = {}, i;
    state.moves = list; state.playDays = days; state.totalPlay = 0; state.playEndT = 0;
    if (!d || !d.activities) { syncPlayButton(); return; }
    for (i = 0; i < d.activities.length; i++) {
      var a = d.activities[i];
      if (!a || a.t1 <= a.t0) continue;
      if (a.t1 <= dom.t0 || a.t0 >= dom.t1) continue;
      var T0 = Math.max(a.t0, dom.t0), T1 = Math.min(a.t1, dom.t1);
      if (T1 <= T0) continue;
      var key = fmtDayKey(T0); // 로컬 날짜 — 자정을 넘어 시작한 이동은 시작한 날에 속한다
      var dm = byKey[key];
      if (!dm) { dm = byKey[key] = { key: key, dateMs: dayStartFromKey(key), moves: [], dur: 0, longCount: 0, start: 0, index: days.length }; days.push(dm); }
      dm.moves.push({ a: a, T0: T0, T1: T1, long: isLongMove(a), dayKey: key });
    }
    days.sort(function (p, q) { return p.key < q.key ? -1 : p.key > q.key ? 1 : 0; });
    var c = 0, moveIdx = 0, daySecMs = state.daySec * 1000;
    for (var di = 0; di < days.length; di++) {
      var day = days[di];
      day.index = di; day.start = c; day.dur = 0;
      var K = day.moves.length;
      // v20: 일반 이동끼리 나눌 daySec 배분 — 거리 합(a.dist, km) 기준 비례, 합이 0이면 균등 분할
      // 나라 이동(비행·≥500km, long)은 아래에서 daySec과 무관하게 3.0초 고정으로 계산한다
      var sumDist = 0, normalCount = 0, kk;
      for (kk = 0; kk < K; kk++) {
        var mn = day.moves[kk];
        if (mn.long) continue;
        normalCount++;
        var dk = mn.a ? mn.a.dist : 0;
        if (isFinite(dk) && dk > 0) sumDist += dk;
      }
      day.sumDist = sumDist; day.normalCount = normalCount;
      var evenDur = normalCount > 0 ? daySecMs / normalCount : 0; // 거리 합 0인 예외일용 균등 분할
      for (var k = 0; k < K; k++) {
        var mv = day.moves[k];
        if (mv.long) {
          mv.dur = LONG_MOVE_MIN_SEC * 1000; // v20: 비행·≥500km 나라 이동은 daySec과 무관하게 3.0초 고정
        } else if (sumDist > 0) {
          var dmKm = mv.a ? mv.a.dist : 0;
          mv.dur = (isFinite(dmKm) && dmKm > 0) ? daySecMs * (dmKm / sumDist) : 0; // 0km 이동은 0ms로 즉시 스킵
        } else {
          mv.dur = evenDur;
        }
        if (!isFinite(mv.dur) || mv.dur < 0) mv.dur = 0; // NaN/Infinity/음수 절대 금지
        mv.start = c; mv.dayIdx = di; mv.inDay = k; mv.inDayCount = K; mv.moveIndex = moveIdx++;
        mv.dayStart = day.start; mv.dayDur = 0;
        list.push(mv);
        c += mv.dur; day.dur += mv.dur;
        if (mv.long) day.longCount++;
        if (mv.T1 > state.playEndT) state.playEndT = mv.T1;
      }
      if (day.dur > 0) for (var k2 = 0; k2 < K; k2++) day.moves[k2].dayDur = day.dur;
    }
    state.totalPlay = c;
    syncPlayButton();
  }
  // 현재 재생 위치(playPos)에서 이동 인덱스·이동 내 진행률(0~1)·하루 인덱스·하루 내 진행률을 꺼낸다
  function playState() {
    var list = state.moves, n = list ? list.length : 0;
    var dayCount = state.playDays ? state.playDays.length : 0;
    if (!n) return { i: -1, frac: 0, n: 0, move: null, dayIdx: -1, dayFrac: 0, day: null, dayCount: dayCount, dayK: 0, inDay: 0 };
    var p = Math.max(0, Math.min(state.totalPlay, state.playPos));
    var lo = 0, hi = n - 1, idx = 0;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (list[mid].start <= p) { idx = mid; lo = mid + 1; } else hi = mid - 1;
    }
    var m = list[idx];
    var frac = m.dur > 0 ? (p - m.start) / m.dur : 0;
    frac = Math.max(0, Math.min(1, frac));
    var day = state.playDays[m.dayIdx];
    var dayFrac = day && day.dur > 0 ? Math.max(0, Math.min(1, (p - day.start) / day.dur)) : 0;
    return { i: idx, frac: frac, n: n, move: m, dayIdx: m.dayIdx, dayFrac: dayFrac, day: day, dayCount: dayCount, dayK: m.inDayCount || 0, inDay: m.inDay || 0 };
  }
  // playPos → 실제 타임라인 시각(state.t)으로 변환 (그리기·커서·HUD가 그대로 이 시각을 쓴다)
  function applyPlayPos() {
    var ps = playState();
    if (ps.move) {
      state.t = ps.move.T0 + (ps.move.T1 - ps.move.T0) * ps.frac;
      // 완료(맨 끝) 프레임에서는 기간 내 모든 이동이 다 그려지도록 가장 늦은 종료 시각을 보장한다
      if (state.playPos >= state.totalPlay - 0.0001 && state.playEndT > state.t) state.t = state.playEndT;
    }
    return ps;
  }
  // 실제 시각 T를 이동 시퀀스 위치로 맞춘다 (해당 이동 안이면 그 위치, 빈 시간이면 다음 이동 시작)
  function seekToTime(T) {
    var list = state.moves, n = list ? list.length : 0, i = -1, lo = 0, hi = n - 1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (list[mid].T0 <= T) { i = mid; lo = mid + 1; } else hi = mid - 1;
    }
    if (i >= 0 && T <= list[i].T1) {
      var m = list[i], frac = (m.T1 > m.T0) ? (T - m.T0) / (m.T1 - m.T0) : 0;
      state.playPos = m.start + m.dur * Math.max(0, Math.min(1, frac));
      state.t = T;
      return;
    }
    var nxt = i + 1;
    if (nxt >= 0 && nxt < n) { state.playPos = list[nxt].start; state.t = list[nxt].T0; return; }
    if (n > 0) { state.playPos = list[n - 1].start + list[n - 1].dur; state.t = list[n - 1].T1; return; }
    state.playPos = 0; state.t = T;
  }
  function resetToStart() {
    state.playPos = 0;
    if (state.moves && state.moves.length) state.t = state.moves[0].T0;
    else state.t = periodStartT();
    trailPts.length = 0;
    camVx = 0; camVy = 0; camVz = 0; // v25: 스프링 속도 초기화
  }

  function periodStartT() {
    var dom = state.domain;
    if (state.period.mode === 'day' && state.data) {
      var dd = state.data.dayMap[state.period.day];
      if (dd && dd.t0 > dom.t0 && dd.t0 < dom.t1) return dd.t0; // 하루 보기는 그날 첫 기록부터
    }
    return dom.t0;
  }

  function startPlayback() {
    if (!state.data) return;
    if (!state.moves || !state.moves.length) { toast('이 기간에는 이동 기록이 없어요'); return; }
    state.outro = null; // v17: 아웃트로 중 다시 재생하면 아웃트로를 취소하고 처음부터
    state.follow = true; // v17: 자동 추적은 항상 켜짐(버튼 없음) — 일시정지 중 자유롭게 이동했다가 재생하면 즉시 현재 위치로 복귀
    if (state.playPos >= state.totalPlay - 0.5) { state.playPos = 0; applyPlayPos(); } // 끝에서 다시 누르면 처음부터
    state.playing = true;
    camTargetZ = null;
    lastNow = 0;
    applyPlayPos(); snapCameraToCursor(); // v21: 재생 시작 시 현재 위치로 즉시 동기화(정지 중 드래그해 둔 화면도 복귀)
    btnPlay.classList.add('playing');
    btnPlay.setAttribute('aria-label', '일시정지');
    if (!rafId) rafId = requestAnimationFrame(tick);
  }
  function stopPlayback() {
    state.playing = false;
    state.outro = null; // v17: 아웃트로 중이면 즉시 취소
    btnPlay.classList.remove('playing');
    btnPlay.setAttribute('aria-label', '재생');
    if (trailPts.length) { trailPts.length = 0; scheduleDraw(); }
  }
  // v21: 일시정지 — 즉시 정중앙으로 동기화하고 그린다(사용자 드래그·아웃트로 취소처럼 stopPlayback만 쓰는 곳과 구분)
  function pausePlayback() {
    stopPlayback();
    snapCameraToCursor();
    updateTimeUI(true); // v28: 재생 중 스로틀된 진행바·HUD를 멈춘 순간 정확한 값으로 맞춘다
    drawCanvas();
  }
  function togglePlayback() { if (state.playing) pausePlayback(); else startPlayback(); }
  // ---- v29: 다른 앱으로 이동·백그라운드 전환 시 본편 재생 자동 일시정지 ----
  //  visibilitychange(hidden)·pagehide·freeze에서 재생 중(본편·아웃트로)이면 그 자리에서 멈춘다.
  //  state.playPos·state.t·카메라 위치는 그대로 두고 rAF tick만 끊는다(cancelAnimationFrame).
  //  돌아왔을 때(visible·resume)는 아무것도 하지 않는다 — 자동 재시작 없이 사용자가 ▶를 눌러야 이어진다.
  //  릴스 녹화 중이어도 이 함수는 본편 재생만 멈추며, 릴스 폐기·복귀 재시작은 v25 onReelVisibilityChange가 따로 처리한다.
  var bgPauseCount = 0;
  function pausePlaybackForBackground() {
    if (!state.playing) return false;
    stopPlayback();
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    updateTimeUI(true); // 재생 중 스로틀됐던 진행바·HUD를 멈춘 시점 값으로 맞춘다
    bgPauseCount++;
    return true;
  }
  function onMainPlaybackVisibilityChange() {
    if (reelIsHidden()) pausePlaybackForBackground();
  }
  function onMainPlaybackPageHide() { pausePlaybackForBackground(); }
  function onMainPlaybackFreeze() { pausePlaybackForBackground(); }
  // ---- v17: 엔딩 아웃트로 — 마지막 이동이 끝나면 3.0초 동안 현재 뷰 → 선택 기간 전체 동선이 한 화면에 들어오는 fit 뷰로 줌아웃 ----
  var OUTRO_MS = 3000;
  function easeInOutCubic(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function outroTargetView() {
    var b = routeDrawBounds();
    if (!b || !map) return null;
    var W = map.getSize().x, H = map.getSize().y;
    if (!(W > 0) || !(H > 0)) return null;
    // 아주 좁은 범위(단일 지점)는 기존 fitPeriod와 같은 방식
    if (b.maxLat - b.minLat < 0.0008 && b.maxLng - b.minLng < 0.0008) {
      return { lat: b.minLat, lng: b.minLng, zoom: Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), 15 - ZOOM_OUT)) };
    }
    var mobile = W <= 600;
    var padL = mobile ? 32 : 56, padR = mobile ? 32 : 56;
    var padT = mobile ? 78 : 64, padB = mobile ? 48 : 46; // 상단 HUD·하단 범례에 동선이 가리지 않게 여유
    // 복사본이 어긋나지 않는 유효 중심(centerLng)을 기준으로 좌우 대칭 범위를 만든다
    var cLng = b.centerLng;
    var halfLng = Math.max(cLng - b.minLng, b.maxLng - cLng);
    var bounds = L.latLngBounds([b.minLat, cLng - halfLng], [b.maxLat, cLng + halfLng]);
    var fitZ = map.getBoundsZoom(bounds, false, L.point(padL + padR, padT + padB));
    if (!isFinite(fitZ)) fitZ = Math.min(15, map.getMaxZoom());
    var z = Math.min(15, fitZ);
    // 0.5×처럼 더 멀리 보는 설정은 한 단계 더 멀리, 2×·4×라도 전체 동선은 잘리지 않게 fit 줌을 넘겨 확대하지 않는다
    if (ZOOM_OUT > 0) z = z - ZOOM_OUT;
    z = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), z));
    var off = L.point((padR - padL) / 2, (padB - padT) / 2); // 비대칭 여백만큼 중심 보정
    var sw = map.project(bounds.getSouthWest(), z), ne = map.project(bounds.getNorthEast(), z);
    var center = map.unproject(sw.add(ne).divideBy(2).add(off), z);
    return { lat: center.lat, lng: center.lng, zoom: z };
  }
  function startOutro(now) {
    if (!map) return false;
    var tgt = outroTargetView();
    if (!tgt) return false;
    var c0 = map.getCenter();
    state.outro = { t0: now || performance.now(), dur: OUTRO_MS, from: { lat: c0.lat, lng: c0.lng, zoom: map.getZoom() }, to: tgt };
    return true;
  }
  function tick(now) {
    rafId = 0;
    if (!state.playing) return;
    if (!lastNow) lastNow = now;
    var dt = Math.min(120, now - lastNow); lastNow = now;

    // v17: 엔딩 아웃트로 — playPos는 끝(totalPlay)에 고정하고 카메라만 3.0초 동안 fit 뷰로 이동
    if (state.outro) {
      var o = state.outro;
      var op = Math.max(0, Math.min(1, (now - o.t0) / o.dur));
      var oe = easeInOutCubic(op);
      var lat = o.from.lat + (o.to.lat - o.from.lat) * oe;
      var dLng = o.to.lng - o.from.lng;
      while (dLng > 180) dLng -= 360;
      while (dLng < -180) dLng += 360;
      var lng = o.from.lng + dLng * oe;
      var z = o.from.zoom + (o.to.zoom - o.from.zoom) * oe;
      camDriving = true;
      map.setView([lat, lng], z, { animate: false });
      camDriving = false;
      state.playPos = state.totalPlay;
      applyPlayPos();
      updateTimeUI();
      drawCanvas();
      if (op >= 1) {
        camDriving = true;
        map.setView([o.to.lat, o.to.lng], o.to.zoom, { animate: false });
        camDriving = false;
        state.outro = null;
        stopPlayback();
        drawCanvas();
        openShareCard(); // v22: 엔딩 아웃트로 완료 → SNS 공유 이미지 카드 자동 표시
        return;
      }
      rafId = requestAnimationFrame(tick);
      return;
    }

    var prev = playState();
    state.playPos += dt; // 벽시계 시간만큼 이동 시퀀스를 진행 — 하루 합계가 daySec가 되도록 미리 분할된 dur만큼 머문다
    var ended = false;
    if (state.playPos >= state.totalPlay) { state.playPos = state.totalPlay; ended = true; }
    var ps = applyPlayPos();
    if (prev.i !== ps.i) trailPts.length = 0; // 다음 이동으로 건너뛸 때 빈 시간을 가로지르는 꼬리선을 지운다
    updateTimeUI(ended);
    if (ended) {
      // v17: 완료 즉시 멈추지 않고 3.0초 전체 줌아웃 아웃트로로 마무리
      // v21: 아웃트로 진입 전 마지막 위치를 정중앙에 즉시 동기화하고, 아웃트로는 그 중심에서 줌아웃한다
      snapCameraToCursor();
      if (startOutro(now)) {
        drawCanvas();
        rafId = requestAnimationFrame(tick);
      } else {
        stopPlayback();
        drawCanvas();
        if (state.follow) fitPeriod(); // 아웃트로를 만들 수 없는 극단적 상황의 폴백
      }
    } else {
      // 자동 추적: 카메라를 먼저 현재 위치 정중앙에 맞춘 뒤 그린다 → 커서가 항상 정확히 화면 중앙에 그려진다.
      smoothCamera(dt);
      drawCanvas();
      rafId = requestAnimationFrame(tick);
    }
  }

  // v10: 카메라 줌 배수 변경 (0.5× / 1× 기본 / 2× / 4×) — 자동 추적 목표 줌과 현재 뷰에 바로 반영
  function applyZoomMult(mult, opts) {
    opts = opts || {};
    var next = ZOOM_PRESETS.indexOf(mult) >= 0 ? mult : 1;
    var prevOff = zoomOff;
    zoomMult = next;
    zoomOff = Math.round(Math.log(zoomMult) / Math.LN2);
    ZOOM_OUT = V9_ZOOM_OUT - 1.0 - zoomOff; // v15: 1× = v9보다 +1.0 레벨(2배) 확대
    if (zoomSel && parseFloat(zoomSel.value) !== zoomMult) zoomSel.value = String(zoomMult);
    try { window.localStorage.setItem(ZOOM_KEY, String(zoomMult)); } catch (e) {}
    camTargetZ = null;
    var dOff = zoomOff - prevOff;
    if (map && dOff) {
      if (state.playing && state.follow) {
        // 재생 중 자동 추적: 다음 프레임부터 smoothCamera가 새 배수 기준 목표로 부드럽게 이동한다
      } else {
        // 정지 상태: 현재 뷰 줌을 새 배수만큼 부드럽게 확대·축소 (우리 카메라 이동이라 자동 추적은 유지)
        var zTo = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), map.getZoom() + dOff));
        camDriving = true;
        map.once('zoomend', function () { camDriving = false; });
        map.setZoom(zTo, { animate: true, duration: 0.35 });
        setTimeout(function () { camDriving = false; }, 700);
      }
    }
    if (!opts.silent) scheduleDraw();
  }
  // 나라 간 이동 = 비행(FLYING/IN_FLIGHT) 또는 500km 이상 장거리 세그먼트.
  // v20: 이동 시퀀스 재생에서 나라 이동은 하루당 값과 무관하게 정확히 3.0초(LONG_MOVE_MIN_SEC) 동안 보여 준다.
  var LONG_MOVE_KM = 500;
  function isLongMove(a) {
    return !!(a && a.t1 > a.t0 && (a.mode === 'flight' || (a.dist || 0) >= LONG_MOVE_KM));
  }
  // ---- v10: 사용자 카메라 줌 배수 (자동 추적 바로 왼쪽 컨트롤) ----
  // v15: v14의 모든 배수보다 정확히 +1.0 레벨(2배) 더 확대 — 1× 기본 = v12의 1×와 동일(ZOOM_OUT 0.0).
  // 단계: 0.5× = ZOOM_OUT 1.0 (v14의 1×), 1× = 0.0 (v14의 2×), 2× = -1.0 (v14의 4×),
  //       4× = -2.0. 배수 = 2^(줌 레벨 오프셋), localStorage에 저장해 새로고침 후에도 유지한다.
  var ZOOM_KEY = 'timeline-map.zoom.mult.v10';
  var ZOOM_PRESETS = [0.5, 1, 2, 4];
  var V9_ZOOM_OUT = 1.0;
  var zoomMult = 1, zoomOff = 0;
  (function loadZoomPref() {
    try {
      var saved = parseFloat(window.localStorage.getItem(ZOOM_KEY));
      if (ZOOM_PRESETS.indexOf(saved) >= 0) { zoomMult = saved; zoomOff = Math.round(Math.log(saved) / Math.LN2); }
    } catch (e) {}
  })();
  // 유효 줌아웃(v15): 0.5× = 1.0, 1× = 0.0, 2× = -1.0, 4× = -2.0
  var ZOOM_OUT = V9_ZOOM_OUT - 1.0 - zoomOff; // 웹 메르카토르 zoom -1 = 가로·세로 2배 넓은 범위
  // ---- 재생 속도에 맞춘 카메라 프로파일 ----
  // 속도가 빠를수록 줌을 넓게 잡아 짧은 도보·차량 이동이 지나갈 때마다 화면이 출렁이지 않게 한다.
  // v13: 카메라 배율은 이동 1회당 초(moveSec)에서 파생한다 — speed = 2 / moveSec
  //  (0.3초 → 6.67×, 0.5초 → 4×, 1초(기본) → 2×, 2초 → 1×, 3초 → 0.67×).
  // p.cap은 v9(ZOOM_OUT = 1.0) 기준 값에 사용자 배수만큼 zoomOff를 더해 쓴다.
  //  · 2초·3초/이동(1×·0.67×) : 도시 줌 상한 14.5
  //  · 1초/이동(2×)            : 도시 줌 상한 12.0
  //  · 0.5초/이동(4×)          : 도시 줌 상한 10.7
  //  · 0.3초/이동(6.67×)       : 도시 줌 상한 9.6
  //  · 하루 보기              : 가까이 볼 수 있게 상한 +1.5 완화
  // 2초·3초/이동은 비행 줌아웃까지 기존 연출을 그대로 두기 위해 줌 변화 속도 제한을 사실상 걸지 않는다.
  // v11: v8(느긋)과 v9(빠릿)의 정확히 중간 — 이동하는 느낌이 살아 있도록 줌 전환 시상수·속도를 완만하게.
  //   tauZoomOut 400/460/540/640(v8) ↔ 160/180/200/240(v9) → 280/320/370/430
  //   tauZoomIn  320/360/420/480(v8) ↔ 120/140/160/180(v9) → 220/250/290/330
  //   zoomOutPerSec/zoomInPerSec: 2·3초/이동 18/18 · 1초/이동 10/10 · 0.5초/이동 6.5/7 · 0.3초/이동 5/5.5
  var ZOOM_LIMITS = [
    { maxSpeed: 1, cap: 14.5, zoomOutPerSec: 18, zoomInPerSec: 18, tauZoomOut: 280, tauZoomIn: 220, zoomHyst: 0.15, tauPan: 240, panPerSec: 3.0, panDead: 0.08, flightAmp: 1.0, flightEase: 0.20 },
    { maxSpeed: 2, cap: 12.0, zoomOutPerSec: 10, zoomInPerSec: 10, tauZoomOut: 320, tauZoomIn: 250, zoomHyst: 0.25, tauPan: 300, panPerSec: 1.8, panDead: 0.24, flightAmp: 0.9, flightEase: 0.25 },
    { maxSpeed: 4, cap: 10.7, zoomOutPerSec: 6.5, zoomInPerSec: 7, tauZoomOut: 370, tauZoomIn: 290, zoomHyst: 0.35, tauPan: 400, panPerSec: 1.0, panDead: 0.42, flightAmp: 0.8, flightEase: 0.30 },
    { maxSpeed: Infinity, cap: 9.6, zoomOutPerSec: 5, zoomInPerSec: 5.5, tauZoomOut: 430, tauZoomIn: 330, zoomHyst: 0.45, tauPan: 560, panPerSec: 0.6, panDead: 0.55, flightAmp: 0.75, flightEase: 0.30 }
  ];
  function camProfile() {
    var s = state.speed || 2, i, p = ZOOM_LIMITS[ZOOM_LIMITS.length - 1];
    for (i = 0; i < ZOOM_LIMITS.length; i++) { if (s <= ZOOM_LIMITS[i].maxSpeed) { p = ZOOM_LIMITS[i]; break; } }
    var day = state.period.mode === 'day';
    return {
      // v15: p.cap은 v9(ZOOM_OUT = 1.0) 기준 값 → v13/v14 대비 +1.0 레벨(2배) 확대 + 사용자 배수 zoomOff를 더한다
      //  (기본 1초/이동: 0.5× 12 · 1× 13 · 2× 14 · 4× 15)
      cap: Math.min(19, Math.max(1, (day ? p.cap + 1.5 : p.cap) + 1.0 + zoomOff)),
      zoomOutPerSec: p.zoomOutPerSec, zoomInPerSec: p.zoomInPerSec,
      tauZoomOut: p.tauZoomOut, tauZoomIn: p.tauZoomIn, zoomHyst: p.zoomHyst,
      tauPan: p.tauPan, panPerSec: p.panPerSec, panDead: p.panDead,
      flightAmp: p.flightAmp, flightEase: p.flightEase
    };
  }
  // 비행 3단계 줌(v15: v13 대비 1× 모두 +1.0 레벨): 출발 도시(1×: 11.5) → 크루즈(1×: 2.5~5.0) → 도착 도시
  // 고속 재생에서는 크루즈 줌아웃 폭(flightAmp)을 줄이고 전환 구간을 넓혀 급격히 튕기지 않게 한다.
  function flightZoom(a, T, prof) {
    var p = (a.t1 > a.t0) ? (T - a.t0) / (a.t1 - a.t0) : 0.5;
    p = Math.max(0, Math.min(1, p));
    var km = a.dist || 0;
    // v15: 0.5×는 한 단계 더 멀리, 2×·4×는 사용자 확대로 대권 아크가 잘리지 않게 1× 크루즈보다 더 확대하지 않는다
    var zcBase = Math.max(2.5, Math.min(5.0, 5.25 - km * 0.0003));
    var zc = zoomOff > 0 ? zcBase : Math.max(1, zcBase - ZOOM_OUT);
    var zCity = Math.min(11.5 - ZOOM_OUT, prof.cap);
    var zCruise = Math.max(1, Math.min(zCity, zCity - (zCity - Math.min(zc, zCity)) * prof.flightAmp));
    var e = prof.flightEase, f;
    if (p < e) f = p / e;
    else if (p > 1 - e) f = (1 - p) / e;
    else f = 1;
    f = f * f * (3 - 2 * f);
    return zCity + (zCruise - zCity) * f;
  }
  function desiredZoom(cur, T, prof) {
    prof = prof || camProfile();
    if (!cur) return null;
    var z;
    if (cur.kind === 'visit') z = 15;
    else if (cur.kind === 'idle') z = 14.5;
    else if (cur.act) {
      var a = cur.act, km = a.dist || 0;
      switch (a.mode) {
        case 'flight': return flightZoom(a, T, prof); // 항공·배
        case 'vehicle': z = km > 45 ? 11.8 : (km > 8 ? 12.8 : 13.5); break; // 차량·대중교통
        case 'walking': z = km > 3 ? 14.5 : 15.0; break; // 도보(긴 러닝은 한 단계 넓게)
        default: z = 14.0;
      }
    } else z = 14.5;
    return Math.max(1, Math.min(z - ZOOM_OUT, prof.cap));
  }
  var camDriving = false; // 우리가 setView로 움직이는 중인지(사용자 조작과 구분)
  var camTargetZ = null;  // 히스테리시스가 적용된 줌 목표
  // v25: 카메라 팬 — 임계 감쇠 스프링(위치 + 속도 camVx/camVy, ω = 2π / smoothTime, 오버슈트 0)
  //  · 하드 스냅(PAN_SNAP_FRAC 30% 즉시 텔레포트) 제거 — 일반 이동·재생 중에는 절대 튀지 않는다.
  //    수천 km급 비정상 결측 갭은 먼 거리일수록 잠시 줌아웃(farBias)해 활공하듯 따라간다.
  //  · 하드 클램프(PAN_CLAMP_FRAC 22% 픽셀 벽) 제거 — 커서가 소프트 임계(22%)를 넘으면
  //    복원력(ω)이 벗어난 정도에 비례해 커지는 부드러운 스프링(soft gain)만 작용한다.
  //  · Web Mercator 정규 좌표([0,1]²)에서 직접 적분 → 위도별 픽셀 왜곡 없음.
  //  · 줌(nZ)도 같은 임계 감쇠 스프링(위치 z + 속도 camVz)으로 맞춰 방향 전환·속도 변화 때 꺾임/튕김 0.
  //  · camVx=camVy=camVz=0 스냅은 재생 시작·일시정지·스크러버 이동·시점 이동 때만.
  var PAN_SMOOTH_S = 0.30, PAN_SMOOTH_FLIGHT_S = 0.20;
  var ZOOM_SMOOTH_S = 0.30, ZOOM_SMOOTH_FLIGHT_S = 0.20;
  var PAN_SOFT_FRAC = 0.22, PAN_FAR_FRAC = 0.90, PAN_SOFT_GAIN = 0.35, PAN_MAX_STEP_PX = 96;
  var CAM_WORLD_PX = 256; // Web Mercator 줌 0 세계 크기(px)
  var camVx = 0, camVy = 0, camVz = 0; // 정규 Mercator 좌표/초, 줌 레벨/초
  var camDiag = { offsetPx: 0, boost: 1, farBias: 0, omega: 0 };
  // 임계 감쇠 스프링 1축 해석해: x'' + 2ωx' + ω²x = 0 → 오버슈트 없음
  function critSpringStep(x0, v0, omega, dtS) {
    if (!(dtS > 0)) return { x: x0, v: v0 };
    var e = Math.exp(-omega * dtS);
    var c1 = v0 + omega * x0;
    var x = (x0 + c1 * dtS) * e;
    var v = (v0 - omega * c1 * dtS) * e;
    // 목표를 가로지르면 그 자리에서 멈춰 오버슈트 0 보장
    if (x0 !== 0 && x * x0 < 0) { x = 0; v = 0; }
    return { x: x, v: v };
  }
  // 임의 좌표계(px 등)에서 위치+속도 상태 cam을 목표(tx,ty)로 스프링 추적 — 릴스 카메라와 공용
  function followSpring(cam, tx, ty, dtS, smoothS, softPx, gain, maxStep) {
    dtS = Math.max(0.001, Math.min(0.12, dtS));
    var omega = (2 * Math.PI) / Math.max(0.05, smoothS);
    var ox = cam.cx - tx, oy = cam.cy - ty;
    var d = Math.sqrt(ox * ox + oy * oy);
    var boost = 1;
    if (softPx > 0 && d > softPx) boost = 1 + gain * Math.min(1, (d - softPx) / softPx);
    var om = omega * boost;
    var sx = critSpringStep(ox, cam.vx || 0, om, dtS);
    var sy = critSpringStep(oy, cam.vy || 0, om, dtS);
    // 안전 속도 상한(프레임당 px) — 먼 순간이동에서도 1프레임 점프가 보이지 않게
    var nx = cam.cx + sx.x - ox, ny = cam.cy + sy.x - oy;
    var ddx = nx - cam.cx, ddy = ny - cam.cy, dd = Math.sqrt(ddx * ddx + ddy * ddy);
    if (maxStep > 0 && dd > maxStep) {
      var sc = maxStep / dd;
      sx.x = ox + ddx * sc; sy.x = oy + ddy * sc;
      sx.v = (ddx * sc) / dtS; sy.v = (ddy * sc) / dtS;
    }
    cam.cx = tx + sx.x; cam.cy = ty + sy.x;
    cam.vx = sx.v; cam.vy = sy.v;
    cam.boost = boost;
    return d;
  }
  // Web Mercator y([0,1]) → 위도(도)
  function invMercY(y) {
    var n = Math.PI * (1 - 2 * y);
    return Math.atan(Math.sinh(Math.max(-20, Math.min(20, n)))) * 180 / Math.PI;
  }
  // v21/v25: 즉시 정중앙 동기화(재생 시작·일시정지·스크러버 이동·초기화·엔딩 아웃트로 진입) + 스프링 속도 초기화
  function snapCameraToCursor() {
    camVx = 0; camVy = 0; camVz = 0;
    if (!map || !state.data) return false;
    var cur = computeCursor(state.t, state.domain);
    if (!cur || cur.lat == null) return false;
    state.cursor = cur;
    var c = map.getCenter();
    var tgtLng = cur.lng;
    while (tgtLng - c.lng > 180) tgtLng -= 360;
    while (tgtLng - c.lng < -180) tgtLng += 360;
    camDriving = true;
    map.setView([cur.lat, tgtLng], map.getZoom(), { animate: false });
    camDriving = false;
    return true;
  }
  // 시네마틱 자동 추적 카메라(v25: 임계 감쇠 스프링): 재생 중 현재 위치를 위치+속도 스프링으로 따라가고,
  // 이동수단·거리·비행 진행도·재생 속도에 맞춰 줌인·줌아웃한다. Leaflet 애니메이션을 예약하지 않으므로
  // 일시정지·기간 전환 직후에 카메라가 튀는 일이 없다.
  function smoothCamera(dt) {
    if (!state.follow || !state.playing) return;
    var cur = computeCursor(state.t, state.domain);
    if (!cur || cur.lat == null) return;
    state.cursor = cur;
    var prof = camProfile();
    var c = map.getCenter();
    var z = map.getZoom();
    var dtS = Math.max(0.001, Math.min(0.12, dt / 1000));

    // --- 1) 목표 줌 (속도별 상한 + 히스테리시스, 비행은 줌 제한 해제) ---
    var isFlight = !!(cur.act && cur.act.mode === 'flight');
    var isLongFlight = !!(cur.act && isLongMove(cur.act));
    var wantZ = desiredZoom(cur, state.t, prof);
    if (wantZ == null) wantZ = z;

    // 현재 중심 → 커서(가까운 ±360 경도 사본)의 Web Mercator 픽셀 거리(현재 줌 기준)
    var tgtLng = cur.lng;
    while (tgtLng - c.lng > 180) tgtLng -= 360;
    while (tgtLng - c.lng < -180) tgtLng += 360;
    var mx = mercX(c.lng), my = mercY(c.lat);
    var tx = mercX(tgtLng), ty = mercY(cur.lat);
    var mapSize = map.getSize();
    var minDim = Math.max(1, Math.min(mapSize.x, mapSize.y));
    var worldPx0 = CAM_WORLD_PX * Math.pow(2, z);
    var odx0 = mx - tx, ody0 = my - ty;
    var farPx = Math.sqrt(odx0 * odx0 + ody0 * ody0) * worldPx0;
    // 아주 먼 순간이동(비정상 결측 갭·대륙 이동): 하드 스냅 대신 거리에 비례해 잠시 줌아웃해 활공하듯 따라간다
    var farBias = 0;
    if (!isLongFlight && farPx > minDim * PAN_FAR_FRAC) {
      farBias = Math.min(2.5, Math.log(Math.max(1, farPx / (minDim * PAN_FAR_FRAC))) / Math.LN2);
    }
    if (farBias > 0) wantZ = Math.max(1, wantZ - farBias);

    var hyst = isFlight ? Math.min(prof.zoomHyst, 0.2) : prof.zoomHyst;
    if (camTargetZ === null) camTargetZ = wantZ;
    else if (Math.abs(wantZ - camTargetZ) > hyst) camTargetZ = wantZ;
    var tz = camTargetZ;

    // --- 2) 줌: 팬과 같은 임계 감쇠 스프링(위치 z + 속도 camVz), ω = 2π / smoothTime ---
    var smoothZ = isFlight ? ZOOM_SMOOTH_FLIGHT_S : ZOOM_SMOOTH_S;
    var spZ = critSpringStep(z - tz, camVz, (2 * Math.PI) / smoothZ, dtS);
    var dZ = spZ.x - (z - tz);
    var maxUp = (isFlight ? 30 : prof.zoomInPerSec) * dt / 1000, maxDown = (isFlight ? 30 : prof.zoomOutPerSec) * dt / 1000;
    if (dZ > maxUp) dZ = maxUp; else if (dZ < -maxDown) dZ = -maxDown;
    var nZ = z + dZ;
    if (Math.abs(nZ - tz) < 0.01) { nZ = tz; camVz = 0; }
    else camVz = dZ / dtS; // 속도 제한에 걸려도 속도 상태가 실제 이동과 연속되게 맞춘다
    nZ = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), nZ));

    // --- 3) 팬: Web Mercator 정규 좌표에서 임계 감쇠 스프링 직접 적분 ---
    // 오프셋(중심−커서)이 소프트 임계(minDim의 22%)를 넘으면 복원력(ω)이 초과분에 비례해 커진다(하드 벽 없음).
    var smoothPan = isLongFlight ? PAN_SMOOTH_FLIGHT_S : PAN_SMOOTH_S;
    var omegaPan = (2 * Math.PI) / smoothPan;
    var worldPx = CAM_WORLD_PX * Math.pow(2, nZ);
    var softN = (minDim * PAN_SOFT_FRAC) / worldPx;
    var odx = mx - tx, ody = my - ty;
    var od = Math.sqrt(odx * odx + ody * ody);
    var boost = 1, offPxv = od * worldPx;
    if (od > softN) boost = 1 + PAN_SOFT_GAIN * Math.min(1, (od - softN) / softN);
    var om = omegaPan * boost;
    var sx = critSpringStep(odx, camVx, om, dtS);
    var sy = critSpringStep(ody, camVy, om, dtS);
    var ncx = tx + sx.x, ncy = ty + sy.x;
    // 속도 상한(프레임당 96px): 먼 순간이동에서도 카메라가 1프레임에 튀지 않는다(연속 이동·가속은 그대로)
    var wpxNow0 = CAM_WORLD_PX * Math.pow(2, nZ);
    var ddx = (ncx - mx) * wpxNow0, ddy = (ncy - my) * wpxNow0, ddpx = Math.sqrt(ddx * ddx + ddy * ddy);
    if (ddpx > PAN_MAX_STEP_PX) {
      var scv = PAN_MAX_STEP_PX / ddpx;
      ncx = mx + (ncx - mx) * scv; ncy = my + (ncy - my) * scv;
      sx.x = ncx - tx; sy.x = ncy - ty;
      sx.v = (ncx - mx) / dtS; sy.v = (ncy - my) / dtS;
    }
    camVx = sx.v; camVy = sy.v;
    var nLat = Math.max(-85, Math.min(85, invMercY(ncy)));
    var nLng = ncx * 360 - 180;
    // 진단값(테스트·디버그): 실제 화면 기준 커서 오프셋(px)
    var wpxNow = CAM_WORLD_PX * Math.pow(2, nZ);
    camDiag.offsetPx = Math.sqrt(sx.x * sx.x + sy.x * sy.x) * wpxNow;
    camDiag.boost = boost; camDiag.farBias = farBias; camDiag.omega = om;

    camDriving = true;
    map.setView([nLat, nLng], nZ, { animate: false });
    camDriving = false;
  }

  // v28: UI 갱신 캐시 — 같은 문자열이면 DOM 쓰기 생략, 재생 중 진행바·HUD 진행 텍스트는 ~12Hz로 제한
  var uiLast = { hudDate: '', hudTime: '', timeLabel: '', scrubVal: -1, scrubP: '', prog: '', hudMove: '', hudKm: '' };
  var lastProgPaint = 0;
  var narrowUi = window.innerWidth <= 600;       // hudMoveText 모바일 축약
  var narrowPlaceUi = window.innerWidth <= 340;  // 자주 간 곳 설명 축약(320px)
  function updateTimeUI(force) {
    if (!state.data) return;
    var d = new Date(state.t);
    var dayMode = state.period.mode === 'day';
    var sDate = d.getFullYear() + '년 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + WD[d.getDay()] + '요일';
    if (sDate !== uiLast.hudDate) { uiLast.hudDate = sDate; hudDate.textContent = sDate; }
    var sTime = pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + (dayMode ? ':' + pad2(d.getSeconds()) : '');
    if (sTime !== uiLast.hudTime) { uiLast.hudTime = sTime; hudTime.textContent = sTime; }
    var sLabel = d.getFullYear() + '.' + pad2(d.getMonth() + 1) + '.' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    if (sLabel !== uiLast.timeLabel) { uiLast.timeLabel = sLabel; timeLabel.textContent = sLabel; }
    // v17: 진행 상태는 활성 날짜(이동이 있는 날) 기준 — 스크러버도 dayIdx / playDays.length 균등 분할
    var ps = playState();
    var dayCount = state.playDays ? state.playDays.length : 0;
    var pct = dayCount ? (ps.dayIdx + ps.dayFrac) / dayCount : 0;
    pct = Math.max(0, Math.min(1, pct));
    var now = performance.now();
    if (force || !state.playing || now - lastProgPaint >= 80) {
      lastProgPaint = now;
      var sv = Math.round(pct * 1000);
      if (!scrubActive && sv !== uiLast.scrubVal) { uiLast.scrubVal = sv; scrubber.value = sv; }
      var sp = (pct * 100).toFixed(1) + '%';
      if (sp !== uiLast.scrubP) { uiLast.scrubP = sp; scrubber.style.setProperty('--p', sp); }
      var sProg = dayCount ? (ps.dayIdx + 1) + ' / ' + dayCount : '0 / 0';
      if (sProg !== uiLast.prog) { uiLast.prog = sProg; progLabel.textContent = sProg; }
      if (hudMove) {
        var sMove = hudMoveText(ps);
        if (sMove !== uiLast.hudMove) { uiLast.hudMove = sMove; hudMove.textContent = sMove; }
      }
    }
  }
  // v17: HUD 진행 표시 — 데스크톱 `일 3 / 207 · 이동 12 / 1,113`, 모바일(≤600px) `3 / 207일 · 이동 12`
  // v28: toLocaleString을 매 프레임 부르지 않도록 값별 결과를 캐시(이동 수 n·i는 재생 내내 거의 일정)
  var fmtCommaN = { n: -1, s: '' }, fmtCommaI = { n: -1, s: '' };
  function fen(n, c) { if (c.n !== n) { c.n = n; c.s = n.toLocaleString('en-US'); } return c.s; }
  function hudMoveText(ps) {
    var dayCount = state.playDays ? state.playDays.length : 0;
    if (!ps || !ps.n || !dayCount) return '이동 0 / 0';
    if (narrowUi) return (ps.dayIdx + 1) + ' / ' + dayCount + '일 · 이동 ' + (ps.i + 1);
    return '일 ' + (ps.dayIdx + 1) + ' / ' + dayCount + ' · 이동 ' + fen(ps.i + 1, fmtCommaI) + ' / ' + fen(ps.n, fmtCommaN);
  }

  var scrubActive = false;

  // =====================================================================
  // Period
  // =====================================================================
  // v25: 데이터에 존재하는 연도 목록(구버전 캐시처럼 years가 없으면 months에서 즉시 계산)
  function dataYears(d) {
    if (!d) return [];
    if (Array.isArray(d.years) && d.years.length) return d.years;
    var ym = {};
    (d.months || []).forEach(function (mm) {
      var yk = mm.key.slice(0, 4);
      var yy = ym[yk] || (ym[yk] = { key: yk, km: 0, acts: 0, visits: 0, dayCount: 0, months: [] });
      yy.km += mm.km; yy.acts += mm.acts; yy.visits += mm.visits; yy.dayCount += mm.dayCount; yy.months.push(mm.key);
    });
    var out = Object.keys(ym).sort().map(function (k) { return ym[k]; });
    d.years = out; d.yearMap = ym;
    return out;
  }
  function yearRange(year) {
    var ys = new Date(+year, 0, 1).getTime(), ye = new Date(+year + 1, 0, 1).getTime();
    return [ys, ye];
  }
  // 기간 객체를 정규화: mode별로 상위 계층(year/month/day)을 항상 채워 UI 계층(연도>월>일)을 유지한다
  function normPeriod(period, prev) {
    var mode = (period && period.mode) || 'all';
    var out = { mode: mode, year: (period && period.year) || '', month: (period && period.month) || '', day: (period && period.day) || '' };
    if (mode === 'day') {
      if (out.day) { out.year = out.day.slice(0, 4); out.month = out.day.slice(0, 7); }
    } else if (mode === 'month') {
      if (out.month) out.year = out.month.slice(0, 4);
    } else if (mode === 'year') {
      if (!out.year) out.year = (out.month || out.day || '').slice(0, 4) || ((prev && prev.year) || '');
    }
    if (out.mode === 'day' && !out.day) out.mode = out.month ? 'month' : (out.year ? 'year' : 'all');
    if (out.mode === 'month' && !out.month) out.mode = out.year ? 'year' : 'all';
    if (out.mode === 'year' && !out.year) out.mode = 'all';
    if (out.mode === 'year') { out.month = ''; out.day = ''; }
    if (out.mode === 'month') { out.day = ''; }
    if (out.mode === 'all') { out.year = ''; out.month = ''; out.day = ''; }
    return out;
  }
  function domainFor(period) {
    var d = state.data;
    if (!d) return { t0: 0, t1: 1 };
    if (period.mode === 'day' && period.day) {
      var s = dayStartFromKey(period.day);
      var e = new Date(s);
      e.setDate(e.getDate() + 1);
      return { t0: s, t1: e.getTime() - 1 };
    } else if (period.mode === 'month' && period.month) {
      var r = monthRange(period.month);
      var t0 = Math.max(d.t0, r[0]), t1 = Math.min(d.t1, r[1] - 1);
      if (t1 > t0) return { t0: t0, t1: t1 };
    } else if (period.mode === 'year' && period.year) {
      var yr = yearRange(period.year);
      var yt0 = Math.max(d.t0, yr[0]), yt1 = Math.min(d.t1, yr[1] - 1);
      if (yt1 > yt0) return { t0: yt0, t1: yt1 };
    }
    return { t0: d.t0, t1: d.t1 };
  }

  function setPeriod(period, opts) {
    opts = opts || {};
    stopPlayback();
    camTargetZ = null;
    state.period = normPeriod(period, state.period);
    state.domain = domainFor(state.period);
    buildMoves();
    resetToStart();
    state.highlight = null;
    if (map && map.closePopup) map.closePopup();
    syncPeriodUI();
    updateSpeedHint();
    renderSidebar();
    updateTimeUI();
    if (!opts.noFit) fitPeriod();
    scheduleDraw();
  }

  function syncPeriodUI() {
    var p = state.period;
    btnAll.setAttribute('aria-pressed', p.mode === 'all' ? 'true' : 'false');
    rebuildSelects(); // v25: 연도 > 월 > 일 계층에 맞춰 옵션·선택값을 다시 채운다
    if (yearSel) {
      yearSel.value = p.year || '';
      yearSel.classList.toggle('active', !!p.year);
    }
    monthSel.value = (p.mode === 'month' || p.mode === 'day') ? (p.month || '') : '';
    monthSel.classList.toggle('active', !!(p.mode === 'month' || p.mode === 'day') && !!p.month);
    daySel.value = p.mode === 'day' ? (p.day || '') : '';
    daySel.classList.toggle('active', p.mode === 'day' && !!p.day);
    var cols = monthBars.querySelectorAll('.month-col');
    for (var i = 0; i < cols.length; i++) cols[i].setAttribute('aria-pressed', ((p.mode === 'month' || p.mode === 'day') && cols[i].getAttribute('data-month') === p.month) ? 'true' : 'false');
  }
  function updateSpeedHint() {
    // v20: 하루당 표시 시간(초) — 일반 이동은 거리 비례 분배, 나라 이동(비행·≥500km)은 3.0초 고정
    var hint = '하루 ' + state.daySec.toFixed(1) + '초 (거리 비례 · 항공·배 3.0초)';
    if (!state.moves || !state.moves.length) { speedHint.textContent = state.data ? '이동 기록 없음' : hint; return; }
    speedHint.textContent = hint;
  }
  function syncPlayButton() {
    if (!btnPlay) return;
    var n = state.moves ? state.moves.length : 0;
    btnPlay.disabled = !n;
    btnPlay.title = n ? '재생 / 일시정지 (Space)' : '이 기간에는 이동 기록이 없어요';
    if (!n && state.playing) stopPlayback();
  }
  // v17: 스테퍼 표시값(항상 소수 1자리 + '초')과 한계값 버튼 비활성 상태를 반영
  function updateSpeedButtons() {
    if (speedValue) speedValue.textContent = state.daySec.toFixed(1) + '초';
    if (secDown) secDown.disabled = dayTenths <= DAY_TENTHS_MIN;
    if (secUp) secUp.disabled = dayTenths >= DAY_TENTHS_MAX;
    var grp = document.querySelector('.ctrl-group.speed');
    if (grp) grp.setAttribute('aria-label', '재생 속도 — 하루당 ' + state.daySec.toFixed(1) + '초');
  }
  // v18: 정수 텐스(1~100)를 적용 — 현재 이동·진행률을 유지한 채 하루 거리 비례 분배 dur를 다시 계산한다
  function applyDayTenths(t) {
    t = clampDayTenths(t);
    dayTenths = t;
    var sec = t / 10;
    var ps = playState();
    state.daySec = sec;
    state.moveSec = sec; // 호환용 별칭
    state.speed = 2 / sec; // 카메라 프로파일용 파생 배율
    buildMoves();
    if (state.moves.length && ps.i >= 0) {
      var m = state.moves[Math.min(ps.i, state.moves.length - 1)];
      state.playPos = m.start + m.dur * ps.frac;
      state.t = m.T0 + (m.T1 - m.T0) * ps.frac;
      if (state.playPos >= state.totalPlay - 0.0001 && state.playEndT > state.t) state.t = state.playEndT;
    } else { state.playPos = 0; }
    camTargetZ = null;
    try { window.localStorage.setItem(DAY_SEC_KEY, String(sec)); } catch (e) {}
    updateSpeedButtons();
    updateSpeedHint();
    updateTimeUI();
  }
  // v17: 초 단위 값(예: 1, 0.7)을 0.1초 단위로 반올림해 적용 (기존 호출·테스트 훅 호환)
  function setDaySec(sec) {
    var v = parseFloat(sec);
    if (!isFinite(v)) v = DAY_TENTHS_DEFAULT / 10;
    applyDayTenths(Math.round(v * 10));
  }
  // v17: 스테퍼 한 번에 0.1초씩 증감 (dir: -1 = 줄이기, +1 = 늘리기). 한계값이면 false
  function stepDaySec(dir) {
    var d = dir > 0 ? 1 : dir < 0 ? -1 : 0;
    var next = clampDayTenths(dayTenths + d);
    if (next === dayTenths) return false;
    applyDayTenths(next);
    return true;
  }
  var setMoveSec = setDaySec;     // v14 테스트 훅 호환
  var stepMoveSec = stepDaySec;   // v14 테스트 훅 호환
  // v14: 스테퍼 버튼 — 탭 1회 0.1초 증감, 꾹 누르면 400ms 뒤 85ms 간격으로 연속 증감
  var STEP_LONG_DELAY_MS = 400, STEP_REPEAT_MS = 85;
  var stepPress = null, suppressStepClickBtn = null, suppressStepClickTimer = 0;
  function stopStepPress() {
    if (!stepPress) return;
    if (stepPress.delayTimer) clearTimeout(stepPress.delayTimer);
    if (stepPress.repeatTimer) clearInterval(stepPress.repeatTimer);
    stepPress = null;
  }
  function releaseStepPress() {
    if (!stepPress) return;
    var wasLong = stepPress.longFired, btn = stepPress.btn;
    stopStepPress();
    if (wasLong) {
      // 꾹 누르기로 이미 증감했으므로 pointerup 뒤 따라오는 click 한 번은 중복으로 보고 무시
      suppressStepClickBtn = btn;
      if (suppressStepClickTimer) clearTimeout(suppressStepClickTimer);
      suppressStepClickTimer = setTimeout(function () { suppressStepClickBtn = null; suppressStepClickTimer = 0; }, 450);
    }
  }
  function cancelStepPress() { stopStepPress(); }
  function bindStepButton(btn, dir) {
    if (!btn) return;
    btn.addEventListener('pointerdown', function (e) {
      if (btn.disabled || (e.pointerType === 'mouse' && e.button !== 0)) return;
      stopStepPress();
      var press = { dir: dir, btn: btn, delayTimer: 0, repeatTimer: 0, longFired: false };
      stepPress = press;
      press.delayTimer = setTimeout(function () {
        press.delayTimer = 0;
        if (stepPress !== press) return;
        press.longFired = true;
        if (!stepDaySec(dir)) { stopStepPress(); return; }
        press.repeatTimer = setInterval(function () {
          if (stepPress !== press) return;
          if (!stepDaySec(dir) || btn.disabled) stopStepPress(); // 한계값 도달 시 반복 정지
        }, STEP_REPEAT_MS);
      }, STEP_LONG_DELAY_MS);
    });
    btn.addEventListener('pointerleave', function () { if (stepPress && stepPress.btn === btn) stopStepPress(); });
    btn.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    btn.addEventListener('click', function (e) {
      if (suppressStepClickBtn === btn) {
        suppressStepClickBtn = null;
        if (suppressStepClickTimer) { clearTimeout(suppressStepClickTimer); suppressStepClickTimer = 0; }
        e.preventDefault();
        return;
      }
      stepDaySec(dir);
    });
  }


  // v17: 실제로 화면에 그려지는 모든 동선(이동별 pts 구간 + 방문 좌표)을 한 화면에 담는 경도 창을 계산한다.
  // 이동 하나는 drawCanvas에서 통째로 shiftFor(midLng)만큼 ±360 옮겨 그리므로, 점별 최소 원호가 아니라
  // "이동별로 통째로 같은 복사본에 놓인 구간"들의 합집합 폭이 가장 작아지는 중심 경도를 찾는다.
  // (날짜변경선을 넘는 비행이 있어도 활동이 잘리지 않고 한 화면에 들어온다)
  function routeDrawBounds() {
    var d = state.data, dom = state.domain, i;
    if (!d) return null;
    var minLat = 90, maxLat = -90, arcs = [], actArcs = [];
    function addArc(lo, hi, latLo, latHi, firstLng, lastLng) {
      if (!isFinite(lo) || !isFinite(hi)) return null;
      if (hi < lo) { var t = lo; lo = hi; hi = t; }
      var it = { lo: lo, hi: hi, mid: (lo + hi) / 2, first: firstLng, last: lastLng };
      arcs.push(it);
      if (latLo < minLat) minLat = latLo;
      if (latHi > maxLat) maxLat = latHi;
      return it;
    }
    var acts = d.activities || [];
    for (i = 0; i < acts.length; i++) {
      var a = acts[i];
      if (a.t1 <= dom.t0 || a.t0 >= dom.t1) continue;
      var pts = a.pts || [];
      var fl = pts.length ? pts[0][1] : a.minLng;
      var ll = pts.length ? pts[pts.length - 1][1] : a.maxLng;
      var it = addArc(a.minLng, a.maxLng, a.minLat, a.maxLat, fl, ll);
      if (it) actArcs.push(it);
    }
    var visits = d.visits || [];
    for (i = 0; i < visits.length; i++) {
      var v = visits[i];
      if (v.t1 <= dom.t0 || v.t0 >= dom.t1) continue;
      addArc(v.lng, v.lng, v.lat, v.lat, v.lng, v.lng);
    }
    if (!arcs.length) return null;
    function evalC(C) {
      var umin = Infinity, umax = -Infinity;
      for (var k = 0; k < arcs.length; k++) {
        var it = arcs[k];
        var s = Math.round((C - it.mid) / 360) * 360;
        var lo = it.lo + s, hi = it.hi + s;
        if (lo < umin) umin = lo;
        if (hi > umax) umax = hi;
      }
      // 연속된 이동이 같은 장소에서 이어지는데 복사본이 360° 어긋나는 '끊김'을 센다(먼저 최소화)
      var breaks = 0;
      for (var k2 = 1; k2 < actArcs.length; k2++) {
        var p = actArcs[k2 - 1], q = actArcs[k2];
        var sp = Math.round((C - p.mid) / 360) * 360, sq = Math.round((C - q.mid) / 360) * 360;
        if (Math.abs((q.first + sq) - (p.last + sp)) > 180) breaks++;
      }
      var req = 2 * Math.max(C - umin, umax - C); // 중심 C에서 화면 양쪽으로 필요한 대칭 폭
      return { umin: umin, umax: umax, span: umax - umin, breaks: breaks, req: req, score: breaks * 1e6 + req };
    }
    function norm(c) { while (c > 180) c -= 360; while (c < -180) c += 360; return c; }
    var bestC = 0, best = null, j;
    // 후보 중심: 각 이동 중심 경도·±180 경계 주변을 1주기 안에서 모두 시험(경계 바로 양쪽도 포함)
    var cands = [0];
    for (j = 0; j < arcs.length; j++) {
      var m = arcs[j].mid;
      cands.push(norm(m), norm(m + 0.05), norm(m - 0.05), norm(m + 180), norm(m + 180.05), norm(m + 179.95));
    }
    for (j = 0; j < cands.length; j++) {
      var r = evalC(cands[j]);
      if (!best || r.score < best.score - 1e-9) { best = r; bestC = cands[j]; }
    }
    // 최선의 복사본 배치가 유지되는 중심 구간 안에서 합집합 한가운데에 가장 가깝게 보정
    var low = -Infinity, high = Infinity;
    for (j = 0; j < arcs.length; j++) {
      var itx = arcs[j], sx = Math.round((bestC - itx.mid) / 360);
      var loB = itx.mid + (sx - 0.5) * 360, hiB = itx.mid + (sx + 0.5) * 360;
      if (loB > low) low = loB;
      if (hiB < high) high = hiB;
    }
    var desired = (best.umin + best.umax) / 2;
    var C = Math.min(Math.max(desired, low + 1e-3), high - 1e-3);
    var rr = evalC(C);
    var k2n = Math.floor((C + 180) / 360); // 중심 경도를 [-180,180) 안으로
    if (k2n !== 0) { C -= k2n * 360; rr.umin -= k2n * 360; rr.umax -= k2n * 360; }
    return { minLat: minLat, maxLat: maxLat, minLng: rr.umin, maxLng: rr.umax, centerLng: C, span: rr.span };
  }

  function fitPeriod() {
    var b = routeDrawBounds();
    if (!b || !map) return;
    camTargetZ = null;
    camDriving = true;
    if (b.maxLat - b.minLat < 0.0008 && b.maxLng - b.minLng < 0.0008) {
      map.setView([b.minLat, b.minLng], Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), 15 - ZOOM_OUT)), { animate: false });
    } else {
      var cLng = b.centerLng;
      var halfLng = Math.max(cLng - b.minLng, b.maxLng - cLng);
      var bounds = L.latLngBounds([b.minLat, cLng - halfLng], [b.maxLat, cLng + halfLng]);
      var fitZ = map.getBoundsZoom(bounds, false, L.point(92, 92)); // padding [46,46] 상하좌우 합
      var z = Math.min(15, isFinite(fitZ) ? fitZ : map.getZoom());
      z = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), z - ZOOM_OUT)); // ZOOM_OUT만큼 맞춤 줌 이동
      var center = map.unproject(map.project(bounds.getSouthWest(), z).add(map.project(bounds.getNorthEast(), z)).divideBy(2), z);
      map.setView(center, z, { animate: false });
    }
    camDriving = false;
  }

  function stepDay(dir) {
    if (!state.data) return;
    var days = state.data.days;
    if (!days.length) return;
    if (state.period.mode === 'day') {
      var idx = -1;
      for (var i = 0; i < days.length; i++) if (days[i].key === state.period.day) { idx = i; break; }
      if (idx < 0) idx = Math.max(0, lastWithKey(days, fmtDayKey(state.t)));
      var ni = idx + dir;
      if (ni < 0 || ni >= days.length) { toast(dir < 0 ? '이전 기록 날짜가 없어요' : '다음 기록 날짜가 없어요'); return; }
      setPeriod({ mode: 'day', day: days[ni].key });
      return;
    }
    stopPlayback();
    var dom = state.domain;
    var curMid = midnightOf(state.t);
    var target = null;
    if (dir > 0) {
      for (var j = 0; j < days.length; j++) {
        var ds = dayStartFromKey(days[j].key);
        if (ds > curMid && ds < dom.t1) { target = ds; break; }
      }
      if (target === null && state.t < dom.t1) target = dom.t1;
      if (target === null) { toast('마지막 기록이에요'); return; }
    } else {
      for (var k = days.length - 1; k >= 0; k--) {
        var ds2 = dayStartFromKey(days[k].key);
        if (ds2 < curMid && ds2 >= dom.t0) { target = ds2; break; }
      }
      if (target === null && state.t > dom.t0) target = dom.t0;
      if (target === null) { toast('처음 기록이에요'); return; }
    }
    seekToTime(Math.max(dom.t0, Math.min(dom.t1, target)));
    trailPts.length = 0;
    snapCameraToCursor(); // v21: 이전/다음 기록 날짜 이동 시 해당 위치로 즉시 동기화
    updateTimeUI();
    scheduleDraw();
  }
  function lastWithKey(days, key) {
    var idx = 0;
    for (var i = 0; i < days.length; i++) if (days[i].key <= key) idx = i;
    return idx;
  }

  // =====================================================================
  // Sidebar rendering
  // =====================================================================
  function periodText() {
    var p = state.period, d = state.data;
    if (p.mode === 'year') return p.year + '년';
    if (p.mode === 'month') { var q = p.month.split('-'); return q[0] + '년 ' + (+q[1]) + '월'; }
    if (p.mode === 'day') return fmtDateFull(dayStartFromKey(p.day));
    var a = new Date(d.t0), b = new Date(d.t1);
    return a.getFullYear() + '.' + (a.getMonth() + 1) + '.' + a.getDate() + ' – ' + (b.getMonth() + 1) + '.' + b.getDate();
  }
  function periodSpanDays() {
    var p = state.period;
    if (p.mode === 'day') return 1;
    if (p.mode === 'month') { var r = monthRange(p.month); return Math.round((r[1] - r[0]) / DAY); }
    if (p.mode === 'year') { var yr = yearRange(p.year); return Math.round((yr[1] - yr[0]) / DAY); }
    return Math.max(1, Math.round((midnightOf(state.data.t1) - midnightOf(state.data.t0)) / DAY) + 1);
  }

  function computeStats() {
    var d = state.data, dom = state.domain, hidden = state.hidden;
    var actCount = 0, km = 0, vis = 0, clusterSet = {}, hiddenCount = 0;
    for (var i = 0; i < d.activities.length; i++) {
      var a = d.activities[i];
      if (a.t1 <= dom.t0 || a.t0 >= dom.t1) continue;
      if (hidden[a.mode]) { hiddenCount++; continue; }
      actCount++; km += a.dist;
    }
    for (i = 0; i < d.visits.length; i++) {
      var v = d.visits[i];
      if (v.t1 <= dom.t0 || v.t0 >= dom.t1) continue;
      vis++; clusterSet[v.cluster.id] = 1;
    }
    var recDays = 0;
    for (i = 0; i < d.days.length; i++) {
      var ds = d.days[i].dateMs;
      if (ds + DAY > dom.t0 && ds < dom.t1) recDays++;
    }
    if (state.period.mode === 'day') recDays = Math.min(recDays, 1);
    return { actCount: actCount, km: km, vis: vis, clusters: Object.keys(clusterSet).length, recDays: recDays, hiddenCount: hiddenCount };
  }

  function addStat(value, unit, label) {
    var el = document.createElement('div');
    el.className = 'stat';
    var b = document.createElement('b');
    b.textContent = value;
    if (unit) { var s = document.createElement('small'); s.textContent = unit; b.appendChild(s); }
    var sp = document.createElement('span'); sp.textContent = label;
    el.appendChild(b); el.appendChild(sp);
    statGrid.appendChild(el);
  }

  function renderSidebar() {
    if (!state.data) return;
    var d = state.data, dom = state.domain, per = state.period;
    periodLabel.textContent = periodText();
    var ps = computeStats();

    // ---- 개요 ----
    statGrid.textContent = '';
    addStat(fmtKm(ps.km), 'km', '총 이동 거리' + (ps.hiddenCount ? ' · 필터' : ''));
    addStat(String(periodSpanDays()), '일', '기간');
    addStat(String(ps.recDays), '일', '기록 일수');
    addStat(String(ps.actCount), '건', '활동');
    addStat(String(ps.vis), '회', '방문');
    addStat(String(ps.clusters), '곳', '방문지');

    // ---- 이동수단 막대 ----
    modeBars.textContent = '';
    var counts = {}, maxC = 0, totalC = 0;
    for (var i = 0; i < d.activities.length; i++) {
      var a = d.activities[i];
      if (a.t1 <= dom.t0 || a.t0 >= dom.t1) continue;
      counts[a.mode] = (counts[a.mode] || 0) + 1; totalC++;
    }
    var kmByMode = {}, modeOrder = [];
    for (i = 0; i < d.activities.length; i++) {
      var a2 = d.activities[i];
      if (a2.t1 <= dom.t0 || a2.t0 >= dom.t1) continue;
      kmByMode[a2.mode] = (kmByMode[a2.mode] || 0) + a2.dist;
    }
    MODES.forEach(function (m) { if (counts[m.id]) { modeOrder.push(m.id); if (counts[m.id] > maxC) maxC = counts[m.id]; } });
    if (!modeOrder.length) {
      var empty = document.createElement('p'); empty.className = 'bars-empty'; empty.textContent = '이 기간에는 이동 기록이 없어요.'; modeBars.appendChild(empty);
    }
    modeOrder.forEach(function (id) {
      var md = MODE_MAP[id];
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'bar-row'; b.setAttribute('data-mode', id);
      b.setAttribute('aria-pressed', state.hidden[id] ? 'false' : 'true');
      b.title = md.label + ' ' + counts[id] + '건 · ' + fmtKm(kmByMode[id] || 0) + ' km — 눌러서 지도에서 숨기기/보이기';
      var lab = document.createElement('span'); lab.className = 'bar-label';
      var dot = document.createElement('i'); dot.style.background = md.color; lab.appendChild(dot); lab.appendChild(document.createTextNode(md.label));
      var track = document.createElement('span'); track.className = 'bar-track';
      var fill = document.createElement('span'); fill.className = 'bar-fill';
      fill.style.width = Math.max(3, Math.round(counts[id] / maxC * 100)) + '%';
      fill.style.background = md.color;
      track.appendChild(fill);
      var val = document.createElement('span'); val.className = 'bar-val';
      var vb = document.createElement('b'); vb.textContent = counts[id]; val.appendChild(vb);
      val.appendChild(document.createTextNode(' · ' + fmtKm(kmByMode[id] || 0) + 'km'));
      b.appendChild(lab); b.appendChild(track); b.appendChild(val);
      b.addEventListener('click', function () {
        if (state.outro) stopPlayback(); // v17: 아웃트로 중 이동수단 필터 변경 → 즉시 취소
        if (state.hidden[id]) delete state.hidden[id]; else state.hidden[id] = true;
        renderSidebar(); renderLegend(); scheduleDraw();
      });
      modeBars.appendChild(b);
    });
    $('btnModeAll').style.visibility = Object.keys(state.hidden).length ? 'visible' : 'hidden';

    // ---- 월별 막대 (v25: 선택한 연도가 있으면 그 해의 월만) ----
    monthBars.textContent = '';
    var maxM = 0;
    var barMonths = d.months.filter(function (mm) { return !per.year || mm.key.slice(0, 4) === per.year; });
    barMonths.forEach(function (mm) { if (mm.km > maxM) maxM = mm.km; });
    var multiYear = barMonths.length && barMonths[0].key.slice(0, 4) !== barMonths[barMonths.length - 1].key.slice(0, 4);
    barMonths.forEach(function (mm) {
      var col = document.createElement('button');
      col.type = 'button'; col.className = 'month-col'; col.setAttribute('data-month', mm.key);
      col.setAttribute('aria-pressed', ((per.mode === 'month' || per.mode === 'day') && per.month === mm.key) ? 'true' : 'false');
      col.setAttribute('aria-label', mm.key + ' ' + fmtKm(mm.km) + ' km');
      col.title = mm.key + ' · ' + fmtKm(mm.km) + ' km · 활동 ' + mm.acts + '건 · ' + mm.dayCount + '일 기록';
      var mv = document.createElement('span'); mv.className = 'm-val'; mv.textContent = fmtKmShort(mm.km);
      var mt = document.createElement('span'); mt.className = 'm-track';
      var mb = document.createElement('span'); mb.className = 'm-bar';
      mb.style.height = Math.max(4, Math.round(mm.km / (maxM || 1) * 100)) + '%';
      mt.appendChild(mb);
      var ml = document.createElement('span'); ml.className = 'm-lab';
      ml.textContent = multiYear ? mm.key.slice(2, 4) + '.' + (+mm.key.slice(5)) : (+mm.key.slice(5)) + '월';
      col.appendChild(mv); col.appendChild(mt); col.appendChild(ml);
      col.addEventListener('click', function () {
        if ((state.period.mode === 'month' || state.period.mode === 'day') && state.period.month === mm.key) {
          // 같은 월을 다시 누르면 한 단계 위(연도)로, 연도가 없으면 전체로
          if (state.period.year) setPeriod({ mode: 'year', year: state.period.year }); else setPeriod({ mode: 'all' });
        } else setPeriod({ mode: 'month', month: mm.key });
      });
      monthBars.appendChild(col);
    });

    renderTopPlaces();
    renderDayList();
  }

  function renderTopPlaces() {
    topPlaces.textContent = '';
    var d = state.data;
    if (topPlacesMode) topPlacesMode.textContent = state.homeExcluded ? '(집 제외)' : '(집 포함)';
    var homeHint = $('homeExcludeHint');
    if (homeHint) homeHint.textContent = state.homeExcluded
      ? '집을 빼고 실제로 다녀온 곳만 보여줘요. 이동 경로는 그대로예요. · 100m 기준'
      : '집을 포함해 자주 간 곳 Top 10이에요. · 100m 기준';
    if (btnHomeExclude) {
      btnHomeExclude.setAttribute('aria-pressed', state.homeExcluded ? 'true' : 'false');
      btnHomeExclude.textContent = state.homeExcluded ? '집 제외' : '집 포함';
      btnHomeExclude.title = state.homeExcluded ? '집(Home) 방문지를 목록과 지도에서 숨기는 중 — 눌러서 다시 보기' : '집(Home) 방문지까지 보이는 중 — 눌러서 숨기기';
    }
    var list = visibleClusters().slice(0, 10);
    if (!list.length) {
      var p = document.createElement('li'); p.className = 'place-empty';
      p.textContent = d.clusters.length ? '집 말고는 방문 기록이 없어요. 집 포함으로 다시 볼 수 있어요.' : '방문 기록이 없어요.';
      topPlaces.appendChild(p); return;
    }
    list.forEach(function (c, idx) {
      var li = document.createElement('li'); li.className = 'place-item'; li.setAttribute('data-cluster', String(c.id));
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'place-row'; b.setAttribute('data-cluster', String(c.id));
      if (state.highlight && state.highlight.id === c.id) b.setAttribute('aria-current', 'true');
      b.title = c.label + ' — 눌러서 지도에서 확대';
      var rank = document.createElement('span'); rank.className = 'place-rank'; rank.textContent = String(idx + 1);
      var nm = document.createElement('span'); nm.className = 'place-name';
      var strong = document.createElement('strong'); strong.textContent = c.label;
      var small = document.createElement('small');
      // v28: 320px 폭에서는 '최근 12월 30일' 대신 '12.30'으로 줄여 잘림 방지
      small.textContent = narrowPlaceUi ? ('총 ' + fmtDur(c.totalMs) + ' · ' + fmtDateShortDot(c.lastT)) : ('총 ' + fmtDur(c.totalMs) + ' · 최근 ' + fmtDateShort(c.lastT));
      nm.appendChild(strong); nm.appendChild(small);
      var cnt = document.createElement('span'); cnt.className = 'place-count';
      var cb = document.createElement('b'); cb.textContent = c.count; cnt.appendChild(cb); cnt.appendChild(document.createTextNode('회'));
      b.appendChild(rank); b.appendChild(nm); b.appendChild(cnt);
      b.addEventListener('click', function () { focusCluster(c); });
      li.appendChild(b);

      // v12: 집(Home) 태그 또는 수동 '집으로 숨기기' 버튼
      var ck = clusterKey(c);
      var manual = !!state.manualHomes[ck];
      if (c.isHome && !manual) {
        var tag = document.createElement('span'); tag.className = 'place-home-tag'; tag.textContent = '집';
        tag.title = '집(Home)으로 판별된 곳 — [집 제외] 중에는 목록·지도에서 숨김';
        li.appendChild(tag);
      } else if (manual) {
        var hb2 = document.createElement('button'); hb2.type = 'button'; hb2.className = 'place-home-btn is-on';
        hb2.textContent = '숨김 해제'; hb2.title = '집으로 숨긴 것을 해제';
        hb2.addEventListener('click', function () {
          delete state.manualHomes[ck]; saveHomePrefs(); renderTopPlaces(); scheduleDraw();
        });
        li.appendChild(hb2);
      } else {
        var hb = document.createElement('button'); hb.type = 'button'; hb.className = 'place-home-btn';
        hb.textContent = '집으로 숨기기'; hb.title = '이 곳을 집으로 표시 — [집 제외]일 때 목록·지도에서 숨김';
        hb.addEventListener('click', function () {
          state.manualHomes[ck] = 1; saveHomePrefs(); renderTopPlaces(); scheduleDraw();
          toast('집으로 표시했어요 — [집 제외]일 때 숨겨요');
        });
        li.appendChild(hb);
      }
      topPlaces.appendChild(li);
    });
  }

  function renderDayList() {
    dayList.textContent = '';
    var d = state.data, dom = state.domain;
    var days = d.days.filter(function (dd) { return (dd.dateMs + DAY > dom.t0 && dd.dateMs < dom.t1) || (state.period.mode === 'day' && dd.key === state.period.day); });
    dayCount.textContent = '기록 ' + days.length + '일';
    days.forEach(function (dd) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'day-row'; b.setAttribute('data-day', dd.key);
      if (dd.key === state.activeDay) b.classList.add('active');
      var dt = new Date(dd.dateMs);
      var dd1 = document.createElement('span'); dd1.className = 'day-date';
      dd1.appendChild(document.createTextNode((dt.getMonth() + 1) + '월 ' + dt.getDate() + '일'));
      var sm = document.createElement('small'); sm.textContent = WD[dt.getDay()]; dd1.appendChild(sm);
      var meta = document.createElement('span'); meta.className = 'day-meta';
      meta.textContent = '활동 ' + dd.acts + ' · 방문 ' + dd.visits + (dd.clusterCount ? ' · ' + dd.clusterCount + '곳' : '');
      var km = document.createElement('span'); km.className = 'day-km'; km.textContent = fmtKm(dd.km) + ' km';
      b.appendChild(dd1); b.appendChild(meta); b.appendChild(km);
      b.addEventListener('click', function () { setPeriod({ mode: 'day', day: dd.key }); });
      dayList.appendChild(b);
    });
    syncActiveDay(true);
  }

  var lastActiveDayShown = '';
  function syncActiveDay(force) {
    if (!state.period) return;
    var key = fmtDayKey(state.t);
    if (state.period.mode === 'day') key = state.period.day;
    if (!force && key === lastActiveDayShown) { state.activeDay = key; return; }
    lastActiveDayShown = key; state.activeDay = key;
    var prev = dayList.querySelector('.day-row.active');
    if (prev) prev.classList.remove('active');
    var cur = dayList.querySelector('.day-row[data-day="' + key + '"]');
    if (cur) cur.classList.add('active');
  }

  function renderLegend() {
    legend.textContent = '';
    var d = state.data;
    if (!d) return;
    MODES.forEach(function (m) {
      if (!d.modeStats[m.id] || !d.modeStats[m.id].count) return;
      if (state.hidden[m.id]) return;
      var s = document.createElement('span');
      var ic = document.createElement('i'); ic.style.background = m.color; s.appendChild(ic);
      s.appendChild(document.createTextNode(m.label));
      legend.appendChild(s);
    });
  }

  function rebuildSelects() {
    var d = state.data;
    if (!d) return;
    var p = state.period || { mode: 'all', year: '', month: '', day: '' };
    var years = dataYears(d);
    var multiYear = years.length > 1;
    var selYear = p.year || '';
    var selMonth = p.month || '';
    // 연도 (단일 연도 데이터도 항상 표시)
    if (yearSel) {
      yearSel.textContent = '';
      var y0 = document.createElement('option'); y0.value = ''; y0.textContent = '연도별'; yearSel.appendChild(y0);
      years.forEach(function (yy) {
        var o = document.createElement('option'); o.value = yy.key;
        o.textContent = yy.key + '년';
        o.title = yy.key + '년 · ' + fmtKm(yy.km) + ' km · 활동 ' + yy.acts + '건 · ' + yy.dayCount + '일 기록';
        yearSel.appendChild(o);
      });
    }
    // 월 (선택한 연도에 속한 월만)
    monthSel.textContent = '';
    var o0 = document.createElement('option'); o0.value = ''; o0.textContent = '월별'; monthSel.appendChild(o0);
    d.months.forEach(function (mm) {
      if (selYear && mm.key.slice(0, 4) !== selYear) return;
      var o = document.createElement('option'); o.value = mm.key;
      o.textContent = (selYear || !multiYear) ? ((+mm.key.slice(5)) + '월') : (mm.key.slice(0, 4) + '년 ' + (+mm.key.slice(5)) + '월');
      monthSel.appendChild(o);
    });
    // 일 (선택한 연·월에 속한 날만 — 월을 고르기 전에는 그 해의 날)
    daySel.textContent = '';
    var o1 = document.createElement('option'); o1.value = ''; o1.textContent = '일별'; daySel.appendChild(o1);
    d.days.forEach(function (dd) {
      if (selYear && dd.key.slice(0, 4) !== selYear) return;
      if (selMonth && dd.key.slice(0, 7) !== selMonth) return;
      var dt = new Date(dd.dateMs);
      var o = document.createElement('option'); o.value = dd.key;
      var prefix = (selYear || !multiYear) ? '' : (dd.key.slice(2, 4) + '.');
      o.textContent = prefix + (dt.getMonth() + 1) + '/' + dt.getDate() + ' (' + WD[dt.getDay()] + ')';
      daySel.appendChild(o);
    });
  }

  // =====================================================================
  // Cluster focus / popup
  // =====================================================================
  function focusCluster(c) {
    state.highlight = c;
    var rows = topPlaces.querySelectorAll('.place-row');
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].getAttribute('data-cluster') === String(c.id)) rows[i].setAttribute('aria-current', 'true');
      else rows[i].removeAttribute('aria-current');
    }
    if (map) {
      map.flyTo([c.lat, c.lng], Math.max(map.getZoom(), 15.5 - ZOOM_OUT), { duration: 0.9 });
      var el = document.createElement('div');
      el.className = 'cluster-pop';
      var h = document.createElement('h4'); h.textContent = c.label; el.appendChild(h);
      function row(label, value) {
        var r = document.createElement('div'); r.className = 'cp-row';
        var a = document.createElement('span'); a.textContent = label;
        var b = document.createElement('b'); b.textContent = value;
        r.appendChild(a); r.appendChild(b); el.appendChild(r);
      }
      row('방문', c.count + '회');
      row('머문 시간', fmtDur(c.totalMs));
      row('처음', fmtDateShort(c.firstT));
      row('마지막', fmtDateShort(c.lastT));
      row('좌표', c.lat.toFixed(4) + ', ' + c.lng.toFixed(4));
      var foot = document.createElement('div');
      foot.style.cssText = 'margin-top:6px;font-size:11px;color:#8fa0b6';
      foot.textContent = '100m 안의 방문 ' + c.visits.length + '건을 한 곳으로 묶었어요.';
      el.appendChild(foot);
      L.popup({ className: 'cluster-pop-wrap', closeButton: true, offset: [0, -6], maxWidth: 260 })
        .setLatLng([c.lat, c.lng]).setContent(el).openOn(map);
    }
    scheduleDraw();
  }

  // =====================================================================
  // Data apply
  // =====================================================================
  function updateBadge() {
    if (state.source === 'demo') {
      dataBadge.textContent = '데모 데이터 · 가상의 세계 일주 여행';
      dataBadge.classList.add('demo');
      dataBadge.title = '실제 기록이 아닌 가상의 샘플입니다 (서울→도쿄→방콕→두바이→파리→런던→뉴욕→샌프란시스코→서울). [내 파일 올리기]로 내 Timeline.json을 올려 보세요.';
    } else {
      dataBadge.textContent = state.fileName + ' · ' + (state.fileBytes / 1048576).toFixed(1) + ' MB · ' + Math.round(state.parseMs) + (state.restored ? ' ms 복원' : ' ms 분석');
      dataBadge.classList.remove('demo');
      dataBadge.title = '브라우저 안에서만 분석했습니다. 서버로 전송된 내용은 없습니다.';
    }
  }

  function applyDataset(data, meta, ms, seq) {
    if (seq !== undefined && seq !== loadSeq) return; // 더 최신 로드가 시작됨 — 오래된 결과 무시
    // v22: 새 데이터가 열리면 열려 있던 공유 카드·릴스·캐시를 정리
    if (shareState.open) closeShareCard();
    if (reel.status === 'recording') cancelReel(true);
    clearReelPreview();
    if (shareState.url) { try { URL.revokeObjectURL(shareState.url); } catch (eS) {} shareState.url = ''; }
    shareState.cardKey = ''; shareState.blob = null; shareState.canvas = null; shareState.blobBytes = 0; shareState.model = null; shareState.reelPreview = false;
    shareTileBg = { key: '', canvas: null, usedTiles: false, tileCount: 0 };
    if (reel.status !== 'recording') { reel.status = 'idle'; reel.progress = 0; if (btnReel) updateReelUi('idle'); }
    state.data = data;
    state.source = meta.source;
    state.fileName = meta.fileName || '';
    state.fileBytes = meta.fileBytes || 0;
    state.parseMs = ms || 0;
    state.restored = !!meta.restored; // v16: 캐시 자동 복원 표시 (파일 업로드·데모는 false)
    state.hidden = {};
    state.highlight = null;
    state.activeDay = ''; lastActiveDayShown = '';
    if (meta.source === 'demo') setUploadNote('', '');
    if (map && map.closePopup) map.closePopup();
    rebuildSelects();
    renderLegend();
    updateBadge();
    setPeriod({ mode: 'all', month: '', day: '' });
    // 첫 화면: 전체 범위로 맞추고 커서가 어디 있는지 보이도록 시작점으로
    updateTimeUI();
    scheduleDraw();
  }

  function showProgress(show, frac, text) {
    loadProgress.hidden = !show;
    if (typeof frac === 'number') loadBarFill.style.width = Math.round(Math.max(0, Math.min(1, frac)) * 100) + '%';
    if (text) loadText.textContent = text;
  }

  // 업로드 결과/오류를 토스트(3초) 말고 드로어 안에 계속 보이게 남긴다
  function setUploadNote(kind, text) {
    if (!uploadNote) return;
    if (!kind || !text) { uploadNote.hidden = true; uploadNote.textContent = ''; uploadNote.className = 'upload-note'; return; }
    uploadNote.hidden = false;
    uploadNote.className = 'upload-note ' + kind;
    uploadNote.textContent = text;
  }

  function describeBytes(n) {
    if (typeof n !== 'number' || !isFinite(n)) return '';
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
    if (n >= 1024) return Math.round(n / 1024) + ' KB';
    return n + ' B';
  }

  // 일부 안드로이드 WebView는 File.text()가 없거나 실패한다 → FileReader로 한 번 더 시도
  function readFileText(file) {
    if (file && typeof file.text === 'function') {
      return file.text().catch(function () { return readFileWithReader(file); });
    }
    return readFileWithReader(file);
  }
  function readFileWithReader(file) {
    return new Promise(function (resolve, reject) {
      try {
        var fr = new FileReader();
        fr.onload = function () { resolve(String(fr.result == null ? '' : fr.result)); };
        fr.onerror = function () { reject(new Error('파일을 읽지 못했어요')); };
        fr.onabort = function () { reject(new Error('파일 읽기가 중단됐어요')); };
        fr.readAsText(file);
      } catch (e) { reject(new Error('파일을 읽지 못했어요')); }
    });
  }
  // v30: UTF-16/BOM 파일 대비 — ArrayBuffer를 보고 인코딩을 판별해 디코딩한다(텍스트가 깨졌을 때만 사용)
  function decodeTimelineBuffer(buf) {
    var u8 = new Uint8Array(buf);
    var enc = 'utf-8';
    if (u8.length >= 2 && u8[0] === 0xFF && u8[1] === 0xFE) enc = 'utf-16le';
    else if (u8.length >= 2 && u8[0] === 0xFE && u8[1] === 0xFF) enc = 'utf-16be';
    var text;
    if (typeof TextDecoder === 'function') text = new TextDecoder(enc).decode(u8);
    else { text = ''; for (var i = 0; i < u8.length; i++) text += String.fromCharCode(u8[i]); enc = 'binary'; }
    return { text: text, enc: enc };
  }
  function readFileArrayBuffer(file) {
    return new Promise(function (resolve, reject) {
      try {
        var fr = new FileReader();
        fr.onload = function () { resolve(fr.result); };
        fr.onerror = function () { reject(new Error('파일을 읽지 못했어요')); };
        fr.onabort = function () { reject(new Error('파일 읽기가 중단됐어요')); };
        fr.readAsArrayBuffer(file);
      } catch (e) { reject(new Error('파일을 읽지 못했어요')); }
    });
  }

  function processTimelineText(text, meta, seq) {
    if (seq === undefined) seq = ++loadSeq;
    var t0 = performance.now();
    return (async function () {
      showProgress(true, 0.06, 'Timeline.json 구조 찾는 중…');
      await nextFrame();
      if (seq !== loadSeq) return 0;
      var parsed = parseTimelineText(text, meta);
      showProgress(true, 0.3, (parsed.label && parsed.label !== 'semanticSegments' ? parsed.label : 'semanticSegments') + ' ' + parsed.segments.length.toLocaleString('en-US') + '개 발견 · rawSignals는 건너뜁니다');
      await nextFrame();
      if (seq !== loadSeq) return 0;
      var data = await buildDataset(parsed, function (frac, done, total) {
        if (seq !== loadSeq) return;
        showProgress(true, 0.3 + frac * 0.55, '세그먼트 분석 중… ' + done.toLocaleString() + ' / ' + total.toLocaleString());
      });
      if (seq !== loadSeq) return 0;
      showProgress(true, 0.92, '경로·방문지 그리는 중…');
      await nextFrame();
      if (seq !== loadSeq) return 0;
      var ms = performance.now() - t0;
      applyDataset(data, meta, ms, seq);
      showProgress(false);
      // v16: 파싱에 성공하면 이미 파싱된 경량 데이터셋을 IndexedDB에 저장 (원본 JSON 문자열이 아니라 객체라 작고 빠르다)
      if (meta.source === 'file') persistTimelineCache(data, meta, seq);
      return ms;
    })();
  }

  function handleFile(file) {
    if (!file) return;
    var seq = ++loadSeq; // 진행 중인 이전 업로드·데모 로드 무효화
    setUploadNote('', '');
    if (file.size > 500 * 1024 * 1024) {
      setUploadNote('err', '500MB가 넘는 파일은 열 수 없어요 (' + describeBytes(file.size) + ')');
      toast('500MB가 넘는 파일은 열 수 없어요');
      return;
    }
    // v30: 0바이트 파일 — 아이클라우드에서 아직 다운로드되지 않았거나 빈 내보내기
    if (file.size === 0) {
      setUploadNote('err', '⚠ 파일이 0 B예요 — 파일이 아직 다운로드되지 않았거나(아이클라우드 구름 아이콘) 내보내기가 비어 있어요 · 파일 앱에서 한 번 열어 다운로드한 뒤 다시 선택해 주세요');
      toast('0 B 빈 파일이에요');
      return;
    }
    stopPlayback();
    (async function () {
      try {
        // 파일명·MIME으로 미리 거부하지 않는다 — 안드로이드 파일 선택기는 .json을
        // application/octet-stream이나 확장자 없는 이름으로 넘겨주는 경우가 있어서
        // 내용을 직접 읽어 판단한다.
        showProgress(true, 0.02, '파일 읽는 중… ' + describeBytes(file.size));
        await nextFrame();
        var text = await readFileText(file);
        if (seq !== loadSeq) return;
        var enc = 'UTF-8';
        // UTF-16 등으로 저장된 파일은 UTF-8로 읽으면 글자 사이에 NUL(\u0000)이 끼어 깨진다 → BOM을 보고 다시 디코딩
        var nulCount = (text.match(/\u0000/g) || []).length;
        if (nulCount > 0 && nulCount * 4 >= Math.min(text.length, 4000)) {
          try {
            var dec = decodeTimelineBuffer(await readFileArrayBuffer(file));
            if (dec && dec.text && (dec.text.match(/\u0000/g) || []).length < nulCount) { text = dec.text; enc = dec.enc.toUpperCase(); }
          } catch (eDec) {}
        }
        if (seq !== loadSeq) return;
        var ms = await processTimelineText(text, { source: 'file', fileName: file.name || 'Timeline.json', fileBytes: file.size, enc: enc }, seq);
        if (seq !== loadSeq) return;
        var d = state.data;
        var ok = '✓ 분석 완료 · 활동 ' + d.activities.length.toLocaleString() + '건 · 방문 ' + d.visits.length.toLocaleString() + '회 · ' + Math.round(ms) + ' ms — 파일은 브라우저 밖으로 나가지 않았어요';
        setUploadNote('ok', ok);
        toast('분석 완료 · ' + Math.round(ms) + ' ms');
        // v16: IndexedDB 저장이 끝나면 안내 문구를 갱신 (실패는 persistTimelineCache가 토스트로 알린다)
        var saveP = lastCacheSave;
        if (saveP) {
          saveP.then(function (saved) {
            if (seq !== loadSeq || !saved) return;
            setUploadNote('ok', ok + ' · 이 브라우저(IndexedDB)에 저장됨 — 다음 접속 때 자동으로 열려요');
            updateCacheUi();
          });
        }
      } catch (err) {
        if (seq !== loadSeq) return;
        if (window.console) console.warn('Timeline parse failed', err);
        showProgress(false);
        var msg = err && err.message ? String(err.message).slice(0, 300) : '알 수 없는 오류';
        if (err && (err.timelineEmpty || err.detailed)) setUploadNote('err', '⚠ ' + msg);
        else setUploadNote('err', '⚠ ' + msg + ' — Google 지도 타임라인/기록 JSON(Timeline.json · 아이폰 location-history.json)인지 확인해 주세요.');
        toast('업로드 실패 · ' + (msg.split(' — ')[0].slice(0, 70)));
      }
    })();
  }

  function loadDemo() {
    var seq = ++loadSeq;
    try {
      var demo = window.TIMELINE_DEMO;
      if (!demo || !demo.semanticSegments) { toast('데모 데이터를 찾지 못했어요'); return Promise.resolve(); }
      var parsed = { segments: demo.semanticSegments, frequent: extractFrequent(demo.userLocationProfile) };
      return buildDataset(parsed, null).then(function (data) {
        if (seq !== loadSeq) return; // 그 사이 파일 업로드가 시작됨
        applyDataset(data, { source: 'demo', fileName: 'demo', fileBytes: 0 }, 0, seq);
        showProgress(false);
      });
    } catch (e) {
      if (window.console) console.warn(e);
      return Promise.resolve();
    }
  }

  // ---------- 공유 카드 공통 헬퍼 ----------
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }


  // =====================================================================
  // v22: 엔딩 SNS 공유 이미지 카드(1080×1920) + 15초 요약 릴스(MediaRecorder)
  //  - 100% 브라우저 안에서 생성 · 외부 서버 업로드 0건
  //  - 지도 타일은 crossOrigin='anonymous'로 시도하고, 로드 실패·tainted 감지 시
  //    다크 벡터 배경(격자 그리드) + 네온 경로 + 지명만 그려 toBlob()이 절대 실패하지 않게 한다.
  // =====================================================================
  var SHARE_W = 1080, SHARE_H = 1920;
  var SHARE_MAP_RECT = { x: 56, y: 348, w: 968, h: 928 };
  var SHARE_STATS_Y = 1314, SHARE_STATS_H = 224;
  var SHARE_TOP_Y = 1570, SHARE_TOP_H = 250;
  // v25: 1080×1920·30fps·VP9(8Mbps)는 휴대폰에서 인코딩이 밀려 영상이 6.8초·10.9초에서 잘렸다.
  //  → 720×1280(픽셀 2.25배 감소, 릴스/스토리 표준 720p) · 24fps · 2.5Mbps + captureStream(0)/requestFrame
  //    수동 프레임 공급(초당 24장 이상 인코더에 밀어 넣지 않음)으로 바꿔 실시간 인코딩 여유를 크게 늘렸다.
  var REEL_W = 720, REEL_H = 1280;
  var REEL_SCALE = REEL_W / SHARE_W; // 1080×1920 논리 좌표 → 720×1280 실제 릴스 캔버스 배율
  var REEL_FPS = 24;
  // v26: 릴스 길이 선택(15초 | 30초) — 선택한 총 길이에 맞춰 단계 시간을 배분한다.
  //  15초: 지도 재생 11초 + 아웃트로 줌아웃 2초 + 엔드카드 2초 = 15.0초 (기존 v25 그대로)
  //  30초: 지도 재생 24초 + 아웃트로 줌아웃 3초 + 엔드카드 3초 = 30.0초
  //  (엔드카드 페이드인은 엔드카드 시간의 절반 — 15초 1.0초 / 30초 1.5초, 나머지는 완성 카드 유지)
  var REEL_LEN_KEY = 'timeline-map.reel.len.v26';
  var REEL_TIMINGS = {
    15: { len: 15, totalMs: 15000, playMs: 11000, zoomMs: 13000, endFadeMs: 1000 },
    30: { len: 30, totalMs: 30000, playMs: 24000, zoomMs: 27000, endFadeMs: 1500 }
  };
  function normReelLen(v) { var n = parseInt(v, 10); return n === 30 ? 30 : 15; }
  function reelTiming(len) { return REEL_TIMINGS[normReelLen(len)]; }
  function loadReelLenPref() {
    try { var raw = window.localStorage.getItem(REEL_LEN_KEY); if (raw !== null && raw !== '') return normReelLen(raw); } catch (e) {}
    return 15;
  }
  function saveReelLenPref(len) { try { window.localStorage.setItem(REEL_LEN_KEY, String(normReelLen(len))); } catch (e) {} }
  // v23: WebM 우선 → 최후에 MP4. Android Chrome은 video/mp4;codecs=avc1을
  // '지원'한다고 보고하면서도 stop()/onstop이 지연·누락되거나 잘린/0바이트 파일을 내는 사례가 있어
  // WebM을 먼저 쓰고, 실패하면 다음 후보로 자동 폴백한다(WebM 미지원 iOS Safari는 자동으로 MP4 선택).
  // v24: VP8을 첫 후보로 두는 실험은 1080×1920에서 인코더가 실시간을 못 따라가(약 3fps) 오히려 꼬리가 잘렸다.
  // v25: 720p24·2.5Mbps로 부하가 2.8배 줄어 VP9을 첫 후보로 유지한다(실측: 헤드리스 4×/6× 스로틀·실데이터 끝까지 15초).
  var REEL_MIMES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4;codecs=avc1', 'video/mp4'];
  var REEL_VIDEO_BPS = 2500000;     // v25: 8Mbps → 2.5Mbps (720×1280·24fps에 충분)
  var REEL_FRAME_MS = 1000 / REEL_FPS; // 41.67ms — 프레임 최소 간격(수동 requestFrame 공급 간격)
  var REEL_TIMESLICE_MS = 250;      // 250ms마다 청크 수집 — stop()이 안 와도 조각이 남는다
  var REEL_DRAIN_MS = 450;          // v25: 마지막 프레임 뒤 인코더가 삼킬 시간(≥300ms) 후 requestData()→stop()
  var REEL_SAFETY_FACTOR = 3;       // v26: 최후 비상 타이머 = 선택 길이 × 3 (15초 → 45초, 30초 → 90초). 정상 종료는 애니메이션 totalMs 도달이 결정
  var REEL_STALL_GAP_MS = 2500;     // v25: 프레임 사이 2.5초 이상 공백(화면 꺼짐·정지)이면 그 시도는 버리고 처음부터 다시
  var REEL_MAX_RESTARTS = 3;        // v25: 화면 가림/정지로 인한 자동 재시작 최대 횟수
  var REEL_STOP_WATCHDOG_MS = 2500; // stop() 후 이 시간 안에 onstop이 안 오면 requestData()
  var REEL_STOP_HARD_MS = 1800;     // requestData() 후에도 onstop이 없으면 남은 청크로 강제 완료/폴백
  var REEL_TRUNC_MS = 800;          // v24/v26: 실제 녹화 길이가 선택 길이(15초/30초)보다 이만큼 이상 짧으면 '중간에 끊김'으로 판정
  var REEL_MAX_AUTO_RETRY = 1;      // v24: 끊김 감지 시 자동 재녹화 횟수
  // v25: 릴스 팔로우 카메라도 본편과 같은 임계 감쇠 스프링(위치+속도) — 뚝뚝 끊기는 클램프/스냅 제거
  var REEL_CAM_SMOOTH_S = 0.35, REEL_CAM_SOFT_FRAC = 0.20, REEL_CAM_SOFT_GAIN = 0.35, REEL_CAM_MAX_STEP = 120; // 논리 px(1080 기준) 상태

  var shareState = {
    open: false, key: '', model: null, blob: null, url: '', canvas: null, cardKey: '',
    usedTiles: false, tileCount: 0, blobBytes: 0, mime: 'image/png', genMs: 0, busy: false, seq: 0, reelPreview: false
  };
  var shareTileBg = { key: '', canvas: null, usedTiles: false, tileCount: 0 };
  // v25: 공유 페인트는 1080×1920 논리 좌표로 그린다. 릴스 캔버스는 720×1280(REEL_SCALE=2/3)이라
  //  절대 setTransform을 쓰는 지도 패널/격자만 이 배율을 곱해 실제 캔버스에 그대로 맞춘다(카드=1).
  var sharePaintBase = 1;
  function shareSetTransform(ctx, k, tx, ty) {
    var bs = sharePaintBase || 1;
    ctx.setTransform(k * bs, 0, 0, k * bs, tx * bs, ty * bs);
  }
  var reel = {
    status: 'idle', progress: 0, blob: null, url: '', mime: '', type: '', ext: 'webm', size: 0,
    // v26: 선택한 릴스 길이(15/30, localStorage 기억) · 이번 녹화의 길이 · 마지막 결과의 길이
    len: loadReelLenPref(), runLen: 0, doneLen: 0, timing: null,
    cancel: false, timer: 0, rec: null, stream: null, frames: 0, startedAt: 0, error: '', chunks: [], rs: null,
    // v23: 후보 코덱 순회·폴백·워치독·Wake Lock 추적
    stage: '', candidates: [], attemptIdx: -1, attempt: null, attempts: [], wakeLock: null,
    stopTimer: 0, hardTimer: 0, safetyTimer: 0, retryTimer: 0, model: null, canvas: null, ctx: null, assets: null,
    // v24: 실제 녹화 길이 실측·끊김 여부
    actualMs: 0, truncated: false, truncRetries: 0,
    // v25: 종료 사유·진단(벽시계/그린 프레임/요청 프레임/캡처 방식/재시작 횟수)
    stopReason: '', wallMs: 0, drawnFrames: 0, requestedFrames: 0, captureMode: '',
    hiddenAborts: 0, stallAborts: 0, restarting: false, restartTimer: 0, stopWatch: 0, dataTimer: 0
  };

  function fmtYmdDot(ms) { var d = new Date(ms); return d.getFullYear() + '.' + pad2(d.getMonth() + 1) + '.' + pad2(d.getDate()); }
  function fmtYmdKor(ms) { var d = new Date(ms); return d.getFullYear() + '. ' + (d.getMonth() + 1) + '. ' + d.getDate() + '. ' + WD[d.getDay()]; }
  function mercX(lng) { return (lng + 180) / 360; }
  function mercY(lat) { var s = Math.sin(lat * Math.PI / 180); s = Math.max(-0.99999, Math.min(0.99999, s)); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); }
  function smooth01(x) { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); }

  function fitFontSize(ctx, text, maxW, weight, size, family) {
    var s = size, fam = family || FONT;
    while (s > 20) {
      ctx.font = weight + ' ' + s + 'px ' + fam;
      if (ctx.measureText(text).width <= maxW) break;
      s -= 2;
    }
    return s;
  }
  function truncateText(ctx, text, maxW) {
    if (ctx.measureText(text).width <= maxW) return text;
    var t = String(text);
    while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
    return t + '…';
  }

  // 클러스터의 공유용 지명: 명시적 이름(집 제외 ON이면 집 이름 숨김) 우선, 없으면 내장 지명 테이블
  function shareClusterLabel(c) {
    if (!c) return '';
    if (state.homeExcluded && isHomeCluster(c)) return '';
    var base = placeNameAt(c.lat, c.lng);
    var sub = clusterSubName(c);
    var label = sub || base || '';
    if (state.homeExcluded && isHomeLabel(label)) return '';
    return label;
  }

  function collectShareModel() {
    if (!state.data) return null;
    var d = state.data, dom = state.domain, i;
    var b = routeDrawBounds();
    if (!b) return null;
    var ps = computeStats();
    var acts = [];
    for (i = 0; i < d.activities.length; i++) {
      var a = d.activities[i];
      if (a.t1 <= dom.t0 || a.t0 >= dom.t1) continue;
      if (state.hidden[a.mode]) continue;
      if (!a.pts || a.pts.length < 2) continue;
      acts.push(a);
    }
    // 집 제외를 반영한 주요 방문 지명 Top 3 — 같은 지명(예: 서울 관악구)은 방문 횟수를 합산해 중복 없이
    var grouped = {}, order = [], vis = visibleClusters();
    for (i = 0; i < vis.length; i++) {
      var c = vis[i];
      if (state.homeExcluded && isHomeCluster(c)) continue;
      var label = shareClusterLabel(c);
      if (!label) continue;
      if (state.homeExcluded && label.indexOf('집') >= 0) continue; // 집 제외 ON이면 '집' 글자 자체를 넣지 않는다
      var g = grouped[label];
      if (!g) { g = grouped[label] = { label: label, count: 0, lat: c.lat, lng: c.lng, best: 0 }; order.push(g); }
      g.count += (c.count || 0);
      if ((c.count || 0) > g.best) { g.best = c.count || 0; g.lat = c.lat; g.lng = c.lng; }
    }
    order.sort(function (p, q) { return q.count - p.count || q.best - p.best; });
    var top3 = order.slice(0, 3).map(function (g2) { return { label: g2.label, count: g2.count, lat: g2.lat, lng: g2.lng }; });

    var t0 = dom.t0, t1 = dom.t1;
    var y0 = new Date(t0).getFullYear(), y1 = new Date(t1).getFullYear();
    var title = y0 === y1 ? (y0 + ' 나의 이동 기록') : (y0 + '–' + y1 + ' 나의 이동 기록');
    var period = fmtYmdDot(t0) + ' — ' + fmtYmdDot(t1);
    var start = acts.length ? acts[0].pts[0] : null;
    var lastAct = acts.length ? acts[acts.length - 1] : null;
    var end = lastAct ? lastAct.pts[lastAct.pts.length - 1] : null;
    return {
      key: [state.source, state.fileBytes, state.period.mode, state.period.year || '', state.period.month || '', state.period.day || '', t0, t1,
        JSON.stringify(state.hidden), state.homeExcluded ? 1 : 0, Object.keys(state.manualHomes).sort().join(','), tileStyle].join('|'),
      title: title, period: period, t0: t0, t1: t1, year: y0 === y1 ? String(y0) : (y0 + '–' + y1),
      km: ps.km, kmText: fmtKm(ps.km), recDays: ps.recDays, moveCount: ps.actCount, moveCountText: ps.actCount.toLocaleString('en-US'),
      top3: top3, bounds: b, acts: acts, start: start, end: end, homeExcluded: !!state.homeExcluded
    };
  }

  function shareProjection(b, rect) {
    var pad = 64;
    var cLng = (b.centerLng != null) ? b.centerLng : ((b.minLng + b.maxLng) / 2);
    var x0 = mercX(b.minLng), x1 = mercX(b.maxLng);
    var y0 = mercY(b.maxLat), y1 = mercY(b.minLat);
    var dx = Math.max(1e-9, x1 - x0), dy = Math.max(1e-9, y1 - y0);
    var availW = rect.w - pad * 2, availH = rect.h - pad * 2;
    var scale = Math.min(availW / dx, availH / dy);
    var z = Math.log(scale / 256) / Math.LN2;
    if (!isFinite(z)) z = 10;
    var zc = Math.max(0, Math.min(14.6, z));
    if (Math.abs(zc - z) > 1e-9) scale = 256 * Math.pow(2, zc);
    var cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    var ox = rect.x + rect.w / 2 - cx * scale;
    var oy = rect.y + rect.h / 2 - cy * scale;
    return {
      rect: rect, scale: scale, zoom: zc, ox: ox, oy: oy, cx: cx, cy: cy, cLng: cLng,
      project: function (lat, lng) { return [ox + mercX(lng) * scale, oy + mercY(lat) * scale]; }
    };
  }

  function prepareShareGeometry(model) {
    if (model._prepared) return model;
    var proj = shareProjection(model.bounds, SHARE_MAP_RECT);
    model.proj = proj;
    var groups = {}, fitActs = [], cLng = proj.cLng, i, j;
    for (i = 0; i < model.acts.length; i++) {
      var a = model.acts[i];
      var midLng = (a.minLng + a.maxLng) / 2;
      var shift = Math.round((cLng - midLng) / 360) * 360;
      var pts = a.pts, n = pts.length, arr = new Array(n);
      var P2 = Path2D;
      var p2 = new P2();
      for (j = 0; j < n; j++) {
        var pt = pts[j];
        var xy = proj.project(pt[0], pt[1] + shift);
        var tt = pt[2] != null ? pt[2] : (a.t0 + (a.t1 - a.t0) * (n > 1 ? j / (n - 1) : 0));
        arr[j] = [xy[0], xy[1], tt];
        if (j === 0) p2.moveTo(xy[0], xy[1]); else p2.lineTo(xy[0], xy[1]);
      }
      var grp = groups[a.mode] || (groups[a.mode] = new P2());
      grp.addPath(p2);
      fitActs.push({ a: a, mode: a.mode, t0: a.t0, t1: a.t1, dist: a.dist || 0, long: isLongMove(a), pts: arr, path: p2 });
    }
    var tops = [];
    for (i = 0; i < model.top3.length; i++) {
      var t = model.top3[i];
      var sh = Math.round((cLng - t.lng) / 360) * 360;
      var txy = proj.project(t.lat, t.lng + sh);
      tops.push({ label: t.label, count: t.count, x: txy[0], y: txy[1] });
    }
    var st = null, en = null;
    if (model.start) { var sshift = Math.round((cLng - model.start[1]) / 360) * 360; st = proj.project(model.start[0], model.start[1] + sshift); }
    if (model.end) { var eshift = Math.round((cLng - model.end[1]) / 360) * 360; en = proj.project(model.end[0], model.end[1] + eshift); }
    model.fitPaths = groups;
    model.fitActs = fitActs;
    model.topPts = tops;
    model.startPt = st;
    model.endPt = en;
    var cum = 0, reelActs = [];
    for (i = 0; i < fitActs.length; i++) {
      var fa = fitActs[i];
      var w = fa.long ? 2.4 : 1;
      cum += w;
      reelActs.push({ fa: fa, w: w, start: cum - w, end: cum });
    }
    model.reelActs = reelActs;
    model.reelTotalW = cum || 1;
    model._prepared = true;
    return model;
  }

  function shareLatLngFromFit(model, fx, fy) {
    var p = model.proj;
    var mx = (fx - p.ox) / p.scale, my = (fy - p.oy) / p.scale;
    var lng = mx * 360 - 180;
    while (lng > 180) lng -= 360;
    while (lng < -180) lng += 360;
    var n = (0.5 - my) * 4 * Math.PI;
    var s = Math.tanh(n / 2);
    var lat = Math.asin(Math.max(-1, Math.min(1, s))) * 180 / Math.PI;
    return [lat, lng];
  }

  // ---------- CORS 안전 타일 배경 (실패/tainted 시 null → 벡터 폴백) ----------
  function loadShareImgCors(url, timeout) {
    return new Promise(function (resolve) {
      var img = new Image(), done = false;
      var to = setTimeout(function () { if (done) return; done = true; resolve(null); }, timeout);
      try { img.crossOrigin = 'anonymous'; } catch (e) {}
      img.onload = function () { if (done) return; done = true; clearTimeout(to); resolve(img); };
      img.onerror = function () { if (done) return; done = true; clearTimeout(to); resolve(null); };
      img.src = url;
    });
  }

  function loadShareTileBg(model) {
    var key = model.key;
    if (shareTileBg && shareTileBg.key === key) return Promise.resolve(shareTileBg);
    var rect = SHARE_MAP_RECT, proj = model.proj;
    var bgW = Math.round(rect.w * 2), bgH = Math.round(rect.h * 2);
    var originMercX = (rect.x - proj.ox) / proj.scale, originMercY = (rect.y - proj.oy) / proj.scale;
    var spanX = rect.w / proj.scale, spanY = rect.h / proj.scale;
    var tz = Math.max(0, Math.min(15, Math.round(Math.log(proj.scale * 2 / 256) / Math.LN2)));
    var plan = null, tries, cols, rows, x0, x1, y0, y1, n;
    for (tries = 0; tries < 5; tries++) {
      n = Math.pow(2, tz);
      x0 = Math.floor(originMercX * n); x1 = Math.floor((originMercX + spanX) * n);
      y0 = Math.max(0, Math.floor(originMercY * n)); y1 = Math.min(n - 1, Math.floor((originMercY + spanY) * n));
      cols = x1 - x0 + 1; rows = y1 - y0 + 1;
      if (cols * rows <= 24 || tz === 0) { plan = { tz: tz, n: n, x0: x0, x1: x1, y0: y0, y1: y1 }; break; }
      tz--;
    }
    if (!plan) return Promise.resolve({ key: key, canvas: null, usedTiles: false, tileCount: 0 });
    var jobs = [], tx, ty;
    for (ty = plan.y0; ty <= plan.y1; ty++) {
      for (tx = plan.x0; tx <= plan.x1; tx++) {
        var wx = ((tx % plan.n) + plan.n) % plan.n;
        jobs.push({ tx: tx, ty: ty, url: ESRI + 'Canvas/World_Dark_Gray_Base/MapServer/tile/' + plan.tz + '/' + ty + '/' + wx });
      }
    }
    return Promise.all(jobs.map(function (j) { return loadShareImgCors(j.url, 1500); })).then(function (imgs) {
      var i, ok = true;
      for (i = 0; i < imgs.length; i++) if (!imgs[i]) { ok = false; break; }
      if (!ok) { var f0 = { key: key, canvas: null, usedTiles: false, tileCount: 0 }; shareTileBg = f0; return f0; }
      var bg = document.createElement('canvas'); bg.width = bgW; bg.height = bgH;
      var bx = bg.getContext('2d');
      bx.fillStyle = '#232227'; bx.fillRect(0, 0, bgW, bgH);
      var bgScale = proj.scale * 2;
      for (i = 0; i < jobs.length; i++) {
        var job = jobs[i];
        var dx = (job.tx / plan.n - originMercX) * bgScale;
        var dy = (job.ty / plan.n - originMercY) * bgScale;
        var dw = bgScale / plan.n, dh = bgScale / plan.n;
        try { bx.drawImage(imgs[i], dx, dy, dw + 0.6, dh + 0.6); }
        catch (e) { var f1 = { key: key, canvas: null, usedTiles: false, tileCount: 0 }; shareTileBg = f1; return f1; }
      }
      var tainted = false;
      try { bx.getImageData(0, 0, 1, 1); } catch (e2) { tainted = true; }
      if (tainted) { var f2 = { key: key, canvas: null, usedTiles: false, tileCount: 0, tainted: true }; shareTileBg = f2; return f2; }
      var res = { key: key, canvas: bg, usedTiles: true, tileCount: jobs.length, tz: plan.tz, cols: plan.x1 - plan.x0 + 1, rows: plan.y1 - plan.y0 + 1, bgScale: bgScale, originMercX: originMercX, originMercY: originMercY };
      shareTileBg = res;
      return res;
    });
  }

  // ---------- 공유 카드 페인트 ----------
  function paintShareBase(ctx) {
    var g = ctx.createLinearGradient(0, 0, 0, SHARE_H);
    g.addColorStop(0, '#0a101b'); g.addColorStop(0.55, '#070c14'); g.addColorStop(1, '#05080e');
    ctx.fillStyle = g; ctx.fillRect(0, 0, SHARE_W, SHARE_H);
    var rg = ctx.createRadialGradient(880, 250, 0, 880, 250, 900);
    rg.addColorStop(0, 'rgba(79,163,255,.18)'); rg.addColorStop(1, 'rgba(79,163,255,0)');
    ctx.fillStyle = rg; ctx.fillRect(0, 0, SHARE_W, SHARE_H);
    var rg2 = ctx.createRadialGradient(130, 1560, 0, 130, 1560, 820);
    rg2.addColorStop(0, 'rgba(255,209,102,.11)'); rg2.addColorStop(1, 'rgba(255,209,102,0)');
    ctx.fillStyle = rg2; ctx.fillRect(0, 0, SHARE_W, SHARE_H);
    // 은은한 도트 텍스처
    ctx.fillStyle = 'rgba(255,255,255,.035)';
    var gx, gy;
    for (gy = 30; gy < SHARE_H; gy += 54) {
      for (gx = 30; gx < SHARE_W; gx += 54) { ctx.fillRect(gx, gy, 2, 2); }
    }
  }

  function paintShareHeader(ctx, model) {
    ctx.save();
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = '800 24px ' + FONT; ctx.fillStyle = '#FFD166';
    try { ctx.letterSpacing = '5px'; } catch (e) {}
    ctx.fillText('TIMELINE MAP', 64, 104);
    try { ctx.letterSpacing = '0px'; } catch (e2) {}
    var ts = fitFontSize(ctx, model.title, 952, '900', 88);
    ctx.font = '900 ' + ts + 'px ' + FONT; ctx.fillStyle = '#F5F9FF';
    ctx.fillText(model.title, 64, 220);
    ctx.font = '600 36px ' + FONT; ctx.fillStyle = '#9fb0c5';
    ctx.fillText(model.period, 64, 286);
    ctx.fillStyle = 'rgba(255,255,255,.08)'; ctx.fillRect(64, 316, 952, 2);
    ctx.restore();
  }

  function paintShareFooter(ctx) {
    ctx.save();
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    ctx.font = '600 22px ' + FONT; ctx.fillStyle = 'rgba(147,163,184,.75)';
    ctx.fillText('브라우저에서만 처리 · 서버 전송 없음', 64, 1880);
    ctx.textAlign = 'right';
    ctx.font = '800 25px ' + FONT; ctx.fillStyle = 'rgba(255,209,102,.9)';
    ctx.fillText('timeline-map', 1016, 1880);
    ctx.restore();
  }

  function drawShareGraticule(ctx, model, cam, tx, ty, rect, alpha) {
    var proj = model.proj;
    var screenScale = proj.scale * cam.k;
    var steps = [1 / 4, 1 / 8, 1 / 16, 1 / 32, 1 / 64, 1 / 128, 1 / 256, 1 / 512, 1 / 1024, 1 / 2048, 1 / 4096, 1 / 8192, 1 / 16384, 1 / 32768];
    var step = steps[steps.length - 1], i;
    for (i = 0; i < steps.length; i++) { if (steps[i] * screenScale >= 110) { step = steps[i]; break; } }
    var denom = cam.k * proj.scale;
    var bx = tx + cam.k * proj.ox, by = ty + cam.k * proj.oy;
    var mx0 = (rect.x - bx) / denom, mx1 = (rect.x + rect.w - bx) / denom;
    var my0 = (rect.y - by) / denom, my1 = (rect.y + rect.h - by) / denom;
    ctx.save();
    shareSetTransform(ctx, cam.k, tx, ty);
    ctx.strokeStyle = 'rgba(255,255,255,' + alpha + ')';
    ctx.lineWidth = 1.5 / cam.k;
    ctx.beginPath();
    var m, fx, fy;
    for (m = Math.ceil(mx0 / step) * step; m <= mx1; m += step) {
      fx = proj.ox + m * proj.scale;
      ctx.moveTo(fx, proj.oy + my0 * proj.scale);
      ctx.lineTo(fx, proj.oy + my1 * proj.scale);
    }
    for (m = Math.ceil(my0 / step) * step; m <= my1; m += step) {
      fy = proj.oy + m * proj.scale;
      ctx.moveTo(proj.ox + mx0 * proj.scale, fy);
      ctx.lineTo(proj.ox + mx1 * proj.scale, fy);
    }
    ctx.stroke();
    ctx.restore();
  }

  function strokeSharePaths(ctx, paths, k, dense) {
    var aG = dense ? 0.07 : 0.16, aM = dense ? 0.20 : 0.40, aC = dense ? 0.62 : 0.95;
    var m, has = false;
    for (m in paths) { if (Object.prototype.hasOwnProperty.call(paths, m)) { has = true; break; } }
    if (!has) return;
    ctx.save();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    for (m in paths) {
      if (!Object.prototype.hasOwnProperty.call(paths, m)) continue;
      var col = (MODE_MAP[m] || MODE_MAP.vehicle).color;
      var fl = (m === 'flight');
      ctx.strokeStyle = col;
      ctx.globalAlpha = aG; ctx.lineWidth = (fl ? 12 : 16) / k; ctx.stroke(paths[m]);
      ctx.globalAlpha = aM; ctx.lineWidth = (fl ? 6.5 : 8) / k; ctx.stroke(paths[m]);
      ctx.globalAlpha = aC; ctx.lineWidth = (fl ? 2.4 : 3.2) / k; ctx.stroke(paths[m]);
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  function drawShareTrail(ctx, trail, cam, tx, ty, color, now) {
    if (!trail || trail.length < 2) return;
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (var i = 1; i < trail.length; i++) {
      var a = trail[i - 1], b = trail[i];
      var age = 1 - (now - b.t) / 900;
      if (age <= 0) continue;
      if (age > 1) age = 1;
      var ax = tx + cam.k * a.x, ay = ty + cam.k * a.y, bx = tx + cam.k * b.x, by = ty + cam.k * b.y;
      ctx.strokeStyle = color; ctx.globalAlpha = 0.14 + 0.44 * age; ctx.lineWidth = 4 + 10 * age;
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
      ctx.strokeStyle = '#ffffff'; ctx.globalAlpha = 0.2 + 0.65 * age; ctx.lineWidth = 1.5 + 2.5 * age;
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  function drawShareCursor(ctx, x, y, color, pulse, alpha) {
    if (alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    var g = ctx.createRadialGradient(x, y, 0, x, y, 74);
    g.addColorStop(0, hexA(color, 0.55)); g.addColorStop(0.45, hexA(color, 0.22)); g.addColorStop(1, hexA(color, 0));
    ctx.beginPath(); ctx.fillStyle = g; ctx.arc(x, y, 74, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(x, y, 15 + pulse * 18, 0, TAU);
    ctx.strokeStyle = hexA(color, +(0.78 * (1 - pulse)).toFixed(3)); ctx.lineWidth = 3; ctx.stroke();
    ctx.beginPath(); ctx.arc(x, y, 13, 0, TAU);
    ctx.fillStyle = '#ffffff'; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(6,10,16,.9)'; ctx.stroke();
    ctx.beginPath(); ctx.arc(x, y, 6.5, 0, TAU);
    ctx.fillStyle = color; ctx.fill();
    ctx.restore();
  }

  function drawSharePinLabel(ctx, pt, text, color, cam, tx, ty, rect, placed) {
    var sx = tx + cam.k * pt[0], sy = ty + cam.k * pt[1];
    if (!(sx > rect.x + 30 && sx < rect.x + rect.w - 30 && sy > rect.y + 30 && sy < rect.y + rect.h - 30)) return;
    ctx.beginPath(); ctx.arc(sx, sy, 13, 0, TAU); ctx.fillStyle = 'rgba(6,10,16,.85)'; ctx.fill();
    ctx.beginPath(); ctx.arc(sx, sy, 9, 0, TAU); ctx.fillStyle = color; ctx.fill();
    ctx.beginPath(); ctx.arc(sx, sy, 3.2, 0, TAU); ctx.fillStyle = '#ffffff'; ctx.fill();
    ctx.font = '700 24px ' + FONT;
    var tw = ctx.measureText(text).width, pw = tw + 24, ph = 38;
    var tries = [
      [sx + 18, sy - ph / 2], [sx - 18 - pw, sy - ph / 2],
      [sx - pw / 2, sy - 18 - ph], [sx - pw / 2, sy + 18]
    ];
    for (var i = 0; i < tries.length; i++) {
      var lx = tries[i][0], ly = tries[i][1];
      if (lx < rect.x + 12 || lx + pw > rect.x + rect.w - 12 || ly < rect.y + 12 || ly + ph > rect.y + rect.h - 12) continue;
      var box = [lx, ly, lx + pw, ly + ph], hit = false;
      for (var j = 0; j < placed.length; j++) {
        var p = placed[j];
        if (!(box[0] > p[2] || box[2] < p[0] || box[1] > p[3] || box[3] < p[1])) { hit = true; break; }
      }
      if (hit) continue;
      placed.push(box);
      roundRect(ctx, lx, ly, pw, ph, 11);
      ctx.fillStyle = 'rgba(8,13,21,.86)'; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = hexA(color, 0.55); ctx.stroke();
      ctx.fillStyle = '#EEF4FC'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(text, lx + 12, ly + ph / 2 + 1);
      ctx.textBaseline = 'alphabetic';
      return;
    }
  }

  function drawShareMapLabels(ctx, model, cam, tx, ty, rect, la, ma) {
    ctx.save();
    var placed = [];
    function inside(sx, sy) { return sx > rect.x + 28 && sx < rect.x + rect.w - 28 && sy > rect.y + 28 && sy < rect.y + rect.h - 28; }
    if (la > 0 && model.topPts) {
      ctx.globalAlpha = la;
      for (var i = 0; i < model.topPts.length; i++) {
        var t = model.topPts[i];
        var sx = tx + cam.k * t.x, sy = ty + cam.k * t.y;
        if (!inside(sx, sy)) continue;
        ctx.font = '700 26px ' + FONT;
        var label = t.label;
        if (ctx.measureText(label).width > 300) label = truncateText(ctx, label, 300);
        var tw = ctx.measureText(label).width, pw = tw + 30, ph = 42;
        var tries = [[sx + 18, sy - ph / 2], [sx - 18 - pw, sy - ph / 2], [sx - pw / 2, sy - 18 - ph], [sx - pw / 2, sy + 18]];
        var done = false;
        for (var ti = 0; ti < tries.length && !done; ti++) {
          var lx = tries[ti][0], ly = tries[ti][1];
          if (lx < rect.x + 14 || lx + pw > rect.x + rect.w - 14 || ly < rect.y + 14 || ly + ph > rect.y + rect.h - 14) continue;
          var box = [lx, ly, lx + pw, ly + ph], hit = false;
          for (var j = 0; j < placed.length; j++) {
            var p = placed[j];
            if (!(box[0] > p[2] || box[2] < p[0] || box[1] > p[3] || box[3] < p[1])) { hit = true; break; }
          }
          if (hit) continue;
          placed.push(box);
          ctx.beginPath(); ctx.arc(sx, sy, 7, 0, TAU); ctx.fillStyle = '#FFD166'; ctx.fill();
          ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(6,10,16,.9)'; ctx.stroke();
          roundRect(ctx, lx, ly, pw, ph, 12);
          ctx.fillStyle = 'rgba(8,13,21,.84)'; ctx.fill();
          ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(255,255,255,.16)'; ctx.stroke();
          ctx.fillStyle = '#EEF4FC'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
          ctx.fillText(label, lx + 15, ly + ph / 2 + 1);
          ctx.textBaseline = 'alphabetic';
          done = true;
        }
      }
      ctx.globalAlpha = 1;
    }
    if (ma > 0) {
      ctx.globalAlpha = ma;
      if (model.startPt) drawSharePinLabel(ctx, model.startPt, '출발', '#6EE7A0', cam, tx, ty, rect, placed);
      if (model.endPt) drawSharePinLabel(ctx, model.endPt, '도착', '#FFD166', cam, tx, ty, rect, placed);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  function paintShareMapPanel(ctx, model, assets, o) {
    o = o || {};
    var rect = SHARE_MAP_RECT;
    var rcx = rect.x + rect.w / 2, rcy = rect.y + rect.h / 2;
    var cam = o.camera || { k: 1, cx: rcx, cy: rcy };
    var tx = rcx - cam.k * cam.cx, ty = rcy - cam.k * cam.cy;
    var hasTiles = !!(assets && assets.tileBg);
    ctx.save();
    roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 40);
    ctx.clip();
    var g = ctx.createLinearGradient(rect.x, rect.y, rect.x + rect.w, rect.y + rect.h);
    g.addColorStop(0, '#0c1828'); g.addColorStop(1, '#091019');
    ctx.fillStyle = g; ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    drawShareGraticule(ctx, model, cam, tx, ty, rect, hasTiles ? 0.04 : 0.075);
    if (hasTiles) {
      ctx.save();
      shareSetTransform(ctx, cam.k, tx, ty);
      ctx.imageSmoothingEnabled = true;
      try { ctx.imageSmoothingQuality = 'high'; } catch (e) {}
      ctx.globalAlpha = 0.96;
      ctx.drawImage(assets.tileBg, rect.x, rect.y, rect.w, rect.h);
      ctx.restore();
      var og = ctx.createLinearGradient(rect.x, rect.y, rect.x, rect.y + rect.h);
      og.addColorStop(0, 'rgba(6,10,17,.22)'); og.addColorStop(0.5, 'rgba(6,10,17,.08)'); og.addColorStop(1, 'rgba(6,10,17,.38)');
      ctx.fillStyle = og; ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    }
    // 경로
    ctx.save();
    shareSetTransform(ctx, cam.k, tx, ty);
    if (o.reelDrawer) {
      strokeSharePaths(ctx, o.reelDrawer.paths, cam.k, o.dense);
      if (o.reelCursor && o.reelCursor.partialPath) {
        var one = {}; one[o.reelCursor.partialMode] = o.reelCursor.partialPath;
        strokeSharePaths(ctx, one, cam.k, false);
      }
    } else {
      strokeSharePaths(ctx, model.fitPaths, cam.k, o.dense);
    }
    ctx.restore();
    if (o.trail && o.trail.length > 1) drawShareTrail(ctx, o.trail, cam, tx, ty, o.trailColor || '#FFD166', o.trailNow || 0);
    var la = (o.labelsAlpha == null) ? 1 : o.labelsAlpha;
    var ma = (o.markersAlpha == null) ? 1 : o.markersAlpha;
    if (la > 0 || ma > 0) drawShareMapLabels(ctx, model, cam, tx, ty, rect, la, ma);
    if (o.cursor) {
      var csx = tx + cam.k * o.cursor.x, csy = ty + cam.k * o.cursor.y;
      drawShareCursor(ctx, csx, csy, (MODE_MAP[o.cursor.mode] || MODE_MAP.vehicle).color, o.pulse == null ? 0.4 : o.pulse, o.cursorAlpha == null ? 1 : o.cursorAlpha);
    }
    var vg = ctx.createRadialGradient(rcx, rcy, Math.min(rect.w, rect.h) * 0.36, rcx, rcy, Math.max(rect.w, rect.h) * 0.72);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(3,6,11,.42)');
    ctx.fillStyle = vg; ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.restore();
    ctx.save();
    roundRect(ctx, rect.x + 1, rect.y + 1, rect.w - 2, rect.h - 2, 39);
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,.13)'; ctx.stroke();
    ctx.restore();
  }

  function paintShareStats(ctx, model) {
    var gap = 20, x0 = 56, w = (968 - gap * 2) / 3, y = SHARE_STATS_Y, h = SHARE_STATS_H;
    var items = [
      { label: '총 이동 거리', value: model.kmText, unit: 'km', accent: true },
      { label: '기록일', value: String(model.recDays), unit: '일' },
      { label: '이동 횟수', value: model.moveCountText, unit: '회' }
    ];
    ctx.save();
    for (var i = 0; i < items.length; i++) {
      var x = x0 + i * (w + gap);
      roundRect(ctx, x, y, w, h, 34);
      ctx.fillStyle = 'rgba(255,255,255,.045)'; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,.09)'; ctx.stroke();
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.font = '600 30px ' + FONT; ctx.fillStyle = '#93a3b8';
      ctx.fillText(items[i].label, x + 30, y + 68);
      var vs = 76, vw;
      ctx.font = '700 34px ' + FONT;
      var uw = ctx.measureText(items[i].unit).width;
      while (vs > 44) {
        ctx.font = '900 ' + vs + 'px ' + FONT;
        vw = ctx.measureText(items[i].value).width;
        if (vw + 14 + uw <= w - 60) break;
        vs -= 4;
      }
      ctx.font = '900 ' + vs + 'px ' + FONT;
      ctx.fillStyle = items[i].accent ? '#FFD166' : '#F3F7FC';
      ctx.fillText(items[i].value, x + 30, y + 176);
      ctx.font = '700 34px ' + FONT; ctx.fillStyle = '#9fb0c5';
      ctx.fillText(items[i].unit, x + 30 + vw + 12, y + 176);
    }
    ctx.restore();
  }

  function paintShareTop3(ctx, model) {
    var x = 56, y = SHARE_TOP_Y, w = 968, h = SHARE_TOP_H;
    ctx.save();
    roundRect(ctx, x, y, w, h, 34);
    ctx.fillStyle = 'rgba(255,255,255,.035)'; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,.09)'; ctx.stroke();
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = '700 30px ' + FONT; ctx.fillStyle = '#FFD166';
    ctx.fillText('주요 방문지 TOP 3', x + 34, y + 54);
    if (!model.top3.length) {
      ctx.font = '600 32px ' + FONT; ctx.fillStyle = '#93a3b8';
      ctx.fillText('방문 기록이 없어요', x + 34, y + 118);
      ctx.restore(); return;
    }
    for (var i = 0; i < model.top3.length; i++) {
      var t = model.top3[i];
      var ry = y + 90 + i * 52;
      ctx.beginPath(); ctx.arc(x + 54, ry, 21, 0, TAU);
      ctx.fillStyle = i === 0 ? 'rgba(255,209,102,.22)' : 'rgba(255,255,255,.07)'; ctx.fill();
      ctx.fillStyle = i === 0 ? '#FFD166' : '#C7D4E5';
      ctx.font = '800 26px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(i + 1), x + 54, ry + 1);
      var cnt = (t.count || 0).toLocaleString('en-US') + '회';
      ctx.font = '600 28px ' + FONT; ctx.textAlign = 'right';
      var cw = ctx.measureText(cnt).width;
      ctx.fillStyle = '#8fa0b5'; ctx.fillText(cnt, x + w - 36, ry + 1);
      ctx.textAlign = 'left'; ctx.fillStyle = '#EEF4FC'; ctx.font = '700 34px ' + FONT;
      var maxW = x + w - 36 - cw - 24 - (x + 94);
      var nm = t.label;
      if (ctx.measureText(nm).width > maxW) nm = truncateText(ctx, nm, maxW);
      ctx.fillText(nm, x + 94, ry + 1);
      ctx.textBaseline = 'alphabetic';
    }
    ctx.restore();
  }

  function paintShareCard(ctx, model, assetCanvas) {
    ctx.save();
    sharePaintBase = 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, SHARE_W, SHARE_H);
    paintShareBase(ctx);
    paintShareHeader(ctx, model);
    paintShareMapPanel(ctx, model, { tileBg: assetCanvas }, { dense: model.fitActs.length > 260, labelsAlpha: 1, markersAlpha: 1 });
    paintShareStats(ctx, model);
    paintShareTop3(ctx, model);
    paintShareFooter(ctx);
    ctx.restore();
  }

  function canvasToPngBlob(c) {
    return new Promise(function (resolve, reject) {
      try {
        c.toBlob(function (b) { if (b) resolve(b); else reject(new Error('empty PNG blob')); }, 'image/png');
      } catch (e) { reject(e); }
    });
  }

  function buildShareCardImage(model) {
    prepareShareGeometry(model);
    var t0 = performance.now();
    return loadShareTileBg(model).then(function (bgInfo) {
      var c = document.createElement('canvas'); c.width = SHARE_W; c.height = SHARE_H;
      paintShareCard(c.getContext('2d'), model, bgInfo.canvas);
      return canvasToPngBlob(c).then(function (blob) {
        return { canvas: c, blob: blob, usedTiles: !!bgInfo.usedTiles, tileCount: bgInfo.tileCount || 0, genMs: Math.round(performance.now() - t0) };
      }, function () {
        // tainted 등으로 실패하면 타일 없이 벡터 폴백 — toBlob() 100% 성공 보장
        shareTileBg = { key: model.key, canvas: null, usedTiles: false, tileCount: 0 };
        var c2 = document.createElement('canvas'); c2.width = SHARE_W; c2.height = SHARE_H;
        paintShareCard(c2.getContext('2d'), model, null);
        return canvasToPngBlob(c2).then(function (blob) {
          return { canvas: c2, blob: blob, usedTiles: false, tileCount: 0, genMs: Math.round(performance.now() - t0), fallback: true };
        });
      });
    });
  }

  // ---------- 공유 카드 UI ----------
  function setShareStatus(text) {
    if (!shareStatusEl) return;
    shareStatusEl.textContent = text || '';
    shareStatusEl.hidden = !text;
  }

  function applyShareImage(res) {
    shareState.canvas = res.canvas;
    shareState.blob = res.blob;
    shareState.usedTiles = !!res.usedTiles;
    shareState.tileCount = res.tileCount || 0;
    shareState.blobBytes = res.blob.size;
    shareState.mime = res.blob.type || 'image/png';
    shareState.genMs = res.genMs || 0;
    shareState.cardKey = (shareState.model && shareState.model.key) || '';
    shareState.busy = false;
    if (shareState.url) { try { URL.revokeObjectURL(shareState.url); } catch (e) {} }
    shareState.url = URL.createObjectURL(res.blob);
    shareLoadingEl.hidden = true;
    if (!shareState.reelPreview) { shareImgEl.src = shareState.url; shareImgEl.hidden = false; }
    btnShareNative.disabled = false; btnShareSave.disabled = false;
    setShareStatus('');
    updateReelUi(reel.status);
  }

  function openShareCard(opts) {
    if (!state.data || !shareCardEl) { toast('공유할 이동 기록이 없어요'); return; }
    if (!shareCardEl.hidden && shareState.open) { /* 이미 열려 있으면 이미지만 최신으로 */ }
    shareState.open = true;
    shareCardEl.hidden = false;
    void shareCardEl.offsetWidth;
    shareCardEl.classList.add('show');
    resetReelForOpen();
    var model = collectShareModel();
    if (!model) { setShareStatus('공유할 이동 기록이 없어요'); return; }
    prepareShareGeometry(model);
    shareState.model = model;
    if (shareState.cardKey === model.key && shareState.blob && shareState.canvas) {
      shareLoadingEl.hidden = true;
      if (!shareState.reelPreview) { shareImgEl.src = shareState.url; shareImgEl.hidden = false; }
      btnShareNative.disabled = false; btnShareSave.disabled = false;
      setShareStatus('');
      updateReelUi(reel.status);
      return;
    }
    shareLoadingEl.hidden = false; shareImgEl.hidden = true;
    btnShareNative.disabled = true; btnShareSave.disabled = true;
    btnReel.disabled = true;
    setShareStatus('공유 이미지 만드는 중…');
    var seq = ++shareState.seq;
    shareState.busy = true;
    buildShareCardImage(model).then(function (res) {
      if (seq !== shareState.seq) return;
      applyShareImage(res);
    }).catch(function (err) {
      if (seq !== shareState.seq) return;
      shareState.busy = false;
      shareLoadingEl.hidden = true;
      setShareStatus('공유 이미지를 만들지 못했어요 — 잠시 후 다시 시도해 주세요');
      if (window.console) console.warn('timeline-map share image failed', err);
    });
  }

  function closeShareCard() {
    if (!shareCardEl) return;
    if (reel.status === 'recording') cancelReel(true);
    if (shareVideoEl) { try { shareVideoEl.pause(); } catch (e) {} }
    shareCardEl.classList.remove('show');
    shareCardEl.hidden = true;
    shareState.open = false;
  }

  function showShareImageAgain() {
    shareState.reelPreview = false;
    if (shareVideoEl) { try { shareVideoEl.pause(); } catch (e) {} shareVideoEl.hidden = true; }
    if (shareImgEl && shareState.url) { shareImgEl.src = shareState.url; shareImgEl.hidden = false; }
  }

  function downloadBlobFile(blob, filename) {
    var a = document.createElement('a');
    a.download = filename;
    a.href = URL.createObjectURL(blob);
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 6000);
  }

  function shareBlobFile(blob, filename, titleText, fallbackMsg) {
    var file = null;
    try { file = new File([blob], filename, { type: blob.type || 'application/octet-stream' }); } catch (e) {}
    var canShare = false;
    try { canShare = !!(file && navigator.share && navigator.canShare && navigator.canShare({ files: [file] })); } catch (e2) {}
    if (canShare) {
      navigator.share({ files: [file], title: titleText, text: titleText }).catch(function (err) {
        if (err && err.name === 'AbortError') return;
        downloadBlobFile(blob, filename);
        toast(fallbackMsg);
      });
    } else {
      downloadBlobFile(blob, filename);
      toast(fallbackMsg);
    }
  }

  function saveShareImage() {
    if (!shareState.blob) return;
    downloadBlobFile(shareState.blob, 'timeline-recap.png');
    toast('공유 이미지를 저장했어요 (timeline-recap.png)');
  }
  function shareImageNative() {
    if (!shareState.blob) return;
    var m = shareState.model;
    shareBlobFile(shareState.blob, 'timeline-recap.png', (m ? m.title + ' · ' + m.period : '나의 이동 기록'),
      '이 브라우저에서는 공유 시트를 지원하지 않아 PNG로 저장했어요');
  }

  // ---------- 15초 요약 릴스 (v23) ----------
  // v23에서 고친 것:
  //  1) Android Chrome은 video/mp4;codecs=avc1을 '지원'한다고 보고하면서도 stop()/onstop이
  //     지연·누락되거나 잘린/0바이트 파일을 내는 사례가 있어, WebM(vp9→vp8→webm)을 먼저 쓰고
  //     실패하면 다음 후보(최후 video/mp4)로 자동 폴백한다(WebM 미지원 iOS Safari는 자동으로 MP4 선택).
  //  2) start(250) 타임슬라이스로 250ms마다 청크를 모으고, stop() 후 2.5초 안에 onstop이 오지
  //     않으면 requestData() → 그래도 안 오면 남은 청크로 강제 완료, 청크가 없으면 다음 후보 폴백.
  //  3) 진행률은 프레임 수가 아니라 실제 경과 시간(performance.now() - startedAt) 기준 —
  //     저사양 기기에서 프레임이 느려도 정확히 15초에 100%. 별도 절대 타이머(15.8초)가
  //     setTimeout이 밀려도 무조건 stop()을 호출한다.
  //  4) onerror·빈 파일·stop 무응답 모두 배너(reelNotice)에 사유를 표시하고 조용히 멈추지 않는다.
  //  5) 생성 15초 동안 Screen Wake Lock으로 화면 꺼짐·백그라운드 스로틀을 막는다.
  //  6) '릴스 저장'은 진짜 <a href="blob:..." download="timeline-recap.webm"> 링크 —
  //     모바일 크롬에서도 사용자 직접 탭으로 저장된다(JS 합성 클릭 의존 제거).
  function reelMimeList() {
    var out = [];
    if (typeof MediaRecorder === 'undefined') return out;
    for (var i = 0; i < REEL_MIMES.length; i++) {
      var m = REEL_MIMES[i];
      try { if (MediaRecorder.isTypeSupported(m) && out.indexOf(m) < 0) out.push(m); } catch (e) {}
    }
    return out;
  }
  function pickReelMime() { var l = reelMimeList(); return l.length ? l[0] : ''; }
  function reelTypeForMime(m) { return String(m).split(';')[0] || String(m); }
  function reelExtForMime(m) { return reelTypeForMime(m).indexOf('mp4') >= 0 ? 'mp4' : 'webm'; }
  function reelMimeLabel(m) {
    var s = String(m || '');
    if (s.indexOf('mp4') >= 0) return s.indexOf('avc1') >= 0 ? 'MP4(H.264)' : 'MP4';
    if (s.indexOf('vp9') >= 0) return 'WebM(VP9)';
    if (s.indexOf('vp8') >= 0) return 'WebM(VP8)';
    if (s.indexOf('webm') >= 0) return 'WebM';
    return s || '영상';
  }

  function reelCursorAt(model, rs, targetW) {
    var ras = model.reelActs || [], drawer = rs.drawer;
    while (drawer.doneIdx < ras.length && ras[drawer.doneIdx].end <= targetW) {
      var ra = ras[drawer.doneIdx], fa = ra.fa;
      var dp = drawer.paths[fa.mode] || (drawer.paths[fa.mode] = new Path2D());
      try { dp.addPath(fa.path); } catch (e) {}
      drawer.km += fa.dist;
      drawer.doneIdx++;
    }
    var out = { mode: null, x: 0, y: 0, T: model.t1, km: drawer.km, moveCount: drawer.doneIdx, frac: 1, idx: drawer.doneIdx - 1, done: true, partialPath: null, partialMode: null, place: '' };
    if (drawer.doneIdx < ras.length) {
      var ra2 = ras[drawer.doneIdx], fa2 = ra2.fa;
      var frac = Math.max(0, Math.min(1, (targetW - ra2.start) / ra2.w));
      var pts = fa2.pts, n = pts.length;
      var T = fa2.t0 + (fa2.t1 - fa2.t0) * frac;
      var lo = 0, hi = n - 1;
      while (lo < hi) { var mid = (lo + hi) >> 1; if (pts[mid][2] < T) lo = mid + 1; else hi = mid; }
      var j = lo, x, y;
      if (j <= 0) { x = pts[0][0]; y = pts[0][1]; j = 0; }
      else {
        var pA = pts[j - 1], pB = pts[j];
        var dtp = pB[2] - pA[2];
        var f2 = dtp > 0 ? Math.max(0, Math.min(1, (T - pA[2]) / dtp)) : 1;
        x = pA[0] + (pB[0] - pA[0]) * f2;
        y = pA[1] + (pB[1] - pA[1]) * f2;
      }
      var pp = new Path2D(); pp.moveTo(pts[0][0], pts[0][1]);
      for (var q = 1; q <= j; q++) pp.lineTo(pts[q][0], pts[q][1]);
      if (j > 0) pp.lineTo(x, y);
      out.mode = fa2.mode; out.x = x; out.y = y; out.T = T; out.frac = frac; out.idx = drawer.doneIdx;
      out.km = drawer.km + fa2.dist * frac; out.moveCount = drawer.doneIdx;
      out.partialPath = pp; out.partialMode = fa2.mode; out.done = false;
      out.place = reelPlaceLabel(model, fa2, x, y);
    } else if (ras.length) {
      var last = ras[ras.length - 1].fa, lp = last.pts[last.pts.length - 1];
      out.mode = last.mode; out.x = lp[0]; out.y = lp[1]; out.T = model.t1; out.km = drawer.km; out.moveCount = ras.length;
      out.idx = ras.length - 1;
      out.place = reelPlaceLabel(model, last, lp[0], lp[1]);
    } else {
      var rect = SHARE_MAP_RECT;
      out.x = rect.x + rect.w / 2; out.y = rect.y + rect.h / 2; out.place = '';
    }
    return out;
  }

  function reelPlaceLabel(model, fa, x, y) {
    if (fa.long) {
      var pts = fa.a.pts, p0 = pts[0], p1 = pts[pts.length - 1];
      var o = placeNameAt(p0[0], p0[1]), dt = placeNameAt(p1[0], p1[1]);
      if (o && dt && o !== dt) return o + ' → ' + dt;
      if (o) return o + ' →';
      if (dt) return '→ ' + dt;
    }
    var ll = shareLatLngFromFit(model, x, y);
    var nm = ll ? placeNameAt(ll[0], ll[1]) : null;
    if (nm) return nm;
    return '이동 중';
  }

  function paintReelHud(ctx, model, cur, progress, tMs, alpha) {
    if (alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    var x = 56, y = 1308, w = 968, h = 270;
    roundRect(ctx, x, y, w, h, 34);
    ctx.fillStyle = 'rgba(255,255,255,.045)'; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,.1)'; ctx.stroke();
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    var dateStr = fmtYmdKor(cur.T);
    var ds = fitFontSize(ctx, dateStr, 560, '800', 54);
    ctx.font = '800 ' + ds + 'px ' + FONT; ctx.fillStyle = '#F3F7FC';
    ctx.fillText(dateStr, x + 34, y + 82);
    var place = cur.place || '이동 중';
    var ps = fitFontSize(ctx, place, 570, '700', 44);
    ctx.beginPath(); ctx.arc(x + 46, y + 146, 9, 0, TAU); ctx.fillStyle = '#FF7A59'; ctx.fill();
    ctx.font = '700 ' + ps + 'px ' + FONT; ctx.fillStyle = '#FFD166';
    ctx.fillText(place, x + 70, y + 161);
    var kmTxt = fmtKm(cur.km);
    ctx.textAlign = 'right';
    ctx.font = '900 62px ' + FONT; ctx.fillStyle = '#F3F7FC';
    var kw = ctx.measureText(kmTxt).width;
    ctx.fillText(kmTxt, x + w - 108, y + 102);
    ctx.textAlign = 'left'; ctx.font = '700 30px ' + FONT; ctx.fillStyle = '#9fb0c5';
    ctx.fillText('km', x + w - 98, y + 102);
    ctx.textAlign = 'right'; ctx.font = '600 30px ' + FONT; ctx.fillStyle = '#93a3b8';
    ctx.fillText('이동 ' + cur.moveCount.toLocaleString('en-US') + ' / ' + model.moveCountText, x + w - 34, y + 161);
    // 타임라인 진행 바
    var bx = 56, by = 1612, bw = 968, bh = 12;
    ctx.textAlign = 'left';
    roundRect(ctx, bx, by, bw, bh, 6); ctx.fillStyle = 'rgba(255,255,255,.09)'; ctx.fill();
    var fw = Math.max(bh, bw * Math.max(0, Math.min(1, progress)));
    roundRect(ctx, bx, by, fw, bh, 6); ctx.fillStyle = '#FFD166'; ctx.fill();
    ctx.restore();
  }

  function drawReelAt(ctx, model, assets, tMs, timing) {
    var rs = reel.rs;
    // v26: 선택한 길이(15초/30초)의 단계 타임라인 — 재생 → 줌아웃 → 엔드카드
    var T = timing || (reel.attempt && reel.attempt.timing) || reel.timing || reelTiming(reel.len);
    var rect = SHARE_MAP_RECT;
    var rcx = rect.x + rect.w / 2, rcy = rect.y + rect.h / 2;
    // v25: 720×1280 실제 캔버스 — 1080×1920 논리 좌표를 REEL_SCALE(2/3) 배율로 그린다
    sharePaintBase = REEL_SCALE;
    ctx.setTransform(REEL_SCALE, 0, 0, REEL_SCALE, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, SHARE_W, SHARE_H);
    var dense = model.fitActs.length > 260;
    if (tMs < T.playMs) {
      var p = Math.max(0, Math.min(1, tMs / T.playMs));
      var targetW = p * model.reelTotalW;
      var cur = reelCursorAt(model, rs, targetW);
      rs.trail.push({ x: cur.x, y: cur.y, t: tMs });
      while (rs.trail.length && tMs - rs.trail[0].t > 850) rs.trail.shift();
      if (rs.trail.length > 48) rs.trail.splice(0, rs.trail.length - 48);
      var FOLLOW_K = 2.15;
      // v25: 본편과 같은 임계 감쇠 스프링(위치 cx,cy + 속도 vx,vy) — 하드 클램프 벽·지수 이징 제거
      if (!rs.camInit) { rs.cam = { k: FOLLOW_K, cx: cur.x, cy: cur.y, vx: 0, vy: 0 }; rs.camInit = true; }
      var dt = rs.dt || 33;
      rs.cam.k = FOLLOW_K;
      var rMinDim = Math.min(rect.w, rect.h);
      followSpring(rs.cam, cur.x, cur.y, dt / 1000, REEL_CAM_SMOOTH_S, rMinDim * REEL_CAM_SOFT_FRAC, REEL_CAM_SOFT_GAIN, REEL_CAM_MAX_STEP);
      paintShareBase(ctx);
      paintShareHeader(ctx, model);
      paintShareMapPanel(ctx, model, assets, {
        camera: rs.cam, reelDrawer: rs.drawer, reelCursor: cur, dense: dense,
        trail: rs.trail, trailNow: tMs, trailColor: (MODE_MAP[cur.mode] || MODE_MAP.vehicle).color,
        cursor: cur, pulse: (tMs % 1100) / 1100, cursorAlpha: 1, labelsAlpha: 0, markersAlpha: 0
      });
      paintReelHud(ctx, model, cur, p, tMs, 1);
      paintShareFooter(ctx);
      return;
    }
    if (!rs.endCur) {
      rs.endCur = reelCursorAt(model, rs, model.reelTotalW);
      rs.camAtEnd = { k: rs.cam ? rs.cam.k : 2.15, cx: rs.cam ? rs.cam.cx : rcx, cy: rs.cam ? rs.cam.cy : rcy };
    }
    if (tMs < T.zoomMs) {
      var zf = Math.max(0, Math.min(1, (tMs - T.playMs) / (T.zoomMs - T.playMs)));
      var ze = easeInOutCubic(zf);
      var cam = {
        k: rs.camAtEnd.k + (1 - rs.camAtEnd.k) * ze,
        cx: rs.camAtEnd.cx + (rcx - rs.camAtEnd.cx) * ze,
        cy: rs.camAtEnd.cy + (rcy - rs.camAtEnd.cy) * ze
      };
      paintShareBase(ctx);
      paintShareHeader(ctx, model);
      paintShareMapPanel(ctx, model, assets, {
        camera: cam, reelDrawer: rs.drawer, reelCursor: rs.endCur, dense: dense,
        cursor: rs.endCur, pulse: (tMs % 1100) / 1100, cursorAlpha: Math.max(0, 1 - zf * 1.4),
        labelsAlpha: smooth01((zf - 0.45) / 0.55), markersAlpha: smooth01((zf - 0.2) / 0.6), trail: null
      });
      paintReelHud(ctx, model, rs.endCur, 1, tMs, 1 - smooth01((zf - 0.12) / 0.55));
      paintShareFooter(ctx);
      return;
    }
    // v26: 엔드카드 페이드인 = 엔드카드 구간의 앞 절반(15초 1.0초 / 30초 1.5초), 나머지는 완성 카드 유지
    var ef = Math.max(0, Math.min(1, (tMs - T.zoomMs) / Math.max(1, T.endFadeMs)));
    var ea = ef * ef * (3 - 2 * ef);
    paintShareBase(ctx);
    paintShareHeader(ctx, model);
    paintShareMapPanel(ctx, model, assets, { camera: { k: 1, cx: rcx, cy: rcy }, reelDrawer: rs.drawer, reelCursor: null, dense: dense, labelsAlpha: 1, markersAlpha: 1 });
    paintShareFooter(ctx);
    if (assets.cardCanvas) {
      ctx.globalAlpha = ea;
      ctx.drawImage(assets.cardCanvas, 0, 0);
      ctx.globalAlpha = 1;
    }
  }

  function setReelStage(text) {
    reel.stage = text || '';
    if (reelTextEl) reelTextEl.textContent = reel.stage;
  }
  function setReelNotice(text, kind) {
    if (!reelNoticeEl) return;
    reelNoticeEl.textContent = text || '';
    reelNoticeEl.hidden = !text;
    reelNoticeEl.className = 'reel-notice' + (kind ? ' ' + kind : '');
  }
  function updateReelProgress(p) {
    var pct = Math.round(Math.max(0, Math.min(1, p)) * 100);
    if (reelBarFillEl) reelBarFillEl.style.width = pct + '%';
    if (pct >= 100) setReelStage('마무리 인코딩 중… 100%');
    else setReelStage('릴스 생성 중... ' + pct + '%');
  }

  // v26: 결과 파일 이름·공유 제목은 '그 영상을 실제로 만든 길이'(doneLen)를 쓴다.
  //  길이를 바꿔도 이미 만든 파일의 이름은 그대로다.
  function reelDoneLen() { return normReelLen(reel.doneLen || reel.len); }
  function reelFileBase() { return 'timeline-recap-' + reelDoneLen() + 's'; }
  function reelTitleLabel() { return reelDoneLen() + '초 릴스'; }

  // v26: 15초 | 30초 세그먼트 — 선택값을 localStorage에 기억하고 버튼·안내를 즉시 갱신한다.
  function setReelLen(len) {
    var n = normReelLen(len);
    if (reel.status === 'recording') { toast('릴스 생성 중에는 길이를 바꿀 수 없어요'); return false; }
    saveReelLenPref(n);
    if (reel.len !== n) {
      reel.len = n;
      // 이미 만든 다른 길이의 영상은 지우지 않고 그대로 둔다(저장·공유는 그 영상의 길이 이름으로 계속 동작),
      //  버튼 라벨은 새 길이 기준으로 바로 바뀐다.
      if (reel.status === 'done' && reel.doneLen && normReelLen(reel.doneLen) !== n) {
        setReelNotice(reelDoneLen() + '초 릴스는 그대로 저장·공유할 수 있어요 — ' + n + '초 릴스는 버튼을 누르면 새로 만들어요', 'warn');
      } else setReelNotice('');
    }
    updateReelUi(reel.status);
    return true;
  }

  function updateReelUi(state) {
    if (!btnReel) return;
    var st = state || reel.status;
    var supported = !!pickReelMime();
    var T = reelTiming(reel.len), len = T.len;
    reelProgressEl.hidden = st !== 'recording';
    btnReelCancel.hidden = st !== 'recording';
    reelDoneEl.hidden = st !== 'done';
    // v26: 세그먼트 상태 — 녹화 중에는 잠금
    for (var li = 0; li < reelLenBtns.length; li++) {
      var lb = reelLenBtns[li];
      var ll = normReelLen(lb.getAttribute('data-reel-len'));
      lb.setAttribute('aria-pressed', ll === len ? 'true' : 'false');
      lb.disabled = (st === 'recording');
    }
    if (st === 'recording') {
      btnReel.disabled = true;
      btnReel.textContent = '🎬 ' + len + '초 릴스 생성 중…';
      if (reelNoteEl) reelNoteEl.hidden = true;
    } else if (st === 'done') {
      btnReel.disabled = false;
      // 이미 같은 길이로 만든 영상이 있으면 '다시 만들기', 다른 길이로 바꿨으면 새 길이로 처음 만들기
      btnReel.textContent = (normReelLen(reel.doneLen) === len) ? ('🎬 ' + len + '초 릴스 다시 만들기') : ('🎬 ' + len + '초 릴스');
      if (reelNoteEl) reelNoteEl.hidden = true;
    } else if (st === 'error') {
      btnReel.disabled = !supported || shareState.busy || !shareState.blob;
      btnReel.textContent = '🎬 ' + len + '초 릴스 다시 시도';
      if (reelNoteEl) reelNoteEl.hidden = true;
    } else {
      btnReel.disabled = !supported || shareState.busy || !shareState.blob;
      btnReel.textContent = '🎬 ' + len + '초 릴스';
      if (reelNoteEl) {
        reelNoteEl.hidden = false;
        reelNoteEl.textContent = supported
          ? (len + '초(재생 ' + (T.playMs / 1000) + '초 + 줌아웃 ' + ((T.zoomMs - T.playMs) / 1000) + '초 + 엔드카드 ' + ((T.totalMs - T.zoomMs) / 1000) + '초) · 720×1280 · 24fps · 브라우저 안에서만 생성 · 화면이 가려지면 돌아와서 처음부터 다시 녹화')
          : '이 브라우저는 영상 녹화(MediaRecorder)를 지원하지 않아요';
      }
    }
  }

  function resetReelSaveLink() {
    if (!btnReelSave) return;
    btnReelSave.removeAttribute('href');
    btnReelSave.removeAttribute('download');
    btnReelSave.setAttribute('aria-disabled', 'true');
  }

  function clearReelPreview() {
    if (reel.url) { try { URL.revokeObjectURL(reel.url); } catch (e) {} reel.url = ''; }
    if (shareVideoEl) {
      try { shareVideoEl.pause(); } catch (e2) {}
      shareVideoEl.removeAttribute('src');
      try { shareVideoEl.load(); } catch (e3) {}
      shareVideoEl.hidden = true;
    }
    shareState.reelPreview = false;
    reel.blob = null; reel.size = 0; reel.frames = 0; reel.progress = 0; reel.doneLen = 0;
    resetReelSaveLink();
    if (shareImgEl && shareState.url) { shareImgEl.src = shareState.url; shareImgEl.hidden = false; }
  }

  // ---------- v23/v25: 타이머·스트림·Wake Lock ----------
  function clearReelAttemptTimers() {
    clearTimeout(reel.timer); reel.timer = 0;
    clearTimeout(reel.stopTimer); reel.stopTimer = 0;
    clearTimeout(reel.hardTimer); reel.hardTimer = 0;
    clearTimeout(reel.safetyTimer); reel.safetyTimer = 0;
    clearTimeout(reel.retryTimer); reel.retryTimer = 0;
    clearTimeout(reel.stopWatch); reel.stopWatch = 0;
    clearTimeout(reel.dataTimer); reel.dataTimer = 0;
    clearTimeout(reel.restartTimer); reel.restartTimer = 0;
  }
  function stopReelStream(stream) {
    if (!stream) return;
    try { stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} }); } catch (e2) {}
  }
  function acquireReelWakeLock() {
    try {
      if (!navigator.wakeLock || !navigator.wakeLock.request) return;
      navigator.wakeLock.request('screen').then(function (wl) {
        if (reel.status !== 'recording' || reel.cancel) { try { wl.release(); } catch (e) {} return; }
        reel.wakeLock = wl;
      }).catch(function () {});
    } catch (e) {}
  }
  function releaseReelWakeLock() {
    if (reel.wakeLock) { try { reel.wakeLock.release(); } catch (e) {} reel.wakeLock = null; }
  }

  // ---------- v25: 화면 가림(다른 앱 전환·화면 꺼짐) 대응 — 일시정지 대신 '버리고 처음부터 다시' ----------
  // v24는 hidden에서 MediaRecorder.pause()→resume()으로 이어 녹화했는데, 실제 안드로이드 크롬에서
  // 녹화가 6.8초·10.9초에서 끝나는 신고가 왔다(canvas.captureStream은 hidden 순간부터 새 프레임을
  // 내보내지 않고, pause/resume을 거쳐도 재개된 타임라인이 신뢰할 수 없다).
  // v25는 화면이 가려지거나 2.5초 이상 프레임이 끊기면 그 시도를 버리고, 화면이 돌아왔을 때
  // 새 MediaRecorder·새 스트림으로 처음부터 다시 녹화한다 → 항상 깨끗한 15.0초 타임라인.
  function armReelSafety(att) {
    // v25: 벽시계 조기 종료 금지. 정상 종료는 애니메이션이 totalMs까지 그린 뒤(step이 tMs>=totalMs)
    //  스스로 결정한다. 이 타이머는 아무 일도 없을 때만 쓰는 최후 비상 장치다.
    // v26: 비상 타이머 = 선택 길이 × 3 (15초 → 45초, 30초 → 90초)
    var wallMs = att.timing.totalMs * REEL_SAFETY_FACTOR;
    clearTimeout(reel.safetyTimer); reel.safetyTimer = 0;
    reel.safetyTimer = setTimeout(function () {
      if (att.closed || att.stopRequested) return;
      if (reel.status !== 'recording' || reel.attempt !== att) return;
      if (window.console) console.warn('[timeline-map] reel safety timer (' + (wallMs / 1000) + 's) fired:', att.mime, 'lastTMs', Math.round(att.lastTMs || 0));
      if (reelIsHidden()) { abortReelAttempt(att, 'hidden', 0); return; }
      requestStopReel(att, 'safety-timeout');
    }, wallMs);
  }
  function reelIsHidden() {
    try { return !!(document.hidden || document.visibilityState === 'hidden'); } catch (e) { return false; }
  }
  // 이번 시도를 버리고(청크 폐기) 화면이 보이면/지금 바로 처음부터 다시 녹화한다.
  function abortReelAttempt(att, reason, gapMs) {
    if (!att || att.closed) return;
    att.closed = true; att.aborted = true;
    clearReelAttemptTimers();
    stopReelStream(att.stream);
    try { if (att.rec && att.rec.state !== 'inactive') att.rec.stop(); } catch (e) {}
    if (reel.attempt === att) reel.attempt = null;
    if (reel.cancel || reel.status !== 'recording') return;
    if (reason === 'hidden') reel.hiddenAborts = (reel.hiddenAborts || 0) + 1;
    else reel.stallAborts = (reel.stallAborts || 0) + 1;
    if (window.console) console.warn('[timeline-map] reel attempt aborted:', reason, gapMs ? Math.round(gapMs) + 'ms' : '', 'at', Math.round(att.lastTMs || 0), 'ms of', att.mime);
    if ((reel.hiddenAborts + reel.stallAborts) > REEL_MAX_RESTARTS) {
      reelAllFailed(reason === 'hidden' ? '화면이 자꾸 가려져 녹화를 끝내지 못했어요 — 화면을 켜 둔 채로 다시 시도해 주세요'
        : '기기 부하로 녹화가 자꾸 멈춰요 — 잠시 후 다시 시도해 주세요');
      return;
    }
    reel.progress = 0; if (reelBarFillEl) reelBarFillEl.style.width = '0%';
    if (reelIsHidden()) {
      reel.restarting = true;
      setReelStage('화면이 가려져 녹화를 멈췄어요 — 돌아오면 처음부터 다시 녹화합니다');
      setReelNotice('화면이 가려져 이번 녹화는 취소했어요 — 돌아오면 처음부터 다시 녹화합니다', 'warn');
    } else {
      reel.restarting = true;
      var atSec = fmtReelSec(att.lastTMs || 0);
      setReelStage('처음부터 다시 녹화 중…');
      setReelNotice('녹화가 ' + atSec + '에서 멈춰(' + (reason === 'hidden' ? '화면 가림' : '프레임 정지') + ') 처음부터 다시 녹화합니다', 'warn');
      reel.restartTimer = setTimeout(function () {
        if (reel.status === 'recording' && !reel.cancel) startReelAttempt(att.idx);
      }, 180);
    }
  }
  function resumeReelAfterHidden() {
    if (reel.status !== 'recording' || !reel.restarting || reel.cancel) return;
    if (reelIsHidden()) return;
    var idx = reel.attemptIdx >= 0 ? reel.attemptIdx : 0;
    setReelStage('처음부터 다시 녹화 중…');
    startReelAttempt(idx);
  }
  function onReelVisibilityChange() {
    if (reel.status !== 'recording') return;
    if (reelIsHidden()) {
      var att = reel.attempt;
      if (att && !att.closed && !att.stopRequested) abortReelAttempt(att, 'hidden', 0);
      return;
    }
    resumeReelAfterHidden();
  }

  function resetReelForOpen() {
    if (reel.status === 'recording') cancelReel(true);
    clearReelAttemptTimers();
    releaseReelWakeLock();
    reel.cancel = false; reel.restarting = false;
    clearReelPreview();
    reel.status = 'idle'; reel.progress = 0; reel.error = ''; reel.attempt = null; reel.attempts = []; reel.stage = '';
    setReelNotice('');
    updateReelProgress(0);
    updateReelUi('idle');
  }

  function startReel() {
    if (reel.status === 'recording') return;
    var model = shareState.model || collectShareModel();
    if (!model) { toast('공유할 이동 기록이 없어요'); return; }
    var cands = reelMimeList();
    if (!cands.length) { reel.status = 'unsupported'; updateReelUi('unsupported'); toast('이 브라우저는 영상 생성을 지원하지 않아요'); return; }
    prepareShareGeometry(model);
    if (reel.status === 'done' || reel.status === 'error') clearReelPreview();
    // v26: 시작 시점의 선택 길이(15/30)를 이번 녹화에 고정한다
    reel.runLen = normReelLen(reel.len);
    reel.timing = reelTiming(reel.runLen);
    var waitImage = (!shareState.canvas || shareState.cardKey !== model.key)
      ? buildShareCardImage(model).then(function (res) { applyShareImage(res); })
      : Promise.resolve();
    waitImage.then(function () {
      if (reel.status === 'recording') return;
      // v25: 릴스 캔버스는 720×1280 (논리 좌표 1080×1920을 REEL_SCALE=2/3 배율로 그린다)
      var canvas = document.createElement('canvas'); canvas.width = REEL_W; canvas.height = REEL_H;
      var ctx = canvas.getContext('2d');
      var assets = { tileBg: (shareTileBg && shareTileBg.key === model.key) ? shareTileBg.canvas : null, cardCanvas: shareState.canvas };
      reel.model = model; reel.canvas = canvas; reel.ctx = ctx; reel.assets = assets;
      reel.candidates = cands; reel.attemptIdx = -1; reel.attempts = []; reel.attempt = null;
      reel.cancel = false; reel.error = ''; reel.frames = 0; reel.chunks = [];
      reel.actualMs = 0; reel.truncated = false; reel.truncRetries = 0;
      reel.stopReason = ''; reel.wallMs = 0; reel.drawnFrames = 0; reel.requestedFrames = 0; reel.captureMode = '';
      reel.hiddenAborts = 0; reel.stallAborts = 0; reel.restarting = false;
      clearReelAttemptTimers();
      setReelNotice('');
      startReelAttempt(0);
    }).catch(function (err) {
      reel.status = 'error'; reel.error = '릴스 준비 중 문제가 생겼어요: ' + String(err && err.message || err);
      updateReelUi('error'); setReelNotice(reel.error, 'err');
      toast('릴스 준비 중 문제가 생겼어요');
    });
  }

  // 후보 코덱 하나로 실제 녹화를 시작한다. 실패하면 nextReelAttemptOrFail이 다음 후보로 넘긴다.
  function startReelAttempt(idx) {
    if (reel.cancel) return;
    var mime = reel.candidates[idx];
    if (!mime) { reelAllFailed('사용할 수 있는 영상 코덱이 없어요'); return; }
    var model = reel.model, canvas = reel.canvas, ctx = reel.ctx, assets = reel.assets;
    var timing = reelTiming(reel.runLen || reel.len);
    var stream = null, rec = null, manual = false, vtrack = null;
    try {
      // v25: captureStream(0) + track.requestFrame() 수동 프레임 공급(Chrome·Firefox).
      //  브라우저가 30fps로 알아서 밀어 넣는 대신, 그린 프레임만 24fps 간격으로 정확히 1장씩 넘겨
      //  저사양 폰에서도 인코더 큐가 무한정 쌓이지 않는다. requestFrame이 없으면 captureStream(24) 폴백.
      stream = canvas.captureStream(0);
      vtrack = (stream.getVideoTracks && stream.getVideoTracks()[0]) || null;
      if (vtrack && typeof vtrack.requestFrame === 'function') manual = true;
      else { stopReelStream(stream); stream = null; vtrack = null; stream = canvas.captureStream(REEL_FPS); vtrack = (stream.getVideoTracks && stream.getVideoTracks()[0]) || null; }
      rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: REEL_VIDEO_BPS });
    } catch (e) {
      stopReelStream(stream);
      reel.status = 'recording'; reel.attemptIdx = idx;
      nextReelAttemptOrFail({ mime: mime, bytes: 0, closed: true }, '시작 실패: ' + String(e && e.message || e));
      return;
    }
    var att = {
      idx: idx, mime: mime, type: reelTypeForMime(mime), ext: reelExtForMime(mime),
      rec: rec, stream: stream, chunks: [], bytes: 0, frames: 0,
      // v26: 이 시도에 고정된 길이·단계 타임라인
      len: timing.len, timing: timing,
      closed: false, stopRequested: false, startedAt: 0, stopAt: 0,
      // v25: 캡처 방식·프레임 계수·종료 사유·벽시계 진단
      manualTrack: manual ? vtrack : null, captureMode: manual ? 'requestFrame' : 'auto',
      drawnFrames: 0, requestedFrames: 0, stopReason: '', wallMs: 0,
      lastTMs: 0, lastFrame: 0, lastTick: 0, step: null, aborted: false
    };
    reel.attempt = att; reel.attemptIdx = idx; reel.rec = rec; reel.stream = stream;
    reel.mime = mime; reel.type = att.type; reel.ext = att.ext; reel.chunks = att.chunks;
    reel.status = 'recording'; reel.progress = 0; reel.frames = 0; reel.error = ''; reel.restarting = false;
    reel.stopReason = ''; reel.wallMs = 0; reel.drawnFrames = 0; reel.requestedFrames = 0; reel.captureMode = att.captureMode;
    reel.rs = { drawer: { doneIdx: 0, paths: {}, km: 0 }, cam: null, camInit: false, dt: 1000 / REEL_FPS, trail: [], timing: timing };
    if (idx > 0 || (reel.hiddenAborts + reel.stallAborts) > 0) setReelNotice(reelMimeLabel(mime) + '로 녹화 중…', 'warn');
    else setReelNotice('');
    updateReelProgress(0);
    updateReelUi('recording');

    rec.ondataavailable = function (ev) {
      if (ev && ev.data && ev.data.size) { att.chunks.push(ev.data); att.bytes += ev.data.size; }
    };
    rec.onstop = function () { finishReelAttempt(att); };
    rec.onerror = function (ev) {
      var reason = 'MediaRecorder 오류';
      try {
        if (ev && ev.error) reason = (ev.error.name || 'MediaRecorder 오류') + (ev.error.message ? ': ' + ev.error.message : '');
      } catch (e1) {}
      reelAttemptFailed(att, reason);
    };
    if (vtrack) {
      try {
        vtrack.onended = function () {
          if (!att.closed && !att.stopRequested && reel.status === 'recording' && reel.attempt === att) {
            if (window.console) console.warn('[timeline-map] reel video track ended unexpectedly');
            abortReelAttempt(att, 'stall', 0);
          }
        };
      } catch (e0) {}
    }
    try { rec.start(REEL_TIMESLICE_MS); }
    catch (e2) {
      reelAttemptFailed(att, '녹화 시작 실패: ' + String(e2 && e2.message || e2));
      return;
    }
    acquireReelWakeLock();

    function pushFrame() {
      if (!att.manualTrack) return;
      try { att.manualTrack.requestFrame(); att.requestedFrames++; reel.requestedFrames++; } catch (e5) {}
    }

    var started = performance.now();
    att.startedAt = started; reel.startedAt = started;
    att.lastFrame = started; att.lastTick = started; att.lastTMs = 0;
    try { drawReelAt(ctx, model, assets, 0, timing); att.drawnFrames++; reel.drawnFrames++; } catch (e3) { if (window.console) console.warn('reel frame 0', e3); }
    pushFrame();

    // 최후 비상 타이머(선택 길이×3초) — 정상 종료는 아래 step이 애니메이션 totalMs를 실제로 그린 뒤 결정한다
    armReelSafety(att);

    function step() {
      if (reel.cancel || reel.status !== 'recording' || reel.attempt !== att || att.closed) return;
      if (att.stopRequested) return;
      // 화면이 가려졌으면 visibilitychange가 늦게 와도 여기서 즉시 버리고 다시 시작한다
      if (reelIsHidden()) { abortReelAttempt(att, 'hidden', 0); return; }
      var now = performance.now();
      // v25: 직전 프레임과 2.5초 이상 공백(화면 꺼짐·메인 스레드 정지)이면 그 구간은 녹화에 없다 → 이번 시도 폐기
      if (att.lastTick && (now - att.lastTick) > REEL_STALL_GAP_MS) {
        abortReelAttempt(att, 'stall', now - att.lastTick);
        return;
      }
      att.lastTick = now;
      var T = att.timing;
      var tMs = Math.min(T.totalMs, Math.max(0, now - att.startedAt));
      var dt = Math.max(8, Math.min(120, now - att.lastFrame)); att.lastFrame = now;
      reel.rs.dt = dt;
      try { drawReelAt(ctx, model, assets, tMs, T); } catch (e4) { if (window.console) console.warn('reel frame', e4); }
      att.drawnFrames++; reel.drawnFrames++;
      pushFrame();
      reel.frames++; att.frames++;
      att.lastTMs = tMs;
      reel.progress = Math.min(1, tMs / T.totalMs);
      updateReelProgress(reel.progress);
      // v25: 벽시계가 아니라 '애니메이션이 totalMs 엔드카드까지 실제로 그렸는가'로 종료한다
      if (tMs >= T.totalMs) { finishReelAnimation(att, 'anim-complete'); return; }
      // 24fps 간격 유지 — 그리기+인코딩이 이보다 오래 걸리면 쉽게 다음 프레임으로(실시간 유지)
      var wait = Math.max(0, REEL_FRAME_MS - (performance.now() - now));
      reel.timer = setTimeout(step, wait);
    }
    att.step = step;
    reel.timer = setTimeout(step, REEL_FRAME_MS);
  }

  // v25: 애니메이션 15.0초 완료 — 엔드카드 프레임을 한 번 더 그려 스트림에 요청하고,
  //  REEL_DRAIN_MS(450ms) 동안 인코더가 남은 프레임을 삼키게 둔 뒤 requestData()→stop()한다.
  function finishReelAnimation(att, reason) {
    if (!att || att.closed || att.stopRequested) return;
    att.stopRequested = true;
    att.stopReason = reason || 'anim-complete';
    att.stopAt = performance.now();
    att.wallMs = Math.round(att.stopAt - att.startedAt);
    clearTimeout(reel.timer); reel.timer = 0;
    clearTimeout(reel.safetyTimer); reel.safetyTimer = 0;
    try {
      drawReelAt(reel.ctx, reel.model, reel.assets, att.timing.totalMs, att.timing);
      att.drawnFrames++; reel.drawnFrames++;
      if (att.manualTrack) { try { att.manualTrack.requestFrame(); att.requestedFrames++; reel.requestedFrames++; } catch (e5) {} }
    } catch (e) { if (window.console) console.warn('reel final frame', e); }
    reel.progress = 1; updateReelProgress(1);
    reel.stopTimer = setTimeout(function () { doStopReel(att); }, REEL_DRAIN_MS);
  }

  // 강제 종료(테스트 stopNow · 45초 비상 타이머): 160ms 뒤 stop()을 호출하고 감시 타이머를 건다.
  function requestStopReel(att, reason) {
    if (!att || att.closed || att.stopRequested) return;
    att.stopRequested = true;
    att.stopReason = reason || 'external-stop';
    att.stopAt = performance.now();
    att.wallMs = Math.round(att.stopAt - att.startedAt);
    clearTimeout(reel.timer); reel.timer = 0;
    clearTimeout(reel.safetyTimer); reel.safetyTimer = 0;
    reel.progress = 1; updateReelProgress(1);
    reel.stopTimer = setTimeout(function () { doStopReel(att); }, 160);
  }
  function doStopReel(att) {
    if (!att || att.closed) return;
    if (!att.stopAt) { att.stopAt = performance.now(); att.wallMs = Math.round(att.stopAt - att.startedAt); }
    // v25: stop() 직전에 requestData()로 마지막 프레임까지 체크샷·청크로 밀어낸다
    try { if (att.rec.state === 'recording' && att.rec.requestData) att.rec.requestData(); } catch (e0) {}
    reel.stopTimer = setTimeout(function () {
      if (!att || att.closed) return;
      try {
        if (att.rec.state !== 'inactive') att.rec.stop();
        else finishReelAttempt(att);
      } catch (e) {
        reelAttemptFailed(att, 'stop() 실패: ' + String(e && e.message || e));
      }
    }, 70);
    // stop() 후 2.5초 안에 onstop이 안 오면 requestData() → 그래도 안 오면 남은 청크로 강제 완료
    reel.stopWatch = setTimeout(function () {
      if (att.closed) return;
      if (window.console) console.warn('[timeline-map] reel stop watchdog fired:', att.mime);
      try { if (att.rec.state !== 'inactive' && att.rec.requestData) att.rec.requestData(); } catch (e2) {}
      reel.hardTimer = setTimeout(function () {
        if (att.closed) return;
        if (att.chunks.length && att.bytes > 0) finishReelAttempt(att, true);
        else reelAttemptFailed(att, '녹화 종료 응답 없음(0바이트)');
      }, REEL_STOP_HARD_MS);
    }, REEL_STOP_WATCHDOG_MS);
  }

  // onstop(정상 종료) 또는 워치독 강제 완료 — 청크를 Blob으로 묶어 성공/폴백을 결정한다.
  function finishReelAttempt(att) {
    if (!att || att.closed) return;
    att.closed = true;
    clearReelAttemptTimers();
    stopReelStream(att.stream);
    if (reel.cancel || reel.attempt !== att) return;
    if (reel.status !== 'recording') return;
    var blob = null;
    try { blob = new Blob(att.chunks, { type: att.type }); } catch (e) { blob = null; }
    if (!blob || !blob.size) { nextReelAttemptOrFail(att, '빈 파일(0바이트)'); return; }
    reelAttemptSucceeded(att, blob);
  }

  // onerror·stop 실패 등: 이번 후보를 버리고 다음 후보로 자동 폴백(또는 최종 실패 표시).
  function reelAttemptFailed(att, reason) {
    if (!att || att.closed) return;
    att.closed = true;
    clearReelAttemptTimers();
    stopReelStream(att.stream);
    if (reel.attempt === att) reel.attempt = null;
    if (reel.cancel) return;
    if (window.console) console.warn('[timeline-map] reel attempt failed:', att.mime, reason);
    nextReelAttemptOrFail(att, reason);
  }

  function nextReelAttemptOrFail(att, reason) {
    reel.attempts.push({ mime: att.mime, bytes: att.bytes || 0, ok: false, reason: reason });
    var next = reel.attemptIdx + 1;
    if (reel.candidates && next < reel.candidates.length) {
      setReelNotice(reelMimeLabel(att.mime) + ' 실패(' + reason + ') → ' + reelMimeLabel(reel.candidates[next]) + '로 다시 시도 중…', 'warn');
      setReelStage('다른 방식으로 다시 시도 중…');
      reel.progress = 0;
      if (reelBarFillEl) reelBarFillEl.style.width = '0%';
      reel.retryTimer = setTimeout(function () { startReelAttempt(next); }, 150);
      return;
    }
    reelAllFailed(reason);
  }

  function reelAllFailed(reason) {
    clearReelAttemptTimers();
    releaseReelWakeLock();
    stopReelStream(reel.stream);
    reel.status = 'error'; reel.error = reason || '알 수 없는 오류';
    reel.progress = 0; reel.attempt = null;
    updateReelUi('error');
    setReelNotice('릴스 생성 실패: ' + reel.error + ' — 다시 시도해 주세요', 'err');
    if (window.console) console.warn('[timeline-map] reel failed:', reel.error, reel.attempts);
    toast('릴스 생성에 실패했어요 — ' + reel.error);
  }

  // ---------- v24: WebM 실제 길이 실측 + Duration 헤더 패치 ----------
  // MediaRecorder가 만든 WebM의 Info에는 Duration이 없고, v23은 무조건 15000ms를 박아 넣었다.
  // 그러면 중간에 끊긴 6초짜리 영상도 플레이어에 "15초"로 뜨고 6초에서 멈춘 것처럼 보인다.
  // 그래서 EBML을 직접 훑어 마지막 프레임 타임스탬프(ms)를 재고, 그 실측값만 Duration으로 넣는다.
  function ebmlReadVint(u, p, isId) {
    if (p < 0 || p >= u.length) return null;
    var b = u[p];
    if (!b) return null;
    var mask = 0x80, len = 1;
    while (len <= 8 && !(b & mask)) { mask >>= 1; len++; }
    if (len > 8 || p + len > u.length) return null;
    var val = 0, i;
    if (isId) { for (i = 0; i < len; i++) val = val * 256 + u[p + i]; }
    else {
      val = b & (mask - 1);
      for (i = 1; i < len; i++) val = val * 256 + u[p + i];
    }
    var unknown = false;
    if (!isId) {
      unknown = ((b & (mask - 1)) === (mask - 1));
      for (i = 1; i < len && unknown; i++) if (u[p + i] !== 0xFF) unknown = false;
    }
    return { val: val, len: len, unknown: unknown };
  }
  function ebmlUint(u, p, len) {
    var v = 0;
    for (var i = 0; i < len && p + i < u.length; i++) v = v * 256 + u[p + i];
    return v;
  }
  function measureWebmMs(u) {
    try {
      var n = u.length;
      if (n < 40 || u[0] !== 0x1A || u[1] !== 0x45 || u[2] !== 0xDF || u[3] !== 0xA3) return 0;
      var hs = ebmlReadVint(u, 4, false);
      if (!hs || hs.unknown) return 0;
      var p = 4 + hs.len + hs.val;
      var sid = ebmlReadVint(u, p, true);
      if (!sid || sid.val !== 0x18538067) return 0;
      var ssz = ebmlReadVint(u, p + sid.len, false);
      if (!ssz) return 0;
      p = p + sid.len + ssz.len;
      var segEnd = ssz.unknown ? n : Math.min(n, p + ssz.val);
      var tcScale = 1000000, maxTc = 0;
      function blockRel(data) {
        var t = ebmlReadVint(u, data, false);
        if (!t || data + t.len + 2 > n) return null;
        var rel = (u[data + t.len] << 8) | u[data + t.len + 1];
        if (rel & 0x8000) rel -= 0x10000;
        return rel;
      }
      while (p < segEnd) {
        var eid = ebmlReadVint(u, p, true);
        if (!eid) break;
        var esz = ebmlReadVint(u, p + eid.len, false);
        if (!esz) break;
        var data = p + eid.len + esz.len;
        if (eid.val === 0x1549A966 && !esz.unknown) { // Info
          var q = data, qe = Math.min(n, data + esz.val);
          while (q < qe) {
            var iid = ebmlReadVint(u, q, true); if (!iid) break;
            var isz = ebmlReadVint(u, q + iid.len, false); if (!isz || isz.unknown) break;
            if (iid.val === 0x2AD7B1) tcScale = ebmlUint(u, q + iid.len + isz.len, isz.val) || 1000000;
            q = q + iid.len + isz.len + isz.val;
          }
          p = data + esz.val;
        } else if (eid.val === 0x1F43B675) { // Cluster
          var sub = data, clusterTc = 0;
          while (sub < n) {
            var cid = ebmlReadVint(u, sub, true);
            if (!cid) { sub = n; break; }
            if (cid.val === 0x1F43B675 || cid.val === 0x1549A966 || cid.val === 0x1654AE6B || cid.val === 0x1C53BB6B || cid.val === 0x1254C367 || cid.val === 0x114D9B74) break;
            var csz = ebmlReadVint(u, sub + cid.len, false);
            if (!csz) { sub = n; break; }
            var cdata = sub + cid.len + csz.len;
            if (cid.val === 0xE7) {
              clusterTc = ebmlUint(u, cdata, csz.val);
            } else if (cid.val === 0xA3 || cid.val === 0xA1) {
              var rel = blockRel(cdata);
              if (rel != null) { var at = (clusterTc + rel) * tcScale / 1e6; if (at > maxTc) maxTc = at; }
            } else if (cid.val === 0xA0 && !csz.unknown) { // BlockGroup → Block(A1)
              var r = cdata, rend = Math.min(n, cdata + csz.val);
              while (r < rend) {
                var gid = ebmlReadVint(u, r, true); if (!gid) break;
                var gsz = ebmlReadVint(u, r + gid.len, false); if (!gsz) break;
                var gdata = r + gid.len + gsz.len;
                if (gid.val === 0xA1) {
                  var rel2 = blockRel(gdata);
                  if (rel2 != null) { var at2 = (clusterTc + rel2) * tcScale / 1e6; if (at2 > maxTc) maxTc = at2; }
                }
                r = gdata + gsz.val;
              }
            }
            if (csz.unknown) { sub = n; break; }
            sub = cdata + csz.val;
          }
          if (esz.unknown) { if (sub >= n) break; p = sub; }
          else { p = data + esz.val > n ? n : data + esz.val; }
        } else {
          if (esz.unknown) break;
          p = data + esz.val;
          if (p > n) break;
        }
      }
      return maxTc;
    } catch (e) { return 0; }
  }
  function patchWebmDurationBytes(u, durationMs) {
    try {
      if (!u || u.length < 64) return null;
      if (u[0] !== 0x1A || u[1] !== 0x45 || u[2] !== 0xDF || u[3] !== 0xA3) return null;
      var lim = Math.min(u.length - 12, 256), i, pos = -1;
      for (i = 4; i < lim; i++) {
        if (u[i] === 0x15 && u[i + 1] === 0x49 && u[i + 2] === 0xA9 && u[i + 3] === 0x66) { pos = i; break; }
      }
      if (pos < 0) return null;
      var sp = pos + 4, first = u[sp], vlen = 1, k;
      for (k = 0; k < 8; k++) { if (first & (0x80 >> k)) { vlen = k + 1; break; } }
      if (vlen !== 1) return null;
      var sizeVal = first & 0x7f, end = sp + 1 + sizeVal;
      if (end + 4 > u.length || sizeVal + 11 > 0x7f) return null;
      for (i = sp + 1; i < end - 1; i++) { if (u[i] === 0x44 && u[i + 1] === 0x89) return null; } // 이미 Duration이 있으면 원본
      var out = new Uint8Array(u.length + 11);
      out.set(u.subarray(0, sp), 0);
      out[sp] = 0x80 | (sizeVal + 11);
      out.set(u.subarray(sp + 1, end), sp + 1);
      out[end] = 0x44; out[end + 1] = 0x89; out[end + 2] = 0x88;
      new DataView(out.buffer).setFloat64(end + 3, durationMs, false);
      out.set(u.subarray(end), end + 11);
      return out;
    } catch (e) { return null; }
  }
  function finalizeWebmBlob(blob, fallbackMs) {
    return new Promise(function (resolve) {
      try {
        var fr = new FileReader();
        fr.onerror = function () { resolve({ blob: blob, durationMs: fallbackMs || 0, measured: false }); };
        fr.onload = function () {
          try {
            var u = new Uint8Array(fr.result);
            var measured = measureWebmMs(u);
            var actual = measured > 0 ? measured + 33 : (fallbackMs || 0);
            var patched = measured > 0 ? patchWebmDurationBytes(u, actual) : null;
            resolve({ blob: patched ? new Blob([patched], { type: 'video/webm' }) : blob, durationMs: actual, measured: measured > 0 });
          } catch (e) { resolve({ blob: blob, durationMs: fallbackMs || 0, measured: false }); }
        };
        fr.readAsArrayBuffer(blob);
      } catch (e0) { resolve({ blob: blob, durationMs: fallbackMs || 0, measured: false }); }
    });
  }
  function fmtReelSec(ms) {
    var s = Math.max(0, ms / 1000);
    return (Math.round(s * 10) / 10).toFixed(1) + '초';
  }

  function reelAttemptSucceeded(att, blob) {
    clearReelAttemptTimers();
    releaseReelWakeLock();
    if (reel.status !== 'recording' || reel.attempt !== att) return;
    setReelStage('마무리 인코딩 중… 100%');
    function done(durationMs, outBlob) {
      if (reel.status !== 'recording' || reel.attempt !== att) return;
      var actualMs = durationMs > 0 ? durationMs : Math.max(0, (att.lastTMs || 0) + 33);
      att.actualMs = actualMs;
      // v24/v26: 실측 길이가 선택 길이(15초/30초)보다 크게 짧으면(화면 꺼짐·페이지 중단 등으로 프레임이 끊김) 한 번 자동 재녹화
      if (actualMs < att.timing.totalMs - REEL_TRUNC_MS && (reel.truncRetries || 0) < REEL_MAX_AUTO_RETRY) {
        reel.truncRetries = (reel.truncRetries || 0) + 1;
        if (window.console) console.warn('[timeline-map] reel truncated at', Math.round(actualMs), 'ms — auto retry', reel.truncRetries);
        setReelNotice(fmtReelSec(actualMs) + '에서 끊겨 자동으로 다시 녹화 중… (' + reel.truncRetries + '/' + REEL_MAX_AUTO_RETRY + ')', 'warn');
        setReelStage('다시 녹화 중…');
        reel.progress = 0; if (reelBarFillEl) reelBarFillEl.style.width = '0%';
        reel.retryTimer = setTimeout(function () { startReelAttempt(att.idx); }, 180);
        return;
      }
      applyReelDone(att, outBlob, actualMs);
    }
    if (att.ext === 'webm') {
      finalizeWebmBlob(blob, (att.lastTMs || 0) + 33).then(function (res) {
        done(res.durationMs, res.blob || blob);
      }, function () { done(0, blob); });
    } else {
      done((att.lastTMs || 0) + 33, blob);
    }
  }

  // Duration 패치가 안 된 영상(다른 브라우저 등)을 위한 안전망: <video> duration이 Infinity면
  // 끝으로 한 번 시크해 Chrome이 길이를 다시 계산하게 한다(재생은 그대로).
  function fixReelVideoDuration(v) {
    if (!v) return;
    setTimeout(function () {
      try {
        if (!isFinite(v.duration) && !v.hidden) {
          var onTU = function () {
            if (isFinite(v.duration)) {
              v.removeEventListener('timeupdate', onTU);
              try { v.currentTime = 0; } catch (e) {}
            }
          };
          v.addEventListener('timeupdate', onTU);
          v.currentTime = 1e7;
        }
      } catch (e2) {}
    }, 350);
  }

  // v25/v26: 종료 사유를 사람이 읽을 수 있게(배지·배너 진단용) — 선택 길이 기준으로 문구를 만든다
  function reelStopReasonLabel(r, timing) {
    var T = timing || reelTiming(reel.doneLen || reel.len);
    switch (r) {
      case 'anim-complete': return '애니메이션 ' + (T.totalMs / 1000) + '초 완료';
      case 'safety-timeout': return (T.totalMs * REEL_SAFETY_FACTOR / 1000) + '초 비상 타이머';
      case 'external-stop': return '수동 종료';
      case 'hidden': return '화면 가림';
      case 'stall': return '프레임 중단';
      default: return r || '알 수 없음';
    }
  }
  function applyReelDone(att, blob, actualMs) {
    if (reel.url) { try { URL.revokeObjectURL(reel.url); } catch (e4) {} }
    var T = att.timing || reelTiming(reel.runLen || reel.len);
    var durMs = actualMs > 0 ? actualMs : T.totalMs;
    var truncated = durMs < T.totalMs - REEL_TRUNC_MS;
    reel.doneLen = T.len; // v26: 이 결과물의 실제 길이(저장 파일명·배지·공유 제목 기준)
    reel.blob = blob; reel.size = blob.size; reel.url = URL.createObjectURL(blob);
    reel.type = att.type; reel.ext = att.ext; reel.mime = att.mime;
    reel.actualMs = durMs; reel.truncated = truncated;
    reel.stopReason = att.stopReason || ''; reel.wallMs = att.wallMs || 0;
    reel.drawnFrames = att.drawnFrames || 0; reel.requestedFrames = att.requestedFrames || 0;
    reel.captureMode = att.captureMode || '';
    reel.status = 'done'; reel.progress = 1;
    reel.attempts.push({ mime: att.mime, bytes: blob.size, ok: true, reason: truncated ? ('끊김 ' + Math.round(durMs) + 'ms · ' + (att.stopReason || '')) : '' });
    reel.attempt = null; reel.restarting = false;
    shareState.reelPreview = true;
    if (shareVideoEl) {
      shareVideoEl.src = reel.url;
      shareVideoEl.hidden = false;
      try { shareVideoEl.load(); } catch (e5) {}
      fixReelVideoDuration(shareVideoEl);
    }
    if (shareImgEl) shareImgEl.hidden = true;
    // v24: 길이는 지어내지 않고 실측값을 그대로 표시한다 · v25: 720×1280
    if (reelSizeEl) reelSizeEl.textContent = (truncated ? '⚠ ' : '') + fmtReelSec(durMs) + ' · ' + REEL_W + '×' + REEL_H + ' · ' + (blob.size / 1048576).toFixed(1) + ' MB · ' + att.ext.toUpperCase();
    // v23: 진짜 <a download> 링크 — 모바일 크롬에서 직접 탭하면 그대로 저장된다
    if (btnReelSave) {
      btnReelSave.setAttribute('href', reel.url);
      // v26: timeline-recap-15s.webm · timeline-recap-30s.webm
      btnReelSave.setAttribute('download', reelFileBase() + '.' + att.ext);
      btnReelSave.removeAttribute('aria-disabled');
    }
    // v25: 끊겼을 때는 이유·벽시계·그린 프레임 수까지 한 줄로 남겨 다음 디버깅을 한 번에 끝낸다
    if (truncated) {
      setReelNotice('영상이 ' + fmtReelSec(durMs) + '에서 끊겼어요 — 이유: ' + reelStopReasonLabel(att.stopReason, T)
        + ' · 벽시계 ' + fmtReelSec(att.wallMs || 0) + ' · 그린 프레임 ' + (att.drawnFrames || 0) + '장'
        + ' · ' + reelMimeLabel(att.mime) + ' · ' + (att.captureMode === 'requestFrame' ? '수동 프레임' : '자동 캡처'), 'warn');
    } else setReelNotice('');
    updateReelProgress(1);
    updateReelUi('done');
    if (window.console) console.log('[timeline-map] reel ready:', att.type, blob.size, 'bytes,', att.frames, 'frames, drawn', att.drawnFrames, 'requested', att.requestedFrames,
      'actualMs', Math.round(durMs), 'wallMs', att.wallMs, 'reason', att.stopReason, truncated ? '(truncated)' : '', 'mime', att.mime, att.captureMode);
  }

  function cancelReel(silent) {
    if (reel.status !== 'recording') return;
    reel.cancel = true;
    clearReelAttemptTimers();
    var att = reel.attempt;
    if (att) {
      att.closed = true;
      try { if (att.rec && att.rec.state !== 'inactive') att.rec.stop(); } catch (e) {}
      stopReelStream(att.stream);
    }
    stopReelStream(reel.stream);
    releaseReelWakeLock();
    reel.attempt = null; reel.cancel = false; reel.restarting = false;
    reel.status = 'idle'; reel.progress = 0; reel.error = '';
    setReelNotice('');
    updateReelProgress(0);
    updateReelUi('idle');
    if (!silent) toast('릴스 생성을 취소했어요');
  }

  // 데스크톱 등에서 JS로 저장할 때 쓰는 폴백(모바일 '릴스 저장'은 <a download>가 직접 처리)
  function saveReel() {
    if (!reel.blob) return;
    var name = reelFileBase() + '.' + reel.ext;
    downloadBlobFile(reel.blob, name);
    toast('릴스를 저장했어요 (' + name + ')');
  }
  function shareReelNative() {
    if (!reel.blob) return;
    var name = reelFileBase() + '.' + reel.ext;
    var m = shareState.model;
    shareBlobFile(reel.blob, name, (m ? m.title + ' · ' + reelTitleLabel() : reelDoneLen() + '초 요약 릴스'),
      '이 브라우저에서는 공유 시트를 지원하지 않아 영상으로 저장했어요');
  }

  function shareInfo() {
    return {
      open: shareState.open, blobBytes: shareState.blobBytes, mime: shareState.mime,
      usedTiles: shareState.usedTiles, tileCount: shareState.tileCount, genMs: shareState.genMs,
      tileTz: shareTileBg.tz || null, tileCols: shareTileBg.cols || null, tileRows: shareTileBg.rows || null,
      bgScale: shareTileBg.bgScale ? Math.round(shareTileBg.bgScale) : null, originMercY: shareTileBg.originMercY != null ? +shareTileBg.originMercY.toFixed(4) : null,
      key: shareState.cardKey, canvas: shareState.canvas ? [shareState.canvas.width, shareState.canvas.height] : null,
      reelPreview: shareState.reelPreview
    };
  }
  function reelInfo() {
    var att = reel.attempt;
    var T = (att && att.timing) || reel.timing || reelTiming(reel.len);
    return {
      status: reel.status, progress: Math.round(reel.progress * 1000) / 1000, bytes: reel.size,
      mime: reel.mime, type: reel.type, ext: reel.ext, frames: reel.frames, error: reel.error,
      // v26: 길이 선택(15/30) · 단계 타임라인 · 저장 파일명
      len: normReelLen(reel.len), runLen: reel.runLen || 0, doneLen: reel.doneLen || 0,
      totalMs: T.totalMs, playMs: T.playMs, zoomMs: T.zoomMs,
      safetyMs: T.totalMs * REEL_SAFETY_FACTOR, truncMs: T.totalMs - REEL_TRUNC_MS,
      lenKey: REEL_LEN_KEY, lenSaved: loadReelLenPref(),
      btnText: btnReel ? btnReel.textContent : '',
      seg: reelLenBtns.map(function (b) { return { len: normReelLen(b.getAttribute('data-reel-len')), pressed: b.getAttribute('aria-pressed') === 'true', disabled: !!b.disabled }; }),
      actualMs: Math.round(reel.actualMs || 0), truncated: !!reel.truncated, truncRetries: reel.truncRetries || 0,
      // v25: 왜·어떻게 끝났는지 100% 추적용
      stopReason: att ? (att.stopReason || (att.stopRequested ? '' : 'recording')) : reel.stopReason,
      wallMs: att ? (att.wallMs || 0) : Math.round(reel.wallMs || 0),
      drawnFrames: att ? (att.drawnFrames || 0) : (reel.drawnFrames || 0),
      requestedFrames: att ? (att.requestedFrames || 0) : (reel.requestedFrames || 0),
      captureMode: reel.captureMode || (att ? att.captureMode : ''), w: REEL_W, h: REEL_H, fps: REEL_FPS, bps: REEL_VIDEO_BPS,
      hiddenAborts: reel.hiddenAborts || 0, stallAborts: reel.stallAborts || 0, restarting: !!reel.restarting,
      lastTMs: att ? Math.round(att.lastTMs || 0) : 0,
      url: reel.url, supported: !!pickReelMime(), stage: reel.stage,
      mimeList: reelMimeList(), attemptIdx: reel.attemptIdx,
      attempts: reel.attempts.map(function (a) { return { mime: a.mime, bytes: a.bytes, ok: a.ok, reason: a.reason }; }),
      saveHref: btnReelSave ? (btnReelSave.getAttribute('href') || '') : '',
      saveDownload: btnReelSave ? (btnReelSave.getAttribute('download') || '') : ''
    };
  }

  // =====================================================================
  // v16: IndexedDB 로컬 캐시 — 한 번 고른 타임라인(파싱된 데이터셋)과 사진 위치 핀을
  // 내 기기 브라우저(IndexedDB)에만 저장해 다음 접속 때 다시 고르지 않아도 자동 복원한다.
  // 서버 전송은 0% — 저장·읽기 모두 브라우저 안에서만 일어난다.
  // 시크릿 모드·용량 초과(QuotaExceededError)·IndexedDB 미지원에서도 앱은 죽지 않고
  // 이번 세션 화면만으로 동작하며, 토스트로만 안내한다.
  // =====================================================================
  var CACHE_DB_NAME = 'timeline-map-cache-v1';
  var CACHE_DB_VERSION = 1;
  var CACHE_KEY = 'current';
  var cacheDbPromise = null;
  var cacheSaveSeq = 0;     // 늦게 끝난 이전 저장이 최신 상태를 덮어쓰지 않게
  var lastCacheSave = null; // 업로드 직후 저장 완료를 기다릴 수 있게 (성공 true / 실패 false)
  var lastCacheMeta = null; // { fileName, fileSize, savedAt } — UI 표시용

  function openCacheDb() {
    if (cacheDbPromise) return cacheDbPromise;
    cacheDbPromise = new Promise(function (resolve, reject) {
      try {
        if (!window.indexedDB) { reject(new Error('IndexedDB를 지원하지 않아요')); return; }
        var req = window.indexedDB.open(CACHE_DB_NAME, CACHE_DB_VERSION);
        req.onupgradeneeded = function () {
          try {
            var db = req.result;
            if (!db.objectStoreNames.contains('timeline')) db.createObjectStore('timeline');
          } catch (e) {}
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { reject(req.error || new Error('IndexedDB를 열지 못했어요')); };
        req.onblocked = function () { reject(new Error('IndexedDB가 다른 탭에서 사용 중이에요')); };
      } catch (e) { reject(e); }
    });
    cacheDbPromise.catch(function () { cacheDbPromise = null; });
    return cacheDbPromise;
  }

  function cacheTx(storeName, mode, work) {
    return openCacheDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx, result;
        try { tx = db.transaction(storeName, mode); } catch (e) { reject(e); return; }
        tx.oncomplete = function () { resolve(result); };
        tx.onerror = function () { reject(tx.error || new Error('IndexedDB 오류')); };
        tx.onabort = function () { reject(tx.error || new Error('IndexedDB 저장 중단')); };
        try {
          var req = work(tx.objectStore(storeName));
          if (req) req.onsuccess = function () { result = req.result; };
        } catch (e) { try { tx.abort(); } catch (e2) {} reject(e); }
      });
    });
  }
  function cacheGet(storeName, key) { return cacheTx(storeName, 'readonly', function (s) { return s.get(key); }); }
  function cachePut(storeName, key, value) { return cacheTx(storeName, 'readwrite', function (s) { return s.put(value, key); }); }
  function cacheClearAll() {
    return openCacheDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        try {
          var tx = db.transaction('timeline', 'readwrite');
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { reject(tx.error || new Error('IndexedDB 오류')); };
          tx.onabort = function () { reject(tx.error || new Error('IndexedDB 삭제 중단')); };
          tx.objectStore('timeline').clear();
        } catch (e) { reject(e); }
      });
    });
  }

  // 파싱된 데이터셋(경량 객체) + 파일 정보를 timeline 저장소에 저장
  function persistTimelineCache(data, meta, seq) {
    var mySeq = ++cacheSaveSeq;
    var rec = {
      dataset: data, fileName: meta.fileName || 'Timeline.json', fileSize: meta.fileBytes || 0,
      savedAt: Date.now(), schema: 1
    };
    var p = cachePut('timeline', CACHE_KEY, rec).then(function () {
      if (mySeq !== cacheSaveSeq) return true;
      if (seq === undefined || seq === loadSeq) {
        state.cached = true;
        lastCacheMeta = { fileName: rec.fileName, fileSize: rec.fileSize, savedAt: rec.savedAt };
        updateCacheUi();
      }
      return true;
    }, function (err) {
      if (mySeq !== cacheSaveSeq) return false;
      if (window.console) console.warn('timeline cache save failed', err);
      toast('캐시 저장 실패 — 시크릿 모드이거나 브라우저 저장 공간이 부족해 이번 화면에서만 볼 수 있어요');
      return false;
    });
    lastCacheSave = p;
    return p;
  }

  function isValidDataset(ds) {
    return !!(ds && typeof ds === 'object' &&
      Array.isArray(ds.activities) && Array.isArray(ds.visits) && Array.isArray(ds.clusters) &&
      Array.isArray(ds.days) && Array.isArray(ds.months) && ds.dayMap && ds.monthMap &&
      typeof ds.t0 === 'number' && typeof ds.t1 === 'number' && isFinite(ds.t0) && isFinite(ds.t1));
  }

  // IndexedDB에서 꺼낸 데이터셋의 참조(visit.cluster ↔ cluster.visits)를 다시 연결한다
  // (구조화 복제는 순환 참조를 보존하지만, 안전하게 id 기준으로 한 번 더 이어 준다)
  function rehydrateDataset(ds) {
    var clusters = ds.clusters, visits = ds.visits, i, byId = {};
    for (i = 0; i < clusters.length; i++) { clusters[i].visits = []; byId[clusters[i].id] = clusters[i]; }
    for (i = 0; i < visits.length; i++) {
      var v = visits[i];
      var cid = (v.cluster && typeof v.cluster === 'object') ? v.cluster.id : v.cluster;
      var c = byId[cid];
      if (c) { v.cluster = c; c.visits.push(v); }
    }
    ds.topClusters = clusters.slice(0, 10);
    normalizeModes(ds); // v27: 예전 캐시의 러닝·지하철·기차·기타 등 모든 옛 이동수단 키 → 도보·차량·대중교통·항공·배 3종
    return ds;
  }

  function setNoteButtons(text, btns, kind) {
    if (!uploadNote) return;
    uploadNote.hidden = false;
    uploadNote.className = 'upload-note ' + (kind || '');
    uploadNote.textContent = '';
    var sp = document.createElement('span');
    sp.className = 'un-text';
    sp.textContent = text;
    uploadNote.appendChild(sp);
    if (btns && btns.length) {
      var row = document.createElement('span');
      row.className = 'un-actions';
      btns.forEach(function (b) {
        var el = document.createElement('button');
        el.type = 'button';
        el.className = 'link-btn' + (b.danger ? ' danger' : '');
        if (b.id) el.id = b.id;
        el.textContent = b.label;
        el.addEventListener('click', b.onClick);
        row.appendChild(el);
      });
      uploadNote.appendChild(row);
    }
  }

  function showRestoredBanner(rec) {
    var when = fmtDateTime(rec && rec.savedAt ? rec.savedAt : Date.now());
    setNoteButtons('저장된 기록 불러옴: ' + ((rec && rec.fileName) || 'Timeline.json') + ' · ' + when, [
      { id: 'btnNoteClear', label: '저장 삭제', danger: true, onClick: function () { clearCacheAndDemo(); } }
    ], 'ok cache-restored');
  }

  function showDemoWithCacheBanner() {
    var m = lastCacheMeta;
    var t = m ? ('저장된 기록: ' + (m.fileName || 'Timeline.json') + ' (' + fmtDateTime(m.savedAt) + ')') : '저장된 기록 있음';
    setNoteButtons('데모 보기 중 · ' + t, [
      { id: 'btnNoteRestore', label: '저장 기록 불러오기', onClick: function () { restoreCache(); } },
      { id: 'btnNoteClear', label: '저장 삭제', danger: true, onClick: function () { clearCacheAndDemo(); } }
    ], '');
  }

  function updateCacheUi() {
    var st = $('cacheStatus'), bclr = $('btnCacheClear');
    var has = !!(state.cached && lastCacheMeta);
    if (st) {
      st.textContent = has
        ? ('저장됨: ' + (lastCacheMeta.fileName || 'Timeline.json') + ' · ' + fmtDateTime(lastCacheMeta.savedAt))
        : '저장된 기록 없음';
      st.classList.toggle('on', has);
      st.title = has
        ? '내 기기 브라우저(IndexedDB)에만 저장된 타임라인 캐시 — 서버로 전송되지 않습니다'
        : '타임라인을 한 번 올리면 이 브라우저(IndexedDB)에만 저장되어 다음 접속 때 자동으로 열려요';
    }
    if (bclr) bclr.disabled = !has;
  }

  // 페이지 로드: IndexedDB에 저장된 타임라인이 있으면 데모 없이 바로 복원, 없으면 데모
  function restoreCache() {
    var seq = ++loadSeq;
    var t0 = performance.now();
    showProgress(true, 0.08, '저장된 기록 확인 중…');
    return cacheGet('timeline', CACHE_KEY).catch(function () { return null; }).then(function (rec) {
      if (seq !== loadSeq) return false;
      if (!rec || !isValidDataset(rec.dataset)) {
        if (rec) cacheClearAll().catch(function () {}); // 손상된 캐시는 정리
        showProgress(false);
        return loadDemo().then(function () { updateCacheUi(); return false; });
      }
      var ds = rehydrateDataset(rec.dataset);
      stopPlayback();
      lastCacheMeta = { fileName: rec.fileName || 'Timeline.json', fileSize: rec.fileSize || 0, savedAt: rec.savedAt || 0 };
      applyDataset(ds, { source: 'file', fileName: rec.fileName || 'Timeline.json', fileBytes: rec.fileSize || 0, restored: true }, 0, seq);
      state.restoreMs = Math.round(performance.now() - t0);
      state.parseMs = state.restoreMs;
      state.cached = true;
      updateBadge();
      updateCacheUi();
      showProgress(false);
      showRestoredBanner(rec);
      return true;
    }).catch(function (err) {
      if (seq !== loadSeq) return false;
      if (window.console) console.warn('cache restore failed', err);
      showProgress(false);
      return loadDemo().then(function () { updateCacheUi(); return false; });
    });
  }

  // 데모만 보기 (저장된 캐시는 그대로 둔다)
  function viewDemoKeepCache(opts) {
    opts = opts || {};
    if (state.source === 'demo' && !state.restored) {
      if (!opts.silent) toast(state.cached ? '데모 데이터를 보고 있어요 · 저장된 기록은 남아 있어요' : '이미 데모 데이터를 보고 있어요');
      return Promise.resolve();
    }
    stopPlayback();
    return loadDemo().then(function () {
      updateCacheUi();
      if (state.cached) showDemoWithCacheBanner();
      else setUploadNote('', '');
      if (!opts.silent) toast('가상의 데모 데이터로 되돌렸어요' + (state.cached ? ' · 저장된 기록은 남아 있어요' : ''));
    });
  }

  // 데모로 되돌리기 + IndexedDB 캐시(타임라인·사진) 삭제
  function clearCacheAndDemo() {
    stopPlayback();
    cacheSaveSeq++;
    state.cached = false; lastCacheMeta = null;
    return cacheClearAll().catch(function (err) { if (window.console) console.warn('cache clear failed', err); }).then(function () {
      updateCacheUi();
      return loadDemo();
    }).then(function () {
      updateCacheUi();
      setUploadNote('', '');
      toast('저장된 파일 캐시를 지웠습니다.');
    });
  }

  // =====================================================================
  // UI wiring
  // =====================================================================
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 3200);
  }
  function showNotice(msg) {
    mapNotice.textContent = msg;
    mapNotice.hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(function () { mapNotice.hidden = true; }, 6500);
  }
  function openSidebar(open) {
    app.setAttribute('data-sidebar', open ? 'open' : 'closed');
    btnSidebar.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function bindUI() {
    // ----- top bar -----
    $('btnChoose').addEventListener('click', function () { fileInput.click(); });
    fileInput.addEventListener('change', function () {
      var f = fileInput.files && fileInput.files[0];
      if (f) handleFile(f);
      // 읽기가 시작된 뒤에 비워서 같은 파일을 다시 골라도 change가 오게 한다
      setTimeout(function () { fileInput.value = ''; }, 0);
    });
    var btnCacheClear = $('btnCacheClear');
    if (btnCacheClear) btnCacheClear.addEventListener('click', function () { clearCacheAndDemo(); });

    // ----- v22: 엔딩 SNS 공유 이미지 카드 + 15초 릴스 -----
    if (btnShareClose) btnShareClose.addEventListener('click', closeShareCard);
    if (shareCardEl) shareCardEl.addEventListener('click', function (e) {
      if (e.target === shareCardEl || (e.target && e.target.classList && e.target.classList.contains('share-backdrop'))) closeShareCard();
    });
    if (btnShareNative) btnShareNative.addEventListener('click', shareImageNative);
    if (btnShareSave) btnShareSave.addEventListener('click', saveShareImage);
    if (btnShareReplay) btnShareReplay.addEventListener('click', function () {
      closeShareCard(); resetToStart(); snapCameraToCursor(); updateTimeUI(); startPlayback();
    });
    if (btnReel) btnReel.addEventListener('click', function () {
      if (reel.status === 'recording') return;
      if (!pickReelMime()) { toast('이 브라우저는 영상 생성을 지원하지 않아요'); return; }
      startReel();
    });
    if (btnReelCancel) btnReelCancel.addEventListener('click', function () { cancelReel(); });
    if (btnReelShare) btnReelShare.addEventListener('click', shareReelNative);
    // v23: '릴스 저장'은 진짜 <a href="blob:..." download="timeline-recap.webm"> 링크다.
    // (모바일 크롬은 JS 합성 클릭보다 사용자 직접 탭을 훨씬 잘 받아준다 — 기본 동작을 막지 않는다)
    if (btnReelSave) btnReelSave.addEventListener('click', function () {
      if (!reel.blob || !btnReelSave.getAttribute('href')) return;
      toast('릴스를 저장했어요 (' + reelFileBase() + '.' + reel.ext + ')');
    });
    if (btnReelBackImg) btnReelBackImg.addEventListener('click', showShareImageAgain);
    // v26: 릴스 길이 세그먼트(15초 | 30초)
    for (var rli = 0; rli < reelLenBtns.length; rli++) {
      (function (b) {
        b.addEventListener('click', function () { setReelLen(b.getAttribute('data-reel-len')); });
      })(reelLenBtns[rli]);
    }

    // ----- sidebar drawer (mobile) -----
    btnSidebar.addEventListener('click', function () { openSidebar(app.getAttribute('data-sidebar') !== 'open'); });
    $('btnSidebarClose').addEventListener('click', function () { openSidebar(false); });
    backdrop.addEventListener('click', function () { openSidebar(false); });
    // v26: 사이드바 아래 안내 링크 — 모바일 드로어를 닫고 페이지 맨 아래 안내 섹션(#guide)으로 이동
    var linkGuide = $('linkGuide');
    if (linkGuide) linkGuide.addEventListener('click', function () {
      if (app && app.getAttribute('data-sidebar') === 'open') openSidebar(false);
    });

    // ----- map style -----
    var styleBtns = document.querySelectorAll('.map-style button');
    for (var i = 0; i < styleBtns.length; i++) {
      styleBtns[i].addEventListener('click', function () { setTileStyle(this.getAttribute('data-tile')); });
    }

    // ----- period controls -----
    btnAll.addEventListener('click', function () {
      if (state.period.mode !== 'all') setPeriod({ mode: 'all' });
    });
    if (yearSel) yearSel.addEventListener('change', function () {
      if (yearSel.value) setPeriod({ mode: 'year', year: yearSel.value });
      else setPeriod({ mode: 'all' });
    });
    monthSel.addEventListener('change', function () {
      if (monthSel.value) setPeriod({ mode: 'month', month: monthSel.value });
      else if (state.period.year) setPeriod({ mode: 'year', year: state.period.year });
      else if (state.period.mode !== 'all') setPeriod({ mode: 'all' });
    });
    daySel.addEventListener('change', function () {
      if (daySel.value) setPeriod({ mode: 'day', day: daySel.value });
      else if (state.period.month) setPeriod({ mode: 'month', month: state.period.month });
      else if (state.period.year) setPeriod({ mode: 'year', year: state.period.year });
      else if (state.period.mode !== 'all') setPeriod({ mode: 'all' });
    });
    $('btnModeAll').addEventListener('click', function () {
      if (state.outro) stopPlayback(); // v17: 아웃트로 중 필터 변경 → 즉시 취소
      state.hidden = {};
      renderSidebar(); renderLegend(); scheduleDraw();
    });

    // ----- v12: 집 제외 토글 -----
    btnHomeExclude = $('btnHomeExclude'); topPlacesMode = $('topPlacesMode');
    if (btnHomeExclude) btnHomeExclude.addEventListener('click', function () { setHomeExcluded(!state.homeExcluded); });

    // ----- transport -----
    btnPlay.addEventListener('click', function () { togglePlayback(); });
    $('btnPrev').addEventListener('click', function () { stepDay(-1); });
    $('btnNext').addEventListener('click', function () { stepDay(1); });
    $('btnReset').addEventListener('click', function () {
      stopPlayback();
      resetToStart();
      snapCameraToCursor(); // v21: 초기화 시 첫 위치로 즉시 동기화
      updateTimeUI(); scheduleDraw();
    });

    // ----- speed (v17: 하루당 0.1초 업/다운 스테퍼) -----
    speedValue = $('secValue'); secDown = $('secDown'); secUp = $('secUp');
    bindStepButton(secDown, -1);
    bindStepButton(secUp, 1);
    window.addEventListener('pointerup', releaseStepPress);
    window.addEventListener('pointercancel', cancelStepPress);
    window.addEventListener('blur', cancelStepPress);
    updateSpeedButtons();
    updateSpeedHint();

    // ----- camera -----
    zoomSel = $('zoomSel');
    if (zoomSel) {
      zoomSel.value = String(zoomMult);
      zoomSel.addEventListener('change', function () {
        if (state.outro) stopPlayback(); // v17: 아웃트로 중 사용자 조작 우선
        var m = parseFloat(zoomSel.value);
        applyZoomMult(m);
        toast('카메라 줌 ' + zoomMult + '×' + (zoomMult === 1 ? ' (기본)' : ''));
      });
    }
    $('btnFit').addEventListener('click', function () {
      if (state.outro) stopPlayback(); // v17: 아웃트로 중 사용자 조작 우선
      fitPeriod();
    });

    // ----- scrubber (v17: 활성 날짜 0~1000 = (dayIdx + 하루 진행률) / playDays.length) -----
    scrubber.addEventListener('pointerdown', function () { scrubActive = true; });
    window.addEventListener('pointerup', function () { scrubActive = false; });
    scrubber.addEventListener('input', function () {
      stopPlayback(); // v17: 아웃트로 중 스크러버 조작 → 즉시 취소
      var days = state.playDays ? state.playDays.length : 0;
      if (!days) { updateTimeUI(); return; }
      var v = Math.max(0, Math.min(1, (+scrubber.value) / 1000));
      var pos = v * days;
      var di = Math.min(days - 1, Math.floor(pos));
      var df = Math.max(0, Math.min(1, pos - di));
      var day = state.playDays[di];
      state.playPos = day.start + day.dur * df;
      applyPlayPos();
      trailPts.length = 0;
      snapCameraToCursor(); // v21: 스크러버 수동 이동 시 해당 시점 위치로 즉시 동기화
      updateTimeUI(); scheduleDraw();
    });

    // ----- keyboard -----
    document.addEventListener('keydown', function (e) {
      if (shareState.open) { if (e.key === 'Escape') closeShareCard(); return; } // v22: 공유 카드가 열려 있으면 배경 조작을 막는다
      var tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'BUTTON') return;
      if (e.code === 'Space') { e.preventDefault(); togglePlayback(); }
    });

    // ----- drag & drop (window) -----
    function hasFiles(e) {
      var types = e.dataTransfer && e.dataTransfer.types;
      if (!types) return false;
      for (var k = 0; k < types.length; k++) if (types[k] === 'Files') return true;
      return false;
    }
    var dragDepth = 0;
    window.addEventListener('dragenter', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault(); dragDepth++; dropOverlay.hidden = false;
    });
    window.addEventListener('dragover', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      try { e.dataTransfer.dropEffect = 'copy'; } catch (err) {}
    });
    window.addEventListener('dragleave', function (e) {
      if (!hasFiles(e)) return;
      dragDepth--; if (dragDepth <= 0) { dragDepth = 0; dropOverlay.hidden = true; }
    });
    window.addEventListener('drop', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault(); dragDepth = 0; dropOverlay.hidden = true;
      var files = Array.prototype.slice.call(e.dataTransfer.files || []);
      if (files.length) handleFile(files[0]);
    });
    dropzone.addEventListener('dragover', function (e) { if (hasFiles(e)) { e.preventDefault(); dropzone.classList.add('dragover'); } });
    dropzone.addEventListener('dragleave', function () { dropzone.classList.remove('dragover'); });
    dropzone.addEventListener('drop', function () { dropzone.classList.remove('dragover'); });
  }

  // =====================================================================
  // Debug / test hooks
  // =====================================================================
  function snapshot() {
    var d = state.data || {};
    var ps0 = playState();
    var modeCounts = {}, modeKm = {};
    (d.activities || []).forEach(function (a) {
      if (a.t1 <= state.domain.t0 || a.t0 >= state.domain.t1) return;
      modeCounts[a.mode] = (modeCounts[a.mode] || 0) + 1;
      modeKm[a.mode] = (modeKm[a.mode] || 0) + a.dist;
    });
    for (var mk in modeKm) if (Object.prototype.hasOwnProperty.call(modeKm, mk)) modeKm[mk] = Math.round(modeKm[mk] * 10) / 10;
    return {
      source: state.source, fileName: state.fileName, fileBytes: state.fileBytes, parseMs: state.parseMs,
      period: { mode: state.period.mode, year: state.period.year || '', month: state.period.month, day: state.period.day },
      yearCount: Array.isArray(d.years) ? d.years.length : dataYears(state.data).length,
      years: dataYears(state.data).map(function (yy) { return { key: yy.key, km: Math.round(yy.km * 10) / 10, acts: yy.acts, visits: yy.visits, dayCount: yy.dayCount, months: yy.months.slice() }; }),
      domain: [state.domain.t0, state.domain.t1], t: state.t, playing: state.playing, speed: state.speed, follow: state.follow,
      moveSec: state.moveSec, daySec: state.daySec, dayTenths: dayTenths,
      moveIdx: ps0.i, moveFrac: Math.round(ps0.frac * 1000) / 1000, moveCount: state.moves ? state.moves.length : 0,
      dayIdx: ps0.dayIdx, dayFrac: Math.round(ps0.dayFrac * 1000) / 1000, inDay: ps0.inDay, dayK: ps0.dayK,
      playDayCount: state.playDays ? state.playDays.length : 0,
      outro: !!state.outro, outroProgress: state.outro ? Math.max(0, Math.min(1, (performance.now() - state.outro.t0) / state.outro.dur)) : 0,
      longMoveCount: state.moves ? state.moves.filter(function (mm) { return mm.long; }).length : 0,
      playPos: Math.round(state.playPos), totalPlay: Math.round(state.totalPlay), bgPauseCount: bgPauseCount,
      zoomMult: zoomMult, zoomOut: ZOOM_OUT, zoomOff: zoomOff,
      totalKm: d.totalKm, actCount: d.activities ? d.activities.length : 0, visitCount: d.visits ? d.visits.length : 0,
      clusterCount: d.clusters ? d.clusters.length : 0, dayCount: d.days ? d.days.length : 0, monthCount: d.months ? d.months.length : 0,
      modeCounts: modeCounts, modeKm: modeKm,
      modes: MODES.map(function (mm) { return { id: mm.id, label: mm.label, color: mm.color }; }),
      top: (d.topClusters || []).map(function (c) { return { rank: c.rank, name: c.label, count: c.count, hours: Math.round(c.totalMs / 360000) / 10, isHome: !!c.isHome }; }),
      homeExcluded: state.homeExcluded, homeClusterCount: d.homeClusterCount || 0,
      manualHomeCount: Object.keys(state.manualHomes).length,
      visibleTop: (d.clusters || []).filter(function (c) { return !isClusterHidden(c); }).slice(0, 10).map(function (c, i) { return { rank: i + 1, name: c.label, count: c.count, isHome: !!c.isHome }; }),
      cursor: state.cursor ? { kind: state.cursor.kind, mode: state.cursor.mode, lat: state.cursor.lat, lng: state.cursor.lng, place: state.cursor.cluster ? state.cursor.cluster.label : null } : null,
      kmNow: Math.round(state.kmNow * 10) / 10, drawCount: state.drawCount, hidden: Object.keys(state.hidden).filter(function (k) { return state.hidden[k]; }),
      center: map ? [map.getCenter().lat, map.getCenter().lng] : null, zoom: map ? +map.getZoom().toFixed(2) : null,
      highlight: state.highlight ? { name: state.highlight.label, count: state.highlight.count } : null,
      photos: 0, tileStyle: tileStyle,
      cached: !!state.cached, restored: !!state.restored, restoreMs: state.restoreMs || 0,
      cachedPhotoCount: 0,
      lastDrawMs: state.lastDrawMs || 0, avgDrawMs: state.drawMsN ? Math.round(state.drawMsSum / state.drawMsN * 100) / 100 : 0, drawMsN: state.drawMsN || 0,
      locText: state.locText || '', locWrites: state.locWrites || 0, locSkips: state.locSkips || 0,
      hudLoc: hudLocText ? hudLocText.textContent : '', hudLocHidden: hudLoc ? hudLoc.hidden : null,
      panEase: {
        type: 'critically-damped-spring', omegaFormula: '2*pi/smoothTime',
        smoothTimeS: PAN_SMOOTH_S, smoothTimeFlightS: PAN_SMOOTH_FLIGHT_S,
        omega: Math.round((2 * Math.PI / PAN_SMOOTH_S) * 1000) / 1000, omegaFlight: Math.round((2 * Math.PI / PAN_SMOOTH_FLIGHT_S) * 1000) / 1000,
        zoomSmoothTimeS: ZOOM_SMOOTH_S, zoomSmoothTimeFlightS: ZOOM_SMOOTH_FLIGHT_S,
        softFrac: PAN_SOFT_FRAC, softGain: PAN_SOFT_GAIN, farFrac: PAN_FAR_FRAC, maxStepPx: PAN_MAX_STEP_PX,
        snapFrac: null, clampFrac: null, // v25: 하드 스냅·하드 클램프 제거
        vx: camVx, vy: camVy, vz: camVz, offsetPx: Math.round((camDiag.offsetPx || 0) * 10) / 10,
        boost: Math.round((camDiag.boost || 1) * 100) / 100, farBias: Math.round((camDiag.farBias || 0) * 100) / 100
      },
      canvas: canvas ? [canvas.width, canvas.height] : null,
      shareOpen: shareState.open, share: shareInfo(), reel: reelInfo()
    };
  }

  window.__tl = {
    snapshot: snapshot,
    tile: function () { return { base: tileLayer, extra: tileExtra, under: underLayer, map: map }; },
    camera: function () {
      if (!map) return null;
      var c = map.getCenter();
      var offPx = null;
      if (state.cursor && state.cursor.lat != null) {
        var zz = map.getZoom();
        var cl = state.cursor.lng;
        while (cl - c.lng > 180) cl -= 360;
        while (cl - c.lng < -180) cl += 360;
        var a = map.project([state.cursor.lat, cl], zz), b = map.project(c, zz);
        offPx = Math.round(Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y)) * 10) / 10;
      }
      return { zoom: map.getZoom(), lat: c.lat, lng: c.lng, targetZ: camTargetZ, cap: camProfile().cap, trail: trailPts.length,
        vx: camVx, vy: camVy, vz: camVz, offsetPx: offPx, diagOffsetPx: Math.round((camDiag.offsetPx || 0) * 10) / 10,
        spring: { smoothTimeS: PAN_SMOOTH_S, smoothTimeFlightS: PAN_SMOOTH_FLIGHT_S, omega: 2 * Math.PI / PAN_SMOOTH_S, omegaFlight: 2 * Math.PI / PAN_SMOOTH_FLIGHT_S,
          zoomSmoothTimeS: ZOOM_SMOOTH_S, zoomSmoothTimeFlightS: ZOOM_SMOOTH_FLIGHT_S, softFrac: PAN_SOFT_FRAC, softGain: PAN_SOFT_GAIN, farFrac: PAN_FAR_FRAC, maxStepPx: PAN_MAX_STEP_PX, boost: camDiag.boost || 1, farBias: camDiag.farBias || 0 } };
    },
    state: state,
    setPeriod: setPeriod,
    play: startPlayback,
    setMoveSec: setMoveSec,
    stepMoveSec: stepMoveSec,
    setDaySec: setDaySec,
    stepDaySec: stepDaySec,
    cancelOutro: function () { if (state.outro) stopPlayback(); },
    pause: pausePlayback,
    setTime: function (t) { seekToTime(t); snapCameraToCursor(); updateTimeUI(true); drawCanvas(); },
    resolveLocationLabel: function (lat, lng, move, cluster) { return resolveLocationLabel(lat, lng, move || null, cluster || null); },
    placeNameAt: placeNameAt,
    placeInfo: function () { return { kr: PLACES_KR.length, world: PLACES_WORLD.length, total: PLACES_KR.length + PLACES_WORLD.length }; },
    setZoomMult: applyZoomMult,
    setHomeExcluded: setHomeExcluded,
    homeInfo: function () {
      var d = state.data || {};
      return {
        homeExcluded: state.homeExcluded,
        homeClusters: (d.clusters || []).filter(function (c) { return c.isHome; }).map(function (c) { return { key: clusterKey(c), label: c.label, count: c.count, rank: c.rank, rankNoHome: c.rankNoHome, homeVisits: c.homeVisits, sem: c.sem }; }),
        manualKeys: Object.keys(state.manualHomes),
        visible: visibleClusters().length,
        hidden: (d.clusters || []).filter(function (c) { return isClusterHidden(c); }).length
      };
    },
    loadText: function (text, name) { return processTimelineText(text, { source: 'file', fileName: name || 'inline.json', fileBytes: text.length, enc: 'UTF-8' }, ++loadSeq); },
    // v30: 파서 단위 검사용 — 상태를 바꾸지 않고 파싱 결과/진단 문자열만 돌려준다
    parse: function (text, meta) {
      try {
        var r = parseTimelineText(text, meta || {});
        return { ok: true, segments: r.segments.length, label: r.label, shape: r.shape, diag: r.diag || '', frequent: (r.frequent || []).length };
      } catch (e) {
        return { ok: false, message: e && e.message ? e.message : String(e), timelineEmpty: !!(e && e.timelineEmpty), detailed: !!(e && e.detailed) };
      }
    },
    loadDemo: loadDemo,
    focusCluster: focusCluster,
    // v22: 공유 이미지 카드 · 15초 릴스 훅 (검사용)
    share: {
      open: openShareCard,
      close: closeShareCard,
      model: function () {
        var m = collectShareModel();
        if (!m) return null;
        return { title: m.title, period: m.period, kmText: m.kmText, km: Math.round(m.km * 10) / 10, recDays: m.recDays, moveCount: m.moveCount, moveCountText: m.moveCountText,
          top3: m.top3.map(function (t) { return { label: t.label, count: t.count }; }), homeExcluded: m.homeExcluded, actCount: m.acts.length, key: m.key };
      },
      buildImage: function () {
        var m = collectShareModel();
        if (!m) return Promise.resolve(null);
        prepareShareGeometry(m); shareState.model = m;
        return buildShareCardImage(m).then(function (res) {
          applyShareImage(res);
          return { bytes: res.blob.size, type: res.blob.type, usedTiles: !!res.usedTiles, tileCount: res.tileCount || 0, w: res.canvas.width, h: res.canvas.height, genMs: res.genMs, fallback: !!res.fallback };
        });
      },
      imageInfo: shareInfo,
      taintCheck: function () {
        if (!shareState.canvas) return null;
        try { shareState.canvas.getContext('2d').getImageData(0, 0, 1, 1); return { tainted: false }; }
        catch (e) { return { tainted: true, error: String(e) }; }
      },
      blobUrl: function () { return shareState.url || ''; }
    },
    reel: {
      start: startReel,
      cancel: function () { cancelReel(); },
      info: reelInfo,
      mime: pickReelMime,
      mimeList: reelMimeList,
      save: saveReel,
      videoInfo: function () {
        var v = shareVideoEl;
        if (!v) return null;
        return { duration: v.duration, w: v.videoWidth, h: v.videoHeight, ready: v.readyState, paused: v.paused, currentTime: v.currentTime, hidden: v.hidden };
      },
      blobUrl: function () { return reel.url || ''; },
      frameData: function () { try { return reel.canvas ? reel.canvas.toDataURL('image/png') : ''; } catch (e) { return ''; } },
      // v24 검사용: 지금 녹화를 정상 종료(짧게 끊긴 상황 재현) · WebM 실측 길이 함수
      stopNow: function () { if (reel.attempt) requestStopReel(reel.attempt, 'external-stop'); },
      webmMs: function (u8) { return measureWebmMs(u8); },
      // v26 검사용: 길이 선택(15/30)
      setLen: setReelLen,
      lenInfo: function () { return { len: normReelLen(reel.len), saved: loadReelLenPref(), key: REEL_LEN_KEY, timings: REEL_TIMINGS }; }
    },
    // v16: IndexedDB 로컬 캐시 훅 (검사용)
    cacheInfo: function () {
      return cacheGet('timeline', CACHE_KEY).catch(function () { return null; }).then(function (rec) {
        var out = { hasTimeline: false };
        if (rec && rec.dataset) {
          out.hasTimeline = true;
          out.fileName = rec.fileName; out.fileSize = rec.fileSize; out.savedAt = rec.savedAt;
          out.activities = rec.dataset.activities ? rec.dataset.activities.length : 0;
          out.visits = rec.dataset.visits ? rec.dataset.visits.length : 0;
          out.clusters = rec.dataset.clusters ? rec.dataset.clusters.length : 0;
          try {
            // 순환 참조(visit.cluster ↔ cluster.visits)는 한 번만 세어 구조화 복제 저장 크기에 가깝게 측정
            var seen = new WeakSet();
            out.jsonBytes = JSON.stringify(rec.dataset, function (k, v) {
              if (v && typeof v === 'object') { if (seen.has(v)) return 0; seen.add(v); }
              return v;
            }).length;
          } catch (e) { out.jsonBytes = -1; }
        }
        return out;
      });
    },
    cacheEstimate: function () {
      if (!navigator.storage || !navigator.storage.estimate) return Promise.resolve(null);
      return navigator.storage.estimate().then(function (e) { return { usage: e.usage, quota: e.quota }; }).catch(function () { return null; });
    },
    restoreCache: restoreCache,
    clearCache: clearCacheAndDemo,
    viewDemo: viewDemoKeepCache,
    saveCacheNow: function () {
      if (!state.data || state.source !== 'file') return Promise.resolve(false);
      return persistTimelineCache(state.data, { fileName: state.fileName, fileBytes: state.fileBytes }, loadSeq);
    }
  };

  // =====================================================================
  // Init
  // =====================================================================
  function init() {
    app = $('app'); dropzone = $('dropzone'); fileInput = $('fileInput');
    loadProgress = $('loadProgress'); loadBarFill = $('loadBarFill'); loadText = $('loadText'); uploadNote = $('uploadNote');
    dataBadge = $('dataBadge'); statGrid = $('statGrid'); periodLabel = $('periodLabel');
    // v22: 공유 이미지 카드 / 15초 릴스 DOM
    shareCardEl = $('shareCard'); shareImgEl = $('shareImg'); shareVideoEl = $('shareVideo'); shareLoadingEl = $('shareLoading'); shareStatusEl = $('shareStatus');
    btnShareClose = $('btnShareClose'); btnShareNative = $('btnShareNative'); btnShareSave = $('btnShareSave'); btnShareReplay = $('btnShareReplay');
    btnReel = $('btnReel'); btnReelCancel = $('btnReelCancel'); reelProgressEl = $('reelProgress'); reelBarFillEl = $('reelBarFill'); reelTextEl = $('reelText');
    reelDoneEl = $('reelDone'); reelSizeEl = $('reelSize'); btnReelShare = $('btnReelShare'); btnReelSave = $('btnReelSave'); btnReelBackImg = $('btnReelBackImg'); reelNoteEl = $('reelNote'); reelNoticeEl = $('reelNotice');
    // v26: 릴스 길이 세그먼트 버튼(15초 | 30초)
    reelLenBtns = Array.prototype.slice.call(document.querySelectorAll('[data-reel-len]'));
    modeBars = $('modeBars'); monthBars = $('monthBars'); topPlaces = $('topPlaces'); dayList = $('dayList'); dayCount = $('dayCount');
    topPlacesMode = $('topPlacesMode'); btnHomeExclude = $('btnHomeExclude');
    legend = $('legend'); sidebar = $('sidebar');
    hudDate = $('hudDate'); hudTime = $('hudTime'); hudMode = $('hudMode'); hudPlace = $('hudPlace'); hudKm = $('hudKm'); hudMove = $('hudMove');
    hudLoc = $('hudLoc'); hudLocText = $('hudLocText');
    timeLabel = $('timeLabel'); scrubber = $('scrubber'); progLabel = $('progLabel'); speedHint = $('speedHint');
    btnPlay = $('btnPlay'); btnAll = $('btnAll'); yearSel = $('yearSel'); monthSel = $('monthSel'); daySel = $('daySel');
    btnSidebar = $('btnSidebar'); backdrop = $('backdrop');
    toastEl = $('toast'); dropOverlay = $('dropOverlay'); mapNotice = $('mapNotice');

    bindUI();
    initMap();
    document.addEventListener('visibilitychange', onReelVisibilityChange);
    document.addEventListener('freeze', function () {
      if (reel.status === 'recording' && reel.attempt && !reel.attempt.closed && !reel.attempt.stopRequested) abortReelAttempt(reel.attempt, 'hidden', 0);
    });
    document.addEventListener('resume', function () { if (!reelIsHidden()) resumeReelAfterHidden(); });
    // v29: 본편 재생 백그라운드 자동 일시정지 — 위 v25 릴스 처리와 별개 리스너로 분리
    document.addEventListener('visibilitychange', onMainPlaybackVisibilityChange);
    window.addEventListener('pagehide', onMainPlaybackPageHide);
    document.addEventListener('freeze', onMainPlaybackFreeze);
    updateCacheUi();
    restoreCache(); // v16: 저장된 기록이 있으면 바로 복원, 없으면 가상 데모 로드
    // v17: 화면 폭이 바뀌면 HUD 진행 표시(데스크톱/모바일 축약)를 다시 계산
    window.addEventListener('resize', function () {
      var nu = window.innerWidth <= 600, np = window.innerWidth <= 340;
      var changed = (nu !== narrowUi) || (np !== narrowPlaceUi);
      narrowUi = nu; narrowPlaceUi = np;
      if (!state.data) return;
      if (changed) { uiLast.hudMove = ''; renderTopPlaces(); }
      updateTimeUI(true);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
