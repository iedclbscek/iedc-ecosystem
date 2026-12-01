import { legacyCatalogue, legacyPages } from '../../../../shared/legacyClubPages.js';
import { mergeNexusCatalogue } from '../../../../shared/nexusCatalogue.js';
const API_BASE = import.meta.env?.VITE_API_URL || (import.meta.env?.DEV ? 'http://localhost:5000' : '');
const loadError = () => new Error('We could not load Nexus. Please try again.');
async function read(path,signal) {
 const response=await fetch(`${API_BASE}${path}`,{signal,cache:'no-store'});
 if(!response.ok){const body=await response.json().catch(()=>null);const error=response.status===404?new Error('This club page is currently unavailable.'):loadError();error.status=response.status;error.legacy=body?.legacy===true;error.withdrawn=body?.withdrawn===true;throw error;}
 try {return await response.json();}
 catch(error){if(error.name==='AbortError')throw error;throw loadError();}
}
export async function getNexusCatalogue(signal) {
 const data=await read('/api/public/nexus',signal);
 if(!Array.isArray(data?.pages)||data.pages.some(page=>!page||typeof page.slug!=='string')||
   (data.withdrawn!=null&&!Array.isArray(data.withdrawn))||(data.order!=null&&!Array.isArray(data.order)))throw loadError();
 return {communities:mergeNexusCatalogue(legacyCatalogue,data),withdrawn:data.withdrawn||[]};
}
export async function getNexusPage(slug,signal) {
 try {
  const data=await read(`/api/public/nexus/${encodeURIComponent(slug)}`,signal);
  const page=data?.page;
  if(data?.slug!==slug||!page||typeof page!=='object'||Array.isArray(page))throw loadError();
  const {containers=[]}=page;
  if(containers!==null){
   if(!Array.isArray(containers))throw loadError();
   for(const container of containers){
    if(!container)throw loadError();
    const {widgets}=container;
    if(widgets!=null&&(!Array.isArray(widgets)||widgets.some(widget=>!widget)))throw loadError();
   }
  }
  return data;
 }
 catch(error){if(error.status===404&&error.legacy===true&&!error.withdrawn&&Object.hasOwn(legacyPages,slug))return {slug,page:legacyPages[slug],clubId:null};throw error;}
}
export async function getNexusEvents(clubId,signal) {
 const data=await read(`/api/events?clubId=${encodeURIComponent(clubId)}&limit=12`,signal);
 const events=data?.events??data?.data;
 if(!Array.isArray(events)||events.some(event=>!event||typeof event!=='object'))throw loadError();
 return events;
}

export async function getNexusTeam(slug,signal) {
 const data=await read(`/api/public/nexus/${encodeURIComponent(slug)}/team`,signal);
 if(!Array.isArray(data?.people)||data.people.some(person=>!person||typeof person!=='object'))throw loadError();
 return data.people;
}
