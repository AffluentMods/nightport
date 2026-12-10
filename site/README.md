# Nightport website

Downloads and docs for Nightport, meant for `nightport.affluentlabs.dev`. SvelteKit 2 as a
Cloudflare Worker: pages and static files come from the `ASSETS` binding, installers and
`latest.json` from the `DOWNLOADS` R2 bucket. Same stack as the Skylark website. Not deployed:
`wrangler.jsonc` has no route yet.

```sh
npm ci
npm run dev       # local dev server (reads downloads/ in this folder instead of R2)
npm run build
npm run cf:dev    # build, then run in Cloudflare's runtime locally (local R2)
```

## Pages

`/` home, `/download`, `/docs` (getting started), `/docs/security`, `/privacy`. Every page renders
on the server or at build time and ships no client script. No analytics, cookies, external fonts
or CDNs. Headers: `_headers` for static files, `src/hooks.server.js` for Worker responses, the CSP
in `src/lib/csp.js`.

## Releases

Put the installers and a `latest.json` (Skylark's update manifest format, with the platforms
`windows`, `macos`, `linux` for the AppImage and `linux-deb`) in the R2 bucket. The home and
download pages read `latest.json` on each request (`src/lib/server/release.js`) and link only to
`/downloads/<file name>` on this site, whatever host the manifest's urls name. With no manifest,
the pages say the first release is not out yet. `/app/latest.json` passes the manifest through
unchanged for the in-app updater.

To try a release locally: `npx wrangler r2 object put nightport-downloads/latest.json --local --file <path>`,
then `npm run cf:dev`.
