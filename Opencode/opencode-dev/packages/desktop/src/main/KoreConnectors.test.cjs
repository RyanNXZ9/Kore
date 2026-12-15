const { test, expect, beforeAll, afterAll } = require("bun:test")
const { KoreConnectors } = require("./KoreConnectors.node.cjs")

const previous = process.env.KORE_DOT_ENDPOINT
beforeAll(() => { process.env.KORE_DOT_ENDPOINT = "http://127.0.0.1:1/dot" })
afterAll(() => {
  if (previous === undefined) delete process.env.KORE_DOT_ENDPOINT
  else process.env.KORE_DOT_ENDPOINT = previous
})

function fixture(parameters, response) {
  const calls = []
  const context = {
    helpers: {
      async httpRequest(request) {
        calls.push(request.body)
        return response
      },
    },
    getInputData: () => [{ json: {} }],
    getNodeParameter: (key, index, fallback) => parameters[key] ?? fallback,
    continueOnFail: () => false,
  }
  return { context, calls }
}

test("account selector reads the current Kore accounts every time", async () => {
  const response = { result: ["google", "shopify"] }
  const { context } = fixture({}, response)
  const options = new KoreConnectors().methods.loadOptions.accounts
  expect((await options.call(context)).map(a => a.name)).toEqual(["Gmail", "Shopify"])
  response.result = ["youtube"]
  expect(await options.call(context)).toEqual([{ name: "YouTube", value: "youtube" }])
  response.result = []
  await expect(options.call(context)).rejects.toThrow("Contas & MCP")
})

test("complete email reads keep long bodies and only forward allowed parameters", async () => {
  const body = "a".repeat(40000)
  const { calls, context } = fixture(
    { provider: "outlook", action: "message", id: "1", accessToken: "ignored" },
    { result: { body } },
  )
  const [rows] = await new KoreConnectors().execute.call(context)
  expect(rows[0].json.body).toBe(body)
  expect(calls).toEqual([{ provider: "outlook", action: "message", limit: 15, id: "1" }])
})

test("orders become linked workflow items with the next cursor", async () => {
  const { context } = fixture(
    { provider: "shopify", action: "orders" },
    { result: { orders: { nodes: [{id: 1}, {id: 2}], pageInfo: {endCursor: "abc"} } } },
  )
  const [rows] = await new KoreConnectors().execute.call(context)
  expect(rows.map(r => r.json.id)).toEqual([1, 2])
  expect(rows[1].json.koreNextPage).toBe("abc")
  expect(rows[0].pairedItem.item).toBe(0)
})

test("unavailable accounts and unsupported operations fail without running downstream nodes", async () => {
  const node = new KoreConnectors()
  const denied = fixture({ provider: "github", action: "repos" }, { error: "Conta desconectada" })
  await expect(node.execute.call(denied.context)).rejects.toThrow("Conta desconectada")
  const unknown = fixture({ provider: "google", action: "send" }, {})
  await expect(node.execute.call(unknown.context)).rejects.toThrow("Escolha")
  expect(unknown.calls).toHaveLength(0)
})


test("WhatsApp QR uses only the shared Kore session and the requested fields", async () => {
  const { context, calls } = fixture(
    { provider: "whatsapp", action: "send", id: "5511000000000", text: "Teste", credentials: "ignore" },
    { result: { sent: true } },
  )
  await new KoreConnectors().execute.call(context)
  expect(calls).toEqual([{ provider: "whatsapp", action: "send", id: "5511000000000", text: "Teste", limit: 15 }])
})

test("WhatsApp messages can be filtered by chat and split into items", async () => {
  const { context, calls } = fixture(
    { provider: "whatsapp", action: "messages", id: "123456789@lid", query: "teste" },
    { result: { items: [{ text: "teste A" }, { text: "teste B" }] } },
  )
  const [rows] = await new KoreConnectors().execute.call(context)
  expect(rows.length).toBe(2)
  expect(calls[0].id).toBe("123456789@lid")
  expect(calls[0].query).toBe("teste")
})
