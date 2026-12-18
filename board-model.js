// One projection for the board, search and reminders. Never mutate the synced record.
(function () {
  'use strict';

  const DAY = 86400000;
  const LAST = Number.MAX_SAFE_INTEGER;
  const SELF = /^(you|me|tuna|patrick)$/i;
  const shortDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
  const fullDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const clean = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  const join = value => Array.isArray(value) ? value.map(clean).filter(Boolean).join(', ') : clean(value);

  function dayStart(value) {
    const date = new Date(value);
    return date.setHours(0, 0, 0, 0);
  }

  // A calendar date belongs to the reader's local day, even west of UTC.
  function calendar(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return 0;
    const d = new Date(value + 'T00:00:00');
    return d.getMonth() + 1 === +value.slice(5, 7) && d.getDate() === +value.slice(8) ? +d : 0;
  }

  function timestamp(value) {
    if (typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))) {
      return Number.isFinite(new Date(+value).getTime()) && +value > 0 ? +value : 0;
    }
    if (typeof value !== 'string' || !calendar(value.slice(0, 10))) return 0;
    return value.length === 10 ? calendar(value) : Date.parse(value) || 0;
  }

  function timing(task) {
    // Ignore subsequent edits and changes of owner. A same-day creation timestamp
    // is more precise than an imported day. Otherwise use two local calendar days.
    const source = timestamp(task.loggedAt) ? task.loggedAt : task.logged;
    const created = timestamp(task.createdAt);
    let logged = timestamp(source);
    if (logged && calendar(source)) {
      if (!created || dayStart(created) !== logged) {
        const limit = new Date(logged);
        return { logged, staleAt: limit.setDate(limit.getDate() + 2) };
      }
      logged = created;
    }
    logged ||= created;
    return { logged, staleAt: logged ? logged + 2 * DAY : 0 };
  }

  // Read old records without changing the distinction between a wake date and a deadline.
  function schedule(t) {
    if (t.when?.kind) return t.when;
    if (t.hidden) return t.hideUntilDate ? {kind: 'date', date: t.hideUntilDate} : {kind: 'event', event: t.hideUntil};
    if (t.section === 'triggers') return {kind: 'event', event: t.trigger};
    return {kind: t.section === 'longterm' ? 'later' : t.section === 'today' ? 'today' : 'next'};
  }

  function assignee(t) {
    const old = /^(waiting|chase):(.+)$/i.exec(clean(t.owner));
    const kind = t.who?.kind || old?.[1].toLowerCase() || 'me';
    const name = clean(t.who?.name || old?.[2]);
    if (kind === 'chase' && SELF.test(name)) return {kind: 'me', name: ''};
    return {kind, name};
  }

  // The teammate owns the deliverable. The reader owns the next contact.
  function followUpTitle(title, name) {
    const words = value => ' ' + value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';
    const mentions = name && words(title).includes(words(name));
    const direct = /^(?:follow[- ]up|chase|nudge|remind|ask|check (?:in )?with|ping|contact)\b/i;
    if (direct.test(title) && (mentions || !name)) return title;
    if (name && !mentions && /^ask (?:for|about|whether|if|to)\b/i.test(title)) {
      return 'Ask ' + name + title.slice(3);
    }
    const start = 'Follow up' + (name && !mentions ? ' with ' + name : '');
    if (/^follow[- ]up (?:on|about|for)\b/i.test(title)) return start + title.slice(9);
    return start + ' · ' + title;
  }

  function copy(t) {
    const action = clean(t.action);
    if (action) {
      // The collector already separated the handoff from its evidence. Do
      // not reintroduce raw fields here. Keep distinct requirement lines.
      const requirements = Array.isArray(t.requirements) ? t.requirements : [t.requirements];
      const lines = requirements.flatMap(value => typeof value === 'string' ? value.split(/\r?\n/) : [])
        .map(clean).filter(line => line && line !== action);
      return {title: action, detail: [...new Set(lines)].join('\n')};
    }

    return legacyCopy(t);
  }

  // Older imports mix the promise, its evidence and subsequent updates. Work
  // only on display strings. Keep ambiguous dates, links and instructions.
  function legacyCopy(t) {
    const room = clean(t.room);
    const key = text => clean(text).toLowerCase().replace(/[. …]+$/, '');
    const evidence = new Set([t.sourceQuote, t.sourceLabel, t.sourceRef, room, 'From ' + room].map(key));
    const quote = clean(t.sourceQuote);
    const links = new Set();
    const url = /https?:\/\/[^\s<>"“”]+/gi;
    const clock = /\b\d{1,2}:\d{2}\b/;
    const citation = /\b(?:msg(?:s| id)?|message(?:s| id)?|transcript|source|call notes|chat log)\b\s*[:#,]?\s*\d+|\b(?:notes, .{0,100}\bcall|call notes,|transcript,|source:)/i;
    const schedule = /\b(?:due|deadline|by|before|after|start|ends?|meet|book|scheduled|slot|noon|today|tomorrow|am|pm)\b/i;
    // An import can end halfway through a citation, or contain nested
    // parentheses. Scan once and inspect each outer span before dropping it.
    function citations(text) {
      let depth = 0, start = 0, cursor = 0, out = '';
      for (let i = 0; i <= text.length; i++) {
        if (text[i] === '(') {
          if (!depth) start = i;
          depth++;
        }
        if (!depth) continue;
        if (i < text.length) {
          if (text[i] !== ')') continue;
          depth--;
          if (depth) continue;
        }
        const body = text.slice(start + 1, i);
        const timed = clock.test(body);
        const context = text.slice(Math.max(0, start - 55), start);
        const appointment = /\b(?:meet(?:ing)?|call|book|attend|join|schedule|slot|deadline|due|by|before|after|at)\b/i.test(context);
        const attributed = /["“‘']|\b(?:msg|room|chat|said|wrote|asked|you)\b|https?:\/\//i.test(body)
          || /^(?:[\p{L}@_-]+\s+)+(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+\d{1,2}:\d{2}/iu.test(body)
          || (room && key(body).includes(key(room)));
        const reported = /[: ]["“‘']/.test(body) || /\b(?:said|wrote|asked|confirmed)\b/i.test(body);
        if (citation.test(body) || (timed && (reported || (attributed && !appointment && !schedule.test(body))))) {
          out += text.slice(cursor, start) + ' ';
          cursor = i + 1;
        }
      }
      return out + text.slice(cursor);
    }
    function prose(value) {
      let s = clean(value).replace(/^\[?(?:[LI]?\d+)\]?\.\s+/, '');
      if (room && s.toLowerCase().startsWith(room.toLowerCase() + ': ')) s = s.slice(room.length + 2);
      if (evidence.has(key(s))) return '';
      if (t.sourceRef) s = s.replace(url, link => link.replace(/[.,;:!?\])]+$/, '') === t.sourceRef ? '' : link);
      s = s.replace(/\[(?:(?:owner|logged|trigger|closed|source|room|ref|quote):|hide[- ]until\b|HANDLED\b)[^\]]*\]/gi, '')
        .replace(/(?:^|[.;|–—]\s+)(?:source(?: quote| room| ref)?|evidence|transcript|logged|room|quote|ref):\s+.*$/i, '')
        .replace(/^From (?:a|the|.{1,100}) call(?: notes)?(?: on [\w ,\/-]+| with [^.:]+)?[.:;]\s*/i, '')
        .replace(/^[^:!?]{1,100}\bcall on \d{1,2} [a-z]{3,9}(?: \d{4})?:\s*/i, '')
        .replace(/\s*\(#\d+\)\s*$/, '');
      // Keep useful destinations even when wrapped in a discarded citation.
      for (const link of s.match(url) || []) {
        const href = link.replace(/[.,;:!?\])]+$/, '');
        if (href !== t.sourceRef && !/^https?:\/\/(?:t\.me|telegram\.me)\/(?:c\/)?[^/]+\/\d+/i.test(href)) links.add(href);
      }
      s = citations(s)
        .replace(/(^|[.;]\s+)(?:you|[\p{L}@_-]+\s+\d{1,2}:\d{2})\s*:\s*(?:"[^"]*"|“[^”]*”|'[^']*'|‘[^’]*’)\s*(?:\(\d{1,2}:\d{2}\))?/giu, '$1');
      if (quote && s.includes(quote)) {
        for (const [left, right] of [['“','”'], ['‘','’'], ['"','"'], ["'","'"]]) {
          s = s.replaceAll(left + quote + right, '');
        }
        if (quote.length >= 12) s = s.replaceAll(quote, '');
      }
      s = clean(s).replace(/(^|[.;]\s+)[\p{L}@_-]+:\s*(?=[.;]|$)/gu, '$1')
        .replace(/([.;])\s+[.;]+(?=\s|$)/g, '$1').replace(/\s+([,;.])/g, '$1').replace(/^[,;:.\s–—]+|[,;:\s–—]+$/g, '');
      return evidence.has(key(s)) ? '' : s;
    }

    const lines = value => String(value || '').split(/\r?\n/).map(prose).filter(Boolean);
    const titles = lines(t.title);
    const details = [...titles.slice(1), ...lines(t.text), ...lines(t.detail), ...lines(t.note), ...lines(join(t.requirements))];
    let heading = titles[0] || details.shift() || 'Unspecified task';
    // Complete a truncated auto-title from the first sentence only. Keep
    // subsequent instructions in the body and respect manually written titles.
    for (const value of details) {
      const first = value.split(/(?<=[.!?])\s+|;\s+|\s+(?=https?:\/\/)/, 1)[0];
      if (t.titleAuto !== false && first.length <= 112 && key(first).startsWith(key(heading) + ' ')) heading = first;
    }
    const extra = [];
    const prefix = key(heading);
    const extendsLine = (a, b) => a.startsWith(b + ' ') || a.startsWith(b + '. ');
    for (let value of details) {
      if (key(value) === prefix || prefix.startsWith(key(value) + ' ')) continue;
      if (value.toLowerCase().startsWith(prefix) && /^[.;:,\s]/.test(value.slice(prefix.length))) {
        value = value.slice(prefix.length).replace(/^[.;:,\s]+/, '');
      }
      const k = key(value);
      if (!k || extra.some(line => key(line) === k || extendsLine(key(line), k))) continue;
      const cut = extra.findIndex(line => extendsLine(k, key(line)));
      if (cut >= 0) extra[cut] = value;
      else extra.push(value);
    }
    const visible = [heading, ...extra].join('\n');
    for (const link of links) if (!visible.includes(link)) extra.push(link);
    return {title: heading, detail: extra.join('\n')};
  }

  function describe(t, nowMs = Date.now()) {
    const today = dayStart(nowMs);
    const date = ms => (new Date(ms).getFullYear() === new Date(today).getFullYear() ? shortDate : fullDate).format(ms);
    const who = assignee(t);
    const plan = schedule(t);
    const wake = plan.kind === 'date' ? calendar(plan.date) : 0;
    const due = calendar(t.dueDate);
    const {logged, staleAt} = timing(t);
    const doneAt = timestamp(t.doneAt);
    const recheck = who.kind === 'waiting' && wake > 0 && wake <= today;
    const deferred = plan.kind === 'later' && (t.whenManual || t.sectionManual);
    const held = wake > today || plan.kind === 'event' || deferred;
    let group;
    if (t.obsolete || t.status === 'obsolete') group = 'obsolete';
    else if (t.deleted) group = 'deleted';
    else if (t.done) group = 'done';
    else if (t.kind === 'idea' || (!t.kind && t.section === 'ideas')) group = 'ideas';
    else if (due && due <= today) group = 'urgent';
    else if (who.kind === 'waiting' && !recheck) group = 'waiting';
    else if (held) group = 'scheduled';
    else if (staleAt && nowMs >= staleAt) group = 'stale';
    else group = plan.kind === 'later' && !due ? 'scheduled' : 'ready';

    const stale = group === 'stale' || (group === 'urgent' && !!staleAt && nowMs >= staleAt);
    const labels = [];
    if (plan.kind === 'event') {
      const event = clean(plan.event);
      labels.push(event && event !== 'Trigger not named' ? 'After ' + event : 'Waiting for a trigger');
    } else if (who.kind === 'waiting' && wake) {
      labels.push(wake > today ? 'Recheck ' + date(wake) : wake === today ? 'Recheck today' : 'Recheck');
    } else if (wake > today) labels.push('From ' + date(wake));
    else if (plan.kind === 'later' && group === 'scheduled') labels.push('Later');
    if (due && !['done', 'obsolete', 'deleted'].includes(group)) {
      labels.push(due === today ? 'Due today' : (due < today ? 'Overdue · ' : 'Due ') + date(due));
    }
    // Sort the oldest actionable promise first. An explicit deadline takes
    // precedence among fresh work. A "today" queue placement is never a deadline.
    let rank = logged || LAST;
    if (group === 'urgent') rank = due;
    if (group === 'ready') rank = due || (plan.kind === 'today' ? LAST - 1 : LAST);
    if (group === 'scheduled') rank = wake || (plan.kind === 'event' ? LAST - 1 : LAST);
    if (group === 'waiting') rank = wake || LAST;
    if (group === 'done' || group === 'obsolete') rank = -(doneAt || timestamp(t.obsoleteAt) || timestamp(t.updatedAt));
    const named = clean(t.ownerName);
    const contact = who.name || named;
    const owner = who.kind === 'waiting' || who.kind === 'chase' ? contact || 'Someone else'
      : !named || SELF.test(named) ? 'You' : named;
    const followUp = who.kind === 'chase' || recheck;
    const display = copy(t);
    if (followUp) display.title = followUpTitle(display.title, contact);
    return {id: t.id, ...display, owner, followUp, recipient: join(t.recipient), when: labels.join(' · '),
      stale, group, rank, logged, staleAt, doneAt, due};
  }

  function compare(a, b) {
    return (a.rank - b.rank) || ((a.logged || LAST) - (b.logged || LAST)) || (a.id - b.id);
  }

  function articleSource(value) {
    if (!value || value.length > 2048 || /[\s\\\u0000-\u001f\u007f]/.test(value) || !/^https?:\/\//i.test(value)) return '';
    try {
      const url = new URL(value);
      // A receiver cannot attest that a page is public. Reject credentials
      // and obvious intranet URLs without fetching anything.
      const host = url.hostname.replace(/\.$/, '');
      if (url.username || url.password || !host.includes('.') ||
          /^(?:\d+\.){3}\d+$/.test(host) || /\.(?:localhost|local|internal|test|invalid)$/.test(host)) return '';
      return url.href;
    } catch { return ''; }
  }

  function readingDraft(hash) {
    if (hash === '#new') return {title:'', source:''};
    if (!hash.startsWith('#new?') || hash.length > 12000) return null;
    const values = new Map();
    try {
      for (const pair of hash.slice(5).split('&')) {
        const match = /^(title|source)=([^&]*)$/.exec(pair);
        if (!match || values.has(match[1])) return null;
        values.set(match[1], decodeURIComponent(match[2].replace(/\+/g, ' ')));
      }
    } catch { return null; }
    const title = clean(values.get('title'));
    if (!title || title.length > 500) return null;
    return {title, source:articleSource(values.get('source'))};
  }

  function captureReadiness(action, recipient, requirements) {
    if (!clean(action)) return 'Name the action before saving.';
    if (!clean(recipient) && !clean(requirements)) return 'Ready to save. Add a recipient or requirements only if they matter.';
    if (!clean(recipient)) return 'Ready to save. If someone is expecting this, name them.';
    if (!clean(requirements)) return 'Ready to save. If anything is needed for delivery, note it.';
    return 'Ready to save.';
  }

  const model = {describe, compare, readingDraft, articleSource, captureReadiness};
  if (typeof window !== 'undefined') window.BoardModel = model;
  if (typeof module !== 'undefined') module.exports = model;
})();
