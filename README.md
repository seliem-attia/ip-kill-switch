# IP Kill Switch – Website Blocker

A Chrome extension (Manifest V3) that opens chosen websites only while your public IP address matches your rules, for example only while you are connected to your VPN. If the VPN drops, your IP changes or the IP cannot be confirmed, those websites are blocked again at once.

[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/bebdbjlpnpmhhgmdbjdfmblnacihedme)

![Open sensitive websites only on your VPN](docs/store-images/1-popup.jpg)
![Blocked the moment your VPN drops](docs/store-images/2-blocked.jpg)

*These are the same images as in the Chrome Web Store. They are generated from the real extension UI with documentation example addresses (203.0.113.0/24, 2001:db8::/32) and rebuilt automatically when the code changes.*

## How it works

- **Blocked by default.** Every protected website has a permanent block rule inside Chrome (`declarativeNetRequest`). It covers the domain and its subdomains and every request type: pages, frames, scripts, images, XHR/fetch and WebSockets. It survives browser restarts.
- **Opened by a short lease.** By default the extension checks your public IP every second (1, 2, 5 or 10 seconds can be chosen in the settings): quick checks ask two IPv4 services in turn, and a full check with IPv4 and IPv6 runs every 5 seconds. Only while a fresh result (at most 15 seconds old) satisfies a website's rules does it add a temporary allow rule. Allow rules are session rules, so after a browser restart everything starts closed.
- **Fails closed.** A failed check, a changed IP, a stale result or an unconfirmed IP removes the allow rules immediately. A watchdog alarm re-checks even if the service worker was asleep.
- **Closes on network changes.** When Chrome reports a network change (going offline or online, a new connection, or a page failing with a network-changed error), protected websites close at once, before the next scheduled check, and any check that started on the old network is discarded.
- **IPv4 and IPv6.** An address counts as confirmed only if at least two independent services agree. Any IPv6 address the connection has is checked too: in an “only while on” rule, an IPv6 address outside your list keeps the website blocked, so traffic cannot leave outside the VPN. IPv6-only networks work as well.

- **Learns which IP services work.** Each service gets a health record on your device. A service that keeps failing while others answer is paused (from one minute up to six hours) and tried again later; faster services are asked first and requests rotate so no service gets every check. If all services of a kind fail at once, that is the network, not the services, so nothing is paused. On a network without IPv6 the IPv6 services are therefore still asked, and a new IPv6 address is noticed at once.

## Optional protections

- **Kill switch for all websites.** Block every website unless you are on your trusted IPs (for example your VPN's range). The IP-check services stay reachable so the extension notices when the VPN is back, and blocked tabs reopen automatically.
- **WebRTC leak protection.** Stops WebRTC from revealing your real IP outside the VPN (`webRTCIPHandlingPolicy = disable_non_proxied_udp`). It uses the optional `privacy` permission, which Chrome asks for only when you turn it on.
- **Block log.** Off by default; kept in memory until Chrome closes.

![A kill switch for every website](docs/store-images/3-killswitch.jpg)

![IPv4, IPv6 and WebRTC settings](docs/store-images/4-settings.jpg)

![Open source](docs/store-images/5-open-source.jpg)

## Rules

Each rule has one or more websites, one or more IP addresses or CIDR ranges (IPv4 or IPv6), and a mode:

| Mode | The website opens… |
| --- | --- |
| Only while on these IPs | only while every current address (IPv4 and any IPv6) is in the list, e.g. your VPN exit IPs |
| Never while on these IPs | only while no current address is in the list, e.g. to keep a site closed on your home connection |

If several rules cover the same website (including a rule for a parent domain), all of them must pass. The “Use my current IP” button fills in the addresses you are on right now.

Rules from version 2.3 are converted automatically on update.

## Privacy

- Rules are stored locally in `chrome.storage.local`. Nothing is sent to the developer.
- To learn your IP, the extension asks public services: api.ipify.org, icanhazip.com, ident.me and checkip.amazonaws.com. Like any website, they see your IP address.
- The block log is off by default. If you turn it on, it is kept only in memory until Chrome closes.
- No remote fonts, scripts or analytics. Websites cannot detect the extension through web-accessible resources, because it has none.

Full privacy policy: [PRIVACY.md](PRIVACY.md)

## Limits

- It protects only this Chrome profile. Incognito windows are covered only if you allow the extension there in `chrome://extensions`.
- It does not protect other browsers or apps or DNS lookups outside Chrome. WebRTC is covered only if you turn on the optional protection.
- Chrome may resolve a blocked website's name before the block applies, so your DNS provider can see which site was requested. Turn on Secure DNS in `chrome://settings/security` to avoid this.
- Detection is polling-based, so up to about a second (with the default interval) can pass between a VPN drop and the next check.
- Use it together with your VPN client's or operating system's kill switch, not instead of it.

## Development

```sh
npm test            # unit tests for IP parsing, domain matching, policy, kill switch and migration (Node 20+)
```

The extension has no runtime dependencies. The only dev dependency is playwright-core, used to generate the store images.

```sh
npm run build       # packs the extension into dist/ for the Chrome Web Store
npm run store-images  # rebuilds docs/store-images and dist/store-images.zip (needs `npm ci` and `npx playwright-core install chromium`)
```

Load it unpacked: open `chrome://extensions`, enable Developer mode, click **Load unpacked** and select this folder.

Translations live in `_locales/` (English, German, Persian, Russian, Japanese). English is the default. The extension follows Chrome's language automatically, and the language can also be chosen in the settings. Corrections from native speakers are welcome.

## License

MIT
