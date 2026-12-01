import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";
import { generateFinalOfflineReceipt } from "@/lib/investment/generate-final-offline-receipt";
import { receiptTemplateSha256 } from "@/lib/investment/receipt-template";

const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function safeErrorMessage(error: unknown) {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string" && error.message) return error.message;
  return "Final receipt issuance is unavailable.";
}
export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin) return NextResponse.json({ error: "Invalid request origin." }, { status: 403, headers });
    const session = await createInvestorServerClient(); const { data: { user }, error } = await session.auth.getUser();
    if (error || !user || user.app_metadata?.investment_role !== "admin") return NextResponse.json({ error: "Administrator access required." }, { status: 403, headers });
    const body = await request.json();
    if (body.action === "approve_template") {
      const { error: approvalError } = await session.rpc("approve_final_receipt_template", { p_template_sha256: receiptTemplateSha256 });
      if (approvalError) throw approvalError;
      return NextResponse.json({ approved: true }, { headers });
    }
    if (body.action !== "generate" || !uuid.test(body.submissionId || "")) return NextResponse.json({ error: "Invalid receipt request." }, { status: 400, headers });
    const generated = await generateFinalOfflineReceipt(session, body.submissionId);
    return NextResponse.json({ status: "issued", ...generated }, { headers });
  } catch (error) {
    return NextResponse.json({ error: safeErrorMessage(error) }, { status: 409, headers });
  }
}
