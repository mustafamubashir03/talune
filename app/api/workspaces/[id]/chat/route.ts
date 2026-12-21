import { runChatGraphStream } from "@/lib/ai/chat-graph"
import {
  extractCitationRefsFromAnswer,
  resolveCitations,
  type LabeledDocument,
} from "@/lib/ai/rag-chat"
import { parseJsonBody } from "@/lib/api/request"
import { apiSuccess } from "@/lib/api/responses"
import { ndjsonResponse } from "@/lib/api/stream"
import type { ChatStreamEvent } from "@/lib/chat-types"

export const maxDuration = 300
import {
  clearConversationMessages,
  createChatMessage,
  getOrCreateWorkspaceConversation,
  getRecentConversationMessages,
  listConversationMessages,
} from "@/lib/conversations"
import {
  getSessionUser,
  internalServerErrorResponse,
  notFoundResponse,
  unauthorizedResponse,
} from "@/modules/auth/actions"
import { chatRequestSchema } from "@/modules/workspaces/schema"
import { getOwnedWorkspace, getReadySourceIds } from "@/modules/workspaces/service"

type Context = RouteContext<"/api/workspaces/[id]/chat">

export async function GET(_request: Request, context: Context) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()

  const { id: workspaceId } = await context.params
  const workspace = await getOwnedWorkspace(workspaceId, user.id)
  if (!workspace) return notFoundResponse()

  try {
    const conversation = await getOrCreateWorkspaceConversation(workspaceId)
    const messages = await listConversationMessages(conversation.id)
    return apiSuccess(messages)
  } catch (error) {
    console.error("Failed to load chat history", error)
    return internalServerErrorResponse()
  }
}

export async function DELETE(_request: Request, context: Context) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()

  const { id: workspaceId } = await context.params
  const workspace = await getOwnedWorkspace(workspaceId, user.id)
  if (!workspace) return notFoundResponse()

  try {
    const conversation = await getOrCreateWorkspaceConversation(workspaceId)
    await clearConversationMessages(conversation.id)
    return apiSuccess({ id: conversation.id })
  } catch (error) {
    console.error("Failed to clear chat history", error)
    return internalServerErrorResponse()
  }
}

export async function POST(request: Request, context: Context) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()

  const { id: workspaceId } = await context.params
  const parsed = await parseJsonBody(request, chatRequestSchema)
  if (!parsed.ok) return parsed.response

  const workspace = await getOwnedWorkspace(workspaceId, user.id)
  if (!workspace) return notFoundResponse()

  return ndjsonResponse<ChatStreamEvent>({
    signal: request.signal,
    async run({ sendEvent, sendError, isAborted }) {
      let finalized = false
      let conversationId: string | null = null
      let documents: LabeledDocument[] = []
      let partialAnswer = ""

      const persistPartial = async () => {
        if (finalized || !conversationId || !partialAnswer.trim()) return
        finalized = true

        try {
          await createChatMessage({
            conversationId,
            role: "ASSISTANT",
            content: partialAnswer,
            citations: resolveCitations(
              extractCitationRefsFromAnswer(partialAnswer, documents),
              documents
            ),
          })
        } catch {
          // Keep the original stream result as the user-facing outcome.
        }
      }

      try {
        const conversation = await getOrCreateWorkspaceConversation(workspaceId)
        conversationId = conversation.id
        const recentMessages = await getRecentConversationMessages(conversation.id)

        const userMessage = await createChatMessage({
          conversationId: conversation.id,
          role: "USER",
          content: parsed.data.question,
        })
        sendEvent({ type: "user", message: userMessage })

        const sourceIds = getReadySourceIds(workspace, parsed.data.sourceIds)
        const graphStream = runChatGraphStream(
          {
            question: parsed.data.question,
            recentMessages,
            workspaceId,
            sourceIds,
          },
          { signal: request.signal }
        )

        while (true) {
          const next = await graphStream.next()

          if (next.done) {
            if (isAborted()) {
              await persistPartial()
              return
            }

            const answer = next.value.content
            partialAnswer = answer
            const assistantMessage = await createChatMessage({
              conversationId: conversation.id,
              role: "ASSISTANT",
              content: answer,
              citations: next.value.citations,
            })
            finalized = true
            sendEvent({ type: "assistant", message: assistantMessage })
            break
          }

          const event = next.value
          if (event.type === "context") {
            documents = event.documents
            continue
          }

          if (event.type === "status") {
            sendEvent({ type: "status", phase: event.phase })
            continue
          }

          if (event.type === "delta") {
            partialAnswer += event.delta
            sendEvent({ type: "delta", delta: event.delta })
          }
        }
      } catch (error) {
        if (isAborted()) {
          await persistPartial()
          return
        }

        console.error("Chat stream failed", error)
        await persistPartial()
        sendError("We couldn’t complete that answer. Please try again.")
      }
    },
  })
}
