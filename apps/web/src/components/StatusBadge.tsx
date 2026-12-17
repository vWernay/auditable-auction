import { Badge, type BadgeProps } from "@mantine/core"
import { lotStatusColor } from "../theme"

type LotStatus = keyof typeof lotStatusColor

const labels: Record<LotStatus, string> = {
  live: "Live",
  scheduled: "Scheduled",
  ended: "Ended",
  cancelled: "Cancelled",
}

export function StatusBadge({
  status,
  ...props
}: BadgeProps & { status: LotStatus }) {
  return (
    <Badge color={lotStatusColor[status]} {...props}>
      {labels[status]}
    </Badge>
  )
}
