import { securityTxtResponse } from '$lib/security-txt.js';

// Built once at deploy time as a static file.
export const prerender = true;

export function GET() {
	return securityTxtResponse();
}
