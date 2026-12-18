// Serve the board and run with Playwright installed. Only fresh fictional demo
// profiles are used. Optionally pass chromium or webkit to run just one engine.
import assert from 'node:assert/strict';
import {chromium, webkit} from 'playwright';

const demo = new URL(process.env.BASE_URL || 'http://127.0.0.1:8844/');
demo.hash = 'demo';
const engines = process.argv[2] ? [{chromium, webkit}[process.argv[2]]] : [chromium, webkit];
const brief = 'Send the Alder pilot brief';
const button = (root, name) => root.getByRole('button', {name, exact:true});
const row = (page, title) => page.locator('#list li').filter({has: page.getByText(title, {exact:true})});
const group = (page, name, title) => page.locator('#list .' + name + ' li').filter({has: page.getByText(title, {exact:true})});
const visible = async locator => locator.waitFor({state:'visible'});
const hidden = async locator => locator.waitFor({state:'hidden'});
const focused = locator => locator.evaluate(el => document.activeElement === el);
const fit = async page => {
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    'The page must not scroll horizontally');
};

async function exercise(page, mobile) {
  const q = selector => page.locator(selector);
  const tab = key => q('[data-tab="' + key + '"]');
  const sheet = page.getByRole('dialog');
  const activate = locator => mobile ? locator.tap() : locator.click();
  const reload = async () => {
    await page.reload();
    await visible(tab('mine'));
  };

  await page.goto(demo.href);
  await visible(group(page, 'urgent', brief));
  assert.equal(await tab('mine').getAttribute('aria-current'), 'page');
  assert.match(await q('.urgent').innerText(), /Due today/);
  assert.match(await q('.stale').innerText(), /48/);
  assert.doesNotMatch(await q('#list').innerText(), /Alder pilot room|Calls bot|Call notes|one-pager|\b\d+d\b/);
  await fit(page);

  // The overflow button exposes its state and returns keyboard focus on Escape.
  const options = button(page, 'Board options');
  await options.focus();
  await page.keyboard.press('Enter');
  assert.equal(await options.getAttribute('aria-expanded'), 'true');
  await visible(button(page, 'How it works'));
  await page.keyboard.press('Escape');
  assert.equal(await options.getAttribute('aria-expanded'), 'false');
  assert(await focused(options));
  await activate(options);
  await activate(button(page, 'How it works'));
  await visible(sheet);
  await page.keyboard.press('Escape');
  await hidden(sheet);

  // The task is a read-only brief. An owner, recipient and concrete requirements
  // should survive without exposing the collector's room, evidence or IDs.
  await activate(button(page, 'Task options for ' + brief));
  const content = await sheet.innerText();
  for (const expected of ['Owner', 'You', 'Deliver to', 'Partnerships team', 'pilot budget']) {
    assert(content.includes(expected), 'Missing ' + expected);
  }
  assert.doesNotMatch(content, /Calls bot|Call notes|one-pager|#5000|Source quote|Room\b/);
  assert.equal(await sheet.locator('input,textarea,select,[contenteditable=true]').count(), 0);
  await fit(page);
  await activate(button(sheet, 'Close'));

  await activate(row(page, 'Check the pricing page').locator('.summary'));
  const link = sheet.getByRole('link');
  assert.equal(await link.getAttribute('href'), 'https://example.com/');
  assert.match(await link.getAttribute('rel'), /noreferrer/);
  await activate(button(sheet, 'Close'));

  // Search spans lists and excludes evidence. Switching lists clears search.
  if (mobile) await activate(button(page, 'Search tasks (/)'));
  else await page.keyboard.press('/');
  const search = page.getByRole('searchbox');
  await visible(search);
  assert(await focused(search));
  await search.fill('one-pager');
  assert.equal(await q('#list li').count(), 0);
  await search.fill('park agreement');
  await visible(group(page, 'waiting', 'Return the signed supplier agreement'));
  await search.fill('partnerships customers');
  await visible(row(page, brief));
  await activate(tab('waiting'));
  await hidden(search);
  await hidden(row(page, brief));
  await activate(tab('later'));
  assert.match(await q('#list').innerText(), /Legal approves/);
  assert.doesNotMatch(await q('#list').innerText(), /48h\+/);
  await activate(tab('mine'));

  // Immediate Undo and durable recovery are separate paths.
  const complete = button(page, 'Complete ' + brief);
  await activate(complete);
  await hidden(row(page, brief));
  await activate(button(page, 'Undo'));
  await activate(complete);
  await reload();
  await hidden(row(page, brief));
  await activate(tab('history'));
  await visible(group(page, 'done', brief));
  await activate(button(page, 'Restore ' + brief));
  await activate(tab('mine'));
  await visible(row(page, brief));

  for (const [decision, bucket] of [['Mark obsolete','obsolete'], ['Delete','deleted']]) {
    await activate(row(page, brief).locator('.summary'));
    await activate(button(sheet, decision));
    await reload();
    await hidden(row(page, brief));
    await activate(tab('history'));
    await hidden(group(page, 'done', brief));
    if (bucket === 'deleted') {
      await hidden(row(page, brief));
      await activate(button(page, 'Show deleted tasks'));
    }
    await visible(group(page, bucket, brief));
    await activate(row(page, brief).locator('.summary'));
    await activate(button(sheet, 'Restore task'));
    await activate(tab('mine'));
    await visible(group(page, 'urgent', brief));
  }

  // Add is intentionally separate from editing. User text remains literal.
  const title = 'Send <b>costs</b> & dates';
  await activate(button(page, 'Add a task'));
  await sheet.locator('[name=actionText]').fill(title);
  await sheet.locator('[name=recipient]').fill('Launch team');
  await sheet.locator('[name=requirements]').fill('Include both options.');
  await activate(button(sheet, 'Add task'));
  await reload();
  await visible(row(page, title));
  assert.match(await row(page, title).innerText(), /Launch team/);
  assert.equal(await row(page, title).locator('b').count(), 0);
  await fit(page);
}

async function clockBoundary(page) {
  // Freeze before fixture creation. The trial task starts exactly 18 hours old.
  // Crossing midnight and the 48-hour mark must update an already-open board.
  await page.clock.install({time:new Date('2026-12-08T09:59:00Z')});
  await page.clock.pauseAt(new Date('2026-12-08T10:00:00Z'));
  await page.goto(demo.href);
  const trial = 'Send the trial results';
  await visible(group(page, 'ready', trial));
  await page.clock.fastForward(14 * 3600000 + 10);
  await visible(group(page, 'urgent', trial));
  const deadline = group(page, 'urgent', trial);
  assert.match(await deadline.innerText(), /Due today/);
  await page.clock.fastForward(16 * 3600000 - 11);
  assert.doesNotMatch(await deadline.innerText(), /48h\+/);
  await page.clock.fastForward(10);
  assert.match(await deadline.innerText(), /48h\+/);
  assert.match(await page.title(), /^\(\d+\)/);
}

async function reviewPromises(page) {
  await page.goto(demo.href);
  const review = button(page,'Review 48h+ promises');
  const sheet = page.getByRole('dialog');
  const budget = 'Approve the workshop budget';
  const volume = 'Ask Mira to confirm the order volume';
  await review.focus();
  await page.keyboard.press('Enter');
  await visible(sheet.getByRole('heading',{name:budget}));
  await hidden(sheet.getByRole('heading',{name:volume}));
  await button(sheet,'Keep in My move').click();
  await visible(sheet.getByRole('heading',{name:volume}));
  await button(sheet,'Waiting / delegate').click();
  await sheet.getByLabel('Who owns the next move?').fill('Operations');
  await button(sheet,'Save and continue').click();
  await visible(sheet.getByRole('heading',{name:'Review complete'}));
  await page.keyboard.press('Escape');
  await hidden(sheet);
  await page.waitForFunction(()=>document.activeElement?.dataset.do==='triage');
  await visible(group(page,'urgent',brief));
  await visible(group(page,'stale',budget));
  await page.locator('[data-tab=waiting]').click();
  await visible(group(page,'waiting',volume));
  assert.match(await group(page,'waiting',volume).innerText(),/Operations/);

  await page.locator('[data-tab=mine]').click();
  await review.click();
  await button(sheet,'Defer').click();
  const wake = sheet.getByLabel('Return to My move on');
  await wake.fill(await wake.getAttribute('min'));
  await button(sheet,'Save and continue').click();
  await page.keyboard.press('Escape');
  await visible(group(page,'urgent',brief));
  await page.locator('[data-tab=later]').click();
  await visible(group(page,'scheduled',budget));
  const destination = new URL(demo);
  destination.hash = 'new?title=Read%20the%20sample%20paper';
  await page.goto(destination.href);
  await visible(sheet.getByRole('heading',{name:'Review reading draft'}));
  await button(sheet,'Close').click();
  assert.equal(new URL(page.url()).hash,'#demo');
}

async function localReadingAndClosure(page) {
  const destination = new URL(demo);
  destination.searchParams.set('board','local');
  destination.hash = 'new?title=Fictional%20article&source=https%3A%2F%2Fexample.com%2Farticle';
  const outbound = [];
  const reject = r=>{
    outbound.push(r.request().url());
    return r.abort();
  };
  await page.route('https://api.github.com/**',reject);
  await page.route('**/vault.json',reject);
  await page.goto(destination.href);
  const sheet = page.getByRole('dialog');
  await visible(sheet.getByRole('heading',{name:'Review reading draft'}));
  assert.equal(await sheet.getByLabel('What will you deliver?').inputValue(),'Fictional article');
  assert.equal(await page.locator('#list li').count(),0);
  await button(sheet,'Close').click();
  await page.reload();
  await visible(page.getByText('Nothing needs your attention right now.'));
  assert.equal(await sheet.count(),0);

  await page.goto(destination.href);
  await visible(sheet.getByRole('heading',{name:'Review reading draft'}));
  const title = 'Review the fictional article';
  await sheet.getByLabel('What will you deliver?').fill(title);
  await button(sheet,'Save task').click();
  await page.reload();
  const entry = row(page,title);
  await visible(entry);
  await entry.locator('.summary').click();
  assert.equal(await sheet.getByRole('link').getAttribute('href'),'https://example.com/article');
  const evidence = 'Studio confirmed receipt on Friday.';
  const draftProposal = async () => {
    await button(sheet,'Propose closure').click();
    await sheet.getByLabel('What confirms this?').fill(evidence);
    await button(sheet,'Review proposal').click();
    await visible(sheet.getByRole('heading',{name:'Confirm closure proposal'}));
    assert.equal(await page.evaluate(()=>window.__tasks.state().doc.tasks[0].done),false);
  };
  await draftProposal();
  await button(sheet,'Cancel').click();
  await visible(entry);
  await entry.locator('.summary').click();
  await draftProposal();
  await button(sheet,'Accept closure').click();
  await hidden(entry);
  await page.reload();
  await page.locator('[data-tab=history]').click();
  await group(page,'done',title).locator('.summary').click();
  assert.doesNotMatch(await sheet.innerText(),/confirmed receipt/);
  await button(sheet,'Review closure evidence').click();
  await visible(sheet.getByText(evidence));
  assert.deepEqual(outbound,[]);
}

for (const engine of engines) {
  const browser = await engine.launch();
  try {
    for (const width of [1280, 375]) {
      const mobile = width < 600;
      const page = await browser.newPage({viewport:{width,height:844}, isMobile:mobile,
        hasTouch:mobile, timezoneId:'Europe/London', reducedMotion:'reduce', serviceWorkers:'block'});
      const errors = [];
      page.setDefaultTimeout(6500);
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => {
        if (new URL(request.url()).hostname === 'api.github.com') errors.push('Demo contacted GitHub API');
      });
      await exercise(page, mobile);
      assert.deepEqual(errors, []);
      await page.context().close();
      console.log(engine.name(), width, 'navigation, task actions and reload passed');
    }
    const page = await browser.newPage({timezoneId:'Europe/London', serviceWorkers:'block'});
    page.setDefaultTimeout(6500);
    await clockBoundary(page);
    console.log(engine.name(), 'midnight and 48-hour reminders passed');
    await page.context().close();
    for (const scenario of [reviewPromises,localReadingAndClosure]) {
      const fixture = await browser.newPage({timezoneId:'Europe/London', serviceWorkers:'block'});
      fixture.setDefaultTimeout(6500);
      await scenario(fixture);
      await fixture.context().close();
    }
  } finally {
    await browser.close();
  }
}
