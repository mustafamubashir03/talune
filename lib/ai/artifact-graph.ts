import {
  Annotation,
  END,
  START,
  StateGraph,
  type LangGraphRunnableConfig,
} from "@langchain/langgraph"

import type { ArtifactType } from "@/generated/prisma/enums"
import type {
  ArtifactGenerationPhase,
  ArtifactStreamEvent,
} from "@/lib/chat-types"

import {
  MAX_ARTIFACT_REVISIONS,
  type GenerationOptions,
} from "./artifacts/constants"
import type { StructuredAttemptDiagnostic } from "./structured"
import {
  generateFlashcardsArtifact,
  generateGlossaryArtifact,
  generateQuizArtifact,
  generateStudyGuideArtifact,
  generateSummaryArtifact,
  isKnownSourceRefs,
  resolveArtifactResult,
  reviseQuizArtifact,
} from "./artifacts/generators"
import { generateMindMapArtifact } from "./artifacts/mind-map-generate"
import { loadArtifactContext, type SourceLabel } from "./artifacts/load-context"
import {
  artifactSourceRefs,
  generationSchemaFor,
  resolvedArtifactSchemas,
  type ArtifactGenerationResult,
  type QuizArtifactContent,
  type ResolvedArtifactContent,
} from "./artifacts/schemas"
import { validateQuiz } from "./artifacts/validate-quiz"

const ArtifactGraphState = Annotation.Root({
  workspaceId: Annotation<string>,
  sourceIds: Annotation<string[]>,
  artifactType: Annotation<ArtifactType>,
  mindMapSize: Annotation<"compact" | "detailed" | undefined>,
  mindMapFocus: Annotation<string | undefined>,
  options: Annotation<GenerationOptions | undefined>,
  context: Annotation<string>,
  sourceLabels: Annotation<SourceLabel[]>,
  rawResult: Annotation<ArtifactGenerationResult | null>,
  result: Annotation<ResolvedArtifactContent | null>,
  validationFeedback: Annotation<string>,
  revisionCount: Annotation<number>,
  quizValid: Annotation<boolean>,
  error: Annotation<string | null>,
})

export type ArtifactGraphStateType = typeof ArtifactGraphState.State

type ArtifactGraphInput = {
  workspaceId: string
  sourceIds: string[]
  artifactType: ArtifactType
  mindMapSize?: "compact" | "detailed"
  mindMapFocus?: string
  options?: GenerationOptions
}

type ArtifactGraphResult = {
  content: ResolvedArtifactContent | null
  error: string | null
}

type GenerationTarget =
  | "generateSummary"
  | "generateFlashcards"
  | "generateQuiz"
  | "generateStudyGuide"
  | "generateGlossary"
  | "generateMindMap"

function emit(config: LangGraphRunnableConfig, event: ArtifactStreamEvent) {
  config.writer?.(event)
}

function emitStatus(
  config: LangGraphRunnableConfig,
  phase: ArtifactGenerationPhase
) {
  emit(config, { type: "status", phase })
}

function createInitialState(input: ArtifactGraphInput): ArtifactGraphStateType {
  return {
    workspaceId: input.workspaceId,
    sourceIds: input.sourceIds,
    artifactType: input.artifactType,
    mindMapSize: input.mindMapSize,
    mindMapFocus: input.mindMapFocus,
    options: input.options,
    context: "",
    sourceLabels: [],
    rawResult: null,
    result: null,
    validationFeedback: "",
    revisionCount: 0,
    quizValid: false,
    error: null,
  }
}

async function loadContextNode(
  state: ArtifactGraphStateType,
  config: LangGraphRunnableConfig
) {
  emitStatus(config, "loading-context")
  const loaded = await loadArtifactContext(state.workspaceId, state.sourceIds)

  return {
    context: loaded.context,
    sourceLabels: loaded.sourceLabels,
    error: loaded.sourceLabels.length
      ? null
      : "Select at least one ready source to create an artifact.",
  }
}

const generators = {
  SUMMARY: generateSummaryArtifact,
  FLASHCARDS: generateFlashcardsArtifact,
  QUIZ: generateQuizArtifact,
  STUDY_GUIDE: generateStudyGuideArtifact,
  GLOSSARY: generateGlossaryArtifact,
} as const

type SimpleArtifactType = keyof typeof generators

function createGenerateNode(artifactType: ArtifactType) {
  return async (
    state: ArtifactGraphStateType,
    config: LangGraphRunnableConfig
  ) => {
    emitStatus(config, "generating")
    const invocation = {
      signal: config.configurable?.signal as AbortSignal | undefined,
      onDiagnostic: config.configurable?.onDiagnostic as
        | ((diagnostic: StructuredAttemptDiagnostic) => void)
        | undefined,
      onProgress: config.writer
        ? (completed: number, total: number) =>
            emit(config, { type: "progress", completed, total })
        : undefined,
    }

    if (artifactType === "MIND_MAP") {
      const rawResult = await generateMindMapArtifact(
        state.context,
        state.sourceLabels,
        {
          size: state.mindMapSize ?? "compact",
          focus: state.mindMapFocus,
          ...invocation,
        }
      )
      return { rawResult }
    }

    const rawResult = await generators[artifactType as SimpleArtifactType](
      state.context,
      state.sourceLabels,
      state.options ?? {},
      invocation
    )
    return { rawResult }
  }
}

function validateQuizNode(
  state: ArtifactGraphStateType,
  config: LangGraphRunnableConfig
) {
  emitStatus(config, "validating")
  if (!state.rawResult) {
    return {
      quizValid: false,
      validationFeedback: "No quiz was generated.",
    }
  }

  const result = validateQuiz(
    state.rawResult as QuizArtifactContent,
    state.sourceLabels,
    state.options?.itemCount
  )
  return { quizValid: result.valid, validationFeedback: result.feedback }
}

async function reviseQuizNode(
  state: ArtifactGraphStateType,
  config: LangGraphRunnableConfig
) {
  emitStatus(config, "revising")
  const revised = await reviseQuizArtifact(
    state.context,
    state.sourceLabels,
    state.rawResult as QuizArtifactContent,
    state.validationFeedback,
    {
      signal: config.configurable?.signal as AbortSignal | undefined,
      onDiagnostic: config.configurable?.onDiagnostic as
        | ((diagnostic: StructuredAttemptDiagnostic) => void)
        | undefined,
      onProgress: config.writer
        ? (completed: number, total: number) =>
            emit(config, { type: "progress", completed, total })
        : undefined,
    },
    state.options ?? {}
  )

  return { rawResult: revised, revisionCount: state.revisionCount + 1 }
}

function quizFailedNode(
  state: ArtifactGraphStateType,
  config: LangGraphRunnableConfig
) {
  emitStatus(config, "validation-failed")
  return {
    result: null,
    error: state.validationFeedback || "The quiz could not be validated.",
  }
}

function createResolveNode(artifactType: ArtifactType) {
  return (
    state: ArtifactGraphStateType,
    config: LangGraphRunnableConfig
  ) => {
    emitStatus(config, "linking-sources")
    if (!state.rawResult) {
      return { result: null, error: "No artifact content was generated." }
    }

    const parsed = generationSchemaFor(artifactType, state.options).safeParse(
      state.rawResult
    )
    if (!parsed.success) {
      const issues = parsed.error.issues
        .slice(0, 3)
        .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
        .join("; ")
      return {
        result: null,
        error: `The generated artifact was incomplete (${issues}). Please try again.`,
      }
    }

    if (artifactType === "MIND_MAP") {
      const validated = resolvedArtifactSchemas.MIND_MAP.safeParse(parsed.data)
      if (!validated.success) {
        return {
          result: null,
          error: "The generated mind map could not be linked. Please try again.",
        }
      }
      return { result: validated.data, error: null }
    }

    const refs = artifactSourceRefs(artifactType, parsed.data)
    const unknownRefs = [
      ...new Set(refs.filter((ref) => !isKnownSourceRefs(ref, state.sourceLabels))),
    ]
    if (unknownRefs.length > 0) {
      return {
        result: null,
        error: `The generated artifact cited unavailable sources (${unknownRefs.join(", ")}). Please try again.`,
      }
    }
    if (refs.length === 0) {
      return {
        result: null,
        error: "The generated artifact had no source links. Please try again.",
      }
    }

    const result = resolveArtifactResult(
      artifactType as "SUMMARY" | "FLASHCARDS" | "QUIZ" | "STUDY_GUIDE" | "GLOSSARY",
      parsed.data,
      state.sourceLabels
    )
    const validated = resolvedArtifactSchemas[artifactType].safeParse(result)
    if (!validated.success) {
      return {
        result: null,
        error: "The generated artifact could not be linked. Please try again.",
      }
    }

    return { result: validated.data, error: null }
  }
}

function noContextNode(_state: ArtifactGraphStateType, config: LangGraphRunnableConfig) {
  emitStatus(config, "no-context")
  return {
    result: null,
    error: "Select at least one ready source to create an artifact.",
  }
}

function routeArtifactType(state: ArtifactGraphStateType): GenerationTarget {
  switch (state.artifactType) {
    case "MIND_MAP":
      return "generateMindMap"
    case "FLASHCARDS":
      return "generateFlashcards"
    case "QUIZ":
      return "generateQuiz"
    case "STUDY_GUIDE":
      return "generateStudyGuide"
    case "GLOSSARY":
      return "generateGlossary"
    case "SUMMARY":
    default:
      return "generateSummary"
  }
}

function routeAfterLoad(
  state: ArtifactGraphStateType
): GenerationTarget | "noContext" {
  return state.error ? "noContext" : routeArtifactType(state)
}

function routeQuizValidation(
  state: ArtifactGraphStateType
): "reviseQuiz" | "resolveQuiz" | "quizFailed" {
  if (state.quizValid) return "resolveQuiz"
  if (state.revisionCount < MAX_ARTIFACT_REVISIONS) return "reviseQuiz"
  return "quizFailed"
}

const artifactGraph = new StateGraph(ArtifactGraphState)
  .addNode("loadContext", loadContextNode)
  .addNode("generateSummary", createGenerateNode("SUMMARY"))
  .addNode("generateFlashcards", createGenerateNode("FLASHCARDS"))
  .addNode("generateQuiz", createGenerateNode("QUIZ"))
  .addNode("generateStudyGuide", createGenerateNode("STUDY_GUIDE"))
  .addNode("generateGlossary", createGenerateNode("GLOSSARY"))
  .addNode("generateMindMap", createGenerateNode("MIND_MAP"))
  .addNode("validateQuiz", validateQuizNode)
  .addNode("reviseQuiz", reviseQuizNode)
  .addNode("quizFailed", quizFailedNode)
  .addNode("resolveSummary", createResolveNode("SUMMARY"))
  .addNode("resolveFlashcards", createResolveNode("FLASHCARDS"))
  .addNode("resolveQuiz", createResolveNode("QUIZ"))
  .addNode("resolveStudyGuide", createResolveNode("STUDY_GUIDE"))
  .addNode("resolveGlossary", createResolveNode("GLOSSARY"))
  .addNode("resolveMindMap", createResolveNode("MIND_MAP"))
  .addNode("noContext", noContextNode)
  .addEdge(START, "loadContext")
  .addConditionalEdges("loadContext", routeAfterLoad, {
    generateSummary: "generateSummary",
    generateFlashcards: "generateFlashcards",
    generateQuiz: "generateQuiz",
    generateStudyGuide: "generateStudyGuide",
    generateGlossary: "generateGlossary",
    generateMindMap: "generateMindMap",
    noContext: "noContext",
  })
  .addEdge("generateSummary", "resolveSummary")
  .addEdge("generateFlashcards", "resolveFlashcards")
  .addEdge("generateQuiz", "validateQuiz")
  .addEdge("generateStudyGuide", "resolveStudyGuide")
  .addEdge("generateGlossary", "resolveGlossary")
  .addEdge("generateMindMap", "resolveMindMap")
  .addConditionalEdges("validateQuiz", routeQuizValidation, {
    reviseQuiz: "reviseQuiz",
    resolveQuiz: "resolveQuiz",
    quizFailed: "quizFailed",
  })
  .addEdge("reviseQuiz", "validateQuiz")
  .addEdge("resolveSummary", END)
  .addEdge("resolveFlashcards", END)
  .addEdge("resolveQuiz", END)
  .addEdge("resolveStudyGuide", END)
  .addEdge("resolveGlossary", END)
  .addEdge("resolveMindMap", END)
  .addEdge("quizFailed", END)
  .addEdge("noContext", END)
  .compile()

/** Streams phase updates and resolves to the generated, source-linked content. */
export async function* runArtifactGraphStream(
  input: ArtifactGraphInput,
  options: {
    signal?: AbortSignal
    onDiagnostic?: (diagnostic: StructuredAttemptDiagnostic) => void
  } = {}
): AsyncGenerator<ArtifactStreamEvent, ArtifactGraphResult> {
  const stream = await artifactGraph.stream(createInitialState(input), {
    streamMode: ["updates", "custom"],
    signal: options.signal,
    configurable: {
      signal: options.signal,
      onDiagnostic: options.onDiagnostic,
    },
  })

  let content: ResolvedArtifactContent | null = null
  let error: string | null = null

  for await (const [mode, chunk] of stream) {
    if (options.signal?.aborted) break

    if (mode === "custom") {
      const event = chunk as ArtifactStreamEvent
      if (event?.type === "status" || event?.type === "progress") yield event
      continue
    }

    if (mode === "updates") {
      const updates = chunk as Record<string, Partial<ArtifactGraphStateType>>
      for (const update of Object.values(updates)) {
        if (update.result !== undefined) content = update.result
        if (update.error !== undefined) error = update.error
      }
    }
  }

  return {
    content,
    error: error ?? (options.signal?.aborted ? "Generation stopped." : null),
  }
}











