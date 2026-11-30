import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";

export async function POST(request: Request) {
  try {
    const supabase = await createInvestorServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
    if (user.app_metadata?.investment_role !== "admin") return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
    const body = await request.json().catch(() => null);
    const partnerFields = ["legal_name", "entity_type", "registered_address", "representative_name", "representative_designation", "beneficiary_name", "beneficiary_reference"];
    const projectFields = ["project_name", "project_description", "project_reference", "project_location", "capital_settlement_terms"];
    const validFields = (value: unknown, keys: string[]) => typeof value === "object" && value !== null && keys.every(key => typeof (value as Record<string, unknown>)[key] === "string" && ((value as Record<string, string>)[key]).trim().length > 0 && ((value as Record<string, string>)[key]).length <= 1000);
    if (!validFields(body?.partner, partnerFields) || !validFields(body?.project, projectFields) || !Number.isInteger(body?.partner?.version) || body.partner.version < 1 || !Number.isInteger(body?.project?.version) || body.project.version < 1 || !Number.isInteger(body?.project?.profit_share_basis_points) || body.project.profit_share_basis_points < 0 || body.project.profit_share_basis_points > 10000 || typeof body?.partner?.authorized_to_represent !== "boolean") {
      return NextResponse.json({ error: "Complete all project and partner fields with valid version numbers and profit participation." }, { status: 400 });
    }
    const partner = Object.fromEntries(partnerFields.map(key => [key, body.partner[key].trim()]));
    const project = Object.fromEntries(projectFields.map(key => [key, body.project[key].trim()]));
    const { data, error } = await supabase.rpc("create_sandbox_project_terms", { p_partner: { ...partner, version: body.partner.version, authorized_to_represent: body.partner.authorized_to_represent }, p_project: { ...project, version: body.project.version, profit_share_basis_points: body.project.profit_share_basis_points } });
    if (error) return NextResponse.json({ error: "Could not save these sandbox project terms. Check the values and version number." }, { status: 409 });
    return NextResponse.json({ id: data }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "Investor backend is not configured." }, { status: 503 });
  }
}
