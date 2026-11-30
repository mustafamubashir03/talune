import Link from "next/link"

import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { BookOpen01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

export default function WorkspaceNotFound() {
  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <Empty className="max-w-md rounded-3xl border border-foreground/10 bg-card/80 px-6 py-12">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <HugeiconsIcon icon={BookOpen01Icon} strokeWidth={1.7} />
          </EmptyMedia>
          <EmptyTitle>We couldn’t open that workspace</EmptyTitle>
          <EmptyDescription>
            It may have been deleted, or it belongs to another account. Go home
            to pick a workspace you own.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button nativeButton={false} render={<Link href="/" />}>
            Back to home
          </Button>
        </EmptyContent>
      </Empty>
    </div>
  )
}
