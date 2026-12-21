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

function AuthForm({ mode }: { mode: Mode }) {
  const action = mode === "sign-in" ? signIn : signUp
  const [state, formAction, pending] = useActionState(action, initialState)
  const text = copy[mode]

  return (
    <Card className="w-full">
      <CardHeader>
        <CardTitle className="text-2xl font-semibold tracking-tight">
          {text.title}
        </CardTitle>
        <CardDescription>{text.description}</CardDescription>
      </CardHeader>

      <CardContent>
        <form action={formAction} className="space-y-5">
          {state.error ? (
            <Alert variant="destructive">
              <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={1.8} />
              <AlertDescription>{state.error}</AlertDescription>
            </Alert>
          ) : null}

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

export function SignInForm() {
  return <AuthForm mode="sign-in" />
}

export function SignUpForm() {
  return <AuthForm mode="sign-up" />
}
