import type { ResolvedArtifactContent } from "@/lib/ai/artifacts/schemas"
import {
  ARTIFACT_TYPE_LABELS,
  isGeneratedArtifactType,
  type ArtifactItem,
  type ArtifactType,
} from "@/lib/artifact-types"
import type { Artifact, ArtifactKind } from "@/modules/workspace/types"

/** Studio offers exactly the types the generation graph can produce. */
export const artifactTypeByKind: Record<ArtifactKind, ArtifactType | null> = {
  SUMMARY: "SUMMARY",
  FLASHCARDS: "FLASHCARDS",
  QUIZ: "QUIZ",
  STUDY_GUIDE: "STUDY_GUIDE",
  GLOSSARY: "GLOSSARY",
  MIND_MAP: "MIND_MAP",
  AUDIO_OVERVIEW: null,
  VIDEO: null,
  NOTE: null,
  UNSUPPORTED: null,
}

export const artifactKindLabels: Record<ArtifactKind, string> = {
  SUMMARY: ARTIFACT_TYPE_LABELS.SUMMARY,
  FLASHCARDS: ARTIFACT_TYPE_LABELS.FLASHCARDS,
  QUIZ: ARTIFACT_TYPE_LABELS.QUIZ,
  STUDY_GUIDE: ARTIFACT_TYPE_LABELS.STUDY_GUIDE,
  GLOSSARY: ARTIFACT_TYPE_LABELS.GLOSSARY,
  MIND_MAP: ARTIFACT_TYPE_LABELS.MIND_MAP,
  AUDIO_OVERVIEW: ARTIFACT_TYPE_LABELS.AUDIO_OVERVIEW,
  VIDEO: ARTIFACT_TYPE_LABELS.VIDEO,
  NOTE: "Note",
  UNSUPPORTED: "Unavailable format",
}

export function artifactLabel(artifact: Artifact) {
  if (artifact.type) return ARTIFACT_TYPE_LABELS[artifact.type]
  return artifactKindLabels[artifact.kind]
}

function firstLine(value: string) {
  return value
    .split("\n")
    .map((line) => line.replace(/^\s*#{1,6}\s*/, "").replace(/^\s*[-*]\s*/, "").trim())
    .find(Boolean)
}

/** A short, type-aware preview for Studio result cards. */
export function artifactPreview(artifact: Artifact) {
  const content = artifact.structuredContent
  if (content) {
    if ("keyPoints" in content) {
      return firstLine(content.keyPoints[0]?.text ?? content.overview) ?? "Key points from your sources"
    }
    if ("cards" in content) {
      return firstLine(content.cards[0]?.front ?? "") ?? "Interactive study cards"
    }
    if ("questions" in content) {
      return firstLine(content.questions[0]?.question ?? "") ?? "Five questions to check your recall"
    }
    if ("sections" in content) {
      return firstLine(content.sections[0]?.content ?? "") ?? content.sections[0]?.title ?? "Structured notes"
    }
    if ("terms" in content) {
      return firstLine(content.terms[0]?.definition ?? "") ?? "Definitions from your sources"
    }
    if ("centralTopic" in content) {
      const branch = content.nodes.find((node) => node.kind !== "central")?.label
      return firstLine(content.summary ?? "") ?? branch ?? content.centralTopic
    }
  }

  return firstLine(artifact.content) ?? "Open to read this item"
}

/** A compact count line that gives each result card some shape. */
export function artifactSummary(artifact: Artifact) {
  const content = artifact.structuredContent
  if (content) {
    if ("keyPoints" in content) return `${content.keyPoints.length} key points`
    if ("cards" in content) return `${content.cards.length} cards`
    if ("questions" in content) return `${content.questions.length} questions`
    if ("sections" in content) return `${content.sections.length} sections`
    if ("terms" in content) return `${content.terms.length} terms`
    if ("centralTopic" in content) return `${content.nodes.length} concepts`
  }

  return "Local note"
}

export function isUnsupportedArtifact(artifact: Artifact) {
  return artifact.kind === "UNSUPPORTED" && Boolean(artifact.type)
}

function citation(item: { sourceRefs: string; sourceTitle: string }) {
  return `[${item.sourceRefs} · ${item.sourceTitle}]`
}

export function artifactContentToText(content: ResolvedArtifactContent) {
  if ("keyPoints" in content) {
    return [
      content.overview,
      "",
      ...content.keyPoints.map((point) => `- ${point.text} ${citation(point)}`),
    ]
      .join("\n")
      .trim()
  }

  if ("cards" in content) {
    return content.cards
      .map((card) => `Q: ${card.front}\nA: ${card.back} ${citation(card)}`)
      .join("\n\n")
      .trim()
  }

  if ("questions" in content) {
    return content.questions
      .map((question, index) =>
        [
          `${index + 1}. ${question.question}`,
          ...question.options.map(
            (option, optionIndex) =>
              `   ${optionIndex === question.answerIndex ? "✓" : " "} ${option}`
          ),
          `Answer: ${question.options[question.answerIndex]}`,
          `Why: ${question.explanation} ${citation(question)}`,
        ].join("\n")
      )
      .join("\n\n")
      .trim()
  }

  if ("sections" in content) {
    return content.sections
      .map(
        (section) =>
          `## ${section.title}\n${section.content} ${citation(section)}`
      )
      .join("\n\n")
      .trim()
  }

  if ("terms" in content) {
    return content.terms
      .map((term) => `${term.term}: ${term.definition} ${citation(term)}`)
      .join("\n")
      .trim()
  }

  if ("centralTopic" in content) {
    const lines = [`# ${content.centralTopic}`]
    if (content.summary) lines.push("", content.summary)
    for (const node of content.nodes) {
      if (node.kind === "central") continue
      const detail = node.description || node.definition || node.example
      const refs = node.sources
        .map((source) => `[${source.refId} · ${source.sourceTitle}]`)
        .join(" ")
      lines.push("", `- **${node.label}**${detail ? `: ${detail}` : ""}${refs ? ` ${refs}` : ""}`)
    }
    const connections = content.edges.filter((edge) => edge.kind !== "hierarchy")
    if (connections.length > 0) {
      lines.push("", "## Connections")
      for (const edge of connections) {
        lines.push(
          `- ${edge.source} ${edge.label ?? edge.kind.replace("-", " ")} ${edge.target}`
        )
      }
    }
    return lines.join("\n").trim()
  }

  return ""
}

export function fromArtifactItem(item: ArtifactItem): Artifact {
  return {
    id: item.id,
    kind: isGeneratedArtifactType(item.type) ? item.type : "UNSUPPORTED",
    type: item.type,
    title: item.title,
    content: artifactContentToText(item.content),
    sourceIds: item.sourceIds,
    createdAt: item.createdAt,
    status: item.status,
    errorMessage: item.errorMessage,
    structuredContent: item.content,
  }
}

export function newId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export function isLocalArtifact(artifact: Artifact) {
  return artifact.kind === "NOTE" && !artifact.type
}

function localNotesKey(workspaceId: string) {
  return `talune:studio-notes:${workspaceId}`
}

export function loadLocalNotes(workspaceId: string): Artifact[] {
  if (typeof window === "undefined") return []

  try {
    const raw = window.localStorage.getItem(localNotesKey(workspaceId))
    const parsed: unknown = raw ? JSON.parse(raw) : []
    if (!Array.isArray(parsed)) return []

    return parsed.filter((item): item is Artifact => {
      if (!item || typeof item !== "object") return false
      const note = item as Partial<Artifact>
      return (
        typeof note.id === "string" &&
        typeof note.title === "string" &&
        typeof note.content === "string" &&
        typeof note.createdAt === "string" &&
        note.kind === "NOTE"
      )
    })
  } catch {
    return []
  }
}

export function saveLocalNotes(workspaceId: string, artifacts: Artifact[]) {
  if (typeof window === "undefined") return

  try {
    window.localStorage.setItem(
      localNotesKey(workspaceId),
      JSON.stringify(artifacts.filter(isLocalArtifact))
    )
  } catch {
    // Notes still work for this session if storage is unavailable.
  }
}

export function createBlankNoteArtifact(): Artifact {
  return {
    id: newId(),
    kind: "NOTE",
    title: "Blank note",
    content: "# Blank note\n\nStart writing here.",
    sourceIds: [],
    createdAt: new Date().toISOString(),
  }
}

export function noteTitleFromContent(content: string) {
  const heading = content
    .split("\n")
    .find((line) => line.trimStart().startsWith("# "))
  return heading?.replace(/^\s*#\s*/, "").trim() || "Note"
}






