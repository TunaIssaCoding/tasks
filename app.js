/* GitHub-backed Tasks PWA. Classic script; retain older Safari syntax. */
(function () {
  'use strict';

  var initialHash = window.location && window.location.hash || '';
  var boardMode = new URLSearchParams(window.location && window.location.search).get('board');
  var demo = initialHash === '#demo';
  var local = initialHash === '#local' || (/^#new(?:\?|$)/.test(initialHash) &&
    (boardMode === 'local' || (boardMode !== 'vault' && load('tasks-local:v1:enabled', false) === true)));
  var standalone = demo || local;
  var storagePrefix = demo ? 'tasks-demo:v3:' : local ? 'tasks-local:v1:' : '';
  var CFG_KEY = 'tasks.cfg', DOC_KEY = 'tasks.doc', OLD_META_KEY = 'tasks.meta', UI_KEY = 'tasks.ui';
  CFG_KEY = storagePrefix + CFG_KEY;
  DOC_KEY = storagePrefix + DOC_KEY;
  OLD_META_KEY = storagePrefix + OLD_META_KEY;
  UI_KEY = storagePrefix + UI_KEY;
  var netFails = 0;
  var NATIVE_MIN = 5000, POLL_MS = 15000;
  var SECTIONS = [
    { id: 'today', name: 'Today' },
    { id: 'followups', name: 'Follow-ups' },
    { id: 'triggers', name: 'Triggers' },
    { id: 'longterm', name: 'Long-term' },
    { id: 'ideas', name: 'Ideas' }
  ];
  if (!Element.prototype.matches) {
    Element.prototype.matches = Element.prototype.webkitMatchesSelector;
  }
  if (!Element.prototype.closest) {
    Element.prototype.closest = function (selector) {
      var el = this;
      while (el && el.nodeType === 1) {
        if (el.matches(selector)) return el;
        el = el.parentNode;
      }
      return null;
    };
  }

  function $(selector, root) {
    return (root || document).querySelector(selector);
  }
  function now() { return Date.now(); }
  function clone(value) { return JSON.parse(JSON.stringify(value)); }
  function load(key, fallback) {
    try {
      var value = localStorage.getItem(key);
      return value ? JSON.parse(value) : fallback;
    } catch (e) {
      return fallback;
    }
  }
  function save(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  }
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return {
        '&': '&amp;', '<': '&lt;', '>': '&gt;',
        '"': '&quot;', "'": '&#39;'
      }[c];
    });
  }
  function shortTitle(value) {
    var s = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
    if (s.length <= 70) return s;
    var cut = s.slice(0, 70);
    var space = cut.lastIndexOf(' ');
    if (space >= 40) cut = cut.slice(0, space);
    return cut.trim();
  }
  function taskWho(t) {
    if (t.who && typeof t.who === 'object' && t.who.kind) return t.who;
    var match = /^(chase|waiting):(.+)$/.exec(String(t.owner || '').trim());
    if (!match) return { kind: 'me' };
    var name = match[2].trim();
    if (!name || (match[1] === 'chase' && /^(you|tuna|patrick|me)$/i.test(name))) return { kind: 'me' };
    return { kind: match[1], name: name };
  }
  function taskWhen(t) {
    if (t.when && typeof t.when === 'object' && t.when.kind) return t.when;
    if (t.hidden) {
      if (t.hideUntilDate) return { kind: 'date', date: t.hideUntilDate };
      return { kind: 'event', event: t.hideUntil || 'Trigger not named' };
    }
    if (t.section === 'today') return { kind: 'today' };
    if (t.section === 'triggers') return { kind: 'event', event: t.trigger || 'Trigger not named' };
    if (t.section === 'longterm' || t.section === 'ideas') return { kind: 'later' };
    return { kind: 'next' };
  }
  function taskKind(t) {
    return t.kind === 'task' || t.kind === 'idea' ? t.kind : t.section === 'ideas' ? 'idea' : 'task';
  }
  function b64decode(value) {
    return decodeURIComponent(escape(atob(value.replace(/\s/g, ''))));
  }
  function b64encode(value) {
    return btoa(unescape(encodeURIComponent(value)));
  }
  function deviceId() {
    var bytes = new Uint8Array(16);
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(bytes);
      return 'web-' + Array.prototype.map.call(bytes, function (b) {
        return ('0' + b.toString(16)).slice(-2);
      }).join('');
    }
    return 'web-' + now().toString(36) + '-' +
      Math.random().toString(36).slice(2);
  }
  function emptyDoc() {
    return { schema: 2, sections: clone(SECTIONS), tasks: [], updatedAt: 0 };
  }
  function validateDoc(value) {
    if (!value || (value.schema !== undefined && value.schema !== 2 && value.schema !== 3) ||
        (value.schema !== 3 && !Array.isArray(value.sections)) || !Array.isArray(value.tasks)) {
      throw new Error('Invalid tasks.json schema');
    }
    var ids = Object.create(null);
    value.tasks.forEach(function (t) {
      if (!t || !Number.isSafeInteger(t.id) || t.id < 0 || ids[t.id]) {
        throw new Error('Invalid or duplicate task ID');
      }
      ids[t.id] = true;
    });
    return value;
  }

  function equalValue(a, b) { return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b)); }

  /*
   * Canonical comparison ignores local-only bookkeeping and document
   * updatedAt. Section changes and all public task fields remain significant.
   */
  function publicTask(task) {
    var result = {};
    Object.keys(task).forEach(function (key) {
      if (key.charAt(0) !== '_') result[key] = task[key];
    });
    return result;
  }
  function canonical(value) {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object') {
      var result = {};
      Object.keys(value).sort().forEach(function (key) {
        result[key] = canonical(value[key]);
      });
      return result;
    }
    return value;
  }
  function taskKey(task) {
    return JSON.stringify(canonical(publicTask(task)));
  }
  function clean(value) {
    var result = clone(value);
    result.tasks = result.tasks.map(publicTask);
    if (value.schema === 3) {
      delete result.sections;
      result.tasks.forEach(function (t) {
        ['section', 'sectionManual', 'owner', 'trigger', 'triggerManual',
          'hidden', 'hideUntil', 'hideUntilDate'].forEach(function (key) { delete t[key]; });
      });
    }
    return result;
  }
  function sameDoc(a, b) {
    var left = clean(a), right = clean(b);
    delete left.updatedAt;
    delete right.updatedAt;
    return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
  }
  function taskMap(value) {
    var result = Object.create(null);
    value.tasks.forEach(function (t) { result[t.id] = t; });
    return result;
  }

  var cfg = load(CFG_KEY, {});
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) cfg = {};
  var credentialCleanupFailed = false;
  if (Object.prototype.hasOwnProperty.call(cfg, 'token')) {
    delete cfg.token;
    try { save(CFG_KEY, cfg); } catch (e) {
      try { localStorage.removeItem(CFG_KEY); } catch (ignored) {
        credentialCleanupFailed = true;
      }
    }
  }
  if (!cfg.deviceId) cfg.deviceId = deviceId();
  var doc = emptyDoc();
  var meta = freshMeta();
  // Preserve legacy offline inbox data without processing it or syncing it.
  var legacy = {};
  var ui = freshUi();
  var syncing = false, again = false, pollTimer = 0, debounce = 0;
  var storageError = '';
  var active = false, closing = false, generation = 0;
  var controller = null, syncPromise = null, lockPromise = null;
  var prepared = null, pendingModule = null, cacheUnavailable = false;
  var board = null, relativeTimer = 0;
  function freshMeta() {
    return { sha: null, dirty: false, lastSync: 0, base: emptyDoc() };
  }
  function freshUi() {
    return { status: 'idle', msg: '' };
  }
  function cacheModule() {
    if (!pendingModule) pendingModule = import('./auth/pending.js');
    return pendingModule;
  }
  function scope() {
    var parts = cfg.repo.split('/');
    return { owner: parts[0], repo: parts[1], path: cfg.path, branch: cfg.branch };
  }
  function isCurrent(epoch) {
    return active && epoch === generation;
  }
  function assertCurrent(epoch) {
    if (!isCurrent(epoch)) throw new Error('Task session ended');
  }
  function pending() {
    var base = taskMap(meta.base);
    return doc.tasks.filter(function (t) {
      return !base[t.id] || taskKey(t) !== taskKey(base[t.id]);
    }).length;
  }
  function updateDirty() {
    meta.dirty = !sameDoc(doc, meta.base);
  }
  function persist(changed) {
    if (!active) return false;
    if (local) {
      try {
        save(DOC_KEY, {doc: doc});
        storageError = '';
        setStatus('idle', 'Saved in this browser');
        return true;
      } catch (e) {
        setStatus('err', 'Could not save in this browser');
        return false;
      }
    }
    if (changed) {
      // touch() advances this record's version, even for Undo. The edit is
      // necessarily dirty, so avoid canonicalizing the entire board on a tap.
      meta.dirty = true;
      detachBaselineRow(changed.id);
    } else updateDirty();
    try {
      /*
       * Document and acknowledgement baseline are one localStorage write.
       * A crash cannot leave a new edit paired with an old "clean" flag.
       */
      save(DOC_KEY, cachedSession());
      storageError = '';
      return true;
    } catch (e) {
      storageError = 'Browser storage failed; edits are not saved offline';
      setStatus('err', storageError);
      return false;
    }
  }

  /* ---------- merge ---------- */

  function wins(a, b) {
    var ta = a.updatedAt || 0, tb = b.updatedAt || 0;
    if (ta !== tb) return ta > tb;
    return String(a.deviceId || '') > String(b.deviceId || '');
  }
  function sameCreation(local, remote) {
    if (local.createdAt !== remote.createdAt ||
        local.source !== remote.source) return false;
    /*
     * While a creation is unacknowledged, its original writer distinguishes
     * simultaneous creations sharing a millisecond.
     */
    if (local._new) {
      return String(remote.deviceId || '') ===
        String(local._creator || local.deviceId || '');
    }
    return true;
  }
  /*
   * A device that edited offline before the board moved to schema 3 still holds schema-2 tasks.
   * Convert them with the same rules as the box migration (taskWho/taskWhen/taskKind), so their
   * edits merge by updatedAt as usual. Hand-moved flags carry over as whenManual.
   */
  var LEGACY_TASK_FIELDS = ['section', 'sectionManual', 'owner', 'trigger', 'triggerManual', 'hidden', 'hideUntil', 'hideUntilDate'];
  var KNOWN_SECTIONS = { today: 1, followups: 1, triggers: 1, longterm: 1, ideas: 1 };
  function toSchema3Task(t) {
    var out = clone(t), tags = Array.isArray(t.tags) ? t.tags.slice() : [];
    out.who = taskWho(t);
    out.when = taskWhen(t);
    out.kind = taskKind(t);
    if (out.whoSince === undefined) out.whoSince = t.updatedAt || 0;
    if (t.sectionManual || t.triggerManual) out.whenManual = true;
    if (t.trigger && !(out.when.kind === 'event' && out.when.event === t.trigger) &&
        tags.indexOf('trigger:' + t.trigger) === -1) tags.push('trigger:' + t.trigger);
    if (t.section && !KNOWN_SECTIONS[t.section] && tags.indexOf('section:' + t.section) === -1) tags.push('section:' + t.section);
    if (tags.length) out.tags = tags;
    LEGACY_TASK_FIELDS.forEach(function (key) { delete out[key]; });
    return out;
  }
  function toSchema3(value) {
    return { schema: 3, tasks: value.tasks.map(toSchema3Task), updatedAt: value.updatedAt || 0 };
  }
  // Lifecycle, scheduling/assignment, and the collector brief can change
  // independently. Keep a delegation and its recheck together.
  var planning = ['who', 'whoSince', 'when', 'whenManual', 'owner', 'section', 'sectionManual',
    'trigger', 'triggerManual', 'hidden', 'hideUntil', 'hideUntilDate', 'kind'];
  function plan(t) {
    var result = {};
    planning.forEach(function (key) { if (key in t) result[key] = t[key]; });
    return result;
  }
  function details(t) {
    var fields = publicTask(t);
    applyFlags(fields, {});
    planning.forEach(function (key) { delete fields[key]; });
    delete fields.updatedAt;
    delete fields.deviceId;
    return fields;
  }
  function decision(t) {
    // Missing and false are the same decision, even when the collector fills
    // in defaults. Compare normalized flags but copy the original storage shape.
    return [!!t.done, t.doneAt || null, !!t.deleted,
      !!t.obsolete || t.status === 'obsolete', t.obsoleteAt || null, t.closureEvidence || null];
  }
  function chooseGroup(local, remote, base, winner, select) {
    var before = select(base);
    if (equalValue(select(local), before)) return remote;
    if (equalValue(select(remote), before)) return local;
    return winner;
  }
  function mergeTask(local, remote, base) {
    var winner = wins(local, remote) ? local : remote;
    if (!base || local.createdAt !== remote.createdAt || base.createdAt !== local.createdAt)
      return clone(winner);
    var state = chooseGroup(local, remote, base, winner, decision);
    var schedule = chooseGroup(local, remote, base, winner, plan);
    var content = chooseGroup(local, remote, base, winner, details);
    var result = clone(content);
    applyFlags(result, flags(state));
    if (schedule !== content) {
      planning.forEach(function (key) { delete result[key]; });
      Object.assign(result, clone(plan(schedule)));
    }
    result.updatedAt = winner.updatedAt;
    result.deviceId = winner.deviceId;
    return result;
  }
  function merge(local, remote, base) {
    if (base && base.schema !== 3 && remote.schema === 3) base = toSchema3(base);
    var baseline = base ? taskMap(base) : Object.create(null);
    if (local.schema !== 3 && remote.schema === 3) {
      var original = taskMap(local);
      local = toSchema3(local);
      // A resolution changes updatedAt, not who moved. Avoid manufacturing a
      // whoSince edit during migration that could mask collector changes.
      local.tasks.forEach(function (t) {
        var before = baseline[t.id];
        if (before && original[t.id].whoSince === undefined && equalValue(t.who, before.who))
          t.whoSince = before.whoSince;
      });
    }
    if ((local.schema === 3) !== (remote.schema === 3)) {
      var error = new Error('Task schema changed; pending edits are preserved. Reconcile them before syncing the migrated board.');
      error.code = 'SCHEMA_CHANGED';
      throw error;
    }
    var remoteMap = taskMap(remote), map = Object.create(null);
    var next = NATIVE_MIN - 1;
    var localTasks = local.tasks.map(clone);

    localTasks.concat(remote.tasks).forEach(function (t) {
      if (t.id >= NATIVE_MIN && t.id > next) next = t.id;
    });
    localTasks.forEach(function (t) {
      var r = remoteMap[t.id];
      if (t._new && r && !sameCreation(t, r)) {
        next += 1;
        t.id = next;
        t.label = String(next);
      } else if (t._new && r && sameCreation(t, r)) {
        delete t._new;
        delete t._creator;
      }
      map[t.id] = t;
    });
    remote.tasks.forEach(function (r) {
      var current = map[r.id];
      map[r.id] = current ? mergeTask(current, r, baseline[r.id]) : clone(r);
    });

    var result = clone(remote);
    if (remote.schema === 3) {
      delete result.sections;
    } else {
      var sections = clone(remote.sections);
      var sectionIds = Object.create(null);
      sections.forEach(function (s) { sectionIds[s.id] = true; });
      local.sections.forEach(function (s) {
        if (!sectionIds[s.id]) {
          sections.push(clone(s));
          sectionIds[s.id] = true;
        }
      });
      result.sections = sections;
    }
    result.tasks = Object.keys(map).map(function (id) { return map[id]; })
      .sort(function (a, b) { return a.id - b.id; });
    result.updatedAt = Math.max(local.updatedAt || 0, remote.updatedAt || 0);
    return result;
  }

  /* ---------- GitHub contents API ---------- */

  function apiError(method, status) {
    var e = new Error(method + ' ' + status);
    e.status = status;
    return e;
  }
  function gh(epoch, method, path, body) {
    assertCurrent(epoch);
    return fetch('https://api.github.com/repos/' + cfg.repo + path, {
      method: method,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
      /* Stable URLs + no cache-buster so the browser can reuse the CORS preflight; no-store prevents stale reads. */
      headers: body ? {
        'Authorization': 'token ' + cfg.token,
        'Accept': 'application/vnd.github+json',
        'Content-Type': 'application/json'
      } : {
        'Authorization': 'token ' + cfg.token,
        'Accept': 'application/vnd.github+json'
      },
      body: body ? JSON.stringify(body) : undefined
    });
  }
  function contentPath() {
    return '/contents/' + cfg.path.split('/').map(encodeURIComponent).join('/');
  }
  async function getRemote(epoch) {
    var res = await gh(epoch, 'GET', contentPath() + '?ref=' + encodeURIComponent(cfg.branch));
    assertCurrent(epoch);
    if (res.status === 404) {
      /* A missing file is not evidence that this private repo is accessible. */
      var repoResponse = await gh(epoch, 'GET', '');
      assertCurrent(epoch);
      if (!repoResponse.ok) throw apiError('GET', repoResponse.status);
      return { doc: emptyDoc(), sha: null };
    }
    if (!res.ok) throw apiError('GET', res.status);
    var entry = await res.json();
    assertCurrent(epoch);
    // The blob identity covers the whole file. Avoid decoding, sorting, persisting
    // and rebuilding a clean board on each unchanged poll.
    if (entry.sha && entry.sha === meta.sha) {
      return { unchanged: true, sha: entry.sha };
    }
    var content = entry.content;
    if (!content && entry.size > 0) {
      var blobResponse = await gh(epoch, 'GET', '/git/blobs/' + entry.sha);
      assertCurrent(epoch);
      if (!blobResponse.ok) throw apiError('GET blob', blobResponse.status);
      var blob = await blobResponse.json();
      assertCurrent(epoch);
      content = blob.content;
    }
    return {
      doc: validateDoc(JSON.parse(b64decode(content))),
      sha: entry.sha
    };
  }
  function delay(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }
  function acknowledge(published) {
    var acknowledged = taskMap(published);
    doc.tasks.forEach(function (t) {
      var sent = acknowledged[t.id];
      if (t._new && sent &&
          t.createdAt === sent.createdAt && t.source === sent.source) {
        delete t._new;
        delete t._creator;
      }
    });
  }
  function sync(flushing) {
    if (local) {
      persist();
      return Promise.resolve();
    }
    if (demo) {
      setStatus('idle', 'Demo · not synced');
      return Promise.resolve();
    }
    if (!active || !cfg.token || (closing && flushing !== true)) return Promise.resolve();
    if (syncing) {
      again = true;
      return syncPromise;
    }
    syncing = true;
    syncPromise = runSync(generation);
    return syncPromise;
  }
  async function runSync(epoch) {
    if (!meta.lastSync || meta.dirty) setStatus('busy', 'Syncing…');
    try {
      var completed = false;
      for (var attempt = 0; attempt < 6; attempt++) {
        assertCurrent(epoch);
        var remote = await getRemote(epoch);
        assertCurrent(epoch);
        // Check the live dirty flag here, after all GET continuations. Even an
        // unchanged blob needs a write if the user acted while it was in flight.
        if (remote.unchanged && !meta.dirty && !storageError) {
          meta.lastSync = now();
          netFails = 0;
          setStatus('ok', relativeSync());
          return;
        }

        // With an unchanged baseline the live document already contains every
        // local edit. Skip even the merge and redraw in the usual save path.
        if (!remote.unchanged) {
          doc = meta.dirty ? merge(doc, remote.doc, meta.base) : clone(remote.doc);
          meta.base = clean(remote.doc);
          meta.sha = remote.sha;
          persist();
          render();
        }

        if (!meta.dirty) {
          completed = true;
          break;
        }

        /* This immutable snapshot, not the subsequently edited doc, is sent. */
        var published = clean(doc);
        published.updatedAt = Math.max(now(), published.updatedAt || 0);
        var body = {
          message: 'app edit [' + cfg.deviceId + ']',
          branch: cfg.branch,
          content: b64encode(JSON.stringify(published, null, 1))
        };
        if (remote.sha) body.sha = remote.sha;
        var response = await gh(epoch, 'PUT', contentPath(), body);
        assertCurrent(epoch);

        if (response.ok) {
          var result = await response.json();
          assertCurrent(epoch);
          if (!result || !result.content || !result.content.sha) throw apiError('PUT', response.status);
          // The SHA and baseline must advance together, only on acknowledgement.
          meta.base = published;
          meta.sha = result.content.sha;
          acknowledge(published);

          // Keep the live document. Any actions during PUT are still dirty
          // against the acknowledged snapshot and will be sent on the next pass.
          completed = true;
          break;
        }
        if (response.status === 409 || response.status === 422 ||
            response.status >= 500) {
          try { await response.text(); } catch (ignore) { /* drain so old Safari frees the connection */ }
          assertCurrent(epoch);
          if (attempt < 5) await delay(400 * (attempt + 1));
          assertCurrent(epoch);
          continue;
        }
        throw apiError('PUT', response.status);
      }
      if (!completed) throw new Error('Repeated sync conflicts');
      netFails = 0;
      meta.lastSync = now();
      persist();
      if (storageError) {
        setStatus('err', storageError);
      } else if (meta.dirty) {
        setStatus('busy', pending() + ' queued');
        again = true;
      } else {
        setStatus('ok', relativeSync());
      }
    } catch (err) {
      if (!isCurrent(epoch)) return;
      persist();
      if (storageError) {
        setStatus('err', storageError);
      } else if (err.code === 'SCHEMA_CHANGED') {
        setStatus('err', err.message);
      } else if (err.status === 401 || err.status === 403) {
        setStatus('err', 'Token rejected (' + err.status + ')');
      } else if (err.status === 404) {
        setStatus('err', 'Repo not found or token lacks access');
      } else {
        /* Network/CORS blip (GitHub occasionally 405s a preflight): retry soon with backoff. */
        netFails = Math.min(netFails + 1, 5); schedule(2000 * netFails);
        setStatus('err',
          (navigator.onLine === false ? 'Offline' : 'Sync failed') +
          (meta.dirty ? ' · edits queued' : ''));
      }
    } finally {
      if (isCurrent(epoch)) {
        syncing = false;
        syncPromise = null;
        if (again) {
          again = false;
          schedule(300);
        }
      }
    }
  }

  function schedule(ms) {
    if (!active || closing) return;
    clearTimeout(debounce);
    var epoch = generation;
    debounce = setTimeout(function () {
      if (isCurrent(epoch)) sync();
    }, ms == null ? 300 : ms);
  }
  function poll() {
    if (!active || closing) return;
    clearTimeout(pollTimer);
    var epoch = generation;
    pollTimer = setTimeout(function () {
      if (!isCurrent(epoch) || closing) return;
      if (!document.hidden) sync();
      poll();
    }, POLL_MS);
  }

  /* ---------- mutations ---------- */

  function byId(id) {
    id = Number(id);
    for (var i = 0; i < doc.tasks.length; i++) {
      if (doc.tasks[i].id === id) return doc.tasks[i];
    }
    return null;
  }
  function touch(t) {
    if (!active || closing) return;
    t.updatedAt = Math.max(now(), (t.updatedAt || 0) + 1);
    t.deviceId = cfg.deviceId;
    doc.updatedAt = Math.max(doc.updatedAt || 0, t.updatedAt);
    persist(t);
    render();
    if (syncing) again = true;
    if (!standalone) {
      if (!storageError) setStatus('busy', navigator.onLine === false ? 'Offline · queued' : 'Saving…');
      schedule();
    }
  }
  function addTask(raw, recipient, requirements) {
    if (!active || closing) return;
    raw = raw.trim();
    if (!raw) return;
    var max = NATIVE_MIN - 1;
    doc.tasks.forEach(function (t) {
      if (t.id >= NATIVE_MIN && t.id > max) max = t.id;
    });
    var ts = now();
    var task = {
      id: max + 1,
      label: String(max + 1),
      room: '',
      text: raw, action: raw, recipient: recipient, requirements: requirements,
      title: shortTitle(raw),
      titleAuto: true,
      detail: raw,
      note: '',
      tags: [],
      done: false,
      deleted: false,
      source: 'app',
      createdAt: ts,
      updatedAt: ts,
      deviceId: cfg.deviceId,
      _new: true,
      _creator: cfg.deviceId
    };
    if (doc.schema === 3) {
      task.who = { kind: 'me' };
      task.when = { kind: 'today' };
      task.kind = 'task';
      task.whoSince = ts;
    } else {
      task.section = 'today';
      task.owner = 'you';
      task.hidden = false;
    }
    doc.tasks.push(task);
    touch(task);
    return task;
  }
  function relativeSync() {
    var minutes = Math.max(0, Math.floor((now() - meta.lastSync) / 60000));
    if (!minutes) return 'Synced just now';
    if (minutes < 60) return 'Synced ' + minutes + ' min ago';
    var hours = Math.floor(minutes / 60);
    if (hours < 24) return 'Synced ' + hours + ' hr ago';
    return 'Synced ' + Math.floor(hours / 24) + ' days ago';
  }
  function refreshSyncTime() {
    clearTimeout(relativeTimer);
    if (!active) return;
    if (!demo && ui.status === 'ok' && meta.lastSync) setStatus('ok', relativeSync());
    relativeTimer = setTimeout(refreshSyncTime, 30000);
  }
  function setStatus(kind, message) {
    if (!active) return;
    ui.status = kind;
    ui.msg = message;
    var el = $('#sync');
    if (el) {
      el.className = 'sync ' + kind;
      el.textContent = message;
      el.title = !demo && meta.lastSync ? new Date(meta.lastSync).toLocaleString() : '';
    }
  }
  function toast(message, undo) {
    var el = $('#toast');
    if (!el) return;
    el.innerHTML = '<span>' + esc(message) + '</span>' +
      (undo ? ' <button type="button" class="btn small" id="toastUndo">Undo</button>' : '');
    el.className = 'toast show';
    clearTimeout(toast.timer);
    if (undo) $('#toastUndo').onclick = function () {
      if (!active || closing) return;
      clearTimeout(toast.timer);
      el.className = 'toast';
      el.innerHTML = '';
      undo();
    };
    toast.timer = setTimeout(function () {
      el.className = 'toast';
      el.innerHTML = '';
    }, undo ? 6000 : 3000);
  }
  // Collector provenance stays untouched. An explicitly accepted closure has
  // its own evidence, which travels with the lifecycle decision (or Undo).
  var lifecycle = ['done', 'doneAt', 'deleted', 'obsolete', 'obsoleteAt', 'closureEvidence'];
  function flags(t) {
    var values = {};
    lifecycle.forEach(function (key) { if (key in t) values[key] = t[key]; });
    // Older writers sometimes encoded obsolete in status. Other status
    // values are collector metadata and must survive a board action.
    if (t.status === 'obsolete') values.status = t.status;
    return values;
  }
  function applyFlags(t, values) {
    lifecycle.forEach(function (key) {
      if (key in values) t[key] = values[key];
      else delete t[key];
    });
    if (values.status === 'obsolete') t.status = values.status;
    else if (t.status === 'obsolete') delete t.status;
  }
  function resolveTask(id, action, proposal) {
    var t = byId(id);
    if (!active || closing || !t || !['done','obsolete','delete','restore'].includes(action)) return;
    if (proposal && (t.updatedAt !== proposal.version || t.done || t.deleted || t.obsolete ||
        t.status === 'obsolete' || !proposal.evidence.trim() || !['done','obsolete'].includes(action))) return;
    var prior = flags(t), created = t.createdAt;
    if (proposal) t.closureEvidence = proposal.evidence.trim();
    else delete t.closureEvidence;
    t.done = action === 'done';
    t.deleted = action === 'delete' || action === 'obsolete';
    if (t.done) t.doneAt = now(); else delete t.doneAt;
    if (action === 'obsolete') { t.obsolete = true; t.obsoleteAt = now(); }
    else { delete t.obsolete; delete t.obsoleteAt; }
    if (t.status === 'obsolete') delete t.status;
    var after = flags(t);
    if (equalValue(prior, after)) return;
    touch(t);
    toast({done:'Completed',obsolete:'Marked obsolete',delete:'Task deleted',restore:'Task restored'}[action], function () {
      var current = byId(id);
      if (!current || current.createdAt !== created || !equalValue(flags(current), after))
        return toast('This task changed. Check its current status.');
      applyFlags(current, prior);
      touch(current);
    });
    return true;
  }
  function reschedule(id, action, date, name) {
    var t = byId(id);
    if (!active || closing || !t || t.done || t.deleted || t.obsolete || t.status === 'obsolete') return;
    if (doc.schema === 3) {
      t.when = date ? {kind:'date', date:date} : {kind:'next'};
      t.whenManual = true;
      if (action === 'waiting' && (!t.who || t.who.kind !== 'waiting' || t.who.name !== name)) {
        t.who = {kind:'waiting', name:name};
        t.whoSince = now();
      }
    } else {
      t.hidden = !!date;
      if (date) t.hideUntilDate = date; else delete t.hideUntilDate;
      delete t.hideUntil;
      t.section = 'followups';
      t.sectionManual = true;
      if (action === 'waiting') t.owner = 'waiting:' + name;
    }
    touch(t);
  }
  function renderShell() {
    if (board) board.destroy();
    board = window.mountBoard($('#app'), {
      demo:demo, local:local, resolve:resolveTask, reschedule:reschedule, add:addTask, reset:resetDemo, sync:sync,
      task:byId, tasks:function () { return doc.tasks; }
    });
    refreshSyncTime();
  }
  function render() { if (board && active && !closing) board.refresh(); }

  function clearPlaintext() {
    localStorage.removeItem(DOC_KEY);
    localStorage.removeItem(OLD_META_KEY);
    localStorage.removeItem(UI_KEY);
  }
  // Keep the working document and the acknowledged baseline atomic without
  // storing two copies of every task. A numeric entry refers to the identical
  // working row. A differing or missing row keeps the full acknowledged record.
  // Baseline order, schema, sections and arbitrary extra fields are preserved.
  var packedByDoc = new WeakMap();
  function packedBaseline() {
    var cached = packedByDoc.get(doc);
    if (cached && cached.base === meta.base) return cached.packed;
    var current = taskMap(doc), index = Object.create(null);
    var rows = meta.base.tasks.map(function (row, i) {
      index[row.id] = i;
      var live = current[row.id];
      if (live && (JSON.stringify(live) === JSON.stringify(row) || equalValue(live, row)))
        return row.id;
      return row;
    });
    var packed = Object.assign({}, meta.base, { tasks: rows });
    packedByDoc.set(doc, { base: meta.base, packed: packed, index: index });
    return packed;
  }
  function detachBaselineRow(id) {
    // All in-place board edits go through touch(). Changing document or
    // baseline identity on sync automatically rebuilds the index instead.
    var cached = packedByDoc.get(doc);
    if (!cached || cached.base !== meta.base) return;
    var index = cached.index[id];
    if (index !== undefined) cached.packed.tasks[index] = meta.base.tasks[index];
  }
  function cachedSession() {
    return {
      repo: cfg.repo, path: cfg.path, branch: cfg.branch, doc: doc,
      baselineFormat: 1, meta: Object.assign({}, meta, { base: packedBaseline() }),
      inbox: legacy.inbox, inboxMeta: legacy.inboxMeta
    };
  }
  function snapshot() {
    var records = {};
    records[DOC_KEY] = JSON.stringify(cachedSession());
    return records;
  }
  function unpackSession(records) {
    var stored = JSON.parse(records[DOC_KEY]);
    var working = validateDoc(stored.doc || stored);
    var saved = stored.meta || freshMeta();
    if (!stored.doc && records[OLD_META_KEY]) {
      saved.lastSync = JSON.parse(records[OLD_META_KEY]).lastSync || 0;
    }
    if (stored.doc && stored.baselineFormat !== undefined) {
      if (stored.baselineFormat !== 1 || !saved.base || !Array.isArray(saved.base.tasks))
        throw new Error('Invalid task baseline');
      var current = taskMap(working);
      saved.base.tasks = saved.base.tasks.map(function (row) {
        if (typeof row !== 'number') return row;
        if (!current[row]) throw new Error('Missing task baseline reference');
        // Never share mutable task objects between editable state and baseline.
        return clone(current[row]);
      });
    }
    saved.base = saved.base ? validateDoc(saved.base) : emptyDoc();
    return {
      doc: working, meta: saved,
      legacy: { inbox: stored.inbox, inboxMeta: stored.inboxMeta }
    };
  }
  function restore(records) {
    if (!records || !records[DOC_KEY]) return;
    var session = unpackSession(records);
    doc = session.doc;
    meta = session.meta;
    legacy = session.legacy;
    // Older caches could record a new baseline with a stale SHA after a malformed
    // PUT response. Only trust pairs verified in the current session.
    meta.sha = null;
    updateDirty();
  }
  function prepare() {
    if (standalone) return Promise.resolve();
    if (prepared) return prepared;
    prepared = prepareCache().catch(function (error) {
      prepared = null;
      throw error;
    });
    return prepared;
  }
  async function prepareCache() {
    if (credentialCleanupFailed) {
      throw new Error('Browser storage prevented removal of the old connection. Unlock is blocked.');
    }
    var raw, oldMeta;
    try {
      raw = localStorage.getItem(DOC_KEY);
      oldMeta = localStorage.getItem(OLD_META_KEY);
      localStorage.removeItem(UI_KEY);
    } catch (error) {
      throw new Error('Browser storage is inaccessible. Existing offline edits cannot be protected.');
    }
    if (!raw && !oldMeta) return;
    try {
      var stored = raw ? JSON.parse(raw) : {};
      var repository = stored.repo || cfg.repo || 'TunaIssaCoding/tasks-data';
      var parts = repository.split('/');
      var location = {
        owner: parts[0], repo: parts[1],
        path: stored.path || cfg.path || 'tasks.json',
        branch: stored.branch || cfg.branch || 'main'
      };
      var records = {};
      if (raw) records[DOC_KEY] = raw;
      if (oldMeta) records[OLD_META_KEY] = oldMeta;
      var cache = await cacheModule();
      await cache.savePending(location, records);
      clearPlaintext();
    } catch (error) {
      throw new Error('Offline edits could not be encrypted. The original cache is preserved; unlock is blocked.');
    }
  }

  var wired = false;
  async function start(payload) {
    if (standalone) return startStandalone();
    if (lockPromise) await lockPromise;
    if (active) throw new Error('Lock the current task session before opening another.');
    var epoch = ++generation;
    await prepare();
    if (epoch !== generation) throw new Error('Task session ended');
    var location = {
      owner: payload.owner, repo: payload.repo, path: payload.path, branch: payload.branch
    };
    var records = null;
    cacheUnavailable = false;
    try {
      var cache = await cacheModule();
      records = await cache.loadPending(location);
    } catch (error) {
      if (error.code !== 'PENDING_UNAVAILABLE') throw error;
      cacheUnavailable = true;
    }
    if (epoch !== generation) throw new Error('Task session ended');
    cfg = {
      token: payload.token, repo: payload.owner + '/' + payload.repo,
      path: payload.path, branch: payload.branch, deviceId: cfg.deviceId
    };
    doc = emptyDoc();
    meta = freshMeta();
    legacy = {};
    ui = freshUi();
    try {
      restore(records);
    } catch (error) {
      delete cfg.token;
      doc = emptyDoc();
      meta = freshMeta();
      legacy = {};
      throw new Error('Offline task edits could not be restored. The encrypted cache is preserved.');
    }
    controller = new AbortController();
    active = true;
    closing = false;
    netFails = 0;
    storageError = '';
    try {
      save(CFG_KEY, {
        repo: cfg.repo, path: cfg.path, branch: cfg.branch, deviceId: cfg.deviceId
      });
    } catch (ignored) {}
    persist();
    $('#app').inert = false;
    renderShell();
    render();
    sync();
    poll();
    if (!wired) {
      wired = true;
      document.addEventListener('visibilitychange', function () {
        if (active && !document.hidden) sync();
      });
      window.addEventListener('online', function () { sync(); });
      window.addEventListener('focus', function () { schedule(100); });
    }
  }

  function lock() {
    if (standalone) { window.location.href = './?board=vault'; return Promise.resolve(); }
    if (lockPromise) return lockPromise;
    if (!active) {
      generation += 1;
      return Promise.resolve();
    }
    lockPromise = finishLock().finally(function () { lockPromise = null; });
    return lockPromise;
  }
  async function finishLock() {

    closing = true;
    $('#app').inert = true;
    clearTimeout(pollTimer);
    clearTimeout(debounce);
    clearTimeout(relativeTimer);

    persist();
    var timer;
    try {
      await Promise.race([
        sync(true),
        new Promise(function (resolve) { timer = setTimeout(resolve, 1500); })
      ]);
      clearTimeout(timer);
      // Retire the entire network generation before snapshotting. An ignored
      // abort or delayed response cannot alter this snapshot or a later session.
      generation += 1;
      controller.abort();
      controller = new AbortController();
      syncing = false;
      syncPromise = null;
      again = false;
      updateDirty();
      var cache = await cacheModule();
      try {
        if (cacheUnavailable) {
          var recovered = await cache.loadPending(scope());
          if (recovered && recovered[DOC_KEY]) {
            var saved = unpackSession(recovered);
            doc = merge(saved.doc, doc, saved.meta.base);
            legacy = saved.legacy;
            updateDirty();
            persist();
          }
          cacheUnavailable = false;
        }
        await cache.savePending(scope(), snapshot());
      } catch (error) {
        // A genuinely ephemeral session may lock without a cache only when
        // GitHub has acknowledged every edit. Never discard dirty memory.
        if (!cacheUnavailable || meta.dirty || error.code !== 'PENDING_UNAVAILABLE') throw error;
      }
      clearPlaintext();
    } catch (error) {
      clearTimeout(timer);
      closing = false;
      persist();
      render();
      $('#app').inert = false;
      setStatus('err', 'Could not protect offline edits. Tasks remains unlocked; retry after storage is available.');
      poll();
      refreshSyncTime();
      throw new Error('Could not protect offline edits. Tasks remains unlocked.');
    }
    active = false;
    closing = false;
    controller.abort();
    controller = null;
    delete cfg.token;
    doc = emptyDoc();
    meta = freshMeta();
    legacy = {};
    document.title = 'Tasks';
    ui = freshUi();

    storageError = '';
    clearTimeout(toast.timer);
    if (board) board.destroy();
    board = null;
    $('#app').innerHTML = '';
    $('#app').inert = false;
  }

  function startStandalone() {
    if (!standalone || active) return;
    var stored = load(DOC_KEY, null);
    doc = stored && stored.doc ? validateDoc(stored.doc) :
      demo ? validateDoc(window.TasksDemoFixtures()) : {schema:3, tasks:[], updatedAt:0};
    meta = freshMeta();
    if (demo) meta.base = clone(doc);
    legacy = {};
    ui = freshUi();
    active = true;
    if (demo) { cfg.repo = 'demo/fictional'; cfg.path = 'tasks.json'; cfg.branch = 'local'; }
    try {
      if (local) save('tasks-local:v1:enabled', true);
      save(CFG_KEY, { deviceId: cfg.deviceId });
    } catch (ignore) {}
    document.body.className = document.body.className.replace(/\s*auth-blocked/g, '');
    $('#lock-screen').hidden = true;
    $('#setup-screen').hidden = true;
    $('#app').inert = false;
    renderShell(); render(); sync();
  }
  function resetDemo() {
    var previous = clone(doc);

    doc = validateDoc(window.TasksDemoFixtures());
    legacy = {};
    ui = freshUi();
    persist(); renderShell(); render(); sync();
    toast('Demo reset', function () {
      doc = previous;
      persist(); render();
    });
  }
  window.TasksApp = { prepare: prepare, start: start, lock: lock, demo: demo, local: local, startStandalone: startStandalone };
  window.__tasks = {
    sync: sync,
    state: function () {
      return clone({ doc: doc, meta: meta, ui: ui, active: active });
    }
  };
})();
