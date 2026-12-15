# Kore Media Downloader

Plugin oficial para o **Kore** que baixa vídeos em **MP4** (até 1080p / sem marca d'água no TikTok) e áudios em **MP3** (128–320 kbps) do **YouTube** e **TikTok** diretamente pela aba **Seus plugins**.

## Recursos

- **TikTok**: preview completo (capa, autor, duração) e download direto em MP4 HD sem marca d'água ou MP3.
- **YouTube**: preview instantâneo (título, canal, thumbnail) e download em MP4 (1080p / 720p / 480p) ou MP3 (320 / 192 / 128 kbps) via Cobalt API v10 (com campo para instância própria).
- **Barra de progresso** de download e **histórico recente** salvo localmente.
- **Fallback rápido**: botão de 1 clique para copiar o comando `yt-dlp` pronto caso a instância pública esteja limitada.

## Permissões declaradas (`kore.json`)

- `ui.inject` — registra o painel **Media Downloader** dentro do Kore.
- `ui.network` — consulta metadados e baixa os streams de mídia.
- `storage.read` — salva o histórico recente e a URL opcional de instância Cobalt.
