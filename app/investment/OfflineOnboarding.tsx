"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import styles from "./onboarding.module.css";

type Submission = { id: string; transaction_reference: string; status: string };

export default function OfflineOnboarding({ accessState, refresh }: { accessState: string | null; refresh: () => Promise<unknown> }) {
  const [submissions, setSubmissions] = useState<Submission[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const key = useRef<{ payload: string; id: string } | null>(null);
  const load = async (signal?: AbortSignal) => {
    const response = await fetch("/api/investment/offline-submissions", { cache: "no-store", signal });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not load your submission.");
    setSubmissions(result.submissions || []);
  };
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => { if (accessState === "pending") void load(controller.signal).catch(e => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Could not load your submission."); }); }, 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [accessState]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError("");
    const form = new FormData(event.currentTarget);
    const reference = String(form.get("reference") || "").trim();
    const amount = String(form.get("amount") || "");
    const transactionDate = String(form.get("transactionDate") || "");
    if (!/^[A-Za-z0-9][A-Za-z0-9/-]{5,63}$/.test(reference) || !/^\d{1,9}(?:\.\d{1,2})?$/.test(amount) || !form.has("alreadyCompleted")) { setError("Enter valid details for a transaction already completed offline."); return; }
    const [whole, fraction = ""] = amount.split(".");
    const amountMinor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) { setError("Enter a valid amount."); return; }
    const payload = JSON.stringify({ reference, amountMinor, transactionDate });
    if (!key.current || key.current.payload !== payload) key.current = { payload, id: crypto.randomUUID() };
    setBusy(true);
    try {
      const response = await fetch("/api/investment/offline-submissions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reference, amountMinor, transactionDate, alreadyCompleted: true, idempotencyKey: key.current.id }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not submit the record.");
      key.current = null;
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not submit the record."); }
    finally { setBusy(false); }
  }
  if (accessState !== "pending") return <><h1>Application unavailable</h1><p>Please contact support for help with your application.</p></>;
  const latest = submissions?.[0];
  return <>{error && <p className={styles.error} role="alert">{error}</p>}{submissions === null ? <p role="status">Loading your application…</p> : latest ? <><h1>{latest.status === "rejected" ? "Submission not approved" : "Verification pending"}</h1><p>{latest.status === "rejected" ? "Please contact support for help with your application." : "Your offline transaction record was submitted for administrator review. Dashboard access begins after approval."}</p><p>Reference: {latest.transaction_reference} · {latest.status}</p><button type="button" onClick={() => { void load().catch(() => setError("Could not refresh your submission.")); void refresh(); }}>Refresh status</button></> : <><h1>Submit an offline transaction</h1><p>Only submit a transaction already completed outside this portal. No payment is requested or collected here.</p><form onSubmit={submit}>
    <label>Transaction reference<input name="reference" minLength={6} maxLength={64} pattern="[A-Za-z0-9][A-Za-z0-9/-]{5,63}" required/></label>
    <label>Amount (INR)<input name="amount" type="number" min="0.01" max="999999999.99" step="0.01" required/></label>
    <label>Transaction date<input name="transactionDate" type="date" required/></label>
    <label className={styles.acknowledge}><input type="checkbox" name="alreadyCompleted" required/> This transaction was already completed offline.</label>
    <button disabled={busy}>{busy ? "Submitting…" : "Submit for verification"}</button>
  </form></>}</>;
}
