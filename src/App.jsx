import React, { useState, useEffect } from 'react';
import LandingNavbar from './components/website/LandingNavbar';
import Footer from './components/common/Footer';
import Hero from './components/website/Hero';
import SecurityPage from './components/website/SecurityPage';
import ProductsSection from './components/website/ProductsSection';
import HowItWorksSection from './components/website/HowItWorksSection';
import UseCasesSection from './components/website/UseCasesSection';
import BusinessLeadersSection from './components/website/BusinessLeadersSection';
import ControlSection from './components/website/ControlSection';
import BookDemoModal from './components/website/BookDemoModal';
import ErrorBoundary from './components/common/ErrorBoundary';
const DataXPoc = React.lazy(() => import('./components/poc/DataXPoc'));
const homeSections = new Set(['how-it-works', 'use-cases', 'for-leaders']);
const securitySections = new Set(['security-gateway', 'security-access', 'security-audit']);

function landingView() {
  if (typeof window === 'undefined') return { view: 'website' };
  const hash = window.location.hash.slice(1).toLowerCase();
  if (hash === 'security' || securitySections.has(hash)) return { view: 'security', section: securitySections.has(hash) ? hash : undefined };
  if (hash === 'website' || homeSections.has(hash)) return { view: 'website', section: homeSections.has(hash) ? hash : undefined };
  if (hash && hash !== '/') return { view: 'poc' };
  const studio = /poc|cleanflow|canvas|threads|studio/.test(window.location.pathname.toLowerCase());
  return { view: studio ? 'poc' : 'website' };
}

export default function App() {
  const [{ view: activeView, section }, setLocation] = useState(landingView);
  const [demoRequest, setDemoRequest] = useState(null);
  const onOpenDemo = () => setDemoRequest('demo');

  // Sync with URL hash and pathname
  useEffect(() => {
    const handleLocationChange = () => setLocation(landingView());

    handleLocationChange();
    window.addEventListener('hashchange', handleLocationChange);
    window.addEventListener('popstate', handleLocationChange);
    return () => {
      window.removeEventListener('hashchange', handleLocationChange);
      window.removeEventListener('popstate', handleLocationChange);
    };
  }, []);

  useEffect(() => {
    if (activeView === 'poc') return;
    if (section) {
      document.getElementById(section)?.scrollIntoView({ block: 'start', behavior: 'instant' });
    } else {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }, [activeView, section]);

  const handleViewChange = (view) => {
    window.location.hash = view === 'poc' ? '#poc' : '#website';
    setLocation(landingView());
    if (view === 'website') window.scrollTo({ top: 0, behavior: 'instant' });
  };

  return (
    <div className={`min-h-screen ${activeView !== 'poc' ? 'bg-[#0A0F1F] text-slate-100 selection:bg-blue-500/20 selection:text-blue-300' : 'bg-[#F8FAFC] text-slate-900 selection:bg-blue-500/20 selection:text-blue-700'} flex flex-col font-sans`}>
      {/* Universal Navbar (Only on website view) */}
      {activeView !== 'poc' && (
        <LandingNavbar 
          setActiveView={handleViewChange} 
          activeView={activeView}
          onOpenDemo={onOpenDemo}
        />
      )}

      <main className="flex-1">
        <ErrorBoundary>
          {activeView === 'poc' ? (
            <React.Suspense fallback={
              <div className="min-h-screen bg-[#0A0F1F] flex items-center justify-center">
                <div className="w-8 h-8 rounded-full border-2 border-blue-500 border-t-transparent animate-spin" />
              </div>
            }>
              <DataXPoc onBackToWebsite={() => handleViewChange('website')} />
            </React.Suspense>
          ) : activeView === 'security' ? (
            <SecurityPage activeSection={section} onRequestReview={() => setDemoRequest('security')} />
          ) : (
            <>
              <Hero
                onOpenDemo={onOpenDemo}
              />
              <ProductsSection 
                setActiveView={handleViewChange} 
                onOpenDemo={onOpenDemo}
              />
              <HowItWorksSection />
              <UseCasesSection onOpenDemo={onOpenDemo} />
              <BusinessLeadersSection />
              <ControlSection onOpenDemo={onOpenDemo} />
            </>
          )}
        </ErrorBoundary>
      </main>

      {/* Universal Footer (Only on website view) */}
      {activeView === 'website' && (
        <Footer setActiveView={handleViewChange} />
      )}

      {/* Enterprise Demo Modal */}
      <BookDemoModal 
        isOpen={Boolean(demoRequest)}
        securityReview={demoRequest === 'security'}
        onClose={() => setDemoRequest(null)}
      />
    </div>
  );
}
