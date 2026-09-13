const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const A = require('./alarm-disposition.js');
const Q = require('./point-quality.js');
const source = fs.readFileSync(path.join(__dirname, 'disposition-ui.js'), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const at = '2026-09-10T03:00:00.000Z';
const note = '已完成现场独立仪表对照与采集质量核查。';
const profile = { id: 'EQ-002', title: '轴承温度异常', metric: '轴承温度', checks: ['轴承温度', '振动 RMS'], values: { '轴承温度': 86.4 } };
const names = ['轴承温度', '振动 RMS'];
const channelMap = { 'EQ-002::轴承温度': 'temperature-line', 'EQ-002::振动 RMS': 'vibration-line' };

function harness(reason = 'sensor', options = {}) {
  const elements = new Map();
  function el(id) {
    if (!elements.has(id)) elements.set(id, {
      value: '', checked: false, dataset: {}, textContent: '', innerHTML: '',
      hidden: false, disabled: false, open: false, querySelectorAll: () => [],
      showModal() { this.open = true; }, close() { this.open = false; }
    });
    return elements.get(id);
  }
  const event = {
    key: 'bearing', eventId: 'bearing-old', startedAt: 1, signal: options.signal || 'fault',
    originalAlarm: { eventId: 'bearing-old', signal: 'fault', metrics: [['轴承温度', 86.4, '°C']] },
    ...(options.noDisposition ? {} : { disposition: {
      status: 'closed', reason, note, affectedMetrics: ['轴承温度'],
      ...(reason === 'communication' ? { affectedChannels: ['temperature-line'] } : {}),
      audit: [{ at, role: 'supervisor', action: 'approve' }]
    } })
  };
  const events = [event];
  let role = options.role || 'engineer';
  let saveOK = true;
  let baseQuality = 'online';
  let saveCalls = 0;
  let signalCalls = 0;
  let followCalls = 0;
  const toasts = [];
  const browserWindow = { AlarmDisposition: A, PointQuality: Q };
  vm.runInNewContext(source, { window: browserWindow, document: { getElementById: el } }, { filename: 'disposition-ui.js' });
  const api = {
    events: () => events, selected: () => event, order: () => null,
    profile: () => profile, priority: () => 2, investigated: () => true,
    role: () => role, setRole(value) { role = value; },
    save() { saveCalls++; return saveOK; }, refresh() {}, choose() {},
    toast(value) { toasts.push(value); },
    capture: e => ({ eventId: e.eventId, signal: e.signal, metrics: [['轴承温度', 62.4, '°C'], ['振动 RMS', 2.3, 'mm/s']] }),
    qualitySummary: e => e.disposition?.reason === 'threshold' ? '规则待核对，原始测点保留。' : '轴承温度 · ' + (e.disposition?.followUp?.status === 'verified' ? '本测点已校验' : '本测点待校验'),
    qualityScope: e => ({
      metrics: names,
      channels: [
        { id: 'temperature-line', label: '温度采集通道', metrics: [{ deviceId: 'EQ-002', metric: '轴承温度' }] },
        { id: 'vibration-line', label: '振动采集通道', metrics: [{ deviceId: 'EQ-002', metric: '振动 RMS' }] }
      ],
      affectedMetrics: e.disposition?.affectedMetrics || ['轴承温度'],
      affectedChannels: e.disposition?.affectedChannels || ['temperature-line']
    }),
    setSignal(e, signal) {
      signalCalls++;
      if (!saveOK) return false;
      if (e.signal === signal) return true;
      if (signal === 'fault' && e.signal === 'recovered' && e.disposition?.status === 'closed') {
        events.push({ key: e.key, eventId: 'bearing-new', signal: 'fault' });
      } else e.signal = signal;
      return true;
    },
    followUp(e, data) {
      followCalls++;
      return Q.recordFollowUp({
        event: e, profile, availableNames: names, role, ...data, baseQuality,
        metrics: { 'EQ-002': [['轴承温度', 62.4, '°C'], ['振动 RMS', 2.3, 'mm/s']] },
        events, profiles: { bearing: profile }, availableByDevice: { 'EQ-002': names }, channelsByPoint: channelMap,
        now: '2026-09-10T03:20:00.000Z'
      });
    }
  };
  const ui = browserWindow.createDispositionUI(api);
  return { event, events, el, ui, api, toasts, setSave: value => { saveOK = value; }, setQuality: value => { baseQuality = value; }, counters: () => ({ saveCalls, signalCalls, followCalls }) };
}
function fillFollowUp(h, result) {
  h.el('follow-up-note').value = note;
  h.el('follow-up-result').value = result;
}
let count = 0;
function test(name, fn) { fn(); count++; console.log('PASS ' + name); }

test('已结案误报显示原因对应的后续入口且重复记录不显示', () => {
  for (const [reason, label] of [['sensor', '测点校验'], ['communication', '通信校验'], ['threshold', '规则核查'], ['other', '测点校验']]) {
    const h = harness(reason); h.ui.syncActions();
    assert.equal(h.el('follow-up-alarm').hidden, false);
    assert.equal(h.el('follow-up-alarm').textContent, label);
    assert.equal(h.el('false-alarm').hidden, true);
    assert.equal(h.el('view-disposition').hidden, false);
  }
  const h = harness('duplicate'); h.ui.syncActions(); h.ui.open(h.event, 'record');
  assert.equal(h.el('follow-up-alarm').hidden, true);
  assert.equal(h.el('disposition-follow-up').hidden, true);
});
test('传感器提交限定单测点并将范围保存到每次提交快照', () => {
  const h = harness('sensor', { noDisposition: true });
  h.ui.open(h.event, 'false');
  h.el('false-alarm-reason').value = 'sensor'; h.el('false-alarm-reason').onchange();
  assert.equal(h.el('false-alarm-scope').value, '轴承温度');
  h.el('false-alarm-scope').value = '振动 RMS';
  h.el('false-alarm-note').value = note; h.el('false-alarm-confirm').checked = true;
  h.el('disposition-submit').onclick();
  assert.equal(h.el('disposition-error').textContent, '');
  assert.deepEqual(plain(h.event.disposition.affectedMetrics), ['振动 RMS']);
  assert.deepEqual(plain(h.event.disposition.affectedChannels), []);
  assert.deepEqual(plain(h.event.disposition.submissions[0].snapshot.affectedMetrics), ['振动 RMS']);
  assert.equal(h.event.signal, 'fault');
});
test('通信原因改用单通道选择并显示通道关联测点', () => {
  const h = harness('communication', { noDisposition: true });
  h.ui.open(h.event, 'false');
  h.el('false-alarm-reason').value = 'communication'; h.el('false-alarm-reason').onchange();
  assert.equal(h.el('false-alarm-scope').value, 'temperature-line');
  assert.match(h.el('false-alarm-scope-hint').textContent, /EQ-002 · 轴承温度/);
  h.el('false-alarm-scope').value = 'vibration-line'; h.el('false-alarm-scope').onchange();
  h.el('false-alarm-note').value = note; h.el('false-alarm-confirm').checked = true;
  h.el('disposition-submit').onclick();
  assert.deepEqual(plain(h.event.disposition.affectedChannels), ['vibration-line']);
  assert.deepEqual(plain(h.event.disposition.affectedMetrics), []);
  assert.deepEqual(plain(h.event.disposition.submissions[0].snapshot.affectedChannels), ['vibration-line']);
});
test('信号恢复后仍能从历史处置记录进入尚未完成的核查', () => {
  const h = harness('sensor', { signal: 'recovered' });
  h.ui.open(h.event, 'record');
  assert.equal(h.el('disposition-follow-up').hidden, false);
  h.el('disposition-follow-up').onclick();
  assert.equal(h.el('disposition-dialog').dataset.mode, 'followup');
  assert.equal(h.el('follow-up-result').value, '');
  assert.equal(h.el('follow-up-signal').value, '');
  assert.match(h.el('follow-up-original').textContent, /86.4/);
});
test('核查结果空白或说明过短不能提交', () => {
  const h = harness(); h.ui.open(h.event, 'followup');
  h.el('follow-up-note').value = note; h.el('disposition-submit').onclick();
  assert.match(h.el('disposition-error').textContent, /请选择核查结果/);
  fillFollowUp(h, 'fail'); h.el('follow-up-note').value = '已查'; h.el('disposition-submit').onclick();
  assert.match(h.el('disposition-error').textContent, /8 到 1000/);
  assert.equal(h.counters().followCalls, 0);
});
test('只有工程师可保存核查或应用模拟信号且切换身份实时禁用', () => {
  const h = harness(); h.ui.open(h.event, 'followup');
  h.el('disposition-role').onchange({ target: { value: 'supervisor' } });
  assert.equal(h.el('disposition-submit').disabled, true);
  assert.equal(h.el('follow-up-signal').disabled, true);
  fillFollowUp(h, 'fail'); h.el('disposition-submit').onclick();
  assert.match(h.el('disposition-error').textContent, /仅工程师/);
  h.el('follow-up-signal').value = 'recovered'; h.el('follow-up-apply-signal').onclick();
  assert.equal(h.counters().signalCalls, 0);
  assert.equal(h.event.signal, 'fault');
  h.el('disposition-role').onchange({ target: { value: 'engineer' } });
  assert.equal(h.el('disposition-submit').disabled, false);
});
test('核查通过不自动恢复信号且未应用的模拟选择不能被静默忽略', () => {
  const h = harness(); h.ui.open(h.event, 'followup'); fillFollowUp(h, 'pass');
  h.el('disposition-submit').onclick();
  assert.match(h.el('disposition-error').textContent, /原始信号尚未恢复/);
  assert.equal(h.event.signal, 'fault');
  h.el('follow-up-signal').value = 'recovered'; h.el('disposition-submit').onclick();
  assert.match(h.el('disposition-error').textContent, /请先应用/);
  assert.equal(h.counters().signalCalls, 0);
});
test('显式恢复后可单独完成测点校验并保留原始报警和审计', () => {
  const h = harness(); const original = plain(h.event.originalAlarm);
  h.ui.open(h.event, 'followup');
  h.el('follow-up-signal').value = 'recovered'; h.el('follow-up-apply-signal').onclick();
  assert.equal(h.event.signal, 'recovered');
  assert.equal(h.event.disposition.followUp, undefined);
  fillFollowUp(h, 'pass'); h.el('disposition-submit').onclick();
  assert.equal(h.event.disposition.followUp.status, 'verified');
  assert.equal(h.event.disposition.followUps.length, 1);
  assert.equal(h.event.disposition.audit[0].action, 'approve');
  assert.equal(h.event.disposition.audit.at(-1).action, 'follow-up');
  assert.deepEqual(h.event.originalAlarm, original);
  assert.match(h.el('disposition-record').innerHTML, /核查通过/);
  assert.match(h.el('disposition-record').innerHTML, /核查测点快照/);
  h.ui.syncActions();
  assert.equal(h.el('follow-up-alarm').textContent, '查看校验记录');
  h.el('follow-up-alarm').onclick();
  assert.equal(h.el('disposition-dialog').dataset.mode, 'record');
});
test('采集离线不能通过但允许记录核查失败', () => {
  const h = harness('sensor', { signal: 'recovered' }); h.setQuality('offline');
  h.ui.open(h.event, 'followup'); fillFollowUp(h, 'pass'); h.el('disposition-submit').onclick();
  assert.match(h.el('disposition-error').textContent, /采集源必须在线/);
  fillFollowUp(h, 'fail'); h.el('disposition-submit').onclick();
  assert.equal(h.event.disposition.followUp.status, 'failed');
  assert.match(h.el('disposition-record').innerHTML, /核查未通过/);
});
test('规则核查只记录未下发状态且不恢复原始信号', () => {
  const h = harness('threshold'); h.ui.open(h.event, 'followup');
  assert.match(h.el('follow-up-result').innerHTML, /value="record"/);
  assert.doesNotMatch(h.el('follow-up-result').innerHTML, /value="pass"/);
  fillFollowUp(h, 'record'); h.el('disposition-submit').onclick();
  assert.equal(h.event.disposition.followUp.status, 'recorded');
  assert.equal(h.event.signal, 'fault');
  assert.match(h.el('disposition-record').innerHTML, /核查已记录，规则未下发/);
  assert.equal(h.toasts.at(-1), '核查已记录，规则未下发');
});
test('核查保存失败回退整条处置而不更改旧记录', () => {
  const h = harness(); const previous = h.event.disposition; const snapshot = plain(previous);
  h.setSave(false); h.ui.open(h.event, 'followup'); fillFollowUp(h, 'fail'); h.el('disposition-submit').onclick();
  assert.match(h.el('disposition-error').textContent, /保存失败/);
  assert.strictEqual(h.event.disposition, previous);
  assert.deepEqual(h.event.disposition, snapshot);
  assert.equal(h.event.signal, 'fault');
});
test('明确模拟复发后窗口仍指向原事件并提示独立处理新事件', () => {
  const h = harness('sensor', { signal: 'recovered' }); h.ui.open(h.event, 'followup');
  h.el('follow-up-signal').value = 'fault'; h.el('follow-up-apply-signal').onclick();
  assert.equal(h.events.length, 2);
  assert.equal(h.event.signal, 'recovered');
  assert.equal(h.el('disposition-dialog').dataset.eventId, 'bearing-old');
  assert.match(h.el('follow-up-signal-feedback').textContent, /新建复发报警/);
  assert.match(h.el('follow-up-signal-feedback').textContent, /新事件需单独处理/);
});

console.log(`${count} disposition UI tests passed`);
