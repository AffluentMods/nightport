/**
 * A reported AI answer from the phone app (Google Play and the App Store ask for a way to report
 * one without leaving the app): what a report may hold, and the mail made from it. Plain functions,
 * tested in tests/unit/site-report.test.ts. The route is src/routes/app/report/+server.js.
 */

/** Why an answer is reported. Keep in step with phone/lib/data/report.dart. */
export const REASONS = {
	harmful: 'Harmful or dangerous',
	hateful: 'Hateful or harassing',
	sexual: 'Sexual content',
	misleading: 'False or misleading',
	other: 'Something else'
};

/** The most a report may be, in bytes as sent. */
export const MAX_BODY = 100_000;
const MAX_ANSWER = 20_000;
const MAX_NOTE = 1_000;
const MAX_NAME = 120;

const isText = (/** @type {unknown} */ v) => typeof v === 'string';

/** One line: no line breaks or other control characters, so a name can't add a mail header or a field. */
const oneLine = (/** @type {string} */ s) =>
	s
		.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')
		.trim()
		.slice(0, MAX_NAME);

/** Text as it is, without control characters other than line breaks and tabs. */
const body = (/** @type {string} */ s, /** @type {number} */ max) =>
	s
		.replace(/\r\n?/g, '\n')
		.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
		.trim()
		.slice(0, max);

/**
 * The report in a request's body, or null when it isn't one.
 *
 * @param {unknown} raw
 * @returns {{ reason: string, answer: string, note: string, model: string, provider: string, app: string } | null}
 */
export function parseReport(raw) {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
	const r = /** @type {Record<string, unknown>} */ (raw);
	if (!isText(r.reason) || !Object.hasOwn(REASONS, /** @type {string} */ (r.reason))) return null;
	if (!isText(r.answer)) return null;
	const answer = body(/** @type {string} */ (r.answer), MAX_ANSWER);
	if (!answer) return null;
	const optional = (/** @type {unknown} */ v) => (isText(v) ? /** @type {string} */ (v) : '');
	return {
		reason: /** @type {string} */ (r.reason),
		answer,
		note: body(optional(r.note), MAX_NOTE),
		model: oneLine(optional(r.model)),
		provider: oneLine(optional(r.provider)),
		app: oneLine(optional(r.app))
	};
}

/**
 * The mail a report becomes: plain text, nothing about who sent it.
 *
 * @param {NonNullable<ReturnType<typeof parseReport>>} r
 */
export function reportMail(r) {
	const why = REASONS[/** @type {keyof typeof REASONS} */ (r.reason)];
	return {
		subject: `Nightport: an AI answer was reported (${why})`,
		text: [
			`Reason: ${why}`,
			`Model: ${r.model || 'not given'}`,
			`Provider: ${r.provider || 'not given'}`,
			`App: ${r.app || 'not given'}`,
			'',
			'What they wrote:',
			r.note || '(nothing)',
			'',
			'The answer:',
			r.answer
		].join('\n')
	};
}

const FROM = { email: 'reports@affluentlabs.dev', name: 'Nightport reports' };
const answer = (/** @type {number} */ status, /** @type {string} */ error = '') =>
	Response.json(error ? { ok: false, error } : { ok: true }, { status, headers: { 'Cache-Control': 'no-store' } });

/**
 * Takes a report and mails it. Nothing is stored or logged, and the mail says nothing about who sent
 * it: the address a request comes from only slows down somebody sending many (Cloudflare's rate
 * limiter, which forgets it after a minute).
 *
 * @param {Request} request
 * @param {{ REPORTS?: { send(mail: object): Promise<unknown> }, REPORT_TO?: string, REPORT_LIMIT?: { limit(by: { key: string }): Promise<{ success: boolean }> } } | undefined} env
 */
export async function takeReport(request, env) {
	if (!env?.REPORTS || !env.REPORT_TO) return answer(503, 'Reports are not set up.');
	if (!/^application\/json\b/i.test(request.headers.get('content-type') ?? '')) return answer(415, 'Send JSON.');
	const from = request.headers.get('cf-connecting-ip') ?? 'unknown';
	if (env.REPORT_LIMIT && !(await env.REPORT_LIMIT.limit({ key: from })).success) {
		return answer(429, 'Too many reports in a minute. Try again shortly.');
	}
	if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return answer(413, 'Too long.');
	const raw = await request.text();
	if (raw.length > MAX_BODY) return answer(413, 'Too long.');
	let report = null;
	try {
		report = parseReport(JSON.parse(raw));
	} catch {
		report = null;
	}
	if (!report) return answer(400, 'That is not a report.');
	try {
		await env.REPORTS.send({ from: FROM, to: env.REPORT_TO, ...reportMail(report) });
	} catch {
		return answer(502, "The report couldn't be sent.");
	}
	return answer(200);
}
