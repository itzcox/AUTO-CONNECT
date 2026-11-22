import {DatabaseSync} from 'node:sqlite';
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {createReadStream,createWriteStream} from 'node:fs';
import {mkdtemp,mkdir,open,rm,stat,chmod,link} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,dirname,join} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {fileURLToPath} from 'node:url';

const magic=Buffer.from('ACBACK01');
function keyFrom(value){if(!/^[a-f0-9]{64}$/i.test(value||''))throw Error('BACKUP_ENCRYPTION_KEY must contain 64 hex characters.');return Buffer.from(value,'hex');}
export async function createBackup(source,destination,keyHex){
  const key=keyFrom(keyHex);source=resolve(source);destination=resolve(destination);
  await stat(source);await mkdir(dirname(destination),{recursive:true,mode:0o700});
  const temp=await mkdtemp(join(tmpdir(),'auto-connect-backup-'));await chmod(temp,0o700);
  let outputCreated=false;
  try{
    // VACUUM INTO captures a consistent SQLite snapshot, including committed WAL data.
    const snapshot=join(temp,'snapshot.sqlite');const db=new DatabaseSync(source,{readOnly:true});
    try{db.prepare('VACUUM INTO ?').run(snapshot);}finally{db.close();}
    await chmod(snapshot,0o600);
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(magic);
    const file=await open(destination,'wx',0o600);outputCreated=true;
    try{await file.write(Buffer.concat([magic,iv]));}finally{await file.close();}
    await pipeline(createReadStream(snapshot),cipher,createWriteStream(destination,{flags:'a',mode:0o600}));
    const tail=await open(destination,'a');try{await tail.write(cipher.getAuthTag());await tail.sync();}finally{await tail.close();}
    return destination;
  }catch(error){if(outputCreated)await rm(destination,{force:true});throw error;}
  finally{await rm(temp,{recursive:true,force:true});}
}
// Restoration ONLY writes a new path. Never replace or open the live application database.
export async function verifyBackup(source,destination,keyHex){
  const key=keyFrom(keyHex);source=resolve(source);destination=resolve(destination);
  const info=await stat(source);if(info.size<36)throw Error('Invalid backup.');
  const input=await open(source,'r');const header=Buffer.alloc(20),tag=Buffer.alloc(16);
  try{await input.read(header,0,20,0);await input.read(tag,0,16,info.size-16);}finally{await input.close();}
  if(!header.subarray(0,8).equals(magic))throw Error('Invalid backup format.');
  await mkdir(dirname(destination),{recursive:true,mode:0o700});
  const temp=await mkdtemp(join(dirname(destination),'.restore-'));await chmod(temp,0o700);
  const snapshot=join(temp,'verified.sqlite');
  try{
    const decipher=createDecipheriv('aes-256-gcm',key,header.subarray(8));decipher.setAAD(magic);decipher.setAuthTag(tag);
    await pipeline(createReadStream(source,{start:20,end:info.size-17}),decipher,createWriteStream(snapshot,{flags:'wx',mode:0o600}));
    const db=new DatabaseSync(snapshot,{readOnly:true});
    try{
      const results=db.prepare('PRAGMA integrity_check').all();
      if(results.length!==1||Object.values(results[0])[0]!=='ok')throw Error('SQLite integrity check failed.');
      if(db.prepare('PRAGMA foreign_key_check').all().length)throw Error('SQLite foreign key check failed.');
      // The snapshot contains session and verification tokens: revoke them before publishing a restore.
    }finally{db.close();}
    const restored=new DatabaseSync(snapshot);
    try{for(const table of ['sessions','email_verification_tokens'])if(restored.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))restored.exec(`DELETE FROM ${table}`);}finally{restored.close();}
    // Atomic create fails if destination exists, leaving any existing data intact.
    await link(snapshot,destination);
    return destination;
  }finally{await rm(temp,{recursive:true,force:true});}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const [mode,source,destination]=process.argv.slice(2);
    if(!['create','verify'].includes(mode)||!source||!destination)throw Error('Usage: node scripts/backup.mjs create|verify SOURCE NEW_DESTINATION');
    await (mode==='create'?createBackup:verifyBackup)(source,destination,process.env.BACKUP_ENCRYPTION_KEY);
    console.log(JSON.stringify({event:mode==='create'?'backup.created':'backup.restore_verified',time:new Date().toISOString()}));
  }catch(error){console.error('Backup operation failed:',error.message);process.exitCode=1;}
}
