import type { Metadata } from "next";
import { notFound } from "next/navigation";
import CRM from "@/components/multi-company-crm/CRM";

export const metadata: Metadata = { title: "Workspace CRM | Multi-company demo", description: "An isolated, interactive multi-company CRM demonstration." };
const views = ["dashboard", "customers", "meetings", "opportunities", "quotations", "orders", "tasks", "reports"];
export default async function DemoPage({ params }: { params: Promise<{ view?: string[] }> }) {
  const { view: routeView } = await params;
  const view = routeView?.[0] || "dashboard";
  if (!views.includes(view) || (routeView?.length || 0) > 1) notFound();
  return <CRM view={view} />;
}
