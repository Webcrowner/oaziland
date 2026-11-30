import type { ComponentType } from "react";
import { IconCreditCard, IconFileText, IconShoppingBag, IconSparkles } from "@/components/Icons";

export interface MarketplaceNavItem {
  href: string;
  /** Key in the DashboardNav translations. */
  label: string;
  icon: ComponentType<{ size?: number; className?: string }>;
}

/** Buying and selling links shared by the role sidebars and the account sidebar, so both show the same Marketplace section. */
export const MARKETPLACE_NAV_ITEMS: MarketplaceNavItem[] = [
  { href: "/marketplace", label: "browseTheStore", icon: IconShoppingBag },
  { href: "/marketplace/sell", label: "sellAnItem", icon: IconSparkles },
  { href: "/marketplace/my-listings", label: "myListings", icon: IconFileText },
  { href: "/marketplace/orders", label: "ordersBuyingSelling", icon: IconCreditCard },
  { href: "/marketplace/offers", label: "offers", icon: IconFileText },
  { href: "/marketplace/cart", label: "myCart", icon: IconShoppingBag },
  { href: "/marketplace/shop-settings", label: "myShop", icon: IconShoppingBag },
  { href: "/marketplace/dashboard", label: "sellerDashboard", icon: IconSparkles },
];
