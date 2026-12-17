// Pure deterministic city-generation logic (no Three.js) — unit-tested in Node.
export const PITCH_X = 112;   // avenue centre to avenue centre (m)
export const PITCH_Z = 72;    // cross-street centre to centre (m)
export const BLOCK_W = 90;    // block width  (x), avenue is 22 m wide
export const BLOCK_D = 56;    // block depth  (z), cross street is 16 m wide
export const SIDEWALK = 3.5;  // building fronts inset this far from block edge

// Integer hash of a block coordinate + salt -> uint32. Same block, same city, forever.
export function hash2(x, z, salt = 0) {
  let h = (x | 0) * 374761393 + (z | 0) * 668265263 + (salt | 0) * 2246822519;
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}
export function rngFor(x, z, salt = 0) {
  let a = hash2(x, z, salt) || 1;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function pickWeighted(rng, items) {
  let total = 0; for (const it of items) total += it.weight;
  let r = rng() * total;
  for (const it of items) { r -= it.weight; if (r <= 0) return it; }
  return items[items.length - 1];
}

// Mild height variation only: windows must not visibly stretch.
export function mildScaleH(rng, m) {
  return m.h > 80 ? 0.96 + rng() * 0.09 : 0.94 + rng() * 0.14; // tall 0.96-1.05, else 0.94-1.08
}

// Fill a street-wall run of `length` metres with models. Corner models are
// pinned at both ends when `cornerPool` is given. The sequence is chosen so
// the exact-closure fit scale (length / sum of widths) stays within
// 0.92-1.08 (windows not visibly squeezed/stretched), and no model repeats
// immediately (including against the pinned corners). Returns
// [{model, offset, width, scaleW, scaleH}], offset = centre along the run
// from the run start. Deterministic for a given rng stream.
//
// Method: randomized weighted greedy trials with lookahead (candidates that
// would overshoot the fit window are excluded; near the end of the run the
// pick is biased toward widths that finish the run). The first trial landing
// in the comfortable fit band is accepted (preserves weighted variety);
// otherwise the best-fitting trial wins.
export function fillWall(rng, length, wallPool, cornerPool = null) {
  const minSum = length / 1.08, maxSum = length / 0.92; // fit window
  const endWidths = cornerPool ? cornerPool.map(m => m.w) : [0];
  const minEnd = Math.min(...endWidths);
  let best = null;
  for (let trial = 0; trial < 48; trial++) {
    const seq = [];
    if (cornerPool) seq.push(pickWeighted(rng, cornerPool));
    let sum = seq.reduce((s, m) => s + m.w, 0);
    let guard = 0;
    while (guard++ < 24) {
      const remaining = length - sum - (cornerPool ? 16 : 0); // ~expected end corner
      if (seq.length && remaining <= 2.5) break;
      // Candidates: no immediate repeat, and even with the narrowest end
      // corner the total must stay inside the fit window's upper sum.
      let cands = wallPool.filter(m =>
        m.id !== (seq[seq.length - 1] || {}).id && sum + m.w + minEnd <= maxSum);
      if (!cands.length) break;
      // If stopping now (plus best end corner) already fits comfortably and
      // another building would likely overshoot, stop.
      if (seq.length > (cornerPool ? 1 : 0) && remaining < 5 &&
          endWidths.some(w => sum + w >= minSum && sum + w <= maxSum)) break;
      const items = cands.map(m => {
        let weight = m.weight;
        // Lookahead bias as the run closes: prefer widths near `remaining`,
        // and widths that leave a fillable remainder (>= smallest model or ~0).
        if (remaining < 30) {
          const left = remaining - m.w;
          weight *= Math.exp(-Math.abs(left) / 9);
          if (left > 2.5 && left < 5.5) weight *= 0.25; // unfillable sliver
        }
        return { ...m, weight, _m: m };
      });
      const m = pickWeighted(rng, items)._m;
      seq.push(m); sum += m.w;
      if (sum + minEnd >= minSum && remaining - m.w <= 2.5) break;
    }
    if (cornerPool) {
      // End corner: != previous model, chosen to land the fit closest to 1
      // (weighted jitter so both corner models keep appearing).
      const prevId = seq[seq.length - 1].id;
      const options = cornerPool.filter(m => m.id !== prevId);
      const scored = options.map(m => ({
        m, score: Math.abs(Math.log(length / (sum + m.w))) - rng() * 0.012 * m.weight,
      })).sort((a, b) => a.score - b.score);
      seq.push(scored[0].m); sum += scored[0].m.w;
    }
    const fit = length / sum;
    const score = Math.abs(Math.log(fit));
    if (!best || score < best.score) best = { seq, fit, score };
    if (fit >= 0.94 && fit <= 1.06) { best = { seq, fit, score }; break; }
  }
  const { seq, fit } = best;
  const out = [];
  let cursor = 0;
  for (const m of seq) {
    const w = m.w * fit;
    out.push({ model: m, offset: cursor + w / 2, width: w, scaleW: fit, scaleH: mildScaleH(rng, m) });
    cursor += w;
  }
  return out;
}

// Corner GLBs are asymmetric in local x: bounds x[-7.01,6.02] (w120) and
// x[-10.01,9.02] (w180), i.e. the bounds centre sits at cx=-0.495, not 0.
// All other models are centred. Placements shift by the rotated offset so
// the building's world x-extent exactly fills its wall slot (no 0.5 m gap on
// one side / overlap on the other, side facade flush with the avenue wall).
export const MODEL_CENTRE_X = {
  nyc_corner12_beaux_l_w120_now: -0.495,
  nyc_corner_beaux_l_w180_now: -0.495,
};

// Plan one block: building placements in block-local metres.
// Each: {model, x, z, rotY, scaleW, scaleD, scaleH} with +Z front facing its street.
// rotY 0 = faces +Z (south street), PI = faces -Z, PI/2 = faces +X (east avenue),
// -PI/2 = faces -X (west avenue).
//
// Depth rules (v2.2): never squash depth below 0.9 — pick models that fit.
// South/north walls: effective depth capped at 24 m (front z=24.5, so backs
// stay at z>=0.5 and opposite walls never intersect), pool filtered to
// d <= 24/0.9 = 26.7. That excludes the deep models (artdeco 28.2, civic 29,
// construction 28, glass 28.5/30, warehouse 37.65) from S/N walls; they
// appear on the avenue walls instead (below), so all 20 models still place.
// Avenue walls: the visible gap between corner buildings is only 13 m
// (z -6.5..6.5), too narrow for any model at scaleW>=0.92 except two, so
// the avenue building is a single wide/deep model centred on the gap with
// its facade recessed 0.25 m behind the corner side facades; its flanks
// pass behind the corner buildings (hidden), the centre 13 m reads as the
// avenue street wall. Depth cap 34.7 with pool d <= 34.7/0.92 (warehouse
// 37.65 fits at scaleD 0.92), scaleW 0.92-1.08.
export function planBlock(bx, bz, models) {
  const wall = models.filter(m => m.role === 'wall');
  const corner = models.filter(m => m.role === 'corner');
  const frontX = BLOCK_W / 2 - SIDEWALK;  // 41.5
  const frontZ = BLOCK_D / 2 - SIDEWALK;  // 24.5
  const out = [];
  const depthScale = (m, cap) => Math.min(1, cap / m.d);

  // South (+Z) and north (-Z) walls, corners pinned at both ends.
  const snPool = wall.filter(m => m.d <= 24 / 0.9);
  for (const side of [1, -1]) {
    const rng = rngFor(bx, bz, side > 0 ? 11 : 22);
    const run = fillWall(rng, frontX * 2, snPool, corner);
    const rotY = side > 0 ? 0 : Math.PI;
    for (const p of run) {
      const sd = depthScale(p.model, 24);
      const d = p.model.d * sd;
      const cx = MODEL_CENTRE_X[p.model.id] || 0;
      out.push({
        model: p.model,
        // Slot centre minus the rotated centre-offset: local +x maps to
        // world +x*cos(rotY), so the shift flips sign on the north wall.
        x: -frontX + p.offset - Math.cos(rotY) * cx * p.scaleW,
        z: side * (frontZ - d / 2),
        rotY,
        scaleW: p.scaleW, scaleD: sd, scaleH: p.scaleH,
      });
    }
  }
  // East (+X) and west (-X) avenue walls: one wide/deep building centred on
  // the 13 m gap between the corner buildings, facade recessed 0.25 m.
  const avePool = wall.filter(m => m.w >= 12 && m.d <= 34.7 / 0.92);
  for (const side of [1, -1]) {
    const rng = rngFor(bx, bz, side > 0 ? 33 : 44);
    const m = pickWeighted(rng, avePool);
    const sd = depthScale(m, 34.7);
    const d = m.d * sd;
    // Narrow avenue models scale up to fill the 13 m gap; wide ones keep a
    // near-1 scale and tuck their flanks behind the corners.
    const scaleW = m.w < 13.5
      ? Math.max(0.92, Math.min(1.08, 13 / m.w))
      : 0.94 + rng() * 0.08;
    out.push({
      model: m,
      x: side * (frontX - 0.25 - d / 2),
      z: 0,
      rotY: side > 0 ? Math.PI / 2 : -Math.PI / 2,
      scaleW, scaleD: sd, scaleH: mildScaleH(rng, m),
    });
  }
  // Occasional ticket-booth kiosk on a sidewalk corner. Uniform 0.72 (was
  // scaleW 0.55, visibly squashed): 6.34 m along the avenue, 3.47 m deep,
  // fitting the 3.5 m sidewalk (x extent 41.51..44.99).
  const krng = rngFor(bx, bz, 55);
  if (krng() < 0.22) {
    const kiosk = models.find(m => m.role === 'kiosk');
    const sx = krng() < 0.5 ? 1 : -1, sz = krng() < 0.5 ? 1 : -1;
    out.push({
      model: kiosk,
      x: sx * (BLOCK_W / 2 - 1.75), z: sz * (BLOCK_D / 2 - 8 - krng() * 10),
      rotY: sx > 0 ? Math.PI / 2 : -Math.PI / 2,
      scaleW: 0.72, scaleD: 0.72, scaleH: 0.72,
    });
  }
  return out;
}

// Street naming that grows forever. Spawn intersection is 5th Ave & W 34th St.
export function ordinal(n) {
  const a = Math.abs(n), s = ['th', 'st', 'nd', 'rd'], v = a % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
export function streetNames(x, z) {
  const aveIdx = Math.round((x - (BLOCK_W / 2 + 11)) / PITCH_X);
  const stIdx = Math.round((z - (BLOCK_D / 2 + 8)) / PITCH_Z);
  const ave = 5 + aveIdx;
  const st = 34 - stIdx; // walking north (-z) numbers go up, like Manhattan
  const ew = aveIdx > 0 ? 'E' : 'W';
  return { avenue: `${ordinal(ave)} Ave`, street: `${ew} ${ordinal(st)} St`, aveIdx, stIdx };
}
export function blockOf(x, z) {
  return { bx: Math.floor((x + PITCH_X / 2) / PITCH_X), bz: Math.floor((z + PITCH_Z / 2) / PITCH_Z) };
}
export function onSidewalk(x, z) {
  const { bx, bz } = blockOf(x, z);
  const lx = x - bx * PITCH_X, lz = z - bz * PITCH_Z;
  return Math.abs(lx) <= BLOCK_W / 2 && Math.abs(lz) <= BLOCK_D / 2;
}

// Crosswalks for the SE intersection of a chunk (avenue centre x=56, street
// centre z=36 in block-local metres). Each crosswalk sits OUTSIDE the
// intersection box, in the road segment it crosses, so the four can never
// overlap each other at the corners (v2.0 painted all four inside the
// intersection texture and the corner stripes merged). w/d are the final
// x/z extents; 'ns' crosses the avenue (walk along z), 'ew' crosses the
// cross street (walk along x).
export function crosswalkRects() {
  const cx = BLOCK_W / 2 + 11, cz = BLOCK_D / 2 + 8; // intersection centre
  const aveW = PITCH_X - BLOCK_W, stW = PITCH_Z - BLOCK_D; // 22, 16
  const band = 3, gap = 0.4, margin = 1;
  const dz = stW / 2 + gap + band / 2, dx = aveW / 2 + gap + band / 2;
  return [
    { x: cx, z: cz - dz, w: aveW - 2 * margin, d: band, dir: 'ns' },
    { x: cx, z: cz + dz, w: aveW - 2 * margin, d: band, dir: 'ns' },
    { x: cx - dx, z: cz, w: band, d: stW - 2 * margin, dir: 'ew' },
    { x: cx + dx, z: cz, w: band, d: stW - 2 * margin, dir: 'ew' },
  ];
}

// ---------- v2.1 pure logic ----------
export function rectsOverlap(a, b) {
  return Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.z - b.z) * 2 < a.d + b.d;
}

// Transform model-local footprint rects into world rects for a placement.
// Rotations are cardinal, so rects stay axis-aligned.
export function worldFootprint(rects, cx, cz, rotY, scaleW, scaleD, inset = 0.22) {
  const out = [];
  for (const [x1, z1, x2, z2] of rects) {
    let pts = [[x1, z1], [x2, z1], [x1, z2], [x2, z2]].map(([x, z]) => {
      x *= scaleW; z *= scaleD;
      const c = Math.cos(rotY), s = Math.sin(rotY);
      return [cx + x * c + z * s, cz - x * s + z * c];
    });
    const xs = pts.map(p => p[0]), zs = pts.map(p => p[1]);
    const r = { minX: Math.min(...xs) + inset, maxX: Math.max(...xs) - inset,
                minZ: Math.min(...zs) + inset, maxZ: Math.max(...zs) - inset };
    if (r.maxX > r.minX && r.maxZ > r.minZ) out.push(r);
  }
  return out;
}
// Circle (player) vs footprint rects: returns pushout vector or null.
// Push along the smallest penetration axis so movement slides along walls.
export function circlePushout(x, z, radius, rects) {
  let best = null;
  for (const r of rects) {
    const nx = Math.max(r.minX, Math.min(x, r.maxX));
    const nz = Math.max(r.minZ, Math.min(z, r.maxZ));
    const dx = x - nx, dz = z - nz, d2 = dx * dx + dz * dz;
    if (d2 >= radius * radius) continue;
    if (d2 > 1e-9) {
      const d = Math.sqrt(d2), push = radius - d;
      const cand = { x: dx / d * push, z: dz / d * push, mag: push };
      if (!best || cand.mag > best.mag) best = cand;
    } else { // centre inside rect: exit via nearest edge
      const opts = [
        { x: r.minX - radius - x, z: 0 }, { x: r.maxX + radius - x, z: 0 },
        { x: 0, z: r.minZ - radius - z }, { x: 0, z: r.maxZ + radius - z }];
      opts.sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
      const cand = { ...opts[0], mag: Math.hypot(opts[0].x, opts[0].z) };
      if (!best || cand.mag > best.mag) best = cand;
    }
  }
  return best;
}

// Traffic lights: 24 s cycle. Avenue green 0-10, yellow 10-12, all-red 12-13,
// street green 13-21, yellow 21-23, all-red 23-24. Offset per intersection.
export function lightState(t, ix, iz) {
  const ph = ((t + ((ix * 7 + iz * 13) % 5)) % 24 + 24) % 24;
  if (ph < 10) return { avenue: 'green', street: 'red' };
  if (ph < 12) return { avenue: 'yellow', street: 'red' };
  if (ph < 13) return { avenue: 'red', street: 'red' };
  if (ph < 21) return { avenue: 'red', street: 'green' };
  if (ph < 23) return { avenue: 'red', street: 'yellow' };
  return { avenue: 'red', street: 'red' };
}
// Car desired speed given gap to obstacle ahead (m, Infinity if clear).
// Gap is length-adjusted by the caller so 5.2 m means the same bumper
// spacing for a truck as for a sedan. Braking must start by ~18 m at full
// cruise (14 m/s): the old gap<14 / 0.9 curve rear-ended stopped queues,
// stopping at a 3.0 m centre gap (inside the car ahead).
export function carTargetSpeed(cruise, gap, lightStop) {
  let v = cruise;
  if (gap < 22) v = Math.min(v, Math.max(0, (gap - 5.2) * 1.1));
  if (lightStop !== null && lightStop < 26) v = Math.min(v, Math.max(0, (lightStop - 1.5) * 0.55));
  return v;
}
// Nearest intersection centre, if the car is crossing it now (within
// `window` m along its direction of travel). Turning must key off the
// centre crossing, not radial distance: lane offsets (3.4-7.4 m) exceed
// any sane trigger radius, and the stop-line intersection index flips
// 11-14 m before the centre, so a distance-to-centre test never fires.
export function intersectionAt(x, z, dx, dz, window = 0.9) {
  const ix = Math.round((x - (BLOCK_W / 2 + 11)) / PITCH_X);
  const iz = Math.round((z - (BLOCK_D / 2 + 8)) / PITCH_Z);
  const cx = BLOCK_W / 2 + 11 + ix * PITCH_X;
  const cz = BLOCK_D / 2 + 8 + iz * PITCH_Z;
  const along = (x - cx) * dx + (z - cz) * dz;
  const lat = Math.abs((x - cx) * dz - (z - cz) * dx);
  if (Math.abs(along) > window || lat > 12) return null;
  return { ix, iz, cx, cz };
}
// Deterministic interior choice for a building at world (x,z).
export function interiorIndex(x, z, count) {
  return hash2(Math.round(x * 2), Math.round(z * 2), 4242) % count;
}
