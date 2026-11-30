import * as React from "react"

import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"

export function StudyLoading({ label }: { label: string }) {
  return (
    <div
      role="status"
      className="grid min-h-72 place-items-center rounded-3xl bg-muted/30 px-6 text-center"
    >
      <div className="grid justify-items-center gap-3">
        <Spinner className="size-5 text-chart-4" />
        <p className="text-[13px] text-muted-foreground">{label}</p>
      </div>
    </div>
  )
}

export function StudyEmpty({
  title,
  description,
  action,
}: {
  title: string
  description: string
  action?: React.ReactNode
}) {
  return (
    <div className="grid min-h-72 place-items-center rounded-3xl bg-muted/25 px-6 py-10 text-center">
      <div className="grid max-w-sm justify-items-center gap-2">
        <p className="font-heading text-base font-semibold tracking-tight">{title}</p>
        <p className="text-[13px] leading-relaxed text-muted-foreground">
          {description}
        </p>
        {action ? <div className="pt-2">{action}</div> : null}
      </div>
    </div>
  )
}

export function StudyMeter({
  value,
  max,
  label,
  className,
}: {
  value: number
  max: number
  label: string
  className?: string
}) {
  const ratio = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0

  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.min(value, max)}
      className={cn("w-full overflow-hidden rounded-full bg-muted", className)}
      style={{
        height: 4,
        backgroundColor: "color-mix(in oklch, var(--muted) 80%, transparent)",
      }}
    >
      <div
        className="h-full w-full rounded-full"
        style={{
          backgroundColor: "var(--chart-4)",
          transform: `scaleX(${ratio})`,
          transformOrigin: "left center",
          transition: "transform 240ms cubic-bezier(0.23,1,0.32,1)",
        }}
      />
    </div>
  )
}

export function StudySegments<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: ReadonlyArray<{ value: T; label: string; hint?: string }>
  value: T
  onChange: (value: T) => void
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1">
      {options.map((option) => (
        <Button
          key={option.value}
          type="button"
          size="xs"
          variant="ghost"
          aria-pressed={option.value === value}
          title={option.hint}
          onClick={() => onChange(option.value)}
          className={
            option.value === value
              ? "bg-muted text-foreground"
              : "text-muted-foreground"
          }
        >
          {option.label}
        </Button>
      ))}
    </div>
  )
}

export function StudyHint({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
      {children}
    </span>
  )
}

export function StudyKey({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground ring-1 ring-foreground/10">
      {children}
    </kbd>
  )
}

