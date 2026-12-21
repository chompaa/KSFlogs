/* KSFZ: lossless packing for SurfTimer .rec replays (v2 and v3), ~4.5x smaller than the raw file.
 *
 * The frames are rewritten so a general-purpose compressor finds them easy, then compressed:
 *   · integer cells (buttons, flags, cmd/tick counters, mouse) → difference from the previous tick
 *   · position x/y/z → XOR with the prediction "previous position + previous velocity × 0.015" (float32)
 *   · every other float cell → XOR with the previous tick's bits
 *   · the 32-bit results are stored column by column, one byte plane at a time
 * The header, cvar block and bookmarks are kept byte for byte. Decoding gives back the exact original file.
 *
 * Container (little-endian):
 *   0  "KSFZ"            magic
 *   4  u8  version (1)
 *   5  u8  codec: 1 = LZMA ("alone" stream: 5 props bytes, 8 size bytes, data), 2 = zlib/deflate
 *   6  u16 reserved (0)
 *   8  u32 original file length
 *   12 u32 length of the untouched head (header, cvars, bookmarks)
 *   16 ...  compressed [head | transformed frames]
 *
 * Browser: KSFZ.isPacked(u8), await KSFZ.unpack(u8) (needs lzma.js for codec 1), await KSFZ.packDeflate(u8).
 * Node: require('./ksfz.js') — transform/untransform are pure; compression is done by the caller. */
(function (root) {
  'use strict';
  const MAGIC = 0x5A46534B;   // "KSFZ"
  const INT_CELLS = new Set([0, 10, 11, 12, 15, 16]);   // buttons, flags, cmdnum, tickcount, mouseDX, mouseDY
  const DT = 0.015;

  // where the frames start, and their shape; null when the bytes don't look like a v2/v3 replay
  function layout(u8) {
    if (u8.length < 24) return null;
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), ver = dv.getInt32(0, true), ticks = dv.getInt32(8, true);
    if (ver !== 2 && ver !== 3) return null;
    const cells = ver >= 3 ? dv.getInt32(16, true) : 10;
    if (!(ticks > 0) || !(cells >= 10 && cells <= 64)) return null;
    const start = u8.length - ticks * cells * 4;
    if (start < 16) return null;
    return { ver, ticks, cells, start };
  }

  // frames → transformed byte planes (same length). Returns null if the file isn't a v2/v3 replay.
  function transform(u8) {
    const L = layout(u8); if (!L) return null;
    const { ticks, cells, start } = L, dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const out = new Uint8Array(ticks * cells * 4), F32 = new Float32Array(1), U32 = new Uint32Array(F32.buffer);
    const u = (t, c) => dv.getUint32(start + (t * cells + c) * 4, true), f = (t, c) => dv.getFloat32(start + (t * cells + c) * 4, true);
    for (let c = 0; c < cells; c++) {
      const isInt = INT_CELLS.has(c), isPos = c >= 1 && c <= 3;
      for (let t = 0; t < ticks; t++) {
        let x;
        if (t === 0) x = u(t, c);
        else if (isInt) x = (u(t, c) - u(t - 1, c)) >>> 0;
        else if (isPos) { F32[0] = f(t - 1, c) + f(t - 1, c + 6) * DT; x = (u(t, c) ^ U32[0]) >>> 0; }
        else x = (u(t, c) ^ u(t - 1, c)) >>> 0;
        const o = c * 4 * ticks + t;
        out[o] = x & 255; out[o + ticks] = (x >>> 8) & 255; out[o + 2 * ticks] = (x >>> 16) & 255; out[o + 3 * ticks] = x >>> 24;
      }
    }
    const r = new Uint8Array(start + out.length); r.set(u8.subarray(0, start), 0); r.set(out, start);
    return { bytes: r, head: start };
  }

  // transformed [head | planes] → the original file
  function untransform(t8, head) {
    const L = layout(t8);   // same length as the original, and the head is untouched
    if (!L || L.start !== head) throw new Error('KSFZ: not a v2/v3 replay');
    const { ticks, cells } = L, out = new Uint8Array(head + ticks * cells * 4);
    out.set(t8.subarray(0, head), 0);
    const dv = new DataView(out.buffer), F32 = new Float32Array(1), U32 = new Uint32Array(F32.buffer), P = t8.subarray(head);
    const cell = (t, c) => head + (t * cells + c) * 4;
    // tick by tick: a position needs the previous tick's velocity, which comes later in the column order
    for (let t = 0; t < ticks; t++) for (let c = 0; c < cells; c++) {
      const o = c * 4 * ticks + t, x = (P[o] | (P[o + ticks] << 8) | (P[o + 2 * ticks] << 16) | (P[o + 3 * ticks] << 24)) >>> 0;
      let v;
      if (t === 0) v = x;
      else if (INT_CELLS.has(c)) v = (dv.getUint32(cell(t - 1, c), true) + x) >>> 0;
      else if (c >= 1 && c <= 3) { F32[0] = dv.getFloat32(cell(t - 1, c), true) + dv.getFloat32(cell(t - 1, c + 6), true) * DT; v = (U32[0] ^ x) >>> 0; }
      else v = (dv.getUint32(cell(t - 1, c), true) ^ x) >>> 0;
      dv.setUint32(cell(t, c), v, true);
    }
    return out;
  }

  function isPacked(u8) { return u8 && u8.length >= 16 && (u8[0] | u8[1] << 8 | u8[2] << 16 | u8[3] << 24) >>> 0 === MAGIC; }
  function header(codec, origLen, head) {
    const h = new Uint8Array(16), dv = new DataView(h.buffer);
    dv.setUint32(0, MAGIC, true); h[4] = 1; h[5] = codec; dv.setUint32(8, origLen, true); dv.setUint32(12, head, true);
    return h;
  }
  function wrap(codec, origLen, head, payload) { const h = header(codec, origLen, head), r = new Uint8Array(16 + payload.length); r.set(h); r.set(payload, 16); return r; }

  async function streamThrough(u8, stream) {
    const s = new Blob([u8]).stream().pipeThrough(stream);
    return new Uint8Array(await new Response(s).arrayBuffer());
  }
  // packed → original bytes (a plain .rec is returned as is)
  async function unpack(u8) {
    if (!isPacked(u8)) return u8;
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), codec = u8[5], orig = dv.getUint32(8, true), head = dv.getUint32(12, true), body = u8.subarray(16);
    let t8;
    if (codec === 1) {
      if (!root.KSFLZMA && typeof require === 'function') require('./lzma.js');   // sets globalThis.KSFLZMA
      const LZ = root.KSFLZMA;
      if (!LZ) throw new Error('KSFZ: the LZMA decoder did not load');
      t8 = LZ.lzmaDecode(body, 13, body.subarray(0, 5), orig);
    } else if (codec === 2) {
      t8 = typeof DecompressionStream === 'function' ? await streamThrough(body, new DecompressionStream('deflate')) : require('zlib').inflateSync(body);
    } else throw new Error('KSFZ: unknown codec ' + codec);
    const r = untransform(t8, head);
    if (r.length !== orig) throw new Error('KSFZ: size mismatch');
    return r;
  }
  // pack with deflate (what a browser can do natively; ~4.2x)
  async function packDeflate(u8) {
    const t = transform(u8); if (!t) return null;
    const z = typeof CompressionStream === 'function' ? await streamThrough(t.bytes, new CompressionStream('deflate')) : require('zlib').deflateSync(t.bytes, { level: 9 });
    return wrap(2, u8.length, t.head, z);
  }

  const api = { MAGIC, layout, transform, untransform, isPacked, unpack, packDeflate, wrap };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.KSFZ = api;
})(typeof window !== 'undefined' ? window : globalThis);
