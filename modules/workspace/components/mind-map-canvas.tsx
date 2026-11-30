"use client"

/* avoid-ai-design-ignore-file: K3 (graph canvas is a deliberate dense surface) */

import * as React from "react"

import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  addEdge,
  useEdgesState,
  useNodesInitialized,
  useNodesState,
  useReactFlow,
  getNodesBounds,
  getViewportForBounds,
  type Connection,
  type Edge,
  type Node,
  type NodeChangeset,
  type EdgeChangeset,
  type NodeProps,
} from "@xyflow/react"
import "@xyflow/react/dist/style.css"
import { toPng, toSvg } from "html-to-image"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Download01Icon,
  File01Icon,
  FocusPointIcon,
  Image01Icon,
  LayoutThreeColumnIcon,
  Link01Icon,
  Maximize01Icon,
  MinusSignIcon,
  MoreVerticalIcon,
  PencilEdit02Icon,
  PlusSignIcon,
  Refresh01Icon,
  TrashIcon,
} from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { cn } from "cn"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { artifactApi } from "@/modules/artifacts/api"
import { errorMessage } from "@/lib/api/client"
import {
  layoutMindMap,
  mindMapNodeSize,
} from "@/lib/ai/artifacts/layout-mind-map"
import {
  hierarchyParentById,
  hiddenNodeIds,
  relatedEdgesFor,
  type MindMapArtifact,
  type MindMapEdge,
  type MindMapEdgeKind,
  type MindMapNode,
  type MindMapNodeKind,
  type ResolvedMindMapNode,
} from "@/lib/ai/artifacts/mind-map"

const KIND_LABELS: Record<MindMapNodeKind, string> = {
  central: "Center",
  branch: "Branch",
  subbranch: "Sub-branch",
  concept: "Concept",
  example: "Example",
}

const EDGE_LABELS: Record<MindMapEdgeKind, string> = {
  hierarchy: "part of",
  related: "related",
  "depends-on": "depends on",
  contrasts: "contrasts",
  causes: "causes",
  "example-of": "example of",
  "part-of": "part of",
}

type RFNodeData = {
  label: string
  kind: MindMapNodeKind
  description?: string
  definition?: string
  example?: string
  sources: { refId: string; sourceId: string; sourceTitle: string }[]
  sourceRefs: string[]
  parentId: string | null
  collapsed?: boolean
  hasChildren: boolean
  hiddenSourceCount?: number
}

type MindMapRFNode = Node<RFNodeData, "mindNode">

function MindMapNodeView({ data, selected }: NodeProps<MindMapRFNode>) {
  const size = mindMapNodeSize(data.kind)
  return (
    <div
      className={cn(
        "mind-node flex h-full w-full flex-col items-center justify-center gap-1 px-2.5 text-center",
        `mind-node-${data.kind}`,
        selected && "selected"
      )}
      style={{ width: size.width, height: size.height }}
    >
      <Handle type="target" position={Position.Left} className="mind-handle" />
      <span className="line-clamp-2 w-full overflow-hidden text-ellipsis leading-snug font-medium">
        {data.label}
      </span>
      {data.sourceRefs.length > 0 ? (
        <span className="text-[9px] leading-none text-muted-foreground">
          {data.sourceRefs.join(" · ")}
        </span>
      ) : null}
      <Handle type="source" position={Position.Right} className="mind-handle" />
    </div>
  )
}

const mindMapNodeTypes = { mindNode: MindMapNodeView }

type Props = {
  workspaceId: string
  artifactId: string
  content: MindMapArtifact
  onOpenSource?: (sourceId: string) => void
  onContentSaved?: (content: MindMapArtifact) => void
}

function toMindMapNode(node: MindMapRFNode, base?: ResolvedMindMapNode): ResolvedMindMapNode {
  return {
    id: node.id,
    label: node.data.label,
    kind: node.data.kind,
    description: node.data.description,
    definition: node.data.definition,
    example: node.data.example,
    sourceRefs: node.data.sourceRefs,
    sources: base?.sources ?? node.data.sources ?? [],
    parentId: node.data.parentId,
    position: { x: node.position.x, y: node.position.y },
    collapsed: node.data.collapsed,
  } as ResolvedMindMapNode
}

export function MindMapCanvas(props: Props) {
  return (
    <ReactFlowProvider>
      <MindMapCanvasInner {...props} />
    </ReactFlowProvider>
  )
}

function MindMapCanvasInner({
  workspaceId,
  artifactId,
  content,
  onOpenSource,
  onContentSaved,
}: Props) {
  const reactFlow = useReactFlow()
  const wrapperRef = React.useRef<HTMLDivElement>(null)
  const originalNodes = React.useRef<Map<string, ResolvedMindMapNode>>(new Map())

  const [artifact, setArtifact] = React.useState<MindMapArtifact>(content)
  const [syncedContent, setSyncedContent] = React.useState(content)
  const [nodes, setNodes, onNodesChange] = useNodesState<MindMapRFNode>([])
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([])
  const [selectedNodeId, setSelectedNodeId] = React.useState<string | null>(null)
  const [selectedEdgeId, setSelectedEdgeId] = React.useState<string | null>(null)
  const [dirty, setDirty] = React.useState(false)
  const [saving, setSaving] = React.useState(false)
  const [expanding, setExpanding] = React.useState(false)
  const [regenerating, setRegenerating] = React.useState(false)
  const [connecting, setConnecting] = React.useState(false)
  const [editingLabel, setEditingLabel] = React.useState(false)
  const [size, setSize] = React.useState<"compact" | "detailed">(content.size ?? "compact")
  /** Keeps the Dagre default as the initial view until the user actually drags nodes. */
  const [customLayout, setCustomLayout] = React.useState(Boolean(content.layoutCustomized))
  const [layoutVersion, setLayoutVersion] = React.useState(0)
  const nodesInitialized = useNodesInitialized()

  // Sync prop changes during render so effects only touch external systems.
  if (content !== syncedContent) {
    setSyncedContent(content)
    setArtifact(content)
    setCustomLayout(Boolean(content.layoutCustomized))
  }

  const selectedNode = nodes.find((node) => node.id === selectedNodeId) ?? null
  const selectedMindNode = artifact.nodes.find((node) => node.id === selectedNodeId) ?? null

  // Build React Flow graph from artifact + persisted layout.
  const rebuild = React.useCallback(
    (map: MindMapArtifact, keepPositions = false) => {
      originalNodes.current = new Map(map.nodes.map((node) => [node.id, node]))

      const parents = hierarchyParentById(map)
      const hiddenSet = hiddenNodeIds(map)
      const visible = map.nodes.filter((node) => !hiddenSet.has(node.id))
      const visibleIds = new Set(visible.map((node) => node.id))

      const childCountByParent = new Map<string, number>()
      for (const parentId of parents.values()) {
        childCountByParent.set(parentId, (childCountByParent.get(parentId) ?? 0) + 1)
      }

      const laidOut = layoutMindMap(
        { nodes: map.nodes, edges: map.edges },
        { preservePositions: keepPositions }
      )
      const posById = new Map(laidOut.map((node) => [node.id, node.position]))

      const rfNodes: MindMapRFNode[] = visible.map((node) => {
        const size = mindMapNodeSize(node.kind)
        return {
          id: node.id,
          type: "mindNode",
          position:
            posById.get(node.id) ??
            node.position ?? { x: 0, y: 0 },
          data: {
            label: node.label,
            kind: node.kind,
            description: node.description,
            definition: node.definition,
            example: node.example,
            sources: node.sources ?? [],
            sourceRefs: node.sourceRefs,
            parentId: parents.get(node.id) ?? null,
            collapsed: node.collapsed,
            hasChildren: (childCountByParent.get(node.id) ?? 0) > 0,
          },
          style: { width: size.width, height: size.height },
          selected: node.id === selectedNodeId,
        }
      })

      const makeHierarchyEdge = (source: string, target: string): Edge => ({
        id: `hierarchy-${source}-${target}`,
        source,
        target,
        type: "smoothstep",
        className: "mind-edge mind-edge-hierarchy",
        data: { kind: "hierarchy" },
      })

      const rfEdges: Edge[] = map.edges
        .filter((edge) => visibleIds.has(edge.source) && visibleIds.has(edge.target))
        .map((edge) => ({
          id: edge.id,
          source: edge.source,
          target: edge.target,
          label: edge.kind === "hierarchy" ? edge.label : (edge.label ?? EDGE_LABELS[edge.kind]),
          type: edge.kind === "hierarchy" ? "smoothstep" : "bezier",
          animated: false,
          className: `mind-edge mind-edge-${edge.kind}`,
          data: { kind: edge.kind },
          labelStyle: { fontSize: 9, fill: "var(--muted-foreground)" },
          labelBgStyle: { fill: "var(--card)", fillOpacity: 0.85 },
        }))

      // A parentId without a matching hierarchy edge must still draw the tree.
      for (const [childId, parentId] of parents) {
        if (!visibleIds.has(childId) || !visibleIds.has(parentId)) continue
        const exists = rfEdges.some(
          (edge) =>
            edge.source === parentId &&
            edge.target === childId &&
            (edge.data as { kind?: string } | undefined)?.kind === "hierarchy"
        )
        if (!exists) rfEdges.push(makeHierarchyEdge(parentId, childId))
      }

      setNodes(rfNodes)
      setEdges(rfEdges)
      setLayoutVersion((version) => version + 1)
    },
    [selectedNodeId, setEdges, setNodes]
  )

  React.useEffect(() => {
    // Default to the layered Dagre layout on open; only restore dragged
    // coordinates once the user has actually customized the layout.
    const frame = window.requestAnimationFrame(() => rebuild(content, customLayout))
    return () => window.cancelAnimationFrame(frame)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content])

  React.useEffect(() => {
    setNodes((current) =>
      current.map((node) => {
        const selected = node.id === selectedNodeId
        return node.selected === selected ? node : { ...node, selected }
      })
    )
  }, [selectedNodeId, setNodes])

  React.useEffect(() => {
    if (!nodesInitialized || nodes.length === 0) return
    const frame = window.requestAnimationFrame(() => {
      void reactFlow.fitView({ padding: 0.15, duration: 200 })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [layoutVersion, nodes.length, nodesInitialized, reactFlow])

  // --- Convert current RF state back to a MindMapArtifact ---------------------
  function currentMindMap(): MindMapArtifact {
    const base = originalNodes.current
    const nodeById = new Map(artifact.nodes.map((n) => [n.id, n]))

    const allNodes: ResolvedMindMapNode[] = nodes.map((node) =>
      toMindMapNode(node, nodeById.get(node.id) ?? base.get(node.id))
    )
    // Keep hidden (collapsed-descendant) nodes.
    const visibleIds = new Set(nodes.map((n) => n.id))
    for (const node of artifact.nodes) {
      if (!visibleIds.has(node.id)) allNodes.push(node)
    }

    const mindEdges: MindMapEdge[] = edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      label: typeof edge.label === "string" ? edge.label : undefined,
      kind: ((edge.data as { kind?: MindMapEdgeKind } | undefined)?.kind ?? "related") as MindMapEdgeKind,
    }))

    return {
      ...artifact,
      nodes: allNodes,
      edges: mindEdges,
      layoutCustomized: customLayout,
    }
  }

  function markDirty() {
    setDirty(true)
  }

  const handleNodesChange = React.useCallback(
    (changes: NodeChangeset<MindMapRFNode>) => {
      onNodesChange(changes)
      const changedLayout = changes.toArray().some(
        (change) =>
          change.type === "remove" ||
          change.type === "replace" ||
          (change.type === "position" && change.dragging === false)
      )
      if (changedLayout) {
        if (changes.toArray().some((c) => c.type === "position" && c.dragging === false)) {
          setCustomLayout(true)
        }
        markDirty()
      }
    },
    [onNodesChange]
  )

  const handleEdgesChange = React.useCallback(
    (changes: EdgeChangeset<Edge>) => {
      onEdgesChange(changes)
      const changedLayout = changes
        .toArray()
        .some((change) => change.type === "remove" || change.type === "replace")
      if (changedLayout) markDirty()
    },
    [onEdgesChange]
  )

  // --- Persistence -----------------------------------------------------------
  async function save() {
    const map = currentMindMap()
    const previous = artifact
    // Apply locally first; the PATCH runs in the background.
    setArtifact(map)
    setDirty(false)
    onContentSaved?.(map)
    setSaving(true)
    try {
      const updated = await artifactApi.update(workspaceId, artifactId, map)
      const next = updated.content as MindMapArtifact
      setArtifact(next)
      onContentSaved?.(next)
    } catch (cause) {
      setArtifact(previous)
      onContentSaved?.(previous)
      setDirty(true)
      toast.error(errorMessage(cause))
    } finally {
      setSaving(false)
    }
  }

  // --- Editing ---------------------------------------------------------------
  function updateSelectedNode(patch: Partial<MindMapNode>) {
    if (!selectedNodeId) return
    setNodes((current) =>
      current.map((node) =>
        node.id === selectedNodeId
          ? {
              ...node,
              data: {
                ...node.data,
                ...(patch.label !== undefined ? { label: patch.label } : {}),
                ...(patch.description !== undefined ? { description: patch.description } : {}),
                ...(patch.definition !== undefined ? { definition: patch.definition } : {}),
                ...(patch.example !== undefined ? { example: patch.example } : {}),
              },
            }
          : node
      )
    )
    setArtifact((current) => ({
      ...current,
      nodes: current.nodes.map((node) =>
        node.id === selectedNodeId ? { ...node, ...patch } : node
      ),
    }))
    markDirty()
  }

  function addConcept() {
    const id = `user-${Date.now().toString(36)}`
    const parentId = selectedNodeId ?? artifact.nodes.find((n) => n.kind === "central")?.id ?? null
    const newNode: ResolvedMindMapNode = {
      id,
      label: "New concept",
      kind: "concept",
      sourceRefs: [],
      sources: [],
      parentId,
    }
    const next: MindMapArtifact = {
      ...artifact,
      nodes: [...artifact.nodes, newNode],
      edges: parentId
        ? [
            ...artifact.edges,
            {
              id: `hierarchy-${parentId}-${id}`,
              source: parentId,
              target: id,
              kind: "hierarchy",
            },
          ]
        : artifact.edges,
    }
    setArtifact(next)
    setCustomLayout(false)
    rebuild(next, false)
    setSelectedNodeId(id)
    setEditingLabel(true)
    markDirty()
  }

  function resetLayout() {
    setCustomLayout(false)
    rebuild(artifact, false)
    markDirty()
  }

  function deleteSelectedNode() {
    if (!selectedNodeId || artifact.nodes.find((node) => node.id === selectedNodeId)?.kind === "central") return
    const target = selectedNodeId
    const parentId = artifact.nodes.find((node) => node.id === target)?.parentId ?? null
    const next: MindMapArtifact = {
      ...artifact,
      nodes: artifact.nodes
        .filter((node) => node.id !== target)
        .map((node) =>
          node.parentId === target ? { ...node, parentId } : node
        ),
      edges: artifact.edges.filter(
        (edge) => edge.source !== target && edge.target !== target
      ),
    }
    setArtifact(next)
    setCustomLayout(false)
    rebuild(next, false)
    setSelectedNodeId(null)
    markDirty()
  }

  function deleteSelectedEdge() {
    if (!selectedEdgeId) return
    const target = edges.find((edge) => edge.id === selectedEdgeId)
    const next: MindMapArtifact = {
      ...artifact,
      nodes:
        target && (target.data as { kind?: MindMapEdgeKind } | undefined)?.kind === "hierarchy"
          ? artifact.nodes.map((node) =>
              node.id === target.target ? { ...node, parentId: null } : node
            )
          : artifact.nodes,
      edges: artifact.edges.filter((edge) => edge.id !== selectedEdgeId),
    }
    setArtifact(next)
    setCustomLayout(false)
    rebuild(next, false)
    markDirty()
    setSelectedEdgeId(null)
  }

  const onConnect = React.useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target || connection.source === connection.target) return
      const id = `related-${connection.source}-${connection.target}-${Date.now().toString(36)}`
      setEdges((current) =>
        addEdge(
          {
            ...connection,
            id,
            type: "bezier",
            className: "mind-edge mind-edge-related",
            data: { kind: "related" },
            label: EDGE_LABELS.related,
            labelStyle: { fontSize: 9, fill: "var(--muted-foreground)" },
            labelBgStyle: { fill: "var(--card)", fillOpacity: 0.85 },
          },
          current
        )
      )
      setArtifact((current) => ({
        ...current,
        edges: [
          ...current.edges,
          {
            id,
            source: connection.source!,
            target: connection.target!,
            kind: "related",
            label: EDGE_LABELS.related,
          },
        ],
      }))
      markDirty()
    },
    [setEdges]
  )

  function toggleCollapse(nodeId: string) {
    const next = {
      ...artifact,
      nodes: artifact.nodes.map((node) =>
        node.id === nodeId ? { ...node, collapsed: !node.collapsed } : node
      ),
    }
    setArtifact(next)
    setCustomLayout(false)
    rebuild(next, false)
    markDirty()
  }

  // --- Expand selected node --------------------------------------------------
  async function expandSelectedNode() {
    if (!selectedNodeId) return
    setExpanding(true)
    try {
      const updated = await artifactApi.expandMindMapNode(workspaceId, artifactId, selectedNodeId)
      const next = updated.content as MindMapArtifact
      setArtifact(next)
      setCustomLayout(false)
      rebuild(next, false)
      onContentSaved?.(next)
      toast.success("Branch expanded")
    } catch (cause) {
      toast.error(errorMessage(cause))
    } finally {
      setExpanding(false)
    }
  }

  async function regenerate(nextSize: "compact" | "detailed" = size) {
    setSize(nextSize)
    setRegenerating(true)
    try {
      const updated = await artifactApi.regenerateMindMap(workspaceId, artifactId, { mindMapSize: nextSize })
      const next = updated.content as MindMapArtifact
      setArtifact(next)
      rebuild(next)
      onContentSaved?.(next)
      setDirty(false)
      toast.success("Mind map regenerated")
    } catch (cause) {
      toast.error(errorMessage(cause))
    } finally {
      setRegenerating(false)
    }
  }

  // --- Export ----------------------------------------------------------------
  async function exportImage(format: "png" | "svg") {
    const el = wrapperRef.current?.querySelector<HTMLElement>(".react-flow__viewport")
    if (!el) return
    const bounds = getNodesBounds(nodes)
    const width = 1600
    const height = 1000
    const viewport = getViewportForBounds(bounds, width, height, 0.5, 2, 0.1)
    const options = {
      backgroundColor: "#ffffff",
      width,
      height,
      pixelRatio: 2,
      style: {
        width: `${width}px`,
        height: `${height}px`,
        transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
      },
    }
    try {
      const dataUrl = format === "png" ? await toPng(el, options) : await toSvg(el, options)
      downloadDataUrl(dataUrl, `mind-map-${artifactId}.${format}`)
    } catch (cause) {
      toast.error(errorMessage(cause))
    }
  }

  function exportJson() {
    const json = JSON.stringify(currentMindMap(), null, 2)
    const blob = new Blob([json], { type: "application/json" })
    const url = URL.createObjectURL(blob)
    downloadDataUrl(url, `mind-map-${artifactId}.json`)
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  async function copyShare() {
    try {
      const json = JSON.stringify(currentMindMap(), null, 2)
      await navigator.clipboard.writeText(json)
      toast.success("Mind map JSON copied")
    } catch {
      toast.error("Couldn’t copy to clipboard")
    }
  }

  const related = selectedNodeId ? relatedEdgesFor(artifact, selectedNodeId) : []

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-foreground/10 bg-card/80 px-2 py-1.5">
        <Button size="sm" variant="secondary" onClick={addConcept}>
          <HugeiconsIcon icon={PlusSignIcon} strokeWidth={1.8} />
          Add concept
        </Button>
        <ToolbarButton
          label={connecting ? "Cancel link" : "Create relationship"}
          icon={Link01Icon}
          onClick={() => setConnecting((v) => !v)}
          active={connecting}
        />
        <ToolbarButton
          label="Expand selected node"
          icon={FocusPointIcon}
          onClick={() => void expandSelectedNode()}
          disabled={!selectedNodeId || expanding}
        />
        <ToolbarButton
          label="Delete selected concept"
          icon={TrashIcon}
          onClick={deleteSelectedNode}
          disabled={!selectedNodeId}
        />
        <ToolbarButton
          label="Delete selected relationship"
          icon={MinusSignIcon}
          onClick={deleteSelectedEdge}
          disabled={!selectedEdgeId}
        />
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="More mind map options"
                title="More mind map options"
              />
            }
          >
            <HugeiconsIcon icon={MoreVerticalIcon} strokeWidth={1.8} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={resetLayout}>
              <HugeiconsIcon icon={LayoutThreeColumnIcon} strokeWidth={1.8} />
              Reset to default layout
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => reactFlow.fitView({ padding: 0.15, duration: 200 })}
            >
              <HugeiconsIcon icon={Maximize01Icon} strokeWidth={1.8} />
              Fit to view
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => void regenerate()}
              disabled={regenerating}
            >
              <HugeiconsIcon icon={Refresh01Icon} strokeWidth={1.8} />
              Regenerate map
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => void regenerate("compact")}>
              Regenerate compact
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => void regenerate("detailed")}>
              Regenerate detailed
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => void exportImage("png")}>
              <HugeiconsIcon icon={Image01Icon} strokeWidth={1.8} />
              Export PNG
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => void exportImage("svg")}>
              <HugeiconsIcon icon={File01Icon} strokeWidth={1.8} />
              Export SVG
            </DropdownMenuItem>
            <DropdownMenuItem onClick={exportJson}>
              <HugeiconsIcon icon={Download01Icon} strokeWidth={1.8} />
              Export JSON
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => void copyShare()}>
              <HugeiconsIcon icon={Link01Icon} strokeWidth={1.8} />
              Copy JSON
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          size="sm"
          className="ml-auto"
          disabled={!dirty || saving}
          onClick={() => void save()}
        >
          {saving ? "Saving…" : dirty ? "Save" : "Saved"}
        </Button>
      </div>

      <div className="grid min-h-0 flex-1 gap-2 lg:grid-cols-[1fr_24rem]">
        <div
          ref={wrapperRef}
          className={`mind-map-canvas min-h-0 flex-1 rounded-3xl border border-foreground/10 bg-background/60 ${connecting ? "is-connecting" : ""}`}
        >
          {nodes.length === 0 ? (
            <div className="grid h-full place-items-center p-6 text-center text-[12px] text-muted-foreground">
              No concepts to show. Try regenerating the map.
            </div>
          ) : (
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={mindMapNodeTypes}
              onNodesChange={handleNodesChange}
              onEdgesChange={handleEdgesChange}
              onConnect={onConnect}
              onNodeClick={(_e, node) => {
                setSelectedNodeId(node.id)
                setSelectedEdgeId(null)
                setEditingLabel(false)
              }}
              onEdgeClick={(_e, edge) => {
                setSelectedEdgeId(edge.id)
                setSelectedNodeId(null)
              }}
              onPaneClick={() => {
                setSelectedNodeId(null)
                setSelectedEdgeId(null)
              }}
              nodesDraggable
              nodesConnectable={connecting}
              elementsSelectable
              fitView
              minZoom={0.1}
              maxZoom={2.5}
              deleteKeyCode={["Backspace", "Delete"]}
            >
              <Background gap={18} size={1} color="var(--border)" />
              <Controls showInteractive={false} />
            </ReactFlow>
          )}
        </div>

        {/* Details panel */}
        <aside className="min-h-0 overflow-y-auto rounded-3xl border border-foreground/10 bg-card/70 p-3">
          {selectedMindNode ? (
            <div className="grid gap-2">
              <div className="flex items-center gap-1.5">
                <span className="rounded-full bg-muted px-1.5 py-0.5 text-[9px] font-medium text-muted-foreground">
                  {KIND_LABELS[selectedMindNode.kind]}
                </span>
                {selectedMindNode.sourceRefs.length ? (
                  <span className="rounded-full bg-muted px-1.5 py-0.5 text-[9px] text-muted-foreground">
                    {selectedMindNode.sourceRefs.join(", ")}
                  </span>
                ) : null}
              </div>

              {editingLabel ? (
                <Input
                  autoFocus
                  value={selectedNode?.data.label ?? ""}
                  onChange={(e) => updateSelectedNode({ label: e.target.value })}
                  onBlur={() => setEditingLabel(false)}
                  onKeyDown={(e) => e.key === "Enter" && setEditingLabel(false)}
                  aria-label="Node label"
                />
              ) : (
                <button
                  type="button"
                  className="flex items-center gap-1 text-left font-heading text-sm font-semibold hover:underline"
                  onClick={() => setEditingLabel(true)}
                  title="Edit label"
                >
                  {selectedNode?.data.label ?? selectedMindNode.label}
                  <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={1.8} className="size-3 opacity-60" />
                </button>
              )}

              <label className="grid gap-1 text-[10px] text-muted-foreground">
                Description
                <Textarea
                  value={selectedNode?.data.description ?? ""}
                  onChange={(e) => updateSelectedNode({ description: e.target.value })}
                  className="min-h-16 text-[12px]"
                  placeholder="Explanation…"
                />
              </label>
              <label className="grid gap-1 text-[10px] text-muted-foreground">
                Definition
                <Textarea
                  value={selectedNode?.data.definition ?? ""}
                  onChange={(e) => updateSelectedNode({ definition: e.target.value })}
                  className="min-h-14 text-[12px]"
                  placeholder="Definition…"
                />
              </label>
              <label className="grid gap-1 text-[10px] text-muted-foreground">
                Example
                <Textarea
                  value={selectedNode?.data.example ?? ""}
                  onChange={(e) => updateSelectedNode({ example: e.target.value })}
                  className="min-h-14 text-[12px]"
                  placeholder="Example…"
                />
              </label>

              {selectedNodeId ? (
                <Button size="sm" variant="secondary" onClick={() => toggleCollapse(selectedNodeId)}>
                  {selectedMindNode.collapsed ? "Expand branch" : "Collapse branch"}
                </Button>
              ) : null}

              {related.length > 0 ? (
                <div className="grid gap-1">
                  <span className="text-[9px] font-medium tracking-[0.08em] text-muted-foreground uppercase">
                    Connections
                  </span>
                  {related.map((edge) => (
                    <div key={edge.id} className="flex items-center justify-between gap-1 rounded-lg bg-muted/50 px-2 py-1 text-[10px]">
                      <span className="min-w-0 truncate">{EDGE_LABELS[edge.kind]}{edge.label ? ` · ${edge.label}` : ""}</span>
                      <button
                        type="button"
                        aria-label="Delete relationship"
                        onClick={() => {
                          setEdges((current) => current.filter((e) => e.id !== edge.id))
                          setArtifact((current) => ({
                            ...current,
                            edges: current.edges.filter((item) => item.id !== edge.id),
                          }))
                          markDirty()
                        }}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <HugeiconsIcon icon={TrashIcon} strokeWidth={1.8} className="size-3" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}

              {(selectedNode?.data.sources?.length ?? 0) > 0 ? (
                <div className="grid gap-1">
                  <span className="text-[9px] font-medium tracking-[0.08em] text-muted-foreground uppercase">
                    Sources
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedNode!.data.sources.map((source, index) => (
                      <button
                        key={`${source.refId}-${index}`}
                        type="button"
                        title={source.sourceTitle}
                        onClick={() => onOpenSource?.(source.sourceId)}
                        className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-foreground ring-1 ring-primary/35 transition-colors hover:bg-muted/70"
                      >
                        {source.refId}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="grid gap-2 p-1 text-[11px] text-muted-foreground">
              <p className="font-medium text-foreground">{artifact.centralTopic}</p>
              {artifact.summary ? <p>{artifact.summary}</p> : null}
              <p className="mt-1">{artifact.nodes.length} concepts · {artifact.edges.length} connections</p>
              <p>Select a node to edit its label, description, examples and sources. Drag to rearrange. Connect nodes to add relationships.</p>
            </div>
          )}
        </aside>
      </div>

      <style>{`
        .mind-map-canvas { height: 100%; }
        .mind-map-canvas.is-connecting .react-flow__pane { cursor: crosshair; }
        .mind-node { border-radius: 14px; border: 1px solid var(--border); background: var(--card); color: var(--foreground); font-size: 11px; padding: 8px 10px; min-width: 120px; box-shadow: 0 1px 2px rgb(0 0 0 / 0.08); }
        .mind-node .react-flow__node-label { white-space: normal; }
        .mind-node-central { border-color: var(--chart-4); background: var(--chart-4); color: white; font-weight: 700; font-size: 12px; border-width: 2px; }
        .mind-node-branch { border-color: var(--chart-2); background: color-mix(in oklab, var(--chart-2) 12%, var(--card)); font-weight: 600; }
        .mind-node-subbranch { border-color: color-mix(in oklab, var(--chart-4) 30%, var(--border)); }
        .mind-node-example { border-style: dashed; font-style: italic; }
        .mind-node.selected { outline: 2px solid var(--primary); outline-offset: 1px; }
        .mind-edge { stroke: var(--muted-foreground); }
        .mind-edge-hierarchy { stroke: color-mix(in oklab, var(--chart-4) 50%, var(--muted-foreground)); }
        .mind-edge-related, .mind-edge-part-of { stroke: var(--chart-2); stroke-dasharray: 4 3; }
        .mind-edge-contrasts { stroke: var(--destructive); stroke-dasharray: 4 3; }
        .mind-edge-causes, .mind-edge-depends-on { stroke: var(--chart-4); }
        .react-flow__handle { opacity: 0.5; }
        .react-flow__controls button { background: var(--card); border-color: var(--border); color: var(--foreground); }
        .react-flow__minimap { border-radius: 12px; }
      `}</style>
    </div>
  )
}

function ToolbarButton({
  label,
  icon,
  onClick,
  disabled,
  active,
}: {
  label: string
  icon: typeof PlusSignIcon
  onClick: () => void
  disabled?: boolean
  active?: boolean
}) {
  return (
    <Button
      size="icon-xs"
      variant={active ? "secondary" : "ghost"}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      <HugeiconsIcon icon={icon} strokeWidth={1.8} />
    </Button>
  )
}

function downloadDataUrl(url: string, filename: string) {
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
}












