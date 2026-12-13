import { isCancel } from 'axios';
import { useState, useEffect, useRef } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { 
  Calendar, 
  Clock, 
  MapPin, 
  Users, 
  DollarSign, 
  User, 
  Tag, 
  ArrowLeft,
  Share2,
  Eye,
  Camera,
  X
} from 'lucide-react';
import publicApi from '../services/publicApi.js';
import { normalizePublicEvent, parseEventDate, publicEventRegistration } from '../utils/publicEvent';
import { useCloudinaryImage } from '../utils/cloudinaryImage';
import { EventDetailSkeleton, PublicErrorState } from '../components/ui/PublicPageState';

const API_BASE_URL = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:5000" : "");
if (import.meta.env.PROD && !import.meta.env.VITE_API_URL) throw new Error("VITE_API_URL is required in production");

function eventPhotoSrc(photo) {
  if (typeof photo !== 'string' || !photo.trim()) return null;
  try {
    const url = new URL(photo, API_BASE_URL || window.location.origin);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function EventDetail({ id }) {
  const navigate = useNavigate();
  const [event, setEvent] = useState(null);
  const poster = useCloudinaryImage(event?.image, 1280);
  const [loading, setLoading] = useState(true);
  const [selectedPhotoIndex, setSelectedPhotoIndex] = useState(null);
  const [copyStatus, setCopyStatus] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function fetchEvent() {
      try {
        setLoading(true);
        setLoadError(null);
        const { data } = await publicApi.get(`${API_BASE_URL}/api/events/${encodeURIComponent(id)}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (!data?.success || !data.event || typeof data.event !== 'object') throw new Error('Invalid event response');
        setEvent(normalizePublicEvent(data.event));
      } catch (error) {
        if (controller.signal.aborted || isCancel(error)) return;
        setLoadError(error.response?.status === 404 ? 'not-found' : 'unavailable');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    fetchEvent();
    return () => controller.abort();
  }, [id, retryNonce]);

  useEffect(() => {
    if (!copyStatus) return;
    const timer = window.setTimeout(() => setCopyStatus(null), 1500);
    return () => window.clearTimeout(timer);
  }, [copyStatus]);

  const handleShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: event.title,
          text: event.shortDescription,
          url: window.location.href,
        });
        return;
      } catch (error) {
        if (error?.name === 'AbortError') return;
      }
    }
    await copyEventLink('share');
  };

  const copyEventLink = async (source) => {
    const currentUrl = window.location.href;

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(currentUrl);
      } else {
        const opener = document.activeElement;
        const temp = document.createElement('textarea');
        temp.value = currentUrl;
        temp.style.position = 'fixed';
        temp.style.left = '-9999px';
        document.body.appendChild(temp);
        try {
          temp.focus();
          temp.select();
          if (!document.execCommand('copy')) throw new Error('Copy failed');
        } finally {
          temp.remove();
          opener?.focus({ preventScroll: true });
        }
      }

      setCopyStatus({ source, message: 'Copied' });
    } catch {
      setCopyStatus({ source, message: 'Could not copy the link. Copy it from your address bar.' });
    }
  };

  const getEventStatus = () => {
    const now = new Date();
    const startDate = event.date;
    const endDate = event.endDate || startDate;

    if (event.status === 'cancelled') return { status: 'Cancelled', color: 'bg-red-100 text-red-800' };
    if (event.status === 'completed') return { status: 'Completed', color: 'bg-blue-100 text-blue-800' };
    if (endDate && endDate < now) return { status: 'Past', color: 'bg-gray-100 text-gray-800' };
    if (startDate && endDate && startDate <= now && endDate >= now) return { status: 'Ongoing', color: 'bg-green-100 text-green-800' };
    return { status: 'Upcoming', color: 'bg-yellow-100 text-yellow-800' };
  };

  const formatDate = (dateString) => {
    const date = parseEventDate(dateString);
    if (!date) return 'To be announced';
    return date.toLocaleDateString('en-US', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
  };

  const formatTime = (dateString) => {
    const date = parseEventDate(dateString);
    if (!date) return 'To be announced';
    return date.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  if (loading) return <EventDetailSkeleton />;
  if (loadError === 'not-found') return <section className="mx-auto max-w-3xl px-6 pb-20 pt-36 text-center">
    <h1 className="text-3xl font-bold text-text-dark">Event not found</h1>
    <p className="mt-3 text-text-light">This event may have moved or is no longer public.</p>
    <Link className="mt-6 inline-block border border-text-dark px-5 py-2 text-sm font-bold text-text-dark" to="/events">Browse events</Link>
  </section>;
  if (!event || loadError) return <PublicErrorState title="Event unavailable" message="We could not load this event. Check your connection and try again." onRetry={() => setRetryNonce((value) => value + 1)} />;

  const eventStatus = getEventStatus();
  const { registrationHref, externalHref, isHosted, isOpen } = publicEventRegistration(event);
  const coordinatorNames = [...new Set([
    ...(Array.isArray(event.coordinatorUsers) ? event.coordinatorUsers : []),
    event.coordinatorUser,
    ...(Array.isArray(event.coordinators) ? event.coordinators : []),
  ].map(person => person?.name).filter(name => typeof name === 'string' && name.trim()))];
  const photos = Array.isArray(event.eventPhotos) ? event.eventPhotos.map(eventPhotoSrc).filter(Boolean) : [];
  const speakers = Array.isArray(event.speakers) ? event.speakers.filter(speaker => typeof speaker === 'string' && speaker.trim()) : [];
  const tags = Array.isArray(event.tags) ? event.tags.filter(tag => typeof tag === 'string' && tag.trim()) : [];
  const registered = Math.max(0, Number(event.registrationCount) || 0);

  const eventStartDate = event.date;
  const parsedEventEndDate = event.endDate;
  const eventEndDate =
    parsedEventEndDate && parsedEventEndDate.getTime() > eventStartDate?.getTime()
      ? parsedEventEndDate
      : null;
  const calendarEndDate = eventEndDate || (eventStartDate
      ? new Date(eventStartDate.getTime() + 60 * 60 * 1000)
      : null);

  const hasCalendarData = Boolean(eventStartDate && calendarEndDate);

  const toGoogleDate = (date) =>
    date?.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

  const calendarHref = hasCalendarData
    ? `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(
        event.title || '',
        )}&dates=${toGoogleDate(eventStartDate)}/${toGoogleDate(calendarEndDate)}&details=${encodeURIComponent(
        event.description || event.shortDescription || '',
      )}&location=${encodeURIComponent(event.location || '')}&sf=true&output=xml`
    : '';

  return (
    <div className="min-h-screen bg-gray-50 [overflow-wrap:anywhere]">
      {/* Hero Section */}
      <div className="relative min-h-96 bg-gradient-to-br from-blue-600 to-purple-700 overflow-hidden flex justify-center items-center">
        {poster.src && (
          <img
            src={poster.src}
            alt=""
            className="absolute inset-0 w-full h-full object-contain opacity-40 mix-blend-luminosity blur-sm"
          />
        )}
        
        {poster.src && (
          <img
            {...poster}
            alt={event.title}
            className="pointer-events-none absolute inset-0 z-0 h-full w-full object-contain drop-shadow-2xl sm:relative sm:inset-auto sm:h-auto sm:w-auto sm:min-w-0 sm:max-h-96"
          />
        )}
        
        <div className="absolute inset-0 bg-black bg-opacity-40" />
        
        <div className="relative mx-auto flex w-full min-w-0 max-w-7xl items-center px-6 pb-8 pt-24 sm:w-auto">
          <div className="text-white">
            <button
              type="button"
              onClick={() => window.history.state?.idx > 0 ? navigate(-1) : navigate('/events')}
              className="flex items-center gap-2 text-white/80 hover:text-white mb-6 transition-colors"
            >
              <ArrowLeft size={20} />
              Back
            </button>
            
            <div className="flex flex-wrap items-center gap-4 mb-4">
              <span className={`px-3 py-1 rounded-full text-sm font-medium ${eventStatus.color}`}>
                {eventStatus.status}
              </span>
              <span className="bg-white/20 text-white px-3 py-1 rounded-full text-sm font-medium">
                {event.category}
              </span>
              {event.featured && (
                <span className="bg-yellow-400 text-yellow-900 px-3 py-1 rounded-full text-sm font-medium">
                  Featured
                </span>
              )}
            </div>
            
            <h1 className="text-4xl md:text-5xl font-bold mb-4">{typeof event.title === 'string' && event.title.trim() ? event.title : 'Untitled event'}</h1>
            <p className="text-xl md:text-2xl text-white/90 max-w-3xl">{event.shortDescription}</p>
            
            <div className="flex flex-wrap items-center gap-6 mt-8">
              <button
                type="button"
                onClick={handleShare}
                className="flex items-center gap-2 bg-white/20 text-white px-4 py-2 rounded-lg hover:bg-white/30 transition-colors"
              >
                <Share2 size={18} />
                Share
              </button>
              
              <div className="flex items-center gap-2 text-white/80">
                <Eye size={18} />
                <span>{registered} interested</span>
              </div>
            </div>
            <div role="status" className="text-sm text-white">
              {copyStatus?.source === 'share' && copyStatus.message}
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-6 py-12">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-12">
          {/* Main Content */}
          <div className="min-w-0 lg:col-span-2 space-y-8">
            {/* Event Details */}
            <div className="bg-white rounded-lg shadow-sm p-5 sm:p-8">
              <h2 className="text-2xl font-bold text-gray-900 mb-6">Event Details</h2>
              
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
                <div className="flex items-center gap-3">
                  <Calendar className="text-blue-600" size={20} />
                  <div>
                    <p className="font-medium text-gray-900">Date</p>
                    <p className="text-gray-600">{formatDate(eventStartDate)}</p>
                  </div>
                </div>
                
                <div className="flex items-center gap-3">
                  <Clock className="text-blue-600" size={20} />
                  <div>
                    <p className="font-medium text-gray-900">Time</p>
                    <p className="text-gray-600">
                      {event.time || formatTime(eventStartDate)}
                      {eventEndDate ? ` - ${formatTime(eventEndDate)}` : ''}
                    </p>
                  </div>
                </div>
                
                <div className="flex items-center gap-3">
                  <MapPin className="text-blue-600" size={20} />
                  <div>
                    <p className="font-medium text-gray-900">Location</p>
                    <p className="text-gray-600">{event.location}</p>
                    {event.venue && event.venue !== event.location && <p className="text-gray-500 text-sm">{event.venue}</p>}
                  </div>
                </div>
                
                <div className="flex items-center gap-3">
                  <Users className="text-blue-600" size={20} />
                  <div>
                    <p className="font-medium text-gray-900">Participants</p>
                    <p className="text-gray-600">
                      {registered} registered
                      {event.maxParticipants > 0 && ` / ${event.maxParticipants} max`}
                    </p>
                  </div>
                </div>
                
                {event.registrationFee > 0 && (
                  <div className="flex items-center gap-3">
                    <DollarSign className="text-blue-600" size={20} />
                    <div>
                      <p className="font-medium text-gray-900">Registration Fee</p>
                      <p className="text-gray-600">₹{event.registrationFee}</p>
                    </div>
                  </div>
                )}
              </div>
              
              <div className="prose max-w-none">
                <h3 className="text-lg font-semibold text-gray-900 mb-3">About This Event</h3>
                <div className="text-gray-700 whitespace-pre-wrap">{event.fullDescription || 'More details will be announced.'}</div>
              </div>
            </div>

            {/* Speakers */}
            {speakers.length > 0 && (
              <div className="bg-white rounded-lg shadow-sm p-5 sm:p-8">
                <h3 className="text-2xl font-bold text-gray-900 mb-6">Speakers</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {speakers.map((speaker, index) => (
                    <div key={index} className="flex items-center gap-3 p-4 bg-gray-50 rounded-lg">
                      <User className="shrink-0 text-gray-400" size={24} />
                      <span className="font-medium text-gray-900">{speaker}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Event Photos */}
            {photos.length > 0 && (
              <div className="bg-white rounded-lg shadow-sm p-5 sm:p-8">
                <h3 className="text-2xl font-bold text-gray-900 mb-6 flex items-center gap-2">
                  <Camera size={24} />
                  Event Photos
                </h3>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                  {photos.map((photo, index) => (
                    <button key={`${index}-${photo}`} type="button" aria-label={`View event photo ${index + 1}`}
                      className="relative grid h-40 min-w-0 place-items-center overflow-hidden rounded-lg bg-gray-100 text-sm text-gray-600 hover:opacity-90 transition-opacity"
                      onClick={() => setSelectedPhotoIndex(index)}>
                      <span className="px-2">Photo unavailable</span>
                      <img src={photo} alt={`Event photo ${index + 1}`} loading="lazy" decoding="async"
                        className="absolute inset-0 h-full w-full bg-gray-100 object-cover"
                        onError={(error) => { error.currentTarget.hidden = true; }} />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Tags */}
            {tags.length > 0 && (
              <div className="bg-white rounded-lg shadow-sm p-5 sm:p-8">
                <h3 className="text-2xl font-bold text-gray-900 mb-6">Tags</h3>
                <div className="flex flex-wrap gap-2">
                  {tags.map((tag, index) => (
                    <span
                      key={index}
                      className="flex max-w-full min-w-0 items-center gap-1 bg-blue-100 text-blue-800 px-3 py-1 rounded-full text-sm"
                    >
                      <Tag className="shrink-0" size={14} />
                      <span className="min-w-0">{tag}</span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Sidebar */}
          <div className="min-w-0 space-y-6">
            {/* Registration Card */}
            <div className="bg-white rounded-lg shadow-sm p-6 lg:sticky lg:top-24">
              <div className="text-center mb-6">
                <div className="text-3xl font-bold text-gray-900 mb-2">
                  {event.registrationFee > 0 ? `₹${event.registrationFee}` : 'Free'}
                </div>
                <div className="text-gray-600">
                  Registration {event.isFull ? 'Full' : isOpen ? 'Open' : 'Closed'}
                </div>
              </div>

              {isOpen && (
                <a
                  href={registrationHref}
                  target={isHosted ? undefined : '_blank'}
                  rel={isHosted ? undefined : 'noopener noreferrer'}
                  className="w-full block text-center bg-blue-600 text-white py-3 px-4 rounded-lg hover:bg-blue-700 transition-colors font-medium mb-3"
                >
                  Register Now
                </a>
              )}

              {event.isFull && (
                <div className="w-full bg-red-100 text-red-800 py-3 px-4 rounded-lg text-center font-medium mb-3">
                  Event Full
                </div>
              )}

              {externalHref ? (
                <a
                  href={externalHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full block text-center bg-gray-900 text-white py-3 px-4 rounded-lg hover:bg-black transition-colors font-medium mb-3"
                >
                  View More
                </a>
              ) : null}

              <button
                type="button"
                onClick={() => copyEventLink('details')}
                className="w-full border border-slate-200 bg-white text-slate-800 py-3 px-4 rounded-lg hover:bg-slate-50 transition-colors font-medium mb-3"
              >
                Copy Event Link
              </button>
              <div role="status" className="text-sm text-center text-slate-600">
                {copyStatus?.source === 'details' && <p className="mb-3">{copyStatus.message}</p>}
              </div>

              {hasCalendarData ? (
                <a
                  href={calendarHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full block text-center bg-green-600 text-white py-3 px-4 rounded-lg hover:bg-green-700 transition-colors font-medium"
                >
                  Add to Calendar
                </a>
              ) : null}

              {event.registrationDeadline ? <div className="mt-6 pt-6 border-t">
                <div className="flex items-center justify-between text-sm text-gray-600 mb-2">
                  <span>Registration Deadline</span>
                </div>
                <div className="text-gray-900 font-medium">
                  {formatDate(event.registrationDeadline)}
                </div>
              </div> : null}

              {event.maxParticipants > 0 && (
                <div className="mt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-gray-600 mb-2">
                    <span>Availability</span>
                    <span>{Math.max(0, event.maxParticipants - registered)} spots left</span>
                  </div>
                  <div className="w-full bg-gray-200 rounded-full h-2">
                    <div 
                      className="bg-blue-600 h-2 rounded-full transition-all duration-300"
                      style={{ 
                        width: `${Math.min((registered / event.maxParticipants) * 100, 100)}%`
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Coordinators */}
            {coordinatorNames.length > 0 && (
              <div className="bg-white rounded-lg shadow-sm p-6">
                <h3 className="text-lg font-semibold text-gray-900 mb-4">Event Coordinators</h3>
                <ul className="space-y-3">
                  {coordinatorNames.map(name => (
                    <li key={name} className="flex items-center gap-3 text-gray-900">
                      <User aria-hidden="true" className="shrink-0 text-gray-400" size={18} /> <span className="min-w-0">{name}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Event Statistics */}
            <div className="bg-white rounded-lg shadow-sm p-6">
              <h3 className="text-lg font-semibold text-gray-900 mb-4">Event Stats</h3>
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-gray-600">Registrations</span>
                  <span className="min-w-0 text-right font-medium text-gray-900">{registered}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-gray-600">Category</span>
                  <span className="min-w-0 text-right font-medium text-gray-900">{event.category}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-gray-600">Status</span>
                  <span className={`px-2 py-1 rounded-full text-xs font-medium ${eventStatus.color}`}>
                    {eventStatus.status}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Photo Viewer Modal */}
      {selectedPhotoIndex !== null && <PhotoViewer photos={photos} index={selectedPhotoIndex}
        onChange={setSelectedPhotoIndex} onClose={() => setSelectedPhotoIndex(null)} />}
    </div>
  );
}

function PhotoViewer({ photos, index, onChange, onClose }) {
  const ref = useRef(null);
  const [failedSrc, setFailedSrc] = useState(null);
  const src = photos[index];
  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    const overflow = document.documentElement.style.overflow;
    dialog.showModal();
    document.documentElement.style.overflow = 'hidden';
    return () => {
      dialog.close();
      document.documentElement.style.overflow = overflow;
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  return <dialog ref={ref} aria-label="Event photo viewer"
    className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none bg-black/90 p-4 text-white open:grid open:place-items-center"
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <button type="button" aria-label="Close photo viewer" onClick={onClose}
      className="absolute right-4 top-4 p-2 text-white hover:text-gray-300">
      <X size={28} aria-hidden="true" />
    </button>
    <div className="flex w-full max-w-4xl min-w-0 flex-col items-center gap-3">
      {src && failedSrc !== src
        ? <img key={src} src={src} alt={`Event photo ${index + 1}`} onError={() => setFailedSrc(src)}
          className="max-h-[calc(100dvh_-_8rem)] max-w-full rounded-lg object-contain" />
        : <p role="status" className="p-6 text-center">This photo could not be loaded.</p>}
      <div className="flex flex-wrap justify-center gap-2">
        <button type="button" onClick={() => onChange(index - 1)} disabled={index === 0}
          className="rounded-lg bg-white/20 px-3 py-2 hover:bg-white/30 disabled:opacity-50">Previous</button>
        <button type="button" onClick={() => onChange(index + 1)} disabled={index === photos.length - 1}
          className="rounded-lg bg-white/20 px-3 py-2 hover:bg-white/30 disabled:opacity-50">Next</button>
      </div>
    </div>
  </dialog>;
}

export default function EventPage() {
  const { id } = useParams();
  return <EventDetail key={id} id={id} />;
}
