// Detailed procedural props: bishop's-crook lampposts, traffic lights,
// street furniture, trees, cars. All merged/instanced: a handful of draw
// calls for the whole city.
//
// Conventions for every *Geometry() export: merged single-material geometry,
// origin at ground centre, +Z is the front (the direction the prop faces /
// overhangs). Instance the whole geometry at (x, groundY, z) with a yaw —
// no per-part offsets needed. Tree trunk+canopy, planter+shrub are pairs:
// instance both members at the SAME transform (canopy/shrub geometry already
// sits at its final height above the origin).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

function xf(geo, x=0,y=0,z=0, rx=0,ry=0,rz=0, sx=1,sy=1,sz=1) {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x,y,z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx,ry,rz)),
    new THREE.Vector3(sx,sy,sz));
  geo.applyMatrix4(m); return geo;
}
const box=(w,h,d)=>new THREE.BoxGeometry(w,h,d);
const cyl=(r1,r2,h,s=10)=>new THREE.CylinderGeometry(r1,r2,h,s);
const sph=(r,w=12,h=8)=>new THREE.SphereGeometry(r,w,h);
const blob=(r)=>new THREE.IcosahedronGeometry(r,1);

// mergeGeometries refuses to mix indexed and non-indexed geometries
// (Extrude/Icosahedron are non-indexed; Box/Cylinder/Sphere/Torus/Lathe/
// Circle are indexed), so normalise everything to non-indexed first.
// All geometry types used here carry position+normal+uv.
function mergeParts(parts) {
  const g = mergeGeometries(parts.map(p => p.index ? p.toNonIndexed() : p));
  if (!g) throw new Error('props: mergeGeometries failed (attribute mismatch)');
  return g;
}
// Cylinder segment between two points (arm curves, branches, rails, braces).
function seg(a, b, r1, r2=r1, s=8) {
  const va=new THREE.Vector3(...a), vb=new THREE.Vector3(...b);
  const dir=vb.clone().sub(va), len=dir.length();
  const geo=cyl(r2,r1,len,s);
  const q=new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0,1,0), dir.normalize());
  geo.applyMatrix4(new THREE.Matrix4().compose(
    va.add(vb).multiplyScalar(0.5), q, new THREE.Vector3(1,1,1)));
  return geo;
}
// Box segment between two points (pillars, slanted rails).
function segBox(a, b, w, d) {
  const va=new THREE.Vector3(...a), vb=new THREE.Vector3(...b);
  const dir=vb.clone().sub(va), len=dir.length();
  const geo=box(w,len,d);
  const q=new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0,1,0), dir.normalize());
  geo.applyMatrix4(new THREE.Matrix4().compose(
    va.add(vb).multiplyScalar(0.5), q, new THREE.Vector3(1,1,1)));
  return geo;
}

// ---------- bishop's-crook lamppost ----------
// The v2.1 arm was a torus arc under an XYZ Euler rotation: its centreline
// ran from (y6.69,z3.08) DOWN to (y4.94,z1.21) — a drooping hook detached
// from the pole top. The arm is now built from explicit centreline points:
// it starts AT the pole top, sweeps up and out over +Z, and ends level at
// the luminaire head. LAMP_ARM_POINTS is exported so tests can verify this
// without importing three.
export const LAMP_HEAD = { y: 6.55, z: 2.85 }; // luminaire centre (local)
export const LAMP_POLE_TOP_Y = 6.2;
export const LAMP_ARM_POINTS = [ // [y, z] centreline, pole top -> head
  [6.2, 0], [6.38, 0.38], [6.55, 0.9], [6.65, 1.5],
  [6.66, 2.05], [6.61, 2.5], [6.55, 2.85],
];
export function lamppostGeometry() {
  const parts = [
    // stepped, fluted base
    xf(cyl(0.4,0.46,0.28,9),0,0.14,0),
    xf(cyl(0.3,0.38,0.34,9),0,0.45,0),
    xf(cyl(0.2,0.28,0.62,9),0,0.93,0),
    xf(new THREE.TorusGeometry(0.23,0.045,4,9),0,1.26,0,Math.PI/2),
    xf(cyl(0.13,0.19,0.3,9),0,1.42,0),
    // tapered pole to LAMP_POLE_TOP_Y, collar rings
    xf(cyl(0.068,0.125,LAMP_POLE_TOP_Y-1.5,8),0,(LAMP_POLE_TOP_Y+1.5)/2,0),
    xf(new THREE.TorusGeometry(0.115,0.03,4,9),0,3.1,0,Math.PI/2),
    xf(new THREE.TorusGeometry(0.09,0.028,4,9),0,5.8,0,Math.PI/2),
    xf(sph(0.09,8,6),0,LAMP_POLE_TOP_Y+0.02,0), // finial ball at arm root
  ];
  for (let i=0;i<8;i++) { // base fluting ribs
    const a=i/8*Math.PI*2;
    parts.push(xf(box(0.05,0.58,0.05),Math.sin(a)*0.24,0.93,Math.cos(a)*0.24,0,a,0));
  }
  // curved arm: tapered segments along the explicit centreline + joint balls
  for (let i=0;i<LAMP_ARM_POINTS.length-1;i++) {
    const [y1,z1]=LAMP_ARM_POINTS[i], [y2,z2]=LAMP_ARM_POINTS[i+1];
    const r1=0.062-i*0.004, r2=0.062-(i+1)*0.004;
    parts.push(seg([0,y1,z1],[0,y2,z2],r1,r2,6));
    // joint balls removed for tri count; segments overlap at joints
  }
  // teardrop luminaire housing aligned with the arm end, neck + top fin
  parts.push(
    xf(sph(0.2,10,7),0,LAMP_HEAD.y,LAMP_HEAD.z,0,0,0,0.88,0.68,1.95),
    xf(cyl(0.05,0.085,0.34,8),0,LAMP_HEAD.y+0.03,LAMP_HEAD.z-0.42,Math.PI/2.15),
    xf(box(0.035,0.13,0.5),0,LAMP_HEAD.y+0.16,LAMP_HEAD.z-0.05), // cooling fin
    xf(new THREE.TorusGeometry(0.15,0.025,4,9),0,LAMP_HEAD.y-0.07,LAMP_HEAD.z,Math.PI/2,0,0,1,1.9,1),
  );
  return mergeParts(parts);
}
// Emissive lens, centred under the housing at exactly LAMP_HEAD.z
// (x=0, z=LAMP_HEAD.z, just below the housing centre). Light pools and
// pooled point lights in main.js should sit at LAMP_HEAD.
export function lampLensGeometry() {
  return xf(sph(0.145,10,7),0,LAMP_HEAD.y-0.09,LAMP_HEAD.z,0,0,0,0.92,0.55,2.1);
}

// ---------- traffic light ----------
// Pole + mast arm over the road (+Z), 3-lamp head hanging below the arm end,
// lamps facing +X (sideways to the arm, toward approaching traffic).
// Head box: centre (0,4.85,4.35), size 0.34(x) x 1.15(y) x 0.42(z), so its
// lamp face is x=0.17 and lamp centres at x=0.2 sit just proud of it.
export function trafficLightGeometry() {
  const parts = [
    xf(cyl(0.3,0.38,0.45,8),0,0.22,0),
    xf(cyl(0.19,0.27,0.5,8),0,0.68,0),
    xf(new THREE.TorusGeometry(0.17,0.035,4,9),0,0.95,0,Math.PI/2),
    xf(cyl(0.075,0.125,5.5,8),0,3.65,0),                    // pole to y6.4
    xf(cyl(0.055,0.055,4.7,8),0,6.25,2.25,Math.PI/2),        // mast arm +Z
    seg([0,5.35,0],[0,6.22,2.1],0.032,0.032,6),              // diagonal brace
    xf(sph(0.085,8,6),0,6.42,0),                            // pole cap
    xf(cyl(0.035,0.035,0.85,6),0,5.85,4.35),                 // hanger
    xf(box(0.5,0.08,0.52),0,5.46,4.35),                      // head cap
    xf(box(0.34,1.15,0.42),0,4.85,4.35),                     // head
    xf(box(0.06,1.24,0.5),-0.18,4.85,4.35),                  // backplate
  ];
  // Tunnel visors over each lamp: top hood + two side cheeks, open at +X.
  for (const [,ly] of TRAFFIC_LAMP_OFFSETS) {
    parts.push(
      xf(box(0.36,0.035,0.38),0.3,ly+0.185,4.35,0,0,-0.16),
      xf(box(0.32,0.3,0.03),0.29,ly+0.03,4.35-0.185),
      xf(box(0.32,0.3,0.03),0.29,ly+0.03,4.35+0.185),
    );
  }
  return mergeParts(parts);
}
export const TRAFFIC_LAMP_OFFSETS = [ // local, top to bottom: red yellow green
  [0.2,5.22,4.35],[0.2,4.85,4.35],[0.2,4.48,4.35]];

// ---------- trees (instance trunk+canopy at the same transform) ----------
// Total height ~6.5 m at scale 1; canopy bottom overlaps the branch tops.
export function treeTrunkGeometry() {
  return mergeParts([
    xf(cyl(0.26,0.4,0.4,8),0,0.2,0),                          // root flare
    xf(cyl(0.15,0.24,2.7,8),0,1.55,0),                        // tapered trunk
    seg([0,2.45,0],[-0.95,3.65,0.35],0.09,0.045,7),
    seg([0,2.6,0],[0.9,3.8,-0.3],0.09,0.045,7),
    seg([0,2.75,0],[0.15,4.05,0.65],0.08,0.04,7),
    seg([0,2.8,0],[-0.1,4.3,-0.15],0.085,0.04,7),            // leader
  ]);
}
export function treeCanopyGeometry() {
  return mergeParts([
    xf(blob(1.7),0,4.6,0,0.4,0.2,0,1,0.9,1),
    xf(blob(1.15),-1.1,4.0,0.3,0,0.7,0.3),
    xf(blob(1.2),1.05,4.15,-0.25,0.3,0,0.9),
    xf(blob(1.25),0.25,5.35,0.45,0,1.1,0.2),
    xf(blob(0.95),-0.35,3.8,-0.75,0.8,0.4,0),
  ]);
}

// ---------- street furniture (single material each) ----------
export function hydrantGeometry() { // ~0.78 m, front cap faces +Z
  return mergeParts([
    xf(cyl(0.24,0.27,0.1,9),0,0.05,0),
    xf(cyl(0.155,0.19,0.48,9),0,0.34,0),
    xf(new THREE.TorusGeometry(0.17,0.03,4,9),0,0.56,0,Math.PI/2),
    xf(sph(0.165,10,7),0,0.6,0,0,0,0,1,0.78,1),              // dome cap
    xf(cyl(0.055,0.055,0.11,6),0,0.74,0),                     // top nut
    xf(cyl(0.09,0.09,0.14,8),0.2,0.42,0,0,0,Math.PI/2),      // side caps
    xf(cyl(0.09,0.09,0.14,8),-0.2,0.42,0,0,0,Math.PI/2),
    xf(cyl(0.06,0.06,0.06,6),0.29,0.42,0,0,0,Math.PI/2),
    xf(cyl(0.06,0.06,0.06,6),-0.29,0.42,0,0,0,Math.PI/2),
    xf(cyl(0.115,0.115,0.15,9),0,0.42,0.2,Math.PI/2),        // front cap
    xf(cyl(0.07,0.07,0.06,6),0,0.42,0.29,Math.PI/2),
  ]);
}
export function benchGeometry() { // 1.9 m wide, seat front faces +Z
  const parts = [];
  for (const z of [-0.08,0.09,0.26]) parts.push(xf(box(1.9,0.05,0.14),0,0.46,z));
  for (let i=0;i<3;i++) // back slats, tilted
    parts.push(xf(box(1.9,0.13,0.045),0,0.68+i*0.19,-0.2-i*0.035,-0.18));
  for (const sx of [-0.85,0.85]) { // iron side frames + armrests
    parts.push(
      xf(box(0.07,0.46,0.07),sx,0.23,0.28),
      xf(box(0.07,1.06,0.07),sx,0.53,-0.27,-0.12),
      xf(box(0.07,0.05,0.66),sx,0.67,0.0),
      xf(box(0.06,0.22,0.06),sx,0.56,0.28),
      xf(box(0.07,0.05,0.62),sx,0.06,0.0),
    );
  }
  return mergeParts(parts);
}
export function trashCanGeometry() { // ribbed, ~0.92 m
  const parts = [
    xf(cyl(0.3,0.26,0.08,12),0,0.04,0),
    xf(cyl(0.33,0.28,0.8,12),0,0.48,0),
    xf(new THREE.TorusGeometry(0.335,0.04,5,14),0,0.9,0,Math.PI/2),
    xf(new THREE.CircleGeometry(0.29,12),0,0.86,0,-Math.PI/2), // dark opening
  ];
  for (let i=0;i<14;i++) {
    const a=i/14*Math.PI*2;
    parts.push(xf(box(0.035,0.72,0.035),Math.sin(a)*0.325,0.48,Math.cos(a)*0.325,0,a,0));
  }
  return mergeParts(parts);
}
export function planterGeometry() { // box + rim + soil; shrub is separate
  const parts = [
    xf(box(1.8,0.55,0.7),0,0.32,0),
    xf(box(1.92,0.1,0.82),0,0.62,0),
    xf(box(1.66,0.07,0.56),0,0.65,0),
  ];
  for (const sx of [-0.78,0.78]) for (const sz of [-0.26,0.26])
    parts.push(xf(box(0.12,0.12,0.12),sx,0.06,sz));
  return mergeParts(parts);
}
export function shrubGeometry() { // sits in planterGeometry at same transform
  return mergeParts([
    xf(blob(0.46),-0.55,0.92,0,0.3,0.5,0,1,0.82,0.9),
    xf(blob(0.54),0,1.0,0.05,0,0.9,0.4,1,0.85,0.95),
    xf(blob(0.46),0.55,0.92,-0.03,0.6,0.1,0.2,1,0.82,0.9),
  ]);
}
// Subway stair entrance: railed opening 3.4 x 1.8 m, entrance at +X end,
// stairs descending toward -X, sign pole with globe at the entrance corner.
export function subwayEntranceGeometry() {
  const parts = [
    xf(box(3.25,0.05,1.62),0,0.025,0),                        // dark stairwell
  ];
  for (let i=0;i<5;i++) // tread strips stepping down toward -X
    parts.push(xf(box(0.3,0.045,1.5),1.25-i*0.55,0.06-i*0.008,0));
  const post=(x,z)=>xf(cyl(0.035,0.035,1.05,8),x,0.525,z);
  for (const sz of [-0.85,0.85]) {
    for (const x of [-1.65,-0.55,0.55,1.65]) parts.push(post(x,sz));
    parts.push(seg([-1.65,1.05,sz],[1.65,1.05,sz],0.04,0.04,8));  // top rail
    parts.push(seg([-1.65,0.58,sz],[1.65,0.58,sz],0.028,0.028,8)); // mid rail
  }
  parts.push(post(-1.65,0));
  parts.push(seg([-1.65,1.05,-0.85],[-1.65,1.05,0.85],0.04,0.04,8));
  parts.push(seg([-1.65,0.58,-0.85],[-1.65,0.58,0.85],0.028,0.028,8));
  // sign pole + board + globe at the entrance corner
  parts.push(
    xf(cyl(0.045,0.06,2.7,8),1.58,1.35,-0.62),
    xf(box(0.07,0.5,0.72),1.58,2.32,-0.55),
    xf(sph(0.16,12,10),1.58,2.82,-0.62),
    xf(cyl(0.14,0.18,0.18,8),1.58,0.09,-0.62),
  );
  return mergeParts(parts);
}

// ---- cars: pooled instanced parts, 5 variants via per-instance scale ----
// 17 instanced part meshes for the whole fleet. Body/cabin/cargo are
// beveled extrusions of a side profile (sloped hood, windshield, rear
// glass); detail parts are merged pair/unit geometries scaled per variant.
// car = {x,z,yaw,variant,wheelSpin,steer?}; forward = +Z rotated by yaw.
// steer (radians, optional) yaws the front wheels. Body colour: set it on
// parts.body as before — update() copies it to roof/mirrors each frame.
export const CAR_VARIANTS = [
  { name:'sedan', len:4.5, wid:1.82, bodyH:0.62, cabinLen:2.2, cabinH:0.55, cabinZ:-0.15, cargo:0 },
  { name:'taxi',  len:4.5, wid:1.82, bodyH:0.62, cabinLen:2.2, cabinH:0.55, cabinZ:-0.15, cargo:0, sign:1 },
  { name:'suv',   len:4.7, wid:1.95, bodyH:0.85, cabinLen:2.9, cabinH:0.62, cabinZ:-0.35, cargo:0 },
  { name:'van',   len:5.2, wid:2.0,  bodyH:0.8,  cabinLen:1.3, cabinH:0.85, cabinZ:1.55, cargo:1 },
  { name:'truck', len:6.4, wid:2.15, bodyH:0.85, cabinLen:1.5, cabinH:0.95, cabinZ:2.15, cargo:2 },
];

// Extrude a rounded side profile (points [z,y] in unit space, +z = front)
// across unit width. Bevel rounds the side edges; profile is shrunk by the
// bevel size so the result stays within the unit box.
function profileGeometry(points, radii, bevel=0.05, bevelT=0.07) {
  const pts = points.map(([z,y]) => [z*(1-bevel*2), y*(1-bevel*2)]);
  const shape = new THREE.Shape();
  const n = pts.length;
  for (let i=0;i<n;i++) {
    const [zx,zy] = pts[i];
    const [px,py] = pts[(i+n-1)%n], [nx,ny] = pts[(i+1)%n];
    const r = radii[i] || 0.06;
    const d1 = Math.hypot(zx-px,zy-py), d2 = Math.hypot(nx-zx,ny-zy);
    const a = [zx+(px-zx)/d1*r, zy+(py-zy)/d1*r];
    const b = [zx+(nx-zx)/d2*r, zy+(ny-zy)/d2*r];
    if (i===0) shape.moveTo(a[0],a[1]); else shape.lineTo(a[0],a[1]);
    shape.quadraticCurveTo(zx,zy,b[0],b[1]);
  }
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 1-2*bevelT, bevelEnabled: true, bevelThickness: bevelT, curveSegments: 5,
    bevelSize: bevel, bevelSegments: 2, steps: 1,
  });
  geo.rotateY(-Math.PI/2); // shape x -> +z (front), extrusion -> x (width)
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  geo.translate(-(bb.min.x+bb.max.x)/2, 0, 0);
  return geo;
}
function carBodyGeometry() { // sloped nose/hood, deck, rounded corners
  return profileGeometry(
    [[0.5,-0.32],[0.5,0.14],[0.3,0.44],[0.05,0.5],[-0.32,0.5],[-0.5,0.3],[-0.5,-0.32],[-0.34,-0.5],[0.34,-0.5]],
    [0.1,0.12,0.14,0.1,0.08,0.12,0.1,0.1,0.1]);
}
function carCabinGeometry() { // sloped windshield + rear glass
  return profileGeometry(
    [[0.5,-0.5],[0.16,0.5],[-0.3,0.5],[-0.5,-0.28],[-0.5,-0.5]],
    [0.08,0.12,0.12,0.1,0.06], 0.04, 0.06);
}
function cargoGeometry() { // rounded box + side ribs + rear door relief
  const parts = [profileGeometry(
    [[0.5,-0.5],[0.5,0.5],[-0.5,0.5],[-0.5,-0.5]],
    [0.07,0.07,0.07,0.07], 0.035, 0.05)];
  for (const sx of [-0.505,0.505])
    for (const z of [-0.36,-0.12,0.12,0.36])
      parts.push(xf(box(0.02,0.92,0.018),sx,0,z));
  parts.push( // rear door seam + crossbar + hinges (relief, same material)
    xf(box(0.025,0.94,0.02),0,0,-0.505),
    xf(box(0.94,0.025,0.02),0,0.1,-0.505),
    xf(box(0.08,0.12,0.03),-0.44,0.3,-0.505),
    xf(box(0.08,0.12,0.03),0.44,0.3,-0.505),
    xf(box(0.08,0.12,0.03),-0.44,-0.3,-0.505),
    xf(box(0.08,0.12,0.03),0.44,-0.3,-0.505),
  );
  return mergeParts(parts);
}
// Roof panel + A/B/C pillars in cabin unit space (same transform as cabin).
function roofGeometry() {
  const parts = [xf(box(0.88,0.09,0.54),0,0.52,-0.07)];
  for (const sx of [-0.485,0.485]) {
    parts.push(segBox([sx,-0.48,0.47],[sx,0.5,0.16],0.045,0.07));  // A
    parts.push(xf(box(0.045,1.0,0.055),sx,0,-0.04));               // B
    parts.push(segBox([sx,0.5,-0.3],[sx,-0.42,-0.49],0.045,0.09)); // C
  }
  return mergeParts(parts);
}
function tireGeometry() { // lathe profile with rounded shoulders, axis = X
  const pts = [[0.2,-0.12],[0.3,-0.12],[0.34,-0.07],[0.348,0],[0.34,0.07],[0.3,0.12],[0.2,0.12]]
    .map(([r,y]) => new THREE.Vector2(r,y));
  const geo = new THREE.LatheGeometry(pts, 20);
  geo.rotateZ(Math.PI/2);
  return geo;
}
function rimGeometry() { // ring + 5 spokes + hub, axis = X
  const parts = [
    xf(new THREE.TorusGeometry(0.19,0.038,6,16),0,0,0,0,Math.PI/2,0),
    xf(cyl(0.07,0.07,0.26,8),0,0,0,0,0,Math.PI/2),
  ];
  for (let i=0;i<5;i++)
    parts.push(xf(box(0.16,0.36,0.085),0,0,0,i/5*Math.PI*2,0,0));
  return mergeParts(parts);
}
function mirrorGeometry() { // pair, unit x = body half-width; scale x by wid
  const parts = [];
  for (const s of [-1,1]) {
    parts.push(
      xf(box(0.09,0.04,0.05),s*0.52,0,0),
      xf(box(0.055,0.17,0.26),s*0.575,0.02,0),
    );
  }
  return mergeParts(parts);
}
function lampPairGeometry(w,h) { // head/tail lens pair, unit x; scale x by wid
  return mergeParts([-1,1].map(s => xf(box(w,h,0.07),s*0.31,0,0)));
}
function grilleGeometry() { // panel + chrome bars + headlight housings
  const parts = [xf(box(0.34,0.24,0.06),0,0,0)];
  for (const y of [-0.07,0,0.07]) parts.push(xf(box(0.3,0.028,0.03),0,y,0.04));
  for (const s of [-1,1]) parts.push(xf(box(0.27,0.21,0.05),s*0.31,0,-0.015));
  return mergeParts(parts);
}
function bumperGeometry() { // front+rear pair, unit z; scale (wid,1,len)
  const parts = [];
  for (const s of [-1,1]) {
    parts.push(xf(box(1.0,0.22,0.035),0,0,s*0.505));
    parts.push(xf(box(0.88,0.05,0.012),0,0.04,s*0.53)); // chrome strip
  }
  return mergeParts(parts);
}
function plateGeometry() { // front+rear license plates, unit x/z
  return mergeParts([-1,1].map(s => xf(box(0.25,0.15,0.012),0,0,s*0.545)));
}
function trimGeometry() { // door seams/handles/skirt/mudflaps, both sides
  const parts = [];
  for (const s of [-1,1]) {
    for (const z of [-0.2,0.06,0.3]) // door shut lines
      parts.push(xf(box(0.014,0.52,0.005),s*0.505,0,z));
    for (const z of [-0.08,0.18])    // handles
      parts.push(xf(box(0.016,0.04,0.045),s*0.51,0.19,z));
    parts.push(xf(box(0.014,0.13,0.86),s*0.505,-0.33,0));      // side skirt
    parts.push(xf(box(0.16,0.3,0.02),s*0.42,-0.38,-0.37));     // mudflap
  }
  return mergeParts(parts);
}
function checkerGeometry() { // taxi checker band, both sides, unit x/z
  const parts = [];
  for (const s of [-1,1])
    for (let i=0;i<11;i++)
      parts.push(xf(box(0.02,0.1,0.068),s*0.5,(i%2?0.055:-0.055),-0.42+i*0.084));
  return mergeParts(parts);
}
function sideGlassGeometry() { // van side window band, unit x/z
  return mergeParts([-1,1].map(s => xf(box(0.016,0.44,0.68),s*0.505,0,0)));
}

export function makeCarFleet(scene, count) {
  const std=(c,r=0.5,m=0.3)=>new THREE.MeshStandardMaterial({color:c,roughness:r,metalness:m});
  const glassMat = std(0x141c26,0.15,0.5);
  const darkMat = std(0x1d2126,0.65,0.25);
  const parts = {
    body:  new THREE.InstancedMesh(carBodyGeometry(), std(0xffffff,0.32,0.55), count),
    cabin: new THREE.InstancedMesh(carCabinGeometry(), glassMat, count),
    roof:  new THREE.InstancedMesh(roofGeometry(), std(0xffffff,0.32,0.55), count),
    cargo: new THREE.InstancedMesh(cargoGeometry(), std(0xe8e8e8,0.6,0.1), count),
    wheel: new THREE.InstancedMesh(tireGeometry(), std(0x15171a,0.9,0), count*4),
    hub:   new THREE.InstancedMesh(rimGeometry(), std(0xb9c0c6,0.35,0.8), count*4),
    arch:  new THREE.InstancedMesh(new THREE.CircleGeometry(0.44,20),
             new THREE.MeshStandardMaterial({color:0x0c0e10,roughness:0.95,side:THREE.DoubleSide}), count*4),
    mirror:new THREE.InstancedMesh(mirrorGeometry(), std(0xffffff,0.35,0.5), count),
    head:  new THREE.InstancedMesh(lampPairGeometry(0.24,0.16),
             new THREE.MeshStandardMaterial({color:0xffffff,emissive:0xfff3cf,emissiveIntensity:1.6}), count),
    tail:  new THREE.InstancedMesh(lampPairGeometry(0.26,0.14),
             new THREE.MeshStandardMaterial({color:0x7a0f16,emissive:0xc01622,emissiveIntensity:1.1}), count),
    grille:new THREE.InstancedMesh(grilleGeometry(), darkMat, count),
    bumper:new THREE.InstancedMesh(bumperGeometry(), std(0x2a2e33,0.45,0.6), count),
    plate: new THREE.InstancedMesh(plateGeometry(), std(0xf2f2ee,0.5,0.05), count),
    trim:  new THREE.InstancedMesh(trimGeometry(), darkMat, count),
    sideGlass: new THREE.InstancedMesh(sideGlassGeometry(), glassMat, count),
    sign:  new THREE.InstancedMesh(box(0.85,0.3,0.34),
             new THREE.MeshStandardMaterial({color:0xfff8e0,emissive:0xffe9a8,emissiveIntensity:0.9}), count),
    stripe:new THREE.InstancedMesh(checkerGeometry(), std(0x1c1c1c,0.6,0.1), count),
  };
  for (const m of Object.values(parts)) {
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false; scene.add(m);
  }
  parts.body.castShadow = true;
  parts.cargo.castShadow = true;
  // Allocate instance colours for roof/mirror (copied from body in update).
  const _white = new THREE.Color(0xffffff);
  for (let i=0;i<count;i++) { parts.roof.setColorAt(i,_white); parts.mirror.setColorAt(i,_white); }
  const _m=new THREE.Matrix4(),_q=new THREE.Quaternion(),_e=new THREE.Euler(),
        _v=new THREE.Vector3(),_s=new THREE.Vector3();
  function set(mesh,i,x,y,z,yaw,sx=1,sy=1,sz=1,roll=0) {
    _e.set(roll,yaw,0,'YXZ'); _q.setFromEuler(_e); _v.set(x,y,z); _s.set(sx,sy,sz);
    _m.compose(_v,_q,_s); mesh.setMatrixAt(i,_m);
  }
  const hide=(mesh,i)=>set(mesh,i,0,-50,0,0,0.001,0.001,0.001);
  function update(cars) {
    // Roof/mirrors wear the body colour (main.js sets it on parts.body).
    if (parts.body.instanceColor) {
      parts.roof.instanceColor.array.set(parts.body.instanceColor.array);
      parts.mirror.instanceColor.array.set(parts.body.instanceColor.array);
      parts.roof.instanceColor.needsUpdate = true;
      parts.mirror.instanceColor.needsUpdate = true;
    }
    cars.forEach((car,i)=>{
      const v = CAR_VARIANTS[car.variant];
      const fx=Math.sin(car.yaw), fz=Math.cos(car.yaw), rx=fz, rz=-fx;
      const at=(fwd,side)=>[car.x+fx*fwd+rx*side, car.z+fz*fwd+rz*side];
      let [x,z]=at(0,0);
      set(parts.body,i,x,0.32+v.bodyH/2,z,car.yaw,v.wid,v.bodyH,v.len);
      [x,z]=at(v.cabinZ,0);
      const cabinY=0.32+v.bodyH+v.cabinH/2-0.04;
      set(parts.cabin,i,x,cabinY,z,car.yaw,v.wid*0.88,v.cabinH,v.cabinLen);
      set(parts.roof,i,x,cabinY,z,car.yaw,v.wid*0.88,v.cabinH,v.cabinLen);
      [x,z]=at(v.cabinZ+v.cabinLen/2-0.35,0);
      set(parts.mirror,i,x,0.32+v.bodyH+0.16,z,car.yaw,v.wid,1,1);
      if (v.cargo) {
        const cargoLen=v.cargo===2?3.8:3.5, cargoH=v.cargo===2?2.1:1.95;
        [x,z]=at(-v.len/2+cargoLen/2+0.05,0);
        set(parts.cargo,i,x,0.42+cargoH/2,z,car.yaw,v.wid*0.98,cargoH,cargoLen);
        if (v.cargo===1) set(parts.sideGlass,i,x,1.78,z,car.yaw,v.wid*0.98,1,cargoLen);
        else hide(parts.sideGlass,i);
      } else { hide(parts.cargo,i); hide(parts.sideGlass,i); }
      const lampY=0.35+v.bodyH*0.45;
      [x,z]=at(v.len/2+0.015,0);
      set(parts.head,i,x,lampY,z,car.yaw,v.wid,1,1);
      set(parts.grille,i,x,lampY,z,car.yaw,v.wid,1,1);
      [x,z]=at(-v.len/2-0.015,0);
      set(parts.tail,i,x,0.4+v.bodyH*0.45,z,car.yaw,v.wid,1,1);
      set(parts.bumper,i,car.x,0.34,car.z,car.yaw,v.wid,1,v.len);
      set(parts.plate,i,car.x,0.37,car.z,car.yaw,v.wid,1,v.len);
      set(parts.trim,i,car.x,0.68,car.z,car.yaw,v.wid,1,v.len);
      if (v.sign) { [x,z]=at(v.cabinZ,0);
        set(parts.sign,i,x,0.32+v.bodyH+v.cabinH+0.16,z,car.yaw);
        set(parts.stripe,i,car.x,0.62,car.z,car.yaw,v.wid+0.04,1,v.len*0.92);
      } else { hide(parts.sign,i); hide(parts.stripe,i); }
      const steer = car.steer || 0;
      let wi=i*4;
      for (const fwd of [v.len/2-0.85,-v.len/2+0.85]) {
        const front = fwd > 0;
        for (const side of [-v.wid/2+0.05,v.wid/2-0.05]) {
          const [wx,wz]=at(fwd,side);
          const wyaw=car.yaw+(front?steer:0);
          set(parts.wheel,wi,wx,0.34,wz,wyaw,1,1,1,car.wheelSpin);
          set(parts.hub,wi,wx,0.34,wz,wyaw,1,1,1,car.wheelSpin);
          const [ax,az]=at(fwd,side>0?v.wid/2+0.008:-v.wid/2-0.008);
          set(parts.arch,wi,ax,0.36,az,car.yaw+(side>0?Math.PI/2:-Math.PI/2));
          wi++;
        }
      }
    });
    for (const m of Object.values(parts)) m.instanceMatrix.needsUpdate=true;
  }
  return { parts, update };
}
