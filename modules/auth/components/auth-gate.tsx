import type { ReactNode } from "react"

import { requireAuth, requireUnauth } from "@/modules/auth/actions"

export async function RequireAuth({ children }: { children: ReactNode }) {
  await requireAuth()

  return <>{children}</>
}

export async function RequireUnauth({ children }: { children: ReactNode }) {
  await requireUnauth()

  return <>{children}</>
}
