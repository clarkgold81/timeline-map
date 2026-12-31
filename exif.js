/* exif.js — 초경량 순수 JS JPEG EXIF 파서 (외부 라이브러리 없음)
 *
 * 사진 파일은 이 브라우저 안에서만 읽습니다. 여기서는 JPEG의 APP1(Exif) 세그먼트에서
 * GPS 좌표와 촬영 시각(DateTimeOriginal + OffsetTimeOriginal)만 꺼냅니다.
 * 지원: JPEG(.jpg/.jpeg) · TIFF 리틀/빅 엔디언 · GPS IFD · Exif IFD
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

  root.ExifReader = { parseJpeg: parseJpeg };
})(typeof window !== 'undefined' ? window : this);
