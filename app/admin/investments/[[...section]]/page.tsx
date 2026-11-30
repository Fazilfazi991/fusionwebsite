import Portal from "../../../investment/Portal";

export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" as const };

export default function AdminInvestmentsPage() {
  return <Portal admin />;
}
