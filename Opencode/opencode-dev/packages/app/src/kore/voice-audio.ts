export function sentences(text: string) {
  const clean = text
    .replace(/```[\s\S]*?(?:```|$)/g, " O código está no chat. ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/gi, "link no chat")
    .replace(/[*#_\x60]/g, "")
    .replace(/\s+/g, " ")
    .trim()
  const parts: string[] = []
  let buffer = ""
  for (const word of clean.split(" ")) {
    if (buffer && (buffer.length + word.length >= 210 || (buffer.length >= 32 && /[.!?…]$/.test(buffer)))) {
      parts.push(buffer)
      buffer = ""
    }
    buffer += (buffer ? " " : "") + (word.length > 210 ? "[trecho longo no chat]" : word)
  }
  if (buffer) parts.push(buffer)
  return parts
}
