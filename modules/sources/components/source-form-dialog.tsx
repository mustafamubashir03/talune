"use client"

import * as React from "react"

import { HugeiconsIcon } from "@hugeicons/react"
import {
  BookOpen01Icon,
  Delete01Icon,
  File01Icon,
  Folder01Icon,
  Link01Icon,
  Note01Icon,
  AiVideo01Icon,
  Upload01Icon,
} from "@hugeicons/core-free-icons"

import { ApiError, errorMessage } from "@/lib/api/client"
import { FILE_INPUT_ACCEPT, MAX_PASTED_TEXT_LENGTH } from "@/lib/sources/constants"
import {
  isYouTubeUrl,
  parseYouTubeUrl,
  youTubeUrlAt,
} from "@/lib/sources/youtube/url"
import { validateYouTubeInput } from "@/lib/sources/youtube/validate"
import {
  deriveSourceTitle,
  filePath,
  isSupportedFileName,
  normalizeUrl,
} from "@/lib/sources/shared"
import { formatBytes } from "@/lib/format"
import { cn } from "cn"
import { useQueryClient } from "@tanstack/react-query"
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
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Progress, ProgressIndicator, ProgressTrack } from "@/components/ui/progress"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "sonner"
import { sourceApi } from "@/modules/sources/api"
import type {
  SourceDto,
  SourceKind,
  UploadStreamEvent,
} from "@/modules/sources/types"
import type { WorkspaceDto } from "@/modules/workspaces/types"

const sourceTypes = [
  {
    value: "TEXT",
    label: "Pasted text",
    hint: "Notes, articles, or anything you copied.",
    icon: Note01Icon,
  },
  {
    value: "WEBSITE",
    label: "Website",
    hint: "Readable text from a web page.",
    icon: Link01Icon,
  },
  {
    value: "FILE",
    label: "Files or folder",
    hint: "PDF, DOCX, text files, or a whole folder.",
    icon: File01Icon,
  },
  {
    value: "YOUTUBE",
    label: "YouTube",
    hint: "Lectures, tutorials & videos. Adds transcript + timestamps.",
    icon: AiVideo01Icon,
  },
] as const

type UploadFailure = { name: string; message: string }

export function SourceFormDialog({
  open,
  onOpenChange,
  source,
  workspaces,
  defaultWorkspaceId,
  onSuccess,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  source?: SourceDto | null
  workspaces: WorkspaceDto[]
  defaultWorkspaceId?: string
  onSuccess: () => void
}) {
  const fixedWorkspaceId = source?.workspaceId ?? defaultWorkspaceId ?? ""
  const contextWorkspace =
    workspaces.find((workspace) => workspace.id === fixedWorkspaceId) ?? null
  const showWorkspacePicker =
    !source && !defaultWorkspaceId && workspaces.length > 1

  const [workspaceId, setWorkspaceId] = React.useState(
    source?.workspaceId ?? defaultWorkspaceId ?? workspaces[0]?.id ?? ""
  )
  const [title, setTitle] = React.useState(source?.title ?? "")
  const [kind, setKind] = React.useState<SourceKind>(source?.kind ?? "TEXT")
  const [originalUrl, setOriginalUrl] = React.useState(source?.originalUrl ?? "")
  const [extractedText, setExtractedText] = React.useState(
    source?.extractedText ?? ""
  )
  const [files, setFiles] = React.useState<File[]>([])
  const [error, setError] = React.useState<string | null>(null)
  const [pending, setPending] = React.useState(false)
  const [uploading, setUploading] = React.useState(false)
  const [progress, setProgress] = React.useState<{
    current: number
    total: number
    fileName: string | null
    /** Fraction of the in-flight file already transferred. */
    fraction?: number
  } | null>(null)
  const [failures, setFailures] = React.useState<UploadFailure[]>([])
  const [uploadSummary, setUploadSummary] = React.useState<{
    succeeded: number
    failed: number
  } | null>(null)

  const fileInputRef = React.useRef<HTMLInputElement>(null)
  const folderInputRef = React.useRef<HTMLInputElement>(null)
  /** Guards against rapid double-submits before the pending state re-renders. */
  const submittingRef = React.useRef(false)

  const parsedYouTube = React.useMemo(
    () => (kind === "YOUTUBE" ? parseYouTubeUrl(originalUrl) : null),
    [kind, originalUrl]
  )

  const hasDefaultWorkspace =
    defaultWorkspaceId &&
    workspaces.some((workspace) => workspace.id === defaultWorkspaceId)
  const selectedWorkspaceId =
    source?.workspaceId ??
    (hasDefaultWorkspace
      ? defaultWorkspaceId
      : workspaces.some((workspace) => workspace.id === workspaceId)
        ? workspaceId
        : (workspaces[0]?.id ?? ""))
  const resolvedWorkspaceId = selectedWorkspaceId
  const queryClient = useQueryClient()
  const sourceKey = queryKeys.sources.workspace(resolvedWorkspaceId)
  const patchSources = React.useCallback(
    (updater: (current: SourceDto[]) => SourceDto[]) => {
      if (!resolvedWorkspaceId) return
      queryClient.setQueryData<SourceDto[]>(sourceKey, (current) =>
        updater(current ?? [])
      )
    },
    [queryClient, resolvedWorkspaceId, sourceKey]
  )

  const busy = pending || uploading
  const canSubmit =
    !busy &&
    Boolean(resolvedWorkspaceId) &&
    (source
      ? Boolean(title.trim())
      : kind === "TEXT"
        ? Boolean(extractedText.trim())
        : kind === "WEBSITE"
          ? Boolean(originalUrl.trim())
          : kind === "YOUTUBE"
            ? Boolean(parsedYouTube?.videoId)
            : files.length > 0)

  function addFiles(list: FileList | null) {
    if (!list) return

    const incoming = Array.from(list)
    const supported = incoming.filter((file) => isSupportedFileName(file.name))
    const skipped = incoming.length - supported.length

    setFiles((current) => {
      const byPath = new Map(current.map((file) => [filePath(file), file]))
      for (const file of supported) byPath.set(filePath(file), file)
      return Array.from(byPath.values())
    })

    setError(
      skipped > 0
        ? `${skipped} unsupported ${skipped === 1 ? "file was" : "files were"} skipped. Use PDF, DOCX, or a text file.`
        : null
    )
  }

  function removeFile(path: string) {
    setFiles((current) => current.filter((file) => filePath(file) !== path))
  }

  function resetUploadState() {
    setFailures([])
    setUploadSummary(null)
    setProgress(null)
  }

  function handleUrlChange(value: string) {
    setOriginalUrl(value)
    setError(null)
    // Auto-detect YouTube links so pasting a video URL selects the right mode.
    if (!source && !value.trim()) return
    if (!source && isYouTubeUrl(value)) setKind("YOUTUBE")
  }

  function youtubeValidationError(): string | null {
    return validateYouTubeInput(originalUrl).error
  }
  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (!canSubmit || submittingRef.current) return

    if (kind === "YOUTUBE") {
      const message = youtubeValidationError()
      if (message) {
        setError(message)
        return
      }
    }

    submittingRef.current = true
    setError(null)
    resetUploadState()
    setPending(kind !== "FILE")

    const normalizedUrl = kind === "TEXT" ? null : normalizeUrl(originalUrl)

    if (normalizedUrl && kind === "WEBSITE") {
      try {
        new URL(normalizedUrl)
      } catch {
        setError("Enter a valid web address.")
        setPending(false)
        submittingRef.current = false
        return
      }
    }

    try {
      if (source) {
        const optimisticTitle = title.trim()
        const previous = queryClient.getQueryData<SourceDto[]>(sourceKey) ?? []
        patchSources((current) =>
          current.map((item) =>
            item.id === source.id ? { ...item, title: optimisticTitle } : item
          )
        )
        onOpenChange(false)

        try {
          const updated = await sourceApi.update(source.workspaceId, source.id, {
            title: optimisticTitle,
            ...(source.kind === "TEXT" ? { extractedText } : {}),
            ...(source.kind === "WEBSITE" ? { originalUrl: normalizedUrl } : {}),
          })
          patchSources((current) =>
            current.map((item) => (item.id === updated.id ? updated : item))
          )
          if (updated.status === "FAILED") {
            toast.error(
              updated.errorMessage ??
                "Source saved, but indexing failed. Retry it from the source list."
            )
          } else {
            toast.success("Source updated")
          }
          onSuccess()
        } catch (cause) {
          queryClient.setQueryData(sourceKey, previous)
          toast.error(errorMessage(cause))
        }
        return
      }

      if (kind === "FILE") {
        setPending(false)
        setUploading(true)
        const currentFailures: UploadFailure[] = []

        const handleUploadEvent = (uploadEvent: UploadStreamEvent) => {
          if (uploadEvent.type === "received") {
            setProgress({
              current: 0,
              total: uploadEvent.totalFiles,
              fileName: null,
            })
          } else if (uploadEvent.type === "uploading") {
            setProgress({
              current: uploadEvent.index - 1,
              total: uploadEvent.total,
              fileName: uploadEvent.fileName,
              fraction: uploadEvent.percentage / 100,
            })
          } else if (uploadEvent.type === "processing") {
            setProgress({
              current: uploadEvent.index - 1,
              total: uploadEvent.total,
              fileName: uploadEvent.fileName,
            })
          } else if (uploadEvent.type === "source") {
            // Each file appears in the source list as soon as it is parsed,
            // without waiting for the rest of the batch or a refetch.
            patchSources((current) => [
              uploadEvent.source,
              ...current.filter((item) => item.id !== uploadEvent.source.id),
            ])
            setProgress((current) => ({
              current: (current?.current ?? 0) + 1,
              total: current?.total ?? files.length,
              fileName: uploadEvent.source.fileName,
            }))
          } else if (uploadEvent.type === "error") {
            currentFailures.push({
              name: uploadEvent.fileName,
              message: uploadEvent.message,
            })
          } else if (uploadEvent.type === "complete") {
            setUploadSummary({
              succeeded: uploadEvent.succeeded,
              failed: uploadEvent.failed,
            })
          }
        }

        try {
          // Production: bytes go straight from the browser to object storage.
          await sourceApi.uploadDirect(
            resolvedWorkspaceId,
            files,
            handleUploadEvent
          )
        } catch (cause) {
          // Local development without a Blob token keeps the multipart path.
          if (cause instanceof ApiError && cause.code === "storage_not_configured") {
            await sourceApi.upload(
              resolvedWorkspaceId,
              files,
              handleUploadEvent
            )
          } else {
            throw cause
          }
        }

        setFailures(currentFailures)
        onSuccess()

        if (currentFailures.length === 0) {
          toast.success(`${files.length} ${files.length === 1 ? "file" : "files"} added`)
          onOpenChange(false)
        } else {
          toast.error(
            `${currentFailures.length} ${currentFailures.length === 1 ? "file" : "files"} couldn’t be added`
          )
        }
        return
      }

      const sourceTitle = deriveSourceTitle({
        title,
        kind,
        originalUrl,
        extractedText,
      })
      const optimisticId = `optimistic-${Date.now()}`
      const optimisticSource: SourceDto = {
        id: optimisticId,
        workspaceId: resolvedWorkspaceId,
        title: sourceTitle,
        kind,
        originalUrl: normalizedUrl,
        extractedText: kind === "TEXT" ? extractedText : "",
        fileName: null,
        mimeType: null,
        fileSize: null,
        status: "PROCESSING",
        errorMessage: null,
        createdAt: new Date().toISOString(),
      }

      // Show the source immediately; indexing happens on the server.
      patchSources((current) => [optimisticSource, ...current])
      onOpenChange(false)

      try {
        const created = await sourceApi.create(resolvedWorkspaceId, {
          title: sourceTitle,
          kind,
          originalUrl: normalizedUrl,
          extractedText: kind === "TEXT" ? extractedText : "",
        })
        patchSources((current) => [
          created,
          ...current.filter((item) => item.id !== optimisticId),
        ])
        toast.success("Source added")
        onSuccess()
      } catch (cause) {
        patchSources((current) =>
          current.filter((item) => item.id !== optimisticId)
        )
        toast.error(errorMessage(cause))
      }
    } catch (cause) {
      setError(errorMessage(cause))
      toast.error(errorMessage(cause))
    } finally {
      setPending(false)
      setUploading(false)
      submittingRef.current = false
    }
  }

  const progressValue = progress && progress.total > 0
    ? Math.round(
        ((progress.current + (progress.fraction ?? 0)) / progress.total) * 100
      )
    : 0

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader className="pr-8">
          <div className="flex items-start gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary">
              <HugeiconsIcon
                icon={source ? File01Icon : BookOpen01Icon}
                strokeWidth={1.8}
              />
            </span>
            <div className="space-y-1">
              <DialogTitle className="text-lg">
                {source ? "Edit source" : "Add a source"}
              </DialogTitle>
              <DialogDescription>
                {source
                  ? "Update the details TaviBook uses to recognize this source."
                  : "Bring in files, a link, or text. It stays with this workspace."}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <form onSubmit={handleSubmit} noValidate className="grid gap-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/60 bg-muted/30 px-3.5 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-background/70 text-muted-foreground ring-1 ring-border/60">
                <HugeiconsIcon icon={BookOpen01Icon} strokeWidth={1.8} />
              </span>
              <div className="min-w-0">
                <p className="text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">
                  {source ? "Editing in" : "Adding to"}
                </p>
                <p className="truncate text-sm font-medium">
                  {contextWorkspace?.title ??
                    (resolvedWorkspaceId ? "Selected workspace" : "No workspace yet")}
                </p>
              </div>
            </div>

            {showWorkspacePicker ? (
              <Field className="w-full gap-1 sm:w-auto sm:min-w-52">
                <FieldLabel className="sr-only" htmlFor="source-workspace">
                  Workspace
                </FieldLabel>
                <FieldContent>
                  <Select
                    value={selectedWorkspaceId}
                    onValueChange={(value) => setWorkspaceId(value ?? "")}
                    items={workspaces.map((workspace) => ({
                      label: workspace.title,
                      value: workspace.id,
                    }))}
                  >
                    <SelectTrigger id="source-workspace" className="h-9 w-full">
                      <SelectValue placeholder="Choose a workspace" />
                    </SelectTrigger>
                    <SelectContent>
                      {workspaces.map((workspace) => (
                        <SelectItem key={workspace.id} value={workspace.id}>
                          {workspace.title}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FieldContent>
              </Field>
            ) : (
              <span className="rounded-full bg-background/70 px-2.5 py-1 text-[11px] text-muted-foreground ring-1 ring-border/60">
                {resolvedWorkspaceId ? "This workspace only" : "Create a workspace first"}
              </span>
            )}
          </div>

          {!source ? (
            <fieldset className="grid gap-2.5">
              <legend className="px-0.5 text-xs font-medium text-muted-foreground">
                Choose what to add
              </legend>
              <div role="radiogroup" className="grid gap-2 sm:grid-cols-3">
                {sourceTypes.map((option) => {
                  const selected = kind === option.value

                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => {
                        setKind(option.value)
                        setError(null)
                        resetUploadState()
                      }}
                      className={cn(
                        "flex min-h-28 flex-col items-start gap-2 rounded-2xl border p-3 text-left transition-colors",
                        "focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none",
                        selected
                          ? "border-primary/40 bg-primary/10 ring-1 ring-primary/20"
                          : "border-border/70 bg-background/50 hover:bg-accent/60"
                      )}
                    >
                      <span
                        className={cn(
                          "grid size-8 place-items-center rounded-xl transition-colors",
                          selected
                            ? "bg-primary text-primary-foreground"
                            : "bg-muted text-muted-foreground"
                        )}
                      >
                        <HugeiconsIcon icon={option.icon} strokeWidth={1.8} />
                      </span>
                      <span className="text-sm font-medium">{option.label}</span>
                      <span className="text-xs leading-snug text-muted-foreground">
                        {option.hint}
                      </span>
                    </button>
                  )
                })}
              </div>
            </fieldset>
          ) : null}

          <div className="grid gap-4 rounded-2xl border border-border/60 bg-muted/20 p-4">
            {!source && kind === "WEBSITE" ? (
              <Field>
                <FieldLabel htmlFor="source-url">Website link</FieldLabel>
                <FieldContent>
                  <Input
                    id="source-url"
                    type="url"
                    value={originalUrl}
                    onChange={(event) => handleUrlChange(event.target.value)}
                    placeholder="https://example.com/article"
                    autoFocus
                  />
                  <FieldDescription>
                    We read the page’s text and index it with your other sources.
                  </FieldDescription>
                </FieldContent>
              </Field>
            ) : null}

            {!source && kind === "YOUTUBE" ? (
              <Field>
                <FieldLabel htmlFor="youtube-url">YouTube video link</FieldLabel>
                <FieldContent>
                  <Input
                    id="youtube-url"
                    type="url"
                    inputMode="url"
                    autoComplete="url"
                    value={originalUrl}
                    onChange={(event) => handleUrlChange(event.target.value)}
                    placeholder="https://www.youtube.com/watch?v=…"
                    aria-invalid={Boolean(error)}
                    autoFocus
                  />
                  <FieldDescription>
                    Supports youtube.com/watch, youtu.be, Shorts, embed and live
                    links. We add the timestamped transcript when captions are
                    available.
                  </FieldDescription>

                  {parsedYouTube?.videoId ? (
                    <div className="flex items-start gap-3 rounded-2xl border border-border/60 bg-background/60 p-2.5">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`https://i.ytimg.com/vi/${parsedYouTube.videoId}/hqdefault.jpg`}
                        alt="Video thumbnail"
                        className="size-20 shrink-0 rounded-xl object-cover"
                      />
                      <div className="grid min-w-0 gap-1">
                        <span className="truncate text-xs font-medium">
                          Video {parsedYouTube.videoId}
                        </span>
                        <span className="text-[11px] text-muted-foreground">
                          {parsedYouTube.kind === "youtu.be"
                            ? "Short link"
                            : parsedYouTube.kind.charAt(0).toUpperCase() +
                              parsedYouTube.kind.slice(1)}
                          {parsedYouTube.startSeconds != null
                            ? ` · starts at ${parsedYouTube.startSeconds}s`
                            : ""}
                        </span>
                        <a
                          href={
                            youTubeUrlAt(
                              parsedYouTube.videoId,
                              parsedYouTube.startSeconds
                            )
                          }
                          target="_blank"
                          rel="noreferrer"
                          className="text-[11px] text-primary underline underline-offset-2"
                        >
                          Preview video
                        </a>
                      </div>
                    </div>
                  ) : originalUrl.trim() ? (
                    <p className="text-[11px] text-muted-foreground">
                      Paste a link to see a preview.
                    </p>
                  ) : null}
                </FieldContent>
              </Field>
            ) : null}

            {!source && kind === "TEXT" ? (
              <Field>
                <FieldLabel htmlFor="source-text">Text to save</FieldLabel>
                <FieldContent>
                  <Textarea
                    id="source-text"
                    value={extractedText}
                    onChange={(event) => setExtractedText(event.target.value)}
                    maxLength={MAX_PASTED_TEXT_LENGTH}
                    rows={7}
                    className="min-h-40 resize-none"
                    placeholder="Paste an article, notes, or an excerpt you want to keep here."
                    autoFocus
                  />
                  <FieldDescription>
                    We’ll use the first line as the title if you leave the name empty.
                  </FieldDescription>
                </FieldContent>
              </Field>
            ) : null}

            {!source && kind === "FILE" ? (
              <Field>
                <FieldLabel>Choose files</FieldLabel>
                <FieldContent className="grid gap-3">
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept={FILE_INPUT_ACCEPT}
                    className="hidden"
                    onChange={(event) => {
                      addFiles(event.target.files)
                      event.target.value = ""
                    }}
                  />
                  <input
                    ref={folderInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    {...({
                      webkitdirectory: "",
                      directory: "",
                    } as React.InputHTMLAttributes<HTMLInputElement>)}
                    onChange={(event) => {
                      addFiles(event.target.files)
                      event.target.value = ""
                    }}
                  />

                  <div className="grid gap-2 sm:grid-cols-2">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={busy}
                    >
                      <HugeiconsIcon icon={Upload01Icon} strokeWidth={1.8} />
                      Choose files
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => folderInputRef.current?.click()}
                      disabled={busy}
                    >
                      <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.8} />
                      Choose folder
                    </Button>
                  </div>

                  {files.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-foreground/15 px-3 py-6 text-center text-xs leading-relaxed text-muted-foreground">
                      PDF, DOCX, and text files are supported. Each file becomes
                      its own source: up to 20 MB per file, 60 MB per batch.
                    </p>
                  ) : (
                    <ul className="grid max-h-44 gap-1 overflow-y-auto rounded-xl border border-border/60 bg-background/50 p-1.5">
                      {files.map((file) => (
                        <li
                          key={filePath(file)}
                          className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs"
                        >
                          <HugeiconsIcon
                            icon={File01Icon}
                            strokeWidth={1.7}
                            className="size-3.5 shrink-0 text-muted-foreground"
                          />
                          <span className="min-w-0 flex-1 truncate">
                            {filePath(file)}
                          </span>
                          <span className="shrink-0 tabular-nums text-muted-foreground">
                            {formatBytes(file.size)}
                          </span>
                          <Button
                            type="button"
                            size="icon-xs"
                            variant="ghost"
                            aria-label={`Remove ${file.name}`}
                            onClick={() => removeFile(filePath(file))}
                            disabled={busy}
                          >
                            <HugeiconsIcon icon={Delete01Icon} strokeWidth={1.8} />
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <FieldDescription>
                    Folder paths are kept so you can tell similar files apart.
                  </FieldDescription>
                </FieldContent>
              </Field>
            ) : null}

            {source && source.kind !== "TEXT" ? (
              <div className="grid gap-2 rounded-xl bg-background/60 p-3 text-xs">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
                  <span>{source.fileName ?? "Saved source"}</span>
                  {source.fileSize ? (
                    <span className="tabular-nums">{formatBytes(source.fileSize)}</span>
                  ) : null}
                  {source.mimeType ? <span>{source.mimeType}</span> : null}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {source.kind === "FILE"
                    ? "Open the original file to replace its extracted text."
                    : "Change the link below to fetch fresh page text."}
                </p>
              </div>
            ) : null}

            {!source || kind !== "FILE" ? (
              <Field>
                <FieldLabel htmlFor="source-title">
                  Name
                  {!source ? (
                    <span className="font-normal text-muted-foreground">
                      {" "}
                      · optional
                    </span>
                  ) : null}
                </FieldLabel>
                <FieldContent>
                  <Input
                    id="source-title"
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    maxLength={160}
                    required={Boolean(source)}
                    placeholder={
                      kind === "TEXT"
                        ? "e.g. Interview notes with Maya"
                        : kind === "FILE"
                          ? "e.g. Q3 research PDF"
                          : kind === "YOUTUBE"
                            ? "e.g. Lecture 4 — TCP vs UDP"
                            : "e.g. Background on urban gardens"
                    }
                  />
                </FieldContent>
              </Field>
            ) : null}

            {source && (source.kind === "WEBSITE" || source.kind === "YOUTUBE") ? (
              <Field>
                <FieldLabel htmlFor="source-url">
                  {source.kind === "YOUTUBE" ? "Video link" : "Link"}
                </FieldLabel>
                <FieldContent>
                  <Input
                    id="source-url"
                    type="url"
                    value={originalUrl}
                    onChange={(event) => setOriginalUrl(event.target.value)}
                    readOnly={source?.kind === "YOUTUBE"}
                    placeholder="https://"
                  />
                </FieldContent>
              </Field>
            ) : null}

            {(source || kind !== "TEXT") && !(source && kind === "FILE") ? (
              <Field>
                <FieldLabel htmlFor="source-content">
                  {source && source.kind === "TEXT"
                    ? "Saved text"
                    : source
                      ? "Extracted text"
                      : "Notes about this source"}
                </FieldLabel>
                <FieldContent>
                  <Textarea
                    id="source-content"
                    value={extractedText}
                    onChange={
                      source && source.kind === "TEXT"
                        ? (event) => setExtractedText(event.target.value)
                        : undefined
                    }
                    readOnly={Boolean(source && source.kind !== "TEXT")}
                    maxLength={MAX_PASTED_TEXT_LENGTH}
                    rows={source ? 5 : 3}
                    className={cn(
                      source ? undefined : "min-h-20 resize-none",
                      source && source.kind !== "TEXT" ? "text-muted-foreground" : undefined
                    )}
                    placeholder={
                      source && source.kind === "TEXT"
                        ? "The text TaviBook can use from this source."
                        : "Text read from this source appears here."
                    }
                  />
                </FieldContent>
              </Field>
            ) : null}

            {uploading && progress ? (
              <div className="grid gap-2 rounded-xl bg-background/60 p-3" role="status">
                <div className="flex items-center justify-between gap-3 text-xs">
                  <span className="min-w-0 truncate text-muted-foreground">
                    {progress.fileName ?? "Preparing upload"}
                  </span>
                  <span className="shrink-0 tabular-nums">
                    {progress.current}/{progress.total}
                  </span>
                </div>
                <Progress value={progressValue} className="gap-0">
                  <ProgressTrack className="h-1.5">
                    <ProgressIndicator />
                  </ProgressTrack>
                </Progress>
              </div>
            ) : null}

            {uploadSummary ? (
              <p className="text-xs text-muted-foreground" role="status">
                {uploadSummary.succeeded} added · {uploadSummary.failed} couldn’t be read
              </p>
            ) : null}

            {failures.length > 0 ? (
              <ul className="grid gap-1.5 rounded-xl bg-destructive/5 p-3 text-xs text-destructive">
                {failures.map((failure) => (
                  <li key={failure.name}>
                    <span className="font-medium">{failure.name}</span> — {failure.message}
                  </li>
                ))}
              </ul>
            ) : null}

            {error ? <FieldError>{error}</FieldError> : null}
          </div>

          <DialogFooter className="items-center">
            <span className="mr-auto hidden text-xs text-muted-foreground sm:block">
              Sources stay private to the workspace.
            </span>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              {busy ? <Spinner /> : null}
              {uploading
                ? "Uploading…"
                : pending
                  ? source
                    ? "Saving…"
                    : "Adding…"
                  : source
                    ? "Save changes"
                    : kind === "FILE"
                      ? `Upload ${files.length} ${files.length === 1 ? "file" : "files"}`
                      : "Add source"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}



