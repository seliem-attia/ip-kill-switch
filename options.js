import { localize, send, renderStatus, renderRules, setupRuleForm, el, t, errorText } from './ui.js';

let status = null;

async function refresh() {
  status = await send({ type: 'getStatus' });
  if (!status) return;
  renderStatus(document.getElementById('status'), status);
  renderRules(document.getElementById('rules'), status, async id => {
    await send({ type: 'deleteRule', id });
    refresh();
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

localize();
setupRuleForm(document.getElementById('rule-form'), () => status, refresh);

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
