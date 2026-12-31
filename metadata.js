/* Settings of an animation as a file name, as text, and written into MP4 or WebM files. */
(function (root) {
  'use strict';
  const utf8 = s => new TextEncoder().encode(s);
  const join = parts => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let k = 0; for (const p of parts) { out.set(p, k); k += p.length; } return out; };
  const u32 = v => Uint8Array.of(v >>> 24, v >>> 16 & 255, v >>> 8 & 255, v & 255);

  // ---------------------------------------------------------------- MP4
  const latin = (b, i, n) => String.fromCharCode(...b.subarray(i, i + n));
  const box = (type, ...body) => { const b = join(body); return join([u32(b.length + 8), Uint8Array.from(type, c => c.charCodeAt(0)), b]); };
  /** Boxes between two offsets: [{type, at, body, end}]. */
  function boxes(b, from, to) {
    const v = new DataView(b.buffer, b.byteOffset), out = [];
    for (let at = from; at + 8 <= to;) {
      let size = v.getUint32(at), body = at + 8;
      if (size === 1) { size = Number(v.getBigUint64(at + 8)); body = at + 16; } else if (size === 0) size = to - at;
      if (size < body - at || at + size > to) throw new Error('damaged MP4');
      out.push({ type: latin(b, at + 4, 4), at, body, end: at + size }); at += size;
    }
    return out;
  }
  function tagMp4(bytes, title, comment) {
    const b = bytes.slice(), v = new DataView(b.buffer), top = boxes(b, 0, b.length), moov = top.find(q => q.type === 'moov');
    if (!moov || moov.body !== moov.at + 8) throw new Error('no movie header');
    const text = (name, s) => box(name, box('data', u32(1), u32(0), utf8(s)));
    const handler = box('hdlr', u32(0), u32(0), utf8('mdirappl'), new Uint8Array(9));
    const extra = box('udta', box('meta', u32(0), handler, box('ilst', text('\u00a9nam', title), text('\u00a9cmt', comment)))), shift = extra.length;
    const rename = q => b.set(utf8('free'), q.at + 4);
    boxes(b, moov.body, moov.end).filter(q => q.type === 'udta').forEach(rename); // only one is allowed
    // file offsets that point behind the header move with the data
    const moved = o => o >= moov.end ? o + shift : o;
    (function walk(from, to) {
      for (const q of boxes(b, from, to)) {
        if (['trak', 'mdia', 'minf', 'stbl', 'moof', 'traf'].includes(q.type)) walk(q.body, q.end);
        else if (q.type === 'stco') for (let i = 0, n = v.getUint32(q.body + 4); i < n; i++) v.setUint32(q.body + 8 + 4 * i, moved(v.getUint32(q.body + 8 + 4 * i)));
        else if (q.type === 'co64') for (let i = 0, n = v.getUint32(q.body + 4); i < n; i++) v.setBigUint64(q.body + 8 + 8 * i, BigInt(moved(Number(v.getBigUint64(q.body + 8 + 8 * i)))));
        else if (q.type === 'tfhd' && b[q.body + 3] & 1) v.setBigUint64(q.body + 8, BigInt(moved(Number(v.getBigUint64(q.body + 8)))));
      }
    })(moov.body, moov.end);
    for (const q of top) {
      if (q.type === 'moof') for (const t of boxes(b, q.body, q.end).filter(t => t.type === 'traf')) for (const h of boxes(b, t.body, t.end))
        if (h.type === 'tfhd' && b[h.body + 3] & 1) v.setBigUint64(h.body + 8, BigInt(moved(Number(v.getBigUint64(h.body + 8)))));
      if (q.type === 'mfra') rename(q); // optional seek index with offsets of its own
    }
    v.setUint32(moov.at, moov.end - moov.at + shift);
    return join([b.subarray(0, moov.end), extra, b.subarray(moov.end)]);
  }

  // --------------------------------------------------------------- WebM
  const element = (id, ...body) => { const b = join(body); return join([Uint8Array.from(id), Uint8Array.of(0x10 | b.length >>> 24, b.length >>> 16 & 255, b.length >>> 8 & 255, b.length & 255), b]); };
  function tagWebm(b, title, comment) {
    const size = i => { let n = 1; while (n < 9 && !(b[i] & 0x80 >> n - 1)) n++; let v = b[i] & 0xff >> n, all = v === 0xff >> n; for (let k = 1; k < n; k++) { v = v * 256 + b[i + k]; all = all && b[i + k] === 255; } return { n, v, unknown: all }; };
    const idLength = i => { let n = 1; while (n < 5 && !(b[i] & 0x80 >> n - 1)) n++; return n; };
    const head = idLength(0), h = size(head), segment = head + h.n + h.v; // skip the EBML header
    const s = size(segment + 4); if (latin(b, segment, 4) !== '\x18\x53\x80\x67' || !s.unknown) throw new Error('unexpected WebM layout');
    let at = segment + 4 + s.n; // walk to the first cluster
    while (at < b.length && latin(b, at, 4) !== '\x1f\x43\xb6\x75') { const n = idLength(at), q = size(at + n); if (q.unknown) throw new Error('unexpected WebM layout'); at += n + q.n + q.v; }
    const tag = (name, value) => element([0x67, 0xc8], element([0x45, 0xa3], utf8(name)), element([0x44, 0x87], utf8(value)));
    const tags = element([0x12, 0x54, 0xc3, 0x67], element([0x73, 0x73], element([0x63, 0xc0]), tag('TITLE', title), tag('COMMENT', comment)));
    return join([b.subarray(0, at), tags, b.subarray(at)]);
  }

  /** The same video with a title and a comment; unchanged if its layout is not understood. */
  function tagVideo(bytes, title, comment) {
    try { return { bytes: (latin(bytes, 4, 4) === 'ftyp' ? tagMp4 : tagWebm)(bytes, title, comment), tagged: true }; } catch (e) { return { bytes, tagged: false }; }
  }

  // ---------------------------------------------------------- names, text
  const SHORT = { cant: 'cant', radius: 'R', speed: 'V', mu: 'mu', axleLoad: 'P', transition: 'Lt', curve: 'Lc', tangent: 'L0', offset: 'y0', yaw: 'psi0', gauge: 'gauge', damping: 'cn', exaggerate: 'yawx' };
  const UNIT = { 'm/s': 'mps', 'kg m²': 'kgm2', 'kN s/m': 'kNspm', 'MN/m': 'MNpm', 'kN/m': 'kNpm', 'kN m/rad': 'kNmprad', 's/m': 'spm', cells: '', '×': '' };
  const LIMIT = 180; // characters, leaving room for the folder within Windows' 260
  /**
   * File name without extension: the main settings, then every other one that differs from its
   * default, e.g. wheelset_left_smooth_R=100m_V=12.0mps_mu=0.430_P=160kN_... `fields`: [{key, value (text), unit, always}].
   */
  function fileName(lead, fields, tail) {
    const part = f => (SHORT[f.key] || f.key) + '=' + f.value + (f.unit in UNIT ? UNIT[f.unit] : f.unit);
    const list = [...fields.filter(f => f.always), ...fields.filter(f => !f.always && f.changed)].map(part), end = tail.join('_');
    let used = lead.join('_'), n = 0;
    while (n < list.length && (used + '_' + list[n] + '_plus99_' + end).length <= LIMIT) used += '_' + list[n++];
    return used + (n < list.length ? `_plus${list.length - n}` : '') + '_' + end;
  }
  const CODE = 'Setup code: ';
  /** The setup code stored in a video saved here, or null. */
  function codeIn(bytes) {
    const key = utf8(CODE);
    for (let i = bytes.indexOf(key[0]); i >= 0; i = bytes.indexOf(key[0], i + 1)) if (key.every((c, k) => bytes[i + k] === c)) return /^[a-z0-9-]*/.exec(latin(bytes, i + key.length, Math.min(600, bytes.length - i - key.length)))[0];
    return null;
  }

  const api = { tagVideo, fileName, codeIn, CODE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.RailMetadata = api;
})(typeof self !== 'undefined' ? self : this);
