/* demo-data.js — 100% 가상의 데모 타임라인 (서울 일상 · 부산 여행 · 도쿄 여행 · 러닝 · 자전거 · 오토바이)
 *
 * 실제 사용자의 위치·파일과 아무 관련이 없는 창작 샘플입니다.
 * Google 지도 타임라인 내보내기(Timeline.json)와 "같은 구조"의 semanticSegments를
 * 브라우저에서 즉석으로 만들고, app.js의 파서가 실제 업로드 파일과 똑같은 경로로 읽습니다.
 * (placeId는 'demo-'로 시작하는 가짜 값, 좌표는 공개 지명을 참고한 창작값)
 */
window.TIMELINE_DEMO = (function () {
  'use strict';

  var KST = 9 * 3600000;
  function iso(ms) { return new Date(ms + KST).toISOString().slice(0, 19) + '.000+09:00'; }
  function T(date, hm) { return Date.parse(date + 'T' + hm + ':00+09:00'); }
  function rad(d) { return d * Math.PI / 180; }
  function hav(a, b) {
    var R = 6371000;
    var p1 = rad(a[0]), p2 = rad(b[0]);
    var dp = p2 - p1, dl = rad(b[1] - a[1]);
    var x = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
  }
  function latlngStr(p) { return p[0].toFixed(6) + '°, ' + p[1].toFixed(6) + '°'; }

  function toXYZ(p) {
    var la = rad(p[0]), lo = rad(p[1]), c = Math.cos(la);
    return [c * Math.cos(lo), c * Math.sin(lo), Math.sin(la)];
  }
  function fromXYZ(v) {
    return [Math.atan2(v[2], Math.sqrt(v[0] * v[0] + v[1] * v[1])) * 180 / Math.PI, Math.atan2(v[1], v[0]) * 180 / Math.PI];
  }
  function gcArc(a, b, n) {
    var A = toXYZ(a), B = toXYZ(b);
    var dot = Math.max(-1, Math.min(1, A[0] * B[0] + A[1] * B[1] + A[2] * B[2]));
    var om = Math.acos(dot), so = Math.sin(om) || 1e-9, out = [];
    for (var i = 0; i <= n; i++) {
      var f = i / n, ka = Math.sin((1 - f) * om) / so, kb = Math.sin(f * om) / so;
      out.push(fromXYZ([ka * A[0] + kb * B[0], ka * A[1] + kb * B[1], ka * A[2] + kb * B[2]]));
    }
    return out;
  }
  function pointAlong(wps, f) {
    var seg = [], total = 0, i;
    for (i = 0; i < wps.length - 1; i++) { var d = hav(wps[i], wps[i + 1]); seg.push(d); total += d; }
    if (total <= 0) return [wps[0][0], wps[0][1]];
    var target = total * Math.max(0, Math.min(1, f)), acc = 0;
    for (i = 0; i < seg.length; i++) {
      if (acc + seg[i] >= target || i === seg.length - 1) {
        var g = seg[i] > 0 ? (target - acc) / seg[i] : 0;
        g = Math.max(0, Math.min(1, g));
        return [wps[i][0] + (wps[i + 1][0] - wps[i][0]) * g, wps[i][1] + (wps[i + 1][1] - wps[i][1]) * g];
      }
      acc += seg[i];
    }
    return [wps[wps.length - 1][0], wps[wps.length - 1][1]];
  }

  // --- 가상 장소들 (공개 지명을 참고한 창작 좌표) ---
  var P = {
    home:        { name: '집', lat: 37.5568, lng: 126.9745, sem: 'INFERRED_HOME' },
    work:        { name: '서울시청', lat: 37.5686, lng: 126.9830, sem: 'INFERRED_WORK' },
    cafe:        { name: '카페 모먼트', lat: 37.5602, lng: 126.9748, sem: 'SEARCHED_ADDRESS' },
    gwang:       { name: '광화문 광장', lat: 37.5745, lng: 126.9825, sem: 'UNKNOWN' },
    station:     { name: '서울역', lat: 37.5535, lng: 126.9698, sem: 'UNKNOWN' },
    store:       { name: '동네 편의점', lat: 37.5579, lng: 126.9675, sem: 'UNKNOWN' },
    ttukseom:    { name: '뚝섬 한강공원', lat: 37.5310, lng: 127.0660, sem: 'UNKNOWN' },
    seongsu:     { name: '성수동 카페거리', lat: 37.5425, lng: 127.0515, sem: 'UNKNOWN' },
    bakery:      { name: '성수 베이커리', lat: 37.5408, lng: 127.0498, sem: 'SEARCHED_ADDRESS' },
    gangnam:     { name: '강남역', lat: 37.5008, lng: 127.0245, sem: 'UNKNOWN' },
    myeongdong:  { name: '명동 거리', lat: 37.5615, lng: 126.9900, sem: 'UNKNOWN' },

    busanStn:    { name: '부산역', lat: 35.1152, lng: 129.0422, sem: 'UNKNOWN' },
    seomyeon:    { name: '서면', lat: 35.1578, lng: 129.0594, sem: 'UNKNOWN' },
    haeundae:    { name: '해운대 해수욕장', lat: 35.1587, lng: 129.1604, sem: 'UNKNOWN' },
    hotelB:      { name: '호텔 오션뷰', lat: 35.1605, lng: 129.1625, sem: 'UNKNOWN' },
    gwangalli:   { name: '광안리 해변', lat: 35.1532, lng: 129.1186, sem: 'UNKNOWN' },
    jagalchi:    { name: '자갈치 시장', lat: 35.0972, lng: 129.0305, sem: 'UNKNOWN' },
    haeundaeMkt: { name: '해운대 시장', lat: 35.1620, lng: 129.1650, sem: 'UNKNOWN' },
    biff:        { name: '비프광장', lat: 35.0965, lng: 129.0230, sem: 'UNKNOWN' },
    pocha:       { name: '해운대 포차', lat: 35.1610, lng: 129.1640, sem: 'UNKNOWN' },

    gimpo:       { name: '김포공항', lat: 37.5586, lng: 126.7943, sem: 'UNKNOWN' },
    haneda:      { name: '하네다 공항', lat: 35.5494, lng: 139.7798, sem: 'UNKNOWN' },
    tokyoStn:    { name: '도쿄역', lat: 35.6812, lng: 139.7671, sem: 'UNKNOWN' },
    ginza:       { name: '긴자', lat: 35.6717, lng: 139.7649, sem: 'UNKNOWN' },
    shibuya:     { name: '시부야', lat: 35.6580, lng: 139.7016, sem: 'UNKNOWN' },
    hotelT:      { name: '호텔 시부야', lat: 35.6605, lng: 139.7040, sem: 'UNKNOWN' },
    shinjuku:    { name: '신주쿠', lat: 35.6896, lng: 139.7006, sem: 'UNKNOWN' },
    asakusa:     { name: '아사쿠사', lat: 35.7148, lng: 139.7967, sem: 'UNKNOWN' },
    skytree:     { name: '도쿄 스카이트리', lat: 35.7101, lng: 139.8107, sem: 'UNKNOWN' },
    ueno:        { name: '우에노 공원', lat: 35.7141, lng: 139.7774, sem: 'UNKNOWN' },
    akiba:       { name: '아키하바라', lat: 35.6984, lng: 139.7731, sem: 'UNKNOWN' },
    ramen:       { name: '라멘 골목', lat: 35.6595, lng: 139.7005, sem: 'UNKNOWN' }
  };

  var segs = [];
  var cur = null;
  var seed = 20260105;
  function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
  var placeIds = {}, pidSeq = 0;
  function placeId(name) { return placeIds[name] || (placeIds[name] = 'demo-' + (++pidSeq)); }

  function addVisit(ms, durMin, key) {
    var o = P[key];
    var t1 = ms + durMin * 60000;
    segs.push({
      startTime: iso(ms), endTime: iso(t1),
      startTimeTimezoneUtcOffsetMinutes: 540, endTimeTimezoneUtcOffsetMinutes: 540,
      visit: {
        hierarchyLevel: 0, probability: 0.88,
        topCandidate: {
          placeId: placeId(o.name), name: o.name, semanticType: o.sem, probability: 0.82,
          placeLocation: { latLng: latlngStr([o.lat, o.lng]) }
        }
      }
    });
    cur = [o.lat, o.lng];
  }

  function addMove(ms, durMin, mode, key, via) {
    var to = [P[key].lat, P[key].lng];
    var from = cur || to;
    var wps;
    if (mode === 'FLYING') {
      wps = gcArc(from, to, 24);
    } else {
      wps = [from].concat(via || []).concat([to]);
    }
    var i, dist = 0;
    for (i = 0; i < wps.length - 1; i++) dist += hav(wps[i], wps[i + 1]);
    var t1 = ms + durMin * 60000;

    // 실제 경로(GPS 점) 역할의 timelinePath — 이동 시간 동안 경로를 따라 점을 찍는다
    var n = Math.max(2, Math.min(28, Math.round(durMin / 1.5) + 2));
    var path = [];
    for (i = 0; i <= n; i++) {
      var f = i / n;
      var p = pointAlong(wps, f);
      if (mode !== 'FLYING' && i > 0 && i < n) {
        p = [p[0] + (rnd() - 0.5) * 0.00024, p[1] + (rnd() - 0.5) * 0.00024];
      }
      path.push({ point: latlngStr(p), time: iso(ms + (t1 - ms) * f) });
    }
    segs.push({ startTime: iso(ms), endTime: iso(t1), timelinePath: path });

    var factor = (mode === 'WALKING' || mode === 'RUNNING' || mode === 'CYCLING') ? 1.07 : 1.02;
    segs.push({
      startTime: iso(ms), endTime: iso(t1),
      startTimeTimezoneUtcOffsetMinutes: 540, endTimeTimezoneUtcOffsetMinutes: 540,
      activity: {
        start: { latLng: latlngStr(wps[0]) },
        end: { latLng: latlngStr(wps[wps.length - 1]) },
        distanceMeters: Math.round(dist * factor * 10) / 10,
        probability: 0.95,
        topCandidate: { type: mode, probability: 0.92 }
      }
    });
    cur = to;
  }

  function day(date, items) {
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      cur = cur || [P.home.lat, P.home.lng];
      if (it[0] === 'v') addVisit(T(date, it[1]), it[2], it[3]);
      else addMove(T(date, it[1]), it[2], it[3], it[4], it[5]);
    }
    cur = null;
  }

  // ---------- 가상의 11일 ----------
  day('2026-01-05', [ // 서울 일상
    ['v', '08:10', 50, 'home'], ['m', '09:00', 9, 'WALKING', 'cafe'], ['v', '09:09', 36, 'cafe'],
    ['m', '09:45', 12, 'IN_SUBWAY', 'work'], ['v', '09:57', 488, 'work'],
    ['m', '18:05', 11, 'WALKING', 'gwang'], ['v', '18:16', 50, 'gwang'],
    ['m', '19:06', 22, 'IN_BUS', 'home'], ['v', '19:28', 180, 'home']
  ]);
  day('2026-01-12', [ // 한강 러닝
    ['v', '06:50', 15, 'home'],
    ['m', '07:05', 40, 'RUNNING', 'home', [[37.5480, 126.9730], [37.5440, 126.9880], [37.5500, 126.9960], [37.5565, 126.9840]]],
    ['v', '07:45', 50, 'home'],
    ['m', '08:35', 10, 'WALKING', 'store'], ['v', '08:45', 12, 'store'],
    ['m', '08:57', 8, 'WALKING', 'home'], ['v', '09:05', 220, 'home'],
    ['m', '12:45', 10, 'WALKING', 'cafe'], ['v', '12:55', 45, 'cafe'],
    ['m', '13:40', 10, 'WALKING', 'home'], ['v', '13:50', 300, 'home']
  ]);
  day('2026-04-03', [ // 부산 여행 1일차
    ['v', '07:00', 25, 'home'], ['m', '07:25', 12, 'WALKING', 'station'], ['v', '07:37', 28, 'station'],
    ['m', '08:05', 150, 'IN_TRAIN', 'busanStn'], ['v', '10:35', 25, 'busanStn'],
    ['m', '11:00', 18, 'IN_SUBWAY', 'seomyeon'], ['v', '11:18', 45, 'seomyeon'],
    ['m', '12:03', 32, 'IN_BUS', 'haeundae'], ['v', '12:35', 125, 'haeundae'],
    ['m', '14:40', 14, 'WALKING', 'hotelB'], ['v', '14:54', 180, 'hotelB'],
    ['m', '17:54', 24, 'IN_BUS', 'gwangalli'], ['v', '18:18', 130, 'gwangalli'],
    ['m', '20:28', 28, 'IN_BUS', 'hotelB'], ['v', '20:56', 600, 'hotelB']
  ]);
  day('2026-04-04', [ // 부산 여행 2일차
    ['v', '08:30', 45, 'hotelB'], ['m', '09:15', 10, 'WALKING', 'haeundaeMkt'], ['v', '09:25', 50, 'haeundaeMkt'],
    ['m', '10:15', 30, 'IN_SUBWAY', 'jagalchi'], ['v', '10:45', 100, 'jagalchi'],
    ['m', '12:25', 12, 'WALKING', 'biff'], ['v', '12:37', 60, 'biff'],
    ['m', '13:37', 30, 'IN_BUS', 'seomyeon'], ['v', '14:07', 60, 'seomyeon'],
    ['m', '15:07', 20, 'IN_SUBWAY', 'haeundae'], ['v', '15:27', 60, 'haeundae'],
    ['m', '16:27', 12, 'WALKING', 'hotelB'], ['v', '16:39', 200, 'hotelB'],
    ['m', '19:59', 8, 'WALKING', 'pocha'], ['v', '20:07', 90, 'pocha'],
    ['m', '21:37', 8, 'WALKING', 'hotelB'], ['v', '21:45', 600, 'hotelB']
  ]);
  day('2026-04-05', [ // 부산 → 서울
    ['v', '09:00', 30, 'hotelB'], ['m', '09:30', 30, 'IN_BUS', 'busanStn'], ['v', '10:00', 20, 'busanStn'],
    ['m', '10:20', 155, 'IN_TRAIN', 'station'], ['v', '12:55', 20, 'station'],
    ['m', '13:15', 14, 'IN_SUBWAY', 'work'], ['v', '13:29', 35, 'work'],
    ['m', '14:04', 20, 'IN_BUS', 'home'], ['v', '14:24', 240, 'home'],
    ['m', '18:24', 10, 'WALKING', 'cafe'], ['v', '18:34', 40, 'cafe'],
    ['m', '19:14', 10, 'WALKING', 'home'], ['v', '19:24', 180, 'home']
  ]);
  day('2026-07-10', [ // 도쿄 여행 1일차
    ['v', '05:00', 25, 'home'], ['m', '05:25', 42, 'IN_PASSENGER_VEHICLE', 'gimpo'], ['v', '06:07', 85, 'gimpo'],
    ['m', '07:32', 140, 'FLYING', 'haneda'], ['v', '09:52', 30, 'haneda'],
    ['m', '10:22', 32, 'IN_TRAIN', 'tokyoStn'], ['v', '10:54', 40, 'tokyoStn'],
    ['m', '11:34', 15, 'WALKING', 'ginza'], ['v', '11:49', 90, 'ginza'],
    ['m', '13:19', 20, 'IN_SUBWAY', 'shibuya'], ['v', '13:39', 140, 'shibuya'],
    ['m', '15:59', 10, 'WALKING', 'hotelT'], ['v', '16:09', 180, 'hotelT'],
    ['m', '19:09', 20, 'IN_SUBWAY', 'shinjuku'], ['v', '19:29', 120, 'shinjuku'],
    ['m', '21:29', 20, 'IN_SUBWAY', 'hotelT'], ['v', '21:49', 600, 'hotelT']
  ]);
  day('2026-07-11', [ // 도쿄 여행 2일차
    ['v', '08:30', 35, 'hotelT'], ['m', '09:05', 26, 'IN_SUBWAY', 'asakusa'], ['v', '09:31', 120, 'asakusa'],
    ['m', '11:31', 15, 'WALKING', 'skytree'], ['v', '11:46', 90, 'skytree'],
    ['m', '13:16', 30, 'IN_SUBWAY', 'ueno'], ['v', '13:46', 100, 'ueno'],
    ['m', '15:26', 25, 'IN_TRAIN', 'akiba'], ['v', '15:51', 120, 'akiba'],
    ['m', '17:51', 26, 'IN_SUBWAY', 'hotelT'], ['v', '18:17', 170, 'hotelT'],
    ['m', '21:07', 12, 'WALKING', 'ramen'], ['v', '21:19', 80, 'ramen'],
    ['m', '22:39', 8, 'WALKING', 'hotelT'], ['v', '22:47', 540, 'hotelT']
  ]);
  day('2026-07-12', [ // 도쿄 → 서울
    ['v', '08:00', 25, 'hotelT'], ['m', '08:25', 30, 'IN_TRAIN', 'haneda'], ['v', '08:55', 55, 'haneda'],
    ['m', '09:50', 150, 'FLYING', 'gimpo'], ['v', '12:20', 25, 'gimpo'],
    ['m', '12:45', 48, 'IN_PASSENGER_VEHICLE', 'home'], ['v', '13:33', 240, 'home'],
    ['m', '17:33', 10, 'WALKING', 'cafe'], ['v', '17:43', 60, 'cafe'],
    ['m', '18:43', 10, 'WALKING', 'home'], ['v', '18:53', 240, 'home']
  ]);
  day('2026-09-20', [ // 한강 자전거
    ['v', '09:00', 25, 'home'],
    ['m', '09:25', 50, 'CYCLING', 'ttukseom', [[37.5480, 126.9950], [37.5390, 127.0300]]],
    ['v', '10:15', 70, 'ttukseom'],
    ['m', '11:25', 55, 'CYCLING', 'home', [[37.5390, 127.0300], [37.5480, 126.9950]]],
    ['v', '12:20', 120, 'home'],
    ['m', '14:20', 12, 'WALKING', 'store'], ['v', '14:32', 15, 'store'],
    ['m', '14:47', 10, 'WALKING', 'home'], ['v', '14:57', 200, 'home']
  ]);
  day('2026-10-09', [ // 성수 오토바이 · 강남
    ['v', '10:00', 30, 'home'], ['m', '10:30', 18, 'MOTORCYCLING', 'seongsu'], ['v', '10:48', 80, 'seongsu'],
    ['m', '12:08', 10, 'WALKING', 'bakery'], ['v', '12:18', 55, 'bakery'],
    ['m', '13:13', 20, 'MOTORCYCLING', 'home'], ['v', '13:33', 300, 'home'],
    ['m', '18:33', 26, 'IN_BUS', 'gangnam'], ['v', '18:59', 120, 'gangnam'],
    ['m', '20:59', 38, 'IN_SUBWAY', 'home'], ['v', '21:37', 600, 'home']
  ]);
  day('2026-12-24', [ // 연말 저녁
    ['v', '10:00', 120, 'home'], ['m', '12:00', 10, 'WALKING', 'cafe'], ['v', '12:10', 60, 'cafe'],
    ['m', '13:10', 10, 'WALKING', 'home'], ['v', '13:20', 240, 'home'],
    ['m', '17:20', 15, 'IN_SUBWAY', 'myeongdong'], ['v', '17:35', 120, 'myeongdong'],
    ['m', '19:35', 14, 'WALKING', 'gwang'], ['v', '19:49', 30, 'gwang'],
    ['m', '20:19', 22, 'IN_SUBWAY', 'home'], ['v', '20:41', 600, 'home']
  ]);

  // 평범한 출근일 (12개월 모두 월별 막대가 차도록 얇게 채우는 가상의 날들)
  function routine(date) {
    day(date, [
      ['v', '08:20', 40, 'home'], ['m', '09:00', 9, 'WALKING', 'cafe'], ['v', '09:09', 30, 'cafe'],
      ['m', '09:39', 12, 'IN_SUBWAY', 'work'], ['v', '09:51', 470, 'work'],
      ['m', '17:41', 22, 'IN_BUS', 'home'], ['v', '18:03', 240, 'home']
    ]);
  }
  ['2026-01-19', '2026-02-09', '2026-02-23', '2026-03-09', '2026-03-23', '2026-05-11', '2026-05-25',
   '2026-06-08', '2026-06-22', '2026-08-10', '2026-08-24', '2026-09-07', '2026-10-26',
   '2026-11-09', '2026-11-23', '2026-12-14'].forEach(routine);

  // 날짜순 정렬 (Google 내보내기처럼 시간 순)
  segs.sort(function (a, b) { return Date.parse(a.startTime) - Date.parse(b.startTime); });

  return {
    semanticSegments: segs,
    userLocationProfile: {
      frequentPlaces: [
        { placeId: 'demo-home', placeLocation: latlngStr([P.home.lat, P.home.lng]), label: 'HOME' },
        { placeId: 'demo-work', placeLocation: latlngStr([P.work.lat, P.work.lng]), label: 'WORK' }
      ]
    },
    _demo: '가상의 데모 데이터 (실제 기록 아님)'
  };
})();
