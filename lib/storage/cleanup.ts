import { prisma } from "@/lib/prisma"
import { UPLOAD_OBJECT_TTL_MS } from "@/lib/sources/constants"

import { getStorageProvider, isB2Configured } from "./index"
import { releaseStorageReservation } from "./budget"
import { storageRefsFromContent } from "./refs"

export type CleanupResult = {
  skipped: boolean
  scannedUploads: number
  scannedAudio: number
  deletedUploads: number
  deletedAudio: number
}

type StoredObject = { pathname: string; uploadedAt: Date }

type CleanupDependencies = {
  now?: number
  listObjects?: (prefix: string, max: number) => Promise<StoredObject[]>
  deleteObjects?: (pathnames: string[]) => Promise<void>
  findArtifacts?: (
    ids: string[]
  ) => Promise<Array<{ id: string; workspaceId: string; content: unknown }>>
  uploadTtlMs?: number
  audioTtlMs?: number
  maxObjectsPerPrefix?: number
}

const AUDIO_PREFIX = "audio-overviews/"
const UPLOAD_PREFIX = "uploads/"

async function listObjects(prefix: string, max: number) {
  const storage = await getStorageProvider()
  if (!storage.list) throw new Error("Storage listing is not available.")
  const objects = await storage.list(prefix, { maxObjects: max })
  return objects.map((object) => ({
    pathname: object.key,
    uploadedAt: object.uploadedAt,
  }))
}

async function deleteObjects(pathnames: string[]) {
  if (pathnames.length === 0) return
  const storage = await getStorageProvider()

  for (const pathname of pathnames) {
    try {
      await storage.delete({ key: pathname })
    } catch {
      // Keep the reservation when the object still exists.
      continue
    }
    try {
      await releaseStorageReservation(pathname)
    } catch {
      // The expiry sweep also releases stale pending reservations.
    }
  }
}

function findArtifacts(ids: string[]) {
  if (ids.length === 0) return Promise.resolve([])
  return prisma.artifact.findMany({
    where: { id: { in: ids } },
    select: { id: true, workspaceId: true, content: true },
  })
}

/** `audio-overviews/<workspaceId>/<artifactId>/overview.mp3` */
function audioObjectOwner(pathname: string) {
  const parts = pathname.split("/")
  if (
    parts.length !== 4 ||
    parts[0] !== "audio-overviews" ||
    !parts[1] ||
    !parts[2] ||
    parts[3] !== "overview.mp3"
  ) {
    return null
  }
  return { workspaceId: parts[1], artifactId: parts[2] }
}

/**
 * Removes temporary upload objects and orphaned audio. Upload objects are
 * consumed at completion, so any object older than the TTL is disposable even
 * if a source kept its key for idempotency. Audio is kept while an artifact
 * still references it. Bounded per run; the schedule repeats daily.
 */
export async function cleanupOrphanedObjects(
  dependencies: CleanupDependencies = {}
): Promise<CleanupResult> {
  const listObjectsFn = dependencies.listObjects ?? listObjects
  if (!dependencies.listObjects && !isB2Configured()) {
    return {
      skipped: true,
      scannedUploads: 0,
      scannedAudio: 0,
      deletedUploads: 0,
      deletedAudio: 0,
    }
  }

  const now = dependencies.now ?? Date.now()
  const uploadTtlMs = dependencies.uploadTtlMs ?? UPLOAD_OBJECT_TTL_MS
  const audioTtlMs = dependencies.audioTtlMs ?? UPLOAD_OBJECT_TTL_MS
  const maxObjects = dependencies.maxObjectsPerPrefix ?? 1000
  const deleteObjectsFn = dependencies.deleteObjects ?? deleteObjects
  const findArtifactsFn = dependencies.findArtifacts ?? findArtifacts

  const uploads = await listObjectsFn(UPLOAD_PREFIX, maxObjects)
  const staleUploads = uploads
    .filter((object) => now - object.uploadedAt.getTime() >= uploadTtlMs)
    .map((object) => object.pathname)

  const audio = await listObjectsFn(AUDIO_PREFIX, maxObjects)
  const staleAudio = audio
    .filter((object) => now - object.uploadedAt.getTime() >= audioTtlMs)
    .map((object) => ({
      pathname: object.pathname,
      ...audioObjectOwner(object.pathname),
    }))
    .filter(
      (
        object
      ): object is {
        pathname: string
        workspaceId: string
        artifactId: string
      } => Boolean(object.artifactId && object.workspaceId)
    )

  const artifactIds = [...new Set(staleAudio.map((object) => object.artifactId))]
  const artifacts = await findArtifactsFn(artifactIds)
  const artifactsById = new Map(
    artifacts.map((artifact) => [artifact.id, artifact])
  )

  const orphanedAudio = staleAudio
    .filter((object) => {
      const artifact = artifactsById.get(object.artifactId)
      if (!artifact) return true
      if (artifact.workspaceId !== object.workspaceId) return true
      return !storageRefsFromContent(artifact.content).some(
        (ref) => ref.key === object.pathname
      )
    })
    .map((object) => object.pathname)

  await deleteObjectsFn(staleUploads)
  await deleteObjectsFn(orphanedAudio)

  return {
    skipped: false,
    scannedUploads: uploads.length,
    scannedAudio: audio.length,
    deletedUploads: staleUploads.length,
    deletedAudio: orphanedAudio.length,
  }
}
