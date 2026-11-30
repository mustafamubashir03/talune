import type { Metadata } from "next"

import { SignUpForm } from "@/modules/auth/components/auth-form"

export const metadata: Metadata = {
  title: "Sign up — Talune",
}

export default function SignUpPage() {
  return <SignUpForm />
}
