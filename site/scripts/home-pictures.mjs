// Cuts and packs the pictures of the app on the site's pages with ffmpeg, into static/media/home.
//   node site/scripts/home-pictures.mjs <captures>
// <captures> holds: wide/ (demo-pictures at 1280x800), tall/ (1280x1120), team/ (1280x960), narrow/ (430x720), narrow-tall/ (430x1040), mid/ (640x640),
// phone/store-home.png and phone/store-ok.png (phone/test/look/look_shots.dart), cap/tab-huddles.png and huddle-narrow.png
// (tests/e2e/site-media.spec.ts). All of it the real app on made-up projects.
// Each cut is given in the app's own pixels; the files hold two for each.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const from = process.argv[2];
if (!from) throw new Error('Usage: home-pictures.mjs <captures>');
const out = path.join(import.meta.dirname, '../static/media/home');
mkdirSync(out, { recursive: true });

/** name, file, [x, y, width, height] or null, scale of the file, widths to write */
const CUTS = [
	['hero', 'wide/compare-done.png', null, 2, [1280, 2048]],
	['hero-narrow', 'narrow/home.png', null, 2, [780]],
	['job-change', 'tall/change-diff.png', [272, 131, 936, 667], 2, [936, 1500]],
	['job-write', 'mid/write.png', [10, 158, 580, 474], 2, [580, 1040]],
	['job-team', 'team/team-done.png', [334, 172, 806, 676], 2, [806, 1300]],
	['huddle', 'cap/tab-huddles.png', [520, 160, 826, 672], 1.5013, [826, 1240]],
	['ask', 'wide/change-ask.png', [288, 246, 904, 372], 2, [904, 1400]],
	['undo', 'wide/change-undo.png', [374, 202, 532, 396], 2, [1064]],
	// For a phone: the same moments in a narrow window, so the words keep their size.
	['job-change-narrow', 'narrow-tall/change-diff.png', [14, 140, 364, 680], 2, [700]],
	['job-write-narrow', 'narrow-tall/write.png', [6, 146, 372, 536], 2, [700]],
	['job-team-narrow', 'narrow-tall/team-done.png', [10, 128, 366, 718], 2, [700]],
	['huddle-narrow', 'cap/huddle-narrow.png', [8, 145, 404, 958], 1.5, [606]],
	['ask-narrow', 'narrow-tall/change-ask.png', [16, 390, 354, 392], 2, [700]],
	// Features and Get started.
	['setup', 'tall/setup.png', [272, 100, 1008, 780], 2, [1008, 1500]],
	['setup-narrow', 'narrow-tall/setup.png', [10, 146, 410, 640], 2, [700]],
	['first-question', 'wide/first-question.png', [370, 104, 812, 350], 2, [812, 1400]],
	['first-question-narrow', 'narrow-tall/first-question.png', [4, 96, 422, 422], 2, [700]],
	['first-answer', 'wide/question.png', [340, 152, 800, 472], 2, [800, 1400]],
	['first-answer-narrow', 'narrow-tall/question.png', [6, 156, 372, 574], 2, [700]],
	['accounts', 'wide/accounts.png', [544, 74, 698, 360], 2, [698, 1396]],
	['accounts-narrow', 'mid/accounts.png', [228, 85, 384, 351], 2, [700]],
	['compare', 'tall/compare-form.png', [358, 122, 832, 648], 2, [832, 1500]],
	['compare-narrow', 'narrow-tall/compare-form.png', [6, 146, 418, 768], 2, [700]],
	['find', 'wide/library.png', [366, 78, 822, 342], 2, [822, 1500]],
	['find-narrow', 'narrow-tall/library.png', [6, 56, 418, 524], 2, [700]],
	['schedules', 'wide/schedule-new.png', [374, 124, 532, 552], 2, [1064]],
	['schedules-narrow', 'narrow-tall/schedule-new.png', [24, 244, 390, 552], 2, [700]],
	['help', 'wide/help.png', [362, 84, 828, 700], 2, [828, 1500]],
	['help-narrow', 'narrow-tall/help.png', [18, 88, 394, 742], 2, [700]],
	['phone-home', 'phone/store-home.png', null, 1, [620]],
	['phone-ask', 'phone/store-ok.png', null, 1, [620]]
];
for (const [name, file, cut, s, widths] of CUTS)
	// The phone app's pictures come from its own test, so they may be missing here.
	if (!file.startsWith('phone/') || existsSync(path.join(from, file)))
	for (const w of widths) {
		const crop = cut ? `crop=${[cut[2], cut[3], cut[0], cut[1]].map((n) => Math.round(n * s)).join(':')},` : '';
		execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', path.join(from, file), '-vf', `${crop}scale=${w}:-2:flags=lanczos`, '-quality', '80', path.join(out, `${name}-${w}.webp`)], { stdio: 'inherit' });
	}
