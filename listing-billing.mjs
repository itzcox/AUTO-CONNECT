import {randomUUID,createHmac,timingSafeEqual} from 'node:crypto';
export function createListingBilling({db,send,body,requireCsrf,adminLog,env=process.env,fetchProvider=fetch}){
 db.exec(`CREATE TABLE IF NOT EXISTS listing_fee_payments(reference TEXT PRIMARY KEY,seller_id TEXT NOT NULL REFERENCES users(id),vehicle_id TEXT NOT NULL REFERENCES vehicles(id),amount_minor INTEGER NOT NULL,currency TEXT NOT NULL,status TEXT NOT NULL,livemode INTEGER NOT NULL DEFAULT 0,checkout_url TEXT,created_at TEXT NOT NULL,paid_at TEXT);CREATE INDEX IF NOT EXISTS fee_vehicle ON listing_fee_payments(vehicle_id,status);CREATE UNIQUE INDEX IF NOT EXISTS fee_one_pending ON listing_fee_payments(vehicle_id) WHERE status='pending';`);
 const one=(s,...a)=>db.prepare(s).get(...a),all=(s,...a)=>db.prepare(s).all(...a);
 const amount=Number(env.LISTING_FEE_AMOUNT_MINOR),currency=String(env.LISTING_FEE_CURRENCY||'GHS').toUpperCase();
 const connected=env.LISTING_PAYMENT_PROVIDER==='paystack'&&!!env.PAYSTACK_SECRET_KEY&&Number.isSafeInteger(amount)&&amount>0&&['GHS','NGN','ZAR','KES','USD'].includes(currency);
 const paid=id=>!!one("SELECT reference FROM listing_fee_payments WHERE vehicle_id=? AND status='paid'"+(env.NODE_ENV==='production'?' AND livemode=1':''),id);
 async function verify(reference){
  const row=one('SELECT * FROM listing_fee_payments WHERE reference=?',reference);if(!row)return false;
  const response=await fetchProvider('https://api.paystack.co/transaction/verify/'+encodeURIComponent(reference),{headers:{Authorization:'Bearer '+env.PAYSTACK_SECRET_KEY},signal:AbortSignal.timeout(15000)});const result=await response.json(),d=result.data;
  if(!response.ok||!result.status||d?.reference!==reference||d.status!=='success'||d.amount!==row.amount_minor||d.currency!==row.currency||env.NODE_ENV==='production'&&d.domain!=='live')return false;
  if(row.status!=='paid'){db.prepare("UPDATE listing_fee_payments SET status='paid',livemode=?,paid_at=? WHERE reference=? AND status!='paid'").run(d.domain==='live'?1:0,new Date().toISOString(),reference);adminLog({id:row.seller_id},'listing.fee.paid','vehicle',row.vehicle_id,{reference,amount:row.amount_minor,currency:row.currency});}return true;
 }
 const handler=async(req,res,url,user)=>{
  if(!url.pathname.startsWith('/api/listing-billing'))return false;
  const reply=(status,data)=>{send(res,status,data);return true;},fail=(status,error)=>reply(status,{error});
  if(url.pathname==='/api/listing-billing/webhook'&&req.method==='POST'){
   if(!connected)return fail(503,'Listing payment service is not configured.');let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>1000000)return fail(413,'Event too large.');}
   const signature=String(req.headers['x-paystack-signature']||''),expected=createHmac('sha512',env.PAYSTACK_SECRET_KEY).update(raw).digest('hex');if(!/^[a-f0-9]{128}$/i.test(signature)||!timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(expected,'hex')))return fail(400,'Invalid payment signature.');
   let event;try{event=JSON.parse(raw);}catch{return fail(400,'Invalid event.');}if(event.event==='charge.success')await verify(String(event.data?.reference||''));return reply(200,{received:true});
  }
  if(!user||!['dealer','admin'].includes(user.role))return fail(403,'Listing fees are for seller accounts only.');
  if(req.method==='GET'){
   if(user.role==='admin'){
    const ops=all("SELECT id,kind,payload_json FROM operations_records WHERE archived_at IS NULL AND status='active'").map(r=>({...JSON.parse(r.payload_json),id:r.id,kind:r.kind}));const grant=ops.find(r=>r.kind==='memberships'&&r.userId===user.id&&r.adminRole);
    const role=grant?one("SELECT payload_json FROM operations_records WHERE id=? AND kind='roles' AND archived_at IS NULL",grant.adminRole):null;const permissions=String(role?JSON.parse(role.payload_json).permissions||'':'').split(/[\s,]+/);
    if(grant&&!permissions.some(p=>['*','billing:*','billing:view'].includes(p)))return fail(403,'Your role cannot view seller listing fees.');
    const rows=all('SELECT reference,seller_id,vehicle_id,amount_minor,currency,status,livemode,created_at,paid_at FROM listing_fee_payments ORDER BY created_at DESC');const items=grant?.organization?rows.filter(r=>ops.some(m=>m.kind==='memberships'&&m.userId===r.seller_id&&m.organization===grant.organization)):rows;
    return reply(200,{items,connected,testMode:!env.PAYSTACK_SECRET_KEY||env.PAYSTACK_SECRET_KEY.startsWith('sk_test_'),amountMinor:Number.isSafeInteger(amount)&&amount>0?amount:null,currency});}
   return reply(200,{items:all('SELECT id,make,model,year,status FROM vehicles WHERE dealer_id=? AND deleted_at IS NULL ORDER BY created_at DESC',user.id).map(v=>({...v,feePaid:paid(v.id)})),payments:all('SELECT reference,vehicle_id,amount_minor,currency,status,livemode,created_at,paid_at FROM listing_fee_payments WHERE seller_id=? ORDER BY created_at DESC',user.id),connected,testMode:!env.PAYSTACK_SECRET_KEY||env.PAYSTACK_SECRET_KEY.startsWith('sk_test_'),amountMinor:Number.isSafeInteger(amount)&&amount>0?amount:null,currency});
  }
  if(!requireCsrf(req,res,user))return true;if(user.role!=='dealer')return fail(403,'Only a seller can pay their listing fee.');if(!connected)return fail(503,'The listing fee and payment service need to be configured. No charge was made.');
  const b=await body(req);if(!b||typeof b!=='object')return fail(400,'Choose a listing.');
  if(url.pathname.endsWith('/verify')){const row=one('SELECT seller_id FROM listing_fee_payments WHERE reference=?',String(b.reference||''));if(row?.seller_id!==user.id)return fail(404,'Payment not found.');const ok=await verify(b.reference);return reply(ok?200:409,ok?{paid:true}:{error:'Payment has not been confirmed. You can check again after completing payment.'});}
  if(url.pathname!=='/api/listing-billing/checkout')return fail(404,'Action not found.');
  const listing=one('SELECT * FROM vehicles WHERE id=? AND dealer_id=? AND deleted_at IS NULL',String(b.listingId||''),user.id);if(!listing)return fail(404,'Listing not found.');if(paid(listing.id))return fail(409,'This listing fee is already paid.');
  if(!['pending','active','paused'].includes(listing.status))return fail(409,'Submit your listing for review before paying its publishing fee.');
  const existing=one("SELECT * FROM listing_fee_payments WHERE seller_id=? AND vehicle_id=? AND status='pending' AND checkout_url IS NOT NULL ORDER BY created_at DESC LIMIT 1",user.id,listing.id);if(existing)return reply(200,{url:existing.checkout_url,reference:existing.reference});
  const reference='listing_'+randomUUID().replaceAll('-',''),t=new Date().toISOString();try{db.prepare('INSERT INTO listing_fee_payments(reference,seller_id,vehicle_id,amount_minor,currency,status,created_at) VALUES(?,?,?,?,?,?,?)').run(reference,user.id,listing.id,amount,currency,'pending',t);}catch(e){if(String(e.message).includes('UNIQUE'))return fail(409,'A payment is already being prepared for this listing. Refresh in a moment.');throw e;}
  try{const response=await fetchProvider('https://api.paystack.co/transaction/initialize',{method:'POST',headers:{Authorization:'Bearer '+env.PAYSTACK_SECRET_KEY,'Content-Type':'application/json'},body:JSON.stringify({email:user.email,amount,currency,reference,callback_url:(env.PUBLIC_ORIGIN||'http://127.0.0.1:4287')+'/dealer/dashboard?seller=billing',metadata:{listingId:listing.id,sellerId:user.id,purpose:'listing_publication'}}),signal:AbortSignal.timeout(15000)});const result=await response.json(),url=result.data?.authorization_url;if(!response.ok||!result.status||!/^https:\/\/checkout\.paystack\.com\//.test(url||''))throw Error('The payment service could not open checkout. Try again.');db.prepare('UPDATE listing_fee_payments SET checkout_url=? WHERE reference=?').run(url,reference);return reply(200,{url,reference});}catch(e){db.prepare("UPDATE listing_fee_payments SET status='failed' WHERE reference=?").run(reference);return fail(502,'The payment service could not open checkout. No payment was confirmed.');}
 };
 return Object.assign(handler,{paid,publicationSql:()=>" AND (v.is_demo=1 OR EXISTS (SELECT 1 FROM listing_fee_payments lf WHERE lf.vehicle_id=v.id AND lf.seller_id=v.dealer_id AND lf.status='paid'"+(env.NODE_ENV==='production'?' AND lf.livemode=1':'')+'))'});
}

