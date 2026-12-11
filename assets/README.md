# Assets

- `branding/`: original application icon (`app.ico`) and README logo.
- `screenshots/`: README screenshots.
- `usque*`: WARP binaries and checksums. These stay at the top level because
  the application resolves them at these paths; Linux and Windows binaries are
  different platform artifacts, not duplicate files.

The build derives the AppImage PNG from `branding/app.ico`.

## Embedded WARP Binary (`usque.exe`)

Kore bundles the official Windows amd64 binary of **usque** (Cloudflare WARP MASQUE CLI) so the `embedded` WARP backend can establish a tunnel without requiring `warp-cli.exe` to be installed on the host.

- **Upstream project:** https://github.com/Diniboy1123/usque
- **Release:** `v4.2.1`
- **Source archive:** `usque_4.2.1_windows_amd64.zip` (verified against upstream `checksums.txt`: `f6f7f0a1a2bc9bcc15cf563ec1f892d00690a92c086b23ed3211b802209099e7`)
- **Binary file:** `assets/usque.exe` (`13,038,080` bytes)
- **Checksum file:** `assets/usque.sha256` (`122f2e40208e81bb814fcb4be4fbbbdc9246860f1f3784f72ae4512b97667e91  usque.exe`)
- **Linux binary:** `assets/usque` — same release, `usque_4.2.1_linux_amd64.zip` (upstream checksum `4117e20695078af9c11edecd1a826c009bbc7ea0b7f64458612b4198910bc313`), `12,906,658` bytes, SHA-256 `a3ad4dce52cc33825fd8bfab520bb2a03f80891b69920819aa391d6a42c6bf10` recorded in `assets/usque-linux.sha256`.

`warp_embedded.locate_binary()` selects `usque.exe` on Windows and `usque` elsewhere, validating the matching checksum file in both cases.

## Verified subcommands (`usque --help`, Windows e Linux)

- Register device: `usque -c <config> register --accept-tos`
- Run HTTP proxy: `usque -c <config> http-proxy -b 127.0.0.1 -p <port> --always-reconnect [--http2]`

`build_kore.ps1` validates `assets/usque.exe` against `assets/usque.sha256` before packaging; `src/warp_embedded.py` validates the platform-specific binary against its checksum before spawning.

## Multi-hop User-Space WARP Binary (`aether.exe` / `aether`)

Kore also bundles **Aether** (`CluvexStudio/Aether`) as the primary multi-hop user-space WARP backend (`src/warp_aether.py`), providing MASQUE, MASQUE-in-MASQUE (`--mim`), WireGuard-over-MASQUE (`--gool`), and Tor-in-WARP (`--tor`) behind a fail-closed local HTTP relay (`127.0.0.1:41994`).

- **Upstream project:** https://github.com/CluvexStudio/Aether
- **Release:** `v2.4.0`
- **Windows archive:** `aether-windows-x86_64.zip` (`21b1444628d37121e873878e2eddd7932215418af1a2a12470caee5809026f1a`)
- **Windows binary:** `assets/aether.exe` (`873c855b5ea9a4463ffc40f0e735c6e78ee3a87047ff5c4b4aa8004a223bf608` in `assets/aether.sha256`)
- **Linux archive:** `aether-linux-x86_64.tar.gz` (`975e4efd46613ad51b7c62b2f5a73fc34fd9661cc15ed273ab816341bfcc2fd1`)
- **Linux binary:** `assets/aether` (`366c7b5b680ed1ba638d113d1fc9d40fcee40b74dc833d8d72b7e5c3986dabaf` in `assets/aether-linux.sha256`)
- **Fetch helper:** `python scripts/release/prepare_aether.py`
