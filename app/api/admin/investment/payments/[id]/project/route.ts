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
    if (typeof body?.projectTermsId !== "string" || !/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(body.projectTermsId)) return NextResponse.json({ error: "Select sandbox project terms." }, { status: 400 });
    const { error } = await supabase.rpc("assign_sandbox_project", { p_submission_id: id, p_project_terms_id: body.projectTermsId });
    if (error) return NextResponse.json({ error: "Could not assign sandbox project terms." }, { status: 409 });
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "Investor backend is not configured." }, { status: 503 });
  }
}
