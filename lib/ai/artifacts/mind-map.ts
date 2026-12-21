import { z } from "zod"

/**
 * Mind-map artifact model.
 *
 * A bounded concept graph: hierarchical parent/child structure expressed with
 * `parentId`, plus explicit cross-connections in `edges`. Node count, depth and
 * edge count are capped so generation stays inside a sensible token budget and
 * layout stays readable on large maps.
 */

export const MIND_MAP_MAX_NODES_COMPACT = 25
export const MIND_MAP_MAX_NODES_DETAILED = 60
export const MIND_MAP_MAX_DEPTH = 4
export const MIND_MAP_MAX_EDGES = 160
export const MIND_MAP_MAX_SOURCE_REFS = 4
/** Upper bound on model output for a single mind-map generation call. */
export const MIND_MAP_MAX_TOKENS_COMPACT = 5000
export const MIND_MAP_MAX_TOKENS_DETAILED = 8000
/** Upper bound on source context fed to the model (chars). */
export const MIND_MAP_MAX_CONTEXT_CHARS = 24_000
/** Expansion sub-graph caps. */
export const MIND_MAP_EXPANSION_MAX_NODES = 12
export const MIND_MAP_EXPANSION_MAX_TOKENS = 1800

const sourceRefSchema = z.string().regex(/^S\d+$/, "Use a source label such as S1")

export const mindMapNodeKindSchema = z.enum([
  "central",
  "branch",
  "subbranch",
  "concept",
  "example",
])

export const mindMapEdgeKindSchema = z.enum([
  "hierarchy",
  "related",
  "depends-on",
  "contrasts",
  "causes",
  "example-of",
  "part-of",
])

export const mindMapNodeSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(120),
  kind: mindMapNodeKindSchema.default("concept"),
  description: z.string().max(600).optional(),
  definition: z.string().max(400).optional(),
  example: z.string().max(300).optional(),
  sourceRefs: z.array(sourceRefSchema).max(MIND_MAP_MAX_SOURCE_REFS).default([]),
  parentId: z.string().max(64).nullable().optional(),
  /** Persisted layout; absent until the map has been laid out. */
  position: z.object({ x: z.number(), y: z.number() }).optional(),
  /** User-controlled collapse state for branches; persisted with edits. */
  collapsed: z.boolean().optional(),
})

export const mindMapEdgeSchema = z.object({
  id: z.string().min(1).max(120),
  source: z.string().min(1).max(64),
  target: z.string().min(1).max(64),
  label: z.string().max(60).optional(),
  kind: mindMapEdgeKindSchema.default("related"),
})

export const mindMapSizeSchema = z.enum(["compact", "detailed"])

/** Shape produced by structured model output (no layout fields). */
export const mindMapGenerationSchema = z.object({
  centralTopic: z.string().min(1).max(120),
  title: z.string().max(120).optional(),
  summary: z.string().max(600).optional(),
  nodes: z.array(mindMapNodeSchema).min(1).max(MIND_MAP_MAX_NODES_DETAILED),
  edges: z.array(mindMapEdgeSchema).max(MIND_MAP_MAX_EDGES).default([]),
})

export const resolvedMindMapNodeSourceSchema = z.object({
  refId: z.string(),
  sourceId: z.string(),
  sourceTitle: z.string(),
})

export const resolvedMindMapNodeSchema = mindMapNodeSchema.extend({
  sources: z.array(resolvedMindMapNodeSourceSchema).default([]),
})

/** Persisted mind-map artifact content. */
export const mindMapArtifactSchema = z.object({
  centralTopic: z.string().min(1).max(120),
  title: z.string().max(120).optional(),
  summary: z.string().max(600).optional(),
  nodes: z.array(resolvedMindMapNodeSchema).min(1).max(MIND_MAP_MAX_NODES_DETAILED),
  edges: z.array(mindMapEdgeSchema).max(MIND_MAP_MAX_EDGES).default([]),
  size: mindMapSizeSchema.default("compact"),
  /** True once the user has manually repositioned nodes; otherwise the Dagre default is used on open. */
  layoutCustomized: z.boolean().optional(),
  /** Provenance. */
  generatedAt: z.string().optional(),
  focus: z.string().max(200).optional(),
})

export type MindMapNodeKind = z.infer<typeof mindMapNodeKindSchema>
export type MindMapEdgeKind = z.infer<typeof mindMapEdgeKindSchema>
export type MindMapNode = z.infer<typeof mindMapNodeSchema>
export type MindMapEdge = z.infer<typeof mindMapEdgeSchema>
export type MindMapGeneration = z.infer<typeof mindMapGenerationSchema>
export type MindMapSize = z.infer<typeof mindMapSizeSchema>
export type ResolvedMindMapNode = z.infer<typeof resolvedMindMapNodeSchema>
export type MindMapArtifact = z.infer<typeof mindMapArtifactSchema>

/**
 * Structured-output schema handed to the model. Deliberately leaner than the
 * persisted artifact: optional layout/provenance fields only bloat the tool
 * schema and push a small model into truncation.
 */
export const mindMapModelNodeSchema = mindMapNodeSchema
  .pick({
    id: true,
    label: true,
    kind: true,
    description: true,
    sourceRefs: true,
    parentId: true,
  })
  .extend({ description: z.string().max(240).optional() })

export const mindMapModelEdgeSchema = mindMapEdgeSchema.pick({
  id: true,
  source: true,
  target: true,
  label: true,
  kind: true,
})

export function mindMapModelSchema(maxNodes: number) {
  return z.object({
    centralTopic: z.string().min(1).max(120),
    title: z.string().max(120).optional(),
    summary: z.string().max(300).optional(),
    nodes: z.array(mindMapModelNodeSchema).min(1).max(maxNodes),
    edges: z.array(mindMapModelEdgeSchema).max(40).default([]),
  })
}

function normalizeLabel(label: string) {
  return label.trim().toLowerCase().replace(/\s+/g, " ")
}

function edgeId(source: string, target: string, kind: string) {
  return `${source}->${target}:${kind}`
}

/**
 * Resolve one authoritative parent per node from `parentId`, falling back to a
 * hierarchy edge. Collapsed descendants, layout ranking and React Flow edges
 * all use this map so they can never disagree about the tree.
 */
export function hierarchyParentById(map: {
  nodes: MindMapNode[]
  edges: MindMapEdge[]
}): Map<string, string> {
  const nodeIds = new Set(map.nodes.map((node) => node.id))
  const parents = new Map<string, string>()

  for (const node of map.nodes) {
    if (node.kind === "central" || !node.parentId) continue
    if (nodeIds.has(node.parentId) && node.parentId !== node.id) {
      parents.set(node.id, node.parentId)
    }
  }

  for (const edge of map.edges) {
    if (edge.kind !== "hierarchy") continue
    if (parents.has(edge.target)) continue
    if (nodeIds.has(edge.source) && nodeIds.has(edge.target) && edge.source !== edge.target) {
      parents.set(edge.target, edge.source)
    }
  }

  // Break cycles deterministically in node order; the closing node becomes a root.
  for (const node of map.nodes) {
    const seen = new Set<string>([node.id])
    let current = parents.get(node.id)
    while (current && nodeIds.has(current)) {
      if (seen.has(current)) {
        parents.delete(node.id)
        break
      }
      seen.add(current)
      current = parents.get(current)
    }
  }

  return parents
}

/**
 * Validates and repairs a generated or edited graph:
 * unique ids, a single central node, no dangling edges, no self-loops,
 * no duplicate edges, node/edge caps, clamped depth, cleaned source refs.
 */
export function normalizeMindMap(
  input: MindMapGeneration,
  options: { maxNodes?: number } = {}
): MindMapGeneration {
  const maxNodes = options.maxNodes ?? MIND_MAP_MAX_NODES_DETAILED

  // Unique node ids; dedupe near-identical labels (keep first).
  const seenIds = new Set<string>()
  const seenLabels = new Set<string>()
  const idRemap = new Map<string, string>()
  const nodes: MindMapNode[] = []

  const rawNodes = [...input.nodes]
  // Ensure a central node exists.
  if (!rawNodes.some((node) => node.kind === "central")) {
    rawNodes.unshift({
      id: "central",
      label: input.centralTopic,
      kind: "central",
      sourceRefs: [],
    })
  }

  for (const node of rawNodes) {
    if (nodes.length >= maxNodes) break
    const id = node.id.trim()
    if (!id || seenIds.has(id)) {
      idRemap.set(node.id, idRemap.get(node.id) ?? id)
      continue
    }
    const labelKey = normalizeLabel(node.label)
    if (node.kind !== "central" && seenLabels.has(labelKey)) {
      // Map duplicate id -> existing node id so edges can be rewritten.
      const existing = nodes.find((n) => normalizeLabel(n.label) === labelKey)
      if (existing) idRemap.set(node.id, existing.id)
      continue
    }

    seenIds.add(id)
    seenLabels.add(labelKey)
    nodes.push({
      ...node,
      id,
      label: node.label.trim(),
      sourceRefs: [...new Set(node.sourceRefs)].slice(0, MIND_MAP_MAX_SOURCE_REFS),
    })
  }

  // Exactly one central node; prefer an explicit central, else the first node.
  let centralCount = 0
  for (const node of nodes) {
    if (node.kind === "central") {
      centralCount += 1
      if (centralCount > 1) node.kind = "branch"
    }
  }
  if (nodes.length > 0 && !nodes.some((node) => node.kind === "central")) {
    nodes[0]!.kind = "central"
  }

  const nodeIds = new Set(nodes.map((node) => node.id))

  const remapId = (id: string) => idRemap.get(id) ?? id

  // parentId integrity + depth clamp.
  const byId = new Map(nodes.map((node) => [node.id, node]))
  for (const node of nodes) {
    if (node.parentId) {
      const parent = remapId(node.parentId)
      if (!nodeIds.has(parent) || parent === node.id) {
        node.parentId = null
      } else {
        node.parentId = parent
      }
    }
  }
  // Break parent cycles.
  for (const node of nodes) {
    const seen = new Set<string>([node.id])
    let current = node.parentId ? byId.get(node.parentId) : undefined
    while (current) {
      if (seen.has(current.id)) {
        node.parentId = null
        break
      }
      seen.add(current.id)
      current = current.parentId ? byId.get(current.parentId) : undefined
    }
  }
  // Clamp depth to MIND_MAP_MAX_DEPTH.
  const depthOf = (node: MindMapNode): number => {
    let depth = 0
    let current = node.parentId ? byId.get(node.parentId) : undefined
    const guard = new Set<string>()
    while (current && !guard.has(current.id)) {
      guard.add(current.id)
      depth += 1
      current = current.parentId ? byId.get(current.parentId) : undefined
    }
    return depth
  }
  for (const node of nodes) {
    if (node.kind === "central") {
      node.parentId = null
      continue
    }
    if (depthOf(node) >= MIND_MAP_MAX_DEPTH) {
      // Re-attach too-deep nodes to their nearest shallower ancestor.
      let ancestor = node.parentId ? byId.get(node.parentId) : undefined
      while (ancestor && depthOf(ancestor) >= MIND_MAP_MAX_DEPTH - 1) {
        ancestor = ancestor.parentId ? byId.get(ancestor.parentId) : undefined
      }
      node.parentId = ancestor?.id ?? nodes.find((n) => n.kind === "central")?.id ?? null
    }
  }

  // Edges: remap, drop dangling + self + duplicates; hierarchy edges synthesized from parentId.
  const edges: MindMapEdge[] = []
  const seenEdges = new Set<string>()

  const pushEdge = (edge: MindMapEdge) => {
    if (edges.length >= MIND_MAP_MAX_EDGES) return
    const source = remapId(edge.source)
    const target = remapId(edge.target)
    if (!nodeIds.has(source) || !nodeIds.has(target) || source === target) return
    const key = edgeId(source, target, edge.kind)
    if (seenEdges.has(key)) return
    seenEdges.add(key)
    edges.push({ ...edge, source, target, id: edge.id || key })
  }

  // Hierarchy edges from parentId first.
  const central = nodes.find((node) => node.kind === "central")
  for (const node of nodes) {
    if (node.kind === "central") continue
    const parentId = node.parentId ?? central?.id
    if (parentId && parentId !== node.id) {
      pushEdge({
        id: `hierarchy-${parentId}-${node.id}`,
        source: parentId,
        target: node.id,
        kind: "hierarchy",
      })
    }
  }

  for (const edge of input.edges ?? []) {
    if (edge.kind === "hierarchy") continue // regenerated from parentId
    pushEdge(edge)
  }

  return {
    centralTopic: input.centralTopic.trim() || central?.label || "Topic",
    title: input.title?.trim() || undefined,
    summary: input.summary?.trim() || undefined,
    nodes,
    edges,
  }
}

/** Validate a persisted (user-edited) mind map; throws on structural damage. */
export function parseMindMapArtifact(value: unknown): MindMapArtifact {
  return mindMapArtifactSchema.parse(value)
}

export function safeParseMindMapArtifact(value: unknown) {
  return mindMapArtifactSchema.safeParse(value)
}

/** Nodes hidden because an ancestor is collapsed. */
export function hiddenNodeIds(map: { nodes: MindMapNode[]; edges: MindMapEdge[] }) {
  const parents = hierarchyParentById(map)
  const childrenByParent = new Map<string, string[]>()
  for (const node of map.nodes) {
    const parentId = parents.get(node.id)
    if (!parentId) continue
    const list = childrenByParent.get(parentId) ?? []
    list.push(node.id)
    childrenByParent.set(parentId, list)
  }

  const hidden = new Set<string>()
  const markHidden = (id: string, visiting = new Set<string>()): void => {
    if (visiting.has(id)) return
    visiting.add(id)
    for (const child of childrenByParent.get(id) ?? []) {
      if (hidden.has(child)) continue
      hidden.add(child)
      markHidden(child, visiting)
    }
  }

  for (const node of map.nodes) {
    if (node.collapsed) markHidden(node.id)
  }
  return hidden
}

/** Related-concept edges incident to a node (either direction). */
export function relatedEdgesFor(map: { edges: MindMapEdge[] }, nodeId: string) {
  return map.edges.filter(
    (edge) =>
      edge.kind !== "hierarchy" &&
      (edge.source === nodeId || edge.target === nodeId)
  )
}

/**
 * Merge an expansion sub-graph into an existing map, avoiding duplicate
 * concepts (case-insensitive label match) and duplicate edges.
 */
export function mergeMindMapExpansion(
  base: MindMapArtifact | MindMapGeneration,
  expansion: { nodes: MindMapNode[]; edges: MindMapEdge[] },
  anchorNodeId: string
): MindMapGeneration {
  const existingByLabel = new Map(
    base.nodes.map((node) => [normalizeLabel(node.label), node.id])
  )
  const idRemap = new Map<string, string>()
  const mergedNodes = [...base.nodes]
  const existingIds = new Set(base.nodes.map((node) => node.id))

  for (const node of expansion.nodes) {
    if (node.kind === "central") continue
    const labelKey = normalizeLabel(node.label)
    const existingId = existingByLabel.get(labelKey)
    if (existingId) {
      idRemap.set(node.id, existingId)
      continue
    }
    let id = node.id
    let suffix = 1
    while (existingIds.has(id)) id = `${node.id}-${suffix++}`
    idRemap.set(node.id, id)
    existingIds.add(id)
    existingByLabel.set(labelKey, id)
    mergedNodes.push({
      ...node,
      id,
      kind: node.kind === "branch" ? "subbranch" : node.kind,
      parentId: node.parentId ?? anchorNodeId,
    })
  }

  const remap = (id: string) => idRemap.get(id) ?? id
  const mergedEdges = [...base.edges]
  const seen = new Set(
    mergedEdges.map((edge) => edgeId(edge.source, edge.target, edge.kind))
  )
  const nodeIds = new Set(mergedNodes.map((node) => node.id))

  // Attach expansion roots to the anchor.
  for (const node of expansion.nodes) {
    if (node.kind === "central") continue
    const id = remap(node.id)
    const parent = node.parentId ? remap(node.parentId) : anchorNodeId
    const parentInExpansion = expansion.nodes.some(
      (n) => remap(n.id) === parent && n.id !== node.id
    )
    const effectiveParent = parentInExpansion ? parent : anchorNodeId
    const key = edgeId(effectiveParent, id, "hierarchy")
    if (
      nodeIds.has(effectiveParent) &&
      nodeIds.has(id) &&
      effectiveParent !== id &&
      !seen.has(key)
    ) {
      seen.add(key)
      mergedEdges.push({
        id: `hierarchy-${effectiveParent}-${id}`,
        source: effectiveParent,
        target: id,
        kind: "hierarchy",
      })
    }
  }

  for (const edge of expansion.edges) {
    if (edge.kind === "hierarchy") continue
    const source = remap(edge.source)
    const target = remap(edge.target)
    if (!nodeIds.has(source) || !nodeIds.has(target) || source === target) continue
    const key = edgeId(source, target, edge.kind)
    if (seen.has(key)) continue
    seen.add(key)
    mergedEdges.push({ ...edge, source, target })
  }

  return normalizeMindMap(
    {
      centralTopic: base.centralTopic,
      title: "title" in base ? base.title : undefined,
      summary: "summary" in base ? base.summary : undefined,
      nodes: mergedNodes as MindMapNode[],
      edges: mergedEdges,
    },
    { maxNodes: MIND_MAP_MAX_NODES_DETAILED }
  )
}

export function emptyMindMap(centralTopic: string): MindMapArtifact {
  return {
    centralTopic,
    nodes: [
      {
        id: "central",
        label: centralTopic,
        kind: "central",
        sourceRefs: [],
        sources: [],
      },
    ],
    edges: [],
    size: "compact",
  }
}
