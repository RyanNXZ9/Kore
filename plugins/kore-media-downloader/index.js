(() => {
  const PLUGIN_ID = "kore-media-downloader";
  const HISTORY_KEY = "kore.pl.media_downloader.history.v1";
  const COBALT_KEY = "kore.pl.media_downloader.cobalt_api.v1";

  const DEFAULT_COBALT_ENDPOINTS = [
    "https://api.cobalt.tools/",
    "https://cobalt-api.kwiatekmiki.com/",
    "https://cobalt-backend.canine.tools/",
  ];

  function safeStorageGet(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw !== null ? raw : fallback;
    } catch {
      return fallback;
    }
  }

  function safeStorageSet(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Ignore storage quota errors
    }
  }

  function loadHistory() {
    try {
      const parsed = JSON.parse(safeStorageGet(HISTORY_KEY, "[]"));
      return Array.isArray(parsed) ? parsed.slice(0, 15) : [];
    } catch {
      return [];
    }
  }

  function saveHistory(items) {
    safeStorageSet(HISTORY_KEY, JSON.stringify(items.slice(0, 15)));
  }

  function detectPlatform(rawUrl) {
    try {
      const u = new URL(rawUrl.trim());
      const host = u.hostname.toLowerCase().replace(/^www\./, "");
      if (
        host === "youtube.com" ||
        host === "m.youtube.com" ||
        host === "music.youtube.com" ||
        host === "youtu.be"
      ) {
        return "youtube";
      }
      if (host === "tiktok.com" || host.endsWith(".tiktok.com")) {
        return "tiktok";
      }
      return null;
    } catch {
      return null;
    }
  }

  function sanitizeFilename(name, ext) {
    const clean = String(name || "kore-media")
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 88);
    return `${clean || "kore-media"}.${ext}`;
  }

  function formatDuration(sec) {
    const n = Number(sec || 0);
    if (!Number.isFinite(n) || n <= 0) return "";
    const m = Math.floor(n / 60);
    const s = Math.floor(n % 60);
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (!Number.isFinite(n) || n <= 0) return "";
    if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
    if (n >= 1024) return `${Math.round(n / 1024)} KB`;
    return `${n} B`;
  }

  function buildYtDlpCommand(url, format, quality) {
    const quoted = `"${url.replace(/"/g, '\\"')}"`;
    if (format === "mp3") {
      return `yt-dlp -x --audio-format mp3 --audio-quality ${quality}K -o "%(title)s.%(ext)s" ${quoted}`;
    }
    const h = Number(quality) || 1080;
    return `yt-dlp -f "bv*[height<=${h}][ext=mp4]+ba[ext=m4a]/b[height<=${h}][ext=mp4]/b[ext=mp4]" --merge-output-format mp4 -o "%(title)s.%(ext)s" ${quoted}`;
  }

  async function resolveTikTokMeta(url) {
    const endpoint = `https://www.tikwm.com/api/?url=${encodeURIComponent(url)}&hd=1`;
    const res = await fetch(endpoint, { headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`TikWM retornou HTTP ${res.status}`);
    const json = await res.json();
    if (!json || json.code !== 0 || !json.data) {
      throw new Error(json?.msg || "Não foi possível obter os dados do vídeo no TikTok.");
    }
    const d = json.data;
    const fixUrl = (u) => {
      if (!u) return "";
      if (u.startsWith("http://") || u.startsWith("https://")) return u;
      return `https://www.tikwm.com${u.startsWith("/") ? "" : "/"}${u}`;
    };
    return {
      platform: "tiktok",
      title: d.title || "Vídeo do TikTok",
      author: d.author?.nickname || d.author?.unique_id || "TikTok",
      thumbnail: fixUrl(d.cover || d.origin_cover),
      duration: formatDuration(d.duration),
      direct: {
        mp4Hd: fixUrl(d.hdplay),
        mp4Sd: fixUrl(d.play),
        mp3: fixUrl(d.music),
      },
    };
  }

  async function resolveYouTubePreview(url) {
    const endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`;
    const res = await fetch(endpoint);
    if (!res.ok) throw new Error(`Não foi possível carregar preview do YouTube (HTTP ${res.status}).`);
    const d = await res.json();
    return {
      platform: "youtube",
      title: d.title || "Vídeo do YouTube",
      author: d.author_name || "YouTube",
      thumbnail: d.thumbnail_url || "",
      duration: "",
      direct: null,
    };
  }

  async function requestCobaltDownload(url, format, quality, customApi) {
    const endpoints = [];
    const custom = String(customApi || "").trim();
    if (custom) endpoints.push(custom);
    for (const ep of DEFAULT_COBALT_ENDPOINTS) {
      if (!endpoints.includes(ep)) endpoints.push(ep);
    }

    const payload =
      format === "mp3"
        ? {
            url,
            downloadMode: "audio",
            audioFormat: "mp3",
            audioBitrate: String(quality || "192"),
            filenameStyle: "pretty",
          }
        : {
            url,
            downloadMode: "auto",
            videoQuality: String(quality || "1080"),
            youtubeVideoCodec: "h264",
            filenameStyle: "pretty",
          };

    let lastErr = "Nenhuma instância Cobalt respondeu.";
    for (const ep of endpoints) {
      try {
        const res = await fetch(ep, {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data) {
          lastErr = `${ep} -> HTTP ${res.status}`;
          continue;
        }
        if (data.status === "error") {
          lastErr = data.error?.code || data.text || `${ep} recusou a requisição`;
          continue;
        }
        if (data.url) {
          return {
            url: data.url,
            filename: data.filename || "",
            provider: ep,
          };
        }
        if (data.status === "picker" && Array.isArray(data.picker) && data.picker[0]?.url) {
          return {
            url: data.picker[0].url,
            filename: "",
            provider: ep,
          };
        }
      } catch (err) {
        lastErr = err instanceof Error ? err.message : String(err);
      }
    }
    throw new Error(lastErr);
  }

  function triggerAnchorDownload(href, filename) {
    const a = document.createElement("a");
    a.href = href;
    a.download = filename;
    a.rel = "noopener noreferrer";
    a.target = "_blank";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function downloadStreamToDisk(downloadUrl, filename, onProgress) {
    try {
      const res = await fetch(downloadUrl);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const total = Number(res.headers.get("content-length") || 0);
      if (res.body && typeof res.body.getReader === "function") {
        const reader = res.body.getReader();
        const chunks = [];
        let received = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            received += value.byteLength;
            onProgress(received, total);
          }
        }
        const blob = new Blob(chunks, {
          type: filename.endsWith(".mp3") ? "audio/mpeg" : "video/mp4",
        });
        const objUrl = URL.createObjectURL(blob);
        triggerAnchorDownload(objUrl, filename);
        setTimeout(() => URL.revokeObjectURL(objUrl), 60_000);
        return { via: "blob", size: received };
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      triggerAnchorDownload(objUrl, filename);
      setTimeout(() => URL.revokeObjectURL(objUrl), 60_000);
      return { via: "blob", size: blob.size };
    } catch {
      // Fallback when remote CDN blocks browser CORS reads: trigger direct browser download
      triggerAnchorDownload(downloadUrl, filename);
      return { via: "direct", size: 0 };
    }
  }

  function renderPanel(container) {
    container.innerHTML = "";
    const root = document.createElement("div");
    root.className = "kmd-root";

    let currentFormat = "mp4";
    let currentQuality = "1080";
    let currentMeta = null;
    let busy = false;
    let history = loadHistory();

    root.innerHTML = `
      <div class="kmd-card">
        <div class="kmd-header">
          <div>
            <div class="kmd-title">Kore Media Downloader</div>
            <div class="kmd-sub">Cole um link do YouTube ou TikTok para baixar em MP4 (vídeo) ou MP3 (áudio).</div>
          </div>
          <div class="kmd-badges">
            <span class="kmd-pill" data-platform="youtube">YouTube</span>
            <span class="kmd-pill" data-platform="tiktok">TikTok</span>
          </div>
        </div>

        <div class="kmd-input-row">
          <input class="kmd-input" data-kmd="url" type="url" placeholder="https://www.youtube.com/watch?v=... ou https://www.tiktok.com/@.../video/..." />
          <button class="kmd-btn" data-kmd="paste" type="button">Colar</button>
          <button class="kmd-btn" data-kmd="analyze" type="button">Analisar</button>
        </div>

        <div class="kmd-controls">
          <div class="kmd-seg" data-kmd="format">
            <button type="button" data-val="mp4" data-active="true">MP4 · Vídeo</button>
            <button type="button" data-val="mp3" data-active="false">MP3 · Áudio</button>
          </div>
          <div class="kmd-actions-row">
            <select class="kmd-select" data-kmd="quality"></select>
            <button class="kmd-btn kmd-btn-primary" data-kmd="download" type="button">Baixar MP4</button>
          </div>
        </div>

        <div class="kmd-preview" data-kmd="preview" style="display:none">
          <img class="kmd-thumb" data-kmd="thumb" alt="" />
          <div class="kmd-meta">
            <div class="kmd-meta-title" data-kmd="meta-title"></div>
            <div class="kmd-meta-sub" data-kmd="meta-sub"></div>
          </div>
        </div>

        <div class="kmd-status" data-kmd="status" style="display:none">
          <div data-kmd="status-text"></div>
          <div class="kmd-progress-track" data-kmd="progress-wrap" style="display:none">
            <div class="kmd-progress-bar" data-kmd="progress-bar"></div>
          </div>
          <div class="kmd-actions-row" data-kmd="fallback-actions" style="display:none">
            <button class="kmd-btn kmd-btn-sm" data-kmd="copy-ytdlp" type="button">Copiar comando yt-dlp</button>
            <button class="kmd-btn kmd-btn-sm" data-kmd="open-direct" type="button" style="display:none">Abrir link direto</button>
          </div>
        </div>

        <details class="kmd-details">
          <summary>Configuração avançada (instância Cobalt opcional)</summary>
          <div class="kmd-details-body">
            <div class="kmd-sub">Opcional: informe sua própria instância Cobalt API v10 (ex.: http://localhost:9000/) para prioridade no YouTube.</div>
            <div class="kmd-input-row">
              <input class="kmd-input" data-kmd="cobalt" type="url" placeholder="https://sua-instancia-cobalt.exemplo/" />
              <button class="kmd-btn kmd-btn-sm" data-kmd="save-cobalt" type="button">Salvar</button>
            </div>
          </div>
        </details>
      </div>

      <div class="kmd-card">
        <div class="kmd-header">
          <div class="kmd-title" style="font-size:13.5px">Downloads recentes</div>
          <button class="kmd-btn kmd-btn-sm" data-kmd="clear-history" type="button">Limpar</button>
        </div>
        <div class="kmd-history-list" data-kmd="history"></div>
      </div>
    `;

    container.appendChild(root);

    const $ = (sel) => root.querySelector(`[data-kmd="${sel}"]`);
    const urlInput = $("url");
    const pasteBtn = $("paste");
    const analyzeBtn = $("analyze");
    const formatSeg = $("format");
    const qualitySelect = $("quality");
    const downloadBtn = $("download");
    const previewBox = $("preview");
    const thumbImg = $("thumb");
    const metaTitle = $("meta-title");
    const metaSub = $("meta-sub");
    const statusBox = $("status");
    const statusText = $("status-text");
    const progressWrap = $("progress-wrap");
    const progressBar = $("progress-bar");
    const fallbackActions = $("fallback-actions");
    const copyYtDlpBtn = $("copy-ytdlp");
    const openDirectBtn = $("open-direct");
    const cobaltInput = $("cobalt");
    const saveCobaltBtn = $("save-cobalt");
    const historyBox = $("history");
    const clearHistoryBtn = $("clear-history");

    let lastDirectUrl = "";

    cobaltInput.value = safeStorageGet(COBALT_KEY, "");

    function populateQuality() {
      qualitySelect.innerHTML = "";
      const options =
        currentFormat === "mp3"
          ? [
              ["320", "320 kbps (Alta)"],
              ["192", "192 kbps (Padrão)"],
              ["128", "128 kbps (Leve)"],
            ]
          : [
              ["1080", "1080p Full HD"],
              ["720", "720p HD"],
              ["480", "480p SD"],
            ];
      for (const [val, label] of options) {
        const opt = document.createElement("option");
        opt.value = val;
        opt.textContent = label;
        qualitySelect.appendChild(opt);
      }
      currentQuality = options[0][0];
      qualitySelect.value = currentQuality;
      downloadBtn.textContent = currentFormat === "mp3" ? "Baixar MP3" : "Baixar MP4";
    }

    function setStatus(kind, message, opts = {}) {
      statusBox.style.display = "flex";
      statusBox.dataset.kind = kind || "info";
      statusText.textContent = message;
      if (typeof opts.progress === "number") {
        progressWrap.style.display = "block";
        progressBar.style.width = `${Math.max(2, Math.min(100, opts.progress))}%`;
      } else {
        progressWrap.style.display = "none";
      }
      if (opts.showFallback) {
        fallbackActions.style.display = "flex";
        openDirectBtn.style.display = lastDirectUrl ? "inline-flex" : "none";
      } else {
        fallbackActions.style.display = "none";
      }
    }

    function setBusy(state) {
      busy = state;
      analyzeBtn.disabled = state;
      downloadBtn.disabled = state;
      urlInput.disabled = state;
    }

    function renderPreview(meta) {
      if (!meta) {
        previewBox.style.display = "none";
        return;
      }
      previewBox.style.display = "flex";
      thumbImg.src = meta.thumbnail || "";
      thumbImg.style.display = meta.thumbnail ? "block" : "none";
      metaTitle.textContent = meta.title;
      metaSub.innerHTML = "";
      const pill = document.createElement("span");
      pill.className = "kmd-pill";
      pill.dataset.platform = meta.platform;
      pill.textContent = meta.platform === "tiktok" ? "TikTok · sem marca d'água" : "YouTube";
      metaSub.appendChild(pill);
      const txt = document.createElement("span");
      txt.textContent = [meta.author, meta.duration].filter(Boolean).join(" · ");
      metaSub.appendChild(txt);
    }

    function renderHistory() {
      historyBox.innerHTML = "";
      if (!history.length) {
        const empty = document.createElement("div");
        empty.className = "kmd-sub";
        empty.textContent = "Nenhum download realizado ainda.";
        historyBox.appendChild(empty);
        return;
      }
      for (const item of history) {
        const row = document.createElement("div");
        row.className = "kmd-history-item";
        const info = document.createElement("div");
        info.className = "kmd-history-info";
        const name = document.createElement("div");
        name.className = "kmd-history-name";
        name.textContent = item.title || item.url;
        const meta = document.createElement("div");
        meta.className = "kmd-history-meta";
        meta.textContent = `${String(item.platform || "").toUpperCase()} · ${String(item.format || "").toUpperCase()} ${item.quality || ""} · ${item.at || ""}`;
        info.appendChild(name);
        info.appendChild(meta);

        const reuse = document.createElement("button");
        reuse.type = "button";
        reuse.className = "kmd-btn kmd-btn-sm";
        reuse.textContent = "Usar";
        reuse.addEventListener("click", () => {
          urlInput.value = item.url;
          void handleAnalyze();
        });

        row.appendChild(info);
        row.appendChild(reuse);
        historyBox.appendChild(row);
      }
    }

    function addHistoryEntry(entry) {
      history = [
        entry,
        ...history.filter((x) => !(x.url === entry.url && x.format === entry.format)),
      ].slice(0, 15);
      saveHistory(history);
      renderHistory();
    }

    async function handleAnalyze() {
      const url = urlInput.value.trim();
      const platform = detectPlatform(url);
      if (!platform) {
        setStatus("error", "Cole um link válido do YouTube ou TikTok.");
        return null;
      }
      setBusy(true);
      lastDirectUrl = "";
      setStatus("info", `Analisando link do ${platform === "tiktok" ? "TikTok" : "YouTube"}…`);
      try {
        const meta =
          platform === "tiktok" ? await resolveTikTokMeta(url) : await resolveYouTubePreview(url);
        currentMeta = meta;
        renderPreview(meta);
        setStatus("ok", "Mídia pronta. Escolha MP4 ou MP3 e clique em Baixar.");
        return meta;
      } catch (err) {
        currentMeta = { platform, title: url, author: platform, thumbnail: "", duration: "", direct: null };
        renderPreview(null);
        setStatus("error", `Não foi possível ler os detalhes: ${err instanceof Error ? err.message : String(err)}`, {
          showFallback: true,
        });
        return currentMeta;
      } finally {
        setBusy(false);
      }
    }

    async function handleDownload() {
      const url = urlInput.value.trim();
      const platform = detectPlatform(url);
      if (!platform) {
        setStatus("error", "Cole um link válido do YouTube ou TikTok antes de baixar.");
        return;
      }
      setBusy(true);
      lastDirectUrl = "";
      try {
        let meta = currentMeta && currentMeta.platform === platform ? currentMeta : null;
        if (!meta) {
          setStatus("info", "Obtendo informações da mídia…");
          try {
            meta = platform === "tiktok" ? await resolveTikTokMeta(url) : await resolveYouTubePreview(url);
            currentMeta = meta;
            renderPreview(meta);
          } catch {
            meta = { platform, title: `${platform}-media`, author: platform, thumbnail: "", duration: "", direct: null };
          }
        }

        let targetUrl = "";
        let filename = sanitizeFilename(meta.title, currentFormat);

        if (platform === "tiktok" && meta.direct) {
          if (currentFormat === "mp3") {
            targetUrl = meta.direct.mp3 || "";
          } else {
            targetUrl = currentQuality === "480"
              ? meta.direct.mp4Sd || meta.direct.mp4Hd
              : meta.direct.mp4Hd || meta.direct.mp4Sd;
          }
        }

        if (!targetUrl) {
          setStatus("info", `Resolvendo link de download (${currentFormat.toUpperCase()})…`);
          const resolved = await requestCobaltDownload(
            url,
            currentFormat,
            currentQuality,
            cobaltInput.value.trim(),
          );
          targetUrl = resolved.url;
          if (resolved.filename) {
            filename = sanitizeFilename(
              resolved.filename.replace(/\.(mp4|mp3|webm|m4a)$/i, ""),
              currentFormat,
            );
          }
        }

        lastDirectUrl = targetUrl;
        setStatus("info", `Baixando ${filename}…`, { progress: 12 });
        const result = await downloadStreamToDisk(targetUrl, filename, (received, total) => {
          const pct = total > 0 ? Math.round((received / total) * 100) : 55;
          const detail = total > 0
            ? `${formatBytes(received)} / ${formatBytes(total)} (${pct}%)`
            : `${formatBytes(received)} baixados…`;
          setStatus("info", `Baixando ${filename} · ${detail}`, { progress: pct });
        });

        const nowLabel = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        addHistoryEntry({
          url,
          platform,
          title: meta.title,
          format: currentFormat,
          quality: currentFormat === "mp3" ? `${currentQuality}kbps` : `${currentQuality}p`,
          at: nowLabel,
        });

        const sizeNote = result.size ? ` (${formatBytes(result.size)})` : "";
        setStatus(
          "ok",
          result.via === "blob"
            ? `Download concluído: ${filename}${sizeNote}`
            : `Download iniciado no navegador: ${filename}`,
          { progress: 100, showFallback: true },
        );
        kore.toast(`Kore Media: ${filename} pronto!`, 4500);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setStatus(
          "error",
          `Falha ao resolver download (${msg}). Você pode configurar uma instância Cobalt abaixo ou copiar o comando yt-dlp pronto.`,
          { showFallback: true },
        );
      } finally {
        setBusy(false);
      }
    }

    formatSeg.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-val]");
      if (!btn || busy) return;
      currentFormat = btn.dataset.val === "mp3" ? "mp3" : "mp4";
      for (const b of formatSeg.querySelectorAll("button[data-val]")) {
        b.dataset.active = String(b.dataset.val === currentFormat);
      }
      populateQuality();
    });

    qualitySelect.addEventListener("change", () => {
      currentQuality = qualitySelect.value;
    });

    pasteBtn.addEventListener("click", async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text) {
          urlInput.value = text.trim();
          if (detectPlatform(urlInput.value)) void handleAnalyze();
        }
      } catch {
        kore.toast("Use Ctrl+V no campo de link.", 3000);
        urlInput.focus();
      }
    });

    analyzeBtn.addEventListener("click", () => void handleAnalyze());
    downloadBtn.addEventListener("click", () => void handleDownload());

    urlInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !busy) void handleAnalyze();
    });

    saveCobaltBtn.addEventListener("click", () => {
      const val = cobaltInput.value.trim();
      safeStorageSet(COBALT_KEY, val);
      kore.toast(val ? "Instância Cobalt salva." : "Instância Cobalt restaurada para padrão.", 3500);
    });

    copyYtDlpBtn.addEventListener("click", async () => {
      const cmd = buildYtDlpCommand(urlInput.value.trim(), currentFormat, currentQuality);
      try {
        await navigator.clipboard.writeText(cmd);
        kore.toast("Comando yt-dlp copiado!", 3500);
      } catch {
        setStatus("info", cmd);
      }
    });

    openDirectBtn.addEventListener("click", () => {
      if (lastDirectUrl) {
        triggerAnchorDownload(lastDirectUrl, sanitizeFilename(currentMeta?.title || "media", currentFormat));
      }
    });

    clearHistoryBtn.addEventListener("click", () => {
      history = [];
      saveHistory(history);
      renderHistory();
    });

    populateQuality();
    renderHistory();

    return () => {
      container.innerHTML = "";
    };
  }

  if (kore && typeof kore.registerPanel === "function") {
    kore.registerPanel({
      id: PLUGIN_ID,
      title: "Media Downloader",
      subtitle: "YouTube & TikTok · MP4 / MP3",
      badge: "MP4 / MP3",
      render: renderPanel,
    });
  }
})();
