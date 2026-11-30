import { spawn } from "node:child_process"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

const FFMPEG = process.env.FFMPEG_PATH?.trim() || "ffmpeg"
const FFPROBE = process.env.FFPROBE_PATH?.trim() || "ffprobe"

export class FfmpegUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "FfmpegUnavailableError"
  }
}

export async function isFfmpegAvailable(): Promise<boolean> {
  try {
    await run(FFMPEG, ["-version"], { timeoutMs: 8000 })
    return true
  } catch {
    return false
  }
}

function run(cmd: string, args: string[], options: { timeoutMs?: number } = {}): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true })
    let stdout = ""
    let stderr = ""
    const timer = setTimeout(() => {
      child.kill("SIGKILL")
      reject(new FfmpegUnavailableError(`${cmd} timed out`))
    }, options.timeoutMs ?? 120_000)
    child.stdout.on("data", (d) => { stdout += d.toString() })
    child.stderr.on("data", (d) => { stderr += d.toString() })
    child.on("error", (err) => { clearTimeout(timer); reject(err) })
    child.on("close", (code) => {
      clearTimeout(timer)
      if (code === 0) resolve({ stdout, stderr })
      else reject(new FfmpegUnavailableError(`${cmd} exited ${code}: ${stderr.slice(-800)}`))
    })
  })
}

/** Concatenate MP3 segments into one MP3 (re-encode for clean joins). */
export async function concatAudioSegments(segments: Buffer[], opts: { format?: "mp3" } = {}): Promise<Buffer> {
  if (segments.length === 0) throw new FfmpegUnavailableError("No audio segments to concatenate")
  if (segments.length === 1) return segments[0]!

  const dir = await mkdtemp(path.join(tmpdir(), "talune-audio-"))
  try {
    const listPath = path.join(dir, "list.txt")
    const entries: string[] = []
    for (const [i, segment] of segments.entries()) {
      const segPath = path.join(dir, `seg-${i}.mp3`)
      await writeFile(segPath, segment)
      entries.push(`file '${segPath.replace(/\\/g, "/")}'`)
    }
    await writeFile(listPath, entries.join("\n"))

    const outPath = path.join(dir, `out.${opts.format ?? "mp3"}`)
    await run(FFMPEG, [
      "-y", "-hide_banner", "-loglevel", "error",
      "-f", "concat", "-safe", "0", "-i", listPath,
      "-c:a", "libmp3lame", "-q:a", "4",
      outPath,
    ])
    return await readFile(outPath)
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** Measure duration of an audio buffer (seconds) via ffprobe. Returns null if unavailable. */
export async function probeDurationSeconds(data: Buffer, extension = "mp3"): Promise<number | null> {
  const dir = await mkdtemp(path.join(tmpdir(), "talune-probe-"))
  try {
    const file = path.join(dir, `in.${extension}`)
    await writeFile(file, data)
    const { stdout } = await run(FFPROBE, [
      "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", file,
    ], { timeoutMs: 20_000 })
    const value = Number(stdout.trim())
    return Number.isFinite(value) ? value : null
  } catch {
    return null
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

export function resolveFontFile(): string | null {
  const envFont = process.env.FFMPEG_FONT?.trim()
  if (envFont) return envFont
  const candidates = process.platform === "win32"
    ? ["C:\\Windows\\Fonts\\arial.ttf", "C:\\Windows\\Fonts\\segoeui.ttf", "C:\\Windows\\Fonts\\calibri.ttf"]
    : ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf", "/usr/share/fonts/TTF/DejaVuSans.ttf"]
  // existence check is async; caller passes through; ffmpeg will error if missing
  return candidates[0] ?? null
}

export async function checkFontFile(p: string | null): Promise<string | null> {
  if (!p) return null
  try { const { stat } = await import("node:fs/promises"); await stat(p); return p } catch { return null }
}

export async function ffmpegRun(args: string[], timeoutMs = 180_000): Promise<void> {
  await run(FFMPEG, args, { timeoutMs })
}

