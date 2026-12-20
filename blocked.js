import { loadLanguage, localize, send, renderStatus, t, icon } from './ui.js';

document.getElementById('shield').append(icon('block', 44));
import { hostAllowed, isProtectedHost, safeHttpUrl } from './lib.js';

const target = safeHttpUrl(new URLSearchParams(location.search).get('u'));
const host = target ? new URL(target).hostname : '';
const openBtn = document.getElementById('open');

await loadLanguage();
localize();
document.getElementById('site').textContent = host || '–';

async function refresh() {
  const status = await send({ type: 'getStatus' });
  if (!status) return;
  renderStatus(document.getElementById('status'), status);
  const lockdownOnly = status.settings.lockdown?.enabled && !isProtectedHost(host, status.rules);
  document.getElementById('reason').textContent = t(lockdownOnly ? 'blockedReasonLockdown' : 'blockedReason');
  const allowed = !!target && hostAllowed(host, status.rules, status.ipState, status.now, status.settings);
  openBtn.disabled = !allowed;
  if (allowed) location.replace(target);
}

openBtn.addEventListener('click', () => { if (target) location.replace(target); });
document.getElementById('check-now').addEventListener('click', async e => {
  e.target.disabled = true;
  await send({ type: 'checkNow' });
  e.target.disabled = false;
  refresh();
});
chrome.storage.session.onChanged.addListener(refresh);
refresh();
setInterval(refresh, 2000);
