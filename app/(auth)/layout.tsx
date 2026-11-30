import * as React from "react"

import AuthShell from "@/modules/auth/components/auth-shell"
import { AuthGateFallback } from "@/modules/auth/components/auth-gate-fallback"
import { RequireUnauth } from "@/modules/auth/components/auth-gate"

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <React.Suspense fallback={<AuthGateFallback />}>
      <RequireUnauth>
        <AuthShell>{children}</AuthShell>
      </RequireUnauth>
    </React.Suspense>
  )
}
