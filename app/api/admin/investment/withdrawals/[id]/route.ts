import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const supabase = await createInvestorServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
    if (user.app_metadata?.investment_role !== "admin") return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
    const body = await request.json();
    const status = body.status === "approved" || body.status === "rejected" || body.status === "under_review" ? body.status : "";
    if (!status) return NextResponse.json({ error: "Invalid review status." }, { status: 400 });
    const notes = typeof body.notes === "string" ? body.notes.slice(0, 1000) : null;
    const { data, error } = await supabase.rpc("review_sandbox_withdrawal", { p_request_id: id, p_status: status, p_admin_notes: notes });
    if (error) return NextResponse.json({ error: "Could not update the simulated withdrawal request." }, { status: 409 });
    return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
  } catch { return NextResponse.json({ error: "Investor backend is not configured." }, { status: 503 }); }
}
