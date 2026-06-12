import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyUrlParams } from '../public/runner/model.js';

function makeView() {
  let language, code;
  return {
    view: {
      setLanguage: v => { language = v; },
      setCode:     v => { code = v; },
    },
    get: () => ({ language, code }),
  };
}

// ── lang param ────────────────────────────────────────────────────────────────

test('applyUrlParams: sets language for valid ?lang=', () => {
  const { view, get } = makeView();
  applyUrlParams(new URLSearchParams('lang=python'), view);
  assert.equal(get().language, 'python');
});

test('applyUrlParams: does not set language for unknown ?lang=', () => {
  const { view, get } = makeView();
  applyUrlParams(new URLSearchParams('lang=notareallang'), view);
  assert.equal(get().language, undefined);
});

test('applyUrlParams: does not set language when ?lang= is absent', () => {
  const { view, get } = makeView();
  applyUrlParams(new URLSearchParams(''), view);
  assert.equal(get().language, undefined);
});

// ── code param ────────────────────────────────────────────────────────────────

test('applyUrlParams: sets code from ?code=', () => {
  const { view, get } = makeView();
  applyUrlParams(new URLSearchParams('code=print(1)'), view);
  assert.equal(get().code, 'print(1)');
});

test('applyUrlParams: does not set code when ?code= is absent', () => {
  const { view, get } = makeView();
  applyUrlParams(new URLSearchParams('lang=python'), view);
  assert.equal(get().code, undefined);
});

test('applyUrlParams: does not set code when ?code= is empty string', () => {
  const { view, get } = makeView();
  applyUrlParams(new URLSearchParams('code='), view);
  assert.equal(get().code, undefined);
});

test('applyUrlParams: decodes percent-encoded code', () => {
  const { view, get } = makeView();
  applyUrlParams(new URLSearchParams('code=print%281%29'), view);
  assert.equal(get().code, 'print(1)');
});

// ── combined ──────────────────────────────────────────────────────────────────

test('applyUrlParams: sets both lang and code together', () => {
  const { view, get } = makeView();
  applyUrlParams(new URLSearchParams('lang=javascript&code=console.log(1)'), view);
  assert.equal(get().language, 'javascript');
  assert.equal(get().code, 'console.log(1)');
});

test('applyUrlParams: valid lang with invalid code param is still set', () => {
  const { view, get } = makeView();
  applyUrlParams(new URLSearchParams('lang=rust&code='), view);
  assert.equal(get().language, 'rust');
  assert.equal(get().code, undefined);
});

// ── autoRun return value ───────────────────────────────────────────────────────

test('applyUrlParams: returns true when valid lang + non-empty code', () => {
  const { view } = makeView();
  assert.equal(applyUrlParams(new URLSearchParams('lang=python&code=print(1)'), view), true);
});

test('applyUrlParams: returns false when valid lang but no code', () => {
  const { view } = makeView();
  assert.equal(applyUrlParams(new URLSearchParams('lang=python'), view), false);
});

test('applyUrlParams: returns false when code present but invalid lang', () => {
  const { view } = makeView();
  assert.equal(applyUrlParams(new URLSearchParams('lang=notreallang&code=print(1)'), view), false);
});

test('applyUrlParams: returns false when neither lang nor code', () => {
  const { view } = makeView();
  assert.equal(applyUrlParams(new URLSearchParams(''), view), false);
});
