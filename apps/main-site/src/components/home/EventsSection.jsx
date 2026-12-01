import { isCancel } from 'axios';
import { useEffect, useState, useRef } from 'react';
import { motion as Motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import { FaRocket, FaArrowRight, FaChevronRight, FaChevronLeft } from 'react-icons/fa';
import publicApi from '../../services/publicApi.js';
import EventDetailModal from '../ui/EventDetailModal';
import { normalizePublicEvent, publicEventRegistration } from '../../utils/publicEvent';
import { useCloudinaryImage } from '../../utils/cloudinaryImage';

const EventsSection = () => {
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [upcomingEvents, setUpcomingEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retryNonce, setRetryNonce] = useState(0);
  const [scrollEdges, setScrollEdges] = useState({ left: false, right: false });
  const scrollContainerRef = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    const loadUpcomingEvents = async () => {
      const baseUrl = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? 'http://localhost:5000' : '');
      try {
        setLoading(true);
        setError('');
        const { data } = await publicApi.get(`${baseUrl}/api/events`, {
          params: { time: 'upcoming', limit: 5 },
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (data?.success === false || !Array.isArray(data?.events)) throw new Error('Invalid events response');
        setUpcomingEvents(data.events.map(normalizePublicEvent));
      } catch (requestError) {
        if (controller.signal.aborted || isCancel(requestError)) return;
        setError('Upcoming events could not be loaded.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    loadUpcomingEvents();
    return () => controller.abort();
  }, [retryNonce]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    const update = () => {
      const left = !loading && !error && container.scrollLeft > 1;
      const right = !loading && !error && container.scrollLeft < container.scrollWidth - container.clientWidth - 1;
      setScrollEdges((current) => current.left === left && current.right === right ? current : { left, right });
    };
    const observer = new ResizeObserver(update);
    observer.observe(container);
    container.addEventListener('scroll', update, { passive: true });
    update();
    return () => {
      observer.disconnect();
      container.removeEventListener('scroll', update);
    };
  }, [upcomingEvents, loading, error]);

  const openEventDetail = (event) => {
    setSelectedEvent(event);
    setIsModalOpen(true);
  };

  const scroll = (direction) => {
    if (scrollContainerRef.current) {
      const { current } = scrollContainerRef;
      const scrollAmount = Math.min(420, current.clientWidth);
      if (direction === 'left') {
        current.scrollBy({ left: -scrollAmount, behavior: 'smooth' });
      } else {
        current.scrollBy({ left: scrollAmount, behavior: 'smooth' });
      }
    }
  };

  return (
    <section id="events" className="py-32 bg-bg-secondary border-t border-gray-200 overflow-hidden">
      <div className="container mx-auto px-6">
        
        {/* Entrepreneurial Header */}
        <div className="flex flex-col md:flex-row justify-between items-end mb-16 gap-8">
          <div>
            <span className="text-accent font-mono font-bold tracking-widest text-sm uppercase mb-4 block">
              VENTURE_PIPELINE 
            </span>
            <h2 className="text-4xl min-[400px]:text-5xl md:text-7xl font-black text-text-dark tracking-tighter leading-[0.9]">
              STARTUP <br />
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-text-light to-text-light/20">
                ECOSYSTEM.
              </span>
            </h2>
          </div>

          {/* Controls */}
          <div className="flex flex-col items-end gap-6">
            <Link to="/events" className="group flex items-center gap-2 font-mono text-sm font-bold text-text-dark border-b-2 border-transparent hover:border-accent transition-all">
              FULL_CALENDAR_ACCESS
              <FaArrowRight className="group-hover:translate-x-1 transition-transform text-accent" />
            </Link>
            
            <div className="flex gap-2">
              <button 
                type="button"
                aria-label="Scroll events left"
                disabled={!scrollEdges.left}
                onClick={() => scroll('left')}
                className="w-12 h-12 border border-gray-300 flex items-center justify-center enabled:hover:bg-text-dark enabled:hover:text-white disabled:opacity-50 transition-colors"
              >
                <FaChevronLeft />
              </button>
              <button 
                type="button"
                aria-label="Scroll events right"
                disabled={!scrollEdges.right}
                onClick={() => scroll('right')}
                className="w-12 h-12 border border-text-dark bg-text-dark text-white flex items-center justify-center enabled:hover:bg-accent enabled:hover:border-accent disabled:opacity-50 transition-colors"
              >
                <FaChevronRight />
              </button>
            </div>
          </div>
        </div>

        {/* The Timeline Scroll */}
        <div 
          ref={scrollContainerRef}
          aria-busy={loading}
          className="flex gap-8 overflow-x-auto pb-12 snap-x snap-mandatory scrollbar-hide"
          style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
        >
          {loading ? (
            Array.from({ length: 3 }, (_, index) => (
              <div key={index} className="w-[min(350px,100%)] md:w-[400px] shrink-0 border border-gray-200 bg-white p-5 space-y-4" aria-hidden="true">
                <div className="h-48 bg-gray-200 animate-pulse" />
                <div className="h-4 w-24 bg-gray-200 animate-pulse" />
                <div className="h-7 w-4/5 bg-gray-200 animate-pulse" />
              </div>
            ))
          ) : error ? (
            <div className="w-full h-64 border border-red-200 bg-white flex flex-col gap-4 items-center justify-center text-center px-6" role="alert">
              <p className="text-text-light">{error}</p>
              <button type="button" onClick={() => setRetryNonce((value) => value + 1)} className="bg-text-dark text-white px-5 py-3 font-mono text-xs font-bold uppercase tracking-widest">Retry event feed</button>
            </div>
          ) : upcomingEvents.length === 0 ? (
            <div className="w-full min-h-64 border-2 border-dashed border-gray-300 flex items-center justify-center px-4 text-center text-gray-400 font-mono uppercase tracking-widest">
              [ NO_ACTIVE_OPPORTUNITIES ]
            </div>
          ) : (
            upcomingEvents.map((event, index) => (
              <EventCard 
                key={event._id || event.id || event.title}
                event={event} 
                index={index} 
                onClick={() => openEventDetail(event)} 
              />
            ))
          )}
        </div>
      </div>

      <EventDetailModal 
        event={selectedEvent}
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
      />
    </section>
  );
};

const EventCard = ({ event, index, onClick }) => {
  const poster = useCloudinaryImage(event.image, 640);
  const day = event.date?.getDate() ?? 'TBA';
  const month = event.date?.toLocaleString('default', { month: 'short' }).toUpperCase();
  const { isOpen } = publicEventRegistration(event);

  return (
    <Motion.div
      initial={{ opacity: 0, x: 50 }}
      whileInView={{ opacity: 1, x: 0 }}
      viewport={{ once: true }}
      transition={{ delay: index * 0.1, duration: 0.5 }}
      className="w-[min(350px,100%)] md:w-[400px] min-w-0 shrink-0 snap-start group cursor-pointer bg-white border border-gray-200 hover:border-text-dark transition-colors duration-300"
      onClick={onClick}
    >
      {/* Date Stamp & Status */}
      <div className="flex border-b border-gray-200">
        <div className="bg-text-dark text-white p-4 min-w-[80px] text-center">
          <span className="block text-2xl font-black leading-none">{day}</span>
          <span className="block text-xs font-bold text-gray-400">{month}</span>
        </div>
        <div className="flex-grow min-w-0 p-3 flex flex-wrap gap-2 justify-between items-center bg-gray-50">
          <span className="font-mono text-xs font-bold text-accent tracking-wider">
             OPPORTUNITY_0{index + 1}
          </span>
          {/* Pulsing Dot for 'Live' feel */}
          <div className="flex items-center gap-2">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-green-500"></span>
            </span>
            <span className="font-mono text-[10px] text-gray-500 font-bold">{isOpen ? 'OPEN' : 'UPCOMING'}</span>
          </div>
        </div>
      </div>

      {/* Image Block */}
      <div className="relative h-[200px] overflow-hidden grayscale group-hover:grayscale-0 transition-all duration-500">
        {poster.src ? (
          <img 
            {...poster}
            loading="lazy"
            alt={event.title} 
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full bg-gray-100 flex items-center justify-center">
             <span className="text-gray-300 font-black text-4xl">IEDC</span>
          </div>
        )}
      </div>

      {/* Content Block */}
      <div className="p-6">
        <div className="mb-4">
           {/* Entrepreneurial Label */}
           <span className="inline-block max-w-full [overflow-wrap:anywhere] px-2 py-1 border border-gray-200 text-[10px] font-mono font-bold uppercase text-gray-400 mb-2">
              {event.category || "INCUBATION"}
           </span>
           <h3 className="text-xl font-black text-text-dark leading-tight group-hover:text-accent transition-colors uppercase [overflow-wrap:anywhere]">
             {event.title}
           </h3>
        </div>
        
        <div className="flex items-center gap-2 text-text-light text-sm mb-6 font-medium">
          <FaRocket className="shrink-0 text-accent text-xs" />
          <span className="min-w-0 truncate">{event.location || "Incubation Center"}</span>
        </div>

        {/* The Action Button */}
        <button type="button" aria-label={`View event: ${event.title}`} className="w-full py-4 bg-gray-50 text-text-dark font-black font-mono text-xs uppercase tracking-widest border-t border-gray-200 group-hover:bg-text-dark group-hover:text-white transition-all duration-300 flex justify-between px-6 items-center">
          <span>View event</span>
          <FaArrowRight className="opacity-0 group-hover:opacity-100 -translate-x-2 group-hover:translate-x-0 transition-all" />
        </button>
      </div>
    </Motion.div>
  );
};

export default EventsSection;
