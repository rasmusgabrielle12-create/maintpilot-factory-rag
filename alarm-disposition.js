(function (root) {
  'use strict';

  // These are disposition rules only. Raw signals, measurements and work orders
  // remain owned by their original data sources.
  const reasons = Object.freeze({
    sensor: '传感器异常',
    communication: '通信数据错误',
    threshold: '阈值配置不当',
    duplicate: '重复上报',
    other: '其他原因'
  });
  const knownFaults = new Set([
    'bearing', 'low-flow', 'air-low', 'vfd-hot', 'motor-vibration',
    'tank-low', 'hx-pressure', 'plc-comms', 'pump-seal', 'motor-current',
    'air-hot', 'tank-hot', 'valve-air', 'hx-temperature'
  ]);
  const protectedFaults = new Set([
    'bearing', 'air-low', 'vfd-hot', 'tank-low', 'hx-pressure',
    'motor-current', 'air-hot', 'tank-hot', 'valve-air', 'hx-temperature'
  ]);
  const statuses = new Set(['open', 'observing', 'pending_review', 'rejected', 'closed']);

  function requiresReview(key, priority) {
    // An unrecognised key or priority must not silently become low risk.
    if (!knownFaults.has(key) || protectedFaults.has(key)) return true;
    if (typeof priority !== 'number' || !Number.isInteger(priority) || priority < 1 || priority > 4) return true;
    return priority <= 2;
  }

  function validateSubmission(submission, role) {
    if (role !== 'engineer') return '仅工程师可以提交误报处置。';
    if (!submission || !Object.prototype.hasOwnProperty.call(reasons, submission.reason)) return '请选择有效的误报原因。';
    if (typeof submission.note !== 'string' || submission.note.trim().length < 8) return '请填写至少 8 个字的核查依据。';
    if (submission.note.trim().length > 1000) return '核查依据不能超过 1000 个字。';
    if (submission.acknowledged !== true) return '请确认误报处置不会代表设备已恢复正常。';
    return '';
  }

  function transition(disposition, action, role, needsReview, nowISO) {
    if (disposition != null && (typeof disposition !== 'object' || Array.isArray(disposition))) throw new Error('处置记录格式无效。');
    const previous = disposition || {};
    if (previous.status != null && !statuses.has(previous.status)) throw new Error('处置状态无效。');
    if (previous.audit != null && !Array.isArray(previous.audit)) throw new Error('处置审计记录格式无效。');
    if (typeof nowISO !== 'string' || !Number.isFinite(Date.parse(nowISO))) throw new Error('处置时间无效。');
    const next = { ...previous };

    if (action === 'submit') {
      if (previous.status === 'pending_review' || previous.status === 'closed') throw new Error('当前状态不能重复提交误报处置。');
      const error = validateSubmission(previous, role);
      if (error) throw new Error(error);
      next.note = previous.note.trim();
      // Only an explicit false enables direct closure; a missing review decision
      // remains pending so callers fail safely if risk classification is absent.
      next.status = needsReview === false ? 'closed' : 'pending_review';
      next.submittedAt = nowISO;
      next.submitterRole = 'engineer';
      delete next.reviewedAt;
      delete next.reviewerRole;
      delete next.closedAt;
      if (next.status === 'closed') next.closedAt = nowISO;
    } else if (action === 'approve' || action === 'reject') {
      if (role !== 'supervisor') throw new Error('仅主管可以复核误报处置。');
      if (previous.status !== 'pending_review') throw new Error('仅待复核处置可以通过或驳回。');
      next.status = action === 'approve' ? 'closed' : 'rejected';
      next.reviewedAt = nowISO;
      next.reviewerRole = 'supervisor';
      if (action === 'approve') next.closedAt = nowISO;
      else delete next.closedAt;
    } else if (action === 'observe') {
      if (role !== 'engineer') throw new Error('仅工程师可以设置继续观察。');
      if (previous.status != null && !['open', 'observing', 'rejected'].includes(previous.status)) throw new Error('当前状态不能设置继续观察。');
      next.status = 'observing';
      next.observedAt = nowISO;
    } else if (action === 'resume') {
      if (role !== 'engineer') throw new Error('仅工程师可以恢复告警处理。');
      if (!['observing', 'rejected'].includes(previous.status)) throw new Error('仅观察中或已驳回的处置可以恢复处理。');
      next.status = 'open';
    } else {
      throw new Error('未知的误报处置操作。');
    }

    next.audit = [...(previous.audit || []).map(entry => ({ ...entry })), { at: nowISO, role, action }];
    return next;
  }

  function rawSignalActive(event) {
    // Missing, stale and unknown signals cannot be treated as recovered.
    return event?.signal !== 'recovered';
  }

  function needsAttention(event) {
    const status = event?.disposition?.status;
    return status !== 'closed' && (rawSignalActive(event) || ['observing', 'pending_review', 'rejected'].includes(status));
  }

  function isUntrusted(event) {
    return event?.disposition?.status === 'closed' && rawSignalActive(event);
  }

  const api = Object.freeze({ reasons, requiresReview, validateSubmission, transition, rawSignalActive, needsAttention, isUntrusted });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AlarmDisposition = api;
})(typeof window !== 'undefined' ? window : globalThis);
