/**
 * The status for a conditional GET whose condition R2 found not met (its `get`
 * with `onlyIf` gave the object without a body). If-Match and
 * If-Unmodified-Since failing is 412; If-None-Match and If-Modified-Since
 * failing means the client's copy is current, which is 304 (RFC 9110, 13.2.2).
 *
 * @param {Headers} headers the request's headers
 * @param {string} etag the object's ETag as served (quoted)
 * @param {Date} uploaded when the object was uploaded (its Last-Modified)
 * @returns {304 | 412}
 */
export function unmetConditionStatus(headers, etag, uploaded) {
	const ifMatch = headers.get('if-match');
	if (ifMatch !== null) {
		const tags = ifMatch.split(',').map((t) => t.trim().replace(/^W\//, ''));
		if (!tags.includes('*') && !tags.includes(etag.replace(/^W\//, ''))) return 412;
	} else {
		const since = headers.get('if-unmodified-since');
		const at = since === null ? NaN : Date.parse(since);
		if (!Number.isNaN(at) && Math.floor(uploaded.getTime() / 1000) > Math.floor(at / 1000)) return 412;
	}
	return 304;
}
