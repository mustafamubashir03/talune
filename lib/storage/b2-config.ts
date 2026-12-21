export type B2Config = {
  endpoint: string
  region: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
}

/**
 * Backblaze B2 exposes an S3-compatible endpoint. Values are read lazily so
 * builds and local development never require production credentials.
 */
export function b2ConfigFromEnv(
  env: Record<string, string | undefined> = process.env
): B2Config | null {
  const endpoint = env.B2_ENDPOINT?.trim()
  const region = env.B2_REGION?.trim()
  const bucket = env.B2_BUCKET?.trim()
  const accessKeyId = env.B2_ACCESS_KEY_ID?.trim()
  const secretAccessKey = env.B2_SECRET_ACCESS_KEY?.trim()

  if (!endpoint || !region || !bucket || !accessKeyId || !secretAccessKey) {
    return null
  }

  return { endpoint, region, bucket, accessKeyId, secretAccessKey }
}

export function isB2Configured(
  env: Record<string, string | undefined> = process.env
) {
  return b2ConfigFromEnv(env) !== null
}

export function requireB2Config(
  env: Record<string, string | undefined> = process.env
): B2Config {
  const config = b2ConfigFromEnv(env)
  if (!config) {
    throw new Error(
      "Object storage is not configured. Set B2_ENDPOINT, B2_REGION, B2_BUCKET, B2_ACCESS_KEY_ID and B2_SECRET_ACCESS_KEY."
    )
  }
  return config
}
