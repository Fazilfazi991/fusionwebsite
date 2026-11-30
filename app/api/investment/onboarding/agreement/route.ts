import "server-only";
import { degrees, PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { NextResponse } from "next/server";
import { createInvestorAdminClient, createInvestorServerClient } from "@/lib/supabase/investor-server";
import { readVerifiedTemplate } from "@/lib/investment/template-assets";

export async function GET() {
  try {
    const session = await createInvestorServerClient();
    const { data: { user } } = await session.auth.getUser();
    if (!user || !user.email_confirmed_at || user.app_metadata?.investment_role === "admin") return NextResponse.json({ error: "Verified account required." }, { status: 403 });
    const admin = createInvestorAdminClient();
    const { data: invite } = await admin.from("investor_invitations").select("id,global_terms_id").eq("auth_user_id", user.id).maybeSingle();
    if (!invite) return NextResponse.json({ error: "Invitation unavailable." }, { status: 403 });
    const { data: terms, error } = await session.rpc(invite.global_terms_id ? "get_sandbox_global_invitation_terms" : "get_sandbox_invitation_terms", { p_invitation_id: invite.id });
    if (error || !terms || (!invite.global_terms_id && terms.partner?.authorized_to_represent !== true)) return NextResponse.json({ error: "Investment terms unavailable." }, { status: 403 });
    if (invite.global_terms_id && terms.agreementTemplateVersion !== "agreement-sandbox-v2") return NextResponse.json({ error: "Agreement template unavailable." }, { status: 503 });
    const source = invite.global_terms_id ? await readVerifiedTemplate("agreement-sandbox-v2", terms.agreementTemplateSha256) : await readVerifiedTemplate("agreement-v1");
    const pdf = await PDFDocument.load(source, { updateMetadata: false });
    const page = pdf.getPage(0);
    const font = await pdf.embedFont(StandardFonts.HelveticaBold);
    page.drawText("SAMPLE - NOT LEGALLY BINDING", { x: 62, y: 310, size: 24, font, rotate: degrees(35), color: rgb(0.72, 0.12, 0.12), opacity: 0.32 });
    const bytes = await pdf.save();
    return new Response(new Uint8Array(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": "inline; filename=sample-project-agreement.pdf", "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" } });
  } catch { return NextResponse.json({ error: "Sample agreement is unavailable." }, { status: 503 }); }
}
