const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const A = require('./alarm-disposition.js');
const D = require('./demo-domain.js');
const Q = require('./point-quality.js');

// Execute the actual app declarations without starting its DOM or 3D scene.
// Explicit anchors intentionally fail if these app sections are renamed/moved.
const source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
function section(start, end) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first + start.length);
  assert.ok(first >= 0 && last > first, `App extraction anchors missing: ${start} -> ${end}`);
  return source.slice(first, last);
}
const declarations = [
  section('  const scenarios = {', '  function orderForEvent(event)'),
  section('  function orderForEvent(event)', '  function chooseAlarm(eventId)'),
  section('  function liveMetrics(id)', '  function adviceFor(id)'),
  section('  function currentScenario()', '  function statusText(value)'),
  section('  function resolvedMetrics(id)', '  function trendConfig()'),
  section('  function canInvestigate()', '  function syncOrderAction(existing)'),
  'globalThis.testConfig = { scenarios, faultProfiles, components };'
].join('\n');
function app(events, selected = 'EQ-002', orders = {}) {
  const context = vm.createContext({
    A, D, Q, dataQuality: 'online', actorRole: 'engineer',
    state: { events, orders, selected, selectedEventId: events[0]?.eventId }
  });
  vm.runInContext(declarations, context, { filename: 'app-disposition-extract.js' });
  return context;
}
const plain = value => JSON.parse(JSON.stringify(value));
const at = '2026-09-10T03:00:00.000Z';
const later = '2026-09-10T03:10:00.000Z';
const event = (key, overrides = {}) => ({ key, eventId: key + '-event', startedAt: 1, signal: 'fault', ...overrides });
function closeFalseAlarm(record) {
  const submitted = A.transition({ ...record.disposition, reason: 'sensor', note: '已现场核对独立仪表，确认传感器漂移。', acknowledged: true }, 'submit', 'engineer', D.risk[record.key] <= 2 || A.requiresReview(record.key, D.risk[record.key]), at);
  record.disposition = submitted.status === 'pending_review' ? A.transition(submitted, 'approve', 'supervisor', true, later) : submitted;
}
let count = 0;
function test(name, fn) { fn(); count++; console.log('PASS ' + name); }

test('14 项误报结案均不改变任一设备原始模拟测点', () => {
  const keys = Object.keys(D.risk);
  assert.equal(keys.length, 14);
  for (const key of keys) {
    const record = event(key);
    const context = app([record]);
    const ids = Object.keys(context.testConfig.components);
    const before = Object.fromEntries(ids.map(id => [id, plain(context.liveMetrics(id))]));
    closeFalseAlarm(record);
    for (const id of ids) assert.deepEqual(plain(context.liveMetrics(id)), before[id], `${key} changed ${id} measurements`);
    assert.equal(record.signal, 'fault', key);
    assert.equal(context.rawEvents().length, 1, key);
  }
});
test('轴承误报结案仍保留 286 流量和 0.46 出口压力', () => {
  const record = event('bearing');
  const context = app([record]);
  closeFalseAlarm(record);
  const metrics = Object.fromEntries(context.liveMetrics('EQ-002').map(row => row.slice(0, 2)));
  assert.equal(metrics['循环流量'], 286);
  assert.equal(metrics['出口压力'], 0.46);
  assert.equal(context.currentScenario().flow, 286);
  assert.equal(context.currentScenario().pressure, 0.46);
});
test('关闭一条误报不会移除其他设备的活动报警', () => {
  const records = [event('bearing'), event('low-flow'), event('tank-hot')];
  const context = app(records);
  closeFalseAlarm(records[0]);
  assert.deepEqual(plain(context.unresolvedEvents().map(e => e.key)), ['low-flow', 'tank-hot']);
  assert.equal(context.rawEvents().length, 3);
  assert.equal(context.componentState('XV-201'), 'alarm');
  assert.equal(context.componentState('TK-01'), 'alarm');
  assert.equal(context.componentState('EQ-002'), 'unknown');
  assert.equal(context.currentScenario().selected, 'XV-201');
});
test('同设备另一项真实故障不会被误报结案覆盖', () => {
  const records = [event('bearing'), event('pump-seal')];
  const context = app(records);
  closeFalseAlarm(records[0]);
  assert.equal(context.componentState('EQ-002'), 'alarm');
  assert.equal(context.effectiveQuality('EQ-002'), 'untrusted');
  assert.deepEqual(plain(context.unresolvedEvents().map(e => e.key)), ['pump-seal']);
  assert.equal(context.liveMetrics('EQ-002').find(row => row[0] === '泄漏量')[1], 48);
});
test('轴承传感器误报只影响温度，不影响水泵其他读数或系统表头', () => {
  const record = event('bearing');
  const context = app([record]);
  closeFalseAlarm(record);
  assert.equal(context.effectiveQuality('EQ-002'), 'untrusted');
  assert.equal(context.effectiveQuality('SYS-01'), 'online');
  assert.equal(context.effectiveQuality('EQ-003'), 'online');
  assert.equal(context.metricQuality('EQ-002','轴承温度'), 'untrusted');
  for (const name of ['振动 RMS','循环流量','出口压力','泄漏量']) assert.equal(context.metricQuality('EQ-002',name), 'online');
  assert.equal(context.componentState('EQ-002'), 'unknown');
  assert.equal(context.attentionEvents().length, 1);
  assert.equal(context.unresolvedEvents().length, 0);
});
test('已关闭的原始信号恢复后还需校验，不会自动变为可信', () => {
  const record = event('bearing');
  const context = app([record]);
  closeFalseAlarm(record);
  record.signal = 'recovered';
  assert.equal(context.effectiveQuality('EQ-002'), 'untrusted');
  assert.equal(context.effectiveQuality('SYS-01'), 'online');
  assert.equal(context.componentState('EQ-002'), 'unknown');
  assert.equal(context.rawEvents().length, 0);
  assert.equal(context.attentionEvents().length, 1);
  record.disposition = Q.recordFollowUp({event:record,profile:context.testConfig.faultProfiles.bearing,availableNames:context.liveMetrics('EQ-002').map(m=>m[0]),role:'engineer',note:'独立测温已与传感器对照，结果一致。',result:'pass',baseQuality:'online',metrics:plain(context.liveMetrics('EQ-002')),events:[record],now:later});
  assert.equal(context.metricQuality('EQ-002','轴承温度'),'online');
  assert.equal(context.attentionEvents().length,0);
});
test('信号恢复不会清除观察待复核或已驳回的提醒', () => {
  for (const status of ['observing', 'pending_review', 'rejected']) {
    const record = event('bearing', { signal: 'recovered', disposition: { status } });
    const context = app([record]);
    assert.equal(context.rawEvents().length, 0, status);
    assert.equal(context.unresolvedEvents().length, 0, status);
    assert.equal(context.attentionEvents().length, 1, status);
    assert.equal(record.disposition.status, status);
  }
});
test('未知过期或缺失信号持续保留报警和原始故障测点', () => {
  for (const signal of ['unknown', 'stale', undefined]) {
    const record = event('bearing', { signal });
    const context = app([record]);
    assert.equal(context.rawEvents().length, 1);
    assert.equal(context.attentionEvents().length, 1);
    assert.equal(context.liveMetrics('EQ-002').find(row => row[0] === '轴承温度')[1], 86.4);
    closeFalseAlarm(record);
    assert.equal(context.effectiveQuality('EQ-002'), 'untrusted');
    assert.equal(context.attentionEvents().length, 1);
    assert.equal(record.signal, signal);
  }
});
test('PLC 通信故障只影响所映射的采集通道，其他通道继续有效', () => {
  const record = event('plc-comms');
  const context = app([record]);
  closeFalseAlarm(record);
  assert.equal(context.effectiveQuality('PLC-01'),'stale');
  for (const id of ['EQ-001','EQ-002','EQ-003','EQ-004','TK-01','HX-01','XV-201','SYS-01']) assert.equal(context.effectiveQuality(id), 'online', id);
  record.signal = 'recovered';
  assert.equal(context.effectiveQuality('EQ-002'), 'online');
});
test('工单复测使用工单设备质量而不是当前选中设备质量', () => {
  const bearing = event('bearing');
  const seal = event('pump-seal', { signal: 'recovered' });
  const motor = event('motor-vibration', { signal: 'recovered' });
  const context = app([bearing, seal, motor], 'EQ-002');
  closeFalseAlarm(bearing);
  const motorOrder = { eventId: motor.eventId, componentId: 'EQ-003', faultKey: motor.key };
  const pumpOrder = { eventId: seal.eventId, componentId: 'EQ-002', faultKey: seal.key };
  assert.equal(context.effectiveQuality(), 'untrusted');
  assert.equal(context.sampleOrder(motorOrder).status, 'pass');
  context.state.selected = 'EQ-003';
  assert.equal(context.effectiveQuality(), 'online');
  assert.equal(context.sampleOrder(pumpOrder).status, 'pass');
});
test('阈值配置和重复上报均保留有效数据，不制造设备正常结论', () => {
  for (const reason of ['threshold','duplicate']) {
    const record=event('bearing');const context=app([record]);closeFalseAlarm(record);record.disposition.reason=reason;
    assert.equal(context.effectiveQuality('EQ-002'),'online');
    assert.equal(context.componentState('EQ-002'),'warning');
    assert.equal(context.liveMetrics('EQ-002')[0][1],86.4);
    assert.equal(context.attentionEvents().length,reason==='threshold'?1:0);
    assert.equal(context.canCreateOrder(),false);
  }
});
test('泵温度误报不拦住密封工单，涉及同温度的轴承复测仍被拦截', () => {
  const bearing=event('bearing'),seal=event('pump-seal');const context=app([bearing,seal]);closeFalseAlarm(bearing);
  context.state.selectedEventId=seal.eventId;
  assert.equal(context.canCreateOrder(),true);
  assert.equal(context.sampleOrder({eventId:bearing.eventId,componentId:'EQ-002',faultKey:'bearing'}).status,'unknown');
  assert.equal(context.sampleOrder({eventId:seal.eventId,componentId:'EQ-002',faultKey:'pump-seal'}).status,'fail');
});
test('阀位偏差按指令和反馈的质量校验，而不是整台阀门', () => {
  const air=event('valve-air'),flow=event('low-flow');const context=app([air,flow],'XV-201');closeFalseAlarm(air);
  context.state.selectedEventId=flow.eventId;
  assert.equal(context.metricQuality('XV-201','仪表气压力'),'untrusted');
  assert.equal(context.canCreateOrder(),true);
  air.disposition.affectedMetrics=['反馈开度'];
  assert.equal(context.canCreateOrder(),false);
});
test('通信误报按通道范围隔离，泵通道影响系统引用点但不影响电机', () => {
  const record=event('bearing');const context=app([record]);closeFalseAlarm(record);record.disposition.reason='communication';
  for(const name of context.liveMetrics('EQ-002').map(m=>m[0])) assert.equal(context.metricQuality('EQ-002',name),'stale');
  assert.equal(context.metricQuality('SYS-01','循环流量'),'stale');
  assert.equal(context.metricQuality('SYS-01','供水压力'),'stale');
  assert.equal(context.metricQuality('SYS-01','回水温度'),'online');
  assert.equal(context.effectiveQuality('EQ-003'),'online');
});
test('同一测点的系统引用值与质量一致，作用范围不重复列引用点', () => {
  const record=event('hx-temperature');const context=app([record],'HX-01');
  assert.equal(context.liveMetrics('SYS-01').find(m=>m[0]==='回水温度')[1],43.2);
  closeFalseAlarm(record);
  assert.equal(context.metricQuality('SYS-01','回水温度'),'untrusted');
  assert.equal(context.metricQuality('SYS-01','供水压力'),'online');
  assert.ok(!context.qualityScope(event('low-flow')).metrics.includes('循环流量'));
});
test('刷新保存结构可保留误报作用范围、校验日志及原始快照', () => {
  const record=event('bearing');const context=app([record]);closeFalseAlarm(record);
  record.disposition.affectedMetrics=['轴承温度'];record.disposition.followUps=[{status:'failed',note:'核查失败的现场记录'}];record.originalAlarm={temperature:86.4};
  const copied=plain(context.state),reloaded=app(copied.events,copied.selected,copied.orders);
  assert.equal(reloaded.metricQuality('EQ-002','轴承温度'),'untrusted');
  assert.equal(reloaded.metricQuality('EQ-002','振动 RMS'),'online');
  assert.deepEqual(plain(reloaded.state.events[0]),record);
});
test('不存在的事件与离线过期采集均无法通过工单复测', () => {
  const motor = event('motor-vibration', { signal: 'recovered' });
  const context = app([motor], 'EQ-003');
  const order = { eventId: motor.eventId, componentId: 'EQ-003', faultKey: motor.key };
  assert.equal(context.sampleOrder(order).status, 'pass');
  assert.equal(context.sampleOrder({ ...order, eventId: 'missing-event' }).status, 'unknown');
  for (const quality of ['offline', 'stale']) {
    context.dataQuality = quality;
    assert.equal(context.sampleOrder(order).status, 'unknown');
  }
});
test('核查状态切换不会改写现有工单或其他事件记录', () => {
  const other = event('tank-hot', { disposition: { status: 'observing', observationNote: '等待回水温度稳定', audit: [] } });
  const record = event('bearing');
  const orders = { existing: { number: 'WO-1', statusKey: 'pending', componentId: 'TK-01', eventId: other.eventId } };
  const otherBefore = plain(other);
  const ordersBefore = plain(orders);
  const context = app([record, other], 'EQ-002', orders);
  closeFalseAlarm(record);
  context.currentScenario();
  context.liveMetrics('TK-01');
  context.attentionEvents();
  assert.deepEqual(other, otherBefore);
  assert.deepEqual(orders, ordersBefore);
});
test('主管不能通过转维修工单绕过工程师恢复核查权限', () => {
  for (const status of ['observing', 'rejected', 'open']) {
    const context = app([event('bearing', { disposition: { status } })]);
    assert.equal(context.canCreateOrder(), true, status);
    context.actorRole = 'supervisor';
    assert.equal(context.canCreateOrder(), false, status);
  }
});

// Exercise event handlers with a minimal DOM surface; no browser, app state
// replacement or copied transition implementation is involved.
function dispositionUI(record) {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      value: '', dataset: {}, hidden: false, disabled: false, open: false,
      querySelectorAll: () => [],
      showModal() { this.open = true; }, close() { this.open = false; }
    });
    return elements.get(id);
  }
  const browserWindow = { AlarmDisposition: A, PointQuality: Q };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'disposition-ui.js'), 'utf8'), {
    window: browserWindow, document: { getElementById: element }
  }, { filename: 'disposition-ui.js' });
  const api = {
    events: () => [record], selected: () => record, order: () => null,
    profile: () => ({ id: 'EQ-002', title: '轴承温度异常' }), priority: () => 2,
    role: () => 'engineer', investigated: () => true, save: () => true,
    refresh() {}, toast() {}, choose() {}, capture: () => ({ signal: record.signal })
    ,qualitySummary:()=> '所选测点待校验，其他有效读数保留。',qualityScope:()=>({metrics:['轴承温度','振动 RMS'],channels:[{id:'EQ-002-io',label:'水泵采集通道',metrics:[{deviceId:'EQ-002',metric:'轴承温度'}]}],affectedMetrics:['轴承温度'],affectedChannels:['EQ-002-io']})
  };
  return { ui: browserWindow.createDispositionUI(api), element };
}
test('重复观察保留每次说明复查时间和采样快照', () => {
  const record = event('bearing');
  const { ui, element } = dispositionUI(record);
  for (const [index, note] of ['首次核查等待停机测温', '二次核查等待高负载'].entries()) {
    ui.open(record, 'observe');
    element('observation-note').value = note;
    element('observation-duration').value = index ? '30' : '15';
    element('disposition-submit').onclick();
    assert.equal(element('disposition-error').textContent, '');
    if (!index) element('disposition-resume').onclick();
  }
  assert.deepEqual(plain(record.disposition.observations.map(o => o.note)), ['首次核查等待停机测温', '二次核查等待高负载']);
  assert.ok(record.disposition.observations.every(o => o.reviewAt && o.at && o.snapshot.signal === 'fault'));
  assert.match(element('disposition-record').innerHTML, /首次核查等待停机测温/);
  assert.match(element('disposition-record').innerHTML, /二次核查等待高负载/);
  assert.equal(record.signal, 'fault');
});
test('重新提交误报清除过期复核摘要并保留旧驳回意见', () => {
  const record = event('bearing', { disposition: {
    status: 'rejected', reason: 'sensor', note: '首次核查需要补充仪表校准记录。',
    reviewAt: at, reviewNote: '请补充现场校准报告',
    audit: [{ at, role: 'supervisor', action: 'reject', note: '请补充现场校准报告' }]
  } });
  const { ui, element } = dispositionUI(record);
  ui.open(record, 'false');
  element('false-alarm-note').value = '已补充现场独立仪表与传感器校准记录。';
  element('false-alarm-confirm').checked = true;
  element('disposition-submit').onclick();
  assert.equal(element('disposition-error').textContent, '');
  assert.equal(record.disposition.status, 'pending_review');
  assert.equal(record.disposition.reviewAt, null);
  assert.equal(record.disposition.reviewNote, '');
  assert.equal(record.disposition.audit[0].note, '请补充现场校准报告');
  assert.match(element('disposition-record').innerHTML, /请补充现场校准报告/);
});

console.log(`${count} integration tests passed`);
