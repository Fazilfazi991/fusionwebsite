import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";

const headers={"Cache-Control":"private, no-store","X-Robots-Tag":"noindex, nofollow"};

export async function POST(request:Request){
  try {
    if(request.headers.get("origin")!==new URL(request.url).origin) return NextResponse.json({error:"Invalid request origin."},{status:403,headers});
    const session=await createInvestorServerClient();
    const {data:{user},error:authError}=await session.auth.getUser();
    if(authError||!user||user.app_metadata?.investment_role!=="admin") return NextResponse.json({error:"Administrator access required."},{status:403,headers});
    const body=await request.json();
    if(!/^[0-9a-f-]{36}$/i.test(body.submissionId||"")||!["agreement","receipt"].includes(body.documentType)) return NextResponse.json({error:"Invalid document issuance request."},{status:400,headers});
    const {error}=await session.rpc("retry_actual_offline_document_issuance",{p_submission:body.submissionId,p_type:body.documentType});
    if(error) return NextResponse.json({error:"Document issuance is not retryable."},{status:409,headers});
    return NextResponse.json({status:"pending_issuance"},{headers});
  } catch { return NextResponse.json({error:"Document issuance retry is unavailable."},{status:503,headers}); }
}
