import postgres from 'postgres';
import {readFileSync} from 'node:fs';
import {AsyncLocalStorage} from 'node:async_hooks';

export function translateSql(source){
 let sql=source.trim().replace(/;$/,'');
 sql=sql.replace(/INSERT OR IGNORE INTO/gi,'INSERT INTO');
 const ignore=/INSERT OR IGNORE INTO/i.test(source);
 sql=sql.replace(/\bLIKE\b/g,'ILIKE');
 sql=sql.replace("json_set(operations_records.payload_json,'$.customerMessage',json_extract(excluded.payload_json,'$.customerMessage'))", "jsonb_set(operations_records.payload_json::jsonb,'{customerMessage}',excluded.payload_json::jsonb->'customerMessage',true)::text");
 let quoted=false,identifier=false,index=0,result='';
 for(let i=0;i<sql.length;i++){
  const char=sql[i];
  if(char==="'"&&!identifier){if(quoted&&sql[i+1]==="'"){result+="''";i++;continue;}quoted=!quoted;}
  if(char==='"'&&!quoted)identifier=!identifier;
  result+=char==='?'&&!quoted&&!identifier?'$'+(++index):char;
 }
 if(ignore&&!/ON CONFLICT/i.test(result))result+=' ON CONFLICT DO NOTHING';
 return result;
}
export function createDatabaseAdapter({reserve,close=async()=>{}}){
 const scope=new AsyncLocalStorage();
 const query=async(sql,args=[])=>{
  const ctx=scope.getStore();
  if(!ctx)return withRequest(()=>query(sql,args));
  if(ctx.closed)throw Error('Database work outlived its request.');
  const table=sql.match(/^PRAGMA table_info\((\w+)\)/i);
  if(table)return query("SELECT column_name AS name FROM information_schema.columns WHERE table_schema='auto_connect' AND table_name=?",[table[1]]);
  const ownTransaction=!ctx.transaction;
  try{
   if(ownTransaction){await ctx.connection.query('BEGIN');await ctx.connection.query('SET LOCAL search_path TO auto_connect');}
   const result=await ctx.connection.query(translateSql(sql),args);
   if(ownTransaction)await ctx.connection.query('COMMIT');
   return result;
  }catch(error){if(ownTransaction)await ctx.connection.query('ROLLBACK');if(error.code==='23505'){error.code='ERR_SQLITE_ERROR';error.message='UNIQUE constraint failed';}throw error;}
 };
 async function withRequest(fn){
  if(scope.getStore())return fn();
  const connection=await reserve(),ctx={connection,transaction:false,closed:false};
  try{return await scope.run(ctx,fn);}
  finally{try{if(ctx.transaction)await connection.query('ROLLBACK');}finally{ctx.closed=true;await connection.release();}}
 }
 return {
  withRequest,close,
  prepare(sql){return {
   async all(...args){const result=await query(sql,args);return result.rows||result;},
   async get(...args){const result=await query(sql,args);return (result.rows||result)[0];},
   async run(...args){const result=await query(sql,args);return {changes:result.affectedRows??result.count??result.rows?.length??0};}
  };},
  async exec(sql){
   // Schema creation belongs to reviewed migrations, never runtime cold starts.
   if(/^\s*(CREATE|ALTER|PRAGMA)/i.test(sql))return;
   const command=sql.trim().replace(/;$/,'').replace(' IMMEDIATE','');
   if(['BEGIN','COMMIT','ROLLBACK'].includes(command)){
    const ctx=scope.getStore();if(!ctx)throw Error('Transactions require db.withRequest.');
    if(command==='BEGIN'){if(ctx.transaction)throw Error('Nested transactions are not supported.');await ctx.connection.query('BEGIN');await ctx.connection.query('SET LOCAL search_path TO auto_connect');ctx.transaction=true;}
    else{await ctx.connection.query(command);ctx.transaction=false;}
    return;
   }
   await query(sql);
  }
 };
}
let testFactory;
export function setTestDatabaseFactory(factory){if(process.env.NODE_ENV!=='test')throw Error('Test database injection is not available in production.');testFactory=factory;}
export async function createCloudDatabase(){
 if(testFactory&&process.env.NODE_ENV==='test')return testFactory();
 const databaseUrl=process.env.DATABASE_URL||process.env.POSTGRES_URL;
 if(!databaseUrl)throw Error('Set DATABASE_URL or the Supabase integration POSTGRES_URL.');
 const sql=postgres(databaseUrl,{prepare:false,max:3,idle_timeout:20,connect_timeout:15,ssl:{ca:readFileSync(new URL('./supabase-ca.crt',import.meta.url),'utf8'),rejectUnauthorized:true},types:{bigint:{to:20,from:[20],serialize:String,parse:value=>{const n=Number(value);if(!Number.isSafeInteger(n))throw Error('Integer exceeds safe range.');return n;}}}});
 return createDatabaseAdapter({reserve:async()=>{const connection=await sql.reserve();return {query:(text,args=[])=>connection.unsafe(text,args),release:()=>connection.release()};},close:()=>sql.end()});
}
