// Kore Electron shim — NixOS/Linux.
//
// Em vez de modificar o app.asar do OpenCode Desktop (read-only no nix store,
// e o loader embute um token por máquina), este shim:
//   1. aponta process.resourcesPath/app path para o app real (sem cópias);
//   2. carrega o main do app real via require() do .asar (Electron trata
//      .asar como diretório virtual — docs electronjs.org, "ASAR Archives");
//   3. injeta o loader do Kore em todo renderer oc://(renderer)/file:// em
//      dom-ready, lendo o token do daemon DO DISCO a cada boot (sempre atual);
//   4. registra tudo em KORE_SHIM_LOG para diagnóstico.
//
// Lançado por bin/opencode-desktop-kore (flake) com:
//   KORE_REAL_APP=<resources>/app.asar  exec <runtime-electron> <este-dir> "$@"
const path = require('path');
const fs = require('fs');
const { app } = require('electron');

const REAL_APP = process.env.KORE_REAL_APP || '';
const REAL_RESOURCES = process.env.KORE_REAL_RESOURCES || path.dirname(REAL_APP);
const HOME = process.env.HOME || '';
const TOKEN_FILE =
  process.env.KORE_TOKEN_FILE || path.join(HOME, '.local/share/Kore/run/daemon.token');
const LOG_FILE =
  process.env.KORE_SHIM_LOG || path.join(HOME, '.local/share/Kore/logs/shim.log');
const DAEMON_BASE = process.env.KORE_DAEMON_BASE || 'http://127.0.0.1:41990';

function log(msg) {
  try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${msg}\n`);
  } catch (_) {
    /* log é best-effort */
  }
}

// Mesma lógica de kore_asar._loader_tag (mantenha as duas em sincronia):
// envolve window.fetch para chamadas ao daemon e carrega /kore.js autenticado.
function loaderJs() {
  let tok = '';
  try {
    tok = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
  } catch (_) {
    /* sem token: kore.js vai falhar 403 e o retry do loader tenta de novo */
  }
  const base = JSON.stringify(DAEMON_BASE);
  const tokJ = JSON.stringify(tok);
  return (
    '(function(){' +
    'if(window.__koreLoaderStarted)return;window.__koreLoaderStarted=true;' +
    `var base=${base},tok=${tokJ};` +
    'window.__KORE_TOKEN__=tok;' +
    'var origFetch=window.fetch;' +
    "if(typeof origFetch==='function'&&!origFetch.__koreWrapped){" +
    'var wf=function(input,init){' +
    'try{' +
    "var reqUrl=typeof input==='string'?input:(input&&typeof input.url==='string'?input.url:String(input||''));" +
    'if(reqUrl.indexOf(base)===0){' +
    'var nextInit=Object.assign({},init||{});' +
    "var hdrs=new Headers(nextInit.headers||(input&&input.headers)||undefined);" +
    "hdrs.set('X-Kore-Token',tok);" +
    'nextInit.headers=hdrs;' +
    'return origFetch.call(this,input,nextInit);}' +
    '}catch(e){}' +
    'return origFetch.apply(this,arguments);' +
    '};' +
    'wf.__koreWrapped=true;window.fetch=wf;' +
    '}' +
    'function load(n){' +
    'if(window.__koreMounted)return;' +
    "var s=document.createElement('script');" +
    "s.id='kore-runtime-script';s.async=true;" +
    "s.src=base+'/kore.js?t='+encodeURIComponent(tok)+'&v='+Date.now();" +
    's.onload=function(){window.__koreMounted=true;};' +
    's.onerror=function(){s.remove();if(n<15)setTimeout(function(){load(n+1);},2000);};' +
    'document.head.appendChild(s);' +
    '}' +
    "if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',function(){load(0);});" +
    'else load(0);' +
    '})();'
  );
}

function inject(wc) {
  let url = '';
  try {
    url = wc.getURL() || '';
  } catch (_) {
    return;
  }
  // A UI do OpenCode Desktop é servida pelo protocolo próprio (oc://renderer/...)
  // ou, em dev, file://; não injetar em páginas web externas.
  if (!/^(oc:|file:)/i.test(url)) return;
  const js = loaderJs();
  wc.executeJavaScript(js, true).then(
    () => log(`loader injetado em ${url}`),
    (err) => log(`falha ao injetar em ${url}: ${err}`)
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

  app.on('web-contents-created', (_event, wc) => {
    wc.on('dom-ready', () => inject(wc));
    // fallback idempotente (__koreLoaderStarted) caso dom-ready dispare antes
    wc.on('did-finish-load', () => inject(wc));
  });

  try {
    require(REAL_APP);
    log(`shim ativo; app real: ${REAL_APP}`);
  } catch (err) {
    if (err && err.code === 'ERR_REQUIRE_ESM') {
      import(REAL_APP)
        .then(() => log(`shim ativo (ESM); app real: ${REAL_APP}`))
        .catch((e) => {
          log(`falha ao importar app real (ESM): ${e && e.stack ? e.stack : e}`);
          app.quit();
        });
    } else {
      log(`falha ao carregar app real: ${err && err.stack ? err.stack : err}`);
      app.quit();
    }
  }
}
