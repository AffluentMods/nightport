<script>
	/**
	 * A visibly unfinished spot in the copy, for something only the owner can decide.
	 * It says "Placeholder" on the page on purpose, so it can't ship unnoticed.
	 *
	 * @type {{ label: string }}
	 */
	let { label } = $props();
</script>

<span class="placeholder inline"><strong>Placeholder</strong> {label}</span>
