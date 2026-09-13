const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Q = require('./point-quality.js');

let count = 0;
function test(name, fn) { fn(); count++; console.log('PASS ' + name); }
const profiles = {
  bearing: { id: 'EQ-002', metric: '轴承温度', checks: ['轴承温度', '振动 RMS'] },
  motor: { id: 'EQ-003', metric: '轴承温度', checks: ['轴承温度', '运行电流'] },
  valve: { id: 'XV-201', metric: '阀位偏差', checks: ['指令开度', '反馈开度', '仪表气压力'] },
  'plc-comms': { id: 'PLC-01', metric: '通信质量', checks: ['通信质量', '扫描周期'] }
};
const availableByDevice = {
  'EQ-002': ['轴承温度', '振动 RMS', '出口压力'],
  'EQ-003': ['轴承温度', '运行电流'],
  'XV-201': ['指令开度', '反馈开度', '仪表气压力'],
  'PLC-01': ['通信质量', '扫描周期']
};
const channelsByPoint = {
  'EQ-002::轴承温度': 'pump-io',
  'EQ-002::出口压力': 'pump-io',
  'EQ-002::振动 RMS': 'vibration-io',
  'EQ-003::轴承温度': 'pump-io',
  'EQ-003::运行电流': 'motor-io',
  'PLC-01::通信质量': 'plc-health',
  'PLC-01::扫描周期': 'plc-health'
};
const incident = (reason, extra = {}) => ({ key: 'bearing', signal: 'active', disposition: { status: 'closed', reason, ...extra } });
const quality = (events, deviceId = 'EQ-002', metric = '轴承温度', extra = {}) => Q.qualityFor({ deviceId, metric, events, profiles, availableByDevice, channelsByPoint, ...extra });
function deepFreeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(deepFreeze); Object.freeze(value); }
  return value;
}

test('浏览器全局与 CommonJS 暴露同一 API', () => {
  const context = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'point-quality.js'), 'utf8'), context);
  assert.deepEqual(Object.keys(context.window.PointQuality).sort(), Object.keys(Q).sort());
  assert.equal(context.window.PointQuality.reasonEffect(incident('sensor')), 'sensor');
});

test('默认受影响范围仅为主测点，不扩展到辅助检查项', () => {
  assert.deepEqual(Q.affectedMetrics(incident('sensor'), profiles.bearing, availableByDevice['EQ-002']), ['轴承温度']);
});

test('显式测点范围过滤无效名称并保持选择顺序', () => {
  assert.deepEqual(Q.affectedMetrics(incident('sensor', { affectedMetrics: ['振动 RMS', '不存在', '振动 RMS', null, '轴承温度'] }), profiles.bearing, availableByDevice['EQ-002']), ['振动 RMS', '轴承温度']);
  for (const affectedMetrics of [[], ['不存在'], null, '振动 RMS']) {
    assert.deepEqual(Q.affectedMetrics(incident('sensor', { affectedMetrics }), profiles.bearing, availableByDevice['EQ-002']), ['轴承温度']);
  }
});

test('阀位偏差映射到指令与反馈且显式单点范围优先', () => {
  assert.deepEqual(Q.affectedMetrics({}, profiles.valve, availableByDevice['XV-201']), ['指令开度', '反馈开度']);
  assert.deepEqual(Q.affectedMetrics(incident('sensor', { affectedMetrics: ['反馈开度'] }), profiles.valve, availableByDevice['XV-201']), ['反馈开度']);
});

test('无主测点时退回有效检查项；无有效范围时为空', () => {
  assert.deepEqual(Q.affectedMetrics({}, { metric: '无效', checks: ['振动 RMS', '不存在', '出口压力'] }, availableByDevice['EQ-002']), ['振动 RMS', '出口压力']);
  assert.deepEqual(Q.affectedMetrics(null, null, []), []);
});

test('结案原因对应数据影响；未知原因保守处理', () => {
  const expected = { sensor: 'sensor', communication: 'communication', threshold: 'rule', duplicate: 'none', other: 'unknown' };
  for (const [reason, effect] of Object.entries(expected)) assert.equal(Q.reasonEffect(incident(reason)), effect);
  for (const reason of [undefined, null, 'toString', '__proto__', 'future-reason']) assert.equal(Q.reasonEffect(incident(reason)), 'unknown');
  for (const status of [undefined, 'open', 'pending_review', 'rejected', 'observing']) {
    assert.equal(Q.reasonEffect(incident('sensor', { status })), 'none');
  }
  assert.equal(Q.reasonEffect(null), 'none');
});

test('传感器异常只污染本设备温度，保留振动及其他设备温度', () => {
  const events = [incident('sensor')];
  assert.equal(quality(events), 'untrusted');
  assert.equal(quality(events, 'EQ-002', '振动 RMS'), 'online');
  assert.equal(quality(events, 'EQ-002', '出口压力'), 'online');
  assert.equal(quality(events, 'EQ-003', '轴承温度'), 'online');
});

test('显式传感器范围可改变或扩展受影响测点', () => {
  const events = [incident('sensor', { affectedMetrics: ['振动 RMS'] })];
  assert.equal(quality(events), 'online');
  assert.equal(quality(events, 'EQ-002', '振动 RMS'), 'untrusted');
});

test('通信异常影响同通道跨设备测点，保留其他通道', () => {
  const events = [incident('communication')];
  assert.equal(quality(events), 'stale');
  assert.equal(quality(events, 'EQ-002', '出口压力'), 'stale');
  assert.equal(quality(events, 'EQ-003', '轴承温度'), 'stale');
  assert.equal(quality(events, 'EQ-002', '振动 RMS'), 'online');
  assert.equal(quality(events, 'EQ-003', '运行电流'), 'online');
  assert.equal(quality(events, 'PLC-01', '通信质量'), 'online');
});

test('显式通信范围及目标通道优先于默认映射', () => {
  const events = [incident('communication', { affectedChannels: ['', null, 'motor-io', 'motor-io'] })];
  assert.equal(quality(events), 'online');
  assert.equal(quality(events, 'EQ-003', '运行电流'), 'stale');
  assert.equal(quality(events, 'EQ-002', '振动 RMS', { channel: 'motor-io' }), 'stale');
});

test('通信默认通道采用所选测点，缺少映射时按设备隔离', () => {
  const events = [incident('communication', { affectedMetrics: ['振动 RMS'], affectedChannels: [] })];
  assert.equal(quality(events), 'online');
  assert.equal(quality(events, 'EQ-002', '振动 RMS'), 'stale');
  assert.equal(quality(events, 'EQ-002', '出口压力', { channelsByPoint: {} }), 'stale');
  assert.equal(quality(events, 'EQ-003', '轴承温度', { channelsByPoint: {} }), 'online');
});

test('阈值与重复上报结案不会降低测量质量，即使信号仍活动', () => {
  for (const reason of ['threshold', 'duplicate']) {
    for (const metric of availableByDevice['EQ-002']) assert.equal(quality([incident(reason)], 'EQ-002', metric), 'online');
  }
});

test('其他或缺失原因保守限制本设备主测点', () => {
  for (const reason of ['other', undefined, 'future-reason']) {
    assert.equal(quality([incident(reason)]), 'untrusted');
    assert.equal(quality([incident(reason)], 'EQ-002', '振动 RMS'), 'online');
    assert.equal(quality([incident(reason)], 'EQ-003', '轴承温度'), 'online');
  }
});

test('原始信号恢复不能自动清除传感器或通信的不可信状态', () => {
  for (const [reason, expected] of [['sensor', 'untrusted'], ['communication', 'stale'], ['other', 'untrusted']]) {
    assert.equal(quality([{ ...incident(reason), signal: 'recovered' }]), expected);
  }
});

test('有效校验与信号恢复必须同时存在才能恢复质量', () => {
  for (const [reason, expected] of [['sensor', 'untrusted'], ['communication', 'stale'], ['other', 'untrusted']]) {
    const verified = incident(reason, { followUp: { status: 'verified' } });
    for (const signal of ['active', 'unknown', undefined]) assert.equal(quality([{ ...verified, signal }]), expected);
    assert.equal(quality([{ ...verified, signal: 'recovered' }]), 'online');
    assert.equal(quality([{ ...incident(reason, { followUp: { status: 'pending' } }), signal: 'recovered' }]), expected);
  }
});

test('一个事件通过校验不清除另一个事件造成的质量问题', () => {
  const verified = { ...incident('sensor', { followUp: { status: 'verified' } }), signal: 'recovered' };
  assert.equal(quality([verified, incident('sensor')]), 'untrusted');
  assert.equal(quality([verified, incident('communication')]), 'stale');
});

test('活动 PLC 通信故障仅限制所映射链路，结案原因或旧校验不能覆盖', () => {
  for (const disposition of [undefined, { status: 'closed', reason: 'sensor' }, { status: 'closed', reason: 'threshold' }, { status: 'closed', reason: 'duplicate', followUp: { status: 'verified' } }]) {
    const events = [{ key: 'plc-comms', signal: 'active', disposition }];
    assert.equal(quality(events, 'PLC-01', '通信质量'), 'stale');
    assert.equal(quality(events, 'PLC-01', '扫描周期'), 'stale');
    assert.equal(quality(events), 'online');
  }
});

test('PLC 事件可显式声明受影响现场链路', () => {
  const events = [{ key: 'plc-comms', signal: 'active', disposition: { affectedChannels: ['pump-io'] } }];
  assert.equal(quality(events), 'stale');
  assert.equal(quality(events, 'EQ-003', '轴承温度'), 'stale');
  assert.equal(quality(events, 'EQ-002', '振动 RMS'), 'online');
  assert.equal(quality(events, 'PLC-01', '通信质量'), 'online');
});

test('PLC 原始恢复后仍保留通信结案影响直到完成校验', () => {
  const event = { ...incident('communication'), key: 'plc-comms', signal: 'recovered' };
  assert.equal(quality([event], 'PLC-01', '通信质量'), 'stale');
  assert.equal(quality([{ ...event, disposition: { ...event.disposition, followUp: { status: 'verified' } } }], 'PLC-01', '通信质量'), 'online');
  assert.equal(quality([{ ...event, disposition: undefined }], 'PLC-01', '通信质量'), 'online');
});

test('采集源离线或陈旧始终优先，事件顺序不改变结果', () => {
  const verified = { ...incident('sensor', { followUp: { status: 'verified' } }), signal: 'recovered' };
  for (const baseQuality of ['offline', 'stale']) {
    for (const events of [[], [incident('threshold')], [verified], [incident('sensor')]]) {
      assert.equal(quality(events, 'EQ-002', '轴承温度', { baseQuality }), baseQuality);
    }
  }
  assert.equal(quality([], 'EQ-002', '轴承温度', { baseQuality: 'untrusted' }), 'untrusted');
  assert.equal(quality([incident('sensor'), incident('communication')]), 'stale');
  assert.equal(quality([incident('communication'), incident('sensor')]), 'stale');
});

test('后续动作按原因区分规则、通信、测点和已校验记录', () => {
  assert.deepEqual(Q.nextAction(incident('threshold')), { label: '规则核查', kind: 'rule' });
  assert.deepEqual(Q.nextAction(incident('communication')), { label: '通信校验', kind: 'communication' });
  for (const reason of ['sensor', 'other', undefined]) assert.deepEqual(Q.nextAction(incident(reason)), { label: '测点校验', kind: 'sensor' });
  assert.equal(Q.nextAction(incident('duplicate')), null);
  assert.equal(Q.nextAction(incident('sensor', { status: 'pending_review' })), null);
  assert.equal(Q.nextAction(null), null);
  assert.deepEqual(Q.nextAction({ ...incident('sensor', { followUp: { status: 'verified' } }), signal: 'recovered' }), { label: '查看校验记录', kind: 'record' });
  assert.deepEqual(Q.nextAction(incident('sensor', { followUp: { status: 'verified' } })), { label: '测点校验', kind: 'sensor' });
  assert.deepEqual(Q.nextAction(incident('communication', { followUp: { status: 'verified' } })), { label: '通信校验', kind: 'communication' });
});

test('判定不修改输入且容忍缺失或未知事件', () => {
  const input = deepFreeze({ deviceId: 'EQ-002', metric: '轴承温度', events: [null, {}, { key: '__proto__' }, incident('sensor')], profiles, availableByDevice, channelsByPoint });
  const snapshot = JSON.stringify(input);
  assert.equal(Q.qualityFor(input), 'untrusted');
  assert.equal(JSON.stringify(input), snapshot);
  assert.equal(Q.qualityFor(), 'online');
});

const at = '2026-09-10T03:00:00.000Z';
const liveData = {
  'EQ-002': [['轴承温度', 62.5, '°C'], ['振动 RMS', 2.5, 'mm/s'], ['出口压力', .46, 'MPa']],
  'EQ-003': [['轴承温度', 61.8, '°C'], ['运行电流', 42.8, 'A']],
  'PLC-01': [['通信质量', 99.8, '%'], ['扫描周期', 50, 'ms']]
};
const recovered = (reason = 'sensor', extra = {}) => ({ ...incident(reason, extra), signal: 'recovered', eventId: 'E-1' });
function verify(event = recovered(), extra = {}) {
  return Q.recordFollowUp({ event, profile: profiles[event.key], availableNames: availableByDevice[profiles[event.key].id], role: 'engineer', note: '  现场独立仪表核对并完成校准。  ', result: 'pass', baseQuality: 'online', metrics: liveData, events: [event], profiles, availableByDevice, channelsByPoint, now: at, ...extra });
}

test('后续校验仅允许工程师对已结案处置登记有效依据', () => {
  for (const status of [undefined, 'open', 'pending_review', 'rejected']) assert.throws(() => verify(recovered('sensor', { status })), /已结案/);
  for (const role of [undefined, 'supervisor', 'viewer']) assert.throws(() => verify(recovered(), { role }), /仅工程师/);
  for (const note of [undefined, null, 12345678, ' ', '1234567', ' 1234567 ']) assert.throws(() => verify(recovered(), { note }), /至少 8/);
  assert.throws(() => verify(recovered(), { note: '核'.repeat(1001) }), /1000/);
  assert.equal(verify(recovered(), { note: '核'.repeat(1000) }).followUp.note.length, 1000);
  for (const now of [undefined, null, '', 'invalid']) assert.throws(() => verify(recovered(), { now }), /时间/);
  for (const result of [undefined, 'verified', 'record', '']) assert.throws(() => verify(recovered(), { result }), /校验结果/);
  assert.throws(() => verify(recovered('duplicate')), /重复上报/);
});

test('传感器校验从旧处置推断主测点并记录输入的精确快照', () => {
  const disposition = verify();
  assert.equal(disposition.status, 'closed');
  assert.equal(disposition.reason, 'sensor');
  assert.deepEqual(disposition.affectedMetrics, ['轴承温度']);
  assert.deepEqual(disposition.affectedChannels, ['pump-io']);
  assert.deepEqual(disposition.followUp, {
    kind: 'sensor', status: 'verified', note: '现场独立仪表核对并完成校准。', at,
    affectedMetrics: ['轴承温度'], affectedChannels: ['pump-io'],
    snapshot: [{ deviceId: 'EQ-002', metric: '轴承温度', value: 62.5, channel: 'pump-io', quality: 'online', validationQuality: 'online' }],
    pendingEventIds: []
  });
  assert.deepEqual(disposition.followUps, [disposition.followUp]);
  assert.deepEqual(disposition.audit, [{ at, role: 'engineer', action: 'follow-up', kind: 'sensor', result: 'pass', status: 'verified' }]);
  assert.equal(verify(recovered(), { metrics: liveData['EQ-002'] }).followUp.snapshot[0].value, 62.5);
});

test('校验通过要求已恢复信号与明确在线采集源', () => {
  for (const signal of ['active', 'fault', 'unknown', undefined]) assert.throws(() => verify({ ...recovered(), signal }), /原始信号/);
  for (const baseQuality of ['stale', 'offline', 'untrusted', 'unknown', undefined]) assert.throws(() => verify(recovered(), { baseQuality }), /采集源/);
});

test('校验通过要求作用范围内有限数值；辅助未选测点不阻塞传感器校验', () => {
  for (const value of [undefined, null, '62.5', NaN, Infinity]) {
    assert.throws(() => verify(recovered(), { metrics: { 'EQ-002': [['轴承温度', value]] } }), /有效采集值/);
  }
  assert.equal(verify(recovered(), { metrics: { 'EQ-002': [['轴承温度', 62.5]] } }).followUp.status, 'verified');
  assert.throws(() => verify(recovered('sensor', { affectedMetrics: ['轴承温度', '振动 RMS'] }), { metrics: { 'EQ-002': [['轴承温度', 62.5]] } }), /有效采集值/);
});

test('通信校验覆盖同通道所有设备测点并要求每个测点有效', () => {
  const disposition = verify(recovered('communication'));
  assert.equal(disposition.followUp.kind, 'communication');
  assert.deepEqual(disposition.followUp.snapshot.map(({ deviceId, metric, value }) => [deviceId, metric, value]), [
    ['EQ-002', '轴承温度', 62.5], ['EQ-002', '出口压力', .46], ['EQ-003', '轴承温度', 61.8]
  ]);
  assert.throws(() => verify(recovered('communication'), { metrics: liveData['EQ-002'] }), /有效采集值/);
  assert.throws(() => verify(recovered('communication'), { metrics: { ...liveData, 'EQ-003': [['轴承温度', NaN]] } }), /有效采集值/);
  assert.throws(() => verify(recovered('communication', { affectedChannels: ['pump-io', 'undocumented-link'] })), /通信通道/);
});

test('其他事件的测点异常或通信异常阻止相同范围校验通过', () => {
  const event = recovered();
  for (const reason of ['sensor', 'communication', 'other']) {
    assert.throws(() => verify(event, { events: [event, { ...incident(reason), eventId: 'E-2' }] }), /其他数据质量/);
  }
  assert.equal(verify(event, { events: [{ ...event }, { ...incident('sensor', { affectedMetrics: ['振动 RMS'] }), eventId: 'E-2' }] }).followUp.status, 'verified');
  const comms = recovered('communication');
  assert.throws(() => verify(comms, { events: [comms, { ...incident('sensor'), key: 'motor', eventId: 'E-2' }] }), /其他数据质量/);
  assert.throws(() => verify(comms, { events: [comms, { key: 'plc-comms', signal: 'active', disposition: { affectedChannels: ['pump-io'] } }] }), /其他数据质量/);
});

test('未恢复或离线允许记录校验失败但不能恢复质量', () => {
  const event = { ...incident('sensor'), eventId: 'E-1' };
  const disposition = verify(event, { result: 'fail', baseQuality: 'offline', metrics: {} });
  assert.equal(disposition.followUp.status, 'failed');
  assert.equal(disposition.followUp.snapshot[0].value, undefined);
  assert.equal(disposition.followUp.snapshot[0].quality, 'offline');
  assert.equal(quality([{ ...event, disposition }]), 'untrusted');
  assert.equal(verify(recovered('communication'), { result: 'fail', baseQuality: 'stale' }).followUp.status, 'failed');
});

test('规则核查只记录建议依据，不修改阈值或数值，也不要求原始故障恢复', () => {
  const event = { ...incident('threshold', { threshold: 80 }), eventId: 'E-1' };
  const disposition = verify(event, { result: 'record', baseQuality: 'offline' });
  assert.equal(disposition.followUp.kind, 'rule');
  assert.equal(disposition.followUp.status, 'recorded');
  assert.equal(disposition.threshold, 80);
  assert.equal(disposition.followUp.snapshot[0].value, 62.5);
  assert.equal(event.signal, 'active');
  for (const result of ['pass', 'fail']) assert.throws(() => verify(event, { result }), /校验结果/);
});

test('校验保留旧记录和审计，返回独立新记录且不修改原始输入', () => {
  const old = { kind: 'sensor', status: 'failed', note: '第一次现场校验尚未通过。', at: '2026-09-10T02:00:00.000Z', snapshot: [{ value: 65 }] };
  const event = deepFreeze(recovered('sensor', { followUp: old, followUps: [old], audit: [{ at: old.at, role: 'engineer', action: 'submit' }] }));
  const frozenMetrics = deepFreeze(liveData);
  const before = JSON.stringify({ event, metrics: frozenMetrics });
  const disposition = verify(event, { metrics: frozenMetrics });
  assert.notStrictEqual(disposition, event.disposition);
  assert.equal(disposition.followUps.length, 2);
  assert.deepEqual(disposition.followUps[0], old);
  assert.notStrictEqual(disposition.followUps[0], old);
  assert.notStrictEqual(disposition.followUps[0].snapshot, old.snapshot);
  assert.equal(disposition.audit.length, 2);
  assert.notStrictEqual(disposition.audit[0], event.disposition.audit[0]);
  assert.equal(JSON.stringify({ event, metrics: frozenMetrics }), before);
  const legacy = verify(recovered('sensor', { followUp: old }));
  assert.equal(legacy.followUps.length, 2);
  assert.deepEqual(legacy.followUps[0], old);
});

test('未知原因仍走测点校验，缺失作用范围或损坏记录不能通过', () => {
  assert.equal(verify(recovered('other')).followUp.kind, 'sensor');
  assert.equal(verify(recovered(undefined)).followUp.status, 'verified');
  assert.throws(() => verify(recovered(), { availableNames: [] }), /测点/);
  assert.throws(() => verify(recovered('sensor', { followUps: {} })), /校验历史/);
  assert.throws(() => verify(recovered('sensor', { audit: {} })), /审计/);
});

test('相同测点的两个已恢复事件可以逐条校验，全部完成前质量仍不可用', () => {
  for (const [reason, heldQuality] of [['sensor', 'untrusted'], ['other', 'untrusted'], ['communication', 'stale']]) {
    const first = deepFreeze(recovered(reason));
    const second = deepFreeze({ ...recovered(reason), eventId: 'E-2' });
    const input = [first, second];
    const before = JSON.stringify(input);
    const firstDisposition = verify(first, { events: input });
    assert.equal(firstDisposition.followUp.status, 'verified');
    assert.deepEqual(firstDisposition.followUp.pendingEventIds, ['E-2']);
    assert.equal(firstDisposition.followUp.snapshot[0].quality, heldQuality);
    assert.equal(firstDisposition.followUp.snapshot[0].validationQuality, 'online');
    assert.equal(JSON.stringify(input), before);
    const withFirst = [{ ...first, disposition: firstDisposition }, second];
    assert.equal(quality(withFirst), heldQuality);
    assert.equal(second.disposition.followUp, undefined);
    const secondDisposition = verify(second, { events: withFirst });
    assert.deepEqual(secondDisposition.followUp.pendingEventIds, []);
    assert.equal(secondDisposition.followUp.snapshot[0].quality, 'online');
    assert.equal(quality([withFirst[0], { ...second, disposition: secondDisposition }]), 'online');
  }
});

test('作用范围按集合比较，同范围不同选择顺序不互相阻塞', () => {
  const first = recovered('sensor', { affectedMetrics: ['轴承温度', '振动 RMS'] });
  const second = { ...recovered('sensor', { affectedMetrics: ['振动 RMS', '轴承温度'] }), eventId: 'E-2' };
  const disposition = verify(first, { events: [first, second] });
  assert.deepEqual(disposition.followUp.pendingEventIds, ['E-2']);
  assert.equal(disposition.followUp.snapshot.length, 2);
  assert.ok(disposition.followUp.snapshot.every(point => point.quality === 'untrusted'));
});

test('活动、未知信号或缺失追踪编号的事件不能暂免验证占用', () => {
  const first = recovered();
  const peers = [
    { ...recovered('sensor'), eventId: 'E-2', signal: 'active' },
    { ...recovered('sensor'), eventId: 'E-2', signal: undefined },
    { ...recovered('communication'), eventId: 'E-2', signal: 'unknown' },
    { ...recovered('other'), eventId: 'E-2', signal: 'fault' },
    { ...recovered('sensor'), eventId: undefined }
  ];
  for (const peer of peers) assert.throws(() => verify(first, { events: [first, peer] }), /其他数据质量/);
});

test('重叠通信范围可逐项核查，但当前 PLC 链路异常仍然阻塞', () => {
  const first = recovered('communication');
  const broader = { ...recovered('communication', { affectedChannels: ['pump-io', 'motor-io'] }), eventId: 'E-2' };
  const disposition = verify(first, { events: [first, broader] });
  assert.deepEqual(disposition.followUp.pendingEventIds, ['E-2']);
  assert.ok(disposition.followUp.snapshot.every(point => point.quality === 'stale'));
  assert.equal(quality([{ ...first, disposition }, broader], 'EQ-003', '运行电流'), 'stale');
  const peer = { ...recovered('communication'), eventId: 'E-2' };
  const activePlc = { key: 'plc-comms', eventId: 'E-3', signal: 'active', disposition: { affectedChannels: ['pump-io'] } };
  assert.throws(() => verify(first, { events: [first, peer, activePlc] }), /其他数据质量/);
});

test('两个曾校验失败的恢复事件可分别重新核查，并保留失败历史', () => {
  const old = { kind: 'sensor', status: 'failed', at: '2026-09-10T01:00:00.000Z', note: '第一次现场核查没有通过。' };
  const first = deepFreeze(recovered('sensor', { followUp: old, followUps: [old] }));
  const second = deepFreeze({ ...recovered('sensor', { followUp: old, followUps: [old] }), eventId: 'E-2' });
  const disposition = verify(first, { events: [first, second] });
  assert.equal(disposition.followUp.status, 'verified');
  assert.deepEqual(disposition.followUp.pendingEventIds, ['E-2']);
  assert.deepEqual(disposition.followUps[0], old);
  assert.equal(second.disposition.followUp.status, 'failed');
  const withFirst = [{ ...first, disposition }, second];
  assert.equal(quality(withFirst), 'untrusted');
  const secondDisposition = verify(second, { events: withFirst });
  assert.deepEqual(secondDisposition.followUps[0], old);
  assert.equal(quality([withFirst[0], { ...second, disposition: secondDisposition }]), 'online');
});

test('传感器、通信和未知原因的重叠恢复事件可逐条登记且不会提前恢复整体质量', () => {
  const first = deepFreeze(recovered('sensor'));
  const second = deepFreeze({ ...recovered('communication'), eventId: 'E-2' });
  const third = deepFreeze({ ...recovered('other', { affectedMetrics: ['轴承温度', '振动 RMS'] }), eventId: 'E-3' });
  const firstDisposition = verify(first, { events: [first, second, third] });
  assert.deepEqual(firstDisposition.followUp.pendingEventIds, ['E-2', 'E-3']);
  assert.equal(firstDisposition.followUp.snapshot[0].quality, 'stale');
  const withFirst = [{ ...first, disposition: firstDisposition }, second, third];
  assert.equal(quality(withFirst), 'stale');
  assert.equal(quality(withFirst, 'EQ-002', '振动 RMS'), 'untrusted');
  const secondDisposition = verify(second, { events: withFirst });
  assert.deepEqual(secondDisposition.followUp.pendingEventIds, ['E-3']);
  const withSecond = [withFirst[0], { ...second, disposition: secondDisposition }, third];
  assert.equal(quality(withSecond), 'untrusted');
  assert.equal(quality(withSecond, 'EQ-003', '轴承温度'), 'online');
  const thirdDisposition = verify(third, { events: withSecond });
  assert.deepEqual(thirdDisposition.followUp.pendingEventIds, []);
  const complete = [withSecond[0], withSecond[1], { ...third, disposition: thirdDisposition }];
  assert.equal(quality(complete), 'online');
  assert.equal(quality(complete, 'EQ-002', '振动 RMS'), 'online');
});

test('不重叠范围和无质量限制的规则或重复处置不计入待校验关联事件', () => {
  const first = recovered();
  const unrelated = { ...recovered('sensor', { affectedMetrics: ['振动 RMS'] }), eventId: 'E-2' };
  const rule = { ...recovered('threshold'), eventId: 'E-3' };
  const duplicate = { ...recovered('duplicate'), eventId: 'E-4' };
  const disposition = verify(first, { events: [first, unrelated, rule, duplicate] });
  assert.deepEqual(disposition.followUp.pendingEventIds, []);
  assert.equal(disposition.followUp.snapshot[0].quality, 'online');
  assert.equal(quality([{ ...first, disposition }, unrelated], 'EQ-002', '振动 RMS'), 'untrusted');
});

test('存在相同恢复事件时仍须满足当前源质量与全部有限值条件', () => {
  const first = recovered();
  const second = { ...recovered(), eventId: 'E-2' };
  assert.throws(() => verify(first, { events: [first, second], baseQuality: 'offline' }), /采集源/);
  assert.throws(() => verify(first, { events: [first, second], metrics: { 'EQ-002': [['轴承温度', NaN]] } }), /有效采集值/);
});

console.log(`${count} tests passed`);
