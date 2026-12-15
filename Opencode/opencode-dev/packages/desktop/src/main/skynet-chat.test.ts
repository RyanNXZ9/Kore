import { expect, test } from "bun:test"
import { modelID, prepareChat, relayChat } from "./skynet-chat"
import { serveSkynet } from "./skynet-server"

const input = {
  model: modelID,
  stream: true,
  messages: [
    { role: "system", content: "Kore" },
    { role: "user", content: "ping" },
  ],
}
function stream(...parts: string[]) {
  const content =
    parts.map((delta) => "data: " + JSON.stringify({ type: "text-delta", delta }) + "\r\n\r\n").join("") +
    "data: [DONE]\n\n"
  return new Response(
    new ReadableStream({
      start(c) {
        for (const byte of new TextEncoder().encode(content)) c.enqueue(new Uint8Array([byte]))
        c.close()
      },
    }),
  )
}

test("authenticated local chat relays UTF-8 SSE and rejects unauthorized requests", async () => {
  const server = await serveSkynet(async (body) => {
    expect(JSON.parse(body).messages[0].parts[0].text).toContain("ping")
    return stream("Olá", " mundo")
  })
  try {
    const { baseURL, apiKey } = server.config.settings
    const request = (key: string) =>
      fetch(baseURL + "/chat/completions", {
        method: "POST",
        headers: { Authorization: "Bearer " + key },
        body: JSON.stringify(input),
      })
    expect((await request("invalid")).status).toBe(403)
    const result = await request(apiKey)
    const text = await result.text()
    expect(result.status).toBe(200)
    expect(text).toContain("Olá")
    expect(text).toContain(" mundo")
    expect(text).toContain("data: [DONE]")
  } finally {
    server.close()
  }
})
test("tool call is scoped to the current turn and the supplied tools", async () => {
  const req = { ...input, tools: [{ type: "function", function: { name: "read" } }] }
  for (const name of ["read", "unknown"]) {
    let output = ""
    const run = relayChat(
      req,
      async (body) => {
        const marker = body.match(/KORE_[0-9a-f]+/)![0]
        return stream(marker.slice(0, 3), marker.slice(3), JSON.stringify({ name, arguments: { path: "notes.md" } }))
      },
      (s) => (output += s),
    )
    if (name === "unknown") await expect(run).rejects.toThrow("Ferramenta inválida")
    else {
      await run
      expect(output).toContain('"finish_reason":"tool_calls"')
      expect(output).toContain("notes.md")
    }
  }
})
test("handles tool results and non-streamed answers", async () => {
  let output = ""
  await relayChat(
    {
      ...input,
      stream: false,
      messages: [...input.messages, { role: "tool", tool_call_id: "call_1", content: "document" }],
    },
    async (body) => {
      expect(body).toContain("call_1")
      return stream("one", "two")
    },
    (s) => (output += s),
  )
  expect(JSON.parse(output).choices[0].message.content).toBe("onetwo")
})
test("blocks unsupported models and surfaces login expiry or interrupted streams", async () => {
  expect(() => prepareChat({ ...input, model: "max" })).toThrow()
  await expect(
    relayChat(
      input,
      async () => new Response("", { status: 401 }),
      () => {},
    ),
  ).rejects.toThrow("Entre novamente")
  await expect(
    relayChat(
      input,
      async () => new Response(""),
      () => {},
    ),
  ).rejects.toThrow("incompleta")
})
