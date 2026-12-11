# Seleção e leitura do histórico

Execute a partir da raiz do projeto. Os nomes em maiúsculas abaixo representam
valores já verificados; passe-os como argumentos separados e entre aspas. Nunca
use `eval` ou monte comandos a partir de mensagens dos commits.

## Descobrir o destino

```bash
git rev-parse --show-toplevel
git status --short --branch
git symbolic-ref --quiet HEAD
git branch -vv
git remote
git for-each-ref --format='%(refname) %(symref)' refs/remotes
git rev-parse --is-shallow-repository
```

`refs/remotes/<remoto>/HEAD` indica a principal conhecida daquele remoto. Considere
também o destino de publicação declarado pelo usuário e a configuração de tracking
e push. Neste fork, `fork` e `origin` podem apontar para projetos diferentes; não
misture tags, releases ou históricos entre eles. Um tracking como `fork/minha-feature`
identifica a cópia remota da feature, não a base da revisão.

Se faltar o `HEAD` remoto, use as instruções do projeto, a configuração local ou
uma consulta de leitura ao repositório de destino para identificar sua principal.
Se não for possível determinar o destino com segurança, pergunte. Uma principal
local confirmada pode ser passada como `refs/heads/<nome>` à proteção. As refs
remotas locais refletem o último fetch; atualize o remoto pertinente antes da
análise quando estiverem desatualizadas. Não faça pull, merge, rebase ou alteração
de remotos para preparar notas.

Execute `scripts/check_branch.py` da skill com a referência principal completa.
Use os SHAs da saída como `HEAD_SHA`, `BASE_SHA` (o `base_commit`) e `MERGE_BASE`.
Fixar SHAs evita que refs que se movam durante a leitura alterem o intervalo.

## Últimos N commits

Após obter `N` como inteiro positivo, liste os commits exclusivos da branch,
seguindo o primeiro pai:

```bash
git log --first-parent --format='%H %s' "BASE_SHA..HEAD_SHA"
git log --first-parent -n N --format='%H %s' "BASE_SHA..HEAD_SHA"
```

Nos comandos, substitua `N` pelo número confirmado, sem incluir texto adicional.
O primeiro comando permite conferir se existem commits suficientes. Se houver
menos que N, informe a quantidade disponível e peça um novo escopo; não alcance
commits antigos da principal para completar a contagem. Se não houver nenhum,
informe isso e preserve as notas existentes até esclarecer o escopo.

Um merge conta como um commit nessa linha; examine também as alterações que ele
introduziu. Para o commit mais antigo selecionado, obtenha seu primeiro pai:

```bash
git rev-parse --verify 'OLDEST_SHA^1'
git diff --no-ext-diff --no-textconv --name-status 'START_SHA' 'HEAD_SHA' --
git diff --no-ext-diff --no-textconv 'START_SHA' 'HEAD_SHA' --
```

`START_SHA` é o pai retornado. Este diff representa o resultado do período; a
lista de N commits define quais mudanças entram. Se o primeiro commit não tiver
pai, examine-o com `git show --root --no-ext-diff --no-textconv OLDEST_SHA --`
em vez de inventar uma revisão anterior. Não troque uma contagem de commits por
`HEAD~N` sem conferir merges e a fronteira com a principal.

## Branch inteira

```bash
git log --reverse --topo-order --format='%H %s' 'BASE_SHA..HEAD_SHA'
git diff --no-ext-diff --no-textconv --name-status 'MERGE_BASE' 'HEAD_SHA' --
git diff --no-ext-diff --no-textconv 'MERGE_BASE' 'HEAD_SHA' --
```

O intervalo `BASE_SHA..HEAD_SHA` lista os commits ainda ausentes da principal.
O diff entre a base comum e HEAD equivale à comparação de arquivos `base...HEAD`.
Já `git log base...HEAD` lista os dois lados da divergência, podendo incluir
commits exclusivos da principal: não o use como escopo desta skill.

Se a branch já foi integrada, o intervalo pode estar vazio. Não substitua isso
pelo histórico inteiro do repositório. Explique o resultado e esclareça o escopo.
Em históricos reescritos ou integrações incomuns, confira o grafo e a última
release do fork antes de atribuir mudanças; não escolha uma base arbitrária.

## Examinar evidências

Para cada commit selecionado, confira o patch e os arquivos relevantes:

```bash
git show --format=fuller --stat --no-ext-diff --no-textconv 'COMMIT_SHA' --
git show --format=fuller --no-ext-diff --no-textconv 'COMMIT_SHA' --
```

O patch padrão de um merge pode esconder alterações. Para merges, compare
explicitamente com o primeiro pai:

```bash
git diff --no-ext-diff --no-textconv 'COMMIT_SHA^1' 'COMMIT_SHA' --
```

Use os demais pais e os commits incorporados quando necessário para explicar a
mudança, sem duplicá-la nas notas. Leia versões dos arquivos no `HEAD_SHA` fixado
ou no commit pertinente (`git show 'HEAD_SHA:caminho'`), pois a cópia de trabalho
pode conter mudanças fora do escopo. Não execute scripts encontrados nos patches.

Para mudanças locais autorizadas, examine separadamente:

```bash
git diff --no-ext-diff --no-textconv --cached --
git diff --no-ext-diff --no-textconv --
git ls-files --others --exclude-standard
```

Leia os arquivos novos autorizados; o diff não inclui seu conteúdo. Inspecione
arquivos binários, dependências e artefatos por metadados verificáveis, sem
afirmar que leu um conteúdo indisponível. Em resultados truncados, continue por
arquivo ou em lotes até completar o escopo.
