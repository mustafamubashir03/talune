import { Readable } from "node:stream"

import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  send: vi.fn(),
  getSignedUrl: vi.fn(),
}))

vi.mock("@aws-sdk/client-s3", () => {
  class Command {
    input: unknown
    constructor(input: unknown) {
      this.input = input
    }
  }
  return {
    S3Client: class {
      send = mocks.send
    },
    PutObjectCommand: class extends Command {},
    GetObjectCommand: class extends Command {},
    HeadObjectCommand: class extends Command {},
    DeleteObjectCommand: class extends Command {},
    ListObjectsV2Command: class extends Command {},
  }
})
vi.mock("@aws-sdk/s3-request-presigner", () => ({
  getSignedUrl: mocks.getSignedUrl,
}))

import { B2StorageProvider } from "./b2"
import { b2ConfigFromEnv, requireB2Config } from "./b2-config"

const config = {
  endpoint: "https://s3.us-west-004.backblazeb2.com",
  region: "us-west-004",
  bucket: "talune-test",
  accessKeyId: "test-id",
  secretAccessKey: "test-secret",
}

function commandInput(index = 0) {
  return (mocks.send.mock.calls[index]![0] as { input: Record<string, unknown> })
    .input
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe("B2 configuration", () => {
  it("is absent until every credential is present", () => {
    expect(b2ConfigFromEnv({})).toBeNull()
    expect(
      b2ConfigFromEnv({ B2_ENDPOINT: "https://example.invalid" })
    ).toBeNull()
    expect(() => requireB2Config({})).toThrow("not configured")
  })

  it("reads the S3-compatible endpoint settings", () => {
    expect(
      b2ConfigFromEnv({
        B2_ENDPOINT: config.endpoint,
        B2_REGION: config.region,
        B2_BUCKET: config.bucket,
        B2_ACCESS_KEY_ID: config.accessKeyId,
        B2_SECRET_ACCESS_KEY: config.secretAccessKey,
      })
    ).toEqual(config)
  })
})

describe("B2 storage adapter", () => {
  it("puts private objects with the exact key and content type", async () => {
    mocks.send.mockResolvedValue({})
    const provider = new B2StorageProvider(config)

    const ref = await provider.put({
      key: "audio-overviews/ws/art/overview.mp3",
      data: Buffer.from("abc"),
      contentType: "audio/mpeg",
    })

    expect(commandInput()).toMatchObject({
      Bucket: config.bucket,
      Key: "audio-overviews/ws/art/overview.mp3",
      ContentType: "audio/mpeg",
    })
    expect(ref).toEqual({
      provider: "backblaze-b2",
      key: "audio-overviews/ws/art/overview.mp3",
      contentType: "audio/mpeg",
      bytes: 3,
    })
  })

  it("maps head metadata and treats a missing object as null", async () => {
    mocks.send.mockResolvedValueOnce({
      ContentLength: 12,
      ContentType: "audio/mpeg",
      LastModified: new Date("2026-12-21T00:00:00Z"),
    })
    const provider = new B2StorageProvider(config)

    expect(await provider.head({ key: "a.mp3" })).toMatchObject({
      key: "a.mp3",
      size: 12,
      contentType: "audio/mpeg",
    })

    mocks.send.mockRejectedValueOnce(
      Object.assign(new Error("Not Found"), {
        $metadata: { httpStatusCode: 404 },
      })
    )
    expect(await provider.head({ key: "missing.mp3" })).toBeNull()
  })

  it("reads a byte range from S3 metadata", async () => {
    mocks.send.mockResolvedValueOnce({
      Body: Readable.from([Buffer.from("2345")]),
      ContentRange: "bytes 2-5/10",
    })
    const provider = new B2StorageProvider(config)

    const result = await provider.getRange({ key: "a.mp3" }, { start: 2, end: 5 })

    expect(commandInput()).toMatchObject({ Range: "bytes=2-5" })
    expect(result).toEqual({
      data: Buffer.from("2345"),
      start: 2,
      end: 5,
      totalBytes: 10,
    })
  })

  it("lists a bounded page of objects", async () => {
    mocks.send.mockResolvedValueOnce({
      Contents: [
        { Key: "uploads/a.pdf", Size: 1, LastModified: new Date(0) },
        { Key: "uploads/b.pdf", Size: 2, LastModified: new Date(0) },
      ],
      IsTruncated: false,
    })
    const provider = new B2StorageProvider(config)

    expect(await provider.list("uploads/", { maxObjects: 10 })).toHaveLength(2)
    expect(commandInput()).toMatchObject({ Prefix: "uploads/", MaxKeys: 10 })
  })

  it("presigns a PUT for one key and content type", async () => {
    mocks.getSignedUrl.mockResolvedValue("https://signed.example/put")
    const provider = new B2StorageProvider(config)

    const url = await provider.presignPut({
      key: "uploads/u/w/b/1-notes.txt",
      contentType: "text/plain",
      expiresInSeconds: 600,
    })

    expect(url).toBe("https://signed.example/put")
    expect(mocks.getSignedUrl).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        input: expect.objectContaining({
          Bucket: config.bucket,
          Key: "uploads/u/w/b/1-notes.txt",
          ContentType: "text/plain",
        }),
      }),
      { expiresIn: 600 }
    )
  })

  it("deletes by exact key", async () => {
    mocks.send.mockResolvedValue({})
    const provider = new B2StorageProvider(config)

    await provider.delete({ key: "uploads/a.pdf" })
    expect(commandInput()).toMatchObject({
      Bucket: config.bucket,
      Key: "uploads/a.pdf",
    })
  })
})
