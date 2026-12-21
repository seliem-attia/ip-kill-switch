import { LANGUAGES, loadLanguage, localize, send, renderStatus, renderRules, setupRuleForm, el, t, errorText } from './ui.js';

let status = null;

async function refresh() {
  status = await send({ type: 'getStatus' });
  if (!status) return;
  renderStatus(document.getElementById('status'), status);
  renderRules(document.getElementById('rules'), status, {
    onEdit: rule => ruleForm.edit(rule),
    onDelete: async id => {
      await send({ type: 'deleteRule', id });
      ruleForm.stopEdit(id);
      refresh();
    }
  });
  const logEnabled = document.getElementById('log-enabled');
  logEnabled.checked = !!status.settings.log;
  document.getElementById('log-card').hidden = !status.settings.log;
  const log = document.getElementById('log');
  log.replaceChildren();
  if (!status.log.length) log.append(el('li', { class: 'muted', text: t('logEmpty') }));
  for (const entry of status.log.slice().reverse()) {
    log.append(el('li', {}, [
      el('span', { class: 'muted', text: new Date(entry.t).toLocaleTimeString() + ' ' }),
      el('span', { class: 'mono', dir: 'ltr', text: entry.d })
    ]));
  }
}

await loadLanguage();
localize();
const ruleForm = setupRuleForm(document.getElementById('rule-form'), () => status, refresh);

document.getElementById('check-now').addEventListener('click', async e => {
  e.target.disabled = true;
  await send({ type: 'checkNow' });
  e.target.disabled = false;
  refresh();
});

document.getElementById('log-enabled').addEventListener('change', async e => {
  await send({ type: 'setSettings', settings: { log: e.target.checked } });
  refresh();
});

document.getElementById('clear-log').addEventListener('click', async () => {
  await send({ type: 'clearLog' });
  refresh();
});

document.getElementById('export').addEventListener('click', () => {
  const data = JSON.stringify({ version: 1, rules: status?.rules || [] }, null, 2);
  const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  const a = el('a', { href: url, download: 'ip-kill-switch-rules.json' });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

const fileInput = document.getElementById('import-file');
document.getElementById('import').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', async () => {
  const msg = document.getElementById('import-msg');
  const file = fileInput.files[0];
  fileInput.value = '';
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    const rules = Array.isArray(parsed) ? parsed : parsed.rules;
    const res = await send({ type: 'importRules', rules });
    msg.textContent = res?.ok ? t('importDone') : t('importFailed') + ' ' + errorText(res?.error);
    msg.className = res?.ok ? 'form-msg success' : 'form-msg error';
  } catch {
    msg.textContent = t('importFailed');
    msg.className = 'form-msg error';
  }
  refresh();
});

chrome.storage.session.onChanged.addListener(refresh);
refresh();
setInterval(refresh, 2000);

// ---------- Global kill switch ----------
const lockForm = document.getElementById('lockdown-form');
const lockMsg = document.getElementById('lockdown-msg');
let lockFilled = false;

function fillLockdown() {
  if (lockFilled || !status) return;
  lockFilled = true;
  document.getElementById('lockdown-enabled').checked = !!status.settings.lockdown?.enabled;
  document.getElementById('lockdown-ips').value = (status.settings.lockdown?.ips || []).join(', ');
  document.getElementById('webrtc-enabled').checked = !!status.settings.webrtc;
}
setInterval(fillLockdown, 200);

document.getElementById('lockdown-use-ip').addEventListener('click', () => {
  const s = status?.ipState;
  if (!s || !(s.v4 || s.v6Confirmed)) { lockMsg.textContent = t('errNoCurrentIP'); lockMsg.className = 'form-msg error'; return; }
  const input = document.getElementById('lockdown-ips');
  const current = input.value.split(',').map(x => x.trim()).filter(Boolean);
  for (const ip of [s.v4, ...(s.v6 || [])]) if (ip && !current.includes(ip)) current.push(ip);
  input.value = current.join(', ');
});

lockForm.addEventListener('submit', async e => {
  e.preventDefault();
  const res = await send({ type: 'setSettings', settings: { lockdown: {
    enabled: document.getElementById('lockdown-enabled').checked,
    ips: document.getElementById('lockdown-ips').value
  } } });
  lockMsg.textContent = res?.ok ? t('saved') : errorText(res?.error);
  lockMsg.className = res?.ok ? 'form-msg success' : 'form-msg error';
  refresh();
});

// ---------- WebRTC ----------
document.getElementById('webrtc-enabled').addEventListener('change', async e => {
  const box = e.target;
  if (box.checked) {
    const granted = await chrome.permissions.request({ permissions: ['privacy'] });
    if (!granted) { box.checked = false; return; }
    await send({ type: 'setSettings', settings: { webrtc: true } });
  } else {
    await send({ type: 'setSettings', settings: { webrtc: false } });
    await chrome.permissions.remove({ permissions: ['privacy'] }).catch(() => {});
  }
  refresh();
});

// ---------- Language ----------
const langSelect = document.getElementById('lang-select');
const NATIVE = { en: 'English', de: 'Deutsch', fa: 'فارسی', ru: 'Русский', ja: '日本語' };
langSelect.append(el('option', { value: 'auto', text: t('langAuto') }));
for (const code of LANGUAGES) langSelect.append(el('option', { value: code, text: NATIVE[code], lang: code }));
chrome.storage.local.get('settings').then(({ settings }) => { langSelect.value = settings?.lang || 'auto'; });
langSelect.addEventListener('change', async () => {
  await send({ type: 'setSettings', settings: { lang: langSelect.value } });
  location.reload();
});

// ---------- Check interval ----------
const intervalSelect = document.getElementById('interval-select');
for (const n of [1, 2, 5, 10]) {
  intervalSelect.append(el('option', { value: String(n), text: n === 1 ? t('intervalOne') : t('intervalMany', [String(n)]) }));
}
chrome.storage.local.get('settings').then(({ settings }) => { intervalSelect.value = String(settings?.interval || 1); });
intervalSelect.addEventListener('change', async () => {
  await send({ type: 'setSettings', settings: { interval: Number(intervalSelect.value) } });
});

// ---------- IP services ----------
function renderServices(list) {
  const ul = document.getElementById('services');
  ul.replaceChildren(...(list || []).map(s => {
    const label = t({ paused: 'servicePaused', active: 'serviceActive', silent: 'serviceSilent' }[s.state] || 'serviceUnknown');
    const detail = s.state === 'active' && s.ms != null ? ` · ${s.ms} ms` : '';
    return el('li', {}, [
      el('span', { class: 'mono', dir: 'ltr', text: s.host }),
      el('span', { class: 'pill small ' + (s.state === 'paused' ? 'bad' : s.state === 'active' ? 'ok' : ''), text: label + detail })
    ]);
  }));
}
setInterval(async () => renderServices((await send({ type: 'getStatus' }))?.services), 2000);
send({ type: 'getStatus' }).then(st => renderServices(st?.services));
