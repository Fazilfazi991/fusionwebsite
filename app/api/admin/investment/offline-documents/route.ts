import { createHash, randomUUID } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import { NextResponse } from "next/server";
import { createInvestorAdminClient, createInvestorServerClient } from "@/lib/supabase/investor-server";

const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
// Leave room for multipart overhead under Vercel's request body limit.
const maxBytes = 4 * 1024 * 1024;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  try {
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) return NextResponse.json({ error: "Invalid request origin." }, { status: 403, headers });
    const session = await createInvestorServerClient();
    const { data: { user }, error: authError } = await session.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: "Sign in required." }, { status: 401, headers });
    if (user.app_metadata?.investment_role !== "admin") return NextResponse.json({ error: "Administrator access required." }, { status: 403, headers });
    const contentLength = Number(request.headers.get("content-length") || 0);
    if (contentLength > maxBytes + 65536) return NextResponse.json({ error: "PDF exceeds the 4 MB limit." }, { status: 413, headers });
    const form = await request.formData();
    const investorId = String(form.get("investorId") || "");
    const title = String(form.get("title") || "").trim();
    const documentType = String(form.get("documentType") || "");
    const file = form.get("file");
    if (!uuid.test(investorId) || !title || title.length > 120 || !["agreement", "receipt", "other"].includes(documentType) || !(file instanceof File) || file.type !== "application/pdf" || file.size < 5 || file.size > maxBytes) return NextResponse.json({ error: "Provide an investor, title, document type and PDF up to 4 MB." }, { status: 400, headers });
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") return NextResponse.json({ error: "The file must be a valid PDF." }, { status: 400, headers });
    try { const pdf = await PDFDocument.load(bytes, { ignoreEncryption: false }); if (!pdf.getPageCount()) throw new Error("empty"); }
    catch { return NextResponse.json({ error: "The file must be a readable, unencrypted PDF." }, { status: 400, headers }); }
    const id = randomUUID();
    const path = `${investorId}/offline-documents/${id}.pdf`;
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const admin = createInvestorAdminClient();
    const { error: uploadError } = await admin.storage.from("investor-private").upload(path, bytes, { contentType: "application/pdf", upsert: false });
    if (uploadError) return NextResponse.json({ error: "Could not store the document." }, { status: 503, headers });
    const { error: recordError } = await session.rpc("register_offline_investor_document", { p_id: id, p_investor_id: investorId, p_title: title, p_document_type: documentType, p_sha256: sha256, p_size: bytes.length });
    // Keep an unregistered private object on uncertain RPC failure: the database
    // may have committed despite a lost response, so deleting here could destroy
    // a document that was successfully registered.
    if (recordError) return NextResponse.json({ error: "Could not confirm document registration. Contact the administrator before retrying." }, { status: 409, headers });
    return NextResponse.json({ id }, { status: 201, headers });
  } catch { return NextResponse.json({ error: "Document upload is unavailable." }, { status: 503, headers }); }
}
