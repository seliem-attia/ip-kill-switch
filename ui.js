// Helpers shared by popup, options and blocked page. Everything is built with
// textContent; no user data ever goes through innerHTML.
import { isFresh, rulePasses, lockdownPasses } from './lib.js';

export const t = (key, subs) => chrome.i18n.getMessage(key, subs) || key;

export function localize(root = document) {
  document.documentElement.lang = chrome.i18n.getUILanguage();
  document.documentElement.dir = chrome.i18n.getMessage('@@bidi_dir') || 'ltr';
  root.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
  root.querySelectorAll('[data-i18n-placeholder]').forEach(el => { el.placeholder = t(el.dataset.i18nPlaceholder); });
}

export function send(message) {
  return chrome.runtime.sendMessage(message);
}

export function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v);
  }
  for (const c of [].concat(children)) if (c) node.append(c);
  return node;
}

// Fills the status block (pill, IPv4, IPv6, last check).
export function renderStatus(container, status) {
  container.replaceChildren();
  const { ipState, rules, now, checking } = status;
  const fresh = isFresh(ipState, now);
  let pillClass = 'pill bad';
  let pillText = t('statusUnknown');
  if (fresh) { pillClass = 'pill ok'; pillText = t('statusOk'); }
  else if (checking || !ipState?.ts) { pillClass = 'pill wait'; pillText = t('statusChecking'); }
  container.append(el('div', { class: pillClass, role: 'status', text: pillText }));
  if (status.settings?.lockdown?.enabled) container.append(el('p', { class: 'muted', text: '🔒 ' + t('lockdownOn') }));

  const v6 = ipState?.v6?.length ? ipState.v6.join(', ') : t('none');
  const grid = el('dl', { class: 'ipgrid' }, [
    el('dt', { text: t('ipv4') }), el('dd', { class: 'mono', dir: 'ltr', text: ipState?.v4 || t('notConfirmed') }),
    el('dt', { text: t('ipv6') }), el('dd', { class: 'mono', dir: 'ltr', text: v6 })
  ]);
  container.append(grid);
  if (ipState?.ts) {
    const secs = Math.max(0, Math.round((now - ipState.ts) / 1000));
    container.append(el('p', { class: 'muted', text: t('lastCheck', [String(secs)]) }));
  }
}

export function renderRules(list, status, onDelete) {
  list.replaceChildren();
  const { rules, ipState, now } = status;
  if (!rules.length) {
    list.append(el('li', { class: 'muted', text: t('rulesEmpty') }));
    return;
  }
  for (const rule of rules) {
    const open = rulePasses(rule, ipState, now) && lockdownPasses(status.settings, ipState, now);
    list.append(el('li', { class: 'rule' }, [
      el('div', { class: 'rule-head' }, [
        el('strong', { class: 'mono', dir: 'ltr', text: rule.domains.join(', ') }),
        el('span', { class: open ? 'tag ok' : 'tag bad', text: t(open ? 'ruleOpen' : 'ruleBlocked') })
      ]),
      el('div', { class: 'muted' }, [
        document.createTextNode(t(rule.mode === 'onlyOn' ? 'ruleOnlyOn' : 'ruleNeverOn') + ' '),
        el('span', { class: 'mono', dir: 'ltr', text: rule.ips.join(', ') })
      ]),
      el('button', {
        class: 'link danger', type: 'button', text: t('btnDelete'),
        onclick: () => { if (confirm(t('deleteConfirm'))) onDelete(rule.id); }
      })
    ]));
  }
}

export function errorText(error) {
  if (error === 'invalidDomain') return t('errInvalidDomain');
  if (error === 'invalidIP') return t('errInvalidIP');
  return t('errGeneric', [String(error || '')]);
}

// Wires up the "protect a website" form. `refresh` reloads the status.
export function setupRuleForm(form, getStatus, refresh) {
  const msg = form.querySelector('.form-msg');
  form.querySelector('#use-ip').addEventListener('click', () => {
    const s = getStatus();
    if (!s || !isFresh(s.ipState, s.now)) { msg.textContent = t('errNoCurrentIP'); msg.className = 'form-msg error'; return; }
    const ips = form.querySelector('#ips');
    const current = ips.value.split(',').map(x => x.trim()).filter(Boolean);
    for (const ip of [s.ipState.v4, ...(s.ipState.v6 || [])]) if (ip && !current.includes(ip)) current.push(ip);
    ips.value = current.join(', ');
  });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const rule = {
      domains: form.querySelector('#domains').value,
      ips: form.querySelector('#ips').value,
      mode: form.querySelector('#mode').value
    };
    const res = await send({ type: 'addRule', rule });
    if (res?.ok) {
      form.reset();
      msg.textContent = t('added');
      msg.className = 'form-msg success';
      refresh();
    } else {
      msg.textContent = errorText(res?.error);
      msg.className = 'form-msg error';
    }
  });
}
