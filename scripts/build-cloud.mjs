import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {parse} from '@babel/parser';
import traverse from '@babel/traverse';
import generate from '@babel/generator';
import * as t from '@babel/types';

const names=['server','security','admin-operations','seller-operations','buyer-operations','listing-billing','payment-preparation'];
const asts=[];
for(const name of names){
 let source=await readFile(name+'.mjs','utf8');
 if(name==='server'){
  const first=source.indexOf('const root ='),end=source.indexOf('const nowIso =');
  source=source.slice(0,first)+`const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const port=Number(process.env.PORT||4173),origin=process.env.PUBLIC_ORIGIN||(process.env.VERCEL_URL?'https://'+process.env.VERCEL_URL:'http://127.0.0.1:5173'),prod=process.env.NODE_ENV==='production',trustProxy=false;
const staticRoot=join(root,'dist');
const db=await createCloudDatabase();
if(prod&&new URL(origin).protocol!=='https:')throw Error('PUBLIC_ORIGIN must use HTTPS.');
`+source.slice(end);
  source=source.replace("import { DatabaseSync } from 'node:sqlite';", "import {createCloudDatabase} from './database.mjs';\nimport {createCloudAuth} from './auth.mjs';\nimport {cloudStorage} from './storage.mjs';");
  const localizeStart=source.indexOf('const localizeDemo='),localizeEnd=source.indexOf('const adminEmail =');
  source=source.slice(0,localizeStart)+source.slice(localizeEnd);
  const adminStart=source.indexOf('const adminEmail ='),adminEnd=source.indexOf('const mime =',adminStart);
  source=source.slice(0,adminStart)+source.slice(adminEnd);
  source=source.replace('seed();',"if(process.env.NODE_ENV==='test'&&process.env.SEED_DEMO_DATA==='true')await seed();");
  source=source.replace("const user=session(req);", "const user=await session(req);");
  source=source.replace("const p=url.pathname; const method=req.method;", "const p=url.pathname; const method=req.method;");
  const marker='async function api(req,res,url) {';
  source=source.replace(marker,`const cloudAuth=createCloudAuth({db,security,send,fail,body,setSession,requireCsrf,rateLimit});\n`+marker);
  source=source.replace("  if(await security.handler(req,res,url,user))return;", "  if(await cloudAuth.handler(req,res,url,user))return;\n  if(await security.handler(req,res,url,user))return;");
  source=source.replace('function storeVehicleImages(', 'async function storeVehicleImages(');
  source=source.replace("db.prepare('INSERT INTO vehicle_media(id,vehicle_id,mime_type,data) VALUES(?,?,?,?)').run(mediaId,vehicleId,image.mime,image.data);", "const storageKey=await cloudStorage.put(vehicleId,mediaId,image.mime,image.data);\n    await db.prepare('INSERT INTO vehicle_media(id,vehicle_id,mime_type,data,storage_key) VALUES(?,?,?,?,?)').run(mediaId,vehicleId,image.mime,null,storageKey);");
  source=source.replace('m.mime_type,m.data,v.status','m.mime_type,m.data,m.storage_key,v.status');
  source=source.replace("res.writeHead(200,{'Content-Type':media.mime_type", "if(media.storage_key)media.data=await cloudStorage.get(media.storage_key);\n    res.writeHead(200,{'Content-Type':media.mime_type");
  source=source.replace("const account=db.prepare('SELECT password_hash,password_salt FROM users WHERE id=?').get(user.id);", "const account=db.prepare('SELECT password_hash,password_salt FROM users WHERE id=?').get(user.id);");
  // Provider verification, not a second password store, authorizes authenticator enrollment.
  source=source.replace("return safeEqual(Buffer.from(await scrypt(password,row.password_salt,64)).toString('hex'),row.password_hash);", "return cloudAuth.verifyPassword(userId,password);");
  // Remove post-response DB writes: serverless requests must await all security events.
  source=source.replace(/  res\.on\('finish',[^\n]+\n/,'');
  source=source.replace('const server=createServer(async(req,res)=>{','const requestHandler=async(req,res)=>{');
  const bottom=source.indexOf('\nserver.requestTimeout=');
  source=source.slice(0,bottom).replace(/\n\}\);\s*$/,'\n};')+`
export async function handler(req,res){return db.withRequest(()=>requestHandler(req,res));}
if(!process.env.VERCEL&&process.argv[1]===fileURLToPath(import.meta.url)){
 const server=createServer(handler);server.listen(port,process.env.HOST||'127.0.0.1',()=>console.log('Cloud marketplace listening on '+port));
}
export {db,seed};\n`;
 }
 // Cloud runtime schema is applied once by migrations, not by every cold start.
 if(name==='security'){source=source.replace("if(emailRequired&&","if(!process.env.SUPABASE_URL&&emailRequired&&").replace("mailConnected:!!env.RESEND_API_KEY&&!!env.MAIL_FROM","mailConnected:!!process.env.SUPABASE_URL");}
 const ast=parse(source,{sourceType:'module'});asts.push({name,ast});
}
const unitTests=['admin-operations','seller-operations','buyer-operations','listing-billing','payment-preparation'];
for(const name of unitTests){const source=await readFile('tests/'+name+'.test.mjs','utf8');asts.push({name,ast:parse(source,{sourceType:'module'}),test:true});}
const asyncNames=new Set(['adminLog','requireCsrf','rateLimit','cloudStorage.put','cloudStorage.get','cloudAuth.handler','cloudAuth.verifyPassword']);
const statementNames=new Set();
for(const {ast} of asts)traverse(ast,{VariableDeclarator(p){if(t.isIdentifier(p.node.id)&&t.isCallExpression(p.node.init)&&t.isMemberExpression(p.node.init.callee)&&t.isIdentifier(p.node.init.callee.object,{name:'db'})&&t.isIdentifier(p.node.init.callee.property,{name:'prepare'}))statementNames.add(p.node.id.name);}});
function fnName(p){if(p.node.id)return p.node.id.name;if(p.parentPath.isVariableDeclarator()&&t.isIdentifier(p.parentPath.node.id))return p.parentPath.node.id.name;if(p.parentPath.isObjectProperty())return p.parentPath.node.key.name;return null;}
function callName(node){if(t.isIdentifier(node.callee))return node.callee.name;if(t.isMemberExpression(node.callee)&&t.isIdentifier(node.callee.property))return (t.isIdentifier(node.callee.object)?node.callee.object.name+'.':'')+node.callee.property.name;return '';}
function directAsync(node){
 const name=callName(node),c=node.callee;
 if(asyncNames.has(name)||asyncNames.has(name.split('.').at(-1)))return true;
 if(!t.isMemberExpression(c)||!t.isIdentifier(c.property))return false;
 if(t.isIdentifier(c.object,{name:'db'})&&['exec','close'].includes(c.property.name))return true;
 return ['get','all','run'].includes(c.property.name)&&(t.isCallExpression(c.object)&&t.isMemberExpression(c.object.callee)&&t.isIdentifier(c.object.callee.object,{name:'db'})&&t.isIdentifier(c.object.callee.property,{name:'prepare'})||t.isIdentifier(c.object)&&statementNames.has(c.object.name));
}
const arrayMethods=new Set(['map','filter','some','find','forEach']);
function asyncArray(n){return t.isMemberExpression(n.callee)&&t.isIdentifier(n.callee.property)&&arrayMethods.has(n.callee.property.name)&&n.arguments.some(a=>t.isFunction(a)&&a.async||t.isIdentifier(a)&&asyncNames.has(a.name));}
let changed=true;
while(changed){changed=false;for(const {ast} of asts)traverse(ast,{Function(p){if(p.node.async){const name=fnName(p);if(name&&!asyncNames.has(name)){asyncNames.add(name);changed=true;}}},CallExpression(p){if(!directAsync(p.node)&&!asyncArray(p.node))return;const fn=p.getFunctionParent();if(fn&&!fn.node.async){fn.node.async=true;changed=true;const name=fnName(fn);if(name)asyncNames.add(name);}}});}
await mkdir('cloud/generated',{recursive:true});await mkdir('cloud-tests',{recursive:true});
for(const {name,ast,test} of asts){
 traverse(ast,{
  ImportDeclaration(p){if(test&&/^\.\.\/.*\.mjs$/.test(p.node.source.value))p.node.source.value=p.node.source.value.replace('../','../cloud/generated/');if(['./database.mjs','./auth.mjs','./storage.mjs'].includes(p.node.source.value))p.node.source.value='.'+p.node.source.value;},
  CallExpression:{exit(p){
   if(p.node._processed)return;
   const isArray=asyncArray(p.node);if(!directAsync(p.node)&&!isArray)return;
   if(isArray){const receiver=p.node.callee.object,method=p.node.callee.property.name;p.node.callee=t.identifier('async'+method[0].toUpperCase()+method.slice(1));p.node.arguments.unshift(receiver);}
   p.node._processed=true;
   if(!p.parentPath.isAwaitExpression())p.replaceWith(t.awaitExpression(p.node));
  }}
 });
 ast.program.body.unshift(t.importDeclaration(['Map','Filter','Some','Find','ForEach'].map(n=>t.importSpecifier(t.identifier('async'+n),t.identifier('async'+n))),t.stringLiteral(test?'../cloud/async-array.mjs':'../async-array.mjs')));
 const output=generate(ast,{comments:true}).code;
 await writeFile(test?'cloud-tests/'+name+'.test.mjs':'cloud/generated/'+name+'.mjs','// Generated by scripts/build-cloud.mjs; edit the original modules or generator.\n'+output+'\n');
}
console.log('Generated asynchronous cloud modules.');
