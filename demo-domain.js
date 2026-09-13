(function (root) {
  'use strict';
  // Explicit demo limits; not OEM protection settings.
  const limits = {
    bearing: [['轴承温度', '<=', 80], ['振动 RMS', '<=', 4.5]],
    'low-flow': [['阀位偏差', '<=', 10]],
    'air-low': [['排气压力', '>=', .60], ['储气压力', '>=', .60]],
    'vfd-hot': [['模块温度', '<=', 75]],
    'motor-vibration': [['振动 RMS', '<=', 4.5]],
    'tank-low': [['液位', '>=', 25]],
    'hx-pressure': [['压差', '<=', .15], ['出口温度', '<=', 39]],
    'plc-comms': [['通信质量', '>=', 95], ['扫描周期', '<=', 100]],
    'pump-seal': [['泄漏量', '<=', 10]],
    'motor-current': [['运行电流', '<=', 55]],
    'air-hot': [['排气温度', '<=', 105]],
    'tank-hot': [['水温', '<=', 38]],
    'valve-air': [['仪表气压力', '>=', .50], ['阀位偏差', '<=', 10]],
    'hx-temperature': [['出口温度', '<=', 39]]
  };
  const risk = { 'plc-comms': 1, 'tank-low': 1, 'pump-seal': 2, bearing: 2, 'motor-current': 2, 'motor-vibration': 2, 'air-hot': 2, 'air-low': 2, 'vfd-hot': 2, 'low-flow': 2, 'valve-air': 2, 'hx-pressure': 3, 'hx-temperature': 3, 'tank-hot': 3 };
  function check(key, metrics, quality = 'online') {
    const data = Object.fromEntries(metrics.map(m => [m[0], m[1]]));
    data['阀位偏差'] = Number.isFinite(data['指令开度']) && Number.isFinite(data['反馈开度']) ? Math.abs(data['指令开度'] - data['反馈开度']) : NaN;
    const rules = limits[key] || [];
    const rows = rules.map(([name, op, limit]) => ({name, value:data[name], op, limit}));
    if (quality !== 'online' || !rules.length || rows.some(r => !Number.isFinite(r.value))) return {status:'unknown', rows};
    return {status:rows.every(r => r.op === '<=' ? r.value <= r.limit : r.value >= r.limit) ? 'pass' : 'fail', rows};
  }
  function result(samples, duration = 10000) {
    if (!samples.length || samples.some(s => s.status === 'unknown')) return 'unknown';
    if (samples.some(s => s.status === 'fail')) return 'fail';
    if (samples.length < 11 || samples.at(-1).at - samples[0].at < duration || samples.some((s,i) => i && s.at - samples[i-1].at > 2000)) return 'unknown';
    return 'pass';
  }
  function mayAct(role, status) {
    return status === 'completed' || (status === 'pending_approval' ? role === 'supervisor' : ['pending','in_progress'].includes(status) && role === 'engineer');
  }
  // Preserve the largest departure from baseline when fault profiles share a point.
  function merge(base, profiles) {
    return base.map(([name, normal, unit]) => [name, profiles.reduce((value,p) => p.values[name] !== undefined && Math.abs(p.values[name]-normal) > Math.abs(value-normal) ? p.values[name] : value, normal), unit]);
  }
  const api = {limits, risk, check, result, mayAct, merge};
  if (typeof module !== 'undefined') module.exports = api;
  else root.DemoDomain = api;
})(typeof window !== 'undefined' ? window : globalThis);
