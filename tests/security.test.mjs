import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {base32,totp,matchingStep,seal,unseal,createLimiter,createSecurity} from '../security.mjs';
import {createBackup,verifyBackup} from '../scripts/backup.mjs';

test('authenticator matches RFC 6238 SHA1 vector, rejects reuse and malformed codes',()=>{
  const secret=base32(Buffer.from('12345678901234567890'));
  assert.equal(totp(secret,1),'287082');
  assert.equal(matchingStep(secret,'287082',-1,59000),1);
  assert.equal(matchingStep(secret,'287082',1,59000),null);
  assert.equal(matchingStep(secret,'28708x',-1,59000),null);
  assert.equal(matchingStep(secret,'287082',-1,180000),null);
});
test('MFA encryption authenticates ciphertext; bounded limiter recovers after window',()=>{
  const key=Buffer.alloc(32,7),cipher=seal('private-secret',key);
  assert.equal(unseal(cipher,key),'private-secret');
  assert.throws(()=>unseal(cipher,Buffer.alloc(32,8)));
  const tampered=Buffer.from(cipher,'base64');tampered[30]^=1;
  assert.throws(()=>unseal(tampered.toString('base64'),key));
  let now=0;const allowed=createLimiter({limit:2,maxEntries:2,windowMs:100,now:()=>now});
  assert.equal(allowed('a'),true);assert.equal(allowed('a'),true);assert.equal(allowed('a'),false);
  assert.equal(allowed('b'),true);assert.equal(allowed('c'),false);
  now=100;assert.equal(allowed('c'),true);assert.equal(allowed('a'),true);
});
test('verification, mandatory admin MFA, session revocation and production prerequisites',async()=>{
  const db=new DatabaseSync(':memory:');db.exec(await readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  db.prepare("INSERT INTO users(id,email,password_hash,password_salt,role) VALUES('admin','owner@example.test','hash','salt','admin')").run();
  db.prepare("INSERT INTO sessions(id_hash,user_id,csrf_token,expires_at) VALUES('session','admin','csrf','2099-01-01')").run();
  const env={NODE_ENV:'production',SECURITY_ENCRYPTION_KEY:'11'.repeat(32),RESEND_API_KEY:'fake-key',MAIL_FROM:'security@example.test'};
  let sent;
  const security=createSecurity({db,env,send:(res,status,data)=>Object.assign(res,{status,data}),body:async req=>req.payload,requireCsrf:(req,res)=>{if(req.headers['x-csrf-token']==='csrf')return true;Object.assign(res,{status:403});return false;},verifyPassword:async(id,password)=>password==='correct',fetchMail:async(url,options)=>{sent=JSON.parse(options.body);return {ok:true};}});
  const user={id:'admin',email:'owner@example.test',role:'admin',email_verified:0,mfa_verified:0};
  const call=async(path,payload={},csrf=true)=>{const res={};await security.handler({method:'POST',payload,headers:csrf?{'x-csrf-token':'csrf'}:{}},res,new URL('https://example.test/api/security/'+path),user);return res;};
  const res={};assert.equal(security.guard({method:'GET'},res,new URL('https://example.test/api/admin/dashboard'),user),true);assert.equal(res.status,403);
  assert.equal((await call('mfa/setup',{password:'correct'},false)).status,403);
  assert.equal((await call('mfa/setup',{password:'wrong'})).status,401);
  const setup=await call('mfa/setup',{password:'correct'});assert.equal(setup.status,200);
  assert.equal(db.prepare('SELECT secret_cipher FROM account_mfa').get().secret_cipher.includes(setup.data.secret),false);
  assert.equal((await call('email/send')).status,200);
  const code=sent.text.split('\n\n')[1];assert.equal(code.length,43);
  const token=db.prepare('SELECT token_hash FROM email_verification_tokens').get().token_hash;assert.notEqual(token,code);
  assert.equal((await call('email/confirm',{code})).status,200);
  assert.equal(db.prepare('SELECT email_verified FROM users').get().email_verified,1);
  assert.equal((await call('email/confirm',{code})).status,400);
  assert.equal((await call('mfa/confirm',{code:totp(setup.data.secret)})).status,200);
  assert.equal(db.prepare('SELECT count(*) n FROM sessions').get().n,0);
  assert.ok(security.loginFactor(user,totp(setup.data.secret)).error,'enrollment code cannot be reused for login');
  const next=totp(setup.data.secret,Math.floor(Date.now()/30000)+1);
  assert.equal(security.loginFactor(user,next).verified,true);
  assert.ok(security.loginFactor(user,next).error,'successful login code cannot be replayed');
  assert.equal(security.guard({method:'GET'},{},new URL('https://example.test/api/admin/dashboard'),{...user,mfa_verified:1,email_verified:1}),false);
  assert.equal(security.guard({method:'POST'},{},new URL('https://example.test/api/dealer/vehicles'),{...user,role:'dealer',mfa_verified:1}),true);
  assert.throws(()=>createSecurity({db,env:{NODE_ENV:'production'}}),/SECURITY_ENCRYPTION_KEY/);
  db.close();
});
test('encrypted WAL backup restores committed records, revokes sessions, rejects tampering and overwrite',async()=>{
  const temp=await mkdtemp(join(tmpdir(),'ac-backup-test-'));
  const source=join(temp,'live.sqlite'),backup=join(temp,'backup.enc'),restored=join(temp,'restored.sqlite'),key='42'.repeat(32);
  const db=new DatabaseSync(source);db.exec("PRAGMA journal_mode=WAL; CREATE TABLE records(value TEXT); INSERT INTO records VALUES('sensitive'); CREATE TABLE sessions(token TEXT); INSERT INTO sessions VALUES('old');");
  try{
    await createBackup(source,backup,key);
    assert.equal((await readFile(backup)).includes(Buffer.from('sensitive')),false);
    await verifyBackup(backup,restored,key);
    const copy=new DatabaseSync(restored);assert.equal(copy.prepare('SELECT value FROM records').get().value,'sensitive');assert.equal(copy.prepare('SELECT count(*) n FROM sessions').get().n,0);copy.close();
    await assert.rejects(verifyBackup(backup,restored,key),/EEXIST/);
    await assert.rejects(createBackup(source,backup,key),/EEXIST/);
    const bytes=await readFile(backup);bytes[40]^=1;const corrupt=join(temp,'corrupt.enc');await writeFile(corrupt,bytes);
    await assert.rejects(verifyBackup(corrupt,join(temp,'invalid.sqlite'),key));
    assert.equal(db.prepare('SELECT value FROM records').get().value,'sensitive');
  }finally{db.close();await rm(temp,{recursive:true,force:true});}
});

test('staging without mail still enforces email verification and mandatory admin MFA',async()=>{
  const db=new DatabaseSync(':memory:');db.exec(await readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  const config={db,send:(res,status,data)=>Object.assign(res,{status,data}),body:async()=>({}),requireCsrf:()=>true,verifyPassword:async()=>false};
  const env={NODE_ENV:'production',APP_ENV:'staging',SECURITY_ENCRYPTION_KEY:'37'.repeat(32)};
  const security=createSecurity({...config,env});
  assert.equal(security.emailRequired,true);assert.equal(security.adminMfaRequired,true);
  const buyer={id:'buyer',email:'buyer@example.test',role:'buyer',email_verified:0};
  const res={};assert.equal(security.guard({method:'POST'},res,new URL('https://example.test/api/favourites'),buyer),true);assert.equal(res.status,403);
  const admin={...buyer,role:'admin',email_verified:1};
  assert.equal(security.guard({method:'GET'},{},new URL('https://example.test/api/admin/dashboard'),admin),true);
  const mail={};await security.handler({method:'POST',headers:{}},mail,new URL('https://example.test/api/security/email/send'),buyer);assert.equal(mail.status,503);
  assert.throws(()=>createSecurity({...config,env:{...env,APP_ENV:'production'}}),/RESEND_API_KEY/);
  db.close();
});
