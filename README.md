<p align="center">
  <img src="assets/icon.png" width="88" alt="">
</p>
<h1 align="center">Torch VPN</h1>
<p align="center">
  Use your VPN for selected apps or your whole computer.
</p>
<p align="center">
  <a href="https://github.com/0xkernveil/torch-vpn/releases/download/v0.1.1/Torch-VPN-0.1.1-Windows-x64.exe"><strong>Windows x64</strong></a> ·
  <a href="https://github.com/0xkernveil/torch-vpn/releases/download/v0.1.1/Torch-VPN-0.1.1-macOS-arm64.dmg"><strong>macOS Apple silicon</strong></a> ·
  <a href="https://github.com/0xkernveil/torch-vpn/releases/download/v0.1.1/Torch-VPN-0.1.1-macOS-x64.dmg"><strong>macOS Intel</strong></a>
</p>
<p align="center">
  <a href="https://github.com/0xkernveil/torch-vpn/releases/tag/v0.1.1">v0.1.1 pre-release</a> ·
  <a href="https://github.com/0xkernveil/torch-vpn/releases/download/v0.1.1/SHA256SUMS.txt">SHA-256 checksums</a>
</p>

<p align="center">
  <img src="docs/welcome.png" width="32%" alt="Import a VPN profile from the clipboard or a file">
  <img src="docs/selected.png" width="32%" alt="Choose which apps use the VPN">
  <img src="docs/online.png" width="32%" alt="Connected in selected apps mode with live VPN traffic">
</p>

Torch lets you send Discord through a VPN while your browser and games use your regular connection. You need a **WireGuard or AmneziaWG** client profile. Torch includes the network engine, so you can use it without installing AmneziaVPN.

The interface is currently in Russian. The screenshots show a demo profile.

> [!IMPORTANT]
> **Torch has no kill switch.** If the tunnel drops or you disconnect, apps can resume using your regular connection. In selected apps mode, traffic from unidentified processes also goes directly to the internet.

## Get started

1. **Install Torch.** On Windows, run the `.exe`. On macOS, open the `.dmg` for your chip and drag Torch VPN into Applications. Windows may warn about the unsigned installer. The Mac app has an ad hoc signature and lacks Apple notarization.
2. **Import a profile.** Paste a complete `vpn://` client key exported from AmneziaVPN, paste the configuration text, or open a `.conf` file. Use a separate client profile for each device.
3. **Choose your apps.** Choose the left option for selected apps or the right option for all apps. Search by name or path, or filter by running processes. A green dot means the app is running.
4. **Save and connect.** Click the button at the bottom and approve the administrator prompt. Once connected, restart any app that still has connections open from before you enabled the VPN.

On subsequent launches, use the power button to connect. Torch asks for administrator access each time it starts the system tunnel (TUN).

## Choose what goes through the VPN

| Mode | Through the VPN | Direct |
| --- | --- | --- |
| **Selected apps** (default) | Apps and folders you select | Other apps and unidentified processes |
| **All apps** | All internet TCP and UDP traffic captured by the tunnel | Traffic the OS routes outside the tunnel |

Click the routing row on the home screen to switch modes or edit the list. Torch remembers your selections across mode changes. Click the server row to replace or remove the profile. Changing either setting requires disconnecting. Reconnect after saving.

### Add a folder

A folder rule covers every executable in that folder and its subfolders. In the app picker, use the **+** button to browse for a folder or enter its full path. A helper launched from a different folder needs its own rule.

- **Windows** — Torch selects the entire Discord folder on standard installations, so the rule still works after Discord updates.
- **macOS** — Selecting an app includes helper processes inside its `.app` bundle.

### Verify routing with two browsers

1. Turn off other VPNs and proxies. Check your public IP in two different browsers using the same IP lookup site.
2. Select just one browser in Torch, connect, and restart both browsers. If your VPN and ISP have different exit IPs, only the selected browser should show the VPN address.
3. Switch to **All apps**, reconnect, and restart both browsers. Both should now show the VPN address.

This checks the two browsers only. Test DNS and features such as Discord voice calls separately. The network engine can simulate ICMP responses, so `ping` is unreliable for this check.

## Tray and traffic

**Closing the window keeps the VPN running.** On Windows, click the tray icon or launch Torch again to reopen the window. On macOS, open Torch from the menu bar icon. To disconnect and quit, choose the last item in the Torch menu.

The home screen shows download (↓) and upload (↑) speeds. The graph plots their combined rate over the last 60 seconds. It updates every second, even while the window is hidden, and resets on disconnect. It counts TCP and UDP app data sent through the VPN, excluding direct traffic, connectivity checks, and tunnel overhead.

## Update Torch

Updates are manual. The update option in the tray menu opens [GitHub Releases](https://github.com/0xkernveil/torch-vpn/releases). Download the new build before quitting Torch, as quitting disconnects the VPN.

1. Quit from the tray or menu bar. **If upgrading from v0.1.0**, close the window instead.
2. On **Windows**, run the new installer under the same Windows account. No uninstall is needed. If prompted, quit Torch and click **Retry**. On **macOS**, replace Torch VPN in Applications with the copy from the new disk image.
3. Reopen Torch, check the version in the tray menu, and reconnect. Torch stores your profile and routing choices separately from the app files.

## Profile requirements

Torch stores one profile at a time. It accepts a single-peer WireGuard or AmneziaWG configuration as INI text, a `.conf` file, or an AmneziaVPN `vpn://` key containing the client configuration.

- `AllowedIPs` must include `0.0.0.0/0` for IPv4 and `::/0` for IPv6 if the profile uses those address families. Torch handles split tunneling through app rules. It rejects narrower network routes.
- For an AmneziaWG 3 `PersistentKeepalive` range, Torch picks one value when it reads the profile.
- Amnezia Free or Premium subscription links, server management keys, configuration scripts, and other VPN protocols are unsupported.

## Privacy and network behavior

- **Local storage.** Torch encrypts your profile and settings using Electron safeStorage with Windows DPAPI or macOS Keychain. Importing a key leaves it on the clipboard. Clear it after import and keep keys out of screenshots, logs, and issues.
- **Process matching.** Torch may be unable to identify protected processes or apps that delegate connections to a separate system service. Other VPNs and system proxies can interfere with routing. Local network traffic may bypass the tunnel.
- **DNS.** Torch uses temporary IP addresses for A and AAAA queries so it can resolve names on the chosen route. In selected apps mode, DNS queries without an app owner can go directly to the system resolver. Torch also uses the system resolver to look up the VPN server. If the profile omits DNS servers, Torch uses Cloudflare and Google inside the tunnel.
- **Connection checks.** Torch reports a connection after starting the tunnel and receiving an HTTPS response through the VPN. It checks `1.1.1.1` on connection and every minute, falling back to `www.gstatic.com`. If both checks fail, the network helper shuts down. A successful check confirms VPN reachability only.

## Development

Use Node.js 22.12+ and Go 1.26.12 on Windows or macOS. Run these commands from the repository root.

```sh
npm ci
npm run core
npm start
```

### Run tests

```sh
npm test
go -C native test -mod=readonly -tags with_gvisor -timeout 90s ./...
npm run smoke
```

Set `TORCH_CORE` to `.tools/torch-core` on macOS or `.tools/torch-core.exe` on Windows before running `npm test` to include integration tests with the compiled helper.

The Go tests identify local socket owners and send UDP traffic through temporary WireGuard and AmneziaWG 1–3 peers on loopback. The desktop smoke test simulates storage and networking. These tests do not create a system tunnel. See the [example GitHub Actions workflow](ci/check.yml.example) for both platforms.

### Build installers

```sh
npm run build -- win x64
npm run build -- mac arm64
npm run build -- mac x64
```

Each command builds the matching network helper and writes the package under `dist/`. Build macOS disk images on a Mac.

## License

[GPL-3.0-only](LICENSE) · [Third-party notices](NOTICE.md) · [Wintun license](WINTUN-LICENSE.txt)

Torch VPN is independent of Amnezia, Throned, and MetaCubeX.
