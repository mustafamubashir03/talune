import { describe, expect, it } from "vitest"

import { layoutMindMap, mindMapNodeSize } from "./layout-mind-map"
import type { MindMapEdge, MindMapNode } from "./mind-map"

function node(
  id: string,
  kind: MindMapNode["kind"],
  parentId: string | null,
  position?: { x: number; y: number }
): MindMapNode {
  return {
    id,
    label: id,
    kind,
    parentId,
    sourceRefs: [],
    ...(position ? { position } : {}),
  }
}

function edge(
  id: string,
  source: string,
  target: string,
  kind: MindMapEdge["kind"]
): MindMapEdge {
  return { id, source, target, kind }
}

const graph = {
  nodes: [
    node("central", "central", null),
    node("b1", "branch", "central"),
    node("b2", "branch", "central"),
    node("c1", "concept", "b1"),
    node("c2", "concept", "b2"),
  ],
  edges: [
    edge("h1", "central", "b1", "hierarchy"),
    edge("h2", "central", "b2", "hierarchy"),
    edge("h3", "b1", "c1", "hierarchy"),
    edge("h4", "b2", "c2", "hierarchy"),
    // Cross-links must not drag a deep node into an earlier rank.
    edge("x1", "central", "c1", "related"),
  ],
}

describe("layoutMindMap", () => {
  it("ranks by hierarchy only and keeps siblings in a clear tree", () => {
    const laidOut = layoutMindMap(graph)
    const byId = new Map(laidOut.map((item) => [item.id, item]))

    expect(byId.get("central")!.position.x).toBeLessThan(byId.get("b1")!.position.x)
    expect(byId.get("central")!.position.x).toBeLessThan(byId.get("b2")!.position.x)
    expect(byId.get("b1")!.position.x).toBeLessThan(byId.get("c1")!.position.x)
    expect(byId.get("b2")!.position.x).toBeLessThan(byId.get("c2")!.position.x)
  })

  it("uses the same dimensions as the renderer and never overlaps boxes", () => {
    const laidOut = layoutMindMap(graph)
    const rects = laidOut.map((item) => {
      const size = mindMapNodeSize(item.kind)
      return { id: item.id, ...item.position, ...size }
    })

    for (let i = 0; i < rects.length; i += 1) {
      for (let j = i + 1; j < rects.length; j += 1) {
        const a = rects[i]!
        const b = rects[j]!
        const overlaps =
          a.x < b.x + b.width &&
          a.x + a.width > b.x &&
          a.y < b.y + b.height &&
          a.y + a.height > b.y
        expect(overlaps, `${a.id} overlaps ${b.id}`).toBe(false)
      }
    }
  })

  it("preserves all dragged positions only when the layout is explicitly kept", () => {
    const dragged = graph.nodes.map((item, index) => ({
      ...item,
      position: { x: index * 31, y: index * 17 },
    }))
    const input = { nodes: dragged, edges: graph.edges }

    const preserved = layoutMindMap(input, { preservePositions: true })
    expect(preserved.map((item) => item.position)).toEqual(
      dragged.map((item) => item.position)
    )

    const partial = layoutMindMap(
      {
        nodes: dragged.map((item, index) =>
          index === 0 ? { ...item, position: undefined } : item
        ),
        edges: graph.edges,
      },
      { preservePositions: true }
    )
    expect(partial[1]?.position).not.toEqual(dragged[1]?.position)
  })
})
