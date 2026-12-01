import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";

const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };

export async function GET() {
  try {
    const session = await createInvestorServerClient();
    const { data: { user }, error: authError } = await session.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: "Sign in required." }, { status: 401, headers });
    const [documentsResult, issuanceResult] = await Promise.all([
      session.from("offline_investor_documents").select("id,investor_id,title,document_type,created_at").order("created_at", { ascending: false }).limit(100),
      session.from("offline_actual_document_issuance").select("submission_id,document_type,status,document_id,created_at,updated_at").order("created_at", { ascending: false }).limit(200)
    ]);
    if (documentsResult.error || issuanceResult.error) return NextResponse.json({ error: "Documents are unavailable." }, { status: 503, headers });
    return NextResponse.json({ documents: documentsResult.data || [], issuance: issuanceResult.data || [] }, { headers });
  } catch { return NextResponse.json({ error: "Documents are unavailable." }, { status: 503, headers }); }
}
