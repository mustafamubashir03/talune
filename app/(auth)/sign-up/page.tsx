import type { Metadata } from "next"

import { googleAuthEnabled } from "@/lib/auth-providers"
import { SignUpForm } from "@/modules/auth/components/auth-form"

export const metadata: Metadata = {
  title: "Sign up",
}

export default function SignUpPage() {
  return <SignUpForm googleEnabled={googleAuthEnabled()} />
}
