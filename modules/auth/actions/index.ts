"use server"

import { headers } from "next/headers"
import { redirect } from "next/navigation"

import { auth } from "@/lib/auth"
import { apiError } from "@/lib/api/responses"
import type { AuthActionState } from "@/modules/auth/types"

function errorMessage(error: unknown) {
  const body = (error as { body?: { message?: string } })?.body

  if (body?.message) return body.message
  if (error instanceof Error && error.message) return error.message

  return "We couldn’t complete that request. Please try again."
}

export async function signIn(
  _state: AuthActionState,
  formData: FormData
): Promise<AuthActionState> {
  try {
    await auth.api.signInEmail({
      body: {
        email: String(formData.get("email") ?? ""),
        password: String(formData.get("password") ?? ""),
      },
      headers: await headers(),
    })
  } catch (error) {
    return { error: errorMessage(error) }
  }

  redirect("/")
}

export async function signUp(
  _state: AuthActionState,
  formData: FormData
): Promise<AuthActionState> {
  try {
    await auth.api.signUpEmail({
      body: {
        name: String(formData.get("name") ?? ""),
        email: String(formData.get("email") ?? ""),
        password: String(formData.get("password") ?? ""),
      },
      headers: await headers(),
    })
  } catch (error) {
    return { error: errorMessage(error) }
  }

  redirect("/")
}

export async function signOut(): Promise<void> {
  try {
    await auth.api.signOut({ headers: await headers() })
  } catch {
    // A stale session should still land on the sign-in page.
  }

  redirect("/sign-in")
}

export async function requireAuth(): Promise<void> {
  const session = await auth.api.getSession({ headers: await headers() })

  if (!session) {
    redirect("/sign-in")
  }
}

export async function requireUnauth(): Promise<void> {
  const session = await auth.api.getSession({ headers: await headers() })

  if (session) {
    redirect("/")
  }
}

export async function getSessionUser() {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session?.user) return null

  return session.user
}

export async function unauthorizedResponse() {
  return apiError(401, "unauthorized", "Sign in to continue.")
}

export async function notFoundResponse() {
  return apiError(
    404,
    "not_found",
    "We couldn’t find that in your account. It may have been deleted."
  )
}

export async function internalServerErrorResponse() {
  return apiError(
    500,
    "internal_error",
    "We couldn’t complete that request. Please try again."
  )
}
