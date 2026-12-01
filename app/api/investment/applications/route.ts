import { createHmac } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createInvestorAdminClient } from '@/lib/supabase/investor-server';
const headers = { 'Cache-Control': 'private, no-store' };
const schema = z.object({name:z.string().trim().min(2).max(120),mobile:z.string().regex(/^\+?[0-9 -]{7,20}$/),email:z.string().trim().email().max(254).transform(s=>s.toLowerCase()),address:z.string().trim().min(5).max(500),identityType:z.enum(['PAN','Aadhaar','Passport','Other']),identityLast4:z.string().regex(/^[A-Za-z0-9]{4}$/),reference:z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9/-]{5,63}$/),amountMinor:z.number().int().positive().safe().max(100000000000),transactionDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/)}).strict();
export async function POST(request:Request) {
 try {
  if(request.headers.get('origin')!==new URL(request.url).origin || !request.headers.get('content-type')?.startsWith('application/json')) return NextResponse.json({error:'Invalid request.'},{status:403,headers});
  const raw=await request.text(); if(Buffer.byteLength(raw)>8192) return NextResponse.json({error:'Request too large.'},{status:413,headers});
  const parsed=schema.safeParse(JSON.parse(raw)); if(!parsed.success) return NextResponse.json({error:'Review your details and transaction information.'},{status:400,headers});
  const b=parsed.data;
  if(!Number.isFinite(Date.parse(b.transactionDate)) || new Date(b.transactionDate).toISOString().slice(0,10)!==b.transactionDate || b.transactionDate>new Date().toISOString().slice(0,10)) return NextResponse.json({error:'Enter the date of an existing offline transaction.'},{status:400,headers});
  const admin=createInvestorAdminClient(); const secret=process.env.INVESTOR_SUPABASE_SECRET_KEY!;
  const hash=(v:string)=>createHmac('sha256',secret).update(v).digest('hex');
  const ip=request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim()||'unknown';
  const limit=await admin.rpc('consume_investor_registration_limit',{p_buckets:[`global:${hash('global')}`,`ip:${hash(ip)}`,`email:${hash(b.email)}`]});
  if(limit.error) throw limit.error;
  if(!limit.data) return NextResponse.json({error:'Too many attempts. Please try again later.'},{status:429,headers:{...headers,'Retry-After':'900'}});
  const {error}=await admin.from('offline_applications').insert({name:b.name,mobile:b.mobile,email:b.email,address:b.address,identity_type:b.identityType,identity_last4:b.identityLast4,reference:b.reference,amount_minor:b.amountMinor,transaction_date:b.transactionDate});
  if(error && error.code!=='23505') throw error;
  // Identical response prevents enumeration and never links an existing account.
  return NextResponse.json({status:'pending_verification'},{status:202,headers});
 }catch{return NextResponse.json({error:'Application submission is unavailable. Please try again.'},{status:503,headers});}
}
