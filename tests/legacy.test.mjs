import test from 'node:test';
import assert from 'node:assert/strict';
import model from '../board-model.js';

function copy(task) {
  const before = structuredClone(task);
  const {title, detail} = model.describe(task);
  assert.deepEqual(task, before);
  return {title, detail};
}

test('legacy call headings and citation labels fall away, leaving requirements once', () => {
  assert.deepEqual(copy({
    room: 'Studio', title: 'Send the estimate', text: 'Studio: Send the estimate. Include travel.',
    detail: 'Planning call on 4 May 2026: Send the estimate. Include travel.',
    note: 'From the Studio call notes; Include travel.\nSource: Studio\nAttach the signed terms.'
  }), {title: 'Send the estimate', detail: 'Include travel.\nAttach the signed terms.'});
});

test('strip nested or cut-off message citations without losing links or meaningful parentheses', () => {
  assert.deepEqual(copy({
    title: 'Check rates', text: 'Check rates (Studio 13:40, msg 111 (revised), https://example.com/rates)',
    detail: 'Use net prices (excluding tax). [logged: 2026-05-04]',
    note: 'Check rates (you Tue 11:40: “I will take this'
  }), {title: 'Check rates', detail: 'Use net prices (excluding tax).\nhttps://example.com/rates'});
});

test('remove attributed quotations, exact source text, and source-only references', () => {
  assert.deepEqual(copy({
    title: 'Confirm headcount', sourceQuote: 'I can pick this up tomorrow', sourceRef: 'https://example.com/thread',
    text: 'Confirm headcount (Mon 10:20, msg 123).',
    detail: 'You: “I can pick this up tomorrow” (09:12). Include catering.',
    note: 'Pat: “I can pick this up tomorrow”\nhttps://example.com/thread'
  }), {title: 'Confirm headcount', detail: 'Include catering.'});
});

test('keep real schedules, quoted deliverable wording and direct links', () => {
  const detail = 'Use the heading “Renewals”. Meet the team (Friday 14:00 UTC).';
  assert.deepEqual(copy({title: 'Prepare the deck', detail, note: 'Draft https://example.com/file?a=b&c=d'}),
    {title: 'Prepare the deck', detail: detail + '\nDraft https://example.com/file?a=b&c=d'});
});

test('prefer a manually supplied title and keep its distinct continuation', () => {
  assert.deepEqual(copy({title: 'Send slides', titleAuto: false, text: 'Send slides to the design team.',
    detail: 'Include the budget…', note: 'Include the budget and dates.'}),
    {title: 'Send slides', detail: 'to the design team.\nInclude the budget and dates.'});
});

test('remove a logged chat time but retain actual appointment times', () => {
  assert.deepEqual(copy({title: 'Review the draft', text: 'Review the draft (Sam Wed 09:45 GMT)',
    detail: 'Join the review call (Wed 14:00 GMT).', note: 'Submit by 16:00 London time.'}),
    {title: 'Review the draft', detail: 'Join the review call (Wed 14:00 GMT).\nSubmit by 16:00 London time.'});
});

test('a fuller update subsumes an earlier sentence without changing the stored text', () => {
  assert.deepEqual(copy({title: 'Book lunch', detail: 'Confirm attendance.',
    note: 'Confirm attendance. Ask about allergies.'}),
    {title: 'Book lunch', detail: 'Confirm attendance. Ask about allergies.'});
});

test('remove an inline source permalink while keeping a working document URL', () => {
  const sourceRef = 'https://example.com/log/2';
  assert.deepEqual(copy({title: 'Check signatures', sourceRef,
    detail: 'Review https://example.com/contract?version=2 ' + sourceRef}),
    {title: 'Check signatures', detail: 'Review https://example.com/contract?version=2'});
});
