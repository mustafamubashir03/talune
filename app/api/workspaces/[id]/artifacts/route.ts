import { runArtifactGraphStream } from "@/lib/ai/artifact-graph"
import {
  sanitizeStructuredDiagnostics,
  structuredDiagnosticsFromError,
  type StructuredAttemptDiagnostic,
} from "@/lib/ai/structured"
import { parseJsonBody } from "@/lib/api/request"
import {
  apiSuccess,
  badRequestResponse,
  conflictResponse,
} from "@/lib/api/responses"
import { ndjsonResponse } from "@/lib/api/stream"
import type { ArtifactStreamEvent } from "@/lib/artifact-types"
import {
  getSessionUser,
  internalServerErrorResponse,
  notFoundResponse,
  unauthorizedResponse,
} from "@/modules/auth/actions"

export const maxDuration = 300
import {
  artifactRequestSchema,
  generationOptionsFor,
} from "@/modules/artifacts/schema"
import {
  appendArtifactContent,
  createArtifact,
  createFailedArtifact,
  findOwnedArtifact,
  listArtifacts,
  serializeArtifact,
} from "@/modules/artifacts/service"
import { getOwnedWorkspace, getReadySourceIds } from "@/modules/workspaces/service"

type Context = RouteContext<"/api/workspaces/[id]/artifacts">

/** Prevent duplicate streams from rapid double-submits of the same request. */
const inFlightGenerations = new Set<string>()

function generationErrorDetail(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  const firstLine = message.split("\n").find(Boolean) ?? "Unknown model error"
  const safe = firstLine.replace(/sk-[A-Za-z0-9_-]+/g, "[redacted]")
  return safe.length > 220 ? `${safe.slice(0, 220).trimEnd()}…` : safe
}

export async function GET(_request: Request, context: Context) {
  try {
    const user = await getSessionUser()
    if (!user) return unauthorizedResponse()

    const { id: workspaceId } = await context.params
    const workspace = await getOwnedWorkspace(workspaceId, user.id)
    if (!workspace) return notFoundResponse()

    return apiSuccess(await listArtifacts(workspaceId))
  } catch (error) {
    console.error("Failed to load artifacts", error)
    return internalServerErrorResponse()
  }
}

export async function POST(request: Request, context: Context) {
  let releaseGeneration: (() => void) | undefined

  try {
    const user = await getSessionUser()
    if (!user) return unauthorizedResponse()

    const { id: workspaceId } = await context.params
    const parsed = await parseJsonBody(request, artifactRequestSchema)
    if (!parsed.ok) return parsed.response

    const workspace = await getOwnedWorkspace(workspaceId, user.id)
    if (!workspace) return notFoundResponse()

    const sourceIds = getReadySourceIds(workspace, parsed.data.sourceIds)
    if (sourceIds.length === 0) {
      return badRequestResponse("Select at least one ready source.")
    }

    const { type } = parsed.data
    const appendToArtifactId = parsed.data.appendToArtifactId
    if (appendToArtifactId) {
      const target = await findOwnedArtifact(workspaceId, appendToArtifactId)
      if (!target || target.type !== type) {
        return badRequestResponse("The selected artifact cannot be extended.")
      }
    }

    const generationKey = JSON.stringify([workspaceId, sourceIds, parsed.data])
    if (inFlightGenerations.has(generationKey)) {
      return conflictResponse("An identical generation is already running.")
    }
    inFlightGenerations.add(generationKey)
    releaseGeneration = () => inFlightGenerations.delete(generationKey)

    return ndjsonResponse<ArtifactStreamEvent>({
      signal: request.signal,
      async run({ sendEvent, sendError, isAborted }) {
        const attemptLog: StructuredAttemptDiagnostic[] = []

        try {
          const onDiagnostic = (diagnostic: StructuredAttemptDiagnostic) => {
            attemptLog.push(diagnostic)
            // Excerpts can contain source content; keep them out of logs.
            console.warn("Structured generation attempt", {
              attempt: diagnostic.attempt,
              code: diagnostic.code,
              strategy: diagnostic.strategy,
              failureStage: diagnostic.failureStage,
              model: diagnostic.model,
              finishReason: diagnostic.finishReason,
              maxTokens: diagnostic.maxTokens,
            })
            if (diagnostic.attempt > 1 && !isAborted()) {
              sendEvent({ type: "status", phase: "retrying" })
            }
          }

          const graphStream = runArtifactGraphStream(
            {
              workspaceId,
              sourceIds,
              artifactType: type,
              mindMapSize: parsed.data.mindMapSize,
              mindMapFocus: parsed.data.mindMapFocus,
              options: generationOptionsFor(parsed.data),
            },
            { signal: request.signal, onDiagnostic }
          )

          while (true) {
            const next = await graphStream.next()

            if (next.done) {
              if (isAborted()) return

              if (!next.value.content) {
                const message =
                  next.value.error?.trim() ||
                  "The model did not return usable content. Try again."
                if (appendToArtifactId) {
                  sendError(message)
                  break
                }
                const lastCode = attemptLog.at(-1)?.code ?? "content_error"
                const noContentDiagnostics = sanitizeStructuredDiagnostics({
                  code: lastCode,
                  attempts: Math.max(1, attemptLog.length),
                  message,
                  recovered: false,
                  attemptLog,
                })
                const failed = await createFailedArtifact({
                  workspaceId,
                  type,
                  sourceIds,
                  errorMessage: message,
                  generationDiagnostics:
                    noContentDiagnostics as unknown as Record<string, unknown>,
                })
                sendEvent({
                  type: "artifact",
                  artifact: serializeArtifact(failed),
                })
                break
              }

              if (appendToArtifactId) {
                const updated = await appendArtifactContent({
                  workspaceId,
                  artifactId: appendToArtifactId,
                  addition: next.value.content,
                })
                if (!updated) {
                  sendError("The target artifact could not be updated.")
                  break
                }
                sendEvent({ type: "artifact", artifact: updated })
                break
              }

              const created = await createArtifact({
                workspaceId,
                type,
                sourceIds,
                content: next.value.content,
              })
              sendEvent({
                type: "artifact",
                artifact: serializeArtifact(created),
              })
              break
            }

            sendEvent(next.value)
          }
        } catch (error) {
          if (isAborted()) return

          const detail = generationErrorDetail(error)
          const diagnostics = structuredDiagnosticsFromError(error)
          const effectiveDiagnostics = diagnostics ?? {
            code: "provider_error",
            attempts: Math.max(1, attemptLog.length),
            message: detail,
            recovered: false,
            attemptLog,
          }
          console.error("Artifact stream failed", {
            code: effectiveDiagnostics.code,
            attempts: effectiveDiagnostics.attempts,
            message: detail,
          })
          const label = effectiveDiagnostics.code || "error"
          const count = effectiveDiagnostics.attempts || 1
          if (appendToArtifactId) {
            sendError(
              `Could not add items (${label}, ${count} attempt${
                count === 1 ? "" : "s"
              }): ${detail}`
            )
            return
          }
          try {
            const failed = await createFailedArtifact({
              workspaceId,
              type,
              sourceIds,
              errorMessage: `Generation failed (${label}, ${count} attempt${
                count === 1 ? "" : "s"
              }): ${detail}`,
              generationDiagnostics: effectiveDiagnostics as unknown as Record<
                string,
                unknown
              >,
            })
            sendEvent({
              type: "artifact",
              artifact: serializeArtifact(failed),
            })
          } catch {
            sendError(`Generation failed (${label}): ${detail}`)
          }
        } finally {
          releaseGeneration?.()
        }
      },
    })
  } catch (error) {
    releaseGeneration?.()
    console.error("Failed to start artifact generation", error)
    return internalServerErrorResponse()
  }
}


