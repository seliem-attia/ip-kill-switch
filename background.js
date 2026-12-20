import {
  STALE_MS, parseIPv4, parseIPv6, isFresh, validateRule, migrateLegacyRules,
  protectedDomains, computeAllowedDomains, buildBlockRules, buildAllowRules,
  isProtectedHost, hostAllowed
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
let settings = { log: false };
let ipState = { v4: null, v6: [], ts: null };
let allowedDomains = [];
let checking = null;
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
  settings = { log: false, ...(local.settings || {}) };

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
async function detectIPv6() {
  const answers = await Promise.all(V6_SERVICES.map(fetchOne));
  const seen = new Map();
  for (const a of answers) {
    const n = parseIPv6(a);
    if (n !== null && !seen.has(n)) seen.set(n, a);
  }
  return [...seen.values()];
}

function check() {
  if (checking) return checking;
  checking = (async () => {
    const [v4, v6] = await Promise.all([detectIPv4(), detectIPv6()]);
    ipState = { v4, v6, ts: Date.now() };
    await chrome.storage.session.set({ ipState }); // also keeps the worker awake
    await refreshAllows();
  })().finally(() => {
    checking = null;
  });
  return checking;
}

function schedulePoll(delay) {
  clearTimeout(pollTimer);
  if (!rules.length && delay > 0) return;
  pollTimer = setTimeout(async () => {
    try {
      await check();
    } catch (e) {
      console.error('IP check failed', e);
      await refreshAllows();
    } finally {
      if (rules.length) schedulePoll(POLL_MS);
    }
  }, delay);
}

// ---------- Chrome rules ----------

async function doSyncBlockRules() {
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: existing.map(r => r.id),
    addRules: buildBlockRules(protectedDomains(rules))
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
  const next = computeAllowedDomains(rules, ipState, now);
  const existing = await chrome.declarativeNetRequest.getSessionRules();
  const wanted = buildAllowRules(next, protectedDomains(rules));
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
  if (allowedDomains.length && ipState.ts) {
    expiryTimer = setTimeout(refreshAllows, Math.max(0, ipState.ts + STALE_MS - now) + 200);
  }
}

function updateBadge(now) {
  if (!rules.length) {
    chrome.action.setBadgeText({ text: '' });
    chrome.action.setTitle({ title: chrome.i18n.getMessage('extName') });
    return;
  }
  const ok = isFresh(ipState, now);
  chrome.action.setBadgeText({ text: ok ? '✓' : '!' });
  chrome.action.setBadgeBackgroundColor({ color: ok ? '#1a7f37' : '#cf222e' });
  chrome.action.setTitle({ title: chrome.i18n.getMessage(ok ? 'badgeOk' : 'badgeUnknown') });
}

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
  if (!isProtectedHost(host, rules)) return;
  if (hostAllowed(host, rules, ipState, Date.now())) return; // blocked by something else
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
    case 'setSettings':
      settings = { ...settings, log: !!msg.settings?.log };
      await chrome.storage.local.set({ settings });
      if (!settings.log) await chrome.storage.session.remove('log');
      return { ok: true };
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
