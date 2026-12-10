# Embedded WARP Binary (`usque.exe`)

Kore bundles the official Windows amd64 binary of **usque** (Cloudflare WARP MASQUE CLI) so the `embedded` WARP backend can establish a tunnel without requiring `warp-cli.exe` to be installed on the host.

- **Upstream project:** https://github.com/Diniboy1123/usque
- **Release:** `v4.2.1`
- **Source archive:** `usque_4.2.1_windows_amd64.zip` (verified against upstream `checksums.txt`: `f6f7f0a1a2bc9bcc15cf563ec1f892d00690a92c086b23ed3211b802209099e7`)
- **Binary file:** `assets/usque.exe` (`13,038,080` bytes)
- **Checksum file:** `assets/usque.sha256` (`122f2e40208e81bb814fcb4be4fbbbdc9246860f1f3784f72ae4512b97667e91  usque.exe`)

## Verified subcommands (`usque.exe --help`)

- Register device: `usque.exe -c <config> register --accept-tos`
- Run HTTP proxy: `usque.exe -c <config> http-proxy -b 127.0.0.1 -p <port> --always-reconnect [--http2]`

Both `build_kore.ps1` and `src/warp_embedded.py` verify `assets/usque.exe` against `assets/usque.sha256` before packaging or spawning.
