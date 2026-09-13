(function (root) {
  'use strict';

  function identifiers(values) {
    return Array.isArray(values)
      ? [...new Set(values.filter(value => typeof value === 'string' && value.trim()).map(value => value.trim()))]
      : [];
  }

  function affectedMetrics(event, profile, availableNames) {
    const available = new Set(identifiers(availableNames));
    const valid = values => identifiers(values).filter(name => available.has(name));
    const selected = valid(event?.disposition?.affectedMetrics);
    if (selected.length) return selected;
    if (available.has(profile?.metric)) return [profile.metric];
    if (profile?.metric === '阀位偏差') {
      const valvePoints = valid(['指令开度', '反馈开度']);
      if (valvePoints.length) return valvePoints;
    }
    return valid(profile?.checks);
  }

  function reasonEffect(event) {
    if (event?.disposition?.status !== 'closed') return 'none';
    switch (event.disposition.reason) {
      case 'sensor': return 'sensor';
      case 'communication': return 'communication';
      case 'threshold': return 'rule';
      case 'duplicate': return 'none';
      default: return 'unknown';
    }
  }

  function pointChannel(deviceId, metric, channelsByPoint) {
    const key = `${deviceId}::${metric}`;
    const mapped = Object.prototype.hasOwnProperty.call(channelsByPoint, key) ? channelsByPoint[key] : null;
    return typeof mapped === 'string' && mapped.trim() ? mapped.trim() : `${deviceId}-io`;
  }

  function affectedChannels(event, profile, points, channelsByPoint) {
    const selected = identifiers(event?.disposition?.affectedChannels);
    return selected.length ? selected : [pointChannel(profile.id, points[0] || profile.metric, channelsByPoint)];
  }

  function qualityFor({ deviceId, metric, channel, events = [], profiles = {}, availableByDevice = {}, channelsByPoint = {}, baseQuality = 'online' } = {}) {
    // Acquisition quality is independent of a business disposition or its review.
    if (baseQuality === 'offline' || baseQuality === 'stale') return baseQuality;
    const targetChannel = typeof channel === 'string' && channel.trim()
      ? channel.trim() : pointChannel(deviceId, metric, channelsByPoint);
    let quality = baseQuality;

    for (const event of Array.isArray(events) ? events : []) {
      const profile = Object.prototype.hasOwnProperty.call(profiles, event?.key) ? profiles[event.key] : null;
      if (!profile || typeof profile.id !== 'string' || !profile.id) continue;
      const available = Object.prototype.hasOwnProperty.call(availableByDevice, profile.id)
        ? availableByDevice[profile.id]
        : identifiers([profile.metric, ...(Array.isArray(profile.checks) ? profile.checks : []), ...Object.keys(profile.values || {})]);
      const points = affectedMetrics(event, profile, available);
      const channels = affectedChannels(event, profile, points, channelsByPoint);
      const matchesChannel = channels.includes(targetChannel);

      // An active PLC communication signal remains evidence of a bad link,
      // including after a rule/duplicate disposition or an obsolete verification.
      if (event.key === 'plc-comms' && event.signal !== 'recovered' && matchesChannel) return 'stale';

      const effect = reasonEffect(event);
      if (effect === 'none' || effect === 'rule') continue;
      // The app owns verification scope/epoch validity. Raw recovery alone is
      // insufficient, and a verified record cannot override an active signal.
      if (event.disposition.followUp?.status === 'verified' && event.signal === 'recovered') continue;
      if (effect === 'communication' && matchesChannel) return 'stale';
      if ((effect === 'sensor' || effect === 'unknown') && profile.id === deviceId && points.includes(metric) && quality === 'online') {
        quality = 'untrusted';
      }
    }
    return quality;
  }

  function nextAction(event) {
    if (event?.disposition?.status !== 'closed') return null;
    if (event.disposition.followUp?.status === 'verified' && event.signal === 'recovered') return { label: '查看校验记录', kind: 'record' };
    switch (event.disposition.reason) {
      case 'threshold': return { label: '规则核查', kind: 'rule' };
      case 'duplicate': return null;
      case 'communication': return { label: '通信校验', kind: 'communication' };
      default: return { label: '测点校验', kind: 'sensor' };
    }
  }

  function cloneRecord(value) {
    if (Array.isArray(value)) return value.map(cloneRecord);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneRecord(item)]));
    return value;
  }

  function recordFollowUp({ event, profile, availableNames, role, note, result, baseQuality, metrics, events = [], profiles = {}, availableByDevice = {}, channelsByPoint = {}, now } = {}) {
    if (event?.disposition?.status !== 'closed') throw new Error('仅已结案处置可以登记后续校验。');
    if (role !== 'engineer') throw new Error('仅工程师可以登记后续校验。');
    if (typeof note !== 'string' || note.trim().length < 8) throw new Error('请填写至少 8 个字的校验依据。');
    if (note.trim().length > 1000) throw new Error('校验依据不能超过 1000 字。');
    if (typeof now !== 'string' || !Number.isFinite(Date.parse(now))) throw new Error('校验时间无效。');
    if (!profile || typeof profile.id !== 'string' || !profile.id) throw new Error('校验设备信息无效。');
    if (!Array.isArray(events)) throw new Error('事件记录格式无效。');
    const previous = event.disposition;
    if (previous.followUps != null && !Array.isArray(previous.followUps)) throw new Error('校验历史格式无效。');
    if (previous.audit != null && !Array.isArray(previous.audit)) throw new Error('审计记录格式无效。');
    const effect = reasonEffect(event);
    if (effect === 'none') throw new Error('重复上报处置不需要测点校验。');
    const kind = effect === 'rule' ? 'rule' : effect === 'communication' ? 'communication' : 'sensor';
    if (kind === 'rule' ? result !== 'record' : !['pass', 'fail'].includes(result)) throw new Error('请选择有效的校验结果。');

    const names = availableNames === undefined ? availableByDevice[profile.id] : availableNames;
    const pointNames = affectedMetrics(event, profile, names);
    const channels = affectedChannels(event, profile, pointNames, channelsByPoint);
    const available = { ...availableByDevice, [profile.id]: identifiers(names) };
    const scope = kind === 'communication'
      ? Object.entries(available).flatMap(([deviceId, names]) => identifiers(names).filter(metric => channels.includes(pointChannel(deviceId, metric, channelsByPoint))).map(metric => ({ deviceId, metric })))
      : pointNames.map(metric => ({ deviceId: profile.id, metric }));
    if (!scope.length) throw new Error('没有可核验的受影响测点。');
    // Every explicitly selected link must have known points before it can pass.
    if (result === 'pass' && kind === 'communication' && channels.some(channel => !scope.some(point => pointChannel(point.deviceId, point.metric, channelsByPoint) === channel))) {
      throw new Error('部分通信通道缺少可核验的测点。');
    }
    if (result === 'pass' && event.signal !== 'recovered') throw new Error('原始信号尚未恢复，不能通过校验。');
    if (result === 'pass' && baseQuality !== 'online') throw new Error('采集源必须在线才能通过校验。');

    // Only this incident is changed in the returned disposition. Its own
    // evidence can be recorded while overlapping recovered peer incidents still
    // retain their separate quality holds and verification obligations.
    const candidate = result === 'pass'
      ? { ...event, disposition: { ...previous, followUp: { status: 'verified' } } } : event;
    let included = false;
    const candidateEvents = events.map(item => {
      if (item === event || (event.eventId && item?.eventId === event.eventId)) { included = true; return candidate; }
      return item;
    });
    if (!included) candidateEvents.push(candidate);
    const knownProfiles = { ...profiles, [event.key]: profile };
    const pendingPeers = result === 'pass' ? candidateEvents.filter(item => {
      if (!item || typeof item.eventId !== 'string' || !item.eventId || item.eventId === event.eventId) return false;
      if (item.disposition?.status !== 'closed' || item.signal !== 'recovered') return false;
      if (item.disposition.followUp?.status === 'verified') return false;
      const peerEffect = reasonEffect(item);
      if (!['sensor', 'unknown', 'communication'].includes(peerEffect)) return false;
      const peerProfile = Object.prototype.hasOwnProperty.call(knownProfiles, item.key) ? knownProfiles[item.key] : null;
      if (!peerProfile || typeof peerProfile.id !== 'string') return false;
      const peerPoints = affectedMetrics(item, peerProfile, available[peerProfile.id]);
      if (peerEffect === 'communication') {
        const peerChannels = affectedChannels(item, peerProfile, peerPoints, channelsByPoint);
        return scope.some(point => peerChannels.includes(pointChannel(point.deviceId, point.metric, channelsByPoint)));
      }
      return scope.some(point => point.deviceId === peerProfile.id && peerPoints.includes(point.metric));
    }) : [];
    const pendingEventIds = [...new Set(pendingPeers.map(item => item.eventId))];
    const validationEvents = candidateEvents.map(item => pendingPeers.includes(item)
      ? { ...item, disposition: { ...item.disposition, followUp: { status: 'verified' } } } : item);
    const data = Array.isArray(metrics) ? { [profile.id]: metrics } : metrics || {};
    const snapshot = scope.map(({ deviceId, metric }) => {
      const rows = data[deviceId];
      const row = Array.isArray(rows) ? rows.find(item => Array.isArray(item) && item[0] === metric) : null;
      const value = row ? row[1] : undefined;
      const channel = pointChannel(deviceId, metric, channelsByPoint);
      const context = { deviceId, metric, channel, profiles: knownProfiles, availableByDevice: available, channelsByPoint, baseQuality: baseQuality === undefined ? 'unknown' : baseQuality };
      const quality = qualityFor({ ...context, events: candidateEvents });
      const validationQuality = qualityFor({ ...context, events: validationEvents });
      return { deviceId, metric, value, channel, quality, validationQuality };
    });
    if (result === 'pass' && snapshot.some(point => !Number.isFinite(point.value))) throw new Error('受影响测点缺少有效采集值，不能通过校验。');
    if (result === 'pass' && snapshot.some(point => point.validationQuality !== 'online')) throw new Error('受影响范围仍有其他数据质量问题，不能通过校验。');

    const status = result === 'pass' ? 'verified' : result === 'fail' ? 'failed' : 'recorded';
    const followUp = { kind, status, note: note.trim(), at: now, affectedMetrics: pointNames, affectedChannels: channels, snapshot, pendingEventIds };
    const history = previous.followUps || (previous.followUp ? [previous.followUp] : []);
    return {
      ...cloneRecord(previous),
      affectedMetrics: pointNames.slice(),
      affectedChannels: channels.slice(),
      followUp,
      followUps: [...cloneRecord(history), cloneRecord(followUp)],
      audit: [...cloneRecord(previous.audit || []), { at: now, role, action: 'follow-up', kind, result, status }]
    };
  }

  const api = { affectedMetrics, reasonEffect, qualityFor, nextAction, recordFollowUp };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PointQuality = api;
})(typeof window !== 'undefined' ? window : globalThis);
