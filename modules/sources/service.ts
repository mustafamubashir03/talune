import { SourceKind } from "@/generated/prisma/enums"
import { prisma } from "@/lib/prisma"
import { extractFile, fetchWebsiteContent } from "@/lib/sources/extract"
import {
  createAndIndexSource,
  createFailedSource,
  findSourceById,
  reindexSource,
  removeSource,
  serializeSource,
  sourceSelect,
  sourceListSelect,
  type ProcessedSource,
} from "@/lib/sources/process-source"
import { deriveSourceTitle, normalizeExtractedText } from "@/lib/sources/shared"
import { ingestYouTubeSource } from "@/lib/sources/youtube/ingest"
import type { SourceDto } from "@/modules/sources/types"

export type CreateSourceInput = {
  title?: string | null
  kind?: SourceKind
  originalUrl?: string | null
  extractedText?: string
}

export function listSources(workspaceId: string) {
  return prisma.source
    .findMany({
      where: { workspaceId },
      orderBy: { createdAt: "desc" },
      select: sourceListSelect,
    })
    .then((sources) => sources.map(serializeSource))
}

export function findOwnedSource(
  userId: string,
  workspaceId: string,
  sourceId: string
) {
  return prisma.source.findFirst({
    where: { id: sourceId, workspaceId, workspace: { userId } },
    select: sourceSelect,
  })
}

export async function createSource(
  workspaceId: string,
  input: CreateSourceInput
): Promise<SourceDto> {
  const kind = input.kind ?? SourceKind.TEXT

  if (kind === SourceKind.FILE) {
    throw new Error("Upload files to add them as sources.")
  }

  if (kind === SourceKind.WEBSITE) {
    if (!input.originalUrl) throw new Error("Add a link for this website source.")
    return ingestWebsiteSource(workspaceId, {
      title: input.title,
      originalUrl: input.originalUrl,
    })
  }

  if (kind === SourceKind.YOUTUBE) {
    if (!input.originalUrl) throw new Error("Add a YouTube video link.")
    const source = await ingestYouTubeSource(workspaceId, input.originalUrl, { title: input.title })
    return serializeSource(source)
  }

  return ingestTextSource(workspaceId, {
    title: input.title,
    extractedText: input.extractedText ?? "",
  })
}

async function ingestTextSource(
  workspaceId: string,
  input: { title?: string | null; extractedText: string }
) {
  const source = await createAndIndexSource({
    workspaceId,
    title: input.title,
    kind: SourceKind.TEXT,
    extractedText: input.extractedText,
  })

  return serializeSource(source)
}

async function ingestWebsiteSource(
  workspaceId: string,
  input: { title?: string | null; originalUrl: string }
) {
  const page = await fetchWebsiteContent(input.originalUrl)
  const source = await createAndIndexSource({
    workspaceId,
    title: input.title || page.title,
    kind: SourceKind.WEBSITE,
    originalUrl: page.finalUrl,
    extractedText: page.text,
  })

  return serializeSource(source)
}

/** Streams one result per file. The calling route validates the batch first. */
export async function* ingestUploadedFiles(workspaceId: string, files: File[]) {
  for (const [index, file] of files.entries()) {
    const metadata = {
      workspaceId,
      title: deriveSourceTitle({ kind: SourceKind.FILE, fileName: file.name }),
      kind: SourceKind.FILE,
      originalUrl: null,
      fileName: file.name,
      mimeType: file.type || null,
      fileSize: file.size,
    }

    try {
      const extracted = await extractFile(file)
      const source = await createAndIndexSource({
        ...metadata,
        title: extracted.fileName,
        extractedText: extracted.text,
        mimeType: extracted.mimeType,
        fileSize: extracted.fileSize,
        metadata: extracted.metadata,
      })
      yield {
        index: index + 1,
        fileName: file.name,
        source: serializeSource(source),
        error: null,
      }
    } catch (cause) {
      const message = sourceErrorMessage(cause, "Could not read this file.")
      const source = await createFailedSource({
        ...metadata,
        errorMessage: message,
      })
      yield {
        index: index + 1,
        fileName: file.name,
        source: serializeSource(source),
        error: message,
      }
    }
  }
}

export async function updateSource(
  existing: ProcessedSource,
  input: {
    title?: string
    originalUrl?: string | null
    extractedText?: string
  }
) {
  let title = input.title
  let extractedText = input.extractedText
  let shouldReindex = false

  if (existing.kind === SourceKind.WEBSITE) {
    // A null URL is an explicit removal; undefined means the field was omitted.
    if (input.originalUrl === null) {
      throw new Error("Add a link for this website source.")
    }

    if (input.originalUrl && input.originalUrl !== existing.originalUrl) {
      const page = await fetchWebsiteContent(input.originalUrl)
      title ||= page.title?.slice(0, 160)
      extractedText = page.text
      shouldReindex = true

      await prisma.source.update({
        where: { id: existing.id },
        data: {
          ...(title ? { title } : {}),
          originalUrl: page.finalUrl,
          extractedText,
        },
      })

      await reindexSource(existing.id)
      return findSourceById(existing.id)
    }
  } else if (input.originalUrl !== undefined) {
    // Only website sources have a live URL; file content comes from uploads.
    throw new Error("Only website sources can have a link.")
  }

  if (existing.kind === SourceKind.TEXT && extractedText !== undefined) {
    extractedText = normalizeExtractedText(extractedText)
  }

  if (existing.kind === SourceKind.FILE) {
    extractedText = undefined
  }

  if (title !== undefined && title !== existing.title) shouldReindex = true
  if (
    extractedText !== undefined &&
    extractedText !== existing.extractedText
  ) {
    shouldReindex = true
  }

  await prisma.source.update({
    where: { id: existing.id },
    data: {
      ...(title !== undefined ? { title } : {}),
      ...(extractedText !== undefined ? { extractedText } : {}),
    },
  })

  if (shouldReindex) await reindexSource(existing.id)

  return findSourceById(existing.id)
}

export async function retrySource(existing: ProcessedSource) {
  if (existing.status !== "FAILED" && existing.status !== "RATE_LIMITED") {
    throw new Error("Only failed or rate-limited sources can be retried.")
  }
  if (
    existing.kind === SourceKind.FILE &&
    !existing.extractedText?.trim()
  ) {
    throw new Error("Re-upload this file to try again.")
  }

  // force re-enqueues the source: stale vectors are cleared and a fresh job
  // embeds the source from its last successfully persisted batch onward.
  return reindexSource(existing.id)
}

export function deleteSource(existing: ProcessedSource) {
  return removeSource(existing)
}

export function sourceErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback
}

/**
 * Idempotency check for direct uploads. The object key is stored in
 * `Source.metadata.upload.key`; a retried completion finds the source even
 * after the temporary object has been deleted.
 */
export function findSourceByUploadKey(workspaceId: string, key: string) {
  return prisma.source.findFirst({
    where: {
      workspaceId,
      metadata: { path: ["upload", "key"], equals: key },
    },
    select: sourceSelect,
  })
}

/**
 * Creates (and indexes) a source from an already server-verified object.
 * Extraction metadata is preserved and merged with the upload reference.
 */
export async function ingestVerifiedUpload(
  workspaceId: string,
  upload: {
    fileName: string
    mimeType: string
    fileSize: number
    bytes: Buffer
    metadata: Record<string, unknown>
  }
) {
  const file = new File([new Uint8Array(upload.bytes)], upload.fileName, {
    type: upload.mimeType,
  })
  const baseMetadata = {
    workspaceId,
    title: deriveSourceTitle({
      kind: SourceKind.FILE,
      fileName: upload.fileName,
    }),
    kind: SourceKind.FILE,
    originalUrl: null,
    fileName: upload.fileName,
    mimeType: upload.mimeType,
    fileSize: upload.fileSize,
  }

  try {
    const extracted = await extractFile(file)
    const source = await createAndIndexSource({
      ...baseMetadata,
      title: extracted.fileName,
      extractedText: extracted.text,
      mimeType: extracted.mimeType,
      fileSize: extracted.fileSize,
      metadata: {
        ...(extracted.metadata ?? {}),
        ...upload.metadata,
      },
    })
    return { source: serializeSource(source), error: null }
  } catch (cause) {
    const message = sourceErrorMessage(cause, "Could not read this file.")
    const source = await createFailedSource({
      ...baseMetadata,
      errorMessage: message,
    })
    return { source: serializeSource(source), error: message }
  }
}



