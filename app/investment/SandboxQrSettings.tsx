"use client";

import Image from "next/image";
import { useEffect, useState, type FormEvent } from "react";
import styles from "./portal.module.css";

type Configuration = { beneficiary_label: string; instructions_mode: "test_reference" | "reference_or_image"; fixed_amount_minor: number | null; status: "disabled" | "sandbox"; updated_at: string };

export default function SandboxQrSettings() {
  const [configuration, setConfiguration] = useState<Configuration | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    fetch("/api/admin/investment/qr", { cache: "no-store" }).then(async response => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (live) setConfiguration(result.configuration);
    }).catch(error => { if (live) setMessage(error instanceof Error ? error.message : "Sandbox settings unavailable."); }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setMessage("");
    try {
      const form = new FormData(event.currentTarget);
      const response = await fetch("/api/admin/investment/qr", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(form)) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      const refreshed = await fetch("/api/admin/investment/qr", { cache: "no-store" });
      const fresh = await refreshed.json();
      if (!refreshed.ok) throw new Error(fresh.error);
      setConfiguration(fresh.configuration);
      setMessage("Sandbox QR settings saved. Real payment collection remains disabled.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not save sandbox settings."); }
    finally { setBusy(false); }
  }

  return <details><summary>Configure sandbox payment screen</summary>
    <p>Only the built-in non-payable demonstration code can be shown. Real payment QR images and payment instructions cannot be enabled here.</p>
    <Image src="/sandbox-not-payable-qr.svg" alt="Non-payable sandbox demonstration code" width={112} height={112} unoptimized/>
    <p><strong>DEMO ONLY · NOT PAYABLE</strong></p>
    {loading ? <p>Loading sandbox settings…</p> : <form key={configuration?.updated_at || "new"} onSubmit={save}>
      <label className={styles.label}>Sandbox beneficiary label<input className={styles.loginInput} name="beneficiaryLabel" maxLength={120} defaultValue={configuration?.beneficiary_label || ""} required/></label>
      <label className={styles.label}>Payment instructions<select className={styles.loginInput} name="instructionsMode" defaultValue={configuration?.instructions_mode || "reference_or_image"}><option value="reference_or_image">Provide a test reference or sample image</option><option value="test_reference">Use test data only; no money is collected</option></select></label>
      <label className={styles.label}>Fixed simulated amount, INR (optional)<input className={styles.loginInput} type="number" min="1000" max="1000000000" step="0.01" name="fixedAmount" defaultValue={configuration?.fixed_amount_minor == null ? "" : String(configuration.fixed_amount_minor / 100)}/><small>Leave empty to use the amount selected for the invitation.</small></label>
      <label className={styles.label}>Configuration status<select className={styles.loginInput} name="status" defaultValue={configuration?.status || "disabled"}><option value="disabled">Disabled</option><option value="sandbox">Sandbox demonstration</option></select></label>
      <button className={styles.secondaryButton} type="submit" disabled={busy}>{busy ? "Saving…" : "Save sandbox QR settings"}</button>
    </form>}
    {message && <p role="status">{message}</p>}
  </details>;
}
