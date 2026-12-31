/* exif.js — 초경량 순수 JS EXIF 파서 (외부 라이브러리 없음)
 *
 * 사진 파일은 이 브라우저 안에서만 읽습니다. 여기서는 GPS 좌표와 촬영 시각
 * (DateTimeOriginal + OffsetTimeOriginal)만 꺼냅니다.
 *  - JPEG(.jpg/.jpeg): APP1(Exif) 세그먼트 — 파일 맨 앞 64KB 슬라이스만 읽음
 *  - HEIC/HEIF(.heic/.heif) · AVIF(.avif): ISOBMFF 컨테이너의 meta 박스(iinf/infe 'Exif' + iloc)로
 *    Exif item의 실제 바이트 오프셋·길이만 찾아 그 부분만 추가로 읽음 (전체 파일 로드 없음)
 *  - TIFF 리틀/빅 엔디언 · GPS IFD · Exif IFD 파서(parseTiff)를 두 컨테이너가 그대로 공유
 */
(function (root) {
  'use strict';

  function readU16(dv, o, le) { return dv.getUint16(o, le); }
  function readU32(dv, o, le) { return dv.getUint32(o, le); }

  function readAscii(dv, start, off, count) {
    var s = '';
    var end = Math.min(start + off + count, dv.byteLength);
    for (var i = start + off; i < end; i++) {
      var c = dv.getUint8(i);
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    return s.replace(/\0+$/, '').trim();
  }

  // 한 IFD 항목의 값을 숫자 배열로 읽는다 (RATIONAL 포함)
  function readValues(dv, tiffStart, entryOff, le) {
    var type = dv.getUint16(entryOff + 2, le);
    var count = dv.getUint32(entryOff + 4, le);
    var sizes = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
    var size = (sizes[type] || 1) * count;
    var valOff = size <= 4 ? entryOff + 8 : tiffStart + dv.getUint32(entryOff + 8, le);
    var out = [];
    var i;
    if (valOff < 0 || valOff + size > dv.byteLength) return out;
    if (type === 3) { // SHORT
      for (i = 0; i < count; i++) out.push(dv.getUint16(valOff + i * 2, le));
    } else if (type === 4) { // LONG
      for (i = 0; i < count; i++) out.push(dv.getUint32(valOff + i * 4, le));
    } else if (type === 5) { // RATIONAL
      for (i = 0; i < count; i++) {
        var num = dv.getUint32(valOff + i * 8, le);
        var den = dv.getUint32(valOff + i * 8 + 4, le);
        out.push(den ? num / den : NaN);
      }
    } else if (type === 9) { // SLONG
      for (i = 0; i < count; i++) out.push(dv.getInt32(valOff + i * 4, le));
    } else if (type === 10) { // SRATIONAL
      for (i = 0; i < count; i++) {
        var n2 = dv.getInt32(valOff + i * 8, le);
        var d2 = dv.getInt32(valOff + i * 8 + 4, le);
        out.push(d2 ? n2 / d2 : NaN);
      }
    } else if (type === 2) {
      out.push(readAscii(dv, tiffStart, valOff - tiffStart, count));
    } else {
      for (i = 0; i < count; i++) out.push(dv.getUint8(valOff + i));
    }
    return out;
  }

  function readIfd(dv, tiffStart, ifdOff, le) {
    var tags = {};
    if (ifdOff <= 0 || ifdOff + 2 > dv.byteLength) return tags;
    var n = dv.getUint16(ifdOff, le);
    if (n > 512) return tags;
    for (var i = 0; i < n; i++) {
      var e = ifdOff + 2 + i * 12;
      if (e + 12 > dv.byteLength) break;
      var tag = dv.getUint16(e, le);
      tags[tag] = { type: dv.getUint16(e + 2, le), count: dv.getUint32(e + 4, le), entry: e };
    }
    return tags;
  }

  function tagNumber(dv, tiffStart, tag, le) {
    if (!tag) return NaN;
    var v = readValues(dv, tiffStart, tag.entry, le);
    return v.length ? v[0] : NaN;
  }
  function tagString(dv, tiffStart, tag, le) {
    if (!tag) return '';
    var e = tag.entry;
    var count = tag.count;
    if (count > 4096) return '';
    var valOff = count <= 4 ? e + 8 : tiffStart + dv.getUint32(e + 8, le);
    if (valOff < 0 || valOff >= dv.byteLength) return '';
    var s = '';
    var end = Math.min(valOff + count, dv.byteLength);
    for (var i = valOff; i < end; i++) {
      var c = dv.getUint8(i);
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    return s.trim();
  }

  function parseTiff(dv, t) {
    // t = TIFF 헤더 시작(Exif\0\0 뒤)
    var bom = dv.getUint16(t);
    var le;
    if (bom === 0x4949) le = true;       // "II"
    else if (bom === 0x4D4D) le = false; // "MM"
    else return null;
    if (dv.getUint16(t + 2, le) !== 42) return null;
    var ifd0Off = t + dv.getUint32(t + 4, le);
    var ifd0 = readIfd(dv, t, ifd0Off, le);
    // 문자열 태그용 엔디언 보관
    for (var k in ifd0) ifd0[k].__le = le;

    var out = { lat: null, lng: null, dateMs: null, make: '', model: '', dateText: '', dateOffset: '' };

    out.make = tagString(dv, t, ifd0[0x010F], le);
    out.model = tagString(dv, t, ifd0[0x0110], le);
    var dateTime = tagString(dv, t, ifd0[0x0132], le);

    var exifDate = '', exifOffset = '', subSec = '';
    var exifPtr = tagNumber(dv, t, ifd0[0x8769], le);
    if (isFinite(exifPtr) && exifPtr > 0) {
      var exifIfd = readIfd(dv, t, t + exifPtr, le);
      for (var k2 in exifIfd) exifIfd[k2].__le = le;
      exifDate = tagString(dv, t, exifIfd[0x9003], le) || tagString(dv, t, exifIfd[0x9004], le);
      exifOffset = tagString(dv, t, exifIfd[0x9011], le) || tagString(dv, t, exifIfd[0x9010], le);
      subSec = tagString(dv, t, exifIfd[0x9291], le);
    }

    // 날짜: DateTimeOriginal 우선, 없으면 IFD0 DateTime
    var dText = exifDate || dateTime;
    var dOffset = exifDate ? exifOffset : '';
    out.dateText = dText || '';
    out.dateOffset = dOffset || '';
    if (dText) {
      var m = /^(\d{4})[:\-](\d{2})[:\-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(dText);
      if (m) {
        var y = +m[1], mo = +m[2], d = +m[3], h = +m[4], mi = +m[5], s = +m[6];
        var sec = s + (subSec && /^\d+$/.test(subSec) ? parseFloat('0.' + subSec) : 0);
        var offMin = null;
        var om = /^([+\-])(\d{2}):?(\d{2})$/.exec(dOffset || '');
        if (om) offMin = (om[1] === '-' ? -1 : 1) * (parseInt(om[2], 10) * 60 + parseInt(om[3], 10));
        if (offMin !== null) {
          out.dateMs = Date.UTC(y, mo - 1, d, h, mi, 0) + sec * 1000 - offMin * 60000;
        } else {
          out.dateMs = new Date(y, mo - 1, d, h, mi, 0).getTime() + sec * 1000;
        }
        if (!isFinite(out.dateMs)) out.dateMs = null;
      }
    }

    // GPS IFD
    var gpsPtr = tagNumber(dv, t, ifd0[0x8825], le);
    if (isFinite(gpsPtr) && gpsPtr > 0) {
      var gps = readIfd(dv, t, t + gpsPtr, le);
      for (var k3 in gps) gps[k3].__le = le;
      var latRef = gps[0x0001] ? String(readValues(dv, t, gps[0x0001].entry, le)[0] || 'N').toUpperCase() : 'N';
      var lngRef = gps[0x0003] ? String(readValues(dv, t, gps[0x0003].entry, le)[0] || 'E').toUpperCase() : 'E';
      var latV = gps[0x0002] ? readValues(dv, t, gps[0x0002].entry, le) : [];
      var lngV = gps[0x0004] ? readValues(dv, t, gps[0x0004].entry, le) : [];
      if (latV.length >= 3 && lngV.length >= 3 && isFinite(latV[0]) && isFinite(lngV[0])) {
        var lat = latV[0] + latV[1] / 60 + latV[2] / 3600;
        var lng = lngV[0] + lngV[1] / 60 + lngV[2] / 3600;
        if (latRef === 'S') lat = -lat;
        if (lngRef === 'W') lng = -lng;
        // 0,0 이나 비정상 값은 버린다
        if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)) {
          out.lat = lat; out.lng = lng;
        }
      }
    }
    if (out.lat === null && !out.dateMs) return out; // EXIF는 있으나 쓸 정보 없음
    return out;
  }

  function parseJpeg(arrayBuffer) {
    var dv = new DataView(arrayBuffer);
    if (dv.byteLength < 4) return null;
    if (dv.getUint16(0) !== 0xFFD8) return null;
    var off = 2;
    while (off + 4 <= dv.byteLength) {
      if (dv.getUint8(off) !== 0xFF) { off++; continue; }
      var marker = dv.getUint8(off + 1);
      if (marker === 0xFF) { off++; continue; }
      if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) { off += 2; continue; }
      if (marker === 0xDA) break; // SOS — 이후는 픽셀 데이터
      if (off + 4 > dv.byteLength) break;
      var len = dv.getUint16(off + 2);
      if (len < 2) break;
      if (marker === 0xE1 && len >= 8 && off + 4 + 6 <= dv.byteLength) {
        if (dv.getUint32(off + 4) === 0x45786966 && dv.getUint16(off + 8) === 0) {
          try { return parseTiff(dv, off + 10); } catch (e) { return null; }
        }
      }
      off += 2 + len;
    }
    return null;
  }

  // =====================================================================
  // HEIC / HEIF / AVIF (ISOBMFF 컨테이너) EXIF 파서
  //   ftyp(브랜드) → meta FullBox → iinf/infe(item_type 'Exif') 로 item_ID → iloc 로 오프셋·길이
  //   → 그 Exif item 바이트만 읽어 4바이트 exif_tiff_header_offset (+ 선택적 'Exif\0\0') 뒤 TIFF를 parseTiff로.
  // =====================================================================
  var HEAD_BYTES = 65536;                // 맨 앞 64KB만 먼저 읽는다 (JPEG APP1 · HEIC meta 위치 탐색)
  var MAX_EXIF_ITEM_BYTES = 2 * 1024 * 1024; // Exif item 상한 (정상 파일은 수 KB)

  // HEIC/HEIF 계열 + AVIF 브랜드
  var ISO_BRANDS = {
    heic: 1, heix: 1, hevc: 1, hevx: 1, heim: 1, heis: 1, hevm: 1, hevs: 1,
    mif1: 1, msf1: 1, avif: 1, avis: 1
  };

  function fourcc(dv, o) {
    return String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));
  }

  // big-endian unsigned int, 0/1/2/4/8바이트
  function readUIntN(dv, o, n) {
    if (!n) return 0;
    if (n === 4) return dv.getUint32(o, false);
    if (n === 8) return dv.getUint32(o, false) * 4294967296 + dv.getUint32(o + 4, false);
    if (n === 2) return dv.getUint16(o, false);
    if (n === 1) return dv.getUint8(o);
    var v = 0;
    for (var i = 0; i < n; i++) v = v * 256 + dv.getUint8(o + i);
    return v;
  }

  // ISO BMFF 박스 헤더: size(4) + type(4[, + largesize 8])
  function readBoxHeader(dv, o, limit) {
    if (o < 0 || o + 8 > limit) return null;
    var size32 = dv.getUint32(o, false);
    var type = fourcc(dv, o + 4);
    var hdr = 8;
    var size;
    if (size32 === 1) {
      if (o + 16 > limit) return null;
      size = dv.getUint32(o + 8, false) * 4294967296 + dv.getUint32(o + 12, false);
      hdr = 16;
    } else if (size32 === 0) {
      size = limit - o; // 파일/박스 끝까지
    } else {
      size = size32;
    }
    if (size < hdr) return { type: type, start: o, size: hdr, hdr: hdr, payload: o + hdr, end: o + hdr, bad: true };
    return { type: type, start: o, size: size, hdr: hdr, payload: o + hdr, end: o + size };
  }

  // ftyp의 major/compatible 브랜드로 HEIC/HEIF/AVIF 판별
  function brandInfo(dv) {
    var o = 0, lim = dv.byteLength;
    for (var n = 0; n < 4 && o + 8 <= lim; n++) {
      var b = readBoxHeader(dv, o, lim);
      if (!b) break;
      if (b.type === 'ftyp') {
        if (b.payload + 8 > lim) return null;
        var major = fourcc(dv, b.payload);
        var brands = [major];
        var ftypEnd = Math.min(b.end, lim);
        for (var p = b.payload + 8; p + 4 <= ftypEnd; p += 4) brands.push(fourcc(dv, p));
        var ok = false, kind = null;
        for (var i = 0; i < brands.length; i++) {
          var br = brands[i];
          if (!ISO_BRANDS[br]) continue;
          ok = true;
          if (br === 'avif' || br === 'avis') { if (!kind) kind = 'avif'; }
          else if (br === 'heic' || br === 'heix' || br === 'hevc' || br === 'hevx' || br === 'heim' || br === 'heis' || br === 'hevm' || br === 'hevs') { if (!kind) kind = 'heic'; }
        }
        if (!ok) return null;
        if (!kind) kind = 'heic'; // mif1/msf1만 있는 HEIF
        return { major: major, brands: brands, kind: kind };
      }
      if (b.size <= 0) break;
      o += b.size;
    }
    return null;
  }

  // dv 안에서 최상위 박스 type을 찾는다 (헤드 64KB 범위)
  function findTopBox(dv, type) {
    var o = 0, lim = dv.byteLength, guard = 0;
    while (o + 8 <= lim && guard++ < 64) {
      var b = readBoxHeader(dv, o, lim);
      if (!b) break;
      if (b.type === type) return b;
      if (b.size <= 0) break;
      o += b.size;
    }
    return null;
  }

  // iinf FullBox → infe(version 2/3) item_type === 'Exif' 인 item_ID 목록
  function parseIinf(dv, box, end) {
    var payload = box.payload;
    if (payload + 6 > end) return [];
    var version = dv.getUint8(payload);
    var p = payload + 4 + (version === 0 ? 2 : 4);
    var ids = [];
    var guard = 0;
    while (p + 8 <= end && guard++ < 4096) {
      var b = readBoxHeader(dv, p, end);
      if (!b) break;
      var bEnd = Math.min(b.end, end);
      if (b.type === 'infe' && b.payload + 8 <= bEnd) {
        var q = b.payload;
        var v = dv.getUint8(q);
        var itemId, typeOff = -1;
        if (v === 2) { itemId = dv.getUint16(q + 4, false); typeOff = q + 8; }
        else if (v === 3) { itemId = dv.getUint32(q + 4, false); typeOff = q + 10; }
        else { itemId = dv.getUint16(q + 4, false); }
        if (typeOff >= 0 && typeOff + 4 <= bEnd && fourcc(dv, typeOff) === 'Exif') ids.push(itemId);
      }
      if (b.size <= 0) break;
      p += b.size;
    }
    return ids;
  }

  // iloc FullBox (version 0/1/2) → { itemID: {method, baseOffset, extents:[{off,len}]} }
  function parseIloc(dv, box, end) {
    var payload = box.payload;
    if (payload + 8 > end) return null;
    var version = dv.getUint8(payload);
    if (version > 2) return null;
    var p = payload + 4;
    var b46 = dv.getUint8(p); p++;
    var offsetSize = b46 >> 4, lengthSize = b46 & 0x0F;
    var b5 = dv.getUint8(p); p++;
    var baseOffsetSize = b5 >> 4;
    var indexSize = (version === 1 || version === 2) ? (b5 & 0x0F) : 0;
    var itemCount;
    if (version < 2) { itemCount = dv.getUint16(p, false); p += 2; }
    else { itemCount = dv.getUint32(p, false); p += 4; }
    var out = {};
    for (var i = 0; i < itemCount; i++) {
      if (p > end) break;
      var itemId;
      if (version < 2) { itemId = dv.getUint16(p, false); p += 2; }
      else { itemId = dv.getUint32(p, false); p += 4; }
      var method = 0;
      if (version === 1 || version === 2) {
        method = dv.getUint16(p, false) & 0x0F; p += 2;
      }
      p += 2; // data_reference_index
      var baseOffset = readUIntN(dv, p, baseOffsetSize); p += baseOffsetSize;
      var extentCount = dv.getUint16(p, false); p += 2;
      var extents = [];
      for (var j = 0; j < extentCount; j++) {
        if ((version === 1 || version === 2) && indexSize > 0) p += indexSize;
        var eOff = readUIntN(dv, p, offsetSize); p += offsetSize;
        var eLen = readUIntN(dv, p, lengthSize); p += lengthSize;
        extents.push({ off: eOff, len: eLen });
      }
      out[itemId] = { method: method, baseOffset: baseOffset, extents: extents };
    }
    return out;
  }

  // iloc 항목 → 실제 파일 절대 오프셋 extent 목록
  function resolveExtents(loc, idatFileOff) {
    if (!loc || !loc.extents || !loc.extents.length) return null;
    var base;
    if (loc.method === 0) base = loc.baseOffset;                         // 파일 시작 기준
    else if (loc.method === 1) {                                          // idat 박스 데이터 기준
      if (idatFileOff < 0) return null;
      base = idatFileOff + loc.baseOffset;
    } else return null;                                                   // method 2(item 기준) 미지원
    var list = [], total = 0;
    for (var i = 0; i < loc.extents.length; i++) {
      var e = loc.extents[i];
      if (!(e.len > 0)) continue;
      list.push({ off: base + e.off, len: e.len });
      total += e.len;
      if (total > MAX_EXIF_ITEM_BYTES) return null;
    }
    if (!list.length) return null;
    return { extents: list, total: total };
  }

  // Exif item 페이로드: [4바이트 exif_tiff_header_offset][선택적 'Exif\0\0']TIFF ...
  function findTiffStart(dv) {
    var len = dv.byteLength;
    if (len < 8) return -1;
    function isTiff(p) {
      if (p < 0 || p + 8 > len) return false;
      var b0 = dv.getUint8(p), b1 = dv.getUint8(p + 1);
      if (!((b0 === 0x49 && b1 === 0x49) || (b0 === 0x4D && b1 === 0x4D))) return false;
      return dv.getUint16(p + 2, b0 === 0x49) === 42;
    }
    function isExifSig(p) {
      if (p < 0 || p + 6 > len) return false;
      return dv.getUint8(p) === 0x45 && dv.getUint8(p + 1) === 0x78 && dv.getUint8(p + 2) === 0x69 &&
             dv.getUint8(p + 3) === 0x66 && dv.getUint8(p + 4) === 0 && dv.getUint8(p + 5) === 0;
    }
    var off = dv.getUint32(0, false);
    // 표준: offset은 4바이트 필드 뒤부터 TIFF 헤더까지의 거리 (Apple은 0 + 'Exif\0\0' 프리픽스)
    var t = 4 + off;
    if (t <= len) {
      if (isExifSig(t)) t += 6;
      if (isTiff(t)) return t;
    }
    // 일부 인코더: offset을 아이템 시작(0) 기준으로 기록
    t = off;
    if (t <= len) {
      if (isExifSig(t)) t += 6;
      if (isTiff(t)) return t;
    }
    // 프리픽스만 있고 offset이 0이 아닌 경우
    t = 4;
    if (isExifSig(t)) t += 6;
    if (isTiff(t)) return t;
    // 마지막 폴백: 앞 96바이트에서 TIFF 헤더 서명 탐색
    var lim = Math.min(len - 8, 96);
    for (var p = 4; p <= lim; p++) {
      if (isExifSig(p) && isTiff(p + 6)) return p + 6;
      if (isTiff(p) && p >= 4) return p;
    }
    return -1;
  }

  function parseExifItemBuffer(arrayBuffer) {
    var dv = new DataView(arrayBuffer);
    var t = findTiffStart(dv);
    if (t < 0) return null;
    try { return parseTiff(dv, t); } catch (e) { return null; }
  }

  // 전체 파일 버퍼가 이미 있을 때(테스트/소형 버퍼용) 동기 파싱
  function parseHeicBuffer(arrayBuffer) {
    var dv = new DataView(arrayBuffer);
    var brand = brandInfo(dv);
    if (!brand) return null;
    var meta = findTopBox(dv, 'meta');
    if (!meta || meta.end > dv.byteLength) return null;
    var info = parseHeicMeta(dv, meta.start, meta.end, 0, brand);
    if (!info) return null;
    var total = 0, i;
    for (i = 0; i < info.extents.length; i++) total += info.extents[i].len;
    var combined = new Uint8Array(total), pos = 0;
    for (i = 0; i < info.extents.length; i++) {
      var e = info.extents[i];
      if (e.off < 0 || e.off + e.len > dv.byteLength) return null;
      combined.set(new Uint8Array(arrayBuffer, e.off, e.len), pos);
      pos += e.len;
    }
    var ex = parseExifItemBuffer(combined.buffer);
    if (ex) { ex.container = brand.kind; ex.isoMajorBrand = brand.major; }
    return ex;
  }

  // meta 박스 내용 파싱 → Exif item extent 목록까지 계산 (읽기는 호출자)
  function parseHeicMeta(dv, metaStart, metaEnd, bufFileBase, brand) {
    var p = metaStart + 12; // 8 헤더 + 4 version/flags
    var exifId = null, iloc = null, idatFileOff = -1;
    var guard = 0;
    while (p + 8 <= metaEnd && guard++ < 256) {
      var b = readBoxHeader(dv, p, metaEnd);
      if (!b || b.size <= 0) break;
      var bEnd = Math.min(b.end, metaEnd);
      if (b.type === 'iinf') {
        var ids = parseIinf(dv, b, bEnd);
        if (ids.length) exifId = ids[0];
      } else if (b.type === 'iloc') {
        try { iloc = parseIloc(dv, b, bEnd); } catch (e) { iloc = null; }
      } else if (b.type === 'idat') {
        idatFileOff = bufFileBase + b.payload; // idat 데이터의 파일 절대 오프셋
      }
      p += b.size;
    }
    if (exifId == null || !iloc) return null;
    var loc = iloc[exifId];
    var resolved = resolveExtents(loc, idatFileOff);
    if (!resolved) return null;
    return { brand: brand, exifId: exifId, extents: resolved.extents, total: resolved.total };
  }

  // 파일 핸들(File/Blob)에서 직접: 맨 앞 64KB 슬라이스 + meta가 64KB를 넘으면 meta 박스만 + Exif item만 슬라이스
  // file.arrayBuffer()(전체 로드)는 절대 호출하지 않는다.
  async function parseFile(file) {
    if (!file || typeof file.slice !== 'function') return null;
    var fileSize = typeof file.size === 'number' ? file.size : 0;
    if (!fileSize || fileSize < 8) return null;
    var headLen = Math.min(fileSize, HEAD_BYTES);
    var headBuf = await file.slice(0, headLen).arrayBuffer();
    var hdv = new DataView(headBuf);

    // 1) JPEG: 기존 64KB 슬라이스 경로 그대로
    if (headBuf.byteLength >= 4 && hdv.getUint16(0) === 0xFFD8) {
      try { return parseJpeg(headBuf); } catch (e) { return null; }
    }

    // 2) ISOBMFF (HEIC/HEIF/AVIF)
    var brand = brandInfo(hdv);
    if (!brand) return null;

    var metaBox = findTopBox(hdv, 'meta');
    if (metaBox && metaBox.size >= 12 && metaBox.start + metaBox.size <= headLen) {
      // meta 박스 전체가 이미 읽은 64KB 안에 있다
      var info = parseHeicMeta(hdv, metaBox.start, metaBox.end, 0, brand);
      if (!info) return null;
      return await readExifFromExtents(file, info, headBuf, true);
    }
    // meta 박스가 64KB를 넘거나 뒤쪽에 있다 → 메타 박스를 통째로 읽지 않고,
    // 자식 박스 헤더(16B)·iinf·iloc 같은 필요한 작은 박스만 슬라이스로 읽어 내려간다
    var mb;
    if (metaBox && metaBox.size >= 12) {
      mb = { start: metaBox.start, size: metaBox.size, hdr: metaBox.hdr };
    } else {
      mb = await findTopLevelBoxInFile(file, 'meta');
    }
    if (!mb) return null;
    if (!(mb.size >= 12) || mb.start + mb.size > fileSize) return null;
    var info2 = await parseHeicMetaSliced(file, mb.start, mb.size, brand);
    if (!info2) return null;
    return await readExifFromExtents(file, info2, headBuf, false);
  }

  // meta 박스가 헤드(64KB)를 넘을 때: 박스 헤더를 훑으며 iinf/iloc/idat만 그 크기만큼 슬라이스로 읽는다
  async function parseHeicMetaSliced(file, metaStart, metaSize, brand) {
    var p = metaStart + 12; // 8 헤더 + 4 version/flags
    var end = metaStart + metaSize;
    var exifId = null, iloc = null, idatFileOff = -1;
    var guard = 0;
    while (p + 8 <= end && guard++ < 256) {
      var hb = await file.slice(p, Math.min(p + 16, end)).arrayBuffer();
      var hdv = new DataView(hb);
      if (hdv.byteLength < 8) break;
      var size32 = hdv.getUint32(0, false), type = fourcc(hdv, 4), hdr = 8, size;
      if (size32 === 1) {
        if (hdv.byteLength < 16) break;
        size = hdv.getUint32(8, false) * 4294967296 + hdv.getUint32(12, false);
        hdr = 16;
      } else if (size32 === 0) {
        size = end - p;
      } else {
        size = size32;
      }
      if (size < hdr) break;
      if (type === 'iinf' || type === 'iloc') {
        if (size > 1048576 || p + size > end) return null;
        var cb = await file.slice(p, p + size).arrayBuffer();
        var cdv = new DataView(cb);
        var cbox = { type: type, start: 0, size: size, hdr: hdr, payload: hdr, end: size };
        if (type === 'iinf') {
          var ids = parseIinf(cdv, cbox, size);
          if (ids.length) exifId = ids[0];
        } else {
          try { iloc = parseIloc(cdv, cbox, size); } catch (e) { iloc = null; }
        }
      } else if (type === 'idat') {
        idatFileOff = p + hdr; // idat 데이터의 파일 절대 오프셋
      }
      p += size;
    }
    if (exifId == null || !iloc) return null;
    var resolved = resolveExtents(iloc[exifId], idatFileOff);
    if (!resolved) return null;
    return { brand: brand, exifId: exifId, extents: resolved.extents, total: resolved.total };
  }

  // 최상위 박스(type)을 파일에서 헤더 슬라이스(16바이트)만 읽어 찾는다 (헤드에서 못 찾은 경우 전용)
  async function findTopLevelBoxInFile(file, type) {
    var off = 0, limit = file.size || 0, guard = 0;
    while (off + 8 <= limit && guard++ < 64) {
      var hb = await file.slice(off, Math.min(off + 16, limit)).arrayBuffer();
      var dv = new DataView(hb);
      if (dv.byteLength < 8) break;
      var size32 = dv.getUint32(0, false);
      var t = fourcc(dv, 4);
      var hdr = 8, size;
      if (size32 === 1) {
        if (dv.byteLength < 16) break;
        size = dv.getUint32(8, false) * 4294967296 + dv.getUint32(12, false);
        hdr = 16;
      } else if (size32 === 0) {
        size = limit - off;
      } else {
        size = size32;
      }
      if (t === type) return { start: off, size: size, hdr: hdr };
      if (size < hdr) break;
      off += size;
    }
    return null;
  }

  // Exif item extent만 정확히 읽어 파싱 (헤드 64KB 안에 있으면 추가 읽기 없이 그 버퍼에서)
  async function readExifFromExtents(file, info, headBuf, headIsFileStart) {
    var parts = [], i;
    var headLen = headBuf ? headBuf.byteLength : 0;
    for (i = 0; i < info.extents.length; i++) {
      var e = info.extents[i];
      if (!(e.off >= 0) || !(e.len > 0) || e.off + e.len > (file.size || 0)) return null;
      if (headIsFileStart && headBuf && e.off + e.len <= headLen) {
        parts.push(new Uint8Array(headBuf.slice(e.off, e.off + e.len)));
      } else {
        var ab = await file.slice(e.off, e.off + e.len).arrayBuffer();
        parts.push(new Uint8Array(ab));
      }
    }
    var total = 0;
    for (i = 0; i < parts.length; i++) total += parts[i].byteLength;
    var combined = new Uint8Array(total);
    var pos = 0;
    for (i = 0; i < parts.length; i++) { combined.set(parts[i], pos); pos += parts[i].byteLength; }
    var ex = parseExifItemBuffer(combined.buffer);
    if (ex) {
      ex.container = info.brand.kind;
      ex.isoMajorBrand = info.brand.major;
    }
    return ex;
  }

  root.ExifReader = {
    parseJpeg: parseJpeg,
    parseFile: parseFile,
    parseHeicBuffer: parseHeicBuffer,
    HEAD_BYTES: HEAD_BYTES
  };
})(typeof window !== 'undefined' ? window : this);
