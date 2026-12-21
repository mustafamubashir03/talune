import { describe, expect, it } from "vitest"

import { googleAuthEnabled, googleProviderConfig } from "./auth-providers"

describe("Google auth configuration", () => {
  it("requires both the client ID and secret", () => {
    expect(googleAuthEnabled({})).toBe(false)
    expect(googleAuthEnabled({ GOOGLE_CLIENT_ID: "id" })).toBe(false)
    expect(googleAuthEnabled({ GOOGLE_CLIENT_SECRET: "secret" })).toBe(false)
    expect(
      googleAuthEnabled({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" })
    ).toBe(true)
  })

  it("ignores empty or whitespace-only values", () => {
    expect(
      googleAuthEnabled({
        GOOGLE_CLIENT_ID: "  ",
        GOOGLE_CLIENT_SECRET: "secret",
      })
    ).toBe(false)
  })

  it("builds exactly one trimmed provider entry", () => {
    expect(googleProviderConfig({})).toBeNull()
    expect(
      googleProviderConfig({
        GOOGLE_CLIENT_ID: " id ",
        GOOGLE_CLIENT_SECRET: " secret ",
      })
    ).toEqual({ clientId: "id", clientSecret: "secret" })
  })
})
