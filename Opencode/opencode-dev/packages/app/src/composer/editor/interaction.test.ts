import { expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { createStore } from "solid-js/store"
import type { ComposerPersistedState } from "../types"
import { createComposerEditor, shouldHandlePasteAsAttachment } from "./interaction"

test("handles clipboard files, and native images only when the clipboard has no text", () => {
  expect(shouldHandlePasteAsAttachment(clipboard(), false)).toBe(false)
  expect(shouldHandlePasteAsAttachment(clipboard(), true)).toBe(true)
  expect(shouldHandlePasteAsAttachment(clipboard(["text/plain"]), true)).toBe(false)
  expect(shouldHandlePasteAsAttachment(clipboard([], [{ kind: "file" }]), false)).toBe(true)
})

test("pastes rich text as text even when the clipboard also carries a rendered image", () => {
  const image = [{ kind: "file" }]

  expect(shouldHandlePasteAsAttachment(clipboard(["text/plain", "text/html", "text/rtf", "Files"], image), true)).toBe(
    false,
  )
  expect(shouldHandlePasteAsAttachment(clipboard(["text/plain", "text/rtf", "Files"], image), false)).toBe(false)
  expect(shouldHandlePasteAsAttachment(clipboard(["text/html", "Files"], image), false)).toBe(true)
  expect(shouldHandlePasteAsAttachment(clipboard(["text/plain", "text/html", "Files"], image), false)).toBe(true)
  expect(shouldHandlePasteAsAttachment(clipboard(["text/plain", "Files"], image), false)).toBe(true)
})

function clipboard(types: string[] = [], items: Array<{ kind: string }> = []) {
  return { types, items }
}

test("dictation sends once in a blank chat and leaves existing drafts for review", () => {
  createRoot((dispose) => {
    const store = createStore<ComposerPersistedState>({
      prompt: [{ type: "text", content: "", start: 0, end: 0 }],
      cursor: 0,
      context: { items: [] },
    })
    const sent: string[] = []
    const editor = createComposerEditor({
      store,
      commands: () => [],
      context: () => [],
      searchContextFiles: () => [],
      view: {
        submit: {
          stopping: () => false,
          onStop: () => {},
          onSubmit: () => sent.push(store[0].prompt.map((p) => ("content" in p ? p.content : "")).join("")),
        },
      },
    })
    editor.dictate("Olá")
    editor.dictate("mundo")
    expect(sent).toEqual(["Olá"])
    expect(store[0].prompt[0]).toMatchObject({ content: "Olá mundo " })
    dispose()
  })
})
