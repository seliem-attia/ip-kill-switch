# Chrome Web Store listing (draft for 2.4)

## Short description (max 132 characters, set in _locales/*/messages.json → extDescription)

Open chosen websites only while you are on your VPN or another trusted IP. Fail-closed, checks IPv4 and IPv6.

## Detailed description

IP Kill Switch keeps chosen websites closed unless your connection is the one you trust. The code is open source, so you can check exactly what it does: https://github.com/seliem-attia/ip-kill-switch

Add the websites you want to protect and the IP addresses of your VPN (one click: “Use my current IP”). The websites then open only while the extension confirms that you are on those IPs. If your VPN drops, your IP changes, or your IP cannot be confirmed, the websites are blocked again within seconds, before anything else loads.

WHY PEOPLE USE IT
• Make sure sensitive websites never load over your real connection when the VPN disconnects
• Keep work or account logins tied to one network
• Block distracting or risky sites on certain connections

WHAT’S NEW IN 2.6
• The blocked page says exactly why a website is closed, for example because you are not on your VPN’s IP or because your IPv6 address is outside it
• Rules can be edited

WHAT’S NEW IN 2.5
• Checks your IP every second again (or every 2, 5 or 10 seconds, your choice)
• Learns which IP services work on your connection, skips broken ones and tries them again later

WHAT’S NEW IN 2.4
• Blocked by default: Chrome itself blocks protected sites, including all their requests, scripts and connections. They open only after a fresh IP check passes.
• Closes on any doubt: a failed check, a changed IP, an unconfirmed IP or a network change closes protected sites immediately. After a browser restart everything starts closed.
• IPv6 aware: if your connection has an IPv6 address outside your VPN range, protected sites stay closed. IPv6-only networks are supported.
• Optional kill switch for all websites: block everything unless you are on your VPN’s IPs
• Optional WebRTC leak protection
• IP ranges (CIDR) for IPv4 and IPv6, exact domain matching including subdomains
• Clear status: a green dot or a red ! on the icon shows whether your IP is confirmed
• Fewer permissions: no more access to all websites
• Available in English, Deutsch, فارسی, Русский and 日本語; follows Chrome's language or pick one in the settings
• Your rules from earlier versions are converted automatically

PRIVACY
• No account, no tracking, no data collection. Your rules stay on your device.
• To learn your IP address, the extension asks public IP services (ipify.org, icanhazip.com, ident.me, checkip.amazonaws.com). Like any website, they see your IP address. Nothing else is sent.
• Open source: you can read and check the complete code yourself at https://github.com/seliem-attia/ip-kill-switch

PLEASE NOTE
IP Kill Switch is not a VPN and does not hide your IP. It protects only this Chrome profile (incognito only if you allow it), not other browsers or apps. About a second can pass between a VPN drop and the next check. Use it together with your VPN’s own kill switch.

## Store listing fields

- Homepage URL: https://github.com/seliem-attia/ip-kill-switch
- Support URL: https://github.com/seliem-attia/ip-kill-switch/issues

## Privacy tab (Data usage)

- Single purpose: Blocks or opens user-chosen websites depending on the user's current public IP address.
- declarativeNetRequest: blocks the websites the user chose and opens them while the IP check passes.
- webNavigation: detects when a protected page was blocked, to show an explanation page.
- storage: saves the user's rules and settings locally.
- alarms: re-checks the IP regularly so protection does not lapse.
- privacy (optional, requested only when the user turns on WebRTC protection): stops WebRTC from revealing the real IP address.
- Host permissions (api.ipify.org, api6.ipify.org, ipv4/ipv6.icanhazip.com, checkip.amazonaws.com, v4/v6.ident.me): read the user's public IP address.
- Remote code: No.
- Data usage: tick only "Location" (the extension reads the user's public IP address via public IP services; it is not sent to the developer).
- Privacy policy URL: https://github.com/seliem-attia/ip-kill-switch/blob/main/PRIVACY.md

## Category

Keep “Workflow & Planning”, or consider “Privacy & Security” if available for the listing.

## Wording to avoid

“guaranteed”, “anonymous”, “undetectable”, “protects against government surveillance”, “prevents all leaks”, or anything that suggests it is a VPN.

## Images for the store

Ready in docs/store-images/ (only documentation example IPs):

- Screenshots, 1280×800, in this order: 1-popup, 2-blocked, 3-killswitch, 4-settings, 5-open-source
- Small promo tile, 440×280: promo-small-440x280
- Marquee promo tile, 1400×560: promo-marquee-1400x560
