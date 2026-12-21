import {
  STALE_MS, parseIPv4, parseIPv6, isFresh, validateRule, migrateLegacyRules,
  protectedDomains, computeAllowedDomains, buildBlockRules, buildAllowRules,
  isProtectedHost, hostAllowed, lockdownPasses, validateLockdown,
  buildLockdownBlockRule, buildLockdownAllowRule
} from './lib.js';
import { learn, pick, describe, INTERVALS, DEFAULT_INTERVAL, FULL_EVERY_MS } from './services.js';

// How it works
// - Every protected domain has a permanent "block" rule in Chrome itself
//   (declarativeNetRequest). It survives restarts and a sleeping service worker.
// - While a fresh IP check confirms that a domain's rules pass, a temporary
//   "allow" session rule opens it. Session rules disappear when Chrome closes.
// - Any failed check, IP change or stale result removes the allow rules at once.

const TIMEOUT_MS = 3000;
const ALARM = 'watchdog';
const LOG_MAX = 100;
const LOG_AGE_MS = 24 * 60 * 60 * 1000;

const V4_SERVICES = [
  { id: 'ipify-v4', url: 'https://api.ipify.org?format=json', json: true },
  { id: 'icanhazip-v4', url: 'https://ipv4.icanhazip.com/' },
  { id: 'amazon-v4', url: 'https://checkip.amazonaws.com/' },
  { id: 'identme-v4', url: 'https://v4.ident.me/' }
];
const V6_SERVICES = [
  { id: 'ipify-v6', url: 'https://api6.ipify.org?format=json', json: true },
  { id: 'icanhazip-v6', url: 'https://ipv6.icanhazip.com/' },
  { id: 'identme-v6', url: 'https://v6.ident.me/' }
];
const SERVICE_BY_ID = Object.fromEntries([...V4_SERVICES, ...V6_SERVICES].map(s => [s.id, s]));
const V4_IDS = V4_SERVICES.map(s => s.id);
const V6_IDS = V6_SERVICES.map(s => s.id);

let rules = [];
const DEFAULT_SETTINGS = { log: false, webrtc: false, lang: 'auto', interval: DEFAULT_INTERVAL, lockdown: { enabled: false, ips: [] } };
const LANGS = ['auto', 'en', 'de', 'fa', 'ru', 'ja'];
let chosenMessages = null; // messages of the language picked in the settings

async function loadMessages() {
  chosenMessages = null;
  if (settings.lang && settings.lang !== 'auto') {
    const res = await fetch(chrome.runtime.getURL(`_locales/${settings.lang}/messages.json`));
    chosenMessages = await res.json();
  }
}
const msg = key => chosenMessages?.[key]?.message || chrome.i18n.getMessage(key);
let settings = { ...DEFAULT_SETTINGS };
let ipState = { v4: null, v6: [], v6Confirmed: null, ts: null };
let health = {};          // learned per IP service, see services.js
let healthSaveTimer = null;
let lastFull = 0;
let allowedDomains = [];
let checking = null;
let generation = 0; // bumped on every network change; older check results are discarded
let pollTimer = null;
let expiryTimer = null;

// ---------- Start-up ----------

const ready = init();

async function init() {
  const session = await chrome.storage.session.get(['ipState', 'allowedDomains']);
  if (session.ipState) ipState = session.ipState;
  if (Array.isArray(session.allowedDomains)) allowedDomains = session.allowedDomains;

  const local = await chrome.storage.local.get(['rulesV2', 'rules', 'settings', 'serviceHealth']);
  health = local.serviceHealth || {};
  if (Array.isArray(local.rulesV2)) {
    rules = local.rulesV2;
  } else if (Array.isArray(local.rules)) {
    rules = migrateLegacyRules(local.rules);
    await chrome.storage.local.set({ rulesV2: rules });
  }
  // The 2.3 block log stored visited domains with IPs. Remove it for privacy.
  await chrome.storage.local.remove(['rules', 'blockLog']);
  settings = { ...DEFAULT_SETTINGS, ...(local.settings || {}) };
  await applyWebrtc();
  await loadMessages().catch(() => {});

  await syncBlockRules();
  await refreshAllows(); // closes everything if the stored IP result is stale
  await chrome.alarms.create(ALARM, { periodInMinutes: 0.5 });
  schedulePoll(0);
}

chrome.runtime.onInstalled.addListener(async details => {
  await ready;
  if (details.reason === 'install') chrome.runtime.openOptionsPage();
});
chrome.runtime.onStartup.addListener(() => ready);

chrome.alarms.onAlarm.addListener(async alarm => {
  if (alarm.name !== ALARM) return;
  await ready;
  await refreshAllows();
  schedulePoll(0);
});

// ---------- IP detection ----------

// Asks one service. Returns { id, ip, ok, ms }.
async function ask(id, parse) {
  const service = SERVICE_BY_ID[id];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const started = performance.now();
  let ip = null;
  try {
    const res = await fetch(service.url, { cache: 'no-store', credentials: 'omit', signal: controller.signal });
    if (res.ok) {
      const text = (await res.text()).trim();
      const raw = service.json ? JSON.parse(text).ip : text;
      if (typeof raw === 'string' && parse(raw.trim()) !== null) ip = raw.trim();
    }
  } catch {
    ip = null;
  } finally {
    clearTimeout(timer);
  }
  return { id, ip, ok: ip !== null, ms: Math.round(performance.now() - started) };
}

function remember(results) {
  health = learn(health, results, Date.now());
  if (healthSaveTimer) return;
  healthSaveTimer = setTimeout(() => {
    healthSaveTimer = null;
    chrome.storage.local.set({ serviceHealth: health });
  }, 15000);
}

// Asks the best two services first and the others only when needed.
// IPv4 counts as confirmed only if at least two services agree and none disagrees.
async function detectIPv4() {
  const order = pick(V4_IDS, health, V4_IDS.length, Date.now());
  let results = await Promise.all(order.slice(0, 2).map(id => ask(id, parseIPv4)));
  const agree = results.length === 2 && results[0].ok && results[0].ip === results[1].ip;
  if (!agree) results = results.concat(await Promise.all(order.slice(2).map(id => ask(id, parseIPv4))));
  remember(results);
  const answers = results.filter(r => r.ok).map(r => r.ip);
  const distinct = [...new Set(answers)];
  return distinct.length === 1 && answers.length >= 2 ? distinct[0] : null;
}

// Every IPv6 address any service reports is kept, so a leak is not missed.
// An address counts as confirmed (usable on IPv6-only networks) if two services agree.
// If the first two do not agree, or none answers, the remaining service is asked too.
async function detectIPv6() {
  const order = pick(V6_IDS, health, V6_IDS.length, Date.now());
  let results = await Promise.all(order.slice(0, 2).map(id => ask(id, parseIPv6)));
  const agree = results[0].ok && results[1].ok && parseIPv6(results[0].ip) === parseIPv6(results[1].ip);
  if (!agree) results = results.concat(await Promise.all(order.slice(2).map(id => ask(id, parseIPv6))));
  remember(results);
  const seen = new Map();
  for (const r of results) {
    if (!r.ok) continue;
    const n = parseIPv6(r.ip);
    const entry = seen.get(n) || { ip: r.ip, count: 0 };
    entry.count++;
    seen.set(n, entry);
  }
  const entries = [...seen.values()];
  const confirmed = entries.length === 1 && entries[0].count >= 2 ? entries[0].ip : null;
  return { all: entries.map(e => e.ip), confirmed };
}

// Full check: IPv4 and IPv6.
function check() {
  if (checking) return checking;
  const gen = generation;
  checking = (async () => {
    const [v4, v6] = await Promise.all([detectIPv4(), detectIPv6()]);
    if (gen !== generation) return; // the network changed during this check
    lastFull = Date.now();
    ipState = { v4, v6: v6.all, v6Confirmed: v6.confirmed, ts: Date.now() };
    await chrome.storage.session.set({ ipState }); // also keeps the worker awake
    await refreshAllows();
  })().finally(() => {
    checking = null;
  });
  return checking;
}

// Quick check between full checks: two IPv4 services. If both still report the
// confirmed address, the lease is renewed. A different address closes everything
// at once; anything unclear falls back to a full check.
function quickCheck() {
  if (checking) return checking;
  if (!ipState.v4 || !ipState.ts) return check();
  const gen = generation;
  const known = ipState.v4;
  checking = (async () => {
    const ids = pick(V4_IDS, health, 2, Date.now());
    const results = await Promise.all(ids.map(id => ask(id, parseIPv4)));
    remember(results);
    if (gen !== generation) return;
    const answers = results.filter(r => r.ok).map(r => r.ip);
    if (answers.length === 2 && answers.every(ip => ip === known)) {
      ipState = { ...ipState, ts: Date.now() };
      await chrome.storage.session.set({ ipState });
      await refreshAllows();
      return 'renewed';
    }
    if (answers.some(ip => ip !== known)) {
      ipState = { v4: null, v6: [], v6Confirmed: null, ts: null };
      await chrome.storage.session.set({ ipState });
      await refreshAllows();
    }
    return 'unclear';
  })().finally(() => {
    checking = null;
  });
  return checking.then(r => (r === 'unclear' ? check() : r));
}

const needsPolling = () => rules.length > 0 || !!settings.lockdown?.enabled;
const intervalMs = () => (INTERVALS.includes(settings.interval) ? settings.interval : DEFAULT_INTERVAL) * 1000;

function schedulePoll(delay) {
  clearTimeout(pollTimer);
  if (!needsPolling() && delay > 0) return;
  pollTimer = setTimeout(async () => {
    try {
      const full = intervalMs() >= FULL_EVERY_MS || Date.now() - lastFull >= FULL_EVERY_MS;
      await (full ? check() : quickCheck());
    } catch (e) {
      console.error('IP check failed', e);
      await refreshAllows();
    } finally {
      if (needsPolling()) schedulePoll(intervalMs());
    }
  }, delay);
}

// ---------- Network changes ----------

// When the network changes (Wi-Fi lost, VPN tunnel down, new address), close
// everything at once instead of waiting for the next poll, then check again.
// Results of a check that started before the change are thrown away.
async function lockNow(reason) {
  await ready;
  if (!needsPolling()) return;
  generation++;
  checking = null;
  ipState = { v4: null, v6: [], v6Confirmed: null, ts: null };
  await chrome.storage.session.set({ ipState });
  await refreshAllows();
  console.info('Network change, closed protected websites:', reason);
  schedulePoll(300);
}

self.addEventListener('offline', () => lockNow('offline'));
self.addEventListener('online', () => lockNow('online'));
navigator.connection?.addEventListener('change', () => lockNow('connection change'));

const NETWORK_ERRORS = new Set([
  'net::ERR_NETWORK_CHANGED',
  'net::ERR_INTERNET_DISCONNECTED',
  'net::ERR_ADDRESS_UNREACHABLE',
  'net::ERR_NETWORK_ACCESS_DENIED'
]);

chrome.webNavigation.onErrorOccurred.addListener(details => {
  if (NETWORK_ERRORS.has(details.error)) lockNow(details.error);
});

// ---------- Chrome rules ----------

async function doSyncBlockRules() {
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: existing.map(r => r.id),
    addRules: [
      ...buildBlockRules(protectedDomains(rules)),
      ...(settings.lockdown?.enabled ? [buildLockdownBlockRule()] : [])
    ]
  });
}

// Rule updates are serialised so two refreshes cannot interleave.
let refreshChain = Promise.resolve();
function refreshAllows() {
  refreshChain = refreshChain.then(doRefreshAllows, doRefreshAllows);
  return refreshChain;
}

let blockChain = Promise.resolve();
function syncBlockRules() {
  blockChain = blockChain.then(doSyncBlockRules, doSyncBlockRules);
  return blockChain;
}

async function doRefreshAllows() {
  const now = Date.now();
  const next = computeAllowedDomains(rules, ipState, now, settings);
  const existing = await chrome.declarativeNetRequest.getSessionRules();
  const wanted = buildAllowRules(next, protectedDomains(rules));
  const lockOpen = settings.lockdown?.enabled && lockdownPasses(settings, ipState, now);
  if (lockOpen) wanted.push(buildLockdownAllowRule());
  if (JSON.stringify(existing.map(r => r.condition)) !== JSON.stringify(wanted.map(r => r.condition))) {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: existing.map(r => r.id),
      addRules: wanted
    });
  }
  allowedDomains = next;
  await chrome.storage.session.set({ allowedDomains });
  updateBadge(now);

  // Close again on time even if the next check hangs.
  clearTimeout(expiryTimer);
  if ((allowedDomains.length || lockOpen) && ipState.ts) {
    expiryTimer = setTimeout(refreshAllows, Math.max(0, ipState.ts + STALE_MS - now) + 200);
  }
}

function updateBadge(now) {
  if (!needsPolling()) {
    chrome.action.setBadgeText({ text: '' });
    chrome.action.setTitle({ title: msg('extName') });
    return;
  }
  const ok = isFresh(ipState, now) && lockdownPasses(settings, ipState, now);
  chrome.action.setBadgeText({ text: ok ? ' ' : '!' }); // a plain space shows a small coloured dot
  chrome.action.setBadgeBackgroundColor({ color: ok ? '#1a7f37' : '#cf222e' });
  chrome.action.setTitle({ title: msg(ok ? 'badgeOk' : isFresh(ipState, now) ? 'badgeNotTrusted' : 'badgeUnknown') });
}

// ---------- WebRTC ----------

// Optional: stops WebRTC from revealing the real IP outside the VPN/proxy.
// Needs the optional "privacy" permission, which the options page requests.
async function applyWebrtc() {
  if (!chrome.privacy?.network?.webRTCIPHandlingPolicy) return;
  try {
    if (settings.webrtc) {
      await chrome.privacy.network.webRTCIPHandlingPolicy.set({ value: 'disable_non_proxied_udp' });
    } else {
      await chrome.privacy.network.webRTCIPHandlingPolicy.clear({});
    }
  } catch (e) {
    console.error('WebRTC setting failed', e);
  }
}

chrome.permissions.onRemoved.addListener(async perms => {
  if (perms.permissions?.includes('privacy') && settings.webrtc) {
    settings = { ...settings, webrtc: false };
    await chrome.storage.local.set({ settings });
  }
});

// ---------- Blocked page ----------

chrome.webNavigation.onErrorOccurred.addListener(async details => {
  if (details.frameId !== 0 || details.error !== 'net::ERR_BLOCKED_BY_CLIENT') return;
  await ready;
  let url;
  try {
    url = new URL(details.url);
  } catch {
    return;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  const host = url.hostname;
  if (!isProtectedHost(host, rules) && !settings.lockdown?.enabled) return;
  if (hostAllowed(host, rules, ipState, Date.now(), settings)) return; // blocked by something else
  if (settings.log) await addLog(host);
  chrome.tabs.update(details.tabId, {
    url: chrome.runtime.getURL('blocked.html') + '?u=' + encodeURIComponent(url.href)
  });
});

async function addLog(domain) {
  const { log = [] } = await chrome.storage.session.get('log');
  const now = Date.now();
  const next = log.filter(e => now - e.t < LOG_AGE_MS);
  next.push({ t: now, d: domain });
  await chrome.storage.session.set({ log: next.slice(-LOG_MAX) });
}

// ---------- Messages from the popup, options and blocked pages ----------

async function saveRules(nextRules) {
  rules = nextRules;
  await chrome.storage.local.set({ rulesV2: rules });
  await syncBlockRules();
  await refreshAllows();
  schedulePoll(0);
}

async function handle(msg) {
  await ready;
  switch (msg?.type) {
    case 'getStatus': {
      const { log = [] } = await chrome.storage.session.get('log');
      const now = Date.now();
      const services = describe([...V4_IDS, ...V6_IDS], health, now).map(s => ({ ...s, host: new URL(SERVICE_BY_ID[s.id].url).hostname }));
      return { ipState, rules, settings, allowedDomains, log, services, now, checking: !!checking };
    }
    case 'checkNow':
      await check();
      return { ok: true };
    case 'addRule': {
      const v = validateRule({ ...msg.rule, id: undefined });
      if (!v.ok) return v;
      await saveRules([...rules, v.rule]);
      return { ok: true };
    }
    case 'updateRule': {
      if (!rules.some(r => r.id === msg.id)) return { ok: false, error: 'ruleGone' };
      const v = validateRule({ ...msg.rule, id: msg.id });
      if (!v.ok) return v;
      await saveRules(rules.map(r => (r.id === msg.id ? v.rule : r)));
      return { ok: true };
    }
    case 'deleteRule':
      await saveRules(rules.filter(r => r.id !== msg.id));
      return { ok: true };
    case 'importRules': {
      if (!Array.isArray(msg.rules)) return { ok: false, error: 'invalidRule' };
      const imported = [];
      for (const r of msg.rules) {
        const v = validateRule({ ...r, id: undefined });
        if (!v.ok) return v;
        imported.push(v.rule);
      }
      await saveRules(imported);
      return { ok: true };
    }
    case 'setSettings': {
      const next = { ...settings };
      const input = msg.settings || {};
      if ('log' in input) next.log = !!input.log;
      if ('webrtc' in input) next.webrtc = !!input.webrtc;
      if ('interval' in input) {
        if (!INTERVALS.includes(input.interval)) return { ok: false, error: 'invalidInterval' };
        next.interval = input.interval;
      }
      if ('lang' in input) {
        if (!LANGS.includes(input.lang)) return { ok: false, error: 'invalidLanguage' };
        next.lang = input.lang;
      }
      if ('lockdown' in input) {
        const v = validateLockdown(input.lockdown);
        if (!v.ok) return v;
        next.lockdown = v.lockdown;
      }
      settings = next;
      await chrome.storage.local.set({ settings });
      if (!settings.log) await chrome.storage.session.remove('log');
      await applyWebrtc();
      await loadMessages().catch(() => {});
      updateBadge(Date.now());
      await syncBlockRules();
      await refreshAllows();
      schedulePoll(0);
      return { ok: true };
    }
    case 'clearLog':
      await chrome.storage.session.remove('log');
      return { ok: true };
    default:
      return { ok: false, error: 'unknownMessage' };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  handle(msg).then(sendResponse, e => sendResponse({ ok: false, error: String(e?.message || e) }));
  return true;
});
