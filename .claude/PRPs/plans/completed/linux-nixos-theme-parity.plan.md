# Plan: Paridade Windows → Linux/NixOS — pipeline de temas, cores e integração do menu Kore

## Summary

O Kore Windows usa uma implementação **nativa** de temas em `Opencode/opencode-dev/packages/app/src/kore/`; o port Linux/NixOS roda o OpenCode Desktop stock com um shim Electron que injeta `kore.js` e, por isso, depende do `THEME_JS` em `src/opennexus_themes.py`. Esse renderer ainda chama endpoints antigos (`/themes/state`, `/themes/wallpaper`, `/themes/ascii_scenes.js`) que **não existem** no daemon atual (`:41990`), e o daemon chama funções que **não existem** (`set_custom`, `set_ascii_opts`, `save_wallpaper_data_url`, `set_wallpaper`). Resultado observado na imagem: o clique grava o estado e mostra “Tema aplicado!”, mas `data-tc-theme` nunca é setado, o CSS nunca é injetado e o canvas ASCII permanece oculto — a janela fica preta. Este plano repara o contrato daemon↔renderer, a detecção de modo de integração (ready), o upload de wallpaper, a paridade de tokens com o app nativo e registra tudo com testes de regressão, sem tocar no código vendored do Windows.

## User Story

Como usuário de NixOS que migrou do Kore Windows, quero que **tudo** o que funciona no Windows — em especial temas, paletas, personalização, wallpaper, cenas ASCII e mascotes do menu Kore — funcione identicamente no Linux, para que eu não precise abandonar meu fluxo de trabalho ao trocar de sistema.

## Problem → Solution

**Estado atual (evidenciado ao vivo em 2026-12-09):**
```
$ for p in /health /appearance /themes/state /themes/ascii_scenes.js /themes/wallpaper /api/themes; \
    do curl -s -o /dev/null -w "$p %{http_code}\n" "http://127.0.0.1:41990$p"; done
/health                      403   (esperado: exige token)
/appearance                  200   (ok)
/themes/state                404   <-- THEME_JS:995
/themes/ascii_scenes.js      404   <-- THEME_JS:894
/themes/wallpaper            404   <-- THEME_JS:881
/api/themes                  200   (ok)
```
```
$ python3 -c "... kore_asar.integration_mode(), catalog_state()['ready'] ..."
integration_mode: patch      <-- deveria ser 'shim' no flake
ready: False                 <-- UI diz "Integre o Kore ao OpenCode..."
selected: ascii:aurora       <-- estado salvo corretamente (coincide com a imagem)
```

**Estado desejado:** `THEME_JS` consulta apenas rotas reais (`/appearance`, `/wallpaper/image`), o engine ASCII já embutido em `kore.js` é usado sem fetch, todos os POSTs de tema chamam funções existentes, `ready` é verdadeiro no modo shim, e a UI reflete a paleta em até 2 s como no Windows.

## Metadata

- **Complexity**: Large (cross-cutting: daemon HTTP + renderer JS em strings Python + detecção de integração + testes; ~8 arquivos de código, ~8 tarefas)
- **Source PRD**: N/A (input livre + imagem anexa)
- **PRD Phase**: N/A (standalone)
- **Estimated Files**: 10 (8 código/tests, 2 docs)

---

## UX Design

### Before
```
┌──────────────────────────────────────────────────────────────┐
│ Ctrl+Shift+K → Aparência & Temas → Cenas ASCII [Aurora]      │
│   [clique]  →  toast "Tema aplicado!"                        │
│   desktop_theme.json  →  id: "ascii:aurora"   (salvo)        │
│   CSS gerado           →  html[data-tc-theme="ascii:aurora"] │
│   data-tc-theme        →  NUNCA setado (fetch 404)           │
│   #nx-ascii-bg         →  display:none (loop nunca inicia)   │
│   RESULTADO: janela preta, sem cor, sem cena ASCII           │
└──────────────────────────────────────────────────────────────┘
```

### After
```
┌──────────────────────────────────────────────────────────────┐
│ Ctrl+Shift+K → Aparência & Temas → Cenas ASCII [Aurora]      │
│   [clique]  →  POST /api/themes/select → 200                 │
│   poll (≤2 s) → GET /appearance?rev=... → payload completo   │
│   paint()   →  <style> + data-tc-theme + data-color-scheme   │
│   startLoop()→  #nx-ascii-bg display:block, cena animada     │
│   RESULTADO: fundo/painéis/texto/accent da Aurora, igual     │
│              ao app nativo Windows                           │
└──────────────────────────────────────────────────────────────┘
```

### Interaction Changes

| Touchpoint | Before | After | Notes |
|---|---|---|---|
| Card de cena ASCII (53) | Toast aparece, nada muda | Paleta + canvas aplicados em ≤2 s | `data-tc-theme` setado por `paint()` |
| Aba “Paletas” | Seleção grava estado, sem cor visual | Mesmas variáveis do app nativo | `stylesheet()` já gera o CSS |
| Aba “Personalizar” | `set_custom` inexistente → erro silencioso | `POST /api/themes/custom` → 200, toast de sucesso | Usar `dispatch('custom')` |
| Aba “Wallpaper / GIF” | `save_wallpaper_data_url` inexistente → upload falha | Data URL decodificado, imagem servida em `/wallpaper/image` | Validar MIME/25 MB |
| Controles ASCII (glifo/escala/intensidade/pausa) | `set_ascii_opts` inexistente | `dispatch('ascii')` → estado + repaint | Engine já embutido |
| Mascotes & HUD | `set_prism` ok, mas `ready` falso | `ready` verdadeiro no modo shim | Ver `integration_mode()` |
| Aviso no modal | “Integre o Kore ao OpenCode para aplicar os temas.” | “As trocas aplicam ao vivo no OpenCode em até 2 segundos.” | Mesmo texto do Windows |
| Erros de API | Silent (`catch(e){}`) | Toast visível “Erro ao aplicar tema: …” | Só na aba de temas |

---

## Mandatory Reading

| Priority | File | Lines | Why |
|---|---|---|---|
| P0 (critical) | `src/opennexus_themes.py` | 820–1018 | `THEME_JS`: URLs quebradas, `paint()`, `poll()`, `ensureEngine()` — causa raiz |
| P0 (critical) | `src/kore_daemon.py` | 122–183, 185–263 | Tabela de rotas GET/POST; onde os aliases e dispatches entram |
| P0 (critical) | `src/opennexus_themes.py` | 679–817 | Estado atômico, mutadores reais e `dispatch()` — fonte da verdade dos nomes |
| P0 (critical) | `src/kore_ui_js.py` | 10–36, 523–687, 789 | Montagem do bundle e handlers da aba “Aparência & Temas” |
| P1 (important) | `src/opennexus_themes.py` | 126–141, 441–655 | `wallpaper_bytes()`, `stylesheet()`, `_appearance_current()` — payload esperado por `paint()` |
| P1 (important) | `src/opennexus_ascii_engine.py` | 1–2 | `ASCII_SCENES_JS` define `window.drawAsciiScene` (char ~123.663); já é inlined no bundle |
| P1 (important) | `src/kore_loader.js` | 1–37 | Wrapper de `fetch` que adiciona `X-Kore-Token` a URLs com prefixo `BASE` |
| P1 (important) | `kore_shim/main.js` | 21–61, 74–105, 195–199 | Leitura do token em disco e injeção via `executeJavaScript` |
| P1 (important) | `src/kore_asar.py` | 117–150, 397–409 | `integration_mode()`, `_shim_launcher()`, `status()` — `ready` depende disso |
| P2 (reference) | `src/opennexus_ascii_themes.py` | 1–908 | 53 cenas; `ASCII_BY_ID` usado na validação |
| P2 (reference) | `src/opennexus_prism_js.py` | 525–547 | `/usage/stats` e `window.__opennexusPrismApply` (já corretos) |
| P2 (reference) | `tests/test_kore.py` | 60–130, 133–186 | Padrão de teste HTTP com `ThreadingHTTPServer` porta 0 + `monkeypatch` |
| P2 (reference) | `tests/test_linux_rootless.py` | 190–217, 308–327 | Testes do loader e do modo shim |
| P2 (reference) | `flake.nix` | 92–149, 151–222, 269–299 | Como o shim é montado; onde ficam as env `KORE_*` e os checks |
| P2 (reference) | `docs/linux-nixos.md` | all | Arquitetura, variáveis e troubleshooting existentes |
| P3 (parity only) | `Opencode/opencode-dev/packages/app/src/kore/ascii-palette.ts` | 1–87 | Referência nativa Windows: tokens + `data-color-scheme` |
| P3 (parity only) | `Opencode/opencode-dev/packages/app/src/kore/background.tsx` | 42–77 | Referência nativa: `data-kore-*`, loop ASCII, registro de tema custom |

> **Aviso**: `Opencode/opencode-dev/` é código vendored de referência; o flake **não** o compila. Não editar nada dentro dele.

## External Documentation

Nenhuma pesquisa externa necessária — o recurso usa padrões internos já estabelecidos (HTTP local em Python, injeção de JS via loader, CSS variables). Referências apenas para consulta pontual durante validação:

| Topic | Source | Key Takeaway |
|---|---|---|
| Electron ASAR como diretório virtual | https://www.electronjs.org/docs/latest/tutorial/asar-archives | `require()` de `app.asar` funciona; já usado em `kore_shim/main.js:3-7` |
| Chromium canvas 2D / GPU fallback | Electron/Chromium docs (runtime flags) | `--disable-gpu` / `--use-gl=angle --use-angle=swiftshader` só se os erros `libEGL.so.1` impedirem o canvas; ver Tarefa 6 |

---

## Patterns to Mirror

Cole os trechos abaixo exatamente como estão no codebase.

### NAMING_CONVENTION
```python
# SOURCE: src/opennexus_themes.py:19-29, 711-734
STATE_FILE = DEST_DIR / 'desktop_theme.json'
WALLPAPER_DIR = DEST_DIR / 'wallpaper'

def select(key: str) -> dict:
    if not _is_valid_key(key):
        return {'ok': False, 'error': 'Tema desconhecido.'}
    cur = _read_state()
    return _write_state(key, cur['custom'], cur['ascii_opts'], cur['wallpaper'])
```
Funções Python `snake_case`, constantes `UPPER_CASE`, helpers privados com `_`; retornos sempre `dict` com `ok`. JS: IIFE com `'use strict'`, nomes `camelCase`, funções globais em `window.__*`.

### ERROR_HANDLING
```python
# SOURCE: src/opennexus_themes.py:704-708
    except (OSError, ValueError) as exc:
        return {'ok': False, 'error': str(exc)}
    finally:
        if tmp is not None:
            tmp.unlink(missing_ok=True)
```
```python
# SOURCE: src/kore_daemon.py:231-233
        if path == "/api/themes/select":
            res = opennexus_themes.select(str(body.get("id") or "ascii:galaxy"))
            return self._send_json(200 if res.get("ok") else 400, res)
```
```javascript
// SOURCE: src/kore_ui_js.py:186-195
  async function api(path, opts = {}) {
    const res = await fetch(BASE + path, { ... });
    const data = await res.json();
    if (!res.ok || data.ok === false) throw new Error(data.error || data.message || 'Erro no Kore.');
    return data;
  }
```
Ação falha → `{'ok': False, 'error': '...'}`, daemon responde 400; renderer converte em exceção.

### LOGGING_PATTERN
```python
# SOURCE: src/kore_common.py (append_log) / src/kore_daemon.py:58-59
    def log_message(self, fmt: str, *args: object) -> None:
        return
```
```javascript
// SOURCE: kore_shim/main.js:31-38
function log(msg) {
  try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${msg}\n`);
  } catch (_) {
    /* log é best-effort */
  }
}
```
Log best-effort; daemon silencia `BaseHTTPRequestHandler.log_message`; shim escreve em `KORE_SHIM_LOG`.

### DAEMON_ROUTE_PATTERN
```python
# SOURCE: src/kore_daemon.py:138-145, 191-196
        if path == "/appearance":
            rev = (qs.get("rev") or [""])[0]
            return self._send_json(200, opennexus_themes.appearance(rev))
        if path == "/wallpaper/image":
            raw, mime = opennexus_themes.wallpaper_bytes()
            if not raw:
                return self._send_json(404, {"ok": False})
            return self._send_bytes(200, mime or "application/octet-stream", raw)
...
        if not self._authorized(qs):
            return self._send_json(403, {"ok": False, "error": "Token ausente ou inválido."})
        try:
            body = self._read_json()
        except Exception:
            return self._send_json(400, {"ok": False, "error": "JSON inválido."})
```
GETs públicos de leitura (`_origin_ok()` + host) — POSTs exigem `X-Kore-Token`.

### STATE_PATTERN
```python
# SOURCE: src/opennexus_themes.py:687-703
        with LOCK:
            STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(dir=STATE_FILE.parent, prefix='.theme-', delete=False) as out:
                tmp = Path(out.name)
                payload = { 'id': key, 'custom': _clean_custom(custom_cfg), 'ascii_opts': opts,
                            'wallpaper': wp, 'prism': pr }
                out.write(json.dumps(payload).encode('utf-8'))
                out.flush()
                os.fsync(out.fileno())
            os.replace(tmp, STATE_FILE)
```

### DISPATCH_PATTERN
```python
# SOURCE: src/opennexus_themes.py:796-813
def dispatch(action='state', payload=None) -> dict:
    if action == 'state':
        return catalog_state()
    if action == 'select':
        return select((payload or {}).get('id'))
    if action == 'custom':
        return save_custom((payload or {}).get('custom') or payload or {})
    if action == 'ascii':
        p = payload or {}
        return save_ascii(p.get('id'), p.get('opts'))
    ...
```

### INJECTION_PATTERN
```javascript
// SOURCE: src/kore_loader.js:10-25, 26-36
var wf=function(input,init){
 try{
 var reqUrl=typeof input==='string'?input:(input&&typeof input.url==='string'?input.url:String(input||''));
 if(reqUrl.indexOf(base)===0){
 var nextInit=Object.assign({},init||{});
 var hdrs=new Headers(nextInit.headers||(input&&input.headers)||undefined);
 hdrs.set('X-Kore-Token',tok);
 ...
 s.src=base+'/kore.js?t='+encodeURIComponent(tok)+'&v='+Date.now();
```
Qualquer `fetch` para `http://127.0.0.1:41990...` recebe o token automaticamente — **não** adicionar header manual em `THEME_JS`.

### TEST_STRUCTURE
```python
# SOURCE: tests/test_kore.py:60-73
def test_daemon_auth_cors_host_and_audit(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    tok_file = tmp_path / "daemon.token"
    monkeypatch.setattr(kore_common, "DAEMON_TOKEN_FILE", tok_file)
    monkeypatch.setattr(kore_daemon._KoreHandler, "_cached_token", None)
    srv = ThreadingHTTPServer(("127.0.0.1", 0), kore_daemon._KoreHandler)
    port = srv.server_port
```

---

## Files to Change

| File | Action | Justification |
|---|---|---|
| `src/opennexus_themes.py` | UPDATE | Aliases/`save_wallpaper_data_url`, payload com `scheme`, URLs do `THEME_JS`, `ready` no `catalog_state()` |
| `src/kore_daemon.py` | UPDATE | Rotas GET ausentes + POSTs que chamam funções inexistentes |
| `src/kore_asar.py` | UPDATE | `_shim_launcher()`/`integration_mode()` reconhecer o runtime composto do flake |
| `src/kore_ui_js.py` | UPDATE | `data-color-scheme` no `paint()` (via `THEME_JS` em themes.py) e toast de erro na aba de temas |
| `kore_shim/opencode-desktop-kore.sh` | UPDATE (condicional) | Flags Electron somente se a validação GPU (Tarefa 6) falhar |
| `flake.nix` | UPDATE (condicional) | Repassar flags ao wrapper se a Tarefa 6 exigir; nada muda otherwise |
| `tests/test_kore.py` | UPDATE | Regressões do contrato HTTP, upload e payload |
| `tests/test_linux_rootless.py` | UPDATE | Regressão da detecção de modo shim |
| `docs/linux-nixos.md` | UPDATE | Documentar pipeline de temas e troubleshooting |
| `CHANGELOG.md` | UPDATE | Entrada 1.1.1 (paridade visual Linux) |

## NOT Building

- Nenhuma alteração em `Opencode/opencode-dev/**` (código vendored Windows; referência apenas).
- Nenhuma reescrita do catálogo de 53 cenas ou do engine ASCII — os dados já estão corretos e são idênticos aos do Windows.
- Nenhuma nova dependência npm/pip; nenhum patch de `app.asar` no Linux (o shim permanece sem tocar no store).
- Nenhuma funcionalidade nova além da paridade Windows (não adicionar temas, glifos ou abas).
- Nenhuma mudança de comportamento no Windows (`os.name == 'nt'` permanece intocado).
- Não alterar `kore_loader.js` nem a lógica de token — o wrapper já cobre os fetches do `THEME_JS`.

---

## Step-by-Step Tasks

### Task 1: Reparar contrato do módulo de temas (`src/opennexus_themes.py`)
- **ACTION**: Fazer o `THEME_JS` usar somente rotas existentes, criar as funções que o daemon chama e enriquecer o payload com `scheme`.
- **IMPLEMENT**:
  1. Em `THEME_JS`: `http://127.0.0.1:__PORT__/themes/state?revision=` → `http://127.0.0.1:__PORT__/appearance?rev=`; `http://127.0.0.1:__PORT__/themes/wallpaper?v=` → `http://127.0.0.1:__PORT__/wallpaper/image?v=`; remover o fetch em `ensureEngine()` (linhas ~894–907) e chamar `startLoop()` diretamente, pois `window.drawAsciiScene` já vem do bundle (`kore_ui_js.py:31`).
  2. Adicionar `def save_wallpaper_data_url(data_url: str, name: str = 'wallpaper.png') -> dict`: validar `^data:([^;,]+);base64,(.*)$` com `re`, mapear MIME→ext via `WALLPAPER_EXTS`, rejeitar MIME desconhecido e > `MAX_WALLPAPER_BYTES`, decodificar com `base64.b64decode(..., validate=True)`, escrever em temp em `WALLPAPER_DIR` e delegar a `set_wallpaper_file()`.
  3. Adicionar aliases compatíveis com o daemon: `set_custom(cfg) -> save_custom(cfg)`, `set_ascii_opts(opts) -> save_ascii(None, opts)`, `set_wallpaper(opts) -> save_wallpaper_opts(opts)`.
  4. Em `_appearance_current()`, incluir `'scheme': t['scheme']` (quando `key == 'default'`, `'dark'`) no dict retornado e no `rev_src`.
  5. Em `catalog_state()`, trocar `ready = bool(info.get('patched'))` por `ready = kore_asar.integration_mode() != 'patch' or bool(info.get('patched'))`; ajustar `note` para a mensagem de 2 s quando `ready`.
- **MIRROR**: `ERROR_HANDLING`, `STATE_PATTERN`, `DISPATCH_PATTERN` (acima).
- **IMPORTS**: `base64`, `io`, `re`, `Path`, `hashlib` — **já presentes** em `opennexus_themes.py:4-13`; basta usar `import kore_asar` dentro de `catalog_state()` (já existe na linha 666).
- **GOTCHA**: `THEME_JS.replace("__PORT__", port_str)` em `kore_ui_js.py:32` substitui **todas** as ocorrências — não renomear o placeholder sem atualizar o `build_kore_bundle_js()`. Não adicionar header `X-Kore-Token` manual: o wrapper do loader já o faz. `paint()` ignora payloads sem `data.id` string, então `{unchanged: True}` de `/appearance?rev=` é inofensivo.
- **VALIDATE**: `python3 -c "import sys;sys.path.insert(0,'src');from kore_ui_js import build_kore_bundle_js as b;js=b();assert '/themes/state' not in js and '/appearance?rev=' in js and '/wallpaper/image?v=' in js"`.

### Task 2: Corrigir rotas do daemon (`src/kore_daemon.py`)
- **ACTION**: Expor os aliases GET que o renderer espera e redirecionar os POSTs para funções existentes.
- **IMPLEMENT**:
  - GET (ao lado de `/appearance`, linha 138): `/themes/state` → `opennexus_themes.appearance((qs.get('revision') or qs.get('rev') or [''])[0])`; `/themes/wallpaper` → mesma lógica de `/wallpaper/image`; `/themes/ascii_scenes.js` → `self._send_bytes(200, 'application/javascript; charset=utf-8', opennexus_themes.ascii_scenes_bytes())` (compatibilidade com bundles antigos em cache).
  - POST (linhas 234–251): `/api/themes/custom` → `dispatch('custom', body)`; `/api/themes/ascii` → `dispatch('ascii', body)`; `/api/themes/wallpaper` → se `data_url`: `save_wallpaper_data_url(...)`, senão `dispatch('wallpaper_opts', body)`; `/api/themes/wallpaper-clear` → `dispatch('wallpaper_clear', {})`.
- **MIRROR**: `DAEMON_ROUTE_PATTERN` e `ERROR_HANDLING`; mantenha `200 if res.get('ok') else 400`.
- **IMPORTS**: nenhum novo (módulo `opennexus_themes` já importado em `kore_daemon.py:36`).
- **GOTCHA**: **não** exigir `_authorized()` nos GETs de tema/wallpaper — o renderer usa blob fetch e `X-OpenNexus`, e hoje `/appearance` já é público; exigir token quebraria o carregamento do wallpaper. Respeitar `_origin_ok()` (host `127.0.0.1`).
- **VALIDATE**: `pytest -q tests` + `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:41990/themes/state` → `200` (após reiniciar o daemon de teste).

### Task 3: Detectar o modo shim do flake (`src/kore_asar.py`)
- **ACTION**: Fazer `integration_mode()` retornar `"shim"` quando o desktop composto do Nix estiver ativo, mesmo sem `KORE_DESKTOP_SHIM` no ambiente.
- **IMPLEMENT**: Em `_shim_launcher()` (linhas 117–141), antes do `shutil.which`, verificar `KORE_DESKTOP_ENTRY`, `KORE_DESKTOP_RUNTIME` e `KORE_REAL_APP` (envs exportadas pelos wrappers do flake em `flake.nix:78-86,129-136`); se alguma apontar para arquivo executável existente, retornar esse caminho. Manter a exclusão de `SHADOW_DESKTOP_LAUNCHER` (linhas 135–140). Em seguida, tentar `Path.home()/'.nix-profile/bin/opencode-desktop-kore'` e `/run/current-system/sw/bin/opencode-desktop-kore` antes do `which`.
- **MIRROR**: padrão de descoberta preferindo wrapper estável em `kore_common.daemon_launch_argv()` e `tests/test_linux_rootless.py:179-187`.
- **IMPORTS**: `os`, `Path`, `shutil` já presentes.
- **GOTCHA**: Não classificar uma instalação Windows como shim — manter o `if os.name == 'nt': return 'patch'` em `integration_mode()`. Não confundir o shadow launcher (cópia patcheada) com o shim.
- **VALIDATE**: `KORE_REAL_APP=/nix/store/.../app.asar python3 -c "..."` → `integration_mode() == 'shim'` e `catalog_state()['ready'] is True`.

### Task 4: Paridade visual com o app nativo Windows (`src/opennexus_themes.py` + `src/kore_ui_js.py`)
- **ACTION**: Aplicar `data-color-scheme` como no Windows e deixar erros de tema visíveis na UI.
- **IMPLEMENT**:
  1. Em `THEME_JS.paint()` (linha ~973), após setar `data-tc-theme`: `if (data.scheme === 'light' || data.scheme === 'dark') document.documentElement.setAttribute('data-color-scheme', data.scheme); else document.documentElement.removeAttribute('data-color-scheme');`. Em `dispose()`, remover também `data-color-scheme`. O valor vem do novo campo `scheme` da Tarefa 1.
  2. Em `kore_ui_js.py:630-685`, envolver cada `onclick`/`onchange` de tema em `try { ... } catch(e) { toast('Erro ao aplicar tema: ' + (e.message||e)); }`, preservando o toast de sucesso existente.
- **MIRROR**: `applyAsciiPaletteVars()` em `Opencode/opencode-dev/packages/app/src/kore/ascii-palette.ts:72-78` (`root.dataset.colorScheme = light ? 'light' : 'dark'`) e `toast()` em `kore_ui_js.py:179-184`.
- **IMPORTS**: nenhum.
- **GOTCHA**: Só setar o atributo quando `data-tc-theme` estiver ativo, para não conflitar com o gerenciador de tema nativo do OpenCode; sempre remover no `dispose()`. Não alterar as classes `.kr-*` — o modal já funciona.
- **VALIDATE**: No DevTools, `document.documentElement.dataset.colorScheme` muda ao trocar para um tema claro (ex.: `opennexus-light`) e é limpo ao fechar/dispose.

### Task 5: Regressões automatizadas (`tests/test_kore.py`, `tests/test_linux_rootless.py`)
- **ACTION**: Escrever testes que falham **antes** do fix e passam depois.
- **IMPLEMENT**: Ver tabela “Unit Tests” abaixo. Usar `ThreadingHTTPServer(('127.0.0.1', 0), ...)` e `monkeypatch` em `kore_common.KORE_DIR`/`opennexus_themes.STATE_FILE`/`WALLPAPER_DIR` para isolar `tmp_path`. Para o teste de `THEME_JS`, chamar `build_kore_bundle_js()` e inspecionar a string (aqui o texto é o contrato: URLs vivas). Para `save_wallpaper_data_url`, gerar 1×1 PNG em base64.
- **MIRROR**: `TEST_STRUCTURE` e os testes de loader/autostart em `tests/test_linux_rootless.py:190-217`.
- **IMPORTS**: `base64`, `json`, `urllib.request`, `pytest`, módulos já importados nos arquivos de teste.
- **GOTCHA**: `kore_daemon._KoreHandler._cached_token` é cache de classe — sempre resetar com `monkeypatch.setattr(..., None)`. `appearance()` usa revision; testar também o caminho `unchanged`. Não escrever em `~/.local/share/Kore` real.
- **VALIDATE**: `pytest -q tests` → todos verdes; revertendo o fix, os novos testes devem falhar.

### Task 6: Validar inicialização Electron/EGL (condicional)
- **ACTION**: Confirmar que os erros `libEGL.so.1` / `SDL` da imagem não impedem o canvas 2D e a UI; aplicar flags apenas se houver falha real.
- **IMPLEMENT**: Abrir o desktop pelo `nix run .#opencode-desktop-kore --`, checar `~/.local/share/Kore/logs/shim.log` (“loader injetado em oc://renderer/index.html”) e, no DevTools, `!!document.getElementById('nx-ascii-bg')` + `getContext('2d')`. Se o canvas estiver em branco **porfalta de GL**, adicionar ao `exec` em `kore_shim/opencode-desktop-kore.sh:164-171` as flags `--use-gl=angle --use-angle=swiftshader` (ou `--disable-gpu` como último recurso) e refletir no wrapper do `flake.nix:129-136`.
- **MIRROR**: padrão de `makeWrapper`/`--add-flags` já usado em `flake.nix:188-208`.
- **IMPORTS**: N/A (shell/Nix).
- **GOTCHA**: Não desligar a GPU por padrão — os erros EGL do Chromium normalmente caem em swiftshader e o app inicia (“INITIALIZED, trying next display type” na imagem). Canvas 2D funciona em software; desligar GPU pode piorar a animação das 53 cenas.
- **VALIDATE**: Cena ASCII visível e animada em ≤2 s após selecionar “Spiral Galaxy”; nenhum `Uncaught` no console relacionado a WebGL/canvas.

### Task 7: Documentação e changelog
- **ACTION**: Registrar o pipeline corrigido e o troubleshooting.
- **IMPLEMENT**: Em `docs/linux-nixos.md`, nova seção “Temas e cores (paridade Windows)” com: fluxo `UI → /api/themes/* → desktop_theme.json → /appearance → THEME_JS.paint()`, o fato de o Windows usar implementação nativa em `packages/app/src/kore/`, e comandos de diagnóstico (`curl :41990/appearance`, `kore-doctor`, `shim.log`). Em `CHANGELOG.md`, entrada `1.1.1 — paridade visual Linux/NixOS`.
- **MIRROR**: Estilo de bullet points de `CHANGELOG.md:3-36` e `README.md:80-108`.
- **IMPORTS**: N/A.
- **GOTCHA**: Não prometer suporte a temas nativos do OpenCode fora do escopo; documentar que o Kore usa variáveis próprias (`--*`, `--color-*`, `data-tc-*`).
- **VALIDATE**: `git diff --check` e leitura final do trecho.

### Task 8: Validação completa
- **ACTION**: Rodar estático, testes, build Nix e validação manual na UI.
- **IMPLEMENT**: Ver “Validation Commands” abaixo, na ordem.
- **MIRROR**: Checks do flake em `flake.nix:269-299`.
- **IMPORTS**: N/A.
- **GOTCHA**: `nix flake check` pode exigir substituters configurados (`nixConfig.extra-substituters` em `flake.nix:17-22`); se falhar por rede, usar `pytest` direto no `nix develop`.
- **VALIDATE**: Todos os comandos com EXPECT atendidos + checklist manual.

---

## Testing Strategy

### Unit Tests

| Test | Input | Expected Output | Edge Case? |
|---|---|---|---|
| `test_theme_state_route_returns_payload` | GET `/themes/state` com `rev=''` | 200, `ok/id/css/ascii/revision` presentes | Sim: `rev` igual ao atual → `unchanged: True` |
| `test_theme_wallpaper_routes` | GET `/themes/wallpaper` e `/wallpaper/image` sem arquivo | Ambos 404 `{'ok': False}` | Sim: sem wallpaper configurado |
| `test_theme_bundle_uses_live_routes` | `build_kore_bundle_js()` | Sem `/themes/state`, `/themes/wallpaper?v`, `/themes/ascii_scenes.js`; com `/appearance?rev=` e `/wallpaper/image?v=` | Sim: placeholder `__PORT__` substituído |
| `test_theme_post_actions_call_existing_functions` | POST `/api/themes/custom`, `/api/themes/ascii`, `/api/themes/wallpaper-clear` | 200 `ok: True`; `desktop_theme.json` atualizado | Sim: payload vazio |
| `test_save_wallpaper_data_url` | PNG 1×1 em `data:image/png;base64,...` | `ok: True`, arquivo em `wallpaper/custom.png`, `wallpaper_bytes()` não vazio | Sim: MIME inválido, >25 MB, base64 inválido |
| `test_catalog_ready_in_shim_mode` | `monkeypatch` `KORE_REAL_APP` para arquivo existente | `catalog_state()['ready'] is True` e `message` contém “até 2 segundos” | Sim: sem env, modo patch → `ready False` |
| `test_integration_mode_detects_flake_shim` | env `KORE_DESKTOP_ENTRY`/`KORE_REAL_APP` apontando para executable temporário | `integration_mode() == 'shim'` | Sim: Windows força `patch` |
| `test_appearance_has_scheme_and_canvas_hooks` | `appearance()` com tema `ascii:aurora` | `scheme` em `('dark','light')`, `css` contém `html[data-tc-theme="ascii:aurora"]` e `#nx-ascii-bg` | Sim: tema `default` |

### Edge Cases Checklist
- [ ] Revisão igual à anterior (`/appearance?rev=` → `unchanged`, sem repaint)
- [ ] `localStorage` com tema antigo em cache e daemon offline (paint inicial ainda funciona)
- [ ] Wallpaper desabilitado / arquivo removido (`wallpaper_bytes()` → `None`, 404)
- [ ] Data URL com MIME fora de `WALLPAPER_EXTS`, base64 corrompido, > 25 MB
- [ ] Tema inválido em `/api/themes/select` → 400 `Tema desconhecido.`
- [ ] POST sem token → 403; Origin externo → 403
- [ ] `data-color-scheme` limpo no `dispose()` e em tema `default`
- [ ] `window.blur` / `document.hidden` pausam o loop ASCII (já implementado, não regredir)
- [ ] `prefers-reduced-motion` continua respeitado (CSS em `opennexus_themes.py:578`)
- [ ] EGL indisponível → fallback swiftshader sem travar o canvas
- [ ] Nenhuma escrita real em `~/.local/share/Kore` durante testes

---

## Validation Commands

### Static Analysis
```bash
cd /home/mingas/projetos/Kore
python3 -m compileall -q src
git diff --check
```
EXPECT: zero erros de sintaxe; nenhum whitespace/error de diff.

### Unit Tests
```bash
nix develop -c pytest -q tests
# alternativa: PYTHONPATH=src python3 -m pytest -q tests
```
EXPECT: `29 passed, 1 skipped` (21 atuais + 8 novos; 1 skip de bwrap/userns conforme o ambiente).

### Full Test Suite (Nix checks)
```bash
nix build .#checks.x86_64-linux.tests --no-link
```
EXPECT: build do check `kore-tests` conclui (roda `pytest -q tests` dentro do derivado com `HOME=$TMPDIR`).

### Build
```bash
nix build .#kore .#kore-desktop --no-link
```
EXPECT: derivações constroem sem mudança de versão; shim continua com `KORE_REAL_APP` correto.

### Database Validation
N/A — o estado de tema é JSON em `~/.local/share/Kore/desktop_theme.json` (sem migração de schema).

### Browser Validation
```bash
nix run .#opencode-desktop-kore --
# Em outra aba/terminal:
for p in /appearance /themes/state /themes/wallpaper /api/themes; do
  curl -s -o /dev/null -w "$p %{http_code}\n" "http://127.0.0.1:41990$p"
done
```
EXPECT: `200` para `/appearance`, `/themes/state`, `/api/themes`; `/themes/wallpaper` → `200` se houver imagem, `404` caso contrário. No DevTools: `document.documentElement.dataset.tcTheme === 'ascii:aurora'`, `#nx-ascii-bg` com `display: block` e `width > 0`, `getComputedStyle(document.body).backgroundColor` mudando ao trocar de tema.

### Manual Validation
- [ ] Abrir o Kore (Ctrl+Shift+K) → “Aparência & Temas” → “Cenas ASCII (53)”
- [ ] Clicar em **Aurora**, **Sakura**, **Spiral Galaxy**: fundo, painel e texto mudam em ≤2 s (antes: nada mudava)
- [ ] Botão “Pausar” congela a cena; glifo `braille`, escala `chunky`, intensidade 20% repintam sem erro
- [ ] Aba “Paletas”: selecionar `opennexus-light` → UI clara e `data-color-scheme="light"`
- [ ] Aba “Personalizar”: alterar bg/accent → “Tema personalizado aplicado!” e cores mudam
- [ ] Aba “Wallpaper / GIF”: upload de PNG pequeno → imagem aparece e a cena ASCII some
- [ ] Aba “Mascotes & HUD”: toggles respondem; sem erro no console
- [ ] Aviso no modal diz “As trocas aplicam ao vivo… em até 2 segundos”
- [ ] `~/.local/share/Kore/logs/shim.log` mostra “loader injetado em oc://renderer/index.html”
- [ ] Reiniciar o desktop: tema escolhido persiste (estado no disco + cache localStorage)

## Acceptance Criteria
- [ ] Todas as 8 tarefas concluídas
- [ ] Todos os comandos de validação passam
- [ ] Testes novos escritos e passando (e falham se o fix for revertido)
- [ ] Zero erros de sintaxe/compile
- [ ] Zero diffs com whitespace inválido
- [ ] UI antes/depois confere com a seção UX Design
- [ ] Nenhuma alteração em `Opencode/opencode-dev/**`

## Completion Checklist
- [ ] Código segue os padrões (`dispatch`, retorno `{'ok': ...}`, chamadas `_send_json`)
- [ ] Tratamento de erro mirror: `{'ok': False, 'error': ...}` + 400 no daemon + toast na UI
- [ ] Logging best-effort preservado; nenhum log de token em disco
- [ ] Testes usam `tmp_path`/`monkeypatch` e nunca tocam em `~/.local/share/Kore` real
- [ ] Nenhum valor hardcoded novo (porta via `DAEMON_PORT`, paths via `DEST_DIR`)
- [ ] Documentação e CHANGELOG atualizados
- [ ] Nenhum escopo extra (sem novos temas, sem patch de asar, sem deps)
- [ ] Self-contained — implementável sem buscar mais nada no codebase

## Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Stock OpenCode Desktop 2.5.0 usa nomes de variáveis diferentes do app Kore-patched | Média | Cores parciais | `stylesheet()` já emite `--*` e `--color-*`; validar no DevTools e estender aliases se necessário |
| `data-color-scheme` conflita com o theme manager nativo | Baixa | Light/dark trocado fora do Kore | Setar somente com `data-tc-theme` ativo; remover no `dispose()` |
| Cache de `kore.js` no renderer com URLs antigas | Baixa | Tema não atualiza até reload | Loader usa `?v=Date.now()`; `cache: 'no-store'` nos fetches; reiniciar desktop na validação |
| Erros EGL/SDL impedem canvas 2D | Baixa | Cena ASCII ausente | Tarefa 6: validar `getContext('2d')`; só então aplicar flags swiftshader no launcher/wrapper |
| Testes existentes assumem `integration_mode() == 'patch'` | Baixa | Falha de teste | Rodar suíte completa; ajustar apenas expectativas que representem o bug antigo |
| Upload de wallpaper com GIF animado perde animação | Baixa | Wallpaper estático | Comportamento já idêntico ao Windows (`wallpaper_bytes()` serve o arquivo cru) |
| Daemon roda sem env do flake (autostart direto) | Média | `ready` volta a `False` | Tarefa 3 cobre `~/.nix-profile/bin` e `/run/current-system/sw/bin` como fallback |

## Notes

- **Causa raiz em uma frase**: no Windows o tema é aplicado nativamente por `packages/app/src/kore/`; no Linux o shim depende de `THEME_JS`, que ficou com URLs de uma API antiga que o daemon `kore_daemon.py` nunca implementou — por isso o estado é salvo e o toast aparece, mas nada muda na tela.
- Evidência adicional: `selected: ascii:aurora` no `desktop_theme.json` bate exatamente com o card “Aurora” destacado na imagem, provando que **escrita** funciona e apenas a **aplicação** falha.
- `window.drawAsciiScene` é definido no fim de `ASCII_SCENES_JS` (`window.drawAsciiScene = drawAsciiScene`), que já é concatenado em `kore_ui_js.py:31`; o fetch de `/themes/ascii_scenes.js` é redundante e pode ser removido sem perda.
- O wrapper de `fetch` em `kore_loader.js` cobre qualquer URL que comece com `http://127.0.0.1:41990`, incluindo as novas URLs de `/appearance` e `/wallpaper/image`; não mexer no loader.
-Este plano intencionalmente **não** propõe migrar o Linux para o app Kore nativo (compilar `Opencode/opencode-dev`): isso exigiria substituir o `opencode2-desktop` do flake e sairia do escopo de “fazer funcionar o que já funciona”.
- Não reiniciar serviços do OpenCode fora das janelas de validação explícitas; uso normal do dia a dia permanece intacto.
