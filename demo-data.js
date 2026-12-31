/* demo-data.js — 100% 가상의 '세계 일주' 데모 타임라인
 *
 * 서울 → 도쿄 → 방콕 → 두바이 → 파리 → 런던 → 뉴욕 → 샌프란시스코 → 서울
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
  function hhmm(m) {
    m = ((Math.round(m) % 1440) + 1440) % 1440;
    return (m < 600 ? '0' : '') + Math.floor(m / 60) + ':' + (m % 60 < 10 ? '0' : '') + (m % 60);
  }

  // --- 가상 장소들 (공개 지명을 참고한 창작 좌표) ---
  var P = {
    // 서울
    home:        { name: '집', lat: 37.5568, lng: 126.9745, sem: 'INFERRED_HOME' },
    work:        { name: '서울시청', lat: 37.5686, lng: 126.9830, sem: 'INFERRED_WORK' },
    cafe:        { name: '카페 모먼트', lat: 37.5602, lng: 126.9748, sem: 'SEARCHED_ADDRESS' },
    gwang:       { name: '광화문 광장', lat: 37.5745, lng: 126.9825, sem: 'UNKNOWN' },
    seoulStn:    { name: '서울역', lat: 37.5535, lng: 126.9698, sem: 'UNKNOWN' },
    gangnam:     { name: '강남역', lat: 37.5008, lng: 127.0245, sem: 'UNKNOWN' },
    seongsu:     { name: '성수동 카페거리', lat: 37.5425, lng: 127.0515, sem: 'UNKNOWN' },
    icn:         { name: '인천공항', lat: 37.4602, lng: 126.4407, sem: 'UNKNOWN' },
    // 부산
    busanStn:    { name: '부산역', lat: 35.1152, lng: 129.0422, sem: 'UNKNOWN' },
    haeundae:    { name: '해운대 해수욕장', lat: 35.1587, lng: 129.1604, sem: 'UNKNOWN' },
    hotelB:      { name: '호텔 오션뷰', lat: 35.1605, lng: 129.1625, sem: 'UNKNOWN' },
    gwangalli:   { name: '광안리 해변', lat: 35.1532, lng: 129.1186, sem: 'UNKNOWN' },

    // 도쿄
    nrt:         { name: '나리타 공항', lat: 35.7720, lng: 140.3929, sem: 'UNKNOWN' },
    tHotel:      { name: '호텔 신주쿠', lat: 35.6896, lng: 139.7006, sem: 'UNKNOWN' },
    tShinjuku:   { name: '신주쿠', lat: 35.6896, lng: 139.7006, sem: 'UNKNOWN' },
    tShibuya:    { name: '시부야', lat: 35.6580, lng: 139.7016, sem: 'UNKNOWN' },
    tGinza:      { name: '긴자', lat: 35.6717, lng: 139.7649, sem: 'UNKNOWN' },
    tAsakusa:    { name: '아사쿠사', lat: 35.7148, lng: 139.7967, sem: 'UNKNOWN' },
    tSkytree:    { name: '도쿄 스카이트리', lat: 35.7101, lng: 139.8107, sem: 'UNKNOWN' },
    tUeno:       { name: '우에노 공원', lat: 35.7141, lng: 139.7774, sem: 'UNKNOWN' },
    tAkiba:      { name: '아키하바라', lat: 35.6984, lng: 139.7731, sem: 'UNKNOWN' },
    tRamen:      { name: '라멘 골목', lat: 35.6595, lng: 139.7005, sem: 'UNKNOWN' },
    tTokyoStn:   { name: '도쿄역', lat: 35.6812, lng: 139.7671, sem: 'UNKNOWN' },
    tPlaza:      { name: '황거 광장', lat: 35.6852, lng: 139.7528, sem: 'UNKNOWN' },

    // 방콕
    bkk:         { name: '수완나품 공항', lat: 13.6900, lng: 100.7501, sem: 'UNKNOWN' },
    bkHotel:     { name: '호텔 수쿰빗', lat: 13.7373, lng: 100.5600, sem: 'UNKNOWN' },
    bkWatArun:   { name: '왓 아룬', lat: 13.7437, lng: 100.4889, sem: 'UNKNOWN' },
    bkKhaosan:   { name: '카오산로드', lat: 13.7590, lng: 100.4974, sem: 'UNKNOWN' },
    bkChatuchak: { name: '짜뚜짝 시장', lat: 13.7999, lng: 100.5504, sem: 'UNKNOWN' },
    bkIconSiam:  { name: '아이콘시암', lat: 13.7262, lng: 100.5104, sem: 'UNKNOWN' },
    bkLumphini:  { name: '룸피니 공원', lat: 13.7315, lng: 100.5418, sem: 'UNKNOWN' },
    bkYaowarat:  { name: '방콕 차이나타운', lat: 13.7400, lng: 100.5100, sem: 'UNKNOWN' },
    bkSilom:     { name: '실롬로드', lat: 13.7250, lng: 100.5340, sem: 'UNKNOWN' },

    // 두바이
    dxb:         { name: '두바이 공항', lat: 25.2532, lng: 55.3657, sem: 'UNKNOWN' },
    dbHotel:     { name: '호텔 다운타운', lat: 25.1972, lng: 55.2744, sem: 'UNKNOWN' },
    dbBurj:      { name: '부르즈 할리파', lat: 25.1972, lng: 55.2744, sem: 'UNKNOWN' },
    dbMall:      { name: '두바이 몰', lat: 25.1985, lng: 55.2796, sem: 'UNKNOWN' },
    dbMarina:    { name: '두바이 마리나', lat: 25.0805, lng: 55.1403, sem: 'UNKNOWN' },
    dbPalm:      { name: '팜 주메이라', lat: 25.1124, lng: 55.1390, sem: 'UNKNOWN' },
    dbCreek:     { name: '두바이 크릭', lat: 25.2640, lng: 55.3012, sem: 'UNKNOWN' },
    dbGoldSouk:  { name: '골드 수크', lat: 25.2633, lng: 55.2976, sem: 'UNKNOWN' },
    dbDesert:    { name: '사막 사파리 캠프', lat: 24.9500, lng: 55.5000, sem: 'UNKNOWN' },

    // 파리
    cdg:         { name: '샤를드골 공항', lat: 49.0097, lng: 2.5479, sem: 'UNKNOWN' },
    prHotel:     { name: '호텔 마레', lat: 48.8566, lng: 2.3622, sem: 'UNKNOWN' },
    prEiffel:    { name: '에펠탑', lat: 48.8584, lng: 2.2945, sem: 'UNKNOWN' },
    prLouvre:    { name: '루브르 박물관', lat: 48.8606, lng: 2.3376, sem: 'UNKNOWN' },
    prMontmartre:{ name: '몽마르트르', lat: 48.8867, lng: 2.3431, sem: 'UNKNOWN' },
    prChamps:    { name: '샹젤리제 거리', lat: 48.8698, lng: 2.3078, sem: 'UNKNOWN' },
    prNotre:     { name: '노트르담 대성당', lat: 48.8530, lng: 2.3499, sem: 'UNKNOWN' },
    prSeine:     { name: '센강 러닝코스', lat: 48.8580, lng: 2.3200, sem: 'UNKNOWN' },
    prLatin:     { name: '라탱 지구', lat: 48.8462, lng: 2.3460, sem: 'UNKNOWN' },

    // 런던
    lhr:         { name: '히스로 공항', lat: 51.4700, lng: -0.4543, sem: 'UNKNOWN' },
    ldHotel:     { name: '호텔 코벤트가든', lat: 51.5117, lng: -0.1233, sem: 'UNKNOWN' },
    ldBigBen:    { name: '빅벤', lat: 51.5007, lng: -0.1246, sem: 'UNKNOWN' },
    ldTower:     { name: '타워브리지', lat: 51.5055, lng: -0.0754, sem: 'UNKNOWN' },
    ldBritish:   { name: '대영박물관', lat: 51.5194, lng: -0.1270, sem: 'UNKNOWN' },
    ldHyde:      { name: '하이드파크', lat: 51.5073, lng: -0.1657, sem: 'UNKNOWN' },
    ldBuckingham:{ name: '버킹엄 궁전', lat: 51.5014, lng: -0.1419, sem: 'UNKNOWN' },
    ldSoho:      { name: '소호 거리', lat: 51.5136, lng: -0.1360, sem: 'UNKNOWN' },
    ldCamden:    { name: '캠든 마켓', lat: 51.5390, lng: -0.1426, sem: 'UNKNOWN' },

    // 뉴욕
    jfk:         { name: 'JFK 공항', lat: 40.6413, lng: -73.7781, sem: 'UNKNOWN' },
    nyHotel:     { name: '호텔 미드타운', lat: 40.7549, lng: -73.9840, sem: 'UNKNOWN' },
    nyTimes:     { name: '타임스스퀘어', lat: 40.7580, lng: -73.9855, sem: 'UNKNOWN' },
    nyCentral:   { name: '센트럴파크', lat: 40.7829, lng: -73.9654, sem: 'UNKNOWN' },
    nyBrooklyn:  { name: '브루클린 브리지', lat: 40.7061, lng: -73.9969, sem: 'UNKNOWN' },
    nyWall:      { name: '월가', lat: 40.7069, lng: -74.0113, sem: 'UNKNOWN' },
    nyEmpire:    { name: '엠파이어스테이트', lat: 40.7484, lng: -73.9857, sem: 'UNKNOWN' },
    nySoho:      { name: '소호', lat: 40.7233, lng: -74.0000, sem: 'UNKNOWN' },
    nyChelsea:   { name: '첼시 마켓', lat: 40.7424, lng: -73.9970, sem: 'UNKNOWN' },

    // 샌프란시스코
    sfo:         { name: 'SFO 공항', lat: 37.6213, lng: -122.3790, sem: 'UNKNOWN' },
    sfHotel:     { name: '호텔 유니언스퀘어', lat: 37.7879, lng: -122.4075, sem: 'UNKNOWN' },
    sfGolden:    { name: '골든게이트 브리지', lat: 37.8199, lng: -122.4783, sem: 'UNKNOWN' },
    sfFisher:    { name: '피셔맨스워프', lat: 37.8080, lng: -122.4177, sem: 'UNKNOWN' },
    sfLombard:   { name: '롬바드 스트리트', lat: 37.8021, lng: -122.4187, sem: 'UNKNOWN' },
    sfBaker:     { name: '베이커 비치', lat: 37.7936, lng: -122.4836, sem: 'UNKNOWN' },
    sfTwin:      { name: '트윈피크스', lat: 37.7544, lng: -122.4477, sem: 'UNKNOWN' },
    sfFerry:     { name: '페리 빌딩', lat: 37.7955, lng: -122.3937, sem: 'UNKNOWN' }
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
    usedDates[date] = 1;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      cur = cur || [P.home.lat, P.home.lng];
      if (it[0] === 'v') addVisit(T(date, it[1]), it[2], it[3]);
      else addMove(T(date, it[1]), it[2], it[3], it[4], it[5]);
    }
    cur = null;
  }

  var usedDates = {};

  // ---------- 도시 체류 일상 (이틀~사흘에 한 번, 장소를 돌아가며) ----------
  var CITIES = {
    tokyo: {
      hotel: 'tHotel', run: 'tPlaza', t1: 'IN_SUBWAY', t2: 'IN_SUBWAY',
      runLoop: [[35.6800, 139.7600], [35.6850, 139.7520], [35.6900, 139.7550], [35.6880, 139.7640]],
      spots: ['tShinjuku', 'tShibuya', 'tGinza', 'tRamen', 'tAsakusa', 'tSkytree', 'tUeno', 'tAkiba', 'tTokyoStn']
    },
    bangkok: {
      hotel: 'bkHotel', run: 'bkLumphini', t1: 'IN_SUBWAY', t2: 'IN_BUS',
      runLoop: [[13.7280, 100.5450], [13.7350, 100.5400], [13.7340, 100.5350], [13.7300, 100.5380]],
      spots: ['bkWatArun', 'bkKhaosan', 'bkChatuchak', 'bkIconSiam', 'bkLumphini', 'bkYaowarat', 'bkSilom']
    },
    dubai: {
      hotel: 'dbHotel', run: 'dbCreek', t1: 'IN_SUBWAY', t2: 'IN_PASSENGER_VEHICLE',
      runLoop: [[25.2600, 55.3050], [25.2660, 55.2980], [25.2620, 55.2930], [25.2580, 55.2990]],
      spots: ['dbMall', 'dbBurj', 'dbMarina', 'dbPalm', 'dbCreek', 'dbGoldSouk', 'dbDesert']
    },
    paris: {
      hotel: 'prHotel', run: 'prSeine', t1: 'IN_SUBWAY', t2: 'IN_BUS',
      runLoop: [[48.8580, 2.3300], [48.8620, 2.3180], [48.8560, 2.3120], [48.8540, 2.3250]],
      spots: ['prEiffel', 'prLouvre', 'prMontmartre', 'prChamps', 'prNotre', 'prLatin', 'prSeine']
    },
    london: {
      hotel: 'ldHotel', run: 'ldHyde', t1: 'IN_SUBWAY', t2: 'IN_SUBWAY',
      runLoop: [[51.5080, -0.1580], [51.5090, -0.1680], [51.5050, -0.1700], [51.5060, -0.1600]],
      spots: ['ldBigBen', 'ldTower', 'ldBritish', 'ldHyde', 'ldBuckingham', 'ldSoho', 'ldCamden']
    },
    newyork: {
      hotel: 'nyHotel', run: 'nyCentral', t1: 'IN_SUBWAY', t2: 'IN_SUBWAY',
      runLoop: [[40.7760, -73.9710], [40.7800, -73.9600], [40.7720, -73.9550], [40.7700, -73.9670]],
      spots: ['nyTimes', 'nyCentral', 'nyBrooklyn', 'nyWall', 'nyEmpire', 'nySoho', 'nyChelsea']
    },
    sf: {
      hotel: 'sfHotel', run: 'sfBaker', t1: 'IN_BUS', t2: 'IN_BUS',
      runLoop: [[37.7960, -122.4800], [37.7910, -122.4870], [37.7880, -122.4810], [37.7920, -122.4760]],
      spots: ['sfGolden', 'sfFisher', 'sfLombard', 'sfBaker', 'sfTwin', 'sfFerry']
    }
  };

  function cityDay(date, c, v) {
    var spots = c.spots, n = spots.length;
    function pick(k) { return spots[(v * 3 + k) % n]; }
    var doRun = (v % 4 === 0) && c.run;
    var t = doRun ? 450 : 540; // 07:30 (러닝) 또는 09:00
    var items = [];
    function vis(dur, key) { items.push(['v', hhmm(t), dur, key]); t += dur; }
    function mov(dur, mode, key, via) { items.push(['m', hhmm(t), dur, mode, key, via]); t += dur; }
    vis(25, c.hotel);
    if (doRun) {
      mov(8, 'WALKING', c.run);
      mov(35, 'RUNNING', c.run, c.runLoop);
      vis(30, c.run);
      t += 5;
    }
    t += 20; mov(15, c.t1, pick(0)); vis(90, pick(0));
    t += 15; mov(12, (v % 2) ? 'WALKING' : c.t1, pick(1)); vis(80, pick(1));
    t += 20; mov(20, (v % 2) ? 'IN_BUS' : 'IN_PASSENGER_VEHICLE', pick(2)); vis(100, pick(2));
    t += 15; mov(16, c.t1, pick(3)); vis(90, pick(3));
    t += 10; mov(15, c.t2, c.hotel);
    vis(Math.max(120, 1430 - t), c.hotel); // 23:50에 잠자리 도착
    day(date, items);
  }

  // ---------- 서울 일상 ----------
  function seoulDay(date, v) {
    if (v % 4 === 0) { // 한강 러닝
      day(date, [
        ['v', '06:50', 15, 'home'],
        ['m', '07:05', 40, 'RUNNING', 'home', [[37.5480, 126.9730], [37.5440, 126.9880], [37.5500, 126.9960], [37.5565, 126.9840]]],
        ['v', '07:45', 50, 'home'],
        ['m', '08:35', 10, 'WALKING', 'cafe'], ['v', '08:45', 40, 'cafe'],
        ['m', '09:25', 8, 'WALKING', 'home'], ['v', '09:33', 130, 'home'],
        ['m', '11:43', 12, 'IN_SUBWAY', 'gwang'], ['v', '11:55', 70, 'gwang'],
        ['m', '13:05', 20, 'IN_SUBWAY', 'home'], ['v', '13:25', 300, 'home'],
        ['m', '18:25', 10, 'WALKING', 'cafe'], ['v', '18:35', 60, 'cafe'],
        ['m', '19:35', 10, 'WALKING', 'home'], ['v', '19:45', 240, 'home']
      ]);
      return;
    }
    if (v % 4 === 2) { // 주말 외출
      day(date, [
        ['v', '09:00', 40, 'home'], ['m', '09:40', 10, 'WALKING', 'cafe'], ['v', '09:50', 50, 'cafe'],
        ['m', '10:40', 12, 'IN_SUBWAY', 'seongsu'], ['v', '10:52', 100, 'seongsu'],
        ['m', '12:32', 22, 'IN_SUBWAY', 'gangnam'], ['v', '12:54', 130, 'gangnam'],
        ['m', '15:04', 26, 'IN_SUBWAY', 'home'], ['v', '15:30', 300, 'home'],
        ['m', '20:30', 12, 'IN_SUBWAY', 'gwang'], ['v', '20:42', 70, 'gwang'],
        ['m', '21:52', 16, 'IN_SUBWAY', 'home'], ['v', '22:08', 100, 'home']
      ]);
      return;
    }
    // 평일 출근
    day(date, [
      ['v', '08:20', 40, 'home'], ['m', '09:00', 9, 'WALKING', 'cafe'], ['v', '09:09', 30, 'cafe'],
      ['m', '09:39', 12, 'IN_SUBWAY', 'work'], ['v', '09:51', 470, 'work'],
      ['m', '17:41', 22, 'IN_BUS', 'home'], ['v', '18:03', 330, 'home']
    ]);
  }

  // ---------- 명시적 여행일 (장거리 비행 포함) ----------
  // 1/25 서울 → 도쿄
  day('2026-01-25', [
    ['v', '05:40', 20, 'home'], ['m', '06:00', 55, 'IN_PASSENGER_VEHICLE', 'icn'], ['v', '06:55', 75, 'icn'],
    ['m', '08:10', 130, 'FLYING', 'nrt'], ['v', '10:20', 75, 'nrt'],
    ['m', '11:35', 75, 'IN_PASSENGER_VEHICLE', 'tHotel'], ['v', '12:50', 120, 'tHotel'],
    ['m', '14:50', 12, 'WALKING', 'tShinjuku'], ['v', '15:02', 110, 'tShinjuku'],
    ['m', '16:52', 10, 'WALKING', 'tRamen'], ['v', '17:02', 60, 'tRamen'],
    ['m', '18:02', 14, 'WALKING', 'tHotel'], ['v', '18:16', 330, 'tHotel']
  ]);
  // 2/08 도쿄 → 방콕
  day('2026-02-08', [
    ['v', '06:30', 25, 'tHotel'], ['m', '06:55', 70, 'IN_PASSENGER_VEHICLE', 'nrt'], ['v', '08:05', 80, 'nrt'],
    ['m', '09:25', 400, 'FLYING', 'bkk'], ['v', '16:05', 70, 'bkk'],
    ['m', '17:15', 45, 'IN_PASSENGER_VEHICLE', 'bkHotel'], ['v', '18:00', 100, 'bkHotel'],
    ['m', '19:40', 20, 'IN_SUBWAY', 'bkSilom'], ['v', '20:00', 110, 'bkSilom'],
    ['m', '21:50', 18, 'IN_SUBWAY', 'bkHotel'], ['v', '22:08', 102, 'bkHotel']
  ]);
  // 2/22 방콕 → 두바이
  day('2026-02-22', [
    ['v', '05:30', 25, 'bkHotel'], ['m', '05:55', 40, 'IN_PASSENGER_VEHICLE', 'bkk'], ['v', '06:35', 75, 'bkk'],
    ['m', '07:50', 390, 'FLYING', 'dxb'], ['v', '14:20', 70, 'dxb'],
    ['m', '15:30', 30, 'IN_SUBWAY', 'dbHotel'], ['v', '16:00', 100, 'dbHotel'],
    ['m', '17:40', 15, 'IN_SUBWAY', 'dbMall'], ['v', '17:55', 120, 'dbMall'],
    ['m', '19:55', 10, 'WALKING', 'dbBurj'], ['v', '20:05', 70, 'dbBurj'],
    ['m', '21:15', 15, 'IN_SUBWAY', 'dbHotel'], ['v', '21:30', 140, 'dbHotel']
  ]);
  // 3/08 두바이 → 파리
  day('2026-03-08', [
    ['v', '05:00', 20, 'dbHotel'], ['m', '05:20', 25, 'IN_SUBWAY', 'dxb'], ['v', '05:45', 85, 'dxb'],
    ['m', '07:10', 420, 'FLYING', 'cdg'], ['v', '14:10', 70, 'cdg'],
    ['m', '15:20', 55, 'IN_PASSENGER_VEHICLE', 'prHotel'], ['v', '16:15', 80, 'prHotel'],
    ['m', '17:35', 15, 'WALKING', 'prNotre'], ['v', '17:50', 60, 'prNotre'],
    ['m', '18:50', 10, 'WALKING', 'prLatin'], ['v', '19:00', 80, 'prLatin'],
    ['m', '20:20', 20, 'IN_SUBWAY', 'prHotel'], ['v', '20:40', 190, 'prHotel']
  ]);
  // 3/24 파리 → 런던
  day('2026-03-24', [
    ['v', '07:00', 25, 'prHotel'], ['m', '07:25', 50, 'IN_PASSENGER_VEHICLE', 'cdg'], ['v', '08:15', 80, 'cdg'],
    ['m', '09:35', 85, 'FLYING', 'lhr'], ['v', '11:00', 60, 'lhr'],
    ['m', '12:00', 50, 'IN_PASSENGER_VEHICLE', 'ldHotel'], ['v', '12:50', 100, 'ldHotel'],
    ['m', '14:30', 15, 'IN_SUBWAY', 'ldBigBen'], ['v', '14:45', 90, 'ldBigBen'],
    ['m', '16:15', 15, 'WALKING', 'ldBuckingham'], ['v', '16:30', 90, 'ldBuckingham'],
    ['m', '18:00', 20, 'IN_SUBWAY', 'ldHotel'], ['v', '18:20', 330, 'ldHotel']
  ]);
  // 4/10 런던 → 뉴욕
  day('2026-04-10', [
    ['v', '06:00', 25, 'ldHotel'], ['m', '06:25', 55, 'IN_PASSENGER_VEHICLE', 'lhr'], ['v', '07:20', 85, 'lhr'],
    ['m', '08:45', 450, 'FLYING', 'jfk'], ['v', '16:15', 80, 'jfk'],
    ['m', '17:35', 50, 'IN_PASSENGER_VEHICLE', 'nyHotel'], ['v', '18:25', 70, 'nyHotel'],
    ['m', '19:35', 12, 'WALKING', 'nyTimes'], ['v', '19:47', 90, 'nyTimes'],
    ['m', '21:17', 15, 'IN_SUBWAY', 'nyHotel'], ['v', '21:32', 138, 'nyHotel']
  ]);
  // 4/26 뉴욕 → 샌프란시스코
  day('2026-04-26', [
    ['v', '05:30', 25, 'nyHotel'], ['m', '05:55', 55, 'IN_PASSENGER_VEHICLE', 'jfk'], ['v', '06:50', 85, 'jfk'],
    ['m', '08:15', 390, 'FLYING', 'sfo'], ['v', '14:45', 70, 'sfo'],
    ['m', '15:55', 40, 'IN_PASSENGER_VEHICLE', 'sfHotel'], ['v', '16:35', 80, 'sfHotel'],
    ['m', '17:55', 15, 'IN_BUS', 'sfFerry'], ['v', '18:10', 70, 'sfFerry'],
    ['m', '19:20', 15, 'WALKING', 'sfLombard'], ['v', '19:35', 60, 'sfLombard'],
    ['m', '20:35', 20, 'IN_BUS', 'sfHotel'], ['v', '20:55', 175, 'sfHotel']
  ]);
  // 5/12 샌프란시스코 → 서울
  day('2026-05-12', [
    ['v', '06:00', 25, 'sfHotel'], ['m', '06:25', 40, 'IN_PASSENGER_VEHICLE', 'sfo'], ['v', '07:05', 90, 'sfo'],
    ['m', '08:35', 720, 'FLYING', 'icn'], ['v', '20:35', 60, 'icn'],
    ['m', '21:35', 60, 'IN_PASSENGER_VEHICLE', 'home'], ['v', '22:35', 75, 'home']
  ]);

  // 부산 주말 여행 (8월)
  day('2026-08-14', [
    ['v', '07:00', 25, 'home'], ['m', '07:25', 12, 'WALKING', 'seoulStn'], ['v', '07:37', 28, 'seoulStn'],
    ['m', '08:05', 150, 'IN_TRAIN', 'busanStn'], ['v', '10:35', 25, 'busanStn'],
    ['m', '11:00', 32, 'IN_BUS', 'haeundae'], ['v', '11:32', 125, 'haeundae'],
    ['m', '13:37', 14, 'WALKING', 'hotelB'], ['v', '13:51', 150, 'hotelB'],
    ['m', '16:21', 24, 'IN_BUS', 'gwangalli'], ['v', '16:45', 120, 'gwangalli'],
    ['m', '18:45', 28, 'IN_BUS', 'hotelB'], ['v', '19:13', 270, 'hotelB']
  ]);
  day('2026-08-15', [
    ['v', '08:30', 45, 'hotelB'], ['m', '09:15', 15, 'WALKING', 'haeundae'], ['v', '09:30', 90, 'haeundae'],
    ['m', '11:00', 25, 'IN_SUBWAY', 'gwangalli'], ['v', '11:25', 100, 'gwangalli'],
    ['m', '13:05', 30, 'IN_BUS', 'busanStn'], ['v', '13:35', 60, 'busanStn'],
    ['m', '14:35', 30, 'IN_BUS', 'hotelB'], ['v', '15:05', 510, 'hotelB']
  ]);
  day('2026-08-16', [
    ['v', '09:00', 30, 'hotelB'], ['m', '09:30', 30, 'IN_BUS', 'busanStn'], ['v', '10:00', 20, 'busanStn'],
    ['m', '10:20', 155, 'IN_TRAIN', 'seoulStn'], ['v', '12:55', 20, 'seoulStn'],
    ['m', '13:15', 14, 'IN_SUBWAY', 'home'], ['v', '13:29', 420, 'home']
  ]);

  // 연말
  day('2026-12-24', [
    ['v', '10:00', 120, 'home'], ['m', '12:00', 10, 'WALKING', 'cafe'], ['v', '12:10', 60, 'cafe'],
    ['m', '13:10', 10, 'WALKING', 'home'], ['v', '13:20', 240, 'home'],
    ['m', '17:20', 15, 'IN_SUBWAY', 'gangnam'], ['v', '17:35', 120, 'gangnam'],
    ['m', '19:35', 14, 'WALKING', 'gwang'], ['v', '19:49', 30, 'gwang'],
    ['m', '20:19', 22, 'IN_SUBWAY', 'home'], ['v', '20:41', 200, 'home']
  ]);
  day('2026-12-31', [
    ['v', '09:00', 60, 'home'], ['m', '10:00', 12, 'WALKING', 'cafe'], ['v', '10:12', 60, 'cafe'],
    ['m', '11:12', 12, 'WALKING', 'home'], ['v', '11:24', 180, 'home'],
    ['m', '14:24', 20, 'IN_SUBWAY', 'seongsu'], ['v', '14:44', 150, 'seongsu'],
    ['m', '17:14', 25, 'IN_SUBWAY', 'home'], ['v', '17:39', 250, 'home']
  ]);

  // ---------- 체류지 일상: 이틀(서울 복귀 후에는 사흘)에 한 번씩 채운다 ----------
  function fillStay(fn, d0, d1, step) {
    var ms = Date.parse(d0 + 'T00:00:00+09:00');
    var end = Date.parse(d1 + 'T00:00:00+09:00');
    var v = 0, k = 0;
    for (; ms <= end; ms += 86400000, k++) {
      if (k % step !== 0) continue;
      var date = new Date(ms + KST).toISOString().slice(0, 10);
      if (usedDates[date]) continue;
      fn(date, v++);
    }
  }
  function fillCity(key, d0, d1, step) {
    var c = CITIES[key];
    fillStay(function (date, v) { cityDay(date, c, v); }, d0, d1, step);
  }

  fillStay(function (date, v) { seoulDay(date, v); }, '2026-01-05', '2026-01-23', 2);
  fillCity('tokyo',    '2026-01-26', '2026-02-07', 2);
  fillCity('bangkok',  '2026-02-09', '2026-02-21', 2);
  fillCity('dubai',    '2026-02-23', '2026-03-07', 2);
  fillCity('paris',    '2026-03-09', '2026-03-23', 2);
  fillCity('london',   '2026-03-25', '2026-04-09', 2);
  fillCity('newyork',  '2026-04-11', '2026-04-25', 2);
  fillCity('sf',       '2026-04-27', '2026-05-11', 2);
  fillStay(function (date, v) { seoulDay(date, v); }, '2026-05-13', '2026-08-31', 3);
  fillStay(function (date, v) { seoulDay(date, v); }, '2026-09-01', '2026-12-30', 4);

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
    _demo: '가상의 세계 일주 데모 데이터 (실제 기록 아님)'
  };
})();
