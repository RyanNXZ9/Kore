import { createMemo, createSignal, For, Show } from "solid-js"
import { usePlatform } from "@/runtime/platform/platform"
import { getKoreBridge } from "@/kore/api"
import initial from "./offers.json"

const filters = [
  ["all", "Todos"],
  ["free_plan", "Plano gratuito"],
  ["credits", "Créditos"],
  ["money", "Saldo"],
]

export function Offers(props: { choose: (name: string) => void }) {
  const platform = usePlatform()
  const [rows, setRows] = createSignal(initial)
  const [selected, select] = createSignal("all")
  const [query, search] = createSignal("")
  const [date, setDate] = createSignal("13/12/2026")
  const [status, setStatus] = createSignal("")
  const [loading, setLoading] = createSignal(false)
  const matches = createMemo(() =>
    rows().filter(
      (row) =>
        (selected() === "all" || row.kind === selected()) &&
        [row.name, row.category, ...row.models].join(" ").toLowerCase().includes(query().trim().toLowerCase()),
    ),
  )
  async function update() {
    setLoading(true)
    try {
      const list = await getKoreBridge()?.aiOffers?.()
      if (!list?.length) throw Error()
      setRows(list)
      setDate(new Date().toLocaleDateString("pt-BR"))
      setStatus("Catálogo atualizado.")
    } catch {
      setStatus("Sem atualização. Mantive o catálogo anterior.")
    } finally {
      setLoading(false)
    }
  }
  return (
    <details class="kore-ai kore-offers">
      <summary>APIs com benefícios gratuitos · {rows().length}</summary>
      <p>
        Ofertas anunciadas no GambiarraAPI em {date()}. Os valores são promocionais. Confira as condições antes de criar
        uma conta.
      </p>
      <div class="kore-field">
        <input
          type="search"
          aria-label="Buscar APIs"
          placeholder="Buscar serviço ou modelo"
          value={query()}
          onInput={(e) => search(e.currentTarget.value)}
        />
        <button type="button" disabled={loading()} onClick={update}>
          {loading() ? "Atualizando…" : "Atualizar"}
        </button>
      </div>
      <div class="kore-options">
        <For each={filters}>
          {([key, label]) => (
            <button type="button" aria-pressed={key === selected()} onClick={() => select(key)}>
              {label} · {rows().filter((row) => key === "all" || row.kind === key).length}
            </button>
          )}
        </For>
      </div>
      <p role="status">
        {matches().length} resultados. {status()}
      </p>
      <div class="kore-offer-list">
        <For each={matches()}>
          {(row) => (
            <article>
              <div>
                <strong>{row.name}</strong>
                <b>{row.benefit}</b>
              </div>
              <p>
                {row.category} · {row.models.slice(0, 4).join(", ") || "Consulte o catálogo"}
              </p>
              <div>
                <button
                  type="button"
                  onClick={() =>
                    platform.openExternal("https://gambiarraapi.cloud/apis/" + encodeURIComponent(row.slug))
                  }
                >
                  Ver oferta ↗
                </button>
                <Show when={row.category === "Programação / Texto"}>
                  <button type="button" onClick={() => props.choose(row.name)}>
                    Configurar API
                  </button>
                </Show>
              </div>
            </article>
          )}
        </For>
      </div>
      <p>
        A configuração de texto exige uma API compatível com OpenAI e a chave do serviço. O saldo anunciado não é o
        saldo da sua conta.
      </p>
    </details>
  )
}
