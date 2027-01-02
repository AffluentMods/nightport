// The comparison on a narrow page, where its tables are cards: one app beside Nightport and only the first group
// open. The page is sent with everything open, so without this file nothing is hidden. Keep the width the same as in
// FactTable.svelte.
const groups = [...document.querySelectorAll('.many details')];

/** Opens the group a link points into, also when it was closed by hand. */
function reveal() {
	const target = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
	const group = target && target.closest('.many details');
	if (!group) return;
	group.open = true;
	target.scrollIntoView({ block: 'start' });
}

if (matchMedia('(max-width: 1279px)').matches) {
	const all = document.querySelector('input[name=app][value=all]');
	const first = document.querySelector('input[name=app][value=t3code]');
	// A choice the browser kept from last time stays.
	if (all && all.checked && first) first.checked = true;
	groups.forEach((g, i) => (g.open = i === 0));
}
reveal();
addEventListener('hashchange', reveal);
// A second press on the same link doesn't change the address, so it is not a hashchange.
document.addEventListener('click', (e) => {
	const link = e.target.closest('a[href^="#"]');
	if (link && link.hash === location.hash) reveal();
});
