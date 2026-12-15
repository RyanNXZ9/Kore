import { describe, expect, test } from "bun:test"
import {
  buildDocx,
  buildPptx,
  buildPrintableHtml,
  buildXlsx,
  concatPcmWithSilence,
  crc32,
  detectSpeechSegments,
  encodeWav16,
  formatSrt,
  formatVtt,
  parseTableInput,
} from "./kore-office.js"

const DEC = new TextDecoder()

describe("kore-office real exporters & media helpers", () => {
  test("CRC-32 matches standard IEEE check value", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926)
  })

  test("buildDocx generates valid PKZIP container with word/document.xml", () => {
    const bytes = buildDocx("Relatório Mensal", "# Resumo\n- Item A\n- Item B\nTexto final.")
    expect(bytes[0]).toBe(0x50) // P
    expect(bytes[1]).toBe(0x4b) // K
    const text = DEC.decode(bytes)
    expect(text).toContain("word/document.xml")
    expect(text).toContain("Relatório Mensal")
    expect(text).toContain("• Item A")
  })

  test("buildPptx generates valid 16:9 OOXML presentation with slides", () => {
    const bytes = buildPptx({
      title: "Pitch Kore",
      theme: "dark",
      slides: [
        { title: "Capa", subtitle: "Visão 2026", bullets: ["Rápido", "Local"] },
        { title: "Roadmap", bullets: ["Studio", "Exportação Office"] },
      ],
    })
    expect(bytes[0]).toBe(0x50)
    expect(bytes[1]).toBe(0x4b)
    const text = DEC.decode(bytes)
    expect(text).toContain("ppt/slides/slide1.xml")
    expect(text).toContain("ppt/slides/slide2.xml")
    expect(text).toContain("Capa")
    expect(text).toContain("Visão 2026")
  })

  test("parseTableInput and buildXlsx handle CSV, Markdown tables, and JSON", () => {
    const mdRows = parseTableInput("| Produto | Preço |\n|---|---|\n| Kore | 99 |\n| Pro | 199 |")
    expect(mdRows).toEqual([
      ["Produto", "Preço"],
      ["Kore", "99"],
      ["Pro", "199"],
    ])
    const jsonRows = parseTableInput('[{"nome":"Ana","pontos":42}]')
    expect(jsonRows).toEqual([
      ["nome", "pontos"],
      ["Ana", "42"],
    ])

    const bytes = buildXlsx("Vendas", mdRows)
    expect(bytes[0]).toBe(0x50)
    expect(bytes[1]).toBe(0x4b)
    const text = DEC.decode(bytes)
    expect(text).toContain("xl/worksheets/sheet1.xml")
    expect(text).toContain("<v>99</v>")
  })

  test("encodeWav16 and concatPcmWithSilence produce valid RIFF WAVE header", () => {
    const merged = concatPcmWithSilence([new Float32Array([0.5, -0.5]), new Float32Array([0.25])], 16000, 0.1)
    expect(merged.length).toBe(2 + 1600 + 1)
    const wav = encodeWav16(merged, 16000)
    expect(DEC.decode(wav.slice(0, 4))).toBe("RIFF")
    expect(DEC.decode(wav.slice(8, 12))).toBe("WAVE")
    expect(wav.length).toBe(44 + merged.length * 2)
  })

  test("detectSpeechSegments cuts silence and formatSrt/formatVtt format timestamps", () => {
    const sr = 1000
    const audio = new Float32Array(4000) // 4 seconds
    // Speech from 0.2s to 1.0s
    for (let i = 200; i < 1000; i++) audio[i] = Math.sin(i * 0.2) * 0.4
    // Silence from 1.0s to 2.5s
    // Speech from 2.5s to 3.4s
    for (let i = 2500; i < 3400; i++) audio[i] = Math.sin(i * 0.2) * 0.4

    const segs = detectSpeechSegments(audio, sr, 0.05, 0.6, 0.05)
    expect(segs.length).toBe(2)
    expect(segs[0]!.start).toBeLessThan(0.3)
    expect(segs[1]!.start).toBeGreaterThan(2.3)

    const srt = formatSrt([{ start: 0.5, end: 2.25, text: "Olá mundo" }])
    expect(srt).toContain("00:00:00,500 --> 00:00:02,250")
    expect(formatVtt([{ start: 0.5, end: 2.25, text: "Olá mundo" }])).toContain("WEBVTT")
  })

  test("buildPrintableHtml escapes markup cleanly", () => {
    const html = buildPrintableHtml("Relatório <Q4>", "## Métricas\n- Lucro & Receita")
    expect(html).toContain("Relatório &lt;Q4&gt;")
    expect(html).toContain("<h2>Métricas</h2>")
  })
})
