/* Fictional schema 3 board. Dates move with the demo so its examples stay useful. */
(function () {
  'use strict';
  window.TasksDemoFixtures = function () {
    const now = Date.now();
    const hoursAgo = n => now - n * 3600000;
    function dateAfter(days) {
      const d = new Date(now);
      d.setDate(d.getDate() + days);
      return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'),
        String(d.getDate()).padStart(2, '0')].join('-');
    }

    // Keep collection metadata on the record to exercise the boundary between
    // what the importer needs to reconcile a promise and what the reader sees.
    const tasks = [];
    function add(room, ageHours, action, fields = {}) {
      const id = 5000 + tasks.length;
      const createdAt = hoursAgo(ageHours);
      const task = {
        id, label: String(id), room, text: action, title: action, titleAuto: true,
        detail: action, action, ownerName: 'You', who: {kind: 'me'}, when: {kind: 'next'},
        kind: 'task', whoSince: createdAt, note: '', tags: [], done: false, deleted: false,
        source: 'cli', createdAt, updatedAt: createdAt, deviceId: 'demo-fixture', ...fields
      };
      tasks.push(task);
      return task;
    }

    add('Alder pilot', 6, 'Send the Alder pilot brief', {
      recipient: 'Partnerships team',
      requirements: 'Include the pilot budget, launch date and who will support the first ten customers.',
      when: {kind: 'today'}, dueDate: dateAfter(0),
      addedBy: 'Calls bot', sourceLabel: 'Call notes',
      sourceQuote: 'I can get that one-pager over to partnerships today.'
    });
    add('Studio operations', 84, 'Approve the workshop budget', {
      requirements: 'Check venue hire and travel against the £4,000 cap.',
      recipient: 'Finance'
    });
    add('Birch retail', 57, 'Ask Mira to confirm the order volume', {
      who: {kind: 'chase', name: 'Mira'}, recipient: 'Mira Chen',
      requirements: 'Get a unit count for each of the three stores so the printer can quote.'
    });
    add('Field trials', 18, 'Send the trial results', {
      recipient: 'Product leads', dueDate: dateAfter(1),
      requirements: 'Compare activation with last month and recommend whether to extend the trial.'
    });
    add('Partner materials', 3, 'Check the pricing page', {
      requirements: 'Verify the annual discount before the page goes live. https://example.com/'
    });

    // An older import has no structured action, recipient or owner name.
    const legacy = add('Demo planning', 10, 'Send Jo the revised demo agenda');
    delete legacy.action;
    delete legacy.ownerName;
    legacy.title = 'Send Jo the revised demo';
    legacy.note = 'Leave ten minutes for questions.';
    legacy.sourceQuote = 'The walkthrough ran long last time.';

    add('Contracts', 98, 'Return the signed supplier agreement', {
      ownerName: 'Elena Park', who: {kind: 'waiting', name: 'Elena Park'}, recipient: 'Legal'
    });
    add('Alder pilot', 72, 'Invite the pilot customers', {
      when: {kind: 'event', event: 'Legal approves the consent form'},
      requirements: 'Include the sign-up link and the date of the first feedback call.'
    });
    add('Planning', 65, 'Review the renewal forecast', {
      when: {kind: 'date', date: dateAfter(4)}, requirements: 'Flag accounts that need a call before renewal.'
    });
    add('Customer research', 120, 'Try a monthly customer roundtable', {
      kind: 'idea', when: {kind: 'later'}
    });
    add('Launch', 28, 'Share the launch checklist', {
      recipient: 'Support team', done: true, doneAt: hoursAgo(1), updatedAt: hoursAgo(1)
    });
    add('Studio operations', 90, 'Book a second workshop room', {
      deleted: true, obsolete: true, done: false, obsoleteAt: hoursAgo(5), updatedAt: hoursAgo(5)
    });
    add('Planning', 36, 'Reserve the conference line', {
      deleted: true, deletedAt: hoursAgo(2), updatedAt: hoursAgo(2)
    });
    return {schema: 3, tasks, updatedAt: Math.max(...tasks.map(t => t.updatedAt))};
  };
})();
