// 25 procedural interiors. Built on entry into a separate scene (city not
// rendered while inside). Deterministic per building via seed.
import { rngFor } from './citygen.js';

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
  const mats = new Map();
  const mat = (c, rough=0.9) => {
    const k = c+'/'+rough;
    if (!mats.has(k)) mats.set(k, new THREE.MeshStandardMaterial({color:c, roughness:rough}));
    return mats.get(k);
  };
  const box = (w,h,d,c,x,y,z,ry=0,collide=false,rough=0.9) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w,h,d), mat(c,rough));
    m.position.set(x,y,z); m.rotation.y = ry; m.castShadow = false; m.receiveShadow = true;
    g.add(m);
    if (collide) {
      const swap = Math.abs(Math.sin(ry))>0.5, hw=(swap?d:w)/2, hd=(swap?w:d)/2;
      colliders.push({minX:x-hw,maxX:x+hw,minZ:z-hd,maxZ:z+hd,h:y+h/2});
    }
    return m;
  };
  const cyl = (r,h,c,x,y,z,collide=false) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r,r,h,14), mat(c,0.7));
    m.position.set(x,y,z); g.add(m);
    if (collide) colliders.push({minX:x-r,maxX:x+r,minZ:z-r,maxZ:z+r,h:y+h/2});
    return m;
  };
  const {w,d,h} = type;
  // shell: floor, ceiling, walls (exit door gap in south wall centre)
  box(w,0.2,d,type.floor,0,-0.1,0);
  box(w,0.2,d,0xf5f2ea,0,h+0.1,0);
  box(w,h,0.25,type.wall,0,h/2,-d/2);
  box(0.25,h,d,type.wall,-w/2,h/2,0); box(0.25,h,d,type.wall,w/2,h/2,0);
  const seg=(w-1.6)/2;
  box(seg,h,0.25,type.wall,-(0.8+seg/2),h/2,d/2); box(seg,h,0.25,type.wall,0.8+seg/2,h/2,d/2);
  box(1.6,h-2.3,0.25,type.wall,0,2.3+(h-2.3)/2,d/2);
  box(1.5,2.25,0.08,0x3a2c20,0,1.12,d/2+0.22); // door slab behind exit
  // wainscot stripe + accent sign band on back wall, windows glow panels sides
  box(w,0.9,0.06,type.accent,0,0.45,-d/2+0.16);
  box(Math.min(w*0.6,8),0.8,0.08,type.accent,0,h-0.8,-d/2+0.17);
  const glow = new THREE.MeshStandardMaterial({color:0xcfe6f7, emissive:0xbfd9ee, emissiveIntensity:0.9});
  for (const sx of [-1,1]) for (let i=0;i<3;i++) {
    const win = new THREE.Mesh(new THREE.BoxGeometry(0.06,1.7,1.5), glow);
    win.position.set(sx*(w/2-0.16), 2.0, -d/4 + i*d/4); g.add(win);
  }
  // ceiling lights
  for (let i=0;i<Math.max(2,Math.round(w/6));i++) {
    box(1.6,0.08,0.5,0xfff6d8,-w/4+i*(w/2/Math.max(1,Math.round(w/6)-1||1)),h-0.06,0);
  }
  const wood=0x7a5a3a, dark=0x33383e, white=0xf2f2f2, steel=0x9aa2a8;
  const table=(x,z,c=wood)=>{box(1.3,0.08,0.9,c,x,0.74,z,0,true);box(0.1,0.72,0.1,dark,x-0.55,0.36,z-0.35);box(0.1,0.72,0.1,dark,x+0.55,0.36,z+0.35);};
  const chair=(x,z,ry=0,c=type.accent)=>{box(0.48,0.07,0.46,c,x,0.46,z,ry);box(0.48,0.55,0.07,c,x-Math.sin(ry)*0.22,0.78,z-Math.cos(ry)*0.22,ry);};
  const counter=(x,z,len,ry=0)=>{box(len,1.05,0.8,wood,x,0.52,z,ry,true);box(len+0.15,0.07,0.95,white,x,1.08,z,ry);};
  const shelf=(x,z,ry=0,len=2.6)=>{box(len,2.1,0.45,wood,x,1.05,z,ry,true);
    for(let s=0;s<3;s++)for(let i=0;i<7;i++){const off=-len/2+0.25+i*(len-0.5)/6;
      box(0.16,0.42,0.3,[0xb03a2e,0x2456a6,0x2e7d32,0xf2b705,0x7b1fa2,0xe8e8e8][Math.floor(rng()*6)],
        x+Math.cos(ry)*off,0.45+s*0.62,z-Math.sin(ry)*off,ry);}};
  const sofa=(x,z,ry=0,c=type.accent)=>{box(2.2,0.55,0.95,c,x,0.42,z,ry,true);box(2.2,0.75,0.25,c,x-Math.sin(ry)*0.38,0.85,z-Math.cos(ry)*0.38,ry);};
  const rows=(fn,nx,nz,dx,dz,x0,z0)=>{for(let i=0;i<nx;i++)for(let j=0;j<nz;j++)fn(x0+i*dx,z0+j*dz,i,j);};

  switch(type.kind){
    case 'diner': counter(0,-d/2+2.2,9); rows((x,z)=>{table(x,z,white);chair(x-0.9,z,Math.PI/2);chair(x+0.9,z,-Math.PI/2);},3,2,4.2,3.2,-4.2,-0.5);
      rows(x=>cyl(0.32,0.75,type.accent,x,0.38,-d/2+3.4),5,1,1.7,1,-3.4,0); break;
    case 'shop': case 'books': case 'records':
      rows((x,z)=>shelf(x,z,0,3.4),3,2,4.6,3.4,-4.6,-2.2); counter(w/2-2.4,d/2-2,3.4,Math.PI/2);
      if(type.kind==='records') rows((x,z)=>box(1.6,0.9,0.7,dark,x,0.45,z,0,true),3,1,3,1,-3,d/2-2);
      break;
    case 'lobby': case 'hotel': counter(0,-d/2+2.4,7); sofa(-w/2+2.6,0,Math.PI/2); sofa(w/2-2.6,0,-Math.PI/2);
      table(0,0.5); cyl(0.35,1.1,0xc9a227,-3,0.55,-d/2+2.4); cyl(0.35,1.1,0xc9a227,3,0.55,-d/2+2.4);
      box(2.4,0.05,7,0x6d1f2c,0,0.03,1.5); break;
    case 'living': sofa(0,-1); table(0,0.8); box(2.2,1.3,0.12,dark,0,1.5,2.6,0,false,0.3);
      shelf(-w/2+1.2,-1,Math.PI/2,3); chair(2.8,0.6,-0.6); box(1.8,1.1,0.5,0x8c4a32,w/2-1.4,-0+0.55,-d/2+1,0,true); break;
    case 'office': rows((x,z)=>{box(1.7,0.08,0.9,white,x,0.74,z,0,true);box(0.75,0.5,0.05,dark,x,1.1,z-0.25,0,false,0.3);chair(x,z+0.85,Math.PI,dark);},4,3,4,3.2,-6,-3);
      box(4.5,2.2,0.1,white,0,1.6,-d/2+0.35); break;
    case 'bank': counter(0,-d/2+3,12); rows(x=>box(0.12,2.2,0.9,steel,x,1.1,-d/2+3,0,true),5,1,2.6,1,-5.2,0);
      rows((x,z)=>table(x,z),3,1,5,1,-5,1.5); cyl(0.55,h,0xd8cfb8,-w/2+1.6,h/2,0,true); cyl(0.55,h,0xd8cfb8,w/2-1.6,h/2,0,true); break;
    case 'museum': rows((x,z,i,j)=>{box(1.1,1.05,1.1,white,x,0.52,z,0,true);
        if((i+j)%2) cyl(0.32,1.0,type.accent,x,1.55,z); else box(0.7,0.9,0.7,0xb8860b,x,1.5,z,0.4);},4,3,4.6,4,-6.9,-4);
      rows(x=>box(2.2,1.6,0.1,[0x2456a6,0xb03a2e,0x2e7d32][Math.floor(rng()*3)],x,2.6,-d/2+0.35),4,1,4.6,1,-6.9,0); break;
    case 'library': rows((x,z)=>shelf(x,z,0,4),3,2,5.4,4.4,-5.4,-3); rows((x,z)=>{table(x,z);chair(x,z+0.9,Math.PI);chair(x,z-0.9,0);},3,1,5,1,-5,2.8); break;
    case 'subway': box(w,1.0,3.2,0x22262b,0,-0.5+0.02,-d/2+1.6); // track pit edge
      box(w,0.06,0.5,0xf2b705,0,0.03,-d/2+3.4);
      rows(x=>{cyl(0.22,h,steel,x,h/2,-0.5,true);},6,1,3.8,1,-9.5,0);
      rows((x,z)=>box(3.2,0.12,0.7,wood,x,0.55,z,0,true),4,1,5.4,1,-8,2.6);
      box(7,1,0.1,dark,0,3.1,-d/2+0.4); rows(x=>box(1.4,1.9,0.1,[0xe91e63,0x2196f3,0xff9800][Math.floor(rng()*3)],x,1.8,d/2-0.35),5,1,4,1,-8,0); break;
    case 'bar': counter(-w/2+2.2,0,9,Math.PI/2); shelf(-w/2+0.7,0,Math.PI/2,6);
      rows((x,z)=>{cyl(0.55,0.08,wood,x,0.78,z,true);chair(x-0.95,z,Math.PI/2);chair(x+0.95,z,-Math.PI/2);},2,3,4,3,-0.5,-3); break;
    case 'bakery': case 'pizza': counter(0,-d/2+2.2,8);
      rows(x=>box(1.1,0.5,0.7,0xe8b04b,x,1.35,-d/2+2.2),5,1,1.5,1,-3,0);
      box(2.6,2.2,1.4,0x8c4a32,w/2-2,1.1,-d/2+1.6,0,true);
      rows((x,z)=>{table(x,z,white);chair(x-0.9,z,Math.PI/2);chair(x+0.9,z,-Math.PI/2);},3,2,3.8,3,-3.8,-0.2); break;
    case 'laundry': rows((x,z)=>{box(0.85,1.05,0.8,white,x,0.52,z,0,true);cyl(0.3,0.06,dark,x,0.55,z+0.42);},6,2,1.35,4.6,-3.4,-2.4);
      table(0,0.4); break;
    case 'gym': rows((x,z)=>{box(0.8,0.25,2.1,dark,x,0.35,z,0,true);box(0.8,0.9,0.15,dark,x,0.8,z-1);},4,2,3.6,4.4,-5.4,-2.6);
      rows((x,z)=>cyl(0.28,0.28,dark,x,0.16,z),8,1,0.75,1,-2.6,3.4); box(6,2.4,0.08,0xbcd6e8,0,1.7,-d/2+0.3); break;
    case 'class': rows((x,z)=>{table(x,z);chair(x,z+0.85,Math.PI);},4,3,3,2.6,-4.5,-1.4);
      box(6.5,1.7,0.1,0x2e5e4e,0,1.9,-d/2+0.35); table(0,-d/2+1.8); break;
    case 'clinic': counter(0,-d/2+2.2,6); rows((x,z)=>chair(x,z,0,0x00838f),5,2,1.4,2.2,-2.8,0.2);
      box(2.1,0.75,0.95,white,w/2-2.4,0.5,-1,Math.PI/2,true); shelf(-w/2+1,-1,Math.PI/2,3); break;
    case 'barber': rows((x,z)=>{chair(x,z,Math.PI/2,dark);box(0.12,1.7,1.1,0xbcd6e8,x-0.9,1.6,z);counter(x-0.75,z,1.2,Math.PI/2);},1,3,1,2.4,-w/2+2.2,-2.4);
      sofa(w/2-1.6,0,-Math.PI/2); break;
    case 'garage': box(4.4,0.75,1.9,0xb03a2e,-2,0.65,0,0,true,0.35); box(2.3,0.65,1.75,0x1a222c,-2.2,1.35,0,0,false,0.25);
      rows((x,z)=>cyl(0.42,0.35,dark,x,0.42,z),2,2,3.1,1.95,-3.55,-0.95);
      shelf(w/2-1.2,-2,Math.PI/2,4); counter(w/2-2.4,2.6,3,Math.PI/2); box(3.4,0.15,2.2,steel,-2,0.08,3.4); break;
    case 'warehouse': rows((x,z)=>{for(let s=0;s<3;s++)box(3.6,0.12,1.2,steel,x,0.5+s*1.1,z,0,s===0);
        for(let i=0;i<4;i++)box(0.75,0.75,0.75,0xb08954,x-1.3+i*0.88,0.95+(i%2)*1.1,z);},4,3,4.8,4.2,-7.2,-4.4);
      box(1.6,1.1,2.6,0xf2b705,6,0.75,4.6,0.4,true); break;
    case 'church': rows((x,z)=>box(4.6,0.95,0.65,wood,x,0.48,z,0,true),2,5,6.4,2.3,-3.2,-1.5);
      box(3.4,1.15,1.2,white,0,0.58,-d/2+2.4,0,true);
      box(0.28,3.2,0.18,0xc9a227,0,3.4,-d/2+0.5); box(1.5,0.28,0.18,0xc9a227,0,3.9,-d/2+0.5);
      rows(x=>box(1.1,3.4,0.08,[0x7b1fa2,0x2456a6,0xb03a2e][Math.floor(rng()*3)],x,3.2,-d/2+0.35),3,1,3.4,1,-3.4,0); break;
    case 'theater': box(w*0.8,1.0,4.4,wood,0,0.5,-d/2+2.6,0,true);
      box(w*0.7,4.2,0.25,0x7a1020,0,3.1,-d/2+0.7);
      rows((x,z)=>chair(x,z,Math.PI,0x8c1f28),8,4,1.7,1.9,-6,-0.5); break;
    case 'penthouse': sofa(-3,-1); sofa(3.4,-1,-0.4,0xd8d8de); table(0,0.6,white);
      box(5.5,2.6,0.1,0x9fc7e8,0,2.1,-d/2+0.32); counter(w/2-2.6,2.8,5,Math.PI/2);
      box(2.2,0.6,3.2,white,-w/2+2.2,0.45,3.2,0,true); cyl(0.5,1.5,0xc9a227,5.5,0.75,-3.6,true); break;
    default: table(0,0);
  }
  // potted plants by the door for most
  for (const sx of [-1,1]) { cyl(0.34,0.55,0x8c4a32,sx*2.2,0.28,d/2-1,true);
    const leaf=new THREE.Mesh(new THREE.IcosahedronGeometry(0.55,1),
      new THREE.MeshStandardMaterial({color:0x3f7a34,roughness:1,flatShading:true}));
    leaf.position.set(sx*2.2,1.15,d/2-1); g.add(leaf); }
  return { group:g, colliders, w, d, exit:{x:0,z:d/2-0.7}, spawn:{x:0,z:d/2-3.4,yaw:0} };
}
