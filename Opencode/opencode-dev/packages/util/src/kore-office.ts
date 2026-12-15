/**
 * Pure TypeScript, zero-dependency generators for real office & media artifacts:
 * - OOXML Word (.docx), PowerPoint (.pptx), Excel (.xlsx) via valid PKZIP + IEEE CRC-32
 * - PCM 16-bit RIFF WAV (.wav) for narration & multi-speaker podcasts
 * - Automatic speech/silence segment detection + SRT / VTT subtitles
 * - Styled printable HTML for Chromium printToPDF()
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

export interface ZipEntry {
  name: string
  data: Uint8Array | string
}

const UTF8 = new TextEncoder()

/** Build a valid uncompressed (STORE) PKZIP archive readable by Office, LibreOffice, and unzip. */
export function buildZip(entries: ZipEntry[]): Uint8Array {
  const locals: Uint8Array[] = []
  const centrals: Uint8Array[] = []
  let offset = 0

  for (const entry of entries) {
    const nameBytes = UTF8.encode(entry.name.replace(/\\/g, "/"))
    const dataBytes = typeof entry.data === "string" ? UTF8.encode(entry.data) : entry.data
    const sum = crc32(dataBytes)

    // Local file header (30 bytes + name)
    const local = new Uint8Array(30 + nameBytes.length + dataBytes.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true) // version needed 2.0
    lv.setUint16(6, 0x0800, true) // UTF-8 filename flag
    lv.setUint16(8, 0, true) // method: STORE
    lv.setUint16(10, 0, true) // mod time
    lv.setUint16(12, 0x5421, true) // mod date
    lv.setUint32(14, sum, true)
    lv.setUint32(18, dataBytes.length, true)
    lv.setUint32(22, dataBytes.length, true)
    lv.setUint16(26, nameBytes.length, true)
    lv.setUint16(28, 0, true)
    local.set(nameBytes, 30)
    local.set(dataBytes, 30 + nameBytes.length)
    locals.push(local)

    // Central directory header (46 bytes + name)
    const central = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(central.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true) // version made by
    cv.setUint16(6, 20, true) // version needed
    cv.setUint16(8, 0x0800, true) // UTF-8
    cv.setUint16(10, 0, true) // STORE
    cv.setUint16(12, 0, true)
    cv.setUint16(14, 0x5421, true)
    cv.setUint32(16, sum, true)
    cv.setUint32(20, dataBytes.length, true)
    cv.setUint32(24, dataBytes.length, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint16(30, 0, true)
    cv.setUint16(32, 0, true)
    cv.setUint16(34, 0, true)
    cv.setUint16(36, 0, true)
    cv.setUint32(38, 0, true)
    cv.setUint32(42, offset, true)
    central.set(nameBytes, 46)
    centrals.push(central)

    offset += local.length
  }

  const centralSize = centrals.reduce((acc, b) => acc + b.length, 0)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(4, 0, true)
  ev.setUint16(6, 0, true)
  ev.setUint16(8, entries.length, true)
  ev.setUint16(10, entries.length, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, offset, true)
  ev.setUint16(20, 0, true)

  const total = offset + centralSize + eocd.length
  const out = new Uint8Array(total)
  let pos = 0
  for (const b of locals) {
    out.set(b, pos)
    pos += b.length
  }
  for (const b of centrals) {
    out.set(b, pos)
    pos += b.length
  }
  out.set(eocd, pos)
  return out
}

function xmlEsc(text: string): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "")
}

// ---------------------------------------------------------------------------
// 1. Word (.docx)
// ---------------------------------------------------------------------------

export function buildDocx(title: string, content: string): Uint8Array {
  const lines = content.replace(/\r\n/g, "\n").split("\n")
  const paragraphs: string[] = []

  if (title.trim()) {
    paragraphs.push(
      `<w:p><w:pPr><w:spacing w:after="200"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="40"/><w:color w:val="1B2A4A"/></w:rPr><w:t xml:space="preserve">${xmlEsc(title.trim())}</w:t></w:r></w:p>`,
    )
  }

  for (const raw of lines) {
    const trimmed = raw.trim()
    if (!trimmed) {
      paragraphs.push(`<w:p/>`)
      continue
    }
    const h1 = trimmed.match(/^#\s+(.+)$/)
    const h2 = trimmed.match(/^##\s+(.+)$/)
    const h3 = trimmed.match(/^###\s+(.+)$/)
    const bullet = trimmed.match(/^[-*•]\s+(.+)$/)
    if (h1) {
      paragraphs.push(
        `<w:p><w:pPr><w:spacing w:before="240" w:after="120"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="32"/><w:color w:val="1B2A4A"/></w:rPr><w:t xml:space="preserve">${xmlEsc(h1[1]!)}</w:t></w:r></w:p>`,
      )
    } else if (h2) {
      paragraphs.push(
        `<w:p><w:pPr><w:spacing w:before="200" w:after="80"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="26"/><w:color w:val="2B4C7E"/></w:rPr><w:t xml:space="preserve">${xmlEsc(h2[1]!)}</w:t></w:r></w:p>`,
      )
    } else if (h3) {
      paragraphs.push(
        `<w:p><w:pPr><w:spacing w:before="140" w:after="60"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="24"/></w:rPr><w:t xml:space="preserve">${xmlEsc(h3[1]!)}</w:t></w:r></w:p>`,
      )
    } else if (bullet) {
      paragraphs.push(
        `<w:p><w:pPr><w:ind w:left="420"/><w:spacing w:after="80"/></w:pPr><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">• ${xmlEsc(bullet[1]!.replace(/\*\*/g, ""))}</w:t></w:r></w:p>`,
      )
    } else {
      paragraphs.push(
        `<w:p><w:pPr><w:spacing w:after="120"/></w:pPr><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">${xmlEsc(trimmed.replace(/\*\*/g, ""))}</w:t></w:r></w:p>`,
      )
    }
  }

  const documentXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:body>${paragraphs.join("")}` +
    `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>` +
    `</w:body></w:document>`

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `</Types>`

  const rels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
    `</Relationships>`

  return buildZip([
    { name: "[Content_Types].xml", data: contentTypes },
    { name: "_rels/.rels", data: rels },
    { name: "word/document.xml", data: documentXml },
  ])
}

// ---------------------------------------------------------------------------
// 2. PowerPoint (.pptx)
// ---------------------------------------------------------------------------

export interface PresentationSlide {
  title: string
  subtitle?: string
  bullets: string[]
  notes?: string
}

export interface PresentationDeck {
  title: string
  theme: "dark" | "light" | "neon" | "editorial"
  slides: PresentationSlide[]
}

export const DECK_THEMES: Record<PresentationDeck["theme"], { bg: string; fg: string; accent: string; muted: string }> = {
  dark: { bg: "0F131D", fg: "F4F6FF", accent: "70E7BC", muted: "A3AEC4" },
  light: { bg: "FFFFFF", fg: "161A26", accent: "2563EB", muted: "5C657A" },
  neon: { bg: "0B0D17", fg: "F8FAFC", accent: "A78BFA", muted: "94A3B8" },
  editorial: { bg: "FAF6F0", fg: "1C1917", accent: "C2410C", muted: "57534E" },
}

export function buildPptx(deck: PresentationDeck): Uint8Array {
  const palette = DECK_THEMES[deck.theme] ?? DECK_THEMES.dark
  const slides = deck.slides.length > 0 ? deck.slides : [{ title: deck.title || "Apresentação", bullets: [] }]
  const entries: ZipEntry[] = []

  const slideContentTypes: string[] = []
  const presRels: string[] = [
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>`,
  ]
  const sldIdLst: string[] = []

  slides.forEach((slide, i) => {
    const idx = i + 1
    const rId = `rId${idx + 1}`
    slideContentTypes.push(
      `<Override PartName="/ppt/slides/slide${idx}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`,
    )
    presRels.push(
      `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${idx}.xml"/>`,
    )
    sldIdLst.push(`<p:sldId id="${256 + i}" r:id="${rId}"/>`)

    const bulletParas = slide.bullets
      .filter((b) => b.trim())
      .map(
        (b) =>
          `<a:p><a:pPr marL="285750" indent="-228600"><a:spcBef><a:spcPts val="1000"/></a:spcBef><a:buChar char="•"/></a:pPr>` +
          `<a:r><a:rPr lang="pt-BR" sz="2200"><a:solidFill><a:srgbClr val="${palette.fg}"/></a:solidFill><a:latin typeface="Segoe UI"/></a:rPr>` +
          `<a:t>${xmlEsc(b.trim())}</a:t></a:r></a:p>`,
      )
      .join("")

    const subtitleBlock = slide.subtitle?.trim()
      ? `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Subtitle"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>` +
        `<p:spPr><a:xfrm><a:off x="762000" y="1524000"/><a:ext cx="10668000" cy="580000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>` +
        `<p:txBody><a:bodyPr wrap="square"/><a:lstStyle/><a:p><a:r><a:rPr lang="pt-BR" sz="2000"><a:solidFill><a:srgbClr val="${palette.muted}"/></a:solidFill><a:latin typeface="Segoe UI"/></a:rPr><a:t>${xmlEsc(slide.subtitle.trim())}</a:t></a:r></a:p></p:txBody></p:sp>`
      : ""

    const bodyY = slide.subtitle?.trim() ? 2250000 : 1750000
    const slideXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">` +
      `<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${palette.bg}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>` +
      `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>` +
      // Accent bar
      `<p:sp><p:nvSpPr><p:cNvPr id="10" name="AccentBar"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="762000" y="520000"/><a:ext cx="900000" cy="70000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${palette.accent}"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>` +
      // Title box
      `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>` +
      `<p:spPr><a:xfrm><a:off x="762000" y="680000"/><a:ext cx="10668000" cy="800000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>` +
      `<p:txBody><a:bodyPr wrap="square"/><a:lstStyle/><a:p><a:r><a:rPr lang="pt-BR" sz="3600" b="1"><a:solidFill><a:srgbClr val="${palette.fg}"/></a:solidFill><a:latin typeface="Segoe UI"/></a:rPr><a:t>${xmlEsc(slide.title)}</a:t></a:r></a:p></p:txBody></p:sp>` +
      subtitleBlock +
      // Body bullets
      `<p:sp><p:nvSpPr><p:cNvPr id="4" name="Content"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>` +
      `<p:spPr><a:xfrm><a:off x="762000" y="${bodyY}"/><a:ext cx="10668000" cy="4000000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>` +
      `<p:txBody><a:bodyPr wrap="square"/><a:lstStyle/>${bulletParas || "<a:p/>"}</p:txBody></p:sp>` +
      // Footer page number
      `<p:sp><p:nvSpPr><p:cNvPr id="5" name="PageNum"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>` +
      `<p:spPr><a:xfrm><a:off x="10200000" y="6280000"/><a:ext cx="1200000" cy="360000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>` +
      `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="r"/><a:r><a:rPr lang="pt-BR" sz="1200"><a:solidFill><a:srgbClr val="${palette.muted}"/></a:solidFill></a:rPr><a:t>${idx} / ${slides.length}</a:t></a:r></a:p></p:txBody></p:sp>` +
      `</p:spTree></p:cSld></p:sld>`

    entries.push({ name: `ppt/slides/slide${idx}.xml`, data: slideXml })
    entries.push({
      name: `ppt/slides/_rels/slide${idx}.xml.rels`,
      data:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>` +
        `</Relationships>`,
    })
  })

  entries.push(
    {
      name: "[Content_Types].xml",
      data:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>` +
        `<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>` +
        `<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>` +
        `<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>` +
        slideContentTypes.join("") +
        `</Types>`,
    },
    {
      name: "_rels/.rels",
      data:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>` +
        `</Relationships>`,
    },
    {
      name: "ppt/presentation.xml",
      data:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">` +
        `<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>` +
        `<p:sldIdLst>${sldIdLst.join("")}</p:sldIdLst>` +
        `<p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    },
    {
      name: "ppt/_rels/presentation.xml.rels",
      data:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${presRels.join("")}</Relationships>`,
    },
    {
      name: "ppt/slideMasters/slideMaster1.xml",
      data:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">` +
        `<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>` +
        `<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>` +
        `<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
    },
    {
      name: "ppt/slideMasters/_rels/slideMaster1.xml.rels",
      data:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>` +
        `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>` +
        `</Relationships>`,
    },
    {
      name: "ppt/slideLayouts/slideLayout1.xml",
      data:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank">` +
        `<p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld></p:sldLayout>`,
    },
    {
      name: "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
      data:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>` +
        `</Relationships>`,
    },
    {
      name: "ppt/theme/theme1.xml",
      data:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Kore">` +
        `<a:themeElements>` +
        `<a:clrScheme name="Kore"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F2937"/></a:dk2><a:lt2><a:srgbClr val="F3F4F6"/></a:lt2><a:accent1><a:srgbClr val="70E7BC"/></a:accent1><a:accent2><a:srgbClr val="3B82F6"/></a:accent2><a:accent3><a:srgbClr val="A78BFA"/></a:accent3><a:accent4><a:srgbClr val="F59E0B"/></a:accent4><a:accent5><a:srgbClr val="EC4899"/></a:accent5><a:accent6><a:srgbClr val="10B981"/></a:accent6><a:hlink><a:srgbClr val="3B82F6"/></a:hlink><a:folHlink><a:srgbClr val="6366F1"/></a:folHlink></a:clrScheme>` +
        `<a:fontScheme name="Kore"><a:majorFont><a:latin typeface="Segoe UI"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Segoe UI"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>` +
        `<a:fmtScheme name="Kore"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>` +
        `</a:themeElements></a:theme>`,
    },
  )

  return buildZip(entries)
}

// ---------------------------------------------------------------------------
// 3. Excel (.xlsx)
// ---------------------------------------------------------------------------

function colLetters(idx: number): string {
  let n = idx + 1
  let out = ""
  while (n > 0) {
    const rem = (n - 1) % 26
    out = String.fromCharCode(65 + rem) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}

export function parseTableInput(raw: string): string[][] {
  const trimmed = raw.trim()
  if (!trimmed) return [["Coluna 1", "Coluna 2"]]

  // JSON array of objects or arrays
  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed)
      if (Array.isArray(parsed) && parsed.length > 0) {
        if (Array.isArray(parsed[0])) {
          return parsed.map((row) => (Array.isArray(row) ? row.map((c) => String(c ?? "")) : [String(row ?? "")]))
        }
        if (typeof parsed[0] === "object" && parsed[0] !== null) {
          const keys = Array.from(new Set(parsed.flatMap((o) => (o && typeof o === "object" ? Object.keys(o) : []))))
          return [keys, ...parsed.map((o) => keys.map((k) => String((o as Record<string, unknown>)[k] ?? "")))]
        }
      }
    } catch {
      // Fall through to CSV/Markdown parsing
    }
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

  // Markdown pipe table
  if (lines[0]?.includes("|")) {
    return lines
      .filter((l) => !/^\|?[\s:-]+(?:\|[\s:-]+)+\|?$/.test(l))
      .map((l) =>
        l
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim()),
      )
  }

  // Semicolon, tab, or comma delimited
  const sep = lines[0]?.includes("\t") ? "\t" : lines[0]?.includes(";") ? ";" : ","
  return lines.map((line) => line.split(sep).map((c) => c.trim().replace(/^"(.*)"$/, "$1")))
}

export function buildXlsx(sheetName: string, rows: Array<Array<string | number>>): Uint8Array {
  const safeSheet = (sheetName || "Dados").replace(/[\[\]*?:/\\]/g, "").slice(0, 31) || "Dados"
  const safeRows = rows.length > 0 ? rows : [["Sem dados"]]

  const rowXml = safeRows
    .map((cells, rIdx) => {
      const rowNum = rIdx + 1
      const styleAttr = rIdx === 0 ? ` s="1"` : ""
      const cellsXml = cells
        .map((val, cIdx) => {
          const ref = `${colLetters(cIdx)}${rowNum}`
          const strVal = String(val ?? "").trim()
          const numVal = typeof val === "number" ? val : strVal !== "" && /^-?\d+(?:\.\d+)?$/.test(strVal) ? Number(strVal) : NaN
          if (Number.isFinite(numVal) && rIdx > 0) {
            return `<c r="${ref}"${styleAttr}><v>${numVal}</v></c>`
          }
          return `<c r="${ref}" t="inlineStr"${styleAttr}><is><t xml:space="preserve">${xmlEsc(String(val ?? ""))}</t></is></c>`
        })
        .join("")
      return `<row r="${rowNum}">${cellsXml}</row>`
    })
    .join("")

  const sheetXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetData>${rowXml}</sheetData></worksheet>`

  const stylesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<fonts count="2"><font><sz val="11"/><name val="Segoe UI"/></font><font><b/><sz val="11"/><name val="Segoe UI"/></font></fonts>` +
    `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8EEF7"/></patternFill></fill></fills>` +
    `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="1" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>` +
    `</styleSheet>`

  const workbookXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets><sheet name="${xmlEsc(safeSheet)}" sheetId="1" r:id="rId1"/></sheets></workbook>`

  const wbRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    `</Types>`

  const rootRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`

  return buildZip([
    { name: "[Content_Types].xml", data: contentTypes },
    { name: "_rels/.rels", data: rootRels },
    { name: "xl/workbook.xml", data: workbookXml },
    { name: "xl/_rels/workbook.xml.rels", data: wbRels },
    { name: "xl/styles.xml", data: stylesXml },
    { name: "xl/worksheets/sheet1.xml", data: sheetXml },
  ])
}

// ---------------------------------------------------------------------------
// 4. WAV PCM 16-bit + Multi-speaker Concatenation
// ---------------------------------------------------------------------------

export function encodeWav16(samples: Float32Array | number[], sampleRate = 24000): Uint8Array {
  const count = samples.length
  const dataBytes = count * 2
  const out = new Uint8Array(44 + dataBytes)
  const v = new DataView(out.buffer)
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[off + i] = s.charCodeAt(i)
  }
  writeStr(0, "RIFF")
  v.setUint32(4, 36 + dataBytes, true)
  writeStr(8, "WAVE")
  writeStr(12, "fmt ")
  v.setUint32(16, 16, true) // PCM chunk size
  v.setUint16(20, 1, true) // PCM format
  v.setUint16(22, 1, true) // mono
  v.setUint32(24, sampleRate, true)
  v.setUint32(28, sampleRate * 2, true)
  v.setUint16(32, 2, true) // block align
  v.setUint16(34, 16, true) // bits per sample
  writeStr(36, "data")
  v.setUint32(40, dataBytes, true)
  for (let i = 0; i < count; i++) {
    const s = Math.max(-1, Math.min(1, Number(samples[i]) || 0))
    v.setInt16(44 + i * 2, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true)
  }
  return out
}

export function concatPcmWithSilence(
  chunks: Array<Float32Array | number[]>,
  sampleRate = 24000,
  gapSeconds = 0.35,
): Float32Array {
  const gapLen = Math.max(0, Math.round(sampleRate * gapSeconds))
  const total = chunks.reduce((acc, c, i) => acc + c.length + (i > 0 ? gapLen : 0), 0)
  const merged = new Float32Array(total)
  let pos = 0
  chunks.forEach((chunk, i) => {
    if (i > 0) pos += gapLen
    for (let j = 0; j < chunk.length; j++) {
      merged[pos + j] = Number(chunk[j]) || 0
    }
    pos += chunk.length
  })
  return merged
}

// ---------------------------------------------------------------------------
// 5. Video Auto-Cut (Silence Removal) & Subtitles (SRT / VTT)
// ---------------------------------------------------------------------------

export interface TimeSegment {
  start: number
  end: number
}

export interface SubtitleCue {
  start: number
  end: number
  text: string
}

export function detectSpeechSegments(
  samples: Float32Array | number[],
  sampleRate: number,
  threshold = 0.02,
  minSilenceSec = 0.65,
  paddingSec = 0.12,
): TimeSegment[] {
  if (!samples.length || sampleRate <= 0) return []
  const winSize = Math.max(1, Math.round(sampleRate * 0.05)) // 50ms windows
  const winSec = winSize / sampleRate
  const active: boolean[] = []
  for (let i = 0; i < samples.length; i += winSize) {
    let sumSq = 0
    const end = Math.min(samples.length, i + winSize)
    for (let j = i; j < end; j++) {
      const s = Number(samples[j]) || 0
      sumSq += s * s
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - i))
    active.push(rms >= threshold)
  }

  const totalSec = samples.length / sampleRate
  const rawSegs: TimeSegment[] = []
  let segStart: number | null = null
  let silentWin = 0
  const minSilentWins = Math.max(1, Math.round(minSilenceSec / winSec))

  for (let w = 0; w < active.length; w++) {
    if (active[w]) {
      if (segStart === null) segStart = Math.max(0, w * winSec - paddingSec)
      silentWin = 0
    } else if (segStart !== null) {
      silentWin++
      if (silentWin >= minSilentWins) {
        const endT = Math.min(totalSec, (w - silentWin + 1) * winSec + paddingSec)
        if (endT - segStart >= 0.2) rawSegs.push({ start: Number(segStart.toFixed(2)), end: Number(endT.toFixed(2)) })
        segStart = null
        silentWin = 0
      }
    }
  }
  if (segStart !== null) {
    const endT = Number(totalSec.toFixed(2))
    if (endT - segStart >= 0.2) rawSegs.push({ start: Number(segStart.toFixed(2)), end: endT })
  }

  // Merge overlapping segments
  const merged: TimeSegment[] = []
  for (const seg of rawSegs) {
    const prev = merged[merged.length - 1]
    if (prev && seg.start <= prev.end + 0.05) {
      prev.end = Math.max(prev.end, seg.end)
    } else {
      merged.push({ ...seg })
    }
  }
  return merged
}

function fmtSrtTime(sec: number, sep: "," | "."): string {
  const s = Math.max(0, sec)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = Math.floor(s % 60)
  const ms = Math.round((s - Math.floor(s)) * 1000)
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(ss).padStart(2, "0")}${sep}${String(ms % 1000).padStart(3, "0")}`
}

export function formatSrt(cues: SubtitleCue[]): string {
  return cues
    .map((c, idx) => `${idx + 1}\n${fmtSrtTime(c.start, ",")} --> ${fmtSrtTime(c.end, ",")}\n${c.text.trim()}`)
    .join("\n\n")
}

export function formatVtt(cues: SubtitleCue[]): string {
  const body = cues
    .map((c) => `${fmtSrtTime(c.start, ".")} --> ${fmtSrtTime(c.end, ".")}\n${c.text.trim()}`)
    .join("\n\n")
  return `WEBVTT\n\n${body}`
}

// ---------------------------------------------------------------------------
// 6. Styled Printable HTML (for Chromium printToPDF -> real PDF)
// ---------------------------------------------------------------------------

function htmlEsc(text: string): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
}

export function buildPrintableHtml(title: string, markdown: string): string {
  const blocks = markdown
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => {
      const t = line.trim()
      if (!t) return "<div class='sp'></div>"
      if (t.startsWith("### ")) return `<h3>${htmlEsc(t.slice(4))}</h3>`
      if (t.startsWith("## ")) return `<h2>${htmlEsc(t.slice(3))}</h2>`
      if (t.startsWith("# ")) return `<h1>${htmlEsc(t.slice(2))}</h1>`
      if (/^[-*•]\s+/.test(t)) return `<li>${htmlEsc(t.replace(/^[-*•]\s+/, ""))}</li>`
      return `<p>${htmlEsc(t)}</p>`
    })
    .join("\n")

  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"/><title>${htmlEsc(title)}</title><style>
    @page { size: A4; margin: 18mm; }
    body { font-family: "Segoe UI", system-ui, sans-serif; color: #171a24; line-height: 1.55; font-size: 11.5pt; }
    header { border-bottom: 2px solid #2563eb; padding-bottom: 10px; margin-bottom: 18px; }
    header h1 { margin: 0; font-size: 20pt; color: #0f172a; }
    header small { color: #64748b; }
    h1 { font-size: 16pt; color: #0f172a; margin: 18px 0 6px; }
    h2 { font-size: 13.5pt; color: #1e3a8a; margin: 14px 0 6px; }
    h3 { font-size: 12pt; color: #334155; margin: 12px 0 4px; }
    p { margin: 0 0 8px; }
    li { margin: 0 0 5px 18px; }
    .sp { height: 6px; }
  </style></head><body><header><h1>${htmlEsc(title || "Documento Kore Studio")}</h1><small>Gerado pelo Kore Studio · ${new Date().toLocaleDateString("pt-BR")}</small></header>${blocks}</body></html>`
}

export function buildPresentationHtml(deck: PresentationDeck): string {
  const p = DECK_THEMES[deck.theme] ?? DECK_THEMES.dark
  const slidesHtml = deck.slides
    .map(
      (s, i) => `<section class="slide">
        <div class="bar"></div>
        <h1>${htmlEsc(s.title)}</h1>
        ${s.subtitle ? `<p class="sub">${htmlEsc(s.subtitle)}</p>` : ""}
        <ul>${s.bullets.map((b) => `<li>${htmlEsc(b)}</li>`).join("")}</ul>
        <footer>${i + 1} / ${deck.slides.length}</footer>
      </section>`,
    )
    .join("\n")
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"/><title>${htmlEsc(deck.title)}</title><style>
    @page { size: 1280px 720px; margin: 0; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: "Segoe UI", system-ui, sans-serif; background: #${p.bg}; color: #${p.fg}; }
    .slide { width: 1280px; height: 720px; padding: 64px 80px; position: relative; page-break-after: always; display: flex; flex-direction: column; background: #${p.bg}; }
    .bar { width: 84px; height: 7px; border-radius: 99px; background: #${p.accent}; margin-bottom: 22px; }
    h1 { margin: 0 0 12px; font-size: 42px; line-height: 1.15; }
    .sub { margin: 0 0 28px; font-size: 22px; color: #${p.muted}; }
    ul { margin: 12px 0 0; padding-left: 26px; font-size: 24px; line-height: 1.55; }
    li { margin-bottom: 14px; }
    footer { position: absolute; right: 64px; bottom: 36px; font-size: 16px; color: #${p.muted}; }
  </style></head><body>${slidesHtml}</body></html>`
}
