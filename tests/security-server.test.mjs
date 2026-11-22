import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,mkdir,copyFile,writeFile,symlink,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import net from 'node:net';

test('server never exposes source, database or secrets without a build; admin MFA gates all operations',async()=>{
  const temp=await mkdtemp(join(tmpdir(),'ac-security-http-'));
  const listener=net.createServer();await new Promise(r=>listener.listen(0,'127.0.0.1',r));const port=listener.address().port;await new Promise(r=>listener.close(r));
  const origin=`http://127.0.0.1:${port}`;
  for(const file of ['server.mjs','security.mjs','listing-billing.mjs','payment-preparation.mjs','admin-operations.mjs','seller-operations.mjs','buyer-operations.mjs','schema.sql'])await copyFile(new URL('../'+file,import.meta.url),join(temp,file));
  await mkdir(join(temp,'public'));await writeFile(join(temp,'public/index.html'),'<h1>safe public shell</h1>');await writeFile(join(temp,'.env'),'PRIVATE_SENTINEL=never-serve');
  await symlink(join(temp,'.env'),join(temp,'public/leak.txt'));
  const child=spawn(process.execPath,[join(temp,'server.mjs')],{env:{...process.env,NODE_ENV:'test',HOST:'127.0.0.1',PORT:String(port),PUBLIC_ORIGIN:origin,DATABASE_PATH:join(temp,'data/live.sqlite'),APEX_ADMIN_EMAIL:'admin@example.test',APEX_ADMIN_PASSWORD:'long-unique-test-password',REQUIRE_ADMIN_MFA:'true',REQUIRE_EMAIL_VERIFICATION:'true',SECURITY_ENCRYPTION_KEY:'21'.repeat(32),RESEND_API_KEY:'fake',MAIL_FROM:'test@example.test'},stdio:['ignore','pipe','pipe']});
  let logs='';child.stdout.on('data',c=>logs+=c);child.stderr.on('data',c=>logs+=c);
  try{
    for(let i=0;i<100;i++){
      if(child.exitCode!==null)throw Error(logs);
      try{if((await fetch(origin+'/api/health')).ok)break;}catch{}
      await new Promise(r=>setTimeout(r,30));
    }
    for(const path of ['/.env','/server.mjs','/schema.sql','/data/live.sqlite','/leak.txt','/package.json']){
      const response=await fetch(origin+path);const text=await response.text();assert.ok(!text.includes('PRIVATE_SENTINEL')&&!text.includes('createServer')&&!text.includes('CREATE TABLE'),path);
      if(path!=='/package.json')assert.equal(response.status,404,path);
    }
    assert.match(await (await fetch(origin+'/account')).text(),/safe public shell/);
    const login=await fetch(origin+'/api/auth/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({email:'admin@example.test',password:'long-unique-test-password'})});
    assert.equal(login.status,200);const data=await login.json();const cookie=login.headers.get('set-cookie').split(';')[0];
    for(const path of ['/api/admin/dashboard','/api/admin/operations/users','/api/listing-billing'])assert.equal((await fetch(origin+path,{headers:{Cookie:cookie}})).status,403,path);
    const status=await (await fetch(origin+'/api/security/status',{headers:{Cookie:cookie}})).json();assert.equal(status.mfaRequired,true);assert.equal(status.mfaEnabled,false);
    const setup=await fetch(origin+'/api/security/mfa/setup',{method:'POST',headers:{Cookie:cookie,Origin:'https://evil.example','X-CSRF-Token':data.csrfToken,'Content-Type':'application/json'},body:JSON.stringify({password:'long-unique-test-password'})});assert.equal(setup.status,403);
    assert.match(logs,/auth.login.succeeded/);assert.ok(!logs.includes('long-unique-test-password'));
  }finally{
    if(child.exitCode===null){const stopped=new Promise(r=>child.once('exit',r));child.kill('SIGTERM');await stopped;}
    await rm(temp,{recursive:true,force:true});
  }
});
