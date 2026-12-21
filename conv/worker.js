// Runs FFmpeg 7.1.x (libavformat) in WebAssembly: same result as
// `ffmpeg -itsscale 2 -i IN -c copy OUT.mp4`. The video data itself is never
// copied into memory: the output is assembled from slices of the original file.
var job = null;
var Module = {
  noInitialRun: true,
  print: function () {}, printErr: function () {},
  onWrite: function (pos, ptr, len) {
    if (job.trailer) job.writes.push([pos, HEAPU8.slice(ptr, ptr + len)]);
    else if (pos < 4096) job.writes.push([pos, HEAPU8.slice(ptr, ptr + Math.min(len, 4096 - pos))]);
  },
  onPkt: function (idx, src, size) { (job.pkts[idx] = job.pkts[idx] || []).push(src, size); },
  onTrailer: function () { job.trailer = true; },
  onProgress: function (p) {
    var now = Date.now();
    if (now - job.last > 150) { job.last = now; postMessage({ progress: Math.max(0, Math.min(1, p)) }); }
  },
  onRuntimeInitialized: function () { ready = true; if (pending) { var m = pending; pending = null; go(m); } }
};
var VER = (self.location.search.match(/v=(\w+)/) || [])[1] || '0';
Module.locateFile = function (p) { return p + '?v=' + VER; };
var ready = false, pending = null;
importScripts('remux.js?v=' + VER);

onmessage = function (e) { if (ready) go(e.data); else pending = e.data; };

function go(msg) {
  var file = msg.file;
  job = { writes: [], pkts: [], trailer: false, last: 0 };
  try {
    try { FS.unmount('/in'); } catch (x) {}
    try { FS.mkdir('/in'); } catch (x) {}
    FS.mount(Module.WORKERFS, { files: [file] }, '/in');
    var rc = Module.ccall('run', 'number', ['string', 'string'], ['/in/' + file.name, 'out.mp4']);
    FS.unmount('/in');
    if (rc !== 0) throw new Error('ffmpeg ' + rc);
    postMessage({ blob: assemble(file) });
  } catch (err) {
    postMessage({ error: String(err && err.message || err) });
  }
}

// Rebuild the output: header bytes + mdat payload (slices of the source) + moov.
function assemble(file) {
  var end = 0, i, w;
  for (i = 0; i < job.writes.length; i++) { w = job.writes[i]; end = Math.max(end, w[0] + w[1].length); }
  // header region (first 4096 bytes at most), latest write wins
  var head = new Uint8Array(Math.min(4096, end));
  for (i = 0; i < job.writes.length; i++) {
    w = job.writes[i];
    if (w[0] < head.length) head.set(w[1].subarray(0, Math.min(w[1].length, head.length - w[0])), w[0]);
  }
  var hv = new DataView(head.buffer), p = 0, mdatStart = -1, mdatHdr = 0, mdatSize = 0;
  while (p + 8 <= head.length) {
    var sz = hv.getUint32(p), t = String.fromCharCode(head[p + 4], head[p + 5], head[p + 6], head[p + 7]), hd = 8;
    if (sz === 1) { sz = hv.getUint32(p + 8) * 4294967296 + hv.getUint32(p + 12); hd = 16; }
    if (t === 'mdat') { mdatStart = p; mdatHdr = hd; mdatSize = sz; break; }
    if (sz < 8) break;
    p += sz;
  }
  if (mdatStart < 0) throw new Error('no mdat');
  var payStart = mdatStart + mdatHdr, payEnd = mdatStart + mdatSize;
  // tail (moov) = everything written at or after payEnd
  var tail = new Uint8Array(end - payEnd);
  for (i = 0; i < job.writes.length; i++) {
    w = job.writes[i];
    var a = w[0], b = w[0] + w[1].length;
    if (b <= payEnd) continue;
    var from = Math.max(a, payEnd);
    tail.set(w[1].subarray(from - a), from - payEnd);
  }
  // bytes the muxer wrote itself inside mdat (kept only from the trailer on)
  function written(a, b) {
    var r = new Uint8Array(b - a), got = new Uint8Array(b - a);
    for (var q = 0; q < job.writes.length; q++) {
      var ww = job.writes[q], s0 = ww[0], s1 = ww[0] + ww[1].length;
      var x = Math.max(a, s0), y = Math.min(b, s1);
      if (x < y) { r.set(ww[1].subarray(x - s0, y - s0), x - a); got.fill(1, x - a, y - a); }
    }
    for (var z = 0; z < got.length; z++) if (!got[z]) throw new Error('gap');
    return r;
  }
  // sample offsets per output track from moov
  var tracks = parseMoov(tail, payEnd);
  var list = [];
  for (var k = 0; k < tracks.length; k++) {
    var src = job.pkts[k], tr = tracks[k];
    if (!src) continue; // track made by the muxer itself (e.g. timecode): its bytes are in the writes
    if (tr.length * 2 !== src.length) throw new Error('count ' + k);
    for (i = 0; i < tr.length; i++) {
      if (tr[i][1] !== src[2 * i + 1]) throw new Error('size ' + k + ':' + i);
      list.push([tr[i][0], src[2 * i], tr[i][1]]);
    }
  }
  list.sort(function (x, y) { return x[0] - y[0]; });
  var parts = [head.subarray(0, payStart)], pos = payStart, runS = -1, runE = -1;
  for (i = 0; i < list.length; i++) {
    var o = list[i];
    if (o[0] < pos) throw new Error('overlap');
    if (o[0] > pos) { if (runS >= 0) parts.push(file.slice(runS, runE)); runS = runE = -1; parts.push(written(pos, o[0])); pos = o[0]; }
    if (o[1] === runE) runE += o[2];
    else { if (runS >= 0) parts.push(file.slice(runS, runE)); runS = o[1]; runE = o[1] + o[2]; }
    pos += o[2];
  }
  if (runS >= 0) parts.push(file.slice(runS, runE));
  if (pos < payEnd) { parts.push(written(pos, payEnd)); pos = payEnd; }
  if (pos !== payEnd) throw new Error('length');
  parts.push(tail);
  return new Blob(parts, { type: 'video/mp4' });
}

function parseMoov(u, base) {
  var d = new DataView(u.buffer, u.byteOffset, u.byteLength);
  function boxes(s, e) {
    var r = [], p = s;
    while (p + 8 <= e) {
      var sz = d.getUint32(p), hd = 8;
      if (sz === 1) { sz = d.getUint32(p + 8) * 4294967296 + d.getUint32(p + 12); hd = 16; }
      if (sz === 0) sz = e - p;
      r.push({ t: String.fromCharCode(u[p + 4], u[p + 5], u[p + 6], u[p + 7]), s: p + hd, e: p + sz });
      p += sz;
    }
    return r;
  }
  function one(list, t) { for (var i = 0; i < list.length; i++) if (list[i].t === t) return list[i]; return null; }
  var moov = one(boxes(0, u.length), 'moov');
  if (!moov) throw new Error('no moov');
  var out = [];
  boxes(moov.s, moov.e).forEach(function (trak) {
    if (trak.t !== 'trak') return;
    var stbl = one(boxes(one(boxes(one(boxes(trak.s, trak.e), 'mdia').s, one(boxes(trak.s, trak.e), 'mdia').e), 'minf').s,
      one(boxes(one(boxes(trak.s, trak.e), 'mdia').s, one(boxes(trak.s, trak.e), 'mdia').e), 'minf').e), 'stbl');
    var kids = boxes(stbl.s, stbl.e);
    var stsz = one(kids, 'stsz'), stsc = one(kids, 'stsc'), stco = one(kids, 'stco'), co64 = one(kids, 'co64');
    var fixed = d.getUint32(stsz.s + 4), n = d.getUint32(stsz.s + 8), sizes = [], i;
    for (i = 0; i < n; i++) sizes.push(fixed || d.getUint32(stsz.s + 12 + 4 * i));
    var offs = [], c = stco || co64, nc = d.getUint32(c.s + 4);
    for (i = 0; i < nc; i++) offs.push(stco ? d.getUint32(c.s + 8 + 4 * i) : d.getUint32(c.s + 8 + 8 * i) * 4294967296 + d.getUint32(c.s + 12 + 8 * i));
    var ne = d.getUint32(stsc.s + 4), ent = [];
    for (i = 0; i < ne; i++) ent.push([d.getUint32(stsc.s + 8 + 12 * i), d.getUint32(stsc.s + 12 + 12 * i)]);
    var res = [], si = 0, ei = 0, per = 0;
    for (var ch = 1; ch <= nc; ch++) {
      while (ei < ent.length && ent[ei][0] <= ch) per = ent[ei++][1];
      var o = offs[ch - 1];
      for (var j = 0; j < per && si < n; j++, si++) { res.push([o, sizes[si]]); o += sizes[si]; }
    }
    if (res.length !== n) throw new Error('stsc');
    out.push(res);
  });
  return out;
}
