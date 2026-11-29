import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

export function getInvestorSupabaseUrl() {
  return process.env.INVESTOR_SUPABASE_URL || "";
}

export function getInvestorSupabaseKey() {
  return process.env.INVESTOR_SUPABASE_PUBLISHABLE_KEY || "";
}

export function hasInvestorSupabaseConfig() {
  return Boolean(getInvestorSupabaseUrl() && getInvestorSupabaseKey());
}

export async function createInvestorServerClient() {
  const url = getInvestorSupabaseUrl();
  const key = getInvestorSupabaseKey();
  if (!url || !key) throw new Error("Investor Supabase configuration is missing.");
  const cookieStore = await cookies();
  return createServerClient(url, key, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (items) => {
        for (const { name, value, options } of items) {
          try { cookieStore.set(name, value, options); } catch { /* Server components cannot write cookies; middleware refreshes them. */ }
        }
      }
    }
  });
}

export function createInvestorAdminClient() {
  const url = getInvestorSupabaseUrl();
  const key = process.env.INVESTOR_SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("Server-side Supabase admin configuration is missing.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
