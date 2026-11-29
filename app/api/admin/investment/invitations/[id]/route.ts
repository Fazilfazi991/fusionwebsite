import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";

export async function PATCH(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const supabase = await createInvestorServerClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user || user.app_metadata?.investment_role !== "admin") return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
    const { error } = await supabase.rpc("revoke_investor_invitation", { p_invitation_id: (await params).id });
    if (error) return NextResponse.json({ error: "Invitation could not be revoked." }, { status: 409 });
    return NextResponse.json({ status: "revoked" }, { headers: { "Cache-Control": "private, no-store" } });
  } catch { return NextResponse.json({ error: "Investor backend unavailable." }, { status: 503 }); }
}
