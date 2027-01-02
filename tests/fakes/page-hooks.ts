// Just enough of React's hooks to run one part of a page without a window: its state, refs and effects, and the
// elements it returns. The parts inside it aren't drawn. In a test:
//   vi.mock('react', async (real) => ({ ...(await real<object>()), ...(await import('../fakes/page-hooks')).hooks }));

interface Slot {
  value?: unknown;
  deps?: readonly unknown[];
  cleanup?: (() => void) | void;
}

class Part {
  readonly slots: Slot[] = [];
  at = 0;
  effects: (() => void)[] = [];
  dirty = false;

  slot(first: () => Slot): Slot {
    return (this.slots[this.at++] ??= first());
  }
}

let part: Part | null = null;
const now = (): Part => {
  if (!part) throw new Error('A hook outside a part being drawn.');
  return part;
};
const same = (a: readonly unknown[] | undefined, b: readonly unknown[] | undefined) =>
  a !== undefined && b !== undefined && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));

function useState<T>(first: T | (() => T)): [T, (to: T | ((was: T) => T)) => void] {
  const p = now();
  const s = p.slot(() => ({ value: typeof first === 'function' ? (first as () => T)() : first }));
  const set = (to: T | ((was: T) => T)) => {
    const next = typeof to === 'function' ? (to as (was: T) => T)(s.value as T) : to;
    if (Object.is(next, s.value)) return;
    s.value = next;
    p.dirty = true;
  };
  return [s.value as T, set];
}

function useMemo<T>(make: () => T, deps: readonly unknown[]): T {
  const s = now().slot(() => ({}));
  if (!same(s.deps, deps)) {
    s.value = make();
    s.deps = deps;
  }
  return s.value as T;
}

function useEffect(run: () => (() => void) | void, deps?: readonly unknown[]): void {
  const p = now();
  const s = p.slot(() => ({}));
  if (same(s.deps, deps)) return;
  s.deps = deps;
  p.effects.push(() => {
    s.cleanup?.();
    s.cleanup = run();
  });
}

function useSyncExternalStore<T>(subscribe: (changed: () => void) => () => void, get: () => T): T {
  const [, look] = useState(get);
  useEffect(() => subscribe(() => look(get)), [subscribe]);
  return get();
}

let nextId = 0;
export const hooks = {
  useId: () => now().slot(() => ({ value: 'page-hook-' + ++nextId })).value as string,
  useState,
  useMemo,
  useEffect,
  useLayoutEffect: useEffect,
  useSyncExternalStore,
  useRef: <T>(first: T) => now().slot(() => ({ value: { current: first } })).value as { current: T },
  useCallback: <T>(fn: T, deps: readonly unknown[]) => useMemo(() => fn, deps),
  useContext: <T>(ctx: unknown) => (ctx as { _currentValue: T })._currentValue,
};

/** Draws one part: `settle` after something happened, `props` to draw it again with others. */
export function draw<P extends object>(of: (props: P) => unknown, first: P) {
  const p = new Part();
  let props = first;
  let tree: unknown = null;
  const render = () => {
    for (let times = 0; times === 0 || p.dirty; times++) {
      if (times > 50) throw new Error('It never stops drawing.');
      p.dirty = false;
      p.at = 0;
      p.effects = [];
      part = p;
      try {
        tree = of(props);
      } finally {
        part = null;
      }
      for (const run of p.effects) run();
    }
  };
  const settle = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
    if (p.dirty) render();
  };
  render();
  return {
    settle,
    props: (more: Partial<P>) => {
      props = { ...props, ...more };
      render();
    },
    /** Takes it off the page. */
    close: () => {
      for (const s of p.slots) s.cleanup?.();
    },
    /** The props of the element with this test id, or of the first one a test picks; null when it isn't drawn. */
    find: (which: string | ((props: Record<string, unknown>) => boolean)) =>
      find(tree, typeof which === 'string' ? (e) => e['data-testid'] === which || e.testId === which : which),
  };
}

function find(
  node: unknown,
  which: (props: Record<string, unknown>) => boolean,
): (Record<string, unknown> & { onClick?(): void }) | null {
  if (Array.isArray(node)) {
    for (const n of node) {
      const f = find(n, which);
      if (f) return f;
    }
    return null;
  }
  const props = (node as { props?: Record<string, unknown> } | null)?.props;
  if (!props) return null;
  if (which(props)) return props;
  for (const key of PARTS) {
    const f = find(props[key], which);
    if (f) return f;
  }
  return null;
}

/** What the kit's components (src/ui) draw: their children, and what they are given beside them. */
const PARTS = ['title', 'label', 'subtitle', 'message', 'body', 'children', 'trailing', 'actions', 'action', 'footer'];

/** All the text inside an element, joined. */
export function words(node: unknown): string {
  if (Array.isArray(node)) return node.map(words).join('');
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  const of = node as { type?: unknown; props?: Record<string, unknown> } | null;
  // A title or a label on a plain element is no text on the page.
  if (typeof of?.type === 'string') return words(of.props?.children);
  const props = of?.props;
  return props ? PARTS.map((key) => words(props[key])).join('') : '';
}

/** Calls to a slow part of the app, answered when the test says, in any order. */
export function calls<T>() {
  const waiting: { answer(v: T): void; fail(e: Error): void }[] = [];
  return {
    call: () => new Promise<T>((answer, fail) => waiting.push({ answer, fail })),
    get count() {
      return waiting.length;
    },
    answer: (n: number, v: T) => waiting[n]!.answer(v),
    fail: (n: number, message: string) => waiting[n]!.fail(new Error(message)),
  };
}
