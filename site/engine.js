/* KSFlogs analysis engine — parses KSF CS:S .rec replays and models every tick
 * against CGameMovement (AirAccelerate / TryPlayerMove / ClipVelocity / gravity halves).
 * Works in browser (window.KSF) and node (module.exports).
 */
(function (root) {
  'use strict';

  const HEADER_SIZE = 184, EVENT_SIZE = 524, FRAME_SIZE = 72;
  const IN = { ATTACK: 1, JUMP: 2, DUCK: 4, FORWARD: 8, BACK: 16, USE: 32, LEFT: 128, RIGHT: 256, MOVELEFT: 512, MOVERIGHT: 1024, ATTACK2: 2048, RELOAD: 8192, SPEED: 131072 };
  const KIND = { AIR: 0, RAMP: 1, GROUND: 2, WALL: 3, FLOOR: 4, OTHER: 5, TELEPORT: 6, CEIL: 7, LADDER: 8 };
  const KIND_NAMES = ['Air', 'Ramp', 'Ground', 'Wall', 'Slope / floor', 'Multi-plane', 'Teleport', 'Ceiling', 'Ladder'];
  const SUB_NAMES = ['', 'Ramp seam', 'Push (trigger/booster)', 'Multi-plane collision'];

  function readCString(u8, off, max) {
    let s = '';
    for (let i = 0; i < max; i++) { const c = u8[off + i]; if (!c) break; s += String.fromCharCode(c); }
    try { return decodeURIComponent(escape(s)); } catch (e) { return s; }
  }

  // bump when summaries change meaning; the site re-analyses or flags older ones
  const SUMMARY_VERSION = 4;
  function parseFilename(name) {
    const m = /replay_css_(\d+)_(\d+)_(\d+)_(\d+)/.exec(name || '');
    if (!m) return null;
    return { mapId: +m[1], zone: +m[2], recordId: +m[3], timestamp: +m[4], date: new Date(+m[4] * 1000) };
  }

  // a clear, catchable error for anything that isn't a readable replay
  function badReplay(filename, msg) { return new Error('Invalid replay' + (filename ? ' "' + filename + '"' : '') + ': ' + msg); }

  // frames with non-finite or absurd values would poison every derived number (NaN summaries)
  const MAX_COORD = 1e6, MAX_VEL = 1e6;
  function validateFrames(F, N, filename) {
    if (N < 2) throw badReplay(filename, 'it holds ' + N + ' frame' + (N === 1 ? '' : 's') + ', at least 2 are needed');
    for (let i = 0; i < N; i++) {
      const x = F.x[i], y = F.y[i], z = F.z[i], vx = F.vx[i], vy = F.vy[i], vz = F.vz[i];
      if (!(Math.abs(x) <= MAX_COORD && Math.abs(y) <= MAX_COORD && Math.abs(z) <= MAX_COORD))
        throw badReplay(filename, 'frame ' + i + ' has an invalid position (' + x + ', ' + y + ', ' + z + ')');
      if (!(Math.abs(vx) <= MAX_VEL && Math.abs(vy) <= MAX_VEL && Math.abs(vz) <= MAX_VEL))
        throw badReplay(filename, 'frame ' + i + ' has an invalid velocity (' + vx + ', ' + vy + ', ' + vz + ')');
      if (!(Number.isFinite(F.yaw[i]) && Number.isFinite(F.pitch[i]) && Number.isFinite(F.fm[i]) && Number.isFinite(F.sm[i])))
        throw badReplay(filename, 'frame ' + i + ' has non-finite view angles or movement');
    }
  }

  function newFrames(N) {
    return {
      buttons: new Uint32Array(N), x: new Float32Array(N), y: new Float32Array(N), z: new Float32Array(N),
      pitch: new Float32Array(N), yaw: new Float32Array(N), roll: new Float32Array(N),
      vx: new Float32Array(N), vy: new Float32Array(N), vz: new Float32Array(N),
      flags: new Uint32Array(N), tick: new Uint32Array(N), tick2: new Uint32Array(N),
      fm: new Float32Array(N), sm: new Float32Array(N), seq: new Int32Array(N), f16: new Int32Array(N), f17: new Int32Array(N)
    };
  }

  function readEvent(dv, u8, o) {
    return { tick: dv.getInt32(o, true), type: dv.getInt32(o + 4, true), index: dv.getInt32(o + 8, true), name: readCString(u8, o + 268, 256) };
  }

  // buf: ArrayBuffer (a typed array / node Buffer is accepted too). Throws an Error with a readable message
  // for truncated, empty or non-replay files.
  function parse(buf, filename) {
    if (buf && !(buf instanceof ArrayBuffer) && ArrayBuffer.isView(buf)) buf = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    if (!buf || typeof buf.byteLength !== 'number') throw badReplay(filename, 'no data');
    const len = buf.byteLength;
    if (len < 36) throw badReplay(filename, 'the file is only ' + len + ' bytes (empty or truncated)');
    const dv = new DataView(buf), u8 = new Uint8Array(buf);
    const h = {
      version: dv.getInt32(0, true), field4: dv.getInt32(4, true),
      frameCount: dv.getInt32(8, true), eventCount: dv.getInt32(12, true),
      field16: dv.getInt32(16, true), field20: dv.getInt32(20, true),
      m_yaw: dv.getFloat32(24, true), m_pitch: dv.getFloat32(28, true), sensitivity: dv.getFloat32(32, true),
      raw: []
    };
    for (let o = 0; o < HEADER_SIZE && o + 4 <= len; o += 4) {
      const i = dv.getInt32(o, true);
      if (i !== 0) h.raw.push({ off: o, int: i, float: dv.getFloat32(o, true) });
    }
    // format v2 (older KSF replays): 16-byte header, same 524-byte events, 40-byte frames without flags/ticks/moves
    const v2 = h.version === 2 && h.eventCount >= 0 && h.frameCount >= 0 && 16 + h.eventCount * EVENT_SIZE + h.frameCount * 40 === len;
    if (v2) return parseV2(dv, u8, h, len, filename);
    // Some old v2 recordings carry leftover frames after the ones the header counts (4,000 in KSF's dump, an old
    // recorder bug). The run is entirely within the counted frames (every bookmark is), so read those and ignore the rest.
    if (h.version === 2 && h.eventCount >= 0 && h.eventCount < 10000 && h.frameCount >= 2) {
      const used = 16 + h.eventCount * EVENT_SIZE + h.frameCount * 40;
      if (used < len && (len - used) % 40 === 0) {
        let inside = true;
        for (let k = 0; k < h.eventCount && inside; k++) { const t = dv.getInt32(16 + k * EVENT_SIZE, true); if (t < 0 || t > h.frameCount) inside = false; }
        if (inside) { const r = parseV2(dv, u8, h, used, filename); r.trailingFrames = (len - used) / 40; return r; }
      }
    }
    let frameOff = HEADER_SIZE + h.eventCount * EVENT_SIZE;
    let nFrames = h.frameCount;
    let layoutOk = h.eventCount >= 0 && h.eventCount < 1000 && h.frameCount >= 0 && frameOff + nFrames * FRAME_SIZE === len;
    if (!layoutOk) {
      // fallback: walk back from file end following consecutive server ticks
      let off = len - FRAME_SIZE, k = 1;
      if (off < 0) k = 0;
      else while (off - FRAME_SIZE >= 0) {
        const t = dv.getUint32(off + 44, true), t2 = dv.getUint32(off - FRAME_SIZE + 44, true);
        if (t2 !== t - 1) break; off -= FRAME_SIZE; k++;
      }
      if (k < 2) {
        if (h.version !== 2 && h.version !== 3) throw badReplay(filename, 'not a KSF replay (unknown format version ' + h.version + ')');
        if (h.frameCount < 0 || h.eventCount < 0) throw badReplay(filename, 'corrupt header (' + h.frameCount + ' frames, ' + h.eventCount + ' events)');
        const expect = h.version === 2 ? 16 + h.eventCount * EVENT_SIZE + h.frameCount * 40 : HEADER_SIZE + h.eventCount * EVENT_SIZE + h.frameCount * FRAME_SIZE;
        throw badReplay(filename, 'the header promises ' + h.frameCount + ' frames and ' + h.eventCount + ' events (' + expect +
          ' bytes) but the file has ' + len + ' bytes; it is probably truncated');
      }
      frameOff = off; nFrames = k;
    }
    const events = [];
    if (layoutOk || (h.eventCount > 0 && HEADER_SIZE + h.eventCount * EVENT_SIZE <= frameOff)) {
      for (let e = 0; e < h.eventCount; e++) events.push(readEvent(dv, u8, HEADER_SIZE + e * EVENT_SIZE));
    }
    const N = nFrames;
    const F = newFrames(N);
    for (let i = 0; i < N; i++) {
      const o = frameOff + i * FRAME_SIZE;
      F.buttons[i] = dv.getUint32(o, true);
      F.x[i] = dv.getFloat32(o + 4, true); F.y[i] = dv.getFloat32(o + 8, true); F.z[i] = dv.getFloat32(o + 12, true);
      F.pitch[i] = dv.getFloat32(o + 16, true); F.yaw[i] = dv.getFloat32(o + 20, true); F.roll[i] = dv.getFloat32(o + 24, true);
      F.vx[i] = dv.getFloat32(o + 28, true); F.vy[i] = dv.getFloat32(o + 32, true); F.vz[i] = dv.getFloat32(o + 36, true);
      F.flags[i] = dv.getUint32(o + 40, true); F.tick[i] = dv.getUint32(o + 44, true); F.tick2[i] = dv.getUint32(o + 48, true);
      F.fm[i] = dv.getFloat32(o + 52, true); F.sm[i] = dv.getFloat32(o + 56, true);
      F.seq[i] = dv.getInt32(o + 60, true); F.f16[i] = dv.getInt32(o + 64, true); F.f17[i] = dv.getInt32(o + 68, true);
    }
    validateFrames(F, N, filename);
    return { filename: filename || 'replay.rec', fileInfo: parseFilename(filename), header: h, events, frames: F, n: N, frameOff, layoutOk, bytes: len };
  }

  function parseV2(dv, u8, h, len, filename) {
    h.m_yaw = 0; h.m_pitch = 0; h.sensitivity = 0; h.raw = [];
    const events = [];
    for (let e = 0; e < h.eventCount; e++) events.push(readEvent(dv, u8, 16 + e * EVENT_SIZE));
    const N = h.frameCount, frameOff = 16 + h.eventCount * EVENT_SIZE;
    const F = newFrames(N);
    for (let i = 0; i < N; i++) {
      const o = frameOff + i * 40, b = dv.getUint32(o, true);
      F.buttons[i] = b; F.x[i] = dv.getFloat32(o + 4, true); F.y[i] = dv.getFloat32(o + 8, true); F.z[i] = dv.getFloat32(o + 12, true);
      F.pitch[i] = dv.getFloat32(o + 16, true); F.yaw[i] = dv.getFloat32(o + 20, true); F.roll[i] = dv.getFloat32(o + 24, true);
      F.vx[i] = dv.getFloat32(o + 28, true); F.vy[i] = dv.getFloat32(o + 32, true); F.vz[i] = dv.getFloat32(o + 36, true);
      F.tick[i] = i; F.tick2[i] = i;
      // v2 stores no move values: rebuild them from the movement buttons (±400 each)
      F.fm[i] = ((b & IN.FORWARD) ? 400 : 0) - ((b & IN.BACK) ? 400 : 0);
      F.sm[i] = ((b & IN.MOVERIGHT) ? 400 : 0) - ((b & IN.MOVELEFT) ? 400 : 0);
      F.flags[i] = (F.vz[i] === 0 ? 1 : 0) | ((b & IN.DUCK) ? 2 : 0);
    }
    validateFrames(F, N, filename);
    return { filename: filename || 'replay.rec', fileInfo: parseFilename(filename), header: h, events, frames: F, n: N, frameOff, layoutOk: true, bytes: len, v2: true };
  }

  // ---------------- physics helpers ----------------
  // These run hundreds of times per tick (the optimum search), so they write into scratch buffers
  // instead of returning arrays/objects: analyze() allocates nothing per tick.
  const W = new Float64Array(3);   // wish: x, y, speed
  const S = new Float64Array(5);   // airAccel: vx, vy, vz, added speed, projection
  const C = new Float64Array(3);   // clip: vx, vy, vz

  function clip(vx, vy, vz, nx, ny, nz) {
    let b = vx * nx + vy * ny + vz * nz;
    if (b > 0) b = 0; // only remove motion into the plane (ClipVelocity clamps backoff >= 0)
    C[0] = vx - nx * b; C[1] = vy - ny * b; C[2] = vz - nz * b;
  }

  // wish direction from view yaw and move values; false when there is no movement input
  function wishOf(yawDeg, fm, sm, maxspeed) {
    const yr = yawDeg * Math.PI / 180, c = Math.cos(yr), s = Math.sin(yr);
    // forward = (c, s), right = (s, -c)
    const wx = c * fm + s * sm, wy = s * fm - c * sm, l = Math.hypot(wx, wy);
    if (l < 1e-6) return false;
    W[0] = wx / l; W[1] = wy / l; W[2] = Math.min(l, maxspeed);
    return true;
  }

  // CGameMovement::AirAccelerate with the 30 u/s wish cap (sv_airaccelerate aa)
  function airAccel(vx, vy, vz, wx, wy, ws, aa, dt, cap) {
    const d = vx * wx + vy * wy;
    const add = Math.min(ws, cap) - d;
    S[3] = 0; S[4] = d;
    if (add <= 0) { S[0] = vx; S[1] = vy; S[2] = vz; return; }
    const a = Math.min(aa * ws * dt, add);
    S[0] = vx + a * wx; S[1] = vy + a * wy; S[2] = vz; S[3] = a;
  }

  // kinetic energy after strafing thetaDeg off the velocity heading (then clipping onto the surface, if any)
  function evalTheta(thetaDeg, vdir, side, ws, vx, vy, vz, surf, nx, ny, nz, opt) {
    const th = (vdir + side * thetaDeg) * Math.PI / 180;
    airAccel(vx, vy, vz, Math.cos(th), Math.sin(th), ws, opt.aa, opt.dt, opt.cap);
    let ox = S[0], oy = S[1], oz = S[2];
    if (surf) { clip(ox, oy, oz, nx, ny, nz); ox = C[0]; oy = C[1]; oz = C[2]; }
    return 0.5 * (ox * ox + oy * oy + oz * oz);
  }

  // Multi-plane (OTHER) tick with one horizontal axis sitting exactly at sv_maxvelocity: CheckVelocity
  // clamped what the collision produced, so the clamp's energy is hidden in the residual. Recover the
  // unclamped axis value assuming one clip plane n: the known axes give u = n*b (b = a·n, |n| = 1), which
  // leaves m² − a_k·m + (|u|² − Σ a_j·u_j) = 0 for m = n_k·b, and the unclamped value is a_k − m (= the
  // other root). Accepted only past the cap, on the recorded side, and no faster than the pre-clip speed
  // (a clip never adds speed). Returns the (negative) energy the clamp removed, or 0 when unknown.
  function otherCapE(ax, ay, az, cx, cy, cz, k, mv) {
    const a0 = ax, a1 = ay, a2 = az, c0 = cx, c1 = cy, c2 = cz;
    const ak = k === 0 ? a0 : a1, ck = k === 0 ? c0 : c1;
    const aj = k === 0 ? a1 : a0, cj = k === 0 ? c1 : c0;
    const uj = aj - cj, uz = a2 - c2;
    const Q = uj * uj + uz * uz, Sx = aj * uj + a2 * uz;
    const disc = ak * ak - 4 * (Q - Sx);
    if (!(disc >= 0)) return 0;
    const sq = Math.sqrt(disc), r1 = (ak + sq) / 2, r2 = (ak - sq) / 2;
    const room = a0 * a0 + a1 * a1 + a2 * a2 - cj * cj - c2 * c2 + 1;   // |unclamped|² ≤ |pre-clip|²
    let best = NaN;
    for (let n = 0; n < 2; n++) {
      const v = n ? r2 : r1;
      if (Math.sign(v) !== Math.sign(ck) || Math.abs(v) <= mv + 1e-3 || v * v > room) continue;
      if (best !== best || Math.abs(v - ak) < Math.abs(best - ak)) best = v;
    }
    return best === best ? 0.5 * (mv * mv - best * best) : 0;
  }

  const wrap180 = a => { a = (a + 180) % 360; if (a < 0) a += 360; return a - 180; };

  function analyze(rec, opt) {
    opt = Object.assign({ dt: 0.015, aa: 150, gravity: 800, maxspeed: 250, cap: 30, maxvel: 0, slamDeg: 8, linear: null }, opt || {});
    if (!rec || !rec.frames || !(rec.n >= 2)) throw new Error('analyze: the replay needs at least 2 frames (got ' + (rec ? rec.n : rec) + ')');
    if (!(opt.maxvel > 0)) opt.maxvel = detectMaxvel(rec) || 3500;
    const F = rec.frames, N = rec.n, dt = opt.dt, g = opt.gravity, hg = g * dt * 0.5;
    const yawUnit = (rec.header.m_yaw > 0 && rec.header.m_yaw < 1 && rec.header.sensitivity > 0 && rec.header.sensitivity < 50) ? rec.header.m_yaw * rec.header.sensitivity : 0;
    const T = {
      t: new Float32Array(N), spd: new Float32Array(N), spd3: new Float32Array(N), E: new Float32Array(N),
      dyaw: new Float32Array(N), mouse: new Float32Array(N), kind: new Uint8Array(N), nx: new Float32Array(N), ny: new Float32Array(N), nz: new Float32Array(N),
      fmE: new Float32Array(N), smE: new Float32Array(N),
      dEacc: new Float32Array(N), dEclip: new Float32Array(N), dEtot: new Float32Array(N), dEopt: new Float32Array(N),
      eff: new Float32Array(N), ang: new Float32Array(N), angOpt: new Float32Array(N), angDev: new Float32Array(N),
      idealDyaw: new Float32Array(N), sync: new Int8Array(N), resid: new Float32Array(N), accelA: new Float32Array(N), dproj: new Float32Array(N),
      dist: new Float32Array(N), overlap: new Uint8Array(N), wasted: new Float32Array(N),
      ax: new Float32Array(N), ay: new Float32Array(N), az: new Float32Array(N), board: new Uint8Array(N), boardE: new Float32Array(N), slamE: new Float32Array(N), act: new Float32Array(N), capE: new Float32Array(N), capped: new Uint8Array(N), gainV: new Float32Array(N), optV: new Float32Array(N), wastedV: new Float32Array(N), inWin: new Int8Array(N), steer: new Uint8Array(N), yawRatio: new Float32Array(N), sub: new Uint8Array(N)
    };
    const mv = opt.maxvel, clampMv = v => v > mv ? mv : v < -mv ? -mv : v;
    const baseTick = F.tick[0];
    let distAcc = 0;
    for (let i = 0; i < N; i++) {
      T.t[i] = (F.tick[i] - baseTick) * dt;
      T.spd[i] = Math.hypot(F.vx[i], F.vy[i]);
      T.spd3[i] = Math.hypot(F.vx[i], F.vy[i], F.vz[i]);
      T.E[i] = 0.5 * T.spd3[i] * T.spd3[i] + g * F.z[i];
      if (i > 0) {
        const step = Math.hypot(F.x[i] - F.x[i - 1], F.y[i] - F.y[i - 1], F.z[i] - F.z[i - 1]);
        if (step < Math.max(64, T.spd3[i] * dt * 3)) distAcc += step;
      }
      T.dist[i] = distAcc;
      T.ang[i] = NaN; T.yawRatio[i] = NaN; T.angOpt[i] = NaN; T.angDev[i] = NaN; T.eff[i] = NaN; T.idealDyaw[i] = NaN;
    }
    for (let i = 1; i < N; i++) {
      const dyaw = wrap180(F.yaw[i] - F.yaw[i - 1]);
      T.dyaw[i] = dyaw;
      T.mouse[i] = yawUnit ? -dyaw / yawUnit : 0; // positive = mouse moved right
      // input that produced velocity[i]: view angles of frame i, movement of frame i-1 (empirically exact)
      const fm = F.fm[i - 1], sm = F.sm[i - 1];
      T.fmE[i] = fm; T.smE[i] = sm;
      const b = F.buttons[i - 1];
      T.overlap[i] = ((b & IN.MOVELEFT) && (b & IN.MOVERIGHT)) || ((b & IN.FORWARD) && (b & IN.BACK)) ? 1 : 0;
      T.dEtot[i] = T.E[i] - T.E[i - 1];

      // teleport detection
      const ex = F.x[i - 1] + F.vx[i] * dt, ey = F.y[i - 1] + F.vy[i] * dt, ez = F.z[i - 1] + F.vz[i] * dt;
      const jump = Math.hypot(F.x[i] - ex, F.y[i] - ey, F.z[i] - ez);
      if (jump > 48) { T.kind[i] = KIND.TELEPORT; continue; }
      if ((F.flags[i - 1] & 1) && (F.flags[i] & 1)) { T.kind[i] = KIND.GROUND; continue; }

      let vx = F.vx[i - 1], vy = F.vy[i - 1], vz = F.vz[i - 1] - hg;
      const hasWish = wishOf(F.yaw[i], fm, sm, opt.maxspeed);
      const wx = W[0], wy = W[1], ws = W[2];
      let a = 0, d = 0, ax = vx, ay = vy, az = vz;
      if (hasWish) {
        airAccel(vx, vy, vz, wx, wy, ws, opt.aa, dt, opt.cap);
        ax = S[0]; ay = S[1]; az = S[2]; a = S[3]; d = S[4];
        T.dproj[i] = d;
      }
      T.accelA[i] = a; T.ax[i] = ax; T.ay[i] = ay; T.az[i] = az;
      const e0 = 0.5 * (vx * vx + vy * vy + vz * vz), e1 = 0.5 * (ax * ax + ay * ay + az * az);
      T.dEacc[i] = e1 - e0;
      // what the move/clip produced (undo 2nd gravity half)
      const cx = F.vx[i], cy = F.vy[i], cz = F.vz[i] + hg;
      // sv_maxvelocity per-axis clamp (CheckVelocity) — test the pure-air prediction with the clamp applied
      const px = clampMv(ax), py = clampMv(ay), pz = clampMv(az - hg);
      const capped = px !== ax || py !== ay || pz !== az - hg;
      const airErr = Math.hypot(px - F.vx[i], py - F.vy[i], pz - F.vz[i]);
      let rx = ax - cx, ry = ay - cy, rz = az - cz, rl = Math.hypot(rx, ry, rz);
      if (capped && airErr < 0.05) { rl = 0; T.capE[i] = 0.5 * (px * px + py * py + pz * pz) - 0.5 * (ax * ax + ay * ay + (az - hg) ** 2); T.capped[i] = 1; }
      else {
        // clamp hit while also touching something: remove the clamped axes from the residual and book their energy to the cap
        let ce = 0, hit = false;
        for (let k = 0; k < 3; k++) {
          const recK = k === 0 ? F.vx[i] : k === 1 ? F.vy[i] : F.vz[i], preK = k === 0 ? ax : k === 1 ? ay : az - hg;
          if (Math.abs(Math.abs(recK) - mv) < 0.01 && Math.abs(preK) > mv - 0.01) {
            hit = true; ce += 0.5 * (mv * mv - preK * preK);
            if (k === 0) rx = 0; else if (k === 1) ry = 0; else rz = 0;
          }
        }
        if (hit) { T.capE[i] = ce; T.capped[i] = 1; rl = Math.hypot(rx, ry, rz); }
      }
      T.resid[i] = rl;
      let kind = KIND.AIR, nx = 0, ny = 0, nz = 0;
      if (rl > 0.05) {
        nx = -rx / rl; ny = -ry / rl; nz = -rz / rl; // surface normal points back toward the player
        const along = Math.abs(cx * nx + cy * ny + cz * nz); // clipped velocity should lie in the plane
        const pre = ax * nx + ay * ny + az * nz;            // pre-clip velocity must be moving into the plane
        if ((along < 2 || T.capped[i]) && pre < 0) {
          if (nz >= 0.7) kind = KIND.FLOOR;
          else if (Math.abs(nz) < 0.02) kind = KIND.WALL;
          else if (nz < 0) kind = KIND.CEIL;
          else kind = KIND.RAMP;
        } else kind = KIND.OTHER;
        if (F.flags[i] & 1) kind = KIND.GROUND;
      }
      T.kind[i] = kind; T.nx[i] = nx; T.ny[i] = ny; T.nz[i] = nz;
      // multi-plane tick clamped on one horizontal axis (riding a ramp at the cap, where the clip itself pushed that
      // axis past sv_maxvelocity): book the clamp's energy to the cap. Kind and residual stay as they are.
      if (kind === KIND.OTHER && !T.capped[i] && T.dEtot[i] <= 2000) {
        const atX = Math.abs(Math.abs(F.vx[i]) - mv) < 0.01, atY = Math.abs(Math.abs(F.vy[i]) - mv) < 0.01;
        if ((atX !== atY) && Math.abs(Math.abs(F.vz[i]) - mv) >= 0.01) {
          const ce = otherCapE(ax, ay, az, cx, cy, cz, atX ? 0 : 1, mv);
          if (ce < 0) { T.capE[i] = ce; T.capped[i] = 1; }
        }
      }
      const ec = 0.5 * (cx * cx + cy * cy + cz * cz);
      T.dEclip[i] = (kind === KIND.AIR) ? 0 : ec - e1;
      if (!hasWish || kind === KIND.GROUND || kind === KIND.OTHER || (T.capped[i] && kind !== KIND.AIR)) continue;

      // ---- optimality ----
      const vh = Math.hypot(vx, vy);
      if (vh < 1) continue;
      const vdir = Math.atan2(vy, vx) * 180 / Math.PI;
      const wdir = Math.atan2(wy, wx) * 180 / Math.PI;
      const rel = wrap180(wdir - vdir); // +: wishdir left of velocity
      const side = rel >= 0 ? 1 : -1;
      T.ang[i] = Math.abs(rel);
      const surf = kind !== KIND.AIR;
      let baseE;
      if (!surf) baseE = e0; else { clip(vx, vy, vz, nx, ny, nz); baseE = 0.5 * (C[0] * C[0] + C[1] * C[1] + C[2] * C[2]); }
      let bestT = 90, bestE = -Infinity;
      if (!surf) { bestT = Math.acos(Math.max(-1, Math.min(1, 0 / vh))) * 180 / Math.PI; bestE = evalTheta(bestT, vdir, side, ws, vx, vy, vz, false, nx, ny, nz, opt); }
      else {
        for (let th = 0; th <= 180; th += 2) { const e = evalTheta(th, vdir, side, ws, vx, vy, vz, true, nx, ny, nz, opt); if (e > bestE) { bestE = e; bestT = th; } }
        let lo = Math.max(0, bestT - 2), hi = Math.min(180, bestT + 2);
        for (let k = 0; k < 40; k++) {
          const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
          if (evalTheta(m1, vdir, side, ws, vx, vy, vz, true, nx, ny, nz, opt) < evalTheta(m2, vdir, side, ws, vx, vy, vz, true, nx, ny, nz, opt)) lo = m1; else hi = m2;
        }
        bestT = (lo + hi) / 2; bestE = evalTheta(bestT, vdir, side, ws, vx, vy, vz, true, nx, ny, nz, opt);
      }
      const actualE = (kind === KIND.AIR) ? e1 : ec;
      const optGain = bestE - baseE, actGain = actualE - baseE;
      const vref = Math.max(1, T.spd3[i]);
      T.act[i] = actGain; T.gainV[i] = actGain / vref;
      if (optGain > 1e-3) {
        T.dEopt[i] = optGain; T.optV[i] = optGain / vref;
        T.angOpt[i] = bestT;
        T.angDev[i] = T.ang[i] - bestT; // +: too wide (overstrafe: wishdir behind optimum), -: too narrow (understrafe)
        T.eff[i] = Math.max(-1, Math.min(1, actGain / optGain));
        T.wasted[i] = Math.max(0, optGain - actGain); T.wastedV[i] = T.wasted[i] / vref;
        T.inWin[i] = actGain > 0 ? 1 : -1;
      } else {
        // no input direction adds energy this tick (typical when pressing into a ramp): input is pure steering
        T.steer[i] = 1; T.wasted[i] = Math.max(0, -actGain); T.wastedV[i] = T.wasted[i] / vref;
      }
      // sync: turning the same way as the strafe key
      if (sm !== 0) {
        const want = sm < 0 ? 1 : -1; // A (sm<0) => turn left => yaw increases
        T.sync[i] = dyaw === 0 ? 0 : (Math.sign(dyaw) === want ? 1 : -1);
      }
      // ideal turn per tick in free air: velocity rotates by atan(30/|v|) when holding 90°
      T.idealDyaw[i] = Math.atan2(opt.cap, vh) * 180 / Math.PI;
      if (kind === KIND.AIR && sm !== 0) T.yawRatio[i] = Math.abs(dyaw) / T.idealDyaw[i];
    }

    // classify OTHER ticks: ramp seams (multi-plane bumps between ramp ticks) vs external pushes
    for (let i = 1; i < N; i++) {
      if (T.kind[i] !== KIND.OTHER) continue;
      let near = 0;
      for (let k = Math.max(1, i - 3); k <= Math.min(N - 1, i + 3); k++) if (T.kind[k] === KIND.RAMP) near++;
      const pushed = T.dEtot[i] > 2000; // energy appeared from nowhere => trigger/booster/base velocity
      T.sub[i] = pushed ? 2 : (near >= 2 ? 1 : 3); // 1 seam, 2 push, 3 other collision
    }

    // ---------------- segments: stages from events ----------------
    // event ticks index frames: keep out-of-range ones (corrupt or cut files) inside the replay
    const clampTick = t => (t >= 0 ? (t <= N - 1 ? t : N - 1) : 0);
    const evs = (rec.events || []).map(e => (e.tick >= 0 && e.tick <= N - 1) ? e : Object.assign({}, e, { tick: clampTick(e.tick) })).sort((a, b) => a.tick - b.tick);
    const endEv = evs.find(e => e.type === 2 && e.index === 99);
    const endI = endEv ? Math.min(endEv.tick, N - 1) : N - 1;
    let startI = 0;
    const stages = [];
    // staged maps log "left stage k start" (type 3, index k) and "entered stage k start" (type 2, index k);
    // linear maps log leaving the start (type 3) and checkpoints (type 1, index k). Finish is type 2, index 99.
    // Restarts add more events: re-leaving stage 1 (or the linear start) restarts the run, and re-leaving
    // stage k's start after a stage reset restarts that stage's split. Splits use the last exit, like KSF's timer.
    const stagedLog = evs.some(e => e.type === 3 && e.index > 1);
    const lin = opt.linear === null || opt.linear === undefined ? !stagedLog : opt.linear;
    if (stagedLog) {
      let cur = null;
      for (const e of evs) {
        if (e.tick > endI) break;
        if (e.type === 3) {
          if (e.index <= 1) { stages.length = 0; cur = { index: 1, a: e.tick }; }
          else if (cur && e.index === cur.index) cur.a = e.tick;                       // stage reset: split restarts
          else if (cur && e.index > cur.index) {                                       // reached a later stage without its entry event
            stages.push({ name: 'Stage ' + cur.index, index: cur.index, a: cur.a, b: e.tick }); cur = { index: e.index, a: e.tick };
          } else { while (stages.length && stages[stages.length - 1].index >= e.index) stages.pop(); cur = { index: e.index, a: e.tick }; } // went back
        } else if (e.type === 2 && cur && (e.index > cur.index || e.index === 99)) {  // entered a later stage (maps can skip stages) or the end
          stages.push({ name: 'Stage ' + cur.index, index: cur.index, a: cur.a, b: Math.min(e.tick, endI) }); cur = null;
        }
      }
      if (cur) stages.push({ name: 'Stage ' + cur.index, index: cur.index, a: cur.a, b: endI });
      startI = stages.length ? stages[0].a : ((evs.find(e => e.type === 3) || {}).tick || 0);
      if (startI > endI) startI = 0;
    } else {
      const starts = evs.filter(e => e.type === 3 && e.tick < endI);
      startI = starts.length ? starts[starts.length - 1].tick : 0;
      const seen = new Set(), cps = [];
      for (const e of evs) if (e.type === 1 && e.tick > startI && e.tick <= endI && !seen.has(e.index)) { seen.add(e.index); cps.push(e); }
      let prev = startI, idx = 1;
      const zname = (k, last) => (k === 1 ? 'Start' : 'CP' + (k - 1)) + ' → ' + (last ? 'End' : 'CP' + k);
      for (const c of cps) { stages.push({ name: zname(idx, false), index: idx, a: prev, b: c.tick }); prev = c.tick; idx = c.index; }
      stages.push({ name: zname(idx, true), index: idx, a: prev, b: endI });
    }
    stages.forEach(z => z.zoneKind = stagedLog ? 'stage' : 'cp');
    const segments = [{ name: 'Full run', a: startI, b: endI, kind: 'run' }];
    if (stages.length > 1) stages.forEach(s => segments.push(Object.assign({ kind: 'stage' }, s)));
    if (startI > 0) segments.push({ name: 'Start zone', a: 0, b: startI, kind: 'pre' });
    if (endI < N - 1) segments.push({ name: 'After finish', a: endI, b: N - 1, kind: 'post' });

    // ---------------- strafes ----------------
    const strafes = [];
    let cur = null;
    for (let i = 1; i < N; i++) {
      const k = T.kind[i];
      const airborne = k !== KIND.GROUND && k !== KIND.TELEPORT;
      const dir = T.smE[i] < 0 ? -1 : T.smE[i] > 0 ? 1 : 0;
      if (!airborne || dir === 0) { if (cur) { strafes.push(cur); cur = null; } continue; }
      if (!cur || cur.dir !== dir) { if (cur) strafes.push(cur); cur = { dir, a: i, b: i }; }
      cur.b = i;
    }
    if (cur) strafes.push(cur);
    strafes.forEach((s, n) => {
      s.id = n + 1; s.ticks = s.b - s.a + 1;
      Object.assign(s, accumulate(T, s.a, s.b));
      s.v0 = T.spd[Math.max(0, s.a - 1)]; s.v1 = T.spd[s.b]; s.gain = s.v1 - s.v0;
      s.t0 = T.t[s.a]; s.t1 = T.t[s.b]; s.turn = wrap180(F.yaw[s.b] - F.yaw[Math.max(0, s.a - 1)]);
    });

    // ---------------- ramps (contact sessions) ----------------
    const ramps = [];
    let rc = null, gap = 0;
    for (let i = 1; i < N; i++) {
      const isR = T.kind[i] === KIND.RAMP;
      if (isR) {
        const sameN = rc && (T.nx[i] * rc.nx + T.ny[i] * rc.ny + T.nz[i] * rc.nz) > 0.97;
        if (rc && sameN && i - rc.b <= 4) { rc.b = i; rc.ticks++; }
        else { if (rc) ramps.push(rc); rc = { a: i, b: i, ticks: 1, nx: T.nx[i], ny: T.ny[i], nz: T.nz[i] }; }
      } else if (rc && i - rc.b > 4) { ramps.push(rc); rc = null; }
    }
    if (rc) ramps.push(rc);
    const rampsF = ramps.filter(r => r.ticks >= 3);
    rampsF.forEach((r, n) => {
      r.id = n + 1; r.slope = Math.acos(Math.min(1, r.nz)) * 180 / Math.PI;
      r.v0 = T.spd3[Math.max(0, r.a - 1)]; r.v1 = T.spd3[r.b]; r.h0 = F.z[Math.max(0, r.a - 1)]; r.h1 = F.z[r.b];
      Object.assign(r, accumulate(T, r.a, r.b)); r.dE = T.E[r.b] - T.E[Math.max(0, r.a - 1)];
      r.t0 = T.t[r.a]; r.t1 = T.t[r.b]; r.cx = F.x[(r.a + r.b) >> 1]; r.cy = F.y[(r.a + r.b) >> 1];
      // ---- boarding: how the player met this surface ----
      const i = r.a, vx = T.ax[i], vy = T.ay[i], vz = T.az[i], vl = Math.hypot(vx, vy, vz) || 1, vh = Math.hypot(vx, vy) || 1;
      const nx = T.nx[i], ny = T.ny[i], nz = T.nz[i];
      const vn = vx * nx + vy * ny + vz * nz; // < 0: moving into the surface
      r.impact = Math.asin(Math.min(1, Math.max(0, -vn / vl))) * 180 / Math.PI;
      r.approachPitch = Math.atan2(-vz, vh) * 180 / Math.PI;                 // how steeply the player was falling
      const hx = vx / vh, hy = vy / vh, dzdh = -(nx * hx + ny * hy) / Math.max(1e-3, nz);
      r.surfacePitch = Math.atan(-dzdh) * 180 / Math.PI;                      // the ramp's descent along the travel heading
      const nh = Math.hypot(nx, ny) || 1;
      r.headingVsFall = Math.acos(Math.min(1, Math.abs((hx * nx + hy * ny) / nh))) * 180 / Math.PI; // 90 = riding along the ramp
      r.boardV = vl - Math.sqrt(Math.max(0, vl * vl - vn * vn));              // speed the clip removed on contact
      r.boardE = 0.5 * vn * vn;
      const s0 = Math.sin(opt.slamDeg * Math.PI / 180);
      r.slamE = Math.max(0, r.boardE - 0.5 * vl * vl * s0 * s0);              // only the part beyond a clean (≤ slamDeg) board counts as lost
      r.slam = r.impact > opt.slamDeg;
      r.reboard = rampsF[n - 1] && r.a - rampsF[n - 1].b <= 6;                // seam/transition onto the next face of the same ramp
      T.board[i] = r.slam ? 2 : 1; T.boardE[i] = r.boardE; T.slamE[i] = r.slamE;
    });

    // ---------------- ladders and trigger bhops ----------------
    // The stored summary metrics keep the classification above (kind0), so new logs stay comparable with stored ones.
    T.kind0 = T.kind.slice();
    // Ladder (MOVETYPE_LADDER): no gravity, velocity set straight from your keys (W + a strafe key looking up climbs
    // at ~390 u/s). It looks like an unexplained collision tick by tick; a stretch of those, under ladder speed, with
    // a climb at almost no horizontal speed, is a ladder. The grab (a wall tick) is part of it.
    const ladders = [];
    {
      const sp = i => Math.hypot(F.vx[i], F.vy[i], F.vz[i]), vh = i => Math.hypot(F.vx[i], F.vy[i]);
      const cand = i => !(F.flags[i] & 1) && (T.kind[i] === KIND.OTHER || T.kind[i] === KIND.WALL) && sp(i) < 430;
      for (let i = 1; i < N; i++) {
        if (!cand(i)) continue;
        let j = i; while (j + 1 < N && cand(j + 1)) j++;
        // climbing ticks: moving up or down at almost no horizontal speed with gravity switched off (vz held, not −12/tick)
        let climb = 0; for (let k = Math.max(1, i); k <= j; k++) if (Math.abs(F.vz[k]) > 150 && vh(k) < 80 && Math.abs(F.vz[k] - F.vz[k - 1]) < 3) climb++;
        if (climb >= 5) {
          for (let k = i; k <= j; k++) T.kind[k] = KIND.LADDER;
          const up = []; let pit = [], side = 0, fwd = 0, n = 0, top = i;
          for (let k = Math.max(1, i); k <= j; k++) if (Math.abs(F.vz[k]) > 150 && vh(k) < 80 && Math.abs(F.vz[k] - F.vz[k - 1]) < 3) { up.push(Math.abs(F.vz[k])); pit.push(F.pitch[k]); n++; if (F.buttons[k] & IN.FORWARD) fwd++; if (F.buttons[k] & (IN.MOVELEFT | IN.MOVERIGHT)) side++; top = k; }
          up.sort((x, y) => x - y); pit.sort((x, y) => x - y);
          // where you faced: the ladder's normal comes from the grab (a wall tick); fast climbs face ~55–65° off the ladder,
          // turned away from the strafe key (A held: look right of it; D held: look left of it)
          let into = NaN; for (let k = Math.max(1, i - 2); k <= Math.min(j, i + 3); k++) if (T.kind0[k] === KIND.WALL && Math.abs(T.nz[k]) < 0.1) { into = Math.atan2(-T.ny[k], -T.nx[k]) * 180 / Math.PI; break; }
          const offs = []; let aK = 0, dK = 0;
          for (let k = i; k <= j; k++) if (F.vz[k] > 150 && vh(k) < 80) { if (isFinite(into)) offs.push(wrap180(F.yaw[k] - into)); if (F.buttons[k] & IN.MOVELEFT) aK++; if (F.buttons[k] & IN.MOVERIGHT) dK++; }
          offs.sort((x, y) => x - y);
          const out = Math.min(N - 1, j + 1);
          let jumped = false; for (let k = Math.max(i, j - 3); k <= Math.min(N - 1, out + 1); k++) if (F.buttons[k] & IN.JUMP) jumped = true;
          ladders.push({ a: i, b: j, out, up: F.vz[top] >= 0, yawOff: offs.length ? offs[offs.length >> 1] : NaN, key: aK >= dK ? 'A' : 'D', climbTicks: n, climbRate: up[up.length >> 1], climbAvg: (F.z[top] - F.z[i]) / Math.max(dt, (top - i) * dt), pitch: pit[pit.length >> 1], fwdShare: fwd / n, sideShare: side / n,
            topI: top, exitTicks: j - top, leaveVh: vh(out), leaveVz: F.vz[out], jumped, dz: F.z[out] - F.z[i] });
        }
        i = j;
      }
    }
    // Trigger bhops (KSF's autobhop zones): landing and jump in the same tick, so it never shows as on the ground; the
    // vertical speed snaps up to a jump. It's a hop, not a collision.
    for (let i = 1; i < N; i++) if (T.kind[i] === KIND.OTHER && F.vz[i - 1] <= 20 && F.vz[i] - F.vz[i - 1] > 150 && F.vz[i] > 240 && F.vz[i] < 320) T.kind[i] = KIND.GROUND;

    // ---------------- speed losses (wall hits, multi-plane, teleports) ----------------
    // Walkable surfaces (slopes and floors, nz ≥ 0.7) are not collisions: on KSF they're part of the map (slopes to land
    // on, autobhop zones to hop through). They're collected as landings below, to judge how well they were used.
    const losses = [];
    for (let i = 1; i < N; i++) {
      const k = T.kind[i];
      const dv = T.spd3[i] - T.spd3[i - 1];
      if (k === KIND.TELEPORT) { losses.push({ i, t: T.t[i], kind: 'Teleport', dv, v0: T.spd3[i - 1], v1: T.spd3[i], dE: T.dEtot[i] }); continue; }
      if (k === KIND.WALL || k === KIND.CEIL || k === KIND.OTHER) {
        const speedLoss = Math.sqrt(Math.max(0, 2 * (-T.dEclip[i]) + T.spd3[i] ** 2)) - T.spd3[i];
        if ((k === KIND.OTHER && (T.sub[i] === 2 || Math.abs(dv) > 3 || T.sub[i]===3)) || (k !== KIND.OTHER && speedLoss > 15)) {
          losses.push({ i, t: T.t[i], kind: k === KIND.OTHER ? SUB_NAMES[T.sub[i]] : KIND_NAMES[k] + (k === KIND.RAMP ? ' (hard hit)' : ''), dv, v0: T.spd3[i - 1], v1: T.spd3[i], dE: k === KIND.OTHER ? T.dEtot[i] : T.dEclip[i], speedLoss });
        }
      }
    }
    // merge consecutive same-kind loss ticks
    const lossesM = [];
    for (const l of losses) {
      const p = lossesM[lossesM.length - 1];
      if (p && p.kind === l.kind && l.i - p.i2 <= 2) { p.i2 = l.i; p.v1 = l.v1; p.dE += l.dE; p.ticks++; }
      else lossesM.push(Object.assign({ i2: l.i, ticks: 1 }, l));
    }

    // Energy in speed units: the speed you would have if all your height above the run's lowest touched surface turned into
    // speed, √(v² + 2g·(z − zRef)). Being higher with less speed can be worth as much as being lower and faster; this says how much.
    let zRef = Infinity;
    for (let i = Math.max(0, startI); i <= Math.min(N - 1, endI); i++) { const k = T.kind[i]; if ((k === KIND.RAMP || k === KIND.GROUND || k === KIND.FLOOR) && F.z[i] < zRef) zRef = F.z[i]; }
    if (!isFinite(zRef)) { zRef = Infinity; for (let i = 0; i < N; i++) if (F.z[i] < zRef) zRef = F.z[i]; }
    T.Eu = new Float32Array(N);
    for (let i = 0; i < N; i++) T.Eu[i] = Math.sqrt(Math.max(0, T.spd3[i] * T.spd3[i] + 2 * g * (F.z[i] - zRef)));
    // KSF's in-game energy (ksf.surf replay viewer, SurfTimer HUD): height-equivalent energy in units,
    // v²/2g + (z − z₀), z₀ = height at the zone exit, reset at each jump/bhop (jump pressed while on the ground).
    // Matches ksf.surf tick for tick (surf_lovetunnel: 141 at the exit, 111 at the bottom of the first ramp).
    T.Ek = new Float32Array(N);
    for (let i = 0, zj = F.z[0]; i < N; i++) {
      const k = T.kind[i], kp = i ? T.kind[i - 1] : k;
      if (i <= startI || ((kp === KIND.GROUND || kp === KIND.FLOOR) && k === KIND.AIR && (F.buttons[i] & IN.JUMP || F.buttons[i - 1] & IN.JUMP))) zj = F.z[i];
      T.Ek[i] = T.spd3[i] * T.spd3[i] / (2 * g) + F.z[i] - zj;
    }
    // under sv_maxvelocity no speed beyond √2·cap can be held horizontally: energy above that only helps while it stays height
    const capCeil = opt.maxvel > 0 ? opt.maxvel * Math.SQRT2 : Infinity;
    // ---------------- landings on slopes and floors (map features, not collisions) ----------------
    // One entry per contact: from the first tick on the surface to the tick you leave it.
    const landings = [];
    for (let i = Math.max(1, startI + 1); i <= Math.min(N - 1, endI); i++) {
      const k = T.kind[i]; if (k !== KIND.FLOOR && k !== KIND.GROUND) continue;
      const pk = T.kind[i - 1]; if (pk === KIND.FLOOR || pk === KIND.GROUND || pk === KIND.TELEPORT) continue;
      let j = i, nz = 0, nx = 0, ny = 0, ground = 0, clip = 0, groundE = 0;
      while (j <= Math.min(N - 1, endI) && (T.kind[j] === KIND.FLOOR || T.kind[j] === KIND.GROUND)) {
        if (T.nz[j] > 0.69 && (nz === 0 || T.nz[j] < nz)) { nz = T.nz[j]; nx = T.nx[j]; ny = T.ny[j]; }
        // FLOOR = sliding along it (no friction, ridden like a ramp); GROUND = standing on it (friction)
        if (T.kind[j] === KIND.FLOOR) clip += T.dEclip[j]; else { ground++; if (j > i) groundE += T.dEtot[j]; }
        j++;
      }
      const out = Math.min(N - 1, j);
      if (T.kind[out] === KIND.TELEPORT) { i = j; continue; }
      let jumped = false; for (let q = i - 3; q <= out; q++) if (q >= 0 && F.buttons[q] & IN.JUMP) jumped = true;
      const vz0 = F.vz[i - 1], vh0 = Math.hypot(F.vx[i - 1], F.vy[i - 1]);
      // the part of the incoming velocity pointing into the surface is always lost on contact (flat floor: all of vz);
      // what's left along the surface is what a perfect touch keeps
      const n0 = nz ? [nx, ny, nz] : [0, 0, 1], into = F.vx[i - 1] * n0[0] + F.vy[i - 1] * n0[1] + vz0 * n0[2];
      const vPlane = Math.sqrt(Math.max(0, T.spd3[i - 1] ** 2 - Math.min(0, into) ** 2));
      landings.push({ i, i2: out - 1, out, ticks: out - i, ground, jumped, nz: nz || 1, slopeDeg: Math.acos(Math.min(1, nz || 1)) * 180 / Math.PI,
        v0: T.spd3[i - 1], vLand: T.spd3[i], vOut: T.spd3[out], vh0, vz0, fallDeg: Math.atan2(-vz0, vh0) * 180 / Math.PI, vPlane, clip, groundE, eK0: T.Ek[i - 1], eK1: T.Ek[out] });
      i = j;
    }

    const res = { rec, opt, T, landings, ladders, maxvel: opt.maxvel, zRef, capCeil, staged: stagedLog, segments, stages, strafes, ramps: rampsF, losses: lossesM, startI, endI, yawUnit, KIND, KIND_NAMES };
    res.stats = (a, b) => segStats(res, a, b);
    return res;
  }

  // shared per-range accumulation (ticks a..b inclusive)
  function accumulate(T, a, b) {
    const o = { syncY: 0, syncN: 0, eAcc: 0, eClip: 0, eOpt: 0, act: 0, gainV: 0, optV: 0, wastedV: 0, steerV: 0, airGainV: 0, airOptV: 0, airWasteV: 0, airUseV: 0,
      rampGainV: 0, rampOptV: 0, rampWasteV: 0, winY: 0, winN: 0, devAbs: 0, devN: 0, over: 0, under: 0, yawR: [], mouse: 0, overlap: 0, fwd: 0, ramp: 0, air: 0, steerT: 0, ticks: 0 };
    for (let i = Math.max(1, a); i <= b; i++) {
      o.ticks++;
      const k = T.kind[i];
      if (T.sync[i]) { o.syncN++; if (T.sync[i] > 0) o.syncY++; }
      o.eAcc += T.dEacc[i]; o.eClip += T.dEclip[i];
      if (k === 1) o.ramp++; else if (k === 0) o.air++;
      if (!isNaN(T.eff[i])) {
        o.eOpt += T.dEopt[i]; o.act += T.act[i]; o.gainV += T.gainV[i]; o.optV += T.optV[i]; o.wastedV += T.wastedV[i];
        if (k === 0) { o.airGainV += T.gainV[i]; o.airOptV += T.optV[i]; o.airWasteV += T.wastedV[i]; o.airUseV += Math.max(0, Math.min(T.gainV[i], T.optV[i])); }
        else { o.rampGainV += T.gainV[i]; o.rampOptV += T.optV[i]; o.rampWasteV += T.wastedV[i]; }
        o.winN++; if (T.inWin[i] > 0) o.winY++;
        if (k === 0) { o.devAbs += Math.abs(T.angDev[i]); o.devN++; if (T.angDev[i] > 0) o.over++; else o.under++; }
      } else if (T.steer[i]) { o.steerT++; o.steerV += T.wastedV[i]; }
      if (!isNaN(T.yawRatio[i])) o.yawR.push(T.yawRatio[i]);
      o.mouse += Math.abs(T.mouse[i]); o.overlap += T.overlap[i]; if (T.fmE[i] !== 0 && k !== 2) o.fwd++;
    }
    o.yawR.sort((x, y) => x - y);
    o.yawRatio = o.yawR.length ? o.yawR[o.yawR.length >> 1] : NaN; delete o.yawR;
    o.sync = o.syncN ? o.syncY / o.syncN : NaN;
    o.accuracy = o.winN ? o.winY / o.winN : NaN;            // % of gain-possible ticks that actually gained
    o.angDev = o.devN ? o.devAbs / o.devN : NaN;            // mean |angle error| in air (deg)
    o.overPct = o.devN ? o.over / o.devN : NaN;
    o.eff = o.optV > 0 ? o.gainV / o.optV : NaN;            // speed actually gained from input / best possible
    o.airEff = o.airOptV > 0 ? o.airUseV / o.airOptV : NaN;        // share of the possible air-strafe gain taken (0–100%)
    o.airNet = o.airOptV > 0 ? o.airGainV / o.airOptV : NaN;        // net, including speed spent turning
    o.rampPct = o.ticks ? o.ramp / o.ticks : 0;
    return o;
  }

  function segStats(R, a, b) {
    const T = R.T, F = R.rec.frames;
    const s = Object.assign({ a, b, time: (b - a) * R.opt.dt }, accumulate(T, a + 1, b));
    let spdSum = 0, maxSpd = 0, maxSpd3 = 0, dead = 0, airT = 0;
    const kc = new Array(9).fill(0);
    const budget = { gravity: 0, airGain: 0, rampGain: 0, push: 0, boarding: 0, riding: 0, steer: 0, cap: 0, teleport: 0, ladder: 0,
      slam: 0, seam: 0, wall: 0, floor: 0, ground: 0, airErr: 0, rampErr: 0, other: 0 };
    for (let i = a + 1; i <= b; i++) {
      spdSum += T.spd[i]; if (T.spd[i] > maxSpd) maxSpd = T.spd[i]; if (T.spd3[i] > maxSpd3) maxSpd3 = T.spd3[i];
      const k = T.kind[i]; kc[k]++;
      const dz = F.z[i] - F.z[i - 1], dKE = T.dEtot[i] - R.opt.gravity * dz;
      if (k === 6) { budget.teleport += dKE; continue; }
      if (k === 8) { budget.ladder += dKE; continue; }   // on a ladder your keys set the velocity directly
      if (k === 2) { budget.ground += dKE; continue; }
      budget.gravity += -R.opt.gravity * dz;
      let inputE = 0;
      if (k === 0) inputE = T.dEacc[i];
      else if (k === 1 && (!isNaN(T.eff[i]) || T.steer[i])) inputE = T.act[i];
      if (k === 0) { if (inputE >= 0) budget.airGain += inputE; else budget.airErr += inputE; }
      else if (k === 1) { if (T.steer[i]) budget.steer += inputE; else if (inputE >= 0) budget.rampGain += inputE; else budget.rampErr += inputE; }
      let rest = dKE - (-R.opt.gravity * dz) - inputE;
      if (T.capped[i]) { budget.cap += T.capE[i]; rest -= T.capE[i]; }
      if (k === 0) budget.other += rest;
      else if (k === 1) {
        if (T.board[i]) { const sl = Math.min(T.slamE[i], Math.max(0, -rest)); budget.slam -= sl; budget.boarding += rest + sl; }
        else budget.riding += rest;
      }
      else if (k === 3 || k === 7) budget.wall += rest;
      else if (k === 4) budget.floor += rest;
      else if (k === 5) { if (T.sub[i] === 2) budget.push += rest; else budget.seam += rest; }
      if (k !== 2) { airT++; if (T.smE[i] === 0 && T.fmE[i] === 0) dead++; }
    }
    const n = Math.max(1, b - a);
    Object.assign(s, {
      avgSpd: spdSum / n, maxSpd, maxSpd3, v0: T.spd[a], v1: T.spd[b], kindCounts: kc, budget, dead, airTicks: airT,
      dE: T.E[b] - T.E[a], dKE: 0.5 * (T.spd3[b] ** 2 - T.spd3[a] ** 2), dist: T.dist[b] - T.dist[a], dz: F.z[b] - F.z[a],
      strafes: R.strafes.filter(x => x.a >= a && x.b <= b), ramps: R.ramps.filter(x => x.a >= a && x.b <= b), losses: R.losses.filter(x => x.i >= a && x.i <= b)
    });
    return s;
  }

  // a map's sv_maxvelocity shows up as an axis value repeated exactly at a round-ish number
  function detectMaxvel(rec) {
    const F = rec.frames, cnt = new Map();
    const add = v => { const a = Math.abs(v); if (a >= 2000 && Number.isInteger(a)) cnt.set(a, (cnt.get(a) || 0) + 1); };
    for (let i = 0; i < rec.n; i++) { add(F.vx[i]); add(F.vy[i]); add(F.vz[i]); }
    let best = 0, bc = 2; for (const [v, c] of cnt) if (c > bc) { best = v; bc = c; }
    return best;
  }

  // compact per-run record used for percentile rankings (identical to the scraper used to build refdata.js)
  function summarize(R) {
    const T = R.T, a = R.startI + 1, b = R.endI;
    let syY = 0, syN = 0, wY = 0, wN = 0, dev = 0, dN = 0, gA = 0, oA = 0, uA = 0, spd = 0, top = 0, dead = 0, yr = [];
    let slamE = 0, seamE = 0, wallE = 0, airErr = 0, rampErr = 0, ux = 0, uxMax = 0;
    const F = R.rec.frames, g = R.opt.gravity;
    for (let i = a; i <= b; i++) {
      const k = (T.kind0 || T.kind)[i]; spd += T.spd[i]; if (T.spd3[i] > top) top = T.spd3[i];
      // integrity: free-air speed gain that gravity, air strafing and the speed cap can't explain (speed hacks, mid-air teleports)
      if (k === 0 && i > 0) {
        const dz = F.z[i] - F.z[i - 1], rest = T.dEtot[i] - g * dz - T.dEacc[i] - (T.capped[i] ? T.capE[i] : 0);
        const dv = rest / Math.max(50, T.spd3[i]);
        if (dv > uxMax) uxMax = dv;
        if (dv > 25) ux++;
      }
      if (T.sync[i]) { syN++; if (T.sync[i] > 0) syY++; }
      if (!isNaN(T.eff[i])) { wN++; if (T.inWin[i] > 0) wY++; if (k === 0) { dev += Math.abs(T.angDev[i]); dN++; gA += T.gainV[i]; oA += T.optV[i]; uA += Math.max(0, Math.min(T.gainV[i], T.optV[i])); } }
      if (!isNaN(T.yawRatio[i])) yr.push(T.yawRatio[i]);
      if (k !== 2 && k !== 6 && T.smE[i] === 0 && T.fmE[i] === 0) dead++;
      if (k === 0 && T.dEacc[i] < 0) airErr += T.dEacc[i];
      if (k === 1 && !isNaN(T.eff[i]) && T.act[i] < 0) rampErr += T.act[i];
      if (T.board[i]) slamE += T.slamE[i];
      if (k === 5 && T.sub[i] !== 2) seamE += Math.min(0, T.dEtot[i]);
      if (k === 3 || k === 7 || k === 4) wallE += T.dEclip[i];
    }
    yr.sort((x, y) => x - y);
    const boards = R.ramps.filter(r => !r.reboard && r.a >= R.startI && r.b <= R.endI); const imp = boards.map(r => r.impact).sort((x, y) => x - y);
    const strafes = R.strafes.filter(s => s.a >= R.startI && s.b <= R.endI).length;
    const r1 = v => Math.round(v * 10) / 10, r3 = v => Math.round(v * 1000) / 1000, n = Math.max(1, b - a + 1);
    return { v: SUMMARY_VERSION, ux, uxMax: Math.round(uxMax), ticks: R.endI - R.startI, maxvel: R.maxvel, zones: R.stages.map(z => [z.b - z.a, Math.round(R.T.spd[z.a])]),
      sync: r3(syY / Math.max(1, syN)), acc: r3(wY / Math.max(1, wN)), airEff: oA > 0 ? r3(uA / oA) : null, airNet: oA > 0 ? r3(gA / oA) : null, angDev: dN ? r3(dev / dN) : null, yaw: yr.length ? r3(yr[yr.length >> 1]) : null,
      avg: Math.round(spd / n), top: Math.round(top), strafes, sps: r1(strafes / (n * R.opt.dt)), boards: boards.length, impMed: imp.length ? r1(imp[imp.length >> 1]) : null,
      slams: boards.filter(r => r.slam).length, lostE: Math.round(-(-slamE + seamE + wallE + airErr + rampErr) / 1000), dead };
  }

  // align run B to run A by nearest point along A's path (for compare / delta-time)
  function alignRuns(RA, RB) {
    const FA = RA.rec.frames, FB = RB.rec.frames;
    const a0 = RA.startI, a1 = RA.endI, b0 = RB.startI, b1 = RB.endI;
    const out = new Float32Array(a1 - a0 + 1).fill(NaN);
    let j = b0;
    for (let i = a0; i <= a1; i++) {
      let best = Infinity, bj = j;
      for (let k = j; k <= Math.min(b1, j + 120); k++) {
        const d = (FA.x[i] - FB.x[k]) ** 2 + (FA.y[i] - FB.y[k]) ** 2 + (FA.z[i] - FB.z[k]) ** 2;
        if (d < best) { best = d; bj = k; }
      }
      if (Math.sqrt(best) < 600) { j = bj; out[i - a0] = (bj - b0) - (i - a0); }
    }
    return out; // ticks B is behind (+) / ahead (-) at each tick of A
  }

  const api = { SUMMARY_VERSION, SUB_NAMES, summarize, detectMaxvel, parse, analyze, segStats, alignRuns, IN, KIND, KIND_NAMES, wrap180, parseFilename };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.KSF = api;
})(typeof window !== 'undefined' ? window : globalThis);
