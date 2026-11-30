"use client"

import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowUpRight01Icon } from "@hugeicons/core-free-icons"
import { cn } from "cn"

export type Evidence = {
  sourceRefs: string
  sourceTitle: string
  sourceId: string
}

export function EvidenceRef({
  evidence,
  onOpenSource,
}: {
  evidence: Evidence
  onOpenSource?: (sourceId: string) => void
}) {
  const unavailable = !evidence.sourceId || !onOpenSource
  const className =
    "inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 font-medium text-foreground ring-1 ring-primary/35"

  if (unavailable) {
    return (
      <span
        aria-disabled="true"
        title={`${evidence.sourceTitle || evidence.sourceRefs} is no longer available`}
        className={cn(className, "cursor-default opacity-60")}
      >
        {evidence.sourceRefs}
      </span>
    )
  }

  return (
    <button
      type="button"
      title={`Open ${evidence.sourceTitle}`}
      onClick={() => onOpenSource(evidence.sourceId)}
      className={cn(className, "transition-colors hover:bg-muted/70")}
    >
      {evidence.sourceRefs}
      <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={1.8} className="size-2.5" />
    </button>
  )
}
