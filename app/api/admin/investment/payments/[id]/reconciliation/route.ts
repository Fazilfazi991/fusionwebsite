import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const supabase = await createInvestorServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
    if (user.app_metadata?.investment_role !== "admin") return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
    const body = await request.json().catch(() => null);
    const receivedOn = typeof body?.receivedOn === "string" ? body.receivedOn : "";
    const evidenceNote = typeof body?.evidenceNote === "string" ? body.evidenceNote.trim() : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(receivedOn) || evidenceNote.length < 10 || evidenceNote.length > 1000) {
      return NextResponse.json({ error: "Enter the simulated receipt date and a description of the independent test source (10–1000 characters)." }, { status: 400 });
    }
    const { error } = await supabase.rpc("record_sandbox_reconciliation", { p_submission_id: id, p_received_on: receivedOn, p_evidence_note: evidenceNote });
    if (error) return NextResponse.json({ error: "Could not record sandbox reconciliation. Check the submission and its test reference." }, { status: 409 });
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "Investor backend is not configured." }, { status: 503 });
  }
}
