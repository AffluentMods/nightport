// The demo's own bar, under the app: that this is a demo, three things to start, a way to skip ahead and to start
// over, and the download. Plain DOM beside the app's page, so nothing of the app knows about it.
import './bar.css';
import { closeQuestions } from './dialogs';
import { said } from './bridge/install';
import { open } from './bridge/state';
import { skipAhead } from './bridge/player';
import { begin, onCoach, type Coach, type StoryId } from './bridge/stories';

const INTRO = 'This is the real app on a made-up project. The answers were written beforehand, and no AI is connected.';
const STORIES: [StoryId, string][] = [
  ['change', 'Change some code'],
  ['compare', 'Try two AIs'],
  ['team', 'Watch a team'],
];

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
};
const button = (text: string, testId: string, run: () => void, className = ''): HTMLButtonElement => {
  const b = el('button', className, text);
  b.type = 'button';
  b.dataset.testid = testId;
  b.addEventListener('click', run);
  return b;
};

const bar = el('section');
bar.id = 'demo-bar';
bar.setAttribute('aria-label', 'About this demo');

const line = el('p', 'demo-line');
line.setAttribute('role', 'status');
const words = el('span', '', INTRO);
line.append(el('strong', 'demo-tag', 'Demo'), words);

const act = button(
  '',
  'demo-act',
  () => {
    closeQuestions();
    coach.act?.run();
  },
  'demo-main',
);
const skip = button('Skip ahead', 'demo-skip', skipAhead);
const now = el('div', 'demo-now');
now.append(act, skip);

const picks = el('div', 'demo-picks');
picks.setAttribute('role', 'group');
picks.setAttribute('aria-label', 'Try one');
for (const [id, label] of STORIES)
  picks.append(
    button(label, `demo-${id}`, () => {
      closeQuestions();
      begin(id);
    }),
  );

const end = el('div', 'demo-end');
// Everything is in this tab's memory, so a fresh page is the whole of it.
end.append(button('Start over', 'demo-over', () => location.reload(), 'demo-quiet'));
const home_ = el('a', 'demo-quiet', 'Website');
home_.href = '/';
home_.title = 'Back to the home page';
home_.dataset.testid = 'demo-home';
end.append(home_);
const get = el('a', 'demo-get', 'Download');
get.href = '/download';
get.dataset.testid = 'demo-download';
end.append(get);

bar.append(line, now, picks, end);
document.documentElement.append(bar);

// First in the page, so the bar is one Tab and Enter away. It shows while it has the focus.
bar.tabIndex = -1;
const jump = el('a', '', 'Skip to the demo’s buttons');
jump.id = 'demo-jump';
jump.href = '#demo-bar';
jump.addEventListener('click', (e) => {
  e.preventDefault();
  bar.focus();
});
document.documentElement.insertBefore(jump, document.body);
// The app puts the focus on a page it opens, and it opens Home by itself here: the first Tab goes to the top all the same.
const first = (e: Event) => {
  removeEventListener('keydown', first, true);
  removeEventListener('pointerdown', first, true);
  if (!(e instanceof KeyboardEvent) || e.key !== 'Tab' || e.shiftKey || e.defaultPrevented) return;
  e.preventDefault();
  jump.focus();
};
addEventListener('keydown', first, true);
addEventListener('pointerdown', first, true);

let coach: Coach = { story: null, text: INTRO, going: false };
let note: ReturnType<typeof setTimeout> | null = null;

function draw(): void {
  if (!note) words.textContent = coach.text;
  bar.classList.toggle('is-note', note !== null);
  act.hidden = !coach.act;
  act.textContent = coach.act?.label ?? '';
  skip.hidden = !coach.going;
  for (const [i, [id]] of STORIES.entries())
    picks.children[i]!.setAttribute('aria-pressed', String(coach.story === id));
}
onCoach((c) => {
  coach = c;
  if (note) clearTimeout(note);
  note = null;
  draw();
});
// Something that only the app can do was pressed: said here for a moment, then the line before is back.
said.addEventListener('needs-app', (e) => {
  if (note) clearTimeout(note);
  note = setTimeout(() => {
    note = null;
    draw();
  }, 7000);
  words.textContent = (e as CustomEvent<string>).detail;
  draw();
});
draw();

// A visitor starts on Home: asked until the app's page listens, and not once they went somewhere themselves.
let asks = 0;
const home = setInterval(() => {
  if (coach.story || asks++ > 200 || document.querySelector('[data-testid="home"]')) clearInterval(home);
  else open({ page: 'home' });
}, 30);
addEventListener('pointerdown', () => clearInterval(home), { once: true, capture: true });
addEventListener('keydown', () => clearInterval(home), { once: true, capture: true });

// The app's page ends where the bar begins.
new ResizeObserver(() => {
  document.documentElement.style.setProperty('--demo-bar', `${bar.offsetHeight}px`);
  window.dispatchEvent(new Event('resize'));
}).observe(bar);
