// Which IP services to ask, learned per user.
//
// Every service keeps a small health record. A service that keeps failing while
// others answer is paused, first for a minute, then for longer each time
// (up to 6 hours). When the pause ends it gets one new chance, so a service
// that works again comes back by itself. If every service of a family fails in
// the same round, the network is the problem, not the services, and nothing is
// learned. That matters for IPv6: on a network without IPv6 all IPv6 services
// fail together, so they are never paused and a new IPv6 address is noticed at once.

export const PAUSE_AFTER = 3;              // consecutive failures before a pause
export const PAUSE_MIN_MS = 60 * 1000;
export const PAUSE_MAX_MS = 6 * 60 * 60 * 1000;
const UNKNOWN_MS = 400;                    // assumed speed of a service not measured yet

export function emptyHealth() {
  return { ok: 0, fail: 0, streak: 0, ms: null, pausedUntil: 0, lastUsed: 0 };
}

export function isPaused(h, now) {
  return !!h && h.pausedUntil > now;
}

// results: [{ id, ok, ms }] from one round of one family (IPv4 or IPv6).
// Returns a new health map; failures only count if another service answered.
export function learn(health, results, now) {
  const next = { ...health };
  const anyOk = results.some(r => r.ok);
  for (const r of results) {
    const h = { ...emptyHealth(), ...next[r.id] };
    h.lastUsed = now;
    if (r.ok) {
      h.ok++;
      h.streak = 0;
      h.pausedUntil = 0;
      h.ms = h.ms == null ? r.ms : Math.round(h.ms * 0.7 + r.ms * 0.3);
    } else if (anyOk) {
      h.fail++;
      h.streak++;
      if (h.streak >= PAUSE_AFTER) {
        const pause = PAUSE_MIN_MS * 2 ** (h.streak - PAUSE_AFTER);
        h.pausedUntil = now + Math.min(PAUSE_MAX_MS, pause);
      }
    }
    next[r.id] = h;
  }
  return next;
}

// Picks n services: not paused, fastest first, and the ones used most recently
// last, so requests rotate and no single service gets every check.
// If fewer than n are available, paused ones fill up (soonest pause end first),
// so a check never has nothing to ask.
export function pick(ids, health, n, now, recentMs = 1500) {
  const score = id => {
    const h = health[id] || emptyHealth();
    const speed = h.ms ?? UNKNOWN_MS;
    const recent = now - h.lastUsed < recentMs ? 10000 : 0;
    return speed + recent;
  };
  const open = ids.filter(id => !isPaused(health[id], now)).sort((a, b) => score(a) - score(b));
  if (open.length >= n) return open.slice(0, n);
  const paused = ids.filter(id => isPaused(health[id], now))
    .sort((a, b) => health[a].pausedUntil - health[b].pausedUntil);
  return open.concat(paused).slice(0, n);
}

// Short summary for the settings page.
export function describe(ids, health, now) {
  return ids.map(id => {
    const h = health[id] || emptyHealth();
    return {
      id,
      state: isPaused(h, now) ? 'paused' : h.ok ? 'active' : h.lastUsed ? 'silent' : 'unknown',
      ms: h.ms,
      pausedUntil: h.pausedUntil
    };
  });
}

export const INTERVALS = [1, 2, 5, 10];
export const DEFAULT_INTERVAL = 1;
export const FULL_EVERY_MS = 5000;         // full check (all families, IPv6 included)
