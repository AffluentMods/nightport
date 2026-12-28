import { Component, type ReactNode } from 'react';
import { Icon } from './Icon';

/**
 * A page that throws while it is drawn says so in its own place. Without this the whole window goes
 * empty: React takes everything away when nothing catches it. Another page (`page`) starts afresh.
 */
export class PageBoundary extends Component<
  { page?: string; whole?: boolean; children: ReactNode },
  { error: string | null }
> {
  override state = { error: null as string | null };

  static getDerivedStateFromError(e: unknown): { error: string } {
    return { error: (e instanceof Error ? e.message : String(e)) || 'No reason was given.' };
  }

  override componentDidUpdate(before: { page?: string }): void {
    if (this.state.error !== null && before.page !== this.props.page) this.setState({ error: null });
  }

  override render(): ReactNode {
    const { whole, children } = this.props;
    const { error } = this.state;
    if (error === null) return children;
    return (
      <section className={`page-broken${whole ? ' whole' : ''}`} role="alert" data-testid="page-broken">
        <Icon name="alert" size={22} />
        <h2>{whole ? "Nightport's window ran into a problem" : 'This page ran into a problem'}</h2>
        <p>
          {whole
            ? 'Your chats keep working. Loading the window again usually fixes it.'
            : 'The rest of Nightport works.'}
        </p>
        <p className="page-broken-why">{error}</p>
        <button type="button" onClick={() => (whole ? window.location.reload() : this.setState({ error: null }))}>
          {whole ? 'Load the window again' : 'Try again'}
        </button>
      </section>
    );
  }
}
