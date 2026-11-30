import { z } from "zod"

/**
 * Video-generation artifact model.
 *
 * The job lifecycle lives in the `VideoJob` table; the artifact records the
 * final rendered output once actually ready. Binary output is referenced via
 * storage, never embedded.
 */

export const videoArtifactSchema = z.object({
  title: z.string().min(1).max(160),
  provider: z.string(),
  model: z.string().nullable().default(null),
  format: z.enum(["narrated-slides", "text-to-video", "image-to-video", "presentation"]).default("narrated-slides"),
  aspectRatio: z.enum(["16:9", "9:16", "1:1", "4:3"]).default("16:9"),
  language: z.string().min(1).max(40).default("English"),
  targetDurationSeconds: z.number().int().positive().optional(),
  durationSeconds: z.number().nonnegative().optional(),
  /** Scene count for rendered videos. */
  sceneCount: z.number().int().nonnegative().optional(),
  captions: z.boolean().default(false),
  narration: z.boolean().default(true),
  video: z
    .object({
      provider: z.string(),
      key: z.string(),
      contentType: z.string(),
      bytes: z.number().int().nonnegative(),
      url: z.string().optional(),
    })
    .nullable()
    .default(null),
  /** Link back to the async job. */
  jobId: z.string().nullable().default(null),
  sources: z.array(z.object({ sourceId: z.string(), sourceTitle: z.string() })).default([]),
  /** Grounded script retained for transparency. */
  script: z.string().nullable().default(null),
  generatedAt: z.string().optional(),
})

export type VideoArtifact = z.infer<typeof videoArtifactSchema>

export function emptyVideoArtifact(): VideoArtifact {
  return {
    title: "Video",
    provider: "unknown",
    model: null,
    format: "narrated-slides",
    aspectRatio: "16:9",
    language: "English",
    captions: false,
    narration: true,
    video: null,
    jobId: null,
    sources: [],
    script: null,
  }
}
