import { Alert, Button, PasswordInput, Stack, TextInput } from "@mantine/core"
import { useForm } from "@mantine/form"
import { IconAlertCircle } from "@tabler/icons-react"
import { useQueryClient } from "@tanstack/react-query"
import { createFileRoute, useRouter } from "@tanstack/react-router"
import { zod4Resolver } from "mantine-form-zod-resolver"
import { useState } from "react"
import { z } from "zod"
import { usePostApiAuthLogin } from "../api/generated/api"
import { requireGuest, safeRedirect, setSession } from "../auth/session"
import { AuthCard } from "../components/auth/AuthCard"
import { RouterAnchor } from "../components/RouterAnchor"
import { applyApiError } from "../lib/form"

const schema = z.object({
  email: z.email("Enter a valid email"),
  password: z.string().min(1, "Enter your password"),
})

export const Route = createFileRoute("/login")({
  validateSearch: z.object({
    redirect: z.string().optional().catch(undefined),
  }),
  beforeLoad: requireGuest,
  component: LoginPage,
})

function LoginPage() {
  const { redirect } = Route.useSearch()
  const router = useRouter()
  const queryClient = useQueryClient()
  const login = usePostApiAuthLogin()
  const [formError, setFormError] = useState<string | null>(null)

  const form = useForm({
    mode: "uncontrolled",
    initialValues: { email: "", password: "" },
    validate: zod4Resolver(schema),
  })

  const submit = form.onSubmit((values) => {
    setFormError(null)
    login.mutate(
      { data: values },
      {
        onSuccess: (res) => {
          setSession(queryClient, res.data)
          router.history.push(safeRedirect(redirect))
        },
        onError: (err) => setFormError(applyApiError(err, form.setFieldError)),
      },
    )
  })

  return (
    <AuthCard
      title="Log in"
      subtitle={
        <>
          Don't have an account?{" "}
          <RouterAnchor to="/signup" search={{ redirect }} size="sm">
            Create account
          </RouterAnchor>
        </>
      }
    >
      <form onSubmit={submit} noValidate>
        <Stack>
          {formError && (
            <Alert color="red" icon={<IconAlertCircle size={18} />}>
              {formError}
            </Alert>
          )}
          <TextInput
            label="Email"
            placeholder="you@example.com"
            autoComplete="email"
            required
            key={form.key("email")}
            {...form.getInputProps("email")}
          />
          <PasswordInput
            label="Password"
            autoComplete="current-password"
            required
            key={form.key("password")}
            {...form.getInputProps("password")}
          />
          <Button type="submit" fullWidth loading={login.isPending}>
            Log in
          </Button>
        </Stack>
      </form>
    </AuthCard>
  )
}
