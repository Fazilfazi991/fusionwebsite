import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const supabase = await createInvestorServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
    if (user.app_metadata?.investment_role !== "admin") return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
    const { data, error } = await supabase.rpc("settle_matured_sandbox_investment", { p_investment_id: id });
    if (error) return NextResponse.json({ error: "Could not settle this investment. Confirm that it has matured." }, { status: 409 });
    return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
  } catch { return NextResponse.json({ error: "Investor backend is not configured." }, { status: 503 }); }
}
