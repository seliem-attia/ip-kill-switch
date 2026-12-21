// Pure logic shared by the service worker, the extension pages and the tests.
// No chrome.* calls in here.

// A confirmed IP is trusted for this long. After that, protected sites close again.
export const STALE_MS = 15000;

// Every request type Chrome lets declarativeNetRequest match.
export const ALL_RESOURCE_TYPES = [
  'main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font', 'object',
  'xmlhttprequest', 'ping', 'csp_report', 'media', 'websocket', 'webtransport',
  'webbundle', 'other'
];

export const MODES = ['onlyOn', 'neverOn'];

// ---------- IP addresses ----------

export function parseIPv4(s) {
  if (typeof s !== 'string') return null;
  const m = s.trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  let n = 0;
  for (let i = 1; i <= 4; i++) {
    const part = m[i];
    if (part.length > 1 && part[0] === '0') return null; // no octal-looking octets
    const v = Number(part);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n;
}

export function parseIPv6(s) {
  if (typeof s !== 'string') return null;
  s = s.trim().toLowerCase();
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  const zone = s.indexOf('%');
  if (zone >= 0) s = s.slice(0, zone);
  if (!s.includes(':') || !/^[0-9a-f:.]+$/.test(s)) return null;

  // Embedded IPv4 at the end, e.g. ::ffff:192.0.2.1
  const lastColon = s.lastIndexOf(':');
  const tail = s.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = parseIPv4(tail);
    if (v4 === null) return null;
    s = s.slice(0, lastColon + 1) + (v4 >>> 16).toString(16) + ':' + (v4 & 0xffff).toString(16);
  }

  const halves = s.split('::');
  if (halves.length > 2) return null;
  const split = part => (part === '' ? [] : part.split(':'));
  const head = split(halves[0]);
  let groups;
  if (halves.length === 1) {
    if (head.length !== 8) return null;
    groups = head;
  } else {
    const rest = split(halves[1]);
    const fill = 8 - head.length - rest.length;
    if (fill < 1) return null;
    groups = [...head, ...Array(fill).fill('0'), ...rest];
  }

  let n = 0n;
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    n = (n << 16n) | BigInt(parseInt(g, 16));
  }
  return n;
}

// Returns { v: 4 | 6, n: BigInt } or null.
export function parseIP(s) {
  const v4 = parseIPv4(s);
  if (v4 !== null) return { v: 4, n: BigInt(v4) };
  const v6 = parseIPv6(s);
  if (v6 !== null) return { v: 6, n: v6 };
  return null;
}

function parseBits(b, max) {
  if (!/^\d{1,3}$/.test(b)) return null;
  const n = Number(b);
  return n <= max ? n : null;
}

// Accepts a single address or a range in CIDR notation (v4 or v6).
export function parseCidr(s) {
  if (typeof s !== 'string') return null;
  const parts = s.trim().split('/');
  if (parts.length > 2 || !parts[0]) return null;
  const ip = parseIP(parts[0]);
  if (!ip) return null;
  const max = ip.v === 4 ? 32 : 128;
  const bits = parts.length === 2 ? parseBits(parts[1], max) : max;
  if (bits === null) return null;
  return { v: ip.v, n: ip.n, bits };
}

export function cidrContains(cidr, ip) {
  if (!cidr || !ip || cidr.v !== ip.v) return false;
  const shift = BigInt((cidr.v === 4 ? 32 : 128) - cidr.bits);
  return (cidr.n >> shift) === (ip.n >> shift);
}

export function ipInList(ipString, list) {
  const ip = parseIP(ipString);
  if (!ip) return false;
  return (list || []).some(entry => cidrContains(parseCidr(entry), ip));
}

export function sameIP(a, b) {
  const x = parseIP(a);
  const y = parseIP(b);
  return !!x && !!y && x.v === y.v && x.n === y.n;
}

// ---------- Domains ----------

// Turns "https://www.Example.com/path", "example.com" or "bücher.de" into a
// lowercase ASCII hostname without "www.". Returns null if it is not a hostname.
export function normalizeDomain(input) {
  if (typeof input !== 'string') return null;
  let s = input.trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'http://' + s;
  let host;
  try {
    host = new URL(s).hostname;
  } catch {
    return null;
  }
  host = host.replace(/\.$/, '');
  if (host.startsWith('www.')) host = host.slice(4);
  if (!host || host.length > 253) return null;
  if (!/^[a-z0-9.-]+$/.test(host)) return null;
  if (!host.includes('.') && host !== 'localhost') return null;
  if (host.split('.').some(label => !label || label.length > 63)) return null;
  return host;
}

// True if a rule for `ruleDomain` applies to `host` (the domain itself or a subdomain).
export function domainCovers(ruleDomain, host) {
  if (!ruleDomain || !host) return false;
  host = host.toLowerCase().replace(/\.$/, '');
  return host === ruleDomain || host.endsWith('.' + ruleDomain);
}

// ---------- Rules ----------

function splitList(value) {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === 'string') return value.split(/[\s,;]+/);
  return [];
}

function newId() {
  return globalThis.crypto?.randomUUID?.() || String(Date.now()) + Math.random().toString(16).slice(2);
}

// Validates and normalises a rule. Returns { ok: true, rule } or { ok: false, error }.
export function validateRule(input) {
  if (!input || typeof input !== 'object') return { ok: false, error: 'invalidRule' };
  const domains = [];
  for (const d of splitList(input.domains)) {
    if (!d.trim()) continue;
    const n = normalizeDomain(d);
    if (!n) return { ok: false, error: 'invalidDomain' };
    if (!domains.includes(n)) domains.push(n);
  }
  if (!domains.length) return { ok: false, error: 'invalidDomain' };

  const ips = [];
  for (const raw of splitList(input.ips)) {
    const s = raw.trim();
    if (!s) continue;
    if (!parseCidr(s)) return { ok: false, error: 'invalidIP' };
    if (!ips.includes(s)) ips.push(s);
  }
  if (!ips.length) return { ok: false, error: 'invalidIP' };

  if (!MODES.includes(input.mode)) return { ok: false, error: 'invalidMode' };

  return {
    ok: true,
    rule: {
      id: typeof input.id === 'string' && input.id ? input.id : newId(),
      domains,
      ips,
      mode: input.mode
    }
  };
}

// Converts rules saved by version 2.3 ({ ip: "a, !b", domain, mode: "block" | "allow" }).
// In 2.3, "block" blocked the site on the listed IPs and "allow" opened it only on them;
// a leading "!" inverted an entry. Each old rule becomes up to two new rules.
export function migrateLegacyRules(oldRules) {
  const out = [];
  for (const r of Array.isArray(oldRules) ? oldRules : []) {
    if (!r || typeof r.domain !== 'string' || typeof r.ip !== 'string') continue;
    const parts = r.ip.split(',').map(x => x.trim()).filter(Boolean);
    const positive = parts.filter(p => !p.startsWith('!'));
    const negated = parts.filter(p => p.startsWith('!')).map(p => p.slice(1).trim());
    const groups = r.mode === 'allow'
      ? [['onlyOn', positive], ['neverOn', negated]]
      : [['neverOn', positive], ['onlyOn', negated]];
    for (const [mode, ips] of groups) {
      if (!ips.length) continue;
      const v = validateRule({ domains: [r.domain], ips, mode });
      if (v.ok) out.push(v.rule);
    }
  }
  return out;
}

// ---------- Policy ----------

// Hosts of the IP-check services. The global kill switch never blocks them,
// otherwise the extension could not find out when the VPN is back.
export const IP_SERVICE_DOMAINS = ['ipify.org', 'icanhazip.com', 'checkip.amazonaws.com', 'ident.me'];

// ipState: { v4: string | null, v6: string[], v6Confirmed: string | null, ts: number | null }
// v4 and v6Confirmed are set only when two services agree. v6 lists every
// IPv6 address any service saw, so a leak is never missed.
export function isFresh(ipState, now) {
  return !!(ipState && ipState.ts && now - ipState.ts <= STALE_MS && (ipState.v4 || ipState.v6Confirmed));
}

export function currentAddresses(ipState) {
  return [ipState?.v4, ...(ipState?.v6 || [])].filter(Boolean);
}

// Global kill switch: every website is blocked unless all current addresses are
// in settings.lockdown.ips. Returns true when it is off or passing.
export function lockdownPasses(settings, ipState, now) {
  const lock = settings?.lockdown;
  if (!lock?.enabled) return true;
  if (!isFresh(ipState, now)) return false;
  return currentAddresses(ipState).every(a => ipInList(a, lock.ips));
}

// A rule lets its sites open only with a fresh, confirmed IP (v4, or v6 on IPv6-only networks).
// onlyOn: every current address (IPv4 and any IPv6) must be in the list.
//         An IPv6 address outside the list counts as a leak, so the site stays closed.
// neverOn: no current address may be in the list.
export function rulePasses(rule, ipState, now) {
  if (!isFresh(ipState, now)) return false;
  const addresses = currentAddresses(ipState);
  if (rule.mode === 'onlyOn') return addresses.every(a => ipInList(a, rule.ips));
  if (rule.mode === 'neverOn') return !addresses.some(a => ipInList(a, rule.ips));
  return false;
}

export function protectedDomains(rules) {
  const set = new Set();
  for (const r of rules || []) for (const d of r.domains || []) set.add(d);
  return [...set].sort();
}

// A host may load only if the global kill switch passes and every rule that covers it passes.
export function hostAllowed(host, rules, ipState, now, settings) {
  if (!lockdownPasses(settings, ipState, now) && !IP_SERVICE_DOMAINS.some(d => domainCovers(d, host))) return false;
  const relevant = (rules || []).filter(r => r.domains.some(d => domainCovers(d, host)));
  if (!relevant.length) return true;
  return relevant.every(r => rulePasses(r, ipState, now));
}

export function isProtectedHost(host, rules) {
  return (rules || []).some(r => r.domains.some(d => domainCovers(d, host)));
}

export function computeAllowedDomains(rules, ipState, now, settings) {
  return protectedDomains(rules).filter(d => hostAllowed(d, rules, ipState, now, settings));
}

// Rule priorities: 1 kill-switch block, 2 kill-switch allow, 3 site block, 4 site allow.
export const LOCKDOWN_RULE_ID = 100000;

export function buildLockdownBlockRule() {
  return {
    id: LOCKDOWN_RULE_ID,
    priority: 1,
    action: { type: 'block' },
    condition: { excludedRequestDomains: IP_SERVICE_DOMAINS, resourceTypes: ALL_RESOURCE_TYPES }
  };
}

export function buildLockdownAllowRule() {
  return {
    id: LOCKDOWN_RULE_ID,
    priority: 2,
    action: { type: 'allow' },
    condition: { resourceTypes: ALL_RESOURCE_TYPES }
  };
}

export function validateLockdown(input) {
  const enabled = !!input?.enabled;
  const ips = [];
  for (const raw of splitList(input?.ips)) {
    const s = raw.trim();
    if (!s) continue;
    if (!parseCidr(s)) return { ok: false, error: 'invalidIP' };
    if (!ips.includes(s)) ips.push(s);
  }
  if (enabled && !ips.length) return { ok: false, error: 'invalidIP' };
  return { ok: true, lockdown: { enabled, ips } };
}

// One permanent block rule per protected domain (covers its subdomains too).
export function buildBlockRules(domains) {
  return domains.map((d, i) => ({
    id: i + 1,
    priority: 3,
    action: { type: 'block' },
    condition: { requestDomains: [d], resourceTypes: ALL_RESOURCE_TYPES }
  }));
}

// Temporary allow rules for domains whose rules currently pass. A protected
// subdomain that is still closed is excluded, so the parent's allow rule
// cannot open it.
export function buildAllowRules(allowedDomains, allDomains) {
  const allowed = new Set(allowedDomains);
  return allowedDomains.map((d, i) => {
    const excluded = allDomains.filter(e => e !== d && e.endsWith('.' + d) && !allowed.has(e));
    const condition = { requestDomains: [d], resourceTypes: ALL_RESOURCE_TYPES };
    if (excluded.length) condition.excludedRequestDomains = excluded;
    return { id: i + 1, priority: 4, action: { type: 'allow' }, condition };
  });
}

export function safeHttpUrl(s) {
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

// Why a host is blocked right now, for the blocked page. Returns null if it may load.
//   unconfirmed: no fresh, confirmed IP
//   notOn:       the current IP is not in the list of allowed IPs
//   ipv6:        IPv4 is in the list, but an IPv6 address is not
//   blockedOn:   the current IP is one the rule blocks
function listReason(ips, ipState) {
  const outside = currentAddresses(ipState).filter(a => !ipInList(a, ips));
  if (!outside.length) return null;
  const onlyV6 = !!ipState.v4 && !outside.includes(ipState.v4);
  return { type: onlyV6 ? 'ipv6' : 'notOn', ips };
}

export function lockdownReason(settings, ipState, now) {
  if (lockdownPasses(settings, ipState, now)) return null;
  if (!isFresh(ipState, now)) return { type: 'unconfirmed', ips: [] };
  return { ...listReason(settings.lockdown.ips, ipState), lockdown: true };
}

export function blockReason(host, rules, ipState, now, settings) {
  if (hostAllowed(host, rules, ipState, now, settings)) return null;
  if (!isFresh(ipState, now)) return { type: 'unconfirmed', ips: [] };
  const lock = lockdownReason(settings, ipState, now);
  if (lock) return lock;
  const rule = rules.find(r => r.domains.some(d => domainCovers(d, host)) && !rulePasses(r, ipState, now));
  if (rule.mode === 'neverOn') return { type: 'blockedOn', ips: rule.ips };
  return listReason(rule.ips, ipState);
}
