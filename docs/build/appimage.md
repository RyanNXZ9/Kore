# Kore 1.0.15 — build AppImage

O build Linux usa as dependências disponíveis no ambiente, compila o backend com
PyInstaller e reúne o desktop oficial OpenCode **2.5.1**, o shim Electron e os
recursos do Kore em um AppImage. Não compila `Opencode/opencode-dev`.

## Compilar

```bash
bash build_kore.sh
# Opcional: forneça as dependências usando o manifesto do projeto.
flox activate -- bash build_kore.sh
```

`--appimage` continua aceito. `--skip-tests` omite os testes Python;
`--backend-only` gera apenas `dist/KoreSetup/`. Opções desconhecidas falham.

Os scripts não ativam um gerenciador de pacotes nem instalam dependências.
Precisam de Python 3.10 ou superior, dos módulos de `requirements.txt`, de pytest
e das ferramentas Linux abaixo no `PATH`:

- Build: bash, coreutils, flock (util-linux), patchelf, readelf (binutils),
  dpkg-deb, desktop-file-validate, mksquashfs e unsquashfs.
- Runtime: curl, tor, bwrap, xdotool, dbus-send e pactl; bibliotecas GTK3, NSS/NSPR,
  ALSA, GBM/DRM e X11 exigidas pelo desktop oficial.

O script usa `python3` do `PATH`, ou o executável indicado em `PYTHON`. Para usar
um ambiente virtual comum, ative-o antes do build:

```bash
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt pytest
bash build_kore.sh
```

No Flox, Python, módulos e ferramentas estão declarados em
`.flox/env/manifest.toml`; a ativação prepara os caminhos de bibliotecas e o loader
daquela plataforma. Não depende da `.venv` do checkout. O manifesto e seu lockfile
são compartilhados no repositório; o estado local do Flox é ignorado.

As opções de ambiente `KORE_LIBRARY_PATH` (diretórios separados por `:`) e
`KORE_ELF_INTERPRETER` (loader ELF) permitem adaptar um ambiente com layout
próprio. Quando não fornecidas, o desktop mantém o loader upstream e procura as
bibliotecas do sistema, além das fornecidas pelo Electron em `$ORIGIN`.

O ponto de entrada da raiz delega para `scripts/build/linux.py`. O backend é
empacotado por `scripts/build/backend.py`, compartilhado pelos modos AppImage e
`--backend-only`, usando `packaging/pyinstaller/Kore.spec`. A montagem do AppImage
fica em `scripts/build/appimage.py`; seus recursos ficam em `packaging/appimage/`.

O desktop e o runtime AppImage têm SHA-256 verificado por
`packaging/appimage/inputs.json`. A imagem é montada diretamente com
`mksquashfs`, sem Docker, Podman, appimagetool ou código C próprio.

## Saídas

- `dist/KoreSetup/`: backend congelado; mantenha o diretório completo.
- `dist/Kore-1.0.15-x86_64.AppImage`: desktop, shim, backend e recursos.
- `dist/Kore-1.0.15-x86_64.AppImage.sha256`: checksum do AppImage.
- `dist/Kore-1.0.15-x86_64.AppImage.json`: entradas, auditoria ELF e ID do bundle.

O cache verificado fica em `build/appimage/downloads/`. Os diretórios de montagem
e o perfil usado pelo diagnóstico são temporários e removidos ao fim do build,
inclusive quando ele falha. O AppImage anterior só é substituído depois de o
novo pacote passar pelo diagnóstico e pela montagem.

Verificado após a reorganização em 10/12/2026: o manifesto forneceu Python
3.12.12 e PyInstaller 6.15.0, e o build gerou um AppImage de aproximadamente
317 MiB. O arquivo final passou por SHA-256, `--version` e `--check-bundle`
em perfil descartável no NixOS, com JSON `ok: true` e CLI 2.5.1. A auditoria
registrou 108 caminhos ELF e glibc máxima 2.38. Isso não valida execução em
outras distros nem em uma sessão gráfica.

## Executar

```bash
./dist/Kore-1.0.15-x86_64.AppImage --version
./dist/Kore-1.0.15-x86_64.AppImage --check-bundle
./dist/Kore-1.0.15-x86_64.AppImage
```

No NixOS, `appimage-run` também pode executar o arquivo. O diagnóstico verifica
os imports Python, usque, loader/UI/cenas e as versões de CLI, Tor, bubblewrap,
curl e pactl, sem iniciar daemon, desktop ou conexões externas.

Na primeira execução, o runtime é copiado para
`${XDG_DATA_HOME:-$HOME/.local/share}/Kore/runtimes/<bundle-id>/`. Daemon, workers
e autostart usam esse caminho persistente. Os dados existentes do usuário são
preservados. Bundles em uso não são removidos automaticamente.

## Escopo do artefato nativo

O AppImage contém o backend e o desktop, mas os wrappers de ferramentas apontam
para os executáveis resolvidos no ambiente de build. As bibliotecas selecionadas
por `KORE_LIBRARY_PATH` e o loader também precisam existir no destino. Um build
feito com Flox/Nix conserva referências ao `/nix/store`, registradas na auditoria
ELF. A independência dos scripts em relação ao gerenciador não torna o artefato
autossuficiente. A compatibilidade entre distros exige validação específica.

Os testes anteriores em Ubuntu, Debian e Fedora pertenciam ao artefato produzido
com Docker, que foi substituído. Containers, imagens, drivers de teste e receitas
Docker específicos desse trabalho foram removidos.

O desktop precisa da sessão gráfica e do suporte a namespaces do Chromium;
o launcher não desativa seu sandbox. O leak blocker existente continua usando
bubblewrap. Não há um novo namespace de empacotamento.

Windows mantém seu build separado em `build_kore.ps1`. Recursos exclusivos do app
TypeScript vendorizado, como Auto JB, perfil/badges e Discord RPC, continuam fora
desta composição. Túneis externos e geração de IA não foram revalidados.

A auditoria dos oito commits de Miguel está em
[auditoria-miguel-linux-appimage.md](../reports/auditoria-miguel-linux-appimage.md).
