/** Said where a page's content would be when it couldn't be read, with a way to try again in place. */
export function LoadFailed({ what, onRetry }: { what: string; onRetry(): void }) {
  return (
    <div className="load-failed" role="alert" data-testid="load-failed">
      <span>Couldn&apos;t load {what}.</span>
      <button type="button" className="secondary small" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}
