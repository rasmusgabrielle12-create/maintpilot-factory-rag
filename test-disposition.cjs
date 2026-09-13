const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const D = require('./alarm-disposition.js');
const domain = require('./demo-domain.js');

let count = 0;
function test(name, fn) { fn(); count++; console.log('PASS ' + name); }
const at = '2026-09-10T03:00:00.000Z';
const later = '2026-09-10T03:10:00.000Z';
const latest = '2026-09-10T03:20:00.000Z';
const evidence = () => ({ reason: 'sensor', note: '  已现场核对独立仪表，确认传感器漂移。  ', acknowledged: true });
const submit = (review = true, record = evidence()) => D.transition(record, 'submit', 'engineer', review, at);
function deepFreeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(deepFreeze); Object.freeze(value); }
  return value;
}

test('浏览器与 CommonJS 导出同一 API', () => {
  const context = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'alarm-disposition.js'), 'utf8'), context);
  assert.deepEqual(Object.keys(context.window.AlarmDisposition).sort(), Object.keys(D).sort());
  assert.equal(context.window.AlarmDisposition.requiresReview('hx-pressure', 3), true);
});
test('五种原因使用规定中文文案', () => assert.deepEqual(D.reasons, {
  sensor: '传感器异常', communication: '通信数据错误', threshold: '阈值配置不当', duplicate: '重复上报', other: '其他原因'
}));
test('所有当前故障都必须主管复核', () => {
  Object.entries(domain.risk).forEach(([key, priority]) => assert.equal(D.requiresReview(key, priority), true, key));
});
test('P1/P2 不能直接关闭', () => {
  for (const priority of [1, 2]) assert.equal(D.requiresReview('pump-seal', priority), true);
});
test('已知低风险 P3/P4 可直接关闭', () => {
  for (const priority of [3, 4]) assert.equal(D.requiresReview('motor-vibration', priority), false);
});
test('温度压力保护故障即使低优先级仍需复核', () => {
  for (const key of ['bearing', 'air-low', 'vfd-hot', 'tank-low', 'hx-pressure', 'motor-current', 'air-hot', 'tank-hot', 'valve-air', 'hx-temperature']) {
    assert.equal(D.requiresReview(key, 4), true, key);
  }
});
test('未知故障或无效优先级保守复核', () => {
  for (const key of [undefined, null, '', 'future-fault', 'toString', '__proto__']) assert.equal(D.requiresReview(key, 4), true);
  for (const priority of [undefined, null, '', 'P3', '3', 0, -1, 2.5, 5, NaN, Infinity]) assert.equal(D.requiresReview('pump-seal', priority), true);
});
test('五种原因均允许有效工程师提交', () => {
  for (const reason of Object.keys(D.reasons)) assert.equal(D.validateSubmission({ ...evidence(), reason }, 'engineer'), '');
});
test('提交校验禁止主管及未知角色', () => {
  for (const role of ['supervisor', 'viewer', undefined]) assert.match(D.validateSubmission(evidence(), role), /仅工程师/);
});
test('原因校验拒绝未知或继承属性', () => {
  for (const reason of [undefined, '', 'made-up', 'toString', '__proto__']) assert.match(D.validateSubmission({ ...evidence(), reason }, 'engineer'), /原因/);
  assert.match(D.validateSubmission(null, 'engineer'), /原因/);
});
test('依据必须是去空白后 8 到 1000 字字符串', () => {
  for (const note of [undefined, null, 12345678, ' ', '1234567', '   1234567   ']) assert.match(D.validateSubmission({ ...evidence(), note }, 'engineer'), /至少 8/);
  for (const note of ['12345678', ' 12345678 ', '核'.repeat(1000)]) assert.equal(D.validateSubmission({ ...evidence(), note }, 'engineer'), '');
  assert.match(D.validateSubmission({ ...evidence(), note: '核'.repeat(1001) }, 'engineer'), /1000/);
});
test('必须明确确认处置不代表恢复', () => {
  for (const acknowledged of [undefined, false, 1, 'true']) assert.match(D.validateSubmission({ ...evidence(), acknowledged }, 'engineer'), /确认/);
});
test('高风险提交只进入复核并记录提交人时间', () => {
  const result = submit(D.requiresReview('hx-pressure', 3));
  assert.equal(result.status, 'pending_review');
  assert.equal(result.submittedAt, at);
  assert.equal(result.submitterRole, 'engineer');
  assert.equal(result.closedAt, undefined);
  assert.equal(result.note, evidence().note.trim());
  assert.deepEqual(result.audit, [{ at, role: 'engineer', action: 'submit' }]);
});
test('遗漏或模糊复核决定不会自动关闭', () => {
  for (const needsReview of [undefined, null, 0, '', 'false', true]) {
    assert.equal(D.transition(evidence(), 'submit', 'engineer', needsReview, at).status, 'pending_review');
  }
});
test('低风险工程师提交直接关闭', () => {
  const result = submit(D.requiresReview('motor-vibration', 3));
  assert.equal(result.status, 'closed');
  assert.equal(result.closedAt, at);
  assert.equal(result.reviewedAt, undefined);
});
test('主管通过复核才关闭高风险处置', () => {
  const result = D.transition(submit(), 'approve', 'supervisor', true, later);
  assert.equal(result.status, 'closed');
  assert.equal(result.reviewedAt, later);
  assert.equal(result.closedAt, later);
  assert.equal(result.submittedAt, at);
  assert.equal(result.reviewerRole, 'supervisor');
  assert.deepEqual(result.audit.at(-1), { at: later, role: 'supervisor', action: 'approve' });
});
test('主管驳回后可修改依据重新提交并清除旧复核时间', () => {
  const rejected = D.transition(submit(), 'reject', 'supervisor', true, later);
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.reviewedAt, later);
  assert.equal(rejected.closedAt, undefined);
  const resubmitted = D.transition({ ...rejected, note: '二次现场核验已补充校准记录。' }, 'submit', 'engineer', true, latest);
  assert.equal(resubmitted.status, 'pending_review');
  assert.equal(resubmitted.submittedAt, latest);
  assert.equal(resubmitted.reviewedAt, undefined);
  assert.equal(resubmitted.reviewerRole, undefined);
  assert.equal(resubmitted.audit.length, 3);
});
test('工程师不能通过或驳回高风险复核', () => {
  for (const action of ['approve', 'reject']) assert.throws(() => D.transition(submit(), action, 'engineer', true, later), /仅主管/);
});
test('主管不能代替工程师提交观察或恢复', () => {
  assert.throws(() => D.transition(evidence(), 'submit', 'supervisor', true, at), /仅工程师/);
  assert.throws(() => D.transition(undefined, 'observe', 'supervisor', true, at), /仅工程师/);
  assert.throws(() => D.transition({ status: 'observing' }, 'resume', 'supervisor', true, at), /仅工程师/);
});
test('观察恢复可重复执行且不要求误报证据', () => {
  const observing = D.transition(undefined, 'observe', 'engineer', true, at);
  assert.equal(observing.status, 'observing');
  assert.equal(observing.observedAt, at);
  const observedAgain = D.transition(observing, 'observe', 'engineer', true, later);
  const resumed = D.transition(observedAgain, 'resume', 'engineer', true, latest);
  assert.equal(resumed.status, 'open');
  assert.equal(resumed.audit.length, 3);
  assert.equal(D.transition(resumed, 'observe', 'engineer', true, latest).status, 'observing');
});
test('驳回可以继续观察或恢复告警处理', () => {
  const rejected = D.transition(submit(), 'reject', 'supervisor', true, later);
  assert.equal(D.transition(rejected, 'observe', 'engineer', true, latest).status, 'observing');
  assert.equal(D.transition(rejected, 'resume', 'engineer', true, latest).status, 'open');
});
test('待复核和已关闭不能重复提交或切换观察', () => {
  for (const status of ['pending_review', 'closed']) {
    for (const action of ['submit', 'observe', 'resume']) assert.throws(() => D.transition({ ...evidence(), status }, action, 'engineer', true, at));
  }
});
test('复核仅适用于待复核状态', () => {
  for (const status of [undefined, 'open', 'observing', 'rejected', 'closed']) {
    for (const action of ['approve', 'reject']) assert.throws(() => D.transition({ status }, action, 'supervisor', true, at), /仅待复核/);
  }
});
test('无效提交不能越过校验进入处置', () => {
  for (const record of [{ ...evidence(), reason: 'invalid' }, { ...evidence(), note: '' }, { ...evidence(), acknowledged: false }]) assert.throws(() => submit(true, record));
});
test('无效状态操作审计时间和记录结构被拒绝', () => {
  assert.throws(() => D.transition({ status: 'invalid' }, 'observe', 'engineer', true, at), /状态/);
  assert.throws(() => D.transition({}, 'delete', 'engineer', true, at), /未知/);
  assert.throws(() => D.transition({ audit: {} }, 'observe', 'engineer', true, at), /审计/);
  for (const date of [undefined, null, '', 'not-a-date', 0]) assert.throws(() => D.transition({}, 'observe', 'engineer', true, date), /时间/);
  for (const record of [[], 'invalid', 7]) assert.throws(() => D.transition(record, 'observe', 'engineer', true, at), /格式/);
  assert.throws(() => D.transition({}, 'resume', 'engineer', true, at), /观察中或已驳回/);
});
test('状态流转不修改输入或已有审计并保留原始业务数据', () => {
  const input = deepFreeze({ ...evidence(), signal: 'active', metrics: [['温度', 98]], orders: [{ id: 'WO-1', status: 'pending' }], audit: [{ at: '2026-09-10T02:00:00.000Z', role: 'engineer', action: 'observe' }] });
  const snapshot = JSON.parse(JSON.stringify(input));
  const pending = submit(true, input);
  const result = D.transition(deepFreeze(pending), 'approve', 'supervisor', true, later);
  assert.deepEqual(input, snapshot);
  assert.notStrictEqual(result, input);
  assert.notStrictEqual(result.audit, input.audit);
  assert.notStrictEqual(result.audit[0], input.audit[0]);
  assert.equal(input.audit.length, 1);
  assert.equal(pending.audit.length, 2);
  assert.equal(result.audit.length, 3);
  assert.equal(result.signal, 'active');
  assert.deepEqual(result.metrics, snapshot.metrics);
  assert.deepEqual(result.orders, snapshot.orders);
});
test('仅明确 recovered 信号视为恢复', () => {
  assert.equal(D.rawSignalActive({ signal: 'recovered' }), false);
  for (const signal of ['active', 'unknown', 'stale', 'offline', '', undefined, null]) assert.equal(D.rawSignalActive({ signal }), true);
  assert.equal(D.rawSignalActive(undefined), true);
});
test('已恢复且无待处理处置不会显示活动告警', () => {
  for (const disposition of [undefined, {}, { status: 'open' }, { status: 'closed' }]) assert.equal(D.needsAttention({ signal: 'recovered', disposition }), false);
});
test('观察待复核和驳回即使信号恢复也保留提醒', () => {
  for (const status of ['observing', 'pending_review', 'rejected']) assert.equal(D.needsAttention({ signal: 'recovered', disposition: { status } }), true);
});
test('活动或未知信号在未关闭处置时保留提醒', () => {
  for (const signal of ['active', 'unknown', 'stale', undefined]) {
    for (const status of [undefined, 'open', 'observing', 'pending_review', 'rejected']) assert.equal(D.needsAttention({ signal, disposition: { status } }), true);
  }
});
test('关闭不清除原始异常而转为不可信状态', () => {
  for (const signal of ['active', 'unknown', 'stale', undefined]) {
    const event = deepFreeze({ signal, disposition: { status: 'closed' } });
    assert.equal(D.needsAttention(event), false);
    assert.equal(D.isUntrusted(event), true);
    assert.equal(D.rawSignalActive(event), true);
    assert.equal(event.signal, signal);
  }
  assert.equal(D.isUntrusted({ signal: 'recovered', disposition: { status: 'closed' } }), false);
  assert.equal(D.isUntrusted({ signal: 'active' }), false);
  assert.equal(D.isUntrusted({ signal: 'unknown', disposition: { status: 'pending_review' } }), false);
});

console.log(`${count} tests passed`);
