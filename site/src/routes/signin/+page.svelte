<script>
	import { onMount } from 'svelte';
	import Mark from '$lib/components/Mark.svelte';
	import {
		DEFAULT_API_BASE,
		FIREBASE_APP_URL,
		FIREBASE_AUTH_URL,
		FIREBASE_CONFIG,
		exchangeFirebaseToken,
		friendlyAuthError,
		parseSignInParams
	} from '$lib/signin.js';

	const apiBase = typeof __NIGHTPORT_API_BASE__ === 'string' ? __NIGHTPORT_API_BASE__ : DEFAULT_API_BASE;

	/** @type {'checking' | 'ready' | 'invalid' | 'signing-in' | 'exchanging' | 'done'} */
	let phase = $state('checking');
	/** @type {string | null} */
	let error = $state(null);
	/** @type {'google' | 'apple' | null} */
	let activeProvider = $state(null);

	/** @type {{ challenge: string, state: string, redirectUri: string } | null} */
	let request = null;

	/** @type {Promise<{ auth: unknown, authMod: Record<string, any> }> | null} */
	let firebaseReady = null;

	function loadFirebase() {
		if (!firebaseReady) {
			firebaseReady = (async () => {
				const [appMod, authMod] = await Promise.all([
					import(/* @vite-ignore */ FIREBASE_APP_URL),
					import(/* @vite-ignore */ FIREBASE_AUTH_URL)
				]);
				const existing = typeof appMod.getApps === 'function' ? appMod.getApps() : [];
				const app = existing.length ? existing[0] : appMod.initializeApp(FIREBASE_CONFIG);
				// In-memory persistence only: never writes tokens to browser storage.
				let auth;
				try {
					auth = authMod.initializeAuth(app, {
						persistence: authMod.inMemoryPersistence,
						popupRedirectResolver: authMod.browserPopupRedirectResolver
					});
				} catch {
					auth = authMod.getAuth(app);
				}
				return { auth, authMod };
			})();
		}
		return firebaseReady;
	}

	onMount(() => {
		const parsed = parseSignInParams(window.location.search);
		// Remove challenge, state and redirect_uri from the address bar and browser history.
		if (window.location.search || window.location.hash) {
			window.history.replaceState(null, '', window.location.pathname);
		}
		if (!parsed.ok) {
			phase = 'invalid';
			error = parsed.error;
			return;
		}
		request = {
			challenge: parsed.challenge,
			state: parsed.state,
			redirectUri: parsed.redirectUri
		};
		phase = 'ready';
		// Warm the pinned Firebase SDK only after parameters check out so signInWithPopup
		// runs within the click gesture without triggering popup blockers.
		void loadFirebase().catch(() => {
			firebaseReady = null;
		});
	});

	/** @param {'google' | 'apple'} kind */
	async function signInWith(kind) {
		if (!request || phase === 'signing-in' || phase === 'exchanging' || phase === 'done') return;
		error = null;
		activeProvider = kind;
		phase = 'signing-in';

		let firebase = null;
		let firebaseToken = '';
		try {
			firebase = await loadFirebase();
			const { auth, authMod } = firebase;
			const provider =
				kind === 'google'
					? new authMod.GoogleAuthProvider()
					: new authMod.OAuthProvider('apple.com');
			if (kind === 'apple') {
				provider.addScope('email');
				provider.addScope('name');
			}
			const cred = await authMod.signInWithPopup(auth, provider);
			firebaseToken = await cred.user.getIdToken();
		} catch (err) {
			// Reset cached loader if the CDN script failed to load so a retry can try again.
			if (!firebase) firebaseReady = null;
			phase = 'ready';
			activeProvider = null;
			error = friendlyAuthError(err);
			return;
		} finally {
			if (firebase) {
				await firebase.authMod.signOut(firebase.auth).catch(() => {});
			}
		}

		phase = 'exchanging';
		const result = await exchangeFirebaseToken({
			apiBase,
			firebaseToken,
			challenge: request.challenge,
			state: request.state,
			redirectUri: request.redirectUri
		});
		firebaseToken = '';

		if (!result.ok) {
			phase = 'ready';
			activeProvider = null;
			error = result.error;
			return;
		}

		request = null;
		activeProvider = null;
		phase = 'done';
		window.location.assign(result.callbackUrl);
	}
</script>

<svelte:head>
	<title>Sign in to Nightport</title>
	<meta name="robots" content="noindex, nofollow" />
</svelte:head>

<div class="container signin-wrap">
	<section class="signin-card" aria-labelledby="signin-title">
		<div class="signin-head">
			<Mark size={30} />
			<h1 id="signin-title">Sign in to Nightport</h1>
		</div>

		{#if phase === 'checking'}
			<p class="lead">Preparing sign-in...</p>
		{:else if phase === 'invalid'}
			<div class="note error-note" role="alert">
				{error}
			</div>
		{:else if phase === 'done'}
			<div class="note done-note" role="status">
				You're signed in. You can close this tab and go back to Nightport.
			</div>
		{:else}
			<p class="lead">
				Sign in to connect your Nightport account on your computer. Your browser will return to Nightport when
				you're done.
			</p>

			{#if error}
				<div class="note error-note" role="alert">
					{error}
				</div>
			{/if}

			<div class="actions">
				<button
					type="button"
					class="btn btn-primary"
					disabled={phase === 'signing-in' || phase === 'exchanging'}
					onclick={() => signInWith('google')}
				>
					{#if activeProvider === 'google' && phase === 'signing-in'}
						Waiting for Google...
					{:else if activeProvider === 'google' && phase === 'exchanging'}
						Finishing sign-in...
					{:else}
						Continue with Google
					{/if}
				</button>

				<button
					type="button"
					class="btn"
					disabled={phase === 'signing-in' || phase === 'exchanging'}
					onclick={() => signInWith('apple')}
				>
					{#if activeProvider === 'apple' && phase === 'signing-in'}
						Waiting for Apple...
					{:else if activeProvider === 'apple' && phase === 'exchanging'}
						Finishing sign-in...
					{:else}
						Continue with Apple
					{/if}
				</button>
			</div>

			<p class="muted small">
				This page doesn't store your sign-in in this browser.
			</p>
		{/if}
	</section>
</div>

<style>
	.signin-wrap {
		padding-top: 84px;
		padding-bottom: 24px;
		display: flex;
		justify-content: center;
	}
	.signin-card {
		width: 100%;
		max-width: 440px;
		padding: 32px;
		border: 1px solid var(--color-border-subtle);
		border-radius: var(--radius-lg);
		background: var(--color-chrome);
		display: grid;
		gap: 20px;
	}
	.signin-head {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	h1 {
		font-size: 1.6rem;
		letter-spacing: -0.02em;
		line-height: 1.2;
	}
	.lead {
		font-size: 1rem;
		line-height: 1.55;
		color: var(--color-text-2);
	}
	.actions {
		display: grid;
		gap: 12px;
	}
	.actions .btn {
		width: 100%;
		cursor: pointer;
	}
	.actions .btn:disabled {
		opacity: 0.65;
		cursor: wait;
	}
	.error-note {
		margin: 0;
		border-color: oklch(0.65 0.14 25 / 0.55);
		background: oklch(0.65 0.14 25 / 0.1);
		color: var(--color-text);
	}
	.done-note {
		margin: 0;
		border-color: oklch(0.8 0.15 155 / 0.45);
		background: oklch(0.8 0.15 155 / 0.1);
		color: var(--color-text);
	}
	@media (max-width: 480px) {
		.signin-wrap {
			padding-top: 40px;
		}
		.signin-card {
			padding: 24px;
		}
	}
</style>
