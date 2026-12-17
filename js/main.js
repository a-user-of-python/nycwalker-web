import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MODELS } from './models.js';
import { FOOTPRINTS } from './footprints.js';
import {
  PITCH_X, PITCH_Z, BLOCK_W, BLOCK_D, planBlock, rngFor, hash2,
  streetNames, blockOf, onSidewalk, crosswalkRects, worldFootprint,
  circlePushout, lightState, carTargetSpeed, interiorIndex, intersectionAt,
} from './citygen.js';
import { INTERIORS, buildInterior, interiorName } from './interiors.js';
import { lamppostGeometry, lampLensGeometry, trafficLightGeometry,
         TRAFFIC_LAMP_OFFSETS, makeCarFleet, CAR_VARIANTS, LAMP_HEAD,
         treeTrunkGeometry, treeCanopyGeometry, hydrantGeometry,
         benchGeometry, trashCanGeometry, planterGeometry, shrubGeometry,
         subwayEntranceGeometry } from './props.js';

window.__nycStarted = true;
const $ = id => document.getElementById(id);
const EYE = 1.676; // 5.5 ft
const AVE_X0 = BLOCK_W / 2 + 11;   // 56: avenue centre lines at 56 + k*112
const ST_Z0 = BLOCK_D / 2 + 8;     // 36: street centre lines at 36 + k*72

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true; // was never set: no shadows at all in v2.1
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12; // day; lerps up at night (updateDayNight)
document.body.appendChild(renderer.domElement);
const MAX_ANISO = Math.min(16, renderer.capabilities.getMaxAnisotropy());

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fc7e8);
scene.fog = new THREE.Fog(0x9fc7e8, 55, 340); // medium defaults; applyQuality retunes
const camera = new THREE.PerspectiveCamera(72, 1, 0.1, 700);

const hemi = new THREE.HemisphereLight(0xcfe6ff, 0x9a7f63, 1.0); // warmer ground bounce
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff2dd, 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -75, right: 75, top: 75, bottom: -75, near: 10, far: 500 });
sun.shadow.camera.updateProjectionMatrix(); // ortho bounds are inert without this
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.05;
sun.shadow.radius = 2; // softens PCF edges where supported
scene.add(sun, sun.target);
// Dynamic lighting pools (v2.2): real lights are pooled and reassigned to
// the nearest emitters ~7x/s (assignDynamicLights); every other emitter in
// view gets an instanced additive pool decal / cone, so the whole view
// glows without paying for hundreds of real lights. Pool sizes are created
// ONCE at the max (6+6) and quality only changes how many are driven:
// changing the light count would recompile every shader.
let poolSpotN = 4, poolPointN = 4; // medium; applyQuality scales 2/2, 4/4, 6/6
const spotPool = [], pointPool = [];
for (let i = 0; i < 6; i++) {
  const sp = new THREE.SpotLight(0xffe6b8, 0, 40, 0.44, 0.55, 1.6);
  sp.userData = { car: null, target: 0 };
  scene.add(sp, sp.target); spotPool.push(sp);
  const pt = new THREE.PointLight(0xffc37a, 0, 27, 1.8);
  pt.userData = { lamp: null, target: 0 };
  scene.add(pt); pointPool.push(pt);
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
// Storefront dressing: awnings on low street-wall buildings, sign bands on
// the commercial ones. Corner/kiosk/suburban/glass/civic skip both (corner
// fronts are L-shaped, an awning band would float across the chamfer).
const AWNING_CATS = new Set(['commercial', 'diner', 'bank', 'loft', 'brickapt', 'brownstone']);
const SIGN_CATS = new Set(['commercial', 'diner', 'bank', 'loft']);
const AWNING_COLORS = [0x7a2e2e, 0x274e3d, 0x27355e, 0x6e5636, 0x4a2e4e, 0x8c5a2b, 0x33555e, 0x5e2733];
const SIGN_COLORS = [0xd8b93a, 0xc94f38, 0x3a7ca5, 0xe8e0cc, 0x4f9e6b, 0xd97b2f, 0x7a5ea8, 0xe8e8e8];
const CANOPY_GREENS = [0x3f7031, 0x4a7c3a, 0x568a3e, 0x38652e, 0x63914a, 0x47753d];
// Near-white tints if the canopy geometry bakes its own vertex colours
// (instance colour multiplies, so full greens would double-darken).
const CANOPY_TINTS = [0xd8e8c8, 0xffffff, 0xc8e0b0, 0xe8f0d0, 0xb8d8a8, 0xf0f4e0];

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
  const awnings = [], signs = [], glows = [], planters = [];
  const placements = planBlock(bx, bz, MODELS);
  const kiosks = placements.filter(p => p.model.role === 'kiosk')
    .map(p => ({ x: cx + p.x, z: cz + p.z }));
  const nearKiosk = (x, z, r) => kiosks.some(k => Math.hypot(k.x - x, k.z - z) < r);
  for (const p of placements) {
    const holder = new THREE.Group();
    holder.position.set(p.x, 0.15, p.z); // sidewalk top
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
    const seed = hash2(bx * 31 + Math.round(p.x), bz * 17 + Math.round(p.z), 66);
    doors.push({ x: wx + fx * (front + 0.4), z: wz + fz * (front + 0.4),
                 bx: wx, bz: wz, category: p.model.category, seed });
    // Storefront dressing + night glow spill, from the same front face.
    const frontX = wx + fx * front, frontZ = wz + fz * front;
    const width = Math.min(p.model.w * p.scaleW * 0.8, 14);
    const height = p.model.h * p.scaleH;
    if (p.model.role === 'wall' && height < 45 && AWNING_CATS.has(p.model.category)) {
      if (seed % 100 < 74) {
        awnings.push({ x: frontX + fx * 0.62, z: frontZ + fz * 0.62, rot: p.rotY, w: width,
                       c: AWNING_COLORS[seed % AWNING_COLORS.length] });
        glows.push({ x: frontX + fx * 1.05, z: frontZ + fz * 1.05, rot: p.rotY,
                     w: width, d: 1.35, c: 0xffd9a0, k: 1 });
      }
      if (SIGN_CATS.has(p.model.category) && (seed >> 4) % 100 < 82)
        signs.push({ x: frontX + fx * 0.14, z: frontZ + fz * 0.14, rot: p.rotY, w: width,
                     c: SIGN_COLORS[(seed >> 3) % SIGN_COLORS.length] });
    } else if (height >= 45) {
      // Lit-window spill on the sidewalk in front of tall buildings.
      glows.push({ x: frontX + fx * 1.1, z: frontZ + fz * 1.1, rot: p.rotY,
                   w: Math.min(width, 12), d: 1.2, c: 0xcfd8ff, k: 0.4 });
    }
    // Planter + shrub against the front, offset along it so the door
    // (front centre) stays clear.
    if (p.model.role === 'wall' && width > 5 && (seed >> 8) % 100 < 36) {
      const off = Math.min(Math.max(2.1, width * 0.3), width / 2 - 0.7) *
                  ((seed >> 12) % 2 ? 1 : -1);
      const tx = Math.cos(p.rotY), tz = -Math.sin(p.rotY); // local +X in world
      const px2 = frontX + fx * 0.85 + tx * off, pz2 = frontZ + fz * 0.85 + tz * off;
      if (!nearKiosk(px2, pz2, 3))
        planters.push({ x: px2, z: pz2, rot: p.rotY, s: 0.9 + ((seed >> 16) % 30) / 100 });
    }
  }
  // Subway entrance: ~1 block in 9, on the avenue sidewalk, railing
  // collider so the player walks around it, not through it.
  const subways = [];
  let subway = null;
  if (hash2(bx, bz, 991) % 9 === 0) {
    const sx = hash2(bx, bz, 992) % 2 ? 1 : -1;
    subway = { x: cx + sx * (BLOCK_W / 2 - 1.75), z: cz + (sx > 0 ? -12 : 12),
               rot: sx > 0 ? Math.PI / 2 : -Math.PI / 2 };
    subways.push(subway);
    const c = Math.abs(Math.cos(subway.rot)), sn = Math.abs(Math.sin(subway.rot));
    const ex = 1.72 * c + 0.92 * sn, ez = 1.72 * sn + 0.92 * c; // geo bbox 3.44 x 1.8
    colliders.push({ h: 1.15, rects: [{ minX: subway.x - ex, maxX: subway.x + ex,
                                        minZ: subway.z - ez, maxZ: subway.z + ez }] });
    glows.push({ x: subway.x + Math.sin(subway.rot) * 0.9,
                 z: subway.z + Math.cos(subway.rot) * 0.9, rot: subway.rot,
                 w: 3.6, d: 1.0, c: 0x9fe8bb, k: 1.15 });
  }
  const clearOfSubway = (x, z, r = 4) => !subway || Math.hypot(subway.x - x, subway.z - z) >= r;
  // Lampposts: regular ~24 m spacing, staggered across each road, kept
  // clear of intersections/crosswalks (|z| <= 18 avenue sides, |x| <= 36
  // street sides). Arm is local +Z; world arm dir = (sin rot, cos rot), so
  // east side rot PI/2 -> arm +X over the avenue, west -PI/2 -> -X,
  // south street rot 0 -> +Z, north PI -> -Z. All face their road.
  for (const z of [-18, 6])
    lamps.push({ x: cx + BLOCK_W / 2 - 0.7, z: cz + z, rot: Math.PI / 2 });
  for (const z of [-6, 18])
    lamps.push({ x: cx - BLOCK_W / 2 + 0.7, z: cz + z, rot: -Math.PI / 2 });
  for (const x of [-36, -12, 12, 36])
    lamps.push({ x: cx + x, z: cz + BLOCK_D / 2 - 0.7, rot: 0 });
  for (const x of [-24, 0, 24])
    lamps.push({ x: cx + x, z: cz - BLOCK_D / 2 + 0.7, rot: Math.PI });
  // Trees in pits near the curb, slotted between the lamps so trunks and
  // canopies never sit on a lamppost; deterministic keep/scale/colour.
  const treeRng = rngFor(bx, bz, 81);
  const treeSlots = [
    ...[-6, 17].map(z => [cx + BLOCK_W / 2 - 1.4, cz + z]),
    ...[-17, 6].map(z => [cx - BLOCK_W / 2 + 1.4, cz + z]),
    ...[-24, 0, 24].map(x => [cx + x, cz + BLOCK_D / 2 - 1.4]),
    ...[-36, -12, 12, 36].map(x => [cx + x, cz - BLOCK_D / 2 + 1.4]),
  ];
  for (const [x, z] of treeSlots) {
    if (treeRng() < 0.18) continue; // gaps, not a uniform forest
    if (nearKiosk(x, z, 3.2) || !clearOfSubway(x, z)) continue;
    trees.push({ x, z, s: 0.85 + treeRng() * 0.4, rot: treeRng() * Math.PI * 2,
                 ci: Math.floor(treeRng() * CANOPY_GREENS.length) });
  }
  // Street dressing, deterministic per block.
  const dressRng = rngFor(bx, bz, 83);
  const hydrantSlots = [
    { x: cx + BLOCK_W / 2 - 0.65, z: cz - 12, rot: Math.PI / 2 },
    { x: cx - 18, z: cz + BLOCK_D / 2 - 0.55, rot: 0 },
    { x: cx - BLOCK_W / 2 + 0.65, z: cz + 12, rot: -Math.PI / 2 },
    { x: cx + 18, z: cz - BLOCK_D / 2 + 0.55, rot: Math.PI },
  ];
  const hydrants = [];
  const h0 = hash2(bx, bz, 84) % 4, hN = 1 + (hash2(bx, bz, 85) % 2);
  for (let i = 0; i < hN; i++) {
    const h = hydrantSlots[(h0 + i * 2) % 4];
    if (clearOfSubway(h.x, h.z, 3) && !nearKiosk(h.x, h.z, 2.5)) hydrants.push(h);
  }
  // Benches facing the road (local +Z toward it), backs to the buildings,
  // never in a doorway.
  const benchSlots = [
    { x: cx + BLOCK_W / 2 - 2.45, z: cz - 12, rot: Math.PI / 2 },
    { x: cx + BLOCK_W / 2 - 2.45, z: cz + 12, rot: Math.PI / 2 },
    { x: cx - BLOCK_W / 2 + 2.45, z: cz - 12, rot: -Math.PI / 2 },
    { x: cx - BLOCK_W / 2 + 2.45, z: cz + 12, rot: -Math.PI / 2 },
    { x: cx - 18, z: cz + BLOCK_D / 2 - 2.45, rot: 0 },
    { x: cx + 18, z: cz + BLOCK_D / 2 - 2.45, rot: 0 },
    { x: cx - 18, z: cz - BLOCK_D / 2 + 2.45, rot: Math.PI },
    { x: cx + 18, z: cz - BLOCK_D / 2 + 2.45, rot: Math.PI },
  ];
  const benches = [];
  const b0 = Math.floor(dressRng() * benchSlots.length);
  for (let i = 0; i < benchSlots.length && benches.length < 3; i++) {
    const b = benchSlots[(b0 + i * 3) % benchSlots.length];
    if (!clearOfSubway(b.x, b.z) || nearKiosk(b.x, b.z, 3)) continue;
    if (doors.some(d => Math.hypot(d.x - b.x, d.z - b.z) < 2.4)) continue;
    benches.push(b);
  }
  // Trash cans on two opposite corners, offset from the traffic-light
  // pole that stands at each corner (+-43.8, +-26.8 block-local).
  const trash = [];
  const t0 = hash2(bx, bz, 86) % 4;
  for (let i = 0; i < 2; i++) {
    const ci = (t0 + i * 2) % 4;
    const sx = ci % 2 ? 1 : -1, sz = ci < 2 ? 1 : -1;
    trash.push({ x: cx + sx * (BLOCK_W / 2 - 1.0), z: cz + sz * (BLOCK_D / 2 - 2.9),
                 rot: dressRng() * Math.PI * 2 });
  }
  // Traffic lights at this chunk's SE intersection: one mast arm per
  // corner, head over the far-side outer lane facing approaching traffic.
  const lights = [
    { x: cx + AVE_X0 - 12.2, z: cz + ST_Z0 + 9.2, rot: Math.PI / 2, axis: 'avenue' },  // SW pole, arm east, faces -Z
    { x: cx + AVE_X0 + 12.2, z: cz + ST_Z0 - 9.2, rot: -Math.PI / 2, axis: 'avenue' }, // NE pole, arm west, faces +Z
    { x: cx + AVE_X0 + 12.2, z: cz + ST_Z0 + 9.2, rot: Math.PI, axis: 'street' },      // SE pole, arm north, faces -X
    { x: cx + AVE_X0 - 12.2, z: cz + ST_Z0 - 9.2, rot: 0, axis: 'street' },            // NW pole, arm south, faces +X
  ];
  scene.add(group);
  chunks.set(key(bx, bz), { group, colliders, lamps, trees, buildings, doors, lights,
                            bx, bz, awnings, signs, glows, planters,
                            hydrants, benches, trash, subways });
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
// LOD: switch DOWN at lodDist, back UP at lodDist*0.85 (hysteresis, so a
// building on the boundary does not flicker between models). Distances are
// paired with fog in QUALITY so swaps land in meaningful fog: medium
// lod [80,190] with fog 55..340 is ~9% fog at the LOD0->1 swap and ~47%
// at LOD1->2; the models are similar enough at 80 m that 9% + hysteresis
// reads as a detail change, not a pop, and the midground stays clear.
let lodDist = [80, 190], lodTimer = 0;
function updateLODs(px, pz, dt) {
  lodTimer -= dt; if (lodTimer > 0) return; lodTimer = 0.25;
  for (const c of chunks.values()) for (const b of c.buildings) {
    const d = Math.hypot(b.x - px, b.z - pz);
    let want;
    if (b.cur === 0) want = d < lodDist[0] ? 0 : d < lodDist[1] ? 1 : 2;
    else if (b.cur === 1) want = d < lodDist[0] * 0.85 ? 0 : d < lodDist[1] ? 1 : 2;
    else want = d < lodDist[0] * 0.85 ? 0 : d < lodDist[1] * 0.85 ? 1 : 2;
    if (want !== b.cur) {
      if (b.lods[b.cur]) b.lods[b.cur].visible = false;
      if (b.lods[want]) b.lods[want].visible = true;
      b.cur = want;
    }
  }
}

// ---------- instanced props ----------
// One InstancedMesh per prop type for the whole loaded city: each type is
// ONE draw call total, never per chunk. Caps cover High (7x7=49 blocks):
// lamps 11/blk=539, trees ~9/blk=441, dressing <=5/blk, awnings ~8/blk.
const MAXP = 1400, MAXD = 600, MAXA = 900;
// If a props geometry bakes vertex colours, honour them (white base);
// otherwise tint with the flat colour. Instance colour multiplies either.
function propMat(geo, color, rough = 0.85, metal = 0.05) {
  const vc = !!geo.getAttribute('color');
  return new THREE.MeshStandardMaterial({ color: vc ? 0xffffff : color,
    roughness: rough, metalness: metal, vertexColors: vc });
}
function inst(geo, mat, cap, shadow = false) {
  const m = new THREE.InstancedMesh(geo, mat, cap);
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  m.frustumCulled = false; m.castShadow = shadow; scene.add(m);
  return m;
}
const metalMat = new THREE.MeshStandardMaterial({ color: 0x23282c, roughness: 0.55, metalness: 0.55 });
const lampMesh = inst(lamppostGeometry(), metalMat, MAXP);
const lensMat = new THREE.MeshStandardMaterial({ color: 0xfff3cf, emissive: 0xffc37a, emissiveIntensity: 0.08 });
const lensMesh = inst(lampLensGeometry(), lensMat, MAXP);
// Fake light pools under lamps at night (instanced transparent discs).
const poolMat = new THREE.MeshBasicMaterial({ color: 0xffbe78, transparent: true, opacity: 0,
  blending: THREE.AdditiveBlending, depthWrite: false });
const ellipseGeo = (() => { const g = new THREE.CircleGeometry(1, 24); g.rotateX(-Math.PI / 2); return g; })();
const poolMesh = inst(ellipseGeo, poolMat, MAXP);
poolMesh.renderOrder = 2;
const tlMesh = inst(trafficLightGeometry(), metalMat, 400);
// Unlit material: instance colour is the lamp colour. A standard material's
// white emissive is NOT tinted by instance colour, so every lamp (including
// the off ones) glowed white in v2.1.
const tlLampMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
const tlLampMesh = inst(new THREE.SphereGeometry(0.145, 10, 8), tlLampMat, 1200);
// Coloured pool on the road under each traffic-light head (state colour).
const trafficPoolMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true,
  opacity: 0.14, blending: THREE.AdditiveBlending, depthWrite: false });
const trafficPoolMesh = inst(ellipseGeo, trafficPoolMat, 400);
trafficPoolMesh.renderOrder = 2;
// Trees: real trunk + canopy geometries, canopy casts, trunk does not.
const trunkGeo = treeTrunkGeometry(), canopyGeo = treeCanopyGeometry();
const canopyVC = !!canopyGeo.getAttribute('color');
const treeTrunk = inst(trunkGeo, propMat(trunkGeo, 0x5a4230, 1), MAXP);
const treeTop = inst(canopyGeo,
  new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true,
    vertexColors: canopyVC }), MAXP, true);
// Street dressing.
const hydrantGeo = hydrantGeometry(), benchGeo = benchGeometry(),
      trashGeo = trashCanGeometry(), planterGeo = planterGeometry(),
      shrubGeo = shrubGeometry(), subwayGeo = subwayEntranceGeometry();
const hydrantMesh = inst(hydrantGeo, propMat(hydrantGeo, 0xb03028, 0.6, 0.2), MAXD);
const benchMesh = inst(benchGeo, propMat(benchGeo, 0x6e5136, 0.9), MAXD);
const trashMesh = inst(trashGeo, propMat(trashGeo, 0x2e4638, 0.6, 0.4), MAXD);
const planterMesh = inst(planterGeo, propMat(planterGeo, 0x8a8578, 1), MAXD);
const shrubMesh = inst(shrubGeo, propMat(shrubGeo, 0x3f6b34, 1), MAXD);
const subwayMesh = inst(subwayGeo, propMat(subwayGeo, 0x1f4d3a, 0.55, 0.35), 64);
// Storefront awnings (sloped unit boxes, instance-coloured) + sign bands
// (unlit so the instance colour is the sign colour, day and night).
const unitBox = new THREE.BoxGeometry(1, 1, 1);
const awningMesh = inst(unitBox,
  new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 }), MAXA);
const signMesh = inst(unitBox, new THREE.MeshBasicMaterial({ color: 0xffffff }), MAXA);
// Night glow pools: storefronts, subway entrances, tall-building spill.
const glowMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true,
  opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
const glowMesh = inst(ellipseGeo, glowMat, MAXA);
glowMesh.renderOrder = 2;
// Car light decals for EVERY car in view (real SpotLights only cover the
// nearest few): headlight pool + volumetric cone + taillight pool +
// turn-signal blinkers. 34 must match CARS below.
const CAR_LIGHT_N = 34;
const headPoolMat = new THREE.MeshBasicMaterial({ color: 0xffdfae, transparent: true,
  opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
const headPoolMesh = inst(ellipseGeo, headPoolMat, CAR_LIGHT_N);
headPoolMesh.renderOrder = 2;
const tailPoolMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true,
  opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false });
const tailPoolMesh = inst(ellipseGeo, tailPoolMat, CAR_LIGHT_N);
tailPoolMesh.renderOrder = 2;
// Cone: apex at origin, opening along +Z (unit length/radius, scaled per
// instance, flattened and tilted down a touch at placement time).
const coneGeo = (() => {
  const g = new THREE.ConeGeometry(1, 1, 18, 1, true);
  g.rotateX(-Math.PI / 2); // apex -> -Z, base -> +Z
  g.translate(0, 0, 0.5);  // apex at origin, base at z=1
  return g;
})();
const coneMat = new THREE.MeshBasicMaterial({ color: 0xffdfae, transparent: true,
  opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
const coneMesh = inst(coneGeo, coneMat, CAR_LIGHT_N * 2);
coneMesh.renderOrder = 3;
const signalMesh = inst(new THREE.BoxGeometry(0.17, 0.09, 0.06),
  new THREE.MeshBasicMaterial({ color: 0xffa018 }), CAR_LIGHT_N * 4);

const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(),
  _v = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1), _col = new THREE.Color();
function setInst(mesh, i, x, y, z, rotY = 0, s = 1) {
  _e.set(0, rotY, 0); _q.setFromEuler(_e); _v.set(x, y, z); _s.set(s, s, s);
  _m4.compose(_v, _q, _s); mesh.setMatrixAt(i, _m4);
}
// Non-uniform scale + optional downward tilt about local X (awning slope,
// headlight cone droop). Euler YXZ: yaw first, then tilt in the yawed frame.
function setInstS(mesh, i, x, y, z, rotY, sx, sy, sz, tiltX = 0) {
  _e.set(tiltX, rotY, 0, 'YXZ'); _q.setFromEuler(_e); _v.set(x, y, z); _s.set(sx, sy, sz);
  _m4.compose(_v, _q, _s); mesh.setMatrixAt(i, _m4);
}
let lampList = [], tlList = [];
function rebuildProps() {
  if (!propsDirty) return; propsDirty = false;
  let li = 0, ti = 0, tli = 0, hi = 0, bi = 0, tri = 0, pi = 0, sui = 0,
      ai = 0, si = 0, gi = 0;
  lampList = []; tlList = [];
  for (const c of chunks.values()) {
    for (const l of c.lamps) {
      if (li >= MAXP) break;
      setInst(lampMesh, li, l.x, 0.15, l.z, l.rot);
      setInst(lensMesh, li, l.x, 0.15, l.z, l.rot);
      // Pool centred under the luminaire head, just above the road.
      setInstS(poolMesh, li, l.x + Math.sin(l.rot) * LAMP_HEAD.z, 0.04,
               l.z + Math.cos(l.rot) * LAMP_HEAD.z, l.rot, 5.2, 1, 5.2);
      lampList.push(l); li++;
    }
    for (const t of c.trees) {
      if (ti >= MAXP) break;
      setInst(treeTrunk, ti, t.x, 0.15, t.z, t.rot, t.s);
      setInst(treeTop, ti, t.x, 0.15, t.z, t.rot, t.s);
      treeTop.setColorAt(ti, _col.setHex((canopyVC ? CANOPY_TINTS : CANOPY_GREENS)[t.ci]));
      ti++;
    }
    for (const tl of c.lights) {
      if (tli >= 400) break;
      setInst(tlMesh, tli, tl.x, 0.15, tl.z, tl.rot);
      tlList.push({ ...tl, chunkBx: c.bx, chunkBz: c.bz, idx: tli });
      tli++;
    }
    for (const h of c.hydrants) if (hi < MAXD) setInst(hydrantMesh, hi++, h.x, 0.15, h.z, h.rot);
    for (const b of c.benches) if (bi < MAXD) setInst(benchMesh, bi++, b.x, 0.15, b.z, b.rot);
    for (const t of c.trash) if (tri < MAXD) setInst(trashMesh, tri++, t.x, 0.15, t.z, t.rot);
    for (const p of c.planters) {
      if (pi >= MAXD) break;
      setInst(planterMesh, pi, p.x, 0.15, p.z, p.rot, p.s);
      setInst(shrubMesh, pi, p.x, 0.15, p.z, p.rot, p.s); // shrub geometry already sits in planter
      pi++;
    }
    for (const s2 of c.subways)
      if (sui < 64) setInst(subwayMesh, sui++, s2.x, 0.15, s2.z, s2.rot);
    for (const a of c.awnings) {
      if (ai >= MAXA) break;
      // Sloped down toward the street, outer edge ~3.0 m: above head
      // height and the door prompt, never blocking either.
      setInstS(awningMesh, ai, a.x, 3.18, a.z, a.rot, a.w, 0.09, 1.15, 0.30);
      awningMesh.setColorAt(ai, _col.setHex(a.c));
      ai++;
    }
    for (const s2 of c.signs) {
      if (si >= MAXA) break;
      setInstS(signMesh, si, s2.x, 3.92, s2.z, s2.rot, s2.w, 0.58, 0.16);
      signMesh.setColorAt(si, _col.setHex(s2.c));
      si++;
    }
    for (const g of c.glows) {
      if (gi >= MAXA) break;
      setInstS(glowMesh, gi, g.x, 0.19, g.z, g.rot, g.w / 2, 1, g.d);
      glowMesh.setColorAt(gi, _col.setHex(g.c).multiplyScalar(g.k));
      gi++;
    }
  }
  for (const [mesh, n] of [[lampMesh, li], [lensMesh, li], [poolMesh, li],
                           [treeTrunk, ti], [treeTop, ti], [tlMesh, tli],
                           [trafficPoolMesh, tli], [hydrantMesh, hi],
                           [benchMesh, bi], [trashMesh, tri],
                           [planterMesh, pi], [shrubMesh, pi],
                           [subwayMesh, sui], [awningMesh, ai],
                           [signMesh, si], [glowMesh, gi]]) {
    mesh.count = n; mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }
  tlLampMesh.count = tli * 3;
  updateTrafficLampColors(true);
}
// Traffic lamp colours, updated only when a phase flips. Lamp spheres sit
// proud of the head face (offset x 0.2 vs head half-width 0.17, r 0.145).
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
    const c = Math.cos(tl.rot), s = Math.sin(tl.rot);
    TRAFFIC_LAMP_OFFSETS.forEach(([ox, oy, oz], j) => {
      setInst(tlLampMesh, tl.idx * 3 + j,
        tl.x + ox * c + oz * s, 0.15 + oy, tl.z - ox * s + oz * c);
      const on = (j === 0 && st === 'red') || (j === 1 && st === 'yellow') || (j === 2 && st === 'green');
      tlLampMesh.setColorAt(tl.idx * 3 + j, on ? TL_COLORS[st] : TL_COLORS.off);
    });
    // Coloured pool under the head (middle lamp offset, on the road).
    const [hx, , hz] = TRAFFIC_LAMP_OFFSETS[1];
    setInstS(trafficPoolMesh, tl.idx, tl.x + hx * c + hz * s, 0.045,
             tl.z - hx * s + hz * c, tl.rot, 2.7, 1, 2.7);
    trafficPoolMesh.setColorAt(tl.idx, TL_COLORS[st]);
  }
  tlLampMesh.instanceMatrix.needsUpdate = true;
  if (tlLampMesh.instanceColor) tlLampMesh.instanceColor.needsUpdate = true;
  trafficPoolMesh.instanceMatrix.needsUpdate = true;
  if (trafficPoolMesh.instanceColor) trafficPoolMesh.instanceColor.needsUpdate = true;
}

// ---------- dynamic lighting: pooled real lights + per-car decals ----------
// Reassignment is throttled; positions track their emitter every frame and
// intensities ease toward target, so a light changing cars fades rather
// than popping. `cars`/`nightFactor` are declared below; these run only
// after boot, so the references are live by then.
let dynTimer = 0;
function assignDynamicLights(px, pz) {
  const nearCars = [...cars]
    .sort((a, b) => (a.x - px) ** 2 + (a.z - pz) ** 2 - ((b.x - px) ** 2 + (b.z - pz) ** 2))
    .slice(0, poolSpotN);
  spotPool.forEach((sp, i) => {
    const car = nearCars[i] || null;
    if (sp.userData.car !== car) { sp.userData.car = car; sp.intensity *= 0.25; }
    sp.userData.target = car && nightFactor > 0.03 ? nightFactor * 110 : 0;
  });
  const nearLamps = lampList
    .map(l => ({ l, d: (l.x - px) ** 2 + (l.z - pz) ** 2 }))
    .sort((a, b) => a.d - b.d).slice(0, poolPointN);
  pointPool.forEach((pt, i) => {
    const lamp = nearLamps[i] ? nearLamps[i].l : null;
    if (pt.userData.lamp !== lamp) { pt.userData.lamp = lamp; pt.intensity *= 0.25; }
    pt.userData.target = lamp ? nightFactor * 55 : 0;
  });
}
function updateDynamicLights(dt, px, pz) {
  dynTimer -= dt;
  if (dynTimer <= 0) { dynTimer = 0.15; assignDynamicLights(px, pz); }
  const ease = Math.min(1, dt * 5);
  for (const sp of spotPool) {
    const car = sp.userData.car;
    if (car) {
      const fx = Math.sin(car.yaw), fz = Math.cos(car.yaw);
      const len = CAR_VARIANTS[car.variant].len;
      sp.position.set(car.x + fx * len / 2, 0.65, car.z + fz * len / 2);
      sp.target.position.set(car.x + fx * (len / 2 + 17), 0, car.z + fz * (len / 2 + 17));
    }
    sp.intensity += (sp.userData.target - sp.intensity) * ease;
  }
  for (const pt of pointPool) {
    const l = pt.userData.lamp;
    if (l) pt.position.set(l.x + Math.sin(l.rot) * LAMP_HEAD.z,
                           0.15 + LAMP_HEAD.y + 0.15,
                           l.z + Math.cos(l.rot) * LAMP_HEAD.z);
    pt.intensity += (pt.userData.target - pt.intensity) * ease;
  }
}
// Brake-light colours: the tail mesh gets an unlit material (below) so
// instance colour IS the lamp colour, HDR-bright when braking.
const BRAKE_ON = new THREE.Color(2.4, 0.18, 0.12);
const BRAKE_OFF = new THREE.Color(0.45, 0.03, 0.05);
const TAILPOOL_ON = new THREE.Color(1.6, 0.12, 0.08);
const TAILPOOL_OFF = new THREE.Color(0.5, 0.04, 0.04);
function updateCarLights() {
  const blink = (performance.now() / 1000 * 1.7) % 1 < 0.55;
  let tailDirty = false;
  cars.forEach((car, i) => {
    const fx = Math.sin(car.yaw), fz = Math.cos(car.yaw);
    const rx = Math.cos(car.yaw), rz = -Math.sin(car.yaw); // local +X (car's left)
    const { len, wid } = CAR_VARIANTS[car.variant];
    // Elongated headlight pool ahead, red pool behind.
    setInstS(headPoolMesh, i, car.x + fx * (len / 2 + 3.4), 0.045,
             car.z + fz * (len / 2 + 3.4), car.yaw, 1.75, 1, 4.4);
    setInstS(tailPoolMesh, i, car.x - fx * (len / 2 + 1.3), 0.045,
             car.z - fz * (len / 2 + 1.3), car.yaw, 1.3, 1, 1.9);
    // One cone per headlight, apex at the lens, opening forward-down.
    for (let j = 0; j < 2; j++) {
      const side = (j ? 1 : -1) * wid * 0.32;
      setInstS(coneMesh, i * 2 + j,
        car.x + fx * (len / 2 + 0.05) + rx * side, 0.62,
        car.z + fz * (len / 2 + 0.05) + rz * side,
        car.yaw, 1.55, 1.05, 9.5, 0.05);
    }
    // Turn signals at all four corners; only the turning side blinks
    // (scale ~0 hides the rest). Visible in daylight too.
    let k = i * 4;
    for (const end of [1, -1]) for (const side of [1, -1]) {
      const on = car.turnSignal === side && blink;
      setInst(signalMesh, k++,
        car.x + fx * end * (len / 2 + 0.03) + rx * side * (wid / 2 - 0.02), 0.68,
        car.z + fz * end * (len / 2 + 0.03) + rz * side * (wid / 2 - 0.02),
        car.yaw, on ? 1 : 0.001);
    }
    if (car._tailBrake !== car.braking) {
      car._tailBrake = car.braking;
      fleet.parts.tail.setColorAt(i, car.braking ? BRAKE_ON : BRAKE_OFF);
      tailPoolMesh.setColorAt(i, car.braking ? TAILPOOL_ON : TAILPOOL_OFF);
      tailDirty = true;
    }
  });
  for (const m of [headPoolMesh, tailPoolMesh, coneMesh, signalMesh])
    m.instanceMatrix.needsUpdate = true;
  if (tailDirty) {
    if (fleet.parts.tail.instanceColor) fleet.parts.tail.instanceColor.needsUpdate = true;
    if (tailPoolMesh.instanceColor) tailPoolMesh.instanceColor.needsUpdate = true;
  }
}

// ---------- traffic AI ----------
const CARS = 34;
const fleet = makeCarFleet(scene, CARS);
// Unlit tail material: per-instance colour is the brake-light colour
// (a standard material's emissive is shared and cannot brighten per car).
fleet.parts.tail.material = new THREE.MeshBasicMaterial({ color: 0xffffff });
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
  const car = { i, x: 0, z: 0, dx: 0, dz: 1, yaw: 0, speed: 0, cruise: 10, lane: 3.4, variant: 0, wheelSpin: 0, lastTurn: '', braking: false, turnSignal: 0, turnTimer: 0, _tailBrake: null };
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
    // Length-adjusted so the 5.2 m stop gap in carTargetSpeed is bumper
    // spacing, not centre distance (a truck behind a truck needs 6.4 m of
    // centres just to touch).
    const carLen = CAR_VARIANTS[car.variant].len;
    let gap = Infinity;
    for (const o of cars) {
      if (o === car || o.dx !== car.dx || o.dz !== car.dz) continue;
      const rx = o.x - car.x, rz = o.z - car.z;
      const ahead = rx * car.dx + rz * car.dz;
      const lat = Math.abs(rx * car.dz - rz * car.dx);
      if (ahead > 0 && ahead < 22 && lat < 2.3)
        gap = Math.min(gap, ahead - (carLen + CAR_VARIANTS[o.variant].len) / 2 + 4.5);
    }
    if (py < 4.5) {
      const rx = px - car.x, rz = pz - car.z;
      const ahead = rx * car.dx + rz * car.dz;
      const lat = Math.abs(rx * car.dz - rz * car.dx);
      if (ahead > 0 && ahead < 20 && lat < 2.5)
        gap = Math.min(gap, ahead - (carLen + 2.1) / 2 + 4.5);
    }
    // --- traffic light ahead ---
    // Stop points sit before the crosswalk bands (avenue band edge 11.4 m
    // from centre, street band edge 15.4 m) with room for the car's nose:
    // centre stops 1.5 m short of the stop point. The old points put the
    // front bumper on the zebra stripes.
    let lightStop = null;
    if (car.dx === 0) {
      const stIdx = car.dz > 0 ? Math.ceil((car.z + 13.2 - ST_Z0) / PITCH_Z)
                               : Math.floor((car.z - 13.2 - ST_Z0) / PITCH_Z);
      const cz = ST_Z0 + stIdx * PITCH_Z;
      const dStop = (cz - car.dz * 13.2 - car.z) * car.dz;
      const aveIdx = Math.round((car.x - AVE_X0) / PITCH_X);
      if (dStop > -2 && lightState(t, aveIdx, stIdx).avenue !== 'green') lightStop = Math.max(0, dStop);
    } else {
      const aveIdx = car.dx > 0 ? Math.ceil((car.x + 16.2 - AVE_X0) / PITCH_X)
                                : Math.floor((car.x - 16.2 - AVE_X0) / PITCH_X);
      const cx = AVE_X0 + aveIdx * PITCH_X;
      const dStop = (cx - car.dx * 16.2 - car.x) * car.dx;
      const stIdx = Math.round((car.z - ST_Z0) / PITCH_Z);
      if (dStop > -2 && lightState(t, aveIdx, stIdx).street !== 'green') lightStop = Math.max(0, dStop);
    }
    const target = carTargetSpeed(car.cruise, gap, lightStop);
    car.braking = target < car.speed - 0.5 || (target < 0.1 && car.speed < 1); // incl. held at a light
    if (car.turnTimer > 0) { car.turnTimer -= step; if (car.turnTimer <= 0) car.turnSignal = 0; }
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
    // Keyed off crossing the centre line (intersectionAt): the old radial
    // test (dc < 3.2 from a centre that flipped to the next intersection
    // 11-14 m early, with lane offsets of 2.7-7.4 m) could never fire, so
    // no car ever turned.
    if (car.speed > 2) {
      const inter = intersectionAt(car.x, car.z, car.dx, car.dz,
                                   Math.max(0.9, car.speed * step * 0.75));
      const k = inter && inter.ix + ',' + inter.iz;
      if (inter && car.lastTurn !== k) {
        car.lastTurn = k;
        if (Math.random() < 0.38) {
          const left = Math.random() < 0.5;
          car.turnSignal = left ? 1 : -1; car.turnTimer = 2.5; // blink through the turn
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
  [10,  0x9fc7e8, 0xfff2dd, 2.5, 1.0],
  [16,  0x9cc2e4, 0xfff0d4, 2.35, 0.97],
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
  tlLampMat.color.setScalar(0.8 + nightFactor * 0.75); // lamps pop at night
  for (const m of windowMats) m.emissiveIntensity = nightFactor * 0.85;
  fleet.parts.head.material.emissiveIntensity = 0.5 + nightFactor * 2.4;
  // (tail lights are unlit instance-coloured; see updateCarLights)
  // Dynamic-light decals: pools/cones fade in with darkness, modest
  // additive opacities so nothing blows out; brake/traffic stay visible
  // in daylight at low opacity.
  renderer.toneMappingExposure = 1.12 + nightFactor * 0.05;
  headPoolMat.opacity = nightFactor * 0.30;
  coneMat.opacity = nightFactor * 0.11;
  tailPoolMat.opacity = 0.12 + nightFactor * 0.36;
  trafficPoolMat.opacity = 0.14 + nightFactor * 0.24;
  glowMat.opacity = nightFactor * 0.24;
  // Real pooled lights are assigned in assignDynamicLights (7 Hz).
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
  const startX = player.pos.x, startZ = player.pos.z;
  for (let i = 0; i < steps; i++) {
    player.pos.x += vx * dt / steps;
    player.pos.z += vz * dt / steps;
    if (inside) collideInterior(); else collideResolve();
  }
  // Actual displacement, not intended velocity: running into a wall used
  // to rack up kilometres without moving.
  if (!inside) player.dist += Math.hypot(player.pos.x - startX, player.pos.z - startZ);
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
interiorScene.add(new THREE.HemisphereLight(0xfff4e0, 0x4a4238, 1.25));
const interiorLight = new THREE.PointLight(0xffe2b0, 80, 46, 1.6);
interiorLight.position.set(0, 3, 0);
const interiorFill = new THREE.PointLight(0xfff0d8, 26, 32, 1.7);
interiorFill.position.set(2, 2.3, 2);
interiorScene.add(interiorLight, interiorFill);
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
  interiorFill.position.set(built.w * 0.25, 2.3, built.d * 0.2);
  inside = { ...built, name, typeName: type.name,
             saved: { pos: player.pos.clone(), yaw: player.yaw, pitch: player.pitch } };
  player.pos.set(built.spawn.x, EYE, built.spawn.z);
  player.yaw = 0; player.pitch = 0; // face into the room (-Z)
  $('prompt').style.display = 'none';
  $('place').textContent = name;
  $('place').style.display = 'block';
  $('enterBtn').textContent = 'EXIT';
}
function exitInterior() {
  interiorScene.remove(inside.group);
  const mats = new Set();
  inside.group.traverse(o => {
    if (o.isMesh) {
      o.geometry.dispose();
      for (const m of [].concat(o.material)) mats.add(m);
    }
  });
  for (const m of mats) m.dispose(); // materials leaked on every entry before
  $('enterBtn').textContent = 'ENTER';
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
  const act = isTouch ? 'Tap ENTER' : 'E';
  if (inside) {
    const near = Math.hypot(player.pos.x - inside.exit.x, player.pos.z - inside.exit.z) < 2.6;
    $('prompt').style.display = near ? 'block' : 'none';
    if (near) $('prompt').textContent = `${act} — Exit to street`;
    return;
  }
  nearDoor = findNearDoor();
  if (nearDoor && !player.fly) {
    $('prompt').style.display = 'block';
    $('prompt').textContent = `${act} — Enter ${doorInterior(nearDoor).name}`;
  } else $('prompt').style.display = 'none';
}

// ---------- quality ----------
// fogNear/fogFar paired with lod so LOD swaps land in fog (see updateLODs):
// low swap fog ~10%/44%, medium ~9%/47%, high ~0%/40% (high models are
// detailed far out, so the near swap is barely a change).
// spots/points = dynamic-light pool sizes driven at this quality.
const QUALITY = {
  low:    { pr: 1,    radius: 1, shadow: 0,    fogNear: 40,  fogFar: 235, lod: [55, 120],  spots: 2, points: 2 },
  medium: { pr: 1.25, radius: 2, shadow: 1024, fogNear: 55,  fogFar: 340, lod: [80, 190],  spots: 4, points: 4 },
  high:   { pr: 1.75, radius: 3, shadow: 2048, fogNear: 110, fogFar: 540, lod: [110, 280], spots: 6, points: 6 },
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
  scene.fog.near = q.fogNear;
  scene.fog.far = q.fogFar;
  poolSpotN = q.spots; poolPointN = q.points; dynTimer = 0; // reassign pools
  camera.far = q.fogFar + 380;
  onResize();
  // Inside, player.pos is interior-local: stream around the street
  // position we will exit to, not around the origin.
  const anchor = inside ? inside.saved.pos : player.pos;
  streamChunks(anchor.x, anchor.z);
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
      updateCarLights();
      updateDynamicLights(dt, player.pos.x, player.pos.z);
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
