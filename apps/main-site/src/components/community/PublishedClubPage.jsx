import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import ClubPageRenderer from '../../../../../shared/ClubPageRenderer.jsx';
import { getNexusEvents, getNexusTeam } from '../../services/nexusService.js';
function useClubFeed(load, key) {
 const [result, setResult] = useState(undefined);
 const [version, setVersion] = useState(0);
 useEffect(()=>{
  if(!key)return;
  const controller=new AbortController();let active=true;
  load(key,controller.signal)
   .then(data=>{if(active)setResult({key,data});})
   .catch(error=>{if(active&&error.name!=='AbortError')setResult({key,data:null});});
  return()=>{active=false;controller.abort();};
 },[key,load,version]);
 function retry(){
  setResult(undefined);
  setVersion(v=>v+1);
 }
 return [key ? (result?.key===key?result.data:undefined) : [],retry];
}

export default function PublishedClubPage({page,clubId,slug}){
 const hasClubTeam=page.containers?.some(c=>!c.hidden&&c.widgets?.some(w=>w.type==='people'&&w.settings?.source==='club'));
 const hasEvents=page.containers?.some(c=>!c.hidden&&c.widgets?.some(w=>w.type==='events'));
 const [events,retryEvents]=useClubFeed(getNexusEvents,hasEvents&&clubId);
 const [team,retryTeam]=useClubFeed(getNexusTeam,hasClubTeam&&clubId&&slug);
 return <main className="min-h-screen bg-bg-main pt-24"><div className="container mx-auto px-6 py-6"><Link to="/nexus" className="inline-flex items-center gap-2 text-sm font-semibold text-text-light hover:text-accent"><ArrowLeft size={16}/>Back to Nexus</Link></div><div className="container mx-auto px-2 sm:px-6 pb-16"><ClubPageRenderer page={page} theme="public" executeCustomCode events={events} team={team} onRetryEvents={retryEvents} onRetryTeam={retryTeam}/></div></main>;
}
