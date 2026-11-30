/* avoid-ai-design-ignore-file: C2, L10, K3, C5 (the ambient field and dotted paper pattern are deliberate, token-only surfaces) */

import { cn } from "cn"

export function AmbientField({
  variant = "dashboard",
  className,
}: {
  variant?: "auth" | "dashboard"
  className?: string
}) {
  const isAuth = variant === "auth"

  return (
    <div
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute inset-0 -z-10 overflow-hidden",
        className
      )}
    >
      <div
        className={cn(
          "absolute rounded-full bg-chart-2/10 blur-[72px] dark:bg-chart-2/[0.07]",
          isAuth
            ? "-top-48 -right-40 size-[40rem]"
            : "-top-52 right-[-10rem] size-[34rem]"
        )}
      />
      <div
        className={cn(
          "absolute rounded-full bg-primary/10 blur-[80px] dark:bg-primary/[0.07]",
          isAuth
            ? "top-[26%] -left-48 size-[36rem]"
            : "top-[18%] -left-52 size-[30rem]"
        )}
      />
      <div
        className={cn(
          "absolute rounded-full bg-chart-4/10 blur-[72px] dark:bg-chart-4/[0.06]",
          isAuth
            ? "-bottom-56 left-[18%] size-[38rem]"
            : "-bottom-64 left-[28%] size-[28rem]"
        )}
      />
      <div className="absolute inset-0 bg-[radial-gradient(currentColor_1px,transparent_1px)] [background-size:24px_24px] text-foreground/[0.05] dark:text-foreground/[0.035]" />
    </div>
  )
}

