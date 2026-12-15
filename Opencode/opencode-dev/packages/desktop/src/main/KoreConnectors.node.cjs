const labels = {
  whatsapp: "WhatsApp · Aparelho vinculado",
  google: "Gmail",
  outlook: "Outlook",
  calendar: "Google Agenda",
  youtube: "YouTube",
  github: "GitHub",
  shopify: "Shopify",
}
const operations = {
  whatsapp: { chats: "Conversas recentes", messages: "Ler textos recentes", send: "Enviar texto com confirmação" },
  google: { messages: "Buscar mensagens", message: "Ler mensagem", profile: "Perfil" },
  outlook: { messages: "Buscar mensagens", message: "Ler mensagem" },
  calendar: { events: "Buscar eventos" },
  youtube: { channel: "Meu canal", videos: "Meus vídeos", playlists: "Minhas playlists" },
  github: {
    whoami: "Perfil",
    repos: "Repositórios",
    issues: "Issues",
    pulls: "Pull requests",
    notifications: "Notificações",
  },
  shopify: { shop: "Loja", products: "Produtos", orders: "Pedidos", collections: "Coleções" },
}
async function kore(context, body) {
  const result = await context.helpers.httpRequest({
    method: "POST",
    url: process.env.KORE_DOT_ENDPOINT.replace(/\/dot$/, "/accounts"),
    headers: { authorization: "Bearer " + process.env.KORE_DOT_KEY },
    body,
    json: true,
  })
  if (result.error) throw Error(result.error)
  return result.result
}
class KoreConnectors {
  description = {
    displayName: "Kore Conectores",
    name: "koreConnectors",
    group: ["input"],
    version: 1,
    description: "Usa contas do Kore sem copiar credenciais. Envios pelo WhatsApp exigem confirmação no desktop.",
    defaults: { name: "Kore Conectores", color: "#36cfab" },
    inputs: ["main"],
    outputs: ["main"],
    properties: [
      {
        displayName: "Conta do Kore",
        name: "provider",
        type: "options",
        typeOptions: { loadOptionsMethod: "accounts" },
        default: "",
        required: true,
        description: "Conecte ou altere a conta em Contas & MCP no Kore",
      },
      ...Object.entries(operations).map(([provider, list]) => ({
        displayName: "Operação",
        name: "action",
        type: "options",
        default: Object.keys(list)[0],
        displayOptions: { show: { provider: [provider] } },
        options: Object.entries(list).map(([value, name]) => ({ name, value })),
      })),
      {
        displayName: "Telefone com DDI ou ID da conversa",
        name: "id", type: "string", default: "", required: true,
        displayOptions: { show: { provider: ["whatsapp"], action: ["send"] } },
      },
      {
        displayName: "Mensagem",
        name: "text", type: "string", default: "", required: true, typeOptions: { rows: 4 },
        displayOptions: { show: { provider: ["whatsapp"], action: ["send"] } },
      },
      {
        displayName: "ID da conversa (opcional)",
        name: "id", type: "string", default: "",
        displayOptions: { show: { provider: ["whatsapp"], action: ["messages"] } },
      },
      {
        displayName: "ID da mensagem",
        name: "id",
        type: "string",
        default: "",
        required: true,
        displayOptions: { show: { action: ["message"] } },
      },
      {
        displayName: "Repositório (dono/nome)",
        name: "repo",
        type: "string",
        default: "",
        required: true,
        displayOptions: { show: { action: ["issues", "pulls"] } },
      },
      {
        displayName: "Busca",
        name: "query",
        type: "string",
        default: "",
        displayOptions: { show: { action: ["chats", "messages", "events", "products", "orders", "collections"] } },
      },
      {
        displayName: "Remetente",
        name: "from",
        type: "string",
        default: "",
        displayOptions: { show: { provider: ["google", "outlook"], action: ["messages"] } },
      },
      ...["start", "end"].map((name) => ({
        displayName: name === "start" ? "Início" : "Fim",
        name,
        type: "dateTime",
        default: "",
        displayOptions: { show: { action: ["events"] } },
      })),
      {
        displayName: "Limite",
        name: "limit",
        type: "number",
        typeOptions: { minValue: 1, maxValue: 50 },
        default: 15,
        displayOptions: { hide: { action: ["message", "profile", "channel", "whoami", "shop", "send"] } },
      },
      {
        displayName: "Página ou cursor",
        name: "page",
        type: "string",
        default: "",
        displayOptions: { hide: { action: ["message", "profile", "channel", "whoami", "shop", "send"] } },
      },
      { displayName: "Separar resultados em itens", name: "split", type: "boolean", default: true },
    ],
  }
  methods = {
    loadOptions: {
      async accounts() {
        const list = await kore(this, { list: true })
        if (!list.length) throw Error("Conecte uma conta em Contas & MCP no Kore.")
        return list.map((value) => ({ name: labels[value], value }))
      },
    },
  }
  async execute() {
    const result = []
    for (let i = 0; i < this.getInputData().length; i++) {
      try {
        const get = (key, fallback = "") => this.getNodeParameter(key, i, fallback)
        const provider = get("provider"),
          action = get("action")
        if (!Object.hasOwn(operations, provider) || !Object.hasOwn(operations[provider], action))
          throw Error("Escolha a conta e a operação no nó Kore Conectores.")
        const query = { provider, action, limit: get("limit", 15) }
        if (action === "message") {
          query.id = get("id")
          if (!query.id) throw Error("Informe o ID da mensagem.")
        }
        if (["issues", "pulls"].includes(action)) query.repo = get("repo")
        if (action === "events") {
          query.start = get("start")
          query.end = get("end")
        }
        if (provider === "whatsapp") {
          if (action === "send" || action === "messages") query.id = get("id")
          if (action === "send") query.text = get("text")
          if (action === "chats") query.query = get("query")
        } else if (action === "messages") query.from = get("from")
        if (["messages", "products", "orders", "collections", "events"].includes(action)) query.query = get("query")
        if (!["message", "profile", "channel", "whoami", "shop", "send"].includes(action)) query.page = get("page")
        const data = await kore(this, query)
        const collection = data?.[action]
        const rows = Array.isArray(data)
          ? data
          : (data?.messages ?? data?.items ?? collection?.nodes ?? collection?.edges?.map((e) => e.node))
        const cursor = data?.nextPageToken ?? data?.nextPage ?? collection?.pageInfo?.endCursor
        const items = get("split", true) && Array.isArray(rows) ? rows : [data]
        for (const row of items)
          result.push({
            json: {
              ...(row && typeof row === "object" && !Array.isArray(row) ? row : { data: row }),
              ...(cursor ? { koreNextPage: cursor } : {}),
            },
            pairedItem: { item: i },
          })
      } catch (e) {
        if (!this.continueOnFail()) throw e
        result.push({ json: { error: e.message }, pairedItem: { item: i } })
      }
    }
    return [result]
  }
}
module.exports = { KoreConnectors }
