import type { Metadata } from "next"

import { SignInForm } from "@/modules/auth/components/auth-form"

export const metadata: Metadata = {
  title: "Sign in — Talune",
}

export default function SignInPage() {
  return <SignInForm />
}
