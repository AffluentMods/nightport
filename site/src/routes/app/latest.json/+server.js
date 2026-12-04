/**
 * The in-app updater's manifest, passed through from R2 unchanged (it is
 * signed; the app checks the signature, the site does not touch it). A short
 * cache, so a release shows up within minutes.
 */
import { error } from '@sveltejs/kit';

/** @type {import('./$types').RequestHandler} */
export async function GET({ platform }) {
	const obj = await platform?.env?.DOWNLOADS?.get('latest.json');
	if (!obj) error(404, 'Not found');
	return new Response(obj.body, {
		headers: {
			'Content-Type': 'application/json; charset=utf-8',
			'Cache-Control': 'public, max-age=300',
			ETag: obj.httpEtag
		}
	});
}
