# Builds e releases automáticas

O workflow [release.yml](../../.github/workflows/release.yml) executa em pushes
para `main`, PRs destinados a `main` e acionamentos manuais em **Actions → Build e
release → Run workflow**. PRs e execuções manuais fora de `main` apenas compilam;
a publicação fica restrita à `main` do repositório em que o workflow está rodando.

## Versão e texto da release

[scripts/release/CHANGELOGS.json](../../scripts/release/CHANGELOGS.json) é a fonte
de versão e notas usada pelo CI:

```json
{
  "version": "1.0.16",
  "markdown": "## Novidades\n\n- Descrição revisada da mudança.\n"
}
```

Aceita exatamente esses dois campos. A versão deve ser `MAJOR.MINOR.PATCH`, sem
prefixo `v`, sem zeros à esquerda e com componentes entre 0 e 65535. O Markdown
precisa conter texto. O workflow cria a tag `v<version>` e o título
`Kore <version>`, usando o campo `markdown` integralmente como corpo da release.
Não há geração de texto no Actions nem incremento automático de versão.

Para preparar o arquivo, invoque `@kore-changelog` ou peça para criar o changelog.
A skill [kore-changelog](../../.agents/skills/kore-changelog/SKILL.md), referenciada
por [AGENTS.md](../../AGENTS.md), pergunta quantos
commits revisar ou se deve analisar a branch inteira. Ela bloqueia a redação na
principal (`main`, `master`, `trunk` ou o nome configurado no remoto) e em HEAD
destacado. Se houver dúvida sobre a base ou o fork, pede esclarecimento.

As notas cobrem todas as mudanças verificadas no escopo, agrupadas por efeito para
o usuário, com linguagem simples e itens curtos. Alterações sem commit só entram
quando incluídas no pedido. `CHANGELOG.md` mantém o histórico anterior e não é lido
pelo publicador.

## Etapas e artefatos

1. O CI valida o JSON e mostra a versão e as notas no resumo da execução.
2. Windows Server 2022 e Ubuntu 24.04, ambos x64, usam Python 3.12, instalam as
   dependências e executam `tests/common` junto de `tests/windows` ou `tests/linux`,
   respectivamente. Os testes da outra plataforma não são coletados nem importados.
   Depois, chamam os scripts de build existentes. Veja [as suítes de testes](../../tests/README.md).
3. Em cada checkout descartável, `metadata.py --prepare-build` sincroniza
   `src/kore_common.py` e `packaging/windows/version_info.txt` com a versão do JSON.
   Não há commit automático nem alteração de `latest.json`.
4. No Windows, o CI baixa o usque 4.2.1 oficial quando necessário e verifica os
   hashes do ZIP e do executável. O build gera o `KoreSetup` Python existente,
   sem compilar o desktop Electron vendorizado. O recurso de versão PE e o SHA-256
   são conferidos antes do upload.
5. No Linux, o CI gera o AppImage nativo sem Flox, Nix ou Docker. Executa o arquivo
   final com `--appimage-extract-and-run`, verifica `--version`, exige JSON de
   `--check-bundle` com `ok: true` e confere versão, checksum e auditoria ELF.
   O diagnóstico não inicia a interface gráfica, o daemon ou túneis externos.
6. Após o sucesso dos dois builds, o publicador confere novamente os artefatos,
   cria um rascunho, anexa os arquivos e então torna a release pública. As notas
   são passadas por arquivo, preservando acentos, quebras de linha e código.

Para a versão do exemplo, a release contém:

- `KoreSetup-1.0.16-x64.exe` e `.exe.sha256`;
- `Kore-1.0.16-x86_64.AppImage`, `.AppImage.sha256` e `.AppImage.json`;
- `CHANGELOGS.json`, com a versão e as notas usadas na publicação.

Os artifacts do Actions incluem os binários e os logs de dependências, testes e
build por plataforma, retidos por 14 dias. Uma falha bloqueia a publicação e
preserva os logs disponíveis. Os assets de uma release publicada têm retenção
independente dos artifacts do Actions.

## Publicar a próxima versão

Em uma branch de trabalho, use a skill para escrever e revisar `version` e
`markdown` em `scripts/release/CHANGELOGS.json`. Valide com
`python scripts/release/metadata.py` e integre as alterações à `main`. O workflow
usa o `GITHUB_TOKEN` fornecido pelo GitHub; só o job publicador recebe
`contents: write`. Não é necessário cadastrar um token pessoal. O repositório
precisa permitir GitHub Actions e a permissão de escrita solicitada pelo workflow.

Se a release já estiver publicada, o workflow preserva seu conteúdo e seus
binários. Para publicar mudanças novas, incremente a versão. Uma tag existente
que aponte para outro commit bloqueia a publicação; o workflow não força tags.
Se um upload falhar depois de criar o rascunho, reexecute o **mesmo commit** para
retomá-lo. Rascunhos de outros commits são preservados e exigem outra versão ou
uma decisão manual do mantenedor.

O AppImage ainda depende de ferramentas e bibliotecas nativas no destino; um
build aprovado no Ubuntu não valida outras distribuições nem uma sessão gráfica.
Veja os [limites do AppImage](appimage.md#escopo-do-artefato-nativo).
