# IP Kill Switch – Website Blocker

A Chrome extension (Manifest V3) that blocks or allows websites depending on your current public IP address.

Typical use: make sure certain sites only open while you are connected through a specific network or VPN. If your IP changes, for example because the VPN drops, matching sites are blocked immediately.

[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/bebdbjlpnpmhhgmdbjdfmblnacihedme)

## Features

- **IP-based rules:** block a domain on certain IPs, or allow it only on certain IPs. Prefix an IP with `!` to negate it.
- **Fail closed:** if no public IP can be detected, all page loads are blocked.
- **Block log:** blocked visits with time and IP, kept locally for 24 hours.
- **No data collection:** rules and logs stay in `chrome.storage.local`. To detect your IP the extension queries public IP services (icanhazip, ipify, AWS checkip and others).

## Current limitations (v2.3)

- IPv4 only.
- Domain matching is substring based.

## Install from source

1. Clone this repository.
2. Open `chrome://extensions` and enable Developer mode.
3. Click **Load unpacked** and select the repository folder.

## License

MIT
