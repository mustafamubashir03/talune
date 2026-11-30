import {
  Annotation,
  END,
  START,
  StateGraph,
  type LangGraphRunnableConfig,
} from "@langchain/langgraph"

import type { ChatCitation, ChatGenerationPhase } from "@/lib/chat-types"

import {
  extractCitationRefsFromAnswer,
  NO_CONTEXT_MESSAGE,
  prepareStandaloneQuestion,
  resolveCitations,
  retrieveLabeledDocuments,
  streamGroundAnswer,
  type LabeledDocument,
  type RecentChatMessage,
} from "./rag-chat"

const ChatGraphState = Annotation.Root({
  question: Annotation<string>,
  recentMessages: Annotation<RecentChatMessage[]>,
  standaloneQuestion: Annotation<string>,
  workspaceId: Annotation<string>,
  sourceIds: Annotation<string[]>,
  documents: Annotation<LabeledDocument[]>,
  answer: Annotation<string>,
  citations: Annotation<ChatCitation[]>,
})

export type ChatGraphStateType = typeof ChatGraphState.State

/** Internal graph events. The API route maps them to the public stream. */
export type ChatGraphStreamEvent =
  | { type: "context"; documents: LabeledDocument[] }
  | { type: "status"; phase: ChatGenerationPhase }
  | { type: "delta"; delta: string }

function emit(config: LangGraphRunnableConfig, event: ChatGraphStreamEvent) {
  config.writer?.(event)
}

function emitStatus(config: LangGraphRunnableConfig, phase: ChatGenerationPhase) {
  emit(config, { type: "status", phase })
}

function createInitialState(input: ChatGraphInput): ChatGraphStateType {
  return {
    question: input.question,
    recentMessages: input.recentMessages,
    standaloneQuestion: input.question,
    workspaceId: input.workspaceId,
    sourceIds: input.sourceIds,
    documents: [],
    answer: "",
    citations: [],
  }
}

function prepareQuestionNode(
  state: ChatGraphStateType,
  config: LangGraphRunnableConfig
) {
  emitStatus(config, "preparing")
  return {
    standaloneQuestion: prepareStandaloneQuestion(
      state.question,
      state.recentMessages
    ),
  }
}

async function retrieveDocumentsNode(
  state: ChatGraphStateType,
  config: LangGraphRunnableConfig
) {
  emitStatus(config, "searching")
  const documents = await retrieveLabeledDocuments({
    workspaceId: state.workspaceId,
    sourceIds: state.sourceIds,
    question: state.standaloneQuestion,
  })

  emit(config, { type: "context", documents })
  return { documents }
}

async function generateAnswerNode(
  state: ChatGraphStateType,
  config: LangGraphRunnableConfig
) {
  emitStatus(config, "writing")
  const generator = streamGroundAnswer(
    state.standaloneQuestion,
    state.documents,
    config.signal
  )

  while (true) {
    const result = await generator.next()
    if (result.done) return { answer: result.value }

    emit(config, { type: "delta", delta: result.value })
  }
}

function noContextNode(
  _state: ChatGraphStateType,
  config: LangGraphRunnableConfig
) {
  emitStatus(config, "writing")
  for (const token of NO_CONTEXT_MESSAGE.match(/\S+\s*/g) ?? [
    NO_CONTEXT_MESSAGE,
  ]) {
    if (config.signal?.aborted) break
    emit(config, { type: "delta", delta: token })
  }

  return { answer: NO_CONTEXT_MESSAGE }
}

function resolveCitationsNode(
  state: ChatGraphStateType,
  config: LangGraphRunnableConfig
) {
  emitStatus(config, "citing")
  return {
    citations: resolveCitations(
      extractCitationRefsFromAnswer(state.answer, state.documents),
      state.documents
    ),
  }
}

function routeAfterRetrieve(
  state: ChatGraphStateType
): "generateAnswer" | "noContext" {
  return state.documents.length > 0 ? "generateAnswer" : "noContext"
}

const chatGraph = new StateGraph(ChatGraphState)
  .addNode("prepareQuestion", prepareQuestionNode)
  .addNode("retrieveDocuments", retrieveDocumentsNode)
  .addNode("generateAnswer", generateAnswerNode)
  .addNode("noContext", noContextNode)
  .addNode("resolveCitations", resolveCitationsNode)
  .addEdge(START, "prepareQuestion")
  .addEdge("prepareQuestion", "retrieveDocuments")
  .addConditionalEdges("retrieveDocuments", routeAfterRetrieve, {
    generateAnswer: "generateAnswer",
    noContext: "noContext",
  })
  .addEdge("generateAnswer", "resolveCitations")
  .addEdge("noContext", "resolveCitations")
  .addEdge("resolveCitations", END)
  .compile()

export type ChatGraphInput = {
  question: string
  recentMessages: RecentChatMessage[]
  workspaceId: string
  sourceIds: string[]
}

export type ChatGraphResult = {
  content: string
  citations: ChatCitation[]
  standaloneQuestion: string
}

export async function* runChatGraphStream(
  input: ChatGraphInput,
  options: { signal?: AbortSignal } = {}
): AsyncGenerator<ChatGraphStreamEvent, ChatGraphResult> {
  const stream = await chatGraph.stream(createInitialState(input), {
    streamMode: ["updates", "custom"],
    signal: options.signal,
  })

  let streamedAnswer = ""
  let finalAnswer = ""
  let citations: ChatCitation[] = []
  let standaloneQuestion = input.question

  for await (const [mode, chunk] of stream) {
    if (options.signal?.aborted) break

    if (mode === "custom") {
      const event = chunk as ChatGraphStreamEvent
      if (event?.type === "context") {
        yield event
        continue
      }

      if (event?.type === "status") {
        yield event
        continue
      }

      if (event?.type === "delta" && typeof event.delta === "string") {
        streamedAnswer += event.delta
        yield event
      }
      continue
    }

    if (mode === "updates") {
      const updates = chunk as Record<string, Partial<ChatGraphStateType>>
      for (const update of Object.values(updates)) {
        if (typeof update.standaloneQuestion === "string") {
          standaloneQuestion = update.standaloneQuestion
        }
        if (typeof update.answer === "string") finalAnswer = update.answer
        if (Array.isArray(update.citations)) citations = update.citations
      }
    }
  }

  return {
    content: finalAnswer || streamedAnswer,
    citations,
    standaloneQuestion,
  }
}
