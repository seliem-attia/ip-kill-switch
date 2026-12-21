# Privacy policy – IP Kill Switch

Last updated: 21 December 2026

IP Kill Switch is a Chrome extension that opens websites you choose only while your public IP address matches your rules. This policy explains which data it handles.

## What the extension handles

- **Your public IP address (IPv4 and IPv6).** To compare it with your rules, the extension asks public IP services for your current address: api.ipify.org, api6.ipify.org, ipv4.icanhazip.com, ipv6.icanhazip.com, checkip.amazonaws.com, v4.ident.me and v6.ident.me. Like any website, these services see the IP address the request comes from. The extension sends them nothing else. The result is kept only in Chrome's session memory and is deleted when Chrome closes.
- **Your rules and settings** (websites, IP addresses or ranges, options). They are stored locally in Chrome (`chrome.storage.local`) and never leave your device unless you export them yourself.
- **Which IP services work for you.** For each IP service the extension remembers how often it answered or failed, how fast it was and when it was last used, so it can skip services that do not work on your connection. This is stored locally in Chrome and never leaves your device. It contains no IP addresses and no websites.
- **The optional block log.** Off by default. If you turn it on, it records which protected websites were blocked, in Chrome's session memory only, and it is deleted when Chrome closes or when you turn it off.

## What the extension does not do

- It does not send any data to the developer or to any server of the developer. There is no account, no analytics and no tracking.
- It does not read the content of the websites you visit and has no access to them.
- It does not sell or share data with anyone.
- It does not load remote code.

## Permissions

- `declarativeNetRequest`: blocks the websites you protect and opens them while your IP matches.
- `webNavigation`: notices when a protected page was blocked or the network changed, to show an explanation page and to close protected websites at once.
- `storage`: saves your rules and settings on your device.
- `alarms`: re-checks your IP regularly so protection does not lapse.
- `privacy` (optional, only if you turn on WebRTC protection): stops WebRTC from revealing your real IP address.
- Access to the IP services listed above: reads your public IP address.

## Source code

The complete source code is public, so you can check all of the above: https://github.com/seliem-attia/ip-kill-switch

## Contact

Questions: https://github.com/seliem-attia/ip-kill-switch/issues
