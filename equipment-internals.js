/* Typical internal assemblies, mounted in existing scene coordinates.
 * Demonstration geometry only: no OEM dimensions or control signals implied. */
window.addFactoryInternals = function (THREE, id, root) {
  const original=[...root.children], parts={},selectables=[],hiddenWhenOpen=[],permanentlyHidden=[];
  const inside=new THREE.Group();inside.name='internal-assembly';root.add(inside);
  let expanded=false,door=null;
  const mat=(color,metalness=.25,roughness=.6)=>new THREE.MeshStandardMaterial({color,metalness,roughness});
  const steel=mat(0x9da9a9,.8,.3),paint=mat(0x87958c),dark=mat(0x263330),black=mat(0x151d20),copper=mat(0x9f7448,.7,.34),blue=mat(0x42748b),warm=mat(0x996949),rubber=mat(0x172020,0,.9);
  const add=(p,geo,m,pos,key)=>{const o=new THREE.Mesh(geo,m);o.position.set(...pos);o.castShadow=true;o.receiveShadow=true;o.userData.componentId=id;if(key){o.userData.part=key;selectables.push(o);}p.add(o);return o;};
  const box=(p,size,pos,m,key)=>add(p,new THREE.BoxGeometry(...size),m,pos,key);
  const cyl=(p,r,h,pos,m,key,axis='y')=>{const o=add(p,new THREE.CylinderGeometry(r,r,h,32),m,pos,key);if(axis==='x')o.rotation.z=Math.PI/2;if(axis==='z')o.rotation.x=Math.PI/2;return o;};
  const ring=(p,r,t,pos,m,key,axis='z')=>{const o=add(p,new THREE.TorusGeometry(r,t,10,40),m,pos,key);if(axis==='y')o.rotation.x=Math.PI/2;if(axis==='x')o.rotation.y=Math.PI/2;return o;};
  const pipe=(points,r,m,key)=>{const curve=new THREE.CatmullRomCurve3(points.map(p=>new THREE.Vector3(...p)));return add(inside,new THREE.TubeGeometry(curve,36,r,10,false),m,[0,0,0],key);};
  const part=(key,title,desc)=>{parts[key]={title,desc:desc+'（典型结构示意，非实际型号复刻。）'};};
  function plate(text,pos,w=.35){const c=document.createElement('canvas');c.width=512;c.height=96;const ctx=c.getContext('2d');ctx.fillStyle='#c4cbbf';ctx.fillRect(0,0,512,96);ctx.fillStyle='#26332e';ctx.font='bold 36px sans-serif';ctx.textAlign='center';ctx.fillText(text,256,62);const map=new THREE.CanvasTexture(c);map.colorSpace=THREE.SRGBColorSpace;return add(inside,new THREE.PlaneGeometry(w,w*.19),new THREE.MeshStandardMaterial({map}),pos);}
  function enclosure(w,h,d,cy){
    const body=original.find(o=>o.isMesh&&o.geometry.type==='BoxGeometry');if(body)permanentlyHidden.push(body);
    box(root,[w,.045,d],[0,cy+h/2,0],paint,'frame');box(root,[w,.045,d],[0,cy-h/2,0],paint,'frame');
    [-w/2,w/2].forEach(x=>box(root,[.04,h,d],[x,cy,0],paint,'frame'));
    box(root,[w,h,.035],[0,cy,-d/2],paint,'frame');
    door=new THREE.Group();door.position.set(-w/2,cy,d/2+.02);root.add(door);
    box(door,[w,h,.04],[w/2,0,0],paint,'door');
    original.filter(o=>o.isMesh&&o!==body&&o.position.z>=d/2-.015&&o.position.y>cy-h/2&&o.position.y<cy+h/2).forEach(o=>{
      const pos=o.position.clone().sub(door.position);door.add(o);o.position.copy(pos);o.userData.part='door';selectables.push(o);
    });
    box(door,[.05,.3,.075],[w-.12,0,.05],black,'door');
    for(const y of [-h*.35,h*.35])cyl(root,.03,.13,[-w/2,cy+y,d/2],steel,'door');
    part('door','柜门与铰链','柜门在原安装位置打开，外部按钮与显示面板随门转动。展示动作不表示允许带电开门。');
    part('frame','柜体与安装背板','内部组件固定在背板和导轨上，外部管线与底座仍保留在现场。');
  }
  if(id==='PLC-01'){
    enclosure(1.15,2.25,1,.15);
    part('cpu','PLC CPU 与 I/O 模块','CPU 执行控制逻辑，I/O 模块接入现场开关量和模拟量。模块位置用于说明结构，不代表真实点位配置。');
    part('supply','24V 电源与保护开关','把交流辅助电源转换为控制系统使用的直流电，并通过支路保护分配给控制器和传感器。');
    part('network','工业网络接口','连接现场通信网络，通信异常应结合交换机端口和设备日志核查。');
    part('terminal','信号端子与 PE 排','现场测量信号经编号端子进入 I/O，保护接地单独汇接。');
    box(inside,[1.03,2.07,.025],[0,.15,-.4],steel,'frame');
    for(const y of [-.55,.16,.74])box(inside,[.9,.04,.045],[0,y,-.32],steel,'frame');
    for(let i=0;i<4;i++){box(inside,[.18,.35,.23],[-.32+i*.21,.62,-.17],i?paint:dark,'cpu');box(inside,[.12,.09,.025],[-.32+i*.21,.67,-.04],black,'cpu');for(let j=0;j<3;j++)cyl(inside,.009,.012,[-.37+i*.21+j*.034,.74,-.02],blue,'cpu','z');}
    plate('PLC / I-O',[0,.91,-.04],.7);
    box(inside,[.3,.33,.25],[-.29,.03,-.17],paint,'supply');for(let i=0;i<7;i++)box(inside,[.018,.12,.02],[-.4+i*.035,.03,-.025],black,'supply');plate('24V',[-.29,.27,-.015],.27);
    box(inside,[.38,.28,.24],[.23,.03,-.17],dark,'network');for(let i=0;i<4;i++)box(inside,[.055,.045,.025],[.1+i*.085,.02,-.03],steel,'network');plate('ETHERNET',[.23,.25,-.025],.36);
    for(let i=0;i<12;i++){const x=-.43+i*.078;box(inside,[.063,.15,.13],[x,-.52,-.22],paint,'terminal');cyl(inside,.014,.02,[x,-.5,-.145],steel,'terminal','z');}
    box(inside,[.87,.04,.04],[0,-.76,-.22],copper,'terminal');
    [-.48,.48].forEach(x=>{box(inside,[.07,1.68,.09],[x,.12,-.24],paint,'frame');for(let i=0;i<22;i++)box(inside,[.072,.018,.018],[x,-.68+i*.07,-.187],black,'frame');});
    for(let i=0;i<6;i++)pipe([[-.31+i*.11,.45,-.07],[.4,.3-i*.024,-.11],[.42,-.33,-.11],[-.28+i*.11,-.43,-.15]],.008,blue,'terminal');
  }else if(id==='EQ-004'){
    enclosure(2.35,2.1,1.55,.16);
    part('drive','驱动电机与联轴器','电机通过传动组件驱动压缩主机。内部结构展示不表示真实转速或运行状态。');
    part('airend','螺杆压缩主机','主机内部相互配合的螺杆转子压缩空气，此处以局部剖开的结构说明压缩部位。');
    part('separator','油气分离筒','分离压缩空气中的润滑油，分离后的油进入循环回路。实际结构和介质路径应以厂家资料为准。');
    part('cooler','冷却器与风扇','换热芯体与风扇带走热量，散热异常需要结合风量、积尘和温度数据排查。');
    part('filter','进气过滤器与管路','进气经过滤后进入主机，内部管路连接主机、分离筒和冷却器。');
    cyl(inside,.28,.62,[-.55,-.45,.1],dark,'drive','x');for(let i=0;i<18;i++){const a=i*Math.PI/9;box(inside,[.58,.03,.025],[-.55,-.45+Math.cos(a)*.28,.1+Math.sin(a)*.28],steel,'drive');}
    cyl(inside,.1,.22,[-.12,-.45,.1],steel,'drive','x');
    box(inside,[.47,.43,.43],[.18,-.38,-.04],paint,'airend');
    for(let j=0;j<2;j++){cyl(inside,.058,.39,[.18,-.37+j*.15,.22],steel,'airend','x');for(let start=0;start<4;start++){const path=[];for(let n=0;n<=48;n++){const t=n/48,a=t*Math.PI*4+start*Math.PI/2;path.push([-.015+t*.39,-.37+j*.15+Math.cos(a)*.064,.22+Math.sin(a)*.064]);}pipe(path,.018,steel,'airend');}}
    cyl(inside,.25,1.05,[.73,-.12,-.08],steel,'separator');cyl(inside,.27,.06,[.73,.43,-.08],dark,'separator');
    box(inside,[.82,.53,.13],[-.51,.69,-.24],dark,'cooler');for(let i=0;i<14;i++)box(inside,[.02,.47,.14],[-.88+i*.055,.69,-.23],steel,'cooler');
    ring(inside,.18,.025,[-.48,.68,-.1],steel,'cooler');for(let i=0;i<5;i++){const blade=box(inside,[.2,.065,.022],[-.48,.68,-.08],paint,'cooler');blade.rotation.z=i*Math.PI*2/5;}
    cyl(inside,.13,.32,[.05,.37,.04],dark,'filter');
    pipe([[.05,.22,.04],[.05,.05,.04],[.18,-.16,.04]],.055,black,'filter');
    pipe([[.36,-.32,.02],[.58,-.32,.03],[.73,.43,.03]],.05,copper,'separator');
    pipe([[.73,.46,-.08],[.73,.83,-.16],[-.11,.83,-.16]],.045,steel,'cooler');
    // Bolted subframe and cradles support every assembly instead of floating inside the cabinet.
    box(inside,[2.1,.065,1.22],[0,-.79,0],dark,'frame');
    for(const x of [-.76,-.34])for(const z of [-.09,.29]){box(inside,[.16,.075,.15],[x,-.73,z],paint,'drive');cyl(inside,.025,.025,[x,-.68,z],steel,'drive');}
    box(inside,[.45,.16,.41],[.18,-.68,-.04],dark,'airend');
    for(const z of [-.23,.07])box(inside,[.38,.13,.055],[.73,-.715,z],steel,'separator');
    for(const y of [-.38,.17])ring(inside,.255,.018,[.73,y,-.08],steel,'separator','y');
    for(const x of [-.91,-.1])box(inside,[.045,.51,.29],[x,.69,-.39],steel,'cooler');
    box(inside,[.08,.26,.25],[.05,.37,-.18],steel,'filter');
    plate('MOTOR',[-.55,-.12,.3],.46);plate('AIR END',[.18,.02,.28],.46);plate('OIL / AIR',[.73,.59,.19],.46);
  }else if(id==='TK-01'){
    part('wall','罐壁剖面','隐藏靠近观察者的半侧罐壁，以展示内部；不是打开正在运行的容器。');
    part('water','示意水体与液面','水体高度仅用于展示内部空间，不是实时液位读数。实时数据仍以右侧设备数据为准。');
    part('level','液位测量探杆','示意液位测量元件的安装位置，不代表已连接真实传感器。');
    part('inlet','回水导流管','回水进入水箱后经导流段进入内部，实际结构需依据设备图纸确认。');
    part('outlet','出水口与内部滤网','出水口连接外部循环水管，滤网用于说明入口防护位置，不指定滤网规格。');
    const body=original.find(o=>o.geometry?.type==='CylinderGeometry');if(body)hiddenWhenOpen.push(body);
    const halfmat=steel.clone();halfmat.side=THREE.DoubleSide;
    add(inside,new THREE.CylinderGeometry(1.05,1.05,2.15,64,1,true,Math.PI/2,Math.PI),halfmat,[0,-.02,0],'wall');
    const water=mat(0x39778b,.05,.4);water.transparent=true;water.opacity=.48;water.depthWrite=false;
    cyl(inside,.97,.75,[0,-.67,0],water,'water');
    cyl(inside,.022,1.8,[.48,.08,0],steel,'level');ring(inside,.11,.035,[.48,-.23,0],paint,'level','y');
    pipe([[0,1.07,0],[0,.64,0],[-.32,.5,0]],.13,steel,'inlet');
    cyl(inside,.25,.38,[0,-.2,.82],steel,'outlet','z');for(let i=-3;i<=3;i++)box(inside,[.42,.022,.016],[0,-.2+i*.058,.62],dark,'outlet');
  }else if(id==='HX-01'){
    part('plates','波纹换热板片','薄板叠放形成换热面积，波纹用于提高刚度和流动扰动。展示不计算实际换热效率。');
    part('gasket','板片密封垫','密封垫限定流道并隔开两侧介质，泄漏判断仍需现场压力和介质证据。');
    part('channels','冷热介质交替流道','蓝色与铜色用于区分两组流道，不表示真实温度或当前流向。');
    part('ports','板片角孔与接口','角孔对应外部接口，介质在各板片之间分配流动。');
    original.filter(o=>['plate-pack','heat-plate'].includes(o.name)).forEach(o=>hiddenWhenOpen.push(o));
    // Spaced layers remain inside the original equipment envelope.
    for(let i=0;i<6;i++){
      const z=-.4+i*.14;
      box(inside,[1.27,1.83,.025],[0,.2,z],i%2?blue:steel,'plates');
      for(let n=0;n<8;n++){const y=-.53+n*.2;const a=box(inside,[.54,.015,.025],[-.23,y,z+.02],steel,'plates');a.rotation.z=.32;const b=box(inside,[.54,.015,.025],[.23,y,z+.02],steel,'plates');b.rotation.z=-.32;}
      [-.57,.57].forEach(x=>box(inside,[.025,1.69,.035],[x,.2,z+.025],rubber,'gasket'));
      [-.64,1.04].forEach(y=>box(inside,[1.16,.025,.035],[0,y,z+.025],rubber,'gasket'));
      [[-.45,.87],[.45,.87],[-.45,-.47],[.45,-.47]].forEach(([x,y])=>ring(inside,.085,.018,[x,y,z+.035],dark,'ports'));
      box(inside,[.065,1.32,.03],[i%2?.36:-.36,.2,z+.045],i%2?warm:blue,'channels');
    }
  }else if(id==='XV-201'){
    part('seat','阀座与阀芯','阀芯与阀座之间的开度改变流通面积。此处显示结构，不作为真实阀位反馈。');
    part('stem','阀杆与填料密封','阀杆传递执行器的直线运动，填料区域限制介质沿阀杆泄漏。');
    part('actuation','气动执行器膜片与弹簧','气压作用在膜片上，与弹簧力平衡后带动阀杆，失气动作方向必须查实际型号。');
    part('feedback','定位器与位置反馈','定位器根据控制信号与反馈调节执行气压。实际阀位仍以采集信号为准。');
    original.filter(o=>['valve-body','actuator'].includes(o.name)).forEach(o=>hiddenWhenOpen.push(o));
    const half=steel.clone();half.side=THREE.DoubleSide;add(inside,new THREE.SphereGeometry(.34,36,24,Math.PI,Math.PI),half,[0,1.95,0],'seat');
    cyl(inside,.14,.045,[0,1.91,0],copper,'seat');cyl(inside,.1,.13,[0,2.01,0],steel,'seat');
    cyl(inside,.042,.59,[0,2.33,0],steel,'stem');for(let i=0;i<3;i++)ring(inside,.09,.023,[0,2.2+i*.05,0],rubber,'stem','y');
    cyl(inside,.32,.025,[0,2.69,0],rubber,'actuation');
    const pts=[];for(let i=0;i<=100;i++){const t=i/100;pts.push([Math.cos(t*Math.PI*10)*.15,2.7+t*.15,Math.sin(t*Math.PI*10)*.15]);}pipe(pts,.016,steel,'actuation');
    box(inside,[.16,.09,.035],[.35,2.4,.18],blue,'feedback');pipe([[.35,2.4,.18],[.24,2.45,.14],[.04,2.48,.05]],.012,steel,'feedback');
  }
  function setExpanded(value){expanded=value;inside.visible=value;hiddenWhenOpen.forEach(o=>o.visible=!value);permanentlyHidden.forEach(o=>o.visible=false);}
  function tick(){if(door)door.rotation.y+=((expanded?-1.85:0)-door.rotation.y)*.14;}
  setExpanded(false);
  return {root,parts,selectables,setExpanded,tick};
};
