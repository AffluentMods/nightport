// First: on a phone, this puts window.switchboard in place before anything reads it.
import './remote/bridge';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { installSelectAllArrows } from './selectAllArrows';
import { runBootSplash } from './bootSplash';
import { installRendererPerfMonitor } from './perfMonitor';
import { RecordingProvider } from './recording';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import { App } from './App';
import { PageBoundary } from './components/PageBoundary';
import { QuickAskOverlay } from './components/QuickAskOverlay';
import { SnipOverlay } from './components/SnipOverlay';
import { ProfilesProvider } from './public-ui/profilesStore';
import { RemoteGate } from './remote/RemoteGate';
import './styles.css';
import './themes.css';
import './shell.css';
import './components/page-views.css';
import { initAppearance } from './theme';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

const windowKind = new URLSearchParams(window.location.search).get('window');

installSelectAllArrows();
if (windowKind !== 'snip' && windowKind !== 'quick-ask') installRendererPerfMonitor();
// The saved theme and density, before anything is drawn; only the main window has the title bar buttons.
initAppearance({ titleBar: windowKind !== 'snip' && windowKind !== 'quick-ask' });
// The splash is for the main window: an overlay window opens over my screen and has none.
runBootSplash(root, { skip: windowKind === 'snip' || windowKind === 'quick-ask' });

// A middle click turns Chromium's autoscroll on and the next click turns it off. Nothing here
// blocks it.

createRoot(root).render(
  <StrictMode>
    {windowKind === 'snip' ? (
      <SnipOverlay />
    ) : windowKind === 'quick-ask' ? (
      <ProfilesProvider>
        <RecordingProvider>
          <QuickAskOverlay />
        </RecordingProvider>
      </ProfilesProvider>
    ) : (
      <PageBoundary whole>
        <RemoteGate>
          <ProfilesProvider>
            <RecordingProvider>
              <App />
            </RecordingProvider>
          </ProfilesProvider>
        </RemoteGate>
      </PageBoundary>
    )}
  </StrictMode>,
);
