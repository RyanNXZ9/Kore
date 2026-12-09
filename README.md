<div align="center">

<img src="docs/assets/kore-logo.png" alt="Kore Logo" width="128" />

# Kore

**Cliente desktop independente de programação com IA para Windows — com troca automática de IP, temas ASCII animados, 415 skills offline, loja de plugins da comunidade e perfil integrado.**

[![Download](https://img.shields.io/badge/Download-Kore--Setup--x64.exe-22c59e?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/RyanNXZ9/Kore/releases/latest)
[![Site de Plugins](https://img.shields.io/badge/Site-kore--plugins.vercel.app-0f172a?style=for-the-badge&logo=vercel&logoColor=22c59e)](https://kore-plugins.vercel.app/)
[![Discord](https://img.shields.io/badge/Discord-CodeNexus-5865F2?style=for-the-badge&logo=discord&logoColor=white)](https://discord.gg/codenexus)
[![Apoiar](https://img.shields.io/badge/Apoiar-ZPay-10b981?style=for-the-badge)](https://zpaysolution.com/donate/ryanzaaada)

</div>

---

## Visão Geral

O **Kore** é um fork desktop completo e independente para Windows x64, pensado para quem programa todos os dias com modelos de IA e quer uma experiência fluida, personalizável e sem interrupções de limite.

Ele instala diretamente em `%LOCALAPPDATA%\Programs\Kore`, atualiza sozinho pelo GitHub e já vem pronto para uso logo na primeira abertura — com tutorial interativo guiado pela mascote do Kore.

---

## Capturas de Tela

<p align="center">
  <img src="docs/assets/kore-home.jpg" alt="Kore — Tela Inicial com Cena ASCII e HUD de Tokens" width="100%" />
  <br />
  <em>Tela inicial com fundo ASCII animado, indicador de rede Kore e contador de tokens em tempo real.</em>
</p>

<p align="center">
  <img src="docs/assets/kore-network.jpg" alt="Kore — Painel de Rede, WARP e Uso de Tokens" width="100%" />
  <br />
  <em>Painel Kore · Rede & Limite: métricas completas de tokens, heatmap de 12 semanas, WARP/Tor/Proxy e rotação automática de IP.</em>
</p>

<p align="center">
  <img src="docs/assets/kore-chat.jpg" alt="Kore — Sessão de Chat" width="100%" />
  <br />
  <em>Sessão de chat limpa com Auto JB padrão ativo e mascotes empoleirados no composer.</em>
</p>

---

## Recursos Principais

- **Troca Automática de IP & Motor de Limite**
  - Daemon nativo com suporte a **Cloudflare WARP** (isolado ou sistema), **Tor**, **Proxy Custom**, **VPN** e **Clean**.
  - **Guard + Detector de UI** rodando continuamente em segundo plano (mesmo fora da aba de Configurações): detecta avisos de limite/429 e rotaciona o IP automaticamente.
  - **Gateway Local (`:4199`)** OpenAI-compatível com TLS impersonation (`curl_cffi`), sanitização de contexto e failover.
- **53 Cenas ASCII, Temas & Mascotes**
  - Motor de cenas ASCII animadas com controles de opacidade, intensidade, velocidade, glifos e modo reduzido (`prefers-reduced-motion`).
  - Vidro fosco com blur real nas Configurações, wallpapers personalizados e mascotes animados sobre o composer.
- **415 Skills Offline Prontas**
  - Aba **Skills** nas Configurações com 415 skills empacotadas offline para buscar, instalar e remover em 1 clique.
- **Auto JB Padrão no Chat**
  - Já vem ativado desde a primeira sessão, com toggle, editor de texto e botão de restauração em **Configurações → Kore**.
- **Loja de Plugins da Comunidade**
  - Integrada a [kore-plugins.vercel.app](https://kore-plugins.vercel.app/): instale extensões criadas pela comunidade direto dentro do app.
- **Perfil Integrado, Badges & Futuros Sorteios**
  - Entre com seu Discord do site Kore direto na aba **Perfil** para exibir banner e avatar animados, estatísticas, nível de tokens e badges.
  - Quanto maior o nível da sua badge no perfil Kore, **maiores as suas chances nos futuros sorteios da comunidade**.
  - Suporte também a **Discord Rich Presence** via IPC local.
- **Atualizações Automáticas**
  - O Kore verifica novas versões automaticamente pelo GitHub e exibe o botão **Atualizar ↓** na barra superior.

---

## Instalação (Windows x64)

1. Baixe o instalador mais recente na página de Releases:
   - **[Baixar Kore-Setup-x64.exe (Última Versão)](https://github.com/RyanNXZ9/Kore/releases/latest)**
2. Execute `Kore-Setup-x64.exe`.
3. O Kore será instalado em `%LOCALAPPDATA%\Programs\Kore` e criará o atalho automaticamente.
4. Na primeira abertura, siga o **Tutorial Interativo** (ou refaça depois em **Configurações → Kore → Tutorial**).

## Instalação (Linux x86_64)

O Kore é multiplataforma: todo o funcional do Windows roda no Linux (daemon, gateway local com TLS impersonation, WARP/Tor/Proxy/VPN, zen-guard, skills, plugins, temas, mídia via MPRIS/PulseAudio).

1. Instale o OpenCode Desktop (`.deb`/`.rpm`/AppImage) e, se quiser WARP, o `warp-cli`; para Tor basta `tor` no PATH (ou deixe o Kore baixar o bundle).
2. Rode a partir do código-fonte:
   ```bash
   pip install -r requirements.txt
   python3 src/doctor.py            # diagnóstico
   python3 src/kore_setup.py        # integra, sobe o daemon e abre o OpenCode
   ```

   **Modo CLI**: se só o CLI do OpenCode estiver instalado (sem o Desktop), o Kore integra mesmo assim — daemon, workers, gateway, autostart e um shim `opencode` em `~/.local/bin` que roteia o CLI pelo lane (proxy/rotação de IP). Instale o OpenCode Desktop (`.deb`/`.rpm`/AppImage) quando quiser a interface completa (temas, skills, plugins no app).
3. Ou gere o binário:
   ```bash
   ./build_kore.sh                  # gera dist/KoreSetup (PyInstaller)
   ```
4. Estado e logs ficam em `~/.local/share/Kore/` (equivalente ao `%LOCALAPPDATA%\Kore` no Windows). O autostart usa o XDG (`~/.config/autostart/kore.desktop`).

### NixOS / flox

Há um flake na raiz (nixpkgs 25.11, só cache binário — nada compila do código-fonte):

```bash
nix run .#                        # integra o Kore e abre o OpenCode Desktop integrado
nix run .#opencode-desktop-kore   # abre o OpenCode Desktop com a UI do Kore (shim)
nix run .#kore-doctor             # diagnóstico
nix develop                       # shell de dev (python + psutil/curl-cffi/pillow + pytest)
```

**Como a integração funciona no NixOS:** o flake instala o launcher `opencode-desktop-kore`, que descobre a instalação real do OpenCode Desktop em runtime (nix store, perfil nix, flox, `.deb`/`.rpm`) e a inicia através de um **shim Electron** (`kore_shim/`). O shim carrega o app real **sem modificar nada** (nem o app.asar do nix store, que é read-only) e injeta o loader do Kore nos renderers, lendo o token do daemon do disco a cada boot — log em `~/.local/share/Kore/logs/shim.log`. Esse é o mesmo padrão do nixpkgs para patchear apps Electron (ex.: OpenAsar no Discord), mas sem substituir o asar: nada fica desatualizado quando o OpenCode atualiza.

O `opencode-desktop` em si não vem do flake — instale pelo seu ambiente (flox, perfil do nix ou NixOS config); o launcher o detecta no PATH. Em instalações **sem nix** (writable), o Kore patcheia o `app.asar` diretamente, como no Windows; e em installs read-only sem o launcher do flake, ele usa uma cópia integrada em `~/.local/share/Kore/desktop/` (modo shadow, com fallback automático). Desinstalar (`kore-setup --uninstall`) reverte tudo.

Requisitos opcionais por recurso: `xdotool` (auto-resume), `dbus-send` + `pactl` (controle de mídia), `iptables` com `xt_cgroup` + `systemd` (leak blocker), `warp-cli` (WARP).

---

## Como Publicar Seu Próprio Plugin

1. Acesse [kore-plugins.vercel.app](https://kore-plugins.vercel.app/?publish=1) e entre com sua conta do Discord.
2. Clique em **Publicar plugin** e informe o link do seu repositório GitHub com o manifesto `kore.json`.
3. Seu plugin entra automaticamente na biblioteca da comunidade, aparece no seu perfil e pode ser instalado em 1 clique dentro do Kore.
4. Publicar plugins e receber curtidas desbloqueia **badges exclusivas** (nome colorido, banner animado, avatar animado) e conta para os futuros sorteios.

---

## Suporte, Bugs e Comunidade

| Canal | Link |
| --- | --- |
| **Site & Biblioteca de Plugins** | https://kore-plugins.vercel.app/ |
| **Relatar um Bug** | https://kore-plugins.vercel.app/#reportar-bug |
| **Servidor do Discord (CodeNexus)** | https://discord.gg/codenexus |
| **Apoiar o Projeto (ZPay)** | https://zpaysolution.com/donate/ryanzaaada |

---

## Apoie o Projeto

O Kore é mantido de forma gratuita para a comunidade. Se ele economiza seu tempo no dia a dia, você pode apoiar o desenvolvimento, a infraestrutura e os futuros sorteios via **ZPay**:

**[Fazer uma doação via ZPay →](https://zpaysolution.com/donate/ryanzaaada)**

---

## Estrutura do Repositório

```text
Kore/
├── Opencode/opencode-dev/   # Cliente Desktop (Electron + SolidJS + Bun)
│   ├── packages/app/        # Interface Kore (tutorial, temas, Plugins, Skills, Rede)
│   ├── packages/desktop/    # Processo principal Electron, bridges nativas e NSIS
│   └── packages/gui-plugins/# Perfil integrado ao site Kore e Auto-updater GitHub
├── src/                     # Daemon Python de rede (WARP, Tor, Guard, Gateway)
├── docs/assets/             # Logo e capturas de tela do README
└── latest.json              # Manifesto lido pelo auto-updater do Kore
```
