// First: on a phone, this puts window.switchboard in place before anything reads it.
import './remote/bridge';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import { App } from './App';
import { ProfilesProvider } from './public-ui/profilesStore';
import { RemoteGate } from './remote/RemoteGate';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <RemoteGate>
      <ProfilesProvider>
        <App />
      </ProfilesProvider>
    </RemoteGate>
  </StrictMode>,
);
