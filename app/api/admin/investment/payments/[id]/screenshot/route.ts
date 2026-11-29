import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const supabase = await createInvestorServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
    if (user.app_metadata?.investment_role !== "admin") return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
    const { data: submission, error } = await supabase.from("payment_submissions").select("screenshot_path").eq("id", id).maybeSingle();
    if (error || !submission?.screenshot_path) return NextResponse.json({ error: "Sample file not found." }, { status: 404 });
    const { data: file, error: fileError } = await supabase.storage.from("investor-private").download(submission.screenshot_path);
    if (fileError || !file) return NextResponse.json({ error: "Sample file is unavailable." }, { status: 404 });
    const { error: auditError } = await supabase.rpc("record_submission_file_access", { p_submission_id: id });
    if (auditError) return NextResponse.json({ error: "File access could not be audited." }, { status: 403 });
    return new Response(await file.arrayBuffer(), { headers: { "Content-Type": file.type, "Content-Disposition": "inline; filename=sample-payment-upload", "Cache-Control": "private, no-store" } });
  } catch { return NextResponse.json({ error: "Investor backend is not configured." }, { status: 503 }); }
}
