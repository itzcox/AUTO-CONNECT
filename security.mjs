import {createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, timingSafeEqual} from 'node:crypto';

const digest = value => createHash('sha256').update(value).digest('hex');
export function encryptionKey(value) {
  if (!/^[a-f0-9]{64}$/i.test(value || '')) throw Error('SECURITY_ENCRYPTION_KEY must be 32 random bytes encoded as 64 hex characters.');
  return Buffer.from(value, 'hex');
}
export function seal(value, key) {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('auto-connect:mfa:v1'));
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
}
export function unseal(value, key) {
  const bytes = Buffer.from(value, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0,12));
  decipher.setAAD(Buffer.from('auto-connect:mfa:v1'));
  decipher.setAuthTag(bytes.subarray(12,28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
}
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(bytes) {
  let bits=0, value=0, result='';
  for (const byte of bytes) { value=(value<<8)|byte; bits+=8; while(bits>=5) { result+=alphabet[(value>>>(bits-5))&31]; bits-=5; } }
  if(bits)result+=alphabet[(value<<(5-bits))&31];
  return result;
}
function decode32(secret) {
  let bits=0,value=0;const bytes=[];
  for(const char of secret) { const n=alphabet.indexOf(char);if(n<0)throw Error('Invalid authenticator secret.');value=(value<<5)|n;bits+=5;if(bits>=8){bytes.push((value>>>(bits-8))&255);bits-=8;} }
  return Buffer.from(bytes);
}
export function totp(secret, step = Math.floor(Date.now()/30000)) {
  const counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(step));
  const mac=createHmac('sha1',decode32(secret)).update(counter).digest();const offset=mac.at(-1)&15;
  return String((mac.readUInt32BE(offset)&0x7fffffff)%1000000).padStart(6,'0');
}
export function matchingStep(secret, code, lastStep=-1, now=Date.now()) {
  if(!/^\d{6}$/.test(String(code||'')))return null;
  const current=Math.floor(now/30000);
  for(const step of [current,current-1,current+1])if(step>lastStep&&timingSafeEqual(Buffer.from(totp(secret,step)),Buffer.from(code)))return step;
  return null;
}

// Bounded per-process limiter. Edge limits are still required for multiple instances and DDoS.
export function createLimiter({limit=15, windowMs=900000, maxEntries=10000, now=Date.now}={}) {
  const entries=new Map();
  return key=>{
    const t=now();let state=entries.get(key);
    if(!state||t-state.start>=windowMs){
      if(entries.size>=maxEntries){for(const [k,v] of entries)if(t-v.start>=windowMs)entries.delete(k);}
      if(!state&&entries.size>=maxEntries)return false;
      state={start:t,count:0};entries.set(key,state);
    }
    return ++state.count<=limit;
  };
}

export function createSecurity({db, send, body, requireCsrf, verifyPassword, env=process.env, fetchMail=fetch}) {
  const production=env.NODE_ENV==='production';
  const key=env.SECURITY_ENCRYPTION_KEY?encryptionKey(env.SECURITY_ENCRYPTION_KEY):null;
  if(production&&!key)throw Error('Production requires SECURITY_ENCRYPTION_KEY.');
  const emailRequired=production||env.REQUIRE_EMAIL_VERIFICATION==='true';
  const adminMfaRequired=production||env.REQUIRE_ADMIN_MFA==='true';
  // Staging can run without email delivery; verification and MFA gates remain enforced.
  if(emailRequired&&(!env.RESEND_API_KEY||!env.MAIL_FROM)&&env.APP_ENV!=='staging')throw Error('Email verification requires RESEND_API_KEY and MAIL_FROM.');
  db.exec(`CREATE TABLE IF NOT EXISTS account_mfa(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,secret_cipher TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 0,last_step INTEGER NOT NULL DEFAULT -1,created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS email_verification_tokens(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS security_events(id TEXT PRIMARY KEY,event TEXT NOT NULL,user_id TEXT,created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS security_events_time ON security_events(created_at);`);
  if(!db.prepare('PRAGMA table_info(sessions)').all().some(c=>c.name==='mfa_verified'))db.exec('ALTER TABLE sessions ADD COLUMN mfa_verified INTEGER NOT NULL DEFAULT 0');
  const account=id=>db.prepare('SELECT * FROM account_mfa WHERE user_id=?').get(id);
  const limited=createLimiter({limit:10});
  const logLimit=createLimiter({limit:10,windowMs:60000});
  function event(name,userId=null) {
    if(!logLimit(name+':'+(userId||'anonymous')))return;
    db.prepare('INSERT INTO security_events VALUES(?,?,?,?)').run(randomUUID(),name,userId,new Date().toISOString());
    db.prepare('INSERT INTO audit_logs(id,actor_id,action,subject_type,subject_id,details_json) VALUES(?,?,?,?,?,?)').run(randomUUID(),userId,name,'security',userId||'', '{}');
    console.log(JSON.stringify({type:'security',event:name,userId,time:new Date().toISOString()}));
  }
  function loginFactor(user,code) {
    const row=account(user.id);
    if(!row?.enabled)return {verified:false,setupRequired:user.role==='admin'&&adminMfaRequired};
    const step=matchingStep(unseal(row.secret_cipher,key),code,row.last_step);
    if(step===null){event('auth.mfa.failed',user.id);return {error:'Enter a fresh six-digit authenticator code.'};}
    const result=db.prepare('UPDATE account_mfa SET last_step=? WHERE user_id=? AND last_step<?').run(step,user.id,step);
    if(!result.changes)return {error:'Enter a fresh six-digit authenticator code.'};
    return {verified:true};
  }
  function guard(req,res,url,user) {
    if(!user)return false;
    const securityPath=url.pathname.startsWith('/api/security/');
    const sessionPath=['/api/auth/me','/api/auth/logout','/api/auth/login'].includes(url.pathname);
    // Existing sessions issued before enrollment must not bypass MFA.
    if((account(user.id)?.enabled||user.role==='admin'&&adminMfaRequired)&&!user.mfa_verified&&!securityPath&&!sessionPath){
      send(res,403,{error:'Complete two-factor authentication before continuing.',securityRequired:true});return true;
    }
    if(emailRequired&&!user.email_verified&&!securityPath&&!sessionPath&&!['GET','HEAD'].includes(req.method)){
      send(res,403,{error:'Verify your email before making changes.',emailVerificationRequired:true});return true;
    }
    return false;
  }
  async function handler(req,res,url,user) {
    if(!url.pathname.startsWith('/api/security/'))return false;
    const reply=(status,data)=>{send(res,status,data);return true;};
    if(!user)return reply(401,{error:'Sign in to manage account security.'});
    let row=account(user.id);
    if(url.pathname==='/api/security/status'&&req.method==='GET')return reply(200,{emailVerified:!!user.email_verified,emailRequired,mailConnected:!!env.RESEND_API_KEY&&!!env.MAIL_FROM,mfaEnabled:!!row?.enabled,mfaVerified:!!user.mfa_verified,mfaRequired:user.role==='admin'&&adminMfaRequired});
    if(req.method!=='POST')return reply(405,{error:'Method not allowed.'});
    if(!requireCsrf(req,res,user))return true;
    const cooldown=url.pathname.endsWith('/email/send')?60000:900000;
    // Separate email cooldown prevents mailbox spam; MFA attempts share one account budget.
    if(url.pathname.endsWith('/email/send')){
      const recent=db.prepare('SELECT expires_at FROM email_verification_tokens WHERE user_id=? ORDER BY expires_at DESC LIMIT 1').get(user.id);
      if(recent&&recent.expires_at>Date.now()+1800000-cooldown)return reply(429,{error:'Wait one minute before requesting another email.'});
    }
    if(!limited(user.id))return reply(429,{error:'Too many security attempts. Try again in 15 minutes.'});
    const b=await body(req);
    row=account(user.id);
    if(url.pathname==='/api/security/email/send') {
      if(user.email_verified)return reply(200,{ok:true});
      if(!env.RESEND_API_KEY||!env.MAIL_FROM)return reply(503,{error:'Verification email service is not configured.'});
      const token=randomBytes(32).toString('base64url'), tokenHash=digest(token);
      // Code is entered in the application; no tokens in URLs, access logs or referrers.
      db.prepare('INSERT INTO email_verification_tokens VALUES(?,?,?)').run(tokenHash,user.id,Date.now()+1800000);
      try{
        const response=await fetchMail('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${env.RESEND_API_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({from:env.MAIL_FROM,to:[user.email],subject:'Verify your Auto Connect email',text:`Your verification code is:\n\n${token}\n\nEnter it on the Auto Connect account security page. It expires in 30 minutes. If you did not request it, ignore this email.`}),signal:AbortSignal.timeout(15000)});
        if(!response.ok)throw Error('Delivery failed');
      }catch{db.prepare('DELETE FROM email_verification_tokens WHERE token_hash=?').run(tokenHash);event('email.delivery.failed',user.id);return reply(502,{error:'The verification email could not be sent. Try again later.'});}
      db.prepare('DELETE FROM email_verification_tokens WHERE user_id=? AND token_hash!=?').run(user.id,tokenHash);
      event('email.verification.sent',user.id);return reply(200,{ok:true});
    }
    if(url.pathname==='/api/security/email/confirm') {
      const tokenHash=digest(String(b.code||'').trim());
      db.exec('BEGIN IMMEDIATE');
      try{
        const result=db.prepare('DELETE FROM email_verification_tokens WHERE token_hash=? AND user_id=? AND expires_at>? RETURNING user_id').get(tokenHash,user.id,Date.now());
        if(!result){db.exec('ROLLBACK');event('email.verification.failed',user.id);return reply(400,{error:'Verification code is invalid or expired.'});}
        db.prepare('UPDATE users SET email_verified=1 WHERE id=?').run(user.id);db.prepare('DELETE FROM email_verification_tokens WHERE user_id=?').run(user.id);db.exec('COMMIT');
      }catch(error){db.exec('ROLLBACK');throw error;}
      event('email.verified',user.id);return reply(200,{ok:true});
    }
    if(url.pathname==='/api/security/mfa/setup') {
      if(row?.enabled)return reply(409,{error:'Two-factor authentication is already enabled.'});
      if(!key)return reply(503,{error:'Authenticator encryption is not configured.'});
      if(!await verifyPassword(user.id,String(b.password||'')))return reply(401,{error:'Current password is incorrect.'});
      const secret=base32(randomBytes(20));
      const changed=db.prepare('INSERT INTO account_mfa VALUES(?,?,0,-1,?) ON CONFLICT(user_id) DO UPDATE SET secret_cipher=excluded.secret_cipher,created_at=excluded.created_at WHERE account_mfa.enabled=0').run(user.id,seal(secret,key),Date.now());
      if(!changed.changes)return reply(409,{error:'Two-factor authentication is already enabled.'});
      event('auth.mfa.setup',user.id);
      return reply(200,{secret,uri:`otpauth://totp/${encodeURIComponent('Auto Connect:'+user.email)}?secret=${secret}&issuer=Auto%20Connect&algorithm=SHA1&digits=6&period=30`});
    }
    if(url.pathname==='/api/security/mfa/confirm') {
      if(!row||row.enabled||Date.now()-row.created_at>600000)return reply(409,{error:'Start a new authenticator setup.'});
      const step=matchingStep(unseal(row.secret_cipher,key),b.code,row.last_step);
      if(step===null){event('auth.mfa.failed',user.id);return reply(400,{error:'Authenticator code is invalid.'});}
      db.prepare('UPDATE account_mfa SET enabled=1,last_step=? WHERE user_id=?').run(step,user.id);
      // Revoke ALL previous sessions; the UI asks for a fresh password + factor login.
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
      event('auth.mfa.enabled',user.id);return reply(200,{ok:true,signInAgain:true});
    }
    return reply(404,{error:'Security action not found.'});
  }
  return {handler,guard,event,loginFactor,emailRequired,adminMfaRequired};
}
