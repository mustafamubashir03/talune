/** Google is enabled only when both OAuth credentials are configured. */
export function googleAuthEnabled(
  env: Record<string, string | undefined> = process.env
) {
  return Boolean(
    env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim()
  )
}

/** Single source of the Google provider entry; null keeps it out of the config. */
export function googleProviderConfig(
  env: Record<string, string | undefined> = process.env
) {
  if (!googleAuthEnabled(env)) return null
  return {
    clientId: env.GOOGLE_CLIENT_ID!.trim(),
    clientSecret: env.GOOGLE_CLIENT_SECRET!.trim(),
  }
}
