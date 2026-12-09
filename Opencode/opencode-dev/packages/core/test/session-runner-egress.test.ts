import { describe, expect, test } from "bun:test"
import { SessionRunnerEgress } from "../src/session/runner/egress.js"

describe("SessionRunnerEgress.normalize64", () => {
  test("reduces an IPv6 address to its /64 prefix", () => {
    expect(SessionRunnerEgress.normalize64("2a09:bac5:84e:37d7::590:9")).toBe("2a09:bac5:84e:37d7::")
    expect(SessionRunnerEgress.normalize64("2A09:BAC5:084E:37D7:1:2:3:4")).toBe("2a09:bac5:84e:37d7::")
    expect(SessionRunnerEgress.normalize64("2606:4700:102::3")).toBe("2606:4700:102:0::")
  })

  test("keeps an IPv4 address whole, since the address is the block", () => {
    expect(SessionRunnerEgress.normalize64("45.186.171.125")).toBe("45.186.171.125")
  })

  test("ignores a zone suffix and rejects what is not an address", () => {
    expect(SessionRunnerEgress.normalize64("fe80::1%eth0")).toBe("fe80:0:0:0::")
    expect(SessionRunnerEgress.normalize64("")).toBe("")
    expect(SessionRunnerEgress.normalize64("not-an-address")).toBe("")
    expect(SessionRunnerEgress.normalize64("1:2:3")).toBe("")
  })

  test("treats two addresses in one /64 as the same block", () => {
    expect(SessionRunnerEgress.normalize64("2a09:bac5:84e:37d7:1::1")).toBe(
      SessionRunnerEgress.normalize64("2a09:bac5:84e:37d7:ffff::9"),
    )
  })
})

describe("SessionRunnerEgress.parseIPv6", () => {
  test("expands a compressed address and an embedded IPv4 tail", () => {
    expect(SessionRunnerEgress.parseIPv6("2a09:bac5:84e:37d7::590:9")).toEqual([
      0x2a09, 0xbac5, 0x84e, 0x37d7, 0, 0, 0x590, 9,
    ])
    expect(SessionRunnerEgress.parseIPv6("::ffff:1.2.3.4")).toEqual([0, 0, 0, 0, 0, 0xffff, 0x0102, 0x0304])
  })

  test("rejects an address without the right number of groups", () => {
    expect(SessionRunnerEgress.parseIPv6("1:2:3:4:5:6:7")).toBeUndefined()
    expect(SessionRunnerEgress.parseIPv6("1:2:3:4:5:6:7:8:9")).toBeUndefined()
    expect(SessionRunnerEgress.parseIPv6("1:2:3:4:5:6:7:8::9")).toBeUndefined()
    expect(SessionRunnerEgress.parseIPv6("127.0.0.1")).toBeUndefined()
  })
})

describe("SessionRunnerEgress.parseTrace", () => {
  test("keeps ip, warp and colo and ignores everything else", () => {
    expect(
      SessionRunnerEgress.parseTrace(
        "fl=1424f79\nh=opencode.ai\nip=2a09:bac5:84e:37d7::590:9\nts=1796768498\nwarp=on\ncolo=GRU\n",
      ),
    ).toEqual({ ip: "2a09:bac5:84e:37d7::590:9", warp: "on", colo: "GRU" })
  })

  test("returns an empty record for a non-trace body", () => {
    expect(SessionRunnerEgress.parseTrace("<html>bad gateway</html>")).toEqual({})
  })
})

describe("SessionRunnerEgress.parseWarpStatus", () => {
  test("reads the JSON status and the mode behind a settings change", () => {
    const output = JSON.stringify({
      status: "Disconnected",
      reason: { SettingsChanged: { current: { operation_mode: { proxy: null } } } },
    })
    expect(SessionRunnerEgress.parseWarpStatus(output)).toEqual({
      connected: false,
      mode: "proxy",
      raw: "Disconnected",
    })
  })

  test("falls back to the plain-text status", () => {
    expect(SessionRunnerEgress.parseWarpStatus("Status update: Connected\nNetwork: healthy")).toEqual({
      connected: true,
      mode: "",
      raw: "Status update: Connected",
    })
    expect(SessionRunnerEgress.parseWarpStatus("Status update: Disconnected\nReason: Settings Changed").connected).toBe(
      false,
    )
  })
})

describe("SessionRunnerEgress.parseWarpSettings", () => {
  test("unwraps the settings object and tolerates surrounding noise", () => {
    const output = 'log line\n{"settings":{"operation_mode":"proxy","proxy_port":40000}}\n'
    expect(SessionRunnerEgress.parseWarpSettings(output)).toEqual({ operation_mode: "proxy", proxy_port: 40000 })
  })

  test("returns undefined when warp-cli did not answer with JSON", () => {
    expect(SessionRunnerEgress.parseWarpSettings("Unable to connect to the WARP service")).toBeUndefined()
  })
})

describe("SessionRunnerEgress.warpArgs", () => {
  test("tries --accept-tos first and the plain command second", () => {
    expect(SessionRunnerEgress.warpArgs("warp-cli.exe", true, ["status"])).toEqual([
      ["warp-cli.exe", "--accept-tos", "status"],
      ["warp-cli.exe", "status"],
    ])
  })

  test("keeps a single attempt when accept-tos is off", () => {
    expect(SessionRunnerEgress.warpArgs("warp-cli.exe", false, ["status"])).toEqual([["warp-cli.exe", "status"]])
  })
})

describe("SessionRunnerEgress.proxyEnv", () => {
  test("sets every spelling and keeps loopback out of the proxy", () => {
    expect(SessionRunnerEgress.proxyEnv("http://127.0.0.1:40000")).toEqual({
      HTTP_PROXY: "http://127.0.0.1:40000",
      HTTPS_PROXY: "http://127.0.0.1:40000",
      http_proxy: "http://127.0.0.1:40000",
      https_proxy: "http://127.0.0.1:40000",
      NO_PROXY: "127.0.0.1,localhost,::1",
      no_proxy: "127.0.0.1,localhost,::1",
    })
  })
})

describe("SessionRunnerEgress.socks5ConnectRequest", () => {
  test("sends a domain name so the proxy resolves it", () => {
    const request = SessionRunnerEgress.socks5ConnectRequest("opencode.ai:443")
    expect([...request.subarray(0, 5)]).toEqual([5, 1, 0, 3, 11])
    expect(request.subarray(5, 16).toString()).toBe("opencode.ai")
    expect([...request.subarray(16)]).toEqual([0x01, 0xbb])
  })

  test("uses the address type that matches the target", () => {
    expect([...SessionRunnerEgress.socks5ConnectRequest("127.0.0.1:40000")]).toEqual([
      5, 1, 0, 1, 127, 0, 0, 1, 0x9c, 0x40,
    ])
    const v6 = SessionRunnerEgress.socks5ConnectRequest("[2a09:bac5:84e:37d7::590:9]:443")
    expect([...v6.subarray(0, 4)]).toEqual([5, 1, 0, 4])
    expect(v6.length).toBe(4 + 16 + 2)
    expect([...v6.subarray(20)]).toEqual([0x01, 0xbb])
  })

  test("rejects a target without a usable port", () => {
    expect(() => SessionRunnerEgress.socks5ConnectRequest("opencode.ai")).toThrow()
    expect(() => SessionRunnerEgress.socks5ConnectRequest("opencode.ai:0")).toThrow()
    expect(() => SessionRunnerEgress.socks5ConnectRequest("opencode.ai:99999")).toThrow()
  })
})