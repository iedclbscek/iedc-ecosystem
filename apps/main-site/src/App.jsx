import { Component, lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Link, useLocation } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { AlertTriangle, ArrowLeft, Construction } from 'lucide-react';

// Components
import Navbar from './components/layout/Navbar';
import Footer from './components/layout/Footer';
import ScrollToTop from './components/ui/ScrollToTop';
import { PublicErrorState, RouteSkeleton } from './components/ui/PublicPageState';

// Pages
const HomePage = lazy(() => import('./pages/HomePage'));
const AboutPage = lazy(() => import('./pages/AboutPage'));
const EventsPage = lazy(() => import('./pages/EventsPage'));
const EventPage = lazy(() => import('./pages/EventPage'));
const TeamPage = lazy(() => import('./pages/TeamPage'));
const CommunitiesPage = lazy(() => import('./pages/CommunitiesPage'));
const CommunityPage = lazy(() => import('./pages/CommunityPage'));
const PublicFormPage = lazy(() => import('./pages/PublicFormPage'));
const MakerspacePage = lazy(() => import('./pages/MakerspacePage'));
const RegistrationPage = lazy(() => import('./pages/RegistrationPage'));
const ExecomProfilePage = lazy(() => import('./pages/ExecomProfilePage'));
const FirstYearRepresentativesPage = lazy(() => import('./pages/FirstYearRepresentativesPage'));
const SecondYearRepresentativesPage = lazy(() => import('./pages/SecondYearRepresentativesPage'));

class RouteErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="pt-20">
        <PublicErrorState
          title="Page unavailable"
          message="This page could not load. Retry to reload it, or use the navigation to open another page."
          onRetry={() => window.location.reload()}
        />
      </div>
    );
  }
}

// --- UPDATED PLACEHOLDER COMPONENT ---
const PlaceholderPage = ({ title, type = "404" }) => {
  return (
    <div className="min-h-[80vh] flex items-center justify-center px-6 bg-bg-main relative overflow-hidden">
      {/* Background Pattern */}
      <div className="absolute inset-0 opacity-[0.03] [background-image:linear-gradient(to_right,#000_1px,transparent_1px),linear-gradient(to_bottom,#000_1px,transparent_1px)] [background-size:20px_20px] pointer-events-none"></div>
      
      <div className="max-w-md w-full text-center p-6 sm:p-10 border-2 border-dashed border-gray-300 bg-white/50 backdrop-blur-sm [overflow-wrap:anywhere]">
        
        <div className="w-16 h-16 bg-gray-50 border border-gray-200 flex items-center justify-center mx-auto mb-6">
          {type === "404" ? (
            <AlertTriangle className="w-8 h-8 text-red-500" />
          ) : (
            <Construction className="w-8 h-8 text-yellow-500" />
          )}
        </div>

        <span className="font-mono text-xs font-bold text-gray-400 uppercase tracking-widest mb-2 block">
          ERROR_CODE: {type === "404" ? "404_NOT_FOUND" : "503_UNDER_CONSTRUCTION"}
        </span>

        <h1 className="text-4xl font-black text-text-dark mb-4 uppercase tracking-tighter leading-none">
          {title || "System Error"}
        </h1>
        
        <p className="text-text-light mb-8 font-medium leading-relaxed">
          The requested module has not been deployed yet or the signal path is broken. 
          Please re-route to the main dashboard.
        </p>

        <Link
          to="/"
          className="inline-flex items-center gap-2 px-4 sm:px-8 py-3 bg-text-dark text-white font-mono text-xs font-bold uppercase tracking-widest hover:bg-accent transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Return_Base
        </Link>
      </div>
    </div>
  );
};

// App router wrapper to access location
const AppContent = () => {
  const { pathname } = useLocation();
  const isMakerspace = /^\/makerspace\/?$/i.test(pathname);

  useEffect(() => {
    if (!/^\/forms(?:\/|$)/i.test(pathname)) return;
    const robots = document.createElement('meta');
    robots.name = 'robots';
    robots.content = 'noindex';
    const referrer = document.createElement('meta');
    referrer.name = 'referrer';
    referrer.content = 'no-referrer';
    document.head.append(robots, referrer);
    return () => {
      robots.remove();
      referrer.remove();
    };
  }, [pathname]);

  return (
    <div className="flex flex-col min-h-screen">
      {!isMakerspace && <Navbar />}
      <main data-scroll-surface className="flex-grow">
        <RouteErrorBoundary key={pathname}>
          <Suspense fallback={<RouteSkeleton />}>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/about" element={<AboutPage />} />
              <Route path="/events" element={<EventsPage />} />
              <Route path="/events/:id" element={<EventPage />} />
              <Route path="/team" element={<TeamPage />} />
              <Route path="/team/:id" element={<ExecomProfilePage />} />
              <Route path="/nexus" element={<CommunitiesPage />} />
              <Route path="/nexus/:id" element={<CommunityPage />} />
              <Route path="/forms/:slug" element={<PublicFormPage />} />
              <Route path="/forms/:slug/status/:token" element={<PublicFormPage />} />
              <Route path="/makerspace" element={<MakerspacePage />} />
              <Route path="/register" element={<RegistrationPage />} />
              <Route path="/first-year-representatives" element={<FirstYearRepresentativesPage />} />
              <Route path="/second-year-representatives" element={<SecondYearRepresentativesPage />} />
              <Route path="*" element={<PlaceholderPage title="Signal Lost" type="404" />} />
            </Routes>
          </Suspense>
        </RouteErrorBoundary>
      </main>
      {!isMakerspace && <Footer />}
    </div>
  );
};

function App() {
  return (
    <BrowserRouter>
      <ScrollToTop />
      <AppContent />
      <Toaster
        position="top-right"
        toastOptions={{
          duration: 4000,
          style: {
            background: '#1a1a1a', // Darker background for toasts
            color: '#fff',
            borderRadius: '0px', // Hard edges for venture theme
            border: '1px solid #333',
            fontFamily: 'monospace',
            fontSize: '12px'
          },
          success: {
            duration: 3000,
            theme: {
              primary: '#10b981', // Emerald green
            },
            iconTheme: {
              primary: '#10b981',
              secondary: '#fff',
            },
          },
          error: {
            duration: 4000,
            theme: {
              primary: '#ef4444',
            },
          },
        }}
      />
    </BrowserRouter>
  );
}

export default App;
