// First: on a phone, this puts window.switchboard in place before anything reads it.
import './remote/bridge';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { installSelectAllArrows } from './selectAllArrows';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import { App } from './App';
import { QuickAskOverlay } from './components/QuickAskOverlay';
import { SnipOverlay } from './components/SnipOverlay';
import { ProfilesProvider } from './public-ui/profilesStore';
import { RemoteGate } from './remote/RemoteGate';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

const windowKind = new URLSearchParams(window.location.search).get('window');

installSelectAllArrows();

// A middle click on Windows starts "autoscroll" (a dot with arrows that the pointer sticks to
// until another click). Nothing here uses it, and it reads as the app being stuck, so it is off.
window.addEventListener(
  'mousedown',
  (e) => {
    if (e.button === 1) e.preventDefault();
  },
  { capture: true },
);

createRoot(root).render(
  <StrictMode>
    {windowKind === 'snip' ? (
      <SnipOverlay />
    ) : windowKind === 'quick-ask' ? (
      <ProfilesProvider>
        <QuickAskOverlay />
      </ProfilesProvider>
    ) : (
      <RemoteGate>
        <ProfilesProvider>
          <App />
        </ProfilesProvider>
      </RemoteGate>
    )}
  </StrictMode>,
);
