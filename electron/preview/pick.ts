// Runs inside the page, in a world of its own (the page's scripts can't see or change it), to point at a part.
// It answers with words about that part, or null when I stopped. Mouse, or Tab, Shift+Tab, Enter and Escape.
// Kept as text: it is never part of Nightport's own code.

export const PICK = String.raw`(() => {
  if (window.__npPick) window.__npPick(null);
  return new Promise((done) => {
    const host = document.createElement('div');
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none';
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;display:none;box-sizing:border-box;border:2px solid #2f6fed;background:rgba(47,111,237,.16);border-radius:3px';
    const root = host.attachShadow({ mode: 'closed' });
    root.append(box);
    document.documentElement.append(host);
    let at = null;
    const show = (el) => {
      at = el;
      if (!el) { box.style.display = 'none'; return; }
      const r = el.getBoundingClientRect();
      box.style.display = 'block';
      box.style.left = r.left + 'px'; box.style.top = r.top + 'px';
      box.style.width = r.width + 'px'; box.style.height = r.height + 'px';
    };
    // Never what somebody typed into a field: only what the page calls it.
    const words = (el) => {
      const label = el.labels && el.labels[0] ? el.labels[0].innerText : '';
      const text = /^(input|textarea|select)$/.test(el.localName) ? '' : (el.innerText || '').trim();
      return (el.getAttribute('aria-label') || label || el.getAttribute('alt') || el.getAttribute('placeholder') || text || el.title || '').slice(0, 300);
    };
    const step = (el) => {
      let s = el.localName;
      if (el.id) return s + '#' + el.id;
      const c = [...el.classList].slice(0, 2).join('.');
      if (c) s += '.' + c;
      const same = el.parentElement ? [...el.parentElement.children].filter((e) => e.localName === el.localName) : [];
      if (same.length > 1) s += ':nth-of-type(' + (same.indexOf(el) + 1) + ')';
      return s;
    };
    const about = (el) => {
      const steps = [];
      for (let e = el; e && e !== document.documentElement && steps.length < 6; e = e.parentElement) {
        if (e !== document.body || e === el) steps.unshift(step(e));
        if (e.id) break;
      }
      let heading = '';
      for (let e = el; e && !heading; e = e.parentElement) {
        for (let b = e.previousElementSibling; b && !heading; b = b.previousElementSibling) {
          const h = /^h[1-6]$/.test(b.localName) ? b : b.querySelector('h1,h2,h3,h4,h5,h6');
          if (h) heading = (h.innerText || '').trim().slice(0, 200);
        }
      }
      const r = el.getBoundingClientRect();
      return {
        tag: el.localName, role: el.getAttribute('role') || '', type: el.getAttribute('type') || '',
        text: words(el), heading, place: steps.join(' > '),
        width: r.width, height: r.height, page: location.pathname,
      };
    };
    const parts = () => [...document.querySelectorAll('body *')].filter((e) => {
      if (/^(script|style|br|hr|path|template)$/.test(e.localName)) return false;
      const r = e.getBoundingClientRect();
      return r.width > 3 && r.height > 3 && (e.childElementCount === 0 || /^(a|button|section|header|footer|nav|main|article|form|li|table|svg)$/.test(e.localName));
    });
    const under = (e) => {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      return el && el !== host ? el : null;
    };
    const stop = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
    const on = [
      ['mousemove', (e) => show(under(e))],
      ['mousedown', stop], ['mouseup', stop], ['pointerdown', stop], ['pointerup', stop], ['touchstart', stop],
      ['click', (e) => { stop(e); const el = under(e); if (el) end(about(el)); }],
      ['scroll', () => show(at)],
      ['keydown', (e) => {
        stop(e);
        if (e.key === 'Escape') return end(null);
        if (e.key === 'Enter' && at) return end(about(at));
        if (e.key !== 'Tab' && !/^Arrow/.test(e.key)) return;
        const all = parts();
        if (!all.length) return;
        const back = e.shiftKey || e.key === 'ArrowUp' || e.key === 'ArrowLeft';
        const n = all.indexOf(at);
        const next = all[n < 0 ? (back ? all.length - 1 : 0) : (n + (back ? -1 : 1) + all.length) % all.length];
        next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        show(next);
      }],
    ];
    function end(answer) {
      for (const [n, f] of on) window.removeEventListener(n, f, true);
      host.remove();
      delete window.__npPick;
      done(answer);
    }
    for (const [n, f] of on) window.addEventListener(n, f, { capture: true, passive: false });
    window.__npPick = end;
  });
})()`;

export const STOP_PICK = 'window.__npPick && window.__npPick(null), undefined';
