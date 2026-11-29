import { NextResponse, type NextRequest } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const tokenHash = request.nextUrl.searchParams.get("token_hash");
  const otpType = request.nextUrl.searchParams.get("type");
  const requestedNext = request.nextUrl.searchParams.get("next") || "/investment/dashboard";
  const next = requestedNext.startsWith("/investment/") && !requestedNext.startsWith("//") ? requestedNext : "/investment/dashboard";
  if (!code && (!tokenHash || !["invite", "recovery", "magiclink", "signup", "email", "email_change"].includes(otpType || ""))) return NextResponse.redirect(new URL("/investment/login?error=credentials", request.url));
  try {
    const supabase = await createInvestorServerClient();
    const { error } = code
      ? await supabase.auth.exchangeCodeForSession(code)
      : await supabase.auth.verifyOtp({ token_hash: tokenHash!, type: otpType as "invite" | "recovery" | "magiclink" | "signup" | "email" | "email_change" });
    if (error) return NextResponse.redirect(new URL("/investment/login?error=credentials", request.url));
    return NextResponse.redirect(new URL(next, request.url));
  } catch {
    return NextResponse.redirect(new URL("/investment/login?error=configuration", request.url));
  }
}
