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
    const notes = String(body.notes || "Review completed in sandbox.").slice(0, 1000);
    const decision = body.decision === "correction" ? "correction" : "reject";
    const { data: submission } = await supabase.from("payment_submissions").select("invitation_id").eq("id", id).maybeSingle();
    const { data, error } = submission?.invitation_id
      ? await supabase.rpc("review_onboarding_payment", { p_submission_id: id, p_decision: decision, p_admin_notes: notes })
      : await supabase.rpc("reject_sandbox_payment", { p_submission_id: id, p_admin_notes: notes });
    if (error) return NextResponse.json({ error: "Could not reject this simulated submission." }, { status: 409 });
    return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
  } catch { return NextResponse.json({ error: "Investor backend is not configured." }, { status: 503 }); }
}
