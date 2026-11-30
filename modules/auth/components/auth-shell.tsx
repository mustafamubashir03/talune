/* avoid-ai-design-ignore-file: K3 (the layered source-card motif is intentionally translucent) */

import type { ReactNode } from "react"

import { HugeiconsIcon } from "@hugeicons/react"
import { SparklesIcon } from "@hugeicons/core-free-icons"

import { AmbientField } from "@/components/ambient-field"
import { AuthThemeToggle } from "@/modules/auth/components/auth-theme-toggle"

function SourceMotif() {
  return (
    <div className="mt-10 max-w-sm space-y-3" aria-hidden="true">
      {[
        { label: "Field notes", width: "w-2/3", tint: "bg-primary/10 text-chart-4" },
        { label: "Reading list", width: "w-1/2", tint: "bg-chart-2/10 text-chart-4" },
        { label: "Ideas to keep", width: "w-3/5", tint: "bg-chart-4/10 text-chart-4" },
      ].map((item, index) => (
        <div
          key={item.label}
          className="group/motif relative overflow-hidden rounded-2xl bg-card/70 py-3 pr-4 pl-5 shadow-sm shadow-foreground/5 ring-1 ring-foreground/10 backdrop-blur-md dark:shadow-none"
          style={{ transform: `translateX(${index * 12}px)` }}
        >
          <span className="absolute inset-y-2 left-0 w-px bg-foreground/15" />
          <div className="flex items-center gap-3">
            <span
              className={`flex size-7 shrink-0 items-center justify-center rounded-lg ${item.tint}`}
            >
              <HugeiconsIcon icon={SparklesIcon} strokeWidth={1.8} className="size-3.5" />
            </span>
            <div className="min-w-0 flex-1 space-y-1.5">
              <span className={`block h-2 rounded-full bg-foreground/20 ${item.width}`} />
              <span className="block h-1.5 w-full rounded-full bg-foreground/10" />
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}

export default function AuthShell({ children }: { children: ReactNode }) {
  return (
    <main className="relative isolate flex min-h-svh flex-col overflow-hidden bg-background">
      <AmbientField variant="auth" />

      <header className="relative z-10 flex h-16 shrink-0 items-center justify-between px-5 sm:px-8">
        <div className="flex items-center gap-2.5">
          <div className="flex size-8 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-md shadow-primary/20">
            <HugeiconsIcon icon={SparklesIcon} strokeWidth={2} className="size-4" />
          </div>
          <div className="grid">
            <span className="font-heading text-sm font-semibold tracking-tight">
              Talune
            </span>
            <span className="text-[11px] text-muted-foreground">
              Source workspace
            </span>
          </div>
        </div>
        <AuthThemeToggle />
      </header>

      <div className="relative z-10 flex flex-1 items-center justify-center px-4 py-10 sm:px-6 sm:py-14">
        <div className="grid w-full max-w-5xl items-center gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(360px,440px)]">
          <section className="hidden lg:block">
            <p className="text-sm font-medium text-muted-foreground">
              A quieter way to collect
            </p>
            <h1 className="mt-3 max-w-md font-heading text-4xl leading-tight font-semibold tracking-tight text-balance">
              Every source deserves a place to land.
            </h1>
            <p className="mt-4 max-w-sm text-sm leading-relaxed text-muted-foreground">
              Gather links and notes into workspaces you can return to. Talune
              keeps everything together, so you can focus on the thinking.
            </p>
            <SourceMotif />
          </section>

          <div className="w-full">{children}</div>
        </div>
      </div>
    </main>
  )
}
