// A large synthetic history must not bury new work. No private data or network writes.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser = await chromium.launch();
try {
  const page = await browser.newPage({viewport:{width:320,height:740},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
    const now=Date.now(), day=86400000;
    const tasks=Array.from({length:1300},(_,i)=>({
      id:5000+i, action:'Deliver brief '+i, requirements:'Check the timeline and share the agreed budget. '.repeat(2),
      sourceQuote:'Private evidence '.repeat(15), recipient:'Review team', kind:'task',
      who:i%2 && i<320 ? {kind:'chase',name:'Alex'} : {kind:'me'}, when:{kind:'today'},
      createdAt:now-(i===320?1:3+i)*day, updatedAt:now, done:i>320, deleted:false
    }));
    localStorage.setItem('tasks-demo:v3:tasks.doc',JSON.stringify({doc:{schema:3,tasks}}));
  });
  const start=Date.now();
  await page.goto(new URL('#demo',process.env.BASE_URL || 'http://127.0.0.1:8844/').href);
  await page.locator('.ready').waitFor();
  console.log('1300-record demo, navigation to visible ready work (ms)',Date.now()-start);
  const q=s=>page.locator(s);
  assert.equal(await q('.stale li').count(),3);
  assert.equal(await q('.follow li').count(),3);
  assert.equal(await q('#list li').count(),7);
  assert.equal(await q('.stale li').first().getAttribute('data-id'),'5000');
  await q('.stale .order').click();
  assert.equal(await q('.stale li').first().getAttribute('data-id'),'5318');
  await q('.stale [data-do=more]').click();
  assert.equal(await q('.stale li').count(),27);
  await q('.stale [data-do=less]').click();
  assert.equal(await q('.stale li').count(),3);
  await q('[data-do=search]').click();
  await q('#q').fill('Alex brief 223');
  assert.equal(await q('#list li').count(),1);
  assert.equal(await q('#list li').getAttribute('data-id'),'5223');
  await q('#q').fill('Private evidence');
  assert.equal(await q('#list li').count(),0);
  await q('[data-do=clear]').click();
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  const ms=await page.evaluate(()=>{
    const t=performance.now();
    document.querySelector('.ready .tick').click();
    document.body.getBoundingClientRect();
    return Math.round(performance.now()-t);
  });
  console.log('Complete and lay out next state (ms)',ms);
  assert.equal(await q('.ready').count(),0);
  await q('#toastUndo').click();
  await q('.ready').waitFor();
  assert.deepEqual(errors,[]);
} finally {await browser.close();}
