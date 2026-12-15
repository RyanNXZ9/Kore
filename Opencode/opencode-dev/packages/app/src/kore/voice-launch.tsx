import { Show } from "solid-js"
import { getKoreBridge } from "./api"
export function VoiceLaunch(props: { dictate: (text: string) => void }) {
  return (
    <Show when={getKoreBridge()?.studio}>
      <button
        type="button"
        title="Transcrever e enviar no chat"
        aria-label="Transcrever e enviar no chat"
        class="me-1 inline-grid size-7 shrink-0 cursor-pointer place-items-center rounded-full hover:bg-v2-background-bg-raised"
        onClick={() => window.dispatchEvent(new CustomEvent("kore:voice-open", { detail: props.dictate }))}
      >
        <svg
          width="17"
          height="17"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
        >
          <rect x="9" y="2" width="6" height="13" rx="3" />
          <path d="M5 11a7 7 0 0 0 14 0M12 18v4M9 22h6" />
        </svg>
      </button>
      <button
        type="button"
        data-action="composer-voice"
        class="me-2 inline-grid size-7 shrink-0 cursor-pointer place-items-center rounded-full bg-v2-icon-icon-accent text-v2-background-bg-base hover:opacity-85"
        title="Conversar por voz"
        aria-label="Conversar por voz"
        onClick={() => window.dispatchEvent(new Event("kore:voice-open"))}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-linecap="round"
          stroke-width="2"
        >
          <path d="M3 10v4m4-8v12m5-16v20m5-15v10m4-7v4" />
        </svg>
      </button>
    </Show>
  )
}
