import { guideText } from '../../../electron/shared/guide.ts';
import { guideHref } from './guide.js';
import { SITE_URL } from './site.js';

export function section(group) {
	return [
		'## ' + group.title,
		SITE_URL + guideHref(group.id),
		...group.topics.map(topic => '### ' + guideText(topic))
	].join('\n\n');
}

export function plain(body) {
	return new Response(body + '\n', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
