import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MODELS } from './models.js';
import {
  PITCH_X, PITCH_Z, BLOCK_W, BLOCK_D, planBlock, rngFor,
  streetNames, blockOf, onSidewalk,
} from './citygen.js';

window.__nycStarted = true;
const $ = id => document.getElementById(id);
const EYE = 1.676; // 5.5 ft

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fc7e8);
scene.fog = new THREE.Fog(0x9fc7e8, 180, 520);
const camera = new THREE.PerspectiveCamera(72, 1, 0.1, 900);

const hemi = new THREE.HemisphereLight(0xcfe6ff, 0x8a7f70, 0.95);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff2dd, 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -90, right: 90, top: 90, bottom: -90, near: 10, far: 420 });
sun.shadow.bias = -0.0004;
scene.add(sun, sun.target);

// ---------- procedural street textures ----------
function canvasTex(w, h, draw, rx = 1, ry = 1) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry);
  t.anisotropy = 8; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function asphaltBase(g, w, h) {
  g.fillStyle = '#33363a'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = `rgba(${140 + Math.random() * 60},${140 + Math.random() * 60},${145 + Math.random() * 60},${Math.random() * 0.16})`;
    g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
  }
}
// Avenue texture: 22 m wide x 28 m long tile, double-yellow centre, dashed lanes.
const avenueTex = canvasTex(256, 256, (g, w, h) => {
  asphaltBase(g, w, h);
  g.fillStyle = '#d8b93a'; g.fillRect(w / 2 - 7, 0, 4, h); g.fillRect(w / 2 + 3, 0, 4, h);
  g.fillStyle = 'rgba(240,240,240,.85)';
  for (const fx of [0.25, 0.75]) g.fillRect(w * fx - 2, 14, 4, 92);
  g.fillRect(4, 0, 3, h); g.fillRect(w - 7, 0, 3, h);
}, 1, 2);
// Cross-street texture: 16 m wide tile, single centre line.
const streetTex = canvasTex(256, 256, (g, w, h) => {
  asphaltBase(g, w, h);
  g.fillStyle = '#d8b93a'; g.fillRect(0, h / 2 - 2, w, 4);
  g.fillStyle = 'rgba(240,240,240,.8)'; g.fillRect(0, 4, w, 3); g.fillRect(0, h - 7, w, 3);
  g.fillRect(20, h * 0.25 - 2, 70, 4); g.fillRect(20, h * 0.75 - 2, 70, 4);
}, 3, 1);
const sidewalkTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#9a9a97'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 1800; i++) {
    g.fillStyle = `rgba(60,60,60,${Math.random() * 0.12})`;
    g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
  }
  g.strokeStyle = 'rgba(70,70,70,.8)'; g.lineWidth = 3;
  g.strokeRect(0, 0, w, h); g.beginPath(); g.moveTo(w / 2, 0); g.lineTo(w / 2, h); g.stroke();
}, 22, 14);
// Intersection: asphalt + zebra crosswalks on all four sides.
const crossingTex = canvasTex(256, 256, (g, w, h) => {
  asphaltBase(g, w, h);
  g.fillStyle = 'rgba(245,245,245,.9)';
  for (let i = 0; i < 7; i++) {
    g.fillRect(18 + i * 32, 6, 18, 34); g.fillRect(18 + i * 32, h - 40, 18, 34);
    g.fillRect(6, 18 + i * 32, 34, 18); g.fillRect(w - 40, 18 + i * 32, 34, 18);
  }
});
const matAvenue = new THREE.MeshStandardMaterial({ map: avenueTex, roughness: 0.95 });
const matStreet = new THREE.MeshStandardMaterial({ map: streetTex, roughness: 0.95 });
const matSidewalk = new THREE.MeshStandardMaterial({ map: sidewalkTex, roughness: 1 });
const matCrossing = new THREE.MeshStandardMaterial({ map: crossingTex, roughness: 0.95 });
const matCurb = new THREE.MeshStandardMaterial({ color: 0x7d7d7a, roughness: 1 });

// Shared ground geometries (one chunk = block + avenue east + street south + intersection SE)
const geoSidewalk = new THREE.BoxGeometry(BLOCK_W, 0.3, BLOCK_D);
const geoAvenue = new THREE.PlaneGeometry(22, BLOCK_D);
const geoStreet = new THREE.PlaneGeometry(BLOCK_W, 16);
const geoCrossing = new THREE.PlaneGeometry(22, 16);

// ---------- models ----------
const templates = new Map(); // id -> {lods:[node0,node1,node2]}
async function loadModels(onProgress) {
  const loader = new GLTFLoader();
  let done = 0;
  await Promise.all(MODELS.map(async m => {
    const gltf = await loader.loadAsync(m.file);
    const lods = [null, null, null];
    gltf.scene.traverse(o => {
      const hit = /_LOD([012])$/.exec(o.name || '');
      if (hit) lods[+hit[1]] = o;
      if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
    });
    templates.set(m.id, lods);
    onProgress(++done, MODELS.length);
  }));
}

// ---------- endless chunk streaming ----------
const chunks = new Map(); // "bx,bz" -> {group, colliders:[{minX,maxX,minZ,maxZ}], lamps:[], trees:[], buildings:[{x,z,lods,cur}]}
let loadRadius = 2;
const key = (bx, bz) => bx + ',' + bz;

function groundPlane(geo, mat, x, z, rotZ = 0) {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2; mesh.rotation.z = rotZ;
  mesh.position.set(x, 0, z); mesh.receiveShadow = true;
  return mesh;
}
function buildChunk(bx, bz) {
  const group = new THREE.Group();
  const cx = bx * PITCH_X, cz = bz * PITCH_Z;
  group.position.set(cx, 0, cz);

  const slab = new THREE.Mesh(geoSidewalk, [matCurb, matCurb, matSidewalk, matCurb, matCurb, matCurb]);
  slab.position.y = 0; slab.receiveShadow = true; // top at y=0.15
  group.add(slab);
  group.add(groundPlane(geoAvenue, matAvenue, BLOCK_W / 2 + 11, 0));
  group.add(groundPlane(geoStreet, matStreet, 0, BLOCK_D / 2 + 8));
  group.add(groundPlane(geoCrossing, matCrossing, BLOCK_W / 2 + 11, BLOCK_D / 2 + 8));

  const colliders = [], buildings = [], lamps = [], trees = [];
  for (const p of planBlock(bx, bz, MODELS)) {
    const holder = new THREE.Group();
    holder.position.set(p.x, 0.15, p.z);
    holder.rotation.y = p.rotY;
    holder.scale.set(p.scaleW, p.scaleH, p.scaleD);
    const lods = templates.get(p.model.id).map(t => t ? t.clone(true) : null);
    for (const l of lods) if (l) { l.visible = false; holder.add(l); }
    if (lods[2]) lods[2].visible = true;
    group.add(holder);
    buildings.push({ x: cx + p.x, z: cz + p.z, lods, cur: 2 });
    // Axis-aligned collider (rotations are multiples of 90 degrees).
    const w = p.model.w * p.scaleW, d = p.model.d * p.scaleD;
    const swap = Math.abs(Math.sin(p.rotY)) > 0.5;
    const hw = (swap ? d : w) / 2 - 0.15, hd = (swap ? w : d) / 2 - 0.15;
    colliders.push({ h: p.model.h * p.scaleH, minX: cx + p.x - hw, maxX: cx + p.x + hw, minZ: cz + p.z - hd, maxZ: cz + p.z + hd });
  }
  // Streetlights + sidewalk trees (deterministic per block).
  const rng = rngFor(bx, bz, 77);
  for (const sx of [-1, 1]) for (const fz of [-18, 0, 18])
    lamps.push({ x: cx + sx * (BLOCK_W / 2 - 0.7), z: cz + fz + (rng() - 0.5) * 4, rot: sx > 0 ? -Math.PI / 2 : Math.PI / 2 });
  for (const sz of [-1, 1]) for (const fx of [-30, 0, 30])
    lamps.push({ x: cx + fx + (rng() - 0.5) * 4, z: cz + sz * (BLOCK_D / 2 - 0.7), rot: sz > 0 ? Math.PI : 0 });
  for (let i = 0; i < 7; i++) {
    if (rng() < 0.45) continue;
    const side = Math.floor(rng() * 4), t = rng() * 2 - 1;
    const x = side < 2 ? t * (BLOCK_W / 2 - 6) : (side === 2 ? 1 : -1) * (BLOCK_W / 2 - 1.6);
    const z = side < 2 ? (side === 0 ? 1 : -1) * (BLOCK_D / 2 - 1.6) : t * (BLOCK_D / 2 - 6);
    trees.push({ x: cx + x, z: cz + z, s: 0.8 + rng() * 0.5 });
  }
  scene.add(group);
  chunks.set(key(bx, bz), { group, colliders, lamps, trees, buildings });
  propsDirty = true;
}
function dropChunk(k) {
  const c = chunks.get(k);
  if (!c) return;
  scene.remove(c.group); // geometries/materials are shared with templates: do not dispose
  chunks.delete(k);
  propsDirty = true;
}
function streamChunks(px, pz) {
  const { bx, bz } = blockOf(px, pz);
  for (let x = bx - loadRadius; x <= bx + loadRadius; x++)
    for (let z = bz - loadRadius; z <= bz + loadRadius; z++)
      if (!chunks.has(key(x, z))) buildChunk(x, z);
  for (const k of [...chunks.keys()]) {
    const [x, z] = k.split(',').map(Number);
    if (Math.abs(x - bx) > loadRadius || Math.abs(z - bz) > loadRadius) dropChunk(k);
  }
}
// LOD by distance, throttled.
let lodTimer = 0;
function updateLODs(px, pz, dt) {
  lodTimer -= dt; if (lodTimer > 0) return; lodTimer = 0.25;
  for (const c of chunks.values()) for (const b of c.buildings) {
    const d = Math.hypot(b.x - px, b.z - pz);
    const want = d < 110 ? 0 : d < 260 ? 1 : 2;
    if (want !== b.cur) {
      if (b.lods[b.cur]) b.lods[b.cur].visible = false;
      if (b.lods[want]) b.lods[want].visible = true;
      b.cur = want;
    }
  }
}

// ---------- instanced props: lamps + trees ----------
const MAXP = 1600;
const lampPole = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.07, 0.1, 6.4, 6),
  new THREE.MeshStandardMaterial({ color: 0x2e3438, roughness: 0.7, metalness: 0.4 }), MAXP);
const lampArm = new THREE.InstancedMesh(new THREE.BoxGeometry(0.12, 0.12, 2.4),
  lampPole.material, MAXP);
const lampHead = new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, 0.14, 0.9),
  new THREE.MeshStandardMaterial({ color: 0xfff3cf, emissive: 0xffdf9e, emissiveIntensity: 0.55 }), MAXP);
const treeTrunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.14, 0.2, 2.6, 6),
  new THREE.MeshStandardMaterial({ color: 0x5a4230, roughness: 1 }), MAXP);
const treeTop = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1.9, 1),
  new THREE.MeshStandardMaterial({ color: 0x4a7c3a, roughness: 1, flatShading: true }), MAXP);
for (const m of [lampPole, lampArm, lampHead, treeTrunk, treeTop]) {
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; scene.add(m);
}
treeTop.castShadow = true;
let propsDirty = true;
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(),
  _v = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
function setInst(mesh, i, x, y, z, rotY = 0, s = 1) {
  _e.set(0, rotY, 0); _q.setFromEuler(_e); _v.set(x, y, z); _s.set(s, s, s);
  _m4.compose(_v, _q, _s); mesh.setMatrixAt(i, _m4);
}
function rebuildProps() {
  if (!propsDirty) return; propsDirty = false;
  let li = 0, ti = 0;
  for (const c of chunks.values()) {
    for (const l of c.lamps) {
      if (li >= MAXP) break;
      setInst(lampPole, li, l.x, 3.35, l.z);
      const ax = l.x + Math.sin(l.rot) * 1.1, az = l.z + Math.cos(l.rot) * 1.1;
      setInst(lampArm, li, ax, 6.5, az, l.rot);
      setInst(lampHead, li, l.x + Math.sin(l.rot) * 2.2, 6.45, l.z + Math.cos(l.rot) * 2.2, l.rot);
      li++;
    }
    for (const t of c.trees) {
      if (ti >= MAXP) break;
      setInst(treeTrunk, ti, t.x, 1.45, t.z, 0, t.s);
      setInst(treeTop, ti, t.x, 2.6 * t.s + 1.6, t.z, t.x, t.s);
      ti++;
    }
  }
  for (const [mesh, n] of [[lampPole, li], [lampArm, li], [lampHead, li], [treeTrunk, ti], [treeTop, ti]]) {
    mesh.count = n; mesh.instanceMatrix.needsUpdate = true;
  }
}

// ---------- traffic (instanced simple cars on the avenues) ----------
const CARS = 30;
const carBody = new THREE.InstancedMesh(new THREE.BoxGeometry(1.8, 0.62, 4.4),
  new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.5 }), CARS);
const carCabin = new THREE.InstancedMesh(new THREE.BoxGeometry(1.6, 0.55, 2.2),
  new THREE.MeshStandardMaterial({ color: 0x1a222c, roughness: 0.2, metalness: 0.4 }), CARS);
const carLight = new THREE.InstancedMesh(new THREE.BoxGeometry(1.5, 0.16, 0.1),
  new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff6d8, emissiveIntensity: 1.4 }), CARS);
for (const m of [carBody, carCabin, carLight]) {
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; scene.add(m);
}
carBody.castShadow = true;
const carPalette = [0xc0c4c8, 0x22262b, 0x8c1f28, 0x2456a6, 0xe8e8e8, 0xf2b705, 0x3a6b4f, 0x6b4a8c];
const cars = [];
for (let i = 0; i < CARS; i++) {
  const rng = rngFor(i, 999, 5);
  cars.push({
    aveOff: Math.floor(rng() * 5) - 2,          // which avenue, relative to player
    lane: [3.2, 7.8][Math.floor(rng() * 2)],     // offset from avenue centre
    dir: rng() < 0.5 ? 1 : -1,
    z: (rng() * 2 - 1) * 320,
    speed: 8 + rng() * 7,
  });
  carBody.setColorAt(i, new THREE.Color(carPalette[Math.floor(rng() * carPalette.length)]));
}
if (carBody.instanceColor) carBody.instanceColor.needsUpdate = true;
function updateCars(dt, px, pz) {
  const aveBase = Math.round((px - 56) / PITCH_X);
  cars.forEach((car, i) => {
    car.z += car.dir * car.speed * dt;
    if (car.z - pz > 340) car.z -= 680;
    if (car.z - pz < -340) car.z += 680;
    const aveX = 56 + (aveBase + car.aveOff) * PITCH_X;
    const x = aveX + (car.dir > 0 ? -car.lane : car.lane); // right-hand traffic
    const rot = car.dir > 0 ? 0 : Math.PI;
    setInst(carBody, i, x, 0.55, car.z, rot);
    setInst(carCabin, i, x, 1.12, car.z - car.dir * 0.2, rot);
    setInst(carLight, i, x, 0.62, car.z + car.dir * 2.22, rot);
  });
  for (const m of [carBody, carCabin, carLight]) m.instanceMatrix.needsUpdate = true;
}

// ---------- player ----------
const player = {
  pos: new THREE.Vector3(56, EYE, 36), yaw: 0, pitch: 0, vy: 0,
  fly: false, grounded: true, dist: 0,
};
const keys = {};
addEventListener('keydown', e => { keys[e.code] = true; if (e.code === 'KeyF') toggleFly(); });
addEventListener('keyup', e => { keys[e.code] = false; });
function toggleFly() {
  player.fly = !player.fly; player.vy = 0;
  $('flyState').textContent = player.fly ? 'FLY' : 'WALK';
}
let locked = false;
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
// Touch: left-half joystick to move, right-half drag to look.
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

function collide(nx, nz) {
  const r = 0.38;
  const { bx, bz } = blockOf(nx, nz);
  for (let x = bx - 1; x <= bx + 1; x++) for (let z = bz - 1; z <= bz + 1; z++) {
    const c = chunks.get(key(x, z)); if (!c) continue;
    for (const b of c.colliders) {
      if (player.pos.y - EYE < b.h && nx > b.minX - r && nx < b.maxX + r && nz > b.minZ - r && nz < b.maxZ + r) return true;
    }
  }
  return false;
}
function stepPlayer(dt) {
  const run = keys.ShiftLeft || keys.ShiftRight;
  const speed = (player.fly ? 26 : run ? 9.5 : 4.6);
  let f = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) - joy.y;
  let s = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) + joy.x;
  const len = Math.hypot(f, s); if (len > 1) { f /= len; s /= len; }
  const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
  // Forward is -Z rotated by yaw.
  const vx = (-sin * f + cos * s) * speed;
  const vz = (-cos * f - sin * s) * speed;
  const steps = Math.max(1, Math.ceil(Math.hypot(vx, vz) * dt / 0.3));
  for (let i = 0; i < steps; i++) {
    const dx = vx * dt / steps, dz = vz * dt / steps;
    if (!collide(player.pos.x + dx, player.pos.z)) player.pos.x += dx;
    if (!collide(player.pos.x, player.pos.z + dz)) player.pos.z += dz;
  }
  player.dist += Math.hypot(vx, vz) * dt * (len > 0.01 ? 1 : 0);
  const groundY = (onSidewalk(player.pos.x, player.pos.z) ? 0.15 : 0) + EYE;
  if (player.fly) {
    const up = (keys.Space || keys.KeyE ? 1 : 0) - (keys.KeyQ || keys.ControlLeft ? 1 : 0);
    player.pos.y = Math.max(groundY, player.pos.y + up * 14 * dt);
  } else {
    if ((keys.Space) && player.grounded) { player.vy = 4.6; player.grounded = false; }
    player.vy -= 13.5 * dt;
    player.pos.y += player.vy * dt;
    if (player.pos.y <= groundY) { player.pos.y = groundY; player.vy = 0; player.grounded = true; }
  }
  camera.position.copy(player.pos);
  camera.rotation.set(player.pitch, player.yaw, 0, 'YXZ');
}

// ---------- quality ----------
const QUALITY = {
  low: { pr: 1, radius: 1, shadow: 0, fog: 340 },
  medium: { pr: 1.5, radius: 2, shadow: 1024, fog: 460 },
  high: { pr: 2, radius: 3, shadow: 2048, fog: 620 },
};
function applyQuality(name) {
  const q = QUALITY[name];
  renderer.setPixelRatio(Math.min(devicePixelRatio, q.pr));
  loadRadius = q.radius;
  sun.castShadow = q.shadow > 0;
  if (q.shadow) {
    sun.shadow.mapSize.set(q.shadow, q.shadow);
    if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  }
  scene.fog.far = q.fog;
  camera.far = q.fog + 320;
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

// ---------- HUD + main loop ----------
let started = false, fpsAcc = 0, fpsN = 0, hudTimer = 0;
const clock = new THREE.Clock();
function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(clock.getDelta(), 0.05);
  if (started) {
    stepPlayer(dt);
    streamChunks(player.pos.x, player.pos.z);
    updateLODs(player.pos.x, player.pos.z, dt);
    rebuildProps();
    updateCars(dt, player.pos.x, player.pos.z);
    // Sun shadow box follows the player (snapped to reduce shimmer).
    const sx = Math.round(player.pos.x / 8) * 8, sz = Math.round(player.pos.z / 8) * 8;
    sun.position.set(sx + 140, 210, sz + 80);
    sun.target.position.set(sx, 0, sz);
    fpsAcc += dt; fpsN++; hudTimer -= dt;
    if (hudTimer <= 0) {
      hudTimer = 0.25;
      const names = streetNames(player.pos.x, player.pos.z);
      $('street').textContent = `${names.street} & ${names.avenue}`;
      $('stats').textContent =
        `${Math.round(fpsN / Math.max(fpsAcc, 1e-6))} FPS · walked ${(player.dist / 1000).toFixed(2)} km · ${chunks.size} blocks`;
      fpsAcc = 0; fpsN = 0;
    }
  }
  renderer.render(scene, camera);
}

// ---------- boot ----------
(async () => {
  try {
    await loadModels((done, total) => {
      $('bar').style.width = (done / total * 100) + '%';
      $('loadText').textContent = `Loading NYC buildings… ${done}/${total}`;
    });
    applyQuality($('quality').value);
    streamChunks(player.pos.x, player.pos.z);
    updateLODs(player.pos.x, player.pos.z, 1);
    rebuildProps();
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
  if (p && p.catch) p.catch(() => {}); // Esc-exit cooldown: user just clicks again
});
$('jumpBtn').addEventListener('touchstart', e => { e.preventDefault(); e.stopPropagation(); keys.Space = true; }, { passive: false });
$('jumpBtn').addEventListener('touchend', () => { keys.Space = false; });
$('flyBtn').addEventListener('touchstart', e => { e.preventDefault(); e.stopPropagation(); toggleFly(); }, { passive: false });
