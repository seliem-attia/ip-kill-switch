import {
  STALE_MS, parseIPv4, parseIPv6, isFresh, validateRule, migrateLegacyRules,
  protectedDomains, computeAllowedDomains, buildBlockRules, buildAllowRules,
  isProtectedHost, hostAllowed, lockdownPasses, validateLockdown,
  buildLockdownBlockRule, buildLockdownAllowRule
} from './lib.js';

// How it works
// - Every protected domain has a permanent "block" rule in Chrome itself
//   (declarativeNetRequest). It survives restarts and a sleeping service worker.
// - While a fresh IP check confirms that a domain's rules pass, a temporary
//   "allow" session rule opens it. Session rules disappear when Chrome closes.
// - Any failed check, IP change or stale result removes the allow rules at once.

const POLL_MS = 5000;
const TIMEOUT_MS = 3000;
const ALARM = 'watchdog';
const LOG_MAX = 100;
const LOG_AGE_MS = 24 * 60 * 60 * 1000;

const V4_SERVICES = [
  { url: 'https://api.ipify.org?format=json', json: true },
  { url: 'https://ipv4.icanhazip.com/' },
  { url: 'https://checkip.amazonaws.com/' },
  { url: 'https://v4.ident.me/' }
];
const V6_SERVICES = [
  { url: 'https://api6.ipify.org?format=json', json: true },
  { url: 'https://ipv6.icanhazip.com/' },
  { url: 'https://v6.ident.me/' }
];

let rules = [];
const DEFAULT_SETTINGS = { log: false, webrtc: false, lang: 'auto', lockdown: { enabled: false, ips: [] } };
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

  const local = await chrome.storage.local.get(['rulesV2', 'rules', 'settings']);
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

async function fetchOne(service) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(service.url, { cache: 'no-store', credentials: 'omit', signal: controller.signal });
    if (!res.ok) return null;
    const text = (await res.text()).trim();
    if (!service.json) return text;
    const ip = JSON.parse(text).ip;
    return typeof ip === 'string' ? ip.trim() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function shuffled(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// IPv4 counts as confirmed only if at least two services agree and none disagrees.
async function detectIPv4() {
  const services = shuffled(V4_SERVICES);
  let answers = (await Promise.all(services.slice(0, 2).map(fetchOne))).filter(ip => parseIPv4(ip) !== null);
  if (!(answers.length === 2 && answers[0] === answers[1])) {
    const more = (await Promise.all(services.slice(2).map(fetchOne))).filter(ip => parseIPv4(ip) !== null);
    answers = answers.concat(more);
  }
  const distinct = [...new Set(answers)];
  return distinct.length === 1 && answers.length >= 2 ? distinct[0] : null;
}

// Every IPv6 address any service reports is kept, so a leak is not missed.
// An address counts as confirmed (usable on IPv6-only networks) if two services agree.
async function detectIPv6() {
  const answers = await Promise.all(V6_SERVICES.map(fetchOne));
  const seen = new Map();
  for (const a of answers) {
    const n = parseIPv6(a);
    if (n === null) continue;
    const entry = seen.get(n) || { ip: a, count: 0 };
    entry.count++;
    seen.set(n, entry);
  }
  const entries = [...seen.values()];
  const confirmed = entries.length === 1 && entries[0].count >= 2 ? entries[0].ip : null;
  return { all: entries.map(e => e.ip), confirmed };
}

function check() {
  if (checking) return checking;
  const gen = generation;
  checking = (async () => {
    const [v4, v6] = await Promise.all([detectIPv4(), detectIPv6()]);
    if (gen !== generation) return; // the network changed during this check
    ipState = { v4, v6: v6.all, v6Confirmed: v6.confirmed, ts: Date.now() };
    await chrome.storage.session.set({ ipState }); // also keeps the worker awake
    await refreshAllows();
  })().finally(() => {
    checking = null;
  });
  return checking;
}

const needsPolling = () => rules.length > 0 || !!settings.lockdown?.enabled;

function schedulePoll(delay) {
  clearTimeout(pollTimer);
  if (!needsPolling() && delay > 0) return;
  pollTimer = setTimeout(async () => {
    try {
      await check();
    } catch (e) {
      console.error('IP check failed', e);
      await refreshAllows();
    } finally {
      if (needsPolling()) schedulePoll(POLL_MS);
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
  chrome.action.setTitle({ title: msg(ok ? 'badgeOk' : 'badgeUnknown') });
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
      return { ipState, rules, settings, allowedDomains, log, now: Date.now(), checking: !!checking };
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
