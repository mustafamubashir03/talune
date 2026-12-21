"use client"

/* avoid-ai-design-ignore-file: IM4 (email users have no profile image, so a deterministic generated avatar is intentional) */

import * as React from "react"

import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowDown01Icon,
  Logout01Icon,
} from "@hugeicons/core-free-icons"

import { toast } from "sonner"

import { GoogleIcon } from "@/components/brand/google-icon"
import { authClient } from "@/lib/auth-client"
import { clearQueryCache } from "@/lib/query/cache"
import { signOut } from "@/modules/auth/actions"
import { useAuthSession } from "@/modules/auth/hooks/use-auth-session"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

function AccountAvatar({
  src,
  fallback,
  generated,
  size = "default",
}: {
  src?: string | null
  fallback: string
  generated: boolean
  size?: "default" | "sm" | "lg"
}) {
  return (
    <Avatar size={size}>
      {src ? (
        <AvatarImage
          src={src}
          alt=""
          className={generated ? "dark:invert" : undefined}
        />
      ) : null}
      <AvatarFallback className="font-semibold">{fallback}</AvatarFallback>
    </Avatar>
  )
}

export function UserButton() {
  const { user } = useAuthSession()
  const [signingOut, startTransition] = React.useTransition()
  const [linkingGoogle, setLinkingGoogle] = React.useState(false)

  const name = user?.name?.trim() || "Account"
  const email = user?.email?.trim()
  const initials = React.useMemo(() => {
    const parts = user?.name?.trim().split(/\s+/).slice(0, 2) ?? []

    return (
      parts.map((part) => part.charAt(0).toUpperCase()).join("") || "T"
    )
  }, [user?.name])

  const providedImage = user?.image?.trim()
  const seed = user?.id || user?.email || user?.name || "talune"
  const generatedAvatarUrl = React.useMemo(() => {
    // DiceBear 11 takes transparent backgrounds as an 8-digit hex color.
    const params = new URLSearchParams({
      seed,
      backgroundColor: "00000000",
      scale: "1.1",
    })

    return `https://api.dicebear.com/11.x/notionists-neutral/svg?${params.toString()}`
  }, [seed])

  const avatarSrc = providedImage || generatedAvatarUrl
  const generatedAvatar = !providedImage

  const handleSignOut = React.useCallback(() => {
    startTransition(async () => {
      clearQueryCache()
      await signOut()
    })
  }, [])

  const handleLinkGoogle = React.useCallback(async () => {
    setLinkingGoogle(true)
    try {
      const result = await authClient.linkSocial({
        provider: "google",
        callbackURL: "/",
        errorCallbackURL: "/",
      })
      if (result?.error) {
        toast.error(result.error.message ?? "Google could not be connected.")
        setLinkingGoogle(false)
      } else if (result?.data?.url) {
        window.location.assign(result.data.url)
      }
    } catch {
      toast.error("Google could not be connected. Please try again.")
      setLinkingGoogle(false)
    }
  }, [])

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            aria-label="Open account menu"
            disabled={signingOut}
            className="h-9 gap-2 rounded-full border border-border/70 bg-background/70 px-1 pr-2.5 text-foreground shadow-xs hover:bg-muted/70 aria-expanded:bg-muted/70 dark:hover:bg-muted/50"
          >
            <AccountAvatar
              src={avatarSrc}
              fallback={initials}
              generated={generatedAvatar}
            />
            <span className="hidden max-w-28 truncate text-xs font-medium sm:block">
              {name}
            </span>
            <HugeiconsIcon
              icon={ArrowDown01Icon}
              strokeWidth={1.8}
              aria-hidden="true"
              className="size-3 text-muted-foreground transition-transform group-aria-expanded/button:rotate-180"
            />
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="w-60 max-w-[calc(100vw-2rem)]">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="py-3">
            <div className="flex items-center gap-3">
              <AccountAvatar
                src={avatarSrc}
                fallback={initials}
                generated={generatedAvatar}
                size="lg"
              />
              <div className="grid min-w-0 gap-0.5">
                <span className="truncate text-sm font-medium text-foreground">
                  {name}
                </span>
                {email ? (
                  <span className="truncate text-xs text-muted-foreground">
                    {email}
                  </span>
                ) : null}
              </div>
            </div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={handleLinkGoogle}
            disabled={linkingGoogle}
          >
            <GoogleIcon className="size-4" />
            {linkingGoogle ? "Connecting Google…" : "Connect Google"}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={handleSignOut} disabled={signingOut}>
            <HugeiconsIcon icon={Logout01Icon} strokeWidth={1.8} />
            {signingOut ? "Signing out…" : "Sign out"}
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
