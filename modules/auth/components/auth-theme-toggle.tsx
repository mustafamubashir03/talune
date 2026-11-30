"use client"

import { useTheme } from "next-themes"
import { HugeiconsIcon } from "@hugeicons/react"
import { MoonIcon, Sun01Icon } from "@hugeicons/core-free-icons"

import { Button } from "@/components/ui/button"

export function AuthThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme()

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label="Toggle theme"
      onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
    >
      <HugeiconsIcon
        icon={Sun01Icon}
        strokeWidth={1.8}
        className="hidden dark:block"
      />
      <HugeiconsIcon
        icon={MoonIcon}
        strokeWidth={1.8}
        className="block dark:hidden"
      />
    </Button>
  )
}
