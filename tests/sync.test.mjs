// Run the actual classic-script sync and session lifecycle with synthetic data.
// Replace only rendering and the external storage/network boundaries in this VM.
// No production debug API, browser dependencies, credentials or network required.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const task = (id, extra = {}) => ({
  id, title: 'Send résumé', createdAt: 10, updatedAt: 20, deviceId: 'other',
  source: 'bot', done: false, deleted: false, recipient: 'Review team',
  requirements: ['Include delivery dates'], sourceQuote: 'Private context',
  ...extra
});
const board = (...tasks) => ({ schema: 3, tasks, extraMetadata: { keep: true } });
const response = (status, body = {}) => ({
  status, ok: status >= 200 && status < 300,
  json: async () => body, text: async () => JSON.stringify(body)
});
const payload = { owner: 'fixture', repo: 'private', path: 'tasks.json', branch: 'main', token: 'test-only-token' };

function harness(remote = board(task(5000))) {
  const storage = new Map();
  const app = { innerHTML: '', inert: true };
  const api = {
    remote, sha: 'first', puts: [], saved: null, writes: 0, renders: 0,
    cache: {
      async loadPending() { return api.saved; },
      async savePending(scope, records) { api.saved = structuredClone(records); }
    },
    async get() {
      return response(200, {
        sha: api.sha, content: Buffer.from(JSON.stringify(api.remote)).toString('base64')
      });
    },
    async put(body) {
      if (body.sha !== api.sha) return response(409);
      api.remote = JSON.parse(Buffer.from(body.content, 'base64').toString());
      api.sha += '-next';
      return response(200, { content: { sha: api.sha } });
    }
  };
  const ctx = {
    window: { location: { hash: '' }, addEventListener() {}, crypto: globalThis.crypto },
    Element: class {}, AbortController, URLSearchParams, atob, btoa, navigator: { onLine: true },
    document: {
      body: { className: '' },
      querySelector: selector => selector === '#app' ? app : null,
      querySelectorAll: () => [], addEventListener() {}, removeEventListener() {}
    },
    localStorage: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => {
        if (2 * (k.length + v.length) > api.quota) throw Error('Quota exceeded');
        api.writes++;
        storage.set(k, v);
      },
      removeItem: k => storage.delete(k)
    },
    // No automatic polling. Short retry waits and the lock deadline still fire.
    setTimeout: (fn, ms) => [400, 1500].includes(ms) ? setTimeout(fn, 5) : 0,
    clearTimeout,
    fetch: async (url, options) => {
      assert.match(url, /^https:\/\/api\.github\.com\/repos\/fixture\/private\/contents\/tasks\.json(\?ref=main)?$/);
      assert.equal(options.headers.Authorization, 'token ' + payload.token);
      if (options.method === 'GET') return api.get();
      assert.equal(options.method, 'PUT');
      const body = JSON.parse(options.body);
      api.puts.push(body);
      return api.put(body);
    },
    countRender: () => { api.renders++; }, cache: api.cache
  };
  const end = source.lastIndexOf('})();');
  assert.ok(end > 0);
  vm.runInNewContext(source.slice(0, end) + `
    renderShell = function () {};
    render = countRender;
    cacheModule = function () { return Promise.resolve(cache); };
    window.testTasks = {
      merge, clean, validateDoc, sync, resolveTask, unpackSession,
      state: function () { return {doc, meta, active}; },
      edit: function (id, fields) {
        var t = byId(id);
        Object.assign(t, fields);
        touch(t);
      }
    };
  ` + source.slice(end), ctx);
  const hooks = ctx.window.testTasks;
  return Object.assign(api, hooks, {
    storage, app,
    start: async () => { await ctx.window.TasksApp.start(payload); await hooks.sync(); },
    lock: ctx.window.TasksApp.lock
  });
}

test('validation rejects duplicate task identities and unsupported documents', () => {
  const h = harness();
  assert.throws(() => h.validateDoc(board(task(2), task(2))), /duplicate/);
  assert.throws(() => h.validateDoc({ ...board(), schema: 4 }), /schema/);
});

test('concurrent additions retain both records and strip local bookkeeping on publication', () => {
  const h = harness();
  const local = board(task(5000, { deviceId: 'local', _new: true, _creator: 'local' }));
  const remote = board(task(5000), task(5003));
  const merged = h.merge(local, remote);
  assert.equal(merged.tasks.length, 3);
  assert.equal(merged.tasks[2].id, 5004);
  assert.equal(merged.tasks[2].deviceId, 'local');
  assert.equal(local.tasks[0].id, 5000);
  const wire = h.clean(merged);
  assert.equal('_new' in wire.tasks[2], false);
  assert.equal('_creator' in wire.tasks[2], false);
  assert.equal(wire.tasks[2].sourceQuote, 'Private context');
  assert.equal(wire.extraMetadata.keep, true);
});

test('offline schema 2 decisions survive migration without restoring retired fields', () => {
  const h = harness();
  const old = { schema: 2, sections: [], tasks: [task(11, {
    section: 'triggers', trigger: 'Approval', owner: 'waiting:Sam',
    updatedAt: 50, deleted: true, obsolete: true
  })] };
  const merged = h.clean(h.merge(old, board(task(11))));
  assert.equal(merged.schema, 3);
  const row = merged.tasks[0];
  assert.equal(row.who.name, 'Sam');
  assert.equal(row.when.event, 'Approval');
  assert.equal(row.deleted && row.obsolete, true);
  assert.equal('owner' in row || 'section' in row, false);
});

test('clean sync is read-only. A conflict retries against the latest SHA and preserves new bot work', async () => {
  const h = harness();
  await h.start();
  assert.equal(h.puts.length, 0);
  h.edit(5000, { done: true, doneAt: 80 });
  const publish = h.put;
  h.put = async body => {
    h.remote.tasks.push(task(5001));
    h.sha = 'bot-write';
    h.put = publish;
    return publish(body);
  };
  await h.sync();
  assert.deepEqual(h.puts.map(p => p.sha), ['first', 'bot-write']);
  assert.equal(h.remote.tasks.length, 2);
  assert.equal(h.remote.tasks[0].done, true);
  assert.equal(h.remote.tasks[0].title, 'Send résumé');
  assert.equal(h.remote.tasks[0].recipient, 'Review team');
  assert.equal(h.remote.tasks[0].sourceQuote, 'Private context');
  assert.equal(h.state().meta.dirty, false);
});

test('an action during a PUT stays queued until its own acknowledgement', async () => {
  const h = harness();
  await h.start();
  h.edit(5000, { done: true });
  const publish = h.put;
  h.put = async body => {
    h.edit(5000, { done: false });
    h.put = publish;
    return publish(body);
  };
  await h.sync();
  assert.equal(h.remote.tasks[0].done, true);
  assert.equal(h.state().doc.tasks[0].done, false);
  assert.equal(h.state().meta.dirty, true);
  await h.sync();
  assert.equal(h.remote.tasks[0].done, false);
  assert.equal(h.state().meta.dirty, false);
});

test('lock protects unsynced decisions and clears plaintext. Unlock resumes publication', async () => {
  const h = harness();
  await h.start();
  h.app.innerHTML = 'Private context';
  h.edit(5000, { deleted: true, obsolete: true });
  const online = h.get;
  h.get = async () => { throw Error('offline'); };
  await h.lock();
  assert.equal(h.state().active, false);
  assert.equal(h.state().doc.tasks.length, 0);
  assert.equal(h.app.innerHTML, '');
  assert.equal(h.storage.has('tasks.doc'), false);
  assert.doesNotMatch([...h.storage.values()].join(''), /Private context|test-only-token/);
  assert.doesNotMatch(JSON.stringify(h.saved), /test-only-token/);
  assert.equal(JSON.parse(h.saved['tasks.doc']).meta.dirty, true);
  h.get = online;
  await h.start();
  assert.equal(h.remote.tasks[0].obsolete, true);
  assert.equal(h.remote.tasks[0].deleted, true);
  assert.equal(h.state().meta.dirty, false);
});

test('failed protected storage refuses lock and retains pending changes', async () => {
  const h = harness();
  await h.start();
  h.get = async () => { throw Error('offline'); };
  h.edit(5000, { deleted: true });
  h.cache.savePending = async () => { throw Error('storage unavailable'); };
  await assert.rejects(h.lock(), /remains unlocked/i);
  assert.equal(h.state().active, true);
  assert.equal(h.state().meta.dirty, true);
  assert.equal(JSON.parse(h.storage.get('tasks.doc')).doc.tasks[0].deleted, true);
});

test('a delayed response from a locked session cannot replace the reopened board', async () => {
  const h = harness();
  await h.start();
  const old = await h.get();
  const online = h.get;
  let release;
  h.get = () => new Promise(resolve => { release = resolve; });
  const late = h.sync();
  await h.lock();
  h.remote = board(task(6000));
  h.sha = 'new';
  h.get = online;
  await h.start();
  release(old);
  await late;
  assert.equal(h.state().doc.tasks[0].id, 6000);
  assert.equal(h.state().meta.sha, 'new');
});

test('independent lifecycle and delivery updates survive in either order', () => {
  const h = harness();
  for (const date of [30, 50]) {
    const base = board(task(5000));
    const closed = board(task(5000, { done: true, doneAt: date, updatedAt: date }));
    const enriched = board(task(5000, { recipient: 'Legal', action: 'Send the reviewed brief', updatedAt: 40 }));
    for (const [local, remote] of [[closed, enriched], [enriched, closed]]) {
      const result = h.merge(local, remote, base).tasks[0];
      assert.equal(result.done, true);
      assert.equal(result.doneAt, date);
      assert.equal(result.recipient, 'Legal');
      assert.equal(result.action, 'Send the reviewed brief');
      assert.equal(result.updatedAt, Math.max(date, 40));
    }
  }
});

test('a concurrent collector deadline and delegation keep their distinct dates', () => {
  const h = harness();
  const base = board(task(5000, {who:{kind:'me'}, when:{kind:'next'}}));
  const local = structuredClone(base);
  const remote = structuredClone(base);
  Object.assign(local.tasks[0], {who:{kind:'waiting',name:'Operations'},
    when:{kind:'date',date:'2026-12-20'}, whenManual:true, updatedAt:30});
  Object.assign(remote.tasks[0], {dueDate:'2026-12-19', requirements:['Include a revised quote'], updatedAt:40});
  const result = h.merge(local,remote,base).tasks[0];
  assert.equal(result.who.name,'Operations');
  assert.equal(result.when.date,'2026-12-20');
  assert.equal(result.dueDate,'2026-12-19');
  assert.equal(result.requirements[0],'Include a revised quote');
});

test('accepting closure requires evidence and rejects a stale proposal', async () => {
  const h = harness();
  await h.start();
  const version = h.state().doc.tasks[0].updatedAt;
  h.resolveTask(5000,'done',{version,evidence:'  '});
  h.edit(5000,{requirements:['Deliver both drafts']});
  h.resolveTask(5000,'done',{version,evidence:'One draft was received.'});
  assert.equal(h.state().doc.tasks[0].done,false);
  h.resolveTask(5000,'done',{version:h.state().doc.tasks[0].updatedAt,evidence:'Both drafts were received.'});
  await h.sync();
  assert.equal(h.remote.tasks[0].done,true);
  assert.equal(h.remote.tasks[0].closureEvidence,'Both drafts were received.');
  h.resolveTask(5000,'restore');
  await h.sync();
  assert.equal(h.remote.tasks[0].done,false);
  assert.equal(h.remote.tasks[0].closureEvidence,undefined);
});

test('competing resolutions are atomic, using timestamp, device and finally remote order', () => {
  const h = harness();
  const base = board(task(1));
  const completed = board(task(1, { done: true, doneAt: 30, updatedAt: 30, deviceId: 'b' }));
  for (const [updatedAt, deviceId, wins] of [[29, 'z', false], [31, 'a', true], [30, 'a', false], [30, 'b', true]]) {
    const obsolete = board(task(1, { deleted: true, obsolete: true, obsoleteAt: 27, updatedAt, deviceId, recipient: 'Sales' }));
    const result = h.merge(completed, obsolete, base).tasks[0];
    assert.equal(result.deleted, wins);
    assert.equal(result.obsoleteAt, wins ? 27 : undefined);
    assert.equal(result.done, !wins);
    assert.equal(result.doneAt, wins ? undefined : 30);
    assert.equal(result.recipient, 'Sales');
  }
});

test('schema migration keeps an offline decision alongside new delivery information', () => {
  const h = harness();
  const base = { schema: 2, sections: [], tasks: [task(1, { section: 'today', owner: 'you' })] };
  const local = structuredClone(base);
  Object.assign(local.tasks[0], { done: true, doneAt: 80, updatedAt: 80 });
  const remote = board(task(1, { who: {kind: 'me'}, when: {kind: 'today'}, kind: 'task', whoSince: 20,
    recipient: 'Field team', updatedAt: 50 }));
  const result = h.merge(local, remote, base).tasks[0];
  assert.equal(result.done, true);
  assert.equal(result.recipient, 'Field team');
  assert.equal(result.whoSince, 20);
});

test('a SHA conflict combines an obsolete decision with fresh bot requirements', async () => {
  const h = harness();
  await h.start();
  h.resolveTask(5000, 'obsolete');
  const publish = h.put;
  h.put = async body => {
    Object.assign(h.remote.tasks[0], { requirements: ['Attach forecast'], updatedAt: Date.now() + 5000 });
    h.sha = 'enrichment';
    h.put = publish;
    return publish(body);
  };
  await h.sync();
  assert.equal(h.puts.length, 2);
  const row = h.remote.tasks[0];
  assert.deepEqual(row.requirements, ['Attach forecast']);
  assert.equal(row.deleted && row.obsolete, true);
  assert.equal(row.done, false);
  assert.equal(row.doneAt, undefined);
  assert.equal(h.state().meta.dirty, false);
});

test('an unchanged poll skips payload decoding, persistence and rendering', async () => {
  const h = harness();
  await h.start();
  const { writes, renders } = h;
  h.get = async () => response(200, { sha: h.sha, get content() { throw Error('unexpected decode'); } });
  await h.sync();
  assert.equal(h.writes, writes);
  assert.equal(h.renders, renders);
  assert.equal(h.puts.length, 0);
});

test('a decision during GET publishes even when the server SHA is unchanged', async () => {
  const h = harness();
  await h.start();
  const get = h.get;
  h.get = async () => {
    h.resolveTask(5000, 'delete');
    return get();
  };
  await h.sync();
  assert.equal(h.puts.length, 1);
  assert.equal(h.remote.tasks[0].deleted, true);
  assert.equal(h.state().meta.dirty, false);
});

test('failed or malformed writes cannot advance the baseline or hide a queued edit', async () => {
  for (const failure of [response(403), response(200, { content: {} })]) {
    const h = harness();
    await h.start();
    const publish = h.put;
    h.put = async () => failure;
    h.resolveTask(5000, 'done');
    await h.sync();
    assert.equal(h.state().meta.sha, 'first');
    assert.equal(h.state().meta.base.tasks[0].done, false);
    assert.equal(h.state().meta.dirty, true);
    h.put = publish;
    await h.sync();
    assert.equal(h.puts.length, 2);
    assert.equal(h.remote.tasks[0].done, true);
    assert.equal(h.state().meta.dirty, false);
  }
});

test('an accepted write with a lost acknowledgement is recognized without republishing', async () => {
  const h = harness();
  await h.start();
  const publish = h.put;
  h.put = async body => { await publish(body); throw Error('connection dropped'); };
  h.resolveTask(5000, 'done');
  await h.sync();
  assert.equal(h.state().meta.dirty, true);
  await h.sync();
  assert.equal(h.puts.length, 1);
  assert.equal(h.state().meta.dirty, false);
  assert.equal(h.state().doc.tasks[0].done, true);
});

test('collector defaults and unrelated status metadata do not undo a resolution', () => {
  const h = harness();
  const base = board(task(1));
  const local = board(task(1, { done: true, doneAt: 30, updatedAt: 30 }));
  const remote = board(task(1, { obsolete: false, status: 'reviewed', updatedAt: 40 }));
  const row = h.merge(local, remote, base).tasks[0];
  assert.equal(row.done, true);
  assert.equal(row.status, 'reviewed');
});

test('unlock verifies a cached SHA against the fetched document before fast polling', async () => {
  const h = harness();
  const stale = board(task(5000, { recipient: 'Old recipient' }));
  h.saved = {'tasks.doc': JSON.stringify({
    doc: stale, meta: { sha: h.sha, base: stale, dirty: false }
  })};
  await h.start();
  assert.equal(h.state().doc.tasks[0].recipient, 'Review team');
  assert.equal(h.puts.length, 0);
});

test('packed cache retains only changed or missing baseline records, preserving order and metadata', async () => {
  const h = harness();
  h.get = async () => { throw Error('offline'); };
  const base = board(task(2), task(1), task(3, { done: true }));
  const working = board(task(1, { ...task(1), updatedAt: 25, deleted: true }), task(2), task(4));
  // Include an older full-baseline cache and legacy inbox payload.
  h.saved = { 'tasks.doc': JSON.stringify({
    doc: working, meta: { base, dirty: true }, inbox: { proposals: [{ id: 'legacy' }] }
  }) };
  await h.start();
  const packed = JSON.parse(h.storage.get('tasks.doc'));
  assert.equal(packed.baselineFormat, 1);
  assert.deepEqual(packed.meta.base.tasks, [2, base.tasks[1], base.tasks[2]]);
  assert.equal(packed.inbox.proposals[0].id, 'legacy');
  await h.lock();
  const restored = h.unpackSession(h.saved);
  assert.deepEqual(structuredClone(restored.meta.base), base);
  assert.deepEqual(structuredClone(restored.doc), working);
  restored.doc.tasks[1].requirements.push('Late edit');
  assert.deepEqual([...restored.meta.base.tasks[0].requirements], ['Include delivery dates']);
});

test('a packed baseline with dangling references blocks unlock without overwriting the protected copy', async () => {
  const h = harness();
  h.saved = { 'tasks.doc': JSON.stringify({
    doc: board(task(1)), baselineFormat: 1, meta: { base: board(99) }
  }) };
  const original = structuredClone(h.saved);
  await assert.rejects(h.start(), /could not be restored/i);
  assert.deepEqual(h.saved, original);
  assert.equal(h.storage.has('tasks.doc'), false);
  assert.equal(h.puts.length, 0);
});

test('large board fits a 5 MiB UTF-16 budget, retains offline edits and restores their baseline after lock', async () => {
  const large = board(...Array.from({length: 900}, (_, i) => task(5000 + i, {
    sourceQuote: 'Synthetic context. '.repeat(90)
  })));
  const h = harness(large);
  h.quota = 5 * 1024 * 1024;
  assert.ok(2 * JSON.stringify({ doc: large, meta: { base: large } }).length > h.quota);
  await h.start();
  const online = h.get;
  h.get = async () => { throw Error('offline'); };
  h.resolveTask(5000, 'done');
  h.resolveTask(5001, 'obsolete');
  const raw = h.storage.get('tasks.doc');
  assert.ok(raw.length * 2 < h.quota);
  const packed = JSON.parse(raw);
  assert.equal(packed.doc.tasks[0].done, true);
  assert.equal(packed.doc.tasks[1].obsolete, true);
  assert.equal(packed.meta.base.tasks[0].done, false);
  assert.equal(packed.meta.base.tasks[1].deleted, false);
  assert.equal(packed.meta.base.tasks[2], 5002);
  await h.lock();
  assert.equal(h.storage.has('tasks.doc'), false);
  h.remote.tasks[0].recipient = 'Updated recipient';
  h.remote.tasks[0].updatedAt = Date.now() + 5000;
  h.sha = 'enriched';
  h.get = online;
  await h.start();
  assert.equal(h.remote.tasks[0].recipient, 'Updated recipient');
  assert.equal(h.remote.tasks[0].done, true);
  assert.equal(h.remote.tasks[1].obsolete, true);
  assert.equal(h.state().meta.dirty, false);
  assert.equal(JSON.parse(h.storage.get('tasks.doc')).meta.base.tasks[0], 5000);
});

test('temporarily unavailable protected storage recovers a compact offline decision during lock', async () => {
  const h = harness(board(task(5000), task(5001)));
  h.saved = { 'tasks.doc': JSON.stringify({
    doc: board(task(5000, { done: true, updatedAt: 30 }), task(5001)),
    baselineFormat: 1, meta: { base: board(task(5000), 5001), dirty: true }
  }) };
  h.remote.tasks[0].recipient = 'Updated recipient';
  h.remote.tasks[0].updatedAt = 40;
  const normalLoad = h.cache.loadPending;
  h.cache.loadPending = async () => {
    throw Object.assign(Error('temporarily unavailable'), { code: 'PENDING_UNAVAILABLE' });
  };
  await h.start();
  h.cache.loadPending = normalLoad;
  await h.lock();
  const recovered = h.unpackSession(h.saved);
  assert.equal(recovered.doc.tasks[0].done, true);
  assert.equal(recovered.doc.tasks[0].recipient, 'Updated recipient');
  assert.equal(recovered.meta.dirty, true);
  await h.start();
  assert.equal(h.remote.tasks[0].done, true);
  assert.equal(h.remote.tasks[0].recipient, 'Updated recipient');
});

test('an actual quota failure still preserves the latest edit in the protected lock snapshot', async () => {
  const h = harness();
  await h.start();
  const online = h.get;
  h.get = async () => { throw Error('offline'); };
  h.quota = 16;
  h.resolveTask(5000, 'delete');
  assert.equal(h.state().meta.dirty, true);
  await h.lock();
  assert.equal(h.unpackSession(h.saved).doc.tasks[0].deleted, true);
  h.quota = Infinity;
  h.get = online;
  await h.start();
  assert.equal(h.remote.tasks[0].deleted, true);
});
