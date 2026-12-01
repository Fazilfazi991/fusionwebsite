import { createHmac, randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import sharp from 'sharp';
import { createInvestorAdminClient } from '@/lib/supabase/investor-server';
import { encryptIdentity, normalizeIdentity } from '@/lib/investment/identity-encryption';
const headers = { 'Cache-Control': 'private, no-store' };
const maxFile = 3 * 1024 * 1024;
const schema = z.object({name:z.string().trim().min(2).max(120),mobile:z.string().regex(/^\+?[0-9 -]{7,20}$/),email:z.string().trim().email().max(254).transform(s=>s.toLowerCase()),address:z.string().trim().min(5).max(500),identityType:z.enum(['PAN','Aadhaar','Passport','Other']),identityNumber:z.string().trim().min(4).max(64),reference:z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9/-]{5,63}$/),amountMinor:z.coerce.number().int().safe().min(100000).max(100000000000)}).strict();
export async function POST(request:Request) {
 try {
  if(request.headers.get('origin')!==new URL(request.url).origin) return NextResponse.json({error:'Invalid request.'},{status:403,headers});
  const admin=createInvestorAdminClient(); const secret=process.env.INVESTOR_SUPABASE_SECRET_KEY!;
  const hash=(v:string)=>createHmac('sha256',secret).update(v).digest('hex');
  const ip=request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim()||'unknown';
  const limit=await admin.rpc('consume_investor_registration_limit',{p_buckets:[`global:${hash('global')}`,`ip:${hash(ip)}`]});
  if(limit.error) throw limit.error;
  if(!limit.data) return NextResponse.json({error:'Too many attempts. Please try again later.'},{status:429,headers:{...headers,'Retry-After':'900'}});
  // Bound the stream before parsing multipart or decoding an image.
  const reader=request.body?.getReader();if(!reader) return NextResponse.json({error:'Invalid request.'},{status:400,headers});
  const chunks:Uint8Array[]=[];let size=0;
  while(true){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>maxFile+16384){await reader.cancel();return NextResponse.json({error:'Screenshot must be no larger than 3 MB.'},{status:413,headers});}chunks.push(part.value);}
  const contentType=request.headers.get('content-type')||'';const bytes=Buffer.concat(chunks);let fields:Record<string,unknown>;let screenshot:File|null=null;
  if(contentType.startsWith('multipart/form-data')){const form=await new Response(bytes,{headers:{'Content-Type':contentType}}).formData();const image=form.get('screenshot');if(image instanceof File && image.size)screenshot=image;form.delete('screenshot');fields=Object.fromEntries(form);}
  else if(contentType.startsWith('application/json')){fields=JSON.parse(bytes.toString('utf8'));delete fields.transactionDate;}
  else return NextResponse.json({error:'Invalid request.'},{status:400,headers});
  const parsed=schema.safeParse(fields);if(!parsed.success)return NextResponse.json({error:'Review your details, amount and transaction reference.'},{status:400,headers});
  const b=parsed.data;
  let identity:{normalized:string;last4:string};
  try { identity=normalizeIdentity(b.identityType,b.identityNumber); } catch { return NextResponse.json({error:'Enter a valid identification number for the selected type.'},{status:400,headers}); }
  const identityEncrypted=encryptIdentity(identity.normalized);
  const emailLimit=await admin.rpc('consume_investor_registration_limit',{p_buckets:[`email:${hash(b.email)}`]});
  if(emailLimit.error)throw emailLimit.error;
  if(!emailLimit.data)return NextResponse.json({error:'Too many attempts. Please try again later.'},{status:429,headers:{...headers,'Retry-After':'900'}});
  let screenshotPath:string|null=null;
  if(screenshot){
   if(screenshot.size>maxFile || !['image/png','image/jpeg','image/webp'].includes(screenshot.type))return NextResponse.json({error:'Upload a PNG, JPEG or WebP image up to 3 MB.'},{status:400,headers});
   let clean:Buffer;
   try{const image=sharp(Buffer.from(await screenshot.arrayBuffer()),{limitInputPixels:16000000,animated:false});const metadata=await image.metadata();if(!['png','jpeg','webp'].includes(metadata.format||'') || (metadata.pages||1)>1)throw new Error();clean=await image.rotate().resize({width:2000,height:2000,fit:'inside',withoutEnlargement:true}).png().toBuffer();if(clean.length>maxFile)throw new Error();}catch{return NextResponse.json({error:'The screenshot is not a valid supported image.'},{status:400,headers});}
   screenshotPath=`application-evidence/${randomUUID()}.png`;
   const upload=await admin.storage.from('investor-private').upload(screenshotPath,clean,{contentType:'image/png',upsert:false});if(upload.error)throw upload.error;
  }
  const {error}=await admin.from('offline_applications').insert({name:b.name,mobile:b.mobile,email:b.email,address:b.address,identity_type:b.identityType,identity_last4:identity.last4,identity_encrypted:identityEncrypted,reference:b.reference,amount_minor:b.amountMinor,screenshot_path:screenshotPath});
  if(error){if(screenshotPath)await admin.storage.from('investor-private').remove([screenshotPath]);if(error.code!=='23505')throw error;}
  return NextResponse.json({status:'pending_verification'},{status:202,headers});
 }catch{return NextResponse.json({error:'Application submission is unavailable. Please try again.'},{status:503,headers});}
}
