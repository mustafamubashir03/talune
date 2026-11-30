import { Spinner } from "@/components/ui/spinner"

export function AuthGateFallback() {
  return (
    <div className="flex min-h-svh items-center justify-center bg-background">
      <Spinner className="size-5 text-muted-foreground" />
    </div>
  )
}
