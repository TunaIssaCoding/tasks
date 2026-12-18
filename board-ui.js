// The board only reads the public-facing projection. Private evidence never enters the DOM.
(function () {
  'use strict';
  const model = window.BoardModel;
  const tabs = {
    mine: ['My move', 'urgent', 'stale', 'ready'],
    waiting: ['Waiting', 'waiting'],
    later: ['Later', 'scheduled', 'ideas'],
    history: ['History', 'done', 'obsolete', 'deleted']
  };
  const headings = {
    urgent: 'Deadlines', stale: 'Needs attention', ready: 'Up next', waiting: 'Waiting on others',
    scheduled: 'Scheduled', ideas: 'Ideas', done: 'Completed', obsolete: 'Obsolete', deleted: 'Deleted'
  };
  const empty = {mine:'Nothing needs your attention right now.', waiting:'Nothing waiting on someone else.',
    later:'No scheduled work or ideas.', history:'No closed tasks yet.'};
  const paths = {
    search:'<circle cx="10.5" cy="10.5" r="6.7"/><path d="m16 16 5 5"/>',
    plus:'<path d="M12 5v14M5 12h14"/>', close:'<path d="m6 6 12 12M18 6 6 18"/>',
    dots:'<path stroke-width="3.3" d="M5 12h.01M12 12h.01M19 12h.01"/>',
    check:'<path d="m5 12 4.3 4.4L19 6.7"/>', arrow:'<path d="M3 12h17m-6-6 6 6-6 6"/>',
    clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    back:'<path d="m8 5-5 5 5 5M4 10h10a6 6 0 0 1 0 12"/>'
  };
  const icon = name => '<svg aria-hidden="true" viewBox="0 0 24 24">' + paths[name] + '</svg>';
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const closed = r => ['done','obsolete','deleted'].includes(r.group);
  const words = s => s.toLocaleLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'');
  function linked(text) {
    return text.split(/(https?:\/\/[^\s<>"']+)/ig).map((part,i) => {
      if (!(i % 2)) return esc(part);
      const url = part.replace(/[.,;!?]+$/, '').replace(/\)$/, m => part.includes('(') ? m : '');
      return '<a href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">'+esc(url)+'</a>'+esc(part.slice(url.length));
    }).join('');
  }
  const tool = (action, name, glyph) => '<button class="tool" data-do="'+action+'" title="'+name+'" aria-label="'+name+'">'+icon(glyph)+'</button>';
  const dateLabel = new Intl.DateTimeFormat('en-GB',{weekday:'long',day:'numeric',month:'long'});
  const historyDate = new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric'});
  window.mountBoard = function (root, api) {
    let tab = 'mine', query = '', showDeleted = false, timer, selected = null, limits = {}, oldest = false;
    let rows = [], byId = new Map(), lastHtml = '', lastDay = '', nextChange = 0;
    // Local actions touch one record. Reuse other descriptions until a date
    // boundary, a new version, or a remote replacement invalidates them.
    const projections = new WeakMap();
    const $ = s => root.querySelector(s);
    const events = new AbortController();
    const listen = (el, name, fn) => el.addEventListener(name, fn, {signal:events.signal});
    root.innerHTML = `
      <header class="toolbar">
        <h1><img src="icon.svg" alt="">Tasks</h1><span id="date"></span>
        <div class="tools">${tool('search','Search tasks (/)','search')}${tool('add','Add a task','plus')}
          <button class="tool" id="more" data-do="menu" aria-label="Board options" aria-expanded="false" aria-controls="options">${icon('dots')}</button>
          <div id="options" hidden>
            <button id="sync" data-do="sync" title="Sync now"></button>
            <button data-do="help">How it works</button><button data-tasks-settings>Settings</button>
            ${api.demo ? '<button data-do="reset">Reset demo</button><a href="./">Leave demo</a>' : '<button data-tasks-lock>Lock</button>'}
          </div>
        </div>
      </header>
      ${api.demo ? '<div class="demo">Demo · Fictional tasks <a href="./">Open my board</a></div>' : ''}
      <button id="warning" data-do="sync" hidden></button>
      <nav aria-label="Task lists">${Object.entries(tabs).map(([key,[label]]) => '<button data-tab="'+key+'">'+label+'<span></span></button>').join('')}</nav>
      <div id="find" hidden><input type="search" id="q" autocomplete="off" placeholder="Search actions, people and requirements" aria-label="Search across lists">${tool('clear','Close search','close')}</div>
      <main id="list" tabindex="-1" aria-label="Tasks"></main>
      <div id="toast" class="toast" role="status"></div>
      <dialog id="sheet" aria-labelledby="sheet-title"></dialog>`;
    const sheet = $('#sheet'), list = $('#list'), input = $('#q');
    const sync = $('#sync');
    const status = new MutationObserver(() => {
      const warn = sync.classList.contains('err') || /queued/i.test(sync.textContent);
      $('#warning').hidden = !warn;
      $('#warning').textContent = warn ? sync.textContent + ' · Retry' : '';
    });
    status.observe(sync,{childList:true,attributes:true});
    function menu(open) {
      $('#options').hidden = !open;
      $('#more').setAttribute('aria-expanded',String(open));
    }
    function search(open) {
      $('#find').hidden = !open;
      if (open) input.focus();
      else { query = input.value = ''; limits = {}; paint(); $('[data-do="search"]').focus(); }
    }
    function row(r) {
      const finished = closed(r);
      const owner = r.owner && !r.followUp && (r.owner !== 'You' || r.group === 'waiting') ? 'Owner · '+esc(r.owner) : '';
      const namedInAction = r.recipient && r.title.toLocaleLowerCase().includes(r.recipient.toLocaleLowerCase());
      const to = r.recipient && !namedInAction ? '<span class="to">'+icon('arrow')+'<span class="sr">Deliver to </span>'+esc(r.recipient)+'</span>' : '';
      const time = finished ? (r.group === 'done' && r.doneAt ? historyDate.format(r.doneAt) : '') : esc(r.when);
      const meta = [owner,to].filter(Boolean).map(x=>'<span>'+x+'</span>').join('');
      const action = finished ? 'restore' : 'done';
      const verb = finished ? 'Restore' : 'Complete';
      return `<li data-id="${r.id}">
        <button class="tick ${finished?'restore':''}" data-do="${action}" aria-label="${verb} ${esc(r.title)}" title="${verb}"><span>${icon(finished?'back':'check')}</span></button>
        <button class="summary" data-do="open" aria-haspopup="dialog">
          <span class="title">${esc(r.title)}</span>
          ${r.detail ? '<span class="detail">'+esc(r.detail)+'</span>' : ''}
          ${meta?'<span class="people">'+meta+'</span>':''}
        </button>
        <div class="edge">${time?'<span class="when">'+time+'</span>':''}${r.stale && r.group !== 'stale'?'<span class="aged">48h+</span>':''}</div>
        ${tool('open','Task options for '+esc(r.title),'dots')}
      </li>`;
    }
    function paint() {
      const terms = words(query.trim()).split(/\s+/).filter(Boolean);
      const groups = Object.fromEntries(Object.keys(headings).map(k=>[k,[]]));
      for (const r of rows) groups[r.group].push(r);
      for (const [key,[label,...keys]] of Object.entries(tabs)) {
        const el = $('[data-tab="'+key+'"]');
        const count = keys.reduce((n,k)=>n+groups[k].length,0);
        el.lastElementChild.textContent = key === 'history' || !count ? '' : count;
        if (!terms.length && tab === key) el.setAttribute('aria-current','page');
        else el.removeAttribute('aria-current');
      }
      const staleCount = groups.stale.length + groups.urgent.filter(r=>r.stale).length;
      $('[data-tab="mine"]').classList.toggle('attention',!!staleCount);
      document.title = (staleCount ? '('+staleCount+') ' : '')+'Tasks';
      // Cap each section independently. A large inherited backlog must never push
      // all fresh work, partner follow-ups or obsolete history out of reach.
      let total = 0, html = '';
      const keys = terms.length ? Object.keys(headings) : tabs[tab].slice(1);
      const labels = {...headings};
      if (groups.stale.length > 6 && groups.stale.some(r=>r.followUp)) {
        groups.follow = groups.stale.filter(r=>r.followUp);
        groups.stale = groups.stale.filter(r=>!r.followUp);
        labels.follow = 'Follow up';
        if (keys.includes('ready')) keys.splice(keys.indexOf('ready')+1,0,'follow');
      }
      if (!terms.length && tab === 'mine' && staleCount >= 3) {
        const triageItems = [...groups.urgent.filter(r=>r.stale), ...groups.stale, ...(groups.follow||[])];
        const first = triageItems[0];
        if (first) {
          html += `<details class="triage-bar"><summary><span>${staleCount} tasks open 48h+ · review when ready</span></summary><div class="triage-body" data-id="${first.id}"><p class="triage-title">${esc(first.title)}</p><p class="triage-meta">${esc(first.owner)}${first.when ? ' · ' + esc(first.when) : ''}</p><div class="triage-actions"><button data-do="done">Mark done</button><button data-do="obsolete">Mark obsolete</button><button data-do="open">Open details</button></div></div></details>`;
        }
      }
      for (const k of keys) {
        if (k === 'deleted' && !showDeleted) continue;
        const matches = groups[k].filter(r=>terms.every(t=>r.search.includes(t)));
        total += matches.length;
        if (!matches.length) continue;
        const stale = k==='stale' || k==='follow';
        if (stale) matches.sort((a,b)=>a.deadline-b.deadline || (oldest?1:-1)*(a.logged-b.logged) || a.id-b.id);
        const initial = !terms.length && stale ? 3 : 16;
        const visible = matches.slice(0,limits[k] || initial);
        const hidden = matches.length-visible.length;
        const badge = stale ? '<span class="aged">'+icon('clock')+'Open 48h+</span>' : '';
        const sort = stale && matches.length>initial ? '<button class="order" data-do="order">'+(oldest?'Newest first':'Oldest first')+'</button>' : '';
        html += '<section class="group '+k+'"><div class="section-head"><h2>'+labels[k]+badge+'</h2>'+sort+'</div><ul>'+visible.map(row).join('')+'</ul>';
        if (hidden) html += '<button class="subtle" data-do="more" data-key="'+k+'" data-limit="'+visible.length+'">Show more ('+hidden+')</button>';
        if (visible.length>initial) html += '<button class="subtle" data-do="less" data-key="'+k+'">Show fewer</button>';
        html += '</section>';
      }
      if (!total) html = '<p class="empty">'+(terms.length?'No matching tasks.':empty[tab])+'</p>';
      if (tab==='history' && groups.deleted.length) html += '<button class="subtle" data-do="deleted">'+(showDeleted?'Hide':'Show')+' deleted tasks</button>';
      if (html === lastHtml) return;
      const focus = document.activeElement, id = focus?.closest('[data-id]')?.dataset.id;
      list.innerHTML = lastHtml = html;
      if (id) ($('[data-id="'+id+'"] [data-do="'+focus.dataset.do+'"]') || list).focus({preventScroll:true});
    }
    function refresh() {
      const now = Date.now(), midnight = new Date(now);
      nextChange = midnight.setHours(24,0,0,0);
      lastDay = new Date(now).toDateString();
      $('#date').textContent = dateLabel.format(now);
      rows = api.tasks().map(t=>{
        const hit = projections.get(t);
        let r;
        if (hit && hit.version === t.updatedAt && hit.day === lastDay && now < hit.until) {
          r = hit.row;
        } else {
          r = model.describe(t,now);
          r.deadline = Date.parse(t.dueDate) || Infinity;
          r.search = words([r.title,r.detail,r.owner,r.recipient,r.when,headings[r.group]].join(' '));
          projections.set(t,{row:r,version:t.updatedAt,day:lastDay,until:r.staleAt>now?r.staleAt:Infinity});
        }
        if (!closed(r) && r.staleAt > now && r.staleAt < nextChange) nextChange = r.staleAt;
        return r;
      }).sort(model.compare);
      byId = new Map(rows.map(r=>[r.id,r]));
      paint();
      if (sheet.open && selected !== null) {
        const r = byId.get(selected);
        if (!r) sheet.close();
        else if (sheet.dataset.version !== JSON.stringify(r)) showTask(r);
      }
      clearTimeout(timer);
      timer = setTimeout(refresh,Math.max(1,nextChange-Date.now()+5));
    }
    function resume() { if (Date.now() >= nextChange || new Date().toDateString() !== lastDay) refresh(); }
    function dialog(title,body) {
      sheet.innerHTML = '<div class="sheet-head"><h2 id="sheet-title">'+esc(title)+'</h2>'+tool('dismiss','Close','close')+'</div>'+body;
      if (!sheet.open) sheet.showModal();
    }
    function showTask(r) {
      selected = r.id;
      sheet.dataset.version = JSON.stringify(r);
      const facts = [['Owner',r.owner],['Deliver to',r.recipient],['Timing',closed(r)?'':r.when],['Reminder',r.stale?'Open for at least 48 hours':'']];
      dialog(r.title,(r.detail?'<p class="brief">'+linked(r.detail)+'</p>':'')+
        (r.title.match(/https?:\/\//i)?'<p>'+linked(r.title.match(/https?:\/\/\S+/ig).join('\n'))+'</p>':'')+
        '<dl>'+facts.filter(([,v])=>v).map(([k,v])=>'<dt>'+k+'</dt><dd>'+esc(v)+'</dd>').join('')+'</dl>'+
        '<div class="decisions">'+(closed(r)?'<button class="primary" data-do="restore">Restore task</button>':
        '<button class="primary" data-do="done">Mark done</button><button data-do="obsolete">Mark obsolete</button>')+
        (r.group==='deleted'?'':'<button class="danger" data-do="delete">Delete</button>')+'</div>');
    }
    function decide(id, action) {
      const next = $('[data-id="'+id+'"]');
      const other = next && (next.nextElementSibling || next.previousElementSibling);
      if (sheet.open) sheet.close();
      api.resolve(id,action);
      const dest = other && $('[data-id="'+other.dataset.id+'"] .summary');
      (dest || list).focus({preventScroll:true});
    }
    listen(sheet,'close',()=>{if (!sheet.open) {selected=null;sheet.innerHTML='';delete sheet.dataset.version;}});
    listen(sheet,'click',e=>{
      const b = sheet.getBoundingClientRect();
      if (e.target===sheet && (e.clientX<b.left || e.clientX>b.right || e.clientY<b.top || e.clientY>b.bottom)) sheet.close();
    });
    listen(input,'input',()=>{query=input.value;limits={};paint();});
    listen(root,'submit',e=>{
      e.preventDefault();
      const form = e.target;
      if (!form.elements.actionText.value.trim()) return;
      const task = [form.elements.actionText,form.elements.recipient,form.elements.requirements].map(el=>el.value.trim());
      sheet.close();tab='mine';search(false);
      const added = api.add(...task);
      if (added) {
        const position = rows.filter(r=>r.group==='ready').findIndex(r=>r.id===added.id);
        if (position>=16) {limits.ready=position+1;paint();}
        $('[data-id="'+added.id+'"] .summary')?.focus();
      }
    });
    listen(document,'click',e=>{if (!e.target.closest('#more,#options')) menu(false);});
    listen(root,'click',e=>{
      const btn = e.target.closest('button');
      if (!btn) return;
      const cmd = btn.dataset.do;
      if (cmd !== 'menu') menu(false);
      if (btn.dataset.tab) {tab=btn.dataset.tab;limits={};showDeleted=false;query=input.value='';$('#find').hidden=true;paint();return;}
      const id = btn.closest('[data-id]') ? Number(btn.closest('[data-id]').dataset.id) : selected;
      if (['done','obsolete','delete','restore'].includes(cmd) && byId.has(id)) return decide(id,cmd);
      if (cmd==='open') showTask(byId.get(id));
      if (cmd==='dismiss') sheet.close();
      if (cmd==='menu') menu($('#options').hidden);
      if (cmd==='search') search(true);
      if (cmd==='clear') search(false);
      if (cmd==='order') {oldest=!oldest;const key=btn.closest('section').classList[1];paint();$('.'+key+' .order')?.focus();}
      if (cmd==='more' || cmd==='less') {
        const k = btn.dataset.key, n = Number(btn.dataset.limit);
        limits[k] = cmd==='more' ? n+24 : 0;
        paint();
        const items = $('.'+k).querySelectorAll('.summary');
        items[cmd==='more'?n:0]?.focus({preventScroll:cmd==='more'});
      }
      if (cmd==='deleted') {showDeleted=!showDeleted;paint();($('.deleted .summary') || $('[data-do=deleted]'))?.focus();}
      if (cmd==='sync') api.sync();
      if (cmd==='reset') api.reset();
      if (cmd==='add' || cmd==='help') selected=null;
      if (cmd==='add') dialog('New task','<form autocomplete="off"><label>What will you deliver?<input name="actionText" required autofocus></label><label>Deliver to (optional)<input name="recipient"></label><label>Requirements (optional)<textarea name="requirements" rows="3"></textarea></label><button class="primary">Add task</button></form>');
      if (cmd==='help') dialog('How it works','<p>My move includes your work and people you need to follow up with. You own the task unless another owner is named in its brief.</p><p>Real deadlines come first. Open 48h+ flags work that still needs you two days after logging. The reminder appears here and in the tab count. Waiting and scheduled work stay separate.</p><p>Check a circle to finish. Open a task for links, or mark it obsolete if it no longer matters. Delete mistaken entries. History lets you restore all three.</p><p>Use / to search, J and K to move, Enter to open, and Esc to close.</p>');
    });
    listen(document,'keydown',e=>{
      if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || document.querySelector('dialog[open]')) return;
      if (e.key==='Escape') {
        if (!$('#options').hidden) {menu(false);$('#more').focus();}
        else if (!$('#find').hidden) search(false);
        return;
      }
      if (e.target.matches('input,textarea,[contenteditable]')) return;
      if (e.key==='/') {e.preventDefault();search(true);}
      if (['j','k'].includes(e.key)) {
        const all = [...list.querySelectorAll('.summary')];
        const i = all.indexOf(document.activeElement);
        all[Math.max(0,Math.min(all.length-1,i+(e.key==='j'?1:-1)))]?.focus();
      }
    });
    listen(document,'visibilitychange',resume);
    listen(window,'focus',resume);
    listen(window,'pageshow',resume);
    return {refresh,destroy() {
      clearTimeout(timer);events.abort();status.disconnect();
      if (sheet.open) sheet.close();
      rows=[];byId.clear();root.replaceChildren();
    }};
  };
})();
