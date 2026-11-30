"use client";

import { useEffect, useState, type FormEvent } from "react";
import styles from "./portal.module.css";

type Settings = { version: number; company_name: string; company_address: string | null; whatsapp_number: string; minimum_amount_minor: number; period_days: number; profit_share_basis_points: number; capital_settlement_terms: string };

export default function GlobalInvestmentSettings() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    fetch("/api/admin/investment/global-settings", { cache: "no-store" }).then(async response => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (active) setSettings(result.settings);
    }).catch(error => { if (active) setMessage(error instanceof Error ? error.message : "Settings unavailable."); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/admin/investment/global-settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      const refreshed = await fetch("/api/admin/investment/global-settings", { cache: "no-store" });
      const fresh = await refreshed.json();
      if (!refreshed.ok) throw new Error(fresh.error);
      setSettings(fresh.settings); setMessage("Global sandbox settings saved as a new version.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not save settings."); }
    finally { setBusy(false); }
  }

  return <details open><summary>Company and investment terms</summary>
    <p>Configure the approved details once. New invitations use the latest saved version; earlier accepted terms stay unchanged. These settings apply only to the sandbox.</p>
    {loading ? <p>Loading settings…</p> : <form key={settings?.version || "new"} onSubmit={save}>
      <label className={styles.label}>Company legal name<input className={styles.loginInput} name="companyName" maxLength={120} defaultValue={settings?.company_name || "Fusion Ventures FZ LLC"} required/></label>
      <label className={styles.label}>Company address (optional)<input className={styles.loginInput} name="companyAddress" maxLength={500} defaultValue={settings?.company_address || ""}/></label>
      <label className={styles.label}>WhatsApp support number<input className={styles.loginInput} name="whatsappNumber" type="tel" pattern="\+?[1-9][0-9]{7,14}" defaultValue={settings?.whatsapp_number || "+917012923674"} required/><small>Include the country code, with digits only after an optional +.</small></label>
      <label className={styles.label}>Minimum simulated amount (INR)<input className={styles.loginInput} name="minimumAmount" type="number" min="1000" max="1000000000" step="0.01" defaultValue={settings ? String(settings.minimum_amount_minor / 100) : ""} required/></label>
      <label className={styles.label}>Investment period<input className={styles.loginInput} value="30 days" readOnly/></label>
      <label className={styles.label}>Share of actual distributable profit (%)<input className={styles.loginInput} name="profitPercent" type="number" min="0" max="100" step="0.01" defaultValue={settings ? String(settings.profit_share_basis_points / 100) : ""} required/></label>
      <label className={styles.label}>Capital settlement terms<textarea className={styles.loginInput} name="capitalSettlementTerms" maxLength={500} defaultValue={settings?.capital_settlement_terms || ""} required/></label>
      <p>Profit is not guaranteed and depends on actual distributable profit and approved terms. The versioned sandbox agreement and receipt templates are non-binding samples; production documents remain disabled until approved.</p>
      <button className={styles.secondaryButton} disabled={busy}>{busy ? "Saving…" : "Save global sandbox settings"}</button>
    </form>}{message && <p role="status">{message}</p>}
  </details>;
}
