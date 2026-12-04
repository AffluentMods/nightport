<script>
	/** Nightport's mark (the app's assets/mark.svg), inline so it needs no request. */
	let { size = 24 } = $props();
	const uid = $props.id();
</script>

<svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
	<defs>
		<linearGradient id={`${uid}-sky`} x1="0" y1="0" x2="0" y2="1">
			<stop offset="0" stop-color="#5468c8" />
			<stop offset="1" stop-color="#a7b6fa" />
		</linearGradient>
		<linearGradient id={`${uid}-water`} x1="0" y1="0" x2="0" y2="1">
			<stop offset="0" stop-color="#4c5ba3" />
			<stop offset="1" stop-color="#262c50" />
		</linearGradient>
		<linearGradient id={`${uid}-beam`} x1="0" y1="0" x2="1" y2="0">
			<stop offset="0" stop-color="#ffb65c" />
			<stop offset="1" stop-color="#ffb65c" stop-opacity="0" />
		</linearGradient>
		<clipPath id={`${uid}-tile`}><rect width="24" height="24" rx="5.4" /></clipPath>
	</defs>
	<g clip-path={`url(#${uid}-tile)`}>
		<rect width="24" height="17.2" fill={`url(#${uid}-sky)`} />
		<rect y="17.2" width="24" height="6.8" fill={`url(#${uid}-water)`} />
		<circle cx="10.6" cy="4.6" r="1.75" fill="#c3cdff" />
		<circle cx="11.5" cy="4.05" r="1.55" fill="#6276d2" />
		<rect x="15.8" y="4.4" width="3.6" height="12.8" fill="#b3c0fc" />
		<rect x="12.3" y="9.2" width="3.9" height="8" fill="#8297f4" />
		<rect x="19" y="6.9" width="5" height="10.3" fill="#8a9ef6" />
		<rect x="13.6" y="10.9" width="1.2" height="1.4" fill="#ffb65c" />
		<rect x="20.6" y="8.7" width="1.2" height="1.4" fill="#ffb65c" />
		<rect x="20.6" y="12" width="1.2" height="1.4" fill="#ffb65c" />
		<rect x="11.8" y="16.9" width="12.2" height="0.9" fill="#14151c" />
		<path d="M0 17.6 L0 15.1 Q4.6 13.7 9.4 17.6 Z" fill="#14151c" />
		<path d="M6.3 7.9 L13.4 5.9 L13.4 11.1 Z" fill={`url(#${uid}-beam)`} />
		<path d="M3.1 15.6 L3.9 9.5 L6.5 9.5 L7.3 15.6 Z" fill="#14151c" />
		<rect x="3.75" y="7.2" width="2.9" height="2.3" fill="#ffc977" />
		<path d="M3.2 7.3 L5.2 5.3 L7.2 7.3 Z" fill="#14151c" />
		<path
			d="M8.2 19.6 h3.6 M7.4 21.2 h5"
			stroke="#8090d8"
			stroke-width="0.7"
			stroke-linecap="round"
			opacity="0.65"
		/>
	</g>
</svg>
