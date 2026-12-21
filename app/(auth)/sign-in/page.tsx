import type { Metadata } from "next"

import { googleAuthEnabled } from "@/lib/auth-providers"
import { SignInForm } from "@/modules/auth/components/auth-form"

export const metadata: Metadata = {
  title: "Sign in",
}

export default function SignInPage() {
  return <SignInForm googleEnabled={googleAuthEnabled()} />
}
