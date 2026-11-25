import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createDatabaseAdapter,createCloudDatabase,translateSql,setTestDatabaseFactory} from '../cloud/database.mjs';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import {createCloudAuth} from '../cloud/auth.mjs';

process.env.NODE_ENV='test';process.env.CLOUD_TEST_DATABASE='true';
setTestDatabaseFactory(async()=>{
 const engine=new PGlite();await engine.exec('CREATE ROLE anon;CREATE ROLE authenticated;');
 await engine.exec(await readFile(new URL('../supabase/migrations/202611250001_marketplace.sql',import.meta.url),'utf8'));
 let tail=Promise.resolve();
 return createDatabaseAdapter({reserve:async()=>{const previous=tail;let unlock;tail=new Promise(r=>unlock=r);await previous;return {query:(sql,args=[])=>engine.query(sql,args),release:async()=>unlock()};},close:()=>engine.close()});
});
process.env.PUBLIC_ORIGIN='http://127.0.0.1:5173';process.env.SEED_DEMO_DATA='true';

test('SQL parameters stay outside quoted literals; ignore/conflict semantics are retained',()=>{
 assert.equal(translateSql("SELECT '?' value, ? n, 'it''s ?' quote"),"SELECT '?' value, $1 n, 'it''s ?' quote");
 assert.equal(translateSql('INSERT OR IGNORE INTO favourites VALUES(?,?)'),'INSERT INTO favourites VALUES($1,$2) ON CONFLICT DO NOTHING');
});
test('PostgreSQL migration and complete cloud API retain listing, account and permission behavior',async()=>{
 const app=await import('../cloud/generated/server.mjs');
 const server=createServer(app.handler);await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const request=async(path,{method='GET',body,cookie,csrf}={})=>{const r=await fetch(base+path,{method,headers:{Origin:process.env.PUBLIC_ORIGIN,...(body?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{}),...(csrf?{'X-CSRF-Token':csrf}:{})},body:body?JSON.stringify(body):undefined});return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};};
 try{
  assert.equal((await request('/api/health')).status,200);
  const listings=await request('/api/listings');assert.equal(listings.status,200);assert.equal(listings.data.total,6);
  const search=await request('/api/listings?q=porsche');assert.equal(search.status,200);assert.equal(search.data.total,2);
  const buyer=await request('/api/auth/register',{method:'POST',body:{email:'buyer@example.test',password:'a-long-test-password-123',name:'Test Buyer'}});assert.equal(buyer.status,201);
  const opts={cookie:buyer.cookie,csrf:buyer.data.csrfToken};
  assert.equal((await request('/api/admin/dashboard',opts)).status,403);
  const saved=await request('/api/favourites/'+listings.data.items[0].id,{...opts,method:'PUT'});assert.equal(saved.status,200);
  assert.equal((await request('/api/favourites',opts)).data.items.length,1);
  const profile=await request('/api/buyer/workspace/profile',opts);assert.equal(profile.status,200);assert.equal(profile.data.profile.display_name,'Test Buyer');
  const support=await request('/api/buyer/workspace/support',{...opts,method:'POST',body:{subject:'Postgres issue',description:'A useful support request for testing'}});assert.equal(support.status,201);
  const sessions=await request('/api/buyer/workspace/sessions',opts);assert.equal(sessions.status,200);assert.equal(sessions.data.items.length,1);
  assert.equal((await request('/api/buyer/profile',{...opts,method:'PUT',csrf:'incorrect',body:{display_name:'Other'}})).status,403);
  const duplicate=await request('/api/auth/register',{method:'POST',body:{email:'buyer@example.test',password:'a-long-test-password-123'}});assert.equal(duplicate.status,409);
  const {handleRequest}=await import('../cloud/vercel-handler.mjs');
  const webSignup=await handleRequest(new Request(process.env.PUBLIC_ORIGIN+'/api/auth/register',{method:'POST',headers:{Origin:process.env.PUBLIC_ORIGIN,'Content-Type':'application/json'},body:JSON.stringify({email:'web@example.test',password:'a-long-test-password-123',name:'Ewé Tester'})}));
  assert.equal(webSignup.status,201);assert.ok(webSignup.headers.get('set-cookie')?.includes('HttpOnly'));
  await assert.rejects(app.db.withRequest(async()=>{await app.db.exec('BEGIN');await app.db.exec('SET LOCAL ROLE anon');await app.db.prepare('SELECT * FROM auto_connect.users').all();}),error=>error.code==='42501');
  await app.db.withRequest(async()=>{
   await app.db.exec('BEGIN');await app.db.prepare("UPDATE users SET status='suspended' WHERE email=?").run('buyer@example.test');await app.db.exec('ROLLBACK');
   assert.equal((await app.db.prepare('SELECT status FROM users WHERE email=?').get('buyer@example.test')).status,'active');
  });
 }finally{await new Promise(r=>server.close(r));await app.db.close();}
});
test('Supabase Auth keeps roles server controlled, rejects inactive users and consumes provider verification',async()=>{
 const db=await createCloudDatabase();let providerUser={id:'provider-user',email:'person@example.test',email_confirmed_at:null,identities:[{}]};
 let lastPassword;const provider={signUp:async b=>{lastPassword=b.password;return {data:{user:providerUser},error:null};},signInWithPassword:async b=>{lastPassword=b.password;return {data:{user:providerUser},error:null};},signOut:async()=>({error:null}),resend:async()=>({error:null}),verifyOtp:async()=>({data:{user:{...providerUser,email_confirmed_at:'2026-11-25'}},error:null})};
 const context={db,env:{NODE_ENV:'test',SUPABASE_URL:'https://example.supabase.co',SUPABASE_ANON_KEY:'public'},makeClient:()=>({auth:provider}),send:(r,status,data)=>Object.assign(r,{status,data}),fail:()=>{},body:async req=>req.payload,setSession:async()=> 'csrf-test',requireCsrf:async()=>true,rateLimit:async()=>true,security:{event:async()=>{},loginFactor:async()=>({verified:false}),guard:async()=>false}};
 const auth=createCloudAuth(context);
 const call=async(path,payload,user)=>db.withRequest(async()=>{const res={};await auth.handler({method:'POST',headers:{},payload},res,new URL('https://example.test'+path),user);return res;});
 try{
  const registration=await call('/api/auth/register',{email:providerUser.email,password:'a-long-unique-password-123',role:'admin',name:'Person'});assert.equal(registration.status,201);assert.equal(registration.data.user.role,'buyer');
  const row=await db.prepare('SELECT password_hash,password_salt,role FROM users WHERE id=?').get(providerUser.id);assert.equal(row.password_hash,'');assert.equal(row.password_salt,'');assert.notEqual(row.password_hash,lastPassword);
  const user={id:providerUser.id,email:providerUser.email,role:'buyer',email_verified:0};assert.equal((await call('/api/security/email/confirm',{code:'12345678'},user)).status,200);
  assert.equal((await db.prepare('SELECT email_verified FROM users WHERE id=?').get(user.id)).email_verified,1);
  await db.prepare("UPDATE users SET status='suspended' WHERE id=?").run(user.id);assert.equal((await call('/api/auth/login',{email:user.email,password:'a-long-unique-password-123'})).status,403);
 }finally{await db.close();}
});
