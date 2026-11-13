import {useEffect,useRef} from 'react';
import {ArrowRight,ArrowUpRight,Search,ArrowDown,ShieldCheck,MessageCircle,Heart,Check,Plus} from 'lucide-react';
import './marketplace.css';
const road='/assets/editorial/porsche-road.webp';
const showroom='/assets/editorial/car-detail.webp';
const money=(n,c='GHS')=>new Intl.NumberFormat('en-GH',{style:'currency',currency:c,maximumFractionDigits:0}).format(n||0);
const name=c=>`${c.year} ${c.make} ${c.model}`;

// Cinematic techniques: masked hero entrance, three depth planes and one pointer-led type moment.
// All account controls retain their spatial position; scenes remain readable without motion.
export default function MarketplaceHome({cars,busy,onSearch,renderCar,importSection,user}) {
 const statement=useRef(null);
 useEffect(()=>{
  let disposed=false,moments,generation=0;
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)');
  const coarse=window.matchMedia('(pointer: coarse)');
  import('../public/assets/taste/motion/motion.js').then(m=>{if(!disposed)m.refresh();}).catch(()=>{});
  const mountHeading=async()=>{
   const version=++generation;
   const url=new URL('/assets/taste/moments/moments.js',window.location.origin).href;
   try {
    const m=await import(/* @vite-ignore */ url);
    if(disposed||version!==generation)return;
    moments=m;m.unmountAll(document);
    if(statement.current){delete statement.current.dataset.momentStill;await m.mount(statement.current);}
   }catch{}
  };
  mountHeading();
  reduced.addEventListener('change',mountHeading);coarse.addEventListener('change',mountHeading);
  return()=>{disposed=true;generation++;reduced.removeEventListener('change',mountHeading);coarse.removeEventListener('change',mountHeading);moments?.unmountAll(document);};
 },[]);
 const compare=cars.slice(0,2);
 return <>
  <section className="hero mk-hero scene" data-scene="hero" data-enter="" aria-labelledby="market-heading">
   <div className="mk-ground depth-0" data-depth="0" aria-hidden="true"/>
   <div className="wrap mk-wrap mk-hero-grid">
    <div className="mk-hero-copy depth-4" data-depth="4">
     <h1 id="market-heading">Cars for your<br/> next <span>chapter.</span></h1>
     <p>Find your next car in Ghana. Compare the details, build a shortlist and speak directly with the seller.</p>
     <form className="mk-search" onSubmit={onSearch} role="search"><label><Search size={20} aria-hidden="true"/><span className="sr-only">Search makes, models or locations</span><input name="q" aria-label="Search makes, models or locations" placeholder="Make, model or location"/></label><button className="btn-primary" type="submit">Search<ArrowRight size={18} aria-hidden="true"/></button></form>
     <div className="mk-quick-links" aria-label="Popular vehicle searches"><a href="/browse?bodyType=SUV">SUVs<ArrowUpRight size={15}/></a><a href="/browse?bodyType=Sedan">Sedans<ArrowUpRight size={15}/></a><a href="/browse?fuel=Electric">Electric<ArrowUpRight size={15}/></a></div>
     <p className="mk-hero-fact"><ShieldCheck size={17} aria-hidden="true"/>Buyers browse free. Sellers pay to advertise.</p>
    </div>
    <div className="mk-hero-media hero__media depth-3" data-depth="3" data-enter-media="">
     <img src={road} width="1600" height="1067" fetchPriority="high" alt="Black Porsche driving along an open road" data-source="Unsplash" data-subject="automotive editorial photograph"/>
    </div>
   </div>
  </section>

  <section id="browse" className="mk-section mk-collection" aria-labelledby="collection-heading">
   <div className="wrap mk-wrap"><div className="mk-section-head"><div><h2 id="collection-heading">Find cars for your shortlist.</h2><p>Explore the collection by price, location and the details that matter to you.</p></div><a href="/browse" className="btn-secondary">Browse all cars<ArrowUpRight size={18}/></a></div>
    <div className="mk-car-grid" aria-busy={busy}>{cars.slice(0,3).map(renderCar)}{!cars.length&&<div className="mk-empty" role="status"><h3>{busy?'Loading the collection…':'The collection could not be loaded'}</h3><p>{busy?'Vehicle details will appear here.':'Open vehicle search to try again.'}</p><a href="/browse" className="btn-secondary">Browse vehicles<ArrowRight size={16}/></a></div>}</div>
    <p className="mk-disclosure">Prototype collection: listings, availability, prices and stock photographs are illustrative. Confirm every vehicle with its seller.</p>
   </div>
  </section>

  <section id="about" className="mk-section mk-compare" aria-labelledby="compare-heading"><div className="wrap mk-wrap">
   <div className="mk-section-head"><div><h2 id="compare-heading">Compare your next car.</h2><p>Keep up to three cars side by side. See how price, mileage and specifications compare before you start a conversation.</p></div><a className="btn-secondary" href="/browse">Build your comparison<ArrowRight size={18}/></a></div>
   <div className="mk-compare-layout"><div className="mk-steps"><div><Heart size={22}/><h3>Save your shortlist.</h3><p>Save cars to return to later.</p></div><div><ShieldCheck size={22}/><h3>Check vehicle details.</h3><p>Confirm condition, records and seller identity.</p></div><div><MessageCircle size={22}/><h3>Contact the seller.</h3><p>Ask about the car from its listing.</p></div></div>
   <div className="mk-comparison app-frame" aria-label="Sample vehicle comparison"><div className="mk-comparison-head"><span>Side by side</span><span>{compare.length} vehicles</span></div>{compare.length===2?<><table className="mk-compare-table"><caption className="sr-only">Sample vehicle details side by side</caption><thead><tr><th scope="col">Vehicle</th>{compare.map(c=><th scope="col" key={c.id}><a href={`/vehicle/${c.id}`}>{name(c)}<ArrowUpRight size={16}/></a></th>)}</tr></thead><tbody>{[['Asking price',c=>money(c.price,c.currency)],['Mileage',c=>new Intl.NumberFormat('en').format(c.mileage)+' '+(c.listingData?.mileageUnit||'mi')],['Transmission',c=>c.transmission],['Location',c=>c.city]].map(([label,value])=><tr key={label}><th scope="row">{label}</th>{compare.map(c=><td key={c.id}>{value(c)}</td>)}</tr>)}</tbody></table></>:<p className="mk-comparison-empty">Select cars in the collection to compare them.</p>}<div className="mk-comparison-bottom"><Check size={16}/>Your decision, with the details in view.</div></div>
   </div>
  </div></section>

  <section id="dealers" className="mk-section mk-seller scene" data-scene="seller" aria-labelledby="seller-heading"><div className="wrap mk-wrap">
   <div className="mk-seller-layout"><div className="mk-seller-image depth-0" data-depth="0"><img src={showroom} loading="lazy" width="1400" height="827" alt="White sports car in a vehicle showroom" data-source="Unsplash" data-subject="vehicle showroom editorial photograph"/></div><div className="mk-seller-copy depth-4" data-depth="4"><h2 ref={statement} id="seller-heading" data-moment="liquid-type">Your car.<br/>Its next owner.</h2><p>Create your seller profile, prepare a listing and keep interested buyers in one workspace.</p><a className="btn-primary" href={user?.role==='dealer'?'/dealer/dashboard':'/register?role=dealer'}>{user?.role==='dealer'?'Open seller workspace':'Start selling'}<ArrowUpRight size={18}/></a><div className="mk-fee-fact"><strong>GHS 60–200</strong><span>Publishing fee based on the vehicle’s asking price.</span></div></div></div>
   <ol className="mk-seller-process depth-3" data-depth="3"><li><span>01</span><div><h3>Prepare your listing</h3><p>Save a draft with photos and vehicle details.</p></div></li><li><span>02</span><div><h3>Complete the checks</h3><p>Review the profile and listing requirements.</p></div></li><li><span>03</span><div><h3>Publish after approval</h3><p>Pay the required listing fee to advertise.</p></div></li></ol>
   <p className="mk-disclosure">Payment collection is awaiting provider setup. Drafts are free; this preview does not charge sellers. Buyers arrange the physical sale and payment directly with the seller.</p>
  </div></section>

  {importSection}
  <section id="faq" className="mk-section mk-faq" aria-labelledby="faq-heading"><div className="wrap mk-wrap mk-faq-layout"><div><h2 id="faq-heading">Questions before<br/>your next car.</h2><p>Get to know how Auto Connect works.</p><a href="/browse" className="btn-primary">Explore vehicles<ArrowRight size={18}/></a></div><div className="mk-questions">{[['Do buyers pay Auto Connect?','Browsing and contacting sellers are free. The vehicle purchase and payment are arranged directly with the seller. Auto Connect charges sellers to publish listings.'],['Are these vehicles available to buy?','The current prototype contains illustrative vehicle records and stock photos. They demonstrate the experience and are not verified offers. Confirm real vehicle details and availability with the seller.'],['What does seller approval mean?','Marketplace profile approval, identity verification and listing review have separate statuses. A profile approval does not verify the condition or history of a vehicle.'],['Where do seller replies appear?','Open Messages in your account to continue a conversation linked to the vehicle. External email and text delivery are not connected.'],['What should I check before buying?','Check the seller’s identity, inspect the vehicle and confirm ownership documents. Arrange any independent inspection and payment directly with the relevant provider or seller.']].map(([q,a])=><details key={q}><summary>{q}<Plus size={19} aria-hidden="true"/></summary><p>{a}</p></details>)}</div></div></section>
 </>;
}

