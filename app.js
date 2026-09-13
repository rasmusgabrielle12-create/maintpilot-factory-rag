(function () {
  "use strict";

  const THREE = window.THREE;
  const D = window.DemoDomain;
  const A = window.AlarmDisposition;
  const Q = window.PointQuality;
  let dispositionUI=null;
  const testName=new URLSearchParams(location.search).get('test');
  const storagePrefix=testName!==null?'maintpilot-test:'+(testName&&testName!=='1'?testName+':':''):'';
  const localStorage={getItem:k=>window.localStorage.getItem(storagePrefix+k),setItem:(k,v)=>window.localStorage.setItem(storagePrefix+k,v)};
  let dataQuality="online",actorRole="engineer",sampledAt=Date.now();
  const loading = document.getElementById("loading");
  if (!THREE) {
    loading.textContent = "三维资源加载失败，请联网后刷新";
    return;
  }

  const scenarios = {
    bearing: {
      label: "水泵轴承温升",
      selected: "EQ-002",
      systemState: "异常运行",
      flow: 286,
      pressure: 0.46,
      states: { "EQ-001": "normal", "EQ-003": "normal", "EQ-002": "alarm", "EQ-004": "normal", "PLC-01": "normal", "TK-01": "normal", "HX-01": "normal", "XV-201": "normal" }
    },
    "low-flow": {
      label: "循环流量不足",
      selected: "XV-201",
      systemState: "降载运行",
      flow: 168,
      pressure: 0.31,
      states: { "EQ-001": "normal", "EQ-003": "warning", "EQ-002": "warning", "EQ-004": "normal", "PLC-01": "normal", "TK-01": "normal", "HX-01": "warning", "XV-201": "alarm" }
    },
    "air-low": {
      label: "仪表气压力低",
      selected: "EQ-004",
      systemState: "调节受限",
      flow: 214,
      pressure: 0.38,
      states: { "EQ-001": "normal", "EQ-003": "normal", "EQ-002": "normal", "EQ-004": "alarm", "PLC-01": "normal", "TK-01": "normal", "HX-01": "normal", "XV-201": "warning" }
    },
    normal: {
      label: "系统正常运行",
      selected: "SYS-01",
      systemState: "稳定运行",
      flow: 302,
      pressure: 0.49,
      states: { "EQ-001": "normal", "EQ-003": "normal", "EQ-002": "normal", "EQ-004": "normal", "PLC-01": "normal", "TK-01": "normal", "HX-01": "normal", "XV-201": "normal" }
    }
  };

  const components = {
    "SYS-01": { name: "循环冷却水系统", role: "动力、水路、仪表气和 PLC 数据共同构成完整闭环。", connection: ["传感器采集", "PLC 调节", "设备执行", "数据反馈"], metrics: [["循环流量", 302, "m³/h"], ["供水压力", .49, "MPa"], ["回水温度", 34.6, "°C"], ["系统效率", 92.4, "%"]] },
    "EQ-001": { name: "EQ-001 变频控制柜", role: "接收 PLC 频率指令，调节 EQ-003 电机转速。", connection: ["MCC 电源", "EQ-001 变频器", "EQ-003 电机", "EQ-002 水泵"], metrics: [["输出频率", 46.0, "Hz"], ["输出电流", 42.8, "A"], ["直流母线", 538, "V"], ["模块温度", 49.6, "°C"]] },
    "EQ-003": { name: "EQ-003 三相异步电机", role: "由变频器供电，通过联轴器直接驱动 EQ-002 水泵。", connection: ["EQ-001 变频器", "动力电缆", "EQ-003 电机", "联轴器", "EQ-002 水泵"], metrics: [["运行电流", 42.8, "A"], ["转速", 1380, "r/min"], ["轴承温度", 61.8, "°C"], ["振动 RMS", 2.6, "mm/s"]] },
    "EQ-002": { name: "EQ-002 循环水泵", role: "由 EQ-003 电机驱动，将储水箱中的冷却水送入换热器。", connection: ["储水箱", "进口过滤器", "EQ-002 水泵", "调节阀", "换热器"], metrics: [["轴承温度", 86.4, "°C"], ["振动 RMS", 5.1, "mm/s"], ["出口压力", .46, "MPa"], ["循环流量", 286, "m³/h"]], alarm: ["前端轴承温度高", "高优先级", "轴承温度和振动同步升高，PLC 已上送报警。"], ai: { title: "轴承润滑异常或轴系对中偏差", reason: "温度与振动同步升高，异常位于电机—联轴器—水泵传动链。当前水压与流量仍可维持，尚未扩散至换热器。", actions: ["确认润滑状态与运行负荷", "测量泵端振动频谱", "停机检查联轴器对中和轴承游隙"], evidence: "YS-250 轴承高温处置卡、传动链振动决策树、近 30 分钟趋势" } },
    "EQ-004": { name: "EQ-004 螺杆空压机", role: "经储气罐和过滤减压组件，为 XV-201 气动调节阀提供仪表气。", connection: ["EQ-004 空压机", "储气罐", "过滤减压", "XV-201 气动阀"], metrics: [["排气压力", .72, "MPa"], ["排气温度", 92.4, "°C"], ["储气压力", .68, "MPa"], ["运行电流", 118, "A"]], alarm: ["仪表气压力低", "高优先级", "储气压力不足，气动阀开度调节可能受限。"], ai: { title: "空压机供气能力下降", reason: "排气压力下降导致储气罐压力不足，XV-201 阀位反馈开始偏离 PLC 指令，已经影响循环水调节能力。", actions: ["检查泄漏、进气过滤器和卸载阀", "核对储气罐排水和压力传感器", "将气动阀切至安全开度并观察流量"], evidence: "GA75 低压处置卡、气动阀联锁逻辑、储气压力趋势" } },
    "PLC-01": { name: "PLC-01 控制柜", role: "采集压力、流量、温度、振动和电流，并向变频器与气动阀发送调节指令。", connection: ["现场传感器", "PLC-01", "变频器 / 气动阀", "设备反馈"], metrics: [["采集点数", 24, "点"], ["扫描周期", 50, "ms"], ["通信质量", 99.8, "%"], ["活动联锁", 0, "项"]] },
    "TK-01": { name: "TK-01 储水箱", role: "储存循环冷却水，并接收换热后的回水。", connection: ["换热器回水", "TK-01 水箱", "进口过滤器", "EQ-002 水泵"], metrics: [["液位", 72, "%"], ["水温", 28.6, "°C"], ["补水阀位", 18, "%"], ["水质电导率", 520, "μS/cm"]] },
    "HX-01": { name: "HX-01 板式换热器", role: "模拟生产负荷，将设备产生的热量传递给循环水。", connection: ["水泵供水", "气动调节阀", "HX-01 换热器", "回水管", "储水箱"], metrics: [["进口温度", 28.7, "°C"], ["出口温度", 34.6, "°C"], ["压差", .08, "MPa"], ["换热负荷", 680, "kW"]] },
    "XV-201": { name: "XV-201 气动调节阀", role: "PLC 根据流量反馈调节阀门开度，执行机构由空压机提供仪表气。", connection: ["PLC 控制", "阀门动作", "流量变化", "PLC 反馈"], metrics: [["指令开度", 68, "%"], ["反馈开度", 67.6, "%"], ["仪表气压力", .62, "MPa"], ["循环流量", 286, "m³/h"]], alarm: ["阀门开度异常", "高优先级", "阀位反馈与 PLC 指令偏差扩大，循环流量持续下降。"], ai: { title: "阀门卡涩或执行机构供气异常", reason: "阀位反馈未跟随 PLC 指令，且下游流量下降。需要同时核查机械卡涩和仪表气压力。", actions: ["核对阀位指令与现场反馈", "检查过滤减压阀和执行机构气路", "执行小幅开关测试确认阀杆动作"], evidence: "XV-201 阀门诊断卡、PLC 阀位趋势、流量计反馈" } }
  };


  // Scenario measurements, part locations and advice share one source.
  const faultProfiles = {
    bearing: {id:"EQ-002",part:"泵端轴承",point:[-1.87,0,.45],size:[.85,.85,.85],metric:"轴承温度",threshold:"高于 80 °C",values:{"轴承温度":86.4,"振动 RMS":5.1},checks:["轴承温度","振动 RMS"],title:"泵端轴承温度高",reason:"泵端温度与振动同步升高，需检查润滑、轴承及对中。",actions:["核对温度和振动测点","按现场规程停机隔离后检查润滑与轴承","维修后复测温度和振动"]},
    "low-flow": {id:"XV-201",part:"阀门定位器及执行机构",point:[.92,2.65,.5],size:[1.1,.85,.95],metric:"阀位偏差",threshold:"大于 10 %",values:{"指令开度":68,"反馈开度":45},checks:["指令开度","反馈开度"],title:"阀位跟随异常",reason:"指令开度 68%，反馈仅 45%，循环流量下降；需要核对定位器、气源和阀杆动作。",actions:["核对指令与反馈开度","检查定位器气源及接头","按现场规程检查阀杆动作并复测"]},
    "air-low": {id:"EQ-004",part:"空压机排气接头",point:[5.53,1.43,2.27],size:[.65,.65,.65],metric:"排气压力",threshold:"低于 0.60 MPa",values:{"排气压力":.51,"储气压力":.43},checks:["排气压力","储气压力"],title:"仪表气供气压力低",reason:"排气与储气压力偏低，可能影响气动阀动作；需检查泄漏、过滤器与加载状态。",actions:["检查供气压力与加载状态","按隔离规程检查泄漏及过滤器","恢复后复测储气压力与阀位"]},
    "vfd-hot": {id:"EQ-001",part:"控制柜散热口",point:[-4.9,-.48,2.89],size:[1.35,.4,.35],metric:"模块温度",threshold:"高于 75 °C",values:{"模块温度":83.2},checks:["模块温度","输出电流"],title:"变频器模块过热",reason:"模块温度偏高，需核对柜内通风、过滤网和风机状态。",actions:["核对模块温度与负载","由电气人员按停电规程检查散热系统","清理或维修后复测温度"]},
    "motor-vibration": {id:"EQ-003",part:"电机驱动端轴承",point:[-.98,0,.45],size:[.42,1.25,1.25],metric:"振动 RMS",threshold:"高于 4.5 mm/s",values:{"振动 RMS":6.3,"轴承温度":76.8},checks:["振动 RMS","轴承温度"],title:"电机驱动端振动高",reason:"驱动端振动偏高，需检查底座紧固、对中和轴承，不能仅凭振动值确定原因。",actions:["核对振动测点与负载","停机隔离后检查底座和联轴器对中","复测振动与轴承温度"]},
    "tank-low": {id:"TK-01",part:"水箱液位计",point:[-4.18,0,-2.05],size:[.42,1.85,.42],metric:"液位",threshold:"低于 25 %",values:{"液位":18,"补水阀位":100},checks:["液位","补水阀位"],title:"储水箱液位低",reason:"液位低于演示下限，可能影响水泵吸入；需核实现场液位及补水是否正常。",actions:["核实液位计与现场液位","检查补水管路和阀门","按低液位保护规程处理并复测"]},
    "hx-pressure": {id:"HX-01",part:"换热器板片流道",point:[4.85,.2,-2.05],size:[1.65,2.4,1.15],metric:"压差",threshold:"高于 0.15 MPa",values:{"压差":.21,"出口温度":40.2,"换热负荷":450},checks:["压差","出口温度"],title:"换热器压差高",reason:"压差升高且换热表现下降，需核查流量、阀位和结垢堵塞，不能直接认定板片堵塞。",actions:["核对进出口压力与流量","检查过滤器和阀位","按隔离泄压规程检查并复测"]},
    "plc-comms": {id:"PLC-01",part:"PLC 通信接口",point:[-2.91,.3,3.04],size:[.42,.55,.35],metric:"通信质量",threshold:"低于 95 %",values:{"通信质量":72,"扫描周期":180},checks:["通信质量","扫描周期"],title:"PLC 通信质量下降",reason:"通信质量下降，部分现场数据可能延迟；请先核对链路，不应直接据此认定机械故障。",actions:["检查交换机端口与通信线缆","核对 PLC 通信诊断和采集时间","恢复链路后重新采集确认"]}
  };

  Object.assign(faultProfiles,{
    "pump-seal":{id:"EQ-002",part:"水泵机械密封",point:[-1.9,-.2,.7],size:[.65,.65,.65],metric:"泄漏量",threshold:"高于 10 mL/min",values:{"泄漏量":48},checks:["泄漏量","出口压力"],title:"水泵密封泄漏",reason:"密封测点泄漏量偏高，需现场确认密封和冲洗状态。",actions:["核实泄漏测点及现场情况","按停机隔离规程检查密封","维修后复测泄漏量及压力"]},
    "motor-current":{id:"EQ-003",part:"电机接线盒",point:[-.2,.8,.45],size:[.8,.55,.7],metric:"运行电流",threshold:"高于 55 A",values:{"运行电流":64},checks:["运行电流","轴承温度"],title:"电机电流偏高",reason:"电流超出演示阈值，需核对负载与供电情况。",actions:["核对三相电流和运行负载","按停电规程检查接线及传动阻力","排除异常后带载复测"]},
    "air-hot":{id:"EQ-004",part:"空压机冷却器",point:[4.21,.88,2.94],size:[.95,.75,.35],metric:"排气温度",threshold:"高于 105 °C",values:{"排气温度":112},checks:["排气温度","排气压力"],title:"空压机排气温度高",reason:"排气温度偏高，需检查冷却器、通风及润滑状态。",actions:["核实排气温度与运行负载","按停机冷却规程检查散热系统","恢复后复测排气温度"]},
    "tank-hot":{id:"TK-01",part:"水箱温度测点",point:[-4.48,1.49,-2.25],size:[.5,.5,.5],metric:"水温",threshold:"高于 38 °C",values:{"水温":42.6},checks:["水温","液位"],title:"循环水箱水温高",reason:"水温偏高，需核对回水温度、冷却能力与生产负荷。",actions:["核实温度测点","检查换热与循环状态","调整后连续观察水温"]},
    "valve-air":{id:"XV-201",part:"阀门过滤减压器",point:[1.1,2.35,.85],size:[.4,.7,.4],metric:"仪表气压力",threshold:"低于 0.50 MPa",values:{"仪表气压力":.38,"反馈开度":51},checks:["仪表气压力","反馈开度"],title:"阀门执行气压低",reason:"执行机构气压偏低，需核查上游供气与过滤减压器。",actions:["核对上游供气及阀前压力","检查过滤减压器和接头","恢复后复测阀位跟随"]},
    "hx-temperature":{id:"HX-01",part:"换热器出水口",point:[5.37,-.35,-1.23],size:[.6,.6,.6],metric:"出口温度",threshold:"高于 39 °C",values:{"出口温度":43.2,"换热负荷":420},checks:["出口温度","压差"],title:"换热器出口温度高",reason:"出口温度偏高，需核查热负荷、流量和换热性能。",actions:["核实进出口温度","检查循环流量及阀位","处理后复测温差与压差"]}
  });
  const multiPresets={
    "multi-water":{label:"同时报警 · 密封＋液位＋换热器",keys:["pump-seal","tank-low","hx-pressure"]},
    "multi-drive":{label:"同时报警 · 电机振动＋电流＋变频柜",keys:["motor-vibration","motor-current","vfd-hot"]},
    "multi-air":{label:"同时报警 · 高温＋低压＋阀门",keys:["air-hot","air-low","valve-air"]},
    "multi-wide":{label:"同时报警 · 水泵＋电机＋气源＋PLC",keys:["bearing","motor-current","air-hot","plc-comms"]}
  };

  Object.entries(faultProfiles).forEach(([key,p])=>{
    if(!scenarios[key])scenarios[key]={label:p.title,selected:p.id,flow:key==="tank-low"?190:key==="hx-pressure"?220:302,pressure:.49,states:{...scenarios.normal.states,[p.id]:"alarm"}};
  });

  // Local demo acquisition topology, not real PLC addresses. System cards reuse
  // source points, so one reading has the same quality everywhere it is shown.
  const availableByDevice=Object.fromEntries(Object.keys(components).map(id=>[id,resolvedMetrics(id).map(m=>m[0])]));
  const pointSources={
    "SYS-01::循环流量":["EQ-002","循环流量"],"SYS-01::供水压力":["EQ-002","出口压力"],
    "SYS-01::回水温度":["HX-01","出口温度"],"XV-201::循环流量":["EQ-002","循环流量"]
  };
  const channelsByPoint=Object.fromEntries(Object.entries(availableByDevice).flatMap(([id,names])=>names.map(name=>[id+"::"+name,(pointSources[id+"::"+name]?.[0]||id)+"-io"])));
  function qualityScope(event){
    const p=faultProfiles[event.key],metrics=availableByDevice[p.id].filter(name=>!pointSources[p.id+"::"+name]);
    const affectedMetrics=Q.affectedMetrics(event,p,metrics);
    const channels=[...new Set(metrics.map(name=>channelsByPoint[p.id+"::"+name]))].map(id=>({id,label:(components[id.slice(0,-3)]?.name||id)+" · 模拟采集通道",metrics:Object.entries(channelsByPoint).filter(([,c])=>c===id).map(([point])=>{const [deviceId,metric]=point.split("::");return {deviceId,metric};})}));
    const validChannels=event.disposition?.affectedChannels?.filter(id=>channels.some(c=>c.id===id));
    return {metrics,channels,affectedMetrics,affectedChannels:validChannels?.length?validChannels:[channelsByPoint[p.id+"::"+affectedMetrics[0]]]};
  }
  function metricQuality(id,metric){
    const [deviceId,name]=pointSources[id+"::"+metric]||[id,metric];
    return Q.qualityFor({deviceId,metric:name,events:state.events,profiles:faultProfiles,availableByDevice,channelsByPoint,baseQuality:dataQuality});
  }
  function combinedQuality(qualities){return qualities.includes("offline")?"offline":qualities.includes("stale")?"stale":qualities.includes("untrusted")?"untrusted":"online";}
  function effectiveQuality(id=state.selected){return combinedQuality((availableByDevice[id]||[]).map(name=>metricQuality(id,name)));}
  function requiredMetrics(key){return [...new Set((D.limits[key]||[]).flatMap(([name])=>name==="阀位偏差"?["指令开度","反馈开度"]:[name]))];}
  function eventQuality(event){const p=faultProfiles[event?.key];return p?combinedQuality(requiredMetrics(event.key).map(name=>metricQuality(p.id,name))):"offline";}
  function qualityLabel(quality){return {online:"有效",offline:"采集离线",stale:"数据过期",untrusted:"待校验"}[quality]||"数据缺失";}
  function invalidMetricSummary(id){return availableByDevice[id].filter(name=>metricQuality(id,name)!=="online").map(name=>name+"："+qualityLabel(metricQuality(id,name))).join("；");}
  function metricAbnormal(id,name){
    return state.events.some(e=>faultProfiles[e.key].id===id&&D.check(e.key,liveMetrics(id)).rows.some(r=>(r.name===name||r.name==="阀位偏差"&&["指令开度","反馈开度"].includes(name))&&Number.isFinite(r.value)&&(r.op==="<="?r.value>r.limit:r.value<r.limit)));
  }
  function followUpPending(event){
    const effect=Q.reasonEffect(event);
    if(effect==="none")return false;
    if(effect==="rule")return event.disposition.followUp?.status!=="recorded"||A.rawSignalActive(event);
    return event.disposition.followUp?.status!=="verified"||A.rawSignalActive(event);
  }
  function qualitySummary(event){
    if(event?.disposition?.status!=="closed")return "原始信号与核查依据保留。";
    const scope=qualityScope(event),effect=Q.reasonEffect(event);
    if(effect==="none")return "重复上报已结案；有效读数及其他报警保留。";
    if(effect==="rule")return event.disposition.followUp?.status==="recorded"?"核查已记录，规则未下发。":"阈值规则待核查，读数仍有效。";
    if(!followUpPending(event)){
      const stillInvalid=effect==="communication"?scope.channels.filter(c=>scope.affectedChannels.includes(c.id)).some(c=>c.metrics.some(p=>metricQuality(p.deviceId,p.metric)!=="online")):scope.affectedMetrics.some(name=>metricQuality(faultProfiles[event.key].id,name)!=="online");
      return stillInvalid?"本次校验已记录，同范围仍有其他采集问题或待校验记录。":"本次校验已通过；不代表整台设备无其他异常。";
    }
    return effect==="communication"?"所选采集通道待校验，其他通道继续显示。":scope.affectedMetrics.join("、")+"待校验，其他有效读数继续显示。";
  }

  function orderForEvent(event){
    if(!event)return null;
    return Object.values(state.orders).find(o=>o.eventId===event.eventId||(!o.eventId&&event.legacy&&o.scenario===event.key))||null;
  }
  function rawEvents(){return state.events.filter(A.rawSignalActive);}
  function unresolvedEvents(){return rawEvents().filter(e=>e.disposition?.status!=="closed").sort((a,b)=>(D.risk[a.key]||3)-(D.risk[b.key]||3)||(a.startedAt||0)-(b.startedAt||0));}
  function attentionEvents(){return state.events.filter(e=>A.needsAttention(e)||followUpPending(e)).sort((a,b)=>Number(followUpPending(a))-Number(followUpPending(b))||(D.risk[a.key]||3)-(D.risk[b.key]||3)||(a.startedAt||0)-(b.startedAt||0));}
  function audit(order,action){(order.audit ||= []).push({at:new Date().toISOString(),role:actorRole,action});}
  function sampleOrder(order){const key=order.faultKey||order.scenario;return D.check(key,liveMetrics(order.componentId),state.events.some(e=>e.eventId===order.eventId)?combinedQuality(requiredMetrics(key).map(name=>metricQuality(order.componentId,name))):"offline");}
  function selectedEvent(id=state.selected){
    return state.events.find(e=>e.eventId===state.selectedEventId&&faultProfiles[e.key].id===id)
      ||attentionEvents().find(e=>faultProfiles[e.key].id===id)||state.events.find(e=>faultProfiles[e.key].id===id);
  }
  function selectedProfile(id=state.selected){const event=selectedEvent(id);return event?faultProfiles[event.key]:null;}
  function currentOrder(id=state.selected){return orderForEvent(selectedEvent(id));}
  function chooseAlarm(eventId){
    const event=state.events.find(e=>e.eventId===eventId);if(!event)return;
    state.selectedEventId=eventId;selectComponent(faultProfiles[event.key].id,true);renderAlarmList();
  }
  function alarmListLabel(e){const o=orderForEvent(e);return followUpPending(e)?Q.reasonEffect(e)==="rule"?"误报结案 · 规则待核查":"误报结案 · 局部待校验":o?o.status:e.disposition?dispositionUI?.stateLabel(e)||"待核查":"待调查";}
  function updateObservationLabels(){
    $("active-alarm-list").querySelectorAll("[data-alarm-event]").forEach(button=>{const event=state.events.find(e=>e.eventId===button.dataset.alarmEvent);if(event)button.querySelector("small").textContent=alarmListLabel(event);});
  }
  function renderAlarmList(){
    const active=attentionEvents(),list=document.getElementById("active-alarm-list");
    localStorage.setItem("maintpilot-demo-active-events",JSON.stringify({events:state.events,scenario:state.scenario,selectedEventId:state.selectedEventId}));
    persistSnapshot();document.getElementById("active-alarm-count").textContent=active.length;
    dispositionUI?.renderRecords();
    list.innerHTML=active.length?active.map(e=>{
      const p=faultProfiles[e.key],label=alarmListLabel(e);
      return '<button class="alarm-list-item '+(followUpPending(e)?'untrusted ':'')+(e.eventId===state.selectedEventId?'selected':'')+'" data-alarm-event="'+e.eventId+'"><strong>P'+D.risk[e.key]+' · '+p.title+'</strong><span>'+p.id+' · '+p.part+'</span><small>'+escapeHtml(label)+'</small></button>';
    }).join(""):'<p class="alarm-list-empty">当前没有活动报警</p>';
    list.querySelectorAll("[data-alarm-event]").forEach(btn=>btn.addEventListener("click",()=>chooseAlarm(btn.dataset.alarmEvent)));
  }
  function liveMetrics(id) {
    let values=D.merge(resolvedMetrics(id),rawEvents().map(e=>faultProfiles[e.key]).filter(p=>p.id===id));
    const scenario=currentScenario();
    return values.map(m=>{
      const source=pointSources[id+"::"+m[0]];
      const sourceValue=source?liveMetrics(source[0]).find(row=>row[0]===source[1])?.[1]:m[1];
      return [m[0],m[0]==="循环流量"?scenario.flow:["出口压力","供水压力"].includes(m[0])?scenario.pressure:sourceValue,m[2]];
    });
  }
  function adviceFor(id) {
    const p=selectedProfile(id);
    if(p&&p.id===id)return {title:p.title+"：待现场确认原因",reason:p.reason,actions:p.actions,evidence:"本地模拟数据与演示处置规则（未调用模型或检索真实知识库）"};
    return {title:"关联设备参数预警",reason:"当前设备受到回路异常影响，需先核查报警源，再确认是否存在独立故障。",actions:["核对当前数据与报警源","现场确认后再决定是否维修"],evidence:"本地模拟场景"};
  }

  let archivedOrders=[];
  try {archivedOrders=JSON.parse(localStorage.getItem("maintpilot-demo-order-archive")||"[]");if(!Array.isArray(archivedOrders))archivedOrders=[];} catch(_){archivedOrders=[];}
  let savedOrders = {};
  try { savedOrders = JSON.parse(localStorage.getItem("maintpilot-demo-orders") || "{}"); } catch (_) { savedOrders = {}; }
  Object.values(savedOrders).forEach((order) => {
    order.statusKey = order.statusKey || (order.status === "已完成" ? "completed" : "pending");
    order.status = order.status || "待工程师接单";
    order.title = order.title || `${order.device || "设备"}｜${order.fault || "异常维修"}`;
    order.assignee = order.assignee || "机械维修工程师";
    order.due = order.due || "4 小时内";
    order.createdAt = order.createdAt || "演示数据";
  });
  const state = { scenario: "bearing", selected: "EQ-002", tick: 0, focus: "all", aiRunning: false, aiDone: null, orders: savedOrders, verifying: false, events:[{key:"bearing",eventId:"legacy-bearing",legacy:true}],selectedEventId:"legacy-bearing" };
  try {
    const restored=JSON.parse(localStorage.getItem("maintpilot-demo-active-events")||"null");
    if(restored&&Array.isArray(restored.events)){
      state.events=restored.events.filter(e=>faultProfiles[e.key]&&typeof e.eventId==="string");
      state.scenario=restored.scenario||"custom";state.selectedEventId=restored.selectedEventId;
      state.selected=faultProfiles[state.events.find(e=>e.eventId===state.selectedEventId)?.key]?.id||"SYS-01";
    }
  } catch(_){}
  // Single snapshot preserves legacy storage and avoids partial multi-key saves.
  try{
    const snapshot=JSON.parse(localStorage.getItem("maintpilot-demo-snapshot")||"null");
    if(snapshot?.version===2){state.orders=snapshot.orders;state.events=snapshot.events.filter(e=>faultProfiles[e.key]);archivedOrders=snapshot.archive||[];state.scenario=snapshot.scenario;state.selectedEventId=snapshot.selectedEventId;state.selected=faultProfiles[state.events.find(e=>e.eventId===state.selectedEventId)?.key]?.id||"SYS-01";}
  }catch(_){}
  state.events.forEach(e=>{e.startedAt ||= Date.now();
    if(!e.signalVersion && orderForEvent(e)?.statusKey==="completed" && !orderForEvent(e)?.verificationOutcome){e.signal="recovered";e.migrationNote="沿用旧版演示恢复状态，非重新采集";}
    e.signal ||= "fault";e.signalVersion=2;
  });
  Object.values(state.orders).forEach(o=>{if(o.statusKey==="verifying"){o.statusKey="in_progress";o.status="维修处理中";o.verificationOutcome="unknown";}});
  function persistSnapshot(){
    try{localStorage.setItem("maintpilot-demo-snapshot",JSON.stringify({version:2,orders:state.orders,events:state.events,archive:archivedOrders,scenario:state.scenario,selectedEventId:state.selectedEventId}));}
    catch(_){showToast("本地存储失败，请勿关闭页面；本次更改尚未保存");return false;}
    return true;
  }
  const $ = (id) => document.getElementById(id);
  const els = { scenario: $("scenario-select"), systemState: $("system-state"), headerFlow: $("header-flow"), headerPressure: $("header-pressure"), headerLatency: $("header-latency"), waterLoopState: $("water-loop-state"), sceneTitle: $("scene-title"), labels: $("labels"), stage: $("stage"), detailName: $("detail-name"), detailStatus: $("detail-status"), detailRole: $("detail-role"), connectionPath: $("connection-path"), metricGrid: $("metric-grid"), alarmCard: $("alarm-card"), alarmTitle: $("alarm-title"), alarmLevel: $("alarm-level"), alarmDescription: $("alarm-description"), updated: $("updated-time"), result: $("agent-result"), runAgent: $("run-agent"), createOrder: $("create-order"), toast: $("toast"), trendCaption: $("trend-caption"), trendLabelA: $("trend-label-a"), trendLabelB: $("trend-label-b"), trendAreaA: $("trend-area-a"), trendLineA: $("trend-line-a"), trendLineB: $("trend-line-b"), trendDotA: $("trend-dot-a"), trendDotB: $("trend-dot-b"), orderDialog: $("order-dialog"), orderDialogKicker: $("order-dialog-kicker"), orderDialogTitle: $("order-dialog-title"), orderPreview: $("order-preview"), orderDetail: $("order-detail"), orderPreviewActions: $("order-preview-actions"), orderDetailActions: $("order-detail-actions"), orderTitleInput: $("order-title-input"), previewDevice: $("preview-device"), previewFault: $("preview-fault"), previewActions: $("preview-actions"), prioritySelect: $("order-priority-select"), assigneeSelect: $("order-assignee-select"), dueSelect: $("order-due-select"), orderNumber: $("order-number"), orderDevice: $("order-device"), orderFault: $("order-fault"), orderPriority: $("order-priority"), orderAssignee: $("order-assignee"), orderDue: $("order-due"), orderCreatedAt: $("order-created-at"), orderActions: $("order-actions"), operationRole: $("operation-role"), repairEditor: $("repair-editor"), repairSummary: $("repair-summary"), summaryCause: $("summary-cause"), summaryParts: $("summary-parts"), summaryRecord: $("summary-record"), actualCause: $("actual-cause"), repairRecord: $("repair-record"), replacementParts: $("replacement-parts"), verificationCard: $("verification-card"), verificationTime: $("verification-time"), verificationResult: $("verification-result"), verificationMetrics: $("verification-metrics"), verificationNote: $("verification-note"), approvalCard: $("approval-card"), approvalNote: $("approval-note"), orderProgress: $("order-progress"), orderSecondary: $("order-secondary-action"), orderPrimary: $("order-primary-action") };
  Object.assign(els, { monitorPage: $("monitor-page"), historyPage: $("history-page"), historyCount: $("history-count"), historyTotal: $("history-total"), historyCompleted: $("history-completed"), historyActive: $("history-active"), historyBody: $("history-table-body"), historyEmpty: $("history-empty"), historySearch: $("history-search"), historyStatusFilter: $("history-status-filter"), historyDeviceFilter: $("history-device-filter"), fullSystemState: $("full-system-state"), contextCard: $("context-card"), contextTitle: $("context-title"), contextDescription: $("context-description"), goToAlarm: $("go-to-alarm") });

  function currentScenario() {
    const states={...scenarios.normal.states};let flow=302,pressure=.49;
    // Disposition never changes simulated process measurements.
    for(const event of rawEvents()){const s=scenarios[event.key];flow=Math.min(flow,s.flow);pressure=Math.min(pressure,s.pressure);}
    for(const event of unresolvedEvents()){
      const p=faultProfiles[event.key],s=scenarios[event.key];
      for(const [id,status] of Object.entries(s.states)){if(status==="alarm"||status==="warning"&&states[id]!=="alarm")states[id]=status;}
      states[p.id]="alarm";
    }
    return {states,flow,pressure,selected:faultProfiles[(unresolvedEvents()[0]||attentionEvents()[0])?.key]?.id||"SYS-01"};
  }
  function scenarioResolved(){return unresolvedEvents().length===0;}
  function componentState(id){
    const status=currentScenario().states[id];
    if(status==="alarm")return "alarm";
    if(effectiveQuality(id)!=="online")return "unknown";
    // Valid readings do not imply healthy equipment when a rule remains open,
    // or a duplicate closure still has out-of-range source measurements.
    if(state.events.some(e=>faultProfiles[e.key].id===id&&e.disposition?.status==="closed"&&(followUpPending(e)||A.rawSignalActive(e)&&D.check(e.key,liveMetrics(id)).status==="fail")))return "warning";
    return status||"normal";
  }
  function statusText(value) { return { normal:"正常",warning:"预警",alarm:"报警",unknown:"数据未知" }[value] || "正常"; }
  function metricValue(value, index) { return typeof value === "number" ? (value===0?0:Math.max(0,value + Math.sin(state.tick * .7 + index) * Math.max(Math.abs(value) * .0018, .0001))) : value; }
  function formatValue(value) { if (Math.abs(value) >= 100) return value.toFixed(0); if (Math.abs(value) >= 10) return value.toFixed(1); return value.toFixed(2); }

  const trend = { key: "", a: [], b: [] };

  function resolvedMetrics(id) {
    const values = {
      "EQ-002": [["轴承温度", 62.4, "°C"], ["振动 RMS", 2.3, "mm/s"], ["出口压力", .49, "MPa"], ["循环流量", 302, "m³/h"]],
      "XV-201": [["指令开度", 70, "%"], ["反馈开度", 69.6, "%"], ["仪表气压力", .68, "MPa"], ["循环流量", 302, "m³/h"]],
      "EQ-004": [["排气压力", .72, "MPa"], ["排气温度", 88.6, "°C"], ["储气压力", .68, "MPa"], ["运行电流", 112, "A"]]
    };
    const result=(values[id] || (components[id] && components[id].metrics) || components["SYS-01"].metrics).map(m=>[...m]);
    if(id==="EQ-002")result.push(["泄漏量",0,"mL/min"]);
    return result;
  }

  function trendConfig() {
    const metrics=liveMetrics(state.selected),p=selectedProfile();
    const chosen=p&&p.id===state.selected?p.checks.map(name=>metrics.find(m=>m[0]===name)):metrics.slice(0,2);
    return chosen.map(m=>({label:m[0],value:Number(m[1]),unit:m[2]}));
  }

  function seedTrend() {
    const key = `${state.selectedEventId}:${state.selected}`;
    if (trend.key === key) return;
    trend.key = key;
    const config = trendConfig();
    const isFault = componentState(state.selected) !== "normal";
    trend.a = Array.from({ length: 30 }, (_, index) => config[0].value * (1 + Math.sin(index * .42) * .006 + (isFault ? (index - 29) * .0025 : 0)));
    trend.b = Array.from({ length: 30 }, (_, index) => config[1].value * (1 + Math.cos(index * .37) * .01 + (isFault ? (index - 29) * .0032 : 0)));
  }

  function trendPath(values) {
    const low = Math.min(...values), high = Math.max(...values), pad = Math.max((high - low) * .22, Math.abs(high) * .008, .01);
    return values.map((value, index) => {
      const x = values.length===1?320:index / (values.length - 1) * 320;
      const y = 78 - (value - (low - pad)) / (high - low + pad * 2) * 64;
      return { x, y };
    });
  }

  function renderTrend() {
    seedTrend();
    const config = trendConfig();
    const line = (points) => points.map((point, index) => `${index ? "L" : "M"}${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(" ");
    ["a","b"].forEach((series,index)=>{
      const c=config[index],quality=metricQuality(state.selected,c.label),valid=quality==="online"&&Number.isFinite(c.value);
      if(!valid)trend[series]=[];
      else if(!trend[series].length)trend[series]=[c.value]; // New samples only; no bridging an invalid interval.
      const points=valid?trendPath(trend[series]):[],path=index?els.trendLineB:els.trendLineA,dot=index?els.trendDotB:els.trendDotA,label=index?els.trendLabelB:els.trendLabelA;
      path.setAttribute("d",line(points));dot.style.display=valid?"":"none";
      if(valid){dot.setAttribute("cx",points.at(-1).x);dot.setAttribute("cy",points.at(-1).y);}
      label.textContent=c.label+(valid?" "+formatValue(trend[series].at(-1))+" "+c.unit:" · "+qualityLabel(quality));
      if(!index)els.trendAreaA.setAttribute("d",points.length>1?`${line(points)} L320,86 L0,86 Z`:"");
    });
    els.trendCaption.textContent = `${config[0].label} / ${config[1].label}`;
  }

  function advanceTrend() {
    seedTrend();
    const config = trendConfig();
    const isFault = componentState(state.selected) !== "normal";
    ["a","b"].forEach((series,index)=>{
      if(metricQuality(state.selected,config[index].label)!=="online"){trend[series]=[];return;}
      trend[series].push(config[index].value*(1+Math.sin(state.tick*(index?.61:.73))*.005+(isFault?.003:0)));
      if(trend[series].length>30)trend[series].shift();
    });
    renderTrend();
  }

  function scenarioAlarm(component) {
    const status = componentState(state.selected);
    if(status==="unknown")return [dataQuality==="online"?"测点数据待核实":"采集不可用","按测点校验",invalidMetricSummary(state.selected)+"。不据此判定整机正常。"];
    if(selectedEvent()?.disposition?.status==="closed")return ["误报已结案",status==="normal"?"记录保留":"仍需关注",qualitySummary(selectedEvent())];
    if (status === "normal") return ["设备运行正常", "无需处理", "当前数据处于演示阈值范围内，闭环控制保持稳定。"];
    const profile=selectedProfile();
    if(profile&&profile.id===state.selected)return [profile.title,"需要处理",profile.part+" · "+profile.metric+" "+profile.threshold+"（演示阈值）。"+profile.reason];
    if (state.scenario === "air-low" && state.selected === "EQ-004") return component.alarm;
    if (state.scenario === "bearing" && state.selected === "EQ-002") return component.alarm;
    return [status === "alarm" ? "关联设备异常" : "运行参数预警", status === "alarm" ? "需要处理" : "持续关注", "该设备受到当前异常场景影响，需要结合上下游数据继续判断。"];
  }

  function alarmSourceId(){return currentScenario().selected==="SYS-01"?null:currentScenario().selected;}

  const investigationResults=new Map();
  function investigationKey(){
    return JSON.stringify([state.selected,selectedEvent()?.eventId,availableByDevice[state.selected].map(name=>metricQuality(state.selected,name)),liveMetrics(state.selected),unresolvedEvents().map(e=>e.eventId)]);
  }
  function canInvestigate(){const e=selectedEvent();return Boolean(e&&!["closed","pending_review"].includes(e.disposition?.status));}
  function canCreateOrder(){
    const event=selectedEvent();
    return Boolean(actorRole==="engineer"&&canInvestigate()&&event.signal!=="recovered"&&eventQuality(event)==="online");
  }
  function syncOrderAction(existing){
    els.createOrder.hidden=!existing&&selectedEvent()?.disposition?.status==="closed";
    els.createOrder.parentElement.classList.add("single");
    els.createOrder.disabled=!existing&&(!canInvestigate()||investigationResults.has(investigationKey())&&!canCreateOrder());
    els.createOrder.textContent=existing?"查看工单":selectedEvent()?.disposition?.status==="pending_review"?"等待误报复核":investigationResults.has(investigationKey())?"生成维修工单":"AI 调查（模拟）";
    dispositionUI?.syncActions();
  }
  function resetAgent(){
    const existing=currentOrder();
    if(existing){
      els.result.textContent="已关联工单 "+existing.number+"，当前状态："+existing.status+"。";
    }else if(canInvestigate()&&investigationResults.has(investigationKey())){
      els.result.innerHTML=investigationResults.get(investigationKey());
    }else{
      els.result.textContent=selectedEvent()?.disposition?.status==="closed"?qualitySummary(selectedEvent()):selectedEvent()?.disposition?.status==="pending_review"?"误报说明已提交，等待主管复核；原始报警保留。":canInvestigate()?"先调查，再由工程师选择维修、误报或继续观察。采集异常时只提示证据不足，不判定设备正常。":"当前无可调查的报警。";
    }
    syncOrderAction(existing);
  }

  function renderDetail() {
    const component = components[state.selected] || components["SYS-01"];
    const status = componentState(state.selected);
    const alarm = scenarioAlarm(component);
    els.detailName.textContent = component.name;
    els.detailRole.textContent = component.role;
    els.detailStatus.textContent = statusText(status);
    els.detailStatus.className = `status ${status}`;
    els.connectionPath.innerHTML = `<div class="connection-flow">${component.connection.map((item, index) => `${index ? "<i>→</i>" : ""}<span>${item}</span>`).join("")}</div>`;
    const metrics = liveMetrics(state.selected);
    els.metricGrid.innerHTML = metrics.map((metric, index) => {
      const quality=metricQuality(state.selected,metric[0]),valid=quality==="online"&&Number.isFinite(metric[1]);
      const severity=!valid?"unknown":metricAbnormal(state.selected,metric[0])?"alarm":"";
      return `<div class="metric ${severity}" data-metric="${escapeHtml(metric[0])}" data-quality="${quality}"><span>${metric[0]}</span><strong>${valid?formatValue(metric[1])+" <small>"+metric[2]+"</small>":"— <small>"+qualityLabel(quality)+"</small>"}</strong></div>`;
    }).join("");
    els.alarmCard.className = `alarm-card ${status}`;
    els.alarmTitle.textContent = alarm[0];
    els.alarmLevel.textContent = alarm[1];
    els.alarmDescription.textContent = alarm[2];
    const validCount=metrics.filter(m=>metricQuality(state.selected,m[0])==="online").length;
    els.updated.textContent=validCount===metrics.length?"模拟 · "+new Date(sampledAt).toLocaleTimeString("zh-CN"):validCount?validCount+" / "+metrics.length+" 项有效":"采集不可用";
    const event=selectedEvent(),order=currentOrder();
    $("task-summary").textContent=order?"下一步："+orderMeta(order.statusKey).subtitle:effectiveQuality()!=="online"?"仅暂停无效测点，其余数据可继续核查":event?.signal==="recovered"?"信号已恢复；结单仍需复测与验收":event?"下一步：调查后选择维修、误报或观察":"当前无本设备报警";
    $("signal-state").value=event?.signal==="recovered"?"recovered":"fault";
    $("signal-state").disabled=!event;$("signal-target").textContent=event?faultProfiles[event.key].title:"未选中报警";
    const sourceId = alarmSourceId();
    const showContext = Boolean(sourceId && sourceId !== state.selected && status === "normal");
    els.contextCard.hidden = !showContext;
    if (showContext) {
      els.contextTitle.textContent = "当前设备正常，但系统仍有活动报警";
      els.contextDescription.textContent = `报警来源：${components[sourceId].name}。当前设备尚未受到异常影响。`;
    }
    if(event?.disposition&&!order)$("task-summary").textContent=(dispositionUI?.stateLabel(event)||"核查中")+" · "+qualitySummary(event);
    renderTrend();
  }

  function renderHeader() {
    const scenario = currentScenario();
    const resolved = scenarioResolved();
    const quality=combinedQuality(Object.keys(components).filter(id=>id!=="SYS-01").map(effectiveQuality));
    const pending=state.events.some(followUpPending)||Object.keys(components).some(id=>componentState(id)==="warning");
    const summary=!resolved?"带报警运行":quality!=="online"?"部分数据待核实":pending?"运行待核查":"正常运行";
    els.systemState.textContent=summary;
    els.systemState.style.color=!resolved?"var(--red)":quality!=="online"||pending?"var(--yellow)":"var(--green)";
    const flow = scenario.flow;
    const pressure = scenario.pressure;
    els.headerFlow.textContent=metricQuality("SYS-01","循环流量")==="online"?`${(flow + Math.sin(state.tick) * .8).toFixed(0)} m³/h`:"—";
    els.headerPressure.textContent=metricQuality("SYS-01","供水压力")==="online"?`${(pressure + Math.sin(state.tick * .6) * .003).toFixed(2)} MPa`:"—";
    els.headerLatency.textContent=dataQuality!=="online"?qualityLabel(dataQuality):quality==="online"?"模拟在线":"部分测点异常";
    const waterStates=["TK-01","EQ-002","XV-201","HX-01"].map(componentState);
    els.waterLoopState.textContent=waterStates.includes("alarm")?"报警":waterStates.includes("unknown")?"数据未知":waterStates.includes("warning")?"预警":"正常";
    const airStatus=document.querySelector('[data-focus="air"] em'),controlStatus=document.querySelector('[data-focus="control"] em');
    if(airStatus)airStatus.textContent=metricQuality("EQ-004","排气压力")==="online"?formatValue(liveMetrics("EQ-004").find(m=>m[0]==="排气压力")[1])+" MPa":"压力待核实";
    if(controlStatus)controlStatus.textContent=componentState("PLC-01")==="alarm"?"通信异常":componentState("PLC-01")==="unknown"?"数据未知":"在线";
    els.fullSystemState.textContent=summary;
  }

  function renderLabels() {
    const focusLabels = {
      all: ["EQ-001", "EQ-002", "EQ-004", "TK-01", "HX-01"],
      power: ["EQ-001", "EQ-003", "EQ-002"],
      water: ["TK-01", "EQ-002", "XV-201", "HX-01"],
      air: ["EQ-004", "XV-201"],
      control: ["PLC-01", "EQ-001", "XV-201"]
    };
    const abnormalIds = state.focus === "all" ? Object.keys(currentScenario().states).filter((id) => componentState(id) !== "normal") : [];
    const labelIds = [...new Set([...(focusLabels[state.focus] || focusLabels.all), state.selected, ...abnormalIds])].filter(id=>id!=="SYS-01");
    els.labels.innerHTML = labelIds.map((id) => `<button class="component-label ${componentState(id)} ${state.selected === id ? "selected" : ""}" data-component="${id}">${id} ${components[id].name.replace(id, "").trim()}${componentState(id)!=="normal" ? " · "+(selectedProfile(id)?.part||"关联预警"):""}</button>`).join("");
    els.labels.querySelectorAll("[data-component]").forEach((button) => button.addEventListener("click", () => selectComponent(button.dataset.component,true)));
  }

  function selectComponent(id, focusCamera = false) {
    if (!components[id]) return;
    const allowed = typeof focusComponentMap === "undefined" ? null : focusComponentMap[state.focus];
    if (focusCamera && allowed && !allowed.has(id)) {
      state.focus = "all";
      document.querySelectorAll("[data-focus]").forEach((button) => button.classList.toggle("active", button.dataset.focus === "all"));
      els.sceneTitle.textContent = "完整车间与全部回路";
      applyFocusVisibility();
    }
    state.selected = id;
    if(!state.events.some(e=>e.eventId===state.selectedEventId&&faultProfiles[e.key].id===id))state.selectedEventId=selectedEvent(id)?.eventId||null;
    renderAlarmList();renderLabels();
    renderDetail();
    resetAgent();
    updateIndicators();
    if (focusCamera) { focusComponentId = id; openInlineEquipment(id); }
  }


  function switchScenario(id) {
    closeInlineEquipment();
    state.aiRunning=false;state.scenario=id;state.focus="all";
    const keys=multiPresets[id]?.keys||(faultProfiles[id]?[id]:[]);
    if(!keys.length){showToast("请在模拟信号中恢复对应测点，不会批量清除报警");return;}
    keys.forEach((key,i)=>{if(!rawEvents().some(e=>e.key===key))state.events.push({key,eventId:Date.now()+"-"+i+"-"+key,startedAt:Date.now(),signal:"fault"});});
    state.selectedEventId=unresolvedEvents().find(e=>keys.includes(e.key))?.eventId||null;
    state.selected=keys.length?faultProfiles[keys[0]].id:"SYS-01";
    focusComponentId=keys.length===1?state.selected:null;
    document.querySelectorAll("[data-focus]").forEach(button=>button.classList.toggle("active",button.dataset.focus==="all"));
    applyFocusVisibility();renderHeader();renderLabels();renderDetail();resetAgent();updateIndicators();renderAlarmList();
    showToast(keys.length>1?"已模拟 "+keys.length+" 项同时报警":"已切换模拟场景");
  }

  function showToast(message) {
    els.toast.textContent = message;
    els.toast.classList.add("visible");
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => els.toast.classList.remove("visible"), 2300);
  }

  function showOrderDialog() {
    if (els.orderDialog.open) return;
    if (typeof els.orderDialog.showModal === "function") els.orderDialog.showModal();
    else els.orderDialog.setAttribute("open", "");
  }

  function suggestedAssignee(id) {
    if (id === "EQ-001" || id === "PLC-01") return "电气维修工程师";
    if (id === "XV-201") return "值班工程师";
    return "机械维修工程师";
  }

  function causeOptionsFor(id) {
    return {
      "EQ-002": ["轴承润滑不足", "联轴器对中偏差", "轴承磨损", "泵体或叶轮异常", "现场检查后未发现机械故障", "其他原因"],
      "EQ-004": ["管路或接头泄漏", "进气过滤器堵塞", "卸载阀动作异常", "空压机供气能力不足", "压力传感器异常", "其他原因"],
      "XV-201": ["阀杆机械卡涩", "执行机构供气不足", "过滤减压阀异常", "阀门定位器故障", "阀位反馈传感器异常", "其他原因"],
      "EQ-001": ["变频器模块过热", "输入电源异常", "输出侧接线异常", "参数配置错误", "其他原因"],
      "EQ-003": ["电机轴承异常", "绕组温升异常", "电源三相不平衡", "负载过大", "其他原因"]
    }[id] || ["机械部件异常", "电气连接异常", "传感器异常", "现场检查未复现", "其他原因"];
  }

  function openOrderPreview() {
    const component = components[state.selected];
    const alarm = scenarioAlarm(component);
    const actions = adviceFor(state.selected).actions;
    els.orderDialogKicker.textContent = "新建维修工单";
    els.orderDialogTitle.textContent = "确认工单内容";
    els.orderPreview.hidden = false;
    els.orderDetail.hidden = true;
    els.orderPreviewActions.hidden = false;
    els.orderDetailActions.hidden = true;
    els.orderTitleInput.value = `${component.name}｜${alarm[0]}`;
    els.previewDevice.textContent = component.name;
    els.previewFault.textContent = alarm[0];
    els.previewActions.innerHTML = actions.map((item) => `<li>${item}</li>`).join("");
    els.prioritySelect.value={1:"P1 紧急",2:"P2 高",3:"P3 中"}[D.risk[selectedEvent()?.key]||3];
    els.assigneeSelect.value = suggestedAssignee(state.selected);
    els.dueSelect.value=D.risk[selectedEvent()?.key]===1?"2 小时内":"4 小时内";
    showOrderDialog();
  }

  function verificationFor(order){return sampleOrder(order).rows.map(r=>({label:r.name,before:r.op+" "+r.limit,after:Number.isFinite(r.value)?String(r.value):"无数据"}));}

  function orderMeta(statusKey) {
    return {
      pending: { title: "待工程师接单", subtitle: "工单已创建，等待执行人接单", role: "维修工程师", step: 0 },
      in_progress: { title: "维修处理中", subtitle: "工程师已接单，请记录实际处理结果", role: "维修工程师", step: 1 },
      verifying: { title: "数据复测中", subtitle: "连续观察模拟测点 10 秒，不代表现场验收时长", role: "系统自动复测", step: 2 },
      pending_approval: { title: "待主管验收", subtitle: "模拟复测通过，等待主管核对维修记录", role: "值班主管", step: 3 },
      completed: { title: "已完成", subtitle: "维修记录已归档；设备状态仍由当前信号决定", role: "只读记录", step: 4 }
    }[statusKey] || { title: "待工程师接单", subtitle: "工单已创建，等待执行人接单", role: "维修工程师", step: 0 };
  }

  function renderProgress(step) {
    els.orderProgress.querySelectorAll("span").forEach((item, index) => {
      item.classList.toggle("done", step >= 4 || index < step);
      item.classList.toggle("active", step < 4 && index === step);
    });
  }

  function openOrderDetail(order) {
    order.statusKey = order.statusKey || "pending";
    const meta = orderMeta(order.statusKey);
    order.status = meta.title;
    els.orderDialog.dataset.componentId = order.componentId || state.selected;
    els.orderDialog.dataset.orderNumber=order.number;
    els.orderDialogKicker.textContent = "维修工单";
    els.orderDialogTitle.textContent = order.title;
    els.orderPreview.hidden = true;
    els.orderDetail.hidden = false;
    els.orderPreviewActions.hidden = true;
    els.orderDetailActions.hidden = false;
    els.orderNumber.textContent = order.number;
    els.orderDevice.textContent = order.device;
    els.orderFault.textContent = order.fault;
    els.orderPriority.textContent = order.priority;
    els.orderAssignee.textContent = order.assignee;
    els.orderDue.textContent = order.due;
    els.orderCreatedAt.textContent = order.createdAt;
    els.orderActions.innerHTML = order.actions.map((item) => `<li>${item}</li>`).join("");
    $("order-state-title").textContent = meta.title;
    $("order-state-subtitle").textContent = meta.subtitle;
    els.operationRole.textContent=(actorRole==="engineer"?"工程师":"主管")+"（演示身份） · 本步骤："+meta.role;
    renderProgress(meta.step);

    els.repairEditor.hidden = order.statusKey !== "in_progress";
    if (!els.repairEditor.hidden) {
      els.actualCause.innerHTML = `<option value="" disabled>请选择现场确认的故障原因</option>${causeOptionsFor(order.componentId).map((cause) => `<option>${cause}</option>`).join("")}`;
      els.actualCause.value = order.actualCause || "";
      els.repairRecord.value = order.repairRecord || "";
      els.replacementParts.value = order.replacementParts || "";
    }

    els.repairSummary.hidden = !order.repairRecord || order.statusKey === "in_progress";
    if (!els.repairSummary.hidden) {
      els.summaryCause.textContent = order.actualCause;
      els.summaryParts.textContent = order.replacementParts;
      els.summaryRecord.textContent = order.repairRecord;
    }

    const hasVerification=Boolean(order.verificationOutcome)||["verifying","pending_approval","completed"].includes(order.statusKey);
    els.verificationCard.hidden = !hasVerification;
    if (hasVerification) {
      const metrics=order.verification||[];
      els.verificationMetrics.innerHTML = metrics.map((metric) => `<div><span>${metric.label}</span><del>${metric.before}</del><b>→ ${metric.after}</b></div>`).join("");
      const verifying = order.statusKey === "verifying";
      els.verificationResult.textContent = verifying?"正在观察…":({pass:"复测通过",fail:"复测未通过",unknown:"数据不足"}[order.verificationOutcome]||"历史记录（未重新验证）");
      els.verificationTime.textContent = verifying?"连续观察 10 秒模拟数据":order.verifiedAt||"历史演示数据";
      els.verificationNote.textContent = "判据仅为演示阈值；异常未恢复、数据缺失或观察中断均不能通过。真实验收时长须按现场规程确定。";
    }

    const showApproval = order.statusKey === "pending_approval" || order.statusKey === "completed" || Boolean(order.rejection);
    els.approvalCard.hidden = !showApproval;
    els.approvalCard.className = `approval-card ${order.statusKey === "completed" ? "approved" : order.rejection ? "rejected" : ""}`;
    if (order.statusKey === "completed") els.approvalNote.textContent = `主管已于 ${order.approvedAt || "刚刚"} 验收通过，报警关闭，工单归档。`;
    else if (order.rejection) els.approvalNote.textContent = `主管驳回：${order.rejection}`;
    else els.approvalNote.textContent = "复测数据正常，等待主管核对维修记录并验收。";

    els.orderSecondary.hidden = false;
    els.orderPrimary.disabled=!D.mayAct(actorRole,order.statusKey);
    if(order.statusKey==="pending_approval"&&actorRole!=="supervisor")els.orderSecondary.hidden=true;
    if (order.statusKey === "pending") { els.orderSecondary.textContent = "关闭"; els.orderPrimary.textContent = "模拟工程师接单"; }
    if (order.statusKey === "in_progress") { els.orderSecondary.textContent = "关闭"; els.orderPrimary.textContent = "提交维修并复测"; }
    if (order.statusKey === "verifying") { els.orderSecondary.hidden = true; els.orderPrimary.textContent = "模拟测点观察中…"; els.orderPrimary.disabled = true; }
    if (order.statusKey === "pending_approval") { els.orderSecondary.textContent = "验收驳回"; els.orderPrimary.textContent = "主管验收通过"; }
    if (order.statusKey === "completed") { els.orderSecondary.hidden = true; els.orderPrimary.textContent = "关闭"; }
    $("order-audit").innerHTML=(order.audit||[]).map(e=>"<li>"+escapeHtml(e.at+" · "+e.role+" · "+e.action)+"</li>").join("")||"<li>旧记录未包含操作日志</li>";
    showOrderDialog();
  }

  function saveOrders() {
    localStorage.setItem("maintpilot-demo-orders", JSON.stringify(state.orders));
    persistSnapshot();renderHistory();renderAlarmList();
  }

  const demoHistoryOrders = [
    { number: "WO-20260908-031", demo: true, statusKey: "completed", status: "已完成", title: "EQ-003 三相异步电机｜驱动端振动偏高", componentId: "EQ-003", device: "EQ-003 三相异步电机", fault: "驱动端振动偏高", priority: "P2 高", assignee: "王工", due: "4 小时内", createdAt: "09/08 09:12", approvedAt: "09/08 11:06", actions: ["测量驱动端振动频谱", "检查底座及联轴器紧固状态", "带载运行后复测温度与振动"], actualCause: "联轴器对中偏差", repairRecord: "重新校正电机与水泵轴系对中，紧固底座螺栓，带载试运行 30 分钟。", replacementParts: "未更换部件", verification: [{ label: "振动 RMS", before: "5.42 mm/s", after: "2.18 mm/s" }, { label: "轴承温度", before: "73.6 °C", after: "61.2 °C" }] },
    { number: "WO-20260906-018", demo: true, statusKey: "completed", status: "已完成", title: "XV-201 气动调节阀｜阀位反馈偏差", componentId: "XV-201", device: "XV-201 气动调节阀", fault: "阀位反馈偏差", priority: "P2 高", assignee: "李工", due: "4 小时内", createdAt: "09/06 13:40", approvedAt: "09/06 15:18", actions: ["核对 PLC 指令与现场阀位", "检查定位器及气源压力", "执行小幅开关试验"], actualCause: "阀门定位器故障", repairRecord: "重新标定阀门定位器零点和量程，检查气路无泄漏，完成开度跟随测试。", replacementParts: "未更换部件", verification: [{ label: "阀位偏差", before: "18.4 %", after: "0.6 %" }, { label: "循环流量", before: "176 m³/h", after: "301 m³/h" }] },
    { number: "WO-20260904-009", demo: true, statusKey: "completed", status: "已完成", title: "EQ-001 变频控制柜｜功率模块温度高", componentId: "EQ-001", device: "EQ-001 变频控制柜", fault: "功率模块温度高", priority: "P3 中", assignee: "陈工", due: "本班次内", createdAt: "09/04 08:25", approvedAt: "09/04 10:02", actions: ["检查柜内散热通道", "清理过滤网并检查风机", "复测模块温度和输出电流"], actualCause: "变频器模块过热", repairRecord: "清理进风过滤网积尘并更换异常散热风机，恢复运行后连续观察 30 分钟。", replacementParts: "散热风机 1 台", verification: [{ label: "模块温度", before: "82.1 °C", after: "51.8 °C" }, { label: "输出电流", before: "46.2 A", after: "42.6 A" }] }
  ];

  let historyOrderMap = new Map();
  function allHistoryOrders() {
    const live = [...Object.values(state.orders),...archivedOrders];
    const liveNumbers = new Set(live.map((order) => order.number));
    return [...live, ...demoHistoryOrders.filter((order) => !liveNumbers.has(order.number))];
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[char]));
  }

  function renderHistory() {
    if (!els.historyBody) return;
    const all = allHistoryOrders();
    els.historyCount.textContent = all.length;
    els.historyTotal.textContent = all.length;
    els.historyCompleted.textContent = all.filter((order) => order.statusKey === "completed").length;
    els.historyActive.textContent = all.filter((order) => ["in_progress", "verifying", "pending_approval"].includes(order.statusKey)).length;
    const query = els.historySearch.value.trim().toLowerCase();
    const status = els.historyStatusFilter.value;
    const device = els.historyDeviceFilter.value;
    const filtered = all.filter((order) => {
      const matchesQuery = !query || [order.number, order.device, order.fault, order.actualCause].some((value) => String(value || "").toLowerCase().includes(query));
      const matchesDevice = device === "all" || order.componentId === device;
      const matchesStatus = status === "all" || (status === "completed" && order.statusKey === "completed") || (status === "active" && ["in_progress", "verifying", "pending_approval"].includes(order.statusKey)) || (status === "pending" && order.statusKey === "pending");
      return matchesQuery && matchesDevice && matchesStatus;
    });
    historyOrderMap = new Map(filtered.map((order) => [order.number, order]));
    els.historyBody.innerHTML = filtered.map((order) => {
      const meta = orderMeta(order.statusKey);
      const statusClass = order.statusKey === "completed" ? "completed" : order.statusKey === "pending" ? "" : "in_progress";
      return `<tr><td><div class="history-id"><strong>${escapeHtml(order.number)}</strong><span>${order.demo ? "演示历史" : "本次演示生成"}</span></div></td><td><div class="history-device"><strong>${escapeHtml(order.device)}</strong><span>${escapeHtml(order.fault)}</span></div></td><td>${escapeHtml(order.assignee)}</td><td>${escapeHtml(order.createdAt)}</td><td>${escapeHtml(order.approvedAt || "—")}</td><td><span class="history-status ${statusClass}">${escapeHtml(meta.title)}</span></td><td><button class="history-view" data-history-order="${escapeHtml(order.number)}">查看详情</button></td></tr>`;
    }).join("");
    els.historyEmpty.hidden = filtered.length > 0;
    els.historyBody.querySelectorAll("[data-history-order]").forEach((button) => button.addEventListener("click", () => { const order = historyOrderMap.get(button.dataset.historyOrder); if (order) openOrderDetail(order); }));
  }

  function switchPage(page) {
    if (els.orderDialog.open) els.orderDialog.close();
    $("disposition-dialog").close();
    $("disposition-page").hidden=page!=="dispositions";
    if(page==="dispositions")dispositionUI?.renderRecords();
    els.monitorPage.hidden = page !== "monitor";
    els.historyPage.hidden = page !== "history";
    document.querySelectorAll("[data-page]").forEach((button) => button.classList.toggle("active", button.dataset.page === page));
    if (page === "history") renderHistory();
  }

  function runAgent(){
    const id=state.selected,p=selectedProfile(),e=selectedEvent();
    const circuits={"EQ-001":"drive","EQ-003":"drive","EQ-002":"water","TK-01":"water","HX-01":"water","XV-201":"air","EQ-004":"air","PLC-01":"control"};
    const related=unresolvedEvents().filter(other=>other!==e&&(faultProfiles[other.key].id===id||circuits[faultProfiles[other.key].id]===circuits[id]));
    const readings=p?liveMetrics(id).filter(m=>p.checks.includes(m[0])):[];
    const usable=readings.filter(m=>metricQuality(id,m[0])==="online"&&Number.isFinite(m[1]));
    const excluded=readings.filter(m=>!usable.includes(m));
    const evidenceReady=readings.length>0&&excluded.length===0;
    const facts=usable.length?usable.map(m=>m[0]+" "+m[1]+" "+m[2]).join("；"):"暂无可用于本项调查的有效读数";
    const part=inlinePart?inlineModels[inlineId]?.parts[inlinePart]:null;
    els.result.innerHTML='<h4>规则辅助调查 · 非模型诊断</h4><p><b>有效数据：</b>'+escapeHtml(facts)+'</p>'
      +(excluded.length?'<p><b>未作依据：</b>'+escapeHtml(excluded.map(m=>m[0]+"（"+qualityLabel(metricQuality(id,m[0]))+"）").join("、"))+'。</p>':'')
      +'<p><b>可能原因：</b>'+escapeHtml(evidenceReady&&p&&e.signal!=="recovered"?p.reason:"关键证据不足或信号已恢复，不据此确定故障原因")+'</p>'
      +'<p><b>还需确认：</b>现场测点、负载与维修记录；未读取真实说明书。'+(part?"本次查看："+escapeHtml(part.title)+"，不代表该零件已损坏。":"")+'</p>'
      +(related.length?'<p>同设备／回路报警：'+related.map(x=>escapeHtml(faultProfiles[x.key].title)).join("、")+'。这是连接关系提示，不代表共同根因。</p>':'')
      +'<ul>'+(evidenceReady&&p?p.actions:["先校验上述无效测点，有效读数可继续用于现场核查"]).map(x=>'<li>'+escapeHtml(x)+'</li>').join("")+'</ul>'
      +'<details class="evidence"><summary>查看依据</summary>来源：本地模拟器；规则：'+escapeHtml(e?.key||"none")+'；采样：'+escapeHtml(new Date(sampledAt).toLocaleString("zh-CN"))+'。未调用大模型或 RAG；阈值仅供演示。</details>';
    if(canInvestigate())investigationResults.set(investigationKey(),els.result.innerHTML);
    state.aiDone=id;state.aiRunning=false;
    syncOrderAction(currentOrder());
  }

  els.scenario.addEventListener("change", (event) => switchScenario(event.target.value));
  document.querySelectorAll("[data-page]").forEach((button) => button.addEventListener("click", () => switchPage(button.dataset.page)));
  els.historySearch.addEventListener("input", renderHistory);
  els.historyStatusFilter.addEventListener("change", renderHistory);
  els.historyDeviceFilter.addEventListener("change", renderHistory);
  els.goToAlarm.addEventListener("click", () => { const source = alarmSourceId(); if (source) selectComponent(source, true); });
  els.createOrder.addEventListener("click", () => {
    const existing = currentOrder();
    if (existing) { openOrderDetail(existing); return; }
    if(!canInvestigate()){showToast("该事件不能进入维修，请查看处置记录");return;}
    if(!investigationResults.has(investigationKey())){runAgent();els.result.scrollIntoView({block:"nearest"});return;}
    if(!canCreateOrder()){showToast("当前信号不足以生成设备维修工单，可选择误报核查或观察");return;}
    openOrderPreview();
  });
  $("confirm-order").addEventListener("click", () => {
    if(currentOrder()){openOrderDetail(currentOrder());return;}
    if(!canCreateOrder()){showToast("请先选择有效报警并恢复采集");return;}
    if(!investigationResults.has(investigationKey())){els.orderDialog.close();resetAgent();showToast("报警数据已变化，请先调查当前报警");return;}
    const title = els.orderTitleInput.value.trim();
    if (!title) { els.orderTitleInput.focus(); showToast("请填写工单标题"); return; }
    const component = components[state.selected];
    const alarm = scenarioAlarm(component);
    const order = {
      number: `WO-${Date.now()}`,
      title,
      componentId: state.selected,
      scenario: selectedEvent()?.key||state.scenario,
      faultKey:selectedEvent()?.key,
      eventId:selectedEvent()?.eventId,
      device: component.name,
      fault: alarm[0],
      priority: els.prioritySelect.value,
      assignee: els.assigneeSelect.value,
      due: els.dueSelect.value,
      status: "待工程师接单",
      statusKey: "pending",
      createdAt: new Date().toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }),
      actions: adviceFor(state.selected).actions
    };
    const orderKey=order.eventId||order.number;
    const previous=state.orders[orderKey];
    if(previous){archivedOrders.push({...previous});localStorage.setItem("maintpilot-demo-order-archive",JSON.stringify(archivedOrders));}
    const event=selectedEvent();
    if(event?.disposition&&["observing","rejected","open"].includes(event.disposition.status)){event.disposition.status="open";event.disposition.reviewAt=null;event.disposition.linkedOrder=order.number;(event.disposition.audit ||= []).push({at:new Date().toISOString(),role:actorRole,action:"转维修工单",number:order.number});}
    state.orders[orderKey]=order;audit(order,"创建工单");saveOrders();dispositionUI?.syncActions();
    els.createOrder.disabled = false;
    els.createOrder.textContent = "查看工单详情";
    els.result.innerHTML = `<h4>调查已完成</h4><p>已关联工单 ${order.number}，当前状态：${order.status}。</p><div class="evidence">执行人：${order.assignee} · 时限：${order.due}</div>`;
    openOrderDetail(order);
    showToast(`${order.number} 已生成，等待 ${order.assignee} 接单`);
  });
  $("close-order").addEventListener("click", () => els.orderDialog.close());
  $("cancel-order").addEventListener("click", () => els.orderDialog.close());
  els.orderSecondary.addEventListener("click", () => {
    const order = Object.values(state.orders).find(o=>o.number===els.orderDialog.dataset.orderNumber);
    if (!order || order.number!==els.orderDialog.dataset.orderNumber) { els.orderDialog.close(); return; }
    if (order.statusKey !== "pending_approval") { els.orderDialog.close(); return; }
    if(actorRole!=="supervisor"){showToast("请切换主管身份验收");return;}
    audit(order,"验收驳回");order.verificationOutcome="unknown";
    order.statusKey = "in_progress";
    order.status = "维修处理中";
    order.rejection = "维修记录需要补充现场复测说明，请完善后重新提交。";
    order.rejectedAt = new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
    saveOrders();
    openOrderDetail(order);
    resetAgent();
    showToast(`${order.number} 已驳回工程师补充处理`);
  });
  els.orderPrimary.addEventListener("click", () => {
    const order = Object.values(state.orders).find(o=>o.number===els.orderDialog.dataset.orderNumber);
    if (!order || order.number!==els.orderDialog.dataset.orderNumber) { els.orderDialog.close(); return; }
    if (order.statusKey === "completed") { els.orderDialog.close(); return; }
    if(!D.mayAct(actorRole,order.statusKey)){showToast("当前演示身份不能执行此操作");return;}
    if (order.statusKey === "pending") {
      audit(order,"工程师接单");
      order.statusKey = "in_progress";
      order.status = "维修处理中";
      order.acceptedAt = new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
      saveOrders();
      openOrderDetail(order);
      resetAgent();
      showToast(`${order.assignee} 已接单`);
      return;
    }
    if (order.statusKey === "in_progress") {
      const cause = els.actualCause.value;
      const record = els.repairRecord.value.trim();
      const parts = els.replacementParts.value.trim();
      if (!cause) { els.actualCause.focus(); showToast("请由工程师选择实际故障原因"); return; }
      if (!record) { els.repairRecord.focus(); showToast("请由工程师填写维修处理记录"); return; }
      if (!parts) { els.replacementParts.focus(); showToast("请填写更换部件；未更换请填写“无”"); return; }
      order.actualCause = cause;
      order.repairRecord = record;
      order.replacementParts = parts;
      order.rejection = "";
      order.statusKey = "verifying";
      order.status = "数据复测中";
      state.verifying = true;
      saveOrders();
      openOrderDetail(order);
      resetAgent();
      audit(order,"提交维修，开始模拟复测");
      const samples=[{...sampleOrder(order),at:Date.now()}];
      const timer=setInterval(()=>{
        samples.push({...sampleOrder(order),at:Date.now()});
        if(Date.now()-samples[0].at<10000)return;
        clearInterval(timer);
        const outcome=D.result(samples);order.verificationOutcome=outcome;
        order.verification=verificationFor(order);order.samples=samples;order.verifiedAt=new Date().toLocaleString("zh-CN");
        order.statusKey=outcome==="pass"?"pending_approval":"in_progress";order.status=orderMeta(order.statusKey).title;
        state.verifying=false;audit(order,"复测："+outcome);saveOrders();
        if(els.orderDialog.open&&els.orderDialog.dataset.orderNumber===order.number)openOrderDetail(order);
        resetAgent();showToast(outcome==="pass"?"复测通过，等待主管验收":outcome==="fail"?"仍有异常，返回工程师处理":"数据不足或观察中断，请恢复采集后重试");
      },1000);
      return;
    }
    if (order.statusKey === "pending_approval") {
      if(order.verificationOutcome!=="pass"||sampleOrder(order).status!=="pass"){showToast("当前数据不满足验收条件，请驳回重新处理");return;}
      audit(order,"主管验收通过");
      order.statusKey = "completed";
      order.status = "已完成";
      order.approvedAt = new Date().toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
      saveOrders();
      const nextEvent=unresolvedEvents().find(e=>faultProfiles[e.key].id===state.selected)||unresolvedEvents()[0];
      if(nextEvent){state.selectedEventId=nextEvent.eventId;state.selected=faultProfiles[nextEvent.key].id;}
      renderHeader(); renderLabels(); renderDetail(); resetAgent(); updateIndicators();renderAlarmList();
      openOrderDetail(order);
      showToast("验收通过，对应报警已关闭；其他报警继续保留");
    }
  });
  els.orderDialog.addEventListener("click", (event) => { if (event.target === els.orderDialog) els.orderDialog.close(); });
  setInterval(() => { state.tick+=1;if(dataQuality==="online")sampledAt=Date.now();renderHeader();renderDetail();advanceTrend();dispositionUI?.syncActions();updateObservationLabels();if(!$("disposition-page").hidden)dispositionUI?.renderRecords(); }, 3000);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x333e43);
  scene.fog = new THREE.FogExp2(0x333e43, .006);
  const camera = new THREE.PerspectiveCamera(36, 1, .1, 140);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = .93;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.setAttribute("aria-label", "完整设备与控制闭环三维模型");
  els.stage.prepend(renderer.domElement);
  scene.add(new THREE.HemisphereLight(0xe3e8e8, 0x4c4941, .7));
  const sun = new THREE.DirectionalLight(0xfff5e6, 1.6); sun.position.set(8, 15, 10); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.camera.left = -14; sun.shadow.camera.right = 14; sun.shadow.camera.top = 12; sun.shadow.camera.bottom = -12; sun.shadow.bias = -.0002;sun.shadow.normalBias=.02;sun.shadow.radius=3; scene.add(sun);
  const fill = new THREE.DirectionalLight(0xdce4e8, .4); fill.position.set(-10, 6, -8); scene.add(fill);
  const workLightA = new THREE.PointLight(0xf1eadc, 1.5, 12, 2); workLightA.position.set(-3, 5, 1); scene.add(workLightA);
  const workLightB = new THREE.PointLight(0xf1eadc, 1.2, 10, 2); workLightB.position.set(4, 4, -1); scene.add(workLightB);
  const world = new THREE.Group(); scene.add(world);
  const targets = {};
  const indicators = {};
  const flowObjects = [];
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();

  function mat(color, metalness = .45, roughness = .45, emissive = 0) { return new THREE.MeshStandardMaterial({ color, metalness, roughness, emissive, emissiveIntensity: emissive ? .7 : 0 }); }
  function canvasTexture(draw, repeatX = 1, repeatY = 1) { const c = document.createElement("canvas"); c.width = c.height = 512; const x = c.getContext("2d"); draw(x, c.width, c.height); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeatX, repeatY); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 8); return t; }
  const concreteTexture = canvasTexture((x,w,h)=>{x.fillStyle="#5c6263";x.fillRect(0,0,w,h);for(let i=0;i<7000;i++){const g=70+Math.random()*55;x.fillStyle=`rgba(${g},${g},${g},${Math.random()*.11})`;x.fillRect(Math.random()*w,Math.random()*h,1+Math.random()*2,1+Math.random()*2)}x.strokeStyle="rgba(20,24,25,.28)";x.lineWidth=3;x.strokeRect(0,0,w,h)},7,5);
  const grilleTexture = canvasTexture((x,w,h)=>{x.fillStyle="#1a2022";x.fillRect(0,0,w,h);x.strokeStyle="#596467";x.lineWidth=8;for(let y=14;y<h;y+=24){x.beginPath();x.moveTo(0,y);x.lineTo(w,y);x.stroke()}},2,2);
  const M = { floor: new THREE.MeshStandardMaterial({map:concreteTexture,color:0x8b9292,metalness:.03,roughness:.9}), steel: mat(0x788386,.82,.26), stainless:mat(0xaeb7b8,.9,.19), iron: mat(0x31525b,.62,.4), pump:mat(0x344d50,.18,.68), motor:mat(0x354746,.22,.65), dark: mat(0x162126,.67,.38), light: mat(0x929b9c,.5,.38), cabinet: mat(0x858b86,.12,.72), frame:mat(0x3e4c50,.7,.38), blue: mat(0x377a8c,.6,.34), water: mat(0x49757b,.25,.6), return: mat(0x455f70,.25,.65), air: mat(0x9a8c58,.25,.65), power: mat(0x343536,.08,.85), control: mat(0x41494a,.08,.8), green: mat(0x37d39a,.2,.32,0x073d2b), alarm: mat(0xff5b55,.2,.3,0x5b0806), warning: mat(0xe9c044,.2,.34,0x493900), black: mat(0x0b1012,.35,.72), rubber:mat(0x161818,.05,.88), white: mat(0xc9d0ce,.35,.46), yellow:mat(0xd2a52f,.36,.44), red:mat(0xa4443d,.48,.4), glass:new THREE.MeshPhysicalMaterial({color:0xaaddeb,transparent:true,opacity:.35,roughness:.12,metalness:0,transmission:.45}), grille:new THREE.MeshStandardMaterial({map:grilleTexture,color:0x798486,metalness:.58,roughness:.45}) };

  function mesh(group, geometry, material, position, rotation, id, name) { const item = new THREE.Mesh(geometry, material); item.position.set(...position); if (rotation) item.rotation.set(...rotation); item.castShadow = true; item.receiveShadow = true; if (id) item.userData.componentId = id; item.name = name || ""; group.add(item); return item; }
  function groupAt(id, position, targetHeight = 1.2) { const group = new THREE.Group(); group.position.set(...position); group.userData.componentId = id; world.add(group); targets[id] = new THREE.Vector3(position[0], targetHeight, position[2]); return group; }
  function pipe(points, radius, material, flowColor, particleCount = 0, circuit = "") { const curve = roundedPipePath(points, radius); const tube = mesh(world, new THREE.TubeGeometry(curve, 72, radius, 16, false), material, [0,0,0]); tube.userData.circuit = circuit; if (particleCount) { const particleMaterial = mat(flowColor, .05, .2, flowColor); const particles = []; for (let i=0;i<particleCount;i+=1) { const particle = mesh(world,new THREE.SphereGeometry(radius*.42,10,10),particleMaterial,[0,0,0]); particle.userData.circuit = circuit; particles.push(particle); } flowObjects.push({ curve, particles, speed: .000045 + radius*.00008, circuit }); } return curve; }
  function roundedPipePath(points, radius) {
    const p=points.map(v=>new THREE.Vector3(...v)), path=new THREE.CurvePath();
    let start=p[0];
    for(let i=1;i<p.length-1;i++){
      const incoming=p[i].clone().sub(p[i-1]), outgoing=p[i+1].clone().sub(p[i]);
      const bend=Math.min(radius*2.4,incoming.length()*.35,outgoing.length()*.35);
      const a=p[i].clone().addScaledVector(incoming.normalize(),-bend);
      const b=p[i].clone().addScaledVector(outgoing.normalize(),bend);
      path.add(new THREE.LineCurve3(start,a));
      path.add(new THREE.QuadraticBezierCurve3(a,p[i],b)); start=b;
    }
    path.add(new THREE.LineCurve3(start,p.at(-1))); return path;
  }
  function bolts(group, center, radius, count, axis, id) { for(let i=0;i<count;i+=1){const a=i/count*Math.PI*2;const p=[...center];let r=null;if(axis==="x"){p[1]+=Math.cos(a)*radius;p[2]+=Math.sin(a)*radius;r=[0,0,Math.PI/2]}else if(axis==="z"){p[0]+=Math.cos(a)*radius;p[1]+=Math.sin(a)*radius;r=[Math.PI/2,0,0]}else{p[0]+=Math.cos(a)*radius;p[2]+=Math.sin(a)*radius}mesh(group,new THREE.CylinderGeometry(.045,.045,.07,8),M.dark,p,r,id,"bolt")}}
  function addIndicator(group,id,position){indicators[id]=mesh(group,new THREE.SphereGeometry(.085,16,16),M.green,position,null,id,"status")}
  function boxEdge(group,size,position,material=M.dark){const [w,h,d]=size,[x,y,z]=position;const r=.028;[[w,r,r,x,y-h/2,z-d/2],[w,r,r,x,y+h/2,z-d/2],[w,r,r,x,y-h/2,z+d/2],[w,r,r,x,y+h/2,z+d/2],[r,h,r,x-w/2,y,z-d/2],[r,h,r,x+w/2,y,z-d/2],[r,h,r,x-w/2,y,z+d/2],[r,h,r,x+w/2,y,z+d/2],[r,r,d,x-w/2,y-h/2,z],[r,r,d,x+w/2,y-h/2,z],[r,r,d,x-w/2,y+h/2,z],[r,r,d,x+w/2,y+h/2,z]].forEach(([a,b,c,px,py,pz])=>mesh(group,new THREE.BoxGeometry(a,b,c),material,[px,py,pz]))}
  function ladder(group,x,z,y0,y1,id){for(let y=y0;y<=y1;y+=.28)mesh(group,new THREE.CylinderGeometry(.022,.022,.48,8),M.steel,[x,y,z],[0,0,Math.PI/2],id);[-.24,.24].forEach(dx=>mesh(group,new THREE.CylinderGeometry(.025,.025,y1-y0+.18,8),M.steel,[x+dx,(y0+y1)/2,z],null,id))}
  function flange(group,position,axis,radius,id){const rot=axis==="x"?[0,0,Math.PI/2]:axis==="z"?[Math.PI/2,0,0]:null;mesh(group,new THREE.CylinderGeometry(radius,radius,.14,32),M.stainless,position,rot,id,"flange");bolts(group,position,radius*.78,8,axis,id)}

  mesh(world,new THREE.BoxGeometry(17,.3,11),M.floor,[0,-1.28,0],null,null,"concrete-floor");
  const aisle=mat(0xd8af37,.18,.58); [-4.55,4.55].forEach(z=>mesh(world,new THREE.BoxGeometry(15.8,.018,.055),aisle,[0,-1.115,z])); [-7.45,7.45].forEach(x=>mesh(world,new THREE.BoxGeometry(.055,.018,9.1),aisle,[x,-1.115,0]));
  for(let x=-7.2;x<7.3;x+=.55){mesh(world,new THREE.BoxGeometry(.27,.014,.06),aisle,[x,-1.105,3.7],[0,.32,0]);mesh(world,new THREE.BoxGeometry(.27,.014,.06),aisle,[x,-1.105,-3.7],[0,-.32,0])}
  const wall=mat(0x566267,.02,.92); wall.transparent=true;wall.opacity=.16;wall.depthWrite=false; mesh(world,new THREE.BoxGeometry(17,5.4,.18),wall,[0,1.55,-5.48]); mesh(world,new THREE.BoxGeometry(.18,5.4,11),wall,[-8.48,1.55,0]);
  for(let x=-7.4;x<=7.4;x+=2.1){mesh(world,new THREE.BoxGeometry(.12,5.1,.22),M.frame,[x,1.45,-5.34]);mesh(world,new THREE.BoxGeometry(.92,1.15,.03),M.glass,[x,2.25,-5.22])}
  for(let z=-4.6;z<=4.6;z+=2.3){mesh(world,new THREE.BoxGeometry(.22,5.1,.12),M.frame,[-8.34,1.45,z]);mesh(world,new THREE.BoxGeometry(.03,1.15,.92),M.glass,[-8.22,2.25,z])}
  [[-7.5,-4.55],[-7.5,4.55],[7.5,-4.55],[7.5,4.55],[-2.5,-4.55],[-2.5,4.55],[2.5,-4.55],[2.5,4.55]].forEach(([x,z])=>mesh(world,new THREE.BoxGeometry(.18,5.8,.18),M.frame,[x,1.65,z]));
  const roofMat=mat(0x78878b,.48,.52);roofMat.transparent=true;roofMat.opacity=.035;roofMat.depthWrite=false;
  for(let x=-7.5;x<=7.5;x+=2.5){mesh(world,new THREE.BoxGeometry(.11,.11,9.2),roofMat,[x,4.45,0]);mesh(world,new THREE.BoxGeometry(.09,.09,10.3),roofMat,[x,4.38,0],[.42,0,0]);mesh(world,new THREE.BoxGeometry(.09,.09,10.3),roofMat,[x,4.38,0],[-.42,0,0])}
  for(let x=-6.5;x<=6.5;x+=3.2){const light=mesh(world,new THREE.BoxGeometry(1.25,.05,.22),mat(0xdff6ff,.05,.22,0x6aa8b8),[x,4.15,.4]);light.material.emissiveIntensity=.9}
  [[-5.2,-2.25,2.7,2.7],[-4.1,2.3,3.3,2.4],[-1.25,.45,5.2,2.4],[4.85,-2.05,2.6,2.7],[4.75,2.15,3.2,2.5]].forEach(([x,z,w,d])=>{mesh(world,new THREE.BoxGeometry(w,.18,d),M.light,[x,-1.04,z]);mesh(world,new THREE.BoxGeometry(w+.12,.06,d+.12),M.dark,[x,-.92,z])});
  const rack=new THREE.Group(); world.add(rack); for(let x=-6.8;x<=6.8;x+=2.25){mesh(rack,new THREE.BoxGeometry(.12,3.6,.12),M.frame,[x,.7,-3.9]);mesh(rack,new THREE.BoxGeometry(.12,3.6,.12),M.frame,[x,.7,-2.8]);mesh(rack,new THREE.BoxGeometry(.18,.14,1.35),M.frame,[x,2.3,-3.35])}mesh(rack,new THREE.BoxGeometry(14.2,.12,.12),M.frame,[0,2.28,-3.9]);mesh(rack,new THREE.BoxGeometry(14.2,.12,.12),M.frame,[0,2.28,-2.8]);
  const tray=new THREE.Group();world.add(tray);mesh(tray,new THREE.BoxGeometry(11.4,.07,.68),M.frame,[-.7,3.25,3.55]);for(let x=-6.2;x<=4.8;x+=.35)mesh(tray,new THREE.BoxGeometry(.035,.12,.72),M.steel,[x,3.28,3.55]);[-.31,.31].forEach(z=>mesh(tray,new THREE.BoxGeometry(11.4,.18,.035),M.steel,[-.7,3.36,3.55+z]));
  for(let x=-6.7;x<=6.7;x+=.58){mesh(world,new THREE.BoxGeometry(.31,.06,.06),M.yellow,[x,-.94,4.15],[0,.55,0]);mesh(world,new THREE.BoxGeometry(.31,.06,.06),M.black,[x+.27,-.94,4.15],[0,.55,0])}

  const tank=groupAt("TK-01",[-5.2,0,-2.25],1.1); mesh(tank,new THREE.CylinderGeometry(1.05,1.05,2.15,64),M.stainless,[0,-.02,0],null,"TK-01"); mesh(tank,new THREE.CylinderGeometry(1.08,1.08,.12,56),M.steel,[0,1.08,0],null,"TK-01"); mesh(tank,new THREE.CylinderGeometry(.16,.16,.5,24),M.water,[0,1.38,0],null,"TK-01"); mesh(tank,new THREE.BoxGeometry(.14,1.8,.1),M.glass,[1.02,0,.2],null,"TK-01","level-glass"); [-.7,.7].forEach(x=>mesh(tank,new THREE.BoxGeometry(.18,.6,.22),M.dark,[x,-1.28,0],null,"TK-01")); [-.72,0,.72].forEach(y=>mesh(tank,new THREE.TorusGeometry(1.055,.026,8,64),M.dark,[0,y,0],[Math.PI/2,0,0],"TK-01")); ladder(tank,-.82,.68,-.9,1.05,"TK-01"); mesh(tank,new THREE.CylinderGeometry(.38,.38,.12,32),M.steel,[0,1.17,0],null,"TK-01","manhole"); mesh(tank,new THREE.TorusGeometry(.42,.025,8,32),M.dark,[0,1.24,0],[Math.PI/2,0,0],"TK-01"); mesh(tank,new THREE.CylinderGeometry(.06,.06,.3,16),M.steel,[.72,1.3,0],null,"TK-01"); mesh(tank,new THREE.CylinderGeometry(.17,.17,.08,24),M.white,[.72,1.49,0],[Math.PI/2,0,0],"TK-01","gauge"); addIndicator(tank,"TK-01",[.76,1.18,.55]);

  const controls=groupAt("EQ-001",[-4.9,0,2.25],1.2); mesh(controls,new THREE.BoxGeometry(1.65,2.65,1.18),M.cabinet,[0,.35,0],null,"EQ-001"); boxEdge(controls,[1.65,2.65,1.18],[0,.35,0],M.dark); mesh(controls,new THREE.BoxGeometry(.7,.34,.06),M.black,[-.28,.85,.62],null,"EQ-001"); mesh(controls,new THREE.BoxGeometry(.48,.2,.075),M.control,[-.28,.86,.66],null,"EQ-001"); mesh(controls,new THREE.BoxGeometry(.04,.35,.06),M.dark,[.56,.3,.64],null,"EQ-001"); for(let i=0;i<9;i+=1)mesh(controls,new THREE.BoxGeometry(.1,.025,.05),M.black,[-.58+i*.145,-.48,.64],null,"EQ-001"); for(let i=0;i<3;i+=1){mesh(controls,new THREE.CylinderGeometry(.045,.045,.045,18),i===0?M.green:i===1?M.yellow:M.red,[.22+i*.17,.79,.67],[Math.PI/2,0,0],"EQ-001");mesh(controls,new THREE.CylinderGeometry(.065,.065,.05,18),M.black,[.22+i*.17,.55,.67],[Math.PI/2,0,0],"EQ-001")} mesh(controls,new THREE.BoxGeometry(.6,.025,.04),M.dark,[0,-.05,.66],null,"EQ-001"); addIndicator(controls,"EQ-001",[.58,1.43,.64]);
  const plc=groupAt("PLC-01",[-3.25,0,2.45],1.1); mesh(plc,new THREE.BoxGeometry(1.15,2.25,1),M.cabinet,[0,.15,0],null,"PLC-01"); boxEdge(plc,[1.15,2.25,1],[0,.15,0],M.dark); mesh(plc,new THREE.BoxGeometry(.58,.3,.06),M.black,[0,.67,.53],null,"PLC-01"); mesh(plc,new THREE.BoxGeometry(.42,.18,.075),M.green,[0,.68,.57],null,"PLC-01"); for(let i=0;i<7;i+=1)mesh(plc,new THREE.BoxGeometry(.6,.025,.04),M.dark,[0,-.15-i*.09,.53],null,"PLC-01"); mesh(plc,new THREE.CylinderGeometry(.04,.04,.07,16),M.red,[.36,.35,.56],[Math.PI/2,0,0],"PLC-01"); addIndicator(plc,"PLC-01",[.38,1.12,.55]);

  const skid=groupAt("EQ-002",[-1.25,0,.45],.8); mesh(skid,new THREE.BoxGeometry(4.35,.18,1.75),M.dark,[0,-.9,0],null,null,"common-skid"); mesh(skid,new THREE.BoxGeometry(4.55,.08,1.95),M.light,[0,-1.03,0]); [-1.75,-.55,.55,1.75].forEach(x=>[-.68,.68].forEach(z=>{mesh(skid,new THREE.CylinderGeometry(.07,.07,.23,10),M.steel,[x,-.91,z],null,null,"anchor-bolt");mesh(skid,new THREE.CylinderGeometry(.12,.12,.035,10),M.dark,[x,-.77,z],null,null,"anchor-washer")}));
  const pumpGroup=new THREE.Group(); skid.add(pumpGroup); pumpGroup.position.x=-1.2; const volute=mesh(pumpGroup,new THREE.SphereGeometry(.72,48,34),M.pump,[0,0,0],null,"EQ-002","volute"); volute.scale.set(.62,1,.88); mesh(pumpGroup,new THREE.TorusGeometry(.52,.12,20,54,Math.PI*1.65),M.pump,[.02,.08,0],[Math.PI/2,0,-.42],"EQ-002","volute-scroll"); mesh(pumpGroup,new THREE.CylinderGeometry(.42,.42,.36,40),M.pump,[-.55,0,0],[0,0,Math.PI/2],"EQ-002"); flange(pumpGroup,[-.8,0,0],"x",.62,"EQ-002"); mesh(pumpGroup,new THREE.CylinderGeometry(.32,.32,.75,36),M.pump,[0,.9,0],null,"EQ-002"); flange(pumpGroup,[0,1.32,0],"y",.5,"EQ-002"); mesh(pumpGroup,new THREE.CylinderGeometry(.31,.31,.45,36),M.pump,[.58,0,0],[0,0,Math.PI/2],"EQ-002","bearing"); mesh(pumpGroup,new THREE.TorusGeometry(.33,.045,10,36),M.dark,[.58,0,0],[0,Math.PI/2,0],"EQ-002","bearing-ring"); [.38,.7].forEach(x=>mesh(pumpGroup,new THREE.BoxGeometry(.34,.32,.58),M.pump,[x,-.55,0],null,"EQ-002","bearing-foot")); mesh(pumpGroup,new THREE.CylinderGeometry(.08,.08,.24,14),M.steel,[.1,.72,.45],[.5,0,0],"EQ-002","oil-port"); indicators["EQ-002"]=mesh(pumpGroup,new THREE.TorusGeometry(.36,.035,12,36),M.alarm,[.58,0,0],[0,Math.PI/2,0],"EQ-002","alarm-ring");
  const motorGroup=new THREE.Group(); skid.add(motorGroup); motorGroup.position.x=1.05; mesh(motorGroup,new THREE.CylinderGeometry(.62,.62,1.52,48),M.motor,[0,0,0],[0,0,Math.PI/2],"EQ-003","stator"); for(let a=0;a<Math.PI*2;a+=Math.PI/18)mesh(motorGroup,new THREE.BoxGeometry(1.42,.11,.026),M.motor,[0,Math.cos(a)*.65,Math.sin(a)*.65],[a,0,0],"EQ-003","cooling-fin"); mesh(motorGroup,new THREE.CylinderGeometry(.69,.69,.18,42),M.steel,[.84,0,0],[0,0,Math.PI/2],"EQ-003"); mesh(motorGroup,new THREE.CylinderGeometry(.72,.72,.28,42),M.motor,[.98,0,0],[0,0,Math.PI/2],"EQ-003","fan-cover"); for(let a=0;a<Math.PI*2;a+=Math.PI/8)mesh(motorGroup,new THREE.BoxGeometry(.04,.95,.025),M.dark,[1.13,Math.cos(a)*.28,Math.sin(a)*.28],[a,0,Math.PI/2],"EQ-003","fan-grille"); mesh(motorGroup,new THREE.BoxGeometry(.68,.4,.58),M.motor,[0,.8,0],null,"EQ-003","terminal-box"); boxEdge(motorGroup,[.68,.4,.58],[0,.8,0],M.dark); for(let i=-1;i<=1;i+=1)mesh(motorGroup,new THREE.CylinderGeometry(.06,.06,.11,16),M.dark,[.12*i,.62,.34],[Math.PI/2,0,0],"EQ-003","cable-gland"); mesh(motorGroup,new THREE.CylinderGeometry(.11,.11,.85,24),M.steel,[-1.08,0,0],[0,0,Math.PI/2],"EQ-003","shaft"); [-.45,.45].forEach(x=>[-.43,.43].forEach(z=>mesh(motorGroup,new THREE.BoxGeometry(.34,.26,.34),M.motor,[x,-.68,z],null,"EQ-003","motor-foot"))); addIndicator(motorGroup,"EQ-003",[.25,1.02,.3]);
  mesh(skid,new THREE.CylinderGeometry(.23,.23,.22,24),M.power,[.05,0,0],[0,0,Math.PI/2],"EQ-003","motor-hub"); mesh(skid,new THREE.CylinderGeometry(.23,.23,.22,24),M.power,[-.27,0,0],[0,0,Math.PI/2],"EQ-002","pump-hub"); mesh(skid,new THREE.CylinderGeometry(.1,.1,.5,20),M.steel,[-.11,0,0],[0,0,Math.PI/2],null,"coupling-shaft"); mesh(skid,new THREE.CylinderGeometry(.38,.38,.7,28,1,true,0,Math.PI),M.power,[-.1,0,0],[0,0,Math.PI/2],null,"coupling-guard");
  targets["EQ-003"]=new THREE.Vector3(-.2,.8,.45);

  const hx=groupAt("HX-01",[4.85,0,-2.05],1.05); mesh(hx,new THREE.BoxGeometry(1.5,2.25,.95),M.stainless,[0,.2,0],null,"HX-01","plate-pack"); for(let x=-.64;x<=.64;x+=.095)mesh(hx,new THREE.BoxGeometry(.028,1.9,1.02),x%2?M.dark:M.light,[x,.2,0],null,"HX-01","heat-plate"); mesh(hx,new THREE.BoxGeometry(1.95,.14,1.25),M.dark,[0,-.94,0],null,"HX-01"); [[-.52,.78],[.52,.78],[-.52,-.35],[.52,-.35]].forEach(([x,y])=>{mesh(hx,new THREE.CylinderGeometry(.18,.18,.35,24),M.water,[x,y,.62],[Math.PI/2,0,0],"HX-01");mesh(hx,new THREE.TorusGeometry(.23,.028,8,24),M.steel,[x,y,.82],null,"HX-01")}); [[-.72,-.48],[.72,-.48],[-.72,.48],[.72,.48]].forEach(([x,z])=>{mesh(hx,new THREE.CylinderGeometry(.035,.035,2.55,10),M.dark,[x,.2,z],null,"HX-01","tie-rod");[-1.08,1.48].forEach(y=>mesh(hx,new THREE.CylinderGeometry(.075,.075,.045,10),M.steel,[x,y,z],null,"HX-01","tie-nut"))}); mesh(hx,new THREE.BoxGeometry(1.85,.12,1.25),M.frame,[0,1.38,0],null,"HX-01"); addIndicator(hx,"HX-01",[.62,1.55,.55]);

  const compressor=groupAt("EQ-004",[4.75,0,2.15],1.15); const compBody=mat(0x738079,.14,.72); mesh(compressor,new THREE.BoxGeometry(2.35,2.1,1.55),compBody,[0,.16,0],null,"EQ-004"); boxEdge(compressor,[2.35,2.1,1.55],[0,.16,0],M.dark); mesh(compressor,new THREE.BoxGeometry(2.5,.18,1.7),M.dark,[0,-.92,0],null,"EQ-004"); mesh(compressor,new THREE.BoxGeometry(.82,.98,.035),M.grille,[-.58,-.08,.786],null,"EQ-004","intake-grille"); mesh(compressor,new THREE.BoxGeometry(.88,.62,.035),M.grille,[-.54,.72,.786],null,"EQ-004","cooler-grille"); mesh(compressor,new THREE.BoxGeometry(.62,.52,.07),M.dark,[.68,.48,.81],null,"EQ-004"); mesh(compressor,new THREE.BoxGeometry(.42,.19,.08),M.control,[.68,.56,.86],null,"EQ-004"); mesh(compressor,new THREE.CylinderGeometry(.07,.07,.08,16),M.red,[.9,.3,.86],[Math.PI/2,0,0],"EQ-004"); mesh(compressor,new THREE.BoxGeometry(.025,1.72,.02),M.dark,[.18,.08,.796],null,"EQ-004","door-seam"); mesh(compressor,new THREE.BoxGeometry(.025,.7,.025),M.dark,[1.06,.08,.805],null,"EQ-004","door-handle"); mesh(compressor,new THREE.CylinderGeometry(.17,.17,.36,24),M.steel,[.78,1.35,.12],null,"EQ-004","outlet-filter"); addIndicator(compressor,"EQ-004",[.82,1.52,.7]);
  const receiver=groupAt("AIR-01",[2.55,0,2.4],1.2); mesh(receiver,new THREE.CylinderGeometry(.55,.55,2.35,48),M.stainless,[0,.15,0],null,null,"air-receiver"); mesh(receiver,new THREE.SphereGeometry(.55,40,20,0,Math.PI*2,0,Math.PI/2),M.stainless,[0,1.32,0]); mesh(receiver,new THREE.SphereGeometry(.55,40,20,0,Math.PI*2,Math.PI/2,Math.PI/2),M.stainless,[0,-1.02,0]); [-.3,.3].forEach(x=>mesh(receiver,new THREE.BoxGeometry(.16,.55,.2),M.dark,[x,-1.28,0])); [-.65,.65].forEach(y=>mesh(receiver,new THREE.TorusGeometry(.56,.028,8,42),M.dark,[0,y+.15,0],[Math.PI/2,0,0])); mesh(receiver,new THREE.CylinderGeometry(.055,.055,.28,14),M.steel,[0,1.82,0]); mesh(receiver,new THREE.CylinderGeometry(.18,.18,.07,24),M.white,[0,1.98,0],[Math.PI/2,0,0],null,"pressure-gauge"); mesh(receiver,new THREE.CylinderGeometry(.035,.035,.34,12),M.steel,[0,-1.38,0]); mesh(receiver,new THREE.SphereGeometry(.08,16,12),M.red,[0,-1.58,0]); ladder(receiver,-.58,0,-.8,1.45,null);

  const valve=groupAt("XV-201",[.75,0,.45],2); mesh(valve,new THREE.SphereGeometry(.34,36,26),M.stainless,[0,1.95,0],null,"XV-201","valve-body"); flange(valve,[-.4,1.95,0],"x",.4,"XV-201"); flange(valve,[.4,1.95,0],"x",.4,"XV-201"); mesh(valve,new THREE.CylinderGeometry(.08,.08,.46,18),M.steel,[0,2.32,0],null,"XV-201"); mesh(valve,new THREE.CylinderGeometry(.38,.38,.35,32),M.air,[0,2.7,0],null,"XV-201","actuator"); mesh(valve,new THREE.TorusGeometry(.39,.035,8,32),M.dark,[0,2.86,0],[Math.PI/2,0,0],"XV-201"); mesh(valve,new THREE.TorusGeometry(.39,.035,8,32),M.dark,[0,2.54,0],[Math.PI/2,0,0],"XV-201"); mesh(valve,new THREE.BoxGeometry(.24,.18,.22),M.control,[.35,2.4,.05],null,"XV-201","positioner"); addIndicator(valve,"XV-201",[.25,3.02,.1]);

  pipe([[-6.35,-.1,2.25],[-5.8,.2,2.25],[-5.75,1.8,2.25],[-4.9,1.8,2.25]],.07,M.power,0xffc064,7,"power");
  pipe([[-4.9,-.65,2.25],[-4.9,-.75,1.1],[-3.1,-.75,.45],[-.2,-.7,.45],[-.2,.8,.45]],.065,M.power,0xffb14a,9,"power");
  pipe([[-5.2,-.2,-1.18],[-5.2,-.2,.45],[-3.8,-.2,.45],[-3.6,0,.45],[-3.35,0,.45]],.23,M.water,0x8cf3ff,14,"water");
  pipe([[-2.4,1.01,.45],[-2.4,1.95,.45],[.35,1.95,.45]],.22,M.water,0x9ef5ff,8,"water");
  pipe([[1.15,1.95,.45],[4.33,1.95,.45],[4.33,.78,.45],[4.33,.78,-1.23]],.22,M.water,0x9ef5ff,10,"water");
  pipe([[5.37,-.35,-1.23],[5.37,-.35,-.9],[6.3,-.35,-.9],[6.3,1.45,-.9],[6.3,1.45,-3.35],[.5,1.45,-3.45],[-5.2,1.35,-3.25],[-5.2,1.12,-2.25]],.22,M.return,0x72c1ff,18,"water");
  pipe([[5.53,1.53,2.27],[5.53,1.85,2.27],[2.55,1.85,2.27],[2.55,1.32,2.4]],.12,M.air,0xffe77a,9,"air");
  pipe([[2.55,1.35,2.4],[2.55,2.42,2.4],[1.1,2.42,2.4],[1.1,2.4,.72],[1.1,2.4,.61]],.07,M.air,0xffe77a,9,"air");
  pipe([[-3.25,1.2,2.45],[-2.2,1.75,2.45],[-2.2,1.75,.8],[-2.4,1.65,.45]],.035,M.control,0xc1a3ff,8,"control");
  pipe([[-3.25,1.12,2.45],[-1.2,1.45,2.45],[.75,2.95,1.5],[.75,2.95,.45]],.035,M.control,0xc1a3ff,8,"control");
  pipe([[-3.25,1.02,2.45],[-4.1,1.45,2.45],[-4.9,1.45,2.25]],.035,M.control,0xc1a3ff,6,"control");
  mesh(world,new THREE.CylinderGeometry(.36,.36,.48,24),M.steel,[-3.85,-.2,.45],[0,0,Math.PI/2],null,"strainer"); mesh(world,new THREE.CylinderGeometry(.48,.48,.12,26),M.steel,[-4.14,-.2,.45],[0,0,Math.PI/2]); mesh(world,new THREE.CylinderGeometry(.48,.48,.12,26),M.steel,[-3.56,-.2,.45],[0,0,Math.PI/2]);
  mesh(world,new THREE.CylinderGeometry(.16,.16,.42,22),M.light,[2.05,1.95,.45],[0,0,Math.PI/2],null,"flowmeter"); mesh(world,new THREE.BoxGeometry(.34,.28,.25),M.control,[2.05,2.28,.45],null,null,"flow-transmitter");
  function pipeSupport(x,z,height,width=.72){mesh(world,new THREE.BoxGeometry(.09,height,.09),M.frame,[x,-1.08+height/2,z]);mesh(world,new THREE.BoxGeometry(width,.09,.12),M.frame,[x,-1.03+height,z]);mesh(world,new THREE.BoxGeometry(.24,.05,.24),M.dark,[x,-.95,z])}
  [-1.3,.35,2.1,3.65].forEach(x=>pipeSupport(x,.45,2.72,.75)); [-3.9,-1.4,1.2,3.8].forEach(x=>pipeSupport(x,-3.4,2.26,.78));
  const rail=new THREE.Group();world.add(rail);for(let x=-1.8;x<=2.1;x+=.65){mesh(rail,new THREE.CylinderGeometry(.025,.025,.9,10),M.yellow,[x,-.62,-1.02]);mesh(rail,new THREE.CylinderGeometry(.028,.028,.68,10),M.yellow,[x,-.2,-1.02],[0,0,Math.PI/2])}mesh(rail,new THREE.CylinderGeometry(.035,.035,4.35,10),M.yellow,[.15,-.18,-1.02],[0,0,Math.PI/2]);
  function floorArrow(x,z,rot,color){const shape=new THREE.Shape();shape.moveTo(-.25,-.08);shape.lineTo(.08,-.08);shape.lineTo(.08,-.17);shape.lineTo(.32,0);shape.lineTo(.08,.17);shape.lineTo(.08,.08);shape.lineTo(-.25,.08);shape.closePath();const g=new THREE.ShapeGeometry(shape);const a=mesh(world,g,mat(color,.1,.4,color),[x,-1.105,z],[-Math.PI/2,0,rot]);a.material.emissiveIntensity=.35;return a}
  [-4.2,-2.9,-1.6,-.3,1,2.3,3.6].forEach(x=>floorArrow(x,-.72,0,0x2baacb)); [4.1,2.7,1.3,-.1,-1.5,-2.9,-4.3].forEach(x=>floorArrow(x,-4.05,Math.PI,0x3d7298));
  const safety=new THREE.Group();world.add(safety);[[6.8,-4.2],[6.8,3.9],[-6.8,-4.2]].forEach(([x,z])=>{mesh(safety,new THREE.CylinderGeometry(.06,.08,.9,12),M.yellow,[x,-.65,z]);mesh(safety,new THREE.TorusGeometry(.13,.025,8,18),M.black,[x,-.18,z],[Math.PI/2,0,0])});
  [[-5.2,1.8,-2.25],[-2.45,2.32,.45],[2.05,2.62,.45],[4.85,1.62,-2.62],[2.55,2.08,2.4]].forEach(([x,y,z],i)=>{mesh(world,new THREE.CylinderGeometry(.04,.04,.32,12),M.steel,[x,y+.16,z]);mesh(world,new THREE.CylinderGeometry(.15,.15,.065,24),M.white,[x,y+.36,z],[Math.PI/2,0,0],null,`gauge-${i}`);mesh(world,new THREE.BoxGeometry(.018,.09,.01),M.red,[x,y+.36,z+.036],null,null,"gauge-needle")});


  // Physical finishing details, grouped with their owning equipment.
  function nameplate(parent,id,position,title,subtitle) {
    const tex=canvasTexture((ctx,w,h)=>{
      ctx.fillStyle="#b3b8b3";ctx.fillRect(0,0,w,h);
      ctx.strokeStyle="#404742";ctx.lineWidth=12;ctx.strokeRect(14,14,w-28,h-28);
      ctx.fillStyle="#26332f";ctx.textAlign="center";ctx.font="bold 54px sans-serif";ctx.fillText(title,w/2,180);
      ctx.font="32px sans-serif";ctx.fillText(subtitle,w/2,280);
      ctx.font="28px sans-serif";ctx.fillText("DEMO / NOT OEM",w/2,385);
    });
    mesh(parent,new THREE.BoxGeometry(.44,.25,.014),new THREE.MeshStandardMaterial({map:tex,metalness:.4,roughness:.55}),position,null,id,"equipment-nameplate");
  }
  nameplate(controls,"EQ-001",[.05,-.22,.66],"VFD CONTROL","EQ-001");
  nameplate(compressor,"EQ-004",[.65,-.32,.8],"AIR COMPRESSOR","EQ-004");
  nameplate(motorGroup,"EQ-003",[.1,.1,.66],"AC MOTOR","EQ-003");
  // Water-tank nozzle meets the inlet pipe, rather than stopping short of the shell.
  mesh(tank,new THREE.CylinderGeometry(.27,.27,.24,24),M.water,[0,-.2,1.1],[Math.PI/2,0,0],"TK-01","suction-nozzle");
  flange(tank,[0,-.2,1.18],"z",.38,"TK-01");
  // Keep small unsupported instruments attached to the pipe they measure.
  world.children.filter(o=>o.name.startsWith("gauge-")||o.name==="gauge-needle").forEach(o=>o.visible=false);
  function instrument(position,circuit) {
    const g=new THREE.Group();g.userData.circuit=circuit;world.add(g);
    mesh(g,new THREE.CylinderGeometry(.025,.025,.26,12),M.steel,[position[0],position[1]+.13,position[2]]);
    mesh(g,new THREE.CylinderGeometry(.115,.115,.055,24),M.white,[position[0],position[1]+.34,position[2]],[Math.PI/2,0,0]);
    mesh(g,new THREE.BoxGeometry(.012,.065,.012),M.dark,[position[0]+.015,position[1]+.35,position[2]+.032],[0,0,-.4]);
  }
  instrument([2.8,2.17,.45],"water");
  instrument([2.55,2.49,2.4],"air");

  // Fade foreground architecture when inspecting machinery.
  const foregroundMaterials=[];
  [rack,tray].forEach(group=>group.traverse(object=>{
    if(!object.isMesh)return;
    object.material=object.material.clone();object.material.transparent=true;
    object.material.opacity=.34;object.material.depthWrite=false;object.castShadow=false;
    foregroundMaterials.push(object.material);
  }));
  world.children.forEach(object=>{
    const parameters=object.geometry&&object.geometry.parameters;
    if(parameters&&parameters.height>=5&&parameters.width<.3){
      object.material=object.material.clone();object.material.transparent=true;
      object.material.opacity=.25;object.material.depthWrite=false;object.castShadow=false;
      foregroundMaterials.push(object.material);
    }
  });


  // Solid hardware details at connection points.
  mesh(plc,new THREE.BoxGeometry(.2,.28,.09),M.black,[.34,.3,.57],null,"PLC-01","plc-network-port");
  for(let i=0;i<4;i++)mesh(plc,new THREE.BoxGeometry(.09,.027,.012),M.steel,[.34,.22+i*.052,.622],null,"PLC-01","network-socket");
  // Bearing shaft connects the pump housing to the coupling.
  mesh(skid,new THREE.CylinderGeometry(.11,.11,.48,24),M.steel,[-.39,0,0],[0,0,Math.PI/2],"EQ-002","bearing-shaft");
  // A perforated guard remains over the coupling: rotating parts are not exposed.
  for(let i=0;i<12;i++){
    const angle=i/11*Math.PI;
    mesh(skid,new THREE.BoxGeometry(.64,.022,.022),M.yellow,[-.1,Math.sin(angle)*.38,Math.cos(angle)*.38],null,"EQ-002","guard-bar");
  }
  // Air filter / regulator connects in series with the small pneumatic line.
  mesh(valve,new THREE.BoxGeometry(.18,.18,.2),M.steel,[.35,2.4,.4],null,"XV-201","regulator");
  mesh(valve,new THREE.CylinderGeometry(.06,.075,.23,16),M.stainless,[.35,2.2,.4],null,"XV-201","filter-bowl");
  mesh(valve,new THREE.CylinderGeometry(.045,.045,.11,16),M.black,[.35,2.55,.4],null,"XV-201","regulator-knob");
  pipe([[1.1,2.4,.85],[1.1,2.4,.62],[1.1,2.4,.61]],.025,M.control,0xaaaabb,0,"air");
  // Bolted pump cover and feet make the casing a mounted assembly.
  for(let i=0;i<10;i++){
    const angle=i*Math.PI/5;
    mesh(pumpGroup,new THREE.CylinderGeometry(.038,.038,.08,6),M.steel,[.25,Math.cos(angle)*.54,Math.sin(angle)*.54],[0,0,Math.PI/2],"EQ-002","casing-bolt");
  }
  [-.22,.22].forEach(x=>mesh(pumpGroup,new THREE.BoxGeometry(.28,.28,.74),M.pump,[x,-.74,0],null,"EQ-002","pump-foot"));
  // Compressors use louvres rather than a flat dark rectangle.
  for(let i=0;i<12;i++)mesh(compressor,new THREE.BoxGeometry(.72,.024,.045),M.dark,[-.58,-.5+i*.075,.81],[.2,0,0],"EQ-004","intake-louvre");
  // Outlet flanges align with the exchanger cooling-water ports.
  flange(hx,[-.52,.78,.82],"z",.27,"HX-01");
  flange(hx,[.52,-.35,.82],"z",.27,"HX-01");

  // Detailed geometry lives in the same world, at the original equipment positions.
  const cabinetModel=window.createFactoryEquipment(THREE,'cabinet');
  cabinetModel.root.position.set(-4.9,-1.03,2.25);cabinetModel.root.scale.set(.89,.9,1.18);world.add(cabinetModel.root);
  const pumpModel=window.createFactoryEquipment(THREE,'pump');
  pumpModel.root.position.set(-1.25,-1.03,.45);world.add(pumpModel.root);
  controls.visible=false;skid.visible=false;
  const inlineModels={'EQ-001':cabinetModel,'EQ-002':pumpModel,'EQ-003':pumpModel};
  for(const [id,group] of [['PLC-01',plc],['EQ-004',compressor],['TK-01',tank],['HX-01',hx],['XV-201',valve]])inlineModels[id]=window.addFactoryInternals(THREE,id,group);
  const uniqueInlineModels=[...new Set(Object.values(inlineModels))];
  cabinetModel.root.traverse(o=>{if(o.isMesh)o.userData.componentId='EQ-001';});
  pumpModel.root.traverse(o=>{if(o.isMesh)o.userData.componentId=['motor','terminal','rotor'].includes(o.userData.part)?'EQ-003':'EQ-002';});
  let inlineId=null,inlinePart=null,inlineTarget=new THREE.Vector3(),inlineDistance=5.8;
  function closeInlineEquipment(){
    inlineId=null;inlinePart=null;$('part-context').textContent='';uniqueInlineModels.forEach(m=>m.setExpanded(false));
    $('inspect-device').value='';
    $('inline-parts').hidden=true;$('open-equipment').textContent='展开内部';
    for(const m of uniqueInlineModels)m.selectables.forEach(o=>{if(o.userData.baseEmissive)o.material.emissive.copy(o.userData.baseEmissive);});
  }
  function openInlineEquipment(id){
    closeInlineEquipment();const model=inlineModels[id];if(!model)return;
    inlineId=id;model.setExpanded(true);yaw=0;pitch=0;zoom=1;
    const views={'EQ-001':[-4.9,.36,2.25,5.5],'EQ-002':[-1.25,.05,.45,8.8],'EQ-003':[-.2,.2,.45,4.6],'PLC-01':[-3.25,.15,2.45,4.6],'EQ-004':[4.75,.16,2.15,5.6],'TK-01':[-5.2,0,-2.25,5.8],'HX-01':[4.85,.2,-2.05,5],'XV-201':[.75,2.4,.45,2.8]};
    const v=views[id];inlineTarget.set(v[0],v[1],v[2]);inlineDistance=v[3];$('inspect-device').value=id;
    $('inline-parts').hidden=false;$('open-equipment').textContent='收起内部';
    $('inline-part-title').textContent='已原位展开 · 点击零件查看';
    $('inline-part-desc').textContent='仍在当前现场，周围设备和连接保持不变。选择零件可放大，AI 调查继续使用当前设备的报警数据。';
    const entries=Object.entries(model.parts).filter(([key])=>id==='EQ-003'?['motor','terminal','rotor','coupling'].includes(key):true);
    $('inline-part-list').innerHTML=entries.map(([key,p])=>'<button data-inline-part="'+key+'">'+p.title+'</button>').join('');
    $('inline-part-list').querySelectorAll('button').forEach(b=>b.onclick=()=>selectInlinePart(b.dataset.inlinePart));
    document.querySelector('.detail-scroll').scrollTop=0;
  }
  function selectInlinePart(key){
    const model=inlineModels[inlineId],p=model?.parts[key];if(!p)return;
    // Motor parts switch the business context too, avoiding a pump alarm on a motor selection.
    const component=model===pumpModel?(['motor','terminal','rotor'].includes(key)?'EQ-003':'EQ-002'):inlineId;
    if(state.selected!==component){selectComponent(component,false);inlineId=component;$('inspect-device').value=component;}
    inlinePart=key;$('inline-part-title').textContent=p.title;$('inline-part-desc').textContent=p.desc;
    $('inline-part-list').querySelectorAll('button').forEach(b=>b.classList.toggle('active',b.dataset.inlinePart===key));
    const mapping={bearing:["bearing","motor-vibration"],seal:["pump-seal"],terminal:["motor-current"],motor:["motor-vibration","motor-current"],vfd:["vfd-hot"],fan:["vfd-hot"],cooler:["air-hot"],level:["tank-low"],positioner:["low-flow"],actuator:["valve-air"],actuation:["valve-air"],feedback:["low-flow"],network:["plc-comms"],plates:["hx-pressure"],ports:["hx-temperature"],channels:["hx-pressure"]};
    const keys=mapping[key]||[],matches=state.events.filter(e=>faultProfiles[e.key].id===component&&keys.includes(e.key));
    const linked=matches.find(e=>e.signal!=="recovered")||matches[0];if(linked)state.selectedEventId=linked.eventId;
    const checks=[...new Set(keys.filter(k=>faultProfiles[k]?.id===component).flatMap(k=>faultProfiles[k].checks))];
    $('part-context').textContent=(checks.length?"关联测点："+checks.join("、"):"无直接测点；结构展示不等同于故障")+"。本设备历史工单："+allHistoryOrders().filter(o=>o.componentId===component).length+" 条。";
    renderDetail();renderAlarmList();resetAgent();
    model.root.updateWorldMatrix(true,true);const bounds=new THREE.Box3();
    model.selectables.forEach(o=>{
      if(!o.userData.baseEmissive){o.material=o.material.clone();o.userData.baseEmissive=o.material.emissive.clone();}
      o.material.emissive.copy(o.userData.baseEmissive);if(o.userData.part!==key)return;
      o.material.emissive.setHex(0x225348);
      for(let n=o;n;n=n.parent)if(!n.visible)return;
      bounds.expandByObject(o);
    });
    if(!bounds.isEmpty()){
      const size=bounds.getSize(new THREE.Vector3());inlineTarget.copy(world.worldToLocal(bounds.getCenter(new THREE.Vector3())));
      inlineDistance=Math.max(1.5,Math.max(size.y,size.x/Math.max(.5,camera.aspect),size.z)*2.8+.35);
      zoom=1;yaw=0;pitch=0;
    }
    document.querySelector('.detail-scroll').scrollTop=0;
  }
  $('open-equipment').onclick=()=>{if(inlineId){closeInlineEquipment();return;}if(!inlineModels[state.selected]){showToast('请先点击设备或从查看设备列表中选择');return;}selectComponent(state.selected,true);};
  $('inspect-device').onchange=e=>{if(e.target.value)selectComponent(e.target.value,true);};

  // Each hotspot uses the physical part location, not a generic device status lamp.
  const hotspotMeshes=[];
  Object.entries(faultProfiles).forEach(([key,p])=>{
    const material=new THREE.MeshBasicMaterial({color:0xff5949,transparent:true,opacity:.18,depthWrite:false});
    const hotspot=mesh(world,new THREE.BoxGeometry(...p.size),material,p.point,null,p.id,"fault-hotspot");
    hotspot.castShadow=false;hotspot.receiveShadow=false;hotspot.userData.faultKey=key;
    const outline=new THREE.LineSegments(new THREE.EdgesGeometry(hotspot.geometry),new THREE.LineBasicMaterial({color:0xff7964}));
    hotspot.add(outline);hotspotMeshes.push(hotspot);
  });
  const highlightedParts=[];
  world.traverse(object=>{
    if(!object.isMesh||object.name==="fault-hotspot")return;
    const mapping={bearing:["bearing","bearing-ring"],"motor-vibration":["motor","shaft"],"vfd-hot":["vfd","fan"],
      "air-low":["separator","outlet-filter"],"low-flow":["feedback","actuation","positioner"],"tank-low":["level","level-glass"],
      "hx-pressure":["plates","channels","plate-pack","heat-plate"],"plc-comms":["network","plc-network-port"],
      "pump-seal":["seal"],"motor-current":["terminal"],"air-hot":["cooler"],"tank-hot":["level","water"],"valve-air":["actuation","feedback"],"hx-temperature":["ports"]};
    const keys=Object.entries(faultProfiles).filter(([k,p])=>object.userData.componentId===p.id&&(mapping[k]||[]).some(name=>name===object.name||name===object.userData.part)).map(([k])=>k);
    if(keys.length&&object.material.emissive){object.material=object.material.clone();highlightedParts.push({object,keys,color:object.material.emissive.clone(),intensity:object.material.emissiveIntensity});}
  });
  const nominalTargets=Object.fromEntries(Object.entries(targets).map(([id,v])=>[id,v.clone()]));
  window.applyFactoryFinish(THREE,renderer,scene,world);
  let showFlow=false;
  $('toggle-flow').onclick=()=>{showFlow=!showFlow;$('toggle-flow').textContent=showFlow?'隐藏流向':'显示流向';$('toggle-flow').setAttribute('aria-pressed',String(showFlow));};
  const inspectionContextMeshes=[];
  world.traverse(o=>{
    if(!o.isMesh||o.name==='fault-hotspot')return;
    let n=o,circuit=false;while(n&&n!==world){if(n.userData.circuit)circuit=true;n=n.parent;}
    if(o.name==='concrete-floor')return;
    o.material=o.material.clone();inspectionContextMeshes.push({object:o,opacity:o.material.opacity,transparent:o.material.transparent,depthWrite:o.material.depthWrite,castShadow:o.castShadow});
  });
  let previousInspection=undefined;
  function updateInspectionContext(){
    if(previousInspection===inlineId)return;previousInspection=inlineId;
    const keep=inlineId==='EQ-002'||inlineId==='EQ-003'?new Set(['EQ-002','EQ-003']):new Set([inlineId]);
    inspectionContextMeshes.forEach(({object,opacity,transparent,depthWrite,castShadow})=>{
      const ghost=Boolean(inlineId&&!keep.has(object.userData.componentId));
      object.userData.inspectionGhost=ghost;object.material.opacity=ghost?Math.min(.04,opacity):opacity;object.material.transparent=ghost||transparent;object.material.depthWrite=ghost?false:depthWrite;object.material.needsUpdate=true;object.castShadow=ghost?false:castShadow;
    });
  }
  function updateFaultVisuals(time=0) {
    const activeKeys=new Set(unresolvedEvents().map(e=>e.key)),p=selectedProfile();
    hotspotMeshes.forEach(h=>{
      h.visible=activeKeys.has(h.userData.faultKey)&&(!focusComponentMap[state.focus]||focusComponentMap[state.focus].has(h.userData.componentId));
      if(h.visible)h.material.opacity=.018;
    });
    highlightedParts.forEach(({object,keys,color,intensity})=>{
      if(!object.material.emissive)return;
      if(keys.some(key=>activeKeys.has(key))){object.material.emissive.setHex(0xb3210e);object.material.emissiveIntensity=.45;}
      else {object.material.emissive.copy(color);object.material.emissiveIntensity=intensity;}
    });
    Object.entries(nominalTargets).forEach(([id,v])=>targets[id].copy(v));
    if(p&&unresolvedEvents().some(e=>e.eventId===state.selectedEventId))targets[p.id]=new THREE.Vector3(...p.point).add(new THREE.Vector3(0,p.size[1]/2+.3,0));
  }
  function updateIndicators(){updateFaultVisuals();Object.entries(indicators).forEach(([id,item])=>{const status=componentState(id);item.material=status==="unknown"?M.light:M[status]||M.green;item.scale.setScalar(.38)})}

  const focusTargets={all:new THREE.Vector3(0,.55,0),power:new THREE.Vector3(-2.7,.65,1.5),water:new THREE.Vector3(0,.65,-.8),air:new THREE.Vector3(3.6,.85,2.1),control:new THREE.Vector3(-1.5,1.1,1.6)};
  const focusComponentMap={all:null,power:new Set(["EQ-001","EQ-003","EQ-002"]),water:new Set(["TK-01","EQ-002","XV-201","HX-01"]),air:new Set(["EQ-004","AIR-01","XV-201"]),control:new Set(["PLC-01","EQ-001","XV-201"])};
  const focusDefaultSelection={power:"EQ-001",water:"EQ-002",air:"EQ-004",control:"PLC-01"};
  function applyFocusVisibility(){
    const allowed=focusComponentMap[state.focus];
    foregroundMaterials.forEach(material=>{material.opacity=allowed ? .12 : .34;});
    world.traverse((object)=>{
      if(object===world)return;
      const componentId=object.userData&&object.userData.componentId;
      const circuit=object.userData&&object.userData.circuit;
      if(componentId)object.visible=!allowed||allowed.has(componentId);
      else if(circuit)object.visible=!allowed||circuit===state.focus;
    });
  }
  document.querySelectorAll("[data-focus]").forEach((button)=>button.addEventListener("click",()=>{
    closeInlineEquipment();
    state.focus=button.dataset.focus;
    focusComponentId=null;
    const allowed=focusComponentMap[state.focus];
    if(allowed&&!allowed.has(state.selected))state.selected=focusDefaultSelection[state.focus];
    document.querySelectorAll("[data-focus]").forEach(b=>b.classList.toggle("active",b===button));
    els.sceneTitle.textContent={all:"完整车间与全部回路",power:"动力传动链",water:"循环水工艺回路",air:"仪表气回路",control:"PLC 控制与数据"}[state.focus];
    applyFocusVisibility();renderLabels();renderDetail();resetAgent();updateIndicators();
  }));
  $("focus-alarm").addEventListener("click",()=>{if(!alarmSourceId()){showToast("当前没有活动报警");return}selectComponent(currentScenario().selected,true)});
  $("reset-view").addEventListener("click",()=>{closeInlineEquipment();yaw=-.42;pitch=.04;zoom=1;focusComponentId=null;state.focus="all";els.sceneTitle.textContent="完整车间与全部回路";document.querySelectorAll("[data-focus]").forEach((button)=>button.classList.toggle("active",button.dataset.focus==="all"));applyFocusVisibility();renderLabels()});

  let yaw=-.42,pitch=.04,zoom=1,dragging=false,moved=false,lastX=0,lastY=0,focusComponentId=null;
  els.stage.addEventListener("pointerdown",e=>{if(e.target.closest(".component-label"))return;dragging=true;moved=false;lastX=e.clientX;lastY=e.clientY;els.stage.classList.add("dragging");els.stage.setPointerCapture(e.pointerId)});
  els.stage.addEventListener("pointermove",e=>{if(!dragging)return;const dx=e.clientX-lastX,dy=e.clientY-lastY;if(Math.abs(dx)+Math.abs(dy)>3)moved=true;yaw+=dx*.007;pitch=Math.max(-.08,Math.min(.38,pitch+dy*.004));lastX=e.clientX;lastY=e.clientY});
  els.stage.addEventListener("pointerup",e=>{if(e.target.closest('.component-label'))return;dragging=false;els.stage.classList.remove("dragging");if(els.stage.hasPointerCapture(e.pointerId))els.stage.releasePointerCapture(e.pointerId);if(moved)return;const rect=renderer.domElement.getBoundingClientRect();pointer.x=((e.clientX-rect.left)/rect.width)*2-1;pointer.y=-((e.clientY-rect.top)/rect.height)*2+1;raycaster.setFromCamera(pointer,camera);const hit=raycaster.intersectObjects(world.children,true).find(x=>{let n=x.object;while(n){if(!n.visible)return false;n=n.parent;}return x.object.userData.componentId&&x.object.name!=='fault-hotspot'&&!x.object.userData.inspectionGhost;});if(hit){const object=hit.object,model=inlineModels[inlineId];if(model&&object.userData.part&&model.selectables.includes(object))selectInlinePart(object.userData.part);else selectComponent(object.userData.componentId,true);}else $('reset-view').click();});
  els.stage.addEventListener("wheel",e=>{e.preventDefault();zoom=Math.max(.66,Math.min(1.5,zoom+Math.sign(e.deltaY)*.06))},{passive:false});
  function resize(){const w=els.stage.clientWidth,h=els.stage.clientHeight;if(!w||!h)return;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix()}new ResizeObserver(resize).observe(els.stage);resize();

  function updateLabelPositions(){const rect=els.stage.getBoundingClientRect();els.labels.querySelectorAll("[data-component]").forEach(label=>{const target=targets[label.dataset.component];if(!target)return;const p=world.localToWorld(target.clone()).project(camera);label.style.left=`${(p.x*.5+.5)*rect.width}px`;label.style.top=`${(-p.y*.5+.5)*rect.height}px`;label.hidden=p.z>1||Math.abs(p.x)>.86||Math.abs(p.y)>.92})}
  function animate(time){requestAnimationFrame(animate);world.rotation.y+=(yaw-world.rotation.y)*.075;world.rotation.x+=(pitch-world.rotation.x)*.075;const target=focusComponentId&&targets[focusComponentId]?targets[focusComponentId]:focusTargets[state.focus];const base=(focusComponentId?7.2:state.focus==="all"?17.8:12.8)*Math.max(1,1.05/camera.aspect);if(inlineId){
 const center=world.localToWorld(inlineTarget.clone());
 const d=inlineDistance*zoom*(inlinePart?1:Math.max(1,.7/camera.aspect));
 const offset=inlineId==='TK-01'?new THREE.Vector3(d*.7,d*.28,d*.6):inlineId==='HX-01'?new THREE.Vector3(-d*.7,d*.28,d*.6):inlineId==='EQ-003'&&inlinePart==='terminal'?new THREE.Vector3(d*.4,d*.8,d*.65):inlinePart==='fan'?new THREE.Vector3(d,d*.12,d*.2):new THREE.Vector3(d*.06,d*.12,d);
 camera.position.lerp(center.clone().add(offset),.12);camera.lookAt(center);
 }else{camera.position.lerp(new THREE.Vector3(base*.62*zoom,base*.36*zoom,base*zoom),.08);camera.lookAt(world.localToWorld(target.clone()));}flowObjects.forEach((flow,groupIndex)=>flow.particles.forEach((particle,index)=>{particle.visible=showFlow&&(!focusComponentMap[state.focus]||flow.circuit===state.focus);const t=(time*flow.speed+index/flow.particles.length+groupIndex*.07)%1;particle.position.copy(flow.curve.getPointAt(t))}));Object.entries(indicators).forEach(([id,item])=>{const status=componentState(id);if(status==="alarm")item.material.emissiveIntensity=.6+Math.sin(time*.006)*.45;else if(status==="warning")item.material.emissiveIntensity=.45+Math.sin(time*.004)*.2});updateFaultVisuals(time);controls.visible=false;skid.visible=false;
 uniqueInlineModels.forEach(m=>{m.setExpanded(m===inlineModels[inlineId]);m.tick();});
 updateInspectionContext();renderer.render(scene,camera);updateLabelPositions();els.labels.style.display=inlineId?'none':''}

  els.scenario.innerHTML='<option value="custom" disabled>自定义叠加报警</option>'+Object.entries(multiPresets).map(([key,s])=>'<option value="'+key+'">'+s.label+'</option>').join("")+Object.entries(scenarios).map(([key,s])=>'<option value="'+key+'">'+s.label+'</option>').join("");
  const injector=document.getElementById("fault-inject-select");
  injector.innerHTML=Object.entries(faultProfiles).map(([key,p])=>'<option value="'+key+'">'+p.id+' · '+p.title+'</option>').join("");
  document.getElementById("inject-fault").addEventListener("click",()=>{
    const key=injector.value;
    if(rawEvents().some(e=>e.key===key)){showToast("该原始信号仍异常，请先核查测点；不会重复注入同一信号");return;}
    const event={key,eventId:Date.now()+"-"+key,startedAt:Date.now(),signal:"fault"};state.events.push(event);
    state.scenario="custom";els.scenario.value="custom";state.aiRunning=false;
    chooseAlarm(event.eventId);renderHeader();renderDetail();updateIndicators();renderAlarmList();
  });
  $("data-quality").addEventListener("change",e=>{dataQuality=e.target.value;renderHeader();renderDetail();renderLabels();updateIndicators();resetAgent();});
  $("demo-role").addEventListener("change",e=>{actorRole=e.target.value;const o=Object.values(state.orders).find(o=>o.number===els.orderDialog.dataset.orderNumber);if(els.orderDialog.open&&o)openOrderDetail(o);});
  function setSimulationSignal(event,signal){
    if(!event||!state.events.includes(event)||!["fault","recovered"].includes(signal))return false;
    if(event.signal===signal)return true;
    const previousSignal=event.signal,previousSelected=state.selectedEventId,eventCount=state.events.length;
    const previousDisposition=event.disposition;
    if(signal==="fault"&&(orderForEvent(event)?.statusKey==="completed"||event.disposition?.status==="closed")){
      if(rawEvents().some(e=>e.key===event.key)){showToast("同一信号已有活动事件，请直接查看该事件");return false;}
      const next={key:event.key,eventId:Date.now()+"-"+event.key,signal:"fault",startedAt:Date.now()};state.events.push(next);state.selectedEventId=next.eventId;
    }else event.signal=signal;
    if(event.disposition)event.disposition={...event.disposition,audit:[...(event.disposition.audit||[]),{at:new Date().toISOString(),role:actorRole,action:"模拟信号："+signal}]};
    if(!persistSnapshot()){event.signal=previousSignal;event.disposition=previousDisposition;state.events.length=eventCount;state.selectedEventId=previousSelected;return false;}
    sampledAt=Date.now();const order=orderForEvent(event);if(order)audit(order,"模拟信号："+signal);
    renderAlarmList();renderHeader();renderDetail();renderLabels();resetAgent();updateIndicators();showToast("仅更改模拟信号，不会自动完成工单");
    return true;
  }
  $("signal-state").addEventListener("change",e=>setSimulationSignal(selectedEvent(),e.target.value));
  dispositionUI=window.createDispositionUI({
    events:()=>state.events,selected:()=>selectedEvent(),order:orderForEvent,profile:e=>faultProfiles[e.key],priority:e=>D.risk[e.key],
    role:()=>actorRole,setRole:role=>{actorRole=role;$("demo-role").value=role;resetAgent();},
    investigated:()=>investigationResults.has(investigationKey()),save:persistSnapshot,toast:showToast,
    qualityScope,qualitySummary,setSignal:setSimulationSignal,
    followUp:(event,{note,result})=>Q.recordFollowUp({event,profile:faultProfiles[event.key],availableNames:availableByDevice[faultProfiles[event.key].id],role:actorRole,note,result,baseQuality:dataQuality,metrics:Object.fromEntries(Object.keys(components).map(id=>[id,liveMetrics(id)])),events:state.events,profiles:faultProfiles,availableByDevice,channelsByPoint,now:new Date().toISOString()}),
    capture:e=>({eventId:e.eventId,key:e.key,device:faultProfiles[e.key].id,title:faultProfiles[e.key].title,startedAt:e.startedAt,threshold:faultProfiles[e.key].threshold,originalProfileValues:{...faultProfiles[e.key].values},signal:e.signal,source:"本地模拟器（未接入PLC）",capturedAt:new Date().toISOString(),quality:effectiveQuality(faultProfiles[e.key].id),pointQuality:Object.fromEntries(availableByDevice[faultProfiles[e.key].id].map(name=>[name,metricQuality(faultProfiles[e.key].id,name)])),metrics:liveMetrics(faultProfiles[e.key].id)}),
    refresh:()=>{renderAlarmList();renderHeader();renderDetail();renderLabels();resetAgent();updateIndicators();document.querySelector('.detail-scroll').scrollTop=0;},
    choose:id=>{switchPage("monitor");chooseAlarm(id);}
  });
  els.scenario.value=state.scenario;
  renderHeader(); renderLabels(); renderDetail(); resetAgent(); updateIndicators(); renderHistory(); applyFocusVisibility(); renderAlarmList();
  setTimeout(()=>loading.classList.add("hidden"),250);
  requestAnimationFrame(animate);
})();
