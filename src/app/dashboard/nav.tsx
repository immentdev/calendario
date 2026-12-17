"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/dashboard/events", label: "Tipi di evento" },
  { href: "/dashboard/bookings", label: "Appuntamenti" },
  { href: "/dashboard/availability", label: "Disponibilità" },
  { href: "/dashboard/teams", label: "Team" },
  { href: "/dashboard/integrations", label: "Integrazioni" },
];

export function DashboardNav() {
  const path = usePathname();
  return (
    <nav aria-label="Sezioni" className="flex gap-1 overflow-x-auto md:flex-col">
      {ITEMS.map((i) => {
        const on = path === i.href || path.startsWith(`${i.href}/`);
        return (
          <Link key={i.href} href={i.href} aria-current={on ? "page" : undefined}
            className={`whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold ${on ? "bg-imm-blue/10 text-imm-blue" : "text-imm-blue-mid hover:bg-imm-neutral-mid"}`}>
            {i.label}
          </Link>
        );
      })}
    </nav>
  );
}
