/** Human-readable message for an OAuth callback error code. */
export function oauthErrorMessage(code?: string | null) {
  if (!code) return null

  switch (code) {
    case "account_not_linked":
      return "An account with this email already exists. Sign in with your password, then choose Connect Google from the account menu."
    case "email_not_verified":
      return "Verify your email before connecting Google."
    case "state_not_found":
      return "That sign-in attempt expired. Please try again."
    case "invalid_code":
      return "Google sign-in could not be completed. Please try again."
    default:
      return "Google sign-in could not be completed. Please try again."
  }
}
