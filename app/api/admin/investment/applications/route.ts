import { randomBytes, randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createInvestorAdminClient, createInvestorServerClient } from '@/lib/supabase/investor-server';
import { generateOfflineSamples } from '@/lib/investment/generate-offline-samples';
import { generateOfflineDocumentDrafts } from '@/lib/investment/generate-offline-document-drafts';
// Claims last 120 seconds; Vercel terminates this request before a retry lease.
export const maxDuration = 60;
const headers={'Cache-Control':'private, no-store'};
async function context(){const client=await createInvestorServerClient();const {data:{user},error}=await client.auth.getUser();return !error && user?.app_metadata?.investment_role==='admin' && !user.app_metadata.must_change_password ? client:null;}
export async function GET(){try{const client=await context();if(!client)return NextResponse.json({error:'Administrator access required.'},{status:403,headers});const result=await client.from('offline_applications').select('id,name,mobile,email,address,identity_type,identity_last4,reference,amount_minor,transaction_date,status,created_at,screenshot_path').order('created_at',{ascending:false}).limit(200);if(result.error)throw result.error;return NextResponse.json({applications:result.data},{headers});}catch{return NextResponse.json({error:'Applications unavailable.'},{status:503,headers});}}
export async function POST(request:Request){
 try{
  const startedAt=Date.now();
  if(request.headers.get('origin')!==new URL(request.url).origin || !request.headers.get('content-type')?.startsWith('application/json')) return NextResponse.json({error:'Invalid request.'},{status:403,headers});
  const client=await context();if(!client)return NextResponse.json({error:'Administrator access required.'},{status:403,headers});
  const body=await request.json();
  if(!/^[0-9a-f-]{36}$/i.test(body.id||'') || !['approved','rejected'].includes(body.decision) || typeof body.evidenceReference!=='string' || !body.evidenceReference.trim() || body.evidenceReference.length>300 || (body.synthetic!==undefined && typeof body.synthetic!=='boolean')) return NextResponse.json({error:'Provide a review decision and independent verification reference.'},{status:400,headers});
  if(body.decision==='approved' && (typeof body.paymentDate!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.paymentDate) || !Number.isFinite(Date.parse(body.paymentDate)) || new Date(body.paymentDate).toISOString().slice(0,10)!==body.paymentDate || body.paymentDate>new Date().toISOString().slice(0,10)))return NextResponse.json({error:'Confirm the actual payment date before approval.'},{status:400,headers});
  const claim=randomUUID();const claimed=await client.rpc('claim_offline_application',{p_id:body.id,p_decision:body.decision,p_evidence:body.evidenceReference,p_synthetic:body.synthetic===true,p_claim:claim,p_transaction_date:body.decision==='approved'?body.paymentDate:null});
  if(claimed.error)return NextResponse.json({error:'This application has been reviewed or is being processed. Retry after two minutes if an earlier attempt failed.'},{status:409,headers});
  if(body.decision==='rejected')return NextResponse.json({status:'rejected'},{headers});
  const application=claimed.data;const admin=createInvestorAdminClient();
  const password=randomBytes(24).toString('base64url')+'aA1!';
  // Retry by the preallocated UUID only, never by email; metadata binds it to
  // this approved application. Existing investor/admin accounts cannot be taken over.
  const existing=await admin.auth.admin.getUserById(application.auth_user_id);
  if(Date.now()-startedAt>45000) throw new Error("Approval attempt timed out");
  if(existing.data.user){
   const u=existing.data.user;
   if(u.app_metadata.offline_application_id!==application.id || u.app_metadata.must_change_password!==true || u.email?.toLowerCase()!==application.email) return NextResponse.json({error:'Account association requires a separate administrator review.'},{status:409,headers});
   const updated=await admin.auth.admin.updateUserById(u.id,{password});if(updated.error)throw updated.error;
  }else{
   const created=await admin.auth.admin.createUser({id:application.auth_user_id,email:application.email,password,email_confirm:true,app_metadata:{investment_role:'investor',offline_application_id:application.id,must_change_password:true,email_ownership_verified:false}});
   if(created.error || created.data.user?.id!==application.auth_user_id) return NextResponse.json({error:'Could not provision this account. An existing email cannot be linked automatically; review the existing account separately.'},{status:409,headers});
  }
  const completed=await client.rpc('finish_offline_application',{p_id:body.id,p_claim:claim});if(completed.error)throw completed.error;
  let documentsReady=false;
  try {
    if(body.synthetic===true) await generateOfflineSamples(client,completed.data);
    else await generateOfflineDocumentDrafts(client,completed.data);
    documentsReady=true;
  } catch {/* Approval remains valid; the administrator can retry issuance or upload an approved final PDF. */}
  // One-time response only: never persist or log the temporary password.
  return NextResponse.json({status:'approved',credentials:{email:application.email,temporaryPassword:password},documentsReady},{headers});
 }catch{return NextResponse.json({error:'Approval could not finish. Retry after two minutes; existing records are preserved.'},{status:503,headers});}
}
