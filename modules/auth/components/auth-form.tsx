"use client"

import * as React from "react"
import { useActionState } from "react"
import Link from "next/link"

import { HugeiconsIcon } from "@hugeicons/react"
import {
  AlertCircleIcon,
  EyeIcon,
  EyeOffIcon,
} from "@hugeicons/core-free-icons"

import { authClient } from "@/lib/auth-client"
import { signIn, signUp } from "@/modules/auth/actions"
import type { AuthActionState } from "@/modules/auth/types"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"

type Mode = "sign-in" | "sign-up"

const initialState: AuthActionState = {}

const copy = {
  "sign-in": {
    title: "Welcome back",
    description: "Sign in to pick up where you left off.",
    submit: "Sign in",
    pending: "Signing in…",
    prompt: "New to TaviBook?",
    action: "Create an account",
    href: "/sign-up",
  },
  "sign-up": {
    title: "Create your workspace",
    description: "Collect your sources and build on your ideas in one place.",
    submit: "Create account",
    pending: "Creating account…",
    prompt: "Already have an account?",
    action: "Sign in",
    href: "/sign-in",
  },
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4" fill="currentColor">
      <path d="M21.35 11.1h-9.18v2.98h5.27c-.23 1.42-1.67 4.16-5.27 4.16-3.17 0-5.76-2.62-5.76-5.86s2.59-5.86 5.76-5.86c1.8 0 3.01.77 3.7 1.43l2.52-2.43C16.97 3.97 14.77 3 12.17 3 6.99 3 2.8 7.19 2.8 12.38s4.19 9.38 9.37 9.38c5.41 0 9-3.8 9-9.16 0-.62-.07-1.09-.15-1.5Z" />
    </svg>
  )
}

function PasswordField({
  autoComplete,
  minLength,
}: {
  autoComplete: string
  minLength?: number
}) {
  const [visible, setVisible] = React.useState(false)

  return (
    <Field>
      <FieldLabel htmlFor="password">Password</FieldLabel>
      <FieldContent>
        <div className="relative">
          <Input
            id="password"
            name="password"
            type={visible ? "text" : "password"}
            autoComplete={autoComplete}
            minLength={minLength}
            required
            className="pr-10"
          />
          <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-1">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={visible ? "Hide password" : "Show password"}
              aria-pressed={visible}
              onClick={() => setVisible((current) => !current)}
              className="pointer-events-auto text-muted-foreground hover:text-foreground"
            >
              <HugeiconsIcon
                icon={visible ? EyeOffIcon : EyeIcon}
                strokeWidth={1.8}
              />
            </Button>
          </div>
        </div>
        {minLength ? (
          <FieldDescription>Use at least {minLength} characters.</FieldDescription>
        ) : null}
      </FieldContent>
    </Field>
  )
}

function AuthForm({
  mode,
  googleEnabled = false,
}: {
  mode: Mode
  googleEnabled?: boolean
}) {
  const action = mode === "sign-in" ? signIn : signUp
  const [state, formAction, pending] = useActionState(action, initialState)
  const [googlePending, setGooglePending] = React.useState(false)
  const [googleError, setGoogleError] = React.useState<string | null>(null)
  const text = copy[mode]
  const errorText = state.error ?? googleError

  async function handleGoogle() {
    setGoogleError(null)
    setGooglePending(true)
    try {
      const result = await authClient.signIn.social({
        provider: "google",
        callbackURL: "/",
      })
      if (result?.error) {
        setGoogleError(
          result.error.message ?? "Google sign-in could not be started."
        )
        setGooglePending(false)
      } else if (result?.data?.url) {
        window.location.assign(result.data.url)
      }
    } catch {
      setGoogleError("Google sign-in could not be started. Please try again.")
      setGooglePending(false)
    }
  }

  return (
    <Card className="w-full">
      <CardHeader>
        <CardTitle className="text-2xl font-semibold tracking-tight">
          {text.title}
        </CardTitle>
        <CardDescription>{text.description}</CardDescription>
      </CardHeader>

      <CardContent className="space-y-5">
        {errorText ? (
          <Alert variant="destructive">
            <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={1.8} />
            <AlertDescription>{errorText}</AlertDescription>
          </Alert>
        ) : null}

        {googleEnabled ? (
          <div className="space-y-4">
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={handleGoogle}
              disabled={pending || googlePending}
            >
              {googlePending ? <Spinner /> : <GoogleIcon />}
              Continue with Google
            </Button>
            <div className="flex items-center gap-3">
              <span className="h-px flex-1 bg-border" />
              <span className="text-[10px] tracking-[0.14em] text-muted-foreground uppercase">
                or use email
              </span>
              <span className="h-px flex-1 bg-border" />
            </div>
          </div>
        ) : null}

        <form action={formAction} className="space-y-5">
          <FieldGroup className="gap-4">
            {mode === "sign-up" ? (
              <Field>
                <FieldLabel htmlFor="name">Name</FieldLabel>
                <FieldContent>
                  <Input
                    id="name"
                    name="name"
                    type="text"
                    autoComplete="name"
                    required
                  />
                </FieldContent>
              </Field>
            ) : null}

            <Field>
              <FieldLabel htmlFor="email">Email</FieldLabel>
              <FieldContent>
                <Input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                />
              </FieldContent>
            </Field>

            <PasswordField
              autoComplete={mode === "sign-in" ? "current-password" : "new-password"}
              minLength={mode === "sign-up" ? 8 : undefined}
            />
          </FieldGroup>

          <Button type="submit" className="w-full" disabled={pending}>
            {pending ? <Spinner /> : null}
            {pending ? text.pending : text.submit}
          </Button>
        </form>
      </CardContent>

      <CardFooter className="justify-center gap-1 border-t text-sm text-muted-foreground">
        <span>{text.prompt}</span>
        <Button
          variant="ghost"
          size="sm"
          nativeButton={false}
          render={<Link href={text.href} />}
          className="-mx-2 h-7 px-2"
        >
          {text.action}
        </Button>
      </CardFooter>
    </Card>
  )
}

export function SignInForm({ googleEnabled }: { googleEnabled?: boolean }) {
  return <AuthForm mode="sign-in" googleEnabled={googleEnabled} />
}

export function SignUpForm({ googleEnabled }: { googleEnabled?: boolean }) {
  return <AuthForm mode="sign-up" googleEnabled={googleEnabled} />
}
