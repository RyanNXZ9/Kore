# Testes por plataforma

| Pasta | Conteúdo | Onde executar |
| --- | --- | --- |
| `common/` | Regras e contratos compartilhados: daemon, interface, providers, rotação, usque e releases | Linux e Windows |
| `linux/` | AppImage, sandbox, sockets Unix, shim, XDG e fixtures com executáveis POSIX | Linux |
| `windows/` | Estruturas Win32 e inicialização de workers no Windows | Windows x64 |

Execute a partir da raiz do repositório:

```bash
# Linux
python -m pytest -q tests/common tests/linux

# Windows
python -m pytest -q tests/common tests/windows

# Somente os testes compartilhados, em qualquer sistema
python -m pytest -q tests/common
```

`python -m pytest -q tests` também funciona: `conftest.py` impede a coleta das
pastas incompatíveis antes de importar seus módulos. Marcar um teste com
`skipif` não evita erros de importação durante a coleta; coloque testes que
dependem de APIs exclusivas na pasta da plataforma correspondente.

O Actions seleciona as duas pastas explicitamente em cada runner. Os builds
Linux e a verificação Nix usam `common` + `linux`. Os resultados JUnit e logs
do CI continuam em `build/release/tests.xml` e `build/release/tests.log`.

Ao criar um teste, prefira `common/` quando ele puder rodar sem APIs ou
executáveis exclusivos de um sistema. Em arquivos que resolvem caminhos a
partir de `__file__`, a raiz do projeto é `Path(__file__).resolve().parents[2]`.
