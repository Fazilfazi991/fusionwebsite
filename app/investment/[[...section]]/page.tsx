import Portal from "../Portal";
import Onboarding from "../Onboarding";
import InvestorWallet from "../InvestorWallet";
import InvestmentLanding from "../InvestmentLanding";
import { createHash, timingSafeEqual } from "node:crypto";
import { createInvestorAdminClient, createInvestorServerClient } from "@/lib/supabase/investor-server";

export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" as const };

type Query = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

async function isValidInvitation(token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return false;
  try {
    const session = await createInvestorServerClient();
    const { data: { user } } = await session.auth.getUser();
    if (!user) return false;
    const admin = createInvestorAdminClient();
    const { data: invitation } = await admin.from("investor_invitations").select("invitation_token_hash,status,expires_at,recipient_email").eq("auth_user_id", user.id).maybeSingle();
    const actual = createHash("sha256").update(token).digest();
    const expected = invitation?.invitation_token_hash && /^[a-f0-9]{64}$/.test(invitation.invitation_token_hash) ? Buffer.from(invitation.invitation_token_hash, "hex") : null;
    return Boolean(expected && timingSafeEqual(actual, expected) && invitation?.status === "invited" && new Date(invitation.expires_at).getTime() > Date.now() && invitation.recipient_email.toLowerCase() === user.email?.toLowerCase());
  } catch { return false; }
}

export default async function InvestmentPage({ searchParams, params }: { searchParams: Promise<Query>; params: Promise<{ section?: string[] }> }) {
  const parts = (await params).section;
  const section = parts?.[0];
  if (!section) return <InvestmentLanding />;
  if (section === "invite") {
    const token = parts?.[1] || "";
    const valid = parts?.length === 2 && await isValidInvitation(token);
    return <InvestmentLanding invitation={valid ? token : undefined} invalidInvitation={!valid} />;
  }
  if (section === "onboarding" || section === "verification-pending") return <Onboarding pending={section === "verification-pending"} />;
  const query = await searchParams;
  const error = first(query.error);
  const initialLoginError = error === "configuration" ? "Investor sign-in is not configured for this environment yet." : error === "unavailable" ? "Sign-in is temporarily unavailable. Please try again later." : error === "forbidden" ? "This account does not have administrator access." : error === "suspended" ? "This account is inactive. Contact support." : error === "password" ? "Choose a password with at least 8 characters." : error ? "We could not sign you in. Check your email and password." : query.sent !== undefined ? "If that email is registered, a password reset link has been sent." : query.reset !== undefined ? "Your password has been changed." : "";
  const initialInvestmentFilter = first(query.investment) || "";
  if (section === "login" || section === "reset-password") return <Portal key={initialLoginError} initialLoginError={initialLoginError} />;
  return <InvestorWallet initialInvestmentFilter={initialInvestmentFilter} />;
}
