import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { canAccessSocialQueue, requireProfile } from "@/lib/auth";
import { signOut } from "@/app/app/actions";
import { PropertyModalProvider } from "@/app/app/properties/property-modal";
import { CitiesProvider } from "@/components/cities-context";
import { loadCities } from "@/lib/cities-server";
import { CRM_NAV_ITEMS } from "@/lib/workspace-navigation";
import { AppSidebar, type SidebarNavItem } from "./app-sidebar";
import { NavigationPendingProvider, PendingMain } from "./navigation-pending";
import { SIDEBAR_COOKIE } from "./sidebar-cookie";

export default async function AppLayout({
  children,
  modal,
}: {
  children: React.ReactNode;
  modal: React.ReactNode;
}) {
  let profile;
  try {
    profile = await requireProfile({ allowSocialManager: true });
  } catch {
    redirect("/auth/continue");
  }

  const isAdmin = profile.role === "Admin";
  const isSocialManager = profile.role === "Social Media Manager";
  const [cookieStore, socialAccess, cities] = await Promise.all([
    cookies(),
    isAdmin || isSocialManager ? true : canAccessSocialQueue(profile),
    isSocialManager ? Promise.resolve([]) : loadCities(),
  ]);
  const sidebarCollapsed = cookieStore.get(SIDEBAR_COOKIE)?.value === "collapsed";
  const socialOk = isAdmin || isSocialManager || socialAccess;

  const propertyNav: SidebarNavItem[] = isSocialManager
    ? []
    : isAdmin
      ? [{ href: "/app/properties", label: "Properties", icon: "folder" }]
      : [
          { href: "/app/properties", label: "Search Property", icon: "search" },
          { href: "/app/add-property", label: "Add Property", icon: "plus" },
          { href: "/app/my-properties", label: "My Properties", icon: "folder" },
        ];

  const nav: SidebarNavItem[] = isSocialManager
    ? [
        { href: "/app", label: "My Dashboard", icon: "home", match: "exact" },
        {
          href: "/app/social-queue",
          label: "Social Media Queue",
          icon: "queue",
        },
        { href: "/app/account", label: "Profile", icon: "account" },
      ]
    : [
        { href: "/app", label: "My Dashboard", icon: "home", match: "exact" },
        { href: "/app/my-requests", label: "My Requests", icon: "activity" },
        ...propertyNav,
        { href: "/app/complexes", label: "Apartment Complexes", icon: "building" },
        ...(isAdmin
          ? ([
              { href: "/app/cities", label: "Cities", icon: "map" },
              { href: "/app/agents", label: "Agents", icon: "agents" },
              {
                href: "/app/user-management",
                label: "Users",
                icon: "users",
                match: "exact",
              },
              {
                href: "/app/admin-approvals",
                label: "Admin Approvals",
                icon: "check",
              },
              {
                href: "/app/ikman-republish",
                label: "Ikman Republish",
                icon: "ikman",
              },
              { href: "/app/activity", label: "Activity Log", icon: "activity" },
              { href: "/app/finance", label: "Finance", icon: "finance" },
            ] as SidebarNavItem[])
          : []),
        ...(!isAdmin ? ([{ href: "/app/agents", label: "Agents", icon: "agents" }] as SidebarNavItem[]) : []),
        ...(socialOk
          ? ([
              {
                href: "/app/social-queue",
                label: "Social Media Queue",
                icon: "queue",
              },
            ] as SidebarNavItem[])
          : []),
        ...(!isAdmin
          ? ([
              {
                href: "/app/ikman-decisions",
                label: "Ikman Decisions",
                icon: "ikman",
              },
            ] as SidebarNavItem[])
          : []),
        { href: "/app/account", label: "Profile", icon: "account" },
      ];

  return (
    <CitiesProvider cities={cities}>
      <PropertyModalProvider>
        <NavigationPendingProvider>
          <div className="flex min-h-screen flex-col bg-[var(--bg)] lg:flex-row">
            <AppSidebar
              items={nav}
              crmItems={isAdmin ? CRM_NAV_ITEMS : undefined}
              displayName={profile.display_name}
              role={profile.role}
              signOutAction={signOut}
              initialCollapsed={sidebarCollapsed}
            />
            <div className="flex min-w-0 flex-1 flex-col">
              <PendingMain className="flex-1 px-4 py-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-6 lg:overflow-auto lg:px-8">
                {children}
              </PendingMain>
            </div>
          </div>
        </NavigationPendingProvider>
        {isSocialManager ? null : modal}
      </PropertyModalProvider>
    </CitiesProvider>
  );
}
