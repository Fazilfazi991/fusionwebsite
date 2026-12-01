"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import PendingApplications from "./PendingApplications";
import styles from "./portal.module.css";

type Profile = { user_id: string; full_name: string; investor_reference: string };
type Investment = { id: string; reference: string; investor_id: string; principal_minor: number; start_date: string; maturity_date: string; is_synthetic: boolean };
type Event = { id: string; investment_id: string; kind: string; amount_minor: number; event_date: string };
type Request = { id: string; investment_id: string; user_id: string; kind: string; amount_minor: number; status: string; created_at: string };
type Submission = { id: string; user_id: string; transaction_reference: string; amount_minor: number; transaction_date: string; status: string; is_synthetic: boolean };
type SampleStatus = { submission_id: string; documents_ready: boolean };
type ActualIssuance = { submission_id: string; document_type: "agreement" | "receipt"; status: "pending_issuance" | "generating" | "available" | "generation_failed"; document_id: string | null };
type Document = { id: string; title: string; document_type: string; investor_id: string };
type PendingFinal = { documentId: string; submissionId: string; documentType: "agreement" | "receipt"; signedAgreementEvidence: boolean };
type ReceiptActionState = { action: "approve_template" | "generate"; submissionId?: string; status: "loading" | "success" | "error"; message: string } | null;
type FinalReceiptDocument = { submissionId: string; documentId: string };
const money = (n: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(n / 100);
const minor = (value: FormDataEntryValue | null) => {
  if (typeof value !== "string" || !/^\d{1,10}(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  const number = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(number) && number > 0 ? number : null;
};

export default function OfflineAdminRecords({ profiles, mode }: { profiles: Profile[]; mode: "records" | "documents" }) {
  const [investments, setInvestments] = useState<Investment[]>([]);
  const [events, setEvents] = useState<Event[]>([]);
  const [requests, setRequests] = useState<Request[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [sampleStatuses, setSampleStatuses] = useState<SampleStatus[]>([]);
  const [actualIssuance, setActualIssuance] = useState<ActualIssuance[]>([]);
  const [documents, setDocuments] = useState<Document[]>([]);
  const [finalReceiptTemplateApproved, setFinalReceiptTemplateApproved] = useState(false);
  const [finalReceiptSubmissionIds, setFinalReceiptSubmissionIds] = useState<string[]>([]);
  const [finalReceiptDocuments, setFinalReceiptDocuments] = useState<FinalReceiptDocument[]>([]);
  const [pendingFinal, setPendingFinal] = useState<PendingFinal | null>(null);
  const [receiptAction, setReceiptAction] = useState<ReceiptActionState>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const attempt = useRef<{ payload: string; key: string } | null>(null);
  const refresh = useCallback(async () => {
    const [response,recordResponse] = await Promise.all([fetch(mode === "records" ? "/api/admin/investment/offline-records" : "/api/investment/offline-documents", { cache: "no-store" }), mode === "documents" ? fetch("/api/admin/investment/offline-records", {cache:"no-store"}) : Promise.resolve(null)]);
    const payload = await response.json(); const recordPayload=recordResponse ? await recordResponse.json() : null;
    if (!response.ok || (recordResponse && !recordResponse.ok)) throw new Error(payload.error || recordPayload?.error || "Could not load offline records.");
    if (mode === "records") { setInvestments(payload.investments || []); setEvents(payload.events || []); setRequests(payload.requests || []); setSubmissions(payload.submissions || []); setSampleStatuses(payload.sampleStatuses || []); setActualIssuance(payload.actualIssuance || []); setFinalReceiptTemplateApproved(payload.finalReceiptTemplateApproved === true); setFinalReceiptSubmissionIds(payload.finalReceiptSubmissionIds || []); setFinalReceiptDocuments(payload.finalReceiptDocuments || []); }
    else { setDocuments(payload.documents || []); setSubmissions(recordPayload?.submissions || []); }
  }, [mode]);
  useEffect(() => { let active = true; const timer = setTimeout(() => { void refresh().catch(error => { if (active) setMessage(error instanceof Error ? error.message : "Could not load offline records."); }); }, 0); return () => { active = false; clearTimeout(timer); }; }, [refresh]);
  async function send(body: Record<string, unknown>) {
    setBusy(true); setMessage("");
    const payloadKey = JSON.stringify(body);
    if (!attempt.current || attempt.current.payload !== payloadKey) attempt.current = { payload: payloadKey, key: crypto.randomUUID() };
    try {
      const response = await fetch("/api/admin/investment/offline-records", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, idempotencyKey: attempt.current.key }) });
      const payload = await response.json(); if (!response.ok) throw new Error(payload.error || "Could not save the record.");
      attempt.current = null; await refresh(); setMessage(payload.documentsReady === false ? "Record approved, but sample documents are not ready. Retry generation below." : payload.documentsReady === true ? "Synthetic record approved and sample documents generated. No payment or transfer was made." : "Record saved. No payment or transfer was made.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not save the record."); } finally { setBusy(false); }
  }
  function recordInvestment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const f = new FormData(event.currentTarget); const amountMinor = minor(f.get("amount"));
    if (!amountMinor) { setMessage("Enter a valid amount."); return; }
    void send({ kind: "investment", investorId: f.get("investor"), reference: f.get("reference"), amountMinor, startDate: f.get("date"), evidenceReference: f.get("evidence") });
  }
  function recordEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const f = new FormData(event.currentTarget); const amountMinor = minor(f.get("amount"));
    if (!amountMinor) { setMessage("Enter a valid amount."); return; }
    void send({ kind: f.get("kind"), investmentId: f.get("investment"), amountMinor, eventDate: f.get("date"), evidenceReference: f.get("evidence") });
  }
  function reviewSubmission(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    const decision = form.get("decision");
    void send({ kind: "submission_review", submissionId: form.get("submissionId"), decision, evidenceReference: form.get("evidenceReference"), ...(decision === "approved" && form.has("synthetic") ? { synthetic: true } : {}) });
  }
  async function retrySample(submissionId: string) {
    setBusy(true); setMessage("");
    try {
      const response = await fetch(`/api/admin/investment/offline-samples/${encodeURIComponent(submissionId)}/generate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not generate sample documents.");
      await refresh(); setMessage("Sample agreement and receipt generated.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not generate sample documents."); }
    finally { setBusy(false); }
  }
  async function generateDraft(submissionId: string, documentType: "agreement" | "receipt") {
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/admin/investment/offline-documents/issuance", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ submissionId, documentType }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not issue document drafts.");
      await refresh(); setMessage("Private draft agreement and receipt generated. Upload an approved final PDF when available.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not issue document drafts."); }
    finally { setBusy(false); }
  }
  async function finalReceipt(action: "approve_template" | "generate", submissionId?: string) {
    setBusy(true); setMessage(""); setReceiptAction({ action, submissionId, status: "loading", message: action === "approve_template" ? "Approving template…" : "Generating final receipt…" });
    try {
      const response = await fetch("/api/admin/investment/offline-documents/final-receipt", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, submissionId }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Final receipt action failed.");
      await refresh();
      const success = action === "approve_template" ? "Template approved. Final receipts can now be issued." : `Payment Receipt issued (${payload.receiptReference}).`;
      setReceiptAction({ action, submissionId, status: "success", message: success });
      setMessage(success);
    } catch (error) {
      const failure = error instanceof Error ? error.message : "Final receipt action failed.";
      setReceiptAction({ action, submissionId, status: "error", message: failure });
      setMessage(failure);
    } finally { setBusy(false); }
  }
  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setMessage(""); const form = event.currentTarget;
    try { const formData = new FormData(form); const response = await fetch("/api/admin/investment/offline-documents", { method: "POST", body: formData }); const payload = await response.json(); if (!response.ok) throw new Error(payload.error || "Could not upload the document."); const wantsIssue = formData.get("issueFinal") === "true"; const documentType = String(formData.get("documentType")); if (wantsIssue && ["agreement", "receipt"].includes(documentType) && formData.get("submissionId")) setPendingFinal({documentId:payload.id,submissionId:String(formData.get("submissionId")),documentType:documentType as "agreement"|"receipt",signedAgreementEvidence:formData.get("signedAgreementEvidence") === "true"}); form.reset(); await refresh(); setMessage(wantsIssue ? "PDF saved privately. Review and issue it below." : "Document saved privately."); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not upload the document."); } finally { setBusy(false); }
  }
  async function finalize() { if(!pendingFinal) return; setBusy(true); setMessage(""); try { const response=await fetch("/api/admin/investment/offline-documents/finalize",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(pendingFinal)}); const payload=await response.json(); if(!response.ok) throw new Error(payload.error||"Could not issue final document."); setPendingFinal(null); setMessage("Final document issued and audit recorded."); await refresh(); } catch(error){setMessage(error instanceof Error?error.message:"Could not issue final document.");} finally {setBusy(false);} }
  const name = (id: string) => profiles.find(p => p.user_id === id)?.full_name || "Investor";
  const submission = (id: string) => submissions.find(item => item.id === id);
  const receiptStatus = (action: "approve_template" | "generate", submissionId?: string) => receiptAction?.action === action && receiptAction.submissionId === submissionId ? receiptAction : null;
  return <>{mode === "records" && <PendingApplications/>}<section className={styles.panel}>
    <div className={styles.panelTitle}><div><h2>{mode === "records" ? "Offline records" : "Offline documents"}</h2><p>{mode === "records" ? "Record independently verified transactions that already occurred. No funds are collected or transferred." : "Upload approved agreements and receipts for the selected investor."}</p></div></div>
    {mode === "records" && <p>30-day tracking period. A 20% return per 30 days is hypothetical, subject to approved terms, and is not recorded as earned profit.</p>}
    {message && <p className={styles.loginMessage} role="status">{message}</p>}
    {mode === "records" ? <>
      <details><summary>Record an investment</summary><form onSubmit={recordInvestment} className={styles.loginForm}>
        <label className={styles.label}>Investor<select className={styles.loginInput} name="investor" required defaultValue=""><option value="" disabled>Select investor</option>{profiles.map(p => <option key={p.user_id} value={p.user_id}>{p.full_name} · {p.investor_reference}</option>)}</select></label>
        <label className={styles.label}>Reference<input className={styles.loginInput} name="reference" maxLength={64} required/></label>
        <label className={styles.label}>Verified amount (INR)<input className={styles.loginInput} name="amount" type="number" min="0.01" step="0.01" required/></label>
        <label className={styles.label}>Payment date<input className={styles.loginInput} name="date" type="date" required/><small>Maturity is calculated independently as 30 days after this date.</small></label>
        <label className={styles.label}>Offline verification reference<input className={styles.loginInput} name="evidence" maxLength={200} required/></label>
        <button className={styles.secondaryButton} disabled={busy}>Save investment</button>
      </form></details>
      <details><summary>Record confirmed profit or settlement</summary><form onSubmit={recordEvent} className={styles.loginForm}>
        <label className={styles.label}>Investment<select className={styles.loginInput} name="investment" required defaultValue=""><option value="" disabled>Select investment</option>{investments.filter(i => i.is_synthetic === false).map(i => <option key={i.id} value={i.id}>{i.reference} · {name(i.investor_id)}</option>)}</select></label>
        <label className={styles.label}>Record type<select className={styles.loginInput} name="kind"><option value="confirmed_profit">Confirmed profit</option><option value="offline_settlement">Completed offline settlement</option></select></label>
        <label className={styles.label}>Amount (INR)<input className={styles.loginInput} name="amount" type="number" min="0.01" step="0.01" required/></label>
        <label className={styles.label}>Date<input className={styles.loginInput} name="date" type="date" required/></label>
        <label className={styles.label}>Offline verification reference<input className={styles.loginInput} name="evidence" maxLength={200} required/></label>
        <button className={styles.secondaryButton} disabled={busy || !investments.some(i => i.is_synthetic === false)}>Save record</button>
      </form></details>
      <h3>Offline submissions</h3><div className={styles.listPanel}>{submissions.map(item => <div className={styles.adminRow} key={item.id}><div><b>{name(item.user_id)} · {money(item.amount_minor)}</b><span>{item.transaction_reference} · {item.transaction_date} · {item.status}{item.is_synthetic ? " · SAMPLE ONLY" : ""}</span></div>{item.status === "submitted" && <form onSubmit={reviewSubmission} className={styles.loginForm}><input type="hidden" name="submissionId" value={item.id}/><label className={styles.label}>Independent verification reference<input className={styles.loginInput} name="evidenceReference" maxLength={200} required/></label><label className={styles.label}>Decision<select className={styles.loginInput} name="decision"><option value="approved">Approve</option><option value="rejected">Reject</option></select></label><label><input type="checkbox" name="synthetic"/> Fictional test transaction only — generate sample documents on approval</label><button className={styles.secondaryButton} disabled={busy}>Save review</button></form>}{sampleStatuses.filter(sample => sample.submission_id === item.id).map(sample => <div key={sample.submission_id}><span>{sample.documents_ready ? "Sample documents ready" : "Sample documents pending"}</span>{!sample.documents_ready && <button className={styles.secondaryButton} disabled={busy} onClick={() => void retrySample(item.id)}>Retry sample documents</button>}</div>)}</div>)}{!submissions.length && <p className={styles.empty}>No offline submissions yet.</p>}</div>
      <h3>Offline investments</h3><div className={styles.listPanel}>{investments.filter(i => i.is_synthetic === false).map(i => <div className={styles.adminRow} key={i.id}><div><b>{i.reference} · {name(i.investor_id)}</b><span>{money(i.principal_minor)} · Paid {i.start_date} · Matures {i.maturity_date} · {events.some(e => e.investment_id === i.id && e.kind === "offline_settlement") ? "Offline settlement recorded" : "No settlement recorded"}</span></div></div>)}{!investments.some(i => i.is_synthetic === false) && <p className={styles.empty}>No offline records yet.</p>}</div>
      {actualIssuance.length > 0 && <><h3>Document issuance</h3><div className={styles.listPanel}>{!finalReceiptTemplateApproved ? <div className={styles.adminRow}><div><b>Final payment receipt template</b><span>Approve the supplied template once to enable automatic final receipts for independently verified payments.</span>{receiptStatus("approve_template") && <span className={receiptStatus("approve_template")?.status === "error" ? styles.receiptActionError : styles.receiptActionSuccess} role="status">{receiptStatus("approve_template")?.message}</span>}</div><button className={styles.secondaryButton} disabled={busy} onClick={() => void finalReceipt("approve_template")}>{receiptStatus("approve_template")?.status === "loading" ? "Approving…" : "Approve template"}</button></div> : <div className={styles.adminRow}><div><b className={styles.templateApproved}>✓ Template approved</b><span>Automatic final receipt issuance is enabled for independently verified payments.</span>{receiptStatus("approve_template")?.status === "success" && <span className={styles.receiptActionSuccess} role="status">{receiptStatus("approve_template")?.message}</span>}</div></div>}{actualIssuance.map(item => { const record = submission(item.submission_id); const finalReceiptIssued = item.document_type === "receipt" && finalReceiptSubmissionIds.includes(item.submission_id); const actionState = receiptStatus("generate", item.submission_id); const finalDocument = finalReceiptDocuments.find(document => document.submissionId === item.submission_id); return <div className={styles.adminRow} key={`${item.submission_id}-${item.document_type}`}><div><b>{item.document_type === "agreement" ? "Agreement" : "Receipt"} · {finalReceiptIssued ? "final receipt issued" : item.status.replaceAll("_", " ")}</b><span>{record ? `${name(record.user_id)} · ${money(record.amount_minor)} · ${record.transaction_reference}` : item.document_id ? "Private draft available" : "Generates a private, non-executed draft from verified record details."}</span>{item.document_id && <span>Draft retained privately and audit history preserved.</span>}{actionState && <span className={actionState.status === "error" ? styles.receiptActionError : styles.receiptActionSuccess} role="status">{actionState.message}</span>}</div>{finalReceiptIssued && finalDocument ? <div className={styles.receiptActions}><a className={styles.secondaryButton} href={`/api/investment/offline-documents/${encodeURIComponent(finalDocument.documentId)}?preview=1`} target="_blank" rel="noreferrer">Preview</a><a className={styles.secondaryButton} href={`/api/investment/offline-documents/${encodeURIComponent(finalDocument.documentId)}`}>Download</a></div> : item.document_type === "receipt" && finalReceiptTemplateApproved ? <button className={styles.secondaryButton} disabled={busy} onClick={() => void finalReceipt("generate", item.submission_id)}>{actionState?.status === "loading" ? "Generating…" : "Generate final receipt"}</button> : !item.document_id ? <button className={styles.secondaryButton} disabled={busy || item.status === "generating"} onClick={() => void generateDraft(item.submission_id, item.document_type)}>{item.status === "generation_failed" ? "Retry draft" : "Generate drafts"}</button> : null}</div>; })}</div></>}{investments.some(i => i.is_synthetic === true) && <><h3>Sample investments — not real funds</h3><div className={styles.listPanel}>{investments.filter(i => i.is_synthetic === true).map(i => <div className={styles.adminRow} key={i.id}><div><b>{i.reference} · {name(i.investor_id)}</b><span>Sample only · {money(i.principal_minor)} · {i.start_date} to {i.maturity_date}</span></div></div>)}</div></>}
      <h3>Confirmed activity</h3><div className={styles.listPanel}>{events.map(e => <div className={styles.adminRow} key={e.id}><b>{investments.find(i => i.id === e.investment_id)?.is_synthetic ? "Sample · " : ""}{e.kind === "confirmed_profit" ? "Confirmed profit" : "Offline settlement"} · {money(e.amount_minor)}</b><span>{investments.find(i => i.id === e.investment_id)?.reference || "Investment"} · {e.event_date}</span></div>)}</div>
      <h3>Investor requests</h3><div className={styles.listPanel}>{requests.map(r => <div className={styles.adminRow} key={r.id}><div><b>{r.kind} · {money(r.amount_minor)}</b><span>{name(r.user_id)} · {r.status}</span></div>{r.status === "requested" && <><button className={styles.secondaryButton} disabled={busy} onClick={() => void send({ kind: "request_review", requestId: r.id, decision: "approved", note: "Reviewed offline; no transfer performed." })}>Approve</button><button className={styles.textButton} disabled={busy} onClick={() => void send({ kind: "request_review", requestId: r.id, decision: "rejected", note: "Reviewed and rejected." })}>Reject</button></>}</div>)}</div>
    </> : <><form onSubmit={upload} className={styles.loginForm}>
      <h3>Review and issue document</h3><p>Upload the reviewed PDF privately, then explicitly issue it against a verified payment record. An agreement is only issued when this upload is the signed agreement evidence.</p>
      <label className={styles.label}>Verified payment record<select className={styles.loginInput} name="submissionId"><option value="">Manual upload only</option>{submissions.filter(s=>s.status==="approved"&&!s.is_synthetic).map(s=><option key={s.id} value={s.id}>{name(s.user_id)} · {s.transaction_reference} · {money(s.amount_minor)}</option>)}</select></label>
      <label className={styles.label}>Investor<select className={styles.loginInput} name="investorId" required defaultValue=""><option value="" disabled>Select investor</option>{profiles.map(p => <option key={p.user_id} value={p.user_id}>{p.full_name} · {p.investor_reference}</option>)}</select></label>
      <label className={styles.label}>Title<input className={styles.loginInput} name="title" maxLength={120} required/></label>
      <label className={styles.label}>Type<select className={styles.loginInput} name="documentType"><option value="agreement">Agreement</option><option value="receipt">Receipt</option><option value="other">Other</option></select></label>
      <label className={styles.checkLine}><input type="checkbox" name="issueFinal" value="true"/>Issue this approved PDF as the final document after review</label>
      <label className={styles.checkLine}><input type="checkbox" name="signedAgreementEvidence" value="true"/>This PDF is the signed agreement evidence (required to issue an agreement)</label>
      <label className={styles.label}>Reviewed PDF (maximum 4 MiB)<input className={styles.loginInput} name="file" type="file" accept="application/pdf" required/></label>
      <button className={styles.secondaryButton} disabled={busy}>Upload privately</button>
    </form>{pendingFinal && <section className={styles.panel}><h3>Ready to issue</h3><p>{pendingFinal.documentType === "agreement" ? pendingFinal.signedAgreementEvidence ? "The reviewed signed agreement PDF is ready to be issued. Issuing preserves it as evidence; it is not labelled executed." : "An agreement needs its signed PDF evidence before it can be issued." : "Review the private receipt upload, then issue its final version. This action records an immutable audit entry."}</p><button className={styles.secondaryButton} disabled={busy || (pendingFinal.documentType === "agreement" && !pendingFinal.signedAgreementEvidence)} onClick={()=>void finalize()}>Issue final document</button><button className={styles.textButton} disabled={busy} onClick={()=>setPendingFinal(null)}>Keep as private upload</button></section>}<div className={styles.listPanel}>{documents.map(d => <div key={d.id} className={styles.adminRow}><div><b>{d.title}</b><span>{name(d.investor_id)} · {d.document_type}</span></div><a href={`/api/investment/offline-documents/${encodeURIComponent(d.id)}`} className={styles.secondaryButton}>Download</a></div>)}</div></>}
  </section></>;
}
