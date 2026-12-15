import { randomUUID } from "node:crypto"
import { existsSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const name = "WhatsApp · Aviso de pedido pronto (exemplo Kore)"

export function whatsappExample() {
  function node(type: string, typeVersion: number, name: string, x: number, y: number, parameters: object) {
    return { id: randomUUID(), name, type: "n8n-nodes-base." + type, typeVersion, position: [x, y], parameters }
  }
  function fields(name: string, x: number, values: Record<string, string>) {
    return node("set", 3.4, name, x, 160, {
      assignments: {
        assignments: Object.entries(values).map(([name, value]) => ({ id: randomUUID(), name, value, type: "string" })),
      },
      options: {},
    })
  }
  const start = node("manualTrigger", 1, "Testar exemplo", 0, 160, {})
  const order = fields("Pedido de teste", 240, { cliente: "Ana", pedido: "1042", telefone: "" })
  const preview = fields("Conferir mensagem", 480, {
    destinatario: "={{ $json.telefone }}",
    mensagem: "=Oi, {{ $json.cliente }}! Seu pedido nº {{ $json.pedido }} está pronto para retirada.",
  })
  const send = {
    ...node("koreConnectors", 1, "Enviar pelo WhatsApp", 740, 160, {
      provider: "whatsapp", action: "send",
      id: "={{ $json.destinatario }}", text: "={{ $json.mensagem }}",
    }),
    type: "CUSTOM.koreConnectors",
    disabled: true,
  }
  const guide = node("stickyNote", 1, "Como testar", -60, -120, {
    width: 670, height: 220, color: 4,
    content: "## 1. Teste sem enviar mensagens\nClique em **Execute** e abra **Conferir mensagem** para ver o resultado em **Output**.\n\nMude o nome e o número em **Pedido de teste**. Execute de novo para ver como os campos entram no texto.",
  })
  const setup = node("stickyNote", 1, "Envio opcional", 640, -120, {
    width: 460, height: 220, color: 3,
    content: "## 2. Envio opcional\nEm **Contas & MCP → WhatsApp**, vincule pelo QR. Preencha **telefone** com DDI e DDD no pedido.\n\nO último nó está desativado. Confira a prévia antes de ativá-lo. O Kore pede confirmação para cada envio.",
  })
  function to(node: { name: string }) {
    return { main: [[{ node: node.name, type: "main", index: 0 }]] }
  }
  return {
    name, nodes: [start, order, preview, send, guide, setup],
    connections: { [start.name]: to(order), [order.name]: to(preview), [preview.name]: to(send) },
    settings: { executionOrder: "v1" },
  }
}

type Request = (path: string, method?: string, payload?: unknown) => Promise<any>
const pending = new Map<string, Promise<void>>()

export async function installExample(folder: string, request: Request) {
  const user = await request("login")
  if (typeof user?.id !== "string" || !/^[a-zA-Z0-9-]{1,100}$/.test(user.id)) return
  const marker = join(folder, "whatsapp-v1-" + user.id + ".json")
  // The marker survives renames and intentional deletion of the example.
  if (existsSync(marker)) return
  const current = pending.get(marker)
  if (current) return current
  const work = (async () => {
    const list = await request("workflows?take=100&skip=0")
    const flow = list.find((w: { name: string }) => w.name === name) ?? await request("workflows", "POST", whatsappExample())
    if (!flow?.id) throw Error("O n8n não confirmou a criação do exemplo.")
    writeFileSync(marker, JSON.stringify({ id: flow.id }), { mode: 0o600 })
  })()
  pending.set(marker, work)
  try {
    await work
  } finally {
    pending.delete(marker)
  }
}
