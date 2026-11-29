"use server";

import { redirect } from "next/navigation";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";

export async function investorSignIn(formData: FormData) {
  const email = String(formData.get("email") || "").trim();
  const password = String(formData.get("password") || "");
  if (!email || !password) redirect("/investment/login?error=credentials");
  let failed = false;
  try {
    const supabase = await createInvestorServerClient();
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    failed = Boolean(error);
  } catch {
    failed = true;
  }
  if (failed) redirect("/investment/login?error=credentials");
  redirect("/investment/dashboard");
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
    const origin = process.env.NEXT_PUBLIC_SITE_URL;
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
  if (password.length < 12) redirect("/investment/reset-password?error=password");
  let failed = false;
  try {
    const supabase = await createInvestorServerClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) failed = true;
    else {
      const { error } = await supabase.auth.updateUser({ password });
      failed = Boolean(error);
    }
  } catch { failed = true; }
  if (failed) redirect("/investment/reset-password?error=invalid");
  redirect("/investment/login?reset=1");
}
