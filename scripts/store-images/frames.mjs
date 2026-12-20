// Layout of the store images. Icons are drawn here as SVG; no emoji.
export const css = `
*{box-sizing:border-box;margin:0}
body{font-family:-apple-system,BlinkMacSystemFont,"Inter","Segoe UI",Roboto,"Noto Sans",sans-serif;color:#0f1115;-webkit-font-smoothing:antialiased}
.frame{width:1280px;height:800px;background:linear-gradient(135deg,#f6f7f9 0%,#e9ecf1 100%);display:flex;align-items:center;padding:0 72px;gap:56px;overflow:hidden;position:relative}
.text{width:440px;flex:none}
.kicker{display:inline-flex;align-items:center;gap:8px;font-size:15px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:#5b6270;margin-bottom:20px}
h1{font-size:46px;line-height:1.08;letter-spacing:-.02em;font-weight:750;margin-bottom:22px}
p{font-size:21px;line-height:1.45;color:#3d4350}
.shot{flex:1;display:flex;justify-content:center;align-items:center;height:100%}
.card{background:#fff;border-radius:16px;box-shadow:0 30px 60px -20px rgba(15,17,21,.28),0 0 0 1px rgba(15,17,21,.06);overflow:hidden}
.card>img{display:block}
.brand{position:absolute;left:72px;bottom:40px;display:flex;align-items:center;gap:10px;font-size:16px;font-weight:600;color:#5b6270}
.brand img{width:26px;height:26px}
.list{display:grid;gap:18px}
.item{display:flex;gap:16px;align-items:flex-start;font-size:21px;line-height:1.35;color:#2a2f38}
.item svg{flex:none;margin-top:2px}
.url{margin-top:30px;white-space:nowrap;font:600 17px ui-monospace,Menlo,"DejaVu Sans Mono",monospace;color:#0f1115;background:#fff;border-radius:10px;padding:14px 18px;box-shadow:0 0 0 1px rgba(15,17,21,.08)}
`;
const icons = {
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  lock: '<path d="M7 11V8a5 5 0 0 1 10 0v3"/><path d="M5 11h14v10H5z"/>',
  globe: '<path d="M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z"/><path d="M3 12h18"/><path d="M12 3c2.5 2.7 3.7 5.7 3.7 9s-1.2 6.3-3.7 9c-2.5-2.7-3.7-5.7-3.7-9S9.5 5.7 12 3z"/>',
  code: '<path d="M8 8l-4 4 4 4"/><path d="M16 8l4 4-4 4"/><path d="M13.5 5l-3 14"/>'
};
const svg = (n, s = 20, c = 'currentColor', w = 2) =>
  `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${icons[n]}</svg>`;
const brand = '<div class="brand"><img src="icon128.png">IP Kill Switch</div>';
// Screenshots are taken at 2x; size is the displayed width or height in px.
const shot = (src, prop, size) => `<div class="card"><img src="${src}" style="${prop}:${size}px"></div>`;
const slide = (name, kicker, icon, title, body, picture) => ({
  name,
  html: `<div class="frame"><div class="text"><div class="kicker">${svg(icon, 18)}${kicker}</div><h1>${title}</h1><p>${body}</p></div><div class="shot">${picture}</div>${brand}</div>`
});

export const frames = [
  slide('1-popup', 'Website protection', 'shield', 'Open sensitive websites only on your VPN',
    'Pick the websites and the IP addresses of your VPN. Everywhere else those websites stay blocked.',
    shot('popup.png', 'height', 716)),
  slide('2-blocked', 'Fail-closed', 'lock', 'Blocked the moment your VPN drops',
    'Chrome itself blocks the website and every request it makes. It reopens on its own once your VPN is back.',
    shot('blocked.png', 'width', 640)),
  slide('3-killswitch', 'Optional', 'globe', 'A kill switch for every website',
    'Turn it on and nothing loads unless you are on your trusted IPs. Network changes close everything at once.',
    shot('blocked-lockdown.png', 'width', 640)),
  slide('4-settings', 'IPv4 and IPv6', 'shield', 'Stops leaks you would not notice',
    'IPv6 is checked too, IP ranges are supported, and optional WebRTC protection keeps your real IP hidden.',
    shot('settings.png', 'width', 640)),
  {
    name: '5-open-source',
    html: `<div class="frame"><div class="text"><div class="kicker">${svg('code', 18)}Open source</div><h1>Check the code yourself</h1><p>No account, no tracking, no hidden servers. Everything the extension does is public on GitHub.</p><div class="url">github.com/seliem-attia/ip-kill-switch</div></div><div class="shot"><div class="card" style="padding:44px 48px;width:560px"><div class="list">${[
      'Your rules stay on your device',
      'No access to the websites you visit',
      'No analytics, no remote code',
      'Public IP services only to read your IP',
      'Five languages: English, Deutsch, فارسی, Русский, 日本語'
    ].map(t => `<div class="item">${svg('check', 26, '#1a7f37', 2.4)}<span>${t}</span></div>`).join('')}</div></div></div>${brand}</div>`
  }
];

export const promos = [
  {
    name: 'promo-small-440x280', w: 440, h: 280,
    html: `<div style="width:440px;height:280px;background:#0f1115;color:#fff;display:flex;flex-direction:column;justify-content:center;padding:0 36px;gap:14px"><div style="display:flex;align-items:center;gap:12px">${svg('shield', 34, '#3fb950', 2.2)}<div style="font-size:30px;font-weight:750;letter-spacing:-.01em">IP Kill Switch</div></div><div style="font-size:19px;line-height:1.35;color:#c9ced8">Websites open only on your VPN.<br>Blocked the moment it drops.</div></div>`
  },
  {
    name: 'promo-marquee-1400x560', w: 1400, h: 560,
    html: `<div style="width:1400px;height:560px;background:#0f1115;color:#fff;display:flex;align-items:center;padding:0 90px;gap:70px;overflow:hidden"><div style="width:600px;flex:none"><div style="display:flex;align-items:center;gap:16px;margin-bottom:26px">${svg('shield', 48, '#3fb950', 2)}<div style="font-size:44px;font-weight:750">IP Kill Switch</div></div><div style="font-size:30px;line-height:1.35;color:#c9ced8">Open sensitive websites only on your VPN. Blocked the moment it drops. Open source.</div></div><div class="card" style="border-radius:18px"><img src="blocked.png" style="width:520px;display:block"></div></div>`
  }
];
