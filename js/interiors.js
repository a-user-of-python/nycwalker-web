// 25 procedural interiors. Built on entry into a separate scene (city not
// rendered while inside). Deterministic per building via seed.
//
// v2.2 quality overhaul: every prop is a recognizable, physically supported
// assembly (legged tables/chairs/sofas, framed shelves with books standing
// ON the shelves, wall-mounted or console-standing TVs, flush paintings,
// ceiling-flush lights, pendants on cords). Each builder registers its
// bounding box in `props`: {kind,x,y,z,w,h,d,support,ry[,supportY]} where
// y is the bbox centre, w/d are the world-axis bbox extents, and support is
// 'floor' (bottom ~0) | 'wall' (back face flush to a wall inner face) |
// 'surface' (bottom == supportY) | 'ceiling' (top == room height) |
// 'mounted' (doorway / track pit / rope: supported by structure).
import { rngFor, circlePushout } from './citygen.js';

// name, wall, floor, accent, w, d, height, prop layout key
export const INTERIORS = [
 ['Diner',0xf3e5cf,0x8c3b2e,0xc0392b,16,11,3.4,'diner'],
 ['Bodega',0xe8e3c8,0x6b6f66,0x2e7d32,12,9,3.2,'shop'],
 ['Apartment Lobby',0xd9c9a8,0x5d4a36,0x8c6d3f,14,10,4.2,'lobby'],
 ['Brownstone Living Room',0xe6d7c3,0x6e4f30,0x7a3b2e,11,8,3.6,'living'],
 ['Office',0xdfe6ea,0x4a5560,0x2456a6,18,12,3.4,'office'],
 ['Bank',0xe9e2d0,0x9a938a,0x1e5631,18,12,5,'bank'],
 ['Museum Hall',0xf0ece2,0xb8b0a0,0x555f6e,22,15,6,'museum'],
 ['Library',0xe3d5b8,0x5d4630,0x6d4c2f,18,12,4.5,'library'],
 ['Subway Station',0xcfd8dc,0x3c4043,0xf2b705,24,10,4,'subway'],
 ['Bar',0x4a3428,0x3a2a20,0xb8860b,14,9,3.4,'bar'],
 ['Bakery',0xf7ead2,0xa67c52,0xd2691e,12,9,3.4,'bakery'],
 ['Laundromat',0xdceef2,0x7d8a8f,0x2196f3,14,10,3.4,'laundry'],
 ['Gym',0xd8dde2,0x2f353b,0xe65100,18,12,4.2,'gym'],
 ['Hotel Lobby',0xe8dcc0,0x6d1f2c,0xc9a227,20,14,5.5,'hotel'],
 ['Classroom',0xeef0e2,0x8a7a5f,0x2e5e4e,14,10,3.6,'class'],
 ['Clinic',0xe8f4f4,0xb9cdd1,0x00838f,14,10,3.4,'clinic'],
 ['Bookstore',0xe9dcc3,0x5d4630,0x795548,15,11,3.8,'books'],
 ['Record Shop',0x3a3a44,0x2c2c34,0xe91e63,13,10,3.4,'records'],
 ['Pizzeria',0xf3e0c8,0x8c4a32,0xc62828,13,10,3.4,'pizza'],
 ['Barber Shop',0xece5d8,0x4e4e4e,0x1565c0,11,8,3.4,'barber'],
 ['Garage',0xb9bcbe,0x55585a,0xf2b705,16,12,4.5,'garage'],
 ['Warehouse',0xc9c2b4,0x6e6a62,0xe65100,22,15,6,'warehouse'],
 ['Church',0xefe6d4,0x7a5c3e,0x7b1fa2,16,20,7,'church'],
 ['Theater',0x4a1420,0x5d1020,0xc9a227,20,16,6,'theater'],
 ['Penthouse',0xe8e8ec,0x8a8f98,0x37474f,18,13,4,'penthouse'],
].map(([name,wall,floor,accent,w,d,h,kind])=>({name,wall,floor,accent,w,d,h,kind}));

const NAME_A=['Golden','Blue','Star','Liberty','Empire','Hudson','Metro','Crown','Park','Union','Astor','Harlem','Brooklyn','Queens','Bronx','Village','Central','Grand','Royal','Sunrise'];
const NAME_B=['Star','Moon','Gate','Bridge','Garden','House','Corner','Plaza','Tower','Point'];
export function interiorName(type, seed) {
  const r = rngFor(seed, 17, 9);
  return `${NAME_A[Math.floor(r()*NAME_A.length)]} ${NAME_B[Math.floor(r()*NAME_B.length)]} ${type.name}`;
}

export function buildInterior(THREE, type, seed) {
  const rng = rngFor(seed, 31, 7);
  const g = new THREE.Group();
  const colliders = [];
  const props = [];
  const { w: W, d: D, h: H } = type;
  const accent = type.accent;
  // Optional geometry classes feature-detected: the node test stub only
  // provides Group/Mesh/Box/Cylinder/Icosahedron/MeshStandardMaterial.
  const BoxG = THREE.BoxGeometry, CylG = THREE.CylinderGeometry;
  const SphG = THREE.SphereGeometry || null, ConeG = THREE.ConeGeometry || null;
  const TorG = THREE.TorusGeometry || null, IcoG = THREE.IcosahedronGeometry || BoxG;
  const StdM = THREE.MeshStandardMaterial;
  const pick = a => a[Math.floor(rng() * a.length)];
  const shade = (c, f) => {
    const r = Math.min(255, ((c >> 16) & 255) * f), gg = Math.min(255, ((c >> 8) & 255) * f),
          b = Math.min(255, (c & 255) * f);
    return (r << 16) | (gg << 8) | b;
  };
  const css = c => '#' + c.toString(16).padStart(6, '0');

  // ---- materials (shared cache) + canvas textures (guarded) ----
  const mats = new Map();
  const mat = (c, rough = 0.9, em = 0, ei = 0, op = 1) => {
    const k = [c, rough, em, ei, op].join('/');
    if (!mats.has(k)) {
      const o = { color: c, roughness: rough };
      if (em) { o.emissive = em; o.emissiveIntensity = ei; }
      if (op < 1) { o.transparent = true; o.opacity = op; }
      mats.set(k, new StdM(o));
    }
    return mats.get(k);
  };
  const texCache = new Map();
  const canvasMat = (key, draw, cw = 256, ch = 256, rough = 0.85) => {
    if (texCache.has(key)) return texCache.get(key);
    let m = null;
    try {
      if (THREE.CanvasTexture && typeof document !== 'undefined') {
        const cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
        draw(cv.getContext('2d'), cw, ch);
        const tex = new THREE.CanvasTexture(cv);
        if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
        m = new StdM({ map: tex, roughness: rough });
      }
    } catch (e) { m = null; }
    texCache.set(key, m);
    return m;
  };
  const lines = (ctx, x, y, n, wMax, gap, col, lh = 5) => {
    ctx.fillStyle = col;
    for (let i = 0; i < n; i++) ctx.fillRect(x, y + i * gap, wMax * (0.45 + ((i * 37) % 50) / 90), lh);
  };
  const artMat = (style, c1, c2, text = '') =>
    canvasMat(style + c1 + '/' + c2 + '/' + text, (ctx, cw, ch) => {
      ctx.fillStyle = css(c1); ctx.fillRect(0, 0, cw, ch);
      if (style === 'menu' || style === 'board' || style === 'whiteboard') {
        ctx.fillStyle = css(c2); ctx.fillRect(0, 0, cw, ch * 0.16);
        ctx.fillStyle = '#ffffff'; ctx.font = 'bold 26px sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(text || 'MENU', cw / 2, ch * 0.12);
        const ink = style === 'whiteboard' ? '#33506e' : '#f5eedd';
        lines(ctx, 22, ch * 0.26, 7, cw * 0.55, ch * 0.095, ink, 6);
        lines(ctx, cw * 0.78, ch * 0.26, 7, cw * 0.13, ch * 0.095, ink, 6);
        if (style !== 'menu') { ctx.strokeStyle = ink; ctx.lineWidth = 4;
          ctx.beginPath(); ctx.arc(cw * 0.72, ch * 0.72, 34, 0, 7); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(cw * 0.72, ch * 0.72); ctx.lineTo(cw * 0.72, ch * 0.55); ctx.stroke(); }
      } else if (style === 'map') {
        ctx.fillStyle = '#eef2e8'; ctx.fillRect(0, 0, cw, ch);
        const cols = ['#c0392b', '#2456a6', '#2e7d32', '#f2b705', '#7b1fa2'];
        cols.forEach((col, i) => { ctx.strokeStyle = col; ctx.lineWidth = 9; ctx.beginPath();
          ctx.moveTo(-10, 30 + i * 48); ctx.lineTo(cw * 0.4, 70 + i * 34);
          ctx.lineTo(cw * 0.65, 20 + i * 52); ctx.lineTo(cw + 10, 60 + i * 40); ctx.stroke(); });
        ctx.fillStyle = '#222'; for (let i = 0; i < 14; i++) {
          ctx.beginPath(); ctx.arc(20 + (i * 53) % (cw - 40), 24 + (i * 71) % (ch - 48), 6, 0, 7); ctx.fill(); }
      } else if (style === 'sign' || style === 'exit') {
        ctx.fillStyle = css(c2); ctx.fillRect(8, 8, cw - 16, ch - 16);
        ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center';
        ctx.font = 'bold ' + Math.min(64, Math.floor(cw / Math.max(4, text.length) * 1.5)) + 'px sans-serif';
        ctx.fillText(text, cw / 2, ch / 2 + 22);
      } else if (style === 'tv') {
        const gr = ctx.createLinearGradient(0, 0, 0, ch);
        gr.addColorStop(0, css(c1)); gr.addColorStop(1, css(c2));
        ctx.fillStyle = gr; ctx.fillRect(0, 0, cw, ch);
        ctx.fillStyle = '#fff3b0'; ctx.beginPath(); ctx.arc(cw * 0.78, ch * 0.26, 26, 0, 7); ctx.fill();
        ctx.fillStyle = 'rgba(16,24,40,0.9)';
        let x = 0; while (x < cw) { const bw = 22 + (x * 29) % 34, bh = 50 + (x * 47) % 90;
          ctx.fillRect(x, ch - bh, bw, bh); x += bw + 4; }
        ctx.fillStyle = '#ffe9a0';
        for (let i = 0; i < 40; i++) ctx.fillRect((i * 61) % cw, ch - 20 - (i * 37) % 100, 4, 5);
      } else if (style === 'screen') {
        ctx.fillStyle = css(c1); ctx.fillRect(0, 0, cw, ch);
        ctx.fillStyle = css(c2); ctx.fillRect(0, 0, cw, 26);
        lines(ctx, 18, 48, 9, cw * 0.7, 20, '#cfe6f7', 7);
      } else { // art / poster: abstract shapes + title bar
        ctx.fillStyle = css(c2); ctx.beginPath(); ctx.arc(cw * 0.34, ch * 0.38, cw * 0.24, 0, 7); ctx.fill();
        ctx.fillStyle = css(shade(c2, 0.55)); ctx.fillRect(cw * 0.52, ch * 0.3, cw * 0.36, ch * 0.42);
        ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.beginPath();
        ctx.moveTo(cw * 0.12, ch * 0.78); ctx.lineTo(cw * 0.5, ch * 0.42); ctx.lineTo(cw * 0.88, ch * 0.78); ctx.fill();
        ctx.fillStyle = 'rgba(20,20,24,0.85)'; ctx.fillRect(0, ch * 0.84, cw, ch * 0.16);
        if (text) { ctx.fillStyle = '#fff'; ctx.font = 'bold 24px sans-serif'; ctx.textAlign = 'center';
          ctx.fillText(text, cw / 2, ch * 0.95); }
      }
    });
  const floorMat = (style) => {
    const base = type.floor;
    const m = canvasMat('floor' + style + base, (ctx, cw, ch) => {
      ctx.fillStyle = css(base); ctx.fillRect(0, 0, cw, ch);
      if (style === 'wood') {
        for (let y = 0; y < ch; y += 32) {
          ctx.fillStyle = css(shade(base, 0.88 + ((y / 32) % 3) * 0.09)); ctx.fillRect(0, y, cw, 30);
          ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillRect(0, y + 30, cw, 2);
          ctx.fillRect((y * 53) % cw, y, 2, 30);
          ctx.strokeStyle = 'rgba(0,0,0,0.12)';
          for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.moveTo(0, y + 7 + i * 8);
            ctx.bezierCurveTo(cw * 0.3, y + 4 + i * 8, cw * 0.7, y + 10 + i * 8, cw, y + 7 + i * 8); ctx.stroke(); }
        }
      } else if (style === 'checker') {
        for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++)
          if ((i + j) % 2) { ctx.fillStyle = '#efe6d4'; ctx.fillRect(i * 64, j * 64, 64, 64); }
      } else if (style === 'tile' || style === 'stone') {
        const s = style === 'tile' ? 32 : 64;
        for (let x = 0; x <= cw; x += s) { ctx.fillStyle = 'rgba(0,0,0,0.28)'; ctx.fillRect(x, 0, 2, ch); }
        for (let y = 0; y <= ch; y += s) { ctx.fillStyle = 'rgba(0,0,0,0.28)'; ctx.fillRect(0, y, cw, 2); }
        for (let i = 0; i < 26; i++) { ctx.fillStyle = 'rgba(255,255,255,0.06)';
          ctx.fillRect((i * 67) % cw, (i * 41) % ch, 20, 12); }
      } else if (style === 'carpet') {
        for (let i = 0; i < 900; i++) { ctx.fillStyle = i % 2 ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.12)';
          ctx.fillRect((i * 97) % cw, (i * 57) % ch, 3, 3); }
      } else { // concrete
        for (let i = 0; i < 60; i++) { ctx.fillStyle = i % 2 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.08)';
          ctx.fillRect((i * 83) % cw, (i * 47) % ch, 26, 16); }
        ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.fillRect(0, 0, cw, 3); ctx.fillRect(0, 0, 3, ch);
      }
    });
    if (m && m.map) {
      if (THREE.RepeatWrapping) { m.map.wrapS = THREE.RepeatWrapping; m.map.wrapT = THREE.RepeatWrapping; }
      if (m.map.repeat && m.map.repeat.set) m.map.repeat.set(Math.max(2, W / 3), Math.max(2, D / 3));
    }
    return m;
  };

  // ---- primitives ----
  const mesh = (geo, material, x, y, z, o = {}) => {
    const m = new THREE.Mesh(geo, material);
    m.position.set(x, y, z);
    m.rotation.set(o.rx || 0, o.ry || 0, o.rz || 0);
    if (o.scale && m.scale && m.scale.set) m.scale.set(o.scale[0], o.scale[1], o.scale[2]);
    m.castShadow = false; m.receiveShadow = true;
    g.add(m);
    return m;
  };
  const B = (w, h, d, c, x, y, z, o = {}) =>
    mesh(new BoxG(w, h, d), o.mat || mat(c, o.rough ?? 0.9, o.em || 0, o.ei || 0, o.op ?? 1), x, y, z, o);
  const CY = (rt, rb, h, c, x, y, z, o = {}) =>
    mesh(new CylG(rt, rb, h, o.seg || 16), o.mat || mat(c, o.rough ?? 0.7, o.em || 0, o.ei || 0, o.op ?? 1), x, y, z, o);
  const SP = (r, c, x, y, z, o = {}) => SphG
    ? mesh(new SphG(r, 18, 14), o.mat || mat(c, o.rough ?? 0.85, o.em || 0, o.ei || 0, o.op ?? 1), x, y, z, o)
    : B(r * 2, r * 2, r * 2, c, x, y, z, o);
  const CO = (r, h, c, x, y, z, o = {}) => ConeG
    ? mesh(new ConeG(r, h, o.seg || 20), o.mat || mat(c, o.rough ?? 0.8, o.em || 0, o.ei || 0, o.op ?? 1), x, y, z, o)
    : CY(0.02, r, h, c, x, y, z, o);
  const TO = (R, t, c, x, y, z, o = {}) => TorG
    ? mesh(new TorG(R, t, 10, 26), o.mat || mat(c, o.rough ?? 0.6, o.em || 0, o.ei || 0, o.op ?? 1), x, y, z, o)
    : CY(R, R, t * 2, c, x, y, z, o);
  const IC = (r, c, x, y, z, o = {}) =>
    mesh(new IcoG(r, 1), o.mat || mat(c, 1), x, y, z, o);
  // local frame: local +z is the prop's front; ry rotates it in the room
  const L = (x, z, ry = 0) => {
    const cs = Math.cos(ry), sn = Math.sin(ry);
    const p = (lx, lz) => [x + lx * cs + lz * sn, z - lx * sn + lz * cs];
    const wrap = fn => (a, b, cc, lx, y, lz, o = {}) => {
      const [wx, wz] = p(lx, lz); return fn(a, b, cc, wx, y, wz, { ...o, ry: ry + (o.ry || 0) });
    };
    return { x, z, ry, p,
      b: (w, h, d, c, lx, y, lz, o = {}) => { const [wx, wz] = p(lx, lz);
        return B(w, h, d, c, wx, y, wz, { ...o, ry: ry + (o.ry || 0) }); },
      cy: wrap((rt, rb, h, c, wx, y, wz, o) => CY(rt, rb, h, c, wx, y, wz, o)),
      sp: (r, c, lx, y, lz, o = {}) => { const [wx, wz] = p(lx, lz);
        return SP(r, c, wx, y, wz, { ...o, ry: ry + (o.ry || 0) }); },
      co: (r, h, c, lx, y, lz, o = {}) => { const [wx, wz] = p(lx, lz);
        return CO(r, h, c, wx, y, wz, { ...o, ry: ry + (o.ry || 0) }); },
      to: (R, t, c, lx, y, lz, o = {}) => { const [wx, wz] = p(lx, lz);
        return TO(R, t, c, wx, y, wz, { ...o, ry: ry + (o.ry || 0) }); },
      ic: (r, c, lx, y, lz, o = {}) => { const [wx, wz] = p(lx, lz);
        return IC(r, c, wx, y, wz, { ...o, ry: ry + (o.ry || 0) }); },
    };
  };
  const register = (kind, x, y, z, w, h, d, support, ry = 0, supportY) => {
    const cs = Math.abs(Math.cos(ry)), sn = Math.abs(Math.sin(ry));
    const p = { kind, x, y, z, w: w * cs + d * sn, h, d: w * sn + d * cs, support, ry };
    if (supportY !== undefined) p.supportY = supportY;
    props.push(p);
    return p;
  };
  const collide = (x, z, w, d, ry = 0, ht = 2) => {
    const cs = Math.abs(Math.cos(ry)), sn = Math.abs(Math.sin(ry));
    const hw = (w * cs + d * sn) / 2, hd = (w * sn + d * cs) / 2;
    colliders.push({ minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd, h: ht });
  };
  // centre + facing for a prop of depth `dep` whose back is flush (1cm embed)
  // to a wall inner face; local +z points into the room. along = x (N/S) or z (W/E)
  const wallAt = (side, along, dep) => {
    if (side === 'N') return { x: along, z: -D / 2 + 0.115 + dep / 2, ry: 0 };
    if (side === 'S') return { x: along, z: D / 2 - 0.115 - dep / 2, ry: Math.PI };
    if (side === 'W') return { x: -W / 2 + 0.115 + dep / 2, z: along, ry: Math.PI / 2 };
    return { x: W / 2 - 0.115 - dep / 2, z: along, ry: -Math.PI / 2 };
  };

  const wood = 0x7a5a3a, woodD = 0x543e28, dark = 0x2e333a, white = 0xf2f0ea,
        steel = 0x9aa2a8, brass = 0xc9a227, cream = 0xf5eedd, card = 0xb08954,
        glassC = 0xbcd6e8, leafC = 0x3f7a34;
  const BOOKS = [0xb03a2e, 0x2456a6, 0x2e7d32, 0xf2b705, 0x7b1fa2, 0xe8e0cc, 0x8c4a32, 0x1565c0, 0xad1457, 0x00695c];

  // ---- furniture builders (front = local +z) ----
  const table = (x, z, o = {}) => {
    const w = o.w ?? 1.3, d = o.d ?? 0.9, ht = o.h ?? 0.75, c = o.c ?? wood, ry = o.ry ?? 0;
    const f = L(x, z, ry);
    f.b(w, 0.06, d, c, 0, ht - 0.03, 0, { rough: 0.6 });
    f.b(w - 0.24, 0.1, 0.05, shade(c, 0.8), 0, ht - 0.11, d / 2 - 0.1);
    f.b(w - 0.24, 0.1, 0.05, shade(c, 0.8), 0, ht - 0.11, -d / 2 + 0.1);
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      f.b(0.07, ht - 0.06, 0.07, o.legC ?? dark, sx * (w / 2 - 0.09), (ht - 0.06) / 2, sz * (d / 2 - 0.09));
    register(o.kind || 'table', x, ht / 2, z, w, ht, d, 'floor', ry);
    if (o.collide !== false) collide(x, z, w, d, ry, ht);
    return ht;
  };
  const roundTable = (x, z, o = {}) => {
    const r = o.r ?? 0.55, ht = o.h ?? 0.76, c = o.c ?? wood;
    CY(r, r, 0.05, c, x, ht - 0.025, z, { rough: 0.55 });
    CY(0.05, 0.05, ht - 0.1, dark, x, (ht - 0.05) / 2, z);
    CY(r * 0.55, r * 0.62, 0.05, dark, x, 0.025, z);
    register('table', x, ht / 2, z, r * 2, ht, r * 2, 'floor');
    collide(x, z, r * 2, r * 2, 0, ht);
    return ht;
  };
  const chair = (x, z, ry = 0, c = accent, o = {}) => {
    const f = L(x, z, ry);
    f.b(0.48, 0.06, 0.46, c, 0, 0.46, 0, { rough: 0.8 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      f.b(0.05, 0.44, 0.05, o.legC ?? woodD, sx * 0.2, 0.22, sz * 0.19);
    for (const sx of [-1, 1]) f.b(0.05, 0.52, 0.05, o.legC ?? woodD, sx * 0.2, 0.72, -0.21);
    f.b(0.46, 0.16, 0.05, c, 0, 0.9, -0.21);
    f.b(0.46, 0.1, 0.04, shade(c, 0.85), 0, 0.68, -0.21);
    register('chair', x, 0.49, z, 0.5, 0.98, 0.5, 'floor', ry);
  };
  const officeChair = (x, z, ry = 0, c = dark) => {
    const f = L(x, z, ry);
    f.cy(0.34, 0.36, 0.05, dark, 0, 0.05, 0);
    for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2;
      f.sp(0.045, dark, Math.sin(a) * 0.32, 0.045, Math.cos(a) * 0.32); }
    f.cy(0.035, 0.035, 0.38, steel, 0, 0.26, 0);
    f.b(0.52, 0.09, 0.5, c, 0, 0.5, 0, { rough: 0.95 });
    f.b(0.5, 0.62, 0.09, c, 0, 0.92, -0.26, { rough: 0.95 });
    for (const sx of [-1, 1]) { f.b(0.05, 0.2, 0.05, dark, sx * 0.29, 0.62, -0.05);
      f.b(0.07, 0.04, 0.34, dark, sx * 0.29, 0.73, 0); }
    register('chair', x, 0.62, z, 0.72, 1.24, 0.72, 'floor', ry);
  };
  const stool = (x, z, o = {}) => {
    const ht = o.h ?? 0.76, c = o.c ?? accent;
    CY(0.21, 0.21, 0.09, c, x, ht - 0.045, z, { rough: 0.7 });
    CY(0.035, 0.035, ht - 0.14, steel, x, (ht - 0.09) / 2, z);
    TO(0.19, 0.018, steel, x, 0.24, z, { rx: Math.PI / 2 });
    CY(0.24, 0.26, 0.04, dark, x, 0.02, z);
    if (o.back) { const f = L(x, z, o.ry ?? 0);
      f.b(0.4, 0.3, 0.06, c, 0, ht + 0.22, -0.2);
      f.b(0.05, 0.24, 0.05, steel, -0.15, ht + 0.05, -0.2);
      f.b(0.05, 0.24, 0.05, steel, 0.15, ht + 0.05, -0.2); }
    register('stool', x, (ht + (o.back ? 0.38 : 0)) / 2, z, 0.52, ht + (o.back ? 0.38 : 0), 0.52, 'floor', o.ry ?? 0);
  };
  const sofa = (x, z, ry = 0, c = accent, len = 2.2, kind = 'sofa') => {
    const f = L(x, z, ry), dep = 0.98;
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      f.b(0.09, 0.14, 0.09, woodD, sx * (len / 2 - 0.14), 0.07, sz * (dep / 2 - 0.14));
    f.b(len, 0.34, dep, c, 0, 0.31, 0, { rough: 1 });
    f.b(len, 0.62, 0.24, c, 0, 0.72, -dep / 2 + 0.12, { rough: 1 });
    for (const sx of [-1, 1]) f.b(0.26, 0.34, dep, shade(c, 0.92), sx * (len / 2 - 0.13), 0.65, 0, { rough: 1 });
    const n = len > 1.6 ? 3 : 1, cw = (len - 0.56) / n;
    for (let i = 0; i < n; i++) {
      const cx = -((n - 1) / 2) * cw + i * cw;
      f.b(cw - 0.05, 0.16, dep - 0.42, shade(c, 1.14), cx, 0.55, 0.1, { rough: 1 });
      f.b(cw - 0.05, 0.42, 0.16, shade(c, 1.07), cx, 0.8, -0.26, { rough: 1 });
    }
    register(kind, x, 0.52, z, len, 1.04, dep, 'floor', ry);
    collide(x, z, len, dep, ry, 1.0);
  };
  const armchair = (x, z, ry = 0, c = accent) => sofa(x, z, ry, c, 1.05, 'armchair');
  const bench = (x, z, ry = 0, len = 2.2, c = wood, o = {}) => {
    const f = L(x, z, ry);
    f.b(len, 0.09, 0.55, c, 0, 0.46, 0, { rough: 0.7 });
    if (o.back !== false) {
      f.b(len, 0.5, 0.09, c, 0, 0.82, -0.26, { rough: 0.7 });
      f.b(len, 0.09, 0.05, shade(c, 0.8), 0, 0.62, -0.26);
    }
    for (const sx of [-1, 1]) f.b(0.09, 0.44, 0.5, dark, sx * (len / 2 - 0.18), 0.22, 0);
    f.b(len - 0.4, 0.06, 0.06, dark, 0, 0.14, 0.18);
    const ht = o.back === false ? 0.51 : 1.07;
    register('bench', x, ht / 2, z, len, ht, 0.62, 'floor', ry);
    collide(x, z, len, 0.62, ry, ht);
  };
  // booth bench: seat + tall back + plinth base, front faces local +z
  const boothSeat = (x, z, ry, len = 1.8, c = accent) => {
    const f = L(x, z, ry);
    f.b(len, 0.42, 0.62, shade(c, 0.75), 0, 0.21, -0.05);
    f.b(len, 0.14, 0.66, c, 0, 0.49, 0, { rough: 0.85 });
    f.b(len, 0.72, 0.18, c, 0, 0.9, -0.3, { rough: 0.85 });
    f.b(len, 0.08, 0.22, woodD, 0, 1.29, -0.3);
    register('booth', x, 0.66, z, len, 1.33, 0.78, 'floor', ry);
    collide(x, z, len, 0.78, ry, 1.3);
  };
  const shelf = (x, z, ry = 0, o = {}) => {
    const len = o.len ?? 2.6, ht = o.h ?? 2.2, dep = o.dep ?? 0.4, c = o.c ?? wood, fill = o.fill ?? 'books';
    const f = L(x, z, ry);
    for (const sx of [-1, 1]) f.b(0.07, ht, dep, c, sx * (len / 2 - 0.035), ht / 2, 0);
    f.b(len, ht, 0.05, shade(c, 0.72), 0, ht / 2, -dep / 2 + 0.025);
    f.b(len + 0.06, 0.07, dep + 0.04, shade(c, 0.9), 0, ht - 0.035, 0);
    f.b(len - 0.1, 0.14, dep - 0.06, shade(c, 0.8), 0, 0.07, 0);
    const levels = o.levels ?? 4;
    for (let lv = 0; lv < levels; lv++) {
      const surf = 0.17 + lv * (ht - 0.62) / Math.max(1, levels - 1);
      f.b(len - 0.14, 0.045, dep - 0.08, shade(c, 1.05), 0, surf - 0.022, 0.01);
      if (fill === 'none') continue;
      let cx = -len / 2 + 0.16;
      const sparse = lv === levels - 1 && rng() < 0.5;
      while (cx < len / 2 - 0.24) {
        if (sparse && rng() < 0.45) { cx += 0.3; continue; }
        if (fill === 'books') {
          if (rng() < 0.16) { // horizontal stack
            const sw = 0.3 + rng() * 0.1; let sy = surf;
            for (let s = 0; s < 3; s++) { const th = 0.045 + rng() * 0.03;
              f.b(sw, th, 0.24, pick(BOOKS), cx + sw / 2, sy + th / 2, 0.0); sy += th; }
            cx += sw + 0.05;
          } else {
            const bw = 0.32 + rng() * 0.3, bh = 0.3 + rng() * 0.13;
            f.b(bw, bh, 0.25, pick(BOOKS), cx + bw / 2, surf + bh / 2, 0.0);
            cx += bw + 0.015 + rng() * 0.04;
          }
        } else if (fill === 'products') {
          const bw = 0.3 + rng() * 0.22, bh = 0.24 + rng() * 0.16;
          f.b(bw, bh, 0.27, pick(BOOKS), cx + bw / 2, surf + bh / 2, 0.01);
          if (rng() < 0.55) f.b(bw * 0.7, bh * 0.4, 0.02, cream, cx + bw / 2, surf + bh * 0.55, 0.155);
          cx += bw + 0.04;
        } else if (fill === 'bottles') {
          const bh = 0.27 + rng() * 0.13;
          f.cy(0.016, 0.048, bh, pick([0x2e5e2e, 0x6e3b12, 0x7a1020, 0x1a3a5c, 0x8a6d1f]),
               cx + 0.07, surf + bh / 2, 0.02, { rough: 0.25 });
          cx += 0.2 + rng() * 0.1;
        } else if (fill === 'records') {
          const bw = 0.3 + rng() * 0.08;
          f.b(bw, 0.34, 0.05, pick(BOOKS), cx + bw / 2, surf + 0.17, 0.06, { rx: -0.1 });
          cx += bw + 0.03;
        } else if (fill === 'bread') {
          f.sp(0.13, pick([0xd9a45b, 0xc98a3e, 0xe8bc7a]), cx + 0.16, surf + 0.09, 0.02,
               { scale: [1.5, 0.75, 1] });
          cx += 0.42;
        } else { // supplies / towels / cans
          const bw = 0.34 + rng() * 0.2, bh = 0.16 + rng() * 0.2;
          f.b(bw, bh, 0.28, pick([white, accent, 0xbcd6e8, cream]), cx + bw / 2, surf + bh / 2, 0.0);
          cx += bw + 0.05;
        }
      }
    }
    register(o.kind || 'shelf', x, ht / 2, z, len, ht, dep, 'floor', ry);
    collide(x, z, len, dep, ry, ht);
  };
  const counter = (x, z, ry = 0, len = 4, o = {}) => {
    const ht = o.h ?? 1.06, dep = o.dep ?? 0.82, c = o.c ?? wood;
    const f = L(x, z, ry);
    f.b(len, ht - 0.1, dep - 0.08, c, 0, (ht - 0.1) / 2 + 0.04, -0.02);
    f.b(len - 0.1, 0.12, dep - 0.2, shade(c, 0.55), 0, 0.06, -0.08); // kick plate recess
    f.b(len + 0.18, 0.07, dep + 0.14, o.topC ?? white, 0, ht - 0.035, 0, { rough: 0.35 });
    const n = Math.max(2, Math.round(len / 1.1));
    for (let i = 0; i < n; i++) {
      const px = -len / 2 + (i + 0.5) * len / n;
      f.b(len / n - 0.18, ht - 0.38, 0.03, shade(c, 0.82), px, ht / 2 + 0.02, dep / 2 - 0.045);
    }
    register(o.kind || 'counter', x, ht / 2, z, len + 0.18, ht, dep + 0.14, 'floor', ry);
    collide(x, z, len + 0.1, dep + 0.1, ry, ht);
    return ht;
  };
  const monitor = (x, z, ry, surfY, o = {}) => {
    const f = L(x, z, ry);
    f.b(0.26, 0.025, 0.2, dark, 0, surfY + 0.013, 0.02);
    f.b(0.07, 0.36, 0.045, dark, 0, surfY + 0.2, -0.05);
    f.b(0.64, 0.42, 0.045, 0x14181e, 0, surfY + 0.5, -0.02, { rough: 0.4 });
    const sm = artMat('screen', o.screen ?? 0x1a2e4a, accent);
    f.b(0.58, 0.36, 0.015, o.screen ?? 0x2a4a7a, 0, surfY + 0.5, 0.008,
        sm ? { mat: sm, em: 0x334455, ei: 0.4 } : { em: o.screen ?? 0x2a4a7a, ei: 0.8 });
    register('monitor', x, surfY + 0.36, z, 0.66, 0.72, 0.26, 'surface', ry, surfY);
  };
  const desk = (x, z, ry = 0, o = {}) => {
    const w = o.w ?? 1.7, d = 0.85, ht = 0.75, f = L(x, z, ry);
    f.b(w, 0.06, d, o.c ?? white, 0, ht - 0.03, 0, { rough: 0.5 });
    f.b(0.06, ht - 0.06, d - 0.12, dark, -w / 2 + 0.06, (ht - 0.06) / 2, 0);
    f.b(0.48, ht - 0.14, d - 0.16, shade(o.c ?? white, 0.82), w / 2 - 0.3, (ht - 0.14) / 2, 0);
    for (let i = 0; i < 3; i++)
      f.b(0.4, 0.02, 0.03, steel, w / 2 - 0.3, 0.18 + i * 0.2, d / 2 - 0.09);
    register('desk', x, ht / 2, z, w, ht, d, 'floor', ry);
    collide(x, z, w, d, ry, ht);
    if (o.monitor !== false) {
      const [mx, mz] = f.p(o.mx ?? -0.15, -0.24);
      monitor(mx, mz, ry, ht, o);
      const [kx, kz] = f.p(o.mx ?? -0.15, 0.14);
      const kf = L(kx, kz, ry);
      kf.b(0.46, 0.025, 0.17, dark, 0, ht + 0.013, 0);
      kf.b(0.1, 0.035, 0.16, dark, 0.36, ht + 0.018, 0);
      register('keyboard', kx, ht + 0.02, kz, 0.85, 0.04, 0.2, 'surface', ry, ht);
    }
    if (o.mug) { const [ux, uz] = f.p(w / 2 - 0.25, 0.22);
      CY(0.045, 0.04, 0.1, pick(BOOKS), ux, ht + 0.05, uz);
      register('mug', ux, ht + 0.05, uz, 0.1, 0.1, 0.1, 'surface', 0, ht); }
    return ht;
  };
  const tvScreen = (f, width, cy, lz, variant) => {
    const sh = width * 0.56;
    f.b(width, sh, 0.06, 0x101318, 0, cy, lz, { rough: 0.35 });
    const cols = [[0x87b5d9, 0x2a4a7a], [0xf2a65a, 0x7a2e4a], [0x9fd9b5, 0x1e5631], [0xb5a6e0, 0x2e2a5c]][variant % 4];
    const sm = artMat('tv', cols[0], cols[1]);
    f.b(width - 0.09, sh - 0.09, 0.02, cols[1], 0, cy, lz + 0.035,
        sm ? { mat: sm } : { em: cols[0], ei: 0.85, rough: 0.3 });
    return sh;
  };
  const tvWall = (side, along, cy, width = 1.9) => {
    const dep = 0.2, a = wallAt(side, along, dep), f = L(a.x, a.z, a.ry);
    f.b(0.5, 0.4, 0.1, dark, 0, cy, -dep / 2 + 0.05);          // wall bracket
    f.b(0.12, 0.12, 0.12, steel, 0, cy, -0.02);                 // bracket arm
    const sh = tvScreen(f, width, cy, 0.05, Math.floor(rng() * 4));
    register('tv', a.x, cy, a.z, width, sh, dep, 'wall', a.ry);
  };
  const tvStand = (x, z, ry, width, surfY) => {
    const f = L(x, z, ry), sh = width * 0.56;
    f.b(width * 0.42, 0.035, 0.3, dark, 0, surfY + 0.018, 0);
    f.b(0.14, 0.2, 0.06, dark, 0, surfY + 0.13, -0.05);
    tvScreen(f, width, surfY + 0.22 + sh / 2, 0, Math.floor(rng() * 4));
    const ht = 0.22 + sh;
    register('tv', x, surfY + ht / 2, z, width, ht, 0.34, 'surface', ry, surfY);
  };
  const mediaConsole = (x, z, ry, len = 2.2) => {
    const f = L(x, z, ry), ht = 0.52;
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      f.b(0.06, 0.12, 0.06, dark, sx * (len / 2 - 0.12), 0.06, sz * 0.18);
    f.b(len, 0.4, 0.48, woodD, 0, 0.32, 0);
    for (let i = 0; i < 3; i++)
      f.b(len / 3 - 0.08, 0.3, 0.025, shade(woodD, 1.25), -len / 3 + i * len / 3, 0.32, 0.25);
    f.b(len + 0.06, 0.04, 0.52, wood, 0, ht - 0.02, 0, { rough: 0.5 });
    register('console', x, ht / 2, z, len + 0.06, ht, 0.52, 'floor', ry);
    collide(x, z, len, 0.52, ry, ht);
    return ht;
  };
  const bed = (x, z, ry = 0, o = {}) => {
    const w = o.w ?? 1.8, len = o.len ?? 2.25, f = L(x, z, ry);
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      f.b(0.09, 0.22, 0.09, woodD, sx * (w / 2 - 0.1), 0.11, sz * (len / 2 - 0.1));
    f.b(w, 0.24, len, woodD, 0, 0.32, 0);
    f.b(w, 1.05, 0.12, wood, 0, 0.72, -len / 2 + 0.06);
    f.b(w - 0.12, 0.24, len - 0.16, white, 0, 0.56, 0.03, { rough: 1 });
    f.b(w - 0.08, 0.1, len * 0.58, o.blanket ?? accent, 0, 0.66, len * 0.17, { rough: 1 });
    f.b(w - 0.08, 0.07, 0.34, shade(o.blanket ?? accent, 1.25), 0, 0.7, -len * 0.1, { rough: 1 });
    for (const sx of [-1, 1])
      f.sp(0.3, cream, sx * w * 0.24, 0.72, -len / 2 + 0.42, { scale: [1.15, 0.42, 0.85], rough: 1 });
    register('bed', x, 0.62, z, w, 1.25, len, 'floor', ry);
    collide(x, z, w, len, ry, 0.8);
  };
  const rug = (x, z, w, d, c = accent, ry = 0) => {
    const f = L(x, z, ry);
    f.b(w, 0.028, d, shade(c, 0.75), 0, 0.014, 0, { rough: 1 });
    f.b(w - 0.36, 0.034, d - 0.36, c, 0, 0.017, 0, { rough: 1 });
    f.b(w - 0.8, 0.04, d - 0.8, shade(c, 1.18), 0, 0.02, 0, { rough: 1 });
    register('rug', x, 0.02, z, w, 0.04, d, 'floor', ry);
  };
  const floorLamp = (x, z, o = {}) => {
    CY(0.17, 0.19, 0.04, dark, x, 0.02, z);
    CY(0.022, 0.022, 1.42, brass, x, 0.75, z);
    CO(0.26, 0.34, o.c ?? cream, x, 1.62, z, { em: 0xffdf9e, ei: 0.55, rough: 0.9 });
    SP(0.07, 0xfff2c8, x, 1.5, z, { em: 0xffe9a0, ei: 1.6 });
    register('floorLamp', x, 0.9, z, 0.52, 1.8, 0.52, 'floor');
    collide(x, z, 0.4, 0.4, 0, 1.8);
  };
  const tableLamp = (x, z, surfY) => {
    CY(0.09, 0.11, 0.03, brass, x, surfY + 0.015, z);
    CY(0.018, 0.018, 0.3, brass, x, surfY + 0.18, z);
    CO(0.16, 0.2, cream, x, surfY + 0.42, z, { em: 0xffdf9e, ei: 0.6 });
    register('tableLamp', x, surfY + 0.26, z, 0.34, 0.52, 0.34, 'surface', 0, surfY);
  };
  const ceilLight = (x, z, o = {}) => {
    CY(0.16, 0.2, 0.05, steel, x, H - 0.025, z);
    const w = o.w ?? 1.5;
    B(w, 0.09, 0.5, 0xe8e4da, x, H - 0.095, z, { ry: o.ry ?? 0 });
    B(w - 0.14, 0.03, 0.38, 0xfff6d8, x, H - 0.15, z,
      { ry: o.ry ?? 0, em: 0xffeec0, ei: o.dim ? 0.5 : 1.25 });
    register('ceilingLight', x, H - 0.085, z, w, 0.17, 0.5, 'ceiling', o.ry ?? 0);
  };
  const pendant = (x, z, drop = 1.0, c = dark) => {
    const shadeY = H - drop;
    CY(0.012, 0.012, drop - 0.14, dark, x, H - (drop - 0.14) / 2, z);
    CY(0.06, 0.09, 0.05, dark, x, H - 0.025, z);
    CO(0.24, 0.26, c, x, shadeY, z, { rough: 0.5 });
    SP(0.06, 0xfff2c8, x, shadeY - 0.13, z, { em: 0xffe9a0, ei: 1.8 });
    const ht = drop + 0.2;
    register('pendant', x, H - ht / 2, z, 0.48, ht, 0.48, 'ceiling');
  };
  const chandelier = (x, z, drop = 1.4) => {
    const ringY = H - drop;
    CY(0.02, 0.02, drop, brass, x, H - drop / 2, z);
    TO(0.62, 0.045, brass, x, ringY, z, { rx: Math.PI / 2, rough: 0.35 });
    for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2;
      SP(0.055, 0xfff2c8, x + Math.cos(a) * 0.62, ringY + 0.14, z + Math.sin(a) * 0.62,
         { em: 0xffe9a0, ei: 1.7 });
      CY(0.014, 0.014, 0.12, brass, x + Math.cos(a) * 0.62, ringY + 0.05, z + Math.sin(a) * 0.62); }
    const ht = drop + 0.22;
    register('chandelier', x, H - ht / 2, z, 1.36, ht, 1.36, 'ceiling');
  };
  const plant = (x, z, s = 1) => {
    CY(0.3 * s, 0.23 * s, 0.52 * s, 0x8c4a32, x, 0.26 * s, z, { rough: 0.95 });
    CY(0.27 * s, 0.27 * s, 0.05, 0x3a2a1c, x, 0.52 * s, z);
    CY(0.035 * s, 0.05 * s, 0.55 * s, 0x5d4630, x, 0.78 * s, z);
    IC(0.5 * s, leafC, x, 1.32 * s, z);
    IC(0.36 * s, shade(leafC, 1.2), x + 0.34 * s, 1.08 * s, z + 0.12 * s);
    IC(0.33 * s, shade(leafC, 0.85), x - 0.32 * s, 1.12 * s, z - 0.1 * s);
    register('plant', x, 0.9 * s, z, 1.35 * s, 1.8 * s, 1.35 * s, 'floor');
    collide(x, z, 0.62 * s, 0.62 * s, 0, 1.4 * s);
  };
  const column = (x, z, r = 0.34, c = 0xd8cfb8) => {
    B(r * 2.5, 0.28, r * 2.5, shade(c, 0.88), x, 0.14, z);
    CY(r, r * 1.08, H - 0.62, c, x, H / 2, z, { seg: 20 });
    B(r * 2.5, 0.3, r * 2.5, shade(c, 0.88), x, H - 0.15, z);
    TO(r + 0.03, 0.045, shade(c, 0.8), x, 0.42, z, { rx: Math.PI / 2 });
    TO(r + 0.03, 0.045, shade(c, 0.8), x, H - 0.45, z, { rx: Math.PI / 2 });
    register('column', x, H / 2, z, r * 2.5, H, r * 2.5, 'floor');
    collide(x, z, r * 2.2, r * 2.2, 0, H);
  };

  // ---- wall-mounted builders (back face flush to wall inner face) ----
  const poster = (side, along, y, w, h, style = 'art', c1 = cream, c2 = accent, text = '', o = {}) => {
    const dep = 0.08, a = wallAt(side, along, dep), f = L(a.x, a.z, a.ry);
    f.b(w + 0.1, h + 0.1, dep, o.frame ?? woodD, 0, y, 0);
    const m = artMat(style, c1, c2, text);
    f.b(w, h, 0.03, c1, 0, y, dep / 2 + 0.005,
        m ? { mat: m, em: o.em || 0, ei: o.ei || 0 } : { em: o.em || 0, ei: o.ei || 0 });
    register(o.kind || 'poster', a.x, y, a.z, w + 0.1, h + 0.1, dep + 0.03, 'wall', a.ry);
  };
  const sign = (side, along, y, w, h, text, bg = accent) =>
    poster(side, along, y, w, h, 'sign', shade(bg, 0.6), bg, text,
           { kind: 'sign', frame: dark, em: bg, ei: 0.45 });
  const mirror = (side, along, y, w, h) => {
    const dep = 0.07, a = wallAt(side, along, dep), f = L(a.x, a.z, a.ry);
    f.b(w + 0.1, h + 0.1, dep, steel, 0, y, 0, { rough: 0.35 });
    f.b(w, h, 0.025, 0xcfe2ee, 0, y, dep / 2 + 0.004, { rough: 0.08, em: 0x8fb6cc, ei: 0.35 });
    register('mirror', a.x, y, a.z, w + 0.1, h + 0.1, dep + 0.03, 'wall', a.ry);
  };
  const windowWall = (side, along, y, w, h, o = {}) => {
    const dep = 0.12, a = wallAt(side, along, dep), f = L(a.x, a.z, a.ry);
    const fc = o.frame ?? white;
    if (o.stained) {
      const cols = [0x7b1fa2, 0x2456a6, 0xb03a2e, 0xf2b705, 0x2e7d32, 0xe91e63];
      const nx = 2, ny = 3;
      for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
        const c = cols[(i * ny + j + Math.floor(rng() * 3)) % cols.length];
        f.b(w / nx - 0.05, h / ny - 0.05, 0.04, c,
            -w / 2 + (i + 0.5) * w / nx, y - h / 2 + (j + 0.5) * h / ny, -0.02,
            { em: c, ei: 0.75, rough: 0.3 });
      }
    } else {
      f.b(w, h, 0.04, o.glow ?? 0xcfe6f7, 0, y, -0.03,
          { em: o.glow ?? 0xbfd9ee, ei: o.ei ?? 0.95, rough: 0.2 });
      if (o.city) for (let i = 0; i < 7; i++) { // skyline silhouettes in the glow
        const bw = w / 8, bh = h * (0.25 + ((i * 37) % 40) / 100);
        f.b(bw - 0.06, bh, 0.02, 0x2a3648, -w / 2 + (i + 0.7) * bw, y - h / 2 + bh / 2, 0.0);
      }
    }
    f.b(w + 0.14, 0.11, dep, fc, 0, y + h / 2 + 0.03, 0);
    f.b(w + 0.18, 0.09, dep + 0.1, fc, 0, y - h / 2 - 0.03, 0.03); // sill
    for (const sx of [-1, 1]) f.b(0.11, h + 0.1, dep, fc, sx * (w / 2 + 0.03), y, 0);
    const mull = o.mullions ?? 1;
    for (let i = 1; i <= mull; i++)
      f.b(0.055, h, 0.07, fc, -w / 2 + i * w / (mull + 1), y, 0.02);
    f.b(w, 0.055, 0.07, fc, 0, y + (o.stained ? 0 : h * 0.12), 0.02);
    register('window', a.x, y, a.z, w + 0.18, h + 0.16, dep + 0.08, 'wall', a.ry);
  };
  const clockWall = (side, along, y) => {
    const dep = 0.09, a = wallAt(side, along, dep), f = L(a.x, a.z, a.ry);
    f.cy(0.33, 0.33, dep, dark, 0, y, 0, { rx: Math.PI / 2 });
    f.cy(0.29, 0.29, 0.02, white, 0, y, dep / 2 + 0.005, { rx: Math.PI / 2 });
    f.b(0.035, 0.2, 0.015, dark, 0, y + 0.07, dep / 2 + 0.02, { rz: 0.7 });
    f.b(0.028, 0.26, 0.015, dark, 0.06, y + 0.02, dep / 2 + 0.02, { rz: -1.9 });
    f.sp(0.03, accent, 0, y, dep / 2 + 0.025);
    register('clock', a.x, y, a.z, 0.68, 0.68, dep + 0.04, 'wall', a.ry);
  };
  const crossWall = (side, along, y, s = 1, c = brass) => {
    const dep = 0.09, a = wallAt(side, along, dep), f = L(a.x, a.z, a.ry);
    f.b(0.3 * s, 2.6 * s, dep, c, 0, y, 0, { rough: 0.4, em: c, ei: 0.18 });
    f.b(1.5 * s, 0.3 * s, dep, c, 0, y + 0.55 * s, 0, { rough: 0.4, em: c, ei: 0.18 });
    register('cross', a.x, y, a.z, 1.5 * s, 2.6 * s, dep, 'wall', a.ry);
  };
  const sconce = (side, along, y) => {
    const dep = 0.26, a = wallAt(side, along, dep), f = L(a.x, a.z, a.ry);
    f.b(0.09, 0.3, 0.05, brass, 0, y, -dep / 2 + 0.025);
    f.b(0.05, 0.05, 0.18, brass, 0, y + 0.08, -0.02);
    f.co(0.15, 0.2, cream, 0, y + 0.2, 0.05, { em: 0xffdf9e, ei: 0.7 });
    f.sp(0.045, 0xfff2c8, 0, y + 0.12, 0.05, { em: 0xffe9a0, ei: 1.6 });
    register('sconce', a.x, y + 0.08, a.z, 0.3, 0.52, dep, 'wall', a.ry);
  };
  const wallCabinet = (side, along, y, w = 1.6, h = 0.9, c = white) => {
    const dep = 0.38, a = wallAt(side, along, dep), f = L(a.x, a.z, a.ry);
    f.b(w, h, dep, c, 0, y, 0);
    for (let i = 0; i < 2; i++) {
      f.b(w / 2 - 0.07, h - 0.12, 0.03, shade(c, 0.9), -w / 4 + i * w / 2, y, dep / 2 + 0.008);
      f.b(0.16, 0.03, 0.03, steel, (i ? -1 : 1) * 0.14 + (i ? w / 4 : -w / 4) * 0, y - h / 2 + 0.14, dep / 2 + 0.03);
    }
    register('cabinet', a.x, y, a.z, w, h, dep + 0.04, 'wall', a.ry);
  };
  const keyBoard = (side, along, y, w = 3.4) => {
    const dep = 0.09, a = wallAt(side, along, dep), f = L(a.x, a.z, a.ry);
    f.b(w, 1.1, dep, woodD, 0, y, 0);
    for (let i = 0; i < 8; i++) for (let j = 0; j < 2; j++) {
      const kx = -w / 2 + 0.3 + i * (w - 0.6) / 7, ky = y - 0.34 + j * 0.34;
      f.b(0.2, 0.24, 0.03, shade(wood, 1.1), kx, ky, dep / 2 + 0.01);
      f.sp(0.028, brass, kx, ky - 0.04, dep / 2 + 0.045);
    }
    register('keyBoard', a.x, y, a.z, w, 1.1, dep + 0.06, 'wall', a.ry);
  };
  const vaultDoor = (side, along, y) => {
    const dep = 0.22, a = wallAt(side, along, dep), f = L(a.x, a.z, a.ry);
    f.b(2.7, 2.9, 0.12, shade(steel, 0.7), 0, y, -dep / 2 + 0.06);
    f.cy(1.12, 1.12, dep, steel, 0, y, 0, { rx: Math.PI / 2, rough: 0.3 });
    f.to(0.42, 0.05, dark, 0, y, dep / 2 + 0.1);
    for (let i = 0; i < 3; i++) { const ang = i / 3 * Math.PI;
      f.b(0.8, 0.06, 0.05, dark, 0, y, dep / 2 + 0.1, { rz: ang }); }
    f.cy(0.11, 0.11, 0.16, brass, 0, y, dep / 2 + 0.08, { rx: Math.PI / 2 });
    register('vaultDoor', a.x + Math.sin(a.ry) * 0.08, y, a.z + Math.cos(a.ry) * 0.08,
             2.7, 2.9, dep + 0.16, 'wall', a.ry);
  };
  const fireplace = (side, along) => {
    const dep = 0.55, a = wallAt(side, along, dep), f = L(a.x, a.z, a.ry);
    f.b(1.9, 1.35, dep, 0x8c4a32, 0, 0.675, 0, { rough: 0.95 });
    f.b(2.1, 0.09, dep + 0.16, woodD, 0, 1.4, 0.03);
    f.b(1.05, 0.85, 0.1, 0x1a1210, 0, 0.48, dep / 2 - 0.02);
    f.b(1.5, 0.06, dep + 0.3, 0x6e6a62, 0, 0.03, 0.1);
    for (let i = 0; i < 3; i++)
      f.cy(0.06, 0.06, 0.62, 0x4a3220, -0.12 + i * 0.13, 0.16, dep / 2 + 0.02, { rz: Math.PI / 2, ry: 0.2 * i });
    f.co(0.2, 0.5, 0xe65100, 0, 0.42, dep / 2 + 0.02, { em: 0xff6d00, ei: 1.5, op: 0.9 });
    f.co(0.12, 0.36, 0xffb300, 0.08, 0.36, dep / 2 + 0.04, { em: 0xffa000, ei: 1.8, op: 0.9 });
    register('fireplace', a.x, 0.72, a.z, 2.1, 1.45, dep + 0.3, 'floor', a.ry);
    collide(a.x, a.z, 2.0, dep + 0.2, a.ry, 1.45);
    return 1.45;
  };

  // ---- special assemblies ----
  const fridgeCase = (x, z, ry = 0) => {
    const w = 2.1, ht = 2.1, dep = 0.78, f = L(x, z, ry);
    f.b(w, ht, dep, 0xdfe5e8, 0, ht / 2, 0, { rough: 0.4 });
    f.b(w - 0.1, 0.3, 0.06, accent, 0, ht - 0.18, dep / 2 + 0.01, { em: accent, ei: 0.5 });
    f.b(w - 0.24, ht - 0.62, 0.05, 0x24313c, 0, (ht - 0.62) / 2 + 0.12, dep / 2 - 0.06);
    for (let lv = 0; lv < 3; lv++) {
      const sy = 0.32 + lv * 0.46;
      f.b(w - 0.3, 0.035, 0.3, steel, 0, sy, dep / 2 - 0.2);
      for (let i = 0; i < 6; i++)
        f.cy(0.055, 0.055, 0.3, pick(BOOKS), -w / 2 + 0.32 + i * 0.3, sy + 0.17, dep / 2 - 0.2, { rough: 0.35 });
    }
    f.b(w - 0.2, ht - 0.56, 0.03, glassC, 0, (ht - 0.56) / 2 + 0.14, dep / 2 + 0.005,
        { op: 0.22, rough: 0.1 });
    f.b(0.07, ht - 0.56, 0.06, steel, 0, (ht - 0.56) / 2 + 0.14, dep / 2 + 0.02);
    for (const sx of [-1, 1]) f.cy(0.025, 0.025, 0.7, steel, sx * 0.14, 1.05, dep / 2 + 0.09);
    register('fridge', x, ht / 2, z, w, ht, dep + 0.16, 'floor', ry);
    collide(x, z, w, dep + 0.1, ry, ht);
  };
  const displayCase = (x, z, ry, len) => {
    const f = L(x, z, ry), baseH = 0.82, topH = 1.42;
    f.b(len, baseH - 0.08, 0.85, woodD, 0, (baseH - 0.08) / 2 + 0.04, 0);
    f.b(len - 0.1, 0.12, 0.7, shade(woodD, 0.6), 0, 0.06, -0.04);
    f.b(len + 0.1, 0.06, 0.95, white, 0, baseH - 0.03, 0, { rough: 0.35 });
    for (let lv = 0; lv < 2; lv++) {
      const sy = baseH + 0.04 + lv * 0.27;
      f.b(len - 0.3, 0.03, 0.62, steel, 0, sy, 0);
      const n = Math.floor(len / 0.52);
      for (let i = 0; i < n; i++) {
        const px = -len / 2 + 0.4 + i * 0.52;
        f.b(0.34, 0.025, 0.5, 0xd8cfb8, px, sy + 0.028, 0);
        for (let j = 0; j < 3; j++)
          f.sp(0.075, pick([0xe8b04b, 0xd2691e, 0xf2d492, 0xb03a2e, 0xf7ead2]),
               px - 0.11 + j * 0.22, sy + 0.1, -0.12 + (j % 2) * 0.24, { scale: [1, 0.72, 1] });
      }
    }
    f.b(len - 0.06, topH - baseH, 0.78, glassC, 0, (baseH + topH) / 2, 0, { op: 0.18, rough: 0.08 });
    f.b(len + 0.04, 0.05, 0.86, steel, 0, topH + 0.025, 0, { rough: 0.35 });
    for (const sx of [-1, 1]) f.b(0.05, topH - baseH, 0.05, steel, sx * (len / 2 - 0.05), (baseH + topH) / 2, 0.38);
    register('displayCase', x, (topH + 0.05) / 2, z, len + 0.1, topH + 0.05, 0.95, 'floor', ry);
    collide(x, z, len, 0.95, ry, topH);
    return topH + 0.05;
  };
  const washer = (x, z, ry = 0, c = white) => {
    const f = L(x, z, ry), w = 0.84, ht = 1.04, dep = 0.78;
    f.b(w, ht, dep, c, 0, ht / 2, 0, { rough: 0.45 });
    f.b(w - 0.06, 0.05, dep - 0.06, shade(c, 0.88), 0, ht - 0.025, 0);
    f.b(w - 0.08, 0.2, 0.04, shade(c, 0.8), 0, ht - 0.17, dep / 2 + 0.005);
    f.cy(0.07, 0.07, 0.06, dark, -w / 2 + 0.17, ht - 0.17, dep / 2 + 0.04, { rx: Math.PI / 2 });
    for (let i = 0; i < 3; i++)
      f.cy(0.028, 0.028, 0.04, accent, 0.08 + i * 0.13, ht - 0.17, dep / 2 + 0.03, { rx: Math.PI / 2 });
    f.to(0.27, 0.05, steel, 0, 0.48, dep / 2 + 0.02, { rough: 0.3 });
    f.cy(0.25, 0.25, 0.04, 0x1c2a38, 0, 0.48, dep / 2 + 0.01, { rx: Math.PI / 2, rough: 0.15, em: 0x2a4a6a, ei: 0.3 });
    register('washer', x, ht / 2, z, w, ht, dep + 0.1, 'floor', ry);
    collide(x, z, w, dep + 0.06, ry, ht);
  };
  const treadmill = (x, z, ry = 0) => {
    const f = L(x, z, ry);
    f.b(0.86, 0.16, 2.05, dark, 0, 0.14, 0);
    f.b(0.58, 0.05, 1.72, 0x14161a, 0, 0.24, 0.08, { rough: 1 });
    f.b(0.86, 0.3, 0.42, shade(dark, 1.3), 0, 0.24, -0.82);
    for (const sx of [-1, 1]) {
      f.b(0.07, 1.05, 0.07, steel, sx * 0.38, 0.78, -0.88);
      f.b(0.06, 0.06, 0.72, dark, sx * 0.38, 1.28, -0.56);
    }
    f.b(0.86, 0.34, 0.09, dark, 0, 1.42, -0.9);
    f.b(0.5, 0.22, 0.03, 0x1a3a5c, 0, 1.44, -0.85, { em: 0x2a7ab0, ei: 0.9 });
    register('treadmill', x, 0.8, z, 0.9, 1.6, 2.1, 'floor', ry);
    collide(x, z, 0.9, 2.1, ry, 1.4);
  };
  const pew = (x, z, ry, len = 5) => {
    const f = L(x, z, ry);
    f.b(len, 0.09, 0.52, wood, 0, 0.47, 0, { rough: 0.65 });
    f.b(len, 0.55, 0.09, wood, 0, 0.85, -0.28, { rough: 0.65 });
    f.b(len, 0.08, 0.14, woodD, 0, 1.16, -0.28);
    f.b(len - 0.3, 0.16, 0.05, shade(wood, 0.85), 0, 0.66, -0.2);
    for (const sx of [-1, 1]) {
      f.b(0.1, 1.05, 0.68, woodD, sx * (len / 2 - 0.05), 0.52, -0.02);
      f.sp(0.075, woodD, sx * (len / 2 - 0.05), 1.12, 0.24);
    }
    f.b(len - 0.4, 0.07, 0.3, shade(accent, 0.8), 0, 0.12, 0.42, { rough: 1 }); // kneeler
    register('pew', x, 0.6, z, len, 1.2, 0.95, 'floor', ry);
    collide(x, z, len, 0.8, ry, 1.1);
  };
  const theaterSeat = (x, z, ry) => {
    const f = L(x, z, ry);
    f.b(0.16, 0.42, 0.42, dark, 0, 0.21, -0.05);
    f.b(0.56, 0.13, 0.52, 0x8c1f28, 0, 0.49, 0.02, { rough: 1 });
    f.b(0.56, 0.66, 0.14, 0x8c1f28, 0, 0.88, -0.28, { rough: 1 });
    for (const sx of [-1, 1]) f.b(0.11, 0.36, 0.54, woodD, sx * 0.34, 0.58, 0);
    register('seat', x, 0.61, z, 0.78, 1.22, 0.72, 'floor', ry);
    collide(x, z, 0.72, 0.68, ry, 1.1);
  };
  const sculpture = (x, z) => {
    const ph = 1.02;
    B(0.95, 0.1, 0.95, shade(white, 0.82), x, 0.05, z);
    B(0.78, ph - 0.16, 0.78, white, x, ph / 2, z, { rough: 0.6 });
    B(0.92, 0.08, 0.92, shade(white, 0.9), x, ph - 0.04, z);
    register('plinth', x, ph / 2, z, 0.95, ph, 0.95, 'floor');
    collide(x, z, 0.95, 0.95, 0, ph);
    const kind = Math.floor(rng() * 4), c = pick([brass, 0xb8b0a0, accent, 0x8c4a32, steel]);
    if (kind === 0) { TO(0.34, 0.11, c, x, ph + 0.42, z, { ry: rng() * 1.2, rough: 0.35 });
      CY(0.05, 0.09, 0.16, dark, x, ph + 0.08, z); }
    else if (kind === 1) { SP(0.36, c, x, ph + 0.44, z, { rough: 0.3 });
      CY(0.16, 0.22, 0.14, dark, x, ph + 0.07, z); }
    else if (kind === 2) { CO(0.3, 0.95, c, x, ph + 0.55, z, { rough: 0.4 });
      CY(0.24, 0.28, 0.12, dark, x, ph + 0.06, z); }
    else { IC(0.4, c, x, ph + 0.48, z); CY(0.06, 0.1, 0.18, dark, x, ph + 0.09, z); }
    register('sculpture', x, ph + 0.5, z, 0.85, 1.0, 0.85, 'surface', 0, ph);
  };
  const car = (x, z, ry = 0, c = 0xb03a2e) => {
    const f = L(x, z, ry);
    f.b(4.5, 0.62, 1.88, c, 0, 0.62, 0, { rough: 0.3 });
    f.b(4.62, 0.22, 1.92, shade(c, 0.85), 0, 0.36, 0, { rough: 0.35 });
    f.b(2.3, 0.58, 1.72, 0x1a222c, -0.25, 1.2, 0, { rough: 0.15 });
    f.b(2.42, 0.09, 1.78, c, -0.25, 1.53, 0, { rough: 0.3 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      f.cy(0.35, 0.35, 0.26, 0x14161a, sx * 1.55, 0.35, sz * 0.86, { rx: Math.PI / 2, rough: 1 });
      f.cy(0.17, 0.17, 0.28, steel, sx * 1.55, 0.35, sz * 0.86, { rx: Math.PI / 2, rough: 0.3 });
    }
    for (const sz of [-1, 1]) {
      f.b(0.08, 0.16, 0.42, 0xfff2c8, 2.28, 0.72, sz * 0.62, { em: 0xffe9a0, ei: 0.7 });
      f.b(0.08, 0.14, 0.42, 0xc62828, -2.28, 0.72, sz * 0.62, { em: 0xc62828, ei: 0.5 });
    }
    f.b(0.06, 0.2, 1.0, dark, 2.3, 0.48, 0);
    register('car', x, 0.79, z, 4.66, 1.58, 1.98, 'floor', ry);
    collide(x, z, 4.6, 1.95, ry, 1.55);
  };
  const racking = (x, z, ry = 0, len = 3.8) => {
    const f = L(x, z, ry), ht = 3.3, dep = 1.15;
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      f.b(0.12, ht, 0.12, 0x2456a6, sx * (len / 2 - 0.08), ht / 2, sz * (dep / 2 - 0.08));
    for (let lv = 0; lv < 3; lv++) {
      const by = 0.42 + lv * 1.12;
      for (const sz of [-1, 1]) f.b(len, 0.13, 0.09, 0xe65100, 0, by, sz * (dep / 2 - 0.06));
      let cx = -len / 2 + 0.25;
      while (cx < len / 2 - 0.55) {
        const bw = 1.0 + rng() * 0.5, bh = 0.55 + rng() * 0.35;
        f.b(bw, bh, 0.85, pick([card, shade(card, 0.88), shade(card, 1.12)]),
            cx + bw / 2, by + 0.07 + bh / 2, 0, { rough: 1 });
        if (rng() < 0.5) f.b(bw * 0.9, 0.04, 0.2, shade(card, 0.75), cx + bw / 2, by + 0.09 + bh, 0);
        cx += bw + 0.12;
      }
    }
    f.b(len, 0.1, dep, steel, 0, ht - 0.05, 0);
    register('racking', x, ht / 2, z, len, ht, dep, 'floor', ry);
    collide(x, z, len, dep, ry, ht);
  };
  const forklift = (x, z, ry = 0) => {
    const f = L(x, z, ry), c = 0xf2b705;
    f.b(1.15, 0.72, 2.1, c, 0, 0.62, -0.25, { rough: 0.5 });
    f.b(1.05, 0.5, 0.5, shade(c, 0.85), 0, 0.55, -1.35);
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      f.cy(sz > 0 ? 0.34 : 0.27, sz > 0 ? 0.34 : 0.27, 0.24, 0x14161a,
           sx * 0.52, sz > 0 ? 0.34 : 0.27, sz > 0 ? 0.62 : -1.05, { rz: Math.PI / 2, rough: 1 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      f.b(0.07, 1.25, 0.07, dark, sx * 0.5, 1.6, sz > 0 ? 0.45 : -1.05);
    f.b(1.12, 0.07, 1.7, dark, 0, 2.26, -0.3);
    f.b(0.55, 0.12, 0.5, dark, 0, 1.05, -0.55);
    f.b(0.55, 0.55, 0.1, dark, 0, 1.38, -0.82);
    for (const sx of [-1, 1]) {
      f.b(0.1, 2.5, 0.12, steel, sx * 0.48, 1.25, 0.92);
      f.b(0.14, 0.05, 1.15, steel, sx * 0.32, 0.07, 1.55);
    }
    f.b(1.06, 0.1, 0.08, steel, 0, 2.45, 0.92);
    f.b(1.0, 0.42, 0.07, dark, 0, 0.42, 0.95);
    register('forklift', x, 1.25, z, 1.2, 2.5, 3.85, 'floor', ry);
    collide(x, z, 1.2, 3.6, ry, 2.4);
  };
  const recordsBin = (x, z, ry = 0) => {
    const len = 2.6, f = L(x, z, ry);
    f.b(len, 0.08, 0.78, woodD, 0, 0.42, 0);
    f.b(len, 0.62, 0.06, woodD, 0, 0.68, -0.36);
    f.b(len, 0.42, 0.06, woodD, 0, 0.58, 0.36);
    for (const sx of [-1, 1]) f.b(0.06, 0.98, 0.78, woodD, sx * (len / 2 - 0.03), 0.49, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      f.b(0.07, 0.4, 0.07, dark, sx * (len / 2 - 0.12), 0.2, sz * 0.3);
    let cx = -len / 2 + 0.22;
    while (cx < len / 2 - 0.35) {
      f.b(0.34, 0.36, 0.045, pick(BOOKS), cx + 0.17, 0.66, 0.05, { rx: -0.16 });
      cx += 0.2 + rng() * 0.1;
    }
    register('recordsBin', x, 0.5, z, len, 1.0, 0.82, 'floor', ry);
    collide(x, z, len, 0.82, ry, 0.95);
  };
  const ovenUnit = (x, z, ry, pizza = false) => {
    const f = L(x, z, ry), w = pizza ? 2.5 : 2.2, ht = 2.25, dep = 1.25;
    f.b(w, ht, dep, pizza ? 0x9a5a40 : steel, 0, ht / 2, 0, { rough: 0.8 });
    if (pizza) {
      f.b(1.35, 0.95, 0.12, 0x1a1210, 0, 1.12, dep / 2 - 0.02);
      f.cy(0.68, 0.68, 0.12, 0x1a1210, 0, 1.58, dep / 2 - 0.02, { rx: Math.PI / 2 });
      f.b(1.1, 0.1, 0.3, 0xe65100, 0, 0.78, dep / 2 - 0.05, { em: 0xff6d00, ei: 1.3 });
      f.b(w + 0.15, 0.16, dep + 0.35, 0x8c4a32, 0, 0.68, 0.12);
      f.cy(0.17, 0.2, 0.85, 0x6e6a62, 0.75, ht + 0.4, -0.25);
    } else {
      for (let i = 0; i < 2; i++) {
        const oy = 0.55 + i * 0.82;
        f.b(w - 0.4, 0.66, 0.07, dark, 0, oy, dep / 2 + 0.01);
        f.b(w - 0.7, 0.42, 0.04, 0x2a1c12, 0, oy, dep / 2 + 0.05, { em: 0xe65100, ei: 0.55 });
        f.cy(0.03, 0.03, w - 0.55, steel, 0, oy + 0.4, dep / 2 + 0.11, { rz: Math.PI / 2 });
      }
    }
    register('oven', x, (ht + (pizza ? 0.85 : 0)) / 2, z, w + 0.15, ht + (pizza ? 0.85 : 0), dep + 0.4, 'floor', ry);
    collide(x, z, w, dep + 0.2, ry, ht);
  };
  const toolCabinet = (x, z, ry = 0, c = 0xc62828) => {
    const f = L(x, z, ry), w = 1.15, ht = 1.32, dep = 0.58;
    f.b(w, ht - 0.14, dep, c, 0, (ht - 0.14) / 2 + 0.14, 0, { rough: 0.45 });
    for (let i = 0; i < 5; i++) {
      const dy = 0.32 + i * 0.2;
      f.b(w - 0.14, 0.16, 0.03, shade(c, 0.85), 0, dy, dep / 2 + 0.008);
      f.b(0.42, 0.03, 0.035, steel, 0, dy, dep / 2 + 0.035);
    }
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      f.cy(0.07, 0.07, 0.06, dark, sx * (w / 2 - 0.14), 0.07, sz * (dep / 2 - 0.12), { rz: Math.PI / 2 });
    register('toolCabinet', x, ht / 2, z, w, ht, dep + 0.08, 'floor', ry);
    collide(x, z, w, dep, ry, ht);
    return ht;
  };
  const tireStack = (x, z, n = 3) => {
    for (let i = 0; i < n; i++)
      TO(0.3, 0.13, 0x1c1e22, x + (i % 2) * 0.04, 0.14 + i * 0.26, z, { rx: Math.PI / 2, rough: 1 });
    register('tires', x, n * 0.13, z, 0.9, n * 0.26, 0.9, 'floor');
    collide(x, z, 0.85, 0.85, 0, n * 0.26);
  };
  const crate = (x, z, ry = 0, fruit = 0xe65100) => {
    const f = L(x, z, ry);
    f.b(0.78, 0.34, 0.58, wood, 0, 0.19, 0);
    for (const sz of [-1, 1]) f.b(0.82, 0.07, 0.05, woodD, 0, 0.38, sz * 0.28);
    for (let i = 0; i < 8; i++)
      f.sp(0.085, pick([fruit, shade(fruit, 1.25), 0x7cb342]),
           -0.27 + (i % 4) * 0.18, 0.42, -0.13 + Math.floor(i / 4) * 0.26);
    register('crate', x, 0.25, z, 0.84, 0.5, 0.64, 'floor', ry);
    collide(x, z, 0.8, 0.6, ry, 0.5);
  };
  const palletStack = (x, z, ry = 0) => {
    const f = L(x, z, ry);
    for (let i = 0; i < 5; i++) f.b(1.25, 0.035, 0.16, wood, 0, 0.14, -0.48 + i * 0.24);
    for (const sx of [-1, 0, 1]) for (const sz of [-1, 0, 1])
      f.b(0.16, 0.11, 0.16, woodD, sx * 0.5, 0.065, sz * 0.48);
    let y = 0.16;
    for (let lv = 0; lv < 3; lv++) {
      const bh = 0.42 + rng() * 0.14;
      f.b(1.12 - lv * 0.1, bh, 1.02 - lv * 0.08, pick([card, shade(card, 0.9)]), 0, y + bh / 2, 0, { rough: 1 });
      y += bh;
    }
    register('pallet', x, y / 2, z, 1.3, y, 1.2, 'floor', ry);
    collide(x, z, 1.28, 1.18, ry, y);
  };
  const luggageCart = (x, z, ry = 0) => {
    const f = L(x, z, ry);
    f.b(1.15, 0.08, 0.68, brass, 0, 0.3, 0, { rough: 0.35 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      f.cy(0.03, 0.03, 1.55, brass, sx * 0.53, 1.08, sz * 0.3);
      f.cy(0.11, 0.11, 0.07, dark, sx * 0.48, 0.11, sz * 0.3, { rz: Math.PI / 2 });
    }
    f.b(1.14, 0.06, 0.68, brass, 0, 1.88, 0);
    f.b(0.72, 0.52, 0.24, 0x7a3b2e, -0.12, 0.62, 0);
    f.b(0.6, 0.44, 0.22, 0x2456a6, 0.05, 1.1, 0.02);
    f.b(0.3, 0.05, 0.06, dark, -0.12, 0.92, 0);
    register('luggageCart', x, 0.96, z, 1.2, 1.92, 0.74, 'floor', ry);
    collide(x, z, 1.18, 0.72, ry, 1.9);
  };
  const piano = (x, z, ry = 0) => {
    const f = L(x, z, ry);
    f.b(1.5, 0.24, 2.15, 0x14161a, 0, 0.82, 0, { rough: 0.25 });
    f.cy(0.75, 0.75, 0.24, 0x14161a, 0, 0.82, -1.05, { rough: 0.25 });
    f.b(1.44, 0.05, 2.0, 0x1e2126, 0, 1.18, -0.25, { rx: -0.32, rough: 0.25 });
    f.b(1.3, 0.07, 0.34, white, 0, 0.76, 1.18);
    f.b(1.24, 0.03, 0.16, dark, 0, 0.8, 1.1);
    for (const [lx, lz] of [[-0.62, 0.95], [0.62, 0.95], [0, -1.35]])
      f.b(0.11, 0.72, 0.11, 0x14161a, lx, 0.36, lz);
    register('piano', x, 0.72, z, 1.56, 1.44, 3.0, 'floor', ry);
    collide(x, z, 1.55, 2.9, ry, 1.2);
  };
  const jukebox = (x, z, ry = 0) => {
    const f = L(x, z, ry);
    f.b(0.95, 1.15, 0.62, 0x8c1f28, 0, 0.58, 0, { rough: 0.4 });
    f.cy(0.48, 0.48, 0.62, 0x8c1f28, 0, 1.15, 0, { rx: Math.PI / 2, rough: 0.4 });
    f.cy(0.36, 0.36, 0.05, 0xf2d492, 0, 1.18, 0.32, { rx: Math.PI / 2, em: 0xf2b705, ei: 0.8 });
    f.b(0.62, 0.5, 0.05, 0x2a1c12, 0, 0.72, 0.32, { em: 0xe65100, ei: 0.4 });
    for (let i = 0; i < 5; i++)
      f.sp(0.035, pick(BOOKS), -0.32 + i * 0.16, 0.32, 0.34, { em: pick(BOOKS), ei: 0.8 });
    register('jukebox', x, 0.82, z, 0.98, 1.64, 0.68, 'floor', ry);
    collide(x, z, 0.95, 0.65, ry, 1.6);
  };
  const barberChair = (x, z, ry) => {
    const f = L(x, z, ry);
    f.cy(0.36, 0.4, 0.07, steel, 0, 0.035, 0, { rough: 0.3 });
    f.cy(0.09, 0.11, 0.42, steel, 0, 0.28, 0, { rough: 0.3 });
    f.b(0.62, 0.16, 0.6, dark, 0, 0.58, 0, { rough: 0.85 });
    f.b(0.6, 0.72, 0.14, dark, 0, 1.02, -0.3, { rough: 0.85 });
    f.b(0.34, 0.2, 0.1, shade(dark, 1.3), 0, 1.5, -0.32);
    f.b(0.05, 0.16, 0.05, steel, 0, 1.34, -0.32);
    for (const sx of [-1, 1]) {
      f.b(0.08, 0.05, 0.52, woodD, sx * 0.38, 0.82, 0);
      f.b(0.05, 0.2, 0.05, steel, sx * 0.38, 0.7, 0.18);
    }
    f.b(0.5, 0.04, 0.34, steel, 0, 0.22, 0.48, { rx: 0.25 });
    f.b(0.05, 0.3, 0.05, steel, 0, 0.36, 0.34);
    register('barberChair', x, 0.8, z, 0.86, 1.6, 1.15, 'floor', ry);
    collide(x, z, 0.84, 1.05, ry, 1.4);
  };
  const examBed = (x, z, ry = 0) => {
    const f = L(x, z, ry);
    f.b(0.85, 0.5, 2.05, steel, 0, 0.32, 0, { rough: 0.5 });
    f.b(0.92, 0.16, 2.15, 0xdceef2, 0, 0.66, 0, { rough: 0.9 });
    f.b(0.92, 0.05, 1.5, white, 0, 0.76, 0.25, { rough: 1 });
    f.b(0.92, 0.42, 0.14, 0xdceef2, 0, 0.88, -1.02, { rx: -0.35 });
    f.sp(0.26, white, 0, 0.82, -0.82, { scale: [1.3, 0.45, 0.9], rough: 1 });
    f.cy(0.09, 0.09, 0.7, white, 0, 0.86, -1.14, { rz: Math.PI / 2, rough: 1 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      f.cy(0.07, 0.07, 0.06, dark, sx * 0.34, 0.07, sz * 0.88, { rz: Math.PI / 2 });
    register('examBed', x, 0.55, z, 0.95, 1.1, 2.3, 'floor', ry);
    collide(x, z, 0.92, 2.2, ry, 0.9);
  };
  const weightRack = (x, z, ry = 0) => {
    const f = L(x, z, ry), len = 2.6;
    for (const sx of [-1, 1]) f.b(0.09, 0.95, 0.55, dark, sx * (len / 2 - 0.06), 0.48, 0);
    for (const ty of [0.32, 0.78]) f.b(len, 0.07, 0.5, shade(dark, 1.4), 0, ty, 0);
    for (let tier = 0; tier < 2; tier++) {
      const ty = tier ? 0.82 : 0.36;
      for (let i = 0; i < 5; i++) {
        const px = -len / 2 + 0.35 + i * 0.48, r = 0.11 + tier * 0.035 + i * 0.012;
        f.cy(0.025, 0.025, 0.34, steel, px, ty + r, 0, { rx: Math.PI / 2 });
        for (const sz of [-1, 1]) f.cy(r, r, 0.07, 0x1c1e22, px, ty + r, sz * 0.15, { rx: Math.PI / 2 });
      }
    }
    register('weightRack', x, 0.55, z, len, 1.1, 0.62, 'floor', ry);
    collide(x, z, len, 0.6, ry, 1.0);
  };
  const exerciseBike = (x, z, ry = 0) => {
    const f = L(x, z, ry);
    f.b(0.55, 0.08, 1.15, dark, 0, 0.06, 0);
    f.to(0.3, 0.045, steel, 0, 0.36, 0.42, { ry: Math.PI / 2 });
    f.b(0.09, 0.62, 0.09, steel, 0, 0.45, 0.1);
    f.b(0.34, 0.09, 0.42, dark, 0, 0.92, -0.28);
    f.b(0.07, 0.75, 0.07, steel, 0, 0.72, 0.48);
    f.b(0.52, 0.06, 0.08, dark, 0, 1.12, 0.48);
    f.b(0.34, 0.24, 0.05, dark, 0, 1.28, 0.5);
    f.b(0.28, 0.17, 0.02, 0x1a3a5c, 0, 1.28, 0.53, { em: 0x2a7ab0, ei: 0.8 });
    register('bike', x, 0.7, z, 0.6, 1.42, 1.25, 'floor', ry);
    collide(x, z, 0.58, 1.2, ry, 1.3);
  };
  const trashCan = (x, z, c = steel) => {
    CY(0.3, 0.25, 0.78, c, x, 0.39, z, { rough: 0.5 });
    TO(0.3, 0.03, shade(c, 0.75), x, 0.78, z, { rx: Math.PI / 2 });
    CY(0.27, 0.27, 0.04, 0x22262b, x, 0.77, z);
    register('trashCan', x, 0.4, z, 0.66, 0.8, 0.66, 'floor');
    collide(x, z, 0.6, 0.6, 0, 0.8);
  };
  const queuePost = (x, z) => {
    CY(0.19, 0.21, 0.05, brass, x, 0.025, z, { rough: 0.35 });
    CY(0.028, 0.028, 0.92, brass, x, 0.51, z, { rough: 0.35 });
    SP(0.055, brass, x, 1.0, z, { rough: 0.3 });
    register('queuePost', x, 0.53, z, 0.42, 1.06, 0.42, 'floor');
  };
  const ropeBetween = (x1, z1, x2, z2) => {
    const mx = (x1 + x2) / 2, mz = (z1 + z2) / 2;
    const len = Math.hypot(x2 - x1, z2 - z1), ry = Math.atan2(x2 - x1, z2 - z1) - Math.PI / 2;
    // three sagging segments between the post tops
    for (let i = 0; i < 3; i++) {
      const t0 = i / 3, t1 = (i + 1) / 3;
      const sag = t => 0.95 - Math.sin(t * Math.PI) * 0.17;
      const ax = x1 + (x2 - x1) * t0, az = z1 + (z2 - z1) * t0;
      const bx = x1 + (x2 - x1) * t1, bz = z1 + (z2 - z1) * t1;
      const segLen = Math.hypot(bx - ax, bz - az, sag(t1) - sag(t0));
      B(segLen, 0.045, 0.045, 0x7a1020, (ax + bx) / 2, (sag(t0) + sag(t1)) / 2, (az + bz) / 2,
        { ry, rz: Math.atan2(sag(t1) - sag(t0), len / 3), rough: 1 });
    }
    register('rope', mx, 0.87, mz, len, 0.22, 0.08, 'mounted', ry);
  };
  const bookStack = (x, z, surfY, n = 3) => {
    let y = surfY;
    for (let i = 0; i < n; i++) {
      const th = 0.04 + rng() * 0.03;
      B(0.3 - i * 0.03, th, 0.22, pick(BOOKS), x, y + th / 2, z, { ry: (rng() - 0.5) * 0.5 });
      y += th;
    }
    register('books', x, (surfY + y) / 2, z, 0.34, y - surfY, 0.26, 'surface', 0, surfY);
  };
  const coatRack = (x, z) => {
    CY(0.26, 0.3, 0.05, woodD, x, 0.025, z);
    CY(0.035, 0.045, 1.78, woodD, x, 0.92, z);
    for (let i = 0; i < 4; i++) { const a = i / 4 * Math.PI * 2 + 0.4;
      CY(0.018, 0.018, 0.3, brass, x + Math.cos(a) * 0.14, 1.66, z + Math.sin(a) * 0.14,
         { rz: Math.cos(a) * 1.1, rx: -Math.sin(a) * 1.1 }); }
    B(0.42, 0.72, 0.14, accent, x + 0.2, 1.24, z, { rough: 1 }); // hanging coat
    register('coatRack', x, 0.92, z, 0.85, 1.84, 0.7, 'floor');
    collide(x, z, 0.55, 0.55, 0, 1.8);
  };

  // ---- shell: floor, ceiling, walls, exit door, trim, ceiling lights ----
  const kind = type.kind;
  const FLOOR_STYLE = { diner: 'checker', shop: 'tile', lobby: 'wood', living: 'wood',
    office: 'carpet', bank: 'stone', museum: 'stone', library: 'wood', subway: 'tile',
    bar: 'wood', bakery: 'checker', laundry: 'tile', gym: 'concrete', hotel: 'carpet',
    class: 'wood', clinic: 'tile', books: 'wood', records: 'carpet', pizza: 'tile',
    barber: 'checker', garage: 'concrete', warehouse: 'concrete', church: 'wood',
    theater: 'carpet', penthouse: 'wood' }[kind] || 'wood';
  const fm = floorMat(FLOOR_STYLE);
  const floorOpts = fm ? { mat: fm } : {};
  if (kind === 'subway') {
    // platform floor only; the track pit is lower, built in the layout
    B(W, 0.2, D - 3.2, type.floor, 0, -0.1, 1.6, floorOpts);
    B(W, 1.05, 0.18, 0x2c3034, 0, -0.55, -D / 2 + 3.2); // pit wall / platform edge face
  } else {
    B(W, 0.2, D, type.floor, 0, -0.1, 0, floorOpts);
  }
  B(W, 0.2, D, shade(type.wall, 1.06), 0, H + 0.1, 0);
  B(W, H, 0.25, type.wall, 0, H / 2, -D / 2);
  B(0.25, H, D, type.wall, -W / 2, H / 2, 0);
  B(0.25, H, D, type.wall, W / 2, H / 2, 0);
  const seg = (W - 1.6) / 2;
  B(seg, H, 0.25, type.wall, -(0.8 + seg / 2), H / 2, D / 2);
  B(seg, H, 0.25, type.wall, 0.8 + seg / 2, H / 2, D / 2);
  B(1.6, H - 2.3, 0.25, type.wall, 0, 2.3 + (H - 2.3) / 2, D / 2);
  // exit door: frame jambs + header, panelled slab in the gap, handle, sign
  {
    const f = L(0, D / 2 - 0.06, Math.PI);
    f.b(0.14, 2.42, 0.3, woodD, -0.86, 1.21, 0);
    f.b(0.14, 2.42, 0.3, woodD, 0.86, 1.21, 0);
    f.b(1.86, 0.16, 0.3, woodD, 0, 2.4, 0);
    f.b(1.52, 2.28, 0.09, shade(accent, 0.62), 0, 1.14, -0.1, { rough: 0.6 });
    for (const py of [0.62, 1.62]) f.b(1.1, 0.82, 0.04, shade(accent, 0.5), 0, py, -0.04);
    f.sp(0.055, brass, -0.58, 1.05, 0.02, { rough: 0.3 });
    f.b(0.05, 0.05, 0.14, brass, -0.58, 1.05, -0.03);
    f.b(1.7, 0.05, 0.34, steel, 0, 0.025, 0.02); // threshold
    register('door', 0, 1.24, D / 2 - 0.06, 1.9, 2.48, 0.42, 'mounted');
    poster('S', 0, 2.72, 0.85, 0.3, 'exit', 0x0d5c2e, 0x128a43, 'EXIT',
           { kind: 'exitSign', frame: dark, em: 0x1db954, ei: 0.85 });
  }
  // baseboards + crown trim, wainscot panels (two-tone walls)
  const trimC = (kind === 'theater' || kind === 'records' || kind === 'bar') ? shade(accent, 0.8) : white;
  const trimRun = (side, along, len, y, hgt, dep, c, propKind) => {
    const a = wallAt(side, along, dep), f = L(a.x, a.z, a.ry);
    f.b(len, hgt, dep, c, 0, y, 0, { rough: 0.7 });
    register(propKind, a.x, y, a.z, len, hgt, dep, 'wall', a.ry);
  };
  for (const [side, len] of [['N', W], ['W', D], ['E', D]]) {
    trimRun(side, 0, len - 0.2, 0.09, 0.18, 0.05, trimC, 'baseboard');
    trimRun(side, 0, len - 0.2, H - 0.11, 0.22, 0.07, trimC, 'crownTrim');
  }
  for (const sx of [-1, 1]) { // south runs split around the door
    const len = W / 2 - 1.0, along = sx * (0.95 + len / 2);
    trimRun('S', along, len, 0.09, 0.18, 0.05, trimC, 'baseboard');
    trimRun('S', along, len, H - 0.11, 0.22, 0.07, trimC, 'crownTrim');
  }
  const NO_WAINSCOT = ['subway', 'gym', 'warehouse', 'garage', 'theater', 'museum',
                       'office', 'clinic', 'laundry', 'penthouse'];
  if (!NO_WAINSCOT.includes(kind)) {
    const wainsC = ['church', 'library', 'books', 'bar', 'records'].includes(kind)
      ? woodD : shade(accent, 0.72);
    const panels = (side, total, from, to) => {
      const n = Math.max(1, Math.round((to - from) / 2.6)), pw = (to - from) / n;
      for (let i = 0; i < n; i++) {
        const along = from + (i + 0.5) * pw;
        const a = wallAt(side, along, 0.045), f = L(a.x, a.z, a.ry);
        f.b(pw - 0.22, 0.82, 0.045, wainsC, 0, 0.59, 0, { rough: 0.8 });
        f.b(pw - 0.1, 0.07, 0.07, shade(wainsC, 1.2), 0, 1.03, 0.01);
        register('wainscot', a.x, 0.6, a.z, pw - 0.1, 0.92, 0.08, 'wall', a.ry);
      }
    };
    panels('N', W, -W / 2 + 0.3, W / 2 - 0.3);
    panels('W', D, -D / 2 + 0.3, D / 2 - 0.3);
    panels('E', D, -D / 2 + 0.3, D / 2 - 0.3);
    panels('S', W, -W / 2 + 0.3, -1.05);
    panels('S', W, 1.05, W / 2 - 0.3);
  }
  // ceiling light panels (flush fixtures on a proper grid)
  if (!['church', 'theater'].includes(kind)) {
    const nx = Math.max(2, Math.min(4, Math.round(W / 6)));
    const nz = Math.max(1, Math.min(3, Math.round(D / 7)));
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const x = nx === 1 ? 0 : -W / 2 + (i + 0.5) * W / nx;
      const z = nz === 1 ? 0 : -D / 2 + (j + 0.5) * D / nz;
      ceilLight(x, z, { dim: kind === 'bar' || kind === 'records' });
    }
  }
  const rows = (fn, nx, nz, dx, dz, x0, z0) => {
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) fn(x0 + i * dx, z0 + j * dz, i, j);
  };
  const wallShelf = (side, along, o = {}) => {
    const dep = o.dep ?? 0.4, a = wallAt(side, along, dep);
    shelf(a.x, a.z, a.ry, o);
  };
  const windowsSides = (zs, y = 2.15, w = 1.5, h = 1.5, o = {}) => {
    for (const side of ['W', 'E']) for (const z of zs) windowWall(side, z, y, w, h, o);
  };

  // ---- per-kind layouts (south-centre entry aisle kept clear) ----
  switch (kind) {
    case 'diner': {
      counter(0, -D / 2 + 2.2, 0, 9, { c: steel, topC: white });
      for (let i = 0; i < 5; i++) stool(-3.4 + i * 1.7, -D / 2 + 3.35, { c: accent });
      poster('N', 0, 2.62, 6.4, 1.05, 'menu', 0x2e2a24, accent, 'MENU');
      for (const px of [-3, 0, 3]) pendant(px, -D / 2 + 2.2, 1.15, accent);
      for (const sx of [-1, 1]) for (const bz of [-2.4, 0.1, 2.6]) {
        const bx = sx * (W / 2 - 1.55), ry = sx < 0 ? Math.PI / 2 : -Math.PI / 2;
        boothSeat(bx + sx * 0.85, bz, ry, 1.9, accent);
        boothSeat(bx - sx * 0.85, bz, ry + Math.PI, 1.9, accent);
        table(bx, bz, { w: 1.7, d: 0.85, c: white, ry: Math.PI / 2 });
      }
      roundTable(-2.3, 0.9); chair(-3.25, 0.9, Math.PI / 2); chair(-1.35, 0.9, -Math.PI / 2);
      roundTable(2.3, 0.9); chair(1.35, 0.9, Math.PI / 2); chair(3.25, 0.9, -Math.PI / 2);
      jukebox(W / 2 - 1.0, D / 2 - 1.15, -0.5);
      windowsSides([-3.6, 3.9], 2.3, 1.7, 1.25);
      sign('S', -4.6, 2.6, 3.2, 0.62, 'DINER');
      break;
    }
    case 'shop': {
      for (const fx of [-3.7, 0, 3.7]) fridgeCase(fx, -D / 2 + 0.55, 0);
      sign('N', 0, 2.78, 4.6, 0.6, 'BODEGA');
      for (const sx of [-1, 1]) for (const sz of [-1.9, 0.7])
        shelf(sx * 2.85, sz, 0, { len: 3.5, fill: 'products', c: steel, h: 1.95, levels: 3 });
      counter(W / 2 - 0.85, 2.9, -Math.PI / 2, 3.0, { c: wood });
      crate(-W / 2 + 1.0, 3.3, 0.2, 0xe65100);
      crate(-W / 2 + 1.05, 2.35, -0.15, 0x7cb342);
      crate(-W / 2 + 2.0, 3.35, 0, 0xf2b705);
      poster('S', -3.8, 2.0, 1.3, 1.7, 'poster', cream, accent, 'FRESH');
      windowsSides([3.6], 2.45, 1.4, 1.0);
      trashCan(3.9, D / 2 - 0.85);
      break;
    }
    case 'lobby': case 'hotel': {
      const big = kind === 'hotel';
      counter(0, -D / 2 + 2.3, 0, big ? 9 : 7, { c: woodD, topC: cream, h: 1.14 });
      keyBoard('N', 0, 2.35, big ? 5 : 3.8);
      sign('N', 0, big ? 3.6 : 3.25, 4.4, 0.66, big ? 'HOTEL' : 'LOBBY', brass);
      for (const px of [-2.6, 2.6]) pendant(px, -D / 2 + 2.3, big ? 2.0 : 1.5, brass);
      rug(0, -0.85, big ? 5.4 : 4.2, big ? 4.4 : 3.2, big ? 0x6d1f2c : accent);
      sofa(-(big ? 3.6 : 2.9), -0.7, Math.PI / 2, big ? 0x6d1f2c : accent);
      sofa(big ? 3.6 : 2.9, -0.7, -Math.PI / 2, big ? 0x6d1f2c : accent);
      table(0, -0.7, { w: 1.5, d: 0.85, c: woodD });
      bookStack(-0.35, -0.7, 0.75, 3);
      armchair(-1.9, 1.35, Math.PI - 0.35, shade(accent, 1.15));
      armchair(1.9, 1.35, Math.PI + 0.35, shade(accent, 1.15));
      floorLamp(-(W / 2 - 1.0), -2.6); floorLamp(W / 2 - 1.0, -2.6);
      if (big) {
        column(-7.2, -0.7, 0.42); column(7.2, -0.7, 0.42);
        chandelier(0, -0.7, 1.9);
        piano(-7.0, 3.9, 0.5);
        luggageCart(6.9, 4.4, -0.4);
        bench(0, 2.55, Math.PI, 2.4, woodD);
        windowsSides([-3.8, 2.8], 2.9, 1.9, 2.6, { mullions: 2 });
      } else {
        windowsSides([-3.2, 2.4], 2.35, 1.6, 1.9);
        coatRack(W / 2 - 0.95, D / 2 - 1.0);
        poster('W', 2.4, 2.0, 1.15, 1.5, 'art', cream, accent);
        poster('E', 2.4, 2.0, 1.15, 1.5, 'art', cream, shade(accent, 0.7));
      }
      poster('S', -4.2, 2.1, 1.3, 1.6, 'art', cream, accent);
      poster('S', 4.2, 2.1, 1.3, 1.6, 'art', cream, shade(accent, 1.3));
      break;
    }
    case 'living': {
      const consY = mediaConsole(0, -D / 2 + 0.55, 0, 2.5);
      tvStand(0, -D / 2 + 0.55, 0, 1.85, consY);
      rug(0, -1.85, 3.7, 2.9, accent);
      sofa(0, -0.55, Math.PI, accent, 2.4);
      table(0, -1.95, { w: 1.25, d: 0.68, c: woodD, h: 0.46 });
      bookStack(-0.32, -1.95, 0.46, 2);
      armchair(3.35, -1.7, Math.PI + 0.55, shade(accent, 1.3));
      wallShelf('W', -1.1, { len: 3.0, fill: 'books' });
      fireplace('E', -1.1);
      floorLamp(-3.1, -0.5);
      table(-1.95, -0.55, { w: 0.55, d: 0.55, h: 0.58, c: woodD, kind: 'sideTable' });
      tableLamp(-1.95, -0.55, 0.58);
      poster('N', -3.6, 2.15, 1.05, 1.35, 'art', cream, accent);
      poster('N', 3.6, 2.15, 1.05, 1.35, 'art', cream, shade(accent, 0.65));
      windowWall('W', 1.9, 2.1, 1.5, 1.6);
      windowWall('E', 1.9, 2.1, 1.5, 1.6);
      bench(-3.6, D / 2 - 0.62, Math.PI, 1.9, wood, { back: false });
      coatRack(4.55, D / 2 - 0.95);
      sconce('S', -3.6, 2.15); sconce('S', 3.6, 2.15);
      poster('S', 3.6, 2.9, 1.1, 0.8, 'art', cream, accent);
      break;
    }
    case 'office': {
      poster('N', -2.6, 1.95, 4.6, 1.7, 'whiteboard', 0xf7fafc, accent, 'Q3 PLAN',
             { kind: 'whiteboard', frame: steel });
      sign('N', 4.6, 2.55, 3.4, 0.62, 'OFFICE');
      clockWall('N', 7.6, 2.5);
      rows((x, z) => { desk(x, z, 0, { mug: rng() < 0.5 }); officeChair(x - 0.15, z + 0.92, Math.PI); },
           4, 3, 4.0, 2.9, -6, -3.3);
      wallShelf('W', -1.5, { len: 4.2, fill: 'supplies', c: steel, levels: 3 });
      wallShelf('E', -1.5, { len: 4.2, fill: 'books', c: steel, levels: 3 });
      counter(-5.2, D / 2 - 0.62, Math.PI, 3.2, { c: steel, h: 0.92, kind: 'cabinet' });
      counter(5.2, D / 2 - 0.62, Math.PI, 3.2, { c: steel, h: 0.92, kind: 'cabinet' });
      windowsSides([-4.2, 2.6], 2.2, 1.8, 1.5);
      poster('S', -5.2, 2.2, 1.5, 1.1, 'poster', cream, accent, 'TEAM');
      poster('S', 5.2, 2.2, 1.5, 1.1, 'map', cream, accent);
      trashCan(7.9, 4.9);
      break;
    }
    case 'bank': {
      vaultDoor('N', 0, 1.75);
      sign('N', -5.6, 3.4, 4.2, 0.66, 'BANK', accent);
      clockWall('N', 5.8, 3.3);
      const topY = counter(0, -D / 2 + 3.0, 0, 12, { c: woodD, topC: cream, h: 1.12 });
      for (let i = 0; i < 5; i++) { // teller glass dividers on the counter
        const gx = -4.8 + i * 2.4;
        B(0.05, 0.85, 0.85, glassC, gx, topY + 0.44, -D / 2 + 3.0, { op: 0.28, rough: 0.1 });
        B(0.09, 0.06, 0.9, brass, gx, topY + 0.89, -D / 2 + 3.0);
        register('tellerGlass', gx, topY + 0.45, -D / 2 + 3.0, 0.1, 0.9, 0.9, 'surface', 0, topY);
      }
      for (let i = 0; i < 4; i++) {
        const mx = -3.6 + i * 2.4;
        monitor(mx, -D / 2 + 2.82, 0, topY, { screen: 0x14301e });
        chair(mx, -D / 2 + 2.05, 0, dark);
      }
      column(-6.6, 0.6, 0.44, 0xe4dcc8); column(6.6, 0.6, 0.44, 0xe4dcc8);
      for (const qx of [-3.2, 0, 3.2]) queuePost(qx, -0.7);
      ropeBetween(-3.2, -0.7, 0, -0.7); ropeBetween(0, -0.7, 3.2, -0.7);
      for (const sx of [-1, 1]) {
        table(sx * 4.6, 2.5, { w: 1.6, d: 0.95 });
        chair(sx * 4.6 - 0.5, 3.45, Math.PI); chair(sx * 4.6 + 0.5, 3.45, Math.PI);
        chair(sx * 4.6, 1.55, 0);
        bookStack(sx * 4.6, 2.5, 0.75, 2);
      }
      sofa(-7.6, 3.4, Math.PI / 2, accent, 2.0);
      sofa(7.6, 3.4, -Math.PI / 2, accent, 2.0);
      windowsSides([-3.4, 3.4], 2.9, 1.9, 2.4, { mullions: 2 });
      poster('S', -4.6, 2.4, 1.6, 1.15, 'poster', cream, accent, 'SAVE');
      poster('S', 4.6, 2.4, 1.6, 1.15, 'poster', cream, shade(accent, 1.3), 'GROW');
      break;
    }
    case 'museum': {
      sign('N', 0, 4.3, 5.2, 0.8, 'MUSEUM', shade(accent, 0.9));
      rows((x, z) => sculpture(x, z), 4, 3, 5.0, 4.1, -7.5, -4.4);
      for (let i = 0; i < 4; i++)
        poster('N', -7.5 + i * 5, 2.9, 2.3, 1.7, 'art', cream, pick(BOOKS), '', { frame: brass, kind: 'painting' });
      for (const side of ['W', 'E']) for (const az of [-3.4, 1.8])
        poster(side, az, 2.9, 2.1, 1.6, 'art', cream, pick(BOOKS), '', { frame: brass, kind: 'painting' });
      bench(0, -2.4, 0, 2.6, wood, { back: false });
      bench(0, 1.7, 0, 2.6, wood, { back: false });
      poster('S', -5.5, 2.6, 2.0, 1.5, 'art', cream, accent, '', { frame: brass, kind: 'painting' });
      poster('S', 5.5, 2.6, 2.0, 1.5, 'art', cream, shade(accent, 0.7), '', { frame: brass, kind: 'painting' });
      trashCan(9.6, 6.2); trashCan(-9.6, 6.2);
      break;
    }
    case 'library': {
      sign('N', 0, 3.55, 4.6, 0.66, 'LIBRARY', woodD);
      clockWall('N', 5.6, 3.2);
      for (const sx of [-1, 1]) for (const sz of [-3.1, -0.1])
        shelf(sx * 4.9, sz, 0, { len: 4.6, fill: 'books', c: woodD, h: 2.35 });
      wallShelf('W', 2.9, { len: 3.4, fill: 'books', c: woodD, levels: 3 });
      wallShelf('E', 2.9, { len: 3.4, fill: 'books', c: woodD, levels: 3 });
      desk(0, -D / 2 + 1.05, 0, { w: 3.0, monitor: true, c: woodD });
      chair(0, -D / 2 + 0.32, 0, woodD);
      for (const sx of [-1, 1]) {
        rug(sx * 4.4, 3.1, 4.4, 2.7, shade(accent, 0.85));
        table(sx * 4.4, 3.1, { w: 2.7, d: 1.15, c: woodD });
        chair(sx * 4.4 - 0.8, 4.05, Math.PI, woodD); chair(sx * 4.4 + 0.8, 4.05, Math.PI, woodD);
        chair(sx * 4.4 - 0.8, 2.15, 0, woodD); chair(sx * 4.4 + 0.8, 2.15, 0, woodD);
        tableLamp(sx * 4.4, 3.1, 0.75);
        bookStack(sx * 4.4 - 1.05, 3.1, 0.75, 3);
      }
      armchair(-7.9, -4.6, 0.7, accent); armchair(7.9, -4.6, -0.7, accent);
      floorLamp(-7.9, -3.4); floorLamp(7.9, -3.4);
      windowsSides([-4.9], 2.9, 1.7, 1.8);
      poster('S', -4.4, 2.5, 1.4, 1.05, 'poster', cream, accent, 'READ');
      poster('S', 4.4, 2.5, 1.4, 1.05, 'map', cream, accent);
      break;
    }
    case 'subway': {
      // track pit: sunken floor, ties, two steel rails, dark tunnel mouths
      B(W, 0.16, 3.2, 0x1e2126, 0, -1.08, -D / 2 + 1.6);
      for (let tx = -W / 2 + 0.5; tx < W / 2; tx += 0.85)
        B(0.28, 0.09, 2.3, 0x3a2e22, tx, -0.96, -D / 2 + 1.55);
      for (const rz of [-D / 2 + 0.95, -D / 2 + 2.15]) {
        B(W, 0.14, 0.09, steel, 0, -0.85, rz, { rough: 0.25 });
        B(W, 0.05, 0.16, shade(steel, 0.7), 0, -0.94, rz);
      }
      register('tracks', 0, -0.75, -D / 2 + 1.55, W, 0.5, 2.6, 'mounted');
      B(W, 0.035, 0.55, 0xf2b705, 0, 0.018, -D / 2 + 3.55, { rough: 0.9 }); // tactile edge strip
      for (let tx = -W / 2 + 0.4; tx < W / 2; tx += 0.8)
        CY(0.055, 0.055, 0.035, shade(0xf2b705, 0.85), tx, 0.04, -D / 2 + 3.55);
      register('platformEdge', 0, 0.03, -D / 2 + 3.55, W, 0.06, 0.55, 'floor');
      // tiled stripe + station name on the far wall, above the tracks
      trimRun('N', 0, W - 0.4, 2.05, 0.62, 0.05, accent, 'tileStripe');
      sign('N', 0, 3.05, 7.5, 0.85, 'DOWNTOWN', 0x22262b);
      for (const sx of [-1, 1]) {
        const a = wallAt('N', sx * (W / 2 - 1.7), 0.1), f = L(a.x, a.z, a.ry);
        f.b(3.2, 2.5, 0.1, 0x0c0e11, 0, 0.35, 0);
        register('tunnelMouth', a.x, 0.35, a.z, 3.2, 2.5, 0.1, 'wall', a.ry);
      }
      for (let i = 0; i < 6; i++) column(-9.5 + i * 3.8, -0.55, 0.24, steel);
      for (const bx of [-8.2, -4.1, 4.1, 8.2]) bench(bx, D / 2 - 0.72, Math.PI, 3.1, wood);
      for (const px of [-6.2, -3.1, 3.1, 6.2])
        poster('S', px, 2.15, 1.35, 1.85, 'poster', cream, pick(BOOKS), pick(['RIDE', 'CITY', 'GO', 'NYC']));
      poster('S', -10.2, 2.1, 1.9, 1.6, 'map', cream, accent, '', { kind: 'map' });
      poster('S', 10.2, 2.1, 1.9, 1.6, 'map', cream, accent, '', { kind: 'map' });
      // hanging sign on rods to the ceiling
      {
        const sy = 2.85;
        for (const sx of [-1, 1]) CY(0.022, 0.022, H - sy - 0.3, steel, sx * 1.7, (H + sy + 0.3) / 2, -0.55);
        B(4.4, 0.62, 0.09, 0x22262b, 0, sy, -0.55);
        const sm = artMat('sign', 0x22262b, 0x2e333a, 'DOWNTOWN  ->');
        B(4.25, 0.5, 0.03, 0x2e333a, 0, sy, -0.49, sm ? { mat: sm } : { em: accent, ei: 0.4 });
        B(4.25, 0.5, 0.03, 0x2e333a, 0, sy, -0.61, sm ? { mat: sm } : { em: accent, ei: 0.4 });
        const ht = H - (sy - 0.31);
        register('hangingSign', 0, H - ht / 2, -0.55, 4.4, ht, 0.14, 'ceiling');
      }
      trashCan(-2.1, 3.7); trashCan(2.1, 3.7);
      // ticket machine + turnstiles at the east end
      {
        const f = L(W / 2 - 0.55, 2.2, -Math.PI / 2);
        f.b(0.95, 1.85, 0.55, steel, 0, 0.93, 0, { rough: 0.4 });
        f.b(0.62, 0.5, 0.05, 0x1a3a5c, 0, 1.42, 0.29, { em: 0x2a7ab0, ei: 0.9 });
        f.b(0.5, 0.08, 0.05, dark, 0, 0.95, 0.29);
        f.b(0.34, 0.3, 0.05, dark, 0, 0.55, 0.29);
        register('ticketMachine', W / 2 - 0.55, 0.93, 2.2, 0.62, 1.86, 0.98, 'floor', -Math.PI / 2);
        collide(W / 2 - 0.55, 2.2, 0.6, 0.98, 0, 1.85);
      }
      for (const tz of [3.6, 4.55]) {
        const f = L(W / 2 - 1.9, tz, 0);
        f.b(1.5, 0.95, 0.34, steel, 0, 0.48, 0, { rough: 0.4 });
        for (let i = 0; i < 3; i++)
          f.cy(0.025, 0.025, 0.62, steel, 0.55, 0.95, 0, { rz: Math.PI / 2, ry: i * Math.PI * 2 / 3 });
        register('turnstile', W / 2 - 1.9, 0.5, tz, 1.55, 1.0, 0.4, 'floor');
        collide(W / 2 - 1.9, tz, 1.5, 0.38, 0, 0.95);
      }
      break;
    }
    case 'bar': {
      const topY = counter(-W / 2 + 1.55, 0, Math.PI / 2, 7.2, { c: woodD, topC: shade(wood, 1.1), h: 1.12 });
      wallShelf('W', 0, { len: 6.4, fill: 'bottles', c: woodD, h: 2.5, dep: 0.34, levels: 3 });
      mirror('W', 0, 2.85, 5.6, 0.62);
      for (let i = 0; i < 5; i++) stool(-W / 2 + 2.55, -2.6 + i * 1.3, { h: 0.8, c: 0x7a1020, back: true, ry: -Math.PI / 2 });
      for (const pz of [-2.4, 0, 2.4]) pendant(-W / 2 + 1.55, pz, 1.25, brass);
      for (const [tx, tz] of [[-0.6, -2.7], [3.4, -2.7], [-0.6, 2.7], [3.4, 2.7]]) {
        roundTable(tx, tz, { c: woodD });
        chair(tx - 0.95, tz, Math.PI / 2, 0x7a1020); chair(tx + 0.95, tz, -Math.PI / 2, 0x7a1020);
        CY(0.04, 0.05, 0.16, 0xf2d492, tx + 0.18, 0.84, tz + 0.1, { rough: 0.2 });
      }
      sign('E', 0, 2.45, 3.0, 0.72, 'BAR', 0xe91e63);
      poster('S', -4.2, 2.05, 1.25, 1.65, 'poster', cream, accent, 'LIVE');
      poster('N', 3.6, 2.05, 1.25, 1.65, 'poster', cream, shade(accent, 0.7), 'JAZZ');
      windowWall('E', -2.9, 2.35, 1.4, 1.1, { glow: 0x8fb6cc, ei: 0.5, frame: woodD });
      windowWall('E', 2.9, 2.35, 1.4, 1.1, { glow: 0x8fb6cc, ei: 0.5, frame: woodD });
      plant(W / 2 - 0.95, D / 2 - 0.95, 0.9);
      break;
    }
    case 'bakery': case 'pizza': {
      const pizza = kind === 'pizza';
      poster('N', -2.2, 2.68, 4.6, 1.0, 'menu', 0x2e2a24, accent, pizza ? 'PIZZA' : 'BAKERY');
      sign('N', 3.9, 2.72, 2.6, 0.6, pizza ? 'SLICES' : 'FRESH');
      if (pizza) {
        counter(-1.2, -D / 2 + 2.3, 0, 7.6, { c: woodD });
        ovenUnit(4.15, -D / 2 + 1.05, 0, true);
        for (let i = 0; i < 4; i++) stool(-3.9 + i * 1.7, -D / 2 + 3.45, { c: accent });
      } else {
        displayCase(-1.4, -D / 2 + 2.35, 0, 6.4);
        counter(3.6, -D / 2 + 2.35, 0, 2.6, { c: wood });
        wallShelf('N', -1.6, { len: 5.6, fill: 'bread', c: wood, h: 2.0, levels: 3 });
        ovenUnit(4.35, -D / 2 + 1.0, 0, false);
      }
      for (const px of [-3.2, 0.2]) pendant(px, -D / 2 + 2.35, 1.2, accent);
      for (const [tx, tz] of [[-3.9, -0.7], [0, -0.7], [3.9, -0.7], [-3.9, 2.3], [3.9, 2.3]]) {
        table(tx, tz, { w: 1.05, d: 0.85, c: white });
        chair(tx - 0.88, tz, Math.PI / 2); chair(tx + 0.88, tz, -Math.PI / 2);
        CY(0.16, 0.13, 0.03, white, tx, 0.77, tz);
        SP(0.09, pizza ? 0xe8b04b : 0xd2691e, tx, 0.81, tz, { scale: [1.3, 0.5, 1.3] });
      }
      poster('W', 1.6, 2.1, 1.2, 1.6, 'poster', cream, accent, pizza ? 'HOT' : 'CAKE');
      poster('E', 1.6, 2.1, 1.2, 1.6, 'art', cream, shade(accent, 0.7));
      windowsSides([-3.4], 2.3, 1.5, 1.25);
      trashCan(-5.0, D / 2 - 0.85);
      break;
    }
    case 'laundry': {
      sign('N', 0, 2.75, 4.8, 0.64, 'LAUNDRY');
      for (let i = 0; i < 6; i++) {
        washer(-W / 2 + 0.62, -3.1 + i * 1.06, Math.PI / 2, i % 2 ? 0xdceef2 : white);
        washer(W / 2 - 0.62, -3.1 + i * 1.06, -Math.PI / 2, i % 2 ? white : 0xdceef2);
      }
      for (let i = 0; i < 5; i++) washer(-2.3 + i * 1.15, -D / 2 + 0.62, 0, white);
      table(0, -0.9, { w: 3.6, d: 1.15, c: white, h: 0.88, kind: 'foldingTable' });
      for (const bx of [-1.2, 0.1, 1.3]) {
        B(0.62, 0.3, 0.46, pick(BOOKS), bx, 1.03, -0.9, { rough: 1 });
        register('laundryBasket', bx, 1.03, -0.9, 0.66, 0.3, 0.5, 'surface', 0, 0.88);
      }
      bench(-3.4, D / 2 - 0.72, Math.PI, 3.0, steel);
      bench(3.4, D / 2 - 0.72, Math.PI, 3.0, steel);
      wallShelf('S', -5.3, { len: 2.2, fill: 'supplies', c: steel, h: 1.9 });
      poster('S', 5.3, 2.1, 1.3, 1.7, 'poster', cream, accent, 'WASH');
      windowsSides([3.7], 2.4, 1.5, 1.1);
      trashCan(5.9, D / 2 - 0.85);
      plant(-5.9, D / 2 - 0.95, 0.85);
      break;
    }
    case 'gym': {
      mirror('N', 0, 1.85, 11.5, 2.1);
      sign('N', 0, 3.35, 3.6, 0.62, 'GYM');
      clockWall('N', 7.4, 3.2);
      for (let i = 0; i < 5; i++) treadmill(-6 + i * 3, -3.55, 0);
      weightRack(W / 2 - 0.55, -0.6, -Math.PI / 2);
      weightRack(W / 2 - 0.55, 2.6, -Math.PI / 2);
      for (const bz of [-1.2, 1.3]) {
        bench(5.6, bz, Math.PI / 2, 1.7, dark, { back: false });
        const f = L(5.6, bz, 0);
        f.b(0.34, 0.09, 0.9, accent, 0, 0.55, 0);
      }
      for (let i = 0; i < 3; i++) exerciseBike(-7.6, -0.6 + i * 1.7, Math.PI / 2);
      for (let i = 0; i < 3; i++) {
        rug(-3.4 + i * 2.2, 3.6, 1.9, 0.85, pick([accent, 0x2456a6, 0x2e7d32]));
      }
      tvWall('W', 0.2, 2.65, 1.95);
      poster('W', 4.2, 2.2, 1.35, 1.8, 'poster', cream, accent, 'STRONG');
      poster('S', -4.6, 2.3, 1.6, 1.15, 'poster', cream, shade(accent, 0.8), 'TRAIN');
      poster('S', 4.6, 2.3, 1.6, 1.15, 'art', cream, accent);
      windowWall('W', -4.3, 2.7, 1.7, 1.3);
      trashCan(7.9, 5.0);
      plant(-7.9, 5.0, 0.9);
      break;
    }
    case 'class': {
      poster('N', 0, 2.05, 6.6, 1.75, 'board', 0x2e5e4e, shade(accent, 0.75), 'LESSON',
             { kind: 'chalkboard', frame: woodD });
      clockWall('N', 5.3, 2.7);
      desk(-3.4, -D / 2 + 1.55, 0, { w: 2.0, monitor: false, c: wood });
      chair(-3.4, -D / 2 + 0.78, 0, woodD);
      bookStack(-3.9, -D / 2 + 1.55, 0.75, 3);
      SP(0.24, 0x7fb2d9, 3.6, 1.06, -D / 2 + 1.5, { rough: 0.5 });
      CY(0.05, 0.16, 0.34, woodD, 3.6, 0.82, -D / 2 + 1.5);
      table(3.6, -D / 2 + 1.5, { w: 0.8, d: 0.8, c: wood, kind: 'sideTable' });
      register('globe', 3.6, 1.02, -D / 2 + 1.5, 0.5, 0.54, 0.5, 'surface', 0, 0.75);
      rows((x, z) => { table(x, z, { w: 1.15, d: 0.72, c: wood, kind: 'schoolDesk' });
                       chair(x, z + 0.78, Math.PI, accent);
                       if (rng() < 0.6) bookStack(x + 0.28, z, 0.75, 2); },
           4, 3, 3.0, 2.25, -4.5, -1.7);
      wallShelf('E', 0.6, { len: 4.4, fill: 'books', c: wood });
      poster('W', -1.6, 2.2, 1.9, 1.45, 'map', cream, accent, '', { kind: 'map' });
      poster('W', 1.9, 2.2, 1.25, 1.65, 'poster', cream, accent, 'ABC');
      windowWall('E', -3.3, 2.25, 1.6, 1.5);
      poster('S', -4.4, 2.2, 1.5, 1.1, 'art', cream, accent);
      plant(-W / 2 + 0.95, -D / 2 + 0.95, 0.9);
      trashCan(W / 2 - 0.85, D / 2 - 0.85);
      break;
    }
    case 'clinic': {
      counter(0, -D / 2 + 2.15, 0, 6.4, { c: white, topC: shade(accent, 1.25) });
      crossWall('N', 0, 2.55, 0.42, accent);
      sign('N', -4.3, 2.6, 3.0, 0.6, 'CLINIC');
      clockWall('N', 4.5, 2.6);
      for (let i = 0; i < 4; i++) chair(-W / 2 + 0.72, -1.5 + i * 1.25, Math.PI / 2, accent, { legC: steel });
      for (let i = 0; i < 3; i++) chair(-3.6 + i * 1.3, D / 2 - 0.72, Math.PI, accent, { legC: steel });
      table(-W / 2 + 0.75, 2.9, { w: 0.7, d: 0.7, h: 0.56, c: white, kind: 'sideTable' });
      bookStack(-W / 2 + 0.75, 2.9, 0.56, 2);
      examBed(W / 2 - 1.15, -1.4, 0);
      wallCabinet('E', -3.6, 2.15, 1.9, 1.0, white);
      wallShelf('E', 1.6, { len: 3.0, fill: 'supplies', c: white, h: 1.95 });
      // privacy screen: three hinged panels beside the exam bed
      {
        let px = 3.1, pz = -2.75, ang = 0.5;
        for (let i = 0; i < 3; i++) {
          const f = L(px, pz, ang);
          f.b(1.05, 1.62, 0.05, 0xdceef2, 0, 0.95, 0, { rough: 1 });
          f.b(1.1, 0.07, 0.07, steel, 0, 1.79, 0);
          for (const sx of [-1, 1]) f.b(0.06, 0.95, 0.06, steel, sx * 0.5, 0.48, 0);
          register('privacyScreen', px, 0.92, pz, 1.12, 1.84, 0.12, 'floor', ang);
          px += Math.cos(ang) * 1.05; pz -= Math.sin(ang) * 1.05; ang -= 0.85;
        }
      }
      stool(4.3, 0.6, { h: 0.58, c: accent });
      desk(-4.6, -D / 2 + 1.0, 0, { w: 1.9, c: white, mug: true });
      officeChair(-4.75, -D / 2 + 0.35, 0, dark);
      tvWall('S', -2.3, 2.52, 1.6);
      poster('S', 4.4, 2.15, 1.3, 1.7, 'poster', cream, accent, 'HEALTH');
      poster('W', 3.9, 2.15, 1.2, 1.6, 'art', cream, shade(accent, 1.3));
      windowWall('W', -3.7, 2.3, 1.5, 1.3);
      plant(W / 2 - 0.95, D / 2 - 0.95, 0.9);
      trashCan(2.9, D / 2 - 0.85);
      break;
    }
    case 'books': {
      sign('N', 0, 3.05, 4.8, 0.64, 'BOOKS', woodD);
      for (const sx of [-1, 1]) for (const sz of [-2.7, 0.35])
        shelf(sx * 3.95, sz, 0, { len: 4.7, fill: 'books', c: woodD, h: 2.3 });
      wallShelf('W', -3.9, { len: 2.6, fill: 'books', c: woodD, levels: 3 });
      wallShelf('E', -3.9, { len: 2.6, fill: 'books', c: woodD, levels: 3 });
      table(0, -D / 2 + 1.15, { w: 2.6, d: 1.05, c: woodD, kind: 'displayTable' });
      bookStack(-0.8, -D / 2 + 1.15, 0.75, 4); bookStack(0.1, -D / 2 + 1.15, 0.75, 3);
      bookStack(0.9, -D / 2 + 1.15, 0.75, 5);
      counter(W / 2 - 1.9, 3.7, -0.35, 3.0, { c: woodD });
      rug(-4.7, 3.6, 3.4, 2.6, shade(accent, 0.85));
      armchair(-5.5, 3.5, Math.PI / 2 + 0.4, accent);
      armchair(-3.9, 4.15, Math.PI - 0.3, shade(accent, 1.25));
      floorLamp(-6.5, 4.5);
      table(-4.7, 3.35, { w: 0.6, d: 0.6, h: 0.56, c: woodD, kind: 'sideTable' });
      bookStack(-4.7, 3.35, 0.56, 2);
      poster('S', 3.8, 2.3, 1.35, 1.75, 'poster', cream, accent, 'READ');
      windowsSides([3.9], 2.35, 1.5, 1.4);
      break;
    }
    case 'records': {
      sign('N', 0, 2.8, 4.4, 0.66, 'RECORDS', accent);
      for (const bx of [-3.7, 0, 3.7]) for (const bz of [-2.5, 0.05]) recordsBin(bx, bz, 0);
      wallShelf('W', -1.2, { len: 5.4, fill: 'records', c: dark, h: 2.25, levels: 3 });
      wallShelf('E', -1.2, { len: 5.4, fill: 'records', c: dark, h: 2.25, levels: 3 });
      counter(W / 2 - 1.75, 3.6, -0.3, 2.9, { c: dark, topC: wood });
      // listening station: desk + turntable + headphones stand
      desk(-4.7, 3.55, Math.PI / 2, { w: 1.9, monitor: false, c: dark });
      {
        const f = L(-4.7, 3.55, Math.PI / 2);
        f.b(0.52, 0.09, 0.46, woodD, -0.35, 0.8, 0);
        f.cy(0.19, 0.19, 0.025, 0x14161a, -0.42, 0.86, 0);
        f.cy(0.06, 0.06, 0.03, accent, -0.42, 0.87, 0);
        f.b(0.04, 0.03, 0.34, steel, -0.08, 0.87, 0.05, { ry: 0.6 });
        register('turntable', -4.7, 0.82, 3.2, 0.56, 0.14, 0.52, 'surface', 0, 0.75);
      }
      stool(-3.75, 3.55, { h: 0.62, c: accent });
      sofa(-1.6, D / 2 - 0.78, Math.PI, shade(accent, 0.75), 2.0);
      poster('S', 3.9, 2.1, 1.3, 1.7, 'poster', cream, accent, 'VINYL');
      poster('N', -4.9, 2.15, 1.2, 1.6, 'poster', cream, shade(accent, 1.3), 'LIVE');
      poster('N', 4.9, 2.15, 1.2, 1.6, 'art', cream, accent);
      plant(-W / 2 + 0.9, D / 2 - 0.9, 0.85);
      break;
    }
    case 'barber': {
      sign('N', 0, 2.8, 3.6, 0.62, 'BARBER');
      for (const bz of [-2.45, 0, 2.45]) {
        barberChair(-3.55, bz, -Math.PI / 2);
        mirror('W', bz, 1.95, 1.35, 1.65);
      }
      counter(-W / 2 + 0.55, 0, Math.PI / 2, 6.6, { c: woodD, h: 0.92, dep: 0.55 });
      for (const bz of [-2.45, 0, 2.45]) {
        const bx = -W / 2 + 0.55;
        CY(0.04, 0.05, 0.22, pick(BOOKS), bx, 1.03, bz - 0.4, { rough: 0.3 });
        B(0.34, 0.05, 0.24, white, bx, 0.95, bz + 0.35, { rough: 1 });
        register('barberTools', bx, 1.02, bz, 0.3, 0.24, 1.0, 'surface', 0, 0.92);
      }
      sofa(W / 2 - 0.95, -0.6, -Math.PI / 2, accent, 2.1);
      table(W / 2 - 1.85, -0.6, { w: 0.95, d: 0.55, h: 0.46, c: woodD, ry: Math.PI / 2 });
      bookStack(W / 2 - 1.85, -0.6, 0.46, 2);
      wallShelf('S', -3.7, { len: 2.4, fill: 'supplies', c: wood, h: 1.9 });
      poster('E', 2.6, 2.1, 1.2, 1.6, 'poster', cream, accent, 'CUTS');
      poster('N', -3.9, 2.15, 1.15, 1.5, 'art', cream, shade(accent, 1.3));
      clockWall('N', 3.9, 2.55);
      windowWall('E', -3.1, 2.25, 1.4, 1.35);
      stool(3.6, 2.9, { h: 0.6, c: dark });
      plant(W / 2 - 0.9, D / 2 - 0.9, 0.85);
      break;
    }
    case 'garage': {
      sign('N', -3.4, 3.35, 4.4, 0.66, 'GARAGE');
      clockWall('N', 3.2, 3.3);
      car(-2.6, -1.3, 0, pick([0xb03a2e, 0x2456a6, 0x2e7d32, 0xe8e8e8]));
      for (const sz of [-1, 1]) { // two-post lift beside the car, arms under it
        const px = -2.6, pz = -1.3 + sz * 1.75;
        B(0.42, 3.1, 0.42, 0x2456a6, px, 1.55, pz);
        B(0.7, 0.14, 0.7, dark, px, 0.07, pz);
        B(0.16, 0.1, 1.15, steel, px - 0.7, 0.32, pz - sz * 0.55, { ry: sz * 0.5 });
        B(0.16, 0.1, 1.15, steel, px + 0.7, 0.32, pz - sz * 0.55, { ry: -sz * 0.5 });
        register('liftPost', px, 1.55, pz, 0.72, 3.1, 0.72, 'floor');
        collide(px, pz, 0.5, 0.5, 0, 3.1);
      }
      toolCabinet(W / 2 - 0.62, -2.6, -Math.PI / 2);
      toolCabinet(W / 2 - 0.62, -1.25, -Math.PI / 2, 0x2456a6);
      const benchY = counter(W / 2 - 0.75, 1.7, -Math.PI / 2, 3.6, { c: woodD, h: 0.95, kind: 'workbench' });
      B(0.42, 0.3, 0.3, steel, W / 2 - 0.75, benchY + 0.15, 0.9); // bench vise
      register('vise', W / 2 - 0.75, benchY + 0.15, 0.9, 0.46, 0.3, 0.34, 'surface', 0, benchY);
      bookStack(W / 2 - 0.75, 2.4, benchY, 2);
      wallShelf('N', 4.6, { len: 4.6, fill: 'supplies', c: steel, h: 2.3 });
      wallShelf('W', -3.4, { len: 3.6, fill: 'supplies', c: steel, h: 2.3 });
      tireStack(-6.9, -4.7, 4); tireStack(6.9, 4.7, 3);
      CY(0.34, 0.34, 0.95, 0x2456a6, 5.6, 0.48, -4.9, { rough: 0.5 }); // oil drum
      TO(0.34, 0.025, shade(0x2456a6, 0.7), 5.6, 0.72, -4.9, { rx: Math.PI / 2 });
      register('drum', 5.6, 0.48, -4.9, 0.72, 0.96, 0.72, 'floor');
      collide(5.6, -4.9, 0.68, 0.68, 0, 0.95);
      { // air compressor: horizontal tank on feet + motor
        const f = L(-6.7, 2.6, Math.PI / 2);
        f.cy(0.34, 0.34, 1.25, 0xc62828, 0, 0.48, 0, { rz: Math.PI / 2, rough: 0.45 });
        f.b(0.55, 0.4, 0.45, dark, 0, 0.98, 0);
        for (const sx of [-1, 1]) f.b(0.12, 0.22, 0.5, dark, sx * 0.45, 0.11, 0);
        register('compressor', -6.7, 0.6, 2.6, 0.75, 1.2, 1.35, 'floor', Math.PI / 2);
        collide(-6.7, 2.6, 0.72, 1.3, 0, 1.15);
      }
      { // ladder leaning on the east wall
        const a = wallAt('E', 4.6, 0.55), f = L(a.x, a.z, a.ry);
        for (const sx of [-1, 1]) f.b(0.06, 3.1, 0.06, steel, sx * 0.26, 1.55, 0.1, { rx: 0.16 });
        for (let i = 0; i < 7; i++) f.b(0.52, 0.05, 0.05, steel, 0, 0.35 + i * 0.42, 0.1 - i * 0.045);
        register('ladder', a.x, 1.55, a.z, 0.62, 3.1, 0.55, 'wall', a.ry);
      }
      B(1.15, 0.09, 0.5, accent, -2.6, 0.07, 1.15); // creeper board
      register('creeper', -2.6, 0.06, 1.15, 1.18, 0.12, 0.54, 'floor');
      stool(1.8, 2.9, { h: 0.62, c: dark });
      palletStack(-6.6, 4.8, 0.15);
      poster('W', 0.8, 2.4, 1.35, 1.8, 'poster', cream, accent, 'SPEED');
      poster('S', -4.8, 2.4, 1.6, 1.15, 'art', cream, shade(accent, 0.8));
      windowsSides([-4.9], 3.15, 1.7, 1.0);
      trashCan(3.4, D / 2 - 0.85);
      break;
    }
    case 'warehouse': {
      sign('N', 0, 4.6, 5.4, 0.8, 'WAREHOUSE', accent);
      for (const rz of [-4.9, -1.3, 2.3]) for (const rx of [-7.7, -2.85, 2.85, 7.7])
        if (!(rz === 2.3 && rx > 0)) racking(rx, rz, 0, 3.9);
      forklift(6.4, 4.6, Math.PI);
      palletStack(-6.4, 5.3, 0.1); palletStack(-8.3, 5.1, -0.08); palletStack(-4.6, 5.5, 0);
      crate(3.4, 6.2, 0.2, 0xe65100); crate(4.35, 6.25, -0.1, 0xf2b705);
      desk(9.2, 6.3, Math.PI, { w: 1.9, c: steel, mug: true });
      officeChair(9.05, 5.45, 0, dark);
      wallShelf('E', 3.4, { len: 3.2, fill: 'supplies', c: steel, h: 2.2 });
      poster('S', -4.8, 2.8, 1.7, 1.2, 'poster', cream, accent, 'SAFETY');
      clockWall('S', 4.8, 3.4);
      windowsSides([-5.6, 0, 5.6], 4.6, 2.2, 1.3, { mullions: 2 });
      trashCan(-9.8, 6.5);
      break;
    }
    case 'church': {
      crossWall('N', 0, 4.7, 1.15, brass);
      for (const sx of [-1, 1]) { // organ pipes flanking the altar
        const f = L(sx * 5.6, -D / 2 + 0.75, 0);
        f.b(2.2, 1.1, 0.9, woodD, 0, 0.55, 0);
        for (let i = 0; i < 7; i++) {
          const ph = 1.7 + Math.sin(i / 6 * Math.PI) * 1.5;
          f.cy(0.11, 0.13, ph, steel, -0.84 + i * 0.28, 1.1 + ph / 2, 0, { rough: 0.3 });
        }
        register('organ', sx * 5.6, 2.05, -D / 2 + 0.75, 2.25, 4.1, 0.95, 'floor');
        collide(sx * 5.6, -D / 2 + 0.75, 2.2, 0.9, 0, 2.5);
      }
      counter(0, -D / 2 + 2.5, 0, 3.6, { c: white, topC: cream, h: 1.12, dep: 1.15, kind: 'altar' });
      B(2.6, 0.09, 0.8, shade(accent, 0.85), 0, 1.17, -D / 2 + 2.5, { rough: 1 });
      for (const sx of [-1, 1]) {
        CY(0.035, 0.05, 0.42, brass, sx * 1.35, 1.33, -D / 2 + 2.5);
        SP(0.045, 0xfff2c8, sx * 1.35, 1.6, -D / 2 + 2.5, { em: 0xffe9a0, ei: 1.7 });
        register('altarCandle', sx * 1.35, 1.37, -D / 2 + 2.5, 0.14, 0.5, 0.14, 'surface', 0, 1.12);
      }
      bookStack(0, -D / 2 + 2.5, 1.21, 1);
      { // lectern
        const f = L(2.9, -D / 2 + 3.4, Math.PI + 0.3);
        f.b(0.55, 0.08, 0.55, woodD, 0, 0.04, 0);
        f.b(0.16, 1.15, 0.16, woodD, 0, 0.62, 0);
        f.b(0.72, 0.06, 0.55, wood, 0, 1.28, 0, { rx: -0.42 });
        register('lectern', 2.9, 0.7, -D / 2 + 3.4, 0.78, 1.4, 0.72, 'floor', 0.3);
        collide(2.9, -D / 2 + 3.4, 0.6, 0.6, 0, 1.3);
      }
      for (const sx of [-1, 1]) { // candle stands
        const cx = sx * 2.7, cz = -D / 2 + 4.3;
        CY(0.26, 0.3, 0.06, brass, cx, 0.03, cz);
        CY(0.03, 0.03, 1.35, brass, cx, 0.72, cz);
        for (let i = 0; i < 5; i++) {
          const a = i / 5 * Math.PI * 2;
          CY(0.028, 0.028, 0.22, cream, cx + Math.cos(a) * 0.2, 1.5, cz + Math.sin(a) * 0.2);
          SP(0.032, 0xfff2c8, cx + Math.cos(a) * 0.2, 1.65, cz + Math.sin(a) * 0.2,
             { em: 0xffe9a0, ei: 1.7 });
        }
        register('candleStand', cx, 0.85, cz, 0.62, 1.7, 0.62, 'floor');
        collide(cx, cz, 0.55, 0.55, 0, 1.6);
      }
      rug(0, -0.6, 2.0, 11.5, shade(accent, 0.8));
      for (const sx of [-1, 1]) for (let i = 0; i < 5; i++)
        pew(sx * 3.55, -4.3 + i * 2.3, 0, 5.1);
      for (const side of ['W', 'E']) for (const wz of [-6.5, -2.2, 2.2, 6.5])
        windowWall(side, wz, 3.7, 1.5, 3.9, { stained: true, frame: woodD });
      chandelier(0, -3.4, 2.1); chandelier(0, 2.6, 2.1);
      plant(-4.7, -D / 2 + 2.2, 1.0); plant(4.7, -D / 2 + 2.2, 1.0);
      { // baptismal font near the door
        const fx = -6.3, fz = D / 2 - 1.6;
        CY(0.22, 0.34, 0.85, 0xb8b0a0, fx, 0.43, fz);
        CY(0.52, 0.34, 0.34, 0xd8d2c2, fx, 1.0, fz);
        CY(0.44, 0.44, 0.04, 0x7fb2d9, fx, 1.16, fz, { rough: 0.15, em: 0x4a7ab0, ei: 0.35 });
        register('font', fx, 0.59, fz, 1.08, 1.18, 1.08, 'floor');
        collide(fx, fz, 0.95, 0.95, 0, 1.15);
      }
      poster('S', -4.6, 2.9, 1.5, 2.0, 'art', cream, accent, '', { frame: brass, kind: 'painting' });
      poster('S', 4.6, 2.9, 1.5, 2.0, 'art', cream, shade(accent, 0.7), '', { frame: brass, kind: 'painting' });
      break;
    }
    case 'theater': {
      // stage platform with steps, proscenium, pleated curtain, screen glow
      B(W * 0.82, 1.0, 4.5, woodD, 0, 0.5, -D / 2 + 2.45);
      B(W * 0.82, 0.07, 4.5, wood, 0, 1.035, -D / 2 + 2.45, { rough: 0.6 });
      register('stage', 0, 0.54, -D / 2 + 2.45, W * 0.82, 1.07, 4.5, 'floor');
      collide(0, -D / 2 + 2.45, W * 0.82, 4.5, 0, 1.07);
      for (const sx of [-1, 1]) for (let i = 0; i < 3; i++)
        B(1.1, 0.34, 0.42, woodD, sx * (W * 0.41 - 0.55), 0.17 + i * 0.34, -D / 2 + 4.9 - i * 0.4);
      for (const sx of [-1, 1]) column(sx * (W * 0.41 + 0.5), -D / 2 + 4.4, 0.36, 0x8c6d3f);
      B(W * 0.9, 1.3, 0.5, shade(accent, 0.75), 0, H - 0.65, -D / 2 + 4.4);
      register('proscenium', 0, H - 0.65, -D / 2 + 4.4, W * 0.9, 1.3, 0.5, 'ceiling');
      // curtain: pleated vertical half-rounds from valance to the stage
      {
        const cz = -D / 2 + 1.15, top = H - 0.55, bot = 1.07, ch = top - bot;
        const n = 30;
        for (let i = 0; i < n; i++) {
          const cx = -W * 0.36 + (i + 0.5) * (W * 0.72) / n;
          CY(0.27, 0.3, ch, i % 2 ? 0x7a1020 : 0x94182c, cx, bot + ch / 2, cz + (i % 2) * 0.09,
             { scale: [1, 1, 0.55], rough: 1 });
        }
        B(W * 0.76, 0.62, 0.42, 0x6d0e1c, 0, top + 0.2, cz, { rough: 1 }); // valance
        TO(0.16, 0.035, brass, -W * 0.3, 2.6, cz + 0.3);
        TO(0.16, 0.035, brass, W * 0.3, 2.6, cz + 0.3);
        register('curtain', 0, (H + bot) / 2, cz, W * 0.76, H - bot, 0.55, 'ceiling');
      }
      for (let r = 0; r < 4; r++) for (const sx of [-1, 1]) for (let i = 0; i < 6; i++)
        theaterSeat(sx * (1.3 + i * 1.0), -1.7 + r * 1.85, Math.PI);
      rug(0, 0.2, 1.7, 7.4, 0x6d1f2c);
      for (const side of ['W', 'E']) for (const az of [-1.5, 2.6]) sconce(side, az, 2.7);
      poster('S', -5.2, 2.5, 1.5, 2.1, 'poster', cream, accent, 'SHOW');
      poster('S', 5.2, 2.5, 1.5, 2.1, 'poster', cream, shade(accent, 0.8), 'LIVE');
      ceilLight(-4.5, 1.2, { dim: true }); ceilLight(4.5, 1.2, { dim: true });
      ceilLight(0, 5.6, { dim: true });
      trashCan(-8.9, 6.9); trashCan(8.9, 6.9);
      break;
    }
    case 'penthouse': {
      // floor-to-ceiling window wall with skyline glow
      windowWall('N', -3.4, 2.05, 9.6, 3.5, { mullions: 5, glow: 0xa8cdea, ei: 1.05, city: true, frame: dark });
      windowWall('E', -4.2, 2.05, 3.6, 3.5, { mullions: 2, glow: 0xa8cdea, ei: 1.0, city: true, frame: dark });
      rug(-4.3, -1.1, 4.6, 3.7, 0x546e7a);
      sofa(-5.9, -1.1, Math.PI / 2, 0xd8d8de, 2.5);
      table(-4.15, -1.1, { w: 1.3, d: 0.72, h: 0.44, c: white, ry: Math.PI / 2 });
      bookStack(-4.15, -1.35, 0.44, 2);
      const consY = mediaConsole(-2.35, -1.1, -Math.PI / 2, 2.4);
      tvStand(-2.35, -1.1, -Math.PI / 2, 1.95, consY);
      armchair(-6.9, -3.9, Math.PI / 2 + 0.6, accent);
      floorLamp(-7.9, 0.6);
      // kitchen: island with stools + pendants, counter run + tall fridge
      counter(4.6, -2.9, 0, 4.4, { c: dark, topC: white, h: 0.98, dep: 1.05, kind: 'kitchenIsland' });
      for (let i = 0; i < 3; i++) stool(3.3 + i * 1.3, -1.75, { h: 0.72, c: accent, back: true, ry: Math.PI });
      for (const px of [3.3, 4.6, 5.9]) pendant(px, -2.9, 1.25, dark);
      counter(W / 2 - 0.62, -2.9, -Math.PI / 2, 4.6, { c: dark, topC: white, h: 0.95, dep: 0.72, kind: 'kitchenCounter' });
      wallCabinet('E', -2.9, 2.55, 3.6, 0.95, shade(dark, 1.35));
      {
        const f = L(W / 2 - 0.62, 0.15, -Math.PI / 2);
        f.b(1.05, 2.05, 0.78, steel, 0, 1.03, 0, { rough: 0.35 });
        f.b(0.03, 1.8, 0.04, shade(steel, 0.7), 0, 1.1, 0.4);
        for (const sx of [-1, 1]) f.cy(0.022, 0.022, 0.72, dark, sx * 0.09, 1.25, 0.45);
        f.b(0.4, 0.55, 0.04, dark, -0.26, 1.35, 0.4);
        register('fridge', W / 2 - 0.62, 1.03, 0.15, 0.85, 2.06, 1.08, 'floor', -Math.PI / 2);
        collide(W / 2 - 0.62, 0.15, 0.82, 1.06, 0, 2.05);
      }
      // dining set + bed zone + shelf
      table(5.0, 2.3, { w: 2.1, d: 1.1, c: woodD });
      chair(4.35, 3.25, Math.PI, dark); chair(5.65, 3.25, Math.PI, dark);
      chair(4.35, 1.35, 0, dark); chair(5.65, 1.35, 0, dark);
      pendant(5.0, 2.3, 1.45, brass);
      bed(-6.55, 4.35, Math.PI / 2, { w: 1.9, len: 2.35, blanket: 0x546e7a });
      table(-7.9, 2.75, { w: 0.55, d: 0.55, h: 0.56, c: woodD, kind: 'sideTable' });
      tableLamp(-7.9, 2.75, 0.56);
      table(-7.9, 5.95, { w: 0.55, d: 0.55, h: 0.56, c: woodD, kind: 'sideTable' });
      bookStack(-7.9, 5.95, 0.56, 2);
      wallShelf('S', 3.6, { len: 3.2, fill: 'books', c: dark, h: 2.15 });
      poster('S', -3.2, 2.25, 1.5, 1.9, 'art', cream, accent, '', { frame: dark, kind: 'painting' });
      plant(-8.1, -5.5, 1.1); plant(1.6, -5.6, 0.95);
      break;
    }
    default:
      table(0, 0); chair(0, 0.9, Math.PI);
  }
  // potted plants flanking the entry in the friendlier interiors
  if (['diner', 'shop', 'lobby', 'hotel', 'living', 'office', 'bank', 'museum',
       'library', 'bakery', 'pizza', 'books', 'barber', 'penthouse'].includes(kind)) {
    plant(-2.35, D / 2 - 1.1, 0.92);
    plant(2.35, D / 2 - 1.1, 0.92);
  }

  // Spawn clear of furniture AND of every low prop bbox: the fixed centre
  // spawn sat inside a table / shelf in several interiors, so collision
  // shoved the player on the first frame. Search a small deterministic grid
  // for the nearest clear spot (0.55 m clearance), preferring the centre
  // aisle and staying out of exit-prompt range.
  const exit = { x: 0, z: D / 2 - 0.7 };
  const blocked = (x, z) => {
    if (circlePushout(x, z, 0.55, colliders)) return true;
    for (const p of props) {
      if (p.y - p.h / 2 > 1.9 || p.y + p.h / 2 < 0.02) continue; // overhead / underfoot-none
      const dx = Math.max(Math.abs(x - p.x) - p.w / 2, 0);
      const dz = Math.max(Math.abs(z - p.z) - p.d / 2, 0);
      if (dx * dx + dz * dz < 0.55 * 0.55) return true;
    }
    return false;
  };
  let spawn = { x: 0, z: D / 2 - 3.4 };
  if (blocked(spawn.x, spawn.z)) {
    let best = null;
    for (let ix = -Math.floor((W / 2 - 1) / 0.2); ix <= Math.floor((W / 2 - 1) / 0.2); ix++)
      for (let iz = -28; iz <= 28; iz++) {
        const x = ix * 0.2, z = spawn.z + iz * 0.2;
        if (z < -D / 2 + 1 || z > D / 2 - 0.9) continue;
        if (blocked(x, z)) continue;
        let cost = Math.abs(z - spawn.z) + Math.abs(x) * 0.8;
        if (Math.hypot(x - exit.x, z - exit.z) < 2.7) cost += 2.5;
        if (!best || cost < best.cost) best = { x, z, cost };
      }
    if (best) spawn = { x: best.x, z: best.z };
  }
  return { group: g, colliders, props, w: W, d: D, exit, spawn: { ...spawn, yaw: 0 } };
}
