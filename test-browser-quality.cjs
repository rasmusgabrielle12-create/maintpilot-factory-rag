// Fresh headless browser, isolated localStorage. Never accesses normal demo data.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
async function main() {
  console.log('Starting isolated headless browser');
  const browser=await chromium.launch({headless:true,channel:'chromium',args:process.platform==='darwin'?['--use-angle=metal']:[]});
  const context=await browser.newContext({viewport:{width:1440,height:900}});
  const page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const testName='quality-v25-'+Date.now();
  const snapshot=()=>page.evaluate(name=>JSON.parse(localStorage.getItem('maintpilot-test:'+name+':maintpilot-demo-snapshot')),testName);
  const metric=name=>page.locator('#metric-grid [data-metric="'+name+'"]');
  const artifacts=path.join(__dirname,'artifacts');fs.mkdirSync(artifacts,{recursive:true});
  try {
    await page.goto('http://127.0.0.1:4176/?test='+testName,{waitUntil:'networkidle'});
    console.log('Page loaded');
    await page.locator('#create-order:not([disabled])').waitFor();
    assert.deepEqual(errors,[]);
    await page.locator('#create-order').click();
    await page.locator('#false-alarm').click();
    await page.locator('#false-alarm-reason').selectOption('sensor');
    assert.equal(await page.locator('#false-alarm-scope').inputValue(),'轴承温度');
    await page.locator('#false-alarm-note').fill('隔离测试：独立测温对照确认温度传感器偏差。');
    await page.locator('#false-alarm-confirm').check();
    await page.locator('#disposition-submit').click();
    await page.locator('#disposition-role').selectOption('supervisor');
    await page.locator('#disposition-approve').click();
    await page.locator('#disposition-role').selectOption('engineer');
    await page.locator('#disposition-cancel').click();
    console.log('Sensor false-alarm review closed');
    assert.equal(await metric('轴承温度').getAttribute('data-quality'),'untrusted');
    for(const name of ['振动 RMS','循环流量','出口压力','泄漏量']) {
      assert.equal(await metric(name).getAttribute('data-quality'),'online');
      assert.ok(!(await metric(name).innerText()).includes('—'));
    }
    assert.match(await metric('振动 RMS').innerText(),/5.10/);
    assert.equal(await page.locator('#create-order').isVisible(),false);
    assert.equal(await page.locator('#follow-up-alarm').innerText(),'测点校验');
    assert.equal(await page.locator('#trend-line-a').getAttribute('d'),'');
    assert.ok((await page.locator('#trend-line-b').getAttribute('d')).length>0);
    assert.match(await page.locator('#header-flow').innerText(),/m³/);
    await page.screenshot({path:path.join(artifacts,'quality-v25-points.png')});
    const before=await snapshot();
    await page.reload({waitUntil:'networkidle'});
    assert.equal(await metric('轴承温度').getAttribute('data-quality'),'untrusted');
    assert.equal((await snapshot()).events[0].disposition.reason,'sensor');
    await page.locator('#follow-up-alarm').click();
    assert.equal(await page.locator('#follow-up-result').inputValue(),'');
    await page.locator('#follow-up-note').fill('隔离测试：测温对照完成，保存校验依据。');
    await page.locator('#follow-up-result').selectOption('pass');
    await page.locator('#disposition-submit').click();
    assert.match(await page.locator('#disposition-error').innerText(),/信号尚未恢复/);
    await page.locator('.follow-up-simulation summary').click();
    await page.locator('#follow-up-signal').selectOption('recovered');
    await page.locator('#follow-up-apply-signal').click();
    assert.equal(await metric('轴承温度').getAttribute('data-quality'),'untrusted');
    await page.screenshot({path:path.join(artifacts,'quality-v25-calibration.png')});
    await page.locator('#disposition-submit').click();
    assert.equal(await page.locator('#disposition-error').innerText(),'');
    const after=await snapshot();
    assert.equal(after.events[0].disposition.followUp.status,'verified');
    assert.deepEqual(after.events[0].originalAlarm,before.events[0].originalAlarm);
    assert.deepEqual(after.orders,before.orders);
    await page.locator('#disposition-cancel').click();
    assert.equal(await metric('轴承温度').getAttribute('data-quality'),'online');
    assert.equal(await page.locator('#active-alarm-count').innerText(),'0');
    // Separate threshold case with another fault: no sensor invalidation.
    await page.locator('#fault-inject-select').selectOption('tank-hot');
    await page.locator('#inject-fault').click();
    await page.locator('#create-order').click();
    await page.locator('#false-alarm').click();
    await page.locator('#false-alarm-reason').selectOption('threshold');
    await page.locator('#false-alarm-note').fill('隔离测试：核对当前工况与规则配置，提出复核建议。');
    await page.locator('#false-alarm-confirm').check();
    await page.locator('#disposition-submit').click();
    await page.locator('#disposition-role').selectOption('supervisor');
    await page.locator('#disposition-approve').click();
    await page.locator('#disposition-role').selectOption('engineer');
    await page.locator('#disposition-cancel').click();
    assert.equal(await metric('水温').getAttribute('data-quality'),'online');
    assert.equal(await page.locator('#follow-up-alarm').innerText(),'规则核查');
    assert.equal(await page.locator('#detail-status').innerText(),'预警');
    await page.locator('#follow-up-alarm').click();
    await page.locator('#follow-up-note').fill('隔离测试：建议核对设计工况后再调整，当前未修改规则。');
    await page.locator('#follow-up-result').selectOption('record');
    await page.locator('#disposition-submit').click();
    assert.match(await page.locator('#disposition-record').innerText(),/规则未下发/);
    const rule=(await snapshot()).events.find(e=>e.key==='tank-hot');
    assert.equal(rule.signal,'fault');
    assert.equal(rule.disposition.followUp.status,'recorded');
    await page.locator('#disposition-cancel').click();
    // Short viewport keeps dialog actions within screen; body scrolls.
    await page.setViewportSize({width:1280,height:720});
    await page.locator('#follow-up-alarm').click();
    const box=await page.locator('#disposition-submit').boundingBox();
    assert.ok(box.y+box.height<=720,'Follow-up save button is outside viewport');
    await page.screenshot({path:path.join(artifacts,'quality-v25-compact.png')});
    await page.locator('#disposition-cancel').click();
    await page.reload({waitUntil:'networkidle'});
    await page.locator('#detail-name').waitFor();
    assert.match(await page.locator('#detail-name').innerText(),/TK-01/);
    assert.equal(await metric('水温').getAttribute('data-quality'),'online');
    for(const [key,reason] of [['vfd-hot','communication'],['air-low','duplicate']]) {
      await page.locator('#fault-inject-select').selectOption(key);
      await page.locator('#inject-fault').click();
      await page.locator('#create-order').click();
      await page.locator('#false-alarm').click();
      await page.locator('#false-alarm-reason').selectOption(reason);
      await page.locator('#false-alarm-note').fill('隔离测试：已核对本事件原始上报与现场数据。');
      await page.locator('#false-alarm-confirm').check();
      await page.locator('#disposition-submit').click();
      await page.locator('#disposition-role').selectOption('supervisor');
      await page.locator('#disposition-approve').click();
      await page.locator('#disposition-role').selectOption('engineer');
      await page.locator('#disposition-cancel').click();
      if(reason==='communication') {
        assert.equal(await page.locator('#follow-up-alarm').innerText(),'通信校验');
        for(const name of ['模块温度','输出电流','输出频率','直流母线']) assert.equal(await metric(name).getAttribute('data-quality'),'stale');
        assert.match(await page.locator('#header-flow').innerText(),/m³/);
      } else {
        assert.equal(await page.locator('#follow-up-alarm').isVisible(),false);
        assert.equal(await metric('排气压力').getAttribute('data-quality'),'online');
        assert.match(await page.locator('[data-focus="air"] em').innerText(),/0.51/);
      }
    }
    assert.deepEqual(errors,[]);
    console.log('PASS browser: partial metrics/trends, persisted scope/device, recovery+calibration, original history, threshold review, communication, duplicate, compact dialog; no page errors.');
  } catch(error) { console.error('Browser assertion failed',error,errors); throw error; }
  finally { await browser.close(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
