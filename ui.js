// Helpers shared by popup, options and blocked page. Everything is built with
// textContent; no user data ever goes through innerHTML.
import { isFresh, rulePasses, lockdownPasses, lockdownReason } from './lib.js';

export const LANGUAGES = ['en', 'de', 'fa', 'ru', 'ja'];
const RTL = ['fa'];

// A language chosen in the settings overrides Chrome's UI language.
let chosen = null; // { lang, messages }

export async function loadLanguage() {
  const { settings } = await chrome.storage.local.get('settings');
  const lang = settings?.lang;
  if (!LANGUAGES.includes(lang)) { chosen = null; return; }
  const res = await fetch(chrome.runtime.getURL(`_locales/${lang}/messages.json`));
  chosen = { lang, messages: await res.json() };
}

function fromChosen(key, subs) {
  const entry = chosen?.messages[key];
  if (!entry) return null;
  const args = [].concat(subs ?? []).map(String);
  let msg = entry.message;
  for (const [name, ph] of Object.entries(entry.placeholders || {})) {
    const value = ph.content.replace(/\$(\d)/g, (_, n) => args[n - 1] ?? '');
    msg = msg.replace(new RegExp('\\$' + name + '\\$', 'gi'), () => value);
  }
  return msg.replace(/\$\$/g, '$');
}

export const t = (key, subs) => fromChosen(key, subs) ?? (chrome.i18n.getMessage(key, subs) || key);

export function localize(root = document) {
  const lang = chosen?.lang || chrome.i18n.getUILanguage();
  document.documentElement.lang = lang;
  document.documentElement.dir = chosen ? (RTL.includes(chosen.lang) ? 'rtl' : 'ltr') : (chrome.i18n.getMessage('@@bidi_dir') || 'ltr');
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

// Own line icons (no emoji). Paths are fixed strings, never user data.
const ICONS = {
  lock: ['M7 11V8a5 5 0 0 1 10 0v3', 'M5 11h14v10H5z', 'M12 15v2'],
  block: ['M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z', 'M5.6 5.6l12.8 12.8']
};

export function icon(name, size = 16) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  for (const [k, v] of Object.entries({
    viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
    'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'icon'
  })) svg.setAttribute(k, v);
  for (const d of ICONS[name]) {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

const REASON_TITLE = { notOn: 'reasonNotOn', ipv6: 'reasonIPv6', blockedOn: 'reasonBlockedOn' };

// Fills the status block (pill, IPv4, IPv6, last check). `reason` says why
// something is blocked although the IP is confirmed, see blockReason in lib.js.
export function renderStatus(container, status, reason = lockdownReason(status.settings, status.ipState, status.now)) {
  container.replaceChildren();
  const { ipState, rules, now, checking } = status;
  const fresh = isFresh(ipState, now);
  let pillClass = 'pill bad';
  let pillText = t('statusUnknown');
  if (fresh && REASON_TITLE[reason?.type]) pillText = t(REASON_TITLE[reason.type]);
  else if (fresh) { pillClass = 'pill ok'; pillText = t('statusOk'); }
  else if (checking || !ipState?.ts) { pillClass = 'pill wait'; pillText = t('statusChecking'); }
  container.append(el('div', { class: pillClass, role: 'status', text: pillText }));
  if (status.settings?.lockdown?.enabled) container.append(el('p', { class: 'muted with-icon' }, [icon('lock'), t('lockdownOn')]));

  const v6 = ipState?.v6?.length ? ipState.v6.join(', ') : t('none');
  const grid = el('dl', { class: 'ipgrid' }, [
    el('dt', { text: t('ipv4') }), el('dd', { class: 'mono', dir: 'ltr', text: ipState?.v4 || t('notConfirmed') }),
    el('dt', { text: t('ipv6') }), el('dd', { class: 'mono', dir: 'ltr', text: v6 })
  ]);
  if (reason?.ips?.length) {
    grid.append(
      el('dt', { text: t(reason.type === 'blockedOn' ? 'blockedIps' : 'allowedIps') }),
      el('dd', { class: 'mono', dir: 'ltr', text: reason.ips.join(', ') })
    );
  }
  container.append(grid);
  if (ipState?.ts) {
    const secs = Math.max(0, Math.round((now - ipState.ts) / 1000));
    container.append(el('p', { class: 'muted', text: t('lastCheck', [String(secs)]) }));
  }
}

export function renderRules(list, status, { onDelete, onEdit }) {
  const { rules, ipState, now } = status;
  // Rebuild only when something changed, so a click is never lost to a refresh.
  const isOpen = rule => rulePasses(rule, ipState, now) && lockdownPasses(status.settings, ipState, now);
  const signature = JSON.stringify(rules.map(r => [r, isOpen(r)]));
  if (list.dataset.signature === signature) return;
  list.dataset.signature = signature;
  list.replaceChildren();
  if (!rules.length) {
    list.append(el('li', { class: 'muted', text: t('rulesEmpty') }));
    return;
  }
  for (const rule of rules) {
    const open = isOpen(rule);
    list.append(el('li', { class: 'rule' }, [
      el('div', { class: 'rule-head' }, [
        el('strong', { class: 'mono', dir: 'ltr', text: rule.domains.join(', ') }),
        el('span', { class: open ? 'tag ok' : 'tag bad', text: t(open ? 'ruleOpen' : 'ruleBlocked') })
      ]),
      el('div', { class: 'muted' }, [
        document.createTextNode(t(rule.mode === 'onlyOn' ? 'ruleOnlyOn' : 'ruleNeverOn') + ' '),
        el('span', { class: 'mono', dir: 'ltr', text: rule.ips.join(', ') })
      ]),
      el('div', { class: 'rule-actions' }, [
        el('button', { class: 'link', type: 'button', text: t('btnEdit'), onclick: () => onEdit(rule) }),
        el('button', {
          class: 'link danger', type: 'button', text: t('btnDelete'),
          onclick: () => { if (confirm(t('deleteConfirm'))) onDelete(rule.id); }
        })
      ])
    ]));
  }
}

export function errorText(error) {
  if (error === 'invalidDomain') return t('errInvalidDomain');
  if (error === 'invalidIP') return t('errInvalidIP');
  if (error === 'ruleGone') return t('errRuleGone');
  return t('errGeneric', [String(error || '')]);
}

// Wires up the "protect a website" form. `refresh` reloads the status.
// The same form edits a rule: edit(rule) fills it, stopEdit(id) leaves edit mode.
export function setupRuleForm(form, getStatus, refresh) {
  const msg = form.querySelector('.form-msg');
  const title = document.getElementById('form-title');
  const submit = form.querySelector('[type=submit]');
  const cancel = form.querySelector('#cancel-edit');
  let editing = null;

  function setEditing(id) {
    editing = id;
    title.textContent = t(id ? 'editTitle' : 'addTitle');
    submit.textContent = t(id ? 'btnSave' : 'btnAdd');
    cancel.hidden = !id;
  }
  function edit(rule) {
    form.querySelector('#domains').value = rule.domains.join(', ');
    form.querySelector('#ips').value = rule.ips.join(', ');
    form.querySelector('#mode').value = rule.mode;
    msg.textContent = '';
    setEditing(rule.id);
    title.scrollIntoView({ block: 'start' });
    form.querySelector('#domains').focus({ preventScroll: true });
  }
  function stopEdit(id) {
    if (!editing || (id && id !== editing)) return;
    form.reset();
    msg.textContent = '';
    setEditing(null);
  }
  cancel.addEventListener('click', () => stopEdit());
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
    const wasEditing = editing;
    const res = await send(wasEditing ? { type: 'updateRule', id: wasEditing, rule } : { type: 'addRule', rule });
    if (res?.ok) {
      form.reset();
      setEditing(null);
      msg.textContent = t(wasEditing ? 'saved' : 'added');
      msg.className = 'form-msg success';
      refresh();
    } else {
      msg.textContent = errorText(res?.error);
      msg.className = 'form-msg error';
    }
  });
  return { edit, stopEdit };
}
