import type { ReactNode } from "react"

import { HugeiconsIcon } from "@hugeicons/react"
import {
  AiVideo01Icon,
  File01Icon,
  Link01Icon,
  Note01Icon,
} from "@hugeicons/core-free-icons"

import { AmbientField } from "@/components/ambient-field"
import {
  TaviBookMonogram,
  TaviBookWordmark,
} from "@/components/brand/tavibook-logo"
import { AuthThemeToggle } from "@/modules/auth/components/auth-theme-toggle"

const indexEntries = [
  { label: "Documents", hint: "PDF, DOCX, text", icon: File01Icon },
  { label: "Links", hint: "Articles and sites", icon: Link01Icon },
  { label: "Lectures", hint: "Video transcripts", icon: AiVideo01Icon },
  { label: "Notes", hint: "Your own thinking", icon: Note01Icon },
] as const

function WorkspaceIndex() {
  return (
    <div className="mt-10 max-w-sm" aria-hidden="true">
      <div className="flex items-baseline justify-between border-b border-foreground/15 pb-2">
        <span className="text-[10px] font-semibold tracking-[0.18em] text-muted-foreground uppercase">
          Workspace index
        </span>
        <span className="font-mono text-[10px] text-muted-foreground">vol. 01</span>
      </div>

      <ul className="divide-y divide-foreground/10">
        {indexEntries.map((entry) => (
          <li key={entry.label} className="flex items-center gap-3 py-3">
            <HugeiconsIcon
              icon={entry.icon}
              strokeWidth={1.6}
              className="size-4 shrink-0 text-muted-foreground"
            />
            <span className="text-sm font-medium">{entry.label}</span>
            <span className="ml-auto text-[11px] text-muted-foreground">
              {entry.hint}
            </span>
          </li>
        ))}
      </ul>

      <p className="mt-4 flex items-center gap-2 text-[10px] tracking-[0.16em] text-muted-foreground uppercase">
        <span>Gather</span>
        <span aria-hidden>·</span>
        <span>Connect</span>
        <span aria-hidden>·</span>
        <span>Return</span>
      </p>
    </div>
  )
}

export default function AuthShell({ children }: { children: ReactNode }) {
  return (
    <main className="relative isolate flex min-h-svh flex-col overflow-hidden bg-background">
      <AmbientField variant="auth" />

      <header className="relative z-10 flex h-16 shrink-0 items-center justify-between px-5 sm:px-8">
        <div className="flex items-center gap-2.5">
          <TaviBookMonogram className="size-8" />
          <div className="grid">
            <TaviBookWordmark className="h-8 w-auto" />
            <span className="text-[11px] text-muted-foreground">
              Knowledge companion
            </span>
          </div>
        </div>
        <AuthThemeToggle />
      </header>

      <div className="relative z-10 flex flex-1 items-center justify-center px-4 py-10 sm:px-6 sm:py-14">
        <div className="grid w-full max-w-5xl items-center gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(360px,440px)]">
          <section className="hidden lg:block">
            <p className="text-[11px] font-semibold tracking-[0.18em] text-muted-foreground uppercase">
              A knowledge companion
            </p>
            <h1 className="mt-4 max-w-md font-heading text-4xl leading-[1.08] font-semibold tracking-tight text-balance">
              Every source deserves a place to land.
            </h1>
            <p className="mt-4 max-w-sm text-sm leading-relaxed text-muted-foreground">
              Bring in a paper, a lecture, a link, or a page of notes. TaviBook
              keeps them together so you can return to the thinking, not the
              filing.
            </p>
            <WorkspaceIndex />
          </section>

          <div className="w-full">{children}</div>
        </div>
      </div>
    </main>
  )
}
