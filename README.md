# Kore

Integração leve e modular para o **OpenCode Desktop**: reinício automático de limite (WARP/Tor) + ecossistema de plugins comunitários via [kore-plugins.vercel.app](https://kore-plugins.vercel.app).

## Arquitetura
- **Sem janela externa pesada**: o `KoreSetup.exe` integra o Kore diretamente na barra superior do OpenCode Desktop e roda um serviço local silencioso em `127.0.0.1:41990`.
- **Núcleo limpo**: apenas rotação/reinício de limite, auto-dismiss do aviso `Free limit reached` e motor de plugins.
- **Plugins da comunidade**: lidos de `https://kore-plugins.vercel.app/api/plugins` (fallback `/registry.json`, `schema: 1`), instalados direto a partir do link de repositório GitHub (`kore.json` + `index.js` + `style.css`).

## Contrato de um Plugin (`kore.json`)
```json
{
  "id": "meu-plugin",
  "name": "Meu Plugin",
  "version": "1.0.0",
  "author": "seu-nick",
  "description": "Descrição curta do plugin.",
  "category": "appearance",
  "entry_js": "index.js",
  "entry_css": "style.css",
  "permissions": ["ui.inject"]
}
```

## Permissões de Plugin (`permissions`)
O Kore valida o campo `permissions` de `kore.json` na instalação e media o acesso em runtime. Permissões desconhecidas são rejeitadas.

- `ui.inject` — permite injetar elementos e estilos no DOM do renderer do OpenCode.
- `ui.network` — permite requisições via `fetch` e `XMLHttpRequest` a partir do código do plugin (sem esta permissão, chamadas de rede são bloqueadas e auditadas em `POST /api/plugins/audit`).
- `storage.read` — permite ler chaves do `localStorage` via wrapper mediado do plugin (sem esta permissão, leituras são bloqueadas e auditadas).

## Build e Verificação (Windows)
```powershell
$env:PYTHON = "F:\Work\Requeriments\venv\Scripts\python.exe"
powershell -ExecutionPolicy Bypass -File .\build_kore.ps1
powershell -ExecutionPolicy Bypass -File .\scripts\verify_answers.ps1
```
Gera `dist\KoreSetup.exe`.

> **Nota sobre execução direta de `dist\KoreSetup.exe`**: se o diretório do projeto herdar rótulo de integridade baixa (`Mandatory Label\Low Mandatory Level`), o Windows impede a inicialização de binários GUI Win32 com `0xC0000142` antes do bootloader Python. O script `scripts\verify_answers.ps1` copia o artefato para `%TEMP%\kore_verify` (nível Medium) e executa a bateria completa (`--selftest`, auth/CORS/Host, `/api/status` e `/api/gateway`). Para diagnóstico de fases do autoteste, consulte `%LOCALAPPDATA%\Kore\logs\selftest.log` ou execute com `--selftest --json`.
