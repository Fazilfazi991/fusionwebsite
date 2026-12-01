"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";

export type OfflineRecord = { id: string; reference: string; principal_minor: number; start_date: string; maturity_date: string; is_synthetic: boolean };
export type OfflineEvent = { id: string; investment_id: string; kind: string; amount_minor: number; event_date: string };
export type OfflineRequest = { id: string; investment_id: string; kind: "withdrawal" | "reinvestment"; amount_minor: number; status: string; created_at: string };
export type HistoricalSubmission = { id: string; transaction_reference: string; amount_minor: number; transaction_date: string; status: string; investment_id: string | null; created_at: string; is_synthetic: boolean };
export type OfflineRecordData = {
  email?: string | null;
  profile: { full_name: string; investor_reference: string; mobile?: string; masked_identity?: string; account_status: string; onboarding_status: string; created_at?: string } | null;
  investments: OfflineRecord[];
  events: OfflineEvent[];
  requests: OfflineRequest[];
  submissions: HistoricalSubmission[];
};

type Store = { data: OfflineRecordData | null; error: string; loading: boolean; load: (force?: boolean) => Promise<OfflineRecordData>; clear: () => void };
const OfflineRecordsContext = createContext<Store | null>(null);
const FRESH_FOR_MS = 30_000;

function validate(value: unknown): value is OfflineRecordData {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<OfflineRecordData>;
  return Array.isArray(record.investments) && Array.isArray(record.events) && Array.isArray(record.requests) && Array.isArray(record.submissions);
}

export function OfflineRecordsProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<OfflineRecordData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const fetchedAt = useRef(0);
  const inFlight = useRef<Promise<OfflineRecordData> | null>(null);
  const clear = useCallback(() => { fetchedAt.current = 0; inFlight.current = null; setData(null); setError(""); }, []);
  const load = useCallback(async (force = false) => {
    if (!force && data && Date.now() - fetchedAt.current < FRESH_FOR_MS) return data;
    if (inFlight.current) return inFlight.current;
    setLoading(true); setError("");
    const request = fetch("/api/investment/offline-records", { cache: "no-store" }).then(async response => {
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(typeof result === "object" && result && "error" in result && typeof result.error === "string" ? result.error : "Unable to load your verified investment records.");
      if (!validate(result)) throw new Error("Verified investment records are unavailable. Please try again.");
      fetchedAt.current = Date.now(); setData(result); return result;
    }).catch(cause => { const message = cause instanceof Error ? cause.message : "Unable to load your verified investment records."; setError(message); throw cause; }).finally(() => { inFlight.current = null; setLoading(false); });
    inFlight.current = request;
    return request;
  }, [data]);
  const value = useMemo(() => ({ data, error, loading, load, clear }), [data, error, loading, load, clear]);
  return <OfflineRecordsContext.Provider value={value}>{children}</OfflineRecordsContext.Provider>;
}

export function useOfflineRecordsCache() {
  const value = useContext(OfflineRecordsContext);
  if (!value) throw new Error("OfflineRecordsProvider is required.");
  return value;
}
