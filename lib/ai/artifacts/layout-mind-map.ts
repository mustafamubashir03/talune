import Dagre from "@dagrejs/dagre"

import {
  hierarchyParentById,
  hiddenNodeIds,
  type MindMapEdge,
  type MindMapNode,
  type MindMapNodeKind,
} from "./mind-map"

export type LaidOutNode = MindMapNode & { position: { x: number; y: number } }

/**
 * One shared size for layout and rendering. React Flow renders nodes at these
 * dimensions, so Dagre can no longer overlap boxes using stale estimates.
 */
export const MIND_MAP_NODE_WIDTH = 224
export const MIND_MAP_NODE_HEIGHT = 72
export const MIND_MAP_CENTRAL_NODE_WIDTH = 248
export const MIND_MAP_CENTRAL_NODE_HEIGHT = 84

export function mindMapNodeSize(kind: MindMapNodeKind) {
  return kind === "central"
    ? { width: MIND_MAP_CENTRAL_NODE_WIDTH, height: MIND_MAP_CENTRAL_NODE_HEIGHT }
    : { width: MIND_MAP_NODE_WIDTH, height: MIND_MAP_NODE_HEIGHT }
}

type LayoutOptions = {
  /** Restore all persisted positions only when every visible node has one. */
  preservePositions?: boolean
  /** @deprecated Use `preservePositions`; kept for older callers. */
  force?: boolean
  direction?: "LR" | "TB"
}

/**
 * Deterministic layered layout for the mind map.
 *
 * Only hierarchy edges participate in ranking. Cross-links (related, causes,
 * contrasts, etc.) are intentionally excluded so they cannot scramble the
 * tree into unrelated ranks. Visible nodes are traversed breadth-first in
 * source order, which keeps sibling ordering stable between regenerations.
 */
export function layoutMindMap(
  input: { nodes: MindMapNode[]; edges: MindMapEdge[] },
  options: LayoutOptions = {}
): LaidOutNode[] {
  const hidden = hiddenNodeIds(input)
  const visibleNodes = input.nodes.filter((node) => !hidden.has(node.id))
  const visibleIds = new Set(visibleNodes.map((node) => node.id))
  const parents = hierarchyParentById(input)

  const childrenByParent = new Map<string, MindMapNode[]>()
  for (const node of visibleNodes) {
    const parentId = parents.get(node.id)
    if (!parentId || !visibleIds.has(parentId)) continue
    const list = childrenByParent.get(parentId) ?? []
    list.push(node)
    childrenByParent.set(parentId, list)
  }

  // Breadth-first order gives Dagre a stable insertion order for siblings and
  // lets us compute depth without recursive (and potentially cyclic) walks.
  const roots = visibleNodes.filter((node) => !parents.has(node.id))
  const ordered: MindMapNode[] = []
  const depthById = new Map<string, number>()
  const queued = new Set<string>()

  const enqueue = (node: MindMapNode, depth: number) => {
    if (queued.has(node.id)) return
    queued.add(node.id)
    ordered.push(node)
    depthById.set(node.id, depth)
  }

  for (const root of roots) enqueue(root, 0)

  for (let index = 0; index < ordered.length; index += 1) {
    const node = ordered[index]!
    const depth = depthById.get(node.id) ?? 0
    for (const child of childrenByParent.get(node.id) ?? []) {
      enqueue(child, depth + 1)
    }
  }

  // Any leftover nodes are from a malformed cycle; keep them visible as roots.
  for (const node of visibleNodes) enqueue(node, 0)

  const maxDepth = Math.max(0, ...depthById.values())
  const graph = new Dagre.graphlib.Graph({ multigraph: true })
  graph.setGraph({
    rankdir: options.direction ?? "LR",
    nodesep: 44,
    ranksep: 110 + maxDepth * 20,
    edgesep: 24,
    marginx: 48,
    marginy: 48,
    acyclicer: "greedy",
    ranker: "tight-tree",
  })
  graph.setDefaultEdgeLabel(() => ({}))

  for (const node of ordered) {
    graph.setNode(node.id, mindMapNodeSize(node.kind))
  }

  // Build hierarchy edges from the resolved parent map only. Explicit
  // hierarchy edges that disagree with parentId are ignored here on purpose.
  for (const [childId, parentId] of parents) {
    if (!visibleIds.has(childId) || !visibleIds.has(parentId)) continue
    graph.setEdge(parentId, childId, {}, `hierarchy-${parentId}-${childId}`)
  }

  Dagre.layout(graph)

  const preserveAll = (options.preservePositions ?? options.force === false)
    ? visibleNodes.every((node) => node.position)
    : false

  return ordered.map((node) => {
    const size = mindMapNodeSize(node.kind)
    const placed = graph.node(node.id)
    const computed = placed
      ? {
          x: placed.x - size.width / 2,
          y: placed.y - size.height / 2,
        }
      : (node.position ?? { x: 0, y: 0 })

    return {
      ...node,
      position: preserveAll && node.position ? node.position : computed,
    }
  })
}
