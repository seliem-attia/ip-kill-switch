// Builds the Chrome Web Store images (and the README images, which are the same
// files) from the real extension UI. IP services are faked with documentation
// example addresses, so no real IP ever appears.
//
//   npm run store-images            (CHROME_PATH=/path/to/chrome to use another browser)
//
// Output: docs/store-images/*.jpg and dist/store-images.zip
import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { css, frames, promos } from './frames.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = join(ROOT, 'docs/store-images');
const work = mkdtempSync(join(tmpdir(), 'ipks-store-'));
const executablePath = process.env.CHROME_PATH || chromium.executablePath();
const sleep = ms => new Promise(r => setTimeout(r, ms));

// On macOS Chrome ignores --lang, so the UI language is set for the browser's bundle id.
let restoreLang = () => {};
if (process.platform === 'darwin') {
  const info = executablePath.replace(/\/Contents\/MacOS\/.*$/, '/Contents/Info');
  const id = execFileSync('defaults', ['read', info, 'CFBundleIdentifier']).toString().trim();
  execFileSync('defaults', ['write', id, 'AppleLanguages', '(en-US)']);
  restoreLang = () => execFileSync('defaults', ['delete', id, 'AppleLanguages']);
}

async function capture() {
  const ctx = await chromium.launchPersistentContext(join(work, 'profile'), {
    executablePath,
    headless: false,
    args: ['--headless=new', `--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`, '--lang=en-US'],
    locale: 'en-US',
    deviceScaleFactor: 2
  });
  let fake = { v4: '203.0.113.7', v6: '2001:db8:4f::7' };
  await ctx.route(/ipify\.org|icanhazip\.com|checkip\.amazonaws\.com|ident\.me/, route => {
    const u = route.request().url();
    const ip = /api6\.|ipv6\.|v6\./.test(u) ? fake.v6 : fake.v4;
    if (!ip) return route.abort();
    const body = u.includes('ipify') ? JSON.stringify({ ip }) : ip + '\n';
    return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body });
  });
  // Websites are never really loaded: blocked ones are stopped by the extension anyway.
  await ctx.route(/^https:\/\/(www\.)?example\.(com|org|net)\/|wikipedia\.org/, r => r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Example</h1>' }));

  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const id = sw.url().split('/')[2];
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 400, height: 900 });
  await page.goto(`chrome-extension://${id}/popup.html`);
  const send = m => page.evaluate(m => chrome.runtime.sendMessage(m), m);
  await send({ type: 'checkNow' });
  await send({ type: 'addRule', rule: { domains: 'example.com', ips: '203.0.113.7, 2001:db8:4f::/48', mode: 'onlyOn' } });
  await send({ type: 'addRule', rule: { domains: 'example.org', ips: '198.51.100.1', mode: 'neverOn' } });
  await send({ type: 'addRule', rule: { domains: 'example.net', ips: '203.0.113.99', mode: 'onlyOn' } });
  await sleep(1200);
  await page.reload();
  await sleep(1200);
  await page.screenshot({ path: join(work, 'popup.png'), fullPage: true });

  const tab = await ctx.newPage();
  await tab.setViewportSize({ width: 900, height: 800 });
  const visit = async url => { await tab.goto(url).catch(() => {}); await sleep(1500); };
  await visit('https://example.net/');
  await tab.locator('main.card').screenshot({ path: join(work, 'blocked.png') });

  fake = { v4: '198.51.100.20', v6: null };
  await send({ type: 'setSettings', settings: { lockdown: { enabled: true, ips: '203.0.113.0/24' } } });
  await send({ type: 'checkNow' });
  await visit('https://www.wikipedia.org/');
  await tab.locator('main.card').screenshot({ path: join(work, 'blocked-lockdown.png') });

  const opt = await ctx.newPage();
  await opt.setViewportSize({ width: 820, height: 1200 });
  await opt.goto(`chrome-extension://${id}/options.html`);
  await sleep(1500);
  await opt.locator('section.card', { has: opt.locator('#lockdown-form') }).screenshot({ path: join(work, 'settings.png') });
  await ctx.close();
}

async function compose() {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  copyFileSync(join(ROOT, 'icon128.png'), join(work, 'icon128.png'));
  const browser = await chromium.launch({ executablePath });
  const jobs = [...frames.map(f => [f.name, 1280, 800, f.html]), ...promos.map(p => [p.name, p.w, p.h, p.html])];
  for (const [name, w, h, html] of jobs) {
    const p = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    const file = join(work, `${name}.html`);
    writeFileSync(file, `<!doctype html><meta charset="utf-8"><style>${css}</style>${html}`);
    await p.goto('file://' + file);
    await p.evaluate(() => Promise.all([...document.images].map(i => i.decode())));
    await p.screenshot({ path: join(OUT, `${name}.jpg`), type: 'jpeg', quality: 92 });
    await p.close();
  }
  await browser.close();
  mkdirSync(join(ROOT, 'dist'), { recursive: true });
  const zip = join(ROOT, 'dist/store-images.zip');
  if (existsSync(zip)) rmSync(zip);
  execFileSync('zip', ['-qj', zip, ...jobs.map(([n]) => join(OUT, `${n}.jpg`))]);
}

try {
  await capture();
  await compose();
  console.log('Store images written to docs/store-images and dist/store-images.zip');
} finally {
  restoreLang();
  rmSync(work, { recursive: true, force: true });
}
