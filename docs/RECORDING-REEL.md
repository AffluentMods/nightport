# Recording mode in a vertical walkthrough

In Brain, search for "record an app demo" and open the app walkthrough. This is a repeatable check for its Lime Lantern example on Windows. Use a rebuilt public Electron bundle and a fresh output directory.

```powershell
$env:NIGHTPORT_EDITION = 'public'
$env:NIGHTPORT_REEL = Join-Path $PWD ("out/reel/" + [guid]::NewGuid())
try {
  node_modules/.bin/playwright.cmd test tests/e2e/recording-reel.spec.ts tests/e2e/process-video.spec.ts --workers=1
} finally {
  Remove-Item Env:NIGHTPORT_REEL
}
```

The fixture creates a disposable workspace with fake providers. The second test file checks discovery in Brain. Without NIGHTPORT_REEL the recording test skips screenshots.

| Seconds | What to show | How to check |
| --- | --- | --- |
| 0 to 3 | Same name in a title and a message | Read both occurrences on a phone with the sound off. |
| 3 to 7 | Ctrl+K, search for recording mode, Enter | Use search0 through search14 in numeric order. Show the complete selected action before the cut. |
| 7 to 10 | Title gets a stand-in | Use the same crop and take. The replacement varies across sessions. |
| 10 to 14 | The sentence still includes Lime Lantern | Keep the title visible and shift the underline to the message. |
| 14 to 18 | What would you check before sharing? | Leave time for the checklist and keep the bottom clear for player controls. |

Review every frame containing UI, including transitions, for paths, account labels and notifications. Check the exported file at full resolution and in a mobile preview with controls visible. The test covers the title and this message only. It cannot certify the privacy of another workspace or footage. Label edited captures and synthetic content accurately.
