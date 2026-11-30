import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";

export async function POST(request: Request) {
  try {
    const origin = request.headers.get("origin");
    const configured = process.env.INVESTOR_SITE_URL;
    if (!origin || !configured || new URL(origin).origin !== new URL(configured).origin) return new NextResponse(null, { status: 403 });
    const body = await request.json();
    if (typeof body.accessToken !== "string" || typeof body.refreshToken !== "string" || body.accessToken.length > 8192 || body.refreshToken.length > 8192) return new NextResponse(null, { status: 400 });
    const session = await createInvestorServerClient();
    const { error } = await session.auth.setSession({ access_token: body.accessToken, refresh_token: body.refreshToken });
    if (error) return new NextResponse(null, { status: 401 });
    const { data } = await session.auth.getUser();
    if (!data.user?.email_confirmed_at) {
      await session.auth.signOut();
      return new NextResponse(null, { status: 401 });
    }
    return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  } catch { return new NextResponse(null, { status: 503 }); }
}
