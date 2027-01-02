import names from './names.json';
import sheet from './harbor.png';
import sounds from './interface.rblxpack.zip?url&inline';

function download() {
  const bytes = Uint8Array.from(atob(sounds.slice(sounds.indexOf(',') + 1)), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'kenney-interface.rblxpack.zip';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export default function StudioLibrary() {
  return (
    <section className="studio-library" aria-label="Asset library">
      <h2>Interface Sounds</h2>
      <p>100 sound effects by Kenney / CC0 1.0</p>
      <button className="btn primary" type="button" onClick={download}>
        Save free pack
      </button>
      <p>Unzip to use the OGG files directly, or import the ZIP under On this computer.</p>
      <h2>Harbor workshop</h2>
      <p>24 industrial props / Premium previews only. Models are in review.</p>
      <ul>
        {names.map((name, i) => (
          <li key={name}>
            <div
              aria-hidden="true"
              style={{
                backgroundImage: 'url(' + sheet + ')',
                backgroundPosition: (i % 6) * 20 + '% ' + (Math.floor(i / 6) * 100) / 3 + '%',
              }}
            />
            <span>{name}</span>
            <small>
              <svg
                width="14"
                height="14"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                aria-hidden="true"
              >
                <rect x="3" y="7" width="10" height="8" rx="2" />
                <path d="M5 7V5a3 3 0 0 1 6 0v2" />
              </svg>{' '}
              Locked
            </small>
          </li>
        ))}
      </ul>
    </section>
  );
}
