import { apiSuccess } from "@/lib/api/responses"
import {
  getSessionUser,
  notFoundResponse,
  unauthorizedResponse,
} from "@/modules/auth/actions"
import { prisma } from "@/lib/prisma"
import { getOwnedWorkspace } from "@/modules/workspaces/service"

type Context = { params: Promise<{ id: string; sourceId: string }> }

export async function GET(_request: Request, context: Context) {
  const user = await getSessionUser()
  if (!user) return unauthorizedResponse()

  const { id: workspaceId, sourceId } = await context.params
  const workspace = await getOwnedWorkspace(workspaceId, user.id)
  if (!workspace) return notFoundResponse()

  const source = await prisma.source.findFirst({ where: { id: sourceId, workspaceId } })
  if (!source) return notFoundResponse()

  const transcript = await prisma.sourceTranscript.findUnique({ where: { sourceId } })
  if (!transcript) {
    return apiSuccess({
      status: "NONE",
      kind: "NONE",
      language: null,
      segments: [],
      errorMessage: null,
    })
  }

  return apiSuccess({
    status: transcript.status,
    kind: transcript.kind,
    language: transcript.language,
    segments: transcript.segments,
    errorMessage: transcript.errorMessage,
  })
}


