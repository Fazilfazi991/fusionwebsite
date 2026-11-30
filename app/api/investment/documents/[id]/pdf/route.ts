import { PDFDocument, StandardFonts, rgb, degrees } from "pdf-lib";
import { NextResponse } from "next/server";
import { createInvestorAdminClient, createInvestorServerClient } from "@/lib/supabase/investor-server";

const formatINR = (minor: number) => `INR ${new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(minor / 100)}`;
const pretty = (value: string) => value.replaceAll("_", " ").replace(/\b\w/g, letter => letter.toUpperCase());

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const disposition = new URL(request.url).searchParams.get("preview") === "1" ? "inline" : "attachment";
  try {
    const supabase = await createInvestorServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
    const { data: document, error } = await supabase.from("investor_documents")
      .select("id,document_reference,user_id,investment_id,payment_submission_id,settlement_id,document_type,status,version,created_at,storage_path,mime_type")
      .eq("id", id).maybeSingle();
    if (error || !document) return NextResponse.json({ error: "Document not found." }, { status: 404 });
    const { error: auditError } = await supabase.rpc("record_investor_document_access", { p_document_id: document.id });
    if (auditError) return NextResponse.json({ error: "Document access could not be authorized." }, { status: 403 });
    const admin = createInvestorAdminClient();
    const { data: generationJob, error: jobError } = await admin.from("sandbox_document_jobs").select("status").eq("document_id", document.id).maybeSingle();
    if (jobError) return NextResponse.json({ error: "Document status is unavailable." }, { status: 503 });
    if (generationJob && generationJob.status !== "complete") return NextResponse.json({ error: "This document is being prepared. Please try again later or contact support." }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
    // Metadata was selected under the caller's RLS and the access RPC above
    // independently checked and audited authorization. Storage itself is never
    // exposed directly to investors, so all reads pass through this gate.
    const { data: storedFile } = await admin.storage.from("investor-private").download(document.storage_path);
    if (storedFile) {
      const storedBytes = await storedFile.arrayBuffer();
      const fileName = document.document_reference.replace(/[^a-zA-Z0-9_-]/g, "_");
      return new Response(storedBytes, { status: 200, headers: { "Content-Type": document.mime_type, "Content-Disposition": `${disposition}; filename="${fileName}.${document.mime_type === "application/pdf" ? "pdf" : "bin"}"`, "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" } });
    }

    // Documents with an immutable generation job must never fall back to an
    // unrelated on-demand sample if storage or generation has failed.
    if (generationJob) return NextResponse.json({ error: "This document is being prepared. Please try again later or contact support." }, { status: 503, headers: { "Cache-Control": "private, no-store" } });

    const [profileResult, investmentResult, receiptResult] = await Promise.all([
      supabase.from("investor_profiles").select("investor_reference,full_name").eq("user_id", document.user_id).maybeSingle(),
      document.investment_id ? supabase.from("investment_records").select("investment_reference,principal_minor,started_at,matures_at,terms_id").eq("id", document.investment_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
      document.payment_submission_id ? supabase.from("payment_receipts").select("receipt_reference,amount_minor,payment_reference,payment_date,verified_at").eq("payment_submission_id", document.payment_submission_id).maybeSingle() : Promise.resolve({ data: null, error: null })
    ]);
    if (profileResult.error || investmentResult.error || receiptResult.error) return NextResponse.json({ error: "Could not load document records." }, { status: 503 });
    if (!profileResult.data) return NextResponse.json({ error: "Investor profile not found." }, { status: 404 });

    const pdf = await PDFDocument.create();
    pdf.setTitle(`${pretty(document.document_type)} ${document.document_reference}`);
    pdf.setAuthor("Fusion Ventures Global");
    pdf.setSubject("Sandbox investor document");
    const page = pdf.addPage([595.28, 841.89]);
    const regular = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const ink = rgb(0.09, 0.09, 0.09);
    const gold = rgb(0.68, 0.52, 0.29);
    const gray = rgb(0.42, 0.42, 0.42);
    const receipt = document.document_type === "payment_receipt";
    const watermark = receipt ? "SIMULATED PAYMENT — NOT PROOF OF FUNDS RECEIVED" : "SAMPLE — NOT LEGALLY BINDING";

    page.drawText("FUSION VENTURES", { x: 48, y: 788, size: 15, font: bold, color: ink });
    page.drawText("GLOBAL", { x: 198, y: 789, size: 10, font: regular, color: gold });
    page.drawLine({ start: { x: 48, y: 773 }, end: { x: 547, y: 773 }, thickness: 1, color: ink });
    page.drawLine({ start: { x: 48, y: 771 }, end: { x: 174, y: 771 }, thickness: 2, color: gold });
    page.drawText(watermark, { x: 35, y: 432, size: receipt ? 15 : 22, font: bold, color: rgb(0.76, 0.2, 0.2), opacity: 0.12, rotate: degrees(32), maxWidth: 520 });

    let y = 722;
    const label = (text: string) => { page.drawText(text.toUpperCase(), { x: 48, y, size: 8, font: bold, color: gold }); y -= 19; };
    const value = (name: string, text: string) => {
      page.drawText(name, { x: 48, y, size: 9, font: regular, color: gray });
      page.drawText(text.slice(0, 92), { x: 205, y, size: 10, font: bold, color: ink, maxWidth: 340 });
      y -= 25;
    };
    label(`FUSION VENTURES GLOBAL · ${pretty(document.document_type)}`);
    page.drawText(pretty(document.document_type), { x: 48, y, size: 22, font: bold, color: ink }); y -= 24;
    page.drawText(`Document reference: ${document.document_reference} · Version ${document.version}`, { x: 48, y, size: 9, font: regular, color: gray }); y -= 36;
    value("Investor", profileResult.data.full_name);
    value("Investor ID", profileResult.data.investor_reference);
    value("Investment reference", investmentResult.data?.investment_reference || "Account document");
    if (investmentResult.data) {
      value("Principal", formatINR(Number(investmentResult.data.principal_minor)));
      value("Investment start", new Date(investmentResult.data.started_at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" }));
      value("Maturity date", new Date(investmentResult.data.matures_at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" }));
      value("Terms", "See applicable project terms; no profit is guaranteed.");
    }
    if (receiptResult.data) {
      value("Receipt reference", receiptResult.data.receipt_reference);
      value("Amount", formatINR(Number(receiptResult.data.amount_minor)));
      value("Synthetic payment reference", receiptResult.data.payment_reference);
      value("Payment date", new Date(receiptResult.data.payment_date).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }));
      value("Demo verification date", new Date(receiptResult.data.verified_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }));
    }
    value("Document status", document.status);
    y -= 8;
    page.drawRectangle({ x: 48, y: y - 53, width: 499, height: 66, color: rgb(0.98, 0.97, 0.94), borderColor: rgb(0.91, 0.88, 0.82), borderWidth: 0.6 });
    page.drawText(receipt ? "This simulated receipt is not evidence that any money was received, cleared, or credited." : "This sample file is for interface demonstration only. It is not a legal agreement and creates no rights or obligations.", { x: 61, y: y - 13, size: 9, font: regular, color: gray, maxWidth: 470, lineHeight: 14 });
    page.drawLine({ start: { x: 48, y: 112 }, end: { x: 547, y: 112 }, thickness: 0.6, color: rgb(0.88, 0.87, 0.84) });
    page.drawText("SAMPLE RECORD · NOT FOR LEGAL OR PAYMENT PROOF", { x: 48, y: 95, size: 7, font: bold, color: gold });
    page.drawText(`Generated ${new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} · Page 1 of 1`, { x: 48, y: 78, size: 7, font: regular, color: gray });

    const bytes = await pdf.save();
    const body = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(body).set(bytes);
    return new Response(body, { status: 200, headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${disposition}; filename="${document.document_reference.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow"
    } });
  } catch {
    return NextResponse.json({ error: "PDF generation is unavailable." }, { status: 503 });
  }
}
