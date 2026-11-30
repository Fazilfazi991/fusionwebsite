import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";

export const dynamic = "force-dynamic";

const categoryLabels: Record<string, string> = {
  agreement: "Agreements", signed_agreement: "Agreements", payment_receipt: "Payment receipts",
  investment_statement: "Statements", settlement_statement: "Statements", withdrawal_receipt: "Withdrawal receipts",
  reinvestment_agreement: "Agreements", payment_screenshot: "Payment receipts"
};

export async function GET() {
  try {
    const supabase = await createInvestorServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const admin = user.app_metadata?.investment_role === "admin";
    const now = Date.now();
    const profileQuery = admin
      ? supabase.from("investor_profiles").select("user_id,investor_reference,full_name,mobile,account_status,onboarding_status,identity_type,masked_identity,approved_at,created_at")
      : supabase.from("investor_profiles").select("user_id,investor_reference,full_name,mobile,account_status,onboarding_status,identity_type,masked_identity,approved_at,created_at").eq("user_id", user.id).limit(1);
    const [profilesResult, investmentsResult, paymentsResult, withdrawalsResult, documentsResult, termsResult, balanceResult, settlementsResult, auditResult] = await Promise.all([
      profileQuery,
      supabase.from("investment_records").select("id,investment_reference,user_id,principal_minor,started_at,matures_at,status,terms_id,source_payment_submission_id,idempotency_key").order("created_at", { ascending: false }).limit(100),
      supabase.from("payment_submissions").select("id,user_id,amount_minor,synthetic_reference,status,created_at,investment_id,receipt_id,reviewed_at,screenshot_path,invitation_id,expected_amount_minor,project_terms_id").order("created_at", { ascending: false }).limit(100),
      supabase.from("withdrawal_requests").select("id,user_id,amount_minor,status,created_at").order("created_at", { ascending: false }).limit(100),
      supabase.from("investor_documents").select("id,document_reference,user_id,investment_id,document_type,status,version,created_at,investment_records(investment_reference)").order("created_at", { ascending: false }).limit(100),
      supabase.from("investment_terms").select("id,version,cycle_days").eq("environment", "sandbox"),
      supabase.rpc("get_sandbox_available_balance"),
      supabase.from("settlement_records").select("id,user_id,investment_id,withdrawal_request_id,amount_minor,created_at").order("created_at", { ascending: false }).limit(100),
      supabase.from("admin_audit_logs").select("id,actor_id,actor_role,action,affected_table,affected_record_id,previous_state,new_state,created_at").order("created_at", { ascending: false }).limit(100)
    ]);
    const error = [profilesResult.error, investmentsResult.error, paymentsResult.error, withdrawalsResult.error, documentsResult.error, termsResult.error, balanceResult.error, settlementsResult.error, auditResult.error].find(Boolean);
    if (error) return NextResponse.json({ error: "Investor data is unavailable." }, { status: 503 });
    const profiles = profilesResult.data || [];
    if (!admin && (!profiles[0] || profiles[0].account_status !== "active" || profiles[0].onboarding_status !== "active")) return NextResponse.json({ error: "Active investor account required." }, { status: 403 });
    const invitationsResult = admin ? await supabase.from("investor_invitations").select("id,auth_user_id,recipient_email,recipient_name,expected_amount_minor,status,expires_at,project_terms_id").order("created_at", { ascending: false }).limit(100) : { data: [], error: null };
    if (invitationsResult.error) return NextResponse.json({ error: "Invitation data is unavailable." }, { status: 503 });
    const submissionIds = (paymentsResult.data || []).map((item: { id: string }) => item.id);
    const reconciliationsResult = admin && submissionIds.length ? await supabase.from("sandbox_payment_reconciliations").select("submission_id").in("submission_id", submissionIds) : { data: [], error: null };
    if (reconciliationsResult.error) return NextResponse.json({ error: "Reconciliation data is unavailable." }, { status: 503 });
    const reconciledIds = new Set((reconciliationsResult.data || []).map((item: { submission_id: string }) => item.submission_id));
    const projectsResult = admin ? await supabase.from("sandbox_project_terms").select("id,project_name,project_reference,version").order("created_at", { ascending: false }).limit(100) : { data: [], error: null };
    if (projectsResult.error) return NextResponse.json({ error: "Sandbox project data is unavailable." }, { status: 503 });
    const documentIds = (documentsResult.data || []).map((item: { id: string }) => item.id);
    const documentJobsResult = admin && documentIds.length ? await supabase.from("sandbox_document_jobs").select("document_id,status").in("document_id", documentIds) : { data: [], error: null };
    if (documentJobsResult.error) return NextResponse.json({ error: "Document generation data is unavailable." }, { status: 503 });
    const documentJobStatus = new Map((documentJobsResult.data || []).map((item: { document_id: string; status: string }) => [item.document_id, item.status]));
    const investmentIds = (investmentsResult.data || []).map((item: { id: string }) => item.id);
    const snapshotsResult = investmentIds.length ? await supabase.from("sandbox_investment_snapshots").select("investment_id,snapshot").in("investment_id", investmentIds) : { data: [], error: null };
    if (snapshotsResult.error) return NextResponse.json({ error: "Project data is unavailable." }, { status: 503 });
    const projectNames = new Map((snapshotsResult.data || []).map((item: any) => [item.investment_id, item.snapshot?.project?.project_name]));
    const investmentRefs = new Map((investmentsResult.data || []).map((item: any) => [item.id, item.investment_reference]));
    const investmentAmounts = new Map((investmentsResult.data || []).map((item: any) => [item.id, Number(item.principal_minor) / 100]));
    const namesByUser = new Map(profiles.map((item: any) => [item.user_id, item.full_name]));
    const termsById = new Map((termsResult.data || []).map((item: any) => [item.id, item]));
    const investments = (investmentsResult.data || []).map((item: any) => {
      const terms: any = termsById.get(item.terms_id);
      const cycleDays = Number(terms?.cycle_days || 30);
      const completedDays = Math.min(cycleDays, Math.max(0, Math.floor((now - new Date(item.started_at).getTime()) / 86400000)));
      return ({
      id: item.investment_reference,
      databaseId: item.id,
      userId: item.user_id,
      investorName: namesByUser.get(item.user_id) || "Investor",
      principal: Number(item.principal_minor) / 100,
      start: item.started_at,
      maturity: item.matures_at,
      status: item.status,
      source: item.source_payment_submission_id ? "payment" : item.idempotency_key ? "reinvestment" : "other",
      termsId: item.terms_id,
      completedDays,
      daysRemaining: Math.max(0, Math.ceil((new Date(item.matures_at).getTime() - now) / 86400000))
    }); });
    const submissions = (paymentsResult.data || []).map((item: any) => ({
      id: item.id, userId: item.user_id, amount: Number(item.amount_minor) / 100,
      ref: item.synthetic_reference || "Reference not provided", missingReference: !item.synthetic_reference, reconciled: admin && reconciledIds.has(item.id), projectTermsId: admin ? item.project_terms_id : undefined, created: item.created_at, status: item.status,
      investmentId: item.investment_id ? investmentRefs.get(item.investment_id) : undefined,
      receiptId: item.receipt_id, verifiedAt: item.reviewed_at, screenshotPath: item.screenshot_path,
      invitationId: item.invitation_id, expectedAmount: item.expected_amount_minor == null ? null : Number(item.expected_amount_minor) / 100,
      investorName: namesByUser.get(item.user_id) || "Investor"
    }));
    const requests = (withdrawalsResult.data || []).map((item: any) => ({
      id: item.id, userId: item.user_id, amount: Number(item.amount_minor) / 100,
      type: "Withdrawal", created: item.created_at, status: item.status,
      investorName: namesByUser.get(item.user_id) || "Investor"
    }));
    const documents = (documentsResult.data || []).map((item: any) => ({
      id: item.id, title: item.document_type.replaceAll("_", " "), ref: item.document_reference,
      investment: item.investment_records?.investment_reference || "Account document",
      project: item.investment_id ? projectNames.get(item.investment_id) : undefined,
      category: categoryLabels[item.document_type] || "Statements", date: item.created_at,
      status: item.status, kind: item.document_type, version: item.version,
      generationStatus: admin ? documentJobStatus.get(item.id) : undefined,
      amount: item.investment_id ? investmentAmounts.get(item.investment_id) : undefined,
      investorName: namesByUser.get(item.user_id) || "Investor"
    }));
    const availableBalance = Number(balanceResult.data || 0) / 100;
    const settlements = (settlementsResult.data || []).map((item: any) => ({ id: item.id, userId: item.user_id, investmentId: item.investment_id, requestId: item.withdrawal_request_id, amount: Number(item.amount_minor) / 100, created: item.created_at }));
    return NextResponse.json({ admin, email: admin ? null : user.email, profile: admin ? null : profiles[0] || null, profiles, invitations: invitationsResult.data || [], projects: projectsResult.data || [], investments, submissions, requests, documents, settlements, auditLogs: auditResult.data || [], availableBalance, terms: termsResult.data || [] }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "Investor backend is not configured." }, { status: 503 });
  }
}
