/* Procedural industrial surfaces and installation details. No photographic/OEM claims. */
window.applyFactoryFinish = function(THREE,renderer,scene,world){
  let seed=4076;const random=()=>{seed=(1664525*seed+1013904223)>>>0;return seed/4294967296;};
  function texture(draw,color=false){const c=document.createElement('canvas');c.width=c.height=512;draw(c.getContext('2d'),512);const t=new THREE.CanvasTexture(c);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.colorSpace=color?THREE.SRGBColorSpace:THREE.NoColorSpace;t.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());return t;}
  const grain=texture((x,n)=>{x.fillStyle='#999999';x.fillRect(0,0,n,n);for(let i=0;i<20000;i++){const v=125+random()*60;x.fillStyle=`rgb(${v},${v},${v})`;x.fillRect(random()*n,random()*n,1,1);}});
  const brushed=texture((x,n)=>{x.fillStyle='#aaaaaa';x.fillRect(0,0,n,n);for(let i=0;i<2400;i++){const v=95+random()*95;x.strokeStyle=`rgba(${v},${v},${v},.25)`;const y=random()*n;x.beginPath();x.moveTo(0,y);x.lineTo(n,y+random()*.35);x.stroke();}});
  const concrete=texture((x,n)=>{x.fillStyle='#858985';x.fillRect(0,0,n,n);for(let i=0;i<18000;i++){const v=90+random()*80;x.fillStyle=`rgba(${v},${v},${v},.12)`;x.fillRect(random()*n,random()*n,1+random()*3,1+random()*3);}for(let i=0;i<45;i++){const px=random()*n,py=random()*n,r=8+random()*40,g=x.createRadialGradient(px,py,0,px,py,r);g.addColorStop(0,'rgba(40,43,38,.045)');g.addColorStop(1,'rgba(40,43,38,0)');x.fillStyle=g;x.fillRect(px-r,py-r,r*2,r*2);}x.strokeStyle='rgba(52,57,53,.23)';x.lineWidth=1;x.strokeRect(0,0,n,n);},true);concrete.repeat.set(5,3);
  const floor=world.getObjectByName('concrete-floor');floor.material= new THREE.MeshStandardMaterial({map:concrete,bumpMap:grain,bumpScale:.018,color:0xb0b2aa,roughness:.86,metalness:.02});
  // Broad bright strips reflected by steel mimic workshop skylights.
  const env=new THREE.Scene();env.background=new THREE.Color(0x687272);
  const panel=(s,p,c)=>{const o=new THREE.Mesh(new THREE.BoxGeometry(...s),new THREE.MeshBasicMaterial({color:c}));o.position.set(...p);env.add(o);};
  panel([18,.1,3],[0,7,0],0xece8dc);panel([2,6,10],[-9,2,0],0xb4c2c3);panel([2,5,12],[9,1,0],0x343d3f);panel([18,3,.1],[0,1,-8],0x8d999a);
  const pmrem=new THREE.PMREMGenerator(renderer);scene.environment=pmrem.fromScene(env,.12).texture;pmrem.dispose();env.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});
  const finished=new Set();
  world.traverse(o=>{
    if(!o.isMesh||!o.material||o.name==='fault-hotspot')return;
    const m=o.material;if(finished.has(m))return;finished.add(m);
    if(m.isMeshStandardMaterial&&!m.map&&!m.transparent){
      const metal=m.metalness>.65;
      m.roughness=metal?.34:Math.max(.6,m.roughness);m.envMapIntensity=metal?.62:.22;
      m.bumpMap=metal?brushed:grain;m.bumpScale=metal?.0008:.002;
      if(!metal)m.metalness=Math.min(m.metalness,.25);
    }
    if(o.geometry?.parameters?.height>5&&m.opacity<1){m.opacity=1;m.transparent=false;m.depthWrite=true;}
  });
  // Subtle edge radii on large cast/machined blocks catch light instead of looking like cubes.
  const beveled=new Map();
  world.traverse(o=>{const g=o.geometry,p=g?.parameters;if(!o.isMesh||g.type!=='BoxGeometry'||!p||Math.min(p.width,p.height,p.depth)<.14||Math.max(p.width,p.height,p.depth)>2.8||o.name==='fault-hotspot')return;
    const key=[p.width,p.height,p.depth].join('/');if(!beveled.has(key)){
      const w=p.width,h=p.height,d=p.depth,r=Math.min(.018,w*.035,h*.035,d*.06),s=new THREE.Shape();
      s.moveTo(-w/2+r,-h/2);s.lineTo(w/2-r,-h/2);s.quadraticCurveTo(w/2,-h/2,w/2,-h/2+r);s.lineTo(w/2,h/2-r);s.quadraticCurveTo(w/2,h/2,w/2-r,h/2);s.lineTo(-w/2+r,h/2);s.quadraticCurveTo(-w/2,h/2,-w/2,h/2-r);s.lineTo(-w/2,-h/2+r);s.quadraticCurveTo(-w/2,-h/2,-w/2+r,-h/2);
      const rounded=new THREE.ExtrudeGeometry(s,{depth:d-2*r,bevelEnabled:true,bevelThickness:r,bevelSize:r*.45,bevelSegments:2,steps:1,curveSegments:3});rounded.center();beveled.set(key,rounded);
    }o.geometry=beveled.get(key);
  });
  const steel=new THREE.MeshStandardMaterial({color:0x747c78,metalness:.78,roughness:.4,envMapIntensity:.55,bumpMap:brushed,bumpScale:.0008});
  const concreteM=new THREE.MeshStandardMaterial({color:0x7c817b,roughness:.94,bumpMap:grain,bumpScale:.006});
  const dark=new THREE.MeshStandardMaterial({color:0x262b29,roughness:.86});
  const detail=(geo,m,pos,id)=>{const o=new THREE.Mesh(geo,m);o.position.set(...pos);o.castShadow=true;o.receiveShadow=true;if(id)o.userData.componentId=id;world.add(o);return o;};
  // Drainage trench beside the skid, with narrow load-bearing grille slats.
  detail(new THREE.BoxGeometry(5.5,.045,.28),dark,[-.8,-1.115,1.69]);
  for(let i=0;i<72;i++)detail(new THREE.BoxGeometry(.022,.036,.27),steel,[-3.5+i*.076,-1.09,1.69]);
  // Grouted plinths and anchor hardware make machinery meet the floor.
  for(const [x,z,w,d,id] of [[-4.9,2.25,1.85,1.25,'EQ-001'],[-3.25,2.45,1.35,1.1,'PLC-01'],[4.75,2.15,2.6,1.78,'EQ-004'],[4.85,-2.05,2.05,1.4,'HX-01']]){
    detail(new THREE.BoxGeometry(w,.1,d),concreteM,[x,-.98,z],id);
    for(const dx of [-w*.42,w*.42])for(const dz of [-d*.4,d*.4]){
      detail(new THREE.CylinderGeometry(.045,.045,.075,6),steel,[x+dx,-.885,z+dz],id);
      detail(new THREE.CylinderGeometry(.073,.073,.012,20),steel,[x+dx,-.929,z+dz],id);
    }
  }
  // Pipe shoes and clamps align to straight runs, outside service openings.
  for(const [x,y,z] of [[-4.1,-.2,.45],[-1.2,1.95,.45],[2.5,1.95,.45],[6.3,1.45,-2.5]]){
    const h=y+1.02;
    detail(new THREE.BoxGeometry(.08,h,.08),steel,[x,-1.02+h/2,z]);
    detail(new THREE.BoxGeometry(.42,.06,.33),steel,[x,y-.25,z]);
    detail(new THREE.BoxGeometry(.28,.045,.3),steel,[x,-1.01,z]);
    const clamp=detail(new THREE.TorusGeometry(.255,.015,8,36),steel,[x,y,z]);clamp.rotation.y=Math.PI/2;
  }
  // Matched pipe-side flanges and gaskets at the pump's actual modeled ports.
  for(const [x,y,z,axis,r] of [[-3.4,0,.45,'x',.36],[-2.4,1.055,.45,'y',.34]]){
    const flange=detail(new THREE.CylinderGeometry(r,r,.07,48),steel,[x,y,z]);
    if(axis==='x')flange.rotation.z=Math.PI/2;
    const gasket=detail(new THREE.CylinderGeometry(r*.94,r*.94,.015,48),dark,[x+(axis==='x'?.042:0),y-(axis==='y'?.042:0),z]);
    if(axis==='x')gasket.rotation.z=Math.PI/2;
    for(let i=0;i<8;i++){const a=i*Math.PI/4;
      const bolt=detail(new THREE.CylinderGeometry(.027,.027,.13,6),steel,[x+(axis==='y'?Math.cos(a)*r*.8:0),y+(axis==='x'?Math.cos(a)*r*.8:0),z+Math.sin(a)*r*.8]);
      if(axis==='x')bolt.rotation.z=Math.PI/2;
    }
  }
  // Physical identification plates, kept small and mounted on pipe runs.
  function tag(text,pos,color){const c=document.createElement('canvas');c.width=512;c.height=128;const x=c.getContext('2d');x.fillStyle=color;x.fillRect(0,0,512,128);x.strokeStyle='#d0d3c6';x.lineWidth=5;x.strokeRect(5,5,502,118);x.fillStyle='#eff1e8';x.font='bold 37px sans-serif';x.textAlign='center';x.fillText(text,256,80);const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;detail(new THREE.BoxGeometry(.72,.18,.02),new THREE.MeshStandardMaterial({map:t,roughness:.8}),pos);}
  tag('CW-S  →',[-.8,1.95,.68],'#405f64');tag('CW-R  ←',[2.8,1.45,-3.21],'#4e626b');tag('AIR  →',[3.3,1.85,2.4],'#7a7050');
  // Contact shading complements the actual dynamic shadow map under each installation.
  const shadow=texture((x,n)=>{const g=x.createRadialGradient(n/2,n/2,n*.04,n/2,n/2,n*.48);g.addColorStop(0,'rgba(7,12,10,.36)');g.addColorStop(1,'rgba(7,12,10,0)');x.fillStyle=g;x.fillRect(0,0,n,n);},true);
  for(const [x,z,w,d] of [[-1.25,.45,5,2],[-4.9,2.25,2.3,1.7],[4.75,2.15,3,2.2],[-5.2,-2.25,2.8,2.8],[4.85,-2.05,2.5,1.7]]){
    const pad=detail(new THREE.PlaneGeometry(w,d),new THREE.MeshBasicMaterial({map:shadow,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1}),[x,-.884,z]);pad.rotation.x=-Math.PI/2;pad.castShadow=false;
  }
};
