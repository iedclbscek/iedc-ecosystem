import { Component, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './pages/makerspace-entry.css';
import '../../../shared/interaction-feedback.css';
import MakerspacePage from './pages/MakerspacePage';

class MakerspaceErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="makerspace-access">
        <section className="makerspace-card makerspace-flow">
          <h1>Makerspace unavailable</h1>
          <p>Reload the page to try again.</p>
          <button className="makerspace-button" type="button" onClick={() => window.location.reload()}>
            Reload page
          </button>
        </section>
      </div>
    );
  }
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <MakerspaceErrorBoundary>
      <MakerspacePage />
    </MakerspaceErrorBoundary>
  </StrictMode>,
);
