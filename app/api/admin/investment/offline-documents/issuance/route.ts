import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";
import { generateOfflineDocumentDrafts } from "@/lib/investment/generate-offline-document-drafts";

const headers={"Cache-Control":"private, no-store","X-Robots-Tag":"noindex, nofollow"};

export async function POST(request:Request){
  try {
    if(request.headers.get("origin")!==new URL(request.url).origin) return NextResponse.json({error:"Invalid request origin."},{status:403,headers});
    const session=await createInvestorServerClient();
    const {data:{user},error:authError}=await session.auth.getUser();
    if(authError||!user||user.app_metadata?.investment_role!=="admin") return NextResponse.json({error:"Administrator access required."},{status:403,headers});
    const body=await request.json();
    if(!/^[0-9a-f-]{36}$/i.test(body.submissionId||"")||!["agreement","receipt"].includes(body.documentType)) return NextResponse.json({error:"Invalid document issuance request."},{status:400,headers});
    await generateOfflineDocumentDrafts(session,body.submissionId);
    return NextResponse.json({status:"available",draft:true},{headers});
  } catch { return NextResponse.json({error:"Document issuance retry is unavailable."},{status:503,headers}); }
}
