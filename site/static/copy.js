// The download page's Copy buttons: shown only when this runs, so without it the hashes are plain
// text to select. Copies the hash and says so for a moment.
for (const b of document.querySelectorAll('button[data-copy]')) {
	b.hidden = false;
	b.addEventListener('click', async () => {
		try {
			await navigator.clipboard.writeText(b.dataset.copy);
			b.textContent = 'Copied';
		} catch {
			b.textContent = 'Select it instead';
		}
		setTimeout(() => (b.textContent = 'Copy'), 1600);
	});
}
