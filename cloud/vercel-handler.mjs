import {Readable} from 'node:stream';
let runtime;
// Web Request entry preserves exact webhook bytes and avoids platform JSON parsing.
export async function handleRequest(request){
 const incoming=request.body?Readable.fromWeb(request.body):Readable.from([]);
 const url=new URL(request.url);incoming.url=url.pathname+url.search;incoming.method=request.method;
 incoming.headers=Object.fromEntries(request.headers);
 incoming.socket={remoteAddress:request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim()||'unknown'};
 const headers=new Headers();let status=200,ended=false,resolveResponse;
 const response=new Promise(r=>resolveResponse=r);
 const res={headersSent:false,
  setHeader(name,value){headers.delete(name);for(const item of Array.isArray(value)?value:[value])headers.append(name,String(item));},
  getHeader(name){return headers.get(name);},
  writeHead(code,extra={}){status=code;for(const [name,value] of Object.entries(extra))this.setHeader(name,value);this.headersSent=true;},
  end(value){if(ended)return;ended=true;this.headersSent=true;resolveResponse(new Response(request.method==='HEAD'||status===204?null:value??null,{status,headers}));}
 };
 try{runtime??=import('./generated/server.mjs');const app=await runtime;await app.handler(incoming,res);if(!ended)res.end();}
 catch(error){runtime=undefined;console.error('Cloud API failed:',error.code||error.name);if(!res.headersSent)res.writeHead(503,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({error:'The service is temporarily unavailable. Please try again later.'}));}
 return response;
}
