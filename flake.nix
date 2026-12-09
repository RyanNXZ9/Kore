# Kore — NixOS/Linux flake
#
# Uso:
#   nix run .#            -- instala/integra o Kore e abre o OpenCode Desktop
#   nix run .#kore-setup -- --install
#   nix run .#kore-daemon -- (geralmente desnecessário; o setup sobe o daemon)
#   nix run .#kore-doctor --
#   nix develop           -- shell de desenvolvimento com python+deps+pytest
#
# Em instalações read-only (nix store), o Kore cria em tempo de execução uma
# cópia integrada do app.asar em ~/.local/share/Kore/desktop e o launcher
# ~/.local/share/Kore/bin/opencode-desktop-kore (veja src/kore_asar.py).
{
  description = "Kore — integração do OpenCode Desktop com proxy/rotação, temas e plugins";

  # nixos-25.11 (canal estável): garantia de cache binário completo — nada é
  # compilado do código-fonte. O opencode-desktop não existe neste canal;
  # instale-o pelo seu ambiente (flox/NixOS config) — o Kore o detecta no PATH
  # em tempo de execução.
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-25.11";

  outputs = { self, nixpkgs }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" ];
      forAllSystems = nixpkgs.lib.genAttrs systems;
    in
    {
      packages = forAllSystems (system:
        let pkgs = nixpkgs.legacyPackages.${system}; in
        let lib = pkgs.lib; in rec {
          kore =
            let
              version = "1.1.0";

              pythonEnv = pkgs.python312.withPackages (ps: with ps; [
                psutil
                curl-cffi
                pillow
              ]);

              # Ferramentas que os scripts do Kore procuram no PATH em tempo de
              # execução: opencode CLI, daemon tor, diálogos zenity e firewall
              # (iptables/ip6tables). O opencode-desktop (Electron) vem do
              # ambiente do usuário (flox/system) — detectado no PATH.
              runtimePaths = lib.makeBinPath [
                pkgs.opencode
                pkgs.tor
                pkgs.zenity
                pkgs.iptables
              ];

              # Apenas o diretório src/ (sem __pycache__) vai para o store.
              koreSrc = lib.cleanSourceWith {
                src = ./src;
                filter = path: type: type == "directory" || !(lib.hasInfix "__pycache__" path);
              };
            in
            pkgs.stdenvNoCC.mkDerivation {
              pname = "kore";
              inherit version;
              src = koreSrc;
              dontBuild = true;

              nativeBuildInputs = [ pkgs.makeWrapper ];

              installPhase = ''
                runHook preInstall

                mkdir -p $out/share/kore $out/bin $out/lib/kore-shim
                cp -r . $out/share/kore/src
                cp ${./kore_shim/package.json} $out/lib/kore-shim/package.json
                cp ${./kore_shim/main.js} $out/lib/kore-shim/main.js

                # Launcher que descobre o OpenCode Desktop real em runtime (nix
                # store, perfis nix, flox, .deb/.rpm) e lança o shim do Kore.
                {
                  echo "#!${pkgs.bash}/bin/bash"
                  sed "s|@SHIM_DIR@|$out/lib/kore-shim|g" ${./kore_shim/opencode-desktop-kore.sh}
                } > $out/bin/opencode-desktop-kore
                chmod +x $out/bin/opencode-desktop-kore

                makeWrapper ${pythonEnv}/bin/python $out/bin/kore-setup \
                  --suffix PATH : ${runtimePaths}:$out/bin \
                  --add-flags "$out/share/kore/src/kore_setup.py"

                makeWrapper ${pythonEnv}/bin/python $out/bin/kore-daemon \
                  --suffix PATH : ${runtimePaths}:$out/bin \
                  --add-flags "$out/share/kore/src/kore_setup.py" \
                  --add-flags "--daemon"

                makeWrapper ${pythonEnv}/bin/python $out/bin/kore-doctor \
                  --suffix PATH : ${runtimePaths}:$out/bin \
                  --add-flags "$out/share/kore/src/doctor.py"

                runHook postInstall
              '';

              meta = {
                description = "Integração do OpenCode Desktop com o Kore (lane de proxy, temas, plugins)";
                mainProgram = "kore-setup";
                platforms = [ "x86_64-linux" "aarch64-linux" ];
              };
            };
          default = kore;
        });

      apps = forAllSystems (system:
        let kore = self.packages.${system}.kore; in
        {
          default = { type = "app"; program = "${kore}/bin/kore-setup"; meta.description = "Instala/integra o Kore e abre o OpenCode Desktop"; };
          kore-setup = { type = "app"; program = "${kore}/bin/kore-setup"; meta.description = "Instala/integra o Kore e abre o OpenCode Desktop"; };
          kore-daemon = { type = "app"; program = "${kore}/bin/kore-daemon"; meta.description = "Sobe o daemon do Kore"; };
          kore-doctor = { type = "app"; program = "${kore}/bin/kore-doctor"; meta.description = "Diagnóstico do Kore"; };
          opencode-desktop-kore = { type = "app"; program = "${kore}/bin/opencode-desktop-kore"; meta.description = "Abre o OpenCode Desktop com a UI do Kore (shim, sem patch no app.asar)"; };
        });

      devShells = forAllSystems (system:
        let pkgs = nixpkgs.legacyPackages.${system}; in {
          default = pkgs.mkShell {
            packages = [
              (pkgs.python312.withPackages (ps: with ps; [
                psutil
                curl-cffi
                pillow
                pytest
              ]))
              pkgs.tor
              pkgs.git
            ];
          };
        });
    };
}
