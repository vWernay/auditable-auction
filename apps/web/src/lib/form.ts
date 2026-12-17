import { ApiError } from "../api/fetcher"

// Moves an API error to the right field. Returns the general message when there is no field to show it on
export function applyApiError(
  error: unknown,
  setFieldError: (field: string, message: string) => void,
): string | null {
  if (!(error instanceof ApiError)) {
    return "Could not reach the server. Try again."
  }
  if (error.code === "VALIDATION_ERROR") {
    const issues = (error.details?.issues ?? []) as { path: string }[]
    for (const issue of issues) {
      setFieldError(issue.path.replace(/^\//, ""), "Invalid value")
    }
    return null
  }
  return error.message
}
