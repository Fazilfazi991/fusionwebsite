"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Download, FileText } from "lucide-react";
import s from "./wallet.module.css";

type OfflineInvestment = { id: string; reference: string; principal_minor: number; start_date: string; maturity_date: string; is_synthetic: boolean };
type OfflineEvent = { id: string; investment_id: string; kind: string; amount_minor: number; event_date: string };
type OfflineRequest = { id: string; investment_id: string; kind: "withdrawal" | "reinvestment"; amount_minor: number; status: string; created_at: string };
type HistoricalSubmission = { id: string; transaction_reference: string; amount_minor: number; transaction_date: string; status: string; investment_id: string | null; created_at: string; is_synthetic: boolean };
type OfflineDocument = { id: string; title: string; document_type: string; created_at: string };
type DocumentIssuance = { submission_id:string; document_type:"agreement"|"receipt"; status:"pending_issuance"|"generating"|"available"|"generation_failed"; document_id:string|null; created_at:string; updated_at:string };
type OfflineData = { investments: OfflineInvestment[]; events: OfflineEvent[]; requests: OfflineRequest[]; submissions: HistoricalSubmission[] };
const money = (minor: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(minor / 100);
const date = (value: string) => new Date(`${value.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
function daysRemaining(value: string) {
  const today = new Date();
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(today);
  const part = (name: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === name)?.value || "";
  const dateKey = `${part("year")}-${part("month")}-${part("day")}`;
  return Math.max(0, Math.ceil((Date.parse(`${value.slice(0, 10)}T00:00:00Z`) - Date.parse(`${dateKey}T00:00:00Z`)) / 86400000));
}
function minorUnits(value: string): number | null {
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(result) && result > 0 ? result : null;
}

export default function OfflineRecords({ view }: { view: "home" | "activity" | "documents" }) {
  const [data, setData] = useState<OfflineData | null>(null);
  const [documents, setDocuments] = useState<OfflineDocument[] | null>(null);
  const [issuance, setIssuance] = useState<DocumentIssuance[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const key = useRef<{ value: string; payload: string } | null>(null);
  const submissionKey = useRef<{ value: string; payload: string } | null>(null);
  const [submissionBusy, setSubmissionBusy] = useState(false);
  const [submissionMessage, setSubmissionMessage] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const endpoint = view === "documents" ? "/api/investment/offline-documents" : "/api/investment/offline-records";
    void fetch(endpoint, { cache: "no-store", signal: controller.signal }).then(async response => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Offline records are unavailable.");
      if (
        view !== "documents" &&
        (!Array.isArray(result.investments) ||
          !Array.isArray(result.submissions) ||
          result.investments.some((item: OfflineInvestment) => typeof item.is_synthetic !== "boolean") ||
          result.submissions.some((item: HistoricalSubmission) => typeof item.is_synthetic !== "boolean"))
      ) throw new Error("Record classification is unavailable. Please try again later.");
      if (view === "documents") { setDocuments(result.documents || []); setIssuance(result.issuance || []); } else setData(result);
    }).catch(e => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Offline records are unavailable."); });
    return () => controller.abort();
  }, [view]);
  useEffect(() => {
    if (view === "home" && data && window.location.hash === "#offline-requests") document.getElementById("offline-requests")?.scrollIntoView();
  }, [view, data]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setMessage("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const investmentId = String(form.get("investment") || "");
    const kind = String(form.get("kind") || "");
    const amountMinor = minorUnits(String(form.get("amount") || ""));
    if (!data?.investments.some(i => i.id === investmentId && i.is_synthetic === false) || !["withdrawal", "reinvestment"].includes(kind) || amountMinor === null) { setMessage("Choose an offline investment and enter a valid amount."); return; }
    const payload = JSON.stringify({ investmentId, kind, amountMinor });
    if (!key.current || key.current.payload !== payload) key.current = { value: crypto.randomUUID(), payload };
    setBusy(true);
    try {
      const response = await fetch("/api/investment/offline-requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ investmentId, kind, amountMinor, idempotencyKey: key.current.value }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not submit your request.");
      key.current = null; setMessage("Request sent for administrator review. No funds have been transferred.");
      try {
        const refreshed = await fetch("/api/investment/offline-records", { cache: "no-store" });
        if (refreshed.ok) setData(await refreshed.json());
      } catch { /* The request is already recorded; activity will refresh on return. */ }
      formElement.reset();
    } catch (e) { setMessage(e instanceof Error ? e.message : "Could not submit your request."); }
    finally { setBusy(false); }
  }
  async function submitHistorical(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSubmissionMessage("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const reference = String(form.get("reference") || "").trim();
    const transactionDate = String(form.get("transactionDate") || "");
    const amountMinor = minorUnits(String(form.get("amount") || ""));
    if (!/^[A-Za-z0-9][A-Za-z0-9/-]{5,63}$/.test(reference) || !/^\d{4}-\d{2}-\d{2}$/.test(transactionDate) || amountMinor === null || !form.has("alreadyCompleted")) { setSubmissionMessage("Enter a valid reference, amount and date for a transaction already completed offline."); return; }
    const payload = JSON.stringify({ reference, transactionDate, amountMinor });
    if (!submissionKey.current || submissionKey.current.payload !== payload) submissionKey.current = { value: crypto.randomUUID(), payload };
    setSubmissionBusy(true);
    try {
      const response = await fetch("/api/investment/offline-submissions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reference, amountMinor, transactionDate, idempotencyKey: submissionKey.current.value, alreadyCompleted: true }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not submit the record.");
      submissionKey.current = null; setSubmissionMessage("Record submitted for administrator verification. No payment was made through this portal.");
      try { const refreshed = await fetch("/api/investment/offline-records", { cache: "no-store" }); if (refreshed.ok) setData(await refreshed.json()); } catch { /* The record is already submitted. */ }
      formElement.reset();
    } catch (e) { setSubmissionMessage(e instanceof Error ? e.message : "Could not submit the record."); }
    finally { setSubmissionBusy(false); }
  }
  const title = view === "documents" ? "Offline documents" : view === "activity" ? "Offline transaction history" : "Offline investments";
  const actualInvestments = data?.investments.filter(i => i.is_synthetic === false) || [];
  const sampleInvestments = data?.investments.filter(i => i.is_synthetic === true) || [];
  const investmentCard = (i: OfflineInvestment) => { const remaining=daysRemaining(i.maturity_date); const progress=Math.min(100,Math.max(0,((30-remaining)/30)*100)); return <article className={s.investment} key={i.id}><div className={s.cardTop}><span>{i.reference}</span><span className={s.status}>{i.is_synthetic ? "Sample only" : "Recorded"}</span></div><div className={s.investmentAmount}>{money(i.principal_minor)}</div><div className={s.cardMeta}><span>Started {date(i.start_date)}</span><span>Matures {date(i.maturity_date)}</span></div><div className={s.maturityLine}><span className={s.maturityCount}>{remaining === 0 ? "Maturity reached" : `${remaining} days left`}</span><span>{Math.round(progress)}% through cycle</span></div><div className={s.progress} aria-label={`${remaining} days remaining in this 30-day cycle`}><i style={{width:`${progress}%`}}/></div></article>; };
  return <section aria-label={title}>
    <div className={s.sectionHeading}><div><p>OFFLINE RECORDS</p><h2>{title}</h2></div></div>
    {error ? <p className={s.error} role="alert">{error}</p> : view === "documents" ? documents === null ? <p role="status">Loading documents…</p> : <div className={s.list}>
      {documents.map(d => <div className={s.row} key={d.id}><span className={s.rowIcon}><FileText size={19}/></span><span className={s.rowText}><b>{d.title}</b><small>{d.document_type.replaceAll("_", " ")} · {date(d.created_at)}</small></span><a className={s.docAction} href={`/api/investment/offline-documents/${encodeURIComponent(d.id)}?preview=1`} target="_blank" rel="noreferrer" aria-label={`Preview ${d.title}`}>Preview</a><a className={s.docAction} href={`/api/investment/offline-documents/${encodeURIComponent(d.id)}`} aria-label={`Download ${d.title}`}><Download size={18}/></a></div>)}
      {issuance.filter(item=>!item.document_id).map(item=><div className={s.row} key={`${item.submission_id}-${item.document_type}`}><span className={s.rowIcon}><FileText size={19}/></span><span className={s.rowText}><b>{item.document_type === "agreement" ? "Investment agreement" : "Payment receipt"}</b><small>{item.status.replaceAll("_"," ")} · recorded offline transaction</small></span><span className={s.status}>{item.status === "pending_issuance" ? "Pending issuance" : item.status.replaceAll("_"," ")}</span></div>)}
      {!documents.length && !issuance.length && <div className={s.empty}>No documents have been issued for your records yet.</div>}
    </div> : !data ? <p role="status">Loading offline records…</p> : <>
      {view === "home" && <><p className={s.hint}>Offline records reflect transactions completed outside this portal. They are not an available account balance. A 20% return per 30 days is hypothetical, subject to approved terms, and is not earned profit.</p><div className={s.cards}>{actualInvestments.map(investmentCard)}{!actualInvestments.length && <div className={s.empty}>No offline investments recorded yet.</div>}</div>{sampleInvestments.length > 0 && <><div className={s.sectionHeading}><div><p>TEST DATA · NOT REAL FUNDS</p><h2>Sample investments</h2></div></div><div className={s.cards}>{sampleInvestments.map(investmentCard)}</div></>}</>}
      {(view === "activity" || view === "home") && data.events.length > 0 && <div className={s.list}>{data.events.map(e => <div className={s.row} key={e.id}><span className={s.rowText}><b>{data.investments.find(i => i.id === e.investment_id)?.is_synthetic === true ? "Sample · " : ""}{e.kind === "confirmed_profit" ? "Confirmed profit" : e.kind === "offline_settlement" ? "Offline settlement" : e.kind.replaceAll("_", " ")}</b><small>{data.investments.find(i => i.id === e.investment_id)?.reference || "Investment"} · {date(e.event_date)}</small></span><strong>{money(e.amount_minor)}</strong></div>)}</div>}
      {view === "activity" && (data.requests || []).length > 0 && <div className={s.list}>{data.requests.map(r => <div className={s.row} key={r.id}><span className={s.rowText}><b>{r.kind === "withdrawal" ? "Withdrawal request" : "Reinvestment request"}</b><small>{data.investments.find(i => i.id === r.investment_id)?.reference || "Investment"} · {date(r.created_at)} · {r.status}</small></span><strong>{money(r.amount_minor)}</strong></div>)}</div>}
      {view === "activity" && (data.submissions || []).filter(item => !item.is_synthetic).length > 0 && <div className={s.list}>{data.submissions.filter(item => !item.is_synthetic).map(item => <div className={s.row} key={item.id}><span className={s.rowText}><b>Offline transaction submission</b><small>{item.transaction_reference} · {date(item.transaction_date)} · {item.status}</small></span><strong>{money(item.amount_minor)}</strong></div>)}</div>}
      {view === "activity" && (data.submissions || []).some(item => item.is_synthetic) && <><div className={s.sectionHeading}><div><p>TEST DATA · NOT REAL FUNDS</p><h2>Sample submissions</h2></div></div><div className={s.list}>{data.submissions.filter(item => item.is_synthetic).map(item => <div className={s.row} key={item.id}><span className={s.rowText}><b>Sample test submission</b><small>{item.transaction_reference} · {date(item.transaction_date)} · {item.status}</small></span><strong>{money(item.amount_minor)}</strong></div>)}</div></>}
      {view === "activity" && !data.events.length && !(data.requests || []).length && !(data.submissions || []).length && <div className={s.empty}>No confirmed profit, settlement or request records yet.</div>}
      {view === "home" && <details className={s.offlineRequest}><summary>Submit a completed offline transaction</summary><p className={s.hint}>Only submit information about a transaction already completed outside this portal. The administrator will verify it. No payment can be made here.</p><form onSubmit={submitHistorical}>
        <label className={s.label}>Transaction reference<input name="reference" minLength={6} maxLength={64} pattern="[A-Za-z0-9][A-Za-z0-9/-]{5,63}" required/></label>
        <label className={s.label}>Amount (INR)<input name="amount" type="number" min="0.01" max="999999999.99" step="0.01" required/></label>
        <label className={s.label}>Transaction date<input name="transactionDate" type="date" required/></label>
        <label className={s.check}><input name="alreadyCompleted" type="checkbox" required/> I confirm this transaction was already completed offline.</label>
        <button className={s.primary} type="submit" disabled={submissionBusy}>{submissionBusy ? "Sending…" : "Submit for verification"}</button>
      </form>{submissionMessage && <p className={s.notice} role="status">{submissionMessage}</p>}</details>}
      {view === "home" && <details id="offline-requests" className={s.offlineRequest} open><summary>Request withdrawal or reinvestment</summary><p className={s.hint}>Requests are reviewed manually. Submitting a request does not transfer funds or confirm eligibility.</p>{actualInvestments.length === 0 ? <p className={s.hint}>A recorded offline investment is required before you can submit a request. Sample records are not eligible.</p> : <form onSubmit={submit}>
        <label className={s.label}>Investment<select className={s.offlineSelect} name="investment" required defaultValue=""><option value="" disabled>Select an investment</option>{actualInvestments.map(i => <option key={i.id} value={i.id}>{i.reference}</option>)}</select></label>
        <label className={s.label}>Request<select className={s.offlineSelect} name="kind" defaultValue="withdrawal"><option value="withdrawal">Withdrawal</option><option value="reinvestment">Reinvestment</option></select></label>
        <label className={s.label}>Amount (INR)<input name="amount" type="number" min="0.01" max="999999999.99" step="0.01" required/></label>
        <button className={s.primary} type="submit" disabled={busy}>{busy ? "Sending…" : "Send request"}</button>
      </form>}</details>}
      {message && <p className={s.notice} role="status">{message}</p>}
    </>}
  </section>;
}
