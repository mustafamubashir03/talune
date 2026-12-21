import type { Metadata } from "next"

import { googleAuthEnabled } from "@/lib/auth-providers"
import { SignInForm } from "@/modules/auth/components/auth-form"
import { oauthErrorMessage } from "@/modules/auth/errors"

export const metadata: Metadata = {
  title: "Sign in",
}

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[] }>
}) {
  const params = await searchParams
  const code = Array.isArray(params.error) ? params.error[0] : params.error

  return (
    <SignInForm
      googleEnabled={googleAuthEnabled()}
      initialError={oauthErrorMessage(code)}
    />
  )
}
