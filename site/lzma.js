/* LZMA (LZMA1 "alone" stream) decoder, after Igor Pavlov's public-domain LzmaSpec. Used for Source BSPs whose lumps
 * were compressed by bspzip (lump header "LZMA") and for LZMA entries (zip method 14) inside a map's pakfile. */
(function (root) {
  'use strict';
  function lzmaDecode(src, pos, props, outSize) {
    let d = props[0]; if (d >= 225) throw new Error('Bad LZMA properties');
    const lc = d % 9; d = (d / 9) | 0; const lp = d % 5, pb = (d / 5) | 0;
    const out = new Uint8Array(outSize);
    let range = 0xFFFFFFFF, code = 0;
    pos++; for (let k = 0; k < 4; k++) code = ((code << 8) | src[pos++]) >>> 0;
    const P = n => new Uint16Array(n).fill(1024);
    const bit = (pr, i) => {
      const bound = (range >>> 11) * pr[i] >>> 0; let b;
      if (code < bound) { range = bound; pr[i] += (2048 - pr[i]) >>> 5; b = 0; } else { range = (range - bound) >>> 0; code = (code - bound) >>> 0; pr[i] -= pr[i] >>> 5; b = 1; }
      if (range < 16777216) { range = (range << 8) >>> 0; code = ((code << 8) | src[pos++]) >>> 0; }
      return b;
    };
    const direct = n => { let r = 0; for (; n > 0; n--) { range >>>= 1; let b = 0; if (code >= range) { code = (code - range) >>> 0; b = 1; } r = ((r << 1) | b) >>> 0; if (range < 16777216) { range = (range << 8) >>> 0; code = ((code << 8) | src[pos++]) >>> 0; } } return r; };
    const tree = (pr, base, n) => { let m = 1; for (let k = 0; k < n; k++) m = (m << 1) + bit(pr, base + m); return m - (1 << n); };
    const rtree = (pr, base, n) => { let m = 1, s = 0; for (let k = 0; k < n; k++) { const b = bit(pr, base + m); m = (m << 1) + b; s |= b << k; } return s; };
    const lenDec = () => ({ c: P(2), low: P(16 << 3), mid: P(16 << 3), high: P(256) });
    const lenGet = (L, ps) => !bit(L.c, 0) ? tree(L.low, ps << 3, 3) : !bit(L.c, 1) ? 8 + tree(L.mid, ps << 3, 3) : 16 + tree(L.high, 0, 8);
    const lit = P(0x300 << (lc + lp)), isMatch = P(12 << 4), isRep = P(12), isRepG0 = P(12), isRepG1 = P(12), isRepG2 = P(12), isRep0Long = P(12 << 4);
    const posSlot = P(4 << 6), posDec = P(115), align = P(16), lenD = lenDec(), repLenD = lenDec();
    let state = 0, rep0 = 0, rep1 = 0, rep2 = 0, rep3 = 0, o = 0;
    const pbMask = (1 << pb) - 1, lpMask = (1 << lp) - 1;
    while (o < outSize) {
      const ps = o & pbMask;
      if (!bit(isMatch, (state << 4) + ps)) {
        const prev = o > 0 ? out[o - 1] : 0, base = 0x300 * (((o & lpMask) << lc) + (prev >> (8 - lc)));
        let sym = 1;
        if (state >= 7) {
          let mb = out[o - rep0 - 1];
          do { const mbit = (mb >> 7) & 1; mb <<= 1; const b = bit(lit, base + ((1 + mbit) << 8) + sym); sym = (sym << 1) | b; if (mbit !== b) break; } while (sym < 0x100);
        }
        while (sym < 0x100) sym = (sym << 1) | bit(lit, base + sym);
        out[o++] = sym & 0xFF;
        state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
        continue;
      }
      let len;
      if (bit(isRep, state)) {
        if (o === 0) throw new Error('Corrupt LZMA data');
        if (!bit(isRepG0, state)) {
          if (!bit(isRep0Long, (state << 4) + ps)) { state = state < 7 ? 9 : 11; out[o] = out[o - rep0 - 1]; o++; continue; }
        } else {
          let dist;
          if (!bit(isRepG1, state)) dist = rep1; else { if (!bit(isRepG2, state)) dist = rep2; else { dist = rep3; rep3 = rep2; } rep2 = rep1; }
          rep1 = rep0; rep0 = dist;
        }
        len = lenGet(repLenD, ps); state = state < 7 ? 8 : 11;
      } else {
        rep3 = rep2; rep2 = rep1; rep1 = rep0;
        len = lenGet(lenD, ps); state = state < 7 ? 7 : 10;
        const slot = tree(posSlot, Math.min(len, 3) << 6, 6);
        if (slot < 4) rep0 = slot;
        else {
          const nd = (slot >> 1) - 1; let dist = ((2 | (slot & 1)) << nd) >>> 0;
          if (slot < 14) dist += rtree(posDec, dist - slot, nd);
          else { dist = (dist + (direct(nd - 4) << 4)) >>> 0; dist += rtree(align, 0, 4); }
          rep0 = dist >>> 0;
          if (rep0 === 0xFFFFFFFF) break;   // end marker
        }
        if (rep0 >= o) throw new Error('Corrupt LZMA data');
      }
      len += 2;
      for (let k = 0; k < len && o < outSize; k++, o++) out[o] = out[o - rep0 - 1];
    }
    return out;
  }
  root.KSFLZMA = { lzmaDecode };
})(typeof window !== 'undefined' ? window : globalThis);
