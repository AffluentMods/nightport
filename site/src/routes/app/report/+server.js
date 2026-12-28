/**
 * Where the phone app sends a reported AI answer (src/lib/report.js). Needs the REPORTS mail binding
 * (wrangler.jsonc) and the REPORT_TO secret, the address the mail goes to; without them it answers
 * 503 and the app shows the contact address instead.
 */
import { takeReport } from '$lib/report.js';

/** @type {import('./$types').RequestHandler} */
export const POST = ({ request, platform }) => takeReport(request, platform?.env);
