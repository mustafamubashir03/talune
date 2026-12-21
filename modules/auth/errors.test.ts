import { describe, expect, it } from "vitest"

import { oauthErrorMessage } from "./errors"

describe("OAuth callback messages", () => {
  it("returns nothing without an error code", () => {
    expect(oauthErrorMessage()).toBeNull()
    expect(oauthErrorMessage(null)).toBeNull()
  })

  it("explains the unverified-account linking block", () => {
    expect(oauthErrorMessage("account_not_linked")).toContain(
      "Sign in with your password"
    )
    expect(oauthErrorMessage("account_not_linked")).toContain("Connect Google")
  })

  it("maps unknown codes to a retry message", () => {
    expect(oauthErrorMessage("something_else")).toBe(
      "Google sign-in could not be completed. Please try again."
    )
  })
})
