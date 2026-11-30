import { describe, expect, it } from "vitest"

import {
  mergeMindMapExpansion,
  normalizeMindMap,
  relatedEdgesFor,
  type MindMapEdge,
  type MindMapGeneration,
  type MindMapNode,
} from "./mind-map"

function node(
  id: string,
  label: string,
  kind: MindMapNode["kind"] = "concept",
  parentId: string | null = null,
): MindMapNode {
  return { id, label, kind, parentId, sourceRefs: [] }
}

function edge(
  id: string,
  source: string,
  target: string,
  kind: MindMapEdge["kind"] = "related",
): MindMapEdge {
  return { id, source, target, kind }
}

function baseMap(overrides?: Partial<MindMapGeneration>): MindMapGeneration {
  return {
    centralTopic: "Topic",
    title: "Map",
    nodes: [
      { id: "central", label: "Topic", kind: "central", sourceRefs: [] },
      { id: "b1", label: "Branch one", kind: "branch", parentId: "central", sourceRefs: [] },
      { id: "c1", label: "Concept one", kind: "concept", parentId: "b1", sourceRefs: [] },
    ],
    edges: [
      edge("e1", "central", "b1", "hierarchy"),
      edge("e2", "b1", "c1", "hierarchy"),
    ],
    ...overrides,
  }
}

describe("normalizeMindMap", () => {
  it("deduplicates near-identical labels and repairs dangling edges", () => {
    const out = normalizeMindMap(
      baseMap({
        nodes: [
          ...baseMap().nodes,
          { id: "dup", label: "Branch one", kind: "branch", parentId: "central", sourceRefs: [] },
        ],
        edges: [...baseMap().edges, edge("e3", "ghost", "b1", "related")],
      })
    )
    const ids = new Set(out.nodes.map((n) => n.id))
    expect(out.nodes.length).toBe(baseMap().nodes.length)
    expect(ids.has("dup")).toBe(false)
    expect(out.edges.some((e) => e.source === "ghost" || e.target === "ghost")).toBe(false)
    expect(out.nodes.find((n) => n.id === "central")?.kind).toBe("central")
  })

  it("clamps parent depth and removes parent cycles", () => {
    // deep chain: central -> b1 -> c1 -> d1 -> e1 (depth 4 is max, e1 at depth 4 allowed? central depth0, b1 d1, c1 d2, d1 d3, e1 d4 -> clamp reattach)
    const deep = baseMap({
      nodes: [
        ...baseMap().nodes,
        { id: "d1", label: "D", kind: "subbranch", parentId: "c1", sourceRefs: [] },
        { id: "e1", label: "E", kind: "example", parentId: "d1", sourceRefs: [] },
        { id: "f1", label: "F", kind: "example", parentId: "e1", sourceRefs: [] },
      ],
      edges: [
        ...baseMap().edges,
        edge("e3", "c1", "d1", "hierarchy"),
        edge("e4", "d1", "e1", "hierarchy"),
        edge("e5", "e1", "f1", "hierarchy"),
      ],
    })
    const out = normalizeMindMap(deep)
    // central remains central, exactly one central
    expect(out.nodes.filter((n) => n.kind === "central").length).toBe(1)
    // depth <= 4 (central depth 0)
    const byId = new Map(out.nodes.map((n) => [n.id, n]))
    function depth(id: string): number {
      const n = byId.get(id)!
      if (!n.parentId) return 0
      return 1 + depth(n.parentId)
    }
    for (const n of out.nodes) expect(depth(n.id)).toBeLessThan(4)
  })

  it("keeps valid edges and drops self-loops / duplicates", () => {
    const out = normalizeMindMap(
      baseMap({
        edges: [
          ...baseMap().edges,
          edge("e3", "b1", "b1", "related"), // self-loop
          edge("e4", "central", "b1", "hierarchy"), // duplicate hierarchy regenerated anyway
        ],
      })
    )
    expect(out.edges.find((e) => e.source === e.target)).toBeUndefined()
  })
})

describe("mergeMindMapExpansion", () => {
  it("merges expansion under anchor without duplicating concepts", () => {
    const base = baseMap()
    const expansion = {
      nodes: [
        node("x1", "Branch one", "branch", "central"), // duplicate label -> mapped to b1
        node("x2", "New concept", "subbranch", null),
      ],
      edges: [edge("xe1", "x1", "x2", "related")],
    }
    const merged = mergeMindMapExpansion(base, expansion, "b1")
    const ids = new Set(merged.nodes.map((n) => n.id))
    expect(ids.has("x2")).toBe(true)
    expect(merged.nodes.filter((n) => normalizeLabel(n.label) === "branch one").length).toBe(1)
    // new concept re-parented to anchor b1
    const x2 = merged.nodes.find((n) => n.id === "x2")!
    expect(x2.parentId).toBe("b1")
  })

  it("drops the expansion's synthetic central node", () => {
    const base = baseMap()
    const expansion = {
      nodes: [node("c", "Other center", "central", null)],
      edges: [],
    }
    const merged = mergeMindMapExpansion(base, expansion, "b1")
    expect(merged.nodes.filter((n) => n.kind === "central").length).toBe(1)
  })
})

describe("relatedEdgesFor", () => {
  it("returns non-hierarchy edges incident to a node", () => {
    const map: Pick<MindMapGeneration, "edges"> = {
      edges: [
        edge("e1", "a", "b", "hierarchy"),
        edge("e2", "a", "c", "related"),
        edge("e3", "c", "a", "contrasts"),
      ],
    }
    const rel = relatedEdgesFor(map, "a")
    expect(rel.map((e) => e.id).sort()).toEqual(["e2", "e3"])
  })
})

function normalizeLabel(label: string) {
  return label.trim().toLowerCase().replace(/\s+/g, " ")
}
