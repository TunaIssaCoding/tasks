// Install the public shell in a clean context. Never unlock or access real tasks.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const browser=await chromium.launch();
try {
  const page=await browser.newPage();
  const base=process.env.BASE_URL || 'http://127.0.0.1:8844/';
  await page.goto(base);
  await page.waitForFunction(()=>navigator.serviceWorker.controller);
  const files=await page.evaluate(async()=> (await (await caches.open('tasks-shell-v19')).keys()).map(r=>r.url));
  assert(files.some(url=>url.includes('/board-ui.js')));
  assert(files.some(url=>url.includes('/board-model.js')));
  assert(!files.some(url=>url.includes('vault.json') || url.includes('api.github.com')));
  await page.goto(base+'#demo');
  await page.context().setOffline(true);
  await page.reload();
  await page.locator('.summary').first().waitFor({timeout:10000});
  await page.locator('.tick').first().click();
  await page.locator('#toastUndo').click();
  console.log('Offline shell and decisions passed. Private endpoints were absent from the shell cache.');
} finally {await browser.close();}
