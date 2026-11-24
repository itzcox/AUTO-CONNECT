import {useEffect,useState} from 'react';
export default function TestSiteNotice(){
  const [testSite,setTestSite]=useState(false);
  useEffect(()=>{let active=true;fetch('/api/health').then(r=>r.json()).then(d=>{if(active)setTestSite(d.testSite===true);}).catch(()=>{});return()=>{active=false;};},[]);
  if(!testSite)return null;
  return <aside role="status" style={{background:'#f59e0b',color:'#111827',padding:'10px 16px',textAlign:'center',fontSize:'14px',fontWeight:600}}>AUTO CONNECT TEST SITE — Use test details only. Listings are samples. Payments are unavailable.</aside>;
}
