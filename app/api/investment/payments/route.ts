import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";

export async function POST() {
  const session = await createInvestorServerClient();
  const { data: { user }, error } = await session.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  return NextResponse.json({ error: "Additional sandbox investments are unavailable until project terms can be reviewed for each investment." }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
}
