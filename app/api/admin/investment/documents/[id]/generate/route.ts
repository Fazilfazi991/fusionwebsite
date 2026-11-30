import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";
import { generateSandboxDocument } from "@/lib/investment/generate-sandbox-document";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const supabase = await createInvestorServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
    if (user.app_metadata?.investment_role !== "admin") return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
    const { data: job, error } = await supabase.from("sandbox_document_jobs").select("document_id").eq("document_id", id).maybeSingle();
    if (error || !job) return NextResponse.json({ error: "Sandbox document job not found." }, { status: 404 });
    await generateSandboxDocument(job.document_id);
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "Document generation is pending. Try again after correcting the investment details or retry delay." }, { status: 409 });
  }
}
