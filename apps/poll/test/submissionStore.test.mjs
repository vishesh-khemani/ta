import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addSubmission, getSubmissions, clearSubmissions,
  getAnswerCounts, resetAnswerCounts, recordQuestion, getQuestionCount,
} from '../server/store/submissionStore.mjs';

test.beforeEach(() => {
  clearSubmissions();
  resetAnswerCounts();
});

test('addSubmission + getSubmissions: round-trips a submission by username', () => {
  addSubmission('alice', { choice_index: 1 });
  const subs = getSubmissions();
  assert.equal(subs.length, 1);
  assert.equal(subs[0].username, 'alice');
});

test('clearSubmissions: rolls current submitters into the session answer tally', () => {
  addSubmission('alice', { choice_index: 0 });
  addSubmission('bob', { choice_index: 1 });
  clearSubmissions();
  assert.equal(getSubmissions().length, 0);
  assert.deepEqual(getAnswerCounts(), new Map([['alice', 1], ['bob', 1]]));
});

test('clearSubmissions: accumulates across multiple questions', () => {
  addSubmission('alice', { choice_index: 0 });
  clearSubmissions();
  addSubmission('alice', { choice_index: 1 });
  addSubmission('bob', { choice_index: 1 });
  clearSubmissions();
  assert.deepEqual(getAnswerCounts(), new Map([['alice', 2], ['bob', 1]]));
});

test('clearSubmissions: re-submitting to the same question only counts once', () => {
  addSubmission('alice', { choice_index: 0 });
  addSubmission('alice', { choice_index: 1 }); // overwrites, same question
  clearSubmissions();
  assert.deepEqual(getAnswerCounts(), new Map([['alice', 1]]));
});

test('resetAnswerCounts: clears the tally', () => {
  addSubmission('alice', { choice_index: 0 });
  clearSubmissions();
  resetAnswerCounts();
  assert.deepEqual(getAnswerCounts(), new Map());
});

test('recordQuestion: counts questions until resetAnswerCounts', () => {
  recordQuestion();
  recordQuestion();
  assert.equal(getQuestionCount(), 2);
  resetAnswerCounts();
  assert.equal(getQuestionCount(), 0);
});
