import { NextResponse } from "next/server";
import { createInvestorServerClient } from "@/lib/supabase/investor-server";

const headers={"Cache-Control":"private, no-store","X-Robots-Tag":"noindex, nofollow"};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request:Request){
  try {
    if(request.headers.get("origin")!==new URL(request.url).origin) return NextResponse.json({error:"Invalid request origin."},{status:403,headers});
    const session=await createInvestorServerClient(); const {data:{user},error}=await session.auth.getUser();
    if(error||!user||user.app_metadata?.investment_role!=="admin") return NextResponse.json({error:"Administrator access required."},{status:403,headers});
    const body=await request.json();
    if(!uuid.test(body.submissionId||"")||!uuid.test(body.documentId||"")||!["agreement","receipt"].includes(body.documentType)) return NextResponse.json({error:"Invalid final issuance request."},{status:400,headers});
    const signedEvidence = body.documentType === "agreement" && body.signedAgreementEvidence === true ? body.documentId : null;
    if (body.documentType === "agreement" && !signedEvidence) return NextResponse.json({error:"Upload and review the signed agreement PDF before issuing it. The private upload remains available."},{status:409,headers});
    const {data,error:issueError}=await session.rpc("issue_final_offline_document",{p_submission:body.submissionId,p_type:body.documentType,p_document:body.documentId,p_signed_agreement_document:signedEvidence});
    if(issueError) return NextResponse.json({error:"Final issuance needs a verified matching record. Agreements require the reviewed signed PDF. The private upload remains stored for retry."},{status:409,headers});
    return NextResponse.json({id:data,status:"issued"},{headers});
  } catch { return NextResponse.json({error:"Final issuance is unavailable."},{status:503,headers}); }
}
