"use client"

/* avoid-ai-design-ignore-file: K3 (glass surfaces are the chosen dashboard language) */

import * as React from "react"
import Link from "next/link"

import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowUpRight01Icon,
  BookOpen01Icon,
  Delete01Icon,
  Edit01Icon,
  MoreVerticalIcon,
  PlusSignIcon,
} from "@hugeicons/core-free-icons"

import { errorMessage } from "@/lib/api/client"
import { useQueryClient } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query/keys"
import { formatRelativeDate, getHost } from "@/lib/format"
import { AmbientField } from "@/components/ambient-field"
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
import { ConfirmDialog } from "@/components/confirm-dialog"
import { toast } from "sonner"
import { sourceApi } from "@/modules/sources/api"
import { SourceFormDialog } from "@/modules/sources/components/source-form-dialog"
import { useAllSources } from "@/modules/sources/hooks"
import type { SourceDto } from "@/modules/sources/types"
import { useWorkspaces } from "@/modules/workspaces/hooks"
import { workspaceApi } from "@/modules/workspaces/api"
import { WorkspaceFormDialog } from "@/modules/workspaces/components/workspace-form-dialog"
import type { WorkspaceDto } from "@/modules/workspaces/types"

type DialogTarget<T> = T | "new" | null

function RowMenu({
  label,
  onEdit,
  onDelete,
}: {
  label: string
  onEdit: () => void
  onDelete: () => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${label}`}>
            <HugeiconsIcon icon={MoreVerticalIcon} strokeWidth={1.8} />
          </Button>
        }
      />
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={onEdit}>
          <HugeiconsIcon icon={Edit01Icon} strokeWidth={1.8} />
          Rename
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onDelete} className="text-destructive">
          <HugeiconsIcon icon={Delete01Icon} strokeWidth={1.8} />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function Stat({
  label,
  value,
  loading,
}: {
  label: string
  value: number
  loading: boolean
}) {
  return (
    <div className="grid gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      {loading ? (
        <Skeleton className="h-6 w-8" />
      ) : (
        <span className="font-heading text-xl font-semibold tabular-nums">
          {value}
        </span>
      )}
    </div>
  )
}

export function WorkspaceOverview() {
  const queryClient = useQueryClient()
  const workspaces = useWorkspaces()
  const sources = useAllSources(workspaces.data.map((workspace) => workspace.id))

  const [workspaceDialog, setWorkspaceDialog] =
    React.useState<DialogTarget<WorkspaceDto>>(null)
  const [sourceDialog, setSourceDialog] = React.useState(false)
  const [deleteWorkspace, setDeleteWorkspace] =
    React.useState<WorkspaceDto | null>(null)
  const [deleteSource, setDeleteSource] = React.useState<SourceDto | null>(null)
  const deleting = false

  function refreshAll() {
    workspaces.refresh()
    sources.refresh()
  }

  function openAddSource() {
    if (workspaces.data.length === 0) setWorkspaceDialog("new")
    else setSourceDialog(true)
  }

  async function handleDeleteWorkspace() {
    if (!deleteWorkspace) return
    const target = deleteWorkspace
    const previous =
      queryClient.getQueryData<WorkspaceDto[]>(queryKeys.workspaces) ?? []

    queryClient.setQueryData<WorkspaceDto[]>(queryKeys.workspaces, (current) =>
      (current ?? []).filter((item) => item.id !== target.id)
    )
    queryClient.removeQueries({
      queryKey: queryKeys.sources.workspace(target.id),
    })
    setDeleteWorkspace(null)

    try {
      await workspaceApi.remove(target.id)
      toast.success("Workspace deleted")
    } catch (cause) {
      queryClient.setQueryData(queryKeys.workspaces, previous)
      toast.error(errorMessage(cause))
    }
  }

  async function handleDeleteSource() {
    if (!deleteSource) return
    const target = deleteSource
    const key = queryKeys.sources.workspace(target.workspaceId)
    const previous = queryClient.getQueryData<SourceDto[]>(key) ?? []

    queryClient.setQueryData<SourceDto[]>(key, (current) =>
      (current ?? []).filter((item) => item.id !== target.id)
    )
    setDeleteSource(null)

    try {
      await sourceApi.remove(target.workspaceId, target.id)
      toast.success("Source deleted")
    } catch (cause) {
      queryClient.setQueryData(key, previous)
      toast.error(errorMessage(cause))
    }
  }

  const loading = workspaces.loading || sources.loading

  return (
    <div className="relative isolate flex min-h-0 flex-1 flex-col overflow-y-auto">
      <AmbientField variant="dashboard" />

      <div className="relative z-10 mx-auto w-full max-w-6xl px-6 py-10 lg:px-10 lg:py-12">
        <header className="grid gap-6 sm:grid-cols-[1fr_auto] sm:items-end">
          <div className="grid max-w-xl gap-3">
            <p className="text-xs font-medium text-muted-foreground">
              {loading
                ? "Your library"
                : workspaces.data.length === 0
                  ? "Step 1 of 2 · Get set up"
                  : "Your library"}
            </p>
            <h1 className="font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
              {loading
                ? "Everything you’re researching, in one place."
                : workspaces.data.length === 0
                  ? "Create a workspace to start."
                  : "Everything you’re researching, in one place."}
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {workspaces.data.length === 0
                ? "A workspace is your notebook: it keeps one topic’s sources, chat, and Studio together. Add sources after you create one."
                : "Add sources to a workspace, ask questions grounded in them, and turn answers into notes and guides."}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {workspaces.data.length === 0 ? (
              <Button onClick={() => setWorkspaceDialog("new")}>
                <HugeiconsIcon icon={PlusSignIcon} strokeWidth={2} />
                Create workspace
              </Button>
            ) : (
              <>
                <Button onClick={openAddSource}>
                  <HugeiconsIcon icon={PlusSignIcon} strokeWidth={2} />
                  Add source
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => setWorkspaceDialog("new")}
                >
                  New workspace
                </Button>
              </>
            )}
          </div>
        </header>

        <div className="mt-8 flex flex-wrap gap-x-10 gap-y-4">
          <Stat label="Workspaces" value={workspaces.data.length} loading={loading} />
          <Stat label="Sources" value={sources.data.length} loading={loading} />
        </div>

        <section className="mt-10 grid gap-6 lg:grid-cols-[1.4fr_1fr]">
          <div className="grid gap-3">
            <div className="grid gap-1 px-1">
              <h2 className="font-heading text-lg font-semibold tracking-tight">
                Your workspaces
              </h2>
              <p className="text-xs text-muted-foreground">
                Each workspace is a notebook for one topic. Open it to chat
                with its sources.
              </p>
            </div>

            {workspaces.error ? (
              <GlassCard className="p-4">
                <div className="grid justify-items-center gap-2 py-8 text-center">
                  <p className="text-xs font-medium">Couldn’t load workspaces</p>
                  <p className="max-w-xs text-[11px] leading-relaxed text-muted-foreground">
                    {workspaces.error}
                  </p>
                  <Button size="sm" onClick={refreshAll}>
                    Try again
                  </Button>
                </div>
              </GlassCard>
            ) : loading ? (
              <div className="grid gap-2 sm:grid-cols-2">
                <Skeleton className="h-20 rounded-2xl" />
                <Skeleton className="h-20 rounded-2xl" />
              </div>
            ) : workspaces.data.length === 0 ? (
              <GlassCard className="p-4">
                <Empty className="rounded-3xl border border-dashed border-foreground/15 bg-muted/30 py-10">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <HugeiconsIcon icon={BookOpen01Icon} strokeWidth={1.7} />
                    </EmptyMedia>
                    <EmptyTitle>Start with a workspace</EmptyTitle>
                    <EmptyDescription>
                      Give this notebook a name you’ll recognize later. Once
                      it’s created, add sources and start asking questions.
                    </EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent>
                    <Button onClick={() => setWorkspaceDialog("new")}>
                      <HugeiconsIcon icon={PlusSignIcon} strokeWidth={2} />
                      Create workspace
                    </Button>
                  </EmptyContent>
                </Empty>
              </GlassCard>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                {workspaces.data.map((workspace) => {
                  const count = sources.data.filter(
                    (source) => source.workspaceId === workspace.id
                  ).length
                  return (
                    <div
                      key={workspace.id}
                      className="group relative flex items-center gap-3 rounded-3xl bg-card/95 px-4 py-4 ring-1 ring-foreground/10 backdrop-blur-xl transition-colors hover:bg-muted/50 dark:bg-card/90"
                    >
                      <span className="absolute inset-y-4 left-0 w-px bg-chart-2/40" />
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
                      <div className="grid min-w-0 flex-1 gap-0.5">
                        <Link
                          href={`/workspace/${workspace.id}`}
                          className="truncate text-sm font-medium hover:underline"
                        >
                          {workspace.title}
                        </Link>
                        <span className="text-[11px] text-muted-foreground">
                          {count} {count === 1 ? "source" : "sources"} · Created{" "}
                          {formatRelativeDate(workspace.createdAt)}
                        </span>
                      </div>
                      <RowMenu
                        label={workspace.title}
                        onEdit={() => setWorkspaceDialog(workspace)}
                        onDelete={() => setDeleteWorkspace(workspace)}
                      />
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          <div className="grid content-start gap-3">
            <div className="grid gap-1 px-1">
              <h2 className="font-heading text-lg font-semibold tracking-tight">
                Recently added
              </h2>
              <p className="text-xs text-muted-foreground">
                Your most recently saved sources. Open one to reach its
                workspace.
              </p>
            </div>

            {sources.error ? (
              <GlassCard className="p-4">
                <div className="grid justify-items-center gap-2 py-8 text-center">
                  <p className="text-xs font-medium">Couldn’t load sources</p>
                  <p className="max-w-xs text-[11px] leading-relaxed text-muted-foreground">
                    {sources.error}
                  </p>
                  <Button size="sm" onClick={refreshAll}>
                    Try again
                  </Button>
                </div>
              </GlassCard>
            ) : loading ? (
              <div className="grid gap-2">
                <Skeleton className="h-18 rounded-3xl" />
                <Skeleton className="h-18 rounded-3xl" />
              </div>
            ) : sources.data.length === 0 ? (
              <GlassCard className="p-4">
                <div className="grid justify-items-center gap-2 py-8 text-center">
                  <p className="text-xs font-medium">No sources yet</p>
                  <p className="max-w-xs text-[11px] leading-relaxed text-muted-foreground">
                    {workspaces.data.length === 0
                      ? "Create a workspace first, then paste text or add a link."
                      : "Paste text or add a link. It will appear here and in its workspace."}
                  </p>
                  <Button size="sm" onClick={openAddSource}>
                    {workspaces.data.length === 0
                      ? "Create workspace"
                      : "Add source"}
                  </Button>
                </div>
              </GlassCard>
            ) : (
              <div className="grid gap-2">
                {sources.data.slice(0, 5).map((source) => {
                  const host = getHost(source.originalUrl)
                  const workspace = workspaces.data.find(
                    (item) => item.id === source.workspaceId
                  )
                  return (
                    <div
                      key={source.id}
                      className="flex items-center gap-1 rounded-3xl bg-card/95 px-2 py-2 ring-1 ring-foreground/10 backdrop-blur-xl transition-colors hover:bg-muted/50 dark:bg-card/90"
                    >
                      <Button
                        variant="ghost"
                        nativeButton={false}
                        render={
                          <Link
                            href={`/workspace/${source.workspaceId}`}
                            aria-label={`Open ${source.title}`}
                          />
                        }
                        className="grid min-w-0 flex-1 grid-cols-[auto_1fr] items-center gap-2.5 px-1.5 py-1 text-left"
                      >
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-chart-2/10 font-heading text-xs font-semibold text-chart-4">
                          {source.title.charAt(0).toUpperCase()}
                        </span>
                        <span className="grid min-w-0 gap-0.5">
                          <span className="truncate text-xs font-medium">
                            {source.title}
                          </span>
                          <span className="truncate text-[11px] text-muted-foreground">
                            {workspace?.title ?? "Workspace"}
                            {host ? ` · ${host}` : ""}
                          </span>
                        </span>
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`Delete ${source.title}`}
                        onClick={() => setDeleteSource(source)}
                      >
                        <HugeiconsIcon icon={Delete01Icon} strokeWidth={1.8} />
                      </Button>
                    </div>
                  )
                })}
                <Button
                  variant="ghost"
                  size="sm"
                  nativeButton={false}
                  render={<Link href="/sources" />}
                >
                  View all sources
                  <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={1.8} />
                </Button>
              </div>
            )}
          </div>
        </section>
      </div>

      <WorkspaceFormDialog
        key={
          workspaceDialog === "new"
            ? "workspace-new"
            : (workspaceDialog?.id ?? "workspace-closed")
        }
        open={workspaceDialog !== null}
        onOpenChange={(open) => {
          if (!open) setWorkspaceDialog(null)
        }}
        workspace={workspaceDialog === "new" ? null : workspaceDialog}
        onSuccess={refreshAll}
      />

      <SourceFormDialog
        key={sourceDialog ? "source-open" : "source-closed"}
        open={sourceDialog}
        onOpenChange={setSourceDialog}
        workspaces={workspaces.data}
        onSuccess={refreshAll}
      />

      <ConfirmDialog
        open={deleteWorkspace !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteWorkspace(null)
        }}
        title={`Delete ${deleteWorkspace?.title ?? "workspace"}?`}
        description="Its sources will be deleted too. This cannot be undone."
        pending={deleting}
        onConfirm={() => void handleDeleteWorkspace()}
      />

      <ConfirmDialog
        open={deleteSource !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteSource(null)
        }}
        title={`Delete ${deleteSource?.title ?? "source"}?`}
        description="This source will be removed from its workspace. This cannot be undone."
        pending={deleting}
        onConfirm={() => void handleDeleteSource()}
      />
    </div>
  )
}


