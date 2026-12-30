// What Nightport's extension does inside a page: reads it, finds things on it, and acts on what it
// numbered. It runs in the extension's own world, where the page can't see or change it, and only when
// background.js asks. It never reads cookies, storage or a password field, and never types a password.
'use strict';
(() => {
  // Kept in step with manifest.json (a test checks): a page that still has an older one gets this one.
  const VERSION = '1.7.4';
  if (globalThis.__nightport && globalThis.__nightport.v === VERSION) return;

  const MOST = 400;
  const TEXT_MAX = 30000;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) =>
    String(s || '')
      .replace(/[\u200b\u2060\ufeff]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  const attr = (el, name) => (el.getAttribute ? el.getAttribute(name) : null) || '';

  // ---- Walking the page, shadow roots included (closed ones too: Google's own controls use them) ----

  const shadowOf = (el) => {
    if (el.shadowRoot) return el.shadowRoot;
    if (!el.localName || !el.localName.includes('-')) return null;
    try {
      return chrome.dom.openOrClosedShadowRoot(el);
    } catch {
      return null;
    }
  };
  /** The element around this one as it's drawn: through the slot it's put in, and out of shadow roots. */
  const up = (el) => el.assignedSlot || el.parentElement || (el.getRootNode && el.getRootNode().host) || null;
  const within = (outer, inner) => {
    for (let n = inner; n; n = up(n)) if (n === outer) return true;
    return false;
  };
  const closestUp = (el, sel) => {
    for (let n = el; n; n = up(n)) if (n.matches && n.matches(sel)) return n;
    return null;
  };
  /** Every element in page order; `visit` returns true to stop. */
  const walk = (root, visit, depth = 0) => {
    if (!root || depth > 10) return false;
    for (const el of root.querySelectorAll('*')) {
      if (visit(el)) return true;
      const inner = shadowOf(el);
      if (inner && walk(inner, visit, depth + 1)) return true;
    }
    return false;
  };
  const all = (root, sel) => {
    const out = [];
    walk(root, (el) => {
      if (el.matches(sel)) out.push(el);
      return false;
    });
    return out;
  };
  const active = () => {
    let el = document.activeElement || document.body;
    for (let s = el && shadowOf(el); s && s.activeElement; s = shadowOf(el)) el = s.activeElement;
    return el;
  };
  /** The innermost element at a point of the window. */
  const at = (x, y) => {
    let el = document.elementFromPoint(x, y);
    for (let s = el && shadowOf(el); s; s = shadowOf(el)) {
      const inner = s.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  };

  // ---- What's on it: where things show, what they are, what they're called ----

  const union = (rects) => {
    if (!rects.length) return null;
    const left = Math.min(...rects.map((r) => r.left));
    const top = Math.min(...rects.map((r) => r.top));
    const right = Math.max(...rects.map((r) => r.right));
    const bottom = Math.max(...rects.map((r) => r.bottom));
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  };
  /** Where an element shows; null when it doesn't. One with no size of its own has its content's. */
  const boxOf = (el, depth = 0) => {
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0') return null;
    if (s.display !== 'contents' && el.checkVisibility && !el.checkVisibility()) return null;
    const r = el.getBoundingClientRect();
    if (r.width > 2 && r.height > 2) return r;
    if (depth > 3) return null;
    const kids = [...((shadowOf(el) || el).children || []), ...(shadowOf(el) ? el.children : [])].slice(0, 20);
    return union(kids.map((k) => boxOf(k, depth + 1)).filter(Boolean)) || (r.width > 0 && r.height > 0 ? r : null);
  };
  const inView = (r) => r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;

  const isTickInput = (el) => el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio');
  const isFile = (el) => el.tagName === 'INPUT' && el.type === 'file';
  const TICKS = ['checkbox', 'radio', 'switch', 'menuitemcheckbox', 'menuitemradio'];
  /** What a site's own element is when only its name says so (<md-radio>), with no real control inside. */
  const implied = (el) => {
    const kind = /-(radio|checkbox|switch)$/.exec(el.localName || '');
    if (!kind || attr(el, 'role')) return '';
    const real = 'input,button,[role]';
    const inner = shadowOf(el);
    return el.querySelector(real) || (inner && inner.querySelector(real)) ? '' : kind[1];
  };
  const isTick = (el) => isTickInput(el) || TICKS.includes(attr(el, 'role') || implied(el));
  const ticked = (el) => {
    if (isTickInput(el)) return el.checked;
    if (el.hasAttribute('aria-checked')) return attr(el, 'aria-checked') === 'true';
    const inner = shadowOf(el);
    const real = (inner || el).querySelector('input[type=checkbox],input[type=radio]');
    if (real) return real.checked;
    try {
      if (el.matches(':state(checked)')) return true;
    } catch {
      // A browser that doesn't know :state yet.
    }
    return inner ? Boolean(inner.querySelector('.checked,.selected')) : el.hasAttribute('checked');
  };
  /**
   * Where it can be seen. A styled checkbox, radio, list or file field hides the real control (see
   * through, 1px, not shown at all) and draws its own: that one is judged by its label or what's around it.
   */
  const seenBox = (el) => {
    const own = boxOf(el);
    if (own && own.width > 2 && own.height > 2) return own;
    if (!isTickInput(el) && el.tagName !== 'SELECT' && !isFile(el)) return own;
    for (const l of el.labels || []) {
      const b = boxOf(l);
      if (b) return b;
    }
    let p = up(el);
    for (let i = 0; i < 5 && p && p !== document.body; i++, p = up(p)) {
      const b = boxOf(p);
      if (b) return b;
    }
    return null;
  };

  /** A picture drawn from a word by an icon font ("radio_button_unchecked"): not something it says. */
  const isIcon = (el) => {
    const t = norm(el.textContent);
    if (!/^[a-z0-9]+(_[a-z0-9]+)*$/.test(t) || el.children.length) return false;
    return (
      attr(el, 'aria-hidden') === 'true' || /icon|symbol/i.test(getComputedStyle(el).fontFamily) || t.includes('_')
    );
  };
  /** Words put into it through slots, as in a site's own <x-option>German</x-option>. */
  const slotText = (node) =>
    norm(
      [...node.querySelectorAll('slot')]
        .flatMap((s) => s.assignedNodes({ flatten: true }))
        .map((n) => (n.nodeType === Node.ELEMENT_NODE ? n.innerText : n.textContent))
        .join(' '),
    );
  /** What an element says, without a list's options or icon words, and with its parts kept apart. */
  const labelText = (node) => {
    if (!node) return '';
    const whole = norm(node.innerText || node.textContent);
    if (!node.querySelectorAll) return whole;
    if (!whole) return slotText(node);
    const parts = [...node.querySelectorAll('*')].slice(0, 200);
    if (!parts.some((e) => e.tagName === 'SELECT' || e.localName.includes('-') || (!e.children.length && isIcon(e))))
      return whole;
    const bits = [];
    const tw = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let t = tw.nextNode(); t && bits.length < 100; t = tw.nextNode()) {
      const p = t.parentElement;
      if (!p || p.closest('select,script,style') || !norm(t.textContent) || (p !== node && isIcon(p))) continue;
      if (getComputedStyle(p).display !== 'contents' && p.checkVisibility && !p.checkVisibility()) continue;
      bits.push(norm(t.textContent));
    }
    return bits.join(' ') || whole;
  };
  const byId = (el, ids) =>
    ids
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => {
        const root = el.getRootNode && el.getRootNode();
        return (root && root.getElementById ? root.getElementById(id) : null) || document.getElementById(id);
      })
      .filter(Boolean);
  const labelledBy = (el) => norm(byId(el, attr(el, 'aria-labelledby')).map(labelText).filter(Boolean).join(' '));
  /** What a field is for: its label, or for a box to tick or a file field, the row or words beside it. */
  const fieldLabel = (el) => {
    const said = labelledBy(el) || labelText((el.labels && el.labels[0]) || closestUp(el, 'label'));
    if (said || !(isTick(el) || isFile(el))) return said;
    const row = closestUp(el, 'tr,[role=row],li');
    if (row && labelText(row)) return labelText(row);
    let p = up(el);
    for (let i = 0; i < 5 && p && p !== document.body; i++, p = up(p)) {
      const t = labelText(p);
      if (t) return t.length <= 160 ? t : '';
    }
    return '';
  };
  const picture = (el) => {
    const i = el.querySelector && el.querySelector('img[alt],svg title,[aria-label]');
    return i ? attr(i, 'alt') || attr(i, 'aria-label') || i.textContent : '';
  };
  const BUTTONS = ['submit', 'button', 'reset', 'image'];
  const roleOf = (el) => {
    const said = attr(el, 'role') || implied(el);
    if (said) return said;
    if (el.tagName === 'INPUT') {
      if (isTickInput(el)) return el.type;
      if (isFile(el)) return 'file field';
      if (el.type === 'range') return 'slider';
      return BUTTONS.includes(el.type) ? 'button' : 'field';
    }
    const known = {
      A: 'link',
      BUTTON: 'button',
      TEXTAREA: 'field',
      SELECT: 'list',
      SUMMARY: 'button',
      CANVAS: 'drawing',
      IMG: 'picture',
      svg: 'picture',
      VIDEO: 'video',
    }[el.tagName];
    return known || (el.isContentEditable ? 'field' : 'element');
  };
  const nameOf = (el) => {
    const said = attr(el, 'aria-label');
    if (said) return said;
    if (el.tagName === 'SELECT')
      return (
        fieldLabel(el) || attr(el, 'title') || (el.options[0] ? el.options[0].text.trim() : '') || attr(el, 'name')
      );
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      if (BUTTONS.includes(el.type)) return el.value || attr(el, 'alt') || attr(el, 'title') || el.type;
      return (
        fieldLabel(el) ||
        attr(el, 'placeholder') ||
        attr(el, 'title') ||
        (el.tagName === 'INPUT' && el.type !== 'password' && !isTick(el) && !isFile(el) ? el.value : '') ||
        attr(el, 'name')
      );
    }
    return (
      labelledBy(el) ||
      labelText(el) ||
      (isTick(el) ? fieldLabel(el) : '') ||
      attr(el, 'placeholder') ||
      attr(el, 'title') ||
      attr(el, 'alt') ||
      picture(el)
    );
  };
  /** How Nightport's card and its checks name an element: what it is and what it says. */
  const labelOf = (el) => `${roleOf(el)} "${norm(nameOf(el)).slice(0, 80)}"`;

  const selectedText = (el) => (el.selectedOptions && el.selectedOptions[0] ? norm(el.selectedOptions[0].text) : '');
  const statesOf = (el) => {
    const out = [];
    const name = norm(nameOf(el));
    if (el.tagName === 'SELECT') {
      const cur = [...(el.selectedOptions || [])].map((o) => o.text.trim()).filter(Boolean);
      out.push(`selected: "${cur.join(', ').slice(0, 80)}"`);
      const options = [...el.options].filter((o) => !o.hidden);
      const some = options.slice(0, 12).map((o) => `${o.text.trim() || '(blank)'}${o.disabled ? ' [disabled]' : ''}`);
      if (some.length)
        out.push(`options: ${some.join(', ')}${options.length > 12 ? `, ... (+${options.length - 12} more)` : ''}`);
    } else if (isTick(el)) {
      out.push(ticked(el) ? 'ticked' : 'not ticked');
      const group = roleOf(el).includes('radio') ? closestUp(up(el) || el, '[role=radiogroup],fieldset') : null;
      const legend = group && group.querySelector('legend');
      const of = group ? attr(group, 'aria-label') || labelledBy(group) || (legend ? labelText(legend) : '') : '';
      if (of) out.push(`for "${norm(of).slice(0, 60)}"`);
    } else if (isFile(el)) {
      if (el.accept) out.push(`takes ${el.accept.slice(0, 80)}`);
      out.push(el.multiple ? 'several files' : 'one file');
      if (el.files && el.files.length) out.push(`has ${[...el.files].map((f) => f.name).join(', ')}`);
    } else if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      if (el.type === 'password') out.push('password');
      else if (!BUTTONS.includes(el.type)) {
        const v = norm(el.value);
        if (v && v !== name) out.push(`value: "${v.slice(0, 60)}"`);
        if (el.type === 'range') out.push(`from ${el.min || 0} to ${el.max || 100}`);
      }
      if (el.readOnly) out.push('readonly');
    } else if (el.isContentEditable) {
      const v = norm(el.innerText);
      if (v && v !== name) out.push(`value: "${v.slice(0, 60)}"`);
    }
    // A dropdown the site drew: what it shows now is what's chosen.
    if (attr(el, 'role') === 'combobox' && !isField(el) && el.tagName !== 'SELECT') {
      const v = labelText(el);
      if (v && v !== name) out.push(`shows "${v.slice(0, 60)}"`);
    }
    const open = attr(el, 'aria-expanded');
    if (open === 'true') out.push('expanded');
    else if (open === 'false') out.push('collapsed');
    if (attr(el, 'aria-selected') === 'true') out.push('selected');
    if (attr(el, 'draggable') === 'true') out.push('can be dragged');
    if (attr(el, 'aria-invalid') === 'true') out.push('has an error');
    if (isOff(el)) out.push('disabled');
    return out.length ? ` (${out.join(' | ')})` : '';
  };
  const isOff = (el) => Boolean(el.disabled) || attr(el, 'aria-disabled') === 'true';

  // What can be used, by what it says it is.
  const SEL =
    'a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=switch],[role=option],[role=combobox],[role=listbox],[role=slider],[role=spinbutton],[role=searchbox],[role=treeitem],[role=tab],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=textbox],[contenteditable=""],[contenteditable=true]';
  // Things a site made clickable without saying what they are (a tabindex, a click handler, or just
  // the hand cursor, like an account picker): kept when they hold short text and nothing usable inside.
  const LOOSE = '[tabindex]:not([tabindex="-1"]),[onclick],[jsaction*="click:"]';
  const hand = (el) => {
    if (el.tagName === 'LABEL' && el.control) return false;
    if (getComputedStyle(el).cursor !== 'pointer') return false;
    const p = up(el);
    return !p || getComputedStyle(p).cursor !== 'pointer';
  };
  const plain = (el) => {
    if (el.querySelector(SEL) || el.querySelector(LOOSE)) return false;
    const inner = shadowOf(el);
    if (inner && inner.querySelector(SEL)) return false;
    const t = norm(el.innerText) || norm(picture(el));
    return t.length > 0 && t.length <= 120;
  };
  const DRAWN = TICKS.map((t) => `[role=${t}]`).join();
  /** A real box that only backs one drawn over it, or right before it: the drawn one stands for both. */
  const backs = (el) =>
    isTickInput(el) &&
    Boolean(
      closestUp(up(el), DRAWN) ||
      (attr(el, 'aria-hidden') === 'true' && el.previousElementSibling && el.previousElementSibling.matches(DRAWN)),
    );
  /** Whether read lists it: usable, or plain and clickable. */
  const usable = (el) => {
    if (el.matches(SEL)) return !backs(el);
    if (implied(el)) return true;
    if (attr(el, 'draggable') === 'true' && el.tagName !== 'IMG' && norm(el.innerText)) return true;
    return (el.matches(LOOSE) || hand(el)) && !closestUp(up(el), 'a[href],button') && plain(el);
  };

  // ---- The numbers: each frame counts from its own base, and keeps the elements here ----

  let kept = { base: 0, items: [] };
  const doc = Math.random().toString(36).slice(2);
  const line = (n, el, more = '') => {
    const to = el.tagName === 'A' && el.href ? ` -> ${el.href.slice(0, 150)}` : '';
    return `[${n}] ${kept.items[n - kept.base].label}${statesOf(el)}${to}${more}`;
  };
  /** Gives an element a number (the one it has, if any); null when there are too many. */
  const number = (el, point) => {
    const i = point ? -1 : kept.items.findIndex((k) => k.el === el && !k.point && k.label === labelOf(el));
    if (i >= 0) return kept.base + i;
    if (kept.items.length >= 990) return null;
    kept.items.push({ el, point, label: `${labelOf(el)}${point ? ` at ${point.x}, ${point.y}` : ''}` });
    return kept.base + kept.items.length - 1;
  };
  const refsFrom = (numbers) => Object.fromEntries(numbers.map((n) => [n, kept.items[n - kept.base].label]));

  const pageUrl = () =>
    location.href.startsWith('about:') && self.origin !== 'null' ? `${self.origin}/` : location.href;

  function pageText(full, offset = 0) {
    const ceiling = full ? 60000 : 6000;
    const limit = offset + TEXT_MAX;
    const parts = [];
    let size = 0;
    let nodes = 0;
    const go = (root, depth) => {
      if (!root || depth > 10) return;
      const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      for (let n = tw.nextNode(); n && size <= limit && nodes < ceiling; n = tw.nextNode()) {
        if (n.nodeType === Node.ELEMENT_NODE) {
          const inner = shadowOf(n);
          if (inner) go(inner, depth + 1);
          continue;
        }
        const t = norm(n.textContent);
        const p = n.parentElement || (n.getRootNode && n.getRootNode().host);
        if (!t || !p || ['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'OPTION'].includes(p.tagName)) continue;
        if (isIcon(p)) continue;
        nodes++;
        const r = p.getBoundingClientRect();
        const s = getComputedStyle(p);
        if (s.display !== 'contents' && r.width === 0 && r.height === 0) continue;
        if (!full && s.display !== 'contents' && !inView(r)) continue;
        if (s.visibility === 'hidden' || s.display === 'none') continue;
        parts.push(s.display.startsWith('inline') ? t : `\n${t}`);
        size += t.length;
      }
    };
    go(document.body || document.documentElement, 0);
    const text = parts
      .join(' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    const end = limit < text.length && /[\uD800-\uDBFF]/.test(text[limit - 1]) ? limit - 1 : limit;
    const cut = end < text.length;
    return { text: text.slice(offset, end), cut: cut || nodes >= ceiling, next: cut && end <= 1000000 ? end : null };
  }

  function read(full, base, offset = 0) {
    kept = { base, items: [] };
    const lines = [];
    const refs = {};
    let more = false;
    walk(document, (el) => {
      if (!usable(el)) return false;
      const box = seenBox(el);
      if (!box || !(full || inView(box))) return false;
      if (kept.items.length >= MOST) return (more = true);
      const n = number(el);
      refs[n] = kept.items[n - base].label;
      lines.push(line(n, el));
      return false;
    });
    const { text, cut, next } = pageText(full, offset);
    const h = document.documentElement.scrollHeight;
    const where = h > innerHeight ? Math.round((scrollY / Math.max(1, h - innerHeight)) * 100) : 100;
    return {
      title: document.title,
      url: pageUrl(),
      doc,
      text,
      cut,
      next,
      refs,
      elements: lines.join('\n'),
      more,
      where,
    };
  }

  /** Things with these words, usable or not: first the ones named so, then the smallest boxes that say it. */
  function find(text, base) {
    if (!kept.items.length) kept.base = base;
    const want = norm(text).toLowerCase();
    const hits = [];
    const add = (el) => {
      if (hits.length < 20 && !hits.some((h) => h === el || within(h, el)) && seenBox(el)) hits.push(el);
    };
    walk(document, (el) => {
      if (usable(el) && norm(nameOf(el)).toLowerCase().includes(want)) add(el);
      return hits.length >= 20;
    });
    const says = (el) => norm(el.textContent).toLowerCase().includes(want);
    const down = (el, depth) => {
      if (hits.length >= 20 || depth > 200 || ['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE'].includes(el.tagName)) return;
      const inner = shadowOf(el);
      const kids = [...el.children, ...(inner ? inner.children : [])];
      const next = kids.filter((k) => says(k) || shadowOf(k) || k.querySelector('*'));
      const saying = next.filter(says);
      for (const k of next) down(k, depth + 1);
      if (!saying.length && says(el)) add(closestUp(el, SEL) || el);
    };
    if (document.body) down(document.body, 0);
    const numbers = hits.map((el) => number(el)).filter((n) => n !== null);
    const lines = numbers.map((n) => {
      const el = kept.items[n - kept.base].el;
      return line(n, el, inView(seenBox(el)) ? '' : ' (not on screen)');
    });
    return { url: pageUrl(), title: document.title, doc, refs: refsFrom(numbers), elements: lines.join('\n') };
  }

  /** What's at a point of the window: the thing it belongs to, or the exact spot (both for a big one). */
  function findAt(x, y, shownX, shownY) {
    const el = at(x, y);
    if (!el) return { error: 'Nothing is there: the point is outside the page.' };
    if (el.tagName === 'IFRAME')
      return { error: "That's an embedded frame. read lists what's in it, with its own numbers." };
    const label = closestUp(el, 'label');
    const owner = (label && label.control) || (closestUp(el, SEL) ?? closestUp(el, LOOSE));
    const numbers = [];
    if (owner) numbers.push(number(owner));
    const whole = owner && seenBox(owner);
    const r = el.getBoundingClientRect();
    if (!whole || whole.width * whole.height > 40000)
      numbers.push(number(el, { x: Math.round(shownX), y: Math.round(shownY), dx: x - r.left, dy: y - r.top }));
    const good = numbers.filter((n) => n !== null);
    return {
      url: pageUrl(),
      title: document.title,
      doc,
      refs: refsFrom(good),
      elements: good.map((n) => line(n, kept.items[n - kept.base].el)).join('\n'),
    };
  }

  // ---- Before a step: the same page, the same element, saying what it said ----

  function item(ref, expect) {
    if (expect && expect.url) {
      const here = pageUrl();
      try {
        const e = new URL(expect.url);
        const h = new URL(here);
        if (e.origin !== h.origin)
          return { error: `The tab moved to ${h.host} since it was read. Read it again first.` };
        const g = new RegExp(expect.guarded, 'i');
        if (g.test(h.pathname) && !g.test(e.pathname))
          return {
            error: 'The page moved to an account, settings or checkout page since it was read. Read it again first.',
          };
      } catch {
        return { error: 'The page could not be checked. Read it again first.' };
      }
    }
    if (ref === null || ref === undefined) return {};
    const it = kept.items[ref - kept.base];
    if (!it || !it.el.isConnected) return { error: `[${ref}] isn't on the page any more. Read it again.` };
    const want = (expect && expect.label) || it.label;
    const now = `${labelOf(it.el)}${it.point ? ` at ${it.point.x}, ${it.point.y}` : ''}`;
    if (it.label !== want || now !== want) return { error: `[${ref}] is no longer ${want}. Read it again.` };
    return { it, el: it.el };
  }
  const off = (ref, it) => ({ error: `[${ref}] (${it.label}) is disabled.` });

  // ---- The mouse ----

  const centre = (it) => {
    const r = seenBox(it.el) || it.el.getBoundingClientRect();
    if (it.point) {
      const own = it.el.getBoundingClientRect();
      return { x: own.left + it.point.dx, y: own.top + it.point.dy };
    }
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };
  const fire = (el, type, p, extra = {}) => {
    const Kind = /^(pointer|click|auxclick|contextmenu)/.test(type) ? PointerEvent : MouseEvent;
    return el.dispatchEvent(
      new Kind(type, {
        bubbles: !/enter$|leave$/.test(type),
        cancelable: true,
        composed: true,
        view: window,
        clientX: p.x,
        clientY: p.y,
        screenX: p.x + screenX,
        screenY: p.y + screenY,
        pointerId: 1,
        pointerType: 'mouse',
        isPrimary: true,
        ...extra,
      }),
    );
  };
  const over = (el, p) => {
    const path = [];
    for (let n = el; n; n = up(n)) path.unshift(n);
    fire(el, 'pointerover', p);
    for (const n of path) fire(n, 'pointerenter', p);
    fire(el, 'mouseover', p);
    for (const n of path) fire(n, 'mouseenter', p);
    fire(el, 'pointermove', p);
    fire(el, 'mousemove', p);
  };
  /** Focus as a page expects it, though its tab isn't in front (Chrome holds the events back there). */
  const focusOn = (el) => {
    if (typeof el.focus !== 'function') return;
    const was = active();
    el.focus({ preventScroll: true });
    if (document.hasFocus() || was === el || active() !== el) return;
    if (was && was !== document.body) {
      was.dispatchEvent(new FocusEvent('blur', { composed: true }));
      was.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true, relatedTarget: el }));
    }
    el.dispatchEvent(new FocusEvent('focus', { composed: true }));
    el.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));
  };
  const show = async (el) => {
    const r = seenBox(el);
    if (r && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth) return;
    (boxOf(el) ? el : closestUp(el, 'label') || up(el) || el).scrollIntoView({
      block: 'center',
      inline: 'nearest',
      behavior: 'instant',
    });
    await sleep(40);
  };
  const NUMBER = { left: 0, middle: 1, right: 2 };
  /** One press and release where the element is, on what's really at that spot when it's part of it. */
  const press = (it, { button = 'left', count = 1 } = {}) => {
    const p = centre(it);
    const hit = at(p.x, p.y);
    const own = isTickInput(it.el) || it.el.tagName === 'SELECT';
    const target = !own && hit && within(it.el, hit) ? hit : it.el;
    const label = hit && closestUp(hit, 'label');
    const covered =
      hit && !within(it.el, hit) && !within(hit, it.el) && !(label && label.control === it.el) && !own ? hit : null;
    const b = NUMBER[button] ?? 0;
    const down = { button: b, buttons: [1, 4, 2][b], detail: count };
    const released = { button: b, buttons: 0, detail: count };
    over(target, p);
    fire(target, 'pointerdown', p, down);
    const go = fire(target, 'mousedown', p, down);
    if (go) {
      const f = closestUp(target, 'a[href],button,input,select,textarea,[tabindex],[contenteditable]') || it.el;
      focusOn(f);
    }
    fire(target, 'pointerup', p, released);
    fire(target, 'mouseup', p, released);
    if (b === 2) fire(target, 'contextmenu', p, released);
    else fire(target, b === 1 ? 'auxclick' : 'click', p, released);
    if (count === 2) fire(target, 'dblclick', p, released);
    return covered;
  };

  async function click(ref, expect, { button = 'left', double = false } = {}) {
    const c = item(ref, expect);
    if (c.error) return c;
    const { it, el } = c;
    if (isOff(el)) return off(ref, it);
    if (isFile(el))
      return { error: `[${ref}] (${it.label}) opens a file picker, which only a person can use. Use upload with it.` };
    await show(el);
    // A link that opens a new tab: background.js opens it in Nightport's group, as Chrome would block it.
    const link = closestUp(el, 'a[href]');
    const away =
      button === 'middle' || (link && link.target && !['_self', '_top', '_parent'].includes(link.target.toLowerCase()));
    let opens = null;
    const last = (e) => {
      if (link && away && !e.defaultPrevented && /^https?:/.test(link.href)) {
        opens = link.href;
        e.preventDefault();
      }
    };
    addEventListener('click', last);
    addEventListener('auxclick', last);
    let covered;
    try {
      covered = press(it, { button });
      if (double && button === 'left') press(it, { count: 2 });
    } finally {
      removeEventListener('click', last);
      removeEventListener('auxclick', last);
    }
    const did = double ? 'Double-clicked' : button === 'right' ? 'Right-clicked' : 'Clicked';
    const note = covered ? ` Something is in front of it (${labelOf(covered)}), so it may not have worked.` : '';
    if (el.tagName === 'SELECT')
      return {
        detail: `Focused ${it.label} (currently selected: "${selectedText(el)}"). Use select or type to pick an option.`,
      };
    await sleep(60);
    const now = isTick(el) && el.isConnected ? ` (now ${ticked(el) ? 'ticked' : 'not ticked'})` : '';
    return { detail: `${did} ${it.label}${now}.${note}`, opens };
  }

  /** The one box to tick that a number means: itself, its label's, or the only one inside it. */
  const tickIn = (el) => {
    if (isTick(el)) return el;
    if (el.tagName === 'LABEL' && el.control && isTick(el.control)) return el.control;
    const inner = all(
      shadowOf(el) || el,
      'input[type=checkbox],input[type=radio],[role=checkbox],[role=radio],[role=switch]',
    );
    return inner.length === 1 ? inner[0] : null;
  };

  async function tick(ref, on, expect) {
    const c = item(ref, expect);
    if (c.error) return c;
    const el = tickIn(c.el);
    if (!el) return { error: `[${ref}] (${c.it.label}) isn't something to tick. Click it instead.` };
    const said = c.it.label;
    if (ticked(el) === on) return { detail: `${said} was already ${on ? 'ticked' : 'not ticked'}.` };
    if (isOff(el)) return off(ref, c.it);
    if (!on && roleOf(el).includes('radio'))
      return { error: `[${ref}] (${said}) is one of several choices: tick another one instead.` };
    await show(el);
    let gone = false;
    const done = async () => {
      for (let i = 0; i < 6; i++) {
        await sleep(50);
        gone = !el.isConnected;
        if (gone || ticked(el) === on) return true;
      }
      return false;
    };
    // The control itself, then what stands for it on screen, then the keyboard's way.
    press({ el });
    let ok = await done();
    const stand = [...(el.labels || []), closestUp(el, 'label'), up(el)].find((x) => x && x !== el && boxOf(x));
    if (!ok && stand) {
      press({ el: stand });
      ok = await done();
    }
    if (!ok) {
      focusOn(el);
      keys(el, 'keydown', ' ', 'Space', 32);
      keys(el, 'keyup', ' ', 'Space', 32);
      ok = await done();
    }
    if (!ok) return { error: `[${ref}] (${said}) stayed ${on ? 'not ticked' : 'ticked'}: the page didn't take it.` };
    if (gone) return { detail: `Clicked ${said}, and the page drew it anew: read it to see that it took.` };
    return { detail: `${on ? 'Ticked' : 'Unticked'} ${said}.` };
  }

  async function hover(ref) {
    const c = item(ref, null);
    if (c.error) return c;
    await show(c.el);
    const p = centre(c.it);
    const hit = at(p.x, p.y);
    over(hit && within(c.el, hit) ? hit : c.el, p);
    return { detail: `The mouse is over ${c.it.label}.` };
  }

  async function drag(ref, to, by, expect) {
    const c = item(ref, expect);
    if (c.error) return c;
    if (isOff(c.el)) return off(ref, c.it);
    let end = null;
    if (typeof to === 'number') {
      end = item(to, expect ? { ...expect, label: expect.toLabel } : null);
      if (end.error) return end;
    }
    await show(c.el);
    const a = centre(c.it);
    const b = end ? centre(end.it) : { x: a.x + by.x, y: a.y + by.y };
    const hit = at(a.x, a.y);
    const el = hit && within(c.el, hit) ? hit : c.el;
    const held = { button: 0, buttons: 1, detail: 1 };
    over(el, a);
    fire(el, 'pointerdown', a, held);
    fire(el, 'mousedown', a, held);
    const grabbed = closestUp(el, '[draggable=true]');
    const data = grabbed ? new DataTransfer() : null;
    const carry = (on, type, p) =>
      on.dispatchEvent(
        new DragEvent(type, {
          bubbles: true,
          cancelable: true,
          composed: true,
          view: window,
          clientX: p.x,
          clientY: p.y,
          dataTransfer: data,
        }),
      );
    if (grabbed) carry(grabbed, 'dragstart', a);
    let last = null;
    for (let i = 1; i <= 10; i++) {
      const p = { x: a.x + ((b.x - a.x) * i) / 10, y: a.y + ((b.y - a.y) * i) / 10 };
      const under = at(p.x, p.y) || el;
      if (grabbed) {
        if (under !== last) {
          if (last) carry(last, 'dragleave', p);
          carry(under, 'dragenter', p);
        }
        carry(under, 'dragover', p);
      } else {
        const on = el.hasPointerCapture && el.hasPointerCapture(1) ? el : under;
        fire(on, 'pointermove', p, { ...held, button: -1 });
        fire(on, 'mousemove', p, held);
      }
      last = under;
      await sleep(16);
    }
    if (grabbed) {
      carry(last, 'drop', b);
      carry(grabbed, 'dragend', b);
    }
    const on = el.hasPointerCapture && el.hasPointerCapture(1) ? el : last;
    fire(on, 'pointerup', b, { button: 0, detail: 1 });
    fire(on, 'mouseup', b, { button: 0, detail: 1 });
    return { detail: `Dragged ${c.it.label} ${end ? `to ${end.it.label}` : `by ${by.x}, ${by.y}`}.` };
  }

  // ---- Lists ----

  const optionOff = (o) =>
    Boolean(o.disabled || (o.parentElement && o.parentElement.tagName === 'OPTGROUP' && o.parentElement.disabled));
  /** The one entry whose words match: exactly, then by how it starts, then by what it holds. */
  const pickOne = (entries, wantRaw, ref) => {
    const want = norm(wantRaw).toLowerCase();
    const exact = entries.find((e) => e.text.toLowerCase() === want) || entries.find((e) => e.value === want);
    if (exact || !want) return { pick: exact };
    for (const test of [(t) => t.startsWith(want), (t) => t.includes(want)]) {
      const some = entries.filter((e) => test(e.text.toLowerCase()));
      if (some.length === 1) return { pick: some[0] };
      if (some.length > 1) {
        const list = some.slice(0, 10).map((e) => `"${e.text}"`);
        return {
          error: `[${ref}] "${wantRaw.slice(0, 80)}" matches multiple options: ${list.join(', ')}. Be more specific.`,
        };
      }
    }
    return {};
  };
  async function choose(list, wantRaw, ref, it) {
    if (list.disabled) return off(ref, it);
    const options = [...list.options];
    const entries = options
      .filter((o) => !optionOff(o))
      .map((o) => ({ o, text: norm(o.text), value: norm(o.value).toLowerCase() }));
    const { pick, error } = pickOne(entries, wantRaw, ref);
    if (error) return { error };
    if (!pick) {
      const want = norm(wantRaw).toLowerCase();
      const no = options.find(
        (o) => optionOff(o) && [norm(o.text), norm(o.value)].some((t) => t.toLowerCase() === want),
      );
      if (no) return { error: `[${ref}] option "${norm(no.text)}" is disabled.` };
      const some = options.slice(0, 20).map((o) => norm(o.text));
      return {
        error: `[${ref}] has no option "${wantRaw.slice(0, 80)}". It has (${options.length}): ${some.join(', ')}${options.length > 20 ? ', ...' : ''}`,
      };
    }
    const { o } = pick;
    await show(list);
    focusOn(list);
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(list, o.value);
    o.selected = true;
    list.selectedIndex = o.index;
    list.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    list.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(50);
    if (list.value !== o.value)
      return { error: `[${ref}] (${it.label}) reverted the selection (still "${selectedText(list)}").` };
    return {
      detail: `Selected "${selectedText(list)}" (${list.selectedIndex + 1} of ${options.length}) in ${it.label}.`,
    };
  }
  /** The real list a number means: itself, its label's, the one it names, or the only one inside it. */
  const listIn = (el) => {
    if (el.tagName === 'SELECT') return el;
    if (el.tagName === 'LABEL' && el.control && el.control.tagName === 'SELECT') return el.control;
    const inner = el.querySelectorAll ? el.querySelectorAll('select') : [];
    if (inner.length === 1) return inner[0];
    return byId(el, attr(el, 'aria-controls')).find((x) => x.tagName === 'SELECT') || null;
  };
  const CHOICES = '[role=option],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox]';

  async function select(ref, optionText, expect) {
    const c = item(ref, expect);
    if (c.error) return c;
    const { it, el } = c;
    const wantRaw = String(optionText).trim();
    const list = listIn(el);
    if (list) return choose(list, wantRaw, ref, it);
    const role = attr(el, 'role');
    const popup = attr(el, 'aria-haspopup');
    if (!['combobox', 'listbox', 'radiogroup'].includes(role) && !['listbox', 'menu', 'true', 'dialog'].includes(popup))
      return { error: `[${ref}] (${it.label}) isn't a dropdown or list you can select from.` };
    if (isOff(el)) return off(ref, it);
    // A list the site drew itself: open it, wait for its choices, and click the one asked for.
    const choices = () => {
      const owned = byId(el, `${attr(el, 'aria-controls')} ${attr(el, 'aria-owns')}`);
      const from = role === 'listbox' ? [el] : owned;
      const found = from.flatMap((r) => all(shadowOf(r) || r, CHOICES)).filter((o) => boxOf(o));
      return found.length || role === 'listbox' ? found : all(document, CHOICES).filter((o) => boxOf(o));
    };
    const before = new Set(choices());
    let open = attr(el, 'aria-expanded') === 'true' || role === 'listbox' ? [...before] : [];
    if (!open.length) {
      await show(el);
      press(it);
      for (let i = 0; i < 20 && !open.length; i++) {
        await sleep(100);
        open = choices().filter((o) => !before.has(o));
      }
      if (!open.length) open = choices();
    }
    if (!open.length)
      return { error: `[${ref}] (${it.label}) opened no list of choices. Read the page to see what it did.` };
    const entries = open.map((o) => ({ o, text: norm(nameOf(o)), value: norm(attr(o, 'data-value')).toLowerCase() }));
    const { pick, error } = pickOne(entries, wantRaw, ref);
    if (error) return { error: `${error} The list is open now.` };
    if (!pick) {
      const some = entries.slice(0, 20).map((e) => e.text);
      return {
        error: `[${ref}] has no option "${wantRaw.slice(0, 80)}". It is open now, and shows: ${some.join(', ')}${entries.length > 20 ? ', ...' : ''}`,
      };
    }
    if (isOff(pick.o)) return { error: `[${ref}] option "${pick.text}" is disabled.` };
    await show(pick.o);
    press({ el: pick.o });
    return { detail: `Selected "${pick.text}" in ${it.label}.` };
  }

  // ---- The keyboard ----

  const setValue = (el, value, data, how = 'insertText') => {
    const proto = el.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: how, data }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const keys = (el, type, key, code, number, mods = {}) =>
    el.dispatchEvent(
      new KeyboardEvent(type, {
        key,
        code,
        keyCode: number,
        which: number,
        bubbles: true,
        cancelable: true,
        composed: true,
        ...mods,
      }),
    );
  const isField = (el) => (el.tagName === 'INPUT' && !isTick(el) && !isFile(el)) || el.tagName === 'TEXTAREA';
  const FIELDS =
    'input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]),textarea,[contenteditable=true],[contenteditable=""]';
  /** The field a number means: itself, its label's, or the only one inside it. */
  const fieldIn = (el) => {
    if (el.tagName === 'LABEL' && el.control) return el.control;
    if (isField(el) || el.tagName === 'SELECT' || el.isContentEditable) return el;
    const fields = all(shadowOf(el) || el, FIELDS);
    const list = listIn(el);
    if (list && !fields.length) return list;
    return fields.length === 1 ? fields[0] : list || el;
  };

  async function type(ref, text, { submit = false, append = false } = {}, expect) {
    const c = item(ref, expect);
    if (c.error) return c;
    const { it } = c;
    const el = fieldIn(c.el);
    let detail = `Typed into ${it.label}.`;
    if (el.tagName === 'SELECT') {
      const r = await choose(el, text, ref, it);
      if (r.error) return r;
      detail = r.detail;
    } else if (isField(el)) {
      if (el.type === 'password') return { error: "Nightport doesn't type into password fields." };
      if (isOff(el)) return off(ref, it);
      if (el.readOnly) return { error: `[${ref}] (${it.label}) is read-only.` };
      await show(el);
      focusOn(el);
      setValue(el, append ? `${el.value}${text}` : text, text);
      if (!append && text && !el.value)
        return {
          error: `[${ref}] (${it.label}) didn't take it: this kind of field (${el.type}) wants another format.`,
        };
    } else if (el.isContentEditable) {
      await show(el);
      focusOn(el);
      const range = document.createRange();
      range.selectNodeContents(el);
      if (append) range.collapse(false);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      if (!document.execCommand('insertText', false, text)) {
        el.textContent = append ? `${el.textContent}${text}` : text;
        el.dispatchEvent(
          new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text }),
        );
      }
    } else if (attr(el, 'role') === 'combobox' || attr(el, 'aria-haspopup')) {
      return { error: `[${ref}] (${it.label}) is a custom dropdown, not a text field. Use select to choose from it.` };
    } else return { error: `[${ref}] (${it.label}) isn't a field you can type into.` };
    if (submit) {
      const go = keys(el, 'keydown', 'Enter', 'Enter', 13);
      keys(el, 'keypress', 'Enter', 'Enter', 13);
      keys(el, 'keyup', 'Enter', 'Enter', 13);
      if (go && el.form) el.form.requestSubmit();
    }
    return { detail };
  }

  const CODES = {
    Backspace: 8,
    Tab: 9,
    Enter: 13,
    Escape: 27,
    Space: 32,
    PageUp: 33,
    PageDown: 34,
    End: 35,
    Home: 36,
    ArrowLeft: 37,
    ArrowUp: 38,
    ArrowRight: 39,
    ArrowDown: 40,
    Delete: 46,
  };
  /** Takes out what's selected in a field, or one character beside the caret, and puts `add` there. */
  const editAt = (el, add, back, ahead) => {
    const v = String(el.value || '');
    let from = typeof el.selectionStart === 'number' ? el.selectionStart : v.length;
    let to = typeof el.selectionEnd === 'number' ? el.selectionEnd : v.length;
    if (from === to) {
      from = Math.max(0, from - back);
      to = Math.min(v.length, to + ahead);
    }
    const next = v.slice(0, from) + add + v.slice(to);
    if (next === v) return v;
    setValue(el, next, add || null, add ? 'insertText' : back ? 'deleteContentBackward' : 'deleteContentForward');
    try {
      el.setSelectionRange(from + add.length, from + add.length);
    } catch {
      // Some kinds of field (number, email) have no caret to place.
    }
    return next;
  };
  /** The next option an arrow key goes to in a list; the one it's on when there's none. */
  const optionFor = (el, key) => {
    const options = [...el.options];
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[key];
    const order = options.map((_, i) => i).filter((i) => !optionOff(options[i]));
    if (key === 'Home') return order[0] ?? el.selectedIndex;
    if (key === 'End') return order.at(-1) ?? el.selectedIndex;
    if (!step) return el.selectedIndex;
    const ahead = order.filter((i) => (step > 0 ? i > el.selectedIndex : i < el.selectedIndex));
    return (step > 0 ? ahead[0] : ahead.at(-1)) ?? el.selectedIndex;
  };

  async function key(name, { modifiers = [], ref = null } = {}, expect) {
    const c = item(ref, expect);
    if (c.error) return c;
    if (c.el) {
      await show(c.el);
      focusOn(fieldIn(c.el));
    }
    const el = active() || document.body;
    if (el.tagName === 'IFRAME') return { error: 'The cursor is in an embedded frame: give the field there as ref.' };
    const mods = {
      ctrlKey: modifiers.includes('Ctrl'),
      shiftKey: modifiers.includes('Shift'),
      altKey: modifiers.includes('Alt'),
      metaKey: modifiers.includes('Meta'),
    };
    const combo = mods.ctrlKey || mods.altKey || mods.metaKey;
    const char = name.length === 1 ? name : null;
    const code = char
      ? /[a-z]/i.test(char)
        ? `Key${char.toUpperCase()}`
        : /\d/.test(char)
          ? `Digit${char}`
          : ''
      : name;
    const number = char ? char.toUpperCase().charCodeAt(0) : CODES[name] || 0;
    const value = name === 'Space' ? ' ' : name;
    const said = [...modifiers, name].join('+');
    let detail = `Pressed ${said}.`;
    if (el.type === 'password' && (char || ['Backspace', 'Delete', 'Space'].includes(name)))
      return { error: "Nightport doesn't edit password fields." };
    const go = keys(el, 'keydown', value, code, number, mods);
    const writable = isField(el) && !el.disabled && !el.readOnly;
    if (go && name === 'Tab' && !combo) {
      const stops = all(
        document,
        'a[href],button:not(:disabled),input:not(:disabled):not([type=hidden]),select:not(:disabled),textarea:not(:disabled),[tabindex],[contenteditable=true]',
      ).filter((n) => attr(n, 'tabindex') !== '-1' && seenBox(n));
      const i = stops.indexOf(el);
      const next = mods.shiftKey ? stops[i - 1] || stops.at(-1) : stops[i + 1] || stops[0];
      if (next) {
        focusOn(next);
        detail =
          next.tagName === 'SELECT'
            ? `Pressed ${said}: focused list (currently selected: "${selectedText(next)}").`
            : `Pressed ${said}: focused ${labelOf(next)}.`;
      }
    } else if (go && writable && mods.ctrlKey && char && char.toLowerCase() === 'a') {
      el.select();
      detail = 'Selected everything in the field.';
    } else if (go && !combo && (name === 'Backspace' || name === 'Delete')) {
      const back = name === 'Backspace';
      if (writable) {
        const v = editAt(el, '', back ? 1 : 0, back ? 0 : 1);
        detail = `Pressed ${said} in field (value length: ${v.length}).`;
      } else if (el.isContentEditable) {
        document.execCommand(back ? 'delete' : 'forwardDelete', false);
        detail = `Pressed ${said} in editable field.`;
      }
    } else if (go && !combo && (char || name === 'Space') && writable) {
      editAt(el, char || ' ', 0, 0);
      detail = `Typed "${char || ' '}".`;
    } else if (go && !combo && (char || name === 'Space') && el.isContentEditable) {
      document.execCommand('insertText', false, char || ' ');
      detail = `Typed "${char || ' '}".`;
    } else if (el.tagName === 'SELECT') {
      const n = [...el.options].length;
      const next = go && !el.disabled ? optionFor(el, name) : el.selectedIndex;
      let left = false;
      if (next >= 0 && next !== el.selectedIndex) {
        const want = el.options[next].value;
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, want);
        el.options[next].selected = true;
        el.selectedIndex = next;
        el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        await sleep(50);
        left = el.value !== want;
      }
      const cur = `"${selectedText(el)}" (${el.selectedIndex + 1} of ${n})`;
      detail = `Pressed ${said} on list: ${left ? 'page kept selection' : 'now selected'} ${cur}.`;
    } else if (go && isTickInput(el) && name === 'Space') {
      el.click();
      detail = `Pressed ${said} on ${labelOf(el)} (now ${ticked(el) ? 'ticked' : 'not ticked'}).`;
    } else if (go && !combo && (el.tagName === 'BUTTON' || el.tagName === 'A') && ['Enter', 'Space'].includes(name)) {
      el.click();
      detail = `Pressed ${said} on ${labelOf(el)}.`;
    } else if (go && !combo) {
      const by = { PageDown: 0.9, Space: 0.9, PageUp: -0.9, ArrowDown: 0.1, ArrowUp: -0.1 }[name];
      const typing = isField(el) || el.isContentEditable;
      if (!typing && !isTick(el) && !attr(el, 'role')) {
        if (by) scrollBy({ top: innerHeight * by });
        if (name === 'Home') scrollTo({ top: 0 });
        if (name === 'End') scrollTo({ top: document.documentElement.scrollHeight });
      }
      if (name === 'Enter' && el.form && el.tagName !== 'TEXTAREA') el.form.requestSubmit();
    }
    keys(el, 'keyup', value, code, number, mods);
    return { detail };
  }

  // ---- Files ----

  let coming = [];
  /** One piece of a file on its way in; `first` starts over. */
  function filePart(i, name, mime, piece, first) {
    if (first) coming = [];
    const raw = atob(piece);
    const bytes = new Uint8Array(raw.length);
    for (let n = 0; n < raw.length; n++) bytes[n] = raw.charCodeAt(n);
    (coming[i] = coming[i] || { name, mime, parts: [] }).parts.push(bytes);
    return { ok: true };
  }
  // A site that makes its file field only when its button is pressed: background.js's shim hands it over.
  let handed = null;
  addEventListener(
    'nightport-file-field',
    (e) => {
      const el = e.composedPath()[0];
      if (el && el.tagName === 'INPUT' && el.type === 'file') handed = el;
    },
    true,
  );
  /** The file field a number means: itself, its label's, or the only one inside it. */
  const fileIn = (el) => {
    if (isFile(el)) return el;
    if (el.tagName === 'LABEL' && el.control && isFile(el.control)) return el.control;
    const some = all(shadowOf(el) || el, 'input[type=file]');
    return some.length === 1 ? some[0] : null;
  };
  /** The only one in the nearest box around it that has any. */
  const fileNear = (el) => {
    for (let n = up(el), i = 0; n && i < 5; n = up(n), i++) {
      const some = all(shadowOf(n) || n, 'input[type=file]');
      if (some.length) return some.length === 1 ? some[0] : null;
    }
    return null;
  };
  const accepts = (field, f) => {
    const kinds = field.accept
      .toLowerCase()
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);
    const name = f.name.toLowerCase();
    return (
      !kinds.length ||
      kinds.some((k) =>
        k.startsWith('.') ? name.endsWith(k) : k.endsWith('/*') ? f.type.startsWith(k.slice(0, -1)) : f.type === k,
      )
    );
  };

  /** Drops files on it, as from a folder; whether the page took them. */
  const drop = (it, data) => {
    const p = centre(it);
    let took = false;
    for (const t of ['dragenter', 'dragover', 'drop']) {
      const e = new DragEvent(t, {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX: p.x,
        clientY: p.y,
        dataTransfer: data,
      });
      it.el.dispatchEvent(e);
      took = took || e.defaultPrevented;
    }
    return took;
  };

  async function upload(ref, expect) {
    const c = item(ref, expect);
    const files = coming.map((f) => new File(f.parts, f.name, { type: f.mime }));
    coming = [];
    if (c.error) return c;
    if (!files.length) return { error: 'The files never arrived. Try again.' };
    const { it, el } = c;
    if (isOff(el)) return off(ref, it);
    const names = files.map((f) => f.name).join(', ');
    let field = fileIn(el);
    const data = new DataTransfer();
    for (const f of files) data.items.add(f);
    if (!field) {
      // Its button: pressing it says which field it's for, or puts one on the page.
      const had = new Set(all(document, 'input[type=file]'));
      const fresh = () => all(document, 'input[type=file]').filter((f) => !had.has(f));
      handed = null;
      await show(el);
      press(it);
      for (let i = 0; i < 8 && !handed; i++) {
        await sleep(100);
        if (!handed && fresh().length === 1) [handed] = fresh();
      }
      field = handed;
    }
    if (!field && el.isConnected && drop(it, data))
      return { detail: `Dropped ${names} on ${it.label}. Read the page to see that it took them.` };
    field = field || fileNear(el);
    if (field) {
      if (field.disabled) return { error: `The file field of [${ref}] (${it.label}) is disabled.` };
      if (files.length > 1 && !field.multiple)
        return { error: `[${ref}] (${it.label}) takes one file at a time, not ${files.length}.` };
      const wrong = files.find((f) => !accepts(field, f));
      if (wrong) return { error: `[${ref}] (${it.label}) doesn't take ${wrong.name}: it wants ${field.accept}.` };
      field.files = data.files;
      field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
      const own = field === el || !norm(nameOf(field)) || labelOf(field) === it.label;
      return { detail: `Gave ${names} to ${it.label}${own ? '' : ` (its ${labelOf(field)})`}.` };
    }
    return { error: `[${ref}] (${it.label}) doesn't take files. Read the page for its file field.` };
  }

  // ---- Moving about ----

  const canScroll = (el) =>
    el.scrollHeight > el.clientHeight + 20 &&
    el.clientHeight >= 60 &&
    ['auto', 'scroll', 'overlay'].includes(getComputedStyle(el).overflowY);

  function scroll(direction, screens, ref) {
    const percent = (top, whole, seen) => Math.round((top / Math.max(1, whole - seen)) * 100);
    const move = (el, seen, whole) => {
      const by = seen * 0.9 * screens;
      if (direction === 'top') el.scrollTo({ top: 0, behavior: 'instant' });
      else if (direction === 'bottom') el.scrollTo({ top: whole, behavior: 'instant' });
      else el.scrollBy({ top: direction === 'up' ? -by : by, behavior: 'instant' });
    };
    const pane = (el) => {
      move(el, el.clientHeight, el.scrollHeight);
      return { where: percent(el.scrollTop, el.scrollHeight, el.clientHeight) };
    };
    if (typeof ref === 'number') {
      const c = item(ref, null);
      if (c.error) return c;
      for (let n = c.el; n && n !== document.body && n !== document.documentElement; n = up(n))
        if (canScroll(n)) return pane(n);
    }
    let inner = null;
    let most = 0;
    for (const el of document.querySelectorAll('main,section,article,div,ul')) {
      if (el.clientHeight < 120 || !canScroll(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width * r.height > most) {
        most = r.width * r.height;
        inner = el;
      }
    }
    const doc = document.documentElement;
    const page = () => {
      const before = scrollY;
      move(window, innerHeight, doc.scrollHeight);
      const where = doc.scrollHeight > innerHeight ? percent(scrollY, doc.scrollHeight, innerHeight) : 100;
      return { where, moved: Math.abs(scrollY - before) > 1 };
    };
    if (doc.scrollHeight > innerHeight + 2 && (!inner || doc.scrollHeight - innerHeight > 40)) {
      const r = page();
      if (r.moved || !inner) return r;
    }
    return inner ? pane(inner) : page();
  }

  /** Brings an element into the window for a picture of it; where it is there. */
  async function boxFor(ref) {
    const c = item(ref, null);
    if (c.error) return c;
    c.el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    await sleep(80);
    const r = seenBox(c.el);
    if (!r) return { error: `[${ref}] (${c.it.label}) can't be seen.` };
    return { x: r.left, y: r.top, w: r.width, h: r.height, width: innerWidth };
  }

  /** Whether the page says this anywhere it can be seen. */
  const says = (text) => ({ yes: norm(pageText(true).text).toLowerCase().includes(norm(text).toLowerCase()) });

  /** What the page is telling the user right now: errors, messages, a dialog's first words. */
  const notices = () =>
    all(document, '[role=alert],[role=alertdialog],[role=dialog],dialog[open],[aria-live=assertive]')
      .filter((el) => boxOf(el))
      .map((el) => norm(el.innerText).slice(0, 240))
      .filter(Boolean)
      .slice(0, 6);

  /** Interactive element picker: highlights hovered elements and returns sanitized info on click (Esc cancels). */
  function pickElement() {
    return new Promise((resolve) => {
      const box = document.createElement('div');
      Object.assign(box.style, {
        position: 'fixed',
        pointerEvents: 'none',
        zIndex: '2147483647',
        border: '2px solid #8b92ff',
        background: 'rgba(139, 146, 255, 0.14)',
        borderRadius: '4px',
        transition: 'all 40ms ease-out',
        display: 'none',
      });
      const tip = document.createElement('div');
      Object.assign(tip.style, {
        position: 'fixed',
        top: '12px',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: '2147483647',
        padding: '6px 12px',
        borderRadius: '8px',
        background: '#181b23',
        color: '#f2f3f5',
        border: '1px solid #8b92ff',
        font: '600 13px/1.3 system-ui, sans-serif',
        boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
        pointerEvents: 'none',
      });
      tip.textContent = 'Nightport: click any element to send to chat (Esc to cancel)';
      document.documentElement.append(box, tip);

      const cleanup = () => {
        document.removeEventListener('mousemove', onMove, true);
        document.removeEventListener('click', onClick, true);
        document.removeEventListener('keydown', onKey, true);
        clearTimeout(timer);
        box.remove();
        tip.remove();
      };

      const selectorFor = (el) => {
        const tag = el.tagName.toLowerCase();
        if (el.id) return `${tag}#${el.id}`;
        const cls =
          typeof el.className === 'string'
            ? el.className
                .trim()
                .split(/\s+/)
                .filter(Boolean)
                .slice(0, 3)
                .map((c) => `.${c}`)
                .join('')
            : '';
        return `${tag}${cls}`;
      };

      const onMove = (e) => {
        const el = document.elementFromPoint(e.clientX, e.clientY);
        if (!el || el === box || el === tip) return;
        const r = el.getBoundingClientRect();
        box.style.display = 'block';
        box.style.left = `${r.left}px`;
        box.style.top = `${r.top}px`;
        box.style.width = `${r.width}px`;
        box.style.height = `${r.height}px`;
      };

      const safePageUrl = () => {
        try {
          const u = new URL(pageUrl());
          return `${u.origin}${u.pathname}`;
        } catch {
          return '';
        }
      };

      const onKey = (e) => {
        if (!e.isTrusted || e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        cleanup();
        resolve({ error: 'Cancelled element picker.' });
      };

      const onClick = (e) => {
        if (!e.isTrusted) return;
        e.preventDefault();
        e.stopPropagation();
        const el = document.elementFromPoint(e.clientX, e.clientY);
        cleanup();
        if (!el) {
          resolve({ error: 'No element at click point.' });
          return;
        }
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        const styles = {
          display: cs.display,
          color: cs.color,
          backgroundColor: cs.backgroundColor,
          fontSize: cs.fontSize,
          fontWeight: cs.fontWeight,
          padding: cs.padding,
          margin: cs.margin,
          borderRadius: cs.borderRadius,
        };
        // Never capture form inputs, password fields, or raw outerHTML that could hold hidden tokens or values.
        const isFormOrEditable = Boolean(
          el.closest('input, textarea, select, [contenteditable]') ||
          (el.querySelector && el.querySelector('input, textarea, select, [contenteditable]')),
        );
        const text = isFormOrEditable ? '' : norm(el.innerText || el.textContent || '').slice(0, 240);
        const role = (el.getAttribute && el.getAttribute('role')) || '';
        const ariaLabel =
          !isFormOrEditable && el.getAttribute ? norm(el.getAttribute('aria-label') || '').slice(0, 120) : '';
        resolve({
          url: safePageUrl(),
          title: document.title,
          selector: selectorFor(el),
          tag: el.tagName.toLowerCase(),
          role: role.slice(0, 40),
          ariaLabel,
          rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
          styles,
          text,
        });
      };

      const timer = setTimeout(() => {
        cleanup();
        resolve({ error: 'Element picker timed out after 45 seconds.' });
      }, 45000);

      document.addEventListener('mousemove', onMove, true);
      document.addEventListener('click', onClick, true);
      document.addEventListener('keydown', onKey, true);
    });
  }

  globalThis.__nightport = {
    v: VERSION,
    read,
    find,
    findAt,
    click,
    tick,
    hover,
    drag,
    select,
    type,
    key,
    filePart,
    upload,
    scroll,
    boxFor,
    says,
    pickElement,
    state: () => ({ doc, url: pageUrl(), notices: notices(), width: innerWidth, height: innerHeight }),
  };
})();
