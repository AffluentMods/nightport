// A question of the app opens with showModal, which lies over the whole window and makes the demo's bar dead. Here it
// opens inside the app's part of the page instead (bar.css), over everything else of the app, and the bar goes on
// working. What showModal gives for free is added back: nothing of the app behind it can be pressed or focused,
// Escape closes it, and readers are told that it is modal.
const open = new Set<HTMLDialogElement>();
const last = () => {
  for (const d of open) if (!d.open || !d.isConnected) open.delete(d);
  return [...open].at(-1);
};
/** As Escape does in a browser: the app is asked first, and a dialog it doesn't look after just closes. */
const cancel = (d: HTMLDialogElement) => {
  if (d.dispatchEvent(new Event('cancel', { cancelable: true }))) d.close();
};

HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
  last();
  this.setAttribute('aria-modal', 'true');
  this.classList.add('in-demo');
  this.style.zIndex = String(1000 + open.size);
  this.show();
  open.add(this);
};

/** The app behind the last question, which a press or the focus must not reach. */
const behind = (to: EventTarget | null, d: HTMLDialogElement) =>
  to instanceof Node && document.body.contains(to) && !d.contains(to);

for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'contextmenu'] as const)
  addEventListener(
    type,
    (e) => {
      const d = last();
      if (!d || !behind(e.target, d)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      // A press beside a dialog counts as one on the dialog itself, as it does on a browser's own shade.
      const { clientX, clientY } = e;
      d.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY }));
    },
    true,
  );
addEventListener('focusin', (e) => {
  // A dialog that is just being taken away hands the focus back first, so this looks a moment later.
  queueMicrotask(() => {
    const d = last();
    if (d && behind(e.target, d)) d.querySelector<HTMLElement>('button, a[href], input, select, textarea')?.focus();
  });
});
addEventListener('keydown', (e) => {
  const d = last();
  if (e.key !== 'Escape' || e.defaultPrevented || !d) return;
  e.preventDefault();
  cancel(d);
});

/** Before the bar does something: a question that was left open is answered with no, or it would lie over it. */
export function closeQuestions(): void {
  for (let n = 0, d = last(); d && n < 10; n++, d = last()) {
    cancel(d);
    open.delete(d);
  }
}
