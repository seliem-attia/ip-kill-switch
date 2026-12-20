# IP Kill Switch – Website Blocker

A Chrome extension (Manifest V3) that opens chosen websites only while your public IP address matches your rules, for example only while you are connected to your VPN. If the VPN drops, your IP changes or the IP cannot be confirmed, those websites are blocked again at once.

[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/bebdbjlpnpmhhgmdbjdfmblnacihedme)

## How it works

- **Blocked by default.** Every protected website has a permanent block rule inside Chrome (`declarativeNetRequest`). It covers the domain and its subdomains and every request type: pages, frames, scripts, images, XHR/fetch and WebSockets. It survives browser restarts.
- **Opened by a short lease.** Every 5 seconds the extension checks your public IP. Only while a fresh result (at most 15 seconds old) satisfies a website's rules does it add a temporary allow rule. Allow rules are session rules, so after a browser restart everything starts closed.
- **Fails closed.** A failed check, a changed IP, a stale result or an unconfirmed IP removes the allow rules immediately. A watchdog alarm re-checks even if the service worker was asleep.
- **IPv4 and IPv6.** IPv4 counts as confirmed only if at least two independent services agree. Any IPv6 address the connection has is checked too: in an “only while on” rule, an IPv6 address outside your list keeps the website blocked, so traffic cannot leave outside the VPN.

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

## Limits

- It protects only this Chrome profile. Incognito windows are covered only if you allow the extension there in `chrome://extensions`.
- It does not protect other browsers or apps, DNS lookups outside Chrome or WebRTC.
- Detection is polling-based, so a few seconds can pass between a VPN drop and the next check.
- Use it together with your VPN client's or operating system's kill switch, not instead of it.

## Development

```sh
npm test            # unit tests for IP parsing, domain matching, policy and migration (Node 20+)
npm run build       # packs the extension into dist/ for the Chrome Web Store
```

Load it unpacked: open `chrome://extensions`, enable Developer mode, click **Load unpacked** and select this folder.

Translations live in `_locales/` (English, German, Persian, Russian, Japanese). Corrections from native speakers are welcome.

## License

MIT
