# The live demo

The app's own page, running in a browser on a made-up project. It is the real interface from `src/`, so it can't show
something the app doesn't have. Only what answers it is different: `demo/bridge` stands where the app's own bridge
(`electron/preload.ts`) is, and answers from memory.

- No AI is connected. Every answer was written beforehand, and the bar at the bottom says so.
- Nothing is sent anywhere, and nothing is kept: what the page saves goes to memory and is gone with the tab.
- Three things can be started: change some code, try the same job with two AIs, watch a team.
- What only the app can do says "This part needs the app on your computer".

## Build, look, check

```
npx vite build -c vite.demo.config.mts    # writes demo/dist (about 2 seconds)
node demo/tools/serve.mjs 4170            # serves it as the website would, and prints the address
npx tsc --noEmit -p demo                  # the answers still fit the app's shape
node demo/tests/run.mjs [folder]          # presses through it in Edge at 1440, 1024 and 390 wide; pictures in the folder
```

`demo/dist` is a build, so it is not in git. `npm run build` in `site` makes it and puts it in
`site/static/demo/`, so the address is `/demo/`. The site's security rules (`site/src/lib/csp.js`) are written into the page at build time, since
the site sends none for scripts with its static files. The page can't be put in a frame. The bar links to `/` and
`/download`.

## Where things are

| File | What it holds |
|---|---|
| `bridge/world.ts` | the project, its files and the finished chats |
| `bridge/diffs.ts` | what the made-up changes look like, line by line |
| `bridge/stories.ts` | the three scripts |
| `bridge/state.ts` | what the demo knows right now, and the events the page listens to |
| `bridge/guides.ts` | the app's own guides, fetched only when somebody opens them |
| `bridge/answers.ts` | every call that is answered, checked against `NightportApi` |
| `bridge/install.ts` | puts it in place, and closes what would leave the page |
| `bar.ts`, `bar.css` | the bar under the app, and the link at the start of the page that leads to it |
| `dialogs.ts` | keeps the app's questions inside the app's part, so the bar can always be pressed |

When the app gets a new call, the demo says it needs the app until `answers.ts` has it. When a call changes its shape,
the type check of `demo` fails.
