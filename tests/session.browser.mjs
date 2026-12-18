// Exercise the real unlock and lock paths. All credentials and API responses are synthetic.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const base = process.env.BASE_URL || 'http://127.0.0.1:8844/';
const b = await chromium.launch();
try {
  const p = await b.newPage({serviceWorkers:'block'});
  p.setDefaultTimeout(10000);
  const errors = [];
  p.on('pageerror',e=>errors.push(e.message));
  const password = 'fictional test password only';
  let offline = false, sha='one', doc = {schema:3,tasks:[{id:17,action:'Synthetic handoff',recipient:'Studio',
    sourceQuote:'Private fixture',createdAt:Date.now(),updatedAt:Date.now(),done:false,deleted:false}]};
  await p.route('https://api.github.com/**',async route=>{
    if (offline) return route.abort();
    const req=route.request();
    assert.match(req.url(),/\/repos\/fixture\/board\/contents\/tasks.json/);
    if(req.method()==='PUT') {
      const body=req.postDataJSON();
      assert.equal(body.sha,sha);
      doc=JSON.parse(Buffer.from(body.content,'base64').toString());
      sha+='x';
      return route.fulfill({json:{content:{sha}}});
    }
    return route.fulfill({json:{sha,content:Buffer.from(JSON.stringify(doc)).toString('base64')}});
  });
  await p.goto(base+'#demo');
  const vault=await p.evaluate(async password=>{
    const {createVault}=await import('./auth/vault.js');
    return (await createVault({owner:'fixture',repo:'board',path:'tasks.json',branch:'main',
      token:'synthetic',site_repo:'site',site_branch:'main'},password)).vault;
  },password);
  await p.route('**/vault.json',r=>r.fulfill({json:vault}));
  await p.goto('about:blank');
  const draft = 'Read the fictional research note';
  await p.goto(base+'#new?title='+encodeURIComponent(draft));
  async function unlock(){
    await p.fill('#unlock-password',password);
    await p.click('#unlock-submit');
    await p.waitForSelector('#more');
  }
  await unlock();
  await p.getByRole('heading',{name:'Review reading draft'}).waitFor();
  assert.equal(await p.locator('[name=actionText]').inputValue(),draft);
  assert.deepEqual(doc.tasks.map(t=>t.id),[17]);
  await p.getByRole('button',{name:'Close',exact:true}).click();
  await p.waitForSelector('.summary');
  await p.click('#more');
  await p.click('#app [data-tasks-settings]');
  await p.click('#settings-close');
  offline=true;
  await p.click('.summary');
  await p.click('[data-do=obsolete]');
  await p.click('#more');
  await p.click('#app [data-tasks-lock]');
  await p.waitForSelector('#unlock-password');
  assert.equal(await p.locator('#app').innerHTML(),'');
  assert.equal(await p.evaluate(()=>localStorage.getItem('tasks.doc')),null);
  assert.equal(doc.tasks[0].deleted,false);
  await unlock();
  await p.click('[data-tab=history]');
  await p.waitForSelector('.obsolete .summary');
  offline=false;
  await p.click('#more');
  await p.click('#sync');
  await p.waitForFunction(()=>!window.__tasks.state().meta.dirty);
  assert.equal(doc.tasks[0].obsolete,true);
  assert.equal(doc.tasks[0].deleted,true);
  assert.equal(doc.tasks[0].done,false);
  assert.equal(doc.tasks[0].sourceQuote,'Private fixture');
  assert.deepEqual(errors,[]);
  console.log('Password, settings, offline decision, lock, encrypted recovery and publication passed');
} finally {await b.close();}
