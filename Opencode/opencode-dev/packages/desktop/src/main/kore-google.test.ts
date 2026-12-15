import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { googleLogin } from "./kore-google"

const app = { client_id: "123-kore.apps.googleusercontent.com", client_secret: "test" }
for (const [service, scope] of [
  ["google", "gmail.readonly"],
  ["calendar", "calendar.events.readonly"],
  ["youtube", "youtube.readonly"],
] as const)
  test("Google browser redirect with PKCE for " + service, async () => {
    const original = globalThis.fetch
    let challenge = "",
      redirect = ""
    try {
      globalThis.fetch = Object.assign(async (input: RequestInfo | URL, options?: RequestInit) => {
        expect(String(input)).toBe("https://oauth2.googleapis.com/token")
        const body = options?.body as URLSearchParams
        expect(body.get("code")).toBe("verified")
        expect(body.get("redirect_uri")).toBe(redirect)
        expect(createHash("sha256").update(body.get("code_verifier")!).digest("base64url")).toBe(challenge)
        return Response.json({ refresh_token: "refresh", access_token: "access", expires_in: 3600 })
      }, original)
      const grant = await googleLogin(service, app, async (raw) => {
        const url = new URL(raw)
        expect(url.origin).toBe("https://accounts.google.com")
        expect(url.searchParams.has("client_secret")).toBe(false)
        expect(url.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/" + scope)
        challenge = url.searchParams.get("code_challenge")!
        redirect = url.searchParams.get("redirect_uri")!
        expect(new URL(redirect).hostname).toBe("127.0.0.1")
        const invalid = await original(redirect + "?state=invalid&code=bad")
        expect(invalid.status).toBe(400)
        await original(redirect + "?code=verified&state=" + url.searchParams.get("state"))
      })
      expect(grant.refresh).toBe("refresh")
    } finally {
      globalThis.fetch = original
    }
  })
test("Google cancellation closes the callback listener", async () => {
  await expect(
    googleLogin("calendar", app, async (raw) => {
      const q = new URL(raw).searchParams
      await fetch(q.get("redirect_uri") + "?error=access_denied&state=" + q.get("state"))
    }),
  ).rejects.toThrow("Acesso cancelado")
})
