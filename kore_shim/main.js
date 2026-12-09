// Kore Electron shim — NixOS/Linux.
//
// Em vez de modificar o app.asar do OpenCode Desktop (read-only no nix store,
// e o loader embute um token por máquina), este shim:
//   1. aponta process.resourcesPath/app path para o app real (sem cópias);
//   2. carrega o main do app real via require() do .asar (Electron trata
//      .asar como diretório virtual — docs electronjs.org, "ASAR Archives");
//   3. injeta o loader do Kore em todo renderer oc://(renderer)/file:// em
//      dom-ready, com retry e diagnóstico; lendo o token do daemon DO DISCO
//      a cada boot (sempre atual);
//   4. registra tudo em KORE_SHIM_LOG para diagnóstico.
//
// Lançado pelo launcher (flake composto: wrapper do runtime com resources/app
// via argv; fora do flake: wrapper oficial com o shim no argv):
//   <electron|runtime> <app-path> [args do app]
const path = require('path');
const fs = require('fs');
const { app } = require('electron');
const { pathToFileURL } = require('url');

const REAL_APP = process.env.KORE_REAL_APP || '';
const REAL_RESOURCES = process.env.KORE_REAL_RESOURCES || path.dirname(REAL_APP);
const HOME = process.env.HOME || '';
const KORE_DIR = process.env.KORE_DIR || path.join(HOME, '.local/share/Kore');
const TOKEN_FILE =
  process.env.KORE_TOKEN_FILE || path.join(KORE_DIR, 'run/daemon.token');
const LOG_FILE =
  process.env.KORE_SHIM_LOG || path.join(KORE_DIR, 'logs/shim.log');
const DAEMON_BASE = process.env.KORE_DAEMON_BASE || 'http://127.0.0.1:41990';

function log(msg) {
  try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${msg}\n`);
  } catch (_) {
    /* log é best-effort */
  }
}

// Mesma fonte usada pelo kore_asar.loader_js: src/kore_loader.js (copiado para
// o shim no build do flake). Mantém Python e Electron em sincronia.
const LOADER_TEMPLATE = path.join(__dirname, 'loader.js');

function loaderJs() {
  let tok = '';
  try {
    tok = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
  } catch (_) {
    /* sem token: kore.js vai falhar 403 e o retry do loader tenta de novo */
  }
  let tpl = '';
  try {
    tpl = fs.readFileSync(LOADER_TEMPLATE, 'utf8');
  } catch (_) {
    log(`loader template ausente: ${LOADER_TEMPLATE}`);
    return '';
  }
  return tpl
    .replace('__KORE_BASE__', JSON.stringify(DAEMON_BASE))
    .replace('__KORE_TOKEN__', JSON.stringify(tok));
}

function resolveMainPath() {
  try {
    const pkgRaw = fs.readFileSync(path.join(REAL_APP, 'package.json'), 'utf8');
    const pkg = JSON.parse(pkgRaw);
    const main = pkg && pkg.main ? String(pkg.main) : 'index.js';
    return path.join(REAL_APP, main);
  } catch (_) {
    return '';
  }
}

function inject(wc) {
  return new Promise((resolve) => {
    let url = '';
    try {
      url = wc.getURL() || '';
    } catch (_) {
      resolve(false);
      return;
    }
    // A UI do OpenCode Desktop é servida pelo protocolo próprio (oc://renderer/...)
    // ou, em dev, file://; não injetar em páginas web externas.
    if (!/^(oc:|file:)/i.test(url)) {
      resolve(false);
      return;
    }
    const js = loaderJs();
    if (!js) {
      resolve(false);
      return;
    }
    Promise.resolve(wc.executeJavaScript(js, true)).then(
      () => {
        log(`loader injetado em ${url}`);
        resolve(true);
      },
      (err) => {
        log(`falha ao injetar em ${url}: ${err && err.stack ? err.stack : err}`);
        resolve(false);
      }
    );
  });
}

const injectedWcs = new WeakSet();
const attempts = new WeakMap();

function maybeInject(wc) {
  if (injectedWcs.has(wc)) return;
  let n = attempts.get(wc) || 0;
  if (n >= 24) {
    try {
      log(`injecao desistiu apos ${n} tentativas: ${wc.getURL ? wc.getURL() : '?'}`);
    } catch (_) {}
    return;
  }
  inject(wc).then(
    (ok) => {
      if (ok) {
        injectedWcs.add(wc);
        attempts.delete(wc);
      } else {
        attempts.set(wc, n + 1);
        setTimeout(() => maybeInject(wc), 1500);
      }
    },
    () => {
      attempts.set(wc, n + 1);
      setTimeout(() => maybeInject(wc), 1500);
    }
  );
}

if (!REAL_APP || !fs.existsSync(REAL_APP)) {
  log(`KORE_REAL_APP inválido: '${REAL_APP}'`);
  app.whenReady().then(() => app.quit());
} else {
  // O app real distingue dev de instalado por app.isPackaged/process.defaultApp.
  // Carregado via default_app (nosso shim), o Electron reportaria "não packaged"
  // e o app procuraria recursos em caminhos de desenvolvimento (ex.: resolveria
  // o opencode-cli em developmentResourcesRoot em vez do resources do pacote).
  try {
    Object.defineProperty(app, 'isPackaged', { value: true, configurable: true });
  } catch (_) {}
  try {
    delete process.defaultApp;
  } catch (_) {}
  // O app real espera resolver recursos (app.asar.unpacked, binários ao lado)
  // pelo resourcesPath do pacote original — aponte para ele antes de carregar.
  try {
    process.resourcesPath = REAL_RESOURCES;
  } catch (_) {}
  try {
    if (typeof app.setAppPath === 'function') app.setAppPath(REAL_APP);
  } catch (_) {}
  // Reproduz o default_app do Electron: remove o caminho do app (o shim) do argv,
  // deixando para o app real apenas os argumentos do usuário.
  try {
    if (process.argv.length > 1) process.argv.splice(1, 1);
  } catch (_) {}

  log(`shim boot: REAL_APP=${REAL_APP} argv=${JSON.stringify(process.argv)}`);

  function start() {
    try {
      require(REAL_APP);
      log(`shim ativo; app real: ${REAL_APP}`);
      try {
        const v = app.getVersion ? app.getVersion() : null;
        log(`shim ativo; app version: ${v}`);
      } catch (_) {}
    } catch (err) {
      const code = err && err.code;
      const mainPath = resolveMainPath();
      const target = mainPath || REAL_APP;
      const fail = (e) => {
        log(`falha ao carregar app real: ${e && e.stack ? e.stack : e}`);
        app.quit();
      };
      if (code === 'ERR_REQUIRE_ESM' || code === 'ERR_REQUIRE_ASYNC_MODULE') {
        // App 2.x é ESM: repassa via import() do arquivo resolvido (file URL).
        import(pathToFileURL(target).href)
          .then(() => log(`shim ativo (ESM); app real: ${REAL_APP}`))
          .catch(fail);
      } else {
        fail(err);
      }
    }
  }

  start();

  app.on('web-contents-created', (_event, wc) => {
    wc.on('dom-ready', () => maybeInject(wc));
    // fallback idempotente: retry de injeção até o renderer estar pronto
    wc.on('did-finish-load', () => maybeInject(wc));
  });
}
