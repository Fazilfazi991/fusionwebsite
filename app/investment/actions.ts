"use server";

import { redirect } from "next/navigation";
import { createInvestorServerClient, hasInvestorSupabaseConfig } from "@/lib/supabase/investor-server";

export async function investorSignIn(formData: FormData) {
  const email = String(formData.get("email") || "").trim();
  const password = String(formData.get("password") || "");
  if (!email || !password) redirect("/investment/login?error=credentials");
  if (!hasInvestorSupabaseConfig()) redirect("/investment/login?error=configuration");
  let failure: "credentials" | "unavailable" | null = null;
  let admin = false;
  try {
    const supabase = await createInvestorServerClient();
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) failure = error.status === 400 || error.status === 401 ? "credentials" : "unavailable";
    else admin = data.user?.app_metadata?.investment_role === "admin";
  } catch {
    failure = "unavailable";
  }
  if (failure) redirect(`/investment/login?error=${failure}`);
  redirect(admin ? "/admin/investments" : "/investment/dashboard");
}

export async function investorSignOut() {
  try {
    const supabase = await createInvestorServerClient();
    await supabase.auth.signOut();
  } catch { /* Continue to the public login screen when the project is unavailable. */ }
  redirect("/investment/login");
}

export async function requestPasswordReset(formData: FormData) {
  const email = String(formData.get("email") || "").trim();
  if (!email) redirect("/investment/login?error=credentials");
  let failed = false;
  try {
    const supabase = await createInvestorServerClient();
    const origin = process.env.INVESTOR_SITE_URL;
    if (!origin) failed = true;
    else {
      const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${origin}/auth/callback?next=/investment/reset-password` });
      failed = Boolean(error);
    }
  } catch {
    failed = true;
  }
  if (failed) redirect("/investment/login?error=configuration");
  redirect("/investment/login?sent=1");
}

export async function setInvestorPassword(formData: FormData) {
  const password = String(formData.get("password") || "");
  if (password.length < 8) redirect("/investment/reset-password?error=password");
  let failure: "invalid" | "password-reused" | "password-weak" | "unavailable" | null = null;
  try {
    const supabase = await createInvestorServerClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) failure = "invalid";
    else {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) failure = error.code === "same_password" ? "password-reused" : error.code === "weak_password" ? "password-weak" : "unavailable";
    }
  } catch { failure = "unavailable"; }
  if (failure) redirect(`/investment/reset-password?error=${failure}`);
  redirect("/investment/login?reset=1");
}
