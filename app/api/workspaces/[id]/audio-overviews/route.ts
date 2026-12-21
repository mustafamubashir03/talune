import { z } from "zod"

import { audioOverviewConfigSchema, emptyAudioOverviewArtifact } from "@/lib/ai/artifacts/audio-overview"
import { ndjsonResponse } from "@/lib/api/stream"
import type { ArtifactStreamEvent } from "@/lib/artifact-types"
import { ArtifactStatus } from "@/generated/prisma/enums"
import { prisma } from "@/lib/prisma"
import {
  audioObjectKey,
  runAudioOverviewPipeline,
  type AudioOverviewEvent,
} from "@/lib/audio/pipeline"
import { deleteStoredObject } from "@/lib/storage/refs"
import {
  getSessionUser,
  notFoundResponse,
  unauthorizedResponse,
} from "@/modules/auth/actions"
import { serializeArtifact } from "@/modules/artifacts/service"
import { getOwnedWorkspace, getReadySourceIds } from "@/modules/workspaces/service"

export const maxDuration = 300

type Context = { params: Promise<{ id: string }> }

const bodySchema = z.object({
  sourceIds: z.array(z.string().trim().min(1).max(64)).min(1).max(30),
  config: audioOverviewConfigSchema.partial().optional(),
})

export async function POST(request: Request, context: Context) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()

  const { id: workspaceId } = await context.params
  const workspace = await getOwnedWorkspace(workspaceId, user.id)
  if (!workspace) return notFoundResponse()

  const raw: unknown = await request.json().catch(() => ({}))
  const parsed = bodySchema.safeParse(raw)
  if (!parsed.success) {
    return ndjsonResponse<ArtifactStreamEvent | AudioOverviewEvent>({
      async run({ sendEvent }) {
        sendEvent({ type: "error", message: "Select at least one ready source." })
      },
    })
  }

  const sourceIds = getReadySourceIds(workspace, parsed.data.sourceIds)
  const config = audioOverviewConfigSchema.parse(parsed.data.config ?? {})

  return ndjsonResponse<ArtifactStreamEvent | AudioOverviewEvent>({
    signal: request.signal,
    async run({ sendEvent, sendError, isAborted }) {
      // Create artifact shell (PENDING -> GENERATING -> READY/FAILED/CANCELLED).
      const artifact = await prisma.artifact.create({
        data: {
          workspaceId,
          type: "AUDIO_OVERVIEW",
          title: "Audio overview",
          content: emptyAudioOverviewArtifact() as unknown as object,
          sourceIds: sourceIds as unknown as object,
          status: ArtifactStatus.PENDING,
        },
      })
      const artifactId = artifact.id
      sendEvent({ type: "status", phase: "pending" } as never)

      const mediaUrlFor = (key: string) =>
        `/api/workspaces/${encodeURIComponent(workspaceId)}/artifacts/${encodeURIComponent(artifactId)}/media?key=${encodeURIComponent(key)}`
      const audioKey = audioObjectKey(workspaceId, artifactId)
      const cleanupAudioObject = async () => {
        try {
          await deleteStoredObject(audioKey)
        } catch {
          // Best effort: the scheduled cleanup also removes orphaned audio.
        }
      }

      if (sourceIds.length === 0) {
        await prisma.artifact.update({
          where: { id: artifactId },
          data: { status: ArtifactStatus.FAILED, errorMessage: "Select at least one ready source." },
        })
        sendError("Select at least one ready source.", "bad_request")
        return
      }

      await prisma.artifact.update({ where: { id: artifactId }, data: { status: ArtifactStatus.GENERATING } })

      try {
        const stream = runAudioOverviewPipeline(
          { workspaceId, artifactId, sourceIds, config, mediaUrlFor, signal: request.signal },
          {}
        )

        let finalArtifact = null
        while (true) {
          if (isAborted() || request.signal.aborted) {
            await prisma.artifact.update({ where: { id: artifactId }, data: { status: ArtifactStatus.CANCELLED } })
            await cleanupAudioObject()
            return
          }
          const next = await stream.next()
          if (next.done) {
            finalArtifact = next.value
            break
          }
          const event = next.value
          if (event.type === "artifact") {
            // finalized below after persistence
          } else {
            sendEvent(event as never)
          }
        }

        const content = finalArtifact ?? emptyAudioOverviewArtifact()
        const updated = await prisma.artifact.update({
          where: { id: artifactId },
          data: {
            status: ArtifactStatus.READY,
            title: content.title,
            content: content as unknown as object,
            sourceIds: content.sources.map((s) => s.sourceId) as unknown as object,
            errorMessage: null,
          },
        })

        sendEvent({ type: "artifact", artifact: serializeArtifact(updated) } as never)
      } catch (error) {
        const cancelled = isAborted() || request.signal.aborted || (error instanceof Error && error.message === "Generation stopped.")
        const message = error instanceof Error ? error.message : "We couldn’t create the audio overview."

        await prisma.artifact.update({
          where: { id: artifactId },
          data: { status: cancelled ? ArtifactStatus.CANCELLED : ArtifactStatus.FAILED, errorMessage: cancelled ? null : message },
        })
        await cleanupAudioObject()

        if (cancelled) {
          sendEvent({ type: "artifact", artifact: serializeArtifact(await prisma.artifact.findUniqueOrThrow({ where: { id: artifactId } })) } as never)
        } else {
          sendError(message)
        }
      }
    },
  })
}
