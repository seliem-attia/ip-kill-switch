import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STALE_MS, parseIPv4, parseIPv6, parseCidr, ipInList, normalizeDomain, domainCovers,
  validateRule, migrateLegacyRules, rulePasses, hostAllowed, computeAllowedDomains,
  buildBlockRules, buildAllowRules, safeHttpUrl, isFresh, lockdownPasses, validateLockdown, blockReason
} from '../lib.js';

const NOW = 1_000_000;
const state = (v4, v6 = [], age = 0, v6Confirmed = null) => ({ v4, v6, v6Confirmed, ts: NOW - age });
const rule = (domains, ips, mode) => validateRule({ domains, ips, mode }).rule;

test('IPv4 parsing', () => {
  assert.equal(parseIPv4('1.2.3.4'), 0x01020304);
  assert.equal(parseIPv4('255.255.255.255'), 0xffffffff);
  for (const bad of ['256.1.1.1', '1.2.3', '01.2.3.4', ' ', 'a.b.c.d', null]) assert.equal(parseIPv4(bad), null);
});

test('IPv6 parsing', () => {
  assert.equal(parseIPv6('::'), 0n);
  assert.equal(parseIPv6('::1'), 1n);
  assert.equal(parseIPv6('2001:db8::1'), parseIPv6('2001:0db8:0000:0000:0000:0000:0000:0001'));
  assert.equal(parseIPv6('::ffff:1.2.3.4'), parseIPv6('::ffff:102:304'));
  assert.equal(parseIPv6('[fe80::1%en0]'), parseIPv6('fe80::1'));
  for (const bad of ['1:::2', ':1', '1:2:3:4:5:6:7:8:9', '12345::', 'g::1', '1.2.3.4', '1::2::3']) assert.equal(parseIPv6(bad), null, bad);
});

test('CIDR matching', () => {
  assert.ok(ipInList('10.1.2.3', ['10.0.0.0/8']));
  assert.ok(!ipInList('11.1.2.3', ['10.0.0.0/8']));
  assert.ok(ipInList('203.0.113.7', ['203.0.113.7']));
  assert.ok(ipInList('2001:db8:1::5', ['2001:db8::/32']));
  assert.ok(!ipInList('2001:db9::5', ['2001:db8::/32']));
  assert.ok(ipInList('1.2.3.4', ['0.0.0.0/0']));
  assert.ok(!ipInList('1.2.3.4', ['::/0']), 'v4 never matches a v6 range');
  assert.equal(parseCidr('10.0.0.0/33'), null);
  assert.equal(parseCidr('::/129'), null);
});

test('domain normalisation', () => {
  assert.equal(normalizeDomain('https://www.Example.com/path?q=1'), 'example.com');
  assert.equal(normalizeDomain('example.com:8080'), 'example.com');
  assert.equal(normalizeDomain('bücher.de'), 'xn--bcher-kva.de');
  assert.equal(normalizeDomain('news.example.org.'), 'news.example.org');
  for (const bad of ['', 'https://', 'not a domain', 'intranet', '*.example.com']) assert.equal(normalizeDomain(bad), null, bad);
});

test('domain matching is exact or subdomain, never substring', () => {
  assert.ok(domainCovers('x.com', 'x.com'));
  assert.ok(domainCovers('x.com', 'www.x.com'));
  assert.ok(domainCovers('x.com', 'api.x.com'));
  assert.ok(!domainCovers('x.com', 'box.com'));
  assert.ok(!domainCovers('x.com', 'x.com.evil.net'));
});

test('validation', () => {
  assert.equal(validateRule({ domains: 'a.com', ips: '1.2.3.4', mode: 'onlyOn' }).ok, true);
  assert.equal(validateRule({ domains: 'a.com, ', ips: '1.2.3.4', mode: 'onlyOn' }).rule.domains.length, 1);
  assert.equal(validateRule({ domains: '', ips: '1.2.3.4', mode: 'onlyOn' }).error, 'invalidDomain');
  assert.equal(validateRule({ domains: 'a.com', ips: '1.2.3', mode: 'onlyOn' }).error, 'invalidIP');
  assert.equal(validateRule({ domains: 'a.com', ips: '', mode: 'onlyOn' }).error, 'invalidIP');
  assert.equal(validateRule({ domains: 'a.com', ips: '1.2.3.4', mode: 'block' }).error, 'invalidMode');
});

test('onlyOn: opens only on listed IPs with a fresh check', () => {
  const r = rule('a.com', '203.0.113.7, 2001:db8::/32', 'onlyOn');
  assert.ok(rulePasses(r, state('203.0.113.7'), NOW));
  assert.ok(!rulePasses(r, state('198.51.100.1'), NOW), 'VPN down');
  assert.ok(!rulePasses(r, state(null), NOW), 'IP unknown fails closed');
  assert.ok(!rulePasses(r, state('203.0.113.7', [], STALE_MS + 1), NOW), 'stale result fails closed');
  assert.ok(rulePasses(r, state('203.0.113.7', ['2001:db8::9']), NOW), 'IPv6 inside VPN range');
  assert.ok(!rulePasses(r, state('203.0.113.7', ['2a00:1::1']), NOW), 'IPv6 leak blocks');
});

test('neverOn: blocked on listed IPs, and when the IP is unknown', () => {
  const r = rule('a.com', '198.51.100.1', 'neverOn');
  assert.ok(rulePasses(r, state('203.0.113.7'), NOW));
  assert.ok(!rulePasses(r, state('198.51.100.1'), NOW));
  assert.ok(!rulePasses(r, state(null), NOW));
  const r6 = rule('a.com', '2001:db8::/32', 'neverOn');
  assert.ok(!rulePasses(r6, state('203.0.113.7', ['2001:db8::1']), NOW), 'blocked via IPv6 match');
});

test('a host opens only if every covering rule passes', () => {
  const rules = [rule('x.com', '1.1.1.1', 'onlyOn'), rule('secret.x.com', '2.2.2.2', 'onlyOn')];
  const s = state('1.1.1.1');
  assert.ok(hostAllowed('x.com', rules, s, NOW));
  assert.ok(!hostAllowed('secret.x.com', rules, s, NOW));
  assert.ok(hostAllowed('box.com', rules, s, NOW), 'unprotected host');
  assert.deepEqual(computeAllowedDomains(rules, s, NOW), ['x.com']);
});

test('allow rules exclude protected subdomains that are still closed', () => {
  const all = ['secret.x.com', 'x.com'];
  const allow = buildAllowRules(['x.com'], all);
  assert.deepEqual(allow[0].condition.excludedRequestDomains, ['secret.x.com']);
  assert.equal(allow[0].priority, 4);
  const block = buildBlockRules(all);
  assert.equal(block.length, 2);
  assert.ok(block[0].condition.resourceTypes.includes('main_frame'));
  assert.ok(block[0].condition.resourceTypes.includes('websocket'));
});

test('migration from 2.3', () => {
  const out = migrateLegacyRules([
    { ip: '1.1.1.1', domain: 'https://www.a.com/', mode: 'allow' },
    { ip: '2.2.2.2, !3.3.3.3', domain: 'b.com', mode: 'block' },
    { ip: '!4.4.4.4,!5.5.5.5', domain: 'c.com', mode: 'block' },
    { ip: 'garbage', domain: 'd.com', mode: 'block' }
  ]);
  const simple = out.map(r => [r.domains[0], r.mode, r.ips.join(',')]);
  assert.deepEqual(simple, [
    ['a.com', 'onlyOn', '1.1.1.1'],
    ['b.com', 'neverOn', '2.2.2.2'],
    ['b.com', 'onlyOn', '3.3.3.3'],
    ['c.com', 'onlyOn', '4.4.4.4,5.5.5.5']
  ]);
});

test('helpers', () => {
  assert.equal(safeHttpUrl('javascript:alert(1)'), null);
  assert.equal(safeHttpUrl('https://a.com/x'), 'https://a.com/x');
  assert.ok(!isFresh(state(null), NOW));
});

test('IPv6-only networks work when two services confirm the IPv6 address', () => {
  const r = rule('a.com', '2001:db8::/32', 'onlyOn');
  const v6only = state(null, ['2001:db8::7'], 0, '2001:db8::7');
  assert.ok(isFresh(v6only, NOW));
  assert.ok(rulePasses(r, v6only, NOW));
  assert.ok(!rulePasses(r, state(null, ['2001:db8::7'], 0, null), NOW), 'unconfirmed IPv6 alone is not enough');
});

test('global kill switch', () => {
  const settings = { lockdown: { enabled: true, ips: ['203.0.113.0/24'] } };
  assert.ok(lockdownPasses(settings, state('203.0.113.9'), NOW));
  assert.ok(!lockdownPasses(settings, state('198.51.100.1'), NOW));
  assert.ok(!lockdownPasses(settings, state(null), NOW));
  assert.ok(lockdownPasses({}, state(null), NOW), 'off means passing');
  const rules = [rule('a.com', '198.51.100.1', 'neverOn')];
  assert.ok(!hostAllowed('a.com', rules, state('198.51.100.2'), NOW, settings), 'site rule cannot override kill switch');
  assert.ok(!hostAllowed('unprotected.com', [], state('198.51.100.2'), NOW, settings));
  assert.ok(hostAllowed('api.ipify.org', [], state(null), NOW, settings), 'IP services stay reachable');
  assert.ok(hostAllowed('a.com', rules, state('203.0.113.9'), NOW, settings));
  assert.equal(validateLockdown({ enabled: true, ips: '' }).ok, false);
  assert.equal(validateLockdown({ enabled: false, ips: '' }).ok, true);
});

test('blockReason explains why a host is closed', () => {
  const on = [rule('a.com', '203.0.113.0/24', 'onlyOn')];
  const why = (rules, st, settings) => blockReason('a.com', rules, st, NOW, settings);
  assert.equal(why(on, state('203.0.113.5')), null);
  assert.equal(why(on, state(null)).type, 'unconfirmed');
  assert.deepEqual(why(on, state('198.51.100.1')), { type: 'notOn', ips: ['203.0.113.0/24'] });
  assert.equal(why(on, state('203.0.113.5', ['2001:db8::1'])).type, 'ipv6');
  assert.equal(why(on, state('198.51.100.1', ['2001:db8::1'])).type, 'notOn');
  assert.equal(why([rule('a.com', '198.51.100.1', 'neverOn')], state('198.51.100.1')).type, 'blockedOn');
  const lock = { lockdown: { enabled: true, ips: ['203.0.113.0/24'] } };
  assert.equal(why([], state('198.51.100.1'), lock).lockdown, true);
  assert.equal(why([], state('203.0.113.5'), lock), null);
  // Several rules: the reason comes from the one that fails.
  assert.equal(why([...on, rule('a.com', '203.0.113.5', 'neverOn')], state('203.0.113.5')).type, 'blockedOn');
});
