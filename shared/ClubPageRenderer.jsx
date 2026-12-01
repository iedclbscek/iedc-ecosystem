import MemberSocialLinks from './MemberSocialLinks.jsx';
import { inlineTeamLinks } from './memberSocials.js';
import { memberInitials } from './memberInitials.js';
import { Fragment, useState } from 'react';
import { resolveWidgetPeople } from './widgetPeople.js';
import { buildCustomWidgetDocument, safeWidgetUrl, embedWidgetUrl } from './customWidgetDocument.js';
import './club-page.css';
import { widgetTextRuns } from './widgetText.js';
const safeImage = value => safeWidgetUrl(value,{image:true});
function ContentImage({ src, alt = '', className }) {
 const [failed, setFailed] = useState(false);
 const url = safeImage(src);
 return !url || failed
  ? <div className={`nexus-image-unavailable ${className || ''}`} role="img" aria-label={alt ? `${alt} (image unavailable)` : 'Image unavailable'}>Image unavailable</div>
  : <img loading="lazy" src={url} alt={alt} className={className} onError={() => setFailed(true)}/>;
}
function MemberPhoto({ person }) {
 const [failed, setFailed] = useState(false);
 const src = safeImage(person.image);
 return src && !failed
  ? <img loading="lazy" src={src} alt={person.name} onError={() => setFailed(true)}/>
  : <span className="nexus-person-initial" aria-hidden="true">{memberInitials(person.name)}</span>;
}
function WidgetLink({url,children}) { const href=safeWidgetUrl(url); return href ? <a href={href} target={href.startsWith('http')?'_blank':undefined} rel="noopener noreferrer">{children}</a> : <span>{children}</span>; }
function CustomWidget({settings,executeCustomCode}) {
 const [running,setRunning]=useState(false);
 const active=executeCustomCode||running;
 return <div className="nexus-custom"><div className="nexus-custom-bar"><span>{settings.title||'Custom widget'}</span>{!executeCustomCode&&<button type="button" onClick={()=>setRunning(!running)}>{running?'Stop preview':'Run widget'}</button>}</div>{active?<iframe title={settings.title||'Custom widget'} sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={buildCustomWidgetDocument(settings)} style={{height:Math.max(100,Math.min(1600,Number(settings.height)||320))}}/>:<div className="nexus-code-paused">Custom code is paused. Select Run widget to preview it.</div>}</div>;
}
function FeedError({message,retry}) {
 return <div className="nexus-feed-error"><p className="nexus-empty" role="alert">{message}{!retry&&' Please refresh to try again.'}</p>{retry&&<button type="button" onClick={retry}>Try again</button>}</div>;
}
function Widget({widget,executeCustomCode,events,team,onRetryEvents,onRetryTeam}) {
 const s=widget.settings||{};
 let content;
 switch(widget.type) {
  case 'text': content=typeof s.body==='string'&&s.body.trim()?<p className="nexus-body">{widgetTextRuns(s.body).map((run,i)=>run.format==='bold'?<strong key={i}>{run.text}</strong>:run.format==='italic'?<em key={i}>{run.text}</em>:run.text)}</p>:<p className="nexus-empty">Details will appear here.</p>; break;
  case 'image': content=<figure><ContentImage key={s.src} src={s.src} alt={s.alt}/> {s.caption&&<figcaption>{s.caption}</figcaption>}</figure>; break;
  case 'gallery': content=Array.isArray(s.images)&&s.images.length?<div className="nexus-gallery">{s.images.map((image,i)=><figure key={i}><ContentImage key={image?.src} src={image?.src} alt={image?.alt}/> {image?.caption&&<figcaption>{image.caption}</figcaption>}</figure>)}</div>:<p className="nexus-empty">No images yet.</p>; break;
  case 'links': content=Array.isArray(s.links)&&s.links.length?<div className="nexus-links">{s.links.map((link,i)=><WidgetLink key={i} url={link?.url}>{link?.label}</WidgetLink>)}</div>:<p className="nexus-empty">No links yet.</p>; break;
  case 'stats': content=Array.isArray(s.items)&&s.items.length?<dl className="nexus-stats">{s.items.map((item,i)=><div key={i}><dt>{item?.label}</dt><dd>{item?.value}</dd></div>)}</dl>:<p className="nexus-empty">No statistics yet.</p>; break;
  case 'list': content=Array.isArray(s.items)&&s.items.length?<ul className="nexus-list">{s.items.map((item,i)=><li key={i}>{item}</li>)}</ul>:<p className="nexus-empty">No items yet.</p>; break;
  case 'people': {const people=resolveWidgetPeople(s,team);content=people===undefined?<p className="nexus-empty" role="status">Loading club team…</p>:people===null?<FeedError message="The club team could not be loaded." retry={onRetryTeam}/>:!people.length?<p className="nexus-empty">Public club team profiles will appear here.</p>:<div className="nexus-people">{people.map((person,i)=><article key={i}><MemberPhoto key={person.image || ''} person={person}/><div><strong>{person.url?.startsWith('/')?<WidgetLink url={person.url}>{person.name}</WidgetLink>:person.name}</strong><p>{person.role}</p><MemberSocialLinks person={person}/></div></article>)}</div>; break;}
  case 'contact': {
   const links=Array.isArray(s.links)?s.links:[];
   content=<div className="nexus-contact">{s.coordinator&&<p>{s.coordinator}</p>}{s.email&&<WidgetLink url={`mailto:${s.email}`}>{s.email}</WidgetLink>}{links.length>0&&<div className="nexus-links">{links.map((link,i)=><WidgetLink key={i} url={link?.url}>{link?.label}</WidgetLink>)}</div>}{!s.coordinator&&!s.email&&!links.length&&<p className="nexus-empty">No contact details yet.</p>}</div>; break;
  }
  case 'events': content=events===null?<FeedError message="Events could not be loaded." retry={onRetryEvents}/>:events===undefined?<p className="nexus-empty" role="status">Loading club events…</p>:events.length?<div className="nexus-event-grid">{events.map((event,index)=>{
   const id=event._id||event.id;
   const date=new Date(event.startAt||event.startDate||'');
   return <article key={id||index}><WidgetLink url={id&&`/events/${id}`}>{event.title||'Untitled event'}</WidgetLink><p>{Number.isNaN(date.getTime())?'Date to be announced':date.toLocaleDateString('en-IN',{day:'numeric',month:'long',year:'numeric'})}</p>{(event.location||event.venue)&&<p>{event.location||event.venue}</p>}</article>;
  })}</div>:<p className="nexus-empty">New club events will appear here.</p>; break;
  case 'embed': {const url=embedWidgetUrl(s.url);content=url?<iframe className="nexus-embed" src={url} title={s.title||'Embedded video'} loading="lazy" sandbox="allow-scripts allow-same-origin allow-presentation" referrerPolicy="no-referrer" allow="fullscreen"/>:<p className="nexus-empty">Add a YouTube or Vimeo video URL to display an embed.</p>;break;}
  case 'custom': return <CustomWidget settings={s} executeCustomCode={executeCustomCode}/>;
  default: return null;
 }
 return <article className={`nexus-widget nexus-widget-${widget.type}`}>{s.title&&<h3>{s.title}</h3>}{content}</article>;
}
export default function ClubPageRenderer({page,theme='public',executeCustomCode=false,events,team,onRetryEvents,onRetryTeam,showHero=true,showHidden=false,renderContainer,renderWidget}) {
 if(!page)return null;
 const containers=(inlineTeamLinks(page).containers||[]).filter(container=>showHidden||!container.hidden);
 return <div className={`nexus-page nexus-theme-${theme}`}>
  {showHero&&<header className="nexus-page-hero"><div className="nexus-page-eyebrow">IEDC · NEXUS COMMUNITY</div><h1>{page.hero?.title||page.card?.title||'Nexus community'}</h1>{page.hero?.subtitle&&<p>{page.hero.subtitle}</p>}{page.hero?.image&&<ContentImage key={page.hero.image} className="nexus-hero-image" src={page.hero.image}/>}</header>}
  <div className="nexus-page-sections">{theme==='public'&&!containers.length&&<p className="nexus-empty">More community information will appear here.</p>}{containers.map(container=>{
   const content=<section className="nexus-container">{container.title&&<h2>{container.title}</h2>}<div className={`nexus-widget-grid nexus-columns-${container.columns||1}`}>{(container.widgets||[]).map(widget=>{
    const widgetContent=<Widget widget={widget} executeCustomCode={executeCustomCode} events={events} team={team} onRetryEvents={onRetryEvents} onRetryTeam={onRetryTeam}/>;
    return <Fragment key={widget.id}>{renderWidget?renderWidget(widget,widgetContent,container):widgetContent}</Fragment>;
   })}</div></section>;
   return <Fragment key={container.id}>{renderContainer?renderContainer(container,content):content}</Fragment>;
  })}</div>
 </div>;
}
