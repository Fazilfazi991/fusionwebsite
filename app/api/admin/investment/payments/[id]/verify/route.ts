import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";
import { generateSandboxDocument, validateSandboxDocumentsBeforeApproval } from "@/lib/investment/generate-sandbox-document";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const supabase = await createInvestorServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
    if (user.app_metadata?.investment_role !== "admin") return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
    const payload = await request.json().catch(() => ({}));
    const notes = typeof payload.notes === "string" ? payload.notes.slice(0, 1000) : null;
    try {
      await validateSandboxDocumentsBeforeApproval(id, user.id);
    } catch {
      return NextResponse.json({ error: "Cannot approve: check the investor, global terms and reconciliation details, including supported characters and field lengths for the sample PDFs." }, { status: 409 });
    }
    const { data, error } = await supabase.rpc("verify_sandbox_payment", { p_submission_id: id, p_admin_notes: notes });
    if (error) return NextResponse.json({ error: "Could not verify this demo submission." }, { status: 409 });
    // Approval is already committed here. Document jobs are durable and failures
    // must be reported for retry rather than represented as failed approval.
    const investmentId = Array.isArray(data) ? data[0]?.investment_id : data?.investment_id;
    let documentsReady = false;
    if (investmentId) {
      const { data: jobs, error: jobsError } = await supabase.from("sandbox_document_jobs").select("document_id").eq("investment_id", investmentId);
      if (!jobsError && jobs?.length === 2) {
        const results = await Promise.allSettled(jobs.map(job => generateSandboxDocument(job.document_id)));
        documentsReady = results.every(result => result.status === "fulfilled");
      }
    }
    return NextResponse.json({ data, documentsReady }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "Investor backend is not configured." }, { status: 503 });
  }
}
