// 报警调查与处置 Agent 前端（含历史存档 + 当前设备状态）
let selectedAlarmId = null;
let selectedAlarm = null;
let currentReport = null;
let currentInvestigationId = null;
let currentReportWorkOrderId = null;
let reportStep = 1;
let equipmentList = [];
let archiveView = 'list';   // list | detail
let archivePage = 1;
const ARCHIVE_PAGE_SIZE = 8;
let completingWoId = null;
let usersList = [];
let selectedWorkOrder = null;
let selectedWorkOrderId = null;
let workOrdersList = [];
let workOrderStatusFilter = '';
let workOrderSearch = '';
let workOrderPage = 1;
const WORK_ORDER_PAGE_SIZE = 8;
let currentUserId = 11;
let currentUser = null;
let pendingApproval = null;
let pendingAssigneeWorkOrder = null;
let pendingVerification = null;
let verificationDecision = null;
let pendingFalsePositiveId = null;
let agentConfigCache = null;
let editingAgentId = null;
let simulationScenarios = [];

const $ = (id) => document.getElementById(id);
const API_BASE = (window.__APP_CONFIG__?.API_BASE || document.querySelector('meta[name="api-base"]')?.content || 'http://127.0.0.1:8000').replace(/\/$/, '');
const apiUrl = (path) => /^https?:\/\//.test(path) ? path : `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`;
const DEVICE_TYPE_CN = { vfd: '变频器', hydraulic: '液压系统', motor: '电机', air_compressor: '空压机' };
const ALARM_CURRENT_STATUSES = ['报警中', '待调查', '调查中', '待人工确认', '待处理', '处理中', '已恢复待验证'];

function esc(s) {
  return String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
}
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 3200);
}
async function api(path, opts = {}) {
  const headers = new Headers(opts.headers || {});
  if (currentUserId) headers.set('X-User-Id', String(currentUserId));
  opts.headers = headers;
  const resp = await fetch(apiUrl(path), opts);
  if (!resp.ok) {
    let msg = resp.statusText;
    let fields = null;
    try { const d = await resp.json(); msg = d.error?.message || msg; fields = d.error?.fields || null; } catch (e) {}
    const err = new Error(msg);
    err.fields = fields;
    throw err;
  }
  return resp.json();
}

async function loadAccountSwitcher() {
  try {
    const resp = await fetch(apiUrl('/api/v1/users'));
    if (!resp.ok) throw new Error('账号列表加载失败');
    const accounts = await resp.json();
    usersList = accounts;
    const sel = $('currentAccount');
    const groups = [
      ['维修工程师', accounts.filter(u => u.role === '维修工程师')],
      ['设备主管', accounts.filter(u => u.role === '设备主管')],
      ['专业专家', accounts.filter(u => (u.role || '').includes('专家'))],
    ];
    sel.innerHTML = groups.filter(([, rows]) => rows.length).map(([label, rows]) =>
      `<optgroup label="${label}">${rows.map(u => `<option value="${u.id}">${esc(u.name)}｜${esc(u.role || '')}</option>`).join('')}</optgroup>`
    ).join('');
    if (!accounts.some(u => u.id === currentUserId)) currentUserId = accounts[0]?.id || null;
    sel.value = String(currentUserId || '');
    currentUser = accounts.find(u => u.id === currentUserId) || null;
    sel.addEventListener('change', () => {
      currentUserId = Number(sel.value);
      currentUser = accounts.find(u => u.id === currentUserId) || null;
      toast(`已切换为 ${currentUser?.name || '-'}（${currentUser?.role || '-'}）`);
      loadWorkOrders();
      if ($('panel-agents')?.classList.contains('active')) loadAgentConfig();
    });
  } catch (e) { toast(e.message); }
}

// ---------- 页签 ----------
async function switchTab(name) {
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
  document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
  $('panel-' + name).classList.add('active');
  document.body.classList.toggle('report-mode', name === 'report');
  document.body.classList.toggle('orders-mode', name === 'orders');
  if (name === 'report') await syncReportWithCurrentAlarm();
  if (name === 'orders') await loadWorkOrders();
  if (name === 'archives') await loadArchives();
  if (name === 'agents') await loadAgentConfig();
}
document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => switchTab(t.dataset.tab)));

$('btnBackAlarms').addEventListener('click', () => switchTab('alarms'));

function showClosedWorkflow(alarmId = null) {
  currentReport = null;
  currentInvestigationId = null;
  currentReportWorkOrderId = null;
  reportStep = 1;
  $('reportArea').innerHTML = `<div class="workflow-closed">
    <span class="closed-icon">✓</span>
    <h2>该报警已完成处置</h2>
    <p>诊断报告、维修工单和验证结果已转入历史存档，不需要再生成工单。</p>
    <button class="btn btn-primary" id="btnClosedArchive">${alarmId ? '查看本次历史存档' : '前往历史存档'} →</button>
  </div>`;
  $('btnClosedArchive').addEventListener('click', async () => {
    await switchTab('archives');
    if (alarmId) await showArchiveDetail(alarmId);
  });
}

async function syncReportWithCurrentAlarm() {
  if (!currentInvestigationId) return;
  try {
    const currentAlarms = await api('/api/v1/alarms?scope=current&limit=100');
    const current = currentAlarms.find(a => a.investigation_id === currentInvestigationId);
    if (!current) showClosedWorkflow(selectedAlarmId);
    else setReportWorkOrder(current.work_order_id || null);
  } catch (e) {
    toast('诊断报告状态同步失败：' + e.message);
  }
}

function setReportWorkOrder(workOrderId) {
  currentReportWorkOrderId = workOrderId ? Number(workOrderId) : null;
  const primary = $('btnReportPrimary');
  if (primary) primary.dataset.workOrderId = currentReportWorkOrderId ? String(currentReportWorkOrderId) : '';
  const notice = $('reportWorkOrderNotice');
  if (notice) {
    notice.hidden = !currentReportWorkOrderId;
    notice.innerHTML = currentReportWorkOrderId
      ? `<b>维修工单 #${currentReportWorkOrderId} 已生成</b><span>诊断阶段已完成，请前往维修工单继续审批、执行和验证。</span>`
      : '';
  }
  activateReportStep(reportStep);
}

// ---------- 左侧：AI 服务状态 + 设备概览 ----------
async function loadAiBadge() {
  try {
    const hz = await api('/healthz');
    const mock = hz.mock_llm;
    $('aiBadge').textContent = mock ? 'AI调查服务：Mock模式' : 'AI调查服务：可用';
    $('aiBadge').className = 'badge ' + (mock ? 'mock' : 'real');
  } catch (e) { $('aiBadge').textContent = 'AI调查服务：未知'; }
}

async function showDeviceOverview() {
  try {
    const ov = await api('/api/v1/equipment/overview');
    const staleOnly = (ov.items || []).filter(e => e.status === '数据过期');
    const attention = (ov.items || []).filter(e => e.status !== '正常' && e.status !== '数据过期');
    const attentionItem = e => `<button class="attention-item" data-equipment-id="${e.equipment_id}">
      <span><b>${esc(e.name)}</b><small>${esc(e.reason)}</small>${e.data_status && e.data_status !== '正常' && e.data_status !== e.status
        ? `<small class="data-state-note">数据状态：${esc(e.data_status)}</small>` : ''}</span><em>${esc(e.status)} ›</em>
    </button>`;
    $('deviceStatusBody').innerHTML = `
      <div class="overview-grid">
        <div class="ov-item"><span>设备总数</span><b>${ov.total}</b></div>
        <div class="ov-item"><span>正常</span><b>${ov.normal}</b></div>
        <div class="ov-item"><span>未闭环报警</span><b class="red">${ov.current_alarm_count}</b></div>
        <div class="ov-item"><span>报警设备</span><b class="red">${ov.alarm_equipment_count}</b></div>
        <div class="ov-item"><span>预警</span><b class="amber">${ov.warning}</b></div>
        <div class="ov-item"><span>处理中</span><b class="orange">${ov.handling}</b></div>
        <div class="ov-item"><span>已恢复待验证</span><b class="blue">${ov.recovered_verify}</b></div>
        <div class="ov-item"><span>离线</span><b class="gray">${ov.offline}</b></div>
        <div class="ov-item"><span>数据过期</span><b class="gray">${ov.data_stale}</b></div>
        <div class="ov-item"><span>数据异常</span><b class="red">${ov.data_abnormal}</b></div>
      </div>
      <div class="attention-list">
        <div class="ev-title">需关注设备</div>
        ${attention.length ? attention.map(attentionItem).join('') : (!staleOnly.length ? '<p class="hint">全部在线设备运行正常</p>' : '')}
        ${staleOnly.length ? `<details class="stale-device-group"><summary>${staleOnly.length} 台设备数据过期</summary>${staleOnly.map(attentionItem).join('')}</details>` : ''}
      </div>
      <p class="hint">点击需关注设备，或从报警列表选择一条报警查看详情。</p>`;
    $('deviceStatusBody').querySelectorAll('[data-equipment-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        selectedAlarmId = null;
        selectedAlarm = null;
        showDeviceStatus(Number(btn.dataset.equipmentId));
      });
    });
  } catch (e) { $('deviceStatusBody').innerHTML = `<p class="hint">${esc(e.message)}</p>`; }
}

async function showDeviceStatus(equipmentId) {
  try {
    const st = await api(`/api/v1/equipment/${equipmentId}/status`);
    const eq = st.equipment;
    const deviceAlarms = st.alarms || [];
    const alarm = deviceAlarms.find(a => a.id === selectedAlarmId) || deviceAlarms[0];
    const stBadge = { '正常':'st-ok', '预警':'st-warn', '报警中':'st-alert', '处理中':'st-doing', '已恢复待验证':'st-verify', '离线':'st-off', '数据过期':'st-off', '数据异常':'st-off' }[st.overall_status] || 'st-ok';

    let alarmHtml = '<p class="hint">无未处理报警</p>';
    let alarmActionHtml = '';
    if (alarm) {
      const sameCodeCount = deviceAlarms.filter(a => a.alarm_code === alarm.alarm_code).length;
      alarmHtml = `
        <div class="alarm-now">
          <div>当前选中报警：<b>#${alarm.id} ${esc(alarm.alarm_code)} ${esc(alarm.alarm_name)}</b></div>
          <div>严重程度：<span class="sev sev-${esc(alarm.severity)}">${esc(alarm.severity)}</span></div>
          <div>持续时间：${alarm.duration_minutes} 分钟</div>
          <div>设备未闭环报警：${deviceAlarms.length} 条${sameCodeCount > 1 ? `（其中同类 ${sameCodeCount} 条）` : ''}</div>
          <div>负责人：${esc(alarm.assigned_user || '未分配')}</div>
          <div>诊断报告：${alarm.investigation_id ? '已生成' : '未生成'}　工单：${alarm.work_order_id ? '#' + alarm.work_order_id : '未创建'}</div>
        </div>`;
      const recovered = alarm.status === '已恢复待验证';
      const actionLabel = alarm.work_order_id
        ? (recovered ? '前往维修工单查看验收进度 →' : '前往维修工单继续处理 →')
        : alarm.investigation_id
          ? '查看诊断报告并创建工单 →'
          : '开始 AI 调查该报警 →';
      const nextOwner = alarm.work_order_id ? '工单执行人/验证主管' : '维修工程师';
      alarmActionHtml = `<div class="alarm-next-action">
        <div><b>下一步：</b>${esc(actionLabel.replace(' →', ''))}</div>
        <div class="next-owner">责任角色：${nextOwner}</div>
        <button class="btn btn-primary" id="btnCurrentAlarmAction">${actionLabel}</button>
      </div>`;
    }

    let paramsHtml = (st.key_params || []).map(p => {
      const pBadge = { '正常':'p-ok', '异常':'p-bad', '预警':'p-warn', '过期':'p-stale', '缺失':'p-miss' }[p.status] || 'p-ok';
      return `<div class="param-row">
        <span>${esc(p.name)}</span>
        <b>${p.value ?? '--'} ${esc(p.unit)}</b>
        <span class="${pBadge}">${esc(p.status)}</span>
        ${p.range ? `<span class="prange">范围 ${esc(p.range)}</span>` : ''}
      </div>`;
    }).join('');

    $('deviceStatusBody').innerHTML = `
      <button class="btn btn-mini device-overview-back" id="btnDeviceOverviewBack">← 返回设备总览</button>
      <div class="dev-head">
        <div><b>${esc(eq.name)}</b>　<span class="${stBadge}">${esc(st.overall_status)}</span></div>
        <div class="dev-meta">${esc(eq.code)} · ${esc(eq.model)} · ${esc(eq.location)}</div>
        <div class="dev-meta">${DEVICE_TYPE_CN[eq.device_type] || eq.device_type} · ${esc(eq.manufacturer)} · ${esc(eq.production_line || '')}</div>
      </div>
      <div class="dev-row"><span>在线状态</span><b>${esc(eq.online_status)}</b>
        <span>数据连接</span><b>${esc(st.data_connection)}</b>
        <span>数据质量</span><b>${esc(eq.data_quality)}</b>
        <span>数据状态</span><b>${esc(st.data_status || '正常')}</b></div>
      <div class="dev-row"><span>最后数据</span><b>${esc(eq.last_data_at || '-')}</b></div>
      ${alarmHtml}
      ${alarmActionHtml}
      <div class="params"><div class="ev-title">关键参数</div>${paramsHtml}</div>
      ${st.overall_status === '预警' && !deviceAlarms.length ? `<div class="warning-action">
        <b>该设备存在参数预警</b>
        <p>可将预警升级为报警事件，进入 AI 调查、维修工单和验证归档流程。</p>
        <button class="btn btn-primary" id="btnPromoteWarning">转为报警并开始处置 →</button>
      </div>` : ''}`;
    $('btnDeviceOverviewBack').addEventListener('click', showDeviceOverview);
    if ($('btnCurrentAlarmAction') && alarm) $('btnCurrentAlarmAction').addEventListener('click', async () => {
      selectedAlarmId = alarm.id;
      selectedAlarm = alarm;
      if (alarm.work_order_id) {
        await switchTab('orders');
        return;
      }
      if (alarm.investigation_id) {
        await openInvestigation(alarm.investigation_id);
        return;
      }
      await switchTab('alarms');
      investigate(alarm.id);
    });
    if ($('btnPromoteWarning')) $('btnPromoteWarning').addEventListener('click', async () => {
      const btn = $('btnPromoteWarning');
      btn.disabled = true;
      btn.textContent = '正在创建处置事件…';
      try {
        const result = await api(`/api/v1/equipment/${equipmentId}/warning-to-alarm`, { method: 'POST' });
        selectedAlarmId = result.alarm_id;
        toast(`✅ 预警已转为 ${result.alarm_code} 报警，进入处置流程`);
        await loadAlarms();
      } catch (e) {
        btn.disabled = false;
        btn.textContent = '转为报警并开始处置 →';
        toast('发起预警处置失败：' + e.message);
      }
    });
  } catch (e) { $('deviceStatusBody').innerHTML = `<p class="hint">${esc(e.message)}</p>`; }
}



// ---------- 知识库故障模拟（设备 → 报警 → 故障场景） ----------
async function loadSimForm() {
  try {
    [equipmentList, simulationScenarios] = await Promise.all([
      api('/api/v1/equipment'), api('/api/v1/alarms/simulation-scenarios'),
    ]);
    $('simEquipment').innerHTML = equipmentList.map(e =>
      `<option value="${e.id}">${esc(e.name)}（${esc(e.model || '-')}）</option>`).join('');
    refreshAlarmTypes();
    $('simEquipment').addEventListener('change', refreshAlarmTypes);
    $('simAlarmType').addEventListener('change', refreshSimulationScenarios);
    $('simScenario').addEventListener('change', updateSimulationScenarioNote);
  } catch (e) { toast('加载设备失败：' + e.message); }
}
function refreshAlarmTypes() {
  const eq = equipmentList.find(e => e.id === Number($('simEquipment').value));
  const selT = $('simAlarmType'), btn = $('btnSimulate');
  if (!eq || !(eq.supported_alarms || []).length) {
    selT.innerHTML = '<option value="">无可用报警模板</option>'; btn.disabled = true;
    $('simResult').textContent = '该设备无可用报警模板'; return;
  }
  selT.innerHTML = eq.supported_alarms.map(a => `<option value="${esc(a.code)}">${esc(a.code)} ${esc(a.name)}</option>`).join('');
  btn.disabled = false; $('simResult').textContent = '';
  refreshSimulationScenarios();
}
function refreshSimulationScenarios() {
  const eq = equipmentList.find(e => e.id === Number($('simEquipment').value));
  const code = $('simAlarmType').value;
  const rows = simulationScenarios.filter(s => s.device_type === eq?.device_type && s.alarm_code === code);
  const select = $('simScenario');
  select.innerHTML = rows.length
    ? rows.map((s, index) => `<option value="${esc(s.id)}">${index + 1}. ${esc(s.name)}</option>`).join('')
    : '<option value="">基础报警趋势（无故障细分）</option>';
  updateSimulationScenarioNote();
}
function updateSimulationScenarioNote() {
  const scenario = simulationScenarios.find(s => s.id === $('simScenario').value);
  $('simScenarioNote').innerHTML = scenario
    ? `<b>${esc(scenario.id)}</b><span>${esc(scenario.observation)}</span><em>来源：${esc(scenario.source)}</em>`
    : '<span>使用基础报警参数趋势。</span>';
}
$('btnSimulate').addEventListener('click', async () => {
  try {
    const scenario = simulationScenarios.find(s => s.id === $('simScenario').value);
    const alarm = await api('/api/v1/alarms/simulate', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        equipment_id: Number($('simEquipment').value),
        alarm_code: $('simAlarmType').value,
        scenario_id: scenario?.id || null,
      }),
    });
    $('simResult').textContent = `✅ 已触发 #${alarm.id}${scenario ? `｜${scenario.name}` : ''}`;
    selectedAlarmId = alarm.id; selectedAlarm = alarm; currentReport = null;
    currentReportWorkOrderId = null;
    showDeviceStatus(alarm.equipment_id);
    loadAlarms(); toast(`已触发模拟故障 #${alarm.id}${scenario ? `：${scenario.name}` : ''}`);
  } catch (e) { $('simResult').textContent = '❌ ' + e.message; }
});

// ---------- 当前报警列表 ----------
async function loadAlarms() {
  try {
    const alarms = await api('/api/v1/alarms?scope=current&limit=100');
    const kw = $('alarmSearch').value.trim().toLowerCase();
    const st = $('alarmStatusFilter').value, sev = $('alarmSeverityFilter').value;
    const box = $('alarmList');
    const filtered = alarms.filter(a => {
      if (kw && !(`${a.alarm_code} ${a.alarm_name} ${a.equipment_name} ${a.equipment_code || ''}`.toLowerCase().includes(kw))) return false;
      if (st && a.status !== st) return false;
      if (sev && a.severity !== sev) return false;
      return true;
    });
    // 兼容早期演示数据：同设备同报警码合并展示；优先保留当前选中或已有工单的记录。
    const groups = new Map();
    filtered.forEach(a => {
      const key = `${a.equipment_id}:${a.alarm_code}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(a);
    });
    const list = [...groups.values()].map(rows => {
      const chosen = rows.find(a => a.id === selectedAlarmId)
        || rows.find(a => a.work_order_id)
        || rows.find(a => a.investigation_id)
        || rows[0];
      return { ...chosen, occurrence_count: rows.length, occurrence_ids: rows.map(a => a.id) };
    });
    if (!list.length) {
      box.innerHTML = '<p class="empty">暂无待处理报警</p>';
      selectedAlarmId = null;
      selectedAlarm = null;
      $('alarmDetail').innerHTML = '<p class="empty">当前没有待处理报警</p>';
      $('investigateArea').innerHTML = '';
      // 当前报警全部闭环后，左侧不能继续保留关闭前的报警和工单状态。
      // 只有接口确实已无当前报警时才刷新总览；筛选无结果不应误改设备状态。
      if (!alarms.length) await showDeviceOverview();
      return;
    }
    box.innerHTML = list.map(a => `
      <div class="alarm-item ${a.id === selectedAlarmId ? 'selected' : ''}" data-id="${a.id}">
        <div class="row1"><span class="code">${esc(a.alarm_code)}</span>
          <span class="sev sev-${esc(a.severity)}">${esc(a.severity)}</span></div>
        <div>${esc(a.alarm_name)} · ${esc(a.equipment_name)}</div>
        <div class="meta">#${a.id} · ${esc(a.started_at)}${a.occurrence_count > 1 ? ` · 同类未闭环 ${a.occurrence_count} 条` : ''}</div>
        <div class="meta">处置状态：<span class="st st-${esc(a.status)}">${esc(a.status)}</span></div>
      </div>`).join('');
    box.querySelectorAll('.alarm-item').forEach(el => el.addEventListener('click', () => {
      document.querySelectorAll('.alarm-item').forEach(x => x.classList.remove('selected'));
      el.classList.add('selected');
      selectAlarm(Number(el.dataset.id));
    }));
    if (selectedAlarmId && list.some(a => a.id === selectedAlarmId)) selectAlarm(selectedAlarmId);
    else if (list.length) selectAlarm(list[0].id);
  } catch (e) { $('alarmList').innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
}
$('alarmSearch').addEventListener('input', loadAlarms);
$('alarmStatusFilter').addEventListener('change', loadAlarms);
$('alarmSeverityFilter').addEventListener('change', loadAlarms);

function selectAlarm(id) {
  selectedAlarmId = id;
  api(`/api/v1/alarms/${id}`).then(a => {
    selectedAlarm = a;
    const recovered = a.status === '已恢复待验证';
    $('alarmDetail').innerHTML = `
      <div class="field"><b>设备</b>${esc(a.equipment_name)}（${esc(a.equipment_model || '-')}）</div>
      <div class="field"><b>报警码</b><span class="code">${esc(a.alarm_code)}</span></div>
      <div class="field"><b>报警名称</b>${esc(a.alarm_name || '-')}</div>
      <div class="field"><b>严重程度</b>${esc(a.severity || '-')}</div>
      <div class="field"><b>发生时间</b>${esc(a.started_at)}</div>
      <div class="field"><b>处置状态</b>${esc(a.status)}</div>
      <div class="field"><b>原始信息</b>${esc(a.message || '-')}</div>`;
    const recoveryNext = recovered ? `<div class="recovery-next">
      <b>设备恢复不等于报警关闭</b>
      <p>还需要完成人工验证、填写最终根因和实际维修措施，验证通过后才会关闭并归档。</p>
      ${a.work_order_id
        ? '<button class="btn btn-primary" id="btnRecoveryNext">前往维修工单查看验收进度 →</button>'
        : a.investigation_id
          ? '<button class="btn btn-primary" id="btnRecoveryNext">根据调查报告生成工单草稿 →</button>'
          : '<p class="next-hint">请先完成 AI 调查，再生成工单进行验证。</p>'}
    </div>` : '';
    $('investigateArea').innerHTML = `
      ${recovered && a.investigation_id ? '' : a.investigation_id
        ? '<button class="btn btn-primary" id="btnExistingInvestigation">查看已有调查报告 →</button>'
        : '<button class="btn btn-primary" id="btnInvestigate">🤖 AI 调查该报警</button>'}
      <button class="btn btn-ghost" id="btnRecover" ${recovered ? 'disabled' : ''}>${recovered ? '✅ 设备已恢复，等待验证' : '🔁 标记设备已恢复'}</button>
      ${recoveryNext}
      <button class="btn btn-ghost" id="btnFalsePositive">标记为误报</button>`;
    if ($('btnInvestigate')) $('btnInvestigate').addEventListener('click', () => investigate(id));
    if ($('btnExistingInvestigation')) $('btnExistingInvestigation').addEventListener('click', () => openInvestigation(a.investigation_id));
    if (!recovered) $('btnRecover').addEventListener('click', () => recoverAlarm(id));
    if ($('btnRecoveryNext')) $('btnRecoveryNext').addEventListener('click', () => {
      if (a.work_order_id) { switchTab('orders'); loadWorkOrders(); }
      else createDraftFromInvestigation(a.investigation_id);
    });
    $('btnFalsePositive').addEventListener('click', () => openFalsePositiveModal(id));
    showDeviceStatus(a.equipment_id);
  }).catch(e => toast(e.message));
}

async function recoverAlarm(id) {
  try {
    const a = await api(`/api/v1/alarms/${id}/recover`, { method: 'POST' });
    selectedAlarm = a;
    toast('✅ 已标记设备恢复，等待维修结果验证');
    selectAlarm(id);
    await loadAlarms();
    showDeviceOverview();
  } catch (e) { toast('操作失败：' + e.message); }
}

function openFalsePositiveModal(id) {
  pendingFalsePositiveId = id;
  $('falsePositiveReason').value = '维护或调试测试触发';
  $('falsePositiveExtra').value = '';
  $('falsePositiveExtraWrap').hidden = true;
  $('falsePositiveError').textContent = '';
  $('falsePositiveConfirm').disabled = false;
  $('falsePositiveConfirm').textContent = '确认误报';
  $('falsePositiveModal').hidden = false;
}

$('falsePositiveReason').addEventListener('change', () => {
  $('falsePositiveExtraWrap').hidden = $('falsePositiveReason').value !== '其他';
  $('falsePositiveError').textContent = '';
});
$('falsePositiveCancel').addEventListener('click', () => {
  $('falsePositiveModal').hidden = true;
  pendingFalsePositiveId = null;
});
$('falsePositiveConfirm').addEventListener('click', async () => {
  if (!pendingFalsePositiveId) return;
  const selected = $('falsePositiveReason').value;
  const extra = $('falsePositiveExtra').value.trim();
  if (selected === '其他' && !extra) {
    $('falsePositiveError').textContent = '选择“其他”时必须填写补充说明。';
    return;
  }
  const reason = selected === '其他' ? extra : selected + (extra ? `；${extra}` : '');
  $('falsePositiveConfirm').disabled = true;
  $('falsePositiveConfirm').textContent = '正在提交…';
  try {
    await api(`/api/v1/alarms/${pendingFalsePositiveId}/confirm-false-positive`, {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({ reason, operator: currentUser?.name || '' }),
    });
    $('falsePositiveModal').hidden = true;
    showClosedWorkflow(pendingFalsePositiveId);
    pendingFalsePositiveId = null;
    toast('已确认误报并转入历史存档');
    selectedAlarmId = null; selectedAlarm = null;
    loadAlarms(); showDeviceOverview(); loadArchives();
  } catch (e) {
    $('falsePositiveConfirm').disabled = false;
    $('falsePositiveConfirm').textContent = '确认误报';
    $('falsePositiveError').textContent = e.message;
  }
});

// ---------- AI 调查 ----------
async function investigate(alarmId) {
  const area = $('investigateArea');
  area.innerHTML = `<div class="report-block"><h3>⏳ 正在调查…</h3><p id="investigateStage">正在连接调查服务</p></div><pre class="stream-raw" id="streamRaw"></pre>`;
  const raw = $('streamRaw'); let acc = '';
  try {
    const resp = await fetch(apiUrl(`/api/v1/alarms/${alarmId}/investigate`), {
      method: 'POST', headers: {'X-User-Id': String(currentUserId || '')},
    });
    if (!resp.ok) throw new Error((await resp.json().catch(()=>({}))).error?.message || resp.statusText);
    const reader = resp.body.getReader(); const dec = new TextDecoder(); let buf = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n\n')) !== -1) {
        const chunk = buf.slice(0, idx); buf = buf.slice(idx + 2);
        const line = chunk.split('\n').find(l => l.startsWith('data:'));
        if (!line) continue;
        const data = JSON.parse(line.slice(5).trim());
        if (data.type === 'progress') {
          const stage = $('investigateStage');
          if (stage) stage.textContent = data.message || '正在调查';
          acc += `${data.message || data.stage || '正在调查'}\n`;
          raw.textContent = acc;
        }
        else if (data.type === 'chunk') { acc += data.text; raw.textContent = acc; }
        else if (data.type === 'done') {
          currentReport = data.report; currentInvestigationId = data.investigation_id;
          currentReportWorkOrderId = null;
          renderReport(data.report); switchTab('report'); toast('✅ 诊断报告已生成');
        } else if (data.type === 'error') throw new Error(data.error?.message || '诊断失败');
      }
    }
  } catch (e) { area.innerHTML = `<div class="warn-box">❌ 诊断失败：${esc(e.message)}</div>`; }
}

async function openInvestigation(investigationId) {
  try {
    const inv = await api(`/api/v1/investigations/${investigationId}`);
    const report = typeof inv.report === 'string' ? JSON.parse(inv.report) : inv.report;
    if (!report) throw new Error('诊断报告内容为空');
    currentReport = report;
    currentInvestigationId = inv.id;
    currentReportWorkOrderId = null;
    renderReport(report);
    await switchTab('report');
  } catch (e) {
    toast('打开诊断报告失败：' + e.message);
  }
}

// ---------- 报告渲染 ----------
function confClass(c) { return {'高':'conf-高','中':'conf-中','低':'conf-低'}[c] || ''; }
function activateReportStep(step) {
  reportStep = Math.min(4, Math.max(1, Number(step) || 1));
  document.querySelectorAll('#reportArea [data-report-step]').forEach(el => {
    el.hidden = Number(el.dataset.reportStep) !== reportStep;
  });
  document.querySelectorAll('#reportArea .report-step-tab').forEach(el => {
    const tabStep = Number(el.dataset.step);
    el.classList.toggle('active', tabStep === reportStep);
    el.classList.toggle('completed', tabStep < reportStep);
    if (tabStep === reportStep) el.setAttribute('aria-current', 'step');
    else el.removeAttribute('aria-current');
  });
  const prev = $('btnReportPrev');
  const primary = $('btnReportPrimary');
  const blocked = $('reportConfirmBlocked');
  if (prev) prev.disabled = reportStep === 1;
  if (primary) {
    const canConfirm = primary.dataset.canConfirm === 'true';
    const workOrderId = Number(primary.dataset.workOrderId || 0);
    primary.textContent = reportStep === 4
      ? (workOrderId ? `查看维修工单 #${workOrderId} →` : '生成维修工单草稿 →')
      : '下一步 →';
    primary.hidden = reportStep === 4 && !canConfirm && !workOrderId;
  }
  if (blocked) blocked.hidden = reportStep !== 4 || Boolean(currentReportWorkOrderId);
  if ($('reportStepPosition')) $('reportStepPosition').textContent = `步骤 ${reportStep} / 4`;
}

function renderReport(r) {
  reportStep = 1;
  const candidateGaps = (r.hypotheses || []).flatMap(h => h.evidence?.gaps || []);
  const evidenceGaps = [...new Set([...(r.evidence_gaps || []), ...candidateGaps].filter(Boolean))];
  const priorityEvidenceGaps = evidenceGaps.slice(0, 3);
  const extraEvidenceGaps = evidenceGaps.slice(3);
  const verificationSteps = r.verification_steps || [];
  const priorityVerificationSteps = verificationSteps.slice(0, 3);
  const extraVerificationSteps = verificationSteps.slice(3);
  const facts = r.facts || [];
  const parameterFacts = facts.filter(f => f.label === '参数事实');
  const coreFacts = facts.filter(f => f.label !== '参数事实');
  const canConfirm = !r.degraded || r.degrade_level <= 2;
  const visibleSummary = String(r.summary || '基于设备数据与适用维修资料形成诊断报告。')
    .replace(/待验证假设/g, '待验证候选原因').replace(/原因假设/g, '候选原因');
  const hc = r.human_conclusion || {};
  let html = `<div class="report-workspace">
    <div class="report-head">
      <div><h2>报警诊断与处置</h2><p>${esc(visibleSummary)}</p></div>
      <span class="report-state">${esc(hc.status || '待验证')}</span>
    </div>
    ${r.degraded ? `<div class="degrade-box degrade-${r.degrade_level}"><b>⚠️ 降级模式（级别 ${r.degrade_level}）</b><br/>${esc(r.degrade_reason || '')}${r.degrade_level === 2 && selectedAlarmId && !selectedAlarm?.work_order_id ? '<div><button class="btn btn-primary" id="btnRetryInvestigation">重新运行 AI 调查</button></div>' : ''}</div>` : ''}
    <nav class="report-stepper" aria-label="诊断报告步骤">
      ${[['1','报警概览'], ['2','候选原因'], ['3','验证与处置'], ['4','人工确认']].map(([n, title]) =>
        `<button class="report-step-tab${n === '1' ? ' active' : ''}" data-step="${n}"><span>${n}</span><b>${title}</b></button>`
      ).join('')}
    </nav>

    <section class="report-step-page" data-report-step="1">
      <div class="step-page-title"><span>1</span><div><h3>报警概览</h3><p>由报警概览 Agent 锁定设备、报警、参数事实和数据缺口。</p></div></div>
      <div class="report-overview-grid">
        ${coreFacts.map(f => `<div class="overview-fact"><span>${esc(f.label)}</span><b>${esc(f.value)}</b></div>`).join('') || '<p class="empty">暂无事实数据</p>'}
      </div>
      <details class="parameter-facts" open>
        <summary>运行参数摘要（${parameterFacts.length} 项）</summary>
        <div class="parameter-fact-list">${parameterFacts.map(f => `<div>${esc(f.value)}</div>`).join('') || '<p class="hint">暂无参数事实</p>'}</div>
      </details>
      <p class="status-explain">注：本页是报告生成时的诊断快照；左侧为设备当前实时状态，两者时间可能不同。</p>
    </section>

    <section class="report-step-page" data-report-step="2" hidden>
      <div class="step-page-title"><span>2</span><div><h3>候选原因（待验证）</h3><p>由候选原因 Agent 生成，经总控 Agent 引用门禁后展示。</p></div></div>
      <div class="candidate-list">`;
  for (const h of (r.hypotheses || [])) {
    html += `<div class="hyp"><div class="hyp-head"><b>候选原因 ${h.rank}</b><span class="pri">优先级：${esc(h.priority)}</span><span class="conf ${confClass(h.confidence)}">置信度：${esc(h.confidence)}</span></div>
      <div class="hyp-text">${esc(h.hypothesis)}</div>
      <details><summary>查看证据与待补充验证项</summary>${renderEvidence(h.evidence)}</details></div>`;
  }
  html += `${(r.hypotheses || []).length ? '' : '<p class="empty">暂无有证据支持的候选原因</p>'}</div></section>

    <section class="report-step-page" data-report-step="3" hidden>
      <div class="step-page-title"><span>3</span><div><h3>验证与处置</h3><p>由验证与处置 Agent 生成，经总控 Agent 安全门禁后展示。</p></div></div>
      <div class="verification-grid">
        <div class="report-block gap-block"><h3>待补充的验证证据</h3>
          ${priorityEvidenceGaps.length
            ? `<p class="gap-intro">只需优先补充以下关键证据：</p><ul>${priorityEvidenceGaps.map(g => `<li>${esc(g)}</li>`).join('')}</ul>
              ${extraEvidenceGaps.length ? `<details class="compact-more"><summary>按需查看其余 ${extraEvidenceGaps.length} 条低优先级信息</summary><ul>${extraEvidenceGaps.map(g => `<li>${esc(g)}</li>`).join('')}</ul></details>` : ''}`
            : `<p class="gap-none">当前未发现需补充的验证证据。</p>`}
        </div>
        <div class="report-block verification-plan"><h3>验证计划</h3>
          ${priorityVerificationSteps.map(s => `<div class="step"><b>${s.step}.</b><span>${esc(s.action)}</span>` + (s.safety ? `<div class="safety">⚠️ ${esc(s.safety)}</div>` : '') + `</div>`).join('') || '<p class="hint">暂无验证步骤</p>'}
          ${extraVerificationSteps.length ? `<details class="compact-more"><summary>按需查看其余 ${extraVerificationSteps.length} 个步骤</summary>${extraVerificationSteps.map(s => `<div class="step"><b>${s.step}.</b><span>${esc(s.action)}</span>` + (s.safety ? `<div class="safety">⚠️ ${esc(s.safety)}</div>` : '') + `</div>`).join('')}</details>` : ''}
        </div>
      </div>
      <div class="report-block temporary-measures"><h3>临时处置建议</h3>
        ${(r.temporary_measures || []).slice(0, 2).map(m => `<div>• <b>${esc(m.measure)}</b>${m.note ? `<span>${esc(m.note)}</span>` : ''}</div>`).join('') || '<p class="hint">暂无临时措施</p>'}
      </div>
      ${(r.safety_warnings || []).length ? `<div class="warn-box"><b>安全要求</b><div>⚠️ ${esc((r.safety_warnings || []).slice(0, 3).join('；'))}</div></div>` : ''}
    </section>

    <section class="report-step-page" data-report-step="4" hidden>
      <div class="step-page-title"><span>4</span><div><h3>人工确认</h3><p>确认诊断内容后生成维修工单草稿，后续仍需审批、执行和验证。</p></div></div>
      <div class="report-block conclusion-block">
        <div class="conclusion-status"><span>当前状态</span><b>${esc(hc.status || '待验证')}</b></div>
        <div class="conclusion-status"><span>最终根因</span><b>${esc(hc.root_cause || '尚未确认')}</b></div>
      </div>
      <div class="confirmation-note"><b>生成工单前请确认</b><ul><li>设备和报警对象正确</li><li>候选原因和验证步骤可供现场执行</li><li>安全要求已纳入处置计划</li></ul></div>
      <div class="report-work-order-notice" id="reportWorkOrderNotice" ${currentReportWorkOrderId ? '' : 'hidden'}>
        ${currentReportWorkOrderId ? `<b>维修工单 #${currentReportWorkOrderId} 已生成</b><span>诊断阶段已完成，请前往维修工单继续处理。</span>` : ''}
      </div>
    </section>

    <div class="report-action-bar">
      <button class="btn btn-ghost" id="btnReportPrev">← 上一步</button>
      <span id="reportStepPosition">步骤 1 / 4</span>
      <button class="btn btn-primary" id="btnReportPrimary" data-can-confirm="${canConfirm}" data-work-order-id="${currentReportWorkOrderId || ''}">下一步 →</button>
      ${canConfirm ? '' : `<span class="confirm-blocked" id="reportConfirmBlocked" hidden>当前资料不足，请转人工处理</span>`}
    </div>
  </div>`;
  $('reportArea').innerHTML = html;
  document.querySelectorAll('#reportArea .report-step-tab').forEach(btn => btn.addEventListener('click', () => activateReportStep(btn.dataset.step)));
  $('btnReportPrev').addEventListener('click', () => activateReportStep(reportStep - 1));
  $('btnReportPrimary').addEventListener('click', () => {
    if (reportStep < 4) activateReportStep(reportStep + 1);
    else if (currentReportWorkOrderId) switchTab('orders');
    else confirmOrder();
  });
  if ($('btnRetryInvestigation')) $('btnRetryInvestigation').addEventListener('click', async () => {
    await switchTab('alarms');
    investigate(selectedAlarmId);
  });
  activateReportStep(1);
}
function renderEvidence(ev) {
  if (!ev) return '';
  let h = '<div class="evidence-box">';
  if ((ev.data || []).length) { h += '<div class="ev-title">📊 数据证据</div>' + ev.data.map(d => `<div class="ev-item">${esc(d.param)}：${esc(d.start_value)} → ${esc(d.end_value)} ${esc(d.unit)}（${esc(d.trend)}）</div>`).join(''); }
  if ((ev.records || []).length) { h += '<div class="ev-title">📋 记录证据</div>' + ev.records.map(r => `<div class="ev-item">[${esc(r.record_type)}] ${esc(r.date)} ${esc(r.summary)}</div>`).join(''); }
  if ((ev.knowledge || []).length) { h += '<div class="ev-title">📚 知识依据</div>' + ev.knowledge.map(k => `<div class="ev-item knowledge-source"><b>《${esc(k.doc_name)}》${k.section ? '· ' + esc(k.section) : ''}</b>${k.quote ? `<small class="ev-quote">${esc(k.quote)}</small>` : ''}</div>`).join(''); }
  if ((ev.opposing || []).length) { h += '<div class="ev-title">⚖️ 反对证据</div>' + ev.opposing.map(o => `<div class="ev-item opposing">${esc(o)}</div>`).join(''); }
  if ((ev.gaps || []).length) { h += '<div class="ev-title">❓ 待补充的验证证据</div>' + ev.gaps.map(g => `<div class="ev-item gap">${esc(g)}</div>`).join(''); }
  return h + '</div>';
}
async function confirmOrder() {
  if (!currentInvestigationId) return;
  createDraftFromInvestigation(currentInvestigationId);
}

async function createDraftFromInvestigation(investigationId) {
  if (!investigationId) { toast('请先完成 AI 调查'); return; }
  try {
    const d = await api(`/api/v1/investigations/${investigationId}/confirm`, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({ confirmed_by: currentUser?.name || '工程师' }),
    });
    setReportWorkOrder(d.work_order_id);
    toast(`✅ 工单草稿 #${d.work_order_id} 已生成`); switchTab('orders'); loadWorkOrders(); loadAlarms();
  } catch (e) { toast('生成草稿失败：' + e.message); }
}

// ---------- 工单 ----------
async function loadWorkOrders() {
  try {
    workOrdersList = await api('/api/v1/work-orders?scope=current');
    if (!workOrdersList.some(o => o.id === selectedWorkOrderId)) {
      selectedWorkOrderId = workOrdersList[0]?.id || null;
    }
    renderWorkOrderWorkspace();
  } catch (e) { $('orderList').innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
}

function workOrderNextOwner(o) {
  if (!o) return '-';
  if (o.status === '草稿' || o.status === '已退回') return '维修工程师（编辑并提交）';
  if (o.status === '待审批') return '同厂任一设备主管（审批）';
  if (o.status === '暂缓处理') return '设备主管（到期复查）';
  if (o.status === '待处理') return o.assignee || '任一维修工程师（接单）';
  if (o.status === '处理中') return o.assignee || '工单执行人';
  if (o.status === '待验证') {
    return o.processing_result === 'recovered'
      ? '同厂任一设备主管（验收）'
      : '同厂任一设备主管（审核进展）';
  }
  return o.assignee || '待分配';
}

function workOrderStatusLabel(status, processingResult = null) {
  if (status !== '待验证') return status;
  return processingResult === 'recovered' ? '待验收' : '待审核进展';
}

function processingResultLabel(result) {
  return {
    recovered: '已恢复正常', partially_recovered: '部分恢复',
    unresolved: '未恢复', transferred: '已转交',
  }[result] || result || '-';
}

function hasEngineerSelfCheck(o) {
  return Boolean(o?.final_root_cause && o?.root_cause_confirmation && o?.actual_repair_action && o?.processing_result);
}

function workOrderStatusClass(status) {
  return {
    '草稿':'draft', '已退回':'returned', '待审批':'approval', '暂缓处理':'deferred',
    '待处理':'todo', '处理中':'doing', '待验证':'verify',
  }[status] || 'default';
}

function renderOrderHistory(o) {
  let rows = [];
  try { rows = JSON.parse(o.human_edits || '[]'); } catch (e) {}
  if (!rows.length) return '<p class="hint">暂无流转记录</p>';
  return `<div class="order-history">${rows.slice().reverse().slice(0, 6).map(row => `
    <div><span>${esc(row.at || '-')}</span><b>${esc(row.action || row.type || '状态变更')}</b><em>${esc(row.user || '系统')}</em></div>`).join('')}</div>`;
}

function renderWorkOrderDetail(o) {
  if (!o) return `<div class="order-detail-empty"><b>请选择一张工单</b><span>左侧选中后将在这里显示处理详情。</span></div>`;
  return `<div class="order-detail-head">
      <div><span class="order-no">工单 #${o.id}</span><h2>${esc(o.title)}</h2></div>
      <span class="wo-status-badge ${workOrderStatusClass(o.status)}">${esc(workOrderStatusLabel(o.status, o.processing_result))}</span>
    </div>
    <div class="order-responsibility"><span>下一责任角色</span><b>${esc(workOrderNextOwner(o))}</b></div>
    <div class="order-meta-grid">
      <div><span>优先级</span><b>${esc(o.priority || '-')}</b></div>
      <div><span>关联报警</span><b>#${esc(o.alarm_id || '-')}</b></div>
      <div><span>执行人</span><b>${esc(o.assignee || '未分配')}</b></div>
      <div><span>提交人</span><b>${esc(o.submitted_by || '尚未提交')}</b></div>
      <div><span>审批人</span><b>${esc(o.approver || '尚未审批')}</b></div>
      <div><span>当前账号</span><b>${esc(currentUser?.name || '-')}｜${esc(currentUser?.role || '-')}</b></div>
    </div>
    <div class="order-summary"><b>诊断摘要</b><p>${esc(o.description || '暂无摘要')}</p></div>
    ${o.status === '待验证' && hasEngineerSelfCheck(o) ? `<div class="engineer-verification-summary"><b>${o.processing_result === 'recovered' ? '工程师完工自检结果' : '工程师处理进展'}</b><div>
      <span><small>最终根因</small><strong>${esc(o.final_root_cause || '-')}</strong></span>
      <span><small>确认方式</small><strong>${esc(o.root_cause_confirmation || '-')}</strong></span>
      <span><small>实际维修措施</small><strong>${esc(o.actual_repair_action || '-')}</strong></span>
      <span><small>处理结果</small><strong>${esc(processingResultLabel(o.processing_result))}</strong></span>
    </div></div>` : o.status === '待验证' ? '<div class="approval-note">该工单由旧流程进入待主管审核，尚未填写工程师处理结果；请由原执行工程师补填后再审核。</div>' : ''}
    <div class="order-detail-section">${renderOrderPlan(o)}</div>
    <details class="order-flow"><summary>查看工单流转记录</summary>${renderOrderHistory(o)}</details>
    <div class="order-detail-actions"><div><b>当前可执行操作</b><span>系统已按账号角色和工单状态过滤</span></div><div>${renderWoActions(o)}</div></div>`;
}

function renderWorkOrderWorkspace() {
  const box = $('orderList');
  const counts = status => workOrdersList.filter(o => !status || o.status === status).length;
  const keyword = workOrderSearch.trim().toLowerCase();
  const filtered = workOrdersList.filter(o => {
    if (workOrderStatusFilter && o.status !== workOrderStatusFilter) return false;
    const searchable = [
      `#${o.id}`, o.id, o.title, o.equipment_name, o.equipment_id,
      o.assignee, o.status, workOrderStatusLabel(o.status, o.processing_result), o.priority, o.description,
    ].filter(v => v !== null && v !== undefined).join(' ').toLowerCase();
    if (keyword && !searchable.includes(keyword)) return false;
    return true;
  });
  const totalPages = Math.max(1, Math.ceil(filtered.length / WORK_ORDER_PAGE_SIZE));
  workOrderPage = Math.min(Math.max(workOrderPage, 1), totalPages);
  const pageItems = filtered.slice((workOrderPage - 1) * WORK_ORDER_PAGE_SIZE, workOrderPage * WORK_ORDER_PAGE_SIZE);
  if (!pageItems.some(o => o.id === selectedWorkOrderId)) selectedWorkOrderId = pageItems[0]?.id || null;
  const selected = workOrdersList.find(o => o.id === selectedWorkOrderId) || null;
  const filterItems = [
    ['', '全部', workOrdersList.length], ['待审批', '待审批', counts('待审批')],
    ['待处理', '待处理', counts('待处理')], ['处理中', '处理中', counts('处理中')],
    ['待验证', '待主管审核', counts('待验证')],
  ];
  box.innerHTML = `<div class="order-dashboard">
    <div class="order-toolbar card">
      <div class="order-stat-tabs">${filterItems.map(([value, label, count]) => `<button class="order-stat${workOrderStatusFilter === value ? ' active' : ''}" data-order-filter="${value}"><span>${label}</span><b>${count}</b></button>`).join('')}</div>
      <div class="order-search"><input id="workOrderSearch" value="${esc(workOrderSearch)}" placeholder="搜索工单编号、设备、执行人"/><span>仅“已恢复正常”的工单可验收关闭并归档</span></div>
    </div>
    <div class="order-master-detail">
      <aside class="order-master card">
        <div class="order-master-head"><b>当前工单</b><span>${filtered.length} 张</span></div>
        <div class="order-compact-list">${pageItems.length ? pageItems.map(o => `<button class="order-compact-item${o.id === selectedWorkOrderId ? ' selected' : ''}" data-order-id="${o.id}">
          <div><b>#${o.id}</b><span class="wo-status-badge ${workOrderStatusClass(o.status)}">${esc(workOrderStatusLabel(o.status, o.processing_result))}</span></div>
          <strong>${esc(o.title)}</strong>
          <small>优先级：${esc(o.priority || '-')}　执行人：${esc(o.assignee || '未分配')}</small>
          <em>下一步：${esc(workOrderNextOwner(o))}</em>
        </button>`).join('') : '<p class="empty">没有符合条件的工单</p>'}</div>
        <div class="order-list-pagination"><button class="wo-page-btn" data-wo-page="${workOrderPage - 1}" ${workOrderPage <= 1 ? 'disabled' : ''}>上一页</button><span>${workOrderPage} / ${totalPages}</span><button class="wo-page-btn" data-wo-page="${workOrderPage + 1}" ${workOrderPage >= totalPages ? 'disabled' : ''}>下一页</button></div>
      </aside>
      <section class="order-detail card">${renderWorkOrderDetail(selected)}</section>
    </div>
  </div>`;
  box.querySelectorAll('[data-order-filter]').forEach(btn => btn.addEventListener('click', () => {
    workOrderStatusFilter = btn.dataset.orderFilter;
    workOrderPage = 1;
    renderWorkOrderWorkspace();
  }));
  box.querySelectorAll('[data-order-id]').forEach(btn => btn.addEventListener('click', () => {
    selectedWorkOrderId = Number(btn.dataset.orderId);
    renderWorkOrderWorkspace();
  }));
  box.querySelectorAll('[data-wo-page]').forEach(btn => btn.addEventListener('click', () => {
    if (!btn.disabled) { workOrderPage = Number(btn.dataset.woPage); renderWorkOrderWorkspace(); }
  }));
  const search = $('workOrderSearch');
  if (search) {
    let composing = false;
    let searchTimer = null;
    const applySearch = () => {
      const caret = search.selectionStart;
      workOrderSearch = search.value;
      workOrderPage = 1;
      renderWorkOrderWorkspace();
      const nextSearch = $('workOrderSearch');
      nextSearch?.focus();
      if (caret !== null) nextSearch?.setSelectionRange(caret, caret);
    };
    const scheduleSearch = () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(applySearch, 160);
    };
    search.addEventListener('compositionstart', () => { composing = true; });
    search.addEventListener('compositionend', () => { composing = false; scheduleSearch(); });
    search.addEventListener('input', () => { if (!composing) scheduleSearch(); });
  }
  box.querySelectorAll('[data-action]').forEach(btn => btn.addEventListener('click', () => {
    const wo = workOrdersList.find(x => String(x.id) === String(btn.dataset.id));
    woAction(wo, btn.dataset.action, btn);
  }));
}
function userName(userId) {
  return usersList.find(u => u.id === userId)?.name || '';
}
function renderOrderPlan(o) {
  let warnings = [];
  try { warnings = JSON.parse(o.ai_suggestion || '{}').safety_warnings || []; } catch (e) {}
  return `<details ${o.status === '待审批' ? 'open' : ''}><summary>维修计划与安全要求</summary>
    <pre style="white-space:pre-wrap">${esc(o.plan || '-')}</pre>
    ${warnings.length ? `<div class="warn-box">⚠️ ${esc(warnings.join('；'))}</div>` : ''}
  </details>`;
}
function renderWoActions(o) {
  const s = o.status;
  const role = currentUser?.role;
  if (s === '草稿' || s === '已退回') {
    if (role === '维修工程师') return `<button class="btn btn-mini" data-id="${o.id}" data-action="edit">编辑负责人</button><button class="btn btn-mini btn-primary" data-id="${o.id}" data-action="submit">提交审批</button>`;
    return '<span class="role-note">请切换到维修工程师账号编辑并提交</span>';
  }
  if (s === '待审批') {
    if (role !== '设备主管') return '<span class="role-note">已提交，等待设备主管审批</span>';
    if (o.submitted_by && o.submitted_by === currentUser?.name) return '<span class="role-note">提交人不能审批自己的工单</span>';
    return `<button class="btn btn-mini ok" data-id="${o.id}" data-action="approve:同意执行">同意执行</button><button class="btn btn-mini" data-id="${o.id}" data-action="approve:退回修改">退回修改</button><button class="btn btn-mini" data-id="${o.id}" data-action="approve:转专业人员">转交专家</button><button class="btn btn-mini" data-id="${o.id}" data-action="approve:暂不处理">暂缓处理</button>`;
  }
  if (s === '暂缓处理') {
    return role === '设备主管'
      ? `<button class="btn btn-mini btn-primary" data-id="${o.id}" data-action="advance:待审批">恢复审批</button>`
      : '<span class="role-note">主管已暂缓处理，等待复查</span>';
  }
  let html = '';
  const assignedToCurrent = !o.executor_id || o.executor_id === currentUserId;
  if (s === '待处理' && currentUser?.can_execute && assignedToCurrent) {
    html += `<button class="btn btn-mini btn-primary" data-id="${o.id}" data-action="advance:处理中">${o.approval_result === '转专业人员' ? '接单并开始处理' : '开始处理'}</button>`;
  }
  if (s === '处理中' && currentUser?.can_execute && assignedToCurrent) {
    const actionLabel = o.processing_result ? '更新处理进展' : '填写处理结果';
    html += `<button class="btn btn-mini btn-primary" data-id="${o.id}" data-action="self-verify">${actionLabel}</button>`;
  }
  if (s === '处理中' && currentUser?.role === '设备主管') {
    html += `<button class="btn btn-mini" data-id="${o.id}" data-action="reassign">重新指派工程师</button>`;
  }
  if (s === '待验证' && !hasEngineerSelfCheck(o) && currentUser?.can_execute && assignedToCurrent) {
    html += `<button class="btn btn-mini btn-primary" data-id="${o.id}" data-action="self-verify">补填处理结果</button>`;
  }
  if (s === '待验证' && currentUser?.role === '设备主管' && currentUser?.can_verify) {
    if (!hasEngineerSelfCheck(o)) {
      html += '<span class="role-note">等待原执行工程师补填完工自检</span>';
    } else if (o.processing_result === 'recovered') {
      html += `<button class="btn btn-mini ok" data-id="${o.id}" data-action="verify:approved">验收通过并关闭</button><button class="btn btn-mini" data-id="${o.id}" data-action="verify:returned">退回继续处理</button>`;
    } else {
      html += `<button class="btn btn-mini btn-primary" data-id="${o.id}" data-action="verify:returned">审核进展并继续处理</button>`;
    }
  }
  if (!html && s === '待验证' && hasEngineerSelfCheck(o) && o.executor_id === currentUserId) {
    html = `<span class="role-note">你已提交${o.processing_result === 'recovered' ? '完工自检' : '处理进展'}，等待任一设备主管${o.processing_result === 'recovered' ? '验收' : '审核'}</span>`;
  }
  if (!html && s === '待验证' && hasEngineerSelfCheck(o)) {
    html = `<span class="role-note">已由 ${esc(o.assignee || '执行人员')} 提交${o.processing_result === 'recovered' ? '完工自检' : '处理进展'}，等待任一设备主管${o.processing_result === 'recovered' ? '验收' : '审核'}</span>`;
  }
  if (!html && s === '待验证' && !hasEngineerSelfCheck(o)) {
    html = `<span class="role-note">等待原执行工程师 ${esc(o.assignee || '')} 补填处理结果</span>`;
  }
  if (!html && o.approval_result === '转专业人员' && o.executor_id && o.executor_id !== currentUserId) {
    html = `<span class="role-note">已移交给 ${esc(o.assignee || '指定专家')}，等待该专家账号接单</span>`;
  }
  if (!html && s === '处理中' && currentUser?.role === '维修工程师' && o.executor_id !== currentUserId) {
    html = `<span class="role-note">当前由 ${esc(o.assignee || '其他工程师')} 负责；如需接替，请由设备主管重新指派</span>`;
  }
  if (!html && s === '处理中' && (currentUser?.role || '').includes('专家')) {
    html = '<span class="role-note">这是普通维修工单；专家仅处理主管正式转交的专业工单</span>';
  }
  if (!html) html = `<span class="role-note">${esc(currentUser?.role || '当前账号')}在「${esc(workOrderStatusLabel(s, o.processing_result))}」阶段没有可执行操作</span>`;
  return html;
}

const APPROVAL_REASONS = {
  '同意执行': ['同意按计划执行', '安全措施已确认', '执行前再次确认停机窗口'],
  '退回修改': ['补充安全措施', '负责人或计划时间不完整', '验证步骤不充分', '风险评估不足', '其他'],
  '转专业人员': ['需要电气专业诊断', '需要机械专业诊断', '需要仪表/自动化支持', '需要厂家技术支持', '其他'],
  '暂不处理': ['等待停机窗口', '等待备件到货', '等待生产计划协调', '等待外部专家', '其他'],
};

function openApprovalModal(wo, decision) {
  pendingApproval = { wo, decision };
  const titles = { '同意执行':'同意执行', '退回修改':'退回修改', '转专业人员':'转交专家', '暂不处理':'暂缓处理' };
  $('approvalTitle').textContent = `${titles[decision]}｜工单 #${wo.id}`;
  $('approvalIntro').textContent = decision === '同意执行'
    ? '请确认已查看维修计划和安全要求，提交后工单进入执行阶段。'
    : '本次决定将记录审批账号、原因和时间。';
  $('approvalReason').innerHTML = (APPROVAL_REASONS[decision] || []).map(v => `<option value="${v}">${v}</option>`).join('');
  $('approvalExtra').value = '';
  $('approvalTransferField').hidden = decision !== '转专业人员';
  if (decision === '转专业人员') {
    const experts = usersList.filter(u => (u.role || '').includes('专家') && u.can_execute);
    $('approvalTransferTo').innerHTML = experts.length
      ? experts.map(u => `<option value="${u.id}">${esc(u.name)}｜${esc(u.role)}</option>`).join('')
      : '<option value="">暂无可用专家账号</option>';
  }
  $('approvalDeferField').hidden = decision !== '暂不处理';
  $('approvalDeferPreset').value = '4h';
  $('approvalCustomTimeWrap').hidden = true;
  $('approvalCustomTime').value = '';
  $('approvalError').textContent = '';
  $('approvalConfirm').disabled = false;
  $('approvalConfirm').textContent = '确认提交';
  $('approvalModal').hidden = false;
}

function formatLocalDateTime(date) {
  const pad = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function selectedReviewTime() {
  const preset = $('approvalDeferPreset').value;
  if (preset === 'custom') return $('approvalCustomTime').value.replace('T', ' ');
  const d = new Date();
  if (preset === '4h') d.setHours(d.getHours() + 4);
  if (preset === 'tomorrow9') { d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); }
  if (preset === 'nextworkday9') {
    do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0 || d.getDay() === 6);
    d.setHours(9, 0, 0, 0);
  }
  return formatLocalDateTime(d);
}

$('approvalDeferPreset').addEventListener('change', () => {
  $('approvalCustomTimeWrap').hidden = $('approvalDeferPreset').value !== 'custom';
});
$('approvalCancel').addEventListener('click', () => { $('approvalModal').hidden = true; pendingApproval = null; });
$('approvalConfirm').addEventListener('click', async () => {
  if (!pendingApproval) return;
  const { wo, decision } = pendingApproval;
  const reason = $('approvalReason').value;
  const extra = $('approvalExtra').value.trim();
  if (reason === '其他' && !extra) { $('approvalError').textContent = '选择“其他”时必须填写补充说明。'; return; }
  const payload = { approval_result: decision, comment: reason === '其他' ? extra : reason + (extra ? `；${extra}` : '') };
  if (decision === '转专业人员') {
    payload.transfer_user_id = Number($('approvalTransferTo').value);
    if (!payload.transfer_user_id) { $('approvalError').textContent = '当前没有可用的专家账号。'; return; }
  }
  if (decision === '暂不处理') {
    payload.defer_until = selectedReviewTime();
    if (!payload.defer_until) { $('approvalError').textContent = '请选择有效的复查时间。'; return; }
  }
  $('approvalConfirm').disabled = true;
  $('approvalConfirm').textContent = '正在提交…';
  try {
    await api(`/api/v1/work-orders/${wo.id}/approve`, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload),
    });
    $('approvalModal').hidden = true;
    pendingApproval = null;
    toast(`✅ 已完成审批：${decision === '转专业人员' ? '转交专家' : decision === '暂不处理' ? '暂缓处理' : decision}`);
    loadWorkOrders(); loadAlarms();
  } catch (e) {
    $('approvalConfirm').disabled = false;
    $('approvalConfirm').textContent = '确认提交';
    $('approvalError').textContent = e.message;
  }
});

async function woAction(wo, action, btn) {
  if (!wo) { toast('工单信息异常，请刷新页面后重试。'); return; }
  const id = Number(wo.id);
  if (!Number.isInteger(id) || id <= 0) {
    toast('当前工单编号异常，无法提交完成，请刷新页面后重试。');
    return;
  }
  try {
    if (action === 'edit' || action === 'reassign') { await openAssigneeModal(wo); return; }
    else if (action === 'submit') await api(`/api/v1/work-orders/${id}/submit`, { method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}' });
    else if (action.startsWith('approve:')) {
      openApprovalModal(wo, action.split(':')[1]);
      return;
    }
    else if (action.startsWith('advance:')) await api(`/api/v1/work-orders/${id}/status`, { method: 'PATCH', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ status: action.split(':')[1] }) });
    else if (action === 'self-verify') { selectedWorkOrder = wo; openCompleteModal(wo); return; }
    else if (action.startsWith('verify:')) { openVerificationModal(wo, action.split(':')[1]); return; }
    loadWorkOrders(); loadAlarms();
  } catch (e) { toast('操作失败：' + e.message); }
}

// ---------- 选择工单负责人 ----------
async function openAssigneeModal(wo) {
  pendingAssigneeWorkOrder = wo;
  const reassigning = !['草稿', '已退回'].includes(wo.status);
  $('assigneeTitle').textContent = reassigning ? '重新指派执行工程师' : '选择工单负责人';
  $('assigneeIntro').textContent = reassigning
    ? `当前执行人：${wo.assignee || '未分配'}。重新指派后将记录主管账号、时间和新执行人。`
    : '只能选择同厂、具备维修执行权限的工程师账号。';
  $('assigneeError').textContent = '';
  $('assigneeSelect').innerHTML = '<option value="">正在加载工程师账号…</option>';
  $('assigneeConfirm').disabled = true;
  $('assigneeModal').hidden = false;
  try {
    if (!usersList.length) usersList = await api('/api/v1/users');
    const engineers = usersList.filter(user => user.role === '维修工程师' && user.can_execute
      && (!currentUser?.site || !user.site || user.site === currentUser.site));
    $('assigneeSelect').innerHTML = engineers.length
      ? engineers.map(user => `<option value="${user.id}">${esc(user.name)}｜${esc(user.site || '未配置工厂')}</option>`).join('')
      : '<option value="">当前工厂暂无可选维修工程师</option>';
    const selected = engineers.find(user => user.id === wo.executor_id || user.name === wo.assignee);
    if (selected) $('assigneeSelect').value = String(selected.id);
    $('assigneeConfirm').disabled = engineers.length === 0;
  } catch (e) {
    $('assigneeSelect').innerHTML = '<option value="">工程师账号加载失败</option>';
    $('assigneeError').textContent = e.message;
  }
}

$('assigneeCancel').addEventListener('click', () => {
  $('assigneeModal').hidden = true;
  pendingAssigneeWorkOrder = null;
});
$('assigneeConfirm').addEventListener('click', async () => {
  if (!pendingAssigneeWorkOrder || !$('assigneeSelect').value) return;
  const btn = $('assigneeConfirm');
  btn.disabled = true;
  btn.textContent = '正在保存…';
  try {
    const reassigning = !['草稿', '已退回'].includes(pendingAssigneeWorkOrder.status);
    await api(`/api/v1/work-orders/${pendingAssigneeWorkOrder.id}`, {
      method: 'PATCH', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ assignee_id: Number($('assigneeSelect').value) }),
    });
    $('assigneeModal').hidden = true;
    pendingAssigneeWorkOrder = null;
    toast(reassigning ? '✅ 执行工程师已重新指派' : '✅ 工单负责人已更新');
    await loadWorkOrders();
  } catch (e) {
    $('assigneeError').textContent = e.message;
  } finally {
    btn.disabled = false;
    btn.textContent = '确认负责人';
  }
});

// ---------- 工单完成弹窗 ----------
async function loadUsers() {
  const ex = $('cExecutor');
  const reloadBtn = $('userReloadBtn');
  ex.innerHTML = '<option value="">正在加载人员…</option>';
  ex.disabled = true;
  if (reloadBtn) reloadBtn.hidden = true;
  try {
    usersList = await api('/api/v1/users');
    const execs = usersList.filter(u => u.can_execute && u.role !== '系统管理员');
    ex.innerHTML = execs.length ? execs.map(u =>
      `<option value="${u.id}">${esc(u.name)}｜${esc(u.role || '')}</option>`).join('')
      : '<option value="">当前工厂暂无可用执行人员，请联系管理员配置。</option>';
    ex.disabled = execs.length === 0;
  } catch (e) {
    ex.innerHTML = '<option value="">人员列表加载失败，请重试。</option>';
    ex.disabled = true;
    if (reloadBtn) reloadBtn.hidden = false;
  }
  validateCompleteForm();
}
$('userReloadBtn').addEventListener('click', loadUsers);

function validateCompleteForm() {
  const config = COMPLETE_RESULT_CONFIG[$('cResult').value] || COMPLETE_RESULT_CONFIG.recovered;
  const workOrderId = Number(selectedWorkOrder && selectedWorkOrder.id);
  const ok = Number.isInteger(workOrderId) && workOrderId > 0
    && $('cRootCause').value.trim() !== ''
    && $('cConfirmation').value.trim() !== ''
    && $('cAction').value.trim() !== ''
    && $('cResult').value !== ''
    && $('cRecovered').value !== ''
    && $('cExecutor').value !== ''
    && (!config.notesRequired || $('cRemark').value.trim() !== '');
  let obsOk = true;
  const observation = $('cObservation').value.trim();
  if (config.observationRequired) {
    const v = Number(observation);
    obsOk = Number.isInteger(v) && v > 0;
  } else if (config.observationVisible && observation !== '') {
    const v = Number(observation);
    obsOk = Number.isInteger(v) && v > 0;
  }
  const safetyBoxes = [...document.querySelectorAll('#cSafety [data-safety]')];
  const safetyOk = selectedWorkOrder?.priority !== '紧急' || (safetyBoxes.length > 0 && safetyBoxes.every(cb => cb.checked));
  $('cSubmit').disabled = !(ok && obsOk && safetyOk);
  return ok && obsOk && safetyOk;
}
['cRootCause', 'cConfirmation', 'cAction', 'cResult', 'cObservation', 'cExecutor', 'cRemark'].forEach(id => {
  $(id).addEventListener('input', validateCompleteForm);
  $(id).addEventListener('change', validateCompleteForm);
});

const COMPLETE_RESULT_CONFIG = {
  recovered: {
    recovered: true,
    guide: '设备及报警均已恢复。请记录最终根因、确认依据、实际维修措施和稳定观察时间。',
    rootLabel: '最终根因 *', rootPlaceholder: '请输入现场确认的最终根因',
    confirmationLabel: '根因确认依据 *', confirmationPlaceholder: '填写检测数据、复测结果或现场现象',
    actionLabel: '实际维修措施 *', actionPlaceholder: '记录实际执行的维修措施',
    notesLabel: '备注', notesPlaceholder: '可补充复测结果或后续建议', notesRequired: false,
    observationVisible: true, observationRequired: true, observationLabel: '稳定观察时间（分钟）*',
  },
  partially_recovered: {
    recovered: false,
    guide: '设备仅部分恢复，报警暂不视为闭环。必须说明剩余异常、临时控制措施和后续计划。',
    rootLabel: '已确认原因或剩余疑点 *', rootPlaceholder: '填写已确认原因，以及仍待确认的疑点',
    confirmationLabel: '已完成验证与剩余异常 *', confirmationPlaceholder: '说明已经完成的检测及仍存在的异常',
    actionLabel: '已采取措施与临时控制 *', actionPlaceholder: '填写已执行维修及当前临时控制措施',
    notesLabel: '剩余风险与后续计划 *', notesPlaceholder: '填写剩余风险、下一步措施和计划时间', notesRequired: true,
    observationVisible: true, observationRequired: false, observationLabel: '已观察时间（分钟，选填）',
  },
  unresolved: {
    recovered: false,
    guide: '报警仍未恢复。请记录已完成排查、未解决原因、当前风险控制和下一步方案。',
    rootLabel: '当前判断原因 *', rootPlaceholder: '填写当前最可能原因；未知时说明待确认方向',
    confirmationLabel: '已完成排查与未解决原因 *', confirmationPlaceholder: '列明已检查项目、结果及仍无法确认的原因',
    actionLabel: '已尝试措施与风险控制 *', actionPlaceholder: '记录尝试过的措施及当前安全控制',
    notesLabel: '下一步处理方案 *', notesPlaceholder: '填写下一步排查、备件、停机或升级计划', notesRequired: true,
    observationVisible: false, observationRequired: false, observationLabel: '观察时间（分钟）',
  },
  transferred: {
    recovered: false,
    guide: '当前工单转交后续人员处理，报警不自动恢复。必须留下完整、可接续的交接信息。',
    rootLabel: '初步判断原因 *', rootPlaceholder: '填写当前初步判断；尚不确定时说明判断范围',
    confirmationLabel: '已完成排查与交接依据 *', confirmationPlaceholder: '填写已完成检查、关键数据和转交依据',
    actionLabel: '已采取的临时措施 *', actionPlaceholder: '记录转交前已执行的措施和现场安全状态',
    notesLabel: '转交原因、接收人员与交接内容 *', notesPlaceholder: '填写转交原因、接收人/专业、待办事项和风险', notesRequired: true,
    observationVisible: false, observationRequired: false, observationLabel: '观察时间（分钟）',
  },
};

function updateCompleteFormForResult() {
  const config = COMPLETE_RESULT_CONFIG[$('cResult').value] || COMPLETE_RESULT_CONFIG.recovered;
  const recovered = config.recovered;
  $('completeModalTitle').textContent = recovered ? '工程师完工自检' : '工程师处理进展';
  $('completeModalIntro').textContent = recovered
    ? '设备已恢复时填写现场自检结果，提交后由设备主管验收。'
    : '设备尚未完全恢复时记录真实进展，提交后由设备主管审核，不会关闭工单。';
  $('cNextStep').textContent = recovered
    ? '同厂任一设备主管验收'
    : '同厂任一设备主管审核处理进展';
  $('cSubmit').textContent = recovered ? '提交主管验收' : '提交主管审核进展';
  $('cResultGuide').textContent = config.guide;
  $('cRootCauseLabel').textContent = config.rootLabel;
  $('cRootCause').placeholder = config.rootPlaceholder;
  $('cConfirmationLabel').textContent = config.confirmationLabel;
  $('cConfirmation').placeholder = config.confirmationPlaceholder;
  $('cActionLabel').textContent = config.actionLabel;
  $('cAction').placeholder = config.actionPlaceholder;
  $('cRemarkLabel').textContent = config.notesLabel;
  $('cRemark').placeholder = config.notesPlaceholder;
  $('cRecovered').value = config.recovered ? 'true' : 'false';
  $('cRecoveredDisplay').textContent = config.recovered
    ? '已恢复（由处理结果自动确定）'
    : '未恢复（由处理结果自动确定）';
  $('cRecoveredDisplay').className = `complete-derived-status ${config.recovered ? 'is-recovered' : 'is-unresolved'}`;
  $('cObservationField').hidden = !config.observationVisible;
  $('cObservationLabel').textContent = config.observationLabel;
  $('cObservation').placeholder = config.observationRequired ? '请输入大于 0 的分钟数' : '可填写已观察时间';
  if (!config.observationVisible) $('cObservation').value = '';
  validateCompleteForm();
}
$('cResult').addEventListener('change', updateCompleteFormForResult);

async function openCompleteModal(wo) {
  const workOrderId = Number(wo && wo.id);
  if (!Number.isInteger(workOrderId) || workOrderId <= 0) {
    toast('当前工单编号异常，无法提交完成，请刷新页面后重试。');
    return;
  }
  selectedWorkOrder = wo;
  completingWoId = workOrderId;
  const hasSavedResult = Boolean(wo.processing_result);
  $('cRootCause').value = hasSavedResult ? (wo.final_root_cause || '') : '';
  $('cConfirmation').value = hasSavedResult ? (wo.root_cause_confirmation || '') : '';
  $('cAction').value = hasSavedResult ? (wo.actual_repair_action || '') : '';
  $('cObservation').value = hasSavedResult && wo.observation_duration_minutes != null
    ? String(wo.observation_duration_minutes) : '';
  $('cRemark').value = hasSavedResult ? (wo.notes || '') : '';
  $('cResult').value = hasSavedResult ? wo.processing_result : 'recovered';
  $('cRecovered').value = $('cResult').value === 'recovered' ? 'true' : 'false';
  updateCompleteFormForResult();
  $('cSafety').innerHTML = ['停机', '断电', '泄压', '挂牌上锁'].map(k =>
    `<label class="check"><input type="checkbox" data-safety="${k}" /> ${k}</label>`).join('');
  $('cError').textContent = '';
  $('completeModal').hidden = false;
  if ($('cExecutor').value === '') await loadUsers();
  $('cExecutor').value = String(wo.executor_id || currentUserId || '');
  $('cExecutor').disabled = true;
  validateCompleteForm();
}
$('cCancel').addEventListener('click', () => $('completeModal').hidden = true);
$('cSafety').addEventListener('change', validateCompleteForm);
$('cSubmit').addEventListener('click', async () => {
  const workOrderId = Number(selectedWorkOrder && selectedWorkOrder.id);
  if (!Number.isInteger(workOrderId) || workOrderId <= 0) {
    $('cError').textContent = '工单信息异常，无法提交完成。请关闭弹窗并刷新页面后重试。';
    return;
  }
  if (!validateCompleteForm()) { $('cError').textContent = '请填写当前处理结果要求的全部必填项；需要观察时间时须填写正整数分钟。'; return; }
  const safety = {};
  document.querySelectorAll('[data-safety]').forEach(cb => safety[cb.dataset.safety] = cb.checked);
  const obsVal = $('cObservation').value.trim();
  const payload = {
    final_root_cause: $('cRootCause').value.trim(),
    root_cause_confirmation: $('cConfirmation').value.trim(),
    actual_repair_action: $('cAction').value.trim(),
    processing_result: $('cResult').value,
    alarm_recovered: $('cRecovered').value === 'true',
    observation_duration_minutes: obsVal === '' ? null : Number(obsVal),
    executor_id: Number($('cExecutor').value),
    notes: $('cRemark').value.trim(),
    post_repair_parameters: [],
    safety_checklist: safety,
  };
  $('cSubmit').disabled = true;
  $('cSubmit').textContent = '正在提交…';
  try {
    await api(`/api/v1/work-orders/${workOrderId}/submit-verification`, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload),
    });
    $('completeModal').hidden = true;
    toast(payload.processing_result === 'recovered'
      ? '✅ 完工自检已提交，等待设备主管验收'
      : '✅ 处理进展已提交，等待设备主管审核');
    selectedWorkOrder = null;
    loadWorkOrders(); loadAlarms();
  } catch (e) {
    $('cSubmit').disabled = false;
    $('cSubmit').textContent = payload.processing_result === 'recovered' ? '提交主管验收' : '提交主管审核进展';
    if (e.fields && e.fields.length) {
      $('cError').innerHTML = e.fields.map(f => `• ${esc(f.message)}`).join('<br/>');
    } else {
      $('cError').textContent = e.message;
    }
  }
});

// ---------- 主管验收 ----------
const VERIFICATION_REASONS = {
  approved: ['现场复测通过，设备运行正常', '维修结果与记录一致', '安全措施和观察结果符合要求', '其他'],
  returned: ['维修结果与现场情况不一致', '需补充验证数据或观察时间', '安全检查记录不完整', '其他'],
  progress: {
    partially_recovered: ['确认部分恢复情况，继续完成剩余维修', '需补充剩余风险与后续计划', '当前临时控制措施需要调整', '其他'],
    unresolved: ['确认未恢复情况，按下一步方案继续处理', '下一步处理方案需要调整', '需要升级技术支持或补充资源', '其他'],
    transferred: ['交接信息不完整，退回补充', '请按正式转派流程确认接收人员', '接收人员或责任边界尚未确认', '其他'],
  },
};

function openVerificationModal(wo, decision) {
  pendingVerification = wo;
  verificationDecision = decision;
  const approved = decision === 'approved';
  const progressReview = !approved && wo.processing_result !== 'recovered';
  $('verificationTitle').textContent = approved ? '主管验收通过' : (progressReview ? '主管审核处理进展' : '退回工程师继续处理');
  $('verificationReasonLabel').textContent = progressReview ? '审核意见 *' : '验收意见 *';
  const resultConfig = COMPLETE_RESULT_CONFIG[wo.processing_result] || COMPLETE_RESULT_CONFIG.recovered;
  $('verificationSummary').innerHTML = `<div><span>执行工程师</span><b>${esc(wo.assignee || '-')}</b></div>
    <div><span>${esc(resultConfig.rootLabel.replace(' *', ''))}</span><b>${esc(wo.final_root_cause || '-')}</b></div>
    <div><span>${esc(resultConfig.confirmationLabel.replace(' *', ''))}</span><b>${esc(wo.root_cause_confirmation || '-')}</b></div>
    <div><span>${esc(resultConfig.actionLabel.replace(' *', ''))}</span><b>${esc(wo.actual_repair_action || '-')}</b></div>
    <div><span>处理结果</span><b>${esc(processingResultLabel(wo.processing_result))}</b></div>
    ${wo.notes ? `<div><span>${esc(resultConfig.notesLabel.replace(' *', ''))}</span><b>${esc(wo.notes)}</b></div>` : ''}`;
  const reasons = progressReview
    ? (VERIFICATION_REASONS.progress[wo.processing_result] || VERIFICATION_REASONS.returned)
    : VERIFICATION_REASONS[decision];
  $('verificationReason').innerHTML = reasons.map(reason => `<option value="${esc(reason)}">${esc(reason)}</option>`).join('');
  $('verificationExtra').value = '';
  $('verificationExtraWrap').hidden = true;
  $('verificationError').textContent = '';
  $('verificationConfirm').textContent = approved ? '验收通过并关闭' : (progressReview ? '确认并继续处理' : '确认退回');
  $('verificationModal').hidden = false;
}

$('verificationReason').addEventListener('change', () => {
  $('verificationExtraWrap').hidden = $('verificationReason').value !== '其他';
});
$('verificationCancel').addEventListener('click', () => {
  $('verificationModal').hidden = true;
  pendingVerification = null;
});
$('verificationConfirm').addEventListener('click', async () => {
  if (!pendingVerification || !verificationDecision) return;
  const extraRequired = $('verificationReason').value === '其他';
  const extra = $('verificationExtra').value.trim();
  if (extraRequired && !extra) {
    $('verificationError').textContent = '选择“其他”时必须填写补充说明。';
    return;
  }
  const comment = extraRequired ? extra : $('verificationReason').value;
  const btn = $('verificationConfirm');
  btn.disabled = true;
  btn.textContent = '正在提交…';
  try {
    const wo = pendingVerification;
    const decision = verificationDecision;
    const r = await api(`/api/v1/work-orders/${wo.id}/verify`, {
      method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({
        decision, comment,
        idempotency_key: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${wo.id}`,
      }),
    });
    $('verificationModal').hidden = true;
    pendingVerification = null;
    verificationDecision = null;
    if (decision === 'approved') {
      toast('✅ 主管验收通过，工单已关闭并归档');
      selectedWorkOrderId = null;
      await loadWorkOrders();
      await loadAlarms();
      // 用验收后的真实接口状态重绘当前设备，清除已归档报警的残留卡片。
      if (wo.equipment_id) await showDeviceStatus(wo.equipment_id);
      if (r.alarm_id) { await switchTab('archives'); await showArchiveDetail(r.alarm_id); }
    } else {
      toast(wo.processing_result === 'recovered' ? '↩️ 已退回工程师继续处理' : '✅ 处理进展已审核，工单继续处理');
      await loadWorkOrders();
      await loadAlarms();
    }
  } catch (e) {
    $('verificationError').textContent = e.message;
  } finally {
    btn.disabled = false;
    if (!$('verificationModal').hidden) {
      const progressReview = verificationDecision !== 'approved' && pendingVerification?.processing_result !== 'recovered';
      btn.textContent = verificationDecision === 'approved' ? '验收通过并关闭' : (progressReview ? '确认并继续处理' : '确认退回');
    }
  }
});

// ---------- 历史存档 ----------
function archivePageItems(current, total) {
  if (total <= 7) return Array.from({length: total}, (_, i) => i + 1);
  const pages = new Set([1, total, current - 1, current, current + 1]);
  const ordered = [...pages].filter(p => p >= 1 && p <= total).sort((a, b) => a - b);
  const out = [];
  ordered.forEach((p, i) => {
    if (i && p - ordered[i - 1] > 1) out.push('...');
    out.push(p);
  });
  return out;
}

function renderArchivePagination(data) {
  const total = data.total || 0;
  const page = data.page || 1;
  const totalPages = data.total_pages || 1;
  const from = total ? (page - 1) * ARCHIVE_PAGE_SIZE + 1 : 0;
  const to = Math.min(page * ARCHIVE_PAGE_SIZE, total);
  const pageButtons = archivePageItems(page, totalPages).map(p => p === '...'
    ? `<span class="page-ellipsis">…</span>`
    : `<button class="page-btn${p === page ? ' active' : ''}" data-page="${p}" ${p === page ? 'aria-current="page"' : ''}>${p}</button>`
  ).join('');
  return `<div class="archive-pagination">
    <span class="page-summary">第 ${from}–${to} 条，共 ${total} 条</span>
    <div class="page-controls">
      <button class="page-btn page-nav" data-page="1" ${page <= 1 ? 'disabled' : ''}>首页</button>
      <button class="page-btn page-nav" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>上一页</button>
      ${pageButtons}
      <button class="page-btn page-nav" data-page="${page + 1}" ${page >= totalPages ? 'disabled' : ''}>下一页</button>
      <button class="page-btn page-nav" data-page="${totalPages}" ${page >= totalPages ? 'disabled' : ''}>末页</button>
    </div>
  </div>`;
}

async function loadArchives(page = archivePage) {
  try {
    archiveView = 'list';
    $('panel-archives').classList.remove('archive-detail-mode');
    const q = new URLSearchParams();
    const s = $('archSearch').value.trim(); if (s) q.set('search', s);
    if ($('archDeviceType').value) q.set('device_type', $('archDeviceType').value);
    if ($('archSeverity').value) q.set('severity', $('archSeverity').value);
    if ($('archResult').value) q.set('result', $('archResult').value);
    q.set('page', String(Math.max(1, Number(page) || 1)));
    q.set('page_size', String(ARCHIVE_PAGE_SIZE));
    const data = await api('/api/v1/archives?' + q.toString());
    archivePage = data.page || 1;
    const box = $('archiveList');
    if (!data.items.length) { box.innerHTML = `<p class="empty">暂无历史存档</p><p class="hint">完成报警调查、维修处理和结果验证后，相关记录会自动显示在这里。</p>`; return; }
    box.innerHTML = `<div class="archive-table">
      <div class="arow ahead"><span>设备</span><span>报警</span><span>严重度</span><span>最终根因</span><span>处理结果</span><span>完成时间</span><span>执行人</span></div>
      ${data.items.map(a => `<div class="arow" data-id="${a.alarm_id}">
        <span data-label="设备">${esc(a.equipment_name)}<br/><small>${esc(a.equipment_model || '')}</small></span>
        <span data-label="报警">${esc(a.alarm_code)}<br/><small>${esc(a.alarm_name)}</small></span>
        <span data-label="严重度" class="sev sev-${esc(a.severity)}">${esc(a.severity)}</span>
        <span data-label="最终根因">${esc(a.final_root_cause || '-')}</span>
        <span data-label="处理结果">${esc(a.result || '-')}</span>
        <span data-label="完成时间">${esc(a.completed_at || '-')}</span>
        <span data-label="执行人">${esc(a.executor || '-')}</span>
      </div>`).join('')}</div>${renderArchivePagination(data)}`;
    box.querySelectorAll('.arow[data-id]').forEach(el => el.addEventListener('click', () => showArchiveDetail(Number(el.dataset.id))));
    box.querySelectorAll('.page-btn[data-page]').forEach(el => el.addEventListener('click', () => {
      if (!el.disabled) loadArchives(Number(el.dataset.page));
    }));
  } catch (e) { $('archiveList').innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
}
['archSearch', 'archDeviceType', 'archSeverity', 'archResult'].forEach(id => {
  const el = $(id);
  if (el) el.addEventListener('change', () => { archivePage = 1; loadArchives(1); });
});
const archSearchEl = $('archSearch');
if (archSearchEl) archSearchEl.addEventListener('input', () => { archivePage = 1; loadArchives(1); });

async function showArchiveDetail(alarmId) {
  try {
    archiveView = 'detail';
    $('panel-archives').classList.add('archive-detail-mode');
    const d = await api(`/api/v1/archives/${alarmId}`);
    const eq = d.equipment, al = d.alarm, wo = d.work_order, inv = d.investigation, disp = d.disposal;
    const rpt = inv.report || {};
    let html = `<div class="archive-detail-workspace">
      <div class="archive-detail-nav"><button class="btn btn-mini" onclick="loadArchives()">← 返回存档列表</button></div>
      <section class="archive-detail-hero">
        <div class="archive-detail-title"><div><span>历史处置存档</span><h2>📦 ${esc(d.archive_no)}</h2></div><span class="archive-version">V${disp.archive_version}</span></div>
        <div class="archive-hero-grid">
          <div><span>设备</span><b>${esc(eq.name)}</b><small>${esc(eq.code)} · ${esc(eq.model)} · ${DEVICE_TYPE_CN[eq.device_type] || eq.device_type}</small></div>
          <div><span>报警</span><b>${esc(al.alarm_code)} ${esc(al.alarm_name)}</b><small>严重程度：${esc(al.severity)}</small></div>
          <div><span>发生 / 恢复</span><b>${esc(al.started_at)}</b><small>${esc(al.recovered_at || '尚未恢复')}</small></div>
          <div><span>存档状态</span><b>${esc(al.status)}</b><small>记录只读，可申请更正</small></div>
        </div>
      </section>
      <div class="archive-detail-columns">
        <div class="archive-detail-column">
          <section class="archive-detail-card">
            <h3>🔍 最终根因与处置</h3>
            <dl class="archive-fact-grid">
              <div class="archive-fact-full"><dt>最终根因</dt><dd>${esc(disp.final_root_cause || '-')}</dd></div>
              <div><dt>根因确认方式</dt><dd>${esc(disp.root_cause_confirmation || '-')}</dd></div>
              <div><dt>实际维修措施</dt><dd>${esc(disp.actual_repair_action || '-')}</dd></div>
              <div><dt>处理结果</dt><dd>${esc(disp.processing_result || '-')}</dd></div>
              <div><dt>执行 / 验证 / 审批</dt><dd>${esc(wo.assignee || '-')} / ${esc(wo.verifier || '-')} / ${esc(wo.approver || '-')}</dd></div>
            </dl>
          </section>
          <section class="archive-detail-card">
            <h3>🧠 AI 诊断摘要</h3><p class="archive-summary">${esc(rpt.summary || '-')}</p>
            <details><summary>候选原因与证据</summary><div class="archive-fold-content">` +
              (rpt.hypotheses || []).map(h => `<div class="hyp"><b>候选原因 ${h.rank}</b> ${esc(h.hypothesis)}</div>`).join('') +
            `</div></details>
          </section>
          <section class="archive-detail-card">
            <h3>📜 操作与审批日志</h3>
            <div class="archive-scroll-box archive-log-list">` +
              ((d.logs || []).map(l => `<div class="ev-item"><span>${esc(l.at)}</span><b>${esc(l.action)}</b><em>${esc(l.user || '-')}</em></div>`).join('') || '<p class="hint">暂无日志</p>') +
            `</div>
          </section>
        </div>
        <div class="archive-detail-column">
          <section class="archive-detail-card">
            <h3>🛠️ 维修工单</h3>
            <dl class="archive-fact-grid">
              <div class="archive-fact-full"><dt>标题</dt><dd>${esc(wo.title || '-')}</dd></div>
              <div><dt>状态</dt><dd>${esc(wo.status || '-')}</dd></div>
              <div><dt>审批结果</dt><dd>${esc(wo.approval_result || '-')}</dd></div>
            </dl>
            <details><summary>人工修改记录</summary><pre class="archive-json">${esc(JSON.stringify(wo.human_edits || [], null, 2))}</pre></details>
          </section>
          <section class="archive-detail-card">
            <h3>📈 报警前后参数（最近）</h3><pre class="archive-scroll-box archive-params">` +
              ((d.params || []).slice(0, 20).map(p => `${p.ts} ${p.name}=${p.value}${p.unit}`).join('\n') || '暂无参数记录') +
            `</pre>
          </section>
          <section class="archive-detail-card archive-correction">
            <h3>✏️ 申请更正</h3>
            <p class="hint">历史记录只读；提交更正后生成新版本，并完整保留原始记录。</p>
            <div class="archive-correction-form"><input id="corrCause" placeholder="更正后最终根因（留空不改）" /><input id="corrUser" placeholder="申请人" /><button class="btn btn-mini btn-primary" id="btnCorrect">提交更正申请</button></div>
          </section>
        </div>
      </div>
    </div>`;

    $('archiveList').innerHTML = html;
    $('btnCorrect').addEventListener('click', async () => {
      try {
        const body = { final_root_cause: $('corrCause').value.trim(), user: $('corrUser').value.trim() || '工程师' };
        await api(`/api/v1/archives/${alarmId}/correct`, { method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body) });
        toast('✅ 更正申请已提交，生成新版本'); showArchiveDetail(alarmId);
      } catch (e) { toast('更正失败：' + e.message); }
    });
  } catch (e) { $('archiveList').innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
}
window.loadArchives = loadArchives;

// ---------- Agent 配置（展示并编辑后端实际生效配置） ----------
async function loadAgentConfig() {
  const panel = $('agentConfigPanel');
  if (!panel) return;
  try {
    const config = await api('/api/v1/agents/config');
    agentConfigCache = config;
    const runtime = config.effective_runtime || {};
    const orchestrator = config.orchestrator || {};
    const gates = orchestrator.gates || {};
    const agents = config.agents || [];
    const canEdit = canEditAgentConfig();
    panel.innerHTML = `<div class="agent-config-page">
      <section class="card agent-config-head">
        <div><span class="config-eyebrow">当前生效配置</span><h2>${esc(config.description || 'Agent 编排配置')}</h2><p>版本 ${esc(config.version || '-')}｜配置文件：${esc(runtime.config_path || config.config_visibility?.config_file || '-')}</p>${runtime.models_are_distinct ? '<span class="model-diversity-ok">✓ 三个业务 Agent 当前使用不同模型</span>' : '<span class="model-diversity-warn">ℹ 三个业务 Agent 当前共用模型</span>'}</div>
        <div class="runtime-badges"><span>${esc(runtime.agent_mode || '-')} 模式</span><span>${esc(runtime.llm_mode || '-')} LLM</span><span>${esc(runtime.llm_model || '-')}</span><span>单 Agent 超时 ${esc(runtime.llm_timeout_seconds || '-')} 秒</span><span>调查上限 ${esc(runtime.investigation_timeout_seconds || '-')} 秒</span><span>检索 ${esc(runtime.knowledge_top_k || '-')} 块</span></div>
      </section>
      <section class="card orchestrator-card">
        <div class="agent-card-title"><span class="agent-order master">总</span><div><h3>${esc(orchestrator.name || '总控 Agent')}</h3><p>${esc(orchestrator.responsibility || '')}</p></div><button class="btn btn-mini agent-edit-btn" data-edit-agent="orchestrator">${canEdit ? '编辑模型与 Prompt' : '查看模型与 Prompt'}</button><b class="agent-enabled">${orchestrator.enabled ? '已启用' : '未启用'}</b></div>
        <dl class="orchestrator-runtime"><div><dt>配置模型</dt><dd>${esc(orchestrator.model || '-')}</dd></div><div><dt>实际模型</dt><dd>${esc(orchestrator.effective_model || '-')}</dd></div><div><dt>Temperature</dt><dd>${esc(orchestrator.temperature ?? '-')}</dd></div><div><dt>API Key</dt><dd>${orchestrator.api_key_configured ? '环境变量已配置' : '环境变量未配置'}</dd></div></dl>
        <div class="orchestration-flow">${(orchestrator.execution_order || []).map((id, index) => {
          const worker = agents.find(agent => agent.id === id) || {};
          return `${index ? '<i>→</i>' : ''}<span>${index + 1}. ${esc(worker.name || id)}</span>`;
        }).join('')}</div>
      </section>
      <section class="agent-config-grid">${agents.map(agent => `<article class="card agent-config-card">
        <div class="agent-card-title"><span class="agent-order">${esc(agent.page_step || '-')}</span><div><h3>${esc(agent.name)}</h3><p>${esc(agent.responsibility || '')}</p></div><button class="btn btn-mini agent-edit-btn" data-edit-agent="${esc(agent.id)}">${canEdit ? '编辑' : '查看'}</button><b class="agent-enabled">${agent.enabled ? '已启用' : '未启用'}</b></div>
        <dl><div><dt>执行引擎</dt><dd>${esc(agent.engine || '-')}</dd></div><div><dt>配置 / 实际模型</dt><dd>${esc(agent.model || '-')} / ${esc(agent.effective_model || '-')}</dd></div><div><dt>温度</dt><dd>${agent.temperature ?? '-'}</dd></div><div><dt>API Key</dt><dd>${agent.api_key_configured ? '环境变量已配置' : '环境变量未配置'}</dd></div><div><dt>Prompt</dt><dd>${esc(agent.prompt_file || '-')}</dd></div></dl>
        <div class="agent-contract"><b>输入</b><p>${(agent.inputs || []).map(esc).join('、')}</p><b>输出</b><p>${(agent.outputs || []).map(esc).join('、')}</p><b>禁止</b><p class="forbidden">${(agent.forbidden || []).map(esc).join('、')}</p></div>
      </article>`).join('')}</section>
      <section class="card gate-config"><h3>总控 Agent 门禁与降级</h3>
        <div class="gate-grid">
          <div><span>每项最少引用</span><b>${esc(gates.min_knowledge_refs_per_cause ?? '-')}</b></div>
          <div><span>候选原因数量</span><b>${esc(gates.min_candidate_causes ?? '-')}–${esc(gates.max_candidate_causes ?? '-')}</b></div>
          <div><span>验证步骤数量</span><b>${esc(gates.min_verification_steps ?? '-')}–${esc(gates.max_verification_steps ?? '-')}</b></div>
          <div><span>反对证据</span><b>${gates.require_opposing_evidence ? '必需' : '可选'}</b></div>
          <div><span>验证缺口</span><b>${gates.require_verification_gap ? '必需' : '可选'}</b></div>
          <div><span>失败降级</span><b>${esc(orchestrator.fallback?.on_agent_error || '-')}</b></div>
        </div>
        <details><summary>查看禁止动作关键词</summary><p class="forbidden-patterns">${(gates.prohibited_action_patterns || []).map(item => `<code>${esc(item)}</code>`).join('')}</p></details>
      </section>
      <section class="card human-config"><b>第 4 步：${esc(config.human_confirmation?.name || '人工确认')}</b><span>${esc(config.human_confirmation?.responsibility || '')}</span><em>不是 Agent，必须由人员完成</em></section>
    </div>`;
    panel.querySelectorAll('[data-edit-agent]').forEach(btn => btn.addEventListener('click', () => openAgentEditor(btn.dataset.editAgent)));
  } catch (e) {
    panel.innerHTML = `<div class="card"><div class="warn-box">Agent 配置加载失败：${esc(e.message)}</div></div>`;
  }
}

function findEditableAgent(agentId) {
  if (!agentConfigCache) return null;
  if (agentId === 'orchestrator') return agentConfigCache.orchestrator;
  return (agentConfigCache.agents || []).find(agent => agent.id === agentId) || null;
}

function canEditAgentConfig() {
  const role = currentUser?.role || '';
  return role === '设备主管' || role.includes('专家');
}

function openAgentEditor(agentId) {
  const agent = findEditableAgent(agentId);
  if (!agent) return toast('未找到 Agent 配置');
  editingAgentId = agentId;
  $('agentEditorTitle').textContent = agent.name;
  $('agentModelInput').value = agent.model || '';
  $('agentTemperatureInput').value = agent.temperature ?? 0.1;
  $('agentBaseUrlInput').value = agent.base_url || '';
  $('agentApiKeyEnvInput').value = agent.api_key_env || '';
  $('agentPromptInput').value = agent.prompt_content || '';
  const canEdit = canEditAgentConfig();
  ['agentModelInput', 'agentTemperatureInput', 'agentBaseUrlInput', 'agentApiKeyEnvInput', 'agentPromptInput']
    .forEach(id => { $(id).disabled = !canEdit; });
  $('agentEditorSave').hidden = !canEdit;
  $('agentEditorNote').textContent = canEdit
    ? '页面只保存环境变量名称，不读取或显示真实 API Key。保存后从下一次调查开始生效。'
    : '当前账号只能查看。请先在页面顶部切换为设备主管或专业专家账号后再编辑。';
  $('agentEditorError').textContent = '';
  $('agentEditorModal').hidden = false;
}

function closeAgentEditor() {
  $('agentEditorModal').hidden = true;
  editingAgentId = null;
}

$('agentEditorClose').addEventListener('click', closeAgentEditor);
$('agentEditorCancel').addEventListener('click', closeAgentEditor);
$('agentEditorSave').addEventListener('click', async () => {
  if (!editingAgentId) return;
  if (!canEditAgentConfig()) return toast('请先切换为设备主管或专业专家账号');
  const body = {
    model: $('agentModelInput').value.trim(),
    temperature: Number($('agentTemperatureInput').value),
    base_url: $('agentBaseUrlInput').value.trim(),
    api_key_env: $('agentApiKeyEnvInput').value.trim(),
    prompt_content: $('agentPromptInput').value.trim(),
  };
  const btn = $('agentEditorSave');
  btn.disabled = true;
  btn.textContent = '正在保存…';
  $('agentEditorError').textContent = '';
  try {
    await api(`/api/v1/agents/config/${editingAgentId}`, {
      method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body),
    });
    closeAgentEditor();
    await loadAgentConfig();
    toast('✅ Agent 模型与 Prompt 已保存，下次调查生效');
  } catch (e) {
    $('agentEditorError').textContent = e.message;
  } finally {
    btn.disabled = false;
    btn.textContent = '保存并应用';
  }
});

// ---------- 初始化 ----------
(async function init() {
  await loadAccountSwitcher();
  // 报警状态筛选选项
  $('alarmStatusFilter').innerHTML = '<option value="">全部待处理</option>' + ALARM_CURRENT_STATUSES.map(s => `<option>${s}</option>`).join('');
  loadAiBadge();
  showDeviceOverview();
  loadSimForm();
  loadUsers();
  loadAlarms();
  loadWorkOrders();
  loadArchives();
  // 设备类型筛选选项
  try {
    const eqs = await api('/api/v1/equipment');
    const types = [...new Set(eqs.map(e => e.device_type).filter(Boolean))];
    $('archDeviceType').innerHTML = '<option value="">全部设备类型</option>' + types.map(t => `<option value="${t}">${DEVICE_TYPE_CN[t] || t}</option>`).join('');
  } catch (e) {}
})();
