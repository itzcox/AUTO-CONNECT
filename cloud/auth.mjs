import {createClient} from '@supabase/supabase-js';
import {createHash} from 'node:crypto';

export function createCloudAuth({db,security,send,fail,body,setSession,requireCsrf,rateLimit,env=process.env,makeClient}){
 const configured=!!env.SUPABASE_URL&&!!env.SUPABASE_ANON_KEY;
 if(env.NODE_ENV!=='test'&&!configured&&!makeClient)throw Error('Supabase Auth requires SUPABASE_URL and SUPABASE_ANON_KEY.');
 const client=()=>makeClient?makeClient():createClient(env.SUPABASE_URL,env.SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
 const digest=value=>createHash('sha256').update(value).digest('hex');
 async function budget(key,limit=10){
  const now=Date.now();const result=await db.prepare(`INSERT INTO rate_buckets(id,attempts,resets_at) VALUES(?,1,?) ON CONFLICT(id) DO UPDATE SET attempts=CASE WHEN rate_buckets.resets_at<=? THEN 1 ELSE rate_buckets.attempts+1 END,resets_at=CASE WHEN rate_buckets.resets_at<=? THEN excluded.resets_at ELSE rate_buckets.resets_at END RETURNING attempts`).get(digest(key),now+900000,now,now);return result.attempts<=limit;
 }
 async function verifyPassword(id,password){
  if(!configured&&!makeClient)return false;
  if(password.length>200)return false;
  const row=await db.prepare('SELECT email FROM users WHERE id=?').get(id);if(!row)return false;
  const auth=client().auth,{data,error}=await auth.signInWithPassword({email:row.email,password});
  if(error||!data.user||data.user.id!==id)return false;
  await auth.signOut({scope:'local'});return true;
 }
 async function handler(req,res,url,user){
  // The legacy local SQLite test runner remains independent of cloud credentials.
  if(!configured&&!makeClient)return false;
  const path=url.pathname;
  const supported=['/api/auth/register','/api/auth/login','/api/auth/password','/api/security/email/send','/api/security/email/confirm'];
  if(path.startsWith('/api/security/')&&req.method==='POST'&&user&&!await budget('security:'+user.id)){send(res,429,{error:'Too many security attempts. Try again in 15 minutes.'});return true;}
  if(!supported.includes(path))return false;
  const reply=(status,data)=>{send(res,status,data);return true;};
  if(req.method!=='POST')return reply(405,{error:'Method not allowed.'});
  if(!await requireCsrf(req,res,['/api/auth/login','/api/auth/register'].includes(path)?null:user))return true;
  if(!await rateLimit(req,res))return true;
  if(!['/api/auth/register','/api/auth/login'].includes(path)&&!user)return reply(401,{error:'Sign in to continue.'});
  const b=await body(req);
  if(path==='/api/auth/register'){
   const email=String(b.email||'').trim().toLowerCase(),password=String(b.password||''),role=b.role==='dealer'?'dealer':'buyer';
   if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||password.length<12||password.length>200)return reply(400,{error:'Enter a valid email and a password between 12 and 200 characters.'});
   if(!await budget('register:'+email))return reply(429,{error:'Too many attempts. Try again later.'});
   const sellerType=b.sellerType==='private'?'private':'dealer',name=String(role==='dealer'?(sellerType==='private'?(b.fullName||b.name):b.businessName):(b.name||'')).trim().slice(0,120),contact=String(b.contactEmail||email).trim().toLowerCase();
   if(role==='dealer'&&(name.length<2||! /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)||contact.length>254))return reply(400,{error:'Enter the seller name and a valid contact email.'});
   if(await db.prepare('SELECT id FROM users WHERE email=?').get(email))return reply(409,{error:'An account with that email already exists.'});
   const {data,error}=await client().auth.signUp({email,password});
   if(error||!data.user)return reply(400,{error:'Registration could not be completed. Check your details or try again later.'});
   if(data.user.identities?.length===0)return reply(409,{error:'An account with that email already exists. Sign in or contact support.'});
   const id=data.user.id,verified=data.user.email_confirmed_at?1:0;
   await db.exec('BEGIN');
   try{
    await db.prepare('INSERT INTO users(id,email,password_hash,password_salt,role,email_verified) VALUES(?,?,?,?,?,?)').run(id,email,'','',role,verified);
    if(role==='dealer')await db.prepare('INSERT INTO dealer_profiles(user_id,seller_type,business_name,city,country,contact_email,phone,whatsapp,region,preferred_contact) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,sellerType,name,String(b.city||'Accra').slice(0,80),'Ghana',contact,String(b.phone||'').slice(0,32),String(b.whatsapp||'').slice(0,32),String(b.region||'').slice(0,80),['phone','whatsapp','email'].includes(b.preferredContact)?b.preferredContact:'website');
    else await db.prepare('INSERT INTO buyer_profiles(user_id,display_name) VALUES(?,?)').run(id,name);
    await db.exec('COMMIT');
   }catch(error){await db.exec('ROLLBACK');throw error;}
   const csrfToken=await setSession(res,id);await security.event('auth.registered',id);
   return reply(201,{user:{id,email,role,emailVerified:!!verified},csrfToken});
  }
  if(path==='/api/auth/login'){
   const email=String(b.email||'').trim().toLowerCase(),password=String(b.password||'');
   if(email.length>254||password.length>200)return reply(400,{error:'Invalid login input.'});
   if(!await budget('login:'+email))return reply(429,{error:'Too many attempts. Try again in 15 minutes.'});
   const auth=client().auth,{data,error}=await auth.signInWithPassword({email,password});
   if(error||!data.user){await security.event('auth.login.failed');return reply(401,{error:'Sign-in failed. Check your email/password and confirm your email.'});}
   await auth.signOut({scope:'local'});
   const row=await db.prepare('SELECT id,email,role,status FROM users WHERE id=?').get(data.user.id);
   if(!row||row.status!=='active')return reply(403,{error:'This account does not have active marketplace access.'});
   const verified=data.user.email_confirmed_at?1:0;await db.prepare('UPDATE users SET email_verified=? WHERE id=?').run(verified,row.id);
   const factor=await security.loginFactor(row,String(b.code||''));if(factor.error)return reply(401,{error:factor.error,mfaRequired:true});
   const csrfToken=await setSession(res,row.id,factor.verified);await security.event('auth.login.succeeded',row.id);
   return reply(200,{user:{id:row.id,email:row.email,role:row.role,emailVerified:!!verified},csrfToken});
  }
  if(path==='/api/auth/password'){
   if(await security.guard(req,res,url,user))return true;
   const password=String(b.newPassword||'');if(password.length<12||password.length>200)return reply(400,{error:'Use a password between 12 and 200 characters.'});
   const auth=client().auth,login=await auth.signInWithPassword({email:user.email,password:String(b.currentPassword||'')});
   if(login.error||login.data.user?.id!==user.id)return reply(401,{error:'Current password is incorrect.'});
   try{const {error}=await auth.updateUser({password});if(error)return reply(400,{error:'Password update failed. Try a different strong password.'});}finally{await auth.signOut({scope:'local'});}
   await db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);const csrfToken=await setSession(res,user.id,!!user.mfa_verified);await security.event('auth.password.changed',user.id);return reply(200,{ok:true,csrfToken});
  }
  if(path.endsWith('/email/send')){
   if(user.email_verified)return reply(200,{ok:true});
   const {error}=await client().auth.resend({type:'signup',email:user.email});if(error)return reply(502,{error:'Verification email could not be sent. Wait before trying again.'});
   await security.event('email.verification.sent',user.id);return reply(200,{ok:true});
  }
  const auth=client().auth,{data,error}=await auth.verifyOtp({email:user.email,token:String(b.code||'').trim(),type:'email'});
  if(error||data.user?.id!==user.id||!data.user.email_confirmed_at)return reply(400,{error:'Verification code is invalid or expired.'});
  await auth.signOut({scope:'local'});await db.prepare('UPDATE users SET email_verified=1 WHERE id=?').run(user.id);await security.event('email.verified',user.id);return reply(200,{ok:true});
 }
 return {handler,verifyPassword};
}
