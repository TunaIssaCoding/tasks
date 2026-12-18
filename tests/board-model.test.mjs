import test from 'node:test';
import assert from 'node:assert/strict';
import model from '../board-model.js';

const {describe, compare, readingDraft, captureReadiness} = model;
const now = +new Date(2026, 11, 8, 12);
const hour = 3600000;
const task = {id: 5, title: 'Prepare the rollout brief', createdAt: now - hour, who: {kind: 'me'}};
const view = (fields = {}, at = now) => describe({...task, ...fields}, at);

test('48 elapsed hours, unaffected by edits, ownership changes or crossing midnight', () => {
  const t = {loggedAt: new Date(now - 48 * hour).toISOString(), updatedAt: now, whoSince: now};
  assert.equal(view(t, now - 1).group, 'ready');
  assert.equal(view(t).group, 'stale');
  assert.equal(view(t).staleAt, now);
  assert.equal(view(t).when, '');
  assert.equal(view({createdAt: null, logged: '2026-02-30'}).stale, false);
});

test('an imported calendar day uses the same-day creation time if available', () => {
  const fields = {logged: '2026-12-06', createdAt: now - 47 * hour};
  assert.equal(view(fields).stale, false);
  assert.equal(view(fields).staleAt, now + hour);
  assert.equal(view({...fields, createdAt: now}).staleAt, +new Date(2026, 11, 8));
});

test('date-only imports advance two local midnights across DST, exact times advance 48h', () => {
  const logged = +new Date(2026, 2, 28);
  assert.equal(view({logged:'2026-03-28'}).staleAt, +new Date(2026, 2, 30));
  assert.equal(view({loggedAt: logged}).staleAt, logged + 48 * hour);
});

test('only actionable work ages, including a follow-up and a low priority commitment', () => {
  const old = {createdAt: now - 70 * hour};
  for (const [fields, group] of [
    [{who: {kind:'waiting', name:'Kai'}}, 'waiting'],
    [{when: {kind:'event', event:'Approval'}}, 'scheduled'],
    [{when: {kind:'date', date:'2026-12-09'}}, 'scheduled'],
    [{kind:'idea'}, 'ideas'], [{done:true}, 'done'], [{deleted:true}, 'deleted'],
    [{obsolete:true, deleted:true}, 'obsolete']
  ]) {
    const result = view({...old, ...fields});
    assert.equal(result.group, group);
    assert.equal(result.stale, false);
  }
  assert.equal(view({...old, when:{kind:'later'}}).stale, true);
  const chase = view({...old, who:{kind:'chase', name:'Kai'}});
  assert.equal(chase.stale, true);
  assert.equal(chase.owner, 'Kai');
  assert.equal(chase.followUp, true);
  assert.match(chase.title, /Follow up with Kai/);
  assert.equal(chase.recipient, '');
});

test('wake dates release work without inventing a deadline', () => {
  const t = {when: {kind:'date', date:'2026-12-09'}, createdAt: now - 60 * hour};
  assert.equal(view(t).when, 'From 9 Dec');
  const awake = view(t, +new Date(2026, 11, 9));
  assert.equal(awake.group, 'stale');
  assert.equal(awake.when, '');
  assert.equal(view({when:{kind:'today'}}).when, '');
  assert.equal(view({dueDate:'2026-13-10'}).group, 'ready');
  assert.equal(view({dueDate:'2026-12-08'}).when, 'Due today');
  const late = view({dueDate:'2026-12-05', createdAt: now - 70 * hour});
  assert.equal(late.group, 'urgent');
  assert.equal(late.stale, true);
  assert.match(late.when, /Overdue/);
  assert.equal(view({dueDate:'2026-12-10'}).group, 'ready');
});

test('structured copy is authoritative and the original stays intact', () => {
  const raw = {...task, action:'Draft the handover', requirements:['Costs', 'Risks'], recipient:['Ops', 'Support'],
    room:'Internal', detail:'Private provenance', sourceQuote:'Private quote', note:'Old transcript'};
  const before = structuredClone(raw);
  const out = describe(raw, now);
  assert.equal(out.title, raw.action);
  assert.equal(out.detail, 'Costs\nRisks');
  assert.equal(out.recipient, 'Ops, Support');
  assert.doesNotMatch(JSON.stringify(out), /Internal|Private|transcript/);
  assert.deepEqual(raw, before);
});

test('legacy records retain distinct requirements without repeated text or evidence', () => {
  const out = view({room:'Lab', title:'Send the brief', text:'Send the brief with costs.',
    detail:'Lab: Send the brief with costs. [owner: You]', note:'Use the signed rates.\nSource: Lab',
    sourceQuote:'Private quote', sourceLabel:'Private source'});
  assert.equal(out.title, 'Send the brief with costs.');
  assert.equal(out.detail, 'Use the signed rates.');
  assert.equal(out.recipient, '');
  assert.doesNotMatch(JSON.stringify(out), /Lab|Private/);
});

test('schema 2 self aliases, waits, triggers and ideas retain their role', () => {
  assert.equal(view({who:null, owner:'chase:Patrick'}).title, task.title);
  const waiting = view({who:null, owner:'waiting:Mara'});
  assert.equal(waiting.group, 'waiting');
  assert.equal(waiting.owner, 'Mara');
  assert.equal(view({section:'triggers', trigger:'Launch'}).when, 'After Launch');
  assert.equal(view({section:'ideas'}).group, 'ideas');
});

test('order within a group is deterministic across sync and entry order', () => {
  const tasks = [view({id:4}), view({id:2}), view({id:3, when:{kind:'today'}}),
    view({id:5, dueDate:'2026-12-09'}), view({id:1, createdAt:now - 2 * hour})];
  assert.deepEqual(tasks.sort(compare).map(r => r.id), [5,3,1,2,4]);
});

test('manually deferred work does not age into an actionable reminder', () => {
  const later = {when:{kind:'later'}, whenManual:true, createdAt:now - 120 * hour};
  assert.equal(view(later).group, 'scheduled');
  assert.equal(view(later).stale, false);
});

test('a partner recheck becomes my follow-up on its local day, never a made-up deadline', () => {
  const t = {who:{kind:'waiting',name:'Mira'}, when:{kind:'date',date:'2026-12-09'}, action:'Ask about costs'};
  const before = view(t);
  assert.equal(before.group, 'waiting');
  assert.equal(before.when, 'Recheck 9 Dec');
  assert.equal(before.followUp, false);
  const onDay = view(t, +new Date(2026,11,9));
  assert.equal(onDay.group, 'ready');
  assert.equal(onDay.when, 'Recheck today');
  assert.equal(onDay.title, 'Ask Mira about costs');
  assert.equal(onDay.owner, 'Mira');
  assert.equal(onDay.followUp, true);
  assert.equal(view(t, now + 72 * hour).group, 'stale');
});

test('a real deadline surfaces even when a promise is deferred or delegated', () => {
  const fields = {when:{kind:'date',date:'2026-12-10'},dueDate:'2026-12-08'};
  assert.equal(view(fields).group, 'urgent');
  const delegated = view({...fields,who:{kind:'waiting',name:'Mira'}});
  assert.equal(delegated.group, 'urgent');
  assert.equal(delegated.when, 'Recheck 10 Dec · Due today');
  assert.equal(view({...fields,dueDate:''}).group, 'scheduled');
});

test('reading handoff accepts only a bounded draft and never imports extra fields', () => {
  const heading = 'Café notes & citations';
  const link = 'https://example.com/paper?q=one&view=public';
  assert.deepEqual(readingDraft('#new?title='+encodeURIComponent(heading)+'&source='+encodeURIComponent(link)),
    {title:heading,source:link});
  for (const hash of ['#demo', '#newer', '#new?title=%A0', '#new?title=one&title=two', '#new?title=article&quote=private']) {
    assert.equal(readingDraft(hash), null);
  }
  for (const source of ['javascript:alert(1)', 'https://password@example.com', 'http://127.0.0.1/x', 'http://files.internal/x']) {
    assert.deepEqual(readingDraft('#new?title=article&source='+encodeURIComponent(source)), {title:'article',source:''});
  }
});

test('capture readiness requires an action but does not require an invented recipient', () => {
  assert.match(captureReadiness('  ', 'Studio', 'Dates'), /Name the action/);
  assert.match(captureReadiness('Review the plan', '', ''), /^Ready to save/);
});

test('a chase names the teammate exactly once, including for short and non-Latin names', () => {
  for (const name of ['Jo','Mia Chen','林']) {
    const who = {kind:'chase', name};
    const action = 'Ask ' + name + ' for the draft';
    assert.equal(view({who,action}).title, action);
    assert.equal(view({who,action:'Follow up on costs'}).title, 'Follow up with ' + name + ' on costs');
    assert.equal(view({who,action:'Review ' + name + ' feedback'}).title, 'Follow up · Review ' + name + ' feedback');
  }
  assert.match(view({who:{kind:'chase',name:'Jo'},action:'Join the call'}).title, /with Jo · Join/);
});
