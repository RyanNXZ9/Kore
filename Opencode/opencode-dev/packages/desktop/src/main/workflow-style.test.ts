import { expect, test } from "bun:test"
import { workflowStyle } from "./workflow-style"

const dark = ["#101010","#fafafa","#171717","#222222","#f0f0f0","#757575","#3e3e3e","#65eaca"]
const light = ["#fafafa","#edf1fa","#ffffff","#f3f5fa","#131827","#485474","#c5cdd6","#2451d6"]

test("keeps canvas legible while theme tokens disagree", () => {
  expect(workflowStyle(dark)).toContain("--canvas--color--background:#101010")
  expect(workflowStyle(light)).toContain("--canvas--color--background:#edf1fa")
})

test("chooses contrasting text and leaves semantic states to n8n", () => {
  expect(workflowStyle(dark)).toContain("--text-color--inverse:#000000")
  expect(workflowStyle(light)).toContain("--text-color--inverse:#ffffff")
  for (const palette of [dark,light]) {
    expect(workflowStyle(palette)).not.toMatch(/--(background|text-color)--(success|danger|warning):/)
  }
})
