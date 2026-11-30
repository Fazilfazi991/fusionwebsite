import Portal from "../Portal";
import Onboarding from "../Onboarding";
import InvestorWallet from "../InvestorWallet";

type Query = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default async function InvestmentPage({ searchParams, params }: { searchParams: Promise<Query>; params: Promise<{ section?: string[] }> }) {
  const section = (await params).section?.[0];
  if (section === "onboarding" || section === "verification-pending") return <Onboarding pending={section === "verification-pending"} />;
  const query = await searchParams;
  const error = first(query.error);
  const initialLoginError = error === "configuration" ? "Investor sign-in is not configured for this environment yet." : error === "unavailable" ? "Sign-in is temporarily unavailable. Please try again later." : error === "forbidden" ? "This account does not have administrator access." : error === "suspended" ? "This account is inactive. Contact support." : error === "password" ? "Choose a password with at least 8 characters." : error ? "We could not sign you in. Check your email and password." : query.sent !== undefined ? "If that email is registered, a password reset link has been sent." : query.reset !== undefined ? "Your password has been changed." : "";
  const initialInvestmentFilter = first(query.investment) || "";
  if (section === "login" || section === "reset-password") return <Portal key={initialLoginError} initialLoginError={initialLoginError} />;
  return <InvestorWallet initialInvestmentFilter={initialInvestmentFilter} />;
}
