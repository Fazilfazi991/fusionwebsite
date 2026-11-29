import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const supabase = await createInvestorServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
    if (user.app_metadata?.investment_role !== "admin") return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
    const payload = await request.json().catch(() => ({}));
    const notes = typeof payload.notes === "string" ? payload.notes.slice(0, 1000) : null;
    const { data, error } = await supabase.rpc("verify_sandbox_payment", { p_submission_id: id, p_admin_notes: notes });
    if (error) return NextResponse.json({ error: "Could not verify this demo submission." }, { status: 409 });
    return NextResponse.json({ data }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "Investor backend is not configured." }, { status: 503 });
  }
}
