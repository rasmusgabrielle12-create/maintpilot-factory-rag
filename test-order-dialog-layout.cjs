// UI-only layout regression, using fresh isolated demo records.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
async function main(){
  const browser=await chromium.launch({headless:true,channel:'chromium',args:process.platform==='darwin'?['--use-angle=metal']:[]});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:720}}),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto('http://127.0.0.1:4176/?test=dialog-layout-'+Date.now(),{waitUntil:'networkidle'});
    await page.locator('#create-order:not([disabled])').waitFor();
    await page.locator('#create-order').click();
    await page.locator('#create-order').click();
    async function check(button){
      const box=await page.locator(button).boundingBox(),dialog=await page.locator('#order-dialog').boundingBox();
      const {height,width}=page.viewportSize();
      assert.ok(box&&box.y>=dialog.y&&box.y+box.height<=dialog.y+dialog.height-1,'button clipped by dialog');
      assert.ok(box.x>=0&&box.x+box.width<=width&&box.y+box.height<=height-15,'button outside viewport');
      assert.ok(dialog.y>=15&&dialog.y+dialog.height<=height-15,'dialog outside viewport');
    }
    await check('#confirm-order');
    await page.locator('#confirm-order').click();
    await page.locator('#order-primary-action').click();
    assert.equal(await page.locator('#order-primary-action').innerText(),'提交维修并复测');
    for(const viewport of [{width:1440,height:900},{width:1280,height:720},{width:960,height:540},{width:640,height:450}]){
      await page.setViewportSize(viewport);
      await check('#order-primary-action');
      const before=await page.locator('#order-detail-actions').boundingBox();
      await page.locator('#order-detail').hover();
      await page.mouse.wheel(0,2000);
      await page.waitForTimeout(200);
      const after=await page.locator('#order-detail-actions').boundingBox();
      assert.ok(Math.abs(before.y-after.y)<1,'footer moved with content');
      const sizes=await page.locator('#order-detail').evaluate(el=>({scroll:el.scrollTop,height:el.clientHeight,total:el.scrollHeight}));
      if(sizes.total>sizes.height)assert.ok(sizes.scroll>0,'content does not scroll');
      await check('#order-primary-action');
    }
    await page.setViewportSize({width:1280,height:720});
    await page.screenshot({path:path.join(__dirname,'artifacts','order-dialog-layout.png')});
    await page.locator('#order-secondary-action').click();
    assert.equal(await page.locator('#order-dialog').isVisible(),false);
    assert.deepEqual(errors,[]);
    console.log('PASS preview and repair dialog: four viewport sizes, inner scrolling, fixed visible footer, close action, no browser errors');
  }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
