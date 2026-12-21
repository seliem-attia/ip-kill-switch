import { test } from 'node:test';
import assert from 'node:assert/strict';
import { learn, pick, isPaused, describe, PAUSE_MIN_MS, PAUSE_MAX_MS } from '../services.js';

const ids = ['a', 'b', 'c', 'd'];
const NOW = 1_000_000;

test('a service that keeps failing while others answer is paused, with growing pauses', () => {
  let h = {};
  for (let i = 0; i < 3; i++) h = learn(h, [{ id: 'a', ok: false, ms: 3000 }, { id: 'b', ok: true, ms: 50 }], NOW);
  assert.ok(isPaused(h.a, NOW));
  assert.equal(h.a.pausedUntil, NOW + PAUSE_MIN_MS);
  h = learn(h, [{ id: 'a', ok: false, ms: 3000 }, { id: 'b', ok: true, ms: 50 }], NOW);
  assert.equal(h.a.pausedUntil, NOW + 2 * PAUSE_MIN_MS);
  for (let i = 0; i < 20; i++) h = learn(h, [{ id: 'a', ok: false, ms: 3000 }, { id: 'b', ok: true, ms: 50 }], NOW);
  assert.equal(h.a.pausedUntil, NOW + PAUSE_MAX_MS, 'pause is capped');
  assert.ok(!isPaused(h.b, NOW));
});

test('nothing is learned when every service fails (the network is down, or no IPv6)', () => {
  let h = {};
  for (let i = 0; i < 10; i++) h = learn(h, [{ id: 'a', ok: false, ms: 10 }, { id: 'b', ok: false, ms: 10 }], NOW);
  assert.ok(!isPaused(h.a, NOW) && !isPaused(h.b, NOW));
  assert.equal(h.a.streak, 0);
});

test('a paused service comes back after one success', () => {
  let h = {};
  for (let i = 0; i < 3; i++) h = learn(h, [{ id: 'a', ok: false, ms: 1 }, { id: 'b', ok: true, ms: 1 }], NOW);
  const later = NOW + PAUSE_MIN_MS + 1;
  assert.ok(!isPaused(h.a, later), 'gets a new chance when the pause ends');
  h = learn(h, [{ id: 'a', ok: true, ms: 80 }, { id: 'b', ok: true, ms: 1 }], later);
  assert.equal(h.a.streak, 0);
  assert.equal(h.a.pausedUntil, 0);
});

test('pick prefers fast services, rotates away from just-used ones and skips paused ones', () => {
  const h = {
    a: { ok: 5, fail: 0, streak: 0, ms: 50, pausedUntil: 0, lastUsed: 0 },
    b: { ok: 5, fail: 0, streak: 0, ms: 80, pausedUntil: 0, lastUsed: 0 },
    c: { ok: 5, fail: 0, streak: 0, ms: 300, pausedUntil: 0, lastUsed: 0 },
    d: { ok: 0, fail: 9, streak: 9, ms: null, pausedUntil: NOW + 1000, lastUsed: 0 }
  };
  assert.deepEqual(pick(ids, h, 2, NOW), ['a', 'b']);
  const used = { ...h, a: { ...h.a, lastUsed: NOW - 100 }, b: { ...h.b, lastUsed: NOW - 100 } };
  assert.deepEqual(pick(ids, used, 2, NOW), ['c', 'a'], 'just-used services go to the back');
  assert.ok(!pick(ids, h, 3, NOW).includes('d'));
  assert.deepEqual(pick(ids, h, 4, NOW), ['a', 'b', 'c', 'd'], 'paused ones fill up when needed');
});

test('describe reports state for the settings page', () => {
  const h = learn({}, [{ id: 'a', ok: true, ms: 42 }], NOW);
  const d = describe(['a', 'b'], h, NOW);
  assert.deepEqual(d.map(x => x.state), ['active', 'unknown']);
  assert.equal(d[0].ms, 42);
});
