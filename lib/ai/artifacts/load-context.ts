import { SourceStatus } from "@/generated/prisma/enums"
import {
  MAX_ARTIFACT_CONTEXT_CHARS,
  MAX_ARTIFACT_SOURCE_CHARS,
} from "@/lib/ai/artifacts/constants"
import { prisma } from "@/lib/prisma"

export type SourceLabel = {
  refId: string
  sourceId: string
  sourceTitle: string
}

export type ArtifactContext = {
  context: string
  sourceLabels: SourceLabel[]
}

/**
 * Builds the labeled source pack used by every artifact generator.
 * Only READY sources that the caller selected are included, and the pack is
 * capped so a large library cannot overflow the answer model's context.
 */
export async function loadArtifactContext(
  workspaceId: string,
  sourceIds: string[]
): Promise<ArtifactContext> {
  const requestedIds = [...new Set(sourceIds.filter(Boolean))]
  if (requestedIds.length === 0) return { context: "", sourceLabels: [] }

  const sources = await prisma.source.findMany({
    where: {
      workspaceId,
      id: { in: requestedIds },
      status: SourceStatus.READY,
    },
    select: { id: true, title: true, extractedText: true },
  })

  const sourceById = new Map(sources.map((source) => [source.id, source]))
  const sourceLabels: SourceLabel[] = []
  const sections: string[] = []
  let remaining = MAX_ARTIFACT_CONTEXT_CHARS

  for (const sourceId of requestedIds) {
    if (remaining <= 0) break

    const source = sourceById.get(sourceId)
    const text = source?.extractedText.trim()
    if (!source || !text) continue

    const refId = `S${sourceLabels.length + 1}`
    const header = `[${refId}] ${source.title}\n`
    const allowance = Math.min(
      MAX_ARTIFACT_SOURCE_CHARS,
      remaining - header.length - 2
    )
    if (allowance <= 0) break

    const excerpt =
      text.length > allowance
        ? `${text.slice(0, allowance).trimEnd()}…`
        : text
    const section = `${header}${excerpt}`

    sourceLabels.push({ refId, sourceId: source.id, sourceTitle: source.title })
    sections.push(section)
    remaining -= section.length + 2
  }

  return { context: sections.join("\n\n"), sourceLabels }
}
