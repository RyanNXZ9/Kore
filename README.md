<div align="center">

<img src="assets/branding/kore-logo.png" alt="Kore Logo" width="128" />

# Kore

**Cliente desktop independente de programação com IA para Windows e Linux/NixOS — com troca automática de IP, temas ASCII animados, 415 skills offline, loja de plugins da comunidade e perfil integrado.**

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
  <img src="assets/screenshots/kore-home.jpg" alt="Kore — Tela Inicial com Cena ASCII e HUD de Tokens" width="100%" />
  <br />
  <em>Tela inicial com fundo ASCII animado, indicador de rede Kore e contador de tokens em tempo real.</em>
</p>

<p align="center">
  <img src="assets/screenshots/kore-network.jpg" alt="Kore — Painel de Rede, WARP e Uso de Tokens" width="100%" />
  <br />
  <em>Painel Kore · Rede & Limite: métricas completas de tokens, heatmap de 12 semanas, WARP/Tor/Proxy e rotação automática de IP.</em>
</p>

<p align="center">
  <img src="assets/screenshots/kore-chat.jpg" alt="Kore — Sessão de Chat" width="100%" />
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

## Kore Desktop e rede de notas no Windows x64

Execute `KoreSetup.exe` e conclua a instalação. Abra o atalho **Kore** da área de trabalho ou do menu Iniciar. Ele inicia o aplicativo gráfico em `%LOCALAPPDATA%\Programs\Kore\Kore.exe` na instalação padrão. O motor e a CLI ficam em `resources` e dispensam o OpenCode instalado.

Abra **Configurações → Kore** para acessar os ajustes. Use **Rede de notas** na barra do aplicativo para abrir o mapa.

Use **Nova nota** ou dê dois cliques no mapa. Selecione um nó para editar o título, o texto e a cor. **Nota ligada** cria uma nova conexão e **Conectar a outra nota** liga notas existentes. Arraste os nós para organizá-los e use a roda para ampliar. O Kore salva a rede em `%LOCALAPPDATA%\Kore\rede.json` no Windows e `$XDG_DATA_HOME/Kore/rede.json` no Linux (por padrão, `~/.local/share/Kore/rede.json`).

Para compilar no Windows, use Python 3.12, as dependências de `requirements.txt` e Bun 1.4.5. Rode `.\build_kore.ps1` na raiz. O instalador gráfico fica em `dist\KoreSetup.exe`. Para abrir o desktop sem instalar, mantenha a pasta `dist\Desktop\win-unpacked` inteira e execute o `Kore.exe` dela.

## Instalação (Linux x86_64)

O Linux usa o desktop oficial com o shim e o backend Kore: daemon, gateway local com TLS impersonation, WARP/Tor/Proxy/VPN, guard, plugins, temas e mídia via MPRIS/PulseAudio. O autostart é XDG, o daemon roda no usuário e o leak blocker usa um sandbox de rede rootless com `bubblewrap`. Recursos exclusivos do app TypeScript vendorizado, como Auto JB, perfil/badges e Discord RPC, não entram nessa composição; a contagem de 415 skills não foi validada no desktop Linux.

### AppImage nativo

Gere o pacote em um host Linux x86_64 com as dependências de build disponíveis.
O manifesto Flox do projeto oferece um ambiente pronto, opcional:

```bash
bash build_kore.sh
# Alternativa com as dependências declaradas no projeto:
# flox activate -- bash build_kore.sh
chmod +x dist/Kore-1.0.15-x86_64.AppImage
./dist/Kore-1.0.15-x86_64.AppImage

# Diagnóstico offline, sem iniciar o daemon ou o desktop:
./dist/Kore-1.0.15-x86_64.AppImage --check-bundle
```

O pacote inclui desktop, Python e recursos do Kore; as ferramentas e bibliotecas nativas são resolvidas no ambiente de build. Os scripts usam o `PATH` e respeitam `PYTHON`, sem ativar Flox ou escolher uma `.venv` local. Na primeira execução, persiste o bundle em `$XDG_DATA_HOME/Kore/runtimes/` (padrão `~/.local/share/Kore/runtimes/`), permitindo que daemon e autostart continuem funcionando depois de mover o AppImage. O desktop precisa de uma sessão gráfica e de namespaces de usuário permitidos pelo host.

Sem FUSE, acrescente `--appimage-extract-and-run`. No NixOS, use `appimage-run` ou o flake abaixo. O artefato gerado com Flox/Nix conserva dependências do `/nix/store`; a compatibilidade fora do ambiente não foi validada. Instruções e limites: [build AppImage](docs/build/appimage.md). A revisão dos oito commits de Miguel está em [docs/reports/](docs/reports/auditoria-miguel-linux-appimage.md).

### NixOS / Nix (recomendado)

O flake fixa nixpkgs 25.11 e usa `github:numtide/llm-agents.nix#opencode2-desktop` como fonte do OpenCode Desktop (repack oficial, cache binário da Numtide). Python, `psutil`, `curl-cffi`, `Pillow`, Tor e `bubblewrap` vêm prontos do cache — nada compila e não há `pip`.

```bash
# Persistente: sobrevive ao garbage collector e ao reboot.
nix profile install .#

kore-setup                        # integra, sobe o daemon e abre o OpenCode Desktop
kore-doctor                       # diagnóstico (bwrap/userns, proxy, autostart)
kore-lane --help                  # CLI opencode pelo lane (proxy/rotação de IP)

# Sem instalar (efêmero; o autostart não sobrevive ao GC).
nix run .#                        # integra/abre o desktop
nix run .#opencode-desktop-kore   # abre o desktop com a UI do Kore (shim)
nix run .#kore-doctor             # diagnóstico
nix run .#kore-lane -- --help     # lane do CLI
nix develop                       # shell de dev (python + deps + pytest)
```

- O desktop **vem do flake** via `llm-agents#opencode2-desktop`; não é preciso instalar `.deb`/AppImage nem `opencode2-desktop` à mão.
- O launcher `opencode-desktop-kore` usa o wrapper oficial do pacote + shim Electron, sem tocar no `app.asar` read-only do nix store.
- **Leak blocker rootless:** com o killswitch ativo, o CLI roda em `bwrap --unshare-net --unshare-pid`; só existe loopback, então ignorar o proxy falha fechado. O tráfego permitido passa por um relay UNIX → proxy local do Kore.
- `nix run` aponta para um path transitório do store. Para autostart estável, instale no perfil (`nix profile install .#`) e rode `kore-setup` de novo — o doctor avisa quando o autostart aponta para um path de `nix run`.
- Detalhes de arquitetura, DNS e troubleshooting: [Kore no NixOS](docs/build/nixos.md).

### Outras distros (código-fonte)

Para compilar a CLI independente a partir da raiz do repositório em Linux x64, use Bun 1.4.5.

```bash
mkdir -p dist
cd Opencode/opencode-dev
bun install --frozen-lockfile
cd packages/cli
OPENCODE_CHANNEL=dev bun run script/build.ts --single --skip-install --outdir=dist-kore
cp dist-kore/cli-linux-x64/bin/kore ../../../../dist/kore
cd ../../../..
./dist/kore rede
```

Requisitos opcionais por recurso: `bubblewrap` (leak blocker rootless), `warp-cli` (WARP), `xdotool` (auto-resume), `dbus-send` + `pactl` (controle de mídia).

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
├── .github/workflows/          # CI de build e publicação de releases
├── .agents/skills/kore-changelog/ # Skill de revisão e redação das notas
├── AGENTS.md                  # Instruções e referência para a skill de changelog
├── src/                       # Código Python e recursos usados em execução
├── kore_shim/                 # Integração Electron
├── Opencode/opencode-dev/      # Cliente Desktop (Electron + SolidJS + Bun)
├── tests/                     # Suítes common/, linux/ e windows/
├── scripts/
│   ├── build/                 # Build Linux, Windows e montagem AppImage
│   ├── release/               # CHANGELOGS.json e preparação de releases
│   ├── verify/                # Verificação de artefatos
│   └── performance/           # Análise de traces
├── packaging/
│   ├── pyinstaller/           # Receita do backend
│   ├── windows/               # Metadados de versão Windows
│   └── appimage/              # Launcher, desktop entry e entradas verificadas
├── assets/
│   ├── branding/              # Ícone e logo
│   ├── screenshots/           # Capturas do README
│   └── usque*                 # Binários WARP e checksums esperados pelo runtime
├── docs/                      # Build, performance, diagnóstico, relatórios e planos
├── .flox/env/                 # Manifesto e lockfile opcionais de desenvolvimento
├── build/                     # Intermediários e cache (ignorados)
├── dist/                      # Artefatos gerados (ignorados)
├── build_kore.sh / .ps1        # Atalhos estáveis para os scripts de build
└── latest.json                # Manifesto lido pelo auto-updater
```

Consulte o [índice da documentação](docs/README.md) e o
[guia dos scripts](scripts/README.md). A [organização dos testes](tests/README.md)
define quais suítes executar em cada sistema. Os caminhos citados em relatórios históricos
descrevem a estrutura existente na data de cada relatório.

## Releases automáticas

O GitHub Actions testa e compila Windows (`.exe`) e Linux (`.AppImage`) em paralelo.
Na `main`, publica uma versão nova após o sucesso dos dois builds. A versão e o
texto vêm de [scripts/release/CHANGELOGS.json](scripts/release/CHANGELOGS.json).
As notas são escritas por nós com a skill
[kore-changelog](.agents/skills/kore-changelog/SKILL.md), que pergunta o escopo dos
commits e impede a geração na branch principal. PRs apenas validam e compilam.
Versões já publicadas são preservadas. Consulte [o guia de releases](docs/build/releases.md).
