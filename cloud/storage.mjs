import {createClient} from '@supabase/supabase-js';
const bucket=process.env.SUPABASE_MEDIA_BUCKET||'auto-connect-vehicle-media';
let client;
function storage(){if(!client){if(!process.env.SUPABASE_URL||!process.env.SUPABASE_SERVICE_ROLE_KEY)throw Object.assign(Error('Supabase Storage is not configured.'),{status:503});client=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});}return client.storage.from(bucket);}
export const cloudStorage={
 async put(vehicleId,mediaId,mime,bytes){const key=vehicleId+'/'+mediaId;const {error}=await storage().upload(key,bytes,{contentType:mime,upsert:false});if(error)throw Object.assign(Error('The photo could not be stored.'),{status:502});return key;},
 async get(key){const {data,error}=await storage().download(key);if(error)throw Object.assign(Error('Photo unavailable.'),{status:404});return Buffer.from(await data.arrayBuffer());},
 async remove(key){const {error}=await storage().remove([key]);if(error)throw Error('Photo cleanup failed.');}
};
