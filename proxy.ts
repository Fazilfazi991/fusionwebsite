import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const isLogin = pathname === "/investment/login";
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    if (isLogin) return NextResponse.next();
    return NextResponse.redirect(new URL("/investment/login?error=configuration", request.url));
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
  if (isLogin) return response;
  const isAdminArea = pathname.startsWith("/admin/investments");
  const isAdmin = user?.app_metadata?.investment_role === "admin";
  if (!user || (isAdminArea && !isAdmin)) {
    const destination = new URL("/investment/login", request.url);
    destination.searchParams.set("error", user ? "forbidden" : "unauthorized");
    return NextResponse.redirect(destination);
  }
  if (!isAdmin) {
    const { data: profile, error } = await supabase.from("investor_profiles").select("account_status").eq("user_id", user.id).maybeSingle();
    if (error || !profile || profile.account_status !== "active") {
      await supabase.auth.signOut();
      const destination = new URL("/investment/login", request.url);
      destination.searchParams.set("error", "suspended");
      return NextResponse.redirect(destination);
    }
  }
  return response;
}

export const config = { matcher: ["/investment/:path*", "/admin/investments/:path*"] };
