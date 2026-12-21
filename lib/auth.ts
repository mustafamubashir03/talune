import { betterAuth } from "better-auth"
import { prismaAdapter } from "better-auth/adapters/prisma"
import { nextCookies } from "better-auth/next-js"

import { googleProviderConfig } from "@/lib/auth-providers"
import { prisma } from "@/lib/prisma"

// The canonical origin comes from BETTER_AUTH_URL. Deployment-specific URLs
// are trusted only so Vercel's generated hostnames keep working; previews are
// disabled for this project.
const baseURL =
  process.env.BETTER_AUTH_URL?.trim() ||
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined)

const trustedOrigins = [
  baseURL,
  process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
  process.env.VERCEL_BRANCH_URL
    ? `https://${process.env.VERCEL_BRANCH_URL}`
    : undefined,
  "http://localhost:3000",
].filter((origin): origin is string => Boolean(origin))

const googleProvider = googleProviderConfig()

export const auth = betterAuth({
  ...(baseURL ? { baseURL } : {}),
  trustedOrigins: [...new Set(trustedOrigins)],
  database: prismaAdapter(prisma, {
    provider: "postgresql",
  }),
  emailAndPassword: {
    enabled: true,
  },
  ...(googleProvider ? { socialProviders: { google: googleProvider } } : {}),
  account: {
    accountLinking: {
      enabled: true,
      // Google is the only trusted provider. Implicit linking still requires
      // the local account's email to be verified, preventing account takeover
      // of an unverified email/password row.
      trustedProviders: ["google"],
    },
  },
  plugins: [nextCookies()],
})
