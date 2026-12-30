// Without script, hashes and the setup prompt remain selectable.
for (const b of document.querySelectorAll('button[data-copy]')) {
	const label = b.textContent;
	b.hidden = false;
	b.addEventListener('click', async () => {
		try {
			await navigator.clipboard.writeText(b.dataset.copy);
			b.textContent = 'Copied';
		} catch {
			b.textContent = 'Select it instead';
		}
		setTimeout(() => (b.textContent = label), 1600);
	});
}
