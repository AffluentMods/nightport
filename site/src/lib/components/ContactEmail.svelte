<script>
	import Placeholder from './Placeholder.svelte';
	import { CONTACT_EMAIL } from '$lib/site.js';

	/**
	 * The contact address as a mail link, or a marked placeholder while there is none
	 * (CONTACT_EMAIL in src/lib/site.js).
	 *
	 * @type {{ subject?: string }}
	 */
	let { subject = '' } = $props();

	const href = $derived(
		CONTACT_EMAIL ? `mailto:${CONTACT_EMAIL}${subject ? `?subject=${encodeURIComponent(subject)}` : ''}` : ''
	);
</script>

{#if CONTACT_EMAIL}<a {href}>{CONTACT_EMAIL}</a>{:else}<Placeholder label="contact email address" />{/if}
