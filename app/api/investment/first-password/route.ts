import { NextResponse } from 'next/server';
import { createInvestorAdminClient,createInvestorServerClient } from '@/lib/supabase/investor-server';
const headers={'Cache-Control':'private, no-store'};
export async function POST(request:Request){try{
 if(request.headers.get('origin')!==new URL(request.url).origin || !request.headers.get('content-type')?.startsWith('application/json')) return NextResponse.json({error:'Invalid request.'},{status:403,headers});
 const client=await createInvestorServerClient();const {data:{user},error}=await client.auth.getUser();
 if(error || !user || user.app_metadata.must_change_password!==true)return NextResponse.json({error:'Sign in with your temporary password first.'},{status:401,headers});
 const body=await request.json();if(typeof body.password!=='string' || body.password.length<8 || body.password.length>128 || body.password!==body.confirmPassword)return NextResponse.json({error:'Choose matching passwords of 8–128 characters.'},{status:400,headers});
 const changed=await client.auth.updateUser({password:body.password});if(changed.error)return NextResponse.json({error:'Choose a different strong password and try again.'},{status:400,headers});
 const admin=createInvestorAdminClient();
 const completed=await admin.rpc('complete_initial_investor_password',{p_user:user.id});if(completed.error)throw completed.error;
 await client.auth.refreshSession();
 return NextResponse.json({redirect:'/investment/dashboard'},{headers});
}catch{return NextResponse.json({error:'Could not complete password setup. Please try again.'},{status:503,headers});}}
