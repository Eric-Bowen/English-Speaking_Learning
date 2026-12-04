'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { compare } = require('../public/alignment');
test('exact reading and capitalization match completely', () => {
  assert.equal(compare('The room is already prepaid.', 'the room is already prepaid').score, 100);
});
test('reordered words do not receive a perfect match', () => {
  assert.ok(compare('the room is prepaid', 'prepaid is room the').score < 50);
});
test('omissions and repetitions remain in sequence', () => {
  const r = compare('the room is prepaid', 'the room prepaid');
  assert.deepEqual(r.words.map(w=>w.status), ['green','green','red','green']);
  assert.equal(r.words[2].matched, null);
  assert.ok(compare('please please confirm', 'please confirm').score < 100);
});
test('insertions reduce the match percentage', () => {
  const r = compare('the room is prepaid', 'the room really is prepaid');
  assert.equal(r.score,80);
  assert.deepEqual(r.extraWords,['really']);
});
test('near spelling is black, short unrelated words are red', () => {
  assert.equal(compare('room', 'rooms').words[0].status,'black');
  assert.equal(compare('is', 'as').words[0].status,'red');
});
test('hyphens, apostrophes and empty recognition are handled', () => {
  assert.equal(compare('Early check-in isn’t available.', "early check in isn't available").score,100);
  assert.equal(compare('The room is prepaid.', '').score,null);
});
