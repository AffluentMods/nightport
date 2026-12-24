import { CONTACT_EMAIL, SITE_URL } from '$lib/site.js';

/** When security.txt stops being valid (RFC 9116 asks for less than a year ahead). Renew it before then. */
export const SECURITY_TXT_EXPIRES = '2027-12-01T00:00:00.000Z';

/**
 * The body of /.well-known/security.txt (and /security.txt), RFC 9116. The disclosure page is
 * always a contact; the email address joins it once CONTACT_EMAIL is set in src/lib/site.js.
 */
export function securityTxt() {
	const lines = [];
	if (CONTACT_EMAIL) lines.push(`Contact: mailto:${CONTACT_EMAIL}`);
	lines.push(
		`Contact: ${SITE_URL}/security-disclosure`,
		`Expires: ${SECURITY_TXT_EXPIRES}`,
		'Preferred-Languages: en',
		`Canonical: ${SITE_URL}/.well-known/security.txt`,
		`Policy: ${SITE_URL}/security-disclosure`,
		`Acknowledgments: ${SITE_URL}/security-disclosure#acknowledgments`
	);
	return `${lines.join('\n')}\n`;
}

export function securityTxtResponse() {
	return new Response(securityTxt(), {
		headers: { 'Content-Type': 'text/plain; charset=utf-8' }
	});
}
