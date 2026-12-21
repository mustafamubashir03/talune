export type StoredMediaRef = {
  key: string
  contentType?: string
  bytes?: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function readRef(value: unknown): StoredMediaRef | null {
  if (!isRecord(value) || typeof value.key !== "string" || !value.key) {
    return null
  }
  return {
    key: value.key,
    ...(typeof value.contentType === "string" ? { contentType: value.contentType } : {}),
    ...(typeof value.bytes === "number" ? { bytes: value.bytes } : {}),
  }
}

/** Reads stable object keys from serialized artifact content. */
export function storageRefsFromContent(content: unknown): StoredMediaRef[] {
  if (!isRecord(content)) return []
  const refs: StoredMediaRef[] = []
  for (const field of ["audio", "video"]) {
    const ref = readRef(content[field])
    if (ref) refs.push(ref)
  }
  return refs
}

export function audioRefFromContent(content: unknown): StoredMediaRef | null {
  if (!isRecord(content)) return null
  return readRef(content.audio)
}

/** Deletes one stored object and releases its budget reservation. */
export async function deleteStoredObject(key: string) {
  const { getStorageProvider } = await import("./index")
  const storage = await getStorageProvider()
  await storage.delete({ key })

  try {
    const { releaseStorageReservation } = await import("./budget")
    await releaseStorageReservation(key)
  } catch {
    // The accounting sweep handles stale reservations.
  }
}

export async function deleteStoredRefs(
  content: unknown,
  options: { deleteRef?: (ref: { key: string }) => Promise<void> } = {}
) {
  const refs = storageRefsFromContent(content)
  if (refs.length === 0) return 0

  const deleteRef =
    options.deleteRef ??
    (async (ref: { key: string }) => {
      await deleteStoredObject(ref.key)
    })

  let deleted = 0
  for (const ref of refs) {
    try {
      await deleteRef(ref)
      deleted += 1
    } catch {
      // Orphan cleanup is best-effort; a failed delete never blocks a DB change.
    }
  }
  return deleted
}
