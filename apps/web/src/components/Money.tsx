import { Text, type TextProps } from "@mantine/core"
import { formatCents } from "../lib/format"

type Props = TextProps & { cents: number }

// Fixed-width digits so values do not jump when the bid changes.
export function Money({ cents, ...props }: Props) {
  return (
    <Text
      component="span"
      inherit
      style={{ fontVariantNumeric: "tabular-nums" }}
      {...props}
    >
      {formatCents(cents)}
    </Text>
  )
}
