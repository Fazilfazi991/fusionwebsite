import type { ReactNode } from "react";
import { OfflineRecordsProvider } from "../OfflineRecordsCache";

export default function InvestmentSectionLayout({ children }: { children: ReactNode }) {
  return <OfflineRecordsProvider>{children}</OfflineRecordsProvider>;
}
