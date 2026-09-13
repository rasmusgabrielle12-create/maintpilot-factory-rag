// Human disposition only. No model decision, PLC reset, signal rewrite or automatic order.
window.createDispositionUI=function(api){
  'use strict';
  const A=window.AlarmDisposition,Q=window.PointQuality,$=id=>document.getElementById(id);
  const dialog=$('disposition-dialog');
  const labels={open:'待核查',observing:'继续观察',pending_review:'误报待复核',rejected:'复核驳回',closed:'误报结案'};
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function current(){return api.events().find(e=>e.eventId===dialog.dataset.eventId);}
  function needsReview(e){return A.requiresReview(e.key,api.priority(e));}
  function nextAction(e){return Q?.nextAction(e)||null;}
  function qualitySummary(e){return api.qualitySummary?.(e)||'原始信号'+(A.rawSignalActive(e)?'仍异常':'已恢复')+'，以现场核查结果为准。';}
  function scopeFor(e){return api.qualityScope?.(e)||{metrics:[],channels:[],affectedMetrics:[],affectedChannels:[]};}
  function scopeText(e,record=e.disposition){
    const scope=scopeFor(e),channels=record?.affectedChannels||[],metrics=record?.affectedMetrics||[];
    const reason=record?.reason||e.disposition?.reason;
    if(channels.length&&(reason==='communication'||record?.kind==='communication'))return channels.map(id=>scope.channels.find(c=>c.id===id)?.label||id).join('、');
    return (metrics.length?metrics:scope.affectedMetrics||[]).join('、')||api.profile(e).metric||'本项报警';
  }
  function canFollowUp(e){const action=nextAction(e);return Boolean(e&&!api.order(e)&&action&&action.kind!=='record'&&e.disposition?.reason!=='duplicate');}
  function syncScope(e){
    const reason=$('false-alarm-reason').value,scope=scopeFor(e),communication=reason==='communication';
    const values=communication?scope.channels.map(c=>({value:c.id,label:c.label})):scope.metrics.map(metric=>({value:metric,label:metric}));
    const selected=communication?scope.affectedChannels?.[0]:scope.affectedMetrics?.[0]||api.profile(e).metric;
    $('false-alarm-scope-label').hidden=!reason||reason==='duplicate'||!api.qualityScope;
    $('false-alarm-scope-title').textContent=communication?'受影响采集通道':'受影响测点';
    $('false-alarm-scope').innerHTML=values.map(item=>'<option value="'+esc(item.value)+'">'+esc(item.label)+'</option>').join('');
    $('false-alarm-scope').value=values.some(item=>item.value===selected)?selected:values[0]?.value||'';
    syncScopeHint(e);
  }
  function syncScopeHint(e){
    const reason=$('false-alarm-reason').value,value=$('false-alarm-scope').value;
    const channel=scopeFor(e).channels.find(c=>c.id===value);
    $('false-alarm-scope-hint').textContent=reason==='communication'?'通道关联：'+(channel?.metrics||[]).map(point=>point.deviceId+' · '+point.metric).join('、'):reason==='threshold'?'仅记录本测点的规则核查范围，阈值不会下发。':'仅将所选测点列为本次核查范围。';
  }
  function submissionScope(e){
    if(!api.qualityScope)return {};
    const reason=$('false-alarm-reason').value,value=$('false-alarm-scope').value,scope=scopeFor(e);
    if(reason==='duplicate')return {affectedMetrics:[],affectedChannels:[]};
    if(reason==='communication'){
      if(!scope.channels.some(c=>c.id===value))throw Error('请选择受影响的采集通道。');
      return {affectedMetrics:[],affectedChannels:[value]};
    }
    if(!scope.metrics.includes(value))throw Error('请选择受影响的测点。');
    return {affectedMetrics:[value],affectedChannels:[]};
  }
  function syncModalRole(){
    const engineer=api.role()==='engineer';
    $('disposition-submit').disabled=!engineer;
    $('disposition-reject').disabled=api.role()!=='supervisor';$('disposition-approve').disabled=api.role()!=='supervisor';
    $('disposition-resume').disabled=!engineer;$('disposition-follow-up').disabled=!engineer;
    $('follow-up-signal').disabled=!engineer;$('follow-up-apply-signal').disabled=!engineer||!$('follow-up-signal').value;
  }
  function stateLabel(e){const d=e.disposition;return d?.linkedOrder?'已转维修工单':d?.status==='observing'&&Date.now()>=Date.parse(d.reviewAt)?'观察到期 · 待复查':labels[d?.status]||'待核查';}
  function canStart(e){return e&&!api.order(e)&&!['closed','pending_review'].includes(e.disposition?.status);}
  function commit(e,next){
    const previous=e.disposition;e.disposition=next;
    if(!api.save()){e.disposition=previous;$('disposition-error').textContent='保存失败，记录未提交。请检查浏览器存储后重试。';return false;}
    api.refresh();renderRecords();return true;
  }
  function syncActions(){
    const e=api.selected(),d=e?.disposition,action=nextAction(e);
    $('disposition-actions').hidden=!e||!!api.order(e);
    const ready=api.investigated()||Boolean(d);
    $('false-alarm').hidden=['closed','pending_review'].includes(d?.status);
    $('observe-alarm').hidden=['closed','pending_review','observing'].includes(d?.status);
    $('false-alarm').disabled=!ready||api.role()!=='engineer';
    $('observe-alarm').disabled=!ready||api.role()!=='engineer';
    $('view-disposition').hidden=!d;
    $('view-disposition').textContent=d?.status==='pending_review'?'查看误报复核':d?.status==='observing'?'查看观察记录':'查看处置记录';
    $('follow-up-alarm').hidden=!action||d?.reason==='duplicate';
    $('follow-up-alarm').textContent=action?.label||'测点校验';
    $('follow-up-alarm').disabled=action?.kind!=='record'&&api.role()!=='engineer';
    $('disposition-hint').textContent=d?stateLabel(e)+' · '+qualitySummary(e):!ready?'调查后，由工程师选择维修、误报或观察。':api.role()!=='engineer'?'由工程师提交现场核查结果。':'按现场核查结果选择，不由 AI 自动结案。';
  }
  function renderRecords(){
    const search=$('disposition-search').value.trim().toLowerCase(),status=$('disposition-filter').value;
    const all=api.events().filter(e=>e.disposition);
    $('disposition-count').textContent=all.length;
    const rows=all.filter(e=>(status==='all'||e.disposition.status===status)&&[api.profile(e).title,api.profile(e).id,e.disposition.note,e.eventId].some(x=>String(x||'').toLowerCase().includes(search))).reverse();
    $('disposition-table-body').innerHTML=rows.map(e=>{
      const d=e.disposition,p=api.profile(e);
      return '<tr><td>'+esc(p.id)+'<br>'+esc(p.title)+'</td><td>'+esc(stateLabel(e))+'</td><td>'+esc(d.reason?A.reasons[d.reason]:d.observationNote||'待进一步核查')+'</td><td>'+esc(new Date(d.submittedAt||d.observedAt||e.startedAt).toLocaleString('zh-CN'))+'</td><td>'+esc(d.reviewAt?new Date(d.reviewAt).toLocaleString('zh-CN'):'—')+'</td><td>'+esc(A.rawSignalActive(e)?'仍异常':'已恢复')+'</td><td><button class="history-view" data-disposition-event="'+esc(e.eventId)+'">查看</button></td></tr>';
    }).join('');
    $('disposition-empty').hidden=rows.length>0;
    $('disposition-table-body').querySelectorAll('[data-disposition-event]').forEach(b=>b.onclick=()=>open(api.events().find(e=>e.eventId===b.dataset.dispositionEvent),'record'));
  }
  function open(e,mode='record'){
    if(!e)return;
    if(mode==='followup'&&!canFollowUp(e)){api.toast('本项暂不需要追加核查，请查看处置记录');return;}
    if(!['record','followup'].includes(mode)&&(!canStart(e)||!api.investigated()&& !e.disposition)){api.toast('请先调查当前报警；已有工单请沿工单流程处理');return;}
    const action=nextAction(e);
    dialog.dataset.eventId=e.eventId;dialog.dataset.mode=mode;
    $('disposition-error').textContent='';
    $('disposition-title').textContent=mode==='false'?'现场核查 · 误报处理':mode==='observe'?'继续观察':mode==='followup'?action.label:'报警处置记录';
    $('disposition-device').textContent=api.profile(e).id+' · '+api.profile(e).title;
    $('disposition-role').value=api.role();
    $('false-alarm-form').hidden=mode!=='false';$('observation-form').hidden=mode!=='observe';
    $('follow-up-form').hidden=mode!=='followup';
    $('disposition-record').hidden=mode!=='record';
    $('disposition-submit').hidden=mode==='record';
    $('disposition-submit').disabled=api.role()!=='engineer';
    $('disposition-submit').textContent=mode==='followup'?'保存核查记录':mode==='observe'?'保存观察':needsReview(e)?'提交主管复核':'确认误报结案';
    $('disposition-policy').textContent=mode==='followup'?(action.kind==='rule'?'仅记录阈值与工况核查，规则不会下发。':'按所选范围记录现场核查；通过需满足当前采集和测点条件。'):needsReview(e)?'本项按保守风险规则需主管复核；结案不复位保护、不更改阈值或原始信号。':'本项可由工程师核查结案；结案不更改设备信号。';
    if(mode==='false'){
      $('false-alarm-reason').value=e.disposition?.reason||'';
      $('false-alarm-note').value=e.disposition?.note||'';
      $('false-alarm-confirm').checked=false;
      syncScope(e);
    }
    if(mode==='observe'){$('observation-note').value='';$('observation-duration').value='15';}
    if(mode==='followup'){
      dialog.querySelectorAll('.follow-up-simulation,.follow-up-original').forEach(detail=>{detail.open=false;});
      dialog.querySelectorAll('.follow-up-simulation').forEach(detail=>{detail.hidden=action.kind==='rule';});
      $('follow-up-scope').textContent='核查范围：'+scopeText(e);
      $('follow-up-quality').textContent='原始信号：'+(A.rawSignalActive(e)?'仍异常':'已恢复')+'。'+qualitySummary(e);
      $('follow-up-note').value='';
      $('follow-up-result').innerHTML='<option value="">请选择核查结果</option>'+(action.kind==='rule'?'<option value="record">仅记录规则核查</option>':'<option value="pass">核查通过</option><option value="fail">核查未通过</option>');
      $('follow-up-result').value='';$('follow-up-signal').value='';$('follow-up-signal-feedback').textContent='';
      $('follow-up-original').textContent=JSON.stringify(e.originalAlarm||api.capture(e),null,2);
    }
    const d=e.disposition;
    $('disposition-reject').hidden=!(mode==='record'&&d?.status==='pending_review');
    $('disposition-approve').hidden=$('disposition-reject').hidden;
    $('disposition-reject').disabled=api.role()!=='supervisor';$('disposition-approve').disabled=api.role()!=='supervisor';
    $('disposition-resume').hidden=!(mode==='record'&&['observing','rejected','open'].includes(d?.status));
    $('disposition-resume').disabled=api.role()!=='engineer';
    $('disposition-follow-up').hidden=mode!=='record'||!canFollowUp(e);
    $('disposition-follow-up').textContent=action?.label||'测点校验';
    $('review-comment-label').hidden=mode!=='record'||d?.status!=='pending_review';
    $('review-comment').value='';
    if(d&&mode==='record'){
      const snapshot=e.originalAlarm;
      $('disposition-record').innerHTML='<h3>'+esc(stateLabel(e))+'</h3><p>原因：'+esc(A.reasons[d.reason]||'暂未确认')+'</p><p>核查范围：'+esc(scopeText(e))+'</p><p>核查说明：'+esc(d.note||d.observationNote||'—')+'</p>'
        +(d.reviewAt?'<p>复查时间：'+esc(new Date(d.reviewAt).toLocaleString('zh-CN'))+'。页面内显示到期提醒，不发送后台通知。</p>':'')
        +(d.reviewNote?'<p>复核意见：'+esc(d.reviewNote)+'</p>':'')
        +'<p>原始信号：'+(A.rawSignalActive(e)?'仍异常':'已恢复')+'。'+esc(qualitySummary(e))+'</p>'
        +(snapshot?'<details><summary>原始报警与核查快照</summary><pre>'+esc(JSON.stringify(snapshot,null,2))+'</pre></details>':'')
        +'<details><summary>操作记录</summary><ol>'+(d.audit||[]).map(a=>'<li>'+esc(a.at+' · '+a.role+' · '+({submit:'提交误报核查',approve:'主管复核通过',reject:'主管驳回',observe:'继续观察',resume:'恢复核查','follow-up':'后续核查'}[a.action]||a.action)+(a.note?' · '+a.note:''))+'</li>').join('')+'</ol></details>'
        +((d.submissions||[]).length?'<details><summary>历次误报核查依据</summary><ol>'+d.submissions.map(s=>'<li>'+esc(s.at+' · '+A.reasons[s.reason]+' · '+scopeText(e,s)+' · '+s.note)+'</li>').join('')+'</ol></details>':'')
        +((d.observations||[]).length?'<details><summary>历次观察记录</summary><ol>'+d.observations.map(o=>'<li>'+esc(o.at+' · 复查：'+o.reviewAt+' · '+(o.note||'待进一步核查'))+'</li>').join('')+'</ol></details>':'')
        +((d.followUps||[]).length?'<details open><summary>后续核查记录</summary><ol>'+d.followUps.map(f=>'<li>'+esc((f.at||f.verifiedAt||'')+' · '+(f.kind==='rule'||f.result==='record'?'核查已记录，规则未下发':f.status==='verified'||f.result==='pass'?'核查通过':f.status==='failed'||f.result==='fail'?'核查未通过':'核查已记录')+' · '+scopeText(e,f)+' · '+(f.note||''))+(f.snapshot?'<details><summary>核查测点快照</summary><pre>'+esc(JSON.stringify(f.snapshot,null,2))+'</pre></details>':'')+'</li>').join('')+'</ol></details>':'');
    }
    syncModalRole();
    if(!dialog.open)dialog.showModal();
  }
  $('false-alarm').onclick=()=>open(api.selected(),'false');
  $('observe-alarm').onclick=()=>open(api.selected(),'observe');
  $('view-disposition').onclick=()=>open(api.selected(),'record');
  $('follow-up-alarm').onclick=()=>{const e=api.selected();open(e,nextAction(e)?.kind==='record'?'record':'followup');};
  $('disposition-follow-up').onclick=()=>open(current(),'followup');
  $('false-alarm-reason').onchange=()=>{const e=current();if(e)syncScope(e);};
  $('false-alarm-scope').onchange=()=>{const e=current();if(e)syncScopeHint(e);};
  $('follow-up-signal').onchange=syncModalRole;
  $('follow-up-apply-signal').onclick=()=>{
    const e=current(),signal=$('follow-up-signal').value;if(!e||!signal)return;
    try{
      if(api.role()!=='engineer')throw Error('仅工程师可以应用模拟信号。');
      if(!['fault','recovered'].includes(signal))throw Error('请选择有效的模拟信号。');
      const ids=new Set(api.events().map(item=>item.eventId));
      if(api.setSignal(e,signal)===false){$('disposition-error').textContent='模拟信号未保存，请重试。';return;}
      $('follow-up-signal').value='';$('disposition-error').textContent='';
      $('follow-up-quality').textContent='原始信号：'+(A.rawSignalActive(e)?'仍异常':'已恢复')+'。'+qualitySummary(e);
      $('follow-up-signal-feedback').textContent=api.events().some(item=>!ids.has(item.eventId))?'已新建复发报警；本窗口继续核查原事件，新事件需单独处理。':'本事件模拟信号'+(A.rawSignalActive(e)?'仍异常':'已恢复')+'；核查结果尚未提交。';
      syncModalRole();
    }catch(error){$('disposition-error').textContent=error.message;}
  };
  $('close-disposition').onclick=()=>dialog.close();
  $('disposition-cancel').onclick=()=>dialog.close();
  $('disposition-search').oninput=renderRecords;$('disposition-filter').onchange=renderRecords;
  $('disposition-role').onchange=e=>{
    api.setRole(e.target.value);
    syncModalRole();
  };
  $('disposition-submit').onclick=()=>{
    if(dialog.dataset.mode==='followup'){
      const e=current();if(!canFollowUp(e)){api.toast('本项处置状态已变化，请重新查看记录');return;}
      try{
        if(api.role()!=='engineer')throw Error('仅工程师可以提交后续核查。');
        const note=$('follow-up-note').value.trim(),result=$('follow-up-result').value;
        if($('follow-up-signal').value)throw Error('请先应用所选模拟信号，或选择“保持当前信号”。');
        if(note.length<8||note.length>1000)throw Error('请填写 8 到 1000 个字的核查依据。');
        if(!(nextAction(e)?.kind==='rule'?['record']:['pass','fail']).includes(result))throw Error('请选择核查结果。');
        const next=api.followUp(e,{note,result});
        if(commit(e,next)){open(e,'record');api.toast(result==='record'?'核查已记录，规则未下发':result==='fail'?'已记录未通过，继续按范围核查':qualitySummary(e));}
      }catch(error){$('disposition-error').textContent=error.message;}
      return;
    }
    const e=current();if(!canStart(e)){api.toast('这条报警已进入其他处理流程，请重新查看');return;}
    try{
      const now=new Date().toISOString();let next;
      if(dialog.dataset.mode==='false'){
        const data={...e.disposition,reason:$('false-alarm-reason').value,note:$('false-alarm-note').value.trim(),acknowledged:$('false-alarm-confirm').checked,...submissionScope(e)};
        const error=A.validateSubmission(data,api.role());if(error)throw Error(error);
        next=A.transition(data,'submit',api.role(),needsReview(e),now);
        next.reviewAt=null;next.reviewNote='';
        const scope={affectedMetrics:[...(data.affectedMetrics||[])],affectedChannels:[...(data.affectedChannels||[])]};
        next.submissions=[...(e.disposition?.submissions||[]),{at:now,reason:data.reason,note:data.note,...scope,snapshot:{...api.capture(e),...scope}}];
      }else{
        next=A.transition(e.disposition,'observe',api.role(),needsReview(e),now);
        next.observationNote=$('observation-note').value.trim();
        next.reviewAt=new Date(Date.now()+Number($('observation-duration').value)*60000).toISOString();
        next.observations=[...(e.disposition?.observations||[]),{at:now,note:next.observationNote,reviewAt:next.reviewAt,snapshot:api.capture(e)}];
      }
      const original=e.originalAlarm;e.originalAlarm ||= api.capture(e);
      if(commit(e,next)){open(e,'record');api.toast(next.status==='pending_review'?'已提交主管复核，报警暂不结案':next.status==='observing'?'已保留报警并加入观察':'已记录误报结案，原始信号保留');}
      else e.originalAlarm=original;
    }catch(error){$('disposition-error').textContent=error.message;}
  };
  function review(action){
    const e=current();if(!e||api.order(e)){api.toast('事件已有工单，请回到工单处理');return;}
    try{
      const note=$('review-comment').value.trim();
      if(action==='reject'&&note.length<4)throw Error('请填写驳回原因（至少 4 个字）');
      const next=A.transition(e.disposition,action,api.role(),needsReview(e),new Date().toISOString());
      next.reviewNote=note;next.audit.at(-1).note=note;
      if(commit(e,next))open(e,'record');
    }catch(error){$('disposition-error').textContent=error.message;}
  }
  $('disposition-approve').onclick=()=>review('approve');$('disposition-reject').onclick=()=>review('reject');
  $('disposition-resume').onclick=()=>{
    const e=current();if(!e)return;
    try{
      const next=e.disposition.status==='open'?e.disposition:A.transition(e.disposition,'resume',api.role(),needsReview(e),new Date().toISOString());
      if(api.role()!=='engineer')throw Error('请切换工程师身份继续核查');
      if(commit(e,next)){dialog.close();api.choose(e.eventId);}
    }catch(error){$('disposition-error').textContent=error.message;}
  };
  return {syncActions,renderRecords,stateLabel,open};
};
