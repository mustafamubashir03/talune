import { describe, expect, it } from "vitest"

import { generationOptionsFor } from "./schema"

const base = {
  type: "GLOSSARY" as const,
  sourceIds: ["cmx03zll20002hcuhh5dj1z4d"],
}

describe("generationOptionsFor", () => {
  it("threads glossary count, difficulty, focus, and avoid prompts", () => {
    expect(
      generationOptionsFor({
        ...base,
        itemCount: 24,
        difficulty: "hard",
        focus: "query optimization",
        avoidPrompts: ["Index"],
      })
    ).toEqual({
      itemCount: 24,
      difficulty: "hard",
      focus: "query optimization",
      avoidPrompts: ["Index"],
    })
  })

  it("leaves non-counted artifacts without generation options", () => {
    expect(generationOptionsFor({ ...base, type: "MIND_MAP" })).toBeUndefined()
  })
})
