import { ArtifactStatus } from "@/generated/prisma/enums"
import type { ArtifactType } from "@/generated/prisma/enums"
import { Prisma } from "@/generated/prisma/client"
import {
  emptyResolvedArtifactContent,
  resolvedArtifactSchemas,
  type ResolvedArtifactContent,
  type ResolvedFlashcardsArtifactContent,
  type ResolvedQuizArtifactContent,
} from "@/lib/ai/artifacts/schemas"
import { ARTIFACT_TYPE_LABELS, type ArtifactItem } from "@/lib/artifact-types"
import { prisma } from "@/lib/prisma"
import { deleteStoredRefs } from "@/lib/storage/refs"

const artifactSelect = {
  id: true,
  workspaceId: true,
  type: true,
  title: true,
  content: true,
  sourceIds: true,
  status: true,
  errorMessage: true,
  generationDiagnostics: true,
  createdAt: true,
} as const

type ArtifactRecord = {
  id: string
  workspaceId: string
  type: ArtifactType
  title: string
  content: Prisma.JsonValue
  sourceIds: Prisma.JsonValue
  status: ArtifactStatus
  errorMessage: string | null
  generationDiagnostics: Prisma.JsonValue | null
  createdAt: Date
}

function parseSourceIds(value: Prisma.JsonValue) {
  if (!Array.isArray(value)) return []
  return value.filter((id): id is string => typeof id === "string")
}

function parseContent(type: ArtifactType, value: Prisma.JsonValue) {
  const parsed = resolvedArtifactSchemas[type].safeParse(value)
  return parsed.success ? parsed.data : emptyResolvedArtifactContent(type)
}

export function serializeArtifact(record: ArtifactRecord): ArtifactItem {
  return {
    id: record.id,
    type: record.type,
    title: record.title,
    sourceIds: parseSourceIds(record.sourceIds),
    status: record.status,
    errorMessage: record.errorMessage,
    generationDiagnostics: (record.generationDiagnostics ?? undefined) as
      | Record<string, unknown>
      | undefined,
    content: parseContent(record.type, record.content) as ResolvedArtifactContent,
    createdAt: record.createdAt.toISOString(),
  }
}

export function listArtifacts(workspaceId: string) {
  return prisma.artifact
    .findMany({
      where: { workspaceId },
      orderBy: { createdAt: "desc" },
      select: artifactSelect,
    })
    .then((artifacts) => artifacts.map(serializeArtifact))
}

export function findOwnedArtifact(workspaceId: string, artifactId: string) {
  return prisma.artifact.findFirst({
    where: { id: artifactId, workspaceId },
    select: artifactSelect,
  })
}

export function createArtifact(input: {
  workspaceId: string
  type: ArtifactType
  content: ResolvedArtifactContent
  sourceIds: string[]
}) {
  return prisma.artifact.create({
    data: {
      workspaceId: input.workspaceId,
      type: input.type,
      title: ARTIFACT_TYPE_LABELS[input.type],
      content: input.content as unknown as Prisma.InputJsonValue,
      sourceIds: input.sourceIds as unknown as Prisma.InputJsonValue,
      status: ArtifactStatus.READY,
    },
    select: artifactSelect,
  })
}

export function createFailedArtifact(input: {
  workspaceId: string
  type: ArtifactType
  sourceIds: string[]
  errorMessage: string
  generationDiagnostics?: Record<string, unknown>
}) {
  return prisma.artifact.create({
    data: {
      workspaceId: input.workspaceId,
      type: input.type,
      title: ARTIFACT_TYPE_LABELS[input.type],
      content: emptyResolvedArtifactContent(input.type) as unknown as Prisma.InputJsonValue,
      sourceIds: input.sourceIds as unknown as Prisma.InputJsonValue,
      status: ArtifactStatus.FAILED,
      errorMessage: input.errorMessage,
      ...(input.generationDiagnostics
        ? {
            generationDiagnostics:
              input.generationDiagnostics as unknown as Prisma.InputJsonValue,
          }
        : {}),
    },
    select: artifactSelect,
  })
}

export function updateArtifact(input: {
  workspaceId: string
  artifactId: string
  content: unknown
  title?: string
}) {
  return prisma.artifact.updateMany({
    where: { id: input.artifactId, workspaceId: input.workspaceId },
    data: {
      content: input.content as Prisma.InputJsonValue,
      ...(input.title !== undefined ? { title: input.title } : {}),
    },
  })
}

/**
 * Append generated items in place so artifact IDs, links and client-side study
 * progress survive a "generate more" request. Duplicates are dropped deterministically.
 */
export async function appendArtifactContent(input: {
  workspaceId: string
  artifactId: string
  addition: ResolvedArtifactContent
}) {
  const record = await findOwnedArtifact(input.workspaceId, input.artifactId)
  if (!record || (record.type !== "FLASHCARDS" && record.type !== "QUIZ")) {
    return null
  }

  const key = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase()
  let content: ResolvedArtifactContent

  if (record.type === "FLASHCARDS") {
    const existing = (parseContent(record.type, record.content) as ResolvedFlashcardsArtifactContent).cards
    const added = (input.addition as ResolvedFlashcardsArtifactContent).cards ?? []
    const seen = new Set(existing.map((card) => key(card.front)))
    const cards = [...existing]
    for (const card of added) {
      const candidate = key(card.front)
      if (!candidate || seen.has(candidate)) continue
      seen.add(candidate)
      cards.push(card)
    }
    content = { cards }
  } else {
    const existing = (parseContent(record.type, record.content) as ResolvedQuizArtifactContent).questions
    const added = (input.addition as ResolvedQuizArtifactContent).questions ?? []
    const seen = new Set(existing.map((question) => key(question.question)))
    const questions = [...existing]
    for (const question of added) {
      const candidate = key(question.question)
      if (!candidate || seen.has(candidate)) continue
      seen.add(candidate)
      questions.push(question)
    }
    content = { questions }
  }

  return prisma.artifact
    .update({
      where: { id: input.artifactId },
      data: {
        content: content as unknown as Prisma.InputJsonValue,
        status: ArtifactStatus.READY,
        errorMessage: null,
        generationDiagnostics: Prisma.JsonNull,
      },
      select: artifactSelect,
    })
    .then(serializeArtifact)
}

export async function deleteArtifact(workspaceId: string, artifactId: string) {
  const existing = await prisma.artifact.findFirst({
    where: { id: artifactId, workspaceId },
    select: { id: true, content: true },
  })
  if (!existing) return { count: 0 }

  const result = await prisma.artifact.deleteMany({
    where: { id: artifactId, workspaceId },
  })
  if (result.count > 0) {
    await deleteStoredRefs(existing.content)
  }
  return result
}


