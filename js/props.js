// Detailed procedural props: bishop's-crook lampposts, traffic lights, cars.
// All merged/instanced: a handful of draw calls for the whole city.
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

// Bishop's crook: fluted base, tapered pole, curved arm sweeping over the
// street (+Z), teardrop luminaire. Lens is a separate emissive instanced mesh.
export function lamppostGeometry() {
  const parts = [
    xf(cyl(0.34,0.42,0.5,12),0,0.25,0),
    xf(cyl(0.2,0.3,0.9,12),0,0.9,0),
    xf(new THREE.TorusGeometry(0.24,0.05,8,16),0,1.35,0,Math.PI/2),
    xf(cyl(0.075,0.13,5.2,10),0,3.9,0),
    xf(new THREE.TorusGeometry(0.14,0.035,8,14),0,5.6,0,Math.PI/2),
    // curved arm: torus arc in the YZ plane
    xf(new THREE.TorusGeometry(1.55,0.055,8,18,Math.PI*0.62),0,6.45,1.55,0,Math.PI/2,Math.PI*0.95),
    xf(cyl(0.16,0.09,0.55,10),0,6.78,2.95,Math.PI/2.4),       // luminaire housing
    xf(new THREE.SphereGeometry(0.17,12,8),0,6.9,2.78,0,0,0,1,0.75,1.7),
  ];
  return mergeGeometries(parts);
}
export function lampLensGeometry() {
  return xf(new THREE.SphereGeometry(0.13,12,8),0,6.72,3.02,0,0,0,1,0.6,1.9);
}
// Traffic light: pole + mast arm over road (+Z), hanging 3-lamp head facing -Z
// (toward approaching traffic). Lamps are separate instanced spheres.
export function trafficLightGeometry() {
  const parts = [
    xf(cyl(0.3,0.38,0.45,10),0,0.22,0),
    xf(cyl(0.08,0.13,6.2,10),0,3.3,0),
    xf(cyl(0.06,0.06,4.6,8),0,6.25,2.3,Math.PI/2),
    xf(cyl(0.035,0.035,1.1,6),0,5.75,4.35),
    xf(box(0.42,1.15,0.34),0,4.85,4.35),
    xf(box(0.5,0.08,0.5),0,5.46,4.35),
  ];
  return mergeGeometries(parts);
}
export const TRAFFIC_LAMP_OFFSETS = [ // local, top to bottom: red yellow green
  [0,5.22,4.14],[0,4.85,4.14],[0,4.48,4.14]];

// ---- cars: pooled instanced parts, 5 variants via per-instance scale ----
export const CAR_VARIANTS = [
  { name:'sedan', len:4.5, wid:1.82, bodyH:0.62, cabinLen:2.2, cabinH:0.55, cabinZ:-0.15, cargo:0 },
  { name:'taxi',  len:4.5, wid:1.82, bodyH:0.62, cabinLen:2.2, cabinH:0.55, cabinZ:-0.15, cargo:0, sign:1 },
  { name:'suv',   len:4.7, wid:1.95, bodyH:0.85, cabinLen:2.9, cabinH:0.62, cabinZ:-0.35, cargo:0 },
  { name:'van',   len:5.2, wid:2.0,  bodyH:0.8,  cabinLen:1.3, cabinH:0.85, cabinZ:1.55, cargo:1 },
  { name:'truck', len:6.4, wid:2.15, bodyH:0.85, cabinLen:1.5, cabinH:0.95, cabinZ:2.15, cargo:2 },
];
export function makeCarFleet(scene, count) {
  const std=(c,r=0.5,m=0.3)=>new THREE.MeshStandardMaterial({color:c,roughness:r,metalness:m});
  const parts = {
    body:  new THREE.InstancedMesh(box(1,1,1), std(0xffffff,0.32,0.55), count),
    cabin: new THREE.InstancedMesh(box(1,1,1), std(0x141c26,0.15,0.5), count),
    cargo: new THREE.InstancedMesh(box(1,1,1), std(0xe8e8e8,0.6,0.1), count),
    wheel: new THREE.InstancedMesh(xf(cyl(0.34,0.34,0.24,14),0,0,0,0,0,Math.PI/2), std(0x15171a,0.9,0), count*4),
    hub:   new THREE.InstancedMesh(xf(cyl(0.16,0.16,0.26,10),0,0,0,0,0,Math.PI/2), std(0xb9c0c6,0.35,0.8), count*4),
    head:  new THREE.InstancedMesh(box(1,1,1), new THREE.MeshStandardMaterial({color:0xffffff,emissive:0xfff3cf,emissiveIntensity:1.6}), count),
    tail:  new THREE.InstancedMesh(box(1,1,1), new THREE.MeshStandardMaterial({color:0x7a0f16,emissive:0xc01622,emissiveIntensity:1.1}), count),
    bumper:new THREE.InstancedMesh(box(1,1,1), std(0x2a2e33,0.7,0.3), count),
    sign:  new THREE.InstancedMesh(box(0.85,0.3,0.34), new THREE.MeshStandardMaterial({color:0xfff8e0,emissive:0xffe9a8,emissiveIntensity:0.9}), count),
    stripe:new THREE.InstancedMesh(box(1,1,1), std(0x1c1c1c,0.6,0.1), count),
  };
  for (const m of Object.values(parts)) {
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false; scene.add(m);
  }
  parts.body.castShadow = true;
  const _m=new THREE.Matrix4(),_q=new THREE.Quaternion(),_e=new THREE.Euler(),
        _v=new THREE.Vector3(),_s=new THREE.Vector3();
  function set(mesh,i,x,y,z,yaw,sx=1,sy=1,sz=1,roll=0) {
    _e.set(roll,yaw,0,'YXZ'); _q.setFromEuler(_e); _v.set(x,y,z); _s.set(sx,sy,sz);
    _m.compose(_v,_q,_s); mesh.setMatrixAt(i,_m);
  }
  // car: {x,z,yaw,variant,wheelSpin}; forward = +Z rotated by yaw
  function update(cars) {
    cars.forEach((car,i)=>{
      const v = CAR_VARIANTS[car.variant];
      const fx=Math.sin(car.yaw), fz=Math.cos(car.yaw), rx=fz, rz=-fx;
      const at=(fwd,side)=>[car.x+fx*fwd+rx*side, car.z+fz*fwd+rz*side];
      let [x,z]=at(0,0);
      set(parts.body,i,x,0.32+v.bodyH/2,z,car.yaw,v.wid,v.bodyH,v.len);
      [x,z]=at(v.cabinZ,0);
      set(parts.cabin,i,x,0.32+v.bodyH+v.cabinH/2-0.04,z,car.yaw,v.wid*0.88,v.cabinH,v.cabinLen);
      if (v.cargo) { [x,z]=at(-v.len/2+(v.cargo===2?1.9:1.75),0);
        set(parts.cargo,i,x,1.45,z,car.yaw,v.wid*0.98,v.cargo===2?2.1:1.95,v.cargo===2?3.8:3.5);
      } else set(parts.cargo,i,0,-50,0,0,0.001,0.001,0.001);
      [x,z]=at(v.len/2+0.02,0); set(parts.head,i,x,0.62,z,car.yaw,v.wid*0.82,0.17,0.08);
      [x,z]=at(-v.len/2-0.02,0); set(parts.tail,i,x,0.68,z,car.yaw,v.wid*0.85,0.15,0.08);
      [x,z]=at(v.len/2+0.12,0); set(parts.bumper,i,x,0.34,z,car.yaw,v.wid*1.0,0.3,0.22);
      if (v.sign) { [x,z]=at(v.cabinZ,0);
        set(parts.sign,i,x,0.32+v.bodyH+v.cabinH+0.14,z,car.yaw);
        set(parts.stripe,i,car.x,0.62,car.z,car.yaw,v.wid+0.03,0.2,v.len*0.92);
      } else { set(parts.sign,i,0,-50,0,0,0.001,0.001,0.001);
               set(parts.stripe,i,0,-50,0,0,0.001,0.001,0.001); }
      let wi=i*4;
      for (const fwd of [v.len/2-0.85,-v.len/2+0.85]) for (const side of [-v.wid/2+0.05,v.wid/2-0.05]) {
        const [wx,wz]=at(fwd,side);
        set(parts.wheel,wi,wx,0.34,wz,car.yaw,1,1,1,car.wheelSpin);
        set(parts.hub,wi,wx,0.34,wz,car.yaw,1,1,1,car.wheelSpin);
        wi++;
      }
    });
    for (const m of Object.values(parts)) m.instanceMatrix.needsUpdate=true;
  }
  return { parts, update };
}
