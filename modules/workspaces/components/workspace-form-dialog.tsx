"use client"

import * as React from "react"

import { errorMessage } from "@/lib/api/client"
import { getQueryClient } from "@/lib/query/cache"
import { queryKeys } from "@/lib/query/keys"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldContent, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "sonner"
import { workspaceApi } from "@/modules/workspaces/api"
import type { WorkspaceDto } from "@/modules/workspaces/types"

export function WorkspaceFormDialog({
  open,
  onOpenChange,
  workspace,
  onSuccess,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspace?: WorkspaceDto | null
  onSuccess: () => void
}) {
  const [title, setTitle] = React.useState(workspace?.title ?? "")
  const [error, setError] = React.useState<string | null>(null)
  const [pending, setPending] = React.useState(false)

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    setError(null)
    setPending(true)

    const queryClient = getQueryClient()
    const key = queryKeys.workspaces
    const previous = queryClient?.getQueryData<WorkspaceDto[]>(key) ?? []
    const now = new Date().toISOString()
    const optimisticId = `optimistic-${Date.now()}`

    queryClient?.setQueryData<WorkspaceDto[]>(key, (current) =>
      workspace
        ? (current ?? []).map((item) =>
            item.id === workspace.id ? { ...item, title: title.trim() } : item
          )
        : [
            ...(current ?? []),
            {
              id: optimisticId,
              title: title.trim(),
              createdAt: now,
              updatedAt: now,
            },
          ]
    )
    onOpenChange(false)

    try {
      if (workspace) {
        const updated = await workspaceApi.update(workspace.id, title)
        queryClient?.setQueryData<WorkspaceDto[]>(key, (current) =>
          (current ?? []).map((item) => (item.id === updated.id ? updated : item))
        )
        toast.success("Workspace renamed")
      } else {
        const created = await workspaceApi.create(title)
        queryClient?.setQueryData<WorkspaceDto[]>(key, (current) =>
          (current ?? []).map((item) =>
            item.id === optimisticId ? created : item
          )
        )
        toast.success("Workspace created")
      }
      onSuccess()
    } catch (cause) {
      queryClient?.setQueryData(key, previous)
      toast.error(errorMessage(cause))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{workspace ? "Rename workspace" : "New workspace"}</DialogTitle>
          <DialogDescription>
            {workspace
              ? "Give this workspace a clearer name."
              : "Keep the sources for one topic or project together here."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="grid gap-4">
          <Field>
            <FieldLabel htmlFor="workspace-title">Workspace name</FieldLabel>
            <FieldContent>
              <Input
                id="workspace-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={100}
                autoFocus
                required
              />
              {error ? <FieldError>{error}</FieldError> : null}
            </FieldContent>
          </Field>

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
              disabled={pending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending || !title.trim()}>
              {pending ? <Spinner /> : null}
              {pending
                ? workspace
                  ? "Saving…"
                  : "Creating…"
                : workspace
                  ? "Save changes"
                  : "Create workspace"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
