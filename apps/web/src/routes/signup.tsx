import { Alert, Button, PasswordInput, Stack, TextInput } from "@mantine/core"
import { useForm } from "@mantine/form"
import { IconAlertCircle } from "@tabler/icons-react"
import { useQueryClient } from "@tanstack/react-query"
import { createFileRoute, useRouter } from "@tanstack/react-router"
import { zod4Resolver } from "mantine-form-zod-resolver"
import { useState } from "react"
import { z } from "zod"
import { usePostApiAuthRegister } from "../api/generated/api"
import { requireGuest, safeRedirect, setSession } from "../auth/session"
import { AuthCard } from "../components/auth/AuthCard"
import { RouterAnchor } from "../components/RouterAnchor"
import { applyApiError } from "../lib/form"

const schema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter your name")
    .max(100, "Maximum 100 characters"),
  email: z.email("Enter a valid email"),
  password: z
    .string()
    .min(8, "The password must be at least 8 characters")
    .max(128, "Maximum 128 characters"),
})

export const Route = createFileRoute("/signup")({
  validateSearch: z.object({
    redirect: z.string().optional().catch(undefined),
  }),
  beforeLoad: requireGuest,
  component: RegisterPage,
})

function RegisterPage() {
  const { redirect } = Route.useSearch()
  const router = useRouter()
  const queryClient = useQueryClient()
  const register = usePostApiAuthRegister()
  const [formError, setFormError] = useState<string | null>(null)

  const form = useForm({
    mode: "controlled",
    initialValues: {
      name: "",
      email: "",
      password: "",
    },
    validate: zod4Resolver(schema),
  })

  const submit = form.onSubmit((values) => {
    setFormError(null)
    register.mutate(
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
      title="Create a bidder account"
      subtitle={
        <>
          Already have an account?{" "}
          <RouterAnchor to="/login" search={{ redirect }} size="sm">
            Log in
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
            label="Name"
            autoComplete="name"
            required
            {...form.getInputProps("name")}
          />
          <TextInput
            label="Email"
            placeholder="you@example.com"
            autoComplete="email"
            required
            {...form.getInputProps("email")}
          />
          <PasswordInput
            label="Password"
            description="Minimum 8 characters"
            autoComplete="new-password"
            required
            {...form.getInputProps("password")}
          />
          <Button type="submit" fullWidth loading={register.isPending}>
            Create account
          </Button>
        </Stack>
      </form>
    </AuthCard>
  )
}
