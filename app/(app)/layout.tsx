import * as React from "react"

import AppShell from "@/components/app-shell"
import { AuthGateFallback } from "@/modules/auth/components/auth-gate-fallback"
import { RequireAuth } from "@/modules/auth/components/auth-gate"

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <React.Suspense fallback={<AuthGateFallback />}>
      <RequireAuth>
        <AppShell>{children}</AppShell>
      </RequireAuth>
    </React.Suspense>
  )
}
