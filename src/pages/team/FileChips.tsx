import { useRedactor } from '../../recording';
import { Icon } from '../../ui';

/** The files that go along with a message, each with a button to take it out again. */
export function FileChips({ files, onRemove }: { files: readonly File[]; onRemove(index: number): void }) {
  const rec = useRedactor();
  if (!files.length) return null;
  return (
    <ul className="tu-files" aria-label="Files to send">
      {files.map((f, i) => {
        const name = f.name ? rec.path(f.name) : 'pasted image';
        return (
          <li key={`${f.name}:${i}`}>
            <Icon name={f.type.startsWith('image/') ? 'image' : 'file'} size={14} />
            <span>{name}</span>
            <button type="button" aria-label={`Remove ${name}`} title={`Remove ${name}`} onClick={() => onRemove(i)}>
              <Icon name="x" size={13} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
