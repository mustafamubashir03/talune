import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3"
import { getSignedUrl } from "@aws-sdk/s3-request-presigner"

import {
  StorageRangeNotSatisfiableError,
  type StorageListedObject,
  type StorageObjectMetadata,
  type StorageProvider,
  type StorageRange,
  type StorageRangeResult,
  type StorageRef,
} from "./index"
import { requireB2Config, type B2Config } from "./b2-config"

function httpStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined
  const metadata = (error as { $metadata?: { httpStatusCode?: number } }).$metadata
  return metadata?.httpStatusCode
}

function isNotFound(error: unknown) {
  if (httpStatus(error) === 404) return true
  const name = (error as { name?: string } | null)?.name
  return name === "NotFound" || name === "NoSuchKey"
}

async function bodyToBuffer(body: unknown): Promise<Buffer> {
  if (!body) return Buffer.alloc(0)
  if (body instanceof Uint8Array) return Buffer.from(body)

  const chunks: Buffer[] = []
  for await (const chunk of body as AsyncIterable<Uint8Array>) {
    chunks.push(Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

function parseContentRange(value: string | undefined) {
  const match = value?.match(/^bytes\s+(\d+)-(\d+)\/(\d+)$/)
  if (!match) return null
  return {
    start: Number(match[1]),
    end: Number(match[2]),
    totalBytes: Number(match[3]),
  }
}

/**
 * Private Backblaze B2 object storage over the S3-compatible API.
 * Object keys are the stable references stored in the database/artifact JSON.
 */
export class B2StorageProvider implements StorageProvider {
  readonly id = "backblaze-b2"
  private readonly config: B2Config
  private readonly client: S3Client

  constructor(config: B2Config = requireB2Config()) {
    this.config = config
    this.client = new S3Client({
      region: config.region,
      endpoint: config.endpoint,
      // B2's S3 endpoint supports path-style addressing.
      forcePathStyle: true,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
    })
  }

  async put(input: {
    key: string
    data: Buffer | Uint8Array
    contentType: string
  }): Promise<StorageRef> {
    const data = Buffer.from(input.data)
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: input.key,
        Body: data,
        ContentType: input.contentType,
      })
    )

    return {
      provider: this.id,
      key: input.key,
      contentType: input.contentType,
      bytes: data.byteLength,
    }
  }

  async get(ref: { key: string }): Promise<Buffer> {
    const result = await this.client.send(
      new GetObjectCommand({ Bucket: this.config.bucket, Key: ref.key })
    )
    return bodyToBuffer(result.Body)
  }

  async getRange(
    ref: { key: string },
    range: StorageRange
  ): Promise<StorageRangeResult> {
    if (range.start < 0 || (range.end !== undefined && range.end < range.start)) {
      throw new StorageRangeNotSatisfiableError(0)
    }

    try {
      const result = await this.client.send(
        new GetObjectCommand({
          Bucket: this.config.bucket,
          Key: ref.key,
          Range: `bytes=${range.start}-${range.end ?? ""}`,
        })
      )
      const data = await bodyToBuffer(result.Body)
      const parsed = parseContentRange(result.ContentRange)

      if (parsed) {
        return {
          data,
          start: parsed.start,
          end: parsed.end,
          totalBytes: parsed.totalBytes,
        }
      }

      // A compliant S3 endpoint returns 206 for a range; if it ignored the
      // header, slice locally rather than serving the wrong bytes.
      const totalBytes = data.byteLength
      const end =
        range.end === undefined
          ? totalBytes - 1
          : Math.min(range.end, totalBytes - 1)
      if (range.start >= totalBytes || range.start > end) {
        throw new StorageRangeNotSatisfiableError(totalBytes)
      }
      return {
        data: data.subarray(range.start, end + 1),
        start: range.start,
        end,
        totalBytes,
      }
    } catch (error) {
      if (error instanceof StorageRangeNotSatisfiableError) throw error
      if (httpStatus(error) === 416) {
        const metadata = await this.head(ref).catch(() => null)
        throw new StorageRangeNotSatisfiableError(metadata?.size ?? 0)
      }
      throw error
    }
  }

  async delete(ref: { key: string }): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.config.bucket,
        Key: ref.key,
      })
    )
  }

  async has(ref: { key: string }): Promise<boolean> {
    return (await this.head(ref)) !== null
  }

  async head(ref: { key: string }): Promise<StorageObjectMetadata | null> {
    try {
      const result = await this.client.send(
        new HeadObjectCommand({ Bucket: this.config.bucket, Key: ref.key })
      )
      return {
        key: ref.key,
        size: result.ContentLength ?? 0,
        contentType: result.ContentType ?? "application/octet-stream",
        uploadedAt: result.LastModified ?? new Date(0),
      }
    } catch (error) {
      if (isNotFound(error)) return null
      throw error
    }
  }

  async list(
    prefix: string,
    options: { maxObjects?: number } = {}
  ): Promise<StorageListedObject[]> {
    const maxObjects = Math.max(1, options.maxObjects ?? 1000)
    const objects: StorageListedObject[] = []
    let continuationToken: string | undefined

    do {
      const page = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.config.bucket,
          Prefix: prefix,
          ContinuationToken: continuationToken,
          MaxKeys: Math.min(1000, maxObjects - objects.length),
        })
      )

      for (const item of page.Contents ?? []) {
        if (!item.Key) continue
        objects.push({
          key: item.Key,
          size: item.Size ?? 0,
          uploadedAt: item.LastModified ?? new Date(0),
        })
        if (objects.length >= maxObjects) break
      }

      continuationToken = page.IsTruncated
        ? page.NextContinuationToken
        : undefined
    } while (continuationToken && objects.length < maxObjects)

    return objects
  }

  async presignPut(input: {
    key: string
    contentType: string
    expiresInSeconds?: number
  }): Promise<string> {
    const command = new PutObjectCommand({
      Bucket: this.config.bucket,
      Key: input.key,
      ContentType: input.contentType,
    })
    return getSignedUrl(this.client, command, {
      expiresIn: Math.min(Math.max(input.expiresInSeconds ?? 600, 60), 3600),
    })
  }
}
