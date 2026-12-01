import { NextResponse } from 'next/server';
import { createInvestorAdminClient,createInvestorServerClient } from '@/lib/supabase/investor-server';
export async function GET(_request:Request,{params}:{params:Promise<{id:string}>}){
 const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"};
 try{
  const client=await createInvestorServerClient();const {data:{user}}=await client.auth.getUser();
  if(!user || user.app_metadata.investment_role!=='admin' || user.app_metadata.must_change_password)return NextResponse.json({error:'Administrator access required.'},{status:403,headers});
  const {id}=await params;if(!/^[0-9a-f-]{36}$/i.test(id))return NextResponse.json({error:'Screenshot unavailable.'},{status:404,headers});
  const result=await client.from('offline_applications').select('screenshot_path').eq('id',id).maybeSingle();
  const path=result.data?.screenshot_path;if(result.error || !path || !/^application-evidence\/[0-9a-f-]{36}\.png$/.test(path))return NextResponse.json({error:'Screenshot unavailable.'},{status:404,headers});
  const file=await createInvestorAdminClient().storage.from('investor-private').download(path);if(file.error || !file.data)throw new Error();
  return new Response(await file.data.arrayBuffer(),{headers:{...headers,'Content-Type':'image/png','Content-Disposition':'inline; filename="payment-evidence.png"'}});
 }catch{return NextResponse.json({error:'Screenshot unavailable.'},{status:503,headers});}
}
