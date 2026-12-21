import { createHmac, randomUUID, timingSafeEqual } from "node:crypto"

import { UPLOAD_SESSION_TTL_MS } from "@/lib/sources/constants"
import { fileNameOf } from "@/lib/sources/shared"
import {
  safeUploadFileName,
  validateUploadDescriptors,
  type UploadFileDescriptor,
} from "@/lib/sources/upload"

export type UploadSessionPayload = {
  v: 1
  userId: string
  workspaceId: string
  batchId: string
  expiresAt: number
  files: UploadFileDescriptor[]
}

function sessionSecret() {
  const secret =
    process.env.UPLOAD_SESSION_SECRET?.trim() ||
    process.env.BETTER_AUTH_SECRET?.trim()
  if (!secret) {
    throw new Error("Upload sessions are not configured.")
  }
  return secret
}

function base64url(value: string | Buffer) {
  return Buffer.from(value).toString("base64url")
}

function sign(payload: string) {
  return createHmac("sha256", sessionSecret()).update(payload).digest("base64url")
}

export function createUploadSession(input: {
  userId: string
  workspaceId: string
  files: UploadFileDescriptor[]
}) {
  validateUploadDescriptors(input.files)

  const payload: UploadSessionPayload = {
    v: 1,
    userId: input.userId,
    workspaceId: input.workspaceId,
    batchId: randomUUID(),
    expiresAt: Date.now() + UPLOAD_SESSION_TTL_MS,
    files: input.files.map((file) => ({
      name: fileNameOf(file.name),
      size: file.size,
    })),
  }
  const encoded = base64url(JSON.stringify(payload))
  return { payload, token: `${encoded}.${sign(encoded)}` }
}

function isUploadSessionPayload(value: unknown): value is UploadSessionPayload {
  if (!value || typeof value !== "object") return false
  const candidate = value as Partial<UploadSessionPayload>
  return (
    candidate.v === 1 &&
    typeof candidate.userId === "string" &&
    candidate.userId.length > 0 &&
    typeof candidate.workspaceId === "string" &&
    candidate.workspaceId.length > 0 &&
    typeof candidate.batchId === "string" &&
    candidate.batchId.length > 0 &&
    typeof candidate.expiresAt === "number" &&
    Number.isFinite(candidate.expiresAt) &&
    Array.isArray(candidate.files) &&
    candidate.files.every(
      (file) =>
        file &&
        typeof file.name === "string" &&
        typeof file.size === "number"
    )
  )
}

export function verifyUploadSessionToken(
  token: string,
  expected: { userId: string; workspaceId: string }
): UploadSessionPayload {
  const parts = token.split(".")
  if (parts.length !== 2) throw new Error("Invalid upload session.")

  const [encoded, signature] = parts as [string, string]
  const expectedSignature = Buffer.from(sign(encoded))
  const actualSignature = Buffer.from(signature)
  if (
    actualSignature.length !== expectedSignature.length ||
    !timingSafeEqual(actualSignature, expectedSignature)
  ) {
    throw new Error("Invalid upload session.")
  }

  let decoded: unknown
  try {
    decoded = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"))
  } catch {
    throw new Error("Invalid upload session.")
  }

  if (!isUploadSessionPayload(decoded)) {
    throw new Error("Invalid upload session.")
  }
  if (decoded.expiresAt <= Date.now()) {
    throw new Error("This upload session expired. Select the files again.")
  }
  if (
    decoded.userId !== expected.userId ||
    decoded.workspaceId !== expected.workspaceId
  ) {
    throw new Error("This upload session belongs to another account or workspace.")
  }

  try {
    validateUploadDescriptors(decoded.files)
  } catch {
    throw new Error("Invalid upload session.")
  }

  return decoded
}

export function uploadPrefix(
  session: Pick<UploadSessionPayload, "userId" | "workspaceId" | "batchId">
) {
  return [
    "uploads",
    safeUploadFileName(session.userId),
    safeUploadFileName(session.workspaceId),
    safeUploadFileName(session.batchId),
  ].join("/")
}

export function uploadPathname(
  session: UploadSessionPayload,
  index: number,
  fileName: string
) {
  return `${uploadPrefix(session)}/${index + 1}-${safeUploadFileName(fileName)}`
}

/** Exact pathnames for a session, in file order. */
export function uploadPathnames(session: UploadSessionPayload) {
  return session.files.map((file, index) => uploadPathname(session, index, file.name))
}

/** Resolves a client-supplied pathname back to its signed session slot. */
export function uploadIndexForPathname(
  pathname: string,
  session: UploadSessionPayload
) {
  const index = session.files.findIndex(
    (file, i) => pathname === uploadPathname(session, i, file.name)
  )
  if (index === -1) {
    throw new Error("The upload object does not belong to this batch.")
  }
  return index
}

/** Binds an object key to the signed session, index, and authenticated owner. */
export function verifyUploadPathname(
  pathname: string,
  session: UploadSessionPayload,
  index: number
) {
  const expected = uploadPathname(session, index, session.files[index]?.name ?? "")
  if (!session.files[index] || pathname !== expected) {
    throw new Error("The upload object does not belong to this batch.")
  }
}
