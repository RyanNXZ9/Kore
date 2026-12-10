# Kore — NixOS/Linux flake (rootless)
#
# Uso:
#   nix run .#            -- instala/integra o Kore e abre o OpenCode Desktop
#   nix run .#kore-setup -- --install
#   nix run .#kore-daemon -- (geralmente desnecessário; o setup sobe o daemon)
#   nix run .#kore-doctor --
#   nix run .#opencode-desktop-kore --
#   nix develop           -- shell de desenvolvimento com python+deps+pytest
#
# O OpenCode Desktop vem de github:numtide/llm-agents.nix#opencode2-desktop
# (repack do .deb oficial, cache binário da Numtide). O sandbox de rede do
# killswitch usa bubblewrap (user namespaces), nunca sudo/iptables.
{
  description = "Kore — integração do OpenCode Desktop com proxy/rotação, temas e plugins";

  nixConfig = {
    extra-substituters = [ "https://cache.numtide.com" ];
    extra-trusted-public-keys = [
      "niks3.numtide.com-1:DTx8wZduET09hRmMtKdQDxNNthLQETkc/yaX7M4qK0g="
    ];
  };

  inputs = {
    # nixos-25.11 (canal estável): cache binário completo para Python/deps.
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-25.11";
    # Electron 44 (mesmo major embutido no app oficial) não existe no 25.11;
    # vem do unstable. Input separado, sem follows, para não trocar o pin.
    nixpkgs-unstable.url = "github:NixOS/nixpkgs/nixos-unstable";
    # Input separado (sem follows do nixpkgs estável, como recomenda o projeto).
    llm-agents.url = "github:numtide/llm-agents.nix";
  };

  outputs =
    {
      self,
      nixpkgs,
      nixpkgs-unstable,
      llm-agents,
    }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
      ];
      forAllSystems = nixpkgs.lib.genAttrs systems;

      pythonPackages =
        ps: with ps; [
          psutil
          curl-cffi
          pillow
        ];
    in
    {
      packages = forAllSystems (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          lib = pkgs.lib;
          opencodeDesktop = llm-agents.packages.${system}.opencode2-desktop;
          # Electron puro do nixpkgs (44.x = mesmo major do Electron embutido
          # no app oficial). O runtime ai.opencode ignora o app path passado
          # por argv; um Electron puro honra argv[1], que é como o shim entra.
          electron44 = nixpkgs-unstable.legacyPackages.${system}.electron_44;

          pythonEnv = pkgs.python312.withPackages pythonPackages;

          # Ferramentas procuradas no PATH em runtime. O Electron vem do
          # opencode2-desktop acima; o sandbox usa bubblewrap (rootless).
          runtimePaths = lib.makeBinPath [
            pkgs.opencode
            pkgs.tor
            pkgs.zenity
            pkgs.bubblewrap
          ];

          desktopEnv = {
            KORE_ELECTRON = "${electron44}/bin/electron";
            KORE_DESKTOP_ENTRY = "${koreDesktop}/bin/opencode-desktop-kore";
            KORE_DESKTOP_RUNTIME = "${koreDesktop}/libexec/kore-desktop/ai.opencode";
            KORE_REAL_APP = "${opencodeDesktop}/libexec/opencode2-desktop/resources/app.asar";
            KORE_REAL_RESOURCES = "${opencodeDesktop}/libexec/opencode2-desktop/resources";
            KORE_OPENCODE_CLI = "${opencodeDesktop}/libexec/opencode2-desktop/resources/opencode-cli";
            KORE_BWRAP = "${pkgs.bubblewrap}/bin/bwrap";
          };

          # Runtime composto: Electron oficial do pacote + app do Kore (shim) em
          # <runtime>/resources/app, sem o app.asar real ao lado do binário.
          # O binário precisa ser cópia real (cp) — symlink/hardlink não resolvem
          # /proc/self/exe corretamente para o pacote original.
          koreDesktop = pkgs.stdenvNoCC.mkDerivation {
            pname = "kore-desktop";
            version = opencodeDesktop.version;
            dontUnpack = true;

            nativeBuildInputs = [ pkgs.makeWrapper ];

            installPhase = ''
              runHook preInstall

              runtime="${opencodeDesktop}/libexec/opencode2-desktop"
              mkdir -p $out/libexec/kore-desktop/resources/app $out/bin
              cp "$runtime/ai.opencode" "$out/libexec/kore-desktop/ai.opencode"
              chmod u+w "$out/libexec/kore-desktop/ai.opencode"

              for f in "$runtime"/*; do
                b="$(basename "$f")"
                if [ "$b" = "ai.opencode" ] || [ "$b" = "resources" ]; then continue; fi
                ln -sfn "$f" "$out/libexec/kore-desktop/$b"
              done

              mkdir -p "$out/libexec/kore-desktop/resources"
              for f in "$runtime"/resources/*; do
                b="$(basename "$f")"
                if [ "$b" = "app.asar" ]; then continue; fi
                ln -sfn "$f" "$out/libexec/kore-desktop/resources/$b"
              done

              substitute ${./kore_shim/package.json} \
                "$out/libexec/kore-desktop/resources/app/package.json" \
                --subst-var-by version "${opencodeDesktop.version}"

              cp ${./kore_shim/main.js} "$out/libexec/kore-desktop/resources/app/main.js"
              cp ${./src/kore_loader.js} "$out/libexec/kore-desktop/resources/app/loader.js"
              chmod +x "$out/libexec/kore-desktop/resources/app/main.js" \
                "$out/libexec/kore-desktop/resources/app/loader.js"

              makeWrapper "$out/libexec/kore-desktop/ai.opencode" \
                "$out/bin/opencode-desktop-kore" \
                --add-flags "$out/libexec/kore-desktop/resources/app" \
                --set KORE_REAL_APP "${opencodeDesktop}/libexec/opencode2-desktop/resources/app.asar" \
                --set KORE_REAL_RESOURCES "${opencodeDesktop}/libexec/opencode2-desktop/resources" \
                --set KORE_OPENCODE_CLI "${opencodeDesktop}/libexec/opencode2-desktop/resources/opencode-cli" \
                --suffix PATH : ${lib.makeBinPath [ pkgs.xdg-utils ]} \
                --prefix XDG_DATA_DIRS : "$XDG_ICON_DIRS:$GSETTINGS_SCHEMAS_PATH"

              runHook postInstall
            '';

            meta = {
              description = "Kore OpenCode Desktop runtime composto (Electron oficial + shim Kore)";
              homepage = "https://github.com/RyanNXZ9/Kore";
              platforms = [
                "x86_64-linux"
                "aarch64-linux"
              ];
            };
          };

          # Apenas o diretório src/ (sem __pycache__) vai para o store.
          koreSrc = lib.cleanSourceWith {
            src = ./src;
            filter = path: type: type == "directory" || !(lib.hasInfix "__pycache__" path);
          };

          kore = pkgs.stdenvNoCC.mkDerivation {
            pname = "kore";
            version = "1.0.15";
            src = koreSrc;
            dontBuild = true;

            nativeBuildInputs = [ pkgs.makeWrapper ];

            installPhase = ''
              runHook preInstall

              mkdir -p $out/share/kore $out/bin $out/lib/kore-shim
              cp -r . $out/share/kore/src
              # Backend WARP embutido: binário Linux e seu checksum, usados por
              # warp_embedded.locate_binary() a partir de share/kore/assets.
              mkdir -p $out/share/kore/assets
              cp ${./assets/usque} $out/share/kore/assets/usque
              cp ${./assets/usque-linux.sha256} $out/share/kore/assets/usque-linux.sha256
              chmod +x $out/share/kore/assets/usque
              cp ${./kore_shim/package.json} $out/lib/kore-shim/package.json
              substitute ${./kore_shim/package.json} $out/lib/kore-shim/package.json \
                --subst-var-by version "1.0.15"
              cp ${./kore_shim/main.js} $out/lib/kore-shim/main.js
              cp ${./src/kore_loader.js} $out/lib/kore-shim/loader.js

              # Launcher do shim: no flake, COMPOSED=1 aponta para o wrapper do
              # runtime composto (Electron oficial + resources/app do Kore) e o
              # DESKTOP_ENTRY/REAL_APP definem o app real; fora dele, descobre em
              # runtime e usa o wrapper oficial com o shim no argv.
              substitute ${./kore_shim/opencode-desktop-kore.sh} $out/bin/opencode-desktop-kore \
                --subst-var-by SHIM_DIR $out/lib/kore-shim \
                --subst-var-by ELECTRON_BIN ${desktopEnv.KORE_ELECTRON} \
                --subst-var-by DESKTOP_ENTRY ${desktopEnv.KORE_DESKTOP_ENTRY} \
                --subst-var-by REAL_APP ${desktopEnv.KORE_REAL_APP} \
                --subst-var-by COMPOSED 1
              chmod +x $out/bin/opencode-desktop-kore

              makeWrapper ${pythonEnv}/bin/python $out/bin/kore-setup \
                --suffix PATH : ${runtimePaths}:$out/bin \
                --set KORE_DESKTOP_SHIM "$out/bin/opencode-desktop-kore" \
                ${lib.concatStringsSep " " (lib.mapAttrsToList (k: v: "--set ${k} \"${v}\"") desktopEnv)} \
                --add-flags "$out/share/kore/src/kore_setup.py"

              makeWrapper ${pythonEnv}/bin/python $out/bin/kore-daemon \
                --suffix PATH : ${runtimePaths}:$out/bin \
                ${lib.concatStringsSep " " (lib.mapAttrsToList (k: v: "--set ${k} \"${v}\"") desktopEnv)} \
                --add-flags "$out/share/kore/src/kore_setup.py" \
                --add-flags "--daemon"

              makeWrapper ${pythonEnv}/bin/python $out/bin/kore-lane \
                --suffix PATH : ${runtimePaths}:$out/bin \
                ${lib.concatStringsSep " " (lib.mapAttrsToList (k: v: "--set ${k} \"${v}\"") desktopEnv)} \
                --add-flags "$out/share/kore/src/zen_lane.py"

              makeWrapper ${pythonEnv}/bin/python $out/bin/kore-doctor \
                --suffix PATH : ${runtimePaths}:$out/bin \
                ${lib.concatStringsSep " " (lib.mapAttrsToList (k: v: "--set ${k} \"${v}\"") desktopEnv)} \
                --add-flags "$out/share/kore/src/doctor.py"

              runHook postInstall
            '';

            meta = {
              description = "Integração do OpenCode Desktop com o Kore (lane de proxy, temas, plugins)";
              homepage = "https://github.com/RyanNXZ9/Kore";
              mainProgram = "kore-setup";
              platforms = [
                "x86_64-linux"
                "aarch64-linux"
              ];
            };
          };
        in
        {
          inherit kore koreDesktop;
          default = kore;
        }
      );

      apps = forAllSystems (
        system:
        let
          kore = self.packages.${system}.kore;
        in
        {
          default = {
            type = "app";
            program = "${kore}/bin/kore-setup";
            meta.description = "Instala/integra o Kore e abre o OpenCode Desktop";
          };
          kore-setup = {
            type = "app";
            program = "${kore}/bin/kore-setup";
            meta.description = "Instala/integra o Kore e abre o OpenCode Desktop";
          };
          kore-daemon = {
            type = "app";
            program = "${kore}/bin/kore-daemon";
            meta.description = "Sobe o daemon do Kore";
          };
          kore-doctor = {
            type = "app";
            program = "${kore}/bin/kore-doctor";
            meta.description = "Diagnóstico do Kore";
          };
          kore-lane = {
            type = "app";
            program = "${kore}/bin/kore-lane";
            meta.description = "Executa o OpenCode CLI pelo lane do Kore";
          };
          opencode-desktop-kore = {
            type = "app";
            program = "${kore}/bin/opencode-desktop-kore";
            meta.description = "Abre o OpenCode Desktop com a UI do Kore (shim, sem patch no app.asar)";
          };
        }
      );

      checks = forAllSystems (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          testPython = pkgs.python312.withPackages (ps: pythonPackages ps ++ [ ps.pytest ]);
        in
        {
          package = self.packages.${system}.kore;
          tests =
            pkgs.runCommand "kore-tests"
              {
                nativeBuildInputs = [
                  testPython
                  pkgs.git
                  pkgs.bubblewrap
                  pkgs.util-linux
                ];
              }
              ''
                cp -r ${./src} src
                cp -r ${./tests} tests
                cp -r ${./kore_shim} kore_shim
                cp -r ${./scripts} scripts
                cp -r ${./packaging} packaging
                cp -r ${./.agents} .agents
                chmod -R u+w src tests kore_shim scripts packaging .agents
                chmod +x packaging/appimage/AppRun
                patchShebangs packaging/appimage/AppRun
                export PYTHONPATH="$PWD/src:$PWD/scripts"
                # HOME gravável: os testes e o Kore escrevem em ~/.local/share.
                export HOME="$TMPDIR"
                export XDG_CONFIG_HOME="$TMPDIR/.config"
                export XDG_DATA_HOME="$TMPDIR/.local/share"
                pytest -q tests/common tests/linux
                touch $out
              '';
        }
      );

      formatter = forAllSystems (system: nixpkgs.legacyPackages.${system}.nixfmt-rfc-style);

      devShells = forAllSystems (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
        in
        {
          default = pkgs.mkShell {
            packages = [
              (pkgs.python312.withPackages (ps: pythonPackages ps ++ [ ps.pytest ]))
              pkgs.tor
              pkgs.bubblewrap
              pkgs.opencode
              pkgs.git
            ];
          };
        }
      );
    };
}
