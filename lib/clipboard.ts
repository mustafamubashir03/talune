import { toast } from "sonner"

/** One clipboard path for answers, sources, and artifacts. */
export async function copyText(text: string, message = "Copied") {
  if (!text.trim()) return

  try {
    await navigator.clipboard.writeText(text)
    toast.success(message)
  } catch {
    toast.error("Couldn’t copy to the clipboard.")
  }
}
