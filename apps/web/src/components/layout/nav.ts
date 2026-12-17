import type { LinkProps } from "@tanstack/react-router"
import type { Role } from "../../auth/session"

export type NavItem = {
  to: NonNullable<LinkProps["to"]>
  label: string
  // without roles, the item shows for everyone
  roles?: Role[]
}

export const navItems: NavItem[] = [
  { to: "/", label: "Catalog" },
  { to: "/dashboard", label: "Dashboard", roles: ["auctioneer"] },
  { to: "/wallet", label: "Wallet", roles: ["bidder"] },
  { to: "/my-bids", label: "My bids", roles: ["bidder"] },
]

export const roleLabel: Record<Role, string> = {
  bidder: "Bidder",
  auctioneer: "Auctioneer",
}
