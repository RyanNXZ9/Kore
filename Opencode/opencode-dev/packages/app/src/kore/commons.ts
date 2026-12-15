export const kinds = ["Ideia", "Arquivo", "Conversa", "Agente"] as const
export type Card = { id: string; x: number; y: number; kind: (typeof kinds)[number]; text: string }
export type Entry = { id: string; kind: "agent" | "board" | "vote" | "flow"; name: string; body: string; at: number }
export function parseEntry(raw: string): Entry | undefined {
  try {
    const v = JSON.parse(raw)
    if (
      !v ||
      typeof v.id !== "string" ||
      !/^[-a-f0-9]{36}$/i.test(v.id) ||
      !["agent", "board", "vote", "flow"].includes(v.kind) ||
      typeof v.body !== "string" ||
      v.body.length > 200000 ||
      typeof v.name !== "string" ||
      v.name.length > 100 ||
      !Number.isSafeInteger(v.at)
    )
      return
    if (v.kind === "vote" && !/^[1-5]$/.test(v.body)) return
    return v
  } catch {
    return
  }
}
export function cards(raw: string): Card[] {
  const nodes = JSON.parse(raw)
  if (
    !Array.isArray(nodes) ||
    nodes.length > 200 ||
    nodes.some(
      (n) =>
        !n ||
        !kinds.includes(n.kind) ||
        !Number.isFinite(n.x) ||
        !Number.isFinite(n.y) ||
        typeof n.text !== "string" ||
        n.text.length > 12000,
    )
  )
    throw Error("Quadro inválido ou muito grande.")
  return nodes.map(({ x, y, kind, text }) => ({ x, y, kind, text, id: crypto.randomUUID() }))
}
export function safeFlow(raw: string) {
  const { nodes, connections, name } = JSON.parse(raw)
  if (
    typeof name !== "string" ||
    !name.trim() ||
    !Array.isArray(nodes) ||
    !nodes.length ||
    nodes.length > 120 ||
    nodes.some((n) => !n?.name || !n.type?.startsWith("n8n-nodes-base."))
  )
    throw Error("Selecione um fluxo n8n com até 120 nós nativos.")
  return JSON.stringify({
    name,
    nodes: nodes.map(({ name, type, typeVersion, parameters, position }) => ({
      name,
      type,
      typeVersion,
      parameters,
      position,
    })),
    connections,
    settings: {},
  })
}
export function template(name: string, url: string) {
  return JSON.stringify({
    name,
    nodes: [
      { name: "Iniciar", type: "n8n-nodes-base.manualTrigger", typeVersion: 1, position: [0, 0], parameters: {} },
      {
        name: "Consultar",
        type: "n8n-nodes-base.httpRequest",
        typeVersion: 4.2,
        position: [250, 0],
        parameters: { url, options: {} },
      },
    ],
    connections: { Iniciar: { main: [[{ node: "Consultar", type: "main", index: 0 }]] } },
  })
}
export function sensitive(text: string) {
  return /password|senha|bearer |token|api.?key|private key|secret|otp|sk-|[\w-]{32,}|(?:\d[ -]?){6,}|authorization|cookie|credencial|passphrase|pix\s*[:=]|:\/\/[^\s/]+:[^\s/]+@/i.test(
    text,
  )
}
export function modelScore(
  model: { id: string; name?: string; providerID: string; cost?: { input: number; output?: number }[] },
  text: string,
) {
  const label = model.providerID + " " + model.id + " " + model.name
  const complex = text.length > 600 || /arquitet|an[aá]lis|racioc|depur|pesquis/i.test(text)
  const fast = /flash|mini|light|fast|turbo|haiku/i.test(label)
  const tier = model.cost?.[0]
  const cost = tier ? tier.input + (tier.output || 0) : /free|gratis|local|ollama/i.test(label) ? 0 : 4
  return (
    (complex ? Number(/reason|thinking|large|pro\b|opus/i.test(label)) : Number(fast)) * 4 +
    Number(/c[oó]digo|program|depur/i.test(text) && /coder|code/i.test(label)) * 4 -
    Math.min(6, Math.log2(1 + Math.max(0, cost)))
  )
}
