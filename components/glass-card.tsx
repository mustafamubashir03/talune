/* avoid-ai-design-ignore-file: K3, K2 (glass and inset highlights are the chosen quiet-editorial surface language) */

import * as React from "react"
import { cn } from "cn"

import { Card } from "@/components/ui/card"

export function GlassCard({
  className,
  ...props
}: React.ComponentProps<typeof Card>) {
  return (
    <Card
      className={cn(
        "relative isolate overflow-hidden bg-card/95 shadow-lg shadow-foreground/5 ring-1 ring-foreground/10 backdrop-blur-xl after:pointer-events-none after:absolute after:inset-x-5 after:top-0 after:h-px after:bg-foreground/10 after:content-[''] dark:bg-card/90 dark:shadow-none",
        className
      )}
      {...props}
    />
  )
}
