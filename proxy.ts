import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const isInvestorApi = pathname.startsWith("/api/investment/");
  if (["/api/investment/applications", "/api/investment/register"].includes(pathname)) return NextResponse.next();
  const isLogin = pathname === "/investment/login";
  if (isLogin || pathname === "/investment") return NextResponse.next();
  const isPasswordReset = pathname === "/investment/reset-password";
  const isOnboarding = pathname === "/investment/onboarding" || pathname === "/investment/verification-pending";
  const isInvitation = pathname.startsWith("/investment/invite/");
  const url = process.env.INVESTOR_SUPABASE_URL;
  const key = process.env.INVESTOR_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    const redirect = NextResponse.redirect(new URL("/investment/login?error=configuration", request.url));
    redirect.headers.set("X-Robots-Tag", "noindex, nofollow");
    return redirect;
  }

  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      }
    }
  });

  const { data: { user } } = await supabase.auth.getUser();
  if (isInvestorApi) {
    if (user?.app_metadata?.must_change_password === true && pathname !== "/api/investment/first-password") {
      return NextResponse.json({ error: "Change your temporary password before accessing your account." }, { status: 403, headers: { "Cache-Control": "private, no-store" } });
    }
    return response;
  }
  const redirectWithCookies = (destination: URL) => {
    const redirect = NextResponse.redirect(destination);
    redirect.headers.set("X-Robots-Tag", "noindex, nofollow");
    response.cookies.getAll().forEach(cookie => redirect.cookies.set(cookie));
    return redirect;
  };
  const isAdminArea = pathname.startsWith("/admin/investments");
  const isAdmin = user?.app_metadata?.investment_role === "admin";
  if (!user || (isAdminArea && !isAdmin)) {
    const destination = new URL("/investment/login", request.url);
    destination.searchParams.set("error", user ? "forbidden" : "unauthorized");
    return redirectWithCookies(destination);
  }
  const mustChangePassword = user.app_metadata?.must_change_password === true;
  if (mustChangePassword) {
    if (pathname === "/investment/change-password") return response;
    return redirectWithCookies(new URL("/investment/change-password", request.url));
  }
  if (pathname === "/investment/change-password") return redirectWithCookies(new URL("/investment/dashboard", request.url));
  if (isPasswordReset) return response;
  if (!isAdmin) {
    const { data: profile, error } = await supabase.from("investor_profiles").select("account_status,onboarding_status").eq("user_id", user.id).maybeSingle();
    if (error || !profile) {
      const destination = new URL("/investment/login", request.url);
      destination.searchParams.set("error", "suspended");
      return redirectWithCookies(destination);
    }
    if (profile.account_status !== "active" && profile.onboarding_status === "active") {
      const destination = new URL("/investment/login", request.url);
      destination.searchParams.set("error", "suspended");
      return redirectWithCookies(destination);
    }
    if (profile.account_status !== "active" || profile.onboarding_status !== "active") {
      const target = profile.onboarding_status === "payment_verification_pending" ? "/investment/verification-pending" : "/investment/onboarding";
      if ((isOnboarding && pathname === target) || (isInvitation && ["invited", "details_submitted", "correction_required", "payment_verification_pending", "verification_rejected"].includes(profile.onboarding_status))) return response;
      const destination = new URL(target, request.url);
      if (profile.onboarding_status === "invitation_expired") destination.searchParams.set("error", "expired");
      else if (profile.onboarding_status === "invitation_revoked") destination.searchParams.set("error", "invalid");
      return redirectWithCookies(destination);
    }
    if (isOnboarding || isInvitation) return redirectWithCookies(new URL("/investment/dashboard", request.url));
  }
  return response;
}

export const config = { matcher: ["/investment/:path*", "/admin/investments/:path*", "/api/investment/:path*"] };
