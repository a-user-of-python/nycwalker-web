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

// Fill a street-wall run of `length` metres with models. Corner models are
// pinned at both ends when `corners` is given. Widths are scaled slightly so
// the wall closes exactly with no gaps. Returns [{model, offset, scaleW, scaleH}]
// where offset is the centre along the run, measured from the run start.
export function fillWall(rng, length, wallPool, cornerPool = null) {
  const seq = [];
  if (cornerPool) seq.push(pickWeighted(rng, cornerPool));
  let sum = seq.reduce((s, m) => s + m.w, 0);
  const reserve = cornerPool ? 19 : 0;
  let guard = 0;
  while (sum < length - reserve && guard++ < 40) {
    if (seq.length && length - reserve - sum < 7) break; // close enough; fit-scaling covers it
    const m = pickWeighted(rng, wallPool);
    seq.push(m); sum += m.w;
  }
  if (cornerPool) { const c = pickWeighted(rng, cornerPool); seq.push(c); sum += c.w; }
  const fit = length / sum;
  const out = [];
  let cursor = 0;
  for (const m of seq) {
    const w = m.w * fit;
    const tall = m.h > 80;
    const scaleH = tall ? 0.92 + rng() * 0.16 : 0.88 + rng() * 0.34;
    out.push({ model: m, offset: cursor + w / 2, width: w, scaleW: fit, scaleH });
    cursor += w;
  }
  return out;
}

// Plan one block: building placements in block-local metres.
// Each: {model, x, z, rotY, scaleW, scaleD, scaleH} with +Z front facing its street.
// rotY 0 = faces +Z (south street), PI = faces -Z, PI/2 = faces +X (east avenue),
// -PI/2 = faces -X (west avenue).
export function planBlock(bx, bz, models) {
  const wall = models.filter(m => m.role === 'wall');
  const corner = models.filter(m => m.role === 'corner');
  const narrow = wall.filter(m => m.w <= 15);
  const frontX = BLOCK_W / 2 - SIDEWALK;  // 41.5
  const frontZ = BLOCK_D / 2 - SIDEWALK;  // 24.5
  const out = [];
  const depthScale = (m, cap) => Math.min(1, cap / m.d);

  // South (+Z) and north (-Z) walls, corners pinned at both ends.
  for (const side of [1, -1]) {
    const rng = rngFor(bx, bz, side > 0 ? 11 : 22);
    const run = fillWall(rng, frontX * 2, wall, corner);
    for (const p of run) {
      const sd = depthScale(p.model, 25);
      const d = p.model.d * sd;
      out.push({
        model: p.model,
        x: -frontX + p.offset,
        z: side * (frontZ - d / 2),
        rotY: side > 0 ? 0 : Math.PI,
        scaleW: p.scaleW, scaleD: sd, scaleH: p.scaleH,
      });
    }
  }
  // East (+X) and west (-X) avenue walls: one or two narrow buildings between
  // the corner buildings (which occupy z beyond +/-6.5).
  for (const side of [1, -1]) {
    const rng = rngFor(bx, bz, side > 0 ? 33 : 44);
    const run = fillWall(rng, 13, narrow, null);
    for (const p of run) {
      const sd = depthScale(p.model, 30);
      const d = p.model.d * sd;
      out.push({
        model: p.model,
        x: side * (frontX - d / 2),
        z: -6.5 + p.offset,
        rotY: side > 0 ? Math.PI / 2 : -Math.PI / 2,
        scaleW: p.scaleW, scaleD: sd, scaleH: p.scaleH,
      });
    }
  }
  // Occasional ticket-booth kiosk on a sidewalk corner.
  const krng = rngFor(bx, bz, 55);
  if (krng() < 0.22) {
    const kiosk = models.find(m => m.role === 'kiosk');
    const sx = krng() < 0.5 ? 1 : -1, sz = krng() < 0.5 ? 1 : -1;
    out.push({
      model: kiosk,
      x: sx * (BLOCK_W / 2 - 1.9), z: sz * (BLOCK_D / 2 - 8 - krng() * 10),
      rotY: sx > 0 ? Math.PI / 2 : -Math.PI / 2,
      scaleW: 0.55, scaleD: 0.8, scaleH: 1,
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
export function carTargetSpeed(cruise, gap, lightStop) {
  let v = cruise;
  if (gap < 14) v = Math.min(v, Math.max(0, (gap - 5.2) * 0.9));
  if (lightStop !== null && lightStop < 26) v = Math.min(v, Math.max(0, (lightStop - 1.5) * 0.55));
  return v;
}
// Deterministic interior choice for a building at world (x,z).
export function interiorIndex(x, z, count) {
  return hash2(Math.round(x * 2), Math.round(z * 2), 4242) % count;
}
