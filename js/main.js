import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MODELS } from './models.js';
import { FOOTPRINTS } from './footprints.js';
import {
  PITCH_X, PITCH_Z, BLOCK_W, BLOCK_D, planBlock, rngFor, hash2,
  streetNames, blockOf, onSidewalk, crosswalkRects, worldFootprint,
  circlePushout, lightState, carTargetSpeed, interiorIndex,
} from './citygen.js';
import { INTERIORS, buildInterior, interiorName } from './interiors.js';
import { lamppostGeometry, lampLensGeometry, trafficLightGeometry,
         TRAFFIC_LAMP_OFFSETS, makeCarFleet, CAR_VARIANTS } from './props.js';

window.__nycStarted = true;
const $ = id => document.getElementById(id);
const EYE = 1.676; // 5.5 ft
const AVE_X0 = BLOCK_W / 2 + 11;   // 56: avenue centre lines at 56 + k*112
const ST_Z0 = BLOCK_D / 2 + 8;     // 36: street centre lines at 36 + k*72

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
document.body.appendChild(renderer.domElement);
const MAX_ANISO = Math.min(16, renderer.capabilities.getMaxAnisotropy());

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fc7e8);
scene.fog = new THREE.Fog(0x9fc7e8, 70, 340); // LOD swaps happen inside the fog
const camera = new THREE.PerspectiveCamera(72, 1, 0.1, 700);

const hemi = new THREE.HemisphereLight(0xcfe6ff, 0x8a7f70, 0.95);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff2dd, 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -75, right: 75, top: 75, bottom: -75, near: 10, far: 500 });
sun.shadow.bias = -0.0004;
scene.add(sun, sun.target);
// Pooled point lights that follow the nearest lampposts at night (perf).
const poolLights = [];
for (let i = 0; i < 3; i++) {
  const p = new THREE.PointLight(0xffc37a, 0, 26, 1.8);
  scene.add(p); poolLights.push(p);
}
// Stars (cheap points dome following the player, opacity by night).
const starGeo = new THREE.BufferGeometry();
{
  const pts = [], r = rngFor(1, 2, 3);
  for (let i = 0; i < 900; i++) {
    const th = r() * Math.PI * 2, ph = Math.acos(r() * 0.95);
    pts.push(600 * Math.sin(ph) * Math.cos(th), 600 * Math.cos(ph) + 20, 600 * Math.sin(ph) * Math.sin(th));
  }
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
}
const starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false,
  transparent: true, opacity: 0, fog: false, depthWrite: false });
const stars = new THREE.Points(starGeo, starMat);
stars.frustumCulled = false; scene.add(stars);

// ---------- high-res procedural street textures (1024px) ----------
function canvasTex(size, draw, rx = 1, ry = 1) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry);
  t.anisotropy = MAX_ANISO; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function asphaltBase(g, s, seed = 1) {
  const r = rngFor(seed, seed * 3, 8);
  g.fillStyle = '#313439'; g.fillRect(0, 0, s, s);
  for (let i = 0; i < 26000; i++) {           // aggregate speckle
    const v = 90 + r() * 130;
    g.fillStyle = `rgba(${v},${v},${v + 6},${0.05 + r() * 0.2})`;
    g.fillRect(r() * s, r() * s, 1 + r() * 2.2, 1 + r() * 2.2);
  }
  for (let i = 0; i < 26; i++) {              // patches / stains
    g.fillStyle = `rgba(${18 + r() * 30},${18 + r() * 30},${20 + r() * 30},${0.12 + r() * 0.2})`;
    g.beginPath(); g.ellipse(r() * s, r() * s, 30 + r() * 130, 20 + r() * 80, r() * 3, 0, 7); g.fill();
  }
  g.strokeStyle = 'rgba(12,12,14,.55)';       // cracks
  for (let i = 0; i < 14; i++) {
    g.lineWidth = 1 + r() * 1.6; g.beginPath();
    let x = r() * s, y = r() * s; g.moveTo(x, y);
    for (let k = 0; k < 7; k++) { x += (r() - 0.5) * 130; y += (r() - 0.5) * 130; g.lineTo(x, y); }
    g.stroke();
  }
  for (let i = 0; i < 3; i++) {               // manholes
    const x = 120 + r() * (s - 240), y = 120 + r() * (s - 240);
    g.fillStyle = '#22252a'; g.beginPath(); g.arc(x, y, 26, 0, 7); g.fill();
    g.strokeStyle = 'rgba(160,165,170,.5)'; g.lineWidth = 3;
    g.beginPath(); g.arc(x, y, 21, 0, 7); g.stroke();
    g.beginPath(); g.arc(x, y, 12, 0, 7); g.stroke();
  }
}
function wornPaint(g, s, drawFn) {            // paint, then wear it away
  drawFn();
  const r = rngFor(9, 9, 9);
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(0,0,0,${r() * 0.5})`;
    g.fillRect(r() * s, r() * s, 2 + r() * 5, 2 + r() * 5); }
  g.globalCompositeOperation = 'source-over';
}
// Avenue: 22 m wide, tile repeats every 28 m. Double-yellow + lane dashes.
const avenueTex = canvasTex(1024, (g, s) => {
  asphaltBase(g, s, 2);
  wornPaint(g, s, () => {
    g.fillStyle = '#d8b93a';
    g.fillRect(s / 2 - 16, 0, 9, s); g.fillRect(s / 2 + 7, 0, 9, s);
    g.fillStyle = 'rgba(242,242,242,.92)';
    for (const fx of [0.25, 0.75]) g.fillRect(s * fx - 5, 60, 10, 380);
    g.fillRect(14, 0, 8, s); g.fillRect(s - 22, 0, 8, s);
  });
}, 1, 2);
// Cross street: 16 m wide, repeats every 30 m along x.
const streetTex = canvasTex(1024, (g, s) => {
  asphaltBase(g, s, 5);
  wornPaint(g, s, () => {
    g.fillStyle = '#d8b93a'; g.fillRect(0, s / 2 - 6, s, 12);
    g.fillStyle = 'rgba(242,242,242,.9)';
    g.fillRect(0, 14, s, 8); g.fillRect(0, s - 22, s, 8);
    g.fillRect(90, s * 0.25 - 5, 300, 10); g.fillRect(90, s * 0.75 - 5, 300, 10);
  });
}, 3, 1);
// Sidewalk: 1.5 m concrete slabs with joints, speckle, gum spots, stains.
const sidewalkTex = canvasTex(1024, (g, s) => {
  const r = rngFor(4, 4, 4);
  g.fillStyle = '#9d9d99'; g.fillRect(0, 0, s, s);
  for (let i = 0; i < 30000; i++) {
    const v = 105 + r() * 110;
    g.fillStyle = `rgba(${v},${v},${v - 4},${0.06 + r() * 0.18})`;
    g.fillRect(r() * s, r() * s, 2, 2);
  }
  for (let i = 0; i < 18; i++) {
    g.fillStyle = `rgba(70,68,62,${0.08 + r() * 0.14})`;
    g.beginPath(); g.ellipse(r() * s, r() * s, 40 + r() * 140, 30 + r() * 90, r() * 3, 0, 7); g.fill();
  }
  for (let i = 0; i < 160; i++) { g.fillStyle = 'rgba(45,45,45,.5)';
    g.beginPath(); g.arc(r() * s, r() * s, 2 + r() * 3, 0, 7); g.fill(); }
  g.strokeStyle = 'rgba(62,62,60,.9)'; g.lineWidth = 5;
  for (let i = 0; i <= 4; i++) {
    g.beginPath(); g.moveTo(i * s / 4, 0); g.lineTo(i * s / 4, s); g.stroke();
    g.beginPath(); g.moveTo(0, i * s / 4); g.lineTo(s, i * s / 4); g.stroke();
  }
}, 15, 9);
const crossingTex = canvasTex(1024, (g, s) => { asphaltBase(g, s, 7); }, 1, 1);
const matAvenue = new THREE.MeshStandardMaterial({ map: avenueTex, roughness: 0.94 });
const matStreet = new THREE.MeshStandardMaterial({ map: streetTex, roughness: 0.94 });
const matSidewalk = new THREE.MeshStandardMaterial({ map: sidewalkTex, roughness: 1 });
const matCrossing = new THREE.MeshStandardMaterial({ map: crossingTex, roughness: 0.94 });
const matCurb = new THREE.MeshStandardMaterial({ color: 0x7d7d7a, roughness: 1 });
// Crosswalk paint: ONE merged geometry per intersection (shared), raised
// 2 cm with polygonOffset - no z-fighting, no corner overlap.
const matPaint = new THREE.MeshStandardMaterial({ color: 0xf4f4f0, roughness: 0.85,
  polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
// Zebra stripes inside crosswalkRects() bands (outside the intersection box,
// so corners can never overlap), merged into one shared geometry, y=0.02.
const geoCrosswalk = (() => {
  const parts = [];
  for (const r of crosswalkRects()) {
    if (r.dir === 'ns') {
      for (let x = r.x - r.w / 2 + 1.1; x < r.x + r.w / 2 - 0.5; x += 2.3) {
        const p = new THREE.PlaneGeometry(1.25, r.d - 0.35);
        p.rotateX(-Math.PI / 2); p.translate(x, 0, r.z); parts.push(p);
      }
    } else {
      for (let z = r.z - r.d / 2 + 1.1; z < r.z + r.d / 2 - 0.5; z += 2.3) {
        const p = new THREE.PlaneGeometry(r.w - 0.35, 1.25);
        p.rotateX(-Math.PI / 2); p.translate(r.x, 0, z); parts.push(p);
      }
    }
  }
  return mergeGeometries(parts);
})();

const geoSidewalk = new THREE.BoxGeometry(BLOCK_W, 0.3, BLOCK_D);
const geoAvenue = new THREE.PlaneGeometry(22, BLOCK_D);
const geoStreet = new THREE.PlaneGeometry(BLOCK_W, 16);
const geoCrossing = new THREE.PlaneGeometry(22, 16);

// ---------- models ----------
const templates = new Map();
const windowMats = new Set(); // Glass/Emit materials -> lit windows at night
async function loadModels(onProgress) {
  const loader = new GLTFLoader();
  let done = 0;
  await Promise.all(MODELS.map(async m => {
    const gltf = await loader.loadAsync(m.file);
    const lods = [null, null, null];
    gltf.scene.traverse(o => {
      const hit = /_LOD([012])$/.exec(o.name || '');
      if (hit) lods[+hit[1]] = o;
      if (o.isMesh) {
        o.receiveShadow = true;
        for (const mt of [].concat(o.material)) {
          if (/^(Glass|Emit)/.test(mt.name || '')) {
            mt.emissive = new THREE.Color(0xffb45e);
            mt.emissiveIntensity = 0;
            windowMats.add(mt);
          }
        }
      }
    });
    // Only LOD0 casts shadows (big perf win, shadows read the same at street level).
    lods.forEach((l, i) => { if (l) l.traverse(o => { if (o.isMesh) o.castShadow = i === 0; }); });
    templates.set(m.id, lods);
    onProgress(++done, MODELS.length);
  }));
}

// ---------- endless chunk streaming (time-sliced builds) ----------
const chunks = new Map();
const buildQueue = [];
let loadRadius = 2, propsDirty = true;
const key = (bx, bz) => bx + ',' + bz;
const CATEGORY_INTERIOR = { diner:'Diner', commercial:'Bank', civic:'Library',
  brownstone:'Brownstone Living Room', artdeco:'Apartment Lobby', loft:'Record Shop',
  glass:'Office', warehouse:'Warehouse', suburban:'Brownstone Living Room',
  brickapt:'Apartment Lobby', corner:'Bodega', corner12:'Bakery', venue:'Subway Station' };

function groundPlane(geo, mat, x, z, y = 0) {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(x, y, z); mesh.receiveShadow = true;
  return mesh;
}
function buildChunk(bx, bz) {
  const group = new THREE.Group();
  const cx = bx * PITCH_X, cz = bz * PITCH_Z;
  group.position.set(cx, 0, cz);
  const slab = new THREE.Mesh(geoSidewalk, [matCurb, matCurb, matSidewalk, matCurb, matCurb, matCurb]);
  slab.receiveShadow = true;
  group.add(slab);
  group.add(groundPlane(geoAvenue, matAvenue, AVE_X0, 0));
  group.add(groundPlane(geoStreet, matStreet, 0, ST_Z0));
  group.add(groundPlane(geoCrossing, matCrossing, AVE_X0, ST_Z0));
  const cw = new THREE.Mesh(geoCrosswalk, matPaint);
  cw.position.y = 0.02; cw.receiveShadow = true;
  group.add(cw);

  const colliders = [], buildings = [], lamps = [], trees = [], doors = [];
  for (const p of planBlock(bx, bz, MODELS)) {
    const holder = new THREE.Group();
    holder.position.set(p.x, 0.15, p.z);
    holder.rotation.y = p.rotY;
    holder.scale.set(p.scaleW, p.scaleH, p.scaleD);
    const lods = templates.get(p.model.id).map(t => t ? t.clone(true) : null);
    for (const l of lods) if (l) { l.visible = false; holder.add(l); }
    if (lods[2]) lods[2].visible = true;
    group.add(holder);
    const wx = cx + p.x, wz = cz + p.z;
    buildings.push({ x: wx, z: wz, lods, cur: 2 });
    // Accurate footprint rects from the model's own geometry (not a cube).
    const rects = worldFootprint(FOOTPRINTS[p.model.id] || [[-p.model.w/2,-p.model.d/2,p.model.w/2,p.model.d/2]],
                                 wx, wz, p.rotY, p.scaleW, p.scaleD);
    colliders.push({ h: p.model.h * p.scaleH, rects });
    // Entrance on the street-facing side.
    const fx = Math.sin(p.rotY), fz = Math.cos(p.rotY);
    const front = (p.model.d * p.scaleD) / 2;
    doors.push({ x: wx + fx * (front + 0.4), z: wz + fz * (front + 0.4),
                 bx: wx, bz: wz, category: p.model.category, seed: hash2(bx * 31 + Math.round(p.x), bz * 17 + Math.round(p.z), 66) });
  }
  const rng = rngFor(bx, bz, 77);
  for (const sx of [-1, 1]) for (const fz of [-18, 0, 18])
    lamps.push({ x: cx + sx * (BLOCK_W / 2 - 0.7), z: cz + fz + (rng() - 0.5) * 4,
                 rot: sx > 0 ? Math.PI / 2 : -Math.PI / 2 });
  for (const sz of [-1, 1]) for (const fx of [-30, 0, 30])
    lamps.push({ x: cx + fx + (rng() - 0.5) * 4, z: cz + sz * (BLOCK_D / 2 - 0.7),
                 rot: sz > 0 ? 0 : Math.PI });
  for (let i = 0; i < 7; i++) {
    if (rng() < 0.45) continue;
    const side = Math.floor(rng() * 4), t = rng() * 2 - 1;
    const x = side < 2 ? t * (BLOCK_W / 2 - 6) : (side === 2 ? 1 : -1) * (BLOCK_W / 2 - 1.6);
    const z = side < 2 ? (side === 0 ? 1 : -1) * (BLOCK_D / 2 - 1.6) : t * (BLOCK_D / 2 - 6);
    trees.push({ x: cx + x, z: cz + z, s: 0.8 + rng() * 0.5 });
  }
  // Traffic lights at this chunk's SE intersection: 2 mast arms.
  const lights = [
    { x: cx + AVE_X0 - 12.2, z: cz + ST_Z0 - 9.2, rot: Math.PI, axis: 'avenue' },  // faces northbound? head over avenue
    { x: cx + AVE_X0 + 12.2, z: cz + ST_Z0 + 9.2, rot: 0, axis: 'avenue' },
    { x: cx + AVE_X0 - 12.2, z: cz + ST_Z0 + 9.2, rot: Math.PI / 2, axis: 'street' },
    { x: cx + AVE_X0 + 12.2, z: cz + ST_Z0 - 9.2, rot: -Math.PI / 2, axis: 'street' },
  ];
  scene.add(group);
  chunks.set(key(bx, bz), { group, colliders, lamps, trees, buildings, doors, lights, bx, bz });
  propsDirty = true;
}
function dropChunk(k) {
  const c = chunks.get(k); if (!c) return;
  scene.remove(c.group);
  chunks.delete(k); propsDirty = true;
}
function streamChunks(px, pz, immediate = false) {
  const { bx, bz } = blockOf(px, pz);
  for (let x = bx - loadRadius; x <= bx + loadRadius; x++)
    for (let z = bz - loadRadius; z <= bz + loadRadius; z++) {
      const k = key(x, z);
      if (!chunks.has(k) && !buildQueue.some(q => q.k === k))
        buildQueue.push({ k, x, z, d: Math.hypot(x - bx, z - bz) });
    }
  buildQueue.sort((a, b) => a.d - b.d);
  // Time-slice: build within a 5 ms budget so crossing a block never hitches.
  const t0 = performance.now();
  while (buildQueue.length && (immediate || performance.now() - t0 < 5)) {
    const q = buildQueue.shift();
    if (Math.abs(q.x - bx) <= loadRadius && Math.abs(q.z - bz) <= loadRadius && !chunks.has(q.k))
      buildChunk(q.x, q.z);
    if (immediate && chunks.size >= (2 * loadRadius + 1) ** 2) break;
  }
  for (const k of [...chunks.keys()]) {
    const [x, z] = k.split(',').map(Number);
    if (Math.abs(x - bx) > loadRadius || Math.abs(z - bz) > loadRadius) dropChunk(k);
  }
}
// LOD distances sit inside the fog so swaps are not visible.
let lodDist = [65, 150], lodTimer = 0;
function updateLODs(px, pz, dt) {
  lodTimer -= dt; if (lodTimer > 0) return; lodTimer = 0.25;
  for (const c of chunks.values()) for (const b of c.buildings) {
    const d = Math.hypot(b.x - px, b.z - pz);
    const want = d < lodDist[0] ? 0 : d < lodDist[1] ? 1 : 2;
    if (want !== b.cur) {
      if (b.lods[b.cur]) b.lods[b.cur].visible = false;
      if (b.lods[want]) b.lods[want].visible = true;
      b.cur = want;
    }
  }
}

// ---------- instanced props ----------
const MAXP = 1400;
const metalMat = new THREE.MeshStandardMaterial({ color: 0x23282c, roughness: 0.55, metalness: 0.55 });
const lampMesh = new THREE.InstancedMesh(lamppostGeometry(), metalMat, MAXP);
const lensMat = new THREE.MeshStandardMaterial({ color: 0xfff3cf, emissive: 0xffc37a, emissiveIntensity: 0.08 });
const lensMesh = new THREE.InstancedMesh(lampLensGeometry(), lensMat, MAXP);
// Fake light pools under lamps at night (instanced transparent discs).
const poolMat = new THREE.MeshBasicMaterial({ color: 0xffbe78, transparent: true, opacity: 0,
  blending: THREE.AdditiveBlending, depthWrite: false });
const poolMesh = new THREE.InstancedMesh(
  (() => { const g = new THREE.CircleGeometry(5.2, 20); g.rotateX(-Math.PI / 2); return g; })(),
  poolMat, MAXP);
const tlMesh = new THREE.InstancedMesh(trafficLightGeometry(), metalMat, 400);
const tlLampMat = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xffffff, emissiveIntensity: 1 });
const tlLampMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.145, 10, 8), tlLampMat, 1200);
const treeTrunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.14, 0.2, 2.6, 6),
  new THREE.MeshStandardMaterial({ color: 0x5a4230, roughness: 1 }), MAXP);
const treeTop = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1.9, 1),
  new THREE.MeshStandardMaterial({ color: 0x4a7c3a, roughness: 1, flatShading: true }), MAXP);
for (const m of [lampMesh, lensMesh, poolMesh, tlMesh, tlLampMesh, treeTrunk, treeTop]) {
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; scene.add(m);
}
treeTop.castShadow = true;
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(),
  _v = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
function setInst(mesh, i, x, y, z, rotY = 0, s = 1) {
  _e.set(0, rotY, 0); _q.setFromEuler(_e); _v.set(x, y, z); _s.set(s, s, s);
  _m4.compose(_v, _q, _s); mesh.setMatrixAt(i, _m4);
}
let lampList = [], tlList = [];
function rebuildProps() {
  if (!propsDirty) return; propsDirty = false;
  let li = 0, ti = 0, tli = 0;
  lampList = []; tlList = [];
  for (const c of chunks.values()) {
    for (const l of c.lamps) {
      if (li >= MAXP) break;
      setInst(lampMesh, li, l.x, 0.15, l.z, l.rot);
      setInst(lensMesh, li, l.x, 0.15, l.z, l.rot);
      setInst(poolMesh, li, l.x + Math.sin(l.rot) * 3.0, 0.06, l.z + Math.cos(l.rot) * 3.0);
      lampList.push(l); li++;
    }
    for (const t of c.trees) {
      if (ti >= MAXP) break;
      setInst(treeTrunk, ti, t.x, 1.45, t.z, 0, t.s);
      setInst(treeTop, ti, t.x, 2.6 * t.s + 1.6, t.z, t.x, t.s);
      ti++;
    }
    for (const tl of c.lights) {
      if (tli >= 400) break;
      setInst(tlMesh, tli, tl.x, 0.15, tl.z, tl.rot);
      tlList.push({ ...tl, chunkBx: c.bx, chunkBz: c.bz, idx: tli });
      tli++;
    }
  }
  for (const [mesh, n] of [[lampMesh, li], [lensMesh, li], [poolMesh, li],
                           [treeTrunk, ti], [treeTop, ti], [tlMesh, tli]]) {
    mesh.count = n; mesh.instanceMatrix.needsUpdate = true;
  }
  tlLampMesh.count = tli * 3;
  updateTrafficLampColors(true);
}
// Traffic lamp colours, updated only when a phase flips.
const TL_COLORS = { red: new THREE.Color(0xff2a1e), yellow: new THREE.Color(0xffb400),
                    green: new THREE.Color(0x22dd66), off: new THREE.Color(0x1c1c1c) };
let tlPhaseKey = '';
function updateTrafficLampColors(force = false) {
  const t = performance.now() / 1000;
  const phaseKey = Math.floor(t) + ':' + tlList.length;
  if (!force && phaseKey === tlPhaseKey) return;
  tlPhaseKey = phaseKey;
  for (const tl of tlList) {
    const st = lightState(t, tl.chunkBx, tl.chunkBz)[tl.axis];
    TRAFFIC_LAMP_OFFSETS.forEach(([ox, oy, oz], j) => {
      const c = Math.cos(tl.rot), s = Math.sin(tl.rot);
      setInst(tlLampMesh, tl.idx * 3 + j,
        tl.x + ox * c + oz * s, 0.15 + oy, tl.z - ox * s + oz * c);
      const on = (j === 0 && st === 'red') || (j === 1 && st === 'yellow') || (j === 2 && st === 'green');
      tlLampMesh.setColorAt(tl.idx * 3 + j, on ? TL_COLORS[st] : TL_COLORS.off);
    });
  }
  tlLampMesh.instanceMatrix.needsUpdate = true;
  if (tlLampMesh.instanceColor) tlLampMesh.instanceColor.needsUpdate = true;
}

// ---------- traffic AI ----------
const CARS = 34;
const fleet = makeCarFleet(scene, CARS);
const carPalette = [0xc0c4c8,0x22262b,0x8c1f28,0x2456a6,0xe8e8e8,0x3a6b4f,0x6b4a8c,0x74665a];
const cars = [];
function spawnCar(car, px, pz, far = false) {
  const r = Math.random;
  const onAvenue = r() < 0.62;
  const dirSign = r() < 0.5 ? 1 : -1;
  const dist = far ? 150 + r() * 110 : (r() * 2 - 1) * 240;
  car.variant = [0,0,0,1,1,2,2,3,4][Math.floor(r() * 9)];
  car.lane = r() < 0.55 ? 3.4 : 7.4;
  car.cruise = 7.5 + r() * 6.5;
  car.speed = car.cruise * 0.7;
  car.lastTurn = '';
  if (onAvenue) {
    const aveIdx = Math.round((px - AVE_X0) / PITCH_X) + Math.floor(r() * 5) - 2;
    car.dx = 0; car.dz = dirSign;
    car.x = AVE_X0 + aveIdx * PITCH_X + (dirSign > 0 ? -car.lane : car.lane);
    car.z = pz + dist;
  } else {
    const stIdx = Math.round((pz - ST_Z0) / PITCH_Z) + Math.floor(r() * 5) - 2;
    car.dx = dirSign; car.dz = 0;
    car.lane = r() < 0.6 ? 2.7 : 5.5;
    car.z = ST_Z0 + stIdx * PITCH_Z + (dirSign > 0 ? car.lane : -car.lane);
    car.x = px + dist;
  }
  car.yaw = Math.atan2(car.dx, car.dz);
  const col = car.variant === 1 ? 0xf2b705 :
    carPalette[Math.floor(r() * carPalette.length)];
  fleet.parts.body.setColorAt(car.i, new THREE.Color(col));
  if (fleet.parts.body.instanceColor) fleet.parts.body.instanceColor.needsUpdate = true;
}
for (let i = 0; i < CARS; i++) {
  const car = { i, x: 0, z: 0, dx: 0, dz: 1, yaw: 0, speed: 0, cruise: 10, lane: 3.4, variant: 0, wheelSpin: 0, lastTurn: '' };
  cars.push(car);
}
function laneTarget(car) {
  if (car.dx === 0) {
    const c = AVE_X0 + Math.round((car.x - AVE_X0) / PITCH_X) * PITCH_X;
    return { axis: 'x', value: c + (car.dz > 0 ? -car.lane : car.lane) };
  }
  const c = ST_Z0 + Math.round((car.z - ST_Z0) / PITCH_Z) * PITCH_Z;
  return { axis: 'z', value: c + (car.dx > 0 ? car.lane : -car.lane) };
}
function updateCars(dt, px, pz, py, frame) {
  const t = performance.now() / 1000;
  for (const car of cars) {
    const distP = Math.hypot(car.x - px, car.z - pz);
    if (distP > 300) { spawnCar(car, px, pz, true); continue; }
    if (distP > 170 && (frame + car.i) % 2) continue; // throttle far cars
    const step = dt * (distP > 170 ? 2 : 1);
    // --- obstacle gap: car ahead in same lane, or player in the road ---
    let gap = Infinity;
    for (const o of cars) {
      if (o === car || o.dx !== car.dx || o.dz !== car.dz) continue;
      const rx = o.x - car.x, rz = o.z - car.z;
      const ahead = rx * car.dx + rz * car.dz;
      const lat = Math.abs(rx * car.dz - rz * car.dx);
      if (ahead > 0 && ahead < 22 && lat < 2.3) gap = Math.min(gap, ahead);
    }
    if (py < 4.5) {
      const rx = px - car.x, rz = pz - car.z;
      const ahead = rx * car.dx + rz * car.dz;
      const lat = Math.abs(rx * car.dz - rz * car.dx);
      if (ahead > 0 && ahead < 20 && lat < 2.5) gap = Math.min(gap, ahead + 1.2);
    }
    // --- traffic light ahead ---
    let lightStop = null, inter = null;
    if (car.dx === 0) {
      const stIdx = car.dz > 0 ? Math.ceil((car.z + 11 - ST_Z0) / PITCH_Z)
                               : Math.floor((car.z - 11 - ST_Z0) / PITCH_Z);
      const cz = ST_Z0 + stIdx * PITCH_Z;
      const dStop = (cz - car.dz * 11.5 - car.z) * car.dz;
      const aveIdx = Math.round((car.x - AVE_X0) / PITCH_X);
      inter = { ix: aveIdx, iz: stIdx, cx: AVE_X0 + aveIdx * PITCH_X, cz };
      if (dStop > -2 && lightState(t, aveIdx, stIdx).avenue !== 'green') lightStop = Math.max(0, dStop);
    } else {
      const aveIdx = car.dx > 0 ? Math.ceil((car.x + 14 - AVE_X0) / PITCH_X)
                                : Math.floor((car.x - 14 - AVE_X0) / PITCH_X);
      const cx = AVE_X0 + aveIdx * PITCH_X;
      const dStop = (cx - car.dx * 14.5 - car.x) * car.dx;
      const stIdx = Math.round((car.z - ST_Z0) / PITCH_Z);
      inter = { ix: aveIdx, iz: stIdx, cx, cz: ST_Z0 + stIdx * PITCH_Z };
      if (dStop > -2 && lightState(t, aveIdx, stIdx).street !== 'green') lightStop = Math.max(0, dStop);
    }
    const target = carTargetSpeed(car.cruise, gap, lightStop);
    car.speed += Math.max(-9 * step, Math.min(4.5 * step, target - car.speed));
    if (car.speed < 0.01 && target < 0.01) car.speed = 0;
    // --- move + lane keeping (gentle lateral pull makes turns curve) ---
    car.x += car.dx * car.speed * step;
    car.z += car.dz * car.speed * step;
    const lt = laneTarget(car);
    const latErr = lt.value - (lt.axis === 'x' ? car.x : car.z);
    const latMove = Math.max(-2.2 * step, Math.min(2.2 * step, latErr * 1.6 * step));
    if (lt.axis === 'x') car.x += latMove; else car.z += latMove;
    // --- turn at intersection centre ---
    if (inter && car.speed > 2) {
      const dc = Math.hypot(car.x - inter.cx, car.z - inter.cz);
      const k = inter.ix + ',' + inter.iz;
      if (dc < 3.2 && car.lastTurn !== k) {
        car.lastTurn = k;
        if (Math.random() < 0.38) {
          const left = Math.random() < 0.5;
          const ndx = left ? car.dz : -car.dz, ndz = left ? -car.dx : car.dx;
          car.dx = ndx; car.dz = ndz;
          car.lane = car.dx === 0 ? (Math.random() < 0.55 ? 3.4 : 7.4)
                                  : (Math.random() < 0.6 ? 2.7 : 5.5);
        }
      }
    }
    const targetYaw = Math.atan2(car.dx, car.dz) + Math.max(-0.35, Math.min(0.35, -latErr * 0.06));
    let dy = targetYaw - car.yaw;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    car.yaw += dy * Math.min(1, step * 3.2);
    car.wheelSpin += car.speed * step / 0.34;
  }
  fleet.update(cars);
}

// ---------- day / night cycle ----------
// 1 game day = 10 real minutes by default. Start 09:00.
const day = { hours: 9, dayMinutes: 10 };
const SKY_KEYS = [ // hour, sky, sun colour, sun intensity, hemi intensity
  [0,   0x0b1026, 0x8fb4e8, 0.22, 0.16],
  [4.5, 0x0d1330, 0x8fb4e8, 0.22, 0.16],
  [6,   0x7a86b8, 0xffb37a, 0.7, 0.35],
  [7.5, 0xa8c8e8, 0xffd9a8, 1.9, 0.75],
  [10,  0x9fc7e8, 0xfff2dd, 2.5, 0.95],
  [16,  0x9cc2e4, 0xfff0d4, 2.35, 0.92],
  [18.5,0xe8a878, 0xff9a52, 1.15, 0.55],
  [19.8,0x4a4a78, 0xff8a5e, 0.35, 0.3],
  [21,  0x0d1330, 0x8fb4e8, 0.22, 0.17],
  [24,  0x0b1026, 0x8fb4e8, 0.22, 0.16],
];
const _c1 = new THREE.Color(), _c2 = new THREE.Color();
let nightFactor = 0, lightTimer = 0;
function updateDayNight(dt, px, pz) {
  day.hours = (day.hours + dt * 24 / (day.dayMinutes * 60)) % 24;
  lightTimer -= dt;
  if (lightTimer > 0) return;
  lightTimer = 0.2; // throttled: no per-frame uniform churn
  const h = day.hours;
  let a = SKY_KEYS[0], b = SKY_KEYS[SKY_KEYS.length - 1];
  for (let i = 0; i < SKY_KEYS.length - 1; i++)
    if (h >= SKY_KEYS[i][0] && h <= SKY_KEYS[i + 1][0]) { a = SKY_KEYS[i]; b = SKY_KEYS[i + 1]; break; }
  const f = (h - a[0]) / Math.max(0.001, b[0] - a[0]);
  scene.background.copy(_c1.setHex(a[1])).lerp(_c2.setHex(b[1]), f);
  scene.fog.color.copy(scene.background);
  sun.color.copy(_c1.setHex(a[2])).lerp(_c2.setHex(b[2]), f);
  sun.intensity = a[3] + (b[3] - a[3]) * f;
  hemi.intensity = a[4] + (b[4] - a[4]) * f;
  hemi.color.copy(scene.background).lerp(_c2.setHex(0xffffff), 0.35);
  // Sun arc: rises east 6h, sets west 19h; moon opposite at night.
  const sunAng = (h - 6) / 13 * Math.PI;
  const elev = Math.sin(sunAng);
  const isDay = elev > -0.06;
  const ang = isDay ? sunAng : ((h + 24 - 19) % 24) / 11 * Math.PI;
  const el = Math.max(0.12, Math.abs(Math.sin(ang)));
  sun.position.set(px + Math.cos(ang) * 260, el * 300 + 30, pz + 90);
  sun.target.position.set(px, 0, pz);
  sun.castShadow = shadowsOn && elev > 0.04;
  nightFactor = Math.max(0, Math.min(1, (0.22 - elev) / 0.35));
  starMat.opacity = nightFactor * 0.95;
  stars.position.set(px, 0, pz);
  lensMat.emissiveIntensity = 0.08 + nightFactor * 2.6;
  poolMat.opacity = nightFactor * 0.34;
  tlLampMat.emissiveIntensity = 0.75 + nightFactor * 1.5;
  for (const m of windowMats) m.emissiveIntensity = nightFactor * 0.85;
  fleet.parts.head.material.emissiveIntensity = 0.5 + nightFactor * 2.4;
  fleet.parts.tail.material.emissiveIntensity = 0.5 + nightFactor * 1.6;
  // Pooled real point lights at the 3 nearest lampposts.
  if (nightFactor > 0.15 && lampList.length) {
    const near = lampList
      .map(l => ({ l, d: (l.x - px) ** 2 + (l.z - pz) ** 2 }))
      .sort((x, y) => x.d - y.d).slice(0, 3);
    poolLights.forEach((p, i) => {
      const l = near[i] && near[i].l;
      if (l) p.position.set(l.x + Math.sin(l.rot) * 3, 6.4, l.z + Math.cos(l.rot) * 3);
      p.intensity = nightFactor * 55;
    });
  } else poolLights.forEach(p => p.intensity = 0);
  const hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
  $('clock').textContent = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

// ---------- player ----------
const player = { pos: new THREE.Vector3(AVE_X0, EYE, ST_Z0), yaw: 0, pitch: 0,
                 vy: 0, fly: false, grounded: true, dist: 0 };
const keys = {};
let shadowsOn = true;
addEventListener('keydown', e => {
  keys[e.code] = true;
  if (e.repeat) return;
  if (e.code === 'KeyF' && !inside) toggleFly();
  if (e.code === 'KeyE') tryEnterExit();
});
addEventListener('keyup', e => { keys[e.code] = false; });
function toggleFly() {
  player.fly = !player.fly; player.vy = 0;
  $('flyState').textContent = player.fly ? 'FLY' : 'WALK';
}
let locked = false, started = false;
renderer.domElement.addEventListener('click', () => {
  if (!locked && started) { const p = renderer.domElement.requestPointerLock(); if (p && p.catch) p.catch(() => {}); }
});
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === renderer.domElement;
  $('overlay').style.display = locked || !started || isTouch ? 'none' : 'flex';
});
addEventListener('mousemove', e => {
  if (!locked) return;
  player.yaw -= e.movementX * 0.0022;
  player.pitch = Math.max(-1.45, Math.min(1.45, player.pitch - e.movementY * 0.0022));
});
const isTouch = matchMedia('(pointer: coarse)').matches;
const joy = { id: null, x: 0, y: 0, ox: 0, oy: 0 }, look = { id: null, lx: 0, ly: 0 };
addEventListener('touchstart', e => {
  for (const t of e.changedTouches) {
    if (t.clientX < innerWidth / 2 && joy.id === null) { joy.id = t.identifier; joy.ox = t.clientX; joy.oy = t.clientY; }
    else if (look.id === null) { look.id = t.identifier; look.lx = t.clientX; look.ly = t.clientY; }
  }
}, { passive: true });
addEventListener('touchmove', e => {
  for (const t of e.changedTouches) {
    if (t.identifier === joy.id) {
      joy.x = Math.max(-1, Math.min(1, (t.clientX - joy.ox) / 55));
      joy.y = Math.max(-1, Math.min(1, (t.clientY - joy.oy) / 55));
    } else if (t.identifier === look.id) {
      player.yaw -= (t.clientX - look.lx) * 0.005;
      player.pitch = Math.max(-1.45, Math.min(1.45, player.pitch - (t.clientY - look.ly) * 0.005));
      look.lx = t.clientX; look.ly = t.clientY;
    }
  }
}, { passive: true });
addEventListener('touchend', e => {
  for (const t of e.changedTouches) {
    if (t.identifier === joy.id) { joy.id = null; joy.x = joy.y = 0; }
    if (t.identifier === look.id) look.id = null;
  }
});

// Footprint collision with slide: try move, then push out of any footprint.
function collideResolve() {
  const r = 0.38, feet = player.pos.y - EYE;
  const { bx, bz } = blockOf(player.pos.x, player.pos.z);
  for (let iter = 0; iter < 2; iter++) {
    let pushed = false;
    for (let x = bx - 1; x <= bx + 1; x++) for (let z = bz - 1; z <= bz + 1; z++) {
      const c = chunks.get(key(x, z)); if (!c) continue;
      for (const b of c.colliders) {
        if (feet >= b.h) continue;
        const push = circlePushout(player.pos.x, player.pos.z, r, b.rects);
        if (push) { player.pos.x += push.x; player.pos.z += push.z; pushed = true; }
      }
    }
    if (!pushed) break;
  }
}
function stepPlayer(dt) {
  const run = keys.ShiftLeft || keys.ShiftRight;
  const speed = inside ? 3.6 : player.fly ? 26 : run ? 9.5 : 4.6;
  let f = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) - joy.y;
  let s = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) + joy.x;
  const len = Math.hypot(f, s); if (len > 1) { f /= len; s /= len; }
  const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
  const vx = (-sin * f + cos * s) * speed;
  const vz = (-cos * f - sin * s) * speed;
  const steps = Math.max(1, Math.ceil(Math.hypot(vx, vz) * dt / 0.25));
  for (let i = 0; i < steps; i++) {
    player.pos.x += vx * dt / steps;
    player.pos.z += vz * dt / steps;
    if (inside) collideInterior(); else collideResolve();
  }
  if (!inside) player.dist += Math.hypot(vx, vz) * dt * (len > 0.01 ? 1 : 0);
  if (inside) {
    player.pos.y = EYE;
  } else {
    const groundY = (onSidewalk(player.pos.x, player.pos.z) ? 0.15 : 0) + EYE;
    if (player.fly) {
      const up = (keys.Space ? 1 : 0) - (keys.KeyQ || keys.ControlLeft ? 1 : 0);
      player.pos.y = Math.max(groundY, player.pos.y + up * 14 * dt);
    } else {
      if (keys.Space && player.grounded) { player.vy = 4.6; player.grounded = false; }
      player.vy -= 13.5 * dt;
      player.pos.y += player.vy * dt;
      if (player.pos.y <= groundY) { player.pos.y = groundY; player.vy = 0; player.grounded = true; }
    }
  }
  camera.position.copy(player.pos);
  camera.rotation.set(player.pitch, player.yaw, 0, 'YXZ');
}

// ---------- interiors ----------
const interiorScene = new THREE.Scene();
interiorScene.background = new THREE.Color(0x14161c);
interiorScene.add(new THREE.HemisphereLight(0xfff4e0, 0x4a4238, 1.15));
const interiorLight = new THREE.PointLight(0xffe2b0, 60, 40, 1.6);
interiorLight.position.set(0, 3, 0);
interiorScene.add(interiorLight);
let inside = null; // {group, colliders, w, d, exit, name, saved:{pos,yaw,pitch}}
let nearDoor = null;
function doorInterior(door) {
  const prefName = CATEGORY_INTERIOR[door.category];
  const pref = INTERIORS.findIndex(t => t.name === prefName);
  const idx = (pref >= 0 && door.seed % 100 < 62)
    ? pref : interiorIndex(door.bx, door.bz, INTERIORS.length);
  const type = INTERIORS[idx];
  return { type, name: interiorName(type, door.seed) };
}
function findNearDoor() {
  if (inside) return null;
  const { bx, bz } = blockOf(player.pos.x, player.pos.z);
  let best = null, bestD = 4.2;
  for (let x = bx - 1; x <= bx + 1; x++) for (let z = bz - 1; z <= bz + 1; z++) {
    const c = chunks.get(key(x, z)); if (!c) continue;
    for (const d of c.doors) {
      const dist = Math.hypot(d.x - player.pos.x, d.z - player.pos.z);
      if (dist < bestD) { bestD = dist; best = d; }
    }
  }
  return best;
}
function tryEnterExit() {
  if (!started) return;
  if (inside) {
    if (Math.hypot(player.pos.x - inside.exit.x, player.pos.z - inside.exit.z) < 2.6) exitInterior();
    return;
  }
  const door = nearDoor || findNearDoor();
  if (!door || player.fly) return;
  const { type, name } = doorInterior(door);
  const built = buildInterior(THREE, type, door.seed);
  interiorScene.add(built.group);
  interiorLight.position.set(0, type.h - 0.6, 0);
  inside = { ...built, name, typeName: type.name,
             saved: { pos: player.pos.clone(), yaw: player.yaw, pitch: player.pitch } };
  player.pos.set(built.spawn.x, EYE, built.spawn.z);
  player.yaw = 0; player.pitch = 0; // face into the room (-Z)
  $('prompt').style.display = 'none';
  $('place').textContent = name;
  $('place').style.display = 'block';
}
function exitInterior() {
  interiorScene.remove(inside.group);
  inside.group.traverse(o => { if (o.isMesh) o.geometry.dispose(); });
  player.pos.copy(inside.saved.pos);
  player.yaw = inside.saved.yaw; player.pitch = inside.saved.pitch;
  inside = null;
  $('place').style.display = 'none';
}
function collideInterior() {
  const r = 0.38;
  player.pos.x = Math.max(-inside.w / 2 + r + 0.15, Math.min(inside.w / 2 - r - 0.15, player.pos.x));
  player.pos.z = Math.max(-inside.d / 2 + r + 0.15, Math.min(inside.d / 2 - r - 0.15, player.pos.z));
  const push = circlePushout(player.pos.x, player.pos.z, r, inside.colliders);
  if (push) { player.pos.x += push.x; player.pos.z += push.z; }
}
function updatePrompt() {
  if (inside) {
    const near = Math.hypot(player.pos.x - inside.exit.x, player.pos.z - inside.exit.z) < 2.6;
    $('prompt').style.display = near ? 'block' : 'none';
    if (near) $('prompt').textContent = 'E — Exit to street';
    return;
  }
  nearDoor = findNearDoor();
  if (nearDoor && !player.fly) {
    $('prompt').style.display = 'block';
    $('prompt').textContent = `E — Enter ${doorInterior(nearDoor).name}`;
  } else $('prompt').style.display = 'none';
}

// ---------- quality ----------
const QUALITY = {
  low:    { pr: 1,    radius: 1, shadow: 0,    fogFar: 235, lod: [48, 105] },
  medium: { pr: 1.25, radius: 2, shadow: 1024, fogFar: 340, lod: [65, 150] },
  high:   { pr: 1.75, radius: 3, shadow: 2048, fogFar: 540, lod: [95, 240] },
};
function applyQuality(name) {
  const q = QUALITY[name];
  renderer.setPixelRatio(Math.min(devicePixelRatio, q.pr));
  loadRadius = q.radius;
  lodDist = q.lod;
  shadowsOn = q.shadow > 0;
  if (q.shadow) {
    sun.shadow.mapSize.set(q.shadow, q.shadow);
    if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  }
  scene.fog.near = q.fogFar * 0.2;
  scene.fog.far = q.fogFar;
  camera.far = q.fogFar + 380;
  onResize();
  streamChunks(player.pos.x, player.pos.z);
}
for (const id of ['quality', 'quality2']) $(id).addEventListener('change', e => {
  $('quality').value = $('quality2').value = e.target.value;
  applyQuality(e.target.value);
});
function onResize() {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', onResize);

// time controls
$('daySpeed').addEventListener('change', e => { day.dayMinutes = +e.target.value; });
for (const [id, h] of [['tDawn', 6.2], ['tNoon', 12.5], ['tDusk', 18.8], ['tNight', 0]]) {
  $(id).addEventListener('click', e => { day.hours = h; lightTimer = 0; e.currentTarget.blur(); });
}

// ---------- main loop ----------
let fpsAcc = 0, fpsN = 0, hudTimer = 0, promptTimer = 0, frame = 0;
const clock = new THREE.Clock();
function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(clock.getDelta(), 0.05);
  frame++;
  if (started) {
    stepPlayer(dt);
    promptTimer -= dt;
    if (promptTimer <= 0) { promptTimer = 0.2; updatePrompt(); }
    if (inside) {
      renderer.render(interiorScene, camera); // city paused: free perf
    } else {
      streamChunks(player.pos.x, player.pos.z);
      updateLODs(player.pos.x, player.pos.z, dt);
      rebuildProps();
      updateCars(dt, player.pos.x, player.pos.z, player.pos.y - EYE, frame);
      updateTrafficLampColors();
      updateDayNight(dt, player.pos.x, player.pos.z);
      renderer.render(scene, camera);
    }
    fpsAcc += dt; fpsN++; hudTimer -= dt;
    if (hudTimer <= 0) {
      hudTimer = 0.25;
      const names = streetNames(player.pos.x, player.pos.z);
      $('street').textContent = inside ? inside.name : `${names.street} & ${names.avenue}`;
      $('stats').textContent =
        `${Math.round(fpsN / Math.max(fpsAcc, 1e-6))} FPS · walked ${(player.dist / 1000).toFixed(2)} km · ${chunks.size} blocks`;
      fpsAcc = 0; fpsN = 0;
    }
  }
}

// ---------- boot ----------
(async () => {
  try {
    await loadModels((done, total) => {
      $('bar').style.width = (done / total * 100) + '%';
      $('loadText').textContent = `Loading NYC buildings… ${done}/${total}`;
    });
    for (const car of cars) spawnCar(car, player.pos.x, player.pos.z);
    applyQuality($('quality').value);
    streamChunks(player.pos.x, player.pos.z, true);
    updateLODs(player.pos.x, player.pos.z, 1);
    rebuildProps();
    updateDayNight(0, player.pos.x, player.pos.z);
    started = true;
    $('loading').style.display = 'none';
    $('overlay').style.display = isTouch ? 'none' : 'flex';
    $('hud').style.display = 'block';
    if (isTouch) $('touchBtns').style.display = 'flex';
    loop();
  } catch (err) {
    $('loadText').textContent = 'Failed to load building models: ' + err.message +
      ' — serve this folder over http (see README), file:// will not work.';
  }
})();
$('startBtn').addEventListener('click', e => {
  e.currentTarget.blur();
  const p = renderer.domElement.requestPointerLock();
  if (p && p.catch) p.catch(() => {});
});
$('jumpBtn').addEventListener('touchstart', e => { e.preventDefault(); e.stopPropagation(); keys.Space = true; }, { passive: false });
$('jumpBtn').addEventListener('touchend', () => { keys.Space = false; });
$('flyBtn').addEventListener('touchstart', e => { e.preventDefault(); e.stopPropagation(); if (!inside) toggleFly(); }, { passive: false });
$('enterBtn').addEventListener('touchstart', e => { e.preventDefault(); e.stopPropagation(); tryEnterExit(); }, { passive: false });
