<script>
	// Where your data goes, as three places and the lines between them: your computer talks
	// straight to each provider, and to your phone either over your own network (pinned to the
	// computer's certificate) or, with Pro, through a relay that only ever holds ciphertext.
	const PROVIDERS = ['Anthropic', 'OpenAI', 'Google', 'OpenRouter'];
</script>

<figure class="flow" aria-labelledby="flow-caption">
	<div class="node computer">
		<p class="node-kind">Your computer</p>
		<p class="node-title">Nightport</p>
		<ul class="node-facts">
			<li><span class="tick" aria-hidden="true"></span>Keys kept encrypted</li>
			<li><span class="tick" aria-hidden="true"></span>Chats and notes as files you own</li>
		</ul>
	</div>

	<div class="link to-providers" aria-hidden="true"><span class="line"></span><span class="label"><span class="narrow">Computer to provider:&nbsp;</span>Direct, over HTTPS</span></div>

	<div class="node providers">
		<p class="node-kind">Model providers</p>
		<p class="node-title">Only the one you picked</p>
		<ul class="chips">
			{#each PROVIDERS as p (p)}<li>{p}</li>{/each}
		</ul>
	</div>

	<div class="link to-phone" aria-hidden="true">
		<span class="line"></span>
		<span class="label"><span class="narrow">Computer to phone:&nbsp;</span>Home network or Tailscale, certificate pinned</span>
	</div>

	<div class="node phone">
		<p class="node-kind">Your phone</p>
		<p class="node-title">Nightport app</p>
		<p class="soon">Coming soon</p>
	</div>

	<div class="relay" aria-hidden="true">
		<span class="line dashed"></span>
		<span class="relay-box">Pro relay: end-to-end encrypted, holds ciphertext only</span>
	</div>

	<figcaption id="flow-caption" class="visually-hidden">
		Nightport on your computer keeps your keys encrypted and sends each
		message directly to the provider you picked: Anthropic, OpenAI, Google or OpenRouter. Your phone
		reaches the computer over your home network or Tailscale, on a connection pinned to the
		computer's certificate, or away from home through the optional Pro relay, which is end-to-end
		encrypted and only ever holds ciphertext.
	</figcaption>
</figure>

<style>
	.flow {
		margin: 0;
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(90px, 0.8fr) minmax(0, 1fr);
		grid-template-rows: auto auto auto;
		grid-template-areas:
			'computer to-providers providers'
			'to-phone . .'
			'phone relay relay';
		gap: 0;
		padding: clamp(20px, 3vw, 32px);
		border: 1px solid var(--color-border-subtle);
		border-radius: var(--radius-xl);
		background:
			radial-gradient(60% 70% at 20% 20%, rgb(123 131 255 / 0.08), transparent 70%),
			var(--color-chrome);
	}
	.node {
		display: grid;
		gap: 6px;
		align-content: start;
		padding: 18px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-raised);
	}
	.computer {
		grid-area: computer;
		border-color: var(--color-brand-line);
		box-shadow: 0 0 0 4px rgb(123 131 255 / 0.08);
	}
	.providers {
		grid-area: providers;
	}
	.phone {
		grid-area: phone;
	}
	.node-kind {
		color: var(--color-text-3);
		font-size: 13.5px;
	}
	.node-title {
		color: var(--color-text);
		font-weight: 650;
		font-size: 17px;
	}
	.node-facts {
		list-style: none;
		margin: 6px 0 0;
		padding: 0;
		display: grid;
		gap: 6px;
		color: var(--color-text-2);
		font-size: 14.5px;
	}
	.node-facts li {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.tick {
		flex: none;
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--color-ok);
	}
	.chips {
		list-style: none;
		margin: 6px 0 0;
		padding: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.chips li {
		padding: 3px 9px;
		border: 1px solid var(--color-border);
		border-radius: 7px;
		color: var(--color-text-2);
		font-size: 13.5px;
	}
	.soon {
		width: fit-content;
		padding: 1px 8px;
		border-radius: 999px;
		background: var(--color-overlay);
		color: var(--color-text-3);
		font-size: 12.5px;
	}

	.link {
		position: relative;
		display: grid;
		place-items: center;
	}
	.to-providers {
		grid-area: to-providers;
		padding: 0 8px;
	}
	.to-providers .line {
		position: absolute;
		left: 0;
		right: 0;
		top: 50%;
		height: 2px;
		background: linear-gradient(90deg, var(--color-brand) 0 50%, transparent 50%) 0 0 / 14px 2px repeat-x;
		animation: flow-x 1.2s linear infinite;
	}
	.to-phone {
		grid-area: to-phone;
		justify-items: start;
		min-height: 96px;
		padding-left: 28px;
	}
	.to-phone .line {
		position: absolute;
		left: 26px;
		top: 0;
		bottom: 0;
		width: 2px;
		background: linear-gradient(180deg, var(--color-ok) 0 50%, transparent 50%) 0 0 / 2px 14px repeat-y;
		animation: flow-y 1.2s linear infinite;
	}
	.to-phone .label {
		margin-left: 18px;
	}
	.label {
		position: relative;
		padding: 3px 9px;
		border-radius: 999px;
		background: var(--color-page);
		border: 1px solid var(--color-border-subtle);
		color: var(--color-text-2);
		font-size: 13px;
		text-align: center;
	}
	.relay {
		grid-area: relay;
		position: relative;
		display: flex;
		align-items: center;
		padding-left: 12px;
	}
	.relay .line {
		position: absolute;
		left: 0;
		width: 40px;
		top: 50%;
		height: 2px;
		background: linear-gradient(90deg, var(--color-text-4) 0 50%, transparent 50%) 0 0 / 10px 2px repeat-x;
		animation: flow-x 1.6s linear infinite;
	}
	.relay-box {
		margin-left: 40px;
		padding: 12px 14px;
		border: 1px dashed var(--color-border-control);
		border-radius: var(--radius);
		color: var(--color-text-2);
		font-size: 14px;
		line-height: 1.45;
	}

	@keyframes flow-x {
		to {
			background-position: 14px 0;
		}
	}
	@keyframes flow-y {
		to {
			background-position: 0 14px;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.line {
			animation: none !important;
		}
	}

.narrow {
		display: none;
	}
	@media (max-width: 760px) {
		.narrow {
			display: inline;
		}
		.flow {
			grid-template-columns: 1fr;
			grid-template-areas:
				'computer'
				'to-providers'
				'providers'
				'to-phone'
				'phone'
				'relay';
			row-gap: 0;
		}
		.to-providers {
			min-height: 72px;
			justify-items: start;
			padding-left: 46px;
		}
		.to-providers .line {
			left: 26px;
			right: auto;
			top: 0;
			bottom: 0;
			width: 2px;
			height: auto;
			background: linear-gradient(180deg, var(--color-brand) 0 50%, transparent 50%) 0 0 / 2px 14px repeat-y;
			animation-name: flow-y;
		}
		.relay {
			padding: 14px 0 0;
		}
		.relay .line {
			display: none;
		}
		.relay-box {
			margin-left: 0;
		}
	}
</style>
