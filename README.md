<div align="center">
  <a href="https://korehub.cv/"><img src="assets/branding/kore-logo.png" width="96" alt="Kore" /></a>
  <h1>Kore</h1>
  <p><strong>Um espaço de trabalho para programar com IA e entender como as partes de um projeto se conectam.</strong></p>
  <p>Projeto desenvolvido para a competição da <a href="https://discord.gg/codenexus"><strong>Code Nexus</strong></a>.</p>
  <p>
    <a href="https://korehub.cv/"><strong>korehub.cv</strong></a> &nbsp;·&nbsp;
    <a href="https://korehub.cv/web">Abrir no navegador</a> &nbsp;·&nbsp;
    <a href="https://korehub.cv/code">Kore Code</a> &nbsp;·&nbsp;
    <a href="https://korehub.cv/plugins">Plugins</a>
  </p>
</div>

[![Cérebro do Kore com o grafo de código, testes, configurações, documentos, conversas e notas](assets/screenshots/kore-cerebro.png)](https://korehub.cv/)

<p align="center"><em>No Cérebro, cada ponto representa um item do projeto. As cores separam código, testes, documentos e conversas.</em></p>

## Conheça o Kore

Quando você volta a um projeto depois de algumas semanas, encontrar o arquivo certo é só parte do trabalho. Também é preciso lembrar por que ele mudou, quais testes cobrem aquele comportamento e onde a decisão foi discutida.

O **Kore Desktop** reúne essas informações na área de trabalho do projeto. Você pode retomar uma conversa, explorar as conexões no Cérebro e registrar uma decisão em uma nota para a próxima sessão.

| Produto | Para que serve | Acesso |
| --- | --- | --- |
| **Kore Desktop** | Trabalhar com projetos locais, agentes, automações e o mapa do Cérebro. | [Baixar para Windows x64](https://korehub.cv/) |
| **Kore Web** | Entrar com Discord e conversar com os modelos disponíveis pelo navegador. | [Abrir o chat](https://korehub.cv/web) |
| **Kore Code** | Editar código, montar interfaces WinForms e inspecionar arquivos .NET. | [Baixar a prévia para Windows x64](https://korehub.cv/code) |

Este repositório reúne o código do **Kore Desktop** e suas ferramentas de compilação. Para Linux x86_64, consulte os guias de [AppImage](docs/build/appimage.md) e [NixOS](docs/build/nixos.md). Os recursos disponíveis variam conforme a plataforma.

## Roteiro de demonstração

Para conhecer o projeto na **Code Nexus**, abra no Desktop uma pasta com código e testes. Experimente acompanhar uma mudança do início ao fim.

1. **Entenda o projeto.** Abra uma sessão e peça ao agente que identifique o ponto de entrada e explique como os testes estão organizados.
2. **Explore as conexões.** Abra o **Cérebro**, filtre por tipo e selecione um grupo para ver os arquivos relacionados.
3. **Planeje uma mudança.** Escolha uma função e pergunte quais testes precisam ser revistos se o comportamento dela mudar.
4. **Guarde a decisão.** Registre o plano em uma nota e retome a conversa pela tela inicial.

Prefere conhecer a interface antes de instalar? A [visita guiada no site](https://korehub.cv/) mostra também o Canvas, o Kore Studio e as equipes de agentes.

## Comunidade

- [Conheça os criadores](https://korehub.cv/membros) e explore a [biblioteca de plugins](https://korehub.cv/plugins).
- Para [publicar um plugin](https://korehub.cv/plugins?publish=1), entre com Discord e informe o repositório do GitHub que contém o manifesto `kore.json`.
- Ao [reportar um bug](https://korehub.cv/plugins#reportar-bug), inclua a versão do Kore, o sistema operacional e os passos para reproduzir o problema. Remova dados pessoais e credenciais das capturas.

## Desenvolvimento

O cliente para Windows é um fork do [OpenCode](https://github.com/anomalyco/opencode). A implementação do Desktop usa Electron, SolidJS e Bun. Os serviços locais do Kore incluem componentes em Python.

<details>
<summary><strong>Compilar no Windows x64</strong></summary>

Na raiz do repositório, use Python 3.12, a versão do Bun indicada em [package.json](Opencode/opencode-dev/package.json) e as dependências de [requirements.txt](requirements.txt).

```powershell
python -m pip install -r requirements.txt
.\build_kore.ps1
```

Para testar sem instalar, mantenha a pasta `dist\Desktop\win-unpacked` inteira e abra o `Kore.exe` dentro dela.

</details>

<details>
<summary><strong>Compilar no Linux x86_64</strong></summary>

Para gerar o AppImage, prepare o ambiente descrito no [guia de compilação](docs/build/appimage.md) e execute na raiz do repositório.

```bash
bash build_kore.sh
```

No NixOS, instale o flake e execute o diagnóstico local.

```bash
nix profile install .#
kore-setup
kore-doctor
```

Consulte o [guia do NixOS](docs/build/nixos.md) para detalhes sobre dependências, persistência e integração com o sistema.

</details>

| Caminho | Conteúdo |
| --- | --- |
| [Opencode/opencode-dev](Opencode/opencode-dev/) | Cliente Desktop, interface e CLI |
| [src](src/) | Serviços locais e recursos de execução |
| [kore_shim](kore_shim/) | Integração com Electron |
| [scripts](scripts/README.md) | Compilação, verificação e distribuição |
| [tests](tests/README.md) | Testes por plataforma |

[Documentação](docs/README.md) · [Guia de releases](docs/build/releases.md) · [Histórico de versões](https://github.com/RyanNXZ9/Kore/releases) · [Licença do OpenCode](Opencode/opencode-dev/LICENSE)

---

<p align="center">
  <strong>Kore · Code Nexus</strong><br />
  <a href="https://korehub.cv/">Site oficial</a> &nbsp;·&nbsp;
  <a href="https://discord.gg/codenexus">Discord da Code Nexus</a> &nbsp;·&nbsp;
  <a href="https://zpaysolution.com/donate/ryanzaaada">Apoie o projeto</a>
</p>
