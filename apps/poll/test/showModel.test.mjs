import { test } from 'node:test';
import assert from 'node:assert/strict';

// PollModel uses `location.search` as a browser global; provide a mock.
function withSearch(search, fn) {
  global.location = { search };
  try { return fn(); } finally { delete global.location; }
}

// Dynamically import so each test gets a fresh module-level side-effect-free import.
// PollModel reads location.search only inside load(), so a single import is fine.
const { PollModel } = await import('../public/show/model.js');

function makeQ(payload) {
  return btoa(JSON.stringify(payload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// helpers
function loadWith(payload) {
  const q = makeQ(payload);
  return withSearch(`?q=${q}`, () => {
    const m = new PollModel();
    m.load();
    return m;
  });
}

function questionFor(payload) { return loadWith(payload).question; }
function errorFor(payload)    { return loadWith(payload).error; }

// --- base64 padding ---

test('showModel: decodes base64 that requires == padding', () => {
  const payload = {
    type: 'coding',
    question_text: "Write a Java statement that prints 'Hello, World!' to the console.",
    language: 'java',
    starter_code: 'public class Hello {\n    public static void main(String[] args) {\n        // your code here\n    }\n}',
  };
  const q = makeQ(payload);
  assert.equal(q.length % 4, 2, 'precondition: this q needs == padding');
  assert.equal(questionFor(payload).type, 'coding');
});

test('showModel: decodes base64 that requires = padding', () => {
  const payload = { type: 'open-ended', question_text: 'Why?' };
  assert.equal(questionFor(payload).type, 'open-ended');
});

test('showModel: decodes base64 that needs no padding', () => {
  const payload = { type: 'open-ended', question_text: 'Explain closures in JavaScript.' };
  assert.ok(questionFor(payload));
});

// --- no q parameter ---

test('showModel: no q parameter leaves question and error null', () => {
  const m = withSearch('', () => { const m = new PollModel(); m.load(); return m; });
  assert.equal(m.question, null);
  assert.equal(m.error, null);
});

// --- invalid input sets error, not question ---

test('showModel: invalid base64 sets error', () => {
  const m = withSearch('?q=!!!notbase64!!!', () => { const m = new PollModel(); m.load(); return m; });
  assert.equal(m.question, null);
  assert.ok(m.error);
});

test('showModel: invalid JSON sets error', () => {
  const q = btoa('not json').replace(/=+$/, '');
  const m = withSearch(`?q=${q}`, () => { const m = new PollModel(); m.load(); return m; });
  assert.equal(m.question, null);
  assert.ok(m.error);
});

test('showModel: missing question_text sets error', () => {
  const m = loadWith({ type: 'open-ended' });
  assert.equal(m.question, null);
  assert.ok(m.error);
});

test('showModel: whitespace-only question_text sets error', () => {
  const m = loadWith({ type: 'open-ended', question_text: '   ' });
  assert.equal(m.question, null);
  assert.ok(m.error);
});

test('showModel: unknown type sets error', () => {
  const m = loadWith({ type: 'ranking', question_text: 'Rank these.' });
  assert.equal(m.question, null);
  assert.ok(m.error);
});

// --- open-ended ---

test('showModel: open-ended sets type and question_text', () => {
  const q = questionFor({ type: 'open-ended', question_text: 'What is a closure?' });
  assert.equal(q.type, 'open-ended');
  assert.equal(q.question_text, 'What is a closure?');
});

test('showModel: open-ended trims question_text', () => {
  assert.equal(questionFor({ type: 'open-ended', question_text: '  Explain this.  ' }).question_text, 'Explain this.');
});

// --- multiple-choice ---

test('showModel: multiple-choice sets type, question_text, and choices', () => {
  const q = questionFor({ type: 'multiple-choice', question_text: 'Pick one.', choices: ['A', 'B', 'C'] });
  assert.equal(q.type, 'multiple-choice');
  assert.equal(q.question_text, 'Pick one.');
  assert.deepEqual(q.choices, ['A', 'B', 'C']);
});

test('showModel: multiple-choice with fewer than 2 choices sets error', () => {
  const m = loadWith({ type: 'multiple-choice', question_text: 'Pick.', choices: ['only'] });
  assert.equal(m.question, null);
  assert.ok(m.error);
});

test('showModel: multiple-choice with no choices array sets error', () => {
  const m = loadWith({ type: 'multiple-choice', question_text: 'Pick.' });
  assert.equal(m.question, null);
  assert.ok(m.error);
});

// --- coding ---

test('showModel: coding sets type, question_text, language, and starter_code', () => {
  const q = questionFor({ type: 'coding', question_text: 'Write a function.', language: 'python', starter_code: 'def f():\n    pass' });
  assert.equal(q.type, 'coding');
  assert.equal(q.question_text, 'Write a function.');
  assert.equal(q.language, 'python');
  assert.equal(q.starter_code, 'def f():\n    pass');
});

test('showModel: coding without starter_code defaults to empty string', () => {
  assert.equal(questionFor({ type: 'coding', question_text: 'Write something.', language: 'python' }).starter_code, '');
});

test('showModel: coding without language sets error', () => {
  const m = loadWith({ type: 'coding', question_text: 'Write something.' });
  assert.equal(m.question, null);
  assert.ok(m.error);
});
