import { useEffect, useState, type ReactNode } from 'react';
import { isRemote, remoteKey } from './bridge';

/**
 * On a phone, Nightport shows only once the phone is paired. Without a key (or after its pairing
 * was removed on the PC) it says how to pair instead. In Nightport's window this is just children.
 */
export function RemoteGate({ children }: { children: ReactNode }) {
  const [paired, setPaired] = useState(() => !isRemote || remoteKey() !== null);
  useEffect(() => {
    if (!isRemote) return;
    const off = () => setPaired(false);
    window.addEventListener('nightport-unpaired', off);
    return () => window.removeEventListener('nightport-unpaired', off);
  }, []);
  if (paired) return <>{children}</>;
  return (
    <main className="remote-pair" data-testid="remote-pair">
      <h1>Nightport</h1>
      <p>This phone isn't paired with Nightport.</p>
      <p className="muted">
        On the PC, open Settings, Devices and phone, and choose Pair a phone under &quot;A phone&apos;s browser&quot;.
        Scan the code with this phone&apos;s camera.
      </p>
    </main>
  );
}
