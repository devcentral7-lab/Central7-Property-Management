import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { socialManagerPathAllowed } from "@/lib/constants";
import { REQUEST_ACTOR_HEADER, signRequestActor } from "./request-actor";
import type { SessionActor } from "@/lib/auth";

export async function updateSession(request: NextRequest) {
  const requestHeaders = new Headers(request.headers);
  requestHeaders.delete(REQUEST_ACTOR_HEADER);
  const refreshedCookies: { name: string; value: string; options?: Parameters<typeof supabaseResponse.cookies.set>[2] }[] = [];
  let supabaseResponse = NextResponse.next({ request: { headers: requestHeaders } });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          requestHeaders.set("cookie", request.cookies.toString());
          supabaseResponse = NextResponse.next({ request: { headers: requestHeaders } });
          cookiesToSet.forEach(({ name, value, options }) =>
            { refreshedCookies.push({ name, value, options }); supabaseResponse.cookies.set(name, value, options); },
          );
        },
      },
    },
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const path = request.nextUrl.pathname;
  let actor: SessionActor = { kind: "none" };
  if (user && (path.startsWith("/app") || path.startsWith("/agent") || path.startsWith("/api") || path.startsWith("/p/") || path.startsWith("/search"))) {
    const { data: profile } = await supabase.from("profiles")
      .select("id, display_name, mobile_number, role, photo_drive_id, active").eq("id", user.id).maybeSingle();
    if (profile?.active) actor = { kind: "staff", profile };
    else {
      const { data: agent } = await supabase.from("users")
        .select("id, username, company_name, contact_person, status, active").eq("auth_user_id", user.id).maybeSingle();
      if (agent?.active && agent.status === "Approved") actor = { kind: "agent", agent };
    }
  }
  // Public/login routes without an actor lookup keep the server-side fallback.
  if (!user || actor.kind !== "none" || path.startsWith("/app") || path.startsWith("/agent") || path.startsWith("/api")) {
    const signed = await signRequestActor(actor, request.cookies.getAll());
    if (signed) requestHeaders.set(REQUEST_ACTOR_HEADER, signed);
  }
  requestHeaders.set("cookie", request.cookies.toString());
  supabaseResponse = NextResponse.next({ request: { headers: requestHeaders } });
  for (const cookie of refreshedCookies) supabaseResponse.cookies.set(cookie.name, cookie.value, cookie.options);

  // Server actions must get an action response, not a redirect to an HTML page
  // (the client throws "An unexpected response was received from the server").
  // Each action enforces its own auth, e.g. signOut, requireProfile().
  const isServerAction =
    request.method === "POST" && request.headers.has("next-action");
  if (isServerAction) return supabaseResponse;

  const isLogin = path === "/login" || path.startsWith("/login/");
  const isAuthContinue = path.startsWith("/auth/");
  const isHome = path === "/";
  const isPublic =
    path.startsWith("/search") || path.startsWith("/p/");
  const isStaffApp = path.startsWith("/app");
  const isAgentApp = path.startsWith("/agent");

  if (isHome) {
    const url = request.nextUrl.clone();
    url.pathname = user ? "/auth/continue" : "/login";
    return NextResponse.redirect(url);
  }

  if (!user && (isStaffApp || isAgentApp || isAuthContinue)) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", path.startsWith("/auth") ? "/auth/continue" : path);
    return NextResponse.redirect(url);
  }

  if (!user && !isLogin && !isPublic) {
    // allow other unknown public paths through; protected prefixes handled above
  }

  if (user && isLogin) {
    const url = request.nextUrl.clone();
    url.pathname = "/auth/continue";
    return NextResponse.redirect(url);
  }

  if (user && isStaffApp) {
    const profile = actor.kind === "staff" ? actor.profile : null;
    if (!profile?.active) {
      const url = request.nextUrl.clone();
      url.pathname = "/auth/continue";
      return NextResponse.redirect(url);
    }
    if (profile.role === "Social Media Manager" && !socialManagerPathAllowed(path)) {
      const url = request.nextUrl.clone();
      url.pathname = "/app";
      url.search = "";
      return NextResponse.redirect(url);
    }
  }

  if (user && isAgentApp) {
    const agent = actor.kind === "agent" ? actor.agent : null;
    if (!(agent?.status === "Approved" && agent.active)) {
      const url = request.nextUrl.clone();
      url.pathname = "/auth/continue";
      return NextResponse.redirect(url);
    }
  }

  return supabaseResponse;
}
