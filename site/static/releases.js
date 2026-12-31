// Keep shared version links usable even when the entry starts collapsed.
function reveal() {
 const link = Array.from(document.querySelectorAll('.journal nav a')).find(a => a.hash === location.hash);
 const entry = link && document.getElementById(link.hash.slice(1));
 const active = link || document.querySelector('.journal nav a');
 document.querySelectorAll('.journal nav a').forEach(a => a.toggleAttribute('aria-current', a === active));
 if (active) active.setAttribute('aria-current','location');
 if (entry) {
  entry.open = true;
  entry.scrollIntoView({block:'start'});
 }
}
window.addEventListener('hashchange', reveal);
document.querySelector('.journal nav')?.addEventListener('click', e => {
 if (e.target.closest('a')?.hash === location.hash) reveal();
});
reveal();
