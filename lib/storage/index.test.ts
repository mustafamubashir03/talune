import { afterEach, describe, expect, it, vi } from "vitest"

import { shouldUseLocalStorage } from "./index"

vi.mock("./b2", () => ({
  B2StorageProvider: class {
    id = "backblaze-b2"
  },
}))

const emptyB2 = {
  B2_ENDPOINT: "",
  B2_REGION: "",
  B2_BUCKET: "",
  B2_ACCESS_KEY_ID: "",
  B2_SECRET_ACCESS_KEY: "",
}

function setEnv(values: Record<string, string>) {
  for (const [name, value] of Object.entries({ ...emptyB2, ...values })) {
    vi.stubEnv(name, value)
  }
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("storage provider selection", () => {
  it("never uses the local adapter in production, even with an override", () => {
    setEnv({
      NODE_ENV: "production",
      VERCEL: "1",
      STORAGE_PROVIDER: "local",
    })
    expect(shouldUseLocalStorage()).toBe(false)
  })

  it("keeps local development working without B2 credentials", () => {
    setEnv({
      NODE_ENV: "development",
      VERCEL: "",
      STORAGE_PROVIDER: "",
    })
    expect(shouldUseLocalStorage()).toBe(true)
  })

  it("prefers B2 once credentials exist in development", () => {
    setEnv({
      NODE_ENV: "development",
      VERCEL: "",
      STORAGE_PROVIDER: "",
      B2_ENDPOINT: "https://s3.us-west-004.backblazeb2.com",
      B2_REGION: "us-west-004",
      B2_BUCKET: "talune",
      B2_ACCESS_KEY_ID: "test-id",
      B2_SECRET_ACCESS_KEY: "test-secret",
    })
    expect(shouldUseLocalStorage()).toBe(false)
  })

  it("honors an explicit B2 override", () => {
    setEnv({
      NODE_ENV: "development",
      VERCEL: "",
      STORAGE_PROVIDER: "b2",
    })
    expect(shouldUseLocalStorage()).toBe(false)
  })

  it("fails closed in production without B2 credentials", async () => {
    vi.resetModules()
    setEnv({ NODE_ENV: "production", VERCEL: "1", STORAGE_PROVIDER: "" })
    const { getStorageProvider } = await import("./index")
    await expect(getStorageProvider()).rejects.toThrow("not configured")
  })

  it("selects B2 in production when configured", async () => {
    vi.resetModules()
    setEnv({
      NODE_ENV: "production",
      VERCEL: "1",
      STORAGE_PROVIDER: "",
      B2_ENDPOINT: "https://s3.us-west-004.backblazeb2.com",
      B2_REGION: "us-west-004",
      B2_BUCKET: "talune-test",
      B2_ACCESS_KEY_ID: "test-id",
      B2_SECRET_ACCESS_KEY: "test-secret",
    })
    const { getStorageProvider } = await import("./index")
    expect((await getStorageProvider()).id).toBe("backblaze-b2")
  })
})
