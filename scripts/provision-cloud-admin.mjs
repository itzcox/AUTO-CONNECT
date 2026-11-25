import {createClient} from '@supabase/supabase-js';
import {createCloudDatabase} from '../cloud/database.mjs';
import {randomUUID} from 'node:crypto';
const id=process.argv[2];if(!/^[a-f0-9-]{36}$/i.test(id||''))throw Error('Pass the UUID of an existing confirmed Supabase Auth user.');
const provider=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const {data,error}=await provider.auth.admin.getUserById(id);
if(error||!data.user?.email_confirmed_at)throw Error('The Supabase Auth user must exist and have a confirmed email.');
const db=await createCloudDatabase();
try{await db.withRequest(async()=>{
 await db.exec('BEGIN');
 await db.prepare("INSERT INTO users(id,email,password_hash,password_salt,role,email_verified) VALUES(?,?,?,?,'admin',1) ON CONFLICT(id) DO UPDATE SET role='admin',email_verified=1").run(id,data.user.email.toLowerCase(),'','');
 await db.prepare("INSERT INTO admin_roles(user_id,permissions_json) VALUES(?,?) ON CONFLICT(user_id) DO NOTHING").run(id,'["vehicles:review","reports:review","dealers:review"]');
 await db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
 await db.prepare("INSERT INTO audit_logs(id,action,subject_type,subject_id) VALUES(?,'admin.provisioned','user',?)").run(randomUUID(),id);
 await db.exec('COMMIT');
});console.log('Administrator provisioned. Sign in and enroll two-factor authentication.');}finally{await db.close();}
