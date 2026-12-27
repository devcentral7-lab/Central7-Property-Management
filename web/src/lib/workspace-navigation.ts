import type { SidebarNavItem } from "@/app/app/app-sidebar";

export const CRM_NAV_ITEMS: SidebarNavItem[] = [
  { href: "/app/crm", label: "Dashboard", icon: "home", match: "exact" },
  { href: "/app/crm?view=list&tab=calls&new=call", label: "Record Call", icon: "plus" },
  { href: "/app/crm?view=list&tab=all", label: "Clients", icon: "users" },
  { href: "/app/crm?view=list&tab=calls", label: "Calls", icon: "phone" },
  { href: "/app/crm?view=list&tab=inquiries", label: "Inquiries", icon: "folder" },
  { href: "/app/crm?view=list&tab=appointments", label: "Appointments", icon: "calendar" },
  { href: "/app/crm?view=calendar", label: "Calendar", icon: "calendar" },
  { href: "/app/crm?view=list&tab=offers", label: "Offers", icon: "finance" },
  { href: "/app/crm?view=list&tab=legal", label: "Legal", icon: "folder" },
  { href: "/app/crm?view=list&tab=closed", label: "Closed Inquiries", icon: "check" },
];

export function isCrmWorkspacePath(pathname: string): boolean {
  return pathname === "/app/crm" || pathname.startsWith("/app/crm/");
}
