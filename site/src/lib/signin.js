// Desktop browser sign-in validation, Firebase config, and backend code exchange.
// Pure ES module with no browser-only top-level calls so unit tests can import it directly.

export const DEFAULT_API_BASE = 'https://relay.affluentlabs.dev';

/** Pinned Firebase JS SDK modular CDN version (loaded directly by the browser, no npm dependency). */
export const FIREBASE_SDK_VERSION = '13.4.0';
export const FIREBASE_APP_URL = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-app.js`;
export const FIREBASE_AUTH_URL = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-auth.js`;

/** Public Firebase web app config for Nightport. */
export const FIREBASE_CONFIG = Object.freeze({
	apiKey: 'AIzaSyD70OSugeDjxLKqAsuQ3W470XlrBglAkdg',
	authDomain: 'nightport-bd683.firebaseapp.com',
	projectId: 'nightport-bd683',
	appId: '1:346193801300:web:0e18fd46de3b5010553dc1',
	messagingSenderId: '346193801300'
});

const REDIRECT_URI_RE = /^http:\/\/(127\.0\.0\.1|localhost):([1-9][0-9]{3,4})\/callback$/;
const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;
const STATE_RE = /^[A-Za-z0-9_-]{16,128}$/;
const CODE_RE = /^[A-Za-z0-9._~-]{16,256}$/;

/**
 * Validates that a desktop redirect_uri is strictly `http://127.0.0.1:<port>/callback`
 * or `http://localhost:<port>/callback` with port 1024-65535 and nothing else in it.
 * @param {unknown} raw
 * @returns {string | null}
 */
export function validateRedirectUri(raw) {
	if (typeof raw !== 'string' || raw.length === 0 || raw.length > 512) return null;
	const match = REDIRECT_URI_RE.exec(raw);
	if (!match) return null;
	const port = Number(match[2]);
	if (!Number.isInteger(port) || port < 1024 || port > 65535) return null;
	let parsed;
	try {
		parsed = new URL(raw);
	} catch {
		return null;
	}
	if (parsed.protocol !== 'http:') return null;
	if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
	if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') return null;
	if (parsed.port !== String(port)) return null;
	if (parsed.pathname !== '/callback') return null;
	if (parsed.toString() !== raw) return null;
	return raw;
}

/**
 * Validates a PKCE S256 challenge (exactly 43 base64url characters).
 * @param {unknown} raw
 * @returns {string | null}
 */
export function validateChallenge(raw) {
	if (typeof raw !== 'string') return null;
	return CHALLENGE_RE.test(raw) ? raw : null;
}

/**
 * Validates an OAuth state token (16-128 base64url characters).
 * @param {unknown} raw
 * @returns {string | null}
 */
export function validateState(raw) {
	if (typeof raw !== 'string') return null;
	return STATE_RE.test(raw) ? raw : null;
}

/**
 * Normalizes and validates the backend API base URL.
 * Allows https origins, or http://127.0.0.1:<port> / http://localhost:<port> for local dev testing.
 * @param {unknown} raw
 * @returns {string | null}
 */
export function normalizeApiBase(raw) {
	const value = typeof raw === 'string' && raw.trim() ? raw.trim().replace(/\/+$/, '') : DEFAULT_API_BASE;
	let parsed;
	try {
		parsed = new URL(value);
	} catch {
		return null;
	}
	if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
	if (parsed.pathname !== '/' && parsed.pathname !== '') return null;
	if (parsed.protocol === 'https:') return parsed.origin;
	if (
		parsed.protocol === 'http:' &&
		(parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') &&
		parsed.port
	) {
		const port = Number(parsed.port);
		if (Number.isInteger(port) && port >= 1 && port <= 65535) return parsed.origin;
	}
	return null;
}

/**
 * Reads and validates `challenge`, `state`, and `redirect_uri` from a query string or URLSearchParams.
 * @param {string | URLSearchParams} search
 * @returns {{ ok: true, challenge: string, state: string, redirectUri: string } | { ok: false, error: string }}
 */
export function parseSignInParams(search) {
	const params = search instanceof URLSearchParams ? search : new URLSearchParams(search);
	const challenges = params.getAll('challenge');
	const states = params.getAll('state');
	const redirects = params.getAll('redirect_uri');

	if (challenges.length === 0 && states.length === 0 && redirects.length === 0) {
		return {
			ok: false,
			error: 'Open this page from Nightport on your computer to sign in.'
		};
	}

	if (challenges.length !== 1 || states.length !== 1 || redirects.length !== 1) {
		return {
			ok: false,
			error: "This sign-in link isn't valid. Close this tab and try signing in from Nightport again."
		};
	}

	const challenge = validateChallenge(challenges[0]);
	const state = validateState(states[0]);
	const redirectUri = validateRedirectUri(redirects[0]);

	if (!challenge || !state || !redirectUri) {
		return {
			ok: false,
			error: "This sign-in link isn't valid. Close this tab and try signing in from Nightport again."
		};
	}

	return { ok: true, challenge, state, redirectUri };
}

/**
 * Builds the validated desktop callback URL with `code` and `state` query parameters.
 * @param {string} redirectUri
 * @param {unknown} code
 * @param {unknown} state
 * @returns {string | null}
 */
export function buildCallbackUrl(redirectUri, code, state) {
	const validRedirect = validateRedirectUri(redirectUri);
	const validState = validateState(state);
	if (!validRedirect || !validState) return null;
	if (typeof code !== 'string' || !CODE_RE.test(code)) return null;
	const url = new URL(validRedirect);
	url.searchParams.set('code', code);
	url.searchParams.set('state', validState);
	return url.toString();
}

/**
 * Maps a Firebase Auth error code to a plain, friendly message.
 * @param {unknown} err
 * @returns {string}
 */
export function friendlyAuthError(err) {
	const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
	switch (code) {
		case 'auth/popup-closed-by-user':
		case 'auth/cancelled-popup-request':
			return 'Sign-in was cancelled. You can try again below.';
		case 'auth/popup-blocked':
			return 'Your browser blocked the sign-in window. Allow popups for this site and try again.';
		case 'auth/network-request-failed':
			return "Couldn't reach the sign-in service. Check your connection and try again.";
		case 'auth/account-exists-with-different-credential':
			return 'An account with this email already uses the other sign-in method. Try that one instead.';
		case 'auth/too-many-requests':
			return 'Too many sign-in attempts. Wait a minute and try again.';
		default:
			return "Sign-in didn't finish. Please try again.";
	}
}

/**
 * Exchanges a Firebase ID token for a single-use PKCE desktop sign-in code via POST /v1/auth/code.
 * @param {{
 *   apiBase?: string,
 *   firebaseToken: string,
 *   challenge: string,
 *   state: string,
 *   redirectUri: string,
 *   fetchImpl?: typeof fetch
 * }} input
 * @returns {Promise<{ ok: true, callbackUrl: string } | { ok: false, error: string }>}
 */
export async function exchangeFirebaseToken(input) {
	const apiOrigin = normalizeApiBase(input.apiBase);
	const challenge = validateChallenge(input.challenge);
	const state = validateState(input.state);
	const redirectUri = validateRedirectUri(input.redirectUri);
	if (!apiOrigin || !challenge || !state || !redirectUri) {
		return {
			ok: false,
			error: "This sign-in link isn't valid. Close this tab and try signing in from Nightport again."
		};
	}
	if (typeof input.firebaseToken !== 'string' || !input.firebaseToken.trim()) {
		return { ok: false, error: "Sign-in didn't finish. Please try again." };
	}

	const doFetch = input.fetchImpl ?? fetch;
	let res;
	try {
		res = await doFetch(`${apiOrigin}/v1/auth/code`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			credentials: 'omit',
			cache: 'no-store',
			referrerPolicy: 'no-referrer',
			body: JSON.stringify({
				firebaseToken: input.firebaseToken,
				challenge,
				state,
				redirectUri
			})
		});
	} catch {
		return {
			ok: false,
			error: "Couldn't reach Nightport's sign-in server. Check your connection and try again."
		};
	}

	let payload = null;
	try {
		payload = await res.json();
	} catch {
		payload = null;
	}

	if (!res.ok || !payload || payload.ok !== true || !payload.data || typeof payload.data !== 'object') {
		const msg =
			payload && typeof payload.error === 'string' && payload.error.trim()
				? payload.error.trim()
				: 'Could not complete sign-in. Close this tab and try again from Nightport.';
		return { ok: false, error: msg };
	}

	const returnedCode = payload.data.code;
	const returnedState = payload.data.state;
	if (returnedState !== state) {
		return {
			ok: false,
			error: 'The sign-in response did not match this request. Close this tab and try again from Nightport.'
		};
	}

	const callbackUrl = buildCallbackUrl(redirectUri, returnedCode, returnedState);
	if (!callbackUrl) {
		return {
			ok: false,
			error: 'Could not complete sign-in. Close this tab and try again from Nightport.'
		};
	}

	return { ok: true, callbackUrl };
}
