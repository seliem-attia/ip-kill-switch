import { loadLanguage, localize, send, renderStatus, t, icon } from './ui.js';

document.getElementById('shield').append(icon('block', 44));
import { blockReason, safeHttpUrl } from './lib.js';

const target = safeHttpUrl(new URLSearchParams(location.search).get('u'));
const host = target ? new URL(target).hostname : '';
const openBtn = document.getElementById('open');

const REASON_TEXT = {
  unconfirmed: 'reasonUnconfirmedText',
  notOn: 'reasonNotOnText',
  ipv6: 'reasonIPv6Text',
  blockedOn: 'reasonBlockedOnText'
};

await loadLanguage();
localize();
document.getElementById('site').textContent = host || '–';

async function refresh() {
  const status = await send({ type: 'getStatus' });
  if (!status) return;
  const reason = blockReason(host, status.rules, status.ipState, status.now, status.settings);
  const allowed = !!target && !reason;
  renderStatus(document.getElementById('status'), status, reason);
  if (reason) {
    document.getElementById('reason').textContent = t(reason.lockdown && reason.type === 'notOn' ? 'reasonLockdownText' : REASON_TEXT[reason.type]);
  }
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
