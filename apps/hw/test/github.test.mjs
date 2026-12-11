import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGithubClient } from '../server/github.mjs';

function withFetch(responder, fn) {
  return async () => {
    const calls = [];
    const original = globalThis.fetch;
    globalThis.fetch = async (url, opts = {}) => {
      calls.push({ url, method: opts.method ?? 'GET', body: opts.body ? JSON.parse(opts.body) : undefined });
      const { status = 200, json = {} } = responder(url, opts);
      return { ok: status >= 200 && status < 300, status, json: async () => json, headers: new Map() };
    };
    try {
      await fn(makeGithubClient({ token: 't' }), calls);
    } finally {
      globalThis.fetch = original;
    }
  };
}

test('github getOrg reads the org', withFetch(() => ({ json: { default_repository_permission: 'none' } }), async (gh, calls) => {
  assert.equal((await gh.getOrg('my-org')).default_repository_permission, 'none');
  assert.equal(calls[0].url, 'https://api.github.com/orgs/my-org');
}));

test('github getOrgMembership returns the membership', withFetch(() => ({ json: { state: 'pending', role: 'member' } }), async (gh, calls) => {
  assert.deepEqual(await gh.getOrgMembership('my-org', 'alice'), { state: 'pending', role: 'member' });
  assert.equal(calls[0].url, 'https://api.github.com/orgs/my-org/memberships/alice');
}));

test('github getOrgMembership returns null for a non-member', withFetch(() => ({ status: 404 }), async (gh) => {
  assert.equal(await gh.getOrgMembership('my-org', 'alice'), null);
}));

test('github getOrgMembership throws on other errors', withFetch(() => ({ status: 403 }), async (gh) => {
  await assert.rejects(gh.getOrgMembership('my-org', 'alice'), err => err.status === 403);
}));

test('github inviteToOrg invites as a plain member', withFetch(() => ({ json: { state: 'pending' } }), async (gh, calls) => {
  assert.equal((await gh.inviteToOrg('my-org', 'alice')).state, 'pending');
  assert.deepEqual(calls[0], { url: 'https://api.github.com/orgs/my-org/memberships/alice', method: 'PUT', body: { role: 'member' } });
}));

test('github inviteToOrg includes GitHub\'s message on failure', withFetch(() => ({ status: 403, json: { message: 'Must have admin rights' } }), async (gh) => {
  await assert.rejects(gh.inviteToOrg('my-org', 'alice'), err => err.status === 403 && err.message.includes('Must have admin rights'));
}));
