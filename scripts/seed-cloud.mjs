// Explicit operator action for an empty staging database; never run on a Vercel cold start.
if(process.env.APP_ENV!=='staging')throw Error('Sample inventory is restricted to staging.');
const {db,seed}=await import('../cloud/generated/server.mjs');
try{await db.withRequest(seed);console.log('Staging sample inventory created.');}finally{await db.close();}
