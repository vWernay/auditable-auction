import { Alert, Button, Container, Stack, Text, Title } from "@mantine/core"
import { IconAlertCircle } from "@tabler/icons-react"
import { Link } from "@tanstack/react-router"
import { ApiError } from "../api/fetcher"

function messageOf(error: unknown) {
  // UNKNOWN: the response was not in the API format (server down, proxy).
  if (error instanceof ApiError && error.code !== "UNKNOWN")
    return error.message
  return "Could not reach the server. Try again in a moment."
}

// For query failures inside a screen
export function ErrorState({
  error,
  onRetry,
}: {
  error: unknown
  onRetry?: () => void
}) {
  return (
    <Alert
      color="red"
      icon={<IconAlertCircle size={18} />}
      title="Could not load"
    >
      <Stack gap="xs" align="flex-start">
        <Text size="sm">{messageOf(error)}</Text>
        {onRetry && (
          <Button size="xs" variant="default" onClick={onRetry}>
            Try again
          </Button>
        )}
      </Stack>
    </Alert>
  )
}

// Full page. Route that does not exist
export function NotFound() {
  return (
    <Container size="xs" py={80} ta="center">
      <Text c="dimmed" fw={700} fz={56}>
        404
      </Text>
      <Title order={2} mt="xs">
        Page not found
      </Title>
      <Text c="dimmed" mt="sm">
        This page does not exist or the lot was removed.
      </Text>
      <Button component={Link} to="/" variant="default" mt="lg">
        Back to the catalog
      </Button>
    </Container>
  )
}

// Full page. Unexpected error in a route.
export function RouteError({
  error,
  reset,
}: {
  error: unknown
  reset: () => void
}) {
  return (
    <Container size="xs" py={80}>
      <ErrorState error={error} onRetry={reset} />
    </Container>
  )
}
