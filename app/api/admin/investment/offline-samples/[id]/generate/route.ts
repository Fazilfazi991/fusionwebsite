import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";
import { generateOfflineSamples } from "@/lib/investment/generate-offline-samples";
import { validWrite } from "@/lib/investment/offline-records";

const headers = { "Cache-Control": "private, no-store" };
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!validWrite(request)) return NextResponse.json({ error: "Invalid request." }, { status: 403, headers });
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return NextResponse.json({ error: "Invalid submission." }, { status: 400, headers });
  try {
    const client = await createInvestorServerClient();
    const { data: { user }, error } = await client.auth.getUser();
    if (error || !user || user.app_metadata?.investment_role !== "admin") return NextResponse.json({ error: "Administrator access required." }, { status: 403, headers });
    await generateOfflineSamples(client, id);
    return NextResponse.json({ documentsReady: true }, { headers });
  } catch {
    return NextResponse.json({ error: "Sample generation is pending. Check the synthetic investor details and retry." }, { status: 409, headers });
  }
}
