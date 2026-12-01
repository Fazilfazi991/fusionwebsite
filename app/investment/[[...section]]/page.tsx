import Portal from "../Portal";
import Onboarding from "../Onboarding";
import InvestorWallet from "../InvestorWallet";
import InvestmentLanding from "../InvestmentLanding";
import FirstPasswordChange from "../FirstPasswordChange";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";

export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" as const };

type Query = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

async function publicTerms() {
  try {
    const session = await createInvestorServerClient();
    const { data, error } = await session.rpc("get_public_sandbox_terms");
    if (error || !data || !Number.isSafeInteger(data.minimumAmountMinor) || !Number.isInteger(data.periodDays) || !Number.isInteger(data.profitShareBasisPoints) || typeof data.whatsappNumber !== "string") return undefined;
    return { minimumAmountMinor: data.minimumAmountMinor as number, periodDays: data.periodDays as number, profitShareBasisPoints: data.profitShareBasisPoints as number, whatsappNumber: data.whatsappNumber as string };
  } catch { return undefined; }
}

export default async function InvestmentPage({ searchParams, params }: { searchParams: Promise<Query>; params: Promise<{ section?: string[] }> }) {
  const parts = (await params).section;
  const section = parts?.[0];
  if (section === "change-password") return <FirstPasswordChange />;
  if (!section) return <InvestmentLanding terms={await publicTerms()} />;
  if (section === "invite") return <InvestmentLanding terms={await publicTerms()} />;
  if (section === "onboarding" || section === "verification-pending") return <Onboarding pending={section === "verification-pending"} />;
  const query = await searchParams;
  const error = first(query.error);
  const initialLoginError = section === "reset-password" && error ? (error === "password-reused" ? "Choose a password you have not used before." : error === "password-weak" || error === "password" ? "Choose a stronger password with at least 8 characters." : error === "invalid" ? "Your reset session has expired. Request a new reset link." : "Password reset is temporarily unavailable. Please try again.") : error === "configuration" ? "Investor sign-in is not configured for this environment yet." : error === "unavailable" ? "Sign-in is temporarily unavailable. Please try again later." : error === "forbidden" ? "This account does not have administrator access." : error === "suspended" ? "This account is inactive. Contact support." : error === "password" ? "Choose a password with at least 8 characters." : error ? "We could not sign you in. Check your email and password." : query.sent !== undefined ? "If that email is registered, a password reset link has been sent." : query.reset !== undefined ? "Your password has been changed." : "";
  const initialInvestmentFilter = first(query.investment) || "";
  if (section === "login" || section === "reset-password") return <Portal key={initialLoginError} initialLoginError={initialLoginError} />;
  return <InvestorWallet initialInvestmentFilter={initialInvestmentFilter} />;
}
