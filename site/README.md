# Nightport website

Downloads, docs, pricing and the account pages for Nightport, at `nightport.affluentlabs.dev`.
SvelteKit 2 as a Cloudflare Worker: pages and static files come from the `ASSETS` binding,
installers and `latest.json` from the `DOWNLOADS` R2 bucket.
`wrangler.jsonc` has the route; the first deploy is below.

```sh
npm ci
npm run dev       # local dev server (reads downloads/ in this folder instead of R2)
npm run build
npm run cf:dev    # build, then run in Cloudflare's runtime locally (local R2)
```

## Pages

`/` home, `/features`, `/pricing`, `/download`, `/changelog`, `/docs` (getting started),
`/docs/security`, `/faq`, `/support`, `/account`, `/delete-account` (the account deletion page for
Google Play), `/security-disclosure`, `/privacy`, `/terms`, `/subprocessors`, `/signin` (the
account's sign-in page, the one page with a script of its own), `/search` (the docs search, a plain form), and `/sitemap.xml`, `/llms.txt`, `robots.txt`,
`/.well-known/security.txt` (also at `/security.txt`). Every page except `/signin` renders on the
server or at build time and ships no client script, apart from `/copy.js` on `/download`: it only shows
the Copy buttons beside each SHA-256, which stay hidden without it.

Facts the pages share (Pro's price, the contact address, the repository link) are in
`src/lib/site.js`; the outside services in `src/lib/services.js`. `Placeholder.svelte` shows a
dashed box where `CONTACT_EMAIL` or `REPO_URL` is empty; both are set. No analytics, cookies, external fonts
or CDNs. Headers: `_headers` for static files, `src/hooks.server.js` for Worker responses, the CSP
in `src/lib/csp.js`.

## Releases

Put the installers and a `latest.json` (the format in `electron/update/manifest.ts`, with the platforms
`windows`, `macos`, `linux` for the AppImage and `linux-deb`) in the R2 bucket. The home and
download pages read `latest.json` on each request (`src/lib/server/release.js`) and link only to
`/downloads/<file name>` on this site, whatever host the manifest's urls name. With no manifest,
the pages say the first release is not out yet. `/app/latest.json` passes the manifest through
unchanged for the in-app updater.

To try a release locally: `npx wrangler r2 object put nightport-downloads/latest.json --local --file <path>`,
then `npm run cf:dev`.

## Deploying

### The first time

Run these from this folder (`site/`), on the PC that has the Cloudflare account:

1. `npm ci`
2. `npx wrangler login`
3. `npx wrangler r2 bucket create nightport-downloads`
4. `npm run upload -- <file> [file...]` for the installers and `latest.json` (from `downloads/`,
   or `--all`). Skip it until there is a release: the pages say the first release is not out yet.
5. `npm run deploy`: refuses uncommitted changes, builds, deploys, then checks every page 8 times. The
   first one makes the DNS record and the certificate (the custom domain in `wrangler.jsonc`).
6. In RevenueCat, change the Web Purchase Link's Terms URL to
   `https://nightport.affluentlabs.dev/terms`.

### After that

```sh
npm run upload -- <file> [file...] # installers and latest.json from downloads/ to R2 (--all for everything)
npm run deploy                     # refuses uncommitted changes, builds, deploys, then checks every page 8 times
```

If the check after a deploy reports failures, run `npm run deploy` again (Cloudflare's edge once
served half the requests as 404 after a deploy; a second deploy of the same build fixed it).

`security.txt` expires on 1 December 2027 (`src/lib/security-txt.js`): renew the date before then.
