import {mkdtemp,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createBackup,verifyBackup} from './backup.mjs';

try {
  if(!process.env.DATABASE_PATH||!process.env.BACKUP_DIRECTORY)throw Error('DATABASE_PATH and BACKUP_DIRECTORY are required.');
  const destination=resolve(process.env.BACKUP_DIRECTORY);await mkdir(destination,{recursive:true,mode:0o700});
  const archive=join(destination,`auto-connect-${new Date().toISOString().replaceAll(':','-')}.enc`);
  await createBackup(process.env.DATABASE_PATH,archive,process.env.BACKUP_ENCRYPTION_KEY);
  const temp=await mkdtemp(join(tmpdir(),'ac-restore-check-'));
  try{await verifyBackup(archive,join(temp,'restored.sqlite'),process.env.BACKUP_ENCRYPTION_KEY);}
  finally{await rm(temp,{recursive:true,force:true});}
  console.log(JSON.stringify({event:'backup.created_and_restore_verified',time:new Date().toISOString()}));
}catch(error){console.error(JSON.stringify({event:'backup.failed',message:error.message,time:new Date().toISOString()}));process.exitCode=1;}
