"use client"

/* avoid-ai-design-ignore-file: K3, K2 (glass and soft index-card surfaces are deliberate) */

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"

import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowUpRight01Icon,
  BookOpen01Icon,
  Delete01Icon,
  Edit01Icon,
  MoreVerticalIcon,
  PlusSignIcon,
  Refresh01Icon,
} from "@hugeicons/core-free-icons"

import { errorMessage } from "@/lib/api/client"
import { formatRelativeDate, getHost } from "@/lib/format"
import { sourceStatusLabel } from "@/lib/sources/shared"
import { AmbientField } from "@/components/ambient-field"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { GlassCard } from "@/components/glass-card"
import { Skeleton } from "@/components/ui/skeleton"
import { toast } from "sonner"
import { sourceApi } from "@/modules/sources/api"
import { SourceFormDialog } from "@/modules/sources/components/source-form-dialog"
import { useAllSources } from "@/modules/sources/hooks"
import type { SourceDto } from "@/modules/sources/types"
import { WorkspaceFormDialog } from "@/modules/workspaces/components/workspace-form-dialog"
import { useWorkspaces } from "@/modules/workspaces/hooks"

type DialogTarget = SourceDto | "new" | null

export function SourceLibrary({ workspaceId }: { workspaceId?: string }) {
  const router = useRouter()
  const workspaces = useWorkspaces()
  const activeFilter = workspaces.data.some(
    (workspace) => workspace.id === workspaceId
  )
    ? workspaceId
    : ""
  const sources = useAllSources(
    activeFilter
      ? [activeFilter]
      : workspaces.data.map((workspace) => workspace.id)
  )

  const [dialog, setDialog] = React.useState<DialogTarget>(null)
  const [workspaceDialog, setWorkspaceDialog] = React.useState(false)
  const [deleteTarget, setDeleteTarget] = React.useState<SourceDto | null>(null)
  const [deleting, setDeleting] = React.useState(false)

  function refresh() {
    sources.refresh()
    workspaces.refresh()
  }

  function changeFilter(id: string) {
    router.replace(id ? `/sources?workspaceId=${encodeURIComponent(id)}` : "/sources", {
      scroll: false,
    })
  }

  function openAddSource() {
    if (workspaces.data.length === 0) setWorkspaceDialog(true)
    else setDialog("new")
  }

  async function handleDelete() {
    if (!deleteTarget) return
    setDeleting(true)

    try {
      await sourceApi.remove(deleteTarget.workspaceId, deleteTarget.id)
      setDeleteTarget(null)
      refresh()
      toast.success("Source deleted")
    } catch (cause) {
      toast.error(errorMessage(cause))
    } finally {
      setDeleting(false)
    }
  }

  async function handleRetry(source: SourceDto) {
    setDeleting(true)

    try {
      const updated = await sourceApi.retry(source.workspaceId, source.id)
      refresh()
      toast.success(
        `Source ${sourceStatusLabel(updated.status).toLowerCase()}`
      )
    } catch (cause) {
      toast.error(errorMessage(cause))
    } finally {
      setDeleting(false)
    }
  }

  const activeWorkspace = workspaces.data.find((item) => item.id === activeFilter)

  return (
    <div className="relative isolate flex min-h-0 flex-1 flex-col overflow-y-auto">
      <AmbientField variant="dashboard" />

      <div className="relative z-10 mx-auto w-full max-w-6xl px-6 py-10 lg:px-10 lg:py-12">
        <header className="flex flex-wrap items-end justify-between gap-5">
          <div className="grid gap-2">
            <p className="text-xs font-medium text-muted-foreground">
              Your library
            </p>
            <h1 className="font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
              Sources
            </h1>
            <p className="max-w-lg text-sm leading-relaxed text-muted-foreground">
              The articles, notes, and links you saved. Open a workspace to use
              them in chat.
            </p>
          </div>

          <Button onClick={openAddSource}>
            <HugeiconsIcon icon={PlusSignIcon} strokeWidth={2} />
            Add source
          </Button>
        </header>

        {workspaces.data.length > 0 ? (
          <div className="mt-7 flex flex-wrap items-center gap-2">
            <Button
              variant={activeFilter ? "ghost" : "secondary"}
              size="sm"
              onClick={() => changeFilter("")}
            >
              All workspaces
            </Button>
            {workspaces.data.slice(0, 6).map((workspace) => (
              <Button
                key={workspace.id}
                variant={activeFilter === workspace.id ? "secondary" : "ghost"}
                size="sm"
                onClick={() => changeFilter(workspace.id)}
              >
                {workspace.title}
              </Button>
            ))}
          </div>
        ) : null}

        <div className="mt-8">
          {workspaces.error || sources.error ? (
            <GlassCard className="p-6">
              <Empty className="rounded-3xl border-foreground/10 bg-muted/30 py-14">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <HugeiconsIcon icon={BookOpen01Icon} strokeWidth={1.7} />
                  </EmptyMedia>
                  <EmptyTitle>Couldn’t load these sources</EmptyTitle>
                  <EmptyDescription>
                    {workspaces.error ?? sources.error}
                  </EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button onClick={refresh}>Try again</Button>
                </EmptyContent>
              </Empty>
            </GlassCard>
          ) : workspaces.loading || sources.loading ? (
            <div className="grid gap-3">
              <Skeleton className="h-20 rounded-3xl" />
              <Skeleton className="h-20 rounded-3xl" />
              <Skeleton className="h-20 rounded-3xl" />
            </div>
          ) : workspaces.data.length === 0 ? (
            <GlassCard className="p-6">
              <Empty className="rounded-3xl border-foreground/10 bg-muted/30 py-14">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <HugeiconsIcon icon={BookOpen01Icon} strokeWidth={1.7} />
                  </EmptyMedia>
                  <EmptyTitle>Create a workspace first</EmptyTitle>
                  <EmptyDescription>
                    Sources live inside a workspace. Make one, then add the
                    things you want to keep together.
                  </EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button onClick={() => setWorkspaceDialog(true)}>
                    <HugeiconsIcon icon={PlusSignIcon} strokeWidth={2} />
                    Create workspace
                  </Button>
                </EmptyContent>
              </Empty>
            </GlassCard>
          ) : sources.data.length === 0 ? (
            <GlassCard className="p-6">
              <Empty className="rounded-3xl border-foreground/10 bg-muted/30 py-14">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <HugeiconsIcon icon={BookOpen01Icon} strokeWidth={1.7} />
                  </EmptyMedia>
                  <EmptyTitle>No sources here yet</EmptyTitle>
                  <EmptyDescription>
                    Add files, a folder, a link, or pasted text. It will show up
                    here and in the workspace.
                  </EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button onClick={openAddSource}>
                    <HugeiconsIcon icon={PlusSignIcon} strokeWidth={2} />
                    Add source
                  </Button>
                </EmptyContent>
              </Empty>
            </GlassCard>
          ) : (
            <div className="grid gap-3">
              {sources.data.map((source) => {
                const host = getHost(source.originalUrl)
                const workspace = workspaces.data.find(
                  (item) => item.id === source.workspaceId
                )
                return (
                  <article
                    key={source.id}
                    className="group relative flex items-center gap-4 overflow-hidden rounded-3xl bg-card/95 px-4 py-4 shadow-md shadow-foreground/5 ring-1 ring-foreground/10 backdrop-blur-xl dark:bg-card/90 dark:shadow-none"
                  >
                    <span className="absolute inset-y-4 left-0 w-px bg-chart-2/40" />
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-chart-2/10 font-heading text-sm font-semibold text-chart-4">
                      {source.title.charAt(0).toUpperCase()}
                    </span>

                    <div className="grid min-w-0 flex-1 gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="truncate text-sm font-medium">{source.title}</h2>
                        {host ? (
                          <span className="text-xs text-muted-foreground">{host}</span>
                        ) : null}
                      </div>
                      <p className="line-clamp-1 text-xs text-muted-foreground">
                        {workspace?.title ?? "Workspace"} ·{" "}
                        {sourceStatusLabel(source.status)}{" "}
                        · Added {formatRelativeDate(source.createdAt)}
                      </p>
                    </div>

                    {workspace ? (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        nativeButton={false}
                        render={
                          <Link
                            href={`/workspace/${workspace.id}`}
                            aria-label={`Open ${workspace.title}`}
                          />
                        }
                      >
                        <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={1.8} />
                      </Button>
                    ) : null}

                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Actions for ${source.title}`}
                          >
                            <HugeiconsIcon icon={MoreVerticalIcon} strokeWidth={1.8} />
                          </Button>
                        }
                      />
                      <DropdownMenuContent align="end">
                        {source.status === "FAILED" ? (
                          <DropdownMenuItem onClick={() => void handleRetry(source)}>
                            <HugeiconsIcon icon={Refresh01Icon} strokeWidth={1.8} />
                            Retry indexing
                          </DropdownMenuItem>
                        ) : null}
                        <DropdownMenuItem onClick={() => setDialog(source)}>
                          <HugeiconsIcon icon={Edit01Icon} strokeWidth={1.8} />
                          Edit source
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() => setDeleteTarget(source)}
                          className="text-destructive"
                        >
                          <HugeiconsIcon icon={Delete01Icon} strokeWidth={1.8} />
                          Delete source
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </article>
                )
              })}
            </div>
          )}
        </div>
      </div>

      <SourceFormDialog
        key={dialog === "new" ? "new" : (dialog?.id ?? "closed")}
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open) setDialog(null)
        }}
        source={dialog === "new" ? null : dialog}
        workspaces={workspaces.data}
        defaultWorkspaceId={activeWorkspace?.id}
        onSuccess={refresh}
      />

      <WorkspaceFormDialog
        open={workspaceDialog}
        onOpenChange={setWorkspaceDialog}
        onSuccess={() => {
          setWorkspaceDialog(false)
          refresh()
        }}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
        title={`Delete ${deleteTarget?.title ?? "source"}?`}
        description="This source will be removed from its workspace. This cannot be undone."
        pending={deleting}
        onConfirm={handleDelete}
      />
    </div>
  )
}
