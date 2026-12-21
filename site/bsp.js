/* Source-engine BSP (v19–21) → a compact map model for the replay viewer.
 *
 * The model holds every visible brush face (world + brush entities) and displacement, grouped by material, with
 * texture coordinates, plus the textures the map ships inside its own pakfile (stock CS:S textures live in the game's
 * VPKs, not in the map, so those surfaces fall back to the material's average colour that the compiler stores per
 * texture). Sky, nodraw, trigger/tool, hint and skip surfaces are left out.
 *
 * Package ("KSFM" v1, gzipped): magic, version, header length, JSON header, then Float32 positions, Float32 UVs,
 * Int8 normals, Uint32 indices and the texture images (WebP), each 4-byte aligned.
 */
(function (root) {
  'use strict';
  const SURF_SKY2D = 0x2, SURF_SKY = 0x4, SURF_TRIGGER = 0x40, SURF_NODRAW = 0x80, SURF_HINT = 0x100, SURF_SKIP = 0x200;
  const TEX_MAX = 256, TEX_BUDGET = 4e6;
  const MODEL_VER = 3;   // 2: models (props) included; 3: solid props (ramps) before decoration, bigger budget

  // ---------------------------------------------------------------- zip (map downloads and the BSP pakfile)
  function zipEntries(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let e = -1; for (let i = u8.length - 22; i >= Math.max(0, u8.length - 70000); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error('Not a zip file');
    const n = dv.getUint16(e + 10, true); let o = dv.getUint32(e + 16, true); const out = [];
    for (let k = 0; k < n && o + 46 <= u8.length; k++) {
      if (dv.getUint32(o, true) !== 0x02014b50) break;
      const method = dv.getUint16(o + 10, true), csize = dv.getUint32(o + 20, true), usize = dv.getUint32(o + 24, true);
      const nl = dv.getUint16(o + 28, true), xl = dv.getUint16(o + 30, true), cl = dv.getUint16(o + 32, true), lho = dv.getUint32(o + 42, true);
      const name = new TextDecoder().decode(u8.subarray(o + 46, o + 46 + nl));
      out.push({ name, method, csize, usize, lho }); o += 46 + nl + xl + cl;
    }
    const data = async en => {
      const l = en.lho, s = l + 30 + dv.getUint16(l + 26, true) + dv.getUint16(l + 28, true), raw = u8.subarray(s, s + en.csize);
      if (en.method === 0) return raw;
      if (en.method === 8) return new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
      if (en.method === 14) { const ps = raw[2] | raw[3] << 8; return root.KSFLZMA.lzmaDecode(raw, 4 + ps, raw.subarray(4, 4 + ps), en.usize); } // zip LZMA: version, props size, props, stream
      throw new Error('Unsupported zip compression (method ' + en.method + ')');
    };
    return { list: out, data };
  }

  // ---------------------------------------------------------------- VTF → RGBA (top mip no larger than TEX_MAX)
  function dxtColor(c) { return [((c >> 11) & 31) * 255 / 31, ((c >> 5) & 63) * 255 / 63, (c & 31) * 255 / 31]; }
  function decodeDXT(src, w, h, fmt) {
    const out = new Uint8ClampedArray(w * h * 4), bw = Math.max(1, (w + 3) >> 2), bh = Math.max(1, (h + 3) >> 2), bs = fmt === 13 || fmt === 20 ? 8 : 16;
    const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
    for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
      const o = (by * bw + bx) * bs, co = bs === 16 ? o + 8 : o;
      if (co + 8 > src.length) continue;
      const c0 = dv.getUint16(co, true), c1 = dv.getUint16(co + 2, true), bits = dv.getUint32(co + 4, true);
      const a = dxtColor(c0), b = dxtColor(c1), pal = [a, b];
      const four = bs === 16 || c0 > c1;
      pal.push(four ? a.map((v, k) => (2 * v + b[k]) / 3) : a.map((v, k) => (v + b[k]) / 2));
      pal.push(four ? a.map((v, k) => (v + 2 * b[k]) / 3) : [0, 0, 0]);
      let alpha = null;
      if (fmt === 15) { // DXT5 interpolated alpha
        const a0 = src[o], a1 = src[o + 1], ap = [a0, a1];
        if (a0 > a1) for (let k = 1; k < 7; k++) ap.push(((7 - k) * a0 + k * a1) / 7); else { for (let k = 1; k < 5; k++) ap.push(((5 - k) * a0 + k * a1) / 5); ap.push(0, 255); }
        let lo = src[o + 2] | src[o + 3] << 8 | src[o + 4] << 16, hi = src[o + 5] | src[o + 6] << 8 | src[o + 7] << 16;
        alpha = []; for (let k = 0; k < 8; k++) alpha.push(ap[(lo >> (3 * k)) & 7]); for (let k = 0; k < 8; k++) alpha.push(ap[(hi >> (3 * k)) & 7]);
      } else if (fmt === 14) { alpha = []; for (let k = 0; k < 8; k++) { const v = src[o + k]; alpha.push((v & 15) * 17, (v >> 4) * 17); } }
      for (let py = 0; py < 4; py++) for (let px = 0; px < 4; px++) {
        const x = bx * 4 + px, y = by * 4 + py; if (x >= w || y >= h) continue;
        const k = py * 4 + px, ci = (bits >>> (2 * k)) & 3, c = pal[ci], p = (y * w + x) * 4;
        out[p] = c[0]; out[p + 1] = c[1]; out[p + 2] = c[2];
        out[p + 3] = alpha ? alpha[k] : (!four && ci === 3 && fmt === 20 ? 0 : 255);
      }
    }
    return out;
  }
  const FMT = { 0: [4, 'rgba'], 1: [4, 'abgr'], 2: [3, 'rgb'], 3: [3, 'bgr'], 12: [4, 'bgra'], 16: [4, 'bgrx'], 11: [4, 'argb'] };
  function vtfSize(fmt, w, h) { if (fmt === 13 || fmt === 20) return Math.max(1, (w + 3) >> 2) * Math.max(1, (h + 3) >> 2) * 8; if (fmt === 14 || fmt === 15) return Math.max(1, (w + 3) >> 2) * Math.max(1, (h + 3) >> 2) * 16; return FMT[fmt] ? w * h * FMT[fmt][0] : NaN; }
  function readVTF(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (dv.getUint32(0, true) !== 0x00465456) return null;
    const minor = dv.getUint32(8, true), hdr = dv.getUint32(12, true), W = dv.getUint16(16, true), H = dv.getUint16(18, true), flags = dv.getUint32(20, true);
    const frames = Math.max(1, dv.getUint16(24, true)), fmt = dv.getInt32(52, true), mips = u8[56], lfmt = dv.getInt32(57, true), lw = u8[61], lh = u8[62];
    const depth = minor >= 2 ? Math.max(1, dv.getUint16(63, true)) : 1;
    if (flags & 0x4000) return null; // cubemaps
    if (!(fmt in FMT) && ![13, 14, 15, 20].includes(fmt)) return null;
    let ofs;
    if (minor >= 3) {
      const nr = dv.getUint32(68, true);
      for (let k = 0; k < nr; k++) { const e = 80 + k * 8; if (u8[e] === 0x30 && u8[e + 1] === 0 && u8[e + 2] === 0) ofs = dv.getUint32(e + 4, true); }
      if (ofs == null) return null;
    } else ofs = hdr + (lfmt >= 0 && lw ? vtfSize(lfmt, lw, lh) : 0);
    let m = 0; while (m < mips - 1 && Math.max(W >> m, H >> m) > TEX_MAX) m++;
    for (let k = mips - 1; k > m; k--) ofs += vtfSize(fmt, Math.max(1, W >> k), Math.max(1, H >> k)) * frames * depth;
    const w = Math.max(1, W >> m), h = Math.max(1, H >> m), sz = vtfSize(fmt, w, h);
    if (!(ofs + sz <= u8.length)) return null;
    const src = u8.subarray(ofs, ofs + sz);
    if ([13, 14, 15, 20].includes(fmt)) return { w, h, rgba: decodeDXT(src, w, h, fmt) };
    const [bpp, ord] = FMT[fmt], out = new Uint8ClampedArray(w * h * 4);
    for (let p = 0; p < w * h; p++) {
      const s = p * bpp, d = p * 4, c = src.subarray(s, s + bpp);
      let r, g, b, a = 255;
      if (ord === 'rgba') [r, g, b, a] = c; else if (ord === 'abgr') [a, b, g, r] = c; else if (ord === 'rgb') [r, g, b] = c; else if (ord === 'bgr') [b, g, r] = c;
      else if (ord === 'bgra') [b, g, r, a] = c; else if (ord === 'bgrx') [b, g, r] = c; else if (ord === 'argb') [a, r, g, b] = c;
      out[d] = r; out[d + 1] = g; out[d + 2] = b; out[d + 3] = a;
    }
    return { w, h, rgba: out };
  }
  async function toWebP(t) {
    const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(t.w, t.h) : Object.assign(document.createElement('canvas'), { width: t.w, height: t.h });
    cv.getContext('2d').putImageData(new ImageData(t.rgba, t.w, t.h), 0, 0);
    const blob = cv.convertToBlob ? await cv.convertToBlob({ type: 'image/webp', quality: 0.8 }) : await new Promise(r => cv.toBlob(r, 'image/webp', 0.8));
    return { type: blob.type, u8: new Uint8Array(await blob.arrayBuffer()) };
  }

  // ---------------------------------------------------------------- VMT: which texture a material draws
  function vmtKeys(txt) {
    const out = {}, re = /"?(\$?[\w%]+)"?\s+"([^"]*)"/g; let m;
    const shader = (/^\s*"?(\w+)"?\s*\{/m.exec(txt.replace(/\/\/[^\n]*/g, '')) || [])[1] || '';
    while ((m = re.exec(txt))) { const k = m[1].toLowerCase(); if (!(k in out)) out[k] = m[2]; }
    return { shader: shader.toLowerCase(), k: out };
  }

  // ---------------------------------------------------------------- studio models (.mdl + .vvd + .vtx), LOD 0, rigid
  function cstr(u8, o) { let s = ''; for (let k = 0; k < 256 && o + k < u8.length; k++) { const c = u8[o + k]; if (!c) break; s += String.fromCharCode(c); } return s; }
  function readStudio(mdl, vvd, vtx) {
    const md = new DataView(mdl.buffer, mdl.byteOffset, mdl.byteLength), vd = new DataView(vvd.buffer, vvd.byteOffset, vvd.byteLength), xd = new DataView(vtx.buffer, vtx.byteOffset, vtx.byteLength);
    if (md.getUint32(0, true) !== 0x54534449 || vd.getUint32(0, true) !== 0x56534449) return null;   // IDST, IDSV
    const I = (d, o) => d.getInt32(o, true);
    // vertices of LOD 0 (fixups reorder them when the model has LODs)
    const nV0 = I(vd, 16), nFix = I(vd, 48), fixAt = I(vd, 52), vAt = I(vd, 56), order = [];
    if (nFix > 0) { for (let f = 0; f < nFix; f++) { const fo = fixAt + f * 12, src = I(vd, fo + 4), n = I(vd, fo + 8); if (I(vd, fo) >= 0) for (let k = 0; k < n; k++) order.push(src + k); } }
    else for (let k = 0; k < nV0; k++) order.push(k);
    const nV = order.length, pos = new Float32Array(nV * 3), nrm = new Float32Array(nV * 3), uv = new Float32Array(nV * 2);
    order.forEach((src, k) => { const o = vAt + src * 48; for (let c = 0; c < 3; c++) { pos[k * 3 + c] = vd.getFloat32(o + 16 + c * 4, true); nrm[k * 3 + c] = vd.getFloat32(o + 28 + c * 4, true); } uv[k * 2] = vd.getFloat32(o + 40, true); uv[k * 2 + 1] = vd.getFloat32(o + 44, true); });
    // materials: texture names, the folders to look in, and skin family 0
    const nTex = I(md, 204), texAt = I(md, 208), nCd = I(md, 212), cdAt = I(md, 216), nRef = I(md, 220), skinAt = I(md, 228);
    const texNames = []; for (let t = 0; t < nTex; t++) { const o = texAt + t * 64; texNames.push(cstr(mdl, o + I(md, o)).toLowerCase().replace(/\\/g, '/')); }
    const dirs = []; for (let c = 0; c < nCd; c++) dirs.push(cstr(mdl, I(md, cdAt + c * 4)).toLowerCase().replace(/\\/g, '/'));
    const skin = r => r < nRef ? md.getInt16(skinAt + r * 2, true) : r;
    const meshes = [];
    const nBP = I(md, 232), bpAt = I(md, 236), xBP = I(xd, 32);
    for (let b = 0; b < Math.min(nBP, I(xd, 28)); b++) {
      const mbp = bpAt + b * 16, xbp = xBP + b * 8, nM = I(md, mbp + 4);
      for (let m = 0; m < Math.min(nM, I(xd, xbp)); m++) {
        const mm = mbp + I(md, mbp + 12) + m * 148, xm = xbp + I(xd, xbp + 4) + m * 8;
        if (I(xd, xm) < 1) continue;
        const vStart = I(md, mm + 84) / 48, nMesh = I(md, mm + 72), meshAt = mm + I(md, mm + 76);
        const lod = xm + I(xd, xm + 4);
        for (let k = 0; k < Math.min(nMesh, I(xd, lod)); k++) {
          const me = meshAt + k * 116, xme = lod + I(xd, lod + 4) + k * 9, matRef = I(md, me), vOff = I(md, me + 12);
          const tri = [];
          for (let g = 0; g < I(xd, xme); g++) {
            const sg = xme + I(xd, xme + 4) + g * 25, vtA = sg + I(xd, sg + 4), ixA = sg + I(xd, sg + 12), nS = I(xd, sg + 16), stA = sg + I(xd, sg + 20);
            const vid = j => vStart + vOff + xd.getUint16(vtA + xd.getUint16(ixA + j * 2, true) * 9 + 4, true);
            for (let s = 0; s < nS; s++) {
              const st = stA + s * 27, ni = I(xd, st), io = I(xd, st + 4), fl = vtx[st + 18];
              if (fl & 2) for (let j = 0; j + 2 < ni; j++) { const a = vid(io + j), b2 = vid(io + j + 1), c = vid(io + j + 2); if (a !== b2 && b2 !== c && a !== c) tri.push(a, b2, c); }
              else for (let j = 0; j + 2 < ni; j += 3) tri.push(vid(io + j), vid(io + j + 1), vid(io + j + 2));
            }
          }
          const tn = texNames[skin(matRef)] || 'model';
          if (tri.length && tri.every(v => v < nV)) meshes.push({ tri, names: (dirs.length ? dirs : ['']).map(d => (d + tn).replace(/^\/+/, '')) });
        }
      }
    }
    return meshes.length ? { pos, nrm, uv, meshes } : null;
  }
  // Source QAngle (pitch, yaw, roll) → row-major rotation, model space → world
  function angleMatrix(a) {
    const r = Math.PI / 180, sp = Math.sin(a[0] * r), cp = Math.cos(a[0] * r), sy = Math.sin(a[1] * r), cy = Math.cos(a[1] * r), sr = Math.sin(a[2] * r), cr = Math.cos(a[2] * r);
    return [cp * cy, sr * sp * cy - cr * sy, cr * sp * cy + sr * sy,
      cp * sy, sr * sp * sy + cr * cy, cr * sp * sy - sr * cy,
      -sp, sr * cp, cr * cp];
  }

  // ---------------------------------------------------------------- compressed lumps (bspzip -repack): unpack into a plain BSP
  function unpackLumps(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), lumps = [];
    let any = false;
    for (let n = 0; n < 64; n++) { const o = 8 + n * 16, ofs = dv.getInt32(o, true), len = dv.getInt32(o + 4, true), fcc = dv.getInt32(o + 12, true); lumps.push({ ofs, len, fcc }); if (fcc && len > 17) any = true; }
    if (!any) return u8;
    if (!root.KSFLZMA) throw new Error('This BSP has compressed lumps and the LZMA decoder did not load');
    const parts = lumps.map(L => {
      if (!L.len || L.ofs < 0 || L.ofs + L.len > u8.length) return new Uint8Array(0);
      const raw = u8.subarray(L.ofs, L.ofs + L.len);
      if (!L.fcc || dv.getUint32(L.ofs, true) !== 0x414D5A4C) return raw;   // "LZMA"
      const size = dv.getUint32(L.ofs + 4, true);
      return root.KSFLZMA.lzmaDecode(u8, L.ofs + 17, u8.subarray(L.ofs + 12, L.ofs + 17), size);
    });
    let total = 1036; for (const p of parts) total += (p.length + 3) & ~3;
    const out = new Uint8Array(total), od = new DataView(out.buffer); out.set(u8.subarray(0, 1036));
    let o = 1036;
    parts.forEach((p, n) => { out.set(p, o); od.setInt32(8 + n * 16, o, true); od.setInt32(8 + n * 16 + 4, p.length, true); od.setInt32(8 + n * 16 + 12, 0, true); o += (p.length + 3) & ~3; });
    return out;
  }

  // ---------------------------------------------------------------- BSP → model
  async function buildModel(buf, name, onStep) {
    const orig = new Uint8Array(buf.buffer || buf, buf.byteOffset || 0, buf.byteLength);
    buf = unpackLumps(orig);
    const dv = new DataView(buf.buffer || buf, buf.byteOffset || 0, buf.byteLength), u8 = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength);
    const ident = String.fromCharCode(u8[0], u8[1], u8[2], u8[3]);
    if (ident !== 'VBSP') throw new Error('Not a Source BSP file (missing VBSP header)');
    const version = dv.getInt32(4, true);
    const lump = n => { const o = 8 + n * 16; return { ofs: dv.getInt32(o, true), len: dv.getInt32(o + 4, true), fourCC: dv.getInt32(o + 12, true) }; };
    for (const n of [1, 2, 3, 6, 7, 12, 13, 14, 26, 33, 43, 44]) if (lump(n).fourCC) throw new Error('This BSP has compressed lumps');
    const L = { ents: lump(0), planes: lump(1), texdata: lump(2), verts: lump(3), texinfo: lump(6), faces: lump(7), edges: lump(12), surfedges: lump(13), models: lump(14), disp: lump(26), dverts: lump(33), pak: lump(40), strData: lump(43), strTable: lump(44) };
    const f32 = o => dv.getFloat32(o, true), i32 = o => dv.getInt32(o, true);
    const vert = i => { const o = L.verts.ofs + i * 12; return [f32(o), f32(o + 4), f32(o + 8)]; };
    const texName = td => {
      const sid = i32(L.texdata.ofs + td * 32 + 12), so = i32(L.strTable.ofs + sid * 4);
      let s = ''; for (let k = 0; k < 256; k++) { const c = u8[L.strData.ofs + so + k]; if (!c) break; s += String.fromCharCode(c); }
      return s;
    };
    // brush entities: model number → entity origin (func_ entities can sit away from where they were built)
    const entTxt = new TextDecoder().decode(u8.subarray(L.ents.ofs, L.ents.ofs + L.ents.len)), offs = new Map();
    for (const blk of entTxt.split('}')) {
      const mm = /"model"\s+"\*(\d+)"/.exec(blk); if (!mm) continue;
      const cls = (/"classname"\s+"([^"]+)"/.exec(blk) || [])[1] || '';
      if (/^trigger_|^func_(areaportal|clip|occluder|precipitation|ladder|buyzone|bomb_target|hostage_rescue|nav_)/i.test(cls)) { offs.set(+mm[1], null); continue; }
      const om = /"origin"\s+"([-\d.e]+)\s+([-\d.e]+)\s+([-\d.e]+)"/.exec(blk);
      offs.set(+mm[1], om ? [+om[1], +om[2], +om[3]] : [0, 0, 0]);
    }
    const P = [], UV = [], NR = [], groups = new Map();   // td → { idx: [] }
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    const addV = (p, uv, n) => {
      P.push(p[0], p[1], p[2]); UV.push(uv[0], uv[1]); NR.push(n[0], n[1], n[2]);
      if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0]; if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1]; if (p[2] < minZ) minZ = p[2]; if (p[2] > maxZ) maxZ = p[2];
      return P.length / 3 - 1;
    };
    const nModels = Math.floor(L.models.len / 48), skipTd = new Map();
    let faceCount = 0;
    for (let mi = 0; mi < nModels; mi++) {
      const mo = L.models.ofs + mi * 48, first = i32(mo + 40), num = i32(mo + 44);
      const off = mi === 0 ? [0, 0, 0] : offs.has(mi) ? offs.get(mi) : [0, 0, 0];
      if (!off) continue;
      for (let f = first; f < first + num; f++) {
        const o = L.faces.ofs + f * 56;
        const planenum = dv.getUint16(o, true), side = u8[o + 2], firstedge = i32(o + 4), numedges = dv.getInt16(o + 8, true), texinfo = dv.getInt16(o + 10, true), dispinfo = dv.getInt16(o + 12, true);
        if (numedges < 3 || texinfo < 0) continue;
        const ti = L.texinfo.ofs + texinfo * 72, flags = i32(ti + 64), td = i32(ti + 68);
        if (flags & (SURF_SKY | SURF_SKY2D | SURF_TRIGGER | SURF_NODRAW | SURF_HINT | SURF_SKIP) || td < 0) continue;
        let skip = skipTd.get(td); if (skip === undefined) { skip = /^tools\//i.test(texName(td)); skipTd.set(td, skip); }
        if (skip) continue;
        const tw = i32(L.texdata.ofs + td * 32 + 16) || 64, th = i32(L.texdata.ofs + td * 32 + 20) || 64;
        const sv = [f32(ti), f32(ti + 4), f32(ti + 8), f32(ti + 12)], tv = [f32(ti + 16), f32(ti + 20), f32(ti + 24), f32(ti + 28)];
        const uvOf = p => [(sv[0] * p[0] + sv[1] * p[1] + sv[2] * p[2] + sv[3]) / tw, (tv[0] * p[0] + tv[1] * p[1] + tv[2] * p[2] + tv[3]) / th];
        const po = L.planes.ofs + planenum * 20; let n = [f32(po), f32(po + 4), f32(po + 8)]; if (side) n = [-n[0], -n[1], -n[2]];
        const poly = [];
        for (let e = 0; e < numedges; e++) {
          const se = i32(L.surfedges.ofs + (firstedge + e) * 4), eo = L.edges.ofs + Math.abs(se) * 4;
          poly.push(vert(dv.getUint16(eo + (se >= 0 ? 0 : 2), true)));
        }
        let g = groups.get(td); if (!g) { g = { td, idx: [] }; groups.set(td, g); }
        faceCount++;
        if (dispinfo >= 0 && L.disp.len && poly.length === 4) {
          // displacement: a (2^power+1)² grid over the face's quad, each vertex pushed out along its own vector
          const di = L.disp.ofs + dispinfo * 176, start = [f32(di), f32(di + 4), f32(di + 8)], dvs = i32(di + 12), power = i32(di + 20), sn = (1 << power) + 1;
          let c0 = 0, best = Infinity; poly.forEach((p, k) => { const d = (p[0] - start[0]) ** 2 + (p[1] - start[1]) ** 2 + (p[2] - start[2]) ** 2; if (d < best) { best = d; c0 = k; } });
          const C = [0, 1, 2, 3].map(k => poly[(c0 + k) % 4]), ids = [], gp = [];
          for (let y = 0; y < sn; y++) {
            const ty = y / (sn - 1), le = [0, 1, 2].map(k => C[0][k] + (C[1][k] - C[0][k]) * ty), ri = [0, 1, 2].map(k => C[3][k] + (C[2][k] - C[3][k]) * ty);
            for (let x = 0; x < sn; x++) {
              const tx = x / (sn - 1), base = [0, 1, 2].map(k => le[k] + (ri[k] - le[k]) * tx), vo = L.dverts.ofs + (dvs + y * sn + x) * 20, dist = f32(vo + 12);
              gp.push([base[0] + f32(vo) * dist + off[0], base[1] + f32(vo + 4) * dist + off[1], base[2] + f32(vo + 8) * dist + off[2], base]);
            }
          }
          // smooth normals from the grid, flipped to face the same way as the base face
          const nn = gp.map(() => [0, 0, 0]), tri = [];
          for (let y = 0; y < sn - 1; y++) for (let x = 0; x < sn - 1; x++) {
            const a = y * sn + x, b = a + 1, c = a + sn, d = c + 1;
            for (const t of ((x + y) & 1) ? [[a, c, b], [b, c, d]] : [[a, c, d], [a, d, b]]) {
              const p0 = gp[t[0]], p1 = gp[t[1]], p2 = gp[t[2]], ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2], vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
              let cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx; if (cx * n[0] + cy * n[1] + cz * n[2] < 0) { cx = -cx; cy = -cy; cz = -cz; }
              for (const q of t) { nn[q][0] += cx; nn[q][1] += cy; nn[q][2] += cz; }
              tri.push(t);
            }
          }
          gp.forEach((p, k) => { const l = Math.hypot(...nn[k]) || 1; ids.push(addV(p, uvOf(p[3]), [nn[k][0] / l, nn[k][1] / l, nn[k][2] / l])); });
          for (const t of tri) g.idx.push(ids[t[0]], ids[t[1]], ids[t[2]]);
          continue;
        }
        const ids = poly.map(p => { const q = [p[0] + off[0], p[1] + off[1], p[2] + off[2]]; return addV(q, uvOf(p), n); });
        for (let t = 1; t < ids.length - 1; t++) g.idx.push(ids[0], ids[t], ids[t + 1]);
      }
    }
    if (!faceCount) throw new Error('No visible faces in this BSP');
    // the map's own files (custom textures and models)
    let pak = null; try { if (L.pak.len > 22) { const z = zipEntries(u8.subarray(L.pak.ofs, L.pak.ofs + L.pak.len)); pak = { z, by: new Map(z.list.map(e => [e.name.toLowerCase().replace(/\\/g, '/'), e])) }; } } catch (e) { pak = null; }
    const pakText = async p => { const e = pak && pak.by.get(p); return e ? new TextDecoder().decode(await pak.z.data(e)) : null; };
    const pakBytes = async p => { const e = pak && pak.by.get(p); return e ? await pak.z.data(e) : null; };
    // ---- models (prop_static and prop_dynamic/physics): many maps build ramps as models to avoid ramp bugs.
    // Only models shipped inside the map can be drawn; stock CS:S models live in the game's own files.
    onStep && onStep('models'); const propInfo = { inst: 0, drawn: 0, models: 0, missing: 0 };
    try {
      const inst = [];
      const gl = lump(35);
      if (gl.len > 4) {
        const gn = i32(gl.ofs);
        for (let k = 0; k < gn; k++) {
          const e = gl.ofs + 4 + k * 16, id = dv.getUint32(e, true), flags = dv.getUint16(e + 4, true), gofs = i32(e + 8), glen = i32(e + 12);
          if (id !== 0x73707270 || gofs <= 0 || gofs >= orig.length) continue;   // 'sprp'
          const od = new DataView(orig.buffer, orig.byteOffset, orig.byteLength);
          let sp = orig.subarray(gofs, gofs + Math.max(glen, 0));
          if ((flags & 1 || od.getUint32(gofs, true) === 0x414D5A4C) && od.getUint32(gofs, true) === 0x414D5A4C && root.KSFLZMA) sp = root.KSFLZMA.lzmaDecode(orig, gofs + 17, orig.subarray(gofs + 12, gofs + 17), od.getUint32(gofs + 4, true));
          const sd = new DataView(sp.buffer, sp.byteOffset, sp.byteLength); let o = 0;
          const nd = sd.getInt32(o, true); o += 4; const names = [];
          for (let j = 0; j < nd; j++) { let t = ''; for (let c = 0; c < 128; c++) { const ch = sp[o + j * 128 + c]; if (!ch) break; t += String.fromCharCode(ch); } names.push(t); }
          o += nd * 128; const nl = sd.getInt32(o, true); o += 4 + nl * 2;
          const np = sd.getInt32(o, true); o += 4; if (np <= 0) continue;
          const es = Math.floor((sp.length - o) / np); if (es < 56) continue;
          for (let j = 0; j < np; j++) { const b = o + j * es; inst.push({ model: names[sd.getUint16(b + 24, true)], o: [sd.getFloat32(b, true), sd.getFloat32(b + 4, true), sd.getFloat32(b + 8, true)], a: [sd.getFloat32(b + 12, true), sd.getFloat32(b + 16, true), sd.getFloat32(b + 20, true)] }); }
        }
      }
      for (const blk of entTxt.split('}')) {
        const cls = (/"classname"\s+"([^"]+)"/.exec(blk) || [])[1] || '', mdl = (/"model"\s+"([^"*][^"]*\.mdl)"/i.exec(blk) || [])[1];
        if (!mdl || !/^prop_(dynamic|physics)/i.test(cls)) continue;
        const om = /"origin"\s+"([-\d.e]+)\s+([-\d.e]+)\s+([-\d.e]+)"/.exec(blk), am = /"angles"\s+"([-\d.e]+)\s+([-\d.e]+)\s+([-\d.e]+)"/.exec(blk);
        inst.push({ model: mdl, o: om ? [+om[1], +om[2], +om[3]] : [0, 0, 0], a: am ? [+am[1], +am[2], +am[3]] : [0, 0, 0] });
      }
      const cache = new Map(); let propTris = 0; propInfo.inst = inst.length;
      // load every model first, then place the cheapest first: ramp models are low-poly, heavy decoration goes last
      for (const it of inst) {
        const key = (it.model || '').toLowerCase().replace(/\\/g, '/'); it.key = key; if (!key.endsWith('.mdl') || cache.has(key)) continue;
        let M = null;
        const base = key.slice(0, -4), mdl = await pakBytes(key), vvd = mdl && await pakBytes(base + '.vvd');
        let vtx = null; for (const ext of ['.dx90.vtx', '.vtx', '.dx80.vtx', '.sw.vtx']) if (!vtx && vvd) vtx = await pakBytes(base + ext);
        if (mdl && vvd && vtx) try { M = readStudio(mdl, vvd, vtx); if (M) { M.tris = 0; M.solid = !!(await pakBytes(base + '.phy')); for (const m of M.meshes) { m.mat = await findMat(m.names); M.tris += m.tri.length / 3; } } } catch (e) { M = null; }
        cache.set(key, M);
      }
      // solid models first (they have collision, so ramps built as models are among them), then cheapest first
      const cost = it => { const M = cache.get(it.key); return M ? (M.solid ? 0 : 1e7) + M.tris : 1e9; };
      inst.sort((p, q) => cost(p) - cost(q));
      for (const it of inst) {
        const M = cache.get(it.key);
        if (!M || (M.solid ? M.tris > 150000 || propTris + M.tris > 600000 : M.tris > 40000 || propTris + M.tris > 350000)) continue;
        const R = angleMatrix(it.a), ids = new Int32Array(M.pos.length / 3).fill(-1);
        for (const m of M.meshes) {
          const gk = 'm:' + m.mat; let g = groups.get(gk); if (!g) { g = { td: -1, name: m.mat, idx: [] }; groups.set(gk, g); }
          for (const v of m.tri) {
            if (ids[v] < 0) {
              const x = M.pos[v * 3], y = M.pos[v * 3 + 1], z = M.pos[v * 3 + 2], nx = M.nrm[v * 3], ny = M.nrm[v * 3 + 1], nz = M.nrm[v * 3 + 2];
              ids[v] = addV([R[0] * x + R[1] * y + R[2] * z + it.o[0], R[3] * x + R[4] * y + R[5] * z + it.o[1], R[6] * x + R[7] * y + R[8] * z + it.o[2]], [M.uv[v * 2], M.uv[v * 2 + 1]],
                [R[0] * nx + R[1] * ny + R[2] * nz, R[3] * nx + R[4] * ny + R[5] * nz, R[6] * nx + R[7] * ny + R[8] * nz]);
            }
            g.idx.push(ids[v]);
          }
          propTris += m.tri.length / 3;
        }
        faceCount++; propInfo.drawn++;
      }
      propInfo.models = [...cache.values()].filter(Boolean).length; propInfo.missing = [...cache.values()].filter(v => !v).length;
    } catch (e) { propInfo.err = e.message; /* models are a bonus: a map without readable ones still shows its brushes */ }
    async function findMat(names) {   // first "dir + texture" that the map ships, else the first candidate
      for (const n of names) if (pak && pak.by.has('materials/' + n + '.vmt')) return n;
      return names[0] || 'model';
    }
    onStep && onStep('textures');
    const textures = [], texByPath = new Map(); let texBytes = 0;
    const out = [];
    for (const g of groups.values()) {
      const nm = g.td >= 0 ? texName(g.td) : g.name, to = L.texdata.ofs + g.td * 32, refl = g.td >= 0 ? [f32(to), f32(to + 4), f32(to + 8)] : [.36, .36, .38];
      const grp = { name: nm, c: refl.map(v => Math.round(Math.min(1, Math.sqrt(Math.max(0, v))) * 255)), t: -1, a: 0, idx: g.idx, prop: g.td < 0 ? 1 : 0 };
      if (pak) try {
        let vmt = await pakText('materials/' + nm.toLowerCase().replace(/\\/g, '/') + '.vmt'), base = null, alpha = 0;
        for (let hop = 0; vmt && hop < 3 && !base; hop++) {
          const v = vmtKeys(vmt); base = v.k.$basetexture || null;
          if (v.k.$translucent === '1') alpha = 2; else if (v.k.$alphatest === '1') alpha = 1;
          if (!base && v.shader === 'patch' && v.k.include) vmt = await pakText(v.k.include.toLowerCase().replace(/\\/g, '/')); else break;
        }
        if (base) {
          const path = 'materials/' + base.toLowerCase().replace(/\\/g, '/').replace(/\.vtf$/, '') + '.vtf';
          let ti = texByPath.get(path);
          if (ti === undefined) {
            ti = -1; const e = pak.by.get(path);
            if (e && texBytes < TEX_BUDGET) { const img = readVTF(await pak.z.data(e)); if (img) { const w = await toWebP(img); texBytes += w.u8.length; ti = textures.length; textures.push({ w: img.w, h: img.h, type: w.type, u8: w.u8 }); } }
            texByPath.set(path, ti);
          }
          grp.t = ti; grp.a = alpha;
        }
      } catch (e) { /* a broken material just keeps its average colour */ }
      out.push(grp);
    }
    return { name, version, pos: new Float32Array(P), uv: new Float32Array(UV), nrm: Int8Array.from(NR, v => Math.round(v * 127)), groups: out, textures, bounds: [minX, minY, minZ, maxX, maxY, maxZ], faces: faceCount, props: propInfo };
  }

  // ---------------------------------------------------------------- package
  const pad4 = n => (n + 3) & ~3;
  async function pack(M) {
    let nIdx = 0; for (const g of M.groups) nIdx += g.idx.length;
    const head = { v: MODEL_VER, name: M.name, bsp: M.version, faces: M.faces, props: M.props, nV: M.pos.length / 3, nI: nIdx, bounds: M.bounds,
      groups: M.groups.map(g => ({ name: g.name, c: g.c, t: g.t, a: g.a, n: g.idx.length })), tex: M.textures.map(t => ({ w: t.w, h: t.h, type: t.type, len: t.u8.length })) };
    const hj = new TextEncoder().encode(JSON.stringify(head)), nV = head.nV;
    let size = 12 + pad4(hj.length) + nV * 12 + nV * 8 + pad4(nV * 3) + nIdx * 4; for (const t of M.textures) size += pad4(t.u8.length);
    const out = new Uint8Array(size), dv = new DataView(out.buffer); let o = 0;
    out.set([75, 83, 70, 77]); dv.setUint32(4, 1, true); dv.setUint32(8, hj.length, true); o = 12; out.set(hj, o); o += pad4(hj.length);
    out.set(new Uint8Array(M.pos.buffer, M.pos.byteOffset, nV * 12), o); o += nV * 12;
    out.set(new Uint8Array(M.uv.buffer, M.uv.byteOffset, nV * 8), o); o += nV * 8;
    out.set(new Uint8Array(M.nrm.buffer, M.nrm.byteOffset, nV * 3), o); o += pad4(nV * 3);
    const I = new Uint32Array(out.buffer, o, nIdx); let k = 0; for (const g of M.groups) { I.set(g.idx, k); k += g.idx.length; } o += nIdx * 4;
    for (const t of M.textures) { out.set(t.u8, o); o += pad4(t.u8.length); }
    return new Uint8Array(await new Response(new Blob([out]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  }
  async function unpack(gz) {
    const u8 = new Uint8Array(await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    const dv = new DataView(u8.buffer);
    if (String.fromCharCode(u8[0], u8[1], u8[2], u8[3]) !== 'KSFM') throw new Error('Not a KSFlogs map model');
    const hl = dv.getUint32(8, true);
    let head; try { head = JSON.parse(new TextDecoder().decode(u8.subarray(12, 12 + hl))); } catch (e) { throw new Error('This map model is damaged (bad header)'); }
    const nV = head.nV;
    // a cut-off download would otherwise fail deep inside with "invalid typed array length"
    let need = 12 + pad4(hl) + nV * 12 + nV * 8 + pad4(nV * 3) + head.nI * 4; for (const t of head.tex || []) need += pad4(t.len);
    if (!(nV >= 0 && head.nI >= 0 && need <= u8.length)) throw new Error('This map model is incomplete (' + u8.length + ' of ' + need + ' bytes)');
    let o = 12 + pad4(hl);
    const pos = new Float32Array(u8.buffer, o, nV * 3); o += nV * 12;
    const uv = new Float32Array(u8.buffer, o, nV * 2); o += nV * 8;
    const nrm = new Int8Array(u8.buffer, o, nV * 3); o += pad4(nV * 3);
    const idx = new Uint32Array(u8.buffer, o, head.nI); o += head.nI * 4;
    const tex = head.tex.map(t => { const b = new Blob([u8.subarray(o, o + t.len)], { type: t.type }); o += pad4(t.len); return Object.assign({ blob: b }, t); });
    let s = 0; const groups = head.groups.map(g => { const r = Object.assign({ start: s }, g); s += g.n; return r; });
    return { ver: head.v || 1, name: head.name, pos, uv, nrm, idx, groups, tex, bounds: head.bounds, faces: head.faces, props: head.props, tris: head.nI / 3, bytes: gz.byteLength };
  }

  // ---------------------------------------------------------------- whole pipeline: map zip (or .bsp) → package
  async function fromZipOrBsp(u8, name, onStep) {
    let bsp = u8, bname = name;
    if (u8[0] === 0x50 && u8[1] === 0x4b) {
      const z = zipEntries(u8), e = z.list.find(x => /\.bsp$/i.test(x.name));
      if (!e) throw new Error(z.list.some(x => /\.bz2$/i.test(x.name)) ? 'The zip holds a .bsp.bz2 — extract it with 7-Zip and drop the .bsp' : 'No .bsp file inside the zip');
      onStep && onStep('unzipping');
      bsp = await z.data(e); bname = e.name.replace(/^.*\//, '');
    }
    onStep && onStep('reading the map');
    const M = await buildModel(bsp, bname.replace(/\.bsp$/i, ''), onStep);
    onStep && onStep('packing');
    const gz = await pack(M);
    return { gz, model: await unpack(gz) };
  }
  async function loadMapFile(file) {
    if (/\.bz2$/i.test(file.name)) throw new Error('Please extract the .bsp.bz2 (e.g. with 7-Zip) and drop the .bsp');
    return fromZipOrBsp(new Uint8Array(await file.arrayBuffer()), file.name);
  }
  root.KSFBSP = { MODEL_VER, buildModel, pack, unpack, fromZipOrBsp, loadMapFile, readVTF, zipEntries };
})(typeof window !== 'undefined' ? window : globalThis);
