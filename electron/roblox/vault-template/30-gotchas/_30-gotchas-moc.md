---
id: MOC-30
type: moc
domain: engineering
status: active
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Index of the gotcha cards: deprecated APIs, races and security holes, one line each.'
when_to_use: 'Before handing in a build or reviewing a diff, and whenever an old tutorial or snippet is being reused.'
tags:
  - playbook/roblox
  - moc
---

# 30 Gotchas

Short cards for the mistakes that break Roblox games most often: deprecated APIs, races, and security holes. Each says what goes wrong and what to do instead. Check a diff against this list before handing in a build.

- [G-001](G-001-wait-spawn-delay.md) wait, spawn and delay are superseded and throttled: use the task library.
- [G-002](G-002-tick-and-time.md) tick() is not synced and depends on time zone: use os.clock, GetServerTimeNow or DateTime.
- [G-003](G-003-humanoid-loadanimation.md) Load animations through the Animator, never Humanoid:LoadAnimation.
- [G-004](G-004-raycast-not-findpartonray.md) Use workspace:Raycast with RaycastParams instead of the deprecated FindPartOnRay.
- [G-005](G-005-body-movers.md) Use LinearVelocity, AlignPosition and other constraints, not BodyVelocity or BodyGyro.
- [G-006](G-006-legacy-chat.md) Chat goes through TextChatService; the legacy Chat service is retired.
- [G-007](G-007-touchenabled-for-ui.md) Pick UI and prompts by UserInputService.PreferredInput, not TouchEnabled.
- [G-008](G-008-contextactionservice.md) New controls use the Input Action System; ContextActionService binding is planned for deprecation.
- [G-009](G-009-motor6d-edits.md) R15 joints are AnimationConstraints now: write Transform, never C0 or C1.
- [G-010](G-010-player-added-race.md) Connect PlayerAdded and also loop over existing players, or some players never load.
- [G-011](G-011-character-added-every-spawn.md) Set up per-character state on every CharacterAdded; keep lasting state on the Player.
- [G-012](G-012-datastore-keys-from-names.md) Per-player keys use the UserId in a fixed pattern, never names or random ids.
- [G-013](G-013-getchildren-order.md) GetChildren order is not guaranteed: sort explicitly.
- [G-014](G-014-random-not-math-random.md) Use a Random object per system, seeded in tests; roll loot only on the server.
- [G-015](G-015-touched-is-not-reliable.md) Confirm hits with server-side queries and a debounce, not Touched alone.
- [G-016](G-016-client-cannot-see-server-storage.md) Server logic and secrets live in ServerScriptService and ServerStorage only.
- [G-017](G-017-bindtoclose-30-seconds.md) BindToClose has 30 seconds: save in parallel and wait for every save.
- [G-018](G-018-ordered-datastore-integers.md) OrderedDataStore values are integers: store times and decimals as fixed-point whole numbers.
- [G-019](G-019-remote-tables-lose-things.md) Remote tables lose metatables, functions and mixed keys: send plain data and ids.
- [G-020](G-020-nan-passes-range-checks.md) NaN slips past range checks: test n ~= n and infinity first.
- [G-021](G-021-invokeclient.md) InvokeClient can hang or crash server threads: use FireClient instead.
- [G-022](G-022-unreliable-remote-limits.md) Unreliable remotes may drop or reorder and cap payloads at 1,000 bytes.
- [G-023](G-023-waitforchild-forever.md) Give WaitForChild a timeout on the client and handle nil.
- [G-024](G-024-teleport-data-is-public.md) Teleport data is readable and spoofable: never carry rewards in it.
- [G-025](G-025-hardcoded-robux-prices.md) Robux prices are per player: read them at runtime, never type them in.
- [G-026](G-026-prompt-finished-is-not-a-purchase.md) Grant developer products only in ProcessReceipt, never on prompt finished.
- [G-027](G-027-deprecated-product-apis.md) Use GetProductInfoAsync and the Async ownership calls; the old ones are deprecated.
- [G-028](G-028-reserveserver-retired.md) Reserved servers come from ReservedServerId with a GUID, not ReserveServer.
- [G-029](G-029-streamingmesh-to-slim.md) Use SLIM, not StreamingMesh, for distant static models.
- [G-030](G-030-client-speed-checks.md) Movement cheats are stopped by Server Authority; server speed checks are only heuristics.
- [G-031](G-031-no-like-rewards.md) Never reward likes or favorites; ask without a reward, and reward the group join modestly.
- [G-032](G-032-group-join-reward-cache.md) IsInGroup is cached per visit: check after the join prompt with a delayed second look.
- [G-033](G-033-viewportframe-in-world-gui.md) ViewportFrames in a Workspace BillboardGui do not draw: mount it in PlayerGui with an Adornee.
- [G-034](G-034-playergui-reset-on-spawn.md) UI in PlayerGui resets on respawn unless ResetOnSpawn is false.
- [G-035](G-035-textsize-cap.md) TextSize is clamped at 100: use UIScale for bigger text.
- [G-036](G-036-part-size-cap.md) Part size caps at 2,048 studs: build long roads and floors in segments.
- [G-037](G-037-fallen-parts-height.md) Pooled parts parked under FallenPartsDestroyHeight are destroyed: park them high.
- [G-038](G-038-looped-not-replicated.md) Server-set AnimationTrack.Looped does not replicate: loop in the asset or on the client.
- [G-039](G-039-playlocalsound-groups.md) PlayLocalSound bypasses SoundGroup volume: route UI sounds through the group.
- [G-040](G-040-camera-after-character-swap.md) After a character swap set CameraSubject again; scripted cameras set Focus too.
- [G-041](G-041-lights-and-bloom.md) Few short-range lights, no lights at camera cuts, and bloom low but not zero.
- [G-042](G-042-uigradient-multiplies.md) UIGradient multiplies colors: use a white fill and put colors in the gradient.
- [G-043](G-043-automatic-size-layouts.md) Auto-canvas lists must top-align, AutomaticSize children need Offset, CanvasPosition is in px.
- [G-044](G-044-coregui-calls-need-retries.md) SetCore calls fail early: retry in pcall; avoid reading GetGuiInset at load.
- [G-045](G-045-studio-purchases-and-data.md) Studio purchases do not persist and Studio data must use its own store.
- [G-046](G-046-number-limits.md) Numbers are exact to 2^53 only: use log10 for giant economies and boards.
- [G-047](G-047-clickdetector-with-tool.md) ClickDetectors do not fire while a Tool is equipped: use ProximityPrompts.
- [G-048](G-048-invisible-colliders.md) Invisible walls must reach the ceiling; pads test zones, not height.
- [G-049](G-049-character-not-in-workspace.md) Wait for the character to be in Workspace before touching its humanoid.
- [G-050](G-050-scaleto-ownership.md) ScaleTo on the server takes ownership back: rescale rarely and re-assert ownership.
