import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyUrlParams, getSyncTarget, parseSources, languagesFor, LANGUAGES } from '../public/runner/model.js';

function makeView() {
  let language, code, sources;
  return {
    view: {
      setLanguage: v => { language = v; },
      setCode:     v => { code = v; },
      setSources:  v => { sources = v; },
    },
    get: () => ({ language, code, sources }),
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

// ── sync params ───────────────────────────────────────────────────────────────

test('getSyncTarget: returns token, origin and language when both sync params are set', () => {
  const params = new URLSearchParams('lang=java&sync=abc&syncOrigin=https%3A%2F%2Fpoll.example.org');
  assert.deepEqual(getSyncTarget(params), { token: 'abc', origin: 'https://poll.example.org', language: 'java' });
});

test('getSyncTarget: returns null without a token or origin', () => {
  assert.equal(getSyncTarget(new URLSearchParams('sync=abc')), null);
  assert.equal(getSyncTarget(new URLSearchParams('syncOrigin=https%3A%2F%2Fpoll.example.org')), null);
});

test('getSyncTarget: rejects an origin that is not a bare origin', () => {
  assert.equal(getSyncTarget(new URLSearchParams('sync=abc&syncOrigin=https%3A%2F%2Fpoll.example.org%2Fpath')), null);
  assert.equal(getSyncTarget(new URLSearchParams('sync=abc&syncOrigin=not-a-url')), null);
});

// ── sources param ─────────────────────────────────────────────────────────────

test('applyUrlParams: sets sources from ?sources= JSON', () => {
  const { view, get } = makeView();
  const sources = [{ name: 'list.h', content: 'int f();' }, { name: 'list.cpp', content: 'int f() { return 1; }' }];
  const params = new URLSearchParams({ lang: 'cpp', code: 'int main() {}', sources: JSON.stringify(sources) });
  assert.equal(applyUrlParams(params, view), true);
  assert.deepEqual(get().sources, sources);
});

test('applyUrlParams: does not set sources when ?sources= is absent', () => {
  const { view, get } = makeView();
  applyUrlParams(new URLSearchParams('lang=cpp&code=x'), view);
  assert.equal(get().sources, undefined);
});

test('applyUrlParams: ignores malformed ?sources=', () => {
  const { view, get } = makeView();
  applyUrlParams(new URLSearchParams('sources=%5Bnot json'), view);
  assert.equal(get().sources, undefined);
});

test('parseSources: non-array JSON gives no sources', () => {
  assert.deepEqual(parseSources('{"name":"a.h","content":""}'), []);
});

test('parseSources: skips entries without a string name and content', () => {
  const raw = JSON.stringify([
    { name: 'ok.h', content: '' },
    { name: '', content: 'x' },
    { name: '   ', content: 'x' },
    { name: 'a.h' },
    { content: 'x' },
    null,
    'b.h',
    { name: 5, content: 'x' },
  ]);
  assert.deepEqual(parseSources(raw), [{ name: 'ok.h', content: '' }]);
});

test('parseSources: trims names and keeps at most 10', () => {
  const raw = JSON.stringify(Array.from({ length: 12 }, (_, i) => ({ name: ` f${i}.h `, content: `// ${i}` })));
  const sources = parseSources(raw);
  assert.equal(sources.length, 10);
  assert.deepEqual(sources[0], { name: 'f0.h', content: '// 0' });
});

test('languagesFor: non-admins get only C, C++, Java and Python', () => {
  for (const user of [null, { isAdmin: false }]) {
    assert.deepEqual(languagesFor(user).map(l => l.value).sort(), ['c', 'cpp', 'java', 'python']);
  }
});

test('languagesFor: admins get every language', () => {
  assert.equal(languagesFor({ isAdmin: true }), LANGUAGES);
});

test('applyUrlParams: ignores a ?lang= outside the given languages', () => {
  const { view, get } = makeView();
  applyUrlParams(new URLSearchParams('lang=mips'), view, languagesFor(null));
  assert.equal(get().language, undefined);
});
