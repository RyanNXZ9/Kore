# Relatório Técnico — Kore v1.0.1 (Paridade R1–R12 + Correções C1–C8)

- **Artefato**: `dist\KoreSetup.exe`
- **Versão**: `1.0.1` (`FileVersion` / `ProductVersion`: `1.0.1.0`)
- **Tamanho**: `14.397.766` bytes (~13,73 MB, PyInstaller `onefile`, sem janela externa)
- **SHA-256**: `d8a321f51169ef9ca430049c5e3c2965879907f2f000980a880b1cedd7e1e1bf`
- **Build**: 08/12/2026 16:58:58 (`F:\Work\Requeriments\venv\Scripts\python.exe`, Python `3.12.16`, PyInstaller `6.22.3`, `curl_cffi 0.17.0`, `Pillow 13.0.0`, `psutil 7.2.2`)
- **OpenCode Desktop no host**: `C:\Users\Ryan\AppData\Local\Programs\ai.opencode.desktop\OpenCode.exe` (`2.4.4.0`, `integrity_locked: false`)

---

## 1. Resumo das Correções (C1–C8)

| Item | Descrição | Status | Arquivos alterados |
|---|---|---|---|
| **C1** | Remoção completa/idempotente de `opennexus-extras` (com atributos como `data-v="..."`) e `opennexus-wordmark`; separação `patched` vs `legacy_patch`; `apply_patch()` retorna `(ok, msg, wrote)` e `auto_repatch_on_boot()` só seta/loga quando há escrita real | **Concluído** | `src/kore_asar.py`, `src/kore_setup.py`, `src/warp_keeper.py`, `src/kore_ui_js.py` |
| **C2** | `/api/plugins/audit` aceita `plugin_id` ou `id`; bundle JS envia `permission` (`ui.network` / `storage.read`) | **Concluído** | `src/kore_daemon.py`, `src/kore_ui_js.py` |
| **C3** | `CreateJobObjectW` e todas as APIs de Job com `argtypes`/`restype` explícitos em x64 (`wt.HANDLE`), asserts de `sizeof` (64/48/144) e helper `is_in_job()` | **Concluído** | `src/win_job.py` |
| **C4** | Decisão binária nos módulos de R2: portados `opennexus_mewtwo_art` e `opennexus_preset`; removidos por completo `marin`, `opennexus_jailbreaks`, `opennexus_marketplace`, `desktop_brand`, `opencode_extras` sem CSS órfão | **Concluído** | `src/opennexus_mewtwo_art.py`, `src/opennexus_preset.py`, `src/opennexus_themes.py`, `src/opennexus_personas.py` |
| **C5** | `_worker_running("keeper")` usa apenas heartbeat (`< 25s`), detecta dono de socket via `GetExtendedTcpTable(TCP_TABLE_OWNER_PID_LISTENER)` (`ctypes`/`iphlpapi` + fallback `psutil`), loga `warn` com `pid`/`cmdline` e expõe `keeper_port_owner` em `/api/status` | **Concluído** | `src/kore_network.py` |
| **C6** | Causa do `0xC0000142` em `dist\` provada via `icacls` (`Mandatory Label\Low Mandatory Level`); marcadores em `selftest.log`, `--selftest --json`, watchdog 120 s (exit `124`) e `scripts\verify_answers.ps1` | **Concluído** | `src/kore_asar.py`, `src/kore_setup.py`, `scripts/verify_answers.ps1`, `README.md` |
| **C7** | Bump para `1.0.1` (`kore_common.py` + `version_info.txt`), rebuild e atualização de `RELATORIO.md` (substituição do daemon ao vivo na 41990 bloqueada por elevação do PID `20176` — ver seção 6) | **Parcial (host)** | `src/kore_common.py`, `version_info.txt`, `dist/KoreSetup.exe`, `RELATORIO.md` |
| **C8** | Suíte automatizada `tests\test_kore.py` com `pytest` 100% isolada via `tmp_path` + `monkeypatch` | **Concluído** | `tests/test_kore.py` |

---

## 2. Evidências Reais de Verificação (C1–C8)

### C1 — `patched` vs `legacy_patch` e idempotência (em cópia isolada do `app.asar` real)
```text
C1_BEFORE: patched=True legacy_patch=True
C1_APPLY: ok=True wrote=True msg=Kore integrado ao OpenCode Desktop com sucesso.
C1_AFTER: patched=True legacy_patch=False extras_in_html=False
C1_REPATCH_CLEAN: ok=False msg=Já integrado. auto_repatched=False logs=[]
```
No `--selftest --json`, a remoção do bloco legado reduziu `index.html` na cópia temporária de `298.496` bytes para `58.526` bytes.

### C2 — Auditoria de plugin com identidade e permissão
```text
C2_OK: [('warn', 'plugin permission blocked: plugin=demo perm=ui.network detail=x'), ('warn', 'plugin permission blocked: plugin=demo2 perm=storage.read detail=y')]
```

### C3 — `win_job` (handles x64, `sizeof`, `Popen` real + `IsProcessInJob`)
```text
C3_OK: invalid_neg=False invalid_pid=False assigned=True in_job=True pid=21808
```

### C4 — Decisão binária sobre módulos de R2 e lista final de temas
| Módulo (`Eng_source\src\`) | Decisão | Motivo |
|---|---|---|
| `opennexus_pt.py` | **Portado** | Tradução PT autocontida. |
| `opennexus_backup.py` | **Portado** | Backup de config do gateway, autocontido. |
| `opennexus_mewtwo_art.py` | **Portado** | 171 KB, zero dependências externas; restaura tema `mewtwo` em `THEMES`/`MASCOTS`/`stylesheet()` eliminando CSS órfão. |
| `opennexus_preset.py` | **Portado** | 52 KB, zero dependências externas; restaura `preset` (`PRESET_BYTES`) em `opennexus_personas.py`. |
| `opennexus_marin_theme.py` + `opennexus_marin_art.py` | **Removido** | `opennexus_marin_art.py` tem 5,9 MB de imagens base64; inflaria o exe sem necessidade. Zero referências residuais a `marin`. |
| `opennexus_jailbreaks.py` | **Removido** | Depende de subsistemas exclusivos do app OpenNexus (`opennexus_agents`, `opennexus_projects`, `opennexus_mode`, `opennexus_marketplace`). |
| `opennexus_marketplace.py` | **Removido** | Substituído por `kore_plugins.py` + `_strip_comments()` nativo em `opennexus_gateway.py`. |
| `desktop_brand.py` | **Removido** | Substituído por `kore_asar.py` + wordmark no bundle JS do Kore. |
| `opencode_extras.py` | **Removido** | Substituído por `kore_daemon.py` (`:41990`) e `kore_ui_js.py`. |

Saída da verificação C4 (`compileall`, AST e temas):
```text
C4_KORE_THEMES: ['default', 'opennexus', 'opennexus-light', 'aurora', 'nebula', 'ember', 'rose', 'porcelain', 'gengar', 'mewtwo', 'haunter']
C4_ENG_THEMES: ['default', 'opennexus', 'opennexus-light', 'aurora', 'nebula', 'ember', 'rose', 'porcelain', 'gengar', 'mewtwo', 'haunter', 'marin']
C4_DIFF_ENG_MINUS_KORE: ['marin']
C4_ORPHAN_CSS: [] PRESET_LEN: 43172
C4_AST_MISSING: []
```

### C5 — Heartbeat do keeper e detecção de dono da porta `41987` (sem tocar `TokenCode.exe`)
```text
C5_STALE: keeper_running=False owner={'pid': 11032, 'name': 'TokenCode.exe', 'cmdline': 'C:\\Users\\Ryan\\Downloads\\TokenCode.exe --worker keeper'} logs=[('warn', 'port 41987 occupied with stale keeper heartbeat: pid=11032 cmdline=C:\\Users\\Ryan\\Downloads\\TokenCode.exe --worker keeper')]
C5_FRESH: keeper_running=True
PORT_41987_OWNER=TokenCode PID=11032
```

### C6 — Causa provada do `0xC0000142` em `dist\` e bateria `scripts\verify_answers.ps1`
- **Prova da causa**:
  - `Get-Item .\dist\KoreSetup.exe -Stream *`: apenas `:$DATA` (sem `Zone.Identifier`).
  - `Get-MpPreference`: `CFA=0` (Controlled Folder Access desligado), zero eventos do Defender.
  - Matriz de execução: `dist_orig -> 0xc0000142`, `dist_renamed -> 0xc0000142`, `dist_exe_with_TEMP_cwd -> 0xc0000142`, `temp_same_name -> 0x0`.
  - `icacls.exe C:\Users\Ryan\Documents\Work\Comp500\Kore\dist\KoreSetup.exe` revelou o rótulo herdado do workspace:
    ```text
    Rótulo Obrigatório\Nível Obrigatório Baixo:(I)(NW)
    ```
    Binários GUI Win32 (`Subsystem: 2`) executados sob **Low Mandatory Integrity Level** falham na inicialização de `USER32.dll` (`STATUS_DLL_INIT_FAILED`, `0xC0000142`) antes do `main()` do bootloader. Copiar o executável para `%TEMP%\kore_verify` (Medium Mandatory Level) remove a herança do SACL e executa normalmente.
- **Comando suportado de verificação**:
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\scripts\verify_answers.ps1
  ```
- **Saída real de `scripts\verify_answers.ps1` contra o handler v1.0.1 (porta efêmera)**:
  ```text
  === Kore Verification Summary (13 passed, 0 failed) ===
  [OK]    exe_selftest -> exit=0 elapsed_ms=31296
  [OK]    selftest_log_phases -> selftest.log=C:\Users\Ryan\AppData\Local\Kore\logs\selftest.log
  [OK]    daemon_token_present -> len=43
  [OK]    auth_korejs_no_token -> http=403
  [OK]    auth_post_no_token -> http=403
  [OK]    host_evil_rejected -> http=403
  [OK]    auth_health_no_token -> http=403
  [OK]    auth_health_with_token -> http=200
  [OK]    auth_korejs_with_token -> http=200
  [OK]    cors_oc_origin -> oc://app preflight
  [OK]    cors_evil_origin -> http=403
  [OK]    api_status_fields -> version=1.0.1 patched=True legacy_patch=True opencode=2.4.4.0 keeper=False
  [OK]    api_gateway_impersonate -> impersonate_available=True

  VERIFY_101_EXIT= 0
  ```
- **Saída real de `selftest.log`**:
  ```text
  [2026-12-08 17:00:51] phase=start pid=19492
  [2026-12-08 17:00:51] phase=discover
  [2026-12-08 17:00:52] phase=inject
  [2026-12-08 17:00:53] phase=restore
  [2026-12-08 17:00:54] phase=auth
  [2026-12-08 17:00:54] phase=done exit_code=0
  ```

### C8 — Suíte `pytest` (`F:\Work\Requeriments\venv\Scripts\python.exe -m pytest tests -q`)
```text
......                                                                   [100%]
6 passed in 1.18s
```

---

## 3. Contagem de Arquivos de Log (R11 — corrigido)

A rotação em `src/kore_common.py` usa `LOG_MAX_BYTES = 5 * 1024 * 1024` e `LOG_BACKUPS = 2`, mantendo **3 arquivos no total** por log: `daemon.log`, `daemon.log.1` e `daemon.log.2` (nunca `.3`).

---

## 4. Manifesto Embutido (`manifest_final.xml`)

Extraído do executável via `mt.exe`: o bootloader do PyInstaller `6.22.3` já embute `asInvoker`, `longPathAware=true`, `supportedOS` (Windows 7–11) e `Microsoft.Windows.Common-Controls 6.0.0.0`.

---

## 5. Estado do Host e Limitações Reais

1. **Daemon ao vivo na porta `41990` (C7 passo 3)**: o processo atual na porta `41990` (`Kore.exe` v1.0.0, PID `20176`) está rodando elevado; `taskkill /F /PID 20176` a partir deste shell não elevado retornou `Acesso negado`, e o mutex `Local\Kore-Daemon` mantido pelo PID `20176` impediu um segundo daemon concorrente. Como o OpenCode Desktop também está aberto (5 processos), o `app.asar` real não foi modificado. Para ativar o `1.0.1` e limpar o `opennexus-extras` no host: feche o OpenCode Desktop e o `Kore.exe` (PID `20176`), e execute o novo `dist\KoreSetup.exe` (copiado fora do diretório com rótulo Low, ou diretamente via Explorer).
2. **`TokenCode.exe` na porta `41987`**: PID `11032` permanece intocado; `keeper_running` agora reporta `false` corretamente enquanto o heartbeat do Kore estiver ausente/vencido, e `keeper_port_owner` identifica o PID `11032`.
3. **SmartScreen (R3)**: `VSVersionInfo`, ícone multi-resolução e manifesto válido estão presentes, mas avisos do SmartScreen só cessam com assinatura Authenticode real de CA confiável.
4. **Isolamento de plugins JS (R8)**: a validação de `permissions` na instalação e a mediação de `fetch`/`XMLHttpRequest`/`localStorage` com auditoria em `/api/plugins/audit` formam uma barreira cooperativa e auditável no mesmo contexto JS do renderer — não um sandbox de processo isolado.
