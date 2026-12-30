---
id: B-09
type: blueprint-card
domain: genre
status: active
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Eight players vote among three short games, play 1 to 3 minutes, podium; each game a plug-in module; bots fill to six.'
when_to_use: 'Building a party game with many short minigames, voting and shared results.'
tags:
  - genre/roblox
---

# B-09 Party minigame arcade: vote, play, podium

**Blueprint.** Servers loop lobby, vote, intro, play and results. Players vote among three short games; each round lasts one to three minutes with a live top-three board; the top three stand on a podium. Coins buy small per-game upgrades, capped so skill still decides rounds.

## Systems

- Each minigame is a server module with the same contract: build, start, step at 20 Hz, input, stop, and its score text. A rounds module runs the loop inside xpcall, so a broken game sends everyone back to the lobby instead of freezing the server.
- One client module per game; one shared HUD; a vote screen and an out panel (revive, spectate or leave).
- Shared rule modules per game so server and client agree; bots in rounds and in the lobby.
- An existing game can be ported in through an adapter with its own Config and fixed settings.

## One tested build's numbers

Lobby 8 seconds, vote 10, intro 5, results 8. Server size 8, bots fill to 6, keeping the same roster between games. The vote never offers the last two games played. Per-game upgrades capped at about +20 percent. A free lobby roll every 3 minutes for cosmetics only.

## Tuning per game (what simulators found)

Bots were superhuman on timing games until given human-like error; a defense game was far too hard for people while bots coasted; an eat-the-town game finished in 12 seconds instead of 30 to 45; a floor game could drop a tile from under a player. Simulate each game with bots and scripted players before Studio.

## Money

VIP, x2 coins and x2 XP passes, a cheap revive (not in every game). Nothing random sold. Item ids at 0 keep items hidden live and free to test in Studio.

## Retention

Per-game all-time boards plus the live board, levels on name tags, quests, a per-game armory, JOIN NEXT GAME that can be switched off (a bot takes the seat), spectating as a ghost, a new game every one to two weeks.

## Tests that pay off

A headless simulator that reads the same Config the game reads, run for many seeds; the pure rule modules run in plain Luau (P-04); a read-only review pass on every batch of changes; then a numbered Studio checklist the owner plays, one letter per fix, that names the exact place file to open.

## Traps

- Measuring a timing window in studs instead of seconds made PERFECT impossible at speed.
- One long floor over 2,048 studs is cut by Roblox: build long courses in segments.
- Bot ids that clash with Studio test players: give bots their own id range.
- A checklist that does not name the place file: the tester opened the standalone game instead of the arcade.
- Gradients multiply colours (yellow turned orange); toasts cut off past about 40 characters.

## Limits

- Numbers here are one tested build's choices from 2026, not Roblox rules: re-check them with a simulator against your own Config before relying on them, and re-check every policy line against the linked docs.

## Review checklist

- [ ] Every minigame follows the module contract and fails back to the lobby.
- [ ] Upgrades are capped so skill decides.
- [ ] Each game is simulated with bots and scripted players.

## Sources

- Developer products, Roblox Creator Docs: https://create.roblox.com/docs/production/monetization/developer-products
- Passes, Roblox Creator Docs: https://create.roblox.com/docs/production/monetization/passes
- Client-server runtime, Roblox Creator Docs: https://create.roblox.com/docs/projects/client-server

Back to [the index](_40-genres-moc.md).
