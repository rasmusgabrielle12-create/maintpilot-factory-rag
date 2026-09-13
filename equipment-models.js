/* Shared geometry for in-place inspection in the main factory scene. */
window.createFactoryEquipment = function(THREE, model) {
  const material=(color,metalness=.15,roughness=.58)=>new THREE.MeshStandardMaterial({color,metalness,roughness});
  const paint=material(0xb2b6ac), dark=material(0x222a2c), steel=material(0xa2abad,.78,.29), copper=material(0xa97746,.75,.34), motorPaint=material(0x405652,.35,.53), blue=material(0x396685), rubber=material(0x16191a,0,.86), brass=material(0x9a824b,.7,.35);

 const root=new THREE.Group();
 let expanded=false,door,doorBond,doorHarness,cutShell=[],internal,parts={},selectables=[],openGroups=[];
  const mesh=(parent,geo,mat,pos,part)=>{const o=new THREE.Mesh(geo,mat);o.position.set(...pos);o.castShadow=true;o.receiveShadow=true;parent.add(o);if(part){o.userData.part=part;selectables.push(o);}return o;};
  const box=(p,s,pos,m=paint,id)=>mesh(p,new THREE.BoxGeometry(...s),m,pos,id);
  const cyl=(p,r,h,pos,m=steel,id,axis='y',segments=32)=>{const o=mesh(p,new THREE.CylinderGeometry(r,r,h,segments),m,pos,id);if(axis==='x')o.rotation.z=Math.PI/2;if(axis==='z')o.rotation.x=Math.PI/2;return o;};
  const torus=(p,r,t,pos,m,id,axis='z')=>{const o=mesh(p,new THREE.TorusGeometry(r,t,10,48),m,pos,id);if(axis==='x')o.rotation.y=Math.PI/2;return o;};
  function label(p,text,pos,w=.3,h=.07){const c=document.createElement('canvas');c.width=512;c.height=128;const x=c.getContext('2d');x.fillStyle='#d6d9cc';x.fillRect(0,0,512,128);x.fillStyle='#28332e';x.font='bold 38px sans-serif';x.textAlign='center';x.fillText(text,256,80);const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return mesh(p,new THREE.PlaneGeometry(w,h),new THREE.MeshStandardMaterial({map:t,roughness:.65}),pos);}
  function wire(p,points,color,id,r=.012){const curve=new THREE.CatmullRomCurve3(points.map(a=>new THREE.Vector3(...a)),false,'centripetal');return mesh(p,new THREE.TubeGeometry(curve,40,r,8,false),material(color,.08,.7),[0,0,0],id);}
  function screws(p,pos,r,count,axis,id){for(let i=0;i<count;i++){const a=i/count*Math.PI*2,q=[...pos];if(axis==='x'){q[1]+=r*Math.cos(a);q[2]+=r*Math.sin(a);}else{q[0]+=r*Math.cos(a);q[1]+=r*Math.sin(a);}cyl(p,.023,.035,q,steel,id,axis,6);}}
  function part(id,title,desc){parts[id]={title,desc};}
  function cabinet(){
    part('shell','柜体与铰链门','折弯钢板柜体、安装背板和底座承载内部器件。柜门上的显示屏、按钮与保护接地线随门移动；这是结构展示，不模拟带电检修。');
    part('breaker','QF1 · 主断路器','位于进线侧，用于隔离和过流保护。进线经断路器进入变频器，变频器输出接电机；演示不提供可直接施工的端子接线表。');
    part('vfd','U1 · 变频器','根据控制指令调节电机频率与转速。模型包含操作面板、散热槽和上下端子；柜内温升异常时，实际应结合负载、风机与通风情况检查。');
    part('relay','K1 / K2 · 控制继电器','用于控制信号隔离与辅助联锁，不表示在运行中切断变频器输出。安装在 DIN 导轨上，接线进入旁边的线槽。');
    part('plc','PLC / I/O · 控制模块','接收温度、压力、流量等现场信号，并向变频器发送控制指令。相邻模块示意数字量和模拟量输入输出，实际数量由点位表确定。');
    part('terminals','X1 · 端子排与电缆入口','现场电缆通过柜底格兰头进入，再接至编号端子。端子、线槽和导轨分层布置，便于对应设备与查线。');
    part('earth','PE · 保护接地排','柜体、柜门和外部设备的保护接地汇接于 PE 排。黄绿线仅示意保护接地，不能用于判断实际接地连续性。');
    part('duct','线槽与动力走线','强电与信号线分区布置，通过开槽线槽整理。当前路径用于说明连接关系，不代表满足某个具体型号的电气间距要求。');
    part('fan','过滤风扇与通风口','下部进风、上部排风的典型布局，用于带走器件热量。风扇护网、滤框和固定螺钉均有独立结构。');
    // Open-front folded enclosure, not a solid box concealing the components.
    box(root,[1.8,2.75,.055],[0,1.63,-.48],paint,'shell');
    [-.9,.9].forEach(x=>box(root,[.045,2.75,1],[x,1.63,0],paint,'shell'));
    [.25,3.02].forEach(y=>box(root,[1.85,.055,1],[0,y,0],paint,'shell'));
    box(root,[1.88,.25,1.04],[0,.13,0],dark,'shell');box(root,[1.63,2.52,.035],[0,1.64,-.39],steel,'shell');
    [.48,1.32,2.3].forEach(y=>box(root,[1.46,.045,.055],[0,y,-.31],steel,'duct'));
    [-.73,.73].forEach(x=>{box(root,[.12,2.4,.15],[x,1.63,-.23],paint,'duct');for(let y=.5;y<2.85;y+=.065)box(root,[.125,.023,.035],[x,y,-.137],dark,'duct');});
    [.74,1.66,2.75].forEach(y=>{box(root,[1.33,.095,.14],[0,y,-.23],paint,'duct');for(let x=-.6;x<.66;x+=.06)box(root,[.022,.096,.025],[x,y,-.148],dark,'duct');});
    box(root,[.42,.48,.27],[-.4,2.38,-.13],dark,'breaker');box(root,[.27,.32,.025],[-.4,2.38,.02],paint,'breaker');box(root,[.075,.17,.09],[-.4,2.37,.07],dark,'breaker');label(root,'QF1',[-.4,2.69,-.06]);
    box(root,[.56,.81,.4],[-.34,1.2,-.1],dark,'vfd');box(root,[.48,.58,.035],[-.34,1.25,.12],paint,'vfd');box(root,[.3,.14,.025],[-.34,1.4,.148],dark,'vfd');label(root,'46.0 Hz',[-.34,1.4,.166],.26,.08);label(root,'U1  VFD',[-.34,1.73,-.06]);
    for(let i=0;i<9;i++)box(root,[.025,.22,.025],[-.53+i*.048,.98,.15],dark,'vfd');
    for(let i=0;i<3;i++){cyl(root,.025,.018,[-.43+i*.09,1.23,.164],dark,'vfd','z');box(root,[.05,.055,.06],[-.45+i*.105,.79,.04],copper,'vfd');}
    for(let i=0;i<4;i++){box(root,[.14,.43,.25],[.11+i*.145,2.38,-.14],i===0?dark:paint,'plc');box(root,[.11,.12,.02],[.11+i*.145,2.43,0],dark,'plc');for(let j=0;j<4;j++)box(root,[.012,.012,.012],[.08+i*.145+j*.019,2.53,.015],material(0x67a36f),'plc');}label(root,'PLC / I-O',[.32,2.7,-.06],.52);
    [.2,.47].forEach((x,i)=>{box(root,[.2,.3,.23],[x,1.35,-.13],dark,'relay');box(root,[.13,.14,.03],[x,1.37,0],blue,'relay');label(root,'K'+(i+1),[x,1.56,.01],.16,.055);});
    for(let i=0;i<14;i++){const x=-.6+i*.091;box(root,[.075,.2,.13],[x,.53,-.2],i>11?brass:paint,'terminals');cyl(root,.016,.016,[x,.55,-.125],steel,'terminals','z');label(root,String(i+1),[x,.48,-.12],.065,.035);}
    box(root,[1.24,.065,.035],[0,.34,-.25],copper,'earth');for(let x=-.52;x<.6;x+=.13)cyl(root,.022,.024,[x,.34,-.22],steel,'earth','z');
    for(let i=0;i<5;i++){cyl(root,.065,.12,[-.55+i*.27,.26,.12],dark,'terminals');wire(root,[[-.55+i*.27,.02,.12],[-.55+i*.27,.28,.12],[-.55+i*.27,.4,-.16]],0x25292b,'terminals',.023);}
    [0x714f36,0x222628,0x68747a].forEach((c,i)=>{const x=-.52+i*.11;wire(root,[[x,2.16,0],[x,2,-.12],[-.62+i*.04,1.88,-.12],[x,1.72,-.1],[x,1.61,.02]],c,'duct',.016);wire(root,[[x,.8,.04],[x,.7,.015],[x,.6,-.12]],c,'duct',.016);});
    for(let i=0;i<6;i++)wire(root,[[.08+i*.08,2.16,-.04],[.64,2.05-i*.026,-.12],[.64,1.83-i*.028,-.12],[.16+i*.06,1.5,-.05]],i%2?0x477b9c:0x989b91,'duct',.008);
    for(let i=0;i<4;i++)wire(root,[[.16+i*.09,1.2,-.04],[.62,1.05-i*.04,-.12],[.62,.76,-.12],[.15+i*.1,.63,-.12]],0x477b9c,'duct',.009);
    // Hinged door with a genuine aperture above the lower solid panel.
    door=new THREE.Group();door.position.set(-.92,0,.52);root.add(door);
    box(door,[1.82,1.4,.065],[.91,.99,0],paint,'shell');box(door,[1.82,.24,.065],[.91,2.9,0],paint,'shell');
    [.1,1.72].forEach(x=>box(door,[.2,1.1,.065],[x,2.24,0],paint,'shell'));
    box(door,[1.43,1.1,.022],[.91,2.24,0],new THREE.MeshPhysicalMaterial({color:0x9ab4b1,transparent:true,opacity:.18,roughness:.1,depthWrite:false}),'shell');
    box(door,[.42,.22,.07],[.55,1.38,.06],dark,'shell');label(door,'VFD  READY',[.55,1.38,.101],.36,.1);
    [.4,.62,.84].forEach((x,i)=>cyl(door,.045,.045,[x,1.08,.06],material([0x637d60,0xaa8e47,0x995348][i]),'shell','z'));
    box(door,[.065,.34,.095],[1.62,1.68,.07],dark,'shell');label(door,'EQ-001  /  DEMO',[.87,.71,.043],.73,.13);
    [.56,1.6,2.7].forEach(y=>cyl(root,.034,.18,[-.93,y,.52],steel,'shell'));
    doorBond=wire(root,[[-.5,.34,-.2],[-.79,.37,-.1],[-.72,.43,.465]],0x9aaf3e,'earth',.015);
    doorHarness=wire(root,[[-.69,1.1,-.15],[-.84,1.1,.28],[-.37,1.38,.465]],0x343a3c,'duct',.022);
    label(door,'PE',[.22,.51,-.05],.12,.04).rotation.y=Math.PI;
    [.6,2.73].forEach(y=>{const f=new THREE.Group();f.position.set(.929,y,0);f.rotation.y=Math.PI/2;root.add(f);box(f,[.28,.28,.045],[0,0,0],dark,'fan');torus(f,.115,.012,[0,0,.03],steel,'fan');for(let i=-3;i<=3;i++)box(f,[.23,.012,.018],[0,i*.032,.04],steel,'fan');screws(f,[0,0,.03],.15,4,'z','fan');});
  }
  function pump(){
    part('base','公共底座与地脚螺栓','泵与电机固定在同一底座，带安装脚、垫片和地脚螺栓。实际安装需要找平、对中，并避免管路载荷直接作用于泵体。');
    part('casing','泵壳、法兰与接口','轴向吸入口、上部出水口和法兰螺栓组成典型端吸离心泵结构。剖视时隐藏近侧外壳，显示内部部件，不代表设备实际拆开运行。');
    part('impeller','叶轮与泵轴','电机通过联轴器驱动泵轴和叶轮，叶轮向流体传递能量。此处展示叶片和轮毂结构，不模拟真实流场或水力性能。');
    part('seal','机械密封','位于泵轴穿过泵壳的位置，限制液体沿轴泄漏。密封失效需要结合实际泄漏、介质和工况判断，不能仅凭三维颜色诊断。');
    part('bearing','轴承座','支撑泵轴并承受载荷，包含轴承环与滚动体的简化结构。温度和振动测点通常布置在轴承座附近。');
    part('coupling','联轴器与防护罩','连接电机轴和泵轴。完整外观保留穿孔护罩；剖视模式移开护罩，仅用于观察两侧轮毂与弹性连接。');
    part('motor','电机壳体与散热结构','包含纵向散热筋、端盖、风罩、吊环与安装脚。散热筋沿轴向布置，风罩位于非驱动端。');
    part('terminal','电机接线盒','接线盒包含六个接线柱、示意连接片与保护接地点，动力电缆通过格兰头进入。连接片排列仅作结构示意，不指定实际星形或三角形接法。');
    part('instrument','压力表与测温点','出水短管上的压力表和轴承座附近测点，用来定位数据采集位置。当前模型不接入真实传感器。');
    box(root,[4.4,.18,1.55],[0,.15,0],dark,'base');[-.66,.66].forEach(z=>box(root,[4.4,.12,.14],[0,.31,z],steel,'base'));
    [-1.9,-.6,.6,1.9].forEach(x=>[-.61,.61].forEach(z=>{cyl(root,.065,.21,[x,.21,z],steel,'base',undefined,6);cyl(root,.11,.022,[x,.32,z],steel,'base');}));
    const p=new THREE.Group();p.position.set(-1.15,1.03,0);root.add(p);
    const shell=mesh(p,new THREE.SphereGeometry(.65,48,36),motorPaint,[0,0,0],'casing');shell.scale.set(.57,1,1);cutShell.push(shell);
    const coverAssembly=new THREE.Group();p.add(coverAssembly);cutShell.push(coverAssembly);
    cyl(coverAssembly,.55,.09,[.22,0,0],motorPaint,'casing','x');screws(coverAssembly,[.28,0,0],.48,10,'x','casing');
    cyl(p,.23,.64,[-.6,0,0],motorPaint,'casing','x');cyl(p,.36,.1,[-.9,0,0],steel,'casing','x');screws(p,[-.96,0,0],.29,8,'x','casing');
    cyl(p,.22,.58,[0,.66,0],motorPaint,'casing');cyl(p,.34,.09,[0,.96,0],steel,'casing');
    // Visible bore at the discharge flange, with eight bolt heads.
    cyl(p,.17,.01,[0,1.01,0],dark,'casing');for(let i=0;i<8;i++){const a=i*Math.PI/4;cyl(p,.026,.04,[Math.cos(a)*.28,1.03,Math.sin(a)*.28],steel,'casing',undefined,6);}
    [-.2,.2].forEach(x=>{box(p,[.27,.27,.72],[x,-.56,0],motorPaint,'base');box(p,[.32,.055,.8],[x,-.72,0],steel,'base');});
    // Drain plug and seal drip tray attach to the pump, not free-floating decoration.
    cyl(p,.035,.13,[0,-.61,.24],brass,'casing');
    box(root,[.8,.035,.68],[-.64,.38,0],steel,'seal');
    [-.34,.34].forEach(z=>box(root,[.8,.065,.02],[-.64,.4,z],steel,'seal'));
    internal=new THREE.Group();p.add(internal);internal.visible=false;
    const halfMaterial=motorPaint.clone();halfMaterial.side=THREE.DoubleSide;
    const halfShell=mesh(internal,new THREE.SphereGeometry(.65,48,36,Math.PI,Math.PI),halfMaterial,[0,0,0],'casing');halfShell.scale.set(.57,1,1);
    cyl(internal,.46,.055,[-.1,0,0],brass,'impeller','x');cyl(internal,.13,.3,[0,0,0],steel,'impeller','x');
    for(let i=0;i<7;i++){const a=i*Math.PI*2/7;const pts=[];for(let j=0;j<12;j++){const t=j/11,r=.13+t*.3,b=a+t*.65;pts.push([.015,Math.cos(b)*r,Math.sin(b)*r]);}wire(internal,pts,0xa39061,'impeller',.034);}
    cyl(p,.075,1.4,[.55,0,0],steel,'impeller','x');
    [.31,.37,.43].forEach((x,i)=>torus(p,.14,.025,[x,0,0],i===1?rubber:steel,'seal','x'));
    const bearing=cyl(p,.22,.44,[.73,0,0],motorPaint,'bearing','x');cutShell.push(bearing);
    [.56,.88].forEach(x=>{torus(internal,.14,.025,[x,0,0],steel,'bearing','x');for(let i=0;i<9;i++){const a=i*Math.PI*2/9;mesh(internal,new THREE.SphereGeometry(.033,12,10),steel,[x,.135*Math.cos(a),.135*Math.sin(a)],'bearing');}});
    box(p,[.46,.42,.45],[.72,-.48,0],motorPaint,'bearing');
    cyl(p,.035,.13,[.73,.28,.03],brass,'instrument');
    // Coupling and a real open lattice guard, not a solid yellow block.
    [-.07,.22].forEach(x=>cyl(root,.2,.18,[x,1.03,0],steel,'coupling','x'));
    cyl(root,.17,.13,[.075,1.03,0],rubber,'coupling','x');
    const guard=new THREE.Group();root.add(guard);cutShell.push(guard);
    for(let i=0;i<15;i++){const a=i*Math.PI/14;box(guard,[.69,.018,.018],[.075,1.03+Math.sin(a)*.31,Math.cos(a)*.31],steel,'coupling');}
    [-.27,.075,.42].forEach(x=>{const ring=mesh(guard,new THREE.TorusGeometry(.31,.015,8,40,Math.PI),steel,[x,1.03,0],'coupling');ring.rotation.y=Math.PI/2;ring.rotation.z=-Math.PI/2;});
    const m=new THREE.Group();m.position.set(1.03,1.03,0);root.add(m);
    cutShell.push(cyl(m,.46,1.14,[0,0,0],motorPaint,'motor','x'));
    for(let i=0;i<32;i++){const a=i*Math.PI/16;const fin=box(m,[1.08,.085,.025],[0,Math.cos(a)*.49,Math.sin(a)*.49],motorPaint,'motor');fin.rotation.x=a;cutShell.push(fin);}
    part('rotor','电机转子与定子绕组','转子在定子磁场作用下带动轴旋转。剖视展示简化铁芯、绕组与轴，不代表真实绕组接法或电磁仿真。');
    const core=new THREE.Group();m.add(core);openGroups.push(core);
    cyl(core,.24,1.03,[0,0,0],steel,'rotor','x');cyl(core,.065,1.3,[0,0,0],steel,'rotor','x');
    for(let i=0;i<12;i++){const a=Math.PI/2+i*Math.PI/11;box(core,[.98,.042,.042],[0,Math.cos(a)*.35,Math.sin(a)*.35],copper,'rotor');}
    [-.46,.46].forEach(x=>torus(core,.34,.035,[x,0,0],copper,'rotor','x'));
    [-.59,.6].forEach(x=>{cyl(m,.49,.09,[x,0,0],motorPaint,'motor','x');screws(m,[x,0,0],.4,8,'x','motor');});
    cyl(m,.48,.26,[.77,0,0],motorPaint,'motor','x');cyl(m,.395,.013,[.91,0,0],dark,'motor','x');
    for(let i=-8;i<=8;i++){const z=i*.043,len=2*Math.sqrt(Math.max(0,.38*.38-z*z));box(m,[.02,len,.013],[.925,0,z],steel,'motor');}
    [-.38,.38].forEach(x=>[-.38,.38].forEach(z=>{box(m,[.28,.22,.26],[x,-.55,z],motorPaint,'base');cyl(m,.044,.045,[x,-.42,z],steel,'base',undefined,6);}));
    box(m,[.47,.035,.42],[0,.54,0],motorPaint,'terminal');
    [-.22,.22].forEach(x=>box(m,[.025,.27,.42],[x,.68,0],motorPaint,'terminal'));
    [-.2,.2].forEach(z=>box(m,[.47,.27,.025],[0,.68,z],motorPaint,'terminal'));
    box(m,[.36,.055,.29],[0,.68,0],rubber,'terminal');
    const lid=box(m,[.49,.045,.44],[0,.84,0],motorPaint,'terminal');cutShell.push(lid);
    for(let i=0;i<3;i++)for(let j=0;j<2;j++){cyl(m,.029,.065,[-.14+i*.14,.74,-.1+j*.2],brass,'terminal');}
    for(let i=0;i<2;i++)box(m,[.14,.012,.043],[-.07+i*.14,.765,-.1],brass,'terminal');
    cyl(m,.07,.15,[0,.64,.28],dark,'terminal','z');wire(m,[[0,.64,.36],[0,.5,.48],[.25,.04,.55],[.5,-.61,.55]],0x24282a,'terminal',.042);
    torus(m,.09,.025,[.26,.58,0],steel,'motor');label(m,'EQ-003  MOTOR',[0,.12,.511],.45,.13);
    cyl(p,.027,.18,[0,1.09,.2],brass,'instrument');cyl(p,.14,.07,[0,1.3,.2],steel,'instrument','z');cyl(p,.12,.008,[0,1.3,.24],paint,'instrument','z');
    for(let i=0;i<9;i++){const a=-Math.PI*.7+i*Math.PI*1.4/8;const tick=box(p,[.008,.024,.005],[Math.sin(a)*.094,1.3+Math.cos(a)*.094,.247],dark,'instrument');tick.rotation.z=-a;}
    const needle=box(p,[.008,.075,.006],[.025,1.327,.252],dark,'instrument');needle.rotation.z=-.7;label(root,'EQ-002 / END-SUCTION PUMP',[-1.12,.37,.79],1.35,.12);
  }

 model==='cabinet'?cabinet():pump();
 function setExpanded(value){expanded=value;if(internal)internal.visible=value;openGroups.forEach(o=>o.visible=value);cutShell.forEach(o=>o.visible=!value);}
 function tick(){
   if(!door)return;
   const before=door.rotation.y;
   door.rotation.y+=((expanded?-1.95:0)-door.rotation.y)*.14;
   if(Math.abs(before-door.rotation.y)<.00001)return;
   [[doorBond,[.2,.43,-.055],[-.5,.34,-.2],.015],[doorHarness,[.55,1.38,-.055],[-.69,1.1,-.15],.022]].forEach(([o,end,start,r])=>{
     const endpoint=new THREE.Vector3(...end).applyAxisAngle(new THREE.Vector3(0,1,0),door.rotation.y).add(door.position);
     const curve=new THREE.CatmullRomCurve3([new THREE.Vector3(...start),new THREE.Vector3(-.84,start[1],.3),endpoint]);
     o.geometry.dispose();o.geometry=new THREE.TubeGeometry(curve,28,r,8,false);
   });
 }
 setExpanded(false);
 return {root,parts,selectables,setExpanded,tick};
};
