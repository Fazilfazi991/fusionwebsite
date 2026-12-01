const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),Module=require('node:module'),ts=require('typescript'),crypto=require('node:crypto');
process.env.INVESTOR_IDENTITY_ENCRYPTION_KEY=crypto.randomBytes(32).toString('base64url');
const original=Module._load;
Module._load=function(request,parent,isMain){if(request==='server-only')return {};return original.call(this,request,parent,isMain)};
require.extensions['.ts']=(mod,file)=>mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file);
const {normalizeIdentity,encryptIdentity}=require('../../lib/investment/identity-encryption.ts');

test('normalizes supported full identifiers and retains only their final four separately',()=>{
  assert.deepEqual(normalizeIdentity('PAN',' abcde1234f '),{normalized:'ABCDE1234F',last4:'234F'});
  assert.deepEqual(normalizeIdentity('Aadhaar','1234 5678 9012'),{normalized:'123456789012',last4:'9012'});
  assert.throws(()=>normalizeIdentity('PAN','1234'));
  assert.throws(()=>normalizeIdentity('Aadhaar','12345678901X'));
});

test('uses randomized authenticated encryption without embedding plaintext',()=>{
  const first=encryptIdentity('ABCDE1234F'),second=encryptIdentity('ABCDE1234F');
  assert.match(first,/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.notEqual(first,second);
  assert.ok(!first.includes('ABCDE1234F'));
});
