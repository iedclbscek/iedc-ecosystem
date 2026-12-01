import { isCancel } from 'axios';
import { useState, useEffect, useRef, useCallback } from 'react';
import { motion as Motion, AnimatePresence } from 'framer-motion';
import { FaCalendarAlt, FaMapMarkerAlt, FaArrowRight, FaHistory } from 'react-icons/fa';
import publicApi from '../services/publicApi.js';
import { normalizePublicEvent, publicEventRegistration } from '../utils/publicEvent';
import { useCloudinaryImage } from '../utils/cloudinaryImage';
import { EventsSkeleton, PublicErrorState } from '../components/ui/PublicPageState';
import EventDetailModal from '../components/ui/EventDetailModal';

const API_BASE_URL = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:5000" : "");
if (import.meta.env.PROD && !import.meta.env.VITE_API_URL) throw new Error("VITE_API_URL is required in production");
const PAGE_SIZE = 24;
const REQUEST_TIMEOUT = 12000;
const pendingFeeds = { upcoming: 'loading', past: 'loading' };

const EventsPage = () => {
  const [activeFilter, setActiveFilter] = useState('All');
  const [upcomingEvents, setUpcomingEvents] = useState([]);
  const [pastEvents, setPastEvents] = useState([]);
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [loadingMore, setLoadingMore] = useState(null);
  const [feedStatus, setFeedStatus] = useState(pendingFeeds);
  const [paginationError, setPaginationError] = useState(null);
  const [categories, setCategories] = useState(['All']);
  const [upcomingPage, setUpcomingPage] = useState(1);
  const [pastPage, setPastPage] = useState(1);
  const [hasMoreUpcoming, setHasMoreUpcoming] = useState(false);
  const [hasMorePast, setHasMorePast] = useState(false);
  const paginationRequest = useRef(null);

  const feedRequests = useRef({});

  const fetchFeed = useCallback(async (time) => {
    if (feedRequests.current[time]) return;
    const controller = new AbortController();
    feedRequests.current[time] = controller;
    setFeedStatus((current) => ({ ...current, [time]: 'loading' }));
    const isUpcoming = time === 'upcoming';
    try {
      const { data } = await publicApi.get(`${API_BASE_URL}/api/events`, {
        params: {
          limit: PAGE_SIZE,
          page: 1,
          time,
          category: activeFilter === 'All' ? undefined : activeFilter,
          includeCategories: isUpcoming ? true : undefined,
        },
        signal: controller.signal,
        timeout: REQUEST_TIMEOUT,
      });
      if (controller.signal.aborted) return;
      if (!data?.success || !Array.isArray(data.events)) throw new Error('Invalid events response');
      const events = data.events.map(normalizePublicEvent);
      if (isUpcoming) {
        setUpcomingEvents(events);
        setUpcomingPage(1);
        setHasMoreUpcoming(Boolean(data.hasMore));
        if (Array.isArray(data.categories)) {
          setCategories([...new Set(['All', ...data.categories.filter(value => typeof value === 'string' && value.trim())])]);
        }
      } else {
        setPastEvents(events);
        setPastPage(1);
        setHasMorePast(Boolean(data.hasMore));
      }
      setFeedStatus((current) => ({ ...current, [time]: 'ready' }));
    } catch {
      if (!controller.signal.aborted) {
        setFeedStatus((current) => ({ ...current, [time]: 'error' }));
      }
    } finally {
      if (feedRequests.current[time] === controller) delete feedRequests.current[time];
    }
  }, [activeFilter]);

  useEffect(() => {
    fetchFeed('upcoming');
    fetchFeed('past');
    return () => {
      Object.values(feedRequests.current).forEach((controller) => controller.abort());
      feedRequests.current = {};
      paginationRequest.current?.abort();
      paginationRequest.current = null;
    };
  }, [fetchFeed]);

  const loadMore = async (time) => {
    if (paginationRequest.current) return;
    const controller = new AbortController();
    paginationRequest.current = controller;
    const isUpcoming = time === 'upcoming';
    const nextPage = (isUpcoming ? upcomingPage : pastPage) + 1;
    try {
      setLoadingMore(time);
      setPaginationError(null);
      const { data } = await publicApi.get(`${API_BASE_URL}/api/events`, {
        params: {
          limit: PAGE_SIZE,
          page: nextPage,
          time,
          category: activeFilter === 'All' ? undefined : activeFilter,
        },
        signal: controller.signal,
        timeout: REQUEST_TIMEOUT,
      });
      if (controller.signal.aborted) return;
      if (!data?.success || !Array.isArray(data.events)) throw new Error('Invalid events response');
      const nextEvents = data.events.map(normalizePublicEvent);
      if (isUpcoming) {
        setUpcomingEvents((current) => [...current, ...nextEvents]);
        setUpcomingPage(nextPage);
        setHasMoreUpcoming(Boolean(data.hasMore));
      } else {
        setPastEvents((current) => [...current, ...nextEvents]);
        setPastPage(nextPage);
        setHasMorePast(Boolean(data.hasMore));
      }
    } catch (requestError) {
      if (controller.signal.aborted || isCancel(requestError)) return;
      setPaginationError({ time, message: `We could not load more ${time} events.` });
    } finally {
      if (paginationRequest.current === controller) {
        paginationRequest.current = null;
        setLoadingMore(null);
      }
    }
  };

  const openEventDetail = (event) => {
    setSelectedEvent(event);
    setIsModalOpen(true);
  };

  if (feedStatus.upcoming === 'loading' && feedStatus.past === 'loading') return <EventsSkeleton />;
  if (feedStatus.upcoming === 'error' && feedStatus.past === 'error') {
    return <PublicErrorState title="Events unavailable" message="We could not load the event feed. Check your connection and try again." onRetry={() => {
      fetchFeed('upcoming');
      fetchFeed('past');
    }} />;
  }

  return (
    <div className="min-h-screen bg-bg-main">
      
      {/* --- HERO SECTION --- */}
      <section className="pt-32 pb-16 bg-white border-b border-gray-200">
        <div className="container mx-auto px-6">
          <div className="max-w-4xl">
            <Motion.span
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              className="text-accent font-mono font-bold tracking-widest text-sm uppercase mb-4 block"
            >
              01 // SYSTEM_LOGS
            </Motion.span>
            <Motion.h1
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.1 }}
              className="text-4xl min-[400px]:text-5xl md:text-7xl font-black text-text-dark tracking-tighter leading-[0.9] mb-8"
            >
              OPERATIONAL <br />
              <span className="text-gray-300">TIMELINE.</span>
            </Motion.h1>
            <Motion.p
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.2 }}
              className="text-xl text-text-light max-w-2xl border-l-4 border-text-dark pl-6"
            >
              Synchronize with upcoming workshops, hackathons, and venture drills. 
              Secure your slot in the deployment queue.
            </Motion.p>
          </div>
        </div>
      </section>

      {/* --- FILTERS & CONTROLS --- */}
      <section className="sticky top-20 z-30 bg-bg-main/90 backdrop-blur-md border-b border-gray-200 py-4">
        <div className="container mx-auto px-6 flex flex-col md:flex-row justify-between items-center gap-4">
          
          {/* Category Tabs */}
          <div className="flex min-w-0 max-w-full overflow-x-auto no-scrollbar gap-2 w-full md:w-auto pb-2 md:pb-0">
            {categories.map((category) => (
              <button
                key={category}
                type="button"
                aria-pressed={activeFilter === category}
                onClick={() => {
                  if (activeFilter === category) return;
                  Object.values(feedRequests.current).forEach((controller) => controller.abort());
                  paginationRequest.current?.abort();
                  setPaginationError(null);
                  setLoadingMore(null);
                  setFeedStatus(pendingFeeds);
                  setPastEvents([]);
                  setActiveFilter(category);
                }}
                className={`
                  max-w-full shrink-0 [overflow-wrap:anywhere] px-4 py-2 text-xs font-mono font-bold uppercase tracking-wider transition-all border
                  ${activeFilter === category 
                    ? 'bg-text-dark text-white border-text-dark' 
                    : 'bg-white text-gray-500 border-gray-200 hover:border-text-dark hover:text-text-dark'}
                `}
              >
                {category}
              </button>
            ))}
          </div>

        </div>
      </section>
      {/* --- UPCOMING DEPLOYMENTS --- */}
      <section className="py-20">
        <div className="container mx-auto px-6">
          <div className="flex items-baseline justify-between mb-12">
             <h2 className="text-3xl font-black text-text-dark uppercase tracking-tight">
               Pending Deployments <span className="text-accent text-lg align-top ml-1">●</span>
             </h2>
             <span className="font-mono text-xs text-gray-400 hidden md:block">
               STATUS: REGISTERING
             </span>
          </div>

          {feedStatus.upcoming === 'loading' ? (
            <p className="py-10 text-sm text-gray-500" role="status">Loading upcoming events…</p>
          ) : feedStatus.upcoming === 'error' ? (
            <FeedRetry message="Upcoming events could not be loaded." onRetry={() => fetchFeed('upcoming')} />
          ) : upcomingEvents.length === 0 ? (
            <div className="w-full px-4 py-24 border-2 border-dashed border-gray-300 flex flex-col items-center justify-center text-center">
              <div className="text-6xl mb-4">🔭</div>
              <h3 className="text-xl font-bold text-text-dark uppercase mb-2">No Active Protocols Found</h3>
              <p className="text-text-light max-w-md">
                There are currently no upcoming events in this category. 
              </p>
            </div>
          ) : (
            <>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
              <AnimatePresence>
                {upcomingEvents.map((event, index) => (
                  <EventCard 
                    key={event._id || event.title} 
                    event={event} 
                    index={index} 
                    onClick={() => openEventDetail(event)} 
                  />
                ))}
              </AnimatePresence>
            </div>
            {hasMoreUpcoming && (
              <div className="mt-12 text-center">
                <button type="button" disabled={loadingMore !== null} onClick={() => loadMore('upcoming')} className="border border-text-dark bg-white px-7 py-3 font-mono text-xs font-bold uppercase tracking-widest disabled:opacity-50">
                  {loadingMore === 'upcoming' ? 'Loading…' : 'Load more upcoming events'}
                </button>
              </div>
            )}
            {paginationError?.time === 'upcoming' && <p className="mt-4 text-center text-sm text-red-600" role="alert">{paginationError.message} Use the button to retry.</p>}
            </>
          )}
        </div>
      </section>

      {/* --- ARCHIVED LOGS (Past Events) --- */}
      {(feedStatus.past !== 'ready' || pastEvents.length > 0) && (
        <section className="py-20 bg-gray-50 border-t border-gray-200">
          <div className="container mx-auto px-6">
            <div className="flex items-center gap-4 mb-12">
              <FaHistory className="text-gray-400" />
              <h2 className="text-2xl font-bold text-gray-500 uppercase tracking-widest">
                Archived_Logs
              </h2>
            </div>

            {feedStatus.past === 'loading' && <p className="py-10 text-sm text-gray-500" role="status">Loading archived events…</p>}
            {feedStatus.past === 'error' && <FeedRetry message="Archived events could not be loaded." onRetry={() => fetchFeed('past')} />}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 opacity-75 hover:opacity-100 transition-opacity duration-500">
              {pastEvents.map((event) => (
                <div 
                  key={event._id || event.title}
                  onClick={() => openEventDetail(event)}
                  className="group flex min-w-0 items-center bg-white border border-gray-200 p-4 hover:border-text-dark cursor-pointer transition-all"
                >
                  <div className="bg-gray-100 p-3 mr-4 font-mono text-xs text-center min-w-[60px] shrink-0">
                     <span className="block font-bold text-gray-600">
                       {event.date?.getDate() ?? 'TBA'}
                     </span>
                     <span className="block text-gray-400 uppercase">
                       {event.date?.toLocaleString('default', { month: 'short' })}
                     </span>
                  </div>
                  <div className="min-w-0 flex-grow [overflow-wrap:anywhere]">
                    <h4 className="font-bold text-text-dark group-hover:text-accent transition-colors">
                      {event.title}
                    </h4>
                    <span className="text-xs text-gray-400 font-mono uppercase">
                      {event.category}
                    </span>
                  </div>
                  <button type="button" aria-label={`View event: ${event.title}`} className="shrink-0 p-2 text-gray-300 focus-visible:text-text-dark group-hover:text-text-dark">
                    <FaArrowRight aria-hidden="true" className="-translate-x-2 opacity-0 group-focus-within:translate-x-0 group-focus-within:opacity-100 group-hover:translate-x-0 group-hover:opacity-100 transition-all" />
                  </button>
                </div>
              ))}
            </div>
            {feedStatus.past === 'ready' && hasMorePast && (
              <div className="mt-10 text-center">
                <button type="button" disabled={loadingMore !== null} onClick={() => loadMore('past')} className="border border-gray-400 bg-white px-7 py-3 font-mono text-xs font-bold uppercase tracking-widest disabled:opacity-50">
                  {loadingMore === 'past' ? 'Loading…' : 'Load more archived events'}
                </button>
              </div>
            )}
            {paginationError?.time === 'past' && <p className="mt-4 text-center text-sm text-red-600" role="alert">{paginationError.message} Use the button to retry.</p>}
          </div>
        </section>
      )}

      {/* --- MODALS --- */}
      <EventDetailModal 
        event={selectedEvent}
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
      />

    </div>
  );
};

function FeedRetry({ message, onRetry }) {
  return <div className="flex flex-col items-center gap-4 border border-gray-200 bg-white p-6 text-center">
    <p role="alert" className="text-text-light">{message}</p>
    <button type="button" onClick={onRetry} className="border border-text-dark bg-white px-7 py-3 font-mono text-xs font-bold uppercase tracking-widest">Retry event feed</button>
  </div>;
}

// --- SUB-COMPONENT: The "Dossier" Card ---
const EventCard = ({ event, index, onClick }) => {
  const poster = useCloudinaryImage(event.image, 640);
  const dateObj = event.date;
  const { isOpen } = publicEventRegistration(event);
  
  return (
    <Motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.9 }}
      transition={{ delay: index * 0.05 }}
      layout
      className="group relative min-w-0 bg-white border border-gray-200 hover:border-text-dark hover:shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] transition-all duration-300 cursor-pointer flex flex-col h-full"
      onClick={onClick}
    >
      {/* 1. Header Protocol Strip */}
      <div className="flex justify-between items-center px-4 py-2 border-b border-gray-100 bg-gray-50/50">
        <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-gray-500">
          ID: {event.category.substring(0, 3).toUpperCase()}-{index + 100}
        </span>
        <div className="flex items-center gap-2">
          <span className="relative flex h-2 w-2">
             <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75"></span>
             <span className="relative inline-flex rounded-full h-2 w-2 bg-green-500"></span>
          </span>
          <span className="font-mono text-[10px] font-bold text-green-600 uppercase">
            {isOpen ? 'Open' : 'Upcoming'}
          </span>
        </div>
      </div>

      {/* 2. Image Area */}
      <div className="relative h-64 overflow-hidden bg-gray-100 flex items-center justify-center">
        {poster.src ? (
          <img 
            {...poster}
            loading={index < 3 ? 'eager' : 'lazy'}
            alt={event.title} 
            className="w-full h-full object-contain grayscale group-hover:grayscale-0 transition-all duration-500 scale-100 group-hover:scale-105"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-gray-300 font-mono text-4xl font-black">
             IEDC
          </div>
        )}
        
        {/* Date Ticket Stub */}
        <div className="absolute top-0 left-0 bg-white border-r border-b border-gray-200 p-3 text-center min-w-[70px]">
          <span className="block text-2xl font-black text-text-dark leading-none">
            {dateObj?.getDate() ?? 'TBA'}
          </span>
          <span className="block text-[10px] font-bold text-gray-400 uppercase">
            {dateObj?.toLocaleString('default', { month: 'short' })}
          </span>
        </div>
      </div>

      {/* 3. Content Body */}
      <div className="p-6 flex flex-col flex-grow">
        <h3 className="text-xl font-bold text-text-dark mb-3 group-hover:text-accent transition-colors leading-tight [overflow-wrap:anywhere]">
          {event.title}
        </h3>
        
        <div className="space-y-2 mb-6">
          <div className="flex items-center text-sm text-text-light">
             <FaMapMarkerAlt className="mr-3 shrink-0 text-gray-400 text-xs" />
             <span className="min-w-0 truncate">{event.location || "TBA"}</span>
          </div>
          <div className="flex items-center text-sm text-text-light">
             <FaCalendarAlt className="mr-3 shrink-0 text-gray-400 text-xs" />
             <span className="min-w-0 [overflow-wrap:anywhere]">
                {event.time || dateObj?.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) || 'Time to be announced'}
             </span>
          </div>
        </div>

        {/* 4. Action Footer */}
        <button type="button" aria-label={`View event: ${event.title}`} className="mt-auto pt-4 border-t border-gray-100 flex justify-between items-center text-left">
           <span className="text-xs font-mono font-bold text-gray-400 uppercase group-hover:text-text-dark transition-colors">
             View_Dossier
           </span>
           <span className="w-8 h-8 shrink-0 rounded-full bg-gray-100 flex items-center justify-center group-hover:bg-text-dark group-hover:text-white transition-all">
             <FaArrowRight className="text-xs transform -rotate-45 group-hover:rotate-0 transition-transform duration-300" />
           </span>
        </button>
      </div>
    </Motion.div>
  );
};

export default EventsPage;
