import { expect, test } from "bun:test"
import { DatabaseSync } from "node:sqlite"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pcm16, wav } from "./kore-hex"
import { credential, transcription } from "./kore-transcription"

test("mono PCM at 16kHz clamps peaks and has a valid WAV header", () => {
  const bytes = wav(pcm16(Float32Array.of(-2, 0, 1)))
  expect(bytes.readUInt32LE(4)).toBe(bytes.length - 8)
  expect(bytes.readUInt32LE(24)).toBe(16000)
  expect(bytes.readUInt32LE(40)).toBe(6)
  expect(bytes.readInt16LE(44)).toBe(-32768)
  expect(bytes.readInt16LE(48)).toBe(32767)
})

test("only active credentials for known endpoints are routed", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kore-stt-"))
  const env = { ...process.env }
  const file = join(dir, "test.db")
  const db = new DatabaseSync(file)
  try {
    process.env.OPENCODE_CONFIG_DIR = dir
    process.env.OPENCODE_DB = file
    delete process.env.NVIDIA_API_KEY
    writeFileSync(
      join(dir, "opencode.json"),
      JSON.stringify({
        providers: {
          nv: { settings: { baseURL: "https://integrate.api.nvidia.com/v1" } },
          other: { settings: { baseURL: "https://integrate.api.nvidia.com/v1.other" } },
          chat: { settings: { baseURL: "https://api.groq.com/openai/v1" } },
        },
      }),
    )
    db.exec("CREATE TABLE credential(integration_id TEXT,active INTEGER,value TEXT)")
    for (const id of ["nv", "chat", "other"])
      db.prepare("INSERT INTO credential VALUES(?,1,?)").run(id, JSON.stringify({ type: "key", key: id }))
    expect(await credential("chat")).toEqual({ provider: "nvidia", key: "nv" })
    db.exec("UPDATE credential SET active=0 WHERE integration_id='nv'")
    expect(await credential("chat")).toEqual({ provider: "groq", key: "chat" })
    expect(await credential("other")).toBeUndefined()
  } finally {
    db.close()
    for (const key of ["OPENCODE_CONFIG_DIR", "OPENCODE_DB", "NVIDIA_API_KEY"]) {
      if (env[key] === undefined) delete process.env[key]
      else process.env[key] = env[key]
    }
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a stopped session never forwards audio", async () => {
  const transcribe = transcription("", AbortSignal.abort(), async () => {
    throw Error("unexpected")
  })
  await expect(transcribe(Float32Array.of(0), "groq", false)).rejects.toHaveProperty("name", "AbortError")
})
