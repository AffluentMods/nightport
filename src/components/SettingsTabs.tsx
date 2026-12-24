// The tab bar under a Settings page's title: one tab for each group on the page (their own titles),
// so a long page is one click from any part. A tab scrolls to its group; the tab of the group in
// view is the current one. Built from what the page shows, so it never lists a group that isn't there.
import { useEffect, useState, type RefObject } from 'react';

interface Tab {
  key: string;
  label: string;
  el: HTMLElement;
}

export function SettingsTabs({
  body,
  scroller,
  page,
}: {
  /** The page's body: its groups are read from here. */
  body: RefObject<HTMLElement | null>;
  /** What scrolls (the content column). */
  scroller: RefObject<HTMLElement | null>;
  /** Which page: the tabs are read again when it changes. */
  page: string;
}) {
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [current, setCurrent] = useState(0);

  // The groups, read once the page has drawn and again whenever it changes (a group can appear late).
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const read = () => {
      const heads = [...el.querySelectorAll<HTMLElement>('.set-group > .set-group-head h3')];
      const next = heads.map((h, i) => ({
        key: `${i}:${h.textContent ?? ''}`,
        label: h.textContent ?? '',
        el: h.closest<HTMLElement>('.set-group') ?? h,
      }));
      setTabs((cur) =>
        cur.length === next.length && cur.every((t, i) => t.key === next[i]!.key && t.el === next[i]!.el) ? cur : next,
      );
    };
    read();
    const watch = new MutationObserver(read);
    watch.observe(el, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [body, page]);

  // How tall the sticky title is (it grows when the tabs wrap), so a jump lands just below it.
  useEffect(() => {
    const sc = scroller.current;
    const head = sc?.querySelector<HTMLElement>('.settings-page-head.sticky');
    if (!sc || !head) return;
    const set = () => sc.style.setProperty('--settings-head-h', `${Math.round(head.getBoundingClientRect().height)}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(head);
    return () => ro.disconnect();
  }, [scroller, page, tabs]);

  // The current tab: the last group whose top has scrolled past the top of the content.
  useEffect(() => {
    const sc = scroller.current;
    if (!sc || tabs.length < 2) return;
    const onScroll = () => {
      // Just below the sticky title, where a tab's jump puts its group (settings-layout.css).
      const head = sc.querySelector<HTMLElement>('.settings-page-head.sticky');
      const top = (head?.getBoundingClientRect().bottom ?? sc.getBoundingClientRect().top + 150) + 24;
      let at = 0;
      tabs.forEach((t, i) => {
        if (t.el.getBoundingClientRect().top <= top) at = i;
      });
      // At the very bottom, the last group is the one being read.
      if (sc.scrollTop > 0 && sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 4) at = tabs.length - 1;
      setCurrent(at);
    };
    onScroll();
    sc.addEventListener('scroll', onScroll, { passive: true });
    return () => sc.removeEventListener('scroll', onScroll);
  }, [scroller, tabs]);

  if (tabs.length < 2) return null;
  return (
    <div className="settings-tabs" role="tablist" aria-label="Parts of this page" data-testid="settings-tabs">
      {tabs.map((t, i) => (
        <button
          key={t.key}
          type="button"
          role="tab"
          aria-selected={i === current}
          className={i === current ? 'on' : ''}
          onClick={() => {
            setCurrent(i);
            t.el.scrollIntoView({ block: 'start', behavior: 'instant' });
          }}
          data-testid={`settings-tab-${i}`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
