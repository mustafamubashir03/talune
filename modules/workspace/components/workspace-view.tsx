"use client"

/* avoid-ai-design-ignore-file: K3 (the three-panel studio surface is deliberate) */

import * as React from "react"

import { useQuery, useQueryClient } from "@tanstack/react-query"
import { cn } from "cn"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  BookOpen01Icon,
  LayoutThreeColumnIcon,
  LayoutTwoColumnIcon,
  Maximize01Icon,
  Message01Icon,
  PlusSignIcon,
  Refresh01Icon,
  SparklesIcon,
} from "@hugeicons/core-free-icons"
import { usePanelRef } from "react-resizable-panels"

import { AmbientField } from "@/components/ambient-field"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { ConfirmDialog } from "@/components/confirm-dialog"
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable"
import { toast } from "sonner"
import { errorMessage } from "@/lib/api/client"
import type {
  ArtifactGenerationPhase,
  ArtifactItem,
} from "@/lib/artifact-types"
import { queryKeys } from "@/lib/query/keys"
import type {
  ChatCitation,
  ChatGenerationPhase,
  ChatMessageItem,
} from "@/lib/chat-types"
import { sourceStatusLabel } from "@/lib/sources/shared"
import { artifactApi } from "@/modules/artifacts/api"
import { sourceApi } from "@/modules/sources/api"
import { chatApi } from "@/modules/workspaces/api"
import { SourceFormDialog } from "@/modules/sources/components/source-form-dialog"
import { AudioOverviewDialog } from "@/modules/workspace/components/audio-overview-dialog"
import type { SourceDto } from "@/modules/sources/types"
import type { OwnedWorkspace } from "@/modules/workspaces/types"
import {
  artifactTypeByKind,
  createBlankNoteArtifact,
  fromArtifactItem,
  isLocalArtifact,
  loadLocalNotes,
  newId,
  saveLocalNotes,
} from "@/modules/workspace/studio-utils"
import { ArtifactPanel } from "@/modules/workspace/components/artifact-panel"
import { ChatPanel } from "@/modules/workspace/components/chat-panel"
import { SourcePanel } from "@/modules/workspace/components/source-panel"
import {
  ArtifactViewer,
  SourceViewer,
} from "@/modules/workspace/components/studio-viewers"
import type {
  Artifact,
  ArtifactGenerationConfig,
  ArtifactKind,
  ChatMessage,
  PanelMode,
} from "@/modules/workspace/types"

const panelTabs = [
  { value: "sources", label: "Sources", icon: BookOpen01Icon },
  { value: "chat", label: "Chat", icon: Message01Icon },
  { value: "studio", label: "Studio", icon: SparklesIcon },
] as const

type PanelTab = (typeof panelTabs)[number]["value"]

const modes: {
  value: PanelMode
  label: string
  icon: typeof LayoutThreeColumnIcon
}[] = [
  { value: "studio", label: "All panels", icon: LayoutThreeColumnIcon },
  { value: "reading", label: "Read + chat", icon: BookOpen01Icon },
  { value: "writing", label: "Chat + studio", icon: LayoutTwoColumnIcon },
  { value: "focus", label: "Focus chat", icon: Maximize01Icon },
]

const modeVisibility: Record<
  PanelMode,
  { sources: boolean; studio: boolean }
> = {
  studio: { sources: true, studio: true },
  reading: { sources: true, studio: false },
  writing: { sources: false, studio: true },
  focus: { sources: false, studio: false },
}

const mobilePanelByMode: Record<PanelMode, PanelTab> = {
  studio: "chat",
  reading: "sources",
  writing: "studio",
  focus: "chat",
}

function modeFromVisibility(sources: boolean, studio: boolean): PanelMode {
  if (sources && studio) return "studio"
  if (sources) return "reading"
  if (studio) return "writing"
  return "focus"
}

const selectionKey = (workspaceId: string) =>
  `talune:selected-sources:${workspaceId}`

const selectionListeners = new Set<() => void>()

function subscribeSelection(listener: () => void) {
  selectionListeners.add(listener)
  return () => selectionListeners.delete(listener)
}

function readSelectionSnapshot(workspaceId: string) {
  try {
    return window.localStorage.getItem(selectionKey(workspaceId))
  } catch {
    return null
  }
}

function writeSelection(workspaceId: string, ids: Set<string>) {
  try {
    window.localStorage.setItem(
      selectionKey(workspaceId),
      JSON.stringify([...ids])
    )
  } catch {
    // Selection still works for this session if storage is unavailable.
  }

  for (const listener of selectionListeners) listener()
}

function selectedIdsFromSnapshot(snapshot: string | null, readyIds: Set<string>) {
  if (!snapshot) return new Set(readyIds)

  try {
    const parsed: unknown = JSON.parse(snapshot)
    if (!Array.isArray(parsed)) return new Set(readyIds)

    return new Set(
      parsed.filter(
        (id): id is string => typeof id === "string" && readyIds.has(id)
      )
    )
  } catch {
    return new Set(readyIds)
  }
}

function fromStoredMessage(message: ChatMessageItem): ChatMessage {
  const citations = message.citations ?? []
  return {
    id: message.id,
    role: message.role === "USER" ? "user" : "assistant",
    content: message.content,
    sourceIds: [...new Set(citations.map((citation) => citation.sourceId))],
    citations: citations.length > 0 ? citations : undefined,
  }
}

function mergeArtifacts(items: ArtifactItem[], localNotes: Artifact[]) {
  return [...items.map(fromArtifactItem), ...localNotes]
}

/** Remount the viewer after an append so study controls see the new items. */
function artifactRevision(artifact: Artifact | null) {
  if (!artifact) return "artifact-closed"
  const content = artifact.structuredContent
  const count =
    content && "cards" in content
      ? content.cards.length
      : content && "questions" in content
        ? content.questions.length
        : 0
  return `${artifact.id}:${count}`
}

export function WorkspaceView({ workspace }: { workspace: OwnedWorkspace }) {
  const queryClient = useQueryClient()
  const sourcesQuery = useQuery({
    queryKey: queryKeys.sources.workspace(workspace.id),
    queryFn: () => sourceApi.list(workspace.id),
    initialData: workspace.sources,
    refetchInterval: (query) =>
      query.state.data?.some(
        (source) =>
          source.status === "PROCESSING" ||
          source.status === "QUEUED" ||
          source.status === "RATE_LIMITED"
      )
        ? 3000
        : false,
  })
  const sources = sourcesQuery.data ?? workspace.sources
  const readySources = React.useMemo(
    () => sources.filter((source) => source.status === "READY"),
    [sources]
  )
  const readyIds = React.useMemo(
    () => new Set(readySources.map((source) => source.id)),
    [readySources]
  )
  const selectionSnapshot = React.useSyncExternalStore(
    subscribeSelection,
    () => readSelectionSnapshot(workspace.id),
    () => null
  )
  const selectedIds = React.useMemo(
    () => selectedIdsFromSnapshot(selectionSnapshot, readyIds),
    [selectionSnapshot, readyIds]
  )
  const knownReadyIds = React.useRef(new Set(readyIds))

  const [liveMessages, setLiveMessages] = React.useState<ChatMessage[]>([])
  const historyQuery = useQuery({
    queryKey: queryKeys.chat.history(workspace.id),
    queryFn: () => chatApi.history(workspace.id),
  })
  const messages = React.useMemo(() => {
    const persisted = (historyQuery.data ?? []).map(fromStoredMessage)
    if (liveMessages.length === 0) return persisted

    const liveIds = new Set(liveMessages.map((message) => message.id))
    return [
      ...persisted.filter((message) => !liveIds.has(message.id)),
      ...liveMessages,
    ]
  }, [historyQuery.data, liveMessages])
  const historyLoading = historyQuery.isPending
  const historyError = historyQuery.error
    ? errorMessage(historyQuery.error)
    : null

  const artifactsQuery = useQuery({
    queryKey: queryKeys.artifacts.list(workspace.id),
    queryFn: () => artifactApi.list(workspace.id),
  })
  const [localNotes, setLocalNotes] = React.useState(() =>
    loadLocalNotes(workspace.id)
  )
  const artifacts = React.useMemo(
    () => mergeArtifacts(artifactsQuery.data ?? [], localNotes),
    [artifactsQuery.data, localNotes]
  )
  const artifactsLoading = artifactsQuery.isPending
  const artifactsError = artifactsQuery.error
    ? errorMessage(artifactsQuery.error)
    : null

  const [artifactPhase, setArtifactPhase] =
    React.useState<ArtifactGenerationPhase | null>(null)
  const [artifactProgress, setArtifactProgress] = React.useState<{
    completed: number
    total: number
  } | null>(null)
  const [activePanel, setActivePanel] = React.useState<PanelTab>("chat")
  const [sourceDialog, setSourceDialog] = React.useState(false)
  const [audioDialog, setAudioDialog] = React.useState(false)
  const [deleteTarget, setDeleteTarget] = React.useState<SourceDto | null>(null)
  const [deleteArtifactTarget, setDeleteArtifactTarget] =
    React.useState<Artifact | null>(null)
  const [viewerSourceId, setViewerSourceId] = React.useState<string | null>(null)
  const [viewerCitation, setViewerCitation] = React.useState<ChatCitation | null>(
    null
  )
  const [viewerArtifact, setViewerArtifact] = React.useState<Artifact | null>(null)
  const busy = false
  const [isStreaming, setIsStreaming] = React.useState(false)
  const [generationPhase, setGenerationPhase] =
    React.useState<ChatGenerationPhase | null>(null)
  const abortRef = React.useRef<AbortController | null>(null)
  const artifactAbortRef = React.useRef<AbortController | null>(null)
  const sourcesPanelRef = usePanelRef()
  const chatPanelRef = usePanelRef()
  const studioPanelRef = usePanelRef()
  const [panelMode, setPanelMode] = React.useState<PanelMode>("studio")
  const applyingModeRef = React.useRef(false)

  const selectedSources = readySources.filter((source) =>
    selectedIds.has(source.id)
  )
  const viewerSource = React.useMemo(
    () =>
      viewerSourceId
        ? (sources.find((source) => source.id === viewerSourceId) ?? null)
        : null,
    [viewerSourceId, sources]
  )
  React.useEffect(() => {
    const previous = knownReadyIds.current
    const next = new Set(readyIds)
    const added = [...next].filter((id) => !previous.has(id))
    const removed = [...previous].filter((id) => !next.has(id))
    if (added.length === 0 && removed.length === 0) return

    const nextSelection = new Set(
      [...selectedIds].filter((id) => next.has(id))
    )
    for (const id of added) nextSelection.add(id)
    knownReadyIds.current = next
    writeSelection(workspace.id, nextSelection)
  }, [readyIds, selectedIds, workspace.id])

  React.useEffect(
    () => () => {
      abortRef.current?.abort()
      artifactAbortRef.current?.abort()
    },
    []
  )

  function retryHistory() {
    void historyQuery.refetch()
  }

  function retryArtifacts() {
    void artifactsQuery.refetch()
  }

  async function refreshSources() {
    const list = await queryClient.fetchQuery({
      queryKey: queryKeys.sources.workspace(workspace.id),
      queryFn: () => sourceApi.list(workspace.id),
    })
    const previousReadyIds = knownReadyIds.current
    const nextReadyIds = new Set(
      list
        .filter((source) => source.status === "READY")
        .map((source) => source.id)
    )

    const next = new Set(
      [...selectedIds].filter((id) => nextReadyIds.has(id))
    )
    for (const id of nextReadyIds) {
      if (!previousReadyIds.has(id)) next.add(id)
    }

    knownReadyIds.current = nextReadyIds
    writeSelection(workspace.id, next)
    return list
  }

  function toggleSource(id: string) {
    if (!readyIds.has(id)) return

    const next = new Set(selectedIds)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    writeSelection(workspace.id, next)
  }

  /** A drag-to-collapse on Sources/Studio maps back to the nearest preset. */
  function syncModeFromPanels() {
    if (applyingModeRef.current) return

    const sourcesVisible = sourcesPanelRef.current?.isCollapsed() === false
    const studioVisible = studioPanelRef.current?.isCollapsed() === false
    const next = modeFromVisibility(sourcesVisible, studioVisible)
    setPanelMode((current) => (current === next ? current : next))
  }

  function applyMode(next: PanelMode) {
    applyingModeRef.current = true
    const visibility = modeVisibility[next]

    chatPanelRef.current?.expand()
    if (visibility.sources) sourcesPanelRef.current?.expand()
    else sourcesPanelRef.current?.collapse()
    if (visibility.studio) studioPanelRef.current?.expand()
    else studioPanelRef.current?.collapse()

    if (next === "studio") {
      sourcesPanelRef.current?.resize("24%")
      chatPanelRef.current?.resize("46%")
      studioPanelRef.current?.resize("30%")
    } else if (next === "reading") {
      sourcesPanelRef.current?.resize("34%")
      chatPanelRef.current?.resize("66%")
    } else if (next === "writing") {
      chatPanelRef.current?.resize("62%")
      studioPanelRef.current?.resize("38%")
    } else {
      chatPanelRef.current?.resize("100%")
    }

    setPanelMode(next)
    setActivePanel(mobilePanelByMode[next])
    window.setTimeout(() => {
      applyingModeRef.current = false
    }, 50)
  }

  function revealPanel(panel: PanelTab) {
    setActivePanel(panel)
    if (panel === "sources" && !modeVisibility[panelMode].sources) {
      applyMode(modeFromVisibility(true, modeVisibility[panelMode].studio))
    }
    if (panel === "studio" && !modeVisibility[panelMode].studio) {
      applyMode(modeFromVisibility(modeVisibility[panelMode].sources, true))
    }
  }

  /** Restore the intended three-panel default after dragging/collapsing. */
  function resetLayout() {
    applyMode("studio")
  }

  function openArtifact(artifact: Artifact) {
    setViewerArtifact(artifact)
    setViewerSourceId(null)
    setViewerCitation(null)
  }

  async function handleSend(prompt: string) {
    const value = prompt.trim()
    if (!value || isStreaming) return

    const localUserId = newId()
    const assistantId = newId()
    const controller = new AbortController()
    let persistedUser: ChatMessageItem | null = null
    const historyKey = queryKeys.chat.history(workspace.id)
    abortRef.current = controller
    setIsStreaming(true)
    setGenerationPhase("preparing")
    setLiveMessages([
      { id: localUserId, role: "user", content: value, sourceIds: [] },
      { id: assistantId, role: "assistant", content: "", sourceIds: [] },
    ])

    try {
      await chatApi.stream(
        workspace.id,
        { question: value, sourceIds: selectedSources.map((source) => source.id) },
        (event) => {
          if (event.type === "user") {
            persistedUser = event.message
            setLiveMessages((current) =>
              current.map((message) =>
                message.id === localUserId
                  ? { ...message, id: event.message.id }
                  : message
              )
            )
          } else if (event.type === "status") {
            setGenerationPhase(event.phase)
          } else if (event.type === "delta") {
            setLiveMessages((current) =>
              current.map((message) =>
                message.id === assistantId
                  ? { ...message, content: message.content + event.delta }
                  : message
              )
            )
          } else {
            const assistant = event.message
            queryClient.setQueryData<ChatMessageItem[]>(historyKey, (current) => {
              const next = [...(current ?? [])]
              for (const item of [persistedUser, assistant]) {
                if (!item) continue
                const index = next.findIndex((entry) => entry.id === item.id)
                if (index >= 0) next[index] = item
                else next.push(item)
              }
              return next
            })
            setLiveMessages([])
          }
        },
        controller.signal
      )
    } catch (cause) {
      if (controller.signal.aborted) {
        setLiveMessages((current) =>
          current.map((message) =>
            message.id === assistantId && !message.content.trim()
              ? { ...message, content: "Stopped before an answer was generated." }
              : message
          )
        )
      } else {
        setLiveMessages((current) =>
          current.map((message) =>
            message.id === assistantId
              ? {
                  ...message,
                  content:
                    message.content ||
                    "I couldn’t complete that answer. Please try again.",
                }
              : message
          )
        )
        toast.error(errorMessage(cause))
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null
      setIsStreaming(false)
      setGenerationPhase(null)
      void queryClient
        .invalidateQueries({ queryKey: historyKey })
        .then(() => setLiveMessages([]))
    }
  }

  function handleStop() {
    abortRef.current?.abort()
  }

  async function handleClear() {
    if (isStreaming) return

    try {
      await chatApi.clear(workspace.id)
      setLiveMessages([])
      queryClient.setQueryData<ChatMessageItem[]>(
        queryKeys.chat.history(workspace.id),
        []
      )
    } catch (cause) {
      toast.error(errorMessage(cause))
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return
    const target = deleteTarget
    const sourceKey = queryKeys.sources.workspace(workspace.id)
    const previous = queryClient.getQueryData<SourceDto[]>(sourceKey) ?? []

    // Remove from the list and close immediately; the request runs in background.
    queryClient.setQueryData<SourceDto[]>(
      sourceKey,
      (current) => (current ?? []).filter((item) => item.id !== target.id)
    )
    setViewerSourceId(null)
    setViewerCitation(null)
    setDeleteTarget(null)

    try {
      await sourceApi.remove(target.workspaceId, target.id)
      toast.success("Source deleted")
    } catch (cause) {
      queryClient.setQueryData(sourceKey, previous)
      toast.error(errorMessage(cause))
    }
  }

  async function handleRetry(source: SourceDto) {
    const sourceKey = queryKeys.sources.workspace(workspace.id)
    const patch = (updater: (item: SourceDto) => SourceDto) =>
      queryClient.setQueryData<SourceDto[]>(sourceKey, (current) =>
        (current ?? []).map((item) => (item.id === source.id ? updater(item) : item))
      )

    // Show indexing state instantly instead of waiting for the request.
    patch((item) => ({ ...item, status: "PROCESSING", errorMessage: null }))

    try {
      const updated = await sourceApi.retry(source.workspaceId, source.id)
      patch(() => updated)
      toast.success(
        `Source ${sourceStatusLabel(updated.status).toLowerCase()}`
      )
    } catch (cause) {
      patch((item) => ({ ...item, status: "FAILED" }))
      toast.error(errorMessage(cause))
    }
  }

  async function handleArtifact(
    kind: ArtifactKind,
    config: ArtifactGenerationConfig = {}
  ) {
    if (kind === "NOTE") {
      const note = createBlankNoteArtifact()
      setLocalNotes((current) => {
        const next = [note, ...current]
        saveLocalNotes(workspace.id, next)
        return next
      })
      openArtifact(note)
      revealPanel("studio")
      return
    }

    if (kind === "AUDIO_OVERVIEW") {
      setAudioDialog(true)
      return
    }

    if (kind === "VIDEO") {
      toast.error(
        "AI video generation isn’t available yet. No free-tier hosted video provider is configured, and we won’t burn one-time credits on it. It will be added as a practical, clearly-priced provider becomes available."
      )
      return
    }

    const type = artifactTypeByKind[kind]
    if (!type || artifactPhase) return

    if (selectedSources.length === 0) {
      toast.error("Select at least one ready source in Studio first.")
      return
    }

    const controller = new AbortController()
    artifactAbortRef.current = controller
    revealPanel("studio")
    setArtifactPhase("loading-context")
    setArtifactProgress(null)

    try {
      await artifactApi.generate(
        workspace.id,
        {
          type,
          sourceIds: selectedSources.map((source) => source.id),
          itemCount: config.itemCount,
          difficulty: config.difficulty,
          focus: config.focus,
          appendToArtifactId: config.appendToId,
          avoidPrompts: config.avoidPrompts,
        },
        (event) => {
          if (event.type === "status") {
            setArtifactPhase(event.phase)
            return
          }

          if (event.type === "progress") {
            setArtifactProgress({ completed: event.completed, total: event.total })
            return
          }

          if (event.type !== "artifact") return

          queryClient.setQueryData<ArtifactItem[]>(
            queryKeys.artifacts.list(workspace.id),
            (current) => [
              event.artifact,
              ...(current ?? []).filter((item) => item.id !== event.artifact.id),
            ]
          )
          const artifact = fromArtifactItem(event.artifact)
          openArtifact(artifact)
          if (artifact.status === "FAILED") {
            toast.error(
              artifact.errorMessage ?? "We couldn’t create that artifact."
            )
          }
        },
        controller.signal
      )
    } catch (cause) {
      if (controller.signal.aborted) {
        toast("Artifact generation stopped")
      } else {
        toast.error(errorMessage(cause))
      }
    } finally {
      if (artifactAbortRef.current === controller) artifactAbortRef.current = null
      setArtifactPhase(null)
      setArtifactProgress(null)
    }
  }

  function handleStopArtifact() {
    artifactAbortRef.current?.abort()
  }

  function handleSaveNote(updated: Artifact) {
    setLocalNotes((current) => {
      const next = current.map((artifact) =>
        artifact.id === updated.id ? updated : artifact
      )
      saveLocalNotes(workspace.id, next)
      return next
    })
    openArtifact(updated)
  }

  function handleArtifactSaved(updated: Artifact) {
    openArtifact(updated)
    const content = updated.structuredContent
    if (content) {
      queryClient.setQueryData<ArtifactItem[]>(
        queryKeys.artifacts.list(workspace.id),
        (current) =>
          (current ?? []).map((item) =>
            item.id === updated.id ? { ...item, content } : item
          )
      )
    }
  }

  async function handleDeleteArtifact() {
    if (!deleteArtifactTarget) return
    const target = deleteArtifactTarget
    const artifactKey = queryKeys.artifacts.list(workspace.id)
    const previousItems = queryClient.getQueryData<ArtifactItem[]>(artifactKey) ?? []
    const previousNotes = localNotes

    // Optimistic removal across both local notes and persisted artifacts.
    setLocalNotes((current) => {
      const next = current.filter((artifact) => artifact.id !== target.id)
      saveLocalNotes(workspace.id, next)
      return next
    })
    queryClient.setQueryData<ArtifactItem[]>(
      artifactKey,
      (current) => (current ?? []).filter((item) => item.id !== target.id)
    )
    if (viewerArtifact?.id === target.id) setViewerArtifact(null)
    setDeleteArtifactTarget(null)

    if (isLocalArtifact(target)) {
      toast.success("Note deleted")
      return
    }

    try {
      await artifactApi.remove(workspace.id, target.id)
      toast.success("Artifact deleted")
    } catch (cause) {
      queryClient.setQueryData(artifactKey, previousItems)
      setLocalNotes(previousNotes)
      saveLocalNotes(workspace.id, previousNotes)
      toast.error(errorMessage(cause))
    }
  }

  function handleSavedAnswer(message: ChatMessage) {
    const citations =
      (message.citations?.length ?? 0) > 0
        ? message.citations
        : message.sourceIds.map((sourceId, index) => ({
            refId: `S${index + 1}`,
            sourceId,
            sourceTitle:
              sources.find((source) => source.id === sourceId)?.title ??
              "Source unavailable",
            chunkIndex: 0,
            excerpt: "",
          }))

    const artifact: Artifact = {
      id: newId(),
      kind: "NOTE",
      title: "Saved answer",
      content: `# Saved answer\n\n${message.content}`,
      sourceIds: message.sourceIds,
      citations,
      createdAt: new Date().toISOString(),
    }
    setLocalNotes((current) => {
      const next = [artifact, ...current]
      saveLocalNotes(workspace.id, next)
      return next
    })
    openArtifact(artifact)
    revealPanel("studio")
  }

  function openSource(source: SourceDto, citation?: ChatCitation) {
    setViewerArtifact(null)
    setViewerSourceId(source.id)
    setViewerCitation(citation ?? null)
  }

  function openSourceById(sourceId: string) {
    setViewerArtifact(null)
    const source = sources.find((item) => item.id === sourceId)
    if (source) openSource(source)
    else toast.error("That source is no longer in this workspace.")
  }

  function panelCard(className: string, children: React.ReactNode) {
    return (
      <div className={cn(
        "m-2 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-3xl bg-card/70 ring-1 ring-foreground/10 backdrop-blur-xl dark:bg-card/85",
        className
      )}>
        {children}
      </div>
    )
  }

  return (
    <div className="relative isolate flex min-h-0 flex-1 flex-col overflow-hidden">
      <AmbientField variant="dashboard" />

      <div className="relative z-10 flex flex-wrap items-center gap-2 border-b border-foreground/10 px-4 py-2.5">
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h1 className="truncate font-heading text-sm font-semibold">
            {workspace.title}
          </h1>
          <p className="text-[11px] text-muted-foreground">
            {readySources.length} {readySources.length === 1 ? "source" : "sources"} ·
            Grounded workspace
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-0.5 rounded-2xl bg-muted/60 p-0.5 lg:hidden">
            {panelTabs.map((tab) => (
              <Button
                key={tab.value}
                size="sm"
                variant={activePanel === tab.value ? "secondary" : "ghost"}
                aria-label={`Show ${tab.label.toLowerCase()}`}
                onClick={() => setActivePanel(tab.value)}
              >
                <HugeiconsIcon icon={tab.icon} strokeWidth={1.8} />
                {tab.label}
              </Button>
            ))}
          </div>
          <div
            className="hidden items-center gap-0.5 rounded-2xl bg-muted/60 p-0.5 lg:flex"
            role="group"
            aria-label="Workspace layout"
          >
            {modes.map((mode) => (
              <Tooltip key={mode.value}>
                <TooltipTrigger
                  render={
                    <Button
                      size="icon-xs"
                      variant={panelMode === mode.value ? "secondary" : "ghost"}
                      aria-label={mode.label}
                      aria-pressed={panelMode === mode.value}
                      onClick={() => applyMode(mode.value)}
                    />
                  }
                >
                  <HugeiconsIcon icon={mode.icon} strokeWidth={1.8} />
                </TooltipTrigger>
                <TooltipContent>{mode.label}</TooltipContent>
              </Tooltip>
            ))}
          </div>
          <Button
            size="sm"
            variant="ghost"
            className="hidden lg:inline-flex"
            aria-label="Reset panel layout"
            title="Reset panel layout"
            onClick={resetLayout}
          >
            <HugeiconsIcon icon={Refresh01Icon} strokeWidth={1.8} />
          </Button>
          <Button size="sm" onClick={() => setSourceDialog(true)}>
            <HugeiconsIcon icon={PlusSignIcon} strokeWidth={2} />
            Add source
          </Button>
        </div>
      </div>

      <div className="relative z-10 flex min-h-0 flex-1">
        {/* Desktop: three draggable, extendable columns — Sources | Chat | Studio.
             Chat is the largest (flex-1) so the default workspace is readable. */}
        <div className="hidden lg:flex min-h-0 flex-1">
          {/* v4 treats numeric sizes as pixels; percentages restore the intended three-panel proportions. */}
          <ResizablePanelGroup orientation="horizontal" className="h-full w-full">
            <ResizablePanel
              id="sources"
              panelRef={sourcesPanelRef}
              defaultSize="24%"
              minSize="18%"
              maxSize="36%"
              collapsible
              onResize={syncModeFromPanels}
              style={{ overflow: "hidden" }}
              className="min-h-0 flex flex-col"
            >
              {panelCard(
                modeVisibility[panelMode].sources ? "" : "invisible",
                <SourcePanel
                  sources={sources}
                  selectedIds={selectedIds}
                  onToggle={toggleSource}
                  onOpen={openSource}
                  onDelete={setDeleteTarget}
                  onRetry={(source) => void handleRetry(source)}
                  onAdd={() => setSourceDialog(true)}
                />
              )}
            </ResizablePanel>
            <ResizableHandle
              className={cn(
                "w-[2px] shrink-0 cursor-col-resize bg-border/60 transition-colors",
                !modeVisibility[panelMode].sources
                  ? "pointer-events-none opacity-0"
                  : "hover:bg-primary"
              )}
            />
            <ResizablePanel
              id="chat"
              panelRef={chatPanelRef}
              defaultSize="46%"
              minSize="30%"
              style={{ overflow: "hidden" }}
              className="min-h-0 flex flex-col"
            >
              {panelCard(
                "",
                <ChatPanel
                  messages={messages}
                  sources={sources}
                  selectedCount={selectedSources.length}
                  onSend={(prompt) => void handleSend(prompt)}
                  isStreaming={isStreaming}
                  generationPhase={generationPhase}
                  historyLoading={historyLoading}
                  historyError={historyError}
                  onRetryHistory={retryHistory}
                  onStop={handleStop}
                  onClear={() => void handleClear()}
                  onCreateArtifact={handleSavedAnswer}
                  onOpenSource={openSource}
                />
              )}
            </ResizablePanel>
            <ResizableHandle
              className={cn(
                "w-[2px] shrink-0 cursor-col-resize bg-border/60 transition-colors",
                !modeVisibility[panelMode].studio
                  ? "pointer-events-none opacity-0"
                  : "hover:bg-primary"
              )}
            />
            <ResizablePanel
              id="studio"
              panelRef={studioPanelRef}
              defaultSize="30%"
              minSize="24%"
              maxSize="42%"
              collapsible
              onResize={syncModeFromPanels}
              style={{ overflow: "hidden" }}
              className="min-h-0 flex flex-col"
            >
              {panelCard(
                modeVisibility[panelMode].studio ? "" : "invisible",
                <ArtifactPanel
                  sources={selectedSources}
                  artifacts={artifacts}
                  generationPhase={artifactPhase}
                  generationProgress={artifactProgress}
                  loading={artifactsLoading}
                  error={artifactsError}
                  onRetry={retryArtifacts}
                  onStop={handleStopArtifact}
                  onGenerate={(kind, config) => void handleArtifact(kind, config)}
                  onOpen={openArtifact}
                />
              )}
            </ResizablePanel>
          </ResizablePanelGroup>
        </div>

        {/* Mobile: one panel at a time via tabs (unchanged tab behaviour). */}
        <div className="lg:hidden min-h-0 flex-1">
          {activePanel === "sources" && (
            <aside className="w-full min-w-0 shrink-0">
              {panelCard(
                "",
                <SourcePanel
                  sources={sources}
                  selectedIds={selectedIds}
                  onToggle={toggleSource}
                  onOpen={openSource}
                  onDelete={setDeleteTarget}
                  onRetry={(source) => void handleRetry(source)}
                  onAdd={() => setSourceDialog(true)}
                />
              )}
            </aside>
          )}
          {activePanel === "chat" && (
            <main className="w-full min-w-0 flex-1">
              {panelCard(
                "",
                <ChatPanel
                  messages={messages}
                  sources={sources}
                  selectedCount={selectedSources.length}
                  onSend={(prompt) => void handleSend(prompt)}
                  isStreaming={isStreaming}
                  generationPhase={generationPhase}
                  historyLoading={historyLoading}
                  historyError={historyError}
                  onRetryHistory={retryHistory}
                  onStop={handleStop}
                  onClear={() => void handleClear()}
                  onCreateArtifact={handleSavedAnswer}
                  onOpenSource={openSource}
                />
              )}
            </main>
          )}
          {activePanel === "studio" && (
            <aside className="w-full min-w-0 shrink-0">
              {panelCard(
                "",
                <ArtifactPanel
                  sources={selectedSources}
                  artifacts={artifacts}
                  generationPhase={artifactPhase}
                  generationProgress={artifactProgress}
                  loading={artifactsLoading}
                  error={artifactsError}
                  onRetry={retryArtifacts}
                  onStop={handleStopArtifact}
                  onGenerate={(kind, config) => void handleArtifact(kind, config)}
                  onOpen={openArtifact}
                />
              )}
            </aside>
          )}
        </div>
      </div>

      <SourceFormDialog
        key={sourceDialog ? "source-open" : "source-closed"}
        open={sourceDialog}
        onOpenChange={setSourceDialog}
        workspaces={[
          {
            id: workspace.id,
            title: workspace.title,
            createdAt: workspace.createdAt,
            updatedAt: workspace.updatedAt,
          },
        ]}
        defaultWorkspaceId={workspace.id}
        onSuccess={() => void refreshSources()}
      />

      <AudioOverviewDialog
        workspaceId={workspace.id}
        sourceIds={selectedSources.map((source) => source.id)}
        sourceCount={selectedSources.length}
        open={audioDialog}
        onOpenChange={setAudioDialog}
        onCreated={(artifact) => {
          setViewerArtifact(fromArtifactItem(artifact))
          revealPanel("studio")
        }}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
        title={`Delete ${deleteTarget?.title ?? "source"}?`}
        description="This removes the source from the workspace. This cannot be undone."
        pending={busy}
        onConfirm={() => void handleDelete()}
      />

      <SourceViewer
        source={viewerSource}
        citation={viewerCitation}
        onRetry={(source) => void handleRetry(source)}
        onOpenChange={(open) => {
          if (!open) {
            setViewerSourceId(null)
            setViewerCitation(null)
          }
        }}
      />
      <ConfirmDialog
        open={deleteArtifactTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteArtifactTarget(null)
        }}
        title={`Delete ${deleteArtifactTarget?.title ?? "artifact"}?`}
        description="This removes it from Studio. This cannot be undone."
        pending={busy}
        onConfirm={() => void handleDeleteArtifact()}
      />

      <ArtifactViewer
        key={artifactRevision(viewerArtifact)}
        artifact={viewerArtifact}
        workspaceId={workspace.id}
        onOpenSource={openSourceById}
        onSaveNote={handleSaveNote}
        onContentSaved={handleArtifactSaved}
        onDelete={setDeleteArtifactTarget}
        onRetryArtifact={(kind) => void handleArtifact(kind)}
        onOpenChange={(open) => {
          if (!open) setViewerArtifact(null)
        }}
      />
    </div>
  )
}



