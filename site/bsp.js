/* Minimal Source-engine BSP (v19–21) geometry reader for the replay viewer.
 * Returns triangle positions + per-vertex normals for every visible brush face (world + brush entities),
 * skipping sky, nodraw, trigger/tool and hint/skip surfaces.
 */
(function (root) {
  'use strict';
  const SURF_SKY2D = 0x2, SURF_SKY = 0x4, SURF_TRIGGER = 0x40, SURF_NODRAW = 0x80, SURF_HINT = 0x100, SURF_SKIP = 0x200;
  function readBSP(buf) {
    const dv = new DataView(buf);
    const ident = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
    if (ident !== 'VBSP') throw new Error('Not a Source BSP file (missing VBSP header)');
    const version = dv.getInt32(4, true);
    const lump = n => { const o = 8 + n * 16; return { ofs: dv.getInt32(o, true), len: dv.getInt32(o + 4, true), fourCC: dv.getInt32(o + 12, true) }; };
    for (const n of [1, 3, 6, 7, 12, 13, 2, 43, 44]) if (lump(n).fourCC) throw new Error('This BSP has compressed lumps; decompress it first');
    const L = { planes: lump(1), texdata: lump(2), verts: lump(3), texinfo: lump(6), faces: lump(7), edges: lump(12), surfedges: lump(13), strData: lump(43), strTable: lump(44) };
    const vert = i => { const o = L.verts.ofs + i * 12; return [dv.getFloat32(o, true), dv.getFloat32(o + 4, true), dv.getFloat32(o + 8, true)]; };
    const edge = i => { const o = L.edges.ofs + i * 4; return [dv.getUint16(o, true), dv.getUint16(o + 2, true)]; };
    const surfedge = i => dv.getInt32(L.surfedges.ofs + i * 4, true);
    const plane = i => { const o = L.planes.ofs + i * 20; return [dv.getFloat32(o, true), dv.getFloat32(o + 4, true), dv.getFloat32(o + 8, true)]; };
    const texName = (td) => {
      if (td < 0 || !L.strTable.len) return '';
      const sid = dv.getInt32(L.texdata.ofs + td * 32 + 12, true);
      const so = dv.getInt32(L.strTable.ofs + sid * 4, true);
      let s = ''; for (let k = 0; k < 128; k++) { const c = dv.getUint8(L.strData.ofs + so + k); if (!c) break; s += String.fromCharCode(c); }
      return s.toUpperCase();
    };
    const nameCache = new Map();
    const nFaces = Math.floor(L.faces.len / 56);
    const pos = [], nrm = [], kind = [];
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let f = 0; f < nFaces; f++) {
      const o = L.faces.ofs + f * 56;
      const planenum = dv.getUint16(o, true), side = dv.getUint8(o + 2);
      const firstedge = dv.getInt32(o + 4, true), numedges = dv.getInt16(o + 8, true), texinfo = dv.getInt16(o + 10, true);
      if (numedges < 3 || texinfo < 0) continue;
      const ti = L.texinfo.ofs + texinfo * 72;
      const flags = dv.getInt32(ti + 64, true), td = dv.getInt32(ti + 68, true);
      if (flags & (SURF_SKY | SURF_SKY2D | SURF_TRIGGER | SURF_NODRAW | SURF_HINT | SURF_SKIP)) continue;
      let nm = nameCache.get(td); if (nm === undefined) { nm = texName(td); nameCache.set(td, nm); }
      if (nm.startsWith('TOOLS/')) continue;
      let n = plane(planenum); if (side) n = [-n[0], -n[1], -n[2]];
      const poly = [];
      for (let e = 0; e < numedges; e++) { const se = surfedge(firstedge + e); const ed = edge(Math.abs(se)); poly.push(vert(se >= 0 ? ed[0] : ed[1])); }
      const k = n[2] >= 0.7 ? 0 : n[2] > 0.05 ? 1 : Math.abs(n[2]) <= 0.05 ? 2 : 3; // floor, surf ramp, wall, ceiling/underside
      for (let t = 1; t < poly.length - 1; t++) for (const p of [poly[0], poly[t], poly[t + 1]]) {
        pos.push(p[0], p[1], p[2]); nrm.push(n[0], n[1], n[2]); kind.push(k);
        if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0]; if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1]; if (p[2] < minZ) minZ = p[2]; if (p[2] > maxZ) maxZ = p[2];
      }
    }
    return { version, pos: new Float32Array(pos), nrm: new Float32Array(nrm), kind: new Uint8Array(kind), tris: pos.length / 9, bounds: [minX, minY, minZ, maxX, maxY, maxZ] };
  }
  async function loadMapFile(file) {
    const buf = await file.arrayBuffer();
    if (/\.zip$/i.test(file.name)) {
      if (!root.JSZip) throw new Error('Zip support did not load');
      const zip = await root.JSZip.loadAsync(buf);
      const entry = Object.values(zip.files).find(f => /\.bsp$/i.test(f.name));
      if (!entry) { const bz = Object.values(zip.files).find(f => /\.bsp\.bz2$/i.test(f.name)); throw new Error(bz ? 'The zip holds a .bsp.bz2 — extract it with 7-Zip and drop the .bsp' : 'No .bsp file inside the zip'); }
      return { name: entry.name.replace(/^.*\//, ''), geo: readBSP(await entry.async('arraybuffer')) };
    }
    if (/\.bz2$/i.test(file.name)) throw new Error('Please extract the .bsp.bz2 (e.g. with 7-Zip) and drop the .bsp');
    return { name: file.name, geo: readBSP(buf) };
  }
  root.KSFBSP = { readBSP, loadMapFile };
})(typeof window !== 'undefined' ? window : globalThis);
