import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { createInvestorAdminClient, createInvestorServerClient } from "@/lib/supabase/investor-server";

const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!uuid.test(id)) return NextResponse.json({ error: "Document not found." }, { status: 404, headers });
    const session = await createInvestorServerClient();
    const { data: { user }, error: authError } = await session.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: "Sign in required." }, { status: 401, headers });
    const { data, error } = await session.rpc("authorize_offline_investor_document_access", { p_document_id: id });
    if (error || !data || typeof data.path !== "string" || typeof data.sha256 !== "string") return NextResponse.json({ error: "Document not found." }, { status: 404, headers });
    const admin = createInvestorAdminClient();
    const { data: file, error: storageError } = await admin.storage.from("investor-private").download(data.path);
    if (storageError || !file || file.size > 4 * 1024 * 1024) return NextResponse.json({ error: "Document is unavailable." }, { status: 503, headers });
    const bytes = await file.arrayBuffer();
    if (createHash("sha256").update(new Uint8Array(bytes)).digest("hex") !== data.sha256) return NextResponse.json({ error: "Document integrity check failed." }, { status: 503, headers });
    const disposition = new URL(request.url).searchParams.get("preview") === "1" ? "inline" : "attachment";
    return new Response(bytes, { headers: { ...headers, "Content-Type": "application/pdf", "Content-Disposition": `${disposition}; filename="document-${id}.pdf"`, "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox" } });
  } catch { return NextResponse.json({ error: "Document download is unavailable." }, { status: 503, headers }); }
}
