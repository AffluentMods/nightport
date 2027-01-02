// The everyday words people use for what an entry solves, when they don't know its own words for it: "ping",
// "went right through him" for a melee hit that lag took away. The search looks in them like in keywords. They are
// written from what the entry is about, not from the questions the search is tested with.
// A new entry needs its line here: 45 to 70 words that point to it and not to its neighbors. Pure.

/** By entry id. One that isn't there yet is found by its own words alone. */
export const ASKED: Readonly<Record<string, string>> = {
  'desktop/window-lifecycle/notification-clicks':
    'click clicked clicking alert alerts toast banner pop up notification opens wrong window chat account workspace jumps focus restore minimized hidden tray app closed restart launch twice duplicate cold start quiet hours silent mute sound noise stop snooze overnight schedule meeting interruptions desktop Windows Electron inbox message reminder disturb sleep',
  'desktop/window-lifecycle/restore-bounds':
    'second start invisible desktop laptop docking station screen blank stuck outside taskbar icon window missing moved gone unplug cable reopen monitor maximize fullscreen resize smaller disconnected projector title bar underneath another display retina resolution position reset scale mouse unreachable edges workarea dip offscreen restore opens somewhere cant see off find',
  'desktop/crash-diagnostics/local-triage':
    'windows event viewer desktop dies closes silently startup crash report stops responding minidump diagnostic support logs hang freeze launch quit unexpected exit stack symbols memory error fatal investigate renderer offline private path sending computer failure reproducible trace dump gpu disappeared blank wer crashpad diagnostics app crashes when opening open start',
  'mobile/offline-sync/reconcile-edits':
    'airplane mode tunnel train subway edits disappear phone offline comes online reconnect duplicate saved twice changed tablet conflict overwritten sync draft lost internet queue outbox retries pending signal unstable wifi devices version local remote merge retry connection disconnected stale update restore synchronization if-match no',
  'web/http-caching/release-assets':
    'browser hard refresh cache old website showing stale page deploy new version bundle chunk loading error reload javascript update blank tab missing script assets cdn html index fingerprint hash personalized headers expires etag worker returning visitor outdated styles files production http control immutable chunks revalidation deployment still see site after clear',
  'web/semantic-html-forms/validation-summary':
    'submit fails scroll top error messages fields invalid red highlighted clicking nothing form required accessible screen reader focus tab keyboard inputs missing label validation summary jump feedback fix inline mistake wrong postcode email address signup link date entry mobile lost values labels wont nobody fills people',
  'saas/tenancy/tenant-bound-resources':
    'tenant workspace isolation customers accounts companies organizations shared database rows data wrong user visible team invoice job cache customer switching access membership separation other company background workers emails private permissions scope files reports partition project account mix up boundaries scoped namespace row level security jobs see peoples',
  'backend/data-modelling/rebuild-read-model':
    'rebuild rebuilding read model models view views projection projections replay replaying events event sourcing log cqrs materialized old new beside alongside downtime checkpoint resume catch catching up switch swap cutover rollback live shadow copy history historical version behind duplicate gaps stream backfill consumer offset dashboard uninterrupted serving',
  'backend/data-modelling/recurring-meetings':
    'meeting meetings weekly recurring repeating appointments appointment calendar guests guest attendee attendees organizer invite invitation scheduling schedule clocks hour hours time zones timezone zone daylight saving savings dst spring autumn missing doubled repeated skipped forward back changes moved move occurrence london york monday local utc exceptions cancel dates series event recurrence',
  'backend/migrations/rolling-schema':
    'database schema migration upgrade downgrade rename renaming column deployment old code running simultaneous versions rolling deploy sql postgres table lock downtime wait rows copy data backfill twice rollback release remove field production safely blocking requests nullable constraints validation worker compatibility postgresql locks alter hangs stuck waiting freezes add change without breaking',
  'backend/jobs-queues/durable-receipts':
    'worker queue job twice duplicate message processed repeated charge credit money delivery restart acknowledge timeout retry pending crash background event consumer payment task redis broker sqs pubsub receipts redelivery multiple runs dead letter processing fails midway saved idempotent retrying retries receipt acknowledgement ran email sent',
  'tools/testing/false-pass-controls':
    'green lying fake tests empty missing silently incomplete skipped omitted runner crashed passed nothing executed ran fewer zero check detect blind mock pretend done worked proof evidence screenshot review quality acceptance finished regression retries inconsistent broken fixture flaky intermittent playwright only smoke build pipeline',

  'ai/agents/bounded-loop':
    'bot ai assistant endless infinite forever stuck circles keeps going again repeating tokens bill expensive burned money overnight hundreds dollars runaway autopilot unattended permission ask confirm approval first emailed deleted files bought purchase dangerous limit cap budget kill switch timeout max control supervision wild robot rampage unstoppable charge refund wiped supervise babysit agent never stops',
  'ai/conversation-ux/stream-stop-retry':
    'chatbot chat reply typing cancel abort pressed keeps going ignores lost disappeared gone vanished message retype cut middle sentence error connection internet dropped regenerate resend frozen hangs spinner loading incomplete interrupted partial streaming words appear chatgpt like type wifi phone unfinished resume halt interrupt rewrite rambling unresponsive swallowed prompt continue paragraph blank impatient answers slowly word',
  'ai/cost-latency/cost-per-finished-task':
    'expensive cheap cheaper money invoice tokens openai chatgpt claude api budget monthly spending spend euros dollars save reduce waits waiting seconds takes long forever speed bot chatbot support per customer request cache shorter smaller model profitable margin burn sometimes slowest exploding surprise pricey costly wasteful sluggish quicker overspending cent cents dollar customers subscription afford latency tail replies reply response responses delay delays minute minutes quick slow percentiles outliers how much does cost run ai',
  'ai/evaluation/compare-two-versions':
    'chatbot chatgpt improved improvement improve worse actually luck coincidence chance random old new before after test questions percent tweak side prove boss sure noise fluctuates every different results switch upgrade broke regressed examples decide numbers convinced feeling statistic measure bot upgraded worth fair measurable convince manager comparison rerun wobble fluke genuine regression afterwards newer',
  'ai/evaluation/first-attempt':
    'right away immediately once try tries second again retry corrected fixed itself help luck honest compare before after chatbot assistant coding ai bot notes documents worth better solves solved success rate percent fair questions tokens time actually useful difference eventually count cheating several attempts straight initially beginning redo corrections hints nudge lucky initial instantly',
  'ai/evaluation/grader-calibration':
    'chatgpt marking homework essays teacher scoring score judge judging rating lenient generous strict harsh fair unfair human check second opinion disagreement bias biased everything top points stars colleagues reliable wrong bot checks ai evaluates quality examples students rubric sample spot support replies exam essay grading classroom marker scorer inflated harshly nice overrated sloppy argue verdict consistent',
  'ai/evaluation/incomplete-work':
    'claims finished lies lied pretends success half middle gave quit bot ai assistant coding codex claude test never ran tests missing todo remaining percentage misleading rosy numbers hidden cheating counted excluded dropped timed crashed stuck needs someone take continue status truthful excuse skipping partially gaps overnight robot boasting leftover chores shortcuts admit',
  'ai/machine-learning/baseline-leakage':
    'predict forecast forecasting sales churn price stock demand customers excel spreadsheet history accuracy 99 percent suspicious perfect cheating cheat fake reality real world fails useless guess average last week same algorithm python students thesis future past information knew overfit memorized scikit weather house loan fraud wrong disappointing given known along answer',
  'ai/model-choice-fallback/pick-and-fall-back':
    'chatgpt claude gemini gpt openai anthropic best cheap expensive switch another backup plan b offline unavailable overloaded error busy limit reached discontinued shut old removed deprecated replace replacement alternative vendor dependent stopped working today bot quality price decide suitable small big smart emergency crashed subscription competitor compete spare substitute mistral deepseek recommend migrate downtime pick enough outage dead switched company alternatives sunset retirement retiring retired notice email version shutdown provider support ends which model should',
  'ai/monitoring/staged-rollout':
    'release launch switch chatbot bot version gradually slowly few users first percent ten careful risk risky afraid scared break undo old revert rollback emergency brake automatically pilot trial beta testers part customers compare live friday safe safely silently alongside upgrade gpt update production complaints flag handful improved try everybody nonsense night updated automatic fallback recover',
  'ai/monitoring/traces-and-drift':
    'chatbot bot worse lately suddenly stupid dumber months ago since launched production watch check log logs history alert warning angry customers complained complaint silently wrong unnoticed find late weekly review support reason happened yesterday update openai track dashboard health degrade degrading robot declining dropped lazy rude silent spot recently noticing feedback unhappy checking helpdesk got',
  'ai/privacy/redact-and-retain':
    'gdpr privacy sensitive confidential addresses phone numbers email patients medical health bank anonymize anonymous blackout hide mask openai chatgpt sending stored saved forever long erase remove request right forgotten lawyer officer compliance history chats transcripts school students employees law allowed legal training third party month expire paste client letters names redact pii identifiers personal details private correspondence safe to send customer data',
  'ai/prompt-design/versioned-prompts':
    'instructions chatgpt bot chatbot assistant reworded sentence colleague tweaked changed words suddenly dumber strange replies text history track previous old restore undo go back copy paste notepad google doc placeholder blank variable missing name forgot tone support compare difference git broke phrasing personality rules overwritten accident mystery saved earlier marketing coworker rude longer shorter template brackets curly braces unfilled greeting greeted literal hello fields substitution merge prompt worse better',
  'ai/retrieval/chunk-rank-cite':
    'chatbot manual handbook pdf files ask question company policy faq page source quote quotes link reference made lies hallucinates exists unknown outdated text paragraph split pieces embedding footnote proof legal contract employee support reads whole upload relevant incorrect paperwork instructions leaflet chapter section citation sources fabricated bogus guesses intranet warranty recipe library chat with my pdfs answer questions own',
  'ai/retrieval/permission-aware-search':
    'chatbot private confidential secret salary colleague employee other company client sees seen saw shown visible leaked exposed files folder hr boss manager department clinic patient lawyer tenant login account rights restricted hidden not allowed forbidden intern internal documents sharepoint drive answers mixed strangers names breach gdpr wrong eyes papers clients reading isolation permissions departments',
  'ai/retrieval/topic-routing':
    'chatbot assistant chatgpt documents notes folder wiki categories table contents index finds wrong right file prove worth useful helpful better worse tokens expensive cheaper compare before after test questions sort organize organise topics guides handbook lookup bigger grew slower actually help pointless overview sections picks page hundred opens',
  'ai/safety-injection/untrusted-text':
    'email inbox website hidden instructions tricked trick fooled hijacked hacked attacker hacker prompt injection malicious scam phishing obey obeys follows orders stranger someone wrote ignore previous commands leak secrets passwords forwarded pdf document attachment browsing browser bot chatgpt ai summarize secure protect dangerous stole stolen customer message review resume make say',
  'ai/structured-output-tools/validate-before-acting':
    'chatgpt bot assistant made invents hallucinated order number date customer format broken bracket missing garbage half cut truncated crash error weird field empty delete deleted booked refund database update accidentally function action trust blindly verify double-check reject extract invoice form sometimes random nonexistent quantity address typo spreadsheet robot assumes guesses transfer calendar malformed unexpected safeguard ai returns json wrong',
  'backend/api/retry-safe-writes':
    'twice double duplicated clicked button again pressed submit bought charged payment customer same booking reservation ticket checkout shop internet cut connection dropped spinner loading answer hung resend sent message email repeated entry unsure went through happened phone train signal wifi tap impatient copies invoice server error put endpoint payload mismatch conflict expiry ttl fingerprint replay created duplicate saved',
  'backend/operations/canary-comparison':
    'new version server deploy deployed deployment update gradually few percent users first errors slower since busy traffic coincidence blame undo revert go back decide stop alarm black friday website crash old alongside side small part risk risky production live numbers normal monitor cause shipped shipping buggy trouble graphs evening memory servers launch fault pull threshold decision service online rollback acceptable',
  'custom/quality/acceptance-brief':
    'client customer vague unclear wish idea order freelancer contract agree agreement expectations misunderstanding argue argument scope creep never ends endless changes more finish complete checklist criteria requirements goal boss nice better homework assignment website test proof show start begin plan payment sign ready disagree disappointed promised deliver invoice handover milestone unhappy satisfied quote hire write booking keeps changing wants',
  'custom/quality/unfinished-review':
    'half-finished incomplete halfway abandoned freelancer contractor left quit predecessor inherited took student group homework report thesis website renovation colleague vacation sick parts rest assess evaluate feedback comments checklist accept reject refuse sign recover ready opinion rough early version argue looks almost deadline teacher client delivered',
  'data/analytics-metrics/experiment-size':
    'ab testing website button color headline price newsletter subject version visitors conversion enough long days weeks run sample luck chance random significant significance winner won finish sure trust statistics shop traffic small tiny few percent lift improvement proof boss impatient calculator uneven half groups fake test how',
  'data/analytics-metrics/metric-definition':
    'kpi match mismatch marketing finance sales meeting argue argument correct truth boss report excel power bi tableau revenue conversion rate churn average percentages calculated differently formula customer count users logged monthly visitors meaning mean everyone version trust confusion single agree official figures contradictory conflicting disagree profit orders returning visitor spreadsheet investors department wording inconsistent numbers dont different two reports',
  'data/cost-operations/cost-and-freshness':
    'outdated yesterday last week dashboard updated frozen told customer snowflake bigquery databricks cloud expensive invoice money spending waste unused forgotten running nightly alerts emails ignored spam noise false alarm responsible maintains check success wrong shut delete monitoring silent monday morning meeting manager noticing pricey abandoned forgot overspending cheaper budget pager ringing freshness lagging numbers screen days old stale refresh delayed wall display not updating',
  'data/governance-privacy/tags-and-erasure':
    'gdpr privacy right forgotten request customer former employee remove copies backups spreadsheets salary wages phone sensitive confidential access allowed viewing rights permission hr personnel audit auditor lawyer legal officer protection origin source trace track stored lives tables unknown secret leak mask hide compliance fine snooping nosy payroll wipe birthday employees traces everyone lineage provenance originally figure report reporting derived upstream originator where personal data',
  'data/ingestion/cursor-deletes':
    'sync synchronize synchronise import shop crm erp salesforce shopify database other program daily nightly removed cancelled customers show appear ghost zombie outdated missing records duplicate twice crashed interrupted halfway resume continue last time new everything again slow full export since updated api pull incremental mirror replicate warehouse stock erased leftover webshop fetch',
  'data/modelling/grain-and-history':
    'excel spreadsheet revenue sum adds match mismatch different sheet orders moved address department price changed old overwritten past previous years history historical wrong suddenly star schema line item duplicate count twice structure organize database power bi salesperson territory category product then back relocated moving city shop store invoices quantity accountant january quarter renamed manager',
  'data/modelling/schema-evolution':
    'database field rename add delete drop broke broken crash error version still running deploy migration downtime stopping other colleagues tell warned export import format number text date missing null unknown compatible gradual transition update both api report spreadsheet header maintenance crashed dropping adding renaming split merge integration partner mobile outdated surprise surprised backwards rollout',
  'data/orchestration/idempotent-backfill':
    'rerun twice doubled double sales script nightly night cron airflow scheduler server down weekend holiday skipped failed repeat repair past days weeks last history refill catch recalculate fix bug wrong old report delete first overwrite manually safely afraid press button date batch restarted twofold january holidays crashed outage redone replay overnight refilling accounting month mistake over redo correction ran duplicates rows',
  'data/pipelines/late-events':
    'yesterday numbers changed sales report wrong twice doubled counted missing orders arrived afterwards tomorrow morning nightly night overnight rerun ran again redo recalculate day totals dashboard refund corrections stores offline cash register old days fix update chart manager confused daily import sync hours behind catch wait branches reported today incomplete shops changing figures figure arrives delayed sends send',
  'data/quality/contracts-quarantine':
    'excel csv file supplier vendor partner sends format missing blank weird values garbage dirty typo negative header changed telling dashboard broken customer noticed embarrassing check validate reject refuse import upload incomplete blame responsible fault agreement alarm warn earlier boss discovered nonsense date duplicates cleaning clean ruined letters price line fails files bad',
  'data/reproducibility/run-manifest':
    'excel python r script thesis research scientist paper study calculation repeat reproduce recreate colleague laptop mine updated library changed random last figure chart auditor asks calculated came lost forgotten file jupyter environment install professor reviewer experiment lab track documentation replicate rerun computer coworker student dataset spreadsheet settings mystery identical slightly upgraded dissertation publish archive analysis answer different results disagreement notebook machine differs',
  'data/sql-performance/windows-and-fanout':
    'database sum doubled much revenue duplicates duplicate joined orders payments two tables postgres mysql forever hangs index report newest most recent last purchase person group distinct count inflated times loading timeout faster speed optimize combine explain developer analyst excel add multiplied exaggerated twofold customers invoices spinning waiting totals products shop accountant minutes bottleneck slow query profiling performance total wrong too high join',
  'data/storage-formats/partition-and-snapshot':
    'parquet csv folder s3 bucket cloud lake athena spark delta iceberg reading scan scanning everything whole takes forever bill huge gigabytes terabytes logs archive many merge combine compact date month sort organize halfway incomplete someone while broken file old version time travel cheaper faster storage opened export partial half lines saved writing consistency snapshot publish unfinished',
  'data/streaming/windows-watermarks':
    'realtime real-time counter clicks sensors devices phones offline sent afterwards delayed hour minute per zone clock timestamp dashboard mismatch lower higher missing doubled crash restarted kafka flink stream arrive order visitors temperature bus taxi games per-minute closed early long yesterday correct tracker wearable factory machines signal reconnect buffered midnight timezone tally undercount overcount scoreboard',
  'desktop/ui/dialog-focus':
    'popup box preferences options screen typing types wrong place underneath background enter escape esc tab key close closes cancel ok button cursor disappears jumps mouse hand stuck trapped blind disabled hotkey ctrl accidentally triggers deletes saves main electron windows mac overlay prompt confirmation field highlight gone random program behaves arrow',
  'game/gameplay/fixed-step-motion':
    'fps faster slower speed fast computer slow pc laptop monitor 144hz 60 jump higher falls walls through clip character ball car jitter jittery stutter shaky bounce platformer unity godot friend plays differently gravity smooth lag tunnel floor bullet delta time vsync hitch teleports weird inconsistent drag window lurch catch jumps',
  'roblox/animation/events-once':
    'sword swing punch damage double sometimes sound footstep effect particles early lag laggy slash keyframe signal trigger triggers moment exact timing sync synchronize missed skipped reload gun magazine kick enemy npc boss register count counts frames low fps nothing happens delayed fist whack smack axe pickaxe chop chopping blade impact slashing connects',
  'roblox/animation/feet-that-dont-slide':
    'sliding slides ice gliding floating moonwalk moonwalking skating legs shoes steps running walking sprint sprinting jog slow fast faster coil animation weird unnatural cartoon mismatch switch sudden jerk transition smooth blend animals horse monster npc zombie treadmill hover pace tempo limp shuffling ridiculous foot leg strides stride jogging floaty skates crouch tiptoe crazy silly speed',
  'roblox/animation/hand-contact':
    'grab grabs door lever steering wheel pick picking hold holding reach reaching arm fingers floating air away weapon gun sword button press pull pulling rope ladder touch touches touching through object ik jerks jumps stuck glued let go release stop item cup unnatural robot stiff misaligned moves chest opening sticks walk cancel interrupt animation pose',
  'roblox/animation/layers-and-respawn':
    'dance dancing sword swing gun hold reload standing breathing stuck frozen die died dying dead respawned reset broken arms tpose t-pose stiff overlapping overlaps override same time wave sit continues forever stops walking weird punch show invisible new avatar second life anymore arm waving holding sitting glitched glitchy limbs crouching reloading statue cheer',
  'roblox/art-direction/colors-that-read':
    'bright neon rainbow eyes hurt ugly colour colourful dark brown gray lava trap traps enemy coins hidden visible invisible blends background contrast colorblind red green pick choose matching match scheme many busy distracting messy obby kids notice overlook highlight important objects theme pastel washed dull hazards tiles floor indistinguishable camouflage same scenery danger warning safe unsafe surfaces',
  'roblox/art-direction/one-page-of-style':
    'mismatch mismatched mixed different builders team free models toolbox marketplace ai generated meshes realistic cartoon low poly random thrown patchwork consistent look guide guideline agree everyone builds way reference example textures colors theme artist freelancer hired commission ugly belong uniform checklist sheet decide clash clashing coherent cohesive unify helper volunteers outfits buildings textured boring bland areas mood atmosphere same vibe unique recognizable medieval sci-fi city castle cheap graphics phone ruined dark decorate decoration design special memorable beautiful pretty props furniture gloomy cozy spooky',
  'roblox/audio/a-mix-that-stays-clear':
    'music loud quiet volume noise noisy ears hurt annoying deafening chaos messy hear shots explosions coin pickup steps monster voice dialog drowned repetitive boring variations missing mute balance headphones speakers phone background effects sfx overlapping distorted crackling pitch atmosphere ambience silence audio speaker louder quieter jingle clicking explosion gunfire alarm siren soundtrack hearing',
  'roblox/combat/combo-timing':
    'punch kick sword fighting button spam spamming click clicks clicking ignored eaten register slow delay laggy responsive chain hits m1 light heavy attack swing cooldown wait anime battlegrounds friend better pc fps quicker unfair rhythm skill flow smooth clunky stiff next third finisher block parry',
  'roblox/combat/lag-fair-melee':
    'punch knife fight pvp hit count register missed ping internet slow connection unfair cheaters hacker hacking kill aura reach far away dodge dodged already gone hitbox delay laggy enemy opponent standing close behind swing touched exploit teleporting complaining friend abroad wifi slash blade axe spear stab duel dueling phantom ghost unregistered rival sword doesnt right',
  'roblox/combat/projectiles-by-formula':
    'bullet bullets gun shooting shoot shot bow arrow rocket ball magic spell throw throwing grenade cannon fly flies flying choppy jumpy jerky lag laggy lots many slow fast target aim aiming lead floor passed hit gravity arc curve path trajectory tower turret snowball teleports invisible different',
  'roblox/combat/status-effects':
    'poisoned fire burning freeze frozen ice slowed stunned bleed bleeding debuff buff potion regeneration timer duration seconds lasts forever never ends stacking twice multiple doubled refresh longer per tick lag unfair locked move helpless spam boss immune immunity resistance strength speed boost cancel remove weaker shorter chain frost spell spells row',
  'roblox/environment-design/facades-from-a-kit':
    'houses skyscraper city shop castle wall window door roof build building builder boring plain cube ugly flat fake copy pasted identical repeated variety modular snap holes gap misaligned crooked symmetrical details balcony floors storey stories realistic nice architecture downtown village front outside exterior amateur blender slit corner meet joint parts crack',
  'roblox/environment-design/landmarks-by-sightline':
    'lost tower mountain castle lighthouse statue big tall building visible hidden blocked view horizon distance far away direction orient orientation confused wandering around kids spawn beginning idea boring empty attraction draw attention lure gray blocks blockout layout level city streets behind roof top recognize point way door maze hallway corridor paths signs signpost arrow marker guide lead testers dead end start understand obvious clear navigate plain simple early lobby obby wrong turned stray lighting glow breadcrumb trail footpath puzzled minimap compass station tunnel path through folks',
  'roblox/genre-open-world/fast-travel-with-streaming':
    'fell falling floor missing map loading load loaded gray blank nothing death die teleporting warp portal waypoint bus stop town city far away stuck building wall wait black screen fade slow phone suddenly spawned spawning underneath safely destination arrive arriving taxi jump travelling portals warping teleported dropped dropping airport train unloaded hovering',
  'roblox/genre-open-world/something-in-every-direction':
    'big huge boring nothing walking far between villages caves treasure chest secrets explore exploring discover discovery curious quests camps ruins island forest desert space fill distance horse car skip skipped teleport points interest content lonely lifeless size small crowded zelda skyrim wander roam roaming hike monotonous dull filler landmark hidden mountains dungeon village main path spots nobody visits rest',
  'roblox/genre-racing/cars-that-steer-well':
    'car vehicle truck motorcycle kart driving handling handle steering wheel wheels turn turning corner curve drift drifting slippery ice tip roll rolls crash bounce bouncy jumps fly speed brakes braking engine lag laggy slow sluggish control uncontrollable realistic mario physics chassis seat offroad jeep bus',
  'roblox/genre-racing/laps-places-and-help':
    'race car kart running track circuit checkpoint finish line winner won second position ranking leaderboard wrong switches flickers cheat cheating shortcut skip skipped round counted backwards reverse disconnected left boost rubber catch catching boring slow frustrating mario obby timer swimming horse unfair score shows racer racers racetrack overtake overtaking lapped slowest winning 1st 2nd 3rd 4th standings passed passing display places',
  'roblox/genre-roleplay/a-town-with-roles':
    'city life rp job cop cops doctor hospital teacher school firefighter chef pizza robber criminal citizen brookhaven bloxburg family house uniform outfit team full queue waiting bored nothing boring standing purpose useless choose pick salary money shift disconnected rejoin kicked customer patient taken nurse mayor policeman pretend shopkeeper waiter mechanic bakery roles',
  'roblox/genre-survival/bases-that-come-back':
    'home house building built walls furniture gone lost disappeared deleted vanished missing half destroyed land rejoin return next day saved saving loading tycoon hours weeks angry crying kid datastore wrong position rotated moved flying support floor restore backup decoration farm fort roof bricks fence bed chest cabin castle collapsed ruined wiped reload everything',
  'roblox/genre-survival/needs-that-tell-a-story':
    'hungry thirst thirsty food eat eating drink water freezing warm fire campfire shelter sleep energy bar meter stamina annoying boring tedious nagging die died dead death dark wolves logged overnight came back quit rust minecraft forest island winter snow temperature balance slow fast drain interesting',
  'roblox/interface-devices/a-hud-for-each-screen':
    'gui ui interface mobile iphone ipad android xbox console television couch computer monitor small big cut outside overlap overlapping covered hidden thumb jump joystick health bar shop inventory looks fine squished huge scale scaling resize position corner unreadable read letters glasses resolution emulator edge camera hole buttons too phone',
  'roblox/interface-devices/menus-without-a-mouse':
    'xbox playstation ps5 joystick stick dpad arrow buttons press b shop inventory settings highlight highlighted selected cursor stuck trapped skips wrong unreachable close exit open popup console tv couch navigate navigation move down right grid list scrolling disappears nothing select keyboard only thumbstick handheld start',
  'roblox/localization/text-that-fits-every-language':
    'translate translated translating german spanish french japanese chinese arabic russian brazilian portuguese english foreign countries international words longer long button label small box outside order grammar plural weird google amount price missing variable name mixed half untranslated sentence shop signs font characters squares global automatic version number wrong',
  'roblox/movement/choose-a-controller':
    'walk walking running parkour climb climbing fly flying double jump slide sliding grapple wall-run swim custom physics speed hack hackers cheaters flyhack from scratch start beginning best decide switch rewrite regret script default ragdoll planet gravity ninja superhero spider animal monster skateboard replace built-in option compare',
  'roblox/movement/dash-and-jump-feel':
    'platformer obby parkour ledge edge fell pressed button nothing happened ignored coyote buffer fps faster laptop phone distance different further shorter dodge roll sprint heavy floaty clunky sluggish delay laggy snappy smooth responsive tight controls lands landing miss missed frustrating unfair tap air boost slippery sidestep halfway tablet pc gaming inconsistent framerate speed double jump',
  'roblox/npc-navigation/crowds-around-walls':
    'zombie zombies monsters swarm hundred many lots lag lags laggy slow follow following run running hunt pathfinding corner door building maze tower defense blocked push pushing clump jam house through way performance army wave waves rats soldiers find finding smart dumb stupid straight into obstacle stuck',
  'roblox/npc-navigation/door-and-ferry':
    'zombie enemy guard villager monster pet shopkeeper bot walks runs wall stands blocked closed open opens gate bridge river lake boat ship swim drowns falls ladder elevator jump gap cross path pathfinding jitters turns around confused house building follow follows player waits train platform moving stops thinks pauses hesitates',
  'roblox/npc-navigation/take-turns-to-attack':
    'zombies monsters goblins mob mobs gang swarm all same time together overlap overlapping stacked clump stand inside other unfair impossible hard die dead instantly killed quickly surrounded circle wait waiting melee boss minions sword chaos chaotic mess dodge breathe chance space spread difficulty overwhelming strategy ganged jump mobbed',
  'roblox/onboarding-retention/goals-at-three-distances':
    'quit leaving bored boring nothing afterwards purpose reason return come back tomorrow daily weekly quests missions achievements badge unlock level reward long-term short-term end finished endgame pointless repetitive collect pets rank kids stop stay staying motivation motivated ideas update add done everything aim objectives milestone collection boredom hooked bucket hours afterward players get leave',
  'roblox/onboarding-retention/rounds-worth-replaying':
    'match minigame mini repetitive repeat repeating bored variety different change surprise surprises event events mutator low gravity darkness speed mode modes vote maps rotation shuffle twist impossible combination combinations fresh fun code replay daily challenge horror tag hide seek quit wave monotonous dull stale predictable spice surprising chaos fresher dice roll arena same samey over party',
  'roblox/parallel-luau/when-more-cores-help':
    'cpu processor threads thread faster speed speed-up slow lag laggy freeze freezes calculation calculations heavy script computing noise generate zombies simulation split divide spread workload multiple same time simultaneously phone old quad effort complicated optimise optimize optimization performance hundreds thousands loop pathfinding waste benchmark compute brains busy idle cores',
  'roblox/performance/frame-spike-review':
    'lag lagging laggy stutter stutters freeze hiccup hitch fps drop drops suddenly moment second enemies zombies spawn explosion particles boss running area phone slow script cause culprit find since update microprofiler graphics reduce remove everything guess choppy short jerk sometimes fight lots monsters loading corner worse picture hangs additions recent game lags',
  'roblox/player-data/hop-servers-without-loss':
    'saved saves saving datastore wiped reset zero lost money pets inventory robux purchased bought item duplicated dupe duping duplicate trade trading glitch exploit rejoined left joined quickly teleport lobby shutdown update old yesterday restore refund angry parents kid support stats start beginner vanished disappeared erased reverted inventories weapon cloned clone wallet restored save data coins leave',
  'roblox/procedural-worlds/build-without-hitches':
    'lag laggy lags stuck hang hangs stutter loading load slow spawn spawning generate generating generation rooms blocks parts thousand thousands houses trees forest minecraft infinite chunk chunks walking running faster fell floor missing holes hole wait gradually bit piece phone crash crashes timeout script exhausted smooth suddenly appear still stands maze waits pause',
  'roblox/procedural-worlds/city-blocks':
    'buildings roads road city village generator generate downtown skyscraper suburb neighborhood neighbourhood park shop facing wrong way crooked overlap overlapping middle realistic natural messy chaotic boring repetitive identical square squares layout map tycoon simulator traffic intersection crossing sidewalk driveway district zones place automatic placed connected rows town believable bakery homes streets houses',
  'roblox/procedural-worlds/dungeon-with-locks':
    'maze labyrinth castle cave crypt room corridor hallway locked unreachable stuck impossible unsolvable unwinnable finish reach boss treasure chest generator roguelike roguelite short long boring backtrack backtracking shortcut puzzle level levels floor stairs beginning open opens blocked connected escape horror softlock layout trapped entrance passage passages secret lever gate mansion tomb exit begin beside',
  'roblox/procedural-worlds/terrain-with-shape':
    'map mountain mountains valley beach ocean sea water river lake land landscape random generate generator minecraft perlin ugly unnatural realistic natural lumpy hilly bumps field village house snow sand rock steep biome biomes seams gaps edges smooth boring same everywhere volcano forest shape seaside shore shoreline cliffside countryside peaks canyon trees building',
  'roblox/procedural-worlds/voxel-chunk-edges':
    'minecraft blocks cubes world generated generation holes cracks hole crack lines line gap visible border borders seam falls through land ground map random infinite endless tiles pieces join doubled overlap zero center west side minus mismatched caves digging mining floor missing see sky below rounding wrong other',
  'roblox/progression/first-session-diagnosis':
    'quit quits quitting leaving minutes seconds after joining beginners newbies kids bored boring confused understand tutorial skip start slow grind stay staying retention analytics visitors play once never return come back drop beginning level reward early fun watch testers visits thousand nobody dull uninstall abandon hook addictive engaging newcomer introduction instructions buying pet point dropoff newcomers plays players leave quickly',
  'roblox/quality-evaluation/what-gives-an-unfinished-game-away':
    'amateur amateurish unprofessional beta polish polished publish publishing launch gray grey floor plain blocks placeholder lorem ipsum button nothing broken empty buggy reviews thumbs embarrassing friends laugh impression quality checklist list priority details missing sound icon thumbnail professional noob starter studio sky opinion honest feedback looks bad ugly',
  'roblox/quality-evaluation/what-ten-testers-can-tell':
    'friends kids try trying feedback opinion opinions liked like enjoy survey group sample enough many trust reliable luck chance random percentage statistics bug rare found nobody happened majority conclusion decision version better favorite prefer classmates school discord invite session watch misleading sure proof sibling cousins pupils tester votes voted poll questionnaire guess coincidence prove',
  'roblox/reference-implementations/a-fight-in-one-test':
    'combat sword punch battle pvp simulate simulation simulated automatic automatically check playing manually clicking time tweak tweaked numbers health broke scripts connect example sample complete structure organize architecture unit bot fake players start scratch bug reproduce repeat slow tedious fighter boxing arena replay recorded rebalance nerf hits attacks blocking verify robot headless combos',
  'roblox/remotes-security/one-gate-for-all-remotes':
    'hacker hackers cheater cheating cheats hack exploit exploits executor script free money coins robux items shop bought zero negative spam spamming crash crashes lag kick ban protect protection secure safe trust client server check verify validate validation limit admin infinite steal stolen duplicate unlimited damage fly anticheat message events exploiters stop',
  'roblox/testing/what-a-round-leaves-behind':
    'leftover leftovers clean cleanup clear remove removed deleted disappear zombies monsters weapons items previous match last lag laggy hours memory leak ram crash restart restarting fresh first fine later worse worsens piling pile accumulate twice coin paid still playing sounds timer reset minigame lobby map destroy standing begins lingering again friend joined joins middle leaves left rejoin disconnected died death stuck start score points testing breaks broken bug team winner never teleport dead spectator keeps another person multi ghost dropout drops returns',
  'saas/billing/subscription-events':
    'duplicate renewal billing events paid payment pay customer stripe paypal charged double credit card declined expired monthly yearly plan membership member premium pro access lost still locked free cancelled refund upgrade downgrade invoice renew failed webhook notification missing wrong status gym newsletter course purchase resubscribe grace period month ended kept unlock paying trial subscriber ends entitlement subscription activation but no',
  'web/accessibility/async-feedback':
    'blind visually impaired voiceover nvda jaws talkback reads aloud spoken voice nothing silent quiet talks constantly chatter much saved loading finished done message notification toast popup error form submit search cart added website button pressed happened unsure status upload progress jump cursor interrupted live sightless spoke chatty beep saving uploaded refresh',
  'web/accessibility/keyboard-occlusion':
    'tabbing hidden covered covers underneath header menu top chat bubble widget popup see outline ring highlight field input typing phone pops overlaps overlap scroll page website form checkout mouse disabled consent footer sticks floating invisible blocked cursor selected link jump anchor title cut vanishes peek obscured buried blocking navbar toolbar arrow letters pad box focus onscreen obscures keyboard keypad',
  'web/accessibility/touch-targets':
    'finger fingers thumb fat tap tapping press wrong accidentally mistake small tiny close together next phone tablet website icons calendar day pick misses missed bigger spacing space gap older elderly shaky hands trash bin deleted oops links row x click precise clumsy mobile annoying trembling button buttons hard to hit too',
  'web/ui/responsive-reflow':
    'phone mobile website site small screen iphone cut squished squeezed sideways swipe left right overflows wide fit tiny text letters bigger enlarge pinch german words overlapping menu columns stack table broken layout checkout contact booking window resize tablet half hidden submit unreachable desktop fine ugly shop buttons long push side overflow translated translations labels wrapping wraps clipped looks weird wrong on',
  'game/environment-art/prop-atlas':
    'atlas sheet props separate images combine merge pack many pictures together one material shared tiles page map remap UV coordinates corners rectangle islands move scale offset origin flipped upside down wrong sign label swaps patch border gutters padding adjacent leaking contamination edge distant mipmaps clamp Blender textures artwork layout draw calls',
  'game/environment-art/trim-sheet':
    'trim sheets strips beam beams wall walls border pillar rails skirting molding frames corridor kit modular reuse same texture different lengths stretching uneven size repeating tile gold brass edge seam line appears distance zoom far bleeding leaks neighbour colors mipmaps padding pixel density unwrap UV straighten quads blender atlas bands align',
  'game/animation/cloth-cape':
    'cape cloak fabric robe scarf costume shoulders neck collar back falls slips drops off character moves attached stick pins pinned weight group through legs floor ground chest clips clipping body skin floats hover gap folds crumple blows explodes stuck old replaying bake baked clear cache reset blender physics collision simulation drape hem swings turn',
  'game/lighting/missing-reflection':
    'blender eevee cycles reflections reflection mirror mirrors screen space tracing missing vanishes disappears disappearing offscreen camera behind object probe probes room planar fallback plane raytracing works pan glass window water floor shiny chrome empty black gray reflecting nothing actor edge render renderer popping bathroom',
  'game/audio/giant-footstep':
    'monster creature giant dinosaur robot mech heavy footsteps footstep stomp steps walking feet weight foley layers layered phone speaker bass weak click impact sound thin small speakers playback harmonics pitch stagger timing debris rumble thud booming deep laptop inaudible elephant',
  'game/accessibility/options-people-need-most':
    'deaf blind colours colors hard hearing accessibility disabled disability colorblind audio cues captions subtitles remapping remap rebind keys photosensitivity epilepsy flashing flash strobe difficulty easy mode assist hold toggle mashing text size bigger font options settings one-handed motor vision impaired unreadable contrast red green players excluded reach colourblind color-blind muted see enemy enemies teammate team same looks attack warning danger symbol icon shape outline vibration rumble health bar low hidden effects chaos noisy apart distinguish shooter poor eyesight quiet',
  'game/animation/feet-that-stay-on-the-ground':
    'sliding floating sinking skating legs knees feet foot walking walk running run animation animations blend blending tree root motion inverse kinematics ik transitions pop popping snapping ice moonwalk treadmill stairs uneven ground planted pace speed attacks late clip clips loop jerky gliding character stops',
  'game/architecture/rules-apart-from-the-engine':
    'tangled spaghetti decouple logic rewrite reusable game architecture systems structure organize project deterministic simulation replay commands events state testable tests singleton manager managers entity component classes class everything depends messy coupled separate rules engine port switch unit bots undo maintain grows unmaintainable refactor scripts',
  'game/asset-pipeline/check-models-at-the-door':
    'blender importing tiny giant backwards flipped rotated sideways asset assets pipeline gltf fbx export import wrong size scale units axes axis naming names folder triangle budget polygons lod texture atlas baking git lfs binary files repository builds grow artists automatic check validate reject script',
  'game/audio/important-sounds-always-heard':
    'quiet loud footsteps voices drowned mixing mix game audio voice speech dialogue music ducking loudness lufs adaptive occlusion sound sounds priority fmod wwise cut cuts off missing volume slider jumps tiring noisy gunfire explosions warning hear inaudible mute muffled simultaneous channels headphones',
  'game/combat/hits-that-always-land-once':
    'sword twice missed swings enemy damage combat melee hit hits detection hitbox sweep projectile bullet bullets arrow passes through invulnerability frames dodge dodging roll poise stagger armor armour fast weapon weapons slash punch attack several times register unfair health block parry axe go',
  'game/core-loop/goals-at-three-lengths':
    'boring addictive fun purpose why game idea prototype core loop design goals goal retention scope feature features cut cutting overwhelmed small first unfinished never finish bored quit pointless motivation reward onboarding session worth building hook repetitive solo beginner gameplay concept mvp is',
  'game/enemy-ai-navigation/agents-that-dont-get-stuck':
    'npc stuck wall chasing crowd jam enemy enemies pathfinding path navmesh corners corner star behavior tree state machine perception avoidance walk walls doorway doorways door blocked guard zombie zombies monster follow follows companion circles spinning bumping obstacle route finding units clump unreachable',
  'game/engine-godot/exports-stutter-and-threads':
    'godot lag hitch frozen loading scene export exported template templates headless command line shader stutter stutters pipeline compilation thread threads crash crashes call deferred renderer screen build builds android web html5 exe works editor only another pc effect particles freeze',
  'game/engine-godot/scenes-signals-and-types':
    'godot nodes node messy connections communicate gdscript signals signal autoload singleton scene scenes static typing typed orphan queue free freed characterbody2d resource resources instance error reference parent child getnode path moved breaks structure organize instancing leak python csharp emit onready crash warnings autocomplete reusable inheritance',
  'game/engine-unity/assemblies-assets-and-draws':
    'unity batches drawcalls slowdown rebuild assembly definition asmdef addressables memory asset bundle bundles srp batcher gpu instancing static batching urp hdrp compile compiling recompile script scripts waiting minutes domain draw calls materials unload unloading level leaving csharp slow editor progress bar',
  'game/engine-unity/no-garbage-no-leftovers':
    'unity leaks spikes pooled cleanup garbage collection collector gc allocation allocations object pool pooling domain reload static monobehaviour play mode memory serialize regular hitches hitch stutter bullets instantiate destroy event events fire twice unsubscribe subscribed duplicate listeners csharp update strings linq',
  'game/engine-unreal/loading-validation-and-builds':
    'unreal cooker packaged missing references asset manager soft reference hard async load loads loading data validation cook cooking package packaging build builds automation tool world partition hitch map broken blueprint shipping failed error startup memory everything editor works pc gigabytes freezes textures ci server naming developer',
  'game/engine-unreal/where-code-lives-and-input':
    'unreal blueprints bindings keys ue5 blueprint cpp subsystem enhanced input mapping context game instance player controller pawn tick gameplay framework project code mode class classes structure organize event graph spaghetti keyboard gamepad button messy begin starting persist level travel settings casting timer health score',
  'game/environment-art/readable-scenes':
    'muddy bland empty busy palette lighting contrast environment art composition value structure texel density modular kit props set dressing focal point flat lifeless scene scenes style guide sharp blurry texture textures light dark colour ugly cluttered noisy eye attention lead mood dull level looks boring',
  'game/level-design/lead-the-player-and-prove-the-way':
    'lost landmarks paths directions signpost level levels design designing blockout greybox whitebox sight lines pacing gating key keys door doors locked trapped softlock wayfinding tutorial teach room rooms size corridor players wander confused arrows map goal exit scale human backtracking',
  'game/movement-feel/physics-that-stays-stable':
    'physics tunneling falling jitter bouncing rigidbody collision collisions detection continuous joint joints ragdoll spring springs damping mass ratio substeps stack stacks stacked boxes explode explodes shaking wobble wobbly ball bullet fast passes through wall floor chain rope vehicle unstable heavy crash tower crates hinge slip machine player falls',
  'game/movement-feel/platforms-slopes-and-camera':
    'moving platforms platform hills hill slope slopes ramp stairs shaking camera third person collision character controller smoothing spring arm slides slide elevator lift train carry carried bounces bouncing down clips clipping walls zoom behind jitters follow downhill stick escalator boat steep walking orbit occluded goes through wall',
  'game/movement-feel/same-jump-at-every-frame-rate':
    'jump height inconsistent fps gravity frame rate fixed timestep physics interpolation coyote time input buffer game feel character controller jitter delta changes movement stutters needs presses near edge ignored same every derive take off speed wanted move steps draw between forgive slightly early late let designers set top never force two units gives run step feels bad floaty',
  'game/multiplayer-netcode/fair-with-high-ping':
    'lagging rubberband rubberbanding teleport teleporting prediction delay delayed multiplayer netcode online lag high ping latency client reconciliation compensation rollback server authoritative interpolation packet loss shot shots hit hits killed behind cover cheat cheating position jump around unfair peer host internet slow laggy friend other country',
  'game/narrative-quests/finish-in-any-order':
    'quest quests softlock skipped dialogue missing narrative branching branch branches story stories graph flags flag ink yarn spinner state npc character dead died killed unfinishable impossible complete order mission missions journal choices ending endings conversation blocked objective consequences test giver softlocked variables rpg visual novel',
  'game/performance/read-frames-not-averages':
    'choppy stutters hitch profiler lag laggy performance profiling frame frames time stutter p99 cpu bound gpu draw calls memory leak grows unreal insights average fps smooth spike spikes slow slowdown freeze drops optimize optimise bottleneck counter measure minutes longer benchmark ram heavy render thread game lags low',
  'game/playtesting/small-rounds-honest-numbers':
    'friends strangers opinions confused watching playtest playtesting user research testers tester sample size feedback survey questionnaire observation usability test confidence interval steam family polite honest recruit silent explaining interview session ask questions participants enough reviews disagree stuck discord recording watch silently bias demo say good',
  'game/procedural-generation/dungeons-that-can-be-finished':
    'random randomly maze unreachable door seed seeds procedural generation generated generator dungeon dungeons roguelike solvable unsolvable impossible noise lock key level levels rooms room wave function collapse same world worlds different platform alike samey exit blocked map spelunky treasure start validate retry layout repeat',
  'game/progression-economy/simulate-before-shipping':
    'grind grindy inflation coins coin gold balance balancing rewards reward economy progression sinks difficulty simulation currency level curve xp money hoard rich poor prices price shop upgrade upgrades cost stalls stuck expensive cheap spreadsheet too fast slow earn farming idle tycoon loot drop endless boring easy hard',
  'game/release/gates-patches-and-ratings':
    'release checklist rollback store review launch steam age rating pegi esrb usk code signing smartscreen installer patch patches size huge download gigabytes update depot staged rollout crash rate day hotfix version date wishlists submit playstore approval players broken publish deadline rejected virus warning certificate',
  'game/save-systems/survive-a-crash':
    'corrupted progress lost backup recovery save saves saving savegame game file corrupt crash crashed power loss outage electricity blue screen shutdown checksum migration version old update cloud autosave devices disk full slot slots gone wiped load reload broken hours restore disappears',
  'game/ui-hud/every-menu-by-controller':
    'gamepad navigation stuck focus menu menus hud controller joystick dpad safe zone text size tiny small button buttons glyphs icons prompts xbox playstation steam deck scale handheld sofa couch tv television unreadable highlight highlighted selected selection lost mouse pause navigate cursor resolution inventory settings doesnt work',
  'game/vfx-shaders/effects-on-a-budget':
    'particles particle expensive smoke explosion explosions fps vfx effect effects shader shaders overdraw pooling soft transparency transparent niagara graph fill rate stutter magic spell spells fire sparks fight fights cloud screen covered chaos drops drop slow muzzle flash see bright pixels battle spam',
  'mobile-game/app-size-loading/play-while-it-loads':
    'download downloads loading startup waiting storage space app size huge megabytes gigabyte asset delivery background assets demand resources screen patch install installing uninstall conversion big bigger player players leave quit wifi mobile data second level missing apk aab bundle limit game too',
  'mobile-game/device-tiers/measure-dont-guess':
    'cheap phones phone tier tiers benchmark settings device devices quality graphics low end budget old weak memory ram texture compression astc android fragmentation scalability crash loop samsung xiaomi model models list detect automatic high ultra blurry runs badly slow choppy expensive oldest supported fps',
  'mobile-game/interruptions/a-call-in-the-middle':
    'incoming call calls ringing rings background resume suspended interruption interrupted phone audio focus sound silent pause paused app lifecycle reconnect notification locked lock screen match running minimize minimized switch switching apps whatsapp alarm kicked progress lost return home disconnects opponent multitask pocket sleep mom gone',
  'mobile-game/live-operations/events-you-can-take-back':
    'seasonal event events rollback bad config live ops operations remote feature flag kill switch server time timezone balance season christmas halloween rollout timed limited weekend tournament setting settings wrong players without update hotfix turn off schedule calendar countdown clock holiday prices double drops',
  'mobile-game/monetization-policy/honest-odds-and-safe-purchases':
    'loot boxes box purchases purchase odds chance percent probability refund refunds gacha pity app store monetization money sell selling currency gems coins policy coppa children kids parents restore receipts receipt ads paid pay charged nothing twice legal gambling chests random items make',
  'mobile-game/screen-fit/every-shape-of-screen':
    'notch cutout tablet clipped buttons button safe area display aspect ratio foldable fold letterbox black bars orientation landscape portrait rotate hud layout resize covered covers hidden camera hole wide stretched cropped cut edge ipad iphone dimensions screens phone phones rounded corners ui zoom off',
  'mobile-game/session-design/short-visits-good-returns':
    'short sessions session return returning daily commute bus waiting length retention day offline progress resume notifications idle rewards reward onboarding clock cheat cheating date minutes round rounds quit come back tomorrow streak break toilet pocket stop casual energy absent hours login checkpoint five players dont',
  'mobile-game/thermal-battery/step-down-before-throttling':
    'hot warm phone overheating slows battery thermal throttling frame rate headroom adaptive performance adpf sustained mobile game gets down ten minutes empty short evening step ask system close lower thing early wait back slowly stays even half hour keep top speed gives heat away set target minute chips hard bad moment burning hand slideshow choppy stutter lag drains samsung device eats measured thresholds api 35 android powermanager cutoffs hardcoded quality tier fps collapse drops ios iphone processinfo nominal fair serious critical limit polling 10 seconds cooldown oscillation soak test',
  'mobile-game/touch-controls/thumbs-and-floating-sticks':
    'joystick thumb thumbs accidental taps reach touch controls control buttons button virtual floating stick dead zone drift multitouch fingers finger pointer aim assist haptics far away mixed jumps lets go left right handed hands cover steering small miss layout press slip dpad gesture swipe bad screen',
  'vr/accessibility/seated-one-handed-and-heard':
    'seated sitting chair wheelchair reach handed captions accessibility accessible disabled disability mode subtitles height adjustment color blind mono audio xaur headset controller single hand arm arms raise deaf hearing player players standing crouch bend shoulder pain injury elderly paralyzed bed left tremor small flashing flash strobe seizure epilepsy lightning caption speaker',
  'vr/augmented-reality/things-that-stay-in-place':
    'drifting anchors camera floats augmented reality mixed anchor drift tracking plane detection arcore arkit occlusion passthrough room virtual object objects table furniture desk floor shifts moved moves jump jumps tomorrow persistent saved position placed place lamp phone hologram wanders ar wall slides lighting tablet',
  'vr/comfort-locomotion/turning-teleport-and-vignette':
    'dizzy nausea nauseous sick teleport turning turn motion sickness comfort snap locomotion vignette smooth movement moving walking joystick vection headset camera seated puke queasy headache spinning rotate rotating shake shaking bobbing forced look tunnel vision option acceleration stairs walk roller coaster car stomach minutes stick hud glued goggles quest chair couch sitting players get rotation thumbstick yaw angular velocity ui menu jitters ghosting swims lags behind face lazy follow tag along deadzone compositor layer quad cylinder timewarp openxr',
  'vr/hands-interactions/grabs-that-hold':
    'pickup drops drop slippery grabbing tracking grab grabs hand hands pinch throw throws throwing thrown object objects slip slips weight heavy lost interaction poke controller ball cup gun hold holding release lets accidentally fist fingers sticky catch grip falls door lever pick picking stuck out of',
  'vr/headset-testing/replay-what-hands-did':
    'headset tracking playback reproduce testing test tests simulator emulator record recorded recording replay automated automatic pose regression plan putting taking off every change without wearing tester bug ci build repeat manually annoying editor desktop fake input qa unit time faster headless iterate bugs vrs metavr xrsim meta quest session capture script',
  'vr/input-mapping/actions-instead-of-buttons':
    'controller controllers bindings binding portability openxr input action actions interaction profile rebind trigger thumbstick left handed buttons button mapping quest index vive pico touch another different model support supported works wrong nothing press menu hardcoded steamvr brand grip click cross platform swap port',
  'vr/play-space-safety/nothing-out-of-reach':
    'boundaries boundary guardian walls wall punched punch hit collision space play room scale small apartment safety safe stationary recenter furniture passthrough reach reaching target targets lamp ceiling tv injury hurt outside unreachable bump table swing area wardrobe shelf bed bedroom hits knocked crash bruised',
  'vr/social-presence/people-near-you':
    'personal space avatars avatar harassment harassed mute social bubble block blocked report voice chat multiplayer pose compression stranger strangers face close creepy uncomfortable bully trolls touching groping remote hands jerky arms bodies friends together lobby fade kids safety standing touch kick ban moderation griefing',
  'vr/spatial-audio/sounds-with-a-place':
    'directional direction sound sounds footsteps voices spatial audio 3d hrtf ambisonics occlusion attenuation reverb headphones mono stereo source positional headset behind left above hear hearing locate head follows walls muffled flat enemy approaching distance echo music ear ears volume quieter turn turning loud file wav channel plugin steam one',
  'vr/spatial-ui/readable-at-any-distance':
    'blurry text panels panel reading read distance size legible unreadable letters font fonts tiny small angular degrees ray pointer poke button buttons menu menus world space canvas headset face squint eyes strain neck subtitles click hard wide floating big height curved keyboard aiming hud words',
  'vr/standalone-performance/a-budget-for-every-frame':
    'quest fps missed frames spikes headset standalone frame rate 72 90 draw calls triangles polygons foveated rendering msaa spacewarp performance dropped drops lag laggy choppy judder optimize pc link badly runs slow mobile chip milliseconds profiler ovr meta pico scene game lags',
  'vr/store-requirements/pause-focus-and-quit':
    'suspend resume removed taking off headset store requirements quest vrc submission submit rejected refused review approval approved certification session state focus pause paused system menu button recenter openxr steamvr quit exit publish publishing meta horizon launch background keeps running sleep home checklist requirement multiplayer target sdk manifest apk technical frame rate permission',
  'vr/comfort-locomotion/where-the-floor-is':
    'floor too tall short giant height reset tracking origin reference space stage local wrong floating above underground sink sinking recentre recenter recentering head pose predicted display xrlocateviews openxr spawn eye level standing sitting player camera calibrate ground child wheelchair feet hover ceiling jumps calibrated under',
  'vr/spatial-ui/sharp-panels-as-layers':
    'fuzzy menus overlays overlay text compositor layer layers stereo quad sharp crisp blurry panel hud reticle video movie texture resolution pixels per degree ustereolayercomponent xrcompositionlayerquad shimmer shimmers shimmering flicker flickers jagged aliasing softer dashboard screen cinema supersampling subtitles pixelated antialiasing smeared browser',
  'vr/standalone-performance/see-through-surfaces-and-tiles':
    'transparent glass fillrate overdraw translucent transparency particles smoke foliage grass leaves water windows fill rate tile gpu memory gmem post process bloom effects msaa vulkan cpu bound frames drop fog fire headset quest render passes expensive slow blending alpha explosion steam rain mist lag',
  'vr/input-mapping/hold-with-grip-point-with-aim':
    'laser pointing points wrong wrist orientation grip pose aim aiming controller tilt tilted angle pitch offset crooked barrel gun pistol pointer hold holding mirrored left hand calibration openxr tool sword hammer rotated upwards downwards high low alignment beam ray bow knife racket weapon sideways',
  'vr/hands-interactions/short-pulses-that-mean-something':
    'buzz buzzing rumble vibration vibrate vibrates vibrating feedback haptics haptic pulse pulses amplitude frequency xrapplyhapticfeedback feel feels touch controller controllers constant constantly strong weak hit tap click numb stops never paused off battery sensation drain phone silent bump collision shock intensity vibrator',
  'vr/hands-interactions/holsters-that-follow-the-body':
    'belt inventory waist bending holster holsters chest slot slots body backpack bag hip shoulder snap heading yaw look down turns rotates item items lost duplicated duplicate vanish weapon gun sword ammo pouch tools toolbelt wear carry store hips grab quiver pocket put reach',
  'vr/official-sources/which-page-settles-it':
    'docs documentation outdated broken links link standards official source sources reference citation dead moved page pages 404 openxr specification epic unreal meta version limit vrc claim forum blog contradict contradicts disagree trust proof where written current manual lookup verify deprecated old specs reliable requirement',
  'backend/api-design/add-never-break':
    'endpoint design new field broke old app clients mobile version still calling remove rename parameter list too long pages next page results skip duplicate rows url naming json response error format message status codes v1 v2 public interface partners documentation swagger grpc backwards compatible deprecate sunset update my api change apps versions break need',
  'backend/caching/one-load-for-many':
    'redis memcached memory speed up repeated queries stale outdated data shown after update everything slow at once when expires cold start restart empty flood database hammered hit rate how long keep invalidate clear key someone elses cached page remember results same request many times make api faster cache old',
  'backend/cloud-containers/small-and-locked-down':
    'docker image too big gigabytes slow build cache dockerfile best practice runs as root permission denied write file smaller base alpine distroless layers secret password inside scan finds holes vulnerabilities same differs reproduce kubernetes registry pull compose rebuild copy install packages huge',
  'backend/cloud-cost/cost-of-one-customer':
    'hosting bill doubled why so expensive aws azure google invoice spend money save cheaper unused servers forgotten price per user margin profit surprise charges budget warning limit monthly forecast who spends this traffic egress storage logs gpu idle reserved discount cut costs estimate huge cloud too',
  'backend/cloud-delivery/build-once-promote-by-digest':
    'deploy pipeline release process push to production works in staging but not live undo bad go back previous version quickly github actions build again different result which running small percent first automatic stop when errors rise friday approve gate ship continuous delivery hotfix broke',
  'backend/cloud-identity-secrets/no-lasting-keys':
    'get rid of permanent cloud keys in build pipeline aws key leaked on github what now change database password without downtime rotate secrets vault store api safely env variables permissions too broad admin star policy service account who has access expire renew credentials automatically token trust where put passwords pushed secret hide',
  'backend/cloud-infrastructure-code/plan-that-guards-data':
    'terraform apply deleted database by accident changed hand in console servers setup scripted repeat environment plan shows replace destroy recreate state locked lost file import existing resources pulumi cloudformation new region copy staging same as production drift differs who cloud settings',
  'backend/cloud-networking/closed-by-default-certificates-by-robot':
    'certificate expired site not secure warning browser https ssl renew automatically domain dns change takes long port open to internet database exposed firewall rules vpn private subnet admin page reachable public load balancer health traffic certbot lets encrypt wildcard cname ttl bastion ssh access',
  'backend/cloud-orchestration/updates-without-dropped-requests':
    'queue gets long more workers up pods restarting crash loop requests fail 502 during deploy rollout k8s cluster node goes down memory limit killed cpu throttled how many replicas scale automatically container health check drops connections terminating eviction upgrade serverless cold start helm yaml autoscaler hpa sigterm drain',
  'backend/cloud-recovery/restore-drill':
    'prove backups really work restore test lost data deleted table by mistake go back to yesterday server burned down region outage ransomware encrypted everything how much can we lose recover plan emergency who does what during copy offsite snapshot replica dump postmortem status page my died',
  'backend/data-modelling/rules-the-database-refuses':
    'design tables database structure which columns relationships one to many duplicate rows appear impossible values empty field orphan records bad data primary key uuid number id index slow entity diagram normalize json column store money dates two bookings overlap same time only active per user soft delete',
  'backend/events-messaging/outbox-and-tolerant-readers':
    'services talk to each other publish message lost after crash system never heard about order kafka rabbitmq sqs pubsub topic partition sequence out of sync between microservices notify asynchronous event format change old consumer breaks both database and broker write emit subscribe stream replay',
  'backend/idempotency-retries/one-key-one-effect':
    'clicked twice paid double network dropped did it go through send again safely repeat request timeout unsure whether happened same order orders created two times automatic retries storm made worse wait longer between attempts give up after how many tries key header response lost post submit buy bought charged customer wifi failed try',
  'backend/observability/follow-one-request':
    'which numbers wake somebody night pager alarm noise monitoring dashboard grafana prometheus why slow where time goes across services find cause outage logs search correlate id uptime percent reliable enough notified customers noticed first graph cpu alert fatigue on call latency errors debug production out error happened users get random somewhere',
  'backend/query-performance/plan-before-and-after':
    'page takes seconds load report slow database cpu high sql forever missing index full table scan orm too many queries list hundred rows fired loop optimize speed search filter sort join timeouts connection limit reached pool exhausted grows with data explain analyze vacuum statistics got really lately getting slower db',
  'backend/resilience/answer-in-time-or-refuse':
    'one slow service takes everything down cascading failure site crashes traffic spike rush black friday third party api not responding hangs forever wait too many connections queue grows stop server cleanly sigterm in progress requests cut off degrade fall back partial outage survive busy overloaded lots of people visitors come at once goes viral keeps',
  'backend/security/address-from-a-stranger':
    'hacker attack user enters url server fetches image preview import from link internal network metadata localhost sql injection command shell uploads file path traversal vulnerability secure hole pentest exploit malicious sanitize escape dangerous dependency npm package hacked secrets leaked cross site redirect private ip upload safe input my api',
  'backend/testing/real-engine-honest-load':
    'tests pass but production breaks mocks fake database how much traffic handle before benchmark requests per second users simulate load testing flaky sometimes fails random ci unit end to which kind coverage enough confidence safe release capacity peak limit postgres container test data many can my server',
  'backend/transactions-concurrency/last-item-sold-once':
    'two people bought same ticket seat moment negative stock inventory oversold balance wrong overwrite each others changes simultaneous edits race lock wait deadlock detected could not serialize retry double booking counter off by one read then write atomic commit rollback increment version conflict last customers booked appointment reservation sold',
  'custom/architecture-decisions/written-down-and-enforced':
    'write down why we chose this database framework pick between two options nobody remembers reason structure project folders layers spaghetti everything depends on split into services one big app or many diagram explain system to new people document choice reverse later enforce rules import forbidden coupling',
  'custom/embedded-buses/sensor-that-comes-back':
    'sensor stops answering on wire temperature reading stuck same value forever wrong numbers jump cable pulled out loose connection sda scl low hangs until power cycle unplug two devices address checksum driver datasheet baud rate noise long wires reset comes back alive working values reads arduino',
  'custom/embedded-connectivity/readings-kept-until-delivered':
    'sensor data missing after internet outage gaps in graph readings arrive twice wrong time stamp clock off 1970 save measurements while offline upload later memory full which to throw away logger tracker batch send device history lost duplicate points daylight resend fill holes',
  'custom/embedded-connectivity/reconnect-without-a-stampede':
    'device does not reconnect after router restart offline until unplugged thousands come back same second server overloaded internet gone for hour drops connection randomly ble pairing phone setup smart home broker subscribe topic online status shows wrong lte signal weak iot fleet esp32 loses wifi disconnects',
  'custom/embedded-firmware/short-interrupts':
    'microcontroller freezes randomly loses bytes serial interrupt handler too long tasks priority stack overflow arduino esp32 stm32 loop delay blocking hangs after hours timing jitter superloop or operating system thread queue between sensor main program c volatile shared variable corrupted hard fault',
  'custom/embedded-memory/no-heap-after-start':
    'runs out of ram after days device crashes malloc returns null fragmentation heap stack collide small chip kilobytes leak memory corrupted overwritten buffer overflow pointer freed twice static or dynamic allocate free reserve fixed size blocks linker map file safety critical',
  'custom/embedded-power/battery-life-from-a-day':
    'battery of my gadget lasts two days not month drains fast sleep wake up milliamps coin cell solar charge measure consumption saves energy radio on too long settings lost corrupted when empty low voltage dies resets cold turn off led standby years runtime estimate sensor dead after empties quickly',
  'custom/embedded-security/own-key-for-each-device':
    'someone opened my product read out firmware stole key clone device default password admin same on all units jtag swd uart console locked factory production line certificate each unit stolen block one european law cra ce mark connected toy camera hacked report vulnerability support years',
  'custom/embedded-testing/pc-first-then-the-board':
    'test firmware without board on my pc simulate chip flashing every time slow manual testing automatic rig bug appears only after days button bounce fake emulator run in ci hardware loop relay power cycle debugger check microcontroller code driver stub simulator',
  'custom/embedded-updates/two-slots-no-way-back':
    'power is cut while gadget gets new firmware bricked dead after update over the air flash remotely fleet thousands devices failed halfway goes back to old version automatically signature check bootloader install wrong image hacker vulnerable downgrade battery low during esp32 stm32 field unplugged pulls plug sensor router thermostat raspberry arduino controller boot loop corrupted device wifi',
  'custom/maintenance/pin-then-change':
    'old code nobody understands afraid to touch it breaks no tests inherited project messy cleanup rewrite from scratch or fix gradually big upgrade framework version outdated spaghetti giant function split safely without breaking previous developer left undocumented improve replace module legacy step by scared',
  'saas/audit-logs/log-nobody-can-rewrite':
    'who changed this setting deleted record history of actions trace proof evidence auditor compliance iso soc admin did it when from which ip address log tampered altered edited activity feed security investigation blame suspicious export logs siem keep years immutable report viewed customer wants see changes',
  'saas/authorization/role-table-as-test':
    'who can see edit delete admin rights member viewer owner role permission user opens another persons page changing number url forbidden not allowed 403 staff support agent look into customer account impersonate hide button menu manager approve grant revoke privileges matrix restrict allow guest contractor rules admins do what permissions',
  'saas/email-notifications/unsubscribe-and-bounces':
    'emails go to spam junk folder not received mail never arrives newsletter opt out stop sending me messages too many notifications mute settings push reminder digest weekly gmail yahoo outlook sender domain dns record blocked receipt confirmation bounced address wrong marketing list annoying transactional mailbox deliver arriving arrive',
  'saas/feature-flags/safe-defaults-and-end-dates':
    'turn feature off without deploying switch on for some users only beta testers percent slowly release new thing gradual hide unfinished code toggle old flags everywhere mess launch dark undo quickly disable broken button remote config service down default variant ab test group early access cleanup',
  'saas/identity/links-that-work-once':
    'store passwords hash salt user table forgot password reset link expired works twice log in out everywhere signed devices stolen laptop hacked account email invite colleague google microsoft company login okta saml passkey fingerprint two factor code sms remember me stay cookie session timeout register sign up verify change address locked username credentials magic users accounts leaked breach cant',
  'saas/onboarding-activation/time-to-first-result':
    'new users leave after signing up never come back drop off trial signups quit first day welcome tour wizard checklist setup steps confusing getting started sample data conversion measure events tracking count people reach adoption retention engagement tutorial invite team empty screen dashboard which step lose metrics sign use',
  'saas/privacy-data-lifecycle/erase-and-export':
    'delete my account erase remove all data about person customer asks forget them download copy information we hold gdpr ccpa request deadline month how long keep old records backups logs analytics third party anonymize personal details law compliance consent withdraw wipe clean up inactive users privacy regulator user',
  'saas/quotas-abuse/fair-share-per-tenant':
    'one customer hogs everything slows others down too many requests sends bot scraper hammering api free accounts spam signups limit usage per plan heavy user import blocks queue throttle fair share monthly allowance exceeded cap flood attack block ip upgrade message wait seconds big client noisy someone spamming bots abuse',
  'saas/subscription-billing/access-follows-the-invoice':
    'customer paid but still locked out card declined expired charge failed monthly plan upgrade downgrade midway refund difference free trial ends cancel keeps getting charged invoice renew yearly seats pricing stripe unpaid grace period keep access until end money recurring payment overdue coupon lock them cut off when',
  'saas/webhooks/signed-ordered-once':
    'payment provider calls my server url callback event arrives twice wrong order missing notifications fake request verify it really came from them stripe github slack signature mismatch raw body endpoint timeout retries old status overwrites newer send events to customers integration secret change hook ping webhook not working',
  'data/charts/honest-and-labelled':
    'graph kind trend over time compare amounts curve misleading exaggerates difference axis numbers weird steps many lines spaghetti colors mean key labels overlap hole data straight line across missing blind description picture draw plot percent slices pie bars columns share legend scale trending excel diagram dots reading readings twice different values duplicate conflict series chart sensor instant connect points month gap anyway which use confusing',
  'data/dashboards/answer-first':
    'home overview director status figures numbers tiles boxes arrow target red yesterday versus compared refreshed old charts glanceable figure arrange widgets grid holes empty corner report glance headline totals sales kpis percentage counters stats summary management manager weekly monthly metrics cards wall tv dashboard nobody uses looks too many',
  'desktop/density/roomy-or-compact':
    'more lines visible at once too much scrolling wasted space squeeze tighter list spreadsheet like all day work tiny rows hard to click big monitor small laptop setting switch cozy cramped crowded fits screen letters cut off larger font grid finger touchscreen',
  'desktop/graph-layout/trees-that-stay-put':
    'diagram orgchart lines arrows between reports whom family parent children connected hierarchy spiderweb hairball tangled overlapping rearranges crossing lost place pan canvas flowchart pipeline visual live activity branches collapse org chart team tree draw links connect zoom siblings nodes mindmap genealogy wires network',
  'desktop/workflows/panes-undo-and-drag':
    'drag divider wider side panel sidebar remember sizes ctrl z mistake confirmation splitter confirm popup rows order mouse arrow keys right click menu three columns collapse hide double deleted accident bring faster edge resize reorder multiple select windows handle narrower pulling pull items sort list',
  'mobile/touch-workflows/gesture-plus-button':
    'finger slide row delete archive mistake scroll sideways hold menu nobody knows hidden feature panel half drag one hand reach top tap register double press flick speed swipe swiping mail thumb gesture pull sheet dismiss undo long pinch card handed haptic edge phone buttons button tiny small accurately awkward target targets bottom easy big hit',
  'web/color/steps-by-contrast':
    'nice colors go together shades lighter darker version logo complementary purple lighten same brightness washed neon garish dull colored black darken red blind tell apart gray warm cool generator hex percent mix brand tint hue pastel swatches picker saturated scheme',
  'web/contrast/text-on-pictures-and-glass':
    'caption photo unreadable overlay backdrop behind words translucent panel frosted blurry background selected keyboard outline vanishes windows theme glass yellow hover color fades dark enough shade gradient hero banner placeholder pale gray disabled wcag ratio white read text over image video scene bright title hard',
  'web/design-tokens/modes-and-safe-renames':
    'one place for all colors sizes shared between figma website app designer developer handoff keep same values sync rename variable without breaking others second brand white label compact variant export import json list of names old name still used remove safely version change',
  'web/motion/quick-and-interruptible':
    'feels sluggish slide open close drawer appears suddenly jerky stutter bounce smooth fade milliseconds slow annoying dizzy sick movement effects click jumps mid snappy swoosh move item hover grow slides animate animated curve quick speed abrupt shake wobble easing design',
  'web/navigation/where-am-i':
    'menu wayfinding findable page back section highlight selected item sidebar bar row three lines icon hidden more tabs fit lost inside deep folders path site structure organize pages rename group hamburger links levels which where top header breadcrumb trail design cant find people',
  'web/spacing/closer-means-together':
    'crowded messy close rhythm apart breathing room empty air between align unbalanced lined ugly labels belong offset fields uneven gaps random distances tidy sections separate blocks dividers pixels card inner outer crammed squeezed cluttered margins padding white space form design',
  'web/typography/sizes-that-read-and-zoom':
    'words letters too small tiny hard to read squint cramped lines long paragraph wide heading huge phone looks amateur which font pick bigger smaller bold numbers jump column align digits title wraps one word alone last row blurry gray reading comfortable body copy pixel rem em zoom browser enlarge',
  'web/ui-states/empty-loading-failed':
    'blank zero yet white flickers second spinning forever waiting bar retry skeleton message matches found filter clear search disconnected loaded begin placeholder gray bones shimmer empty list first results none loading failed arrive offline spinner loader screen error design layout nothing shows page stuck',
  'web/visual-hierarchy/one-thing-first':
    'notice main button competing same loudness eye wanders priority bold bright colors busy overwhelming flat boring stands out draw attention important buried less noise calm several blue buttons press overview emphasis stand title loud focus weight cta prominent primary secondary page messy too much cluttered',
  'web/visual-quality/look-measure-fix':
    'looks amateur unprofessional ugly prettier beautiful premium clean generic template aligned few pixels corners rounded shades slightly fix finish launch feedback judge appearance compare improve polish tidy cheap homemade sloppy screenshot inspect critique spacing inconsistent refine details visually styling pixel mismatch neat finished professional line alignment misaligned crooked off bad make nicer pretty design website different broken shifted moved overlapping button text cut css style change broke another noticed before after image automatic automatically check pass still wrong layout font colors browser phone deploy client complained customer flaky false alarm headline header sits sitting overlap clipping clipped checks collision',
  'tools/browser-extensions/a-page-cannot-give-orders':
    'popup talk to background tab injected javascript forgets variables after thirty seconds stops hacked site trick addon steal delete send fake event listener never replies response undefined port closed async website call my validate who sent origin check worker goes sleep lost global loses data confirm',
  'tools/browser-extensions/each-permission-has-a-reason':
    'build addon chrome store rejected my submission read and change all your data on websites scary install dialog users uninstall disabled itself after update asks again accept justify why needs access tabs history cookies just current page click button toolbar privacy policy form collect nothing checkbox firefox edge make extension',
  'tools/build-automation/same-commit-same-bytes':
    'hash changes every time although nothing changed different file each build machine why not identical two computers zip date inside proves download matches source code trust binary compare order random embedded username path compile twice same result mismatch rebuild release later',
  'tools/build-automation/second-run-does-nothing':
    'compile takes forever rebuild everything again every time even without changes wait pipeline slow make faster stale old output used although changed clean fixes it delete node modules strange depends timestamp skip unchanged only what needed monorepo ci minutes expensive cached wrong result',
  'tools/cross-platform/names-that-work-everywhere':
    'works on my machine fails linux build windows mac file not found uppercase lowercase import wrong folder accents umlaut space in username weird characters question marks whole shows changed git diff every line con nul cannot delete zip extracted overwrites colon backslash slash encoding but',
  'tools/cross-platform/run-programs-without-a-shell':
    'call another program from script spaces in path break quotes escape filename semicolon ran dangerous rm executed npm not found windows spawn enoent hang never ends kill output cut off exec powershell bash differences run git command user typed text safe arguments works mac but',
  'tools/documentation/samples-that-run':
    'example from readme fails copy paste error outdated instructions nobody reads manual new users lost first steps write explain project help page structure keep in sync with code snippet broken since update forgot mention option getting started tested automatically markdown blocks docs',
  'tools/editor-extensions/cheap-start-and-untrusted-folders':
    'plugin for vscode makes opening slow lag startup write my own editor add on wakes up every time cursor windsurf open folder runs malicious repository code cloned stranger project executes linter local node modules trust prompt publish marketplace token expired stops working personal access activate only when needed',
  'tools/editor-extensions/language-server-in-step':
    'red underline wrong place shifted off by one emoji accents column stale errors remain after fixing completion suggestions behind typing add support own programming language neovim zed helix every editor hover jump definition parser server crashes document out sync line endings windows carriage return keeps old problems',
  'tools/mcp-servers/refuse-with-a-useful-message':
    'connect chatbot llm assistant to my app let ai use own database functions plugin agent calls wrong arguments keeps failing repeats answer too long fills context window tokens expose program as tools initialize handshake stopped working new version console log breaks json which are dangerous delete ask first',
  'tools/mcp-servers/remote-server-behind-a-login':
    'host tool server online for whole team url sign in login other peoples data guess id someone elses basket localhost attacked from browser website bearer pass through 401 403 session gone load balancer several instances sticky removed permissions scopes read write step up',
  'tools/package-publishing/look-inside-the-packed-file':
    'accidentally uploaded env password token to registry published wrong files forgot build folder empty module not found after installing works locally but package huge size tests included unpublish delete version what goes in check before release first time publishing tgz contents private code leaked map put my on npm pypi',
  'tools/package-publishing/nobody-holds-the-publish-key':
    'automatic release github actions npm token stolen hijacked maintainer malicious version pushed under my name secret expires january 2027 two factor approve before live sign prove where built from python wheel upload attack compromised dependency worm rotate credentials safe laptop put code on pypi',
  'tools/sdk-design/first-call-and-typed-errors':
    'write wrapper around our api so others program against easily package developers import hangs forever no response cancel request charged twice after retrying confusing exception message undefined which fields required autocomplete naming methods consistent quickstart five minutes readme paste get started key leaked printed log next page loop fetch results async await promise too many requests wait',
  'tools/telemetry-consent/nothing-before-a-yes':
    'does it phone home spying on users collect statistics which features used anonymous permission before sending turn off tracking command line tool legal europe allowed popup ask agree withdraw delete proxy shows requests secretly count installs know how many people crashes report without knowing',
  'tools/versioning-compatibility/compare-the-public-surface':
    'update broke everybody users library complain upgrade stopped working renamed function parameter argument optional became required what number should i give next release bump detect accidentally removed export remove enum value added field type changed old code compile dependents downstream consumers angry safe to rename signature diff automatically',
  'tools/versioning-compatibility/deprecate-then-remove':
    'get rid of legacy method without upsetting anyone phase out replace tell programmers stop using this strike through warning noise spam console how long keep supporting previous releases notice period announce end life drop support plugin authors still call remove safely eventually test real projects against',
  'ai/agent-budgets/children-spend-from-one-purse':
    'subagents subagent helpers children spawn nested budget cap ceiling credits dollars spending tokens limit shared purse overspend parallel calls reserve settle code interpreter sandbox uncounted tool recursion delegate orchestrator wall hard stop runaway bill fan allowance quota metering ledger expenditure descendants escalating',
  'ai/agent-state/pause-resume-repeat-nothing':
    'langgraph temporal checkpoint interrupt resume pause approval approve button clicked double human loop waits weekend monday crash restart continue mail twice duplicate side effect idempotent workflow persisted saved step deploy waiting parallel branches reducer durable execution long running persistence rehydrate suspended approver',
  'ai/evaluation/gate-in-pull-requests':
    'ci github action workflow pipeline pull request commit promptfoo deepeval inspect pytest regression block merge red build ignored nightly threshold passes cache timeout outage inconclusive prompt edited automatic check suite yaml cents estimate secrets fork contributor exit code evals merging checks scheduled',
  'ai/evaluation/graders-that-cant-be-gamed':
    'cheat cheating deleted removed failing test green hard coded expected output skipped assertions reward hacking shortcut hidden tests sandbox clean container reference solution empty patch impossible unsolvable broken benchmark swe suspicious perfect tampering special case loophole lookup grader verifier exploit gaming snapshot',
  'ai/evaluation/once-or-every-time':
    'flaky unreliable inconsistent yesterday prompt different result repeat repeated trials runs times attempts unattended unsupervised automation consistent consistency pass at k tau bench temperature zero streak failure rate confidence interval demo worked intermittently sporadic reliability retries variance nondeterministic luck sample dependable',
  'ai/evaluation/read-a-leaderboard':
    'leaderboard ranking rank top swe bench benchmark published public vendor claims contamination trained leaked harness scaffold elo arena votes score differ websites headline percent announcement saturated cost per solved compare models shortlist candidates marketing chart saturation overfitted livebench terminal swebench percentages',
  'ai/parallel-agents/one-worktree-is-not-enough':
    'worktree worktrees several coding agents simultaneously repo repository overwrite files vanished port already use database shared docker compose project branches merge conflict lock file package ownership who edits lanes isolation clone stash cleanup concurrently multiple parallel checkout env migrations collide simultaneous two each others code',
  'ai/retrieval/know-when-to-say-nothing':
    'hallucinate hallucination makes invents invented made up answer abstain abstention refuse refuses unknown unanswerable documents false premise agrees wrong claim confirm confidence cutoff overconfident admits missing facts rag chatbot insufficient passage back clarify nonexistent policy unsupported fabricated guesses bluffing groundedness lies lying making stuff things',
  'ai/retrieval/pick-embeddings-and-store':
    'vector vectors pgvector qdrant pinecone milvus chroma weaviate sqlite faiss embedding embeddings dimensions hnsw index approximate nearest recall ram gigabytes texts hybrid keyword bm25 semantic fusion product codes exact mteb bright multilingual commercial license rerank postgres cosine similarity quantized halfvec reranker',
  'ai/tool-connections/vet-a-tool-server':
    'mcp server servers plugin connector extension install trust safe untrusted npx unpinned latest archived abandoned permissions read only scope oauth token passthrough poisoned description changed rug pull fingerprint community github marketplace session header stdio remote gateway third party secrets supplier vetting allowlist tampered',
  'backend/api-contracts/stop-breaking-changes-in-review':
    'partner integration broke clients incompatible backward compatible swagger openapi spec yaml diff field renamed removed optional mandatory required parameter enum value added generated sdk compile nullable null protobuf grpc number reused consumers endpoint response request schema linter merge blocked reviewer unnoticed older app versions contract published',
  'backend/broker-choice/queue-log-or-table':
    'kafka rabbitmq rabbit nats sqs redis streams broker queue topic partition consumer group background tasks worker message messages stuck backlog replay events ordering per customer poison retry dead letter offset retention skip locked jobs table overkill streaming pubsub several readers subscribers acknowledgement jetstream quorum do i need which',
  'backend/cache-migration/move-keys-with-a-way-back':
    'redis valkey dragonfly keydb elasticache memorystore switch replace engine sessions logged out scan dump restore rdb incompatible ttl expiry expiration lost dual write counters locks modules cutover empty warm hit rate downtime provider key value store memcached snapshot replicaof warmup rediss hash engines',
  'backend/cloud-egress/find-the-cheapest-way-out':
    'nat gateway egress outbound transfer charges gigabytes terabytes bandwidth aws invoice private subnet registry pulling images bucket s3 dynamodb download endpoint zones availability region internet network vpc fees processed cdn flow logs traffic route table networking peering firewall subnets eni ecr surcharge privatelink',
  'backend/database-upgrades/rehearse-the-major-version':
    'postgres postgresql mysql major upgrade migrate release dump restore pg downtime maintenance window planner statistics analyze extension incompatible jit compression md5 password radius logical slots rollback rehearsal staging clone slower queries regression cluster link mode mariadb collation reindex cutover optimizer defaults deprecated bloat',
  'backend/hosting-choice/price-a-day-not-a-request':
    'deploy vps serverless lambda functions container kubernetes cluster cloud run fargate heroku server rent monthly hosting provider idle nights quiet spikes peak cold start requests concurrency team startup side project cheapest api scale zero always on instance hourly comparison autoscaling traffic bursts kilobytes where host my put online backend cheap which website site',
  'backend/iac-engine-change/same-plan-in-both-tools':
    'terraform opentofu tofu hashicorp ibm pulumi fork state file lineage serial backup plan apply infrastructure code servers recreate duplicate destroy lock provider registry encrypted encryption passphrase pipeline command replace tool alternative drift modules hcl tfstate tfvars workspace resources iac cdk',
  'backend/read-replicas/read-your-own-writes':
    'replica replicas lag behind seconds stale outdated value refresh reload edited profile disappears reappears vanished comment missing saved list second database copy reads offload scaling select reporting caught up replay position eventual consistency inconsistent flickers record created not found follower asynchronous',
  'backend/runtime-lifecycle/upgrade-before-support-ends':
    'unsupported outdated expired deprecated end life eol lts node python dotnet java golang php ruby interpreter language runtime security patches stopped maintained docker image tag floating latest jumped major calendar deadline auditor inventory successor release schedule years support ends distro vendor extended lifecycle roadmap old version update',
  'backend/telemetry-pipeline/limits-before-volume':
    'datadog grafana prometheus opentelemetry otel collector cardinality metrics labels series ram memory exploded traces spans incomplete sampling tail head percent logs exported password token leaked redact monitoring bill volume dropped charts gaps observability costs agent sdk jaeger loki tempo histogram gauge timeseries',
  'custom/embedded-standards/deviation-on-record':
    'misra autosar cert c firmware automotive car medical machine functional safety static analyzer suppress deviation permit exception justify justification violation rule mandatory advisory required customer supplier audit legacy generated party coding standard pointer cast sign off polyspace pclint cppcheck ecu iso26262 violations',
  'custom/infrastructure-licences/what-the-licence-forbids':
    'license licence licensing legal lawyer commercial allowed forbidden sell resell hosted saas competitor open source copyleft agpl gpl sspl bsl busl mit apache redis terraform mongodb elastic localstack dragonfly free tier hobby processors cores publish obligation compliance relicensed fork proprietary clause noncommercial',
  'custom/knowledge-audit/gates-not-an-average':
    'wiki handbook documentation docs internal knowledge base articles pages coverage outdated stale maintained owner quarterly review audit score grade depth shallow beginner topics missing trap questions freshness replaced library measure average hides weighted expert sample confluence notion runbook taxonomy rubric curator contributors',
  'custom/rules-and-standards/published-is-not-in-force':
    'law regulation directive eu act gdpr accessibility iso nist wcag standard edition clause obligation applies force postponed deadline draft published superseded withdrawn annex scope certification certified console requirement confidential nda auditor legal mandatory transition contract compliance regulator amendment legislation enforcement harmonised',
  'custom/supply-chain/which-shipped-version-has-it':
    'log4j openssl xz cve vulnerability vulnerable library dependency transitive sbom vex scanner snyk trivy advisory exploited exploit epss cvss severity affected releases shipped customers artifact components inventory patch false positive reachable cyber resilience authority 24 hours package provenance attestation cisa kev dependabot grype',
  'data/research-packages/hand-over-a-run':
    'university lab publish dataset zip archive ro crate metadata json ld doi zenodo dvc auditor evidence proof reviewer external rerun replicate handover package bundle checksum hash sha256 licence creative commons outputs provenance institute deliver reproduce fair repository embargo citation archivist manifest deposit',
  'game/environment-art/forest-path':
    'forest jungle trees tree scatter scattering placing path trail road walkway clearance clear blocked blender geometry nodes random randomly seed reshuffle jumping moves natural poisson disk spacing overlapping trunk trunks branches canopy foliage bushes undergrowth grass slope hill instances stable landscape nature corridor density',
  'custom/media-production/character-occlusion':
    'character person actor face walks walking behind pillar post tree wall hidden covered blocked disappears reappears comes back changes changed different someone else clothes outfit glove swapped identity drift occlusion video clip generated ai cut cuts foreground layer mask guide frame frames compositing in-between repair',
  'custom/marketing/steam-demo-outreach':
    'steam next fest demo festival creators youtubers streamers twitch influencers outreach pitch cold press kit keys wishlists wishlist indie game registration deadline eligibility coverage video utm links tracked visits publicity noticed attention unreleased trailer curators coop gameplay publisher journalists playtest festivals get',
  'custom/marketing/fair-comparisons':
    'competitor competitors rival comparison compare against versus alternative page table benchmark benchmarks faster honest fair biased claim claims prove cold start timing measured software app installs qualified download downloads low traffic evidence advertising advertise side winner loses beats sued legal reproduce chart',
  'custom/media-production/vertical-walkthrough':
    'vertical portrait video reel reels shorts tiktok instagram story captions subtitles caption hidden covered behind buttons like share username overlay overlays safe zone zones margins text cut off cropped crop phone screen readable tiny small walkthrough tutorial app recording muted 9x16 1080x1920 upright format',
  'custom/marketing/hold-through-reveal':
    'swiping swipe swipes scroll scrolling viewers viewer people audience leave leaving reveal retention hook hooks openings opening early first seconds short shorts video videos reel reels instagram tiktok youtube drop off attention pacing watch watched watching payoff comments replies compare variants engagement lose losing skip skipping dip before hold ending viral',
  'custom/marketing/ads-with-a-stop-rule':
    'should i pay for ads facebook tiktok google reddit how much money to start spent 100 dollars no sales when turn off campaign kill or scale expensive clicks what can per customer worth it small budget which video ad works better break even marketing wasted instagram',
  'custom/marketing/landing-page-where-every-claim-has-proof':
    'website people bounce do not sign up download what to write on homepage above the fold hero ideas button text screenshot or video fake reviews allowed say better than competitor legally prove fastest most secure trust badges pricing page copywriting sounds like ai generic nobody signs buys visitors',
  'custom/marketing/launch-counted-back-from-the-day':
    'when should i announce my game app how early steam page product hunt hacker news reddit post what do need before launch day press embargo streamers keys apple review many days google play 12 testers 14 plan week by nobody noticed the second update knows get first users',
  'custom/marketing/one-voice-and-logo-everywhere':
    'posts sound like a robot corporate buzzwords make writing human same tone on website and tiktok logo stretched wrong color dark background font for videos thumbnails product name spelled differently brand guide freelancer template small company describe personality words we never use',
  'custom/marketing/position-against-what-they-use-now':
    'how do i explain my app in one sentence who is customer why should people switch from the free tool competitor comparison nobody gets it tagline headline what makes us different questions to ask users before building niche too broad for everyone say about product story research does',
  'custom/marketing/price-after-fees-and-tax':
    'how much should i charge for my app what do earn from a 5 dollar sale apple cut google percent steam cheap price fees eat everything monthly or yearly lifetime who pays vat europe sell digital product cheapest way raise prices poorer countries discount lemon squeezy alternative',
  'custom/marketing/retention-by-one-definition':
    'do people come back after first week subscribers cancelling every month what is a good churn rate calculate cohort table users uninstall one day monthly recurring revenue shrinking upgrade downgrade nrr formula d1 d7 d30 meaning product market fit curve flat',
  'custom/marketing/store-page-that-shows-the-product':
    'steam capsule size header image dimensions iphone screenshots requirements play store graphics which picture first more downloads from page views but no installs rejected text on award quotes sale banner test two icons one better keywords title subtitle description listing conversion preview nobody',
  'custom/marketing/where-customers-came-from':
    'how did people find us track which post brought the sales links with utm analytics shows direct none do i need cookie banner without cookies gdpr california opt out signal numbers not match facebook says more than we had ask you hear about survey discount code podcast me',
  'custom/media-production/video-continuity':
    'video generation generated ai shots character consistent motion continuity actors appearance drift changes face hands fingers props clothing outfit between cuts flickers flickering warping morphing camera push slow zooming zoom dolly movement frame reference animation match seam edit transition prompt image takes fix repair keep same identity angle direction',
  'custom/media-production/captions-people-can-follow':
    'add subtitles to video text vanishes too quickly cannot read in time auto generated captions wrong names two lines how many characters per line srt file sound off silent autoplay viewers vertical lyrics hidden behind controls speaker music note accessibility law translate dub',
  'custom/media-production/images-with-the-right-colour-and-size':
    'colors look different on phone washed out after upload dull oversaturated png too big wrong size rejected transparent background black edges halo resize blurry small preview unreadable export for web print cmyk icon 512 screenshot dimensions convert color profile jpg webp compress image file',
  'custom/media-production/loudness-measured-not-guessed':
    'video quieter loud volume jumps clips spotify youtube apple podcast level minus 14 16 23 normalize audio clipping distortion after upload limiter ffmpeg measure same loudness sounds louder quiet music voice speech recording platform turned down normalise mix master mastering blasting whisper too',
  'custom/media-production/music-that-loops-and-has-papers':
    'background music for my game loop has a gap click pop at the end repeats too obvious make it build up in battle layers fade tracks out of sync ai suno udio commercial use allowed copyright claim on youtube video muted streamers buy track composer contract mp3 silence',
  'custom/media-production/product-views':
    'same product products accurate consistent consistency different angles camera cameras across multiple view views front side back shot shots packshot generated backgrounds ai photos photography preserve details label logo changes mask reference silhouette shop listing catalog item bottle box warped misspelled screw missing invented swapped background',
  'custom/media-production/one-look-across-a-set':
    'pictures do not match each other same character looks different every time style drifts ai images consistent set of icons illustrations for my app game cards portraits prompt template how to describe reference picture pick best one redo hands faces wrong text in image',
  'custom/media-production/one-master-many-versions':
    'which export settings for youtube instagram app store preview rejected video file too large blurry after upload washed out colors choppy black bars vertical square version sound of sync does not start playing until fully loaded mp4 mov convert command 60 fps 30 variable frame rate screen recording',
  'custom/media-production/paid-generations-kept-and-counted':
    'charged twice for the same picture script ran again credits gone overnight generated video link expired 403 api shut down model removed sora runway veo elevenlabs batch job timed out did it work retry safely limit spending switch provider rate 429 save results automatically',
  'custom/media-production/product-demo-that-shows-the-product':
    'promo clip marketing video for my app looks boring amateur nobody watches till the end first seconds text too small on phone what to show how long tiktok reels youtube shorts landing page loop off features better than competitor record screen zoom cursor music voice over',
  'custom/media-production/rights-ledger-for-every-asset':
    'can i use this image font sound in my product where did we get file who made it copyright strike takedown letter credit author creative commons commercial non ai generated label required steam youtube disclose must say with proof of license receipt freelancer rights allowed music picture',
  'custom/media-production/sound-effects-in-layers':
    'button click sound cheap footsteps the same machine gun effect has no punch explosion weak whoosh for transition comes too late not matching picture where to find free sounds ai generated sfx loud when many at once distortion trailer hits sync beat',
  'game/animation/one-rig-for-every-clip':
    'animation looks broken on imported skeleton arms twisted mixamo clips different limbs clip through torso shoulders squash candy wrapper share animations between characters auto rig bones names mapping walk too fast short legs float above ground motion capture import humanoid',
  'game/asset-pipeline/sculpt-floaters':
    'sculpt baking baked floating details floaters detached rivets screws bolts latch normal map wrong missing ghost captures nearby neighboring object onto panel mesh transfer project projection rays cage cages separate each part naming suffix match high low poly Blender smear skew streaks raised bumps dents overlap bleed through surfaces bevel',
  'game/asset-pipeline/baked-maps-that-match-the-engine':
    'bake details highpoly lowpoly sculpt bumps look inverted inside out light from wrong side seams lines on edges far away dark texture smeared shiny too rough metal grey plastic import substance blender unreal godot unity directx opengl flip y pack maps one picture padding islands',
  'game/asset-pipeline/generated-models-worth-keeping':
    'which ai 3d generator cheapest best can i sell models made with allowed commercial game steam europe uk plan rights ownership how much does one character cost api price per model keep files expire deleted download link retry bad results fix by hand self hosted weights graphics card props cleanup crooked enormous tiny weird dark holes missing pink expensive generate picture object texture inside out flipped backwards simplify polygon budget charge payment subscription free paid export reuse license pack marketplace flatten distorted origin rotate',
  'game/asset-pipeline/levels-of-detail-by-screen-size':
    'far away trees cost too much triangles simplify model automatically pops in changes shape while walking flickering between versions distance settings zoom scope sniper fov lod group bias billboards crowd city many polygons cull small things disappear heavy scene objects mesh',
  'game/asset-pipeline/what-survives-the-export':
    'exported model wrong materials missing white pink textures gone animation only one clip import fails blank see through from behind holes inside faces looks fine in blender different game engine three js file not loading compressed procedural nodes lost scale negative mirrored export',
  'game/release/port-plan-by-what-blocks':
    'bring my pc game to xbox playstation switch how long does it take where start what first who gives me devkit apply developer program plugin not supported on console publisher porting studio cost date promise deadline quest version from steam godot unity unreal export consoles television living room ps5 series approval authorized partners license fee free ship launch hardware device editor connect assistant automation build packaging release checklist controller available timeline',
  'game/release/suspend-resume-and-changing-users':
    'console sleep mode wakes up broken black screen after standby game crashes when steam deck sleeps controller battery died nobody can press start other player signs in wrong save lost internet online match error message offline certification failed xr tests rest clock jump big delta',
  'vr/augmented-reality/glasses-that-only-add-light':
    'smart glasses app ui text not readable outside in the sun dark background invisible shadows do work colors washed out android xr how big notification navigation hint one line hud battery hot display too bright meta xreal eyewear lens daylight street',
  'vr/headset-testing/what-a-simulator-cannot-sign-off':
    'test vr without headset is emulator enough which should i buy for testing unity godot app does not run in android xr performance simulator real vision pro hand tracking working on device works psvr2 pc features missing sign off before launch meta spatial opengl steamvr can only game trust quest own make owning',
  'vr/input-mapping/one-build-many-headsets':
    'same apk for quest pico vive android xr crash on other headset feature not supported check if device has eye tracking hand color passthrough set 90 hz 120 available hands disappear jump to zero joint invalid runtime version else name work all headsets and pc',
  'vr/standalone-performance/half-rate-with-motion-vectors':
    'spacewarp on or off ghosting behind hands wobbly edges stutter smearing double image grass shader moves without motion vector teleport glitch 36 fps 72 hz 45 feels ok save gpu time quest game too heavy extrapolated frames smoke glitter flicker',

  'desktop/testing/packaged-app-in-a-spare-profile':
    'automatic tests desktop real window click through installed exe build works machine dev mode broken only my own data overwritten deleted temporary folder separate throwaway account robot driver playwright electron before release smoke run restart upgrade fixture ci headless automate nightly profile end-to-end',
  'desktop/accessibility/names-roles-and-reach':
    'blind desktop program reader narrator nvda jaws voiceover orca says button only unlabeled unnamed custom drawn control windows mac contrast mode colors invisible keyboard without mouse tab order unreachable scaling cut law requirement audit wpf winforms qt native ui automation assistive announces',
  'desktop/local-data/upgrade-all-or-nothing':
    'sqlite database file data empty after update tables column added changed old structure computers saved entries history locked busy corrupt malformed copy backup before folder appdata synced onedrive dropbox network drive two windows killed process migrate migrating convert local journal wal schema records rows notes converting unreadable older-file broke lost',
  'desktop/cross-platform-packaging/what-each-package-needs':
    "linux ubuntu fedora mac windows installer download won't unidentified developer damaged move trash smartscreen warning signature certificate sign notarize apple silicon intel m1 universal flatpak snap appimage deb rpm wayland icon dock launcher glibc found dialog store distribute arch distro gatekeeper bundle rosetta sandboxing make exe dmg works on my",
  'desktop/process-security/message-gate':
    'electron tauri webview web page inside desktop window reach disk run commands hacker script injected attacker malicious bridge preload expose function safe secure harden isolate sandboxed node renderer main process ipc channel validate untrusted html plugin local port token external links browser privileged escape-hatch',
  'desktop/ui-patterns/commands-and-long-lists':
    'keyboard shortcuts hotkeys ctrl command key conflict clash twice menu bar toolbar right click palette search thousands rows table grid scrolling jerky select several shift range copy excel like list drawing virtual ribbon standard mac windows convention rename delete spreadsheet undo reachable listview datagrid menus',
  'desktop/auto-update/signed-and-never-older':
    'updater automatic updates download program itself server hacked fake malicious swapped tampered signature key hash checksum trust old downgrade rollback gradually percentage everybody broke stuck prompt install channel beta feed squirrel electron-updater never patch silent feed-server interrupted background publisher mirror percent exe msi bricked power cut outage halfway previous unsigned installer older ship recoverable desktop update app automatically new version',
  'desktop/native-integration/open-files-and-links':
    'double click file explorer finder opens my extension associate default app own type icon context menu send right link launches custom scheme path spaces umlauts foreign letters copy instance startup boot autostart tray notification leftovers registry uninstall remove entries launching filetype handler',
  'desktop/performance/start-and-memory-budget':
    'slow opening takes ages seconds program launch splash loading ram memory grows climbs hours leak task manager gigabytes window freezes not responding working export import progress cancel worker background thread heavy electron startup sluggish profile measure faster hangs idle computer executable bloated boot-time too much start',
  'desktop/installers-signing/one-person-or-everyone':
    'installer setup.exe administrator admin rights elevated school company locked colleague everyone just-me choose folder directory drive uninstaller remove removing leftovers leftover traces registry add-remove control-panel twice two copies duplicate program-files deletes documents photos startmenu shortcut desktop-icon portable wix nsis inno msix roaming intune daemon driver make needs',
  'mobile/permissions-privacy/ask-in-context':
    'camera microphone location contacts photos access allow deny denied refused again popup ask permission too early start settings never only selected tracking privacy label questionnaire store form data collected sdk analytics advertising manifest gdpr delete account decline app grant prompt consent users say no',
  'mobile/navigation-layout/back-from-anywhere':
    'back swipe closes app exits wrong screen notification opened link up bottom bar tabs drawer tablet ipad foldable fold landscape split stretched empty space two columns notch gesture status hit finger android iphone flutter react native screens stack navigate edge button',
  'mobile/secure-storage-auth/system-browser-sign-in':
    'app login stay logged in signed out randomly again token stored where safe keep fingerprint face id unlock biometric google apple facebook oauth browser redirect returns refresh expired session steal stolen rooted jailbreak shared preferences encrypted keychain keystore secret api authenticate',
  'mobile/background-work/checkpoints':
    'app upload stops halfway sync minimized screen off locked phone kills android iphone battery saver optimization huawei xiaomi samsung overnight nightly schedule timer job never runs photos backup resume large file transfer wifi charging interrupted notification repeat worker fetch refresh upload-queue periodically hourly closing background closed killed',
  'mobile/device-testing/matrix-with-reasons':
    'which phones test buy real device emulator simulator enough old android versions samsung xiaomi iphone small big tablet farm browserstack cheap weird cannot reproduce ui tests sometimes fail random rerun flaky appium maestro detox espresso sleep trust list coverage lab oneplus pixel motorola',
  'mobile/performance/slow-frames-and-a-gate':
    'slow start opening stutter stutters scrolling list choppy jerky frames dropped fps cheap laggy android flutter react native battery drain hot warm size megabytes splash seconds launch vitals benchmark release gets worse slower compared measure noise profile smooth images photos freeze jank hitch recyclerview phone app',
  'mobile/accessibility/large-text-and-spoken-order':
    'biggest font size setting text cut overlap grandma eyesight glasses blind app talkback voiceover iphone android reads wrong order gibberish unlabeled icon swipe action hidden dynamic type huge letters large zoom dizzy motion sick animations reduce control flutter labels oversized accessibility-settings',
  'mobile/store-release/staged-rollout':
    'submit store google play review rejected refused publish gradually percentage stop percent rollback build higher signing key lost keystore upload target sdk level deadline testflight beta testers track phased wait approve guideline ship halt pause mobile appstore playstore resubmit reviewer new version broke update everyone bug',
  'mobile/lifecycle-state/what-to-save-where':
    'restarts turned autorotate landscape portrait rotating recreate recreated activity fragment viewmodel bundle singleton background minutes later reopened fresh beginning memory ram pressure spinner forever loading request duplicate submitted foldable unfold multitasking recents flipping flutter compose swiftui jetpack scroll position tab selected step wizard typed text draft form lost blank empty sideways rotate camera call incoming switching unsaved forgets loses switch back resets everything',
  'mobile/in-app-purchases/grant-once-from-the-server':
    'paid premium not unlocked bought pro charged purchase restore subscription canceled expired renew refund still access google play apple store receipt validate verify fake cracked pending cash family approval trial coins gems twice remove ads revenue sandbox storekit billing playstore appstore unlock sell stuff extra inside app iphone android buy things',
  'mobile/deep-links/parse-then-confirm':
    'link browser instead of app installed whatsapp mail sms qr code share recipe invite friend tap chooser dialog which with universal domain verify website association file well-known android ios scheme parameters install store afterwards malicious trick url campaign referral scan clicking tapping redirecting invitation',
  'mobile/push-notifications/right-account-right-screen':
    "push notifications phone not arriving received missing late twice duplicate message alert signed logged gets someone else's other family shared tap opens instead order chat token firebase fcm apple apns ios android sound badge channel mute turn permission lock silent deliver previous-owner pushes vibrate tapping start-screen coming messages phones dont",
  'web/security/strict-policy-and-post-check':
    'website hacked script injected comment html steal session cookie attacker xss csrf forged form iframe clickjack embed content policy nonce inline blocked console refused execute cors error origin allow credentials fetch api pentest scanner samesite httponly protect cross xss-filter visitors markup site hacker safe secure',
  'web/seo-metadata/one-address-one-head':
    'google find ranking indexed not showing snippet title description preview facebook whatsapp linkedin twitter card duplicate content www slash deleted listed 404 redirect moved old url sitemap robots crawler bing rich stars schema social thumbnail visitors keywords tab sharing-preview engine site website show up appear nobody finds my invisible seo search engines rank online',
  'web/testing/wait-for-what-is-seen':
    'automated browser tests website cypress selenium playwright jest vitest unit or end which kind how sleep wait timeout random fails sometimes passes locally ci mock fake api changed selector class broke refactor slow safari firefox coverage randomly webkit mocking runner chromium fail click',
  'web/rendering-state/late-answers-and-rollback':
    'react vue svelte next flip search typing fast wrong order race like button jumps count twice instant optimistic undo failed save stale state out of sync useeffect hydration mismatch warning client render static ssr spa blank redux cache fetch loading overtaken flicker component reappears autocomplete suggestions old results flash data shows refresh',
  'web/progressive-web-apps/offline-and-offered-update':
    'website app install screen add offline internet no connection plane works pwa worker old version stuck cached never refresh reload available banner manifest icon wifi dead tab unregister cache storage desktop shell underground homescreen flight installable sw.js webapp standalone precache works-offline reload-button chrome without like',
  'web/design-systems/tokens-in-two-themes':
    'dark mode light theme switch colors colours grey shades inconsistent every screen different brand change once variables css tailwind figma palette style guide unreadable text background contrast night flash hex hardcoded components library consistent spacing states hover disabled rebrand logo font colour-scheme tint add',
  'web/accessibility/tabs-and-dialog-keys':
    'tabs arrow keys modal dialog website keyboard trapped focus escape returns lost background tabbing behind announces role aria dropdown menu accordion combobox custom widget wcag audit failed lawsuit law compliant component build own div button native element space carousel toggle keypress wai widgets panels',
  'web/responsive-layout/containers-and-picture-sizes':
    'card sidebar column narrow wide breaks component different places container query breakpoint media css grid flexbox columns images too large blurry retina sharp phone loads desktop picture srcset scroll horizontal zoom 400 overflow tablet monitor ultrawide font grows clamp layout rows gap squeezed thumbnail resolution pictures slow big',
  'web/performance/vitals-and-a-size-budget':
    'website slow loading seconds speed insights lighthouse score red google hero image late jumps moves shifting ads banner fonts flash javascript bundle megabytes mobile visitors leave bounce first largest paint lcp cls budget grows each month cdn compress 3g sluggish kilobytes bandwidth big picture takes inp lag laggy freeze hangs stutter typing checkbox click unresponsive search box delayed input jank page jumping around content shifts layout while loads',
  'web/internationalization/plurals-and-pseudo-language':
    'translate translation french arabic hebrew chinese polish second language multilingual plural one item items number date format currency comma decimal right to left mirrored direction locale country strings hardcoded english untranslated forgotten file translators i18n umlaut sort alphabet names timezone japanese spanish swedish translators-file russian app website languages words text',
  'web/semantic-html-forms/one-send-on-a-slow-network':
    'order twice double click submitted orders button pressed impatient slow connection spinner checkout payment form duplicate booking lost typed empty error autofill browser fill address manager credit card keypad train retry contact registration timed refresh postcode buyer zipcode prefilled bank-card patience submit clicked',
  'roblox/economy-monetization/a-month-of-coins-on-paper':
    'too much money rich players coins worthless expensive cheap grind boring nothing left buy shop finished week balancing numbers spreadsheet cost formula exponential growth reward daily casual hardcore earn faster slow upgrades simulator tune nobody buys anything millions rebalance reset prestige gold earning per hour inflation hoarding poor stuck next month weeks make robux prices',
  'roblox/economy-monetization/odds-people-can-check':
    'chance percent rare pet hatch wheel spin rigged scam fair complaining display show rates sum hundred legendary secret lucky potion guaranteed after tries info button policy banned moderation rules opening case box unlock never get eggs crate believe true numbers jackpot dice roulette prize legal honest actual exact hidden increases tier mythic shows wrong listed',
  'roblox/economy-monetization/pass-product-or-subscription':
    'vip monthly forever once sell how much robux charge try before buying kept item after trial ended free rewards abuse lost perks still has cancelled renew expired double coins membership which one better season premium club access private area gamepass subscription payment removed permanently month recurring renewing benefits keep temporary supporter weekly',
  'roblox/economy-monetization/receipts-that-arrive-twice':
    'paid robux bought coins never came missing item charged twice double got nothing after buying crash rejoin purchase lost product shop payment stuck pending customer angry money gone gamepass gems pack server shut down again repeated deliver handler callback granted webhook spent wallet refund support disappeared delivered confirm transaction but',
  'roblox/economy-monetization/trades-a-crash-cant-split':
    'duplicated pets copied twice glitch exploit left during lost sword disconnect one got both swapped last second changed offer scammed accept button inventory exchange friend give secure safe rollback hacker rejoin server crash pet steal vanish marketplace auction barter players dupe duping halfway cloned missing rare items returned',
  'roblox/economy-monetization/videos-for-a-reward':
    'watch advertisement earn money without robux free users button second chance continue double offline annoying popup commercial income dont spend not available ad never shows eligible requirements how often per day monetize kids watching reward clip publicity sponsor brands clips offering skip closed early lobby fail retry daily',
  'roblox/economy-monetization/who-may-see-which-offer':
    'belgium netherlands children kids allowed illegal gambling law countries blocked hide egg unavailable different price cheaper abroad vpn trade gift friend buy for someone banned region player under thirteen rules which players can cannot shop gdpr minor government teenager parents overseas location germany australia unknown verify restricted certain',
  'roblox/genre-library/collecting-that-has-an-end':
    'rolling luck pets eggs auras rare how many rolls until get one in thousand million last missing never complete album cards index book duplicate same again useless inventory full auto roll spin chance set grind forever pokedex sticker everything finished completed hundred lucky unlucky average expected months',
  'roblox/genre-library/dress-up-votes-that-feel-fair':
    'outfit clothes style show catwalk friends always win unfair one star trolls toxic judges points winner podium drawing building competition round theme everyone votes five low scores revenge tie leaves clothing fashionable wardrobe costume contestant rate rating judge popular nobody biased sabotage',
  'roblox/genre-library/hidden-roles-without-leaks':
    'murderer innocent sheriff knife gun who is it cheater esp sees exploit reveal never get chosen always same person unfair random turn chance leaves game stuck round ends seeker lobby spectate dead chat mystery traitor imposter secret guess suspect bodyguard detective hunter hunted props disguised wallhack peek leaving quits afk',
  'roblox/genre-library/horror-that-lets-you-breathe':
    'scary scare spooky dark ghost creature follows hides sound footsteps flashlight boring not frightening annoying dies constantly unfair hallway doors rooms night backrooms entity surprise loud screaming kids too much suspense terrifying nightmare haunted house stalker jump heartbeat tense calm relief numb predictable repetitive corridor flicker',
  'roblox/genre-library/obby-jumps-by-numbers':
    'how far can player jump studs blocks lava kill brick impossible hard easy mobile phone thumb stage levels skip cheat fly teleport finish winner speedrun respawn fall wide high climb wall jumping platformer distance fail fails falling checkpoint hop leap reach unreachable spinning tiny too',
  'roblox/genre-library/tower-defense-waves':
    'td towers placing upgrade zombies enemies walk path base lives health round too hard easy impossible lag many units strongest first last target dps corner spot map waves difficulty boss money per kill enemy defend turrets turret minions creeps attackers route shooting shoot survive economy cheap unbeatable placement',
  'roblox/genre-library/tycoon-that-never-stalls':
    'droppers buttons money machine upgrader collect cash pad build own restaurant hotel business store wait long boring first minutes quit rebirth prestige offline away income walls floors plot owner claim steps idle clicker conveyor earning passive empire shopkeeper customers mall theme park simulator sleeping logged expand',
  'roblox/tooling/a-build-that-repeats':
    'setup vscode folder files sync studio disappears deleted overwritten parts team friend computer works mine not same version old wrong place github backup source code repository start new project tools install compile clone export rojo git reproduce rebuild revert history merge teammates branch',
  'roblox/tooling/a-store-that-fails-on-purpose':
    'testing without opening studio fake pretend simulate outage error random lost data cant reproduce only happens live players sometimes run tests command line automatically catch save bug before release offline terminal datastore mock pretending faking breaks broken unreliable rare verify checks simulated crash twice',
  'roblox/tooling/strict-types-and-a-short-list':
    'red underline errors warnings hundreds typed annotations nonstrict turn off ignore autocomplete missing wrong nil crash convert old code legacy gradually step quality cleanup messy script unknown property method suppress typing typescript typings autocompletion refactor thousands squiggly squiggles silence silenced ignoring lazy',
  'roblox/tooling/switches-for-a-live-game':
    'turn off broken feature without publishing update shutdown servers change number live quickly emergency disable shop event start christmas midnight gradually some players test two versions undo mistake typo zero price hotfix setting toggle flag remotely toggles rollback enabling instantly restart restarting running holiday schedule tweak adjusting',
  'roblox/tooling/which-check-finds-which-mistake':
    'linting rules config warning error silent bug typo misspelled variable loop never runs condition wrong always false check code automatically before publish quality tool which one enough both setup standard library passes green mistakes scanner reviewer analyse analyze spelling missed overlooked nil wrongly validator formatter unnoticed',
  'desktop/accessibility/a-conformance-report-without-guesses':
    'vpat acr accessibility conformance report template fill write customer government school university tender procurement section 508 en 301 549 wcag desktop software app supports partially does not support applicable statement compliant certified test evidence screen reader keyboard who can sign',
  'desktop/crash-diagnostics/a-report-the-person-can-read-first':
    'support bundle logs log send customer user export diagnostics zip collect private data secret token password leaked redact scrub remove personal path username host email crash report consent see before sending safe what include local only no telemetry base64 encoded hidden',
  'desktop/crash-diagnostics/what-is-in-this-dump':
    'crash dump dmp minidump open read analyze analyse windbg visual studio symbols pdb stack trace addresses unknown module exception code access violation c0000005 share send private memory passwords inside full mini procdump localdumps debugger mcp assistant customer file offset faulting',
  'desktop/framework-choice/rule-out-then-build-the-hard-part':
    'which framework pick choose desktop app electron tauri winui wpf maui avalonia qt flutter native or web compare comparison better small fast memory size bundle chromium webview cross platform windows mac linux rewrite port licence cost support lifetime eol start new project stack make program language',
  'desktop/installer-tools/licence-and-upkeep-first':
    'wix eula accept wix7015 maintenance fee osmf inno setup commercial license nsis velopack squirrel msi msix exe which installer tool build make create package compare choose auto update delta group policy intune company admin bundler free paid pay price rollout windows',
  'desktop/installers-signing/what-a-windows-signature-buys':
    'windows protected your pc unknown publisher smartscreen warning download exe sign signing signature certificate cert buy cost price cheap ev ov azure trusted artifact digicert sectigo reputation timestamp expire expired renew renewal token hsm ci signtool individual company store free open source says dangerous virus blocks my app defender warns scary',
  'desktop/mac-release/notarized-stapled-or-stopped':
    'mac macos notarize notarization notarytool invalid rejected accepted staple stapler ticket codesign sign gatekeeper damaged cannot be opened unidentified developer id hardened runtime dmg zip pkg timestamp entitlements task allow ci github actions credentials api key skipped silently log offline first launch electron says cant',
  'desktop/performance/what-a-frozen-window-waits-for':
    'app freezes frozen freeze hang hangs hanging not responding stuck window ui thread blocked deadlock wait lock mutex slow seconds comes back unresponsive beachball spinning message loop procdump wpr etw trace recorder analyzer wpa record cpu zero idle network drive antivirus customer',
  'desktop/release-pipeline/all-platforms-or-none':
    'release pipeline workflow github actions matrix windows mac linux build upload draft publish assets missing file half incomplete broken update feed latest json yml overwrite race parallel jobs checksum hash version mismatch rerun again tag secrets signing minutes cost price runner macos expensive',
  'desktop/system-webviews/one-page-three-engines':
    'tauri white blank empty window screen linux nvidia wayland error 71 protocol webkit webkitgtk webview webview2 wkwebview safari looks different mac css javascript missing feature unsupported old macos version runtime install evergreen fixed flicker resize crash dmabuf compositing slow hardware acceleration',
  'desktop/testing/clean-windows-in-a-minute':
    'windows sandbox wsb clean fresh new machine pc computer without virtual test installer setup install uninstall missing dll runtime vcruntime works on my offline no internet network disable logon command mapped folder share results output exit code script automate automatic smoke',
  'mobile/account-deletion/revoke-first-erase-last':
    'delete account button app store play rejected guideline requirement in web link page data safety form sign with apple revoke token subscription still charged cancel deactivate erase remove user everything grace period undo confirm email how long keep invoices legal gdpr google accounts',
  'mobile/assistant-tools/one-project-not-your-account':
    'mcp server mobile xcode firebase flutter dart android adb simulator assistant agent coding tool connect setup safe permissions delete production deploy account credentials limit only read config json which tools allow phone emulator token crash logs test project rights command',
  'mobile/device-testing/a-driver-and-a-device-bill':
    'end to e2e ui test mobile app tool maestro appium detox patrol xcuitest espresso which choose real device simulator emulator farm cloud firebase lab aws browserstack price cost minutes flaky random fail retry rerun permission dialog system popup notification automate',
  'mobile/framework-choice/count-what-is-really-shared':
    'flutter react native kotlin multiplatform kmp compose swiftui jetpack expo capacitor which framework choose pick cross platform one codebase share code ios android rewrite migrate cost time team plugin package abandoned unmaintained upgrade best faster cheaper app start new worth it make both iphone',
  'mobile/native-libraries/ready-for-16-kb-pages':
    'sixteen kilobyte 16kb 16 kb page pages size memory android phone native library libraries so file files elf align aligned alignment zipalign ndk gradle plugin crash start dlopen failed empty play console warning reject blocked update apk aab bundle flutter react unity sdk dependency prebuilt arm64 pixel emulator getconf',
  'mobile/navigation-layout/content-under-the-bars':
    'button hidden covered behind under navigation bar status notch cutout keyboard overlap edge to safe area insets padding android 15 16 target sdk 36 ios 26 liquid glass tab toolbar transparent gesture landscape tablet foldable rotate orientation bottom sheet floating scroll last item cut off stuff',
  'mobile/over-the-air/right-runtime-or-the-built-in-one':
    'ota over the air update expo eas codepush javascript bundle without store review allowed rules apple google crash every start loop white screen rollback roll back embedded runtime version fingerprint mismatch native module missing gradual rollout percentage signed react hotfix',
  'mobile/privacy-declarations/what-the-binary-says':
    'privacy manifest xcprivacy itms 91053 missing api declaration required reason userdefaults file timestamp boot time disk space sdk third party label nutrition data safety form google play apple reject email what collect declare analytics tracking which framework fill answer upload warning scan app rejected',
  'mobile/release-pipeline/one-build-from-test-to-store':
    'build number version code already used upload failed testflight internal testing track promote production fastlane automate pipeline ci github actions codemagic bitrise mobile app release same artifact aab ipa slow expensive mac runner minutes order jobs hotfix store listing metadata tag publish',
  'mobile/release-signing/keys-you-can-lose-and-keys-you-cannot':
    'signing key keystore lost password forgot upload app android ios certificate provisioning profile expired renew fastlane match ci github actions build server secret store api p8 token jwt 401 unauthorized connect person left team rotate revoke stolen play reset backup cant update',
  'mobile/sync-choice/cache-outbox-or-engine':
    'offline first sync engine choose powersync electric electricsql yjs crdt automerge own custom build buy local database sqlite cache queue outbox writes conflict multiple devices same user collaborate realtime edit text together no network connection plane field work how much needed signal internet wifi without',
  'saas/identity/buy-sign-in-or-run-it':
    'auth authentication provider choose clerk workos auth0 supabase firebase better login sign in buy build own price cost per user mau sso saml scim enterprise customer asks connection expensive free tier migrate away export passwords lock organisation b2b saas directory okta entra add with google accounts to my app easiest which',
  'saas/subscription-billing/move-subscriptions-without-charging-twice':
    'move migrate switch payment provider subscriptions lemon squeezy closing shut down stripe paddle polar customers card details transfer export import again paypal double charged twice billing date price tax invoice notice email churn lose cutover cancel old new merchant renewal existing keep',
  'saas/tenancy/row-policies-that-really-apply':
    'rls row level security postgres supabase policy policies tenant isolation customers see other data leak multi shared table bypass owner superuser force with check using view invoker set local pooler pgbouncer slow index test forgot enable service role key database',
  'web/agent-browser/a-profile-with-nothing-in-it':
    'playwright mcp chrome devtools browser agent assistant automation safe logged in session cookies profile isolated my own accounts bank email prompt injection page instructions storage state test account allowed origins remote debugging port headless click buy delete screenshots website testing',
  'web/component-foundation/copied-parts-are-yours':
    'shadcn radix base ui headless mui library components choose own build native dialog popover select combobox menu tooltip accessible copy paste code update upstream changes diff behind outdated maintain dependency react design system start which one browser support baseline ready made',
  'web/crawler-control/found-but-not-trained-on':
    'robots txt block ai bots crawler crawlers scraping train training data model gpt chatgpt claude gemini perplexity google extended overview overviews answer quote snippet nosnippet noindex still shows search results hide page allow disallow wildcard rule wins staging private pdf header user agent token spider opt out stop companies taking stealing copying my blog posts articles art content',
  'web/design-handoff/names-not-pixel-values':
    'figma design handoff developer build from implement mcp assistant code connect variables tokens hex colour hard coded spacing pixel perfect does not match looks different missing states hover error empty loading dark mode mobile width component names mapping rate limit seat designer',
  'web/edge-hosting/computing-costs-waiting-may-not':
    'cloudflare workers vercel functions price cost bill compare cheaper cpu time active wall waiting streaming llm answers memory gb hour requests million free plan hobby limit exceeded 1102 edge serverless hosting website api much expensive spike bot traffic budget cap netlify host where',
  'web/framework-choice/how-often-does-the-page-change':
    'which web framework choose nextjs next astro sveltekit remix react router vite plain html static site ssr server side rendering spa blog docs shop dashboard marketing page fast javascript size hydration islands prerender regenerate support end version upgrade new website project simple vue wordpress need what should i use build beginner start',
  'backend/backups/copy-a-live-sqlite-file':
    'sqlite backup while running copy db file cp corrupted malformed disk image wal shm files missing recent data how safely live app small website self hosted nightly cron verify restore docker volume locked busy script every night good broken open check size reset integrity version concurrent checkpoint backport my database',
  'backend/backups/files-and-rows-together':
    'backup database and uploads folder images attachments files bucket s3 match together missing after restore broken links orphan which first order dump rsync nextcloud wordpress photos consistent same time stop the app delete old safely pictures nightly snapshot mismatch mounted separately half how back up my lose everything',
  'backend/backups/keep-thin-and-undeletable':
    'how long keep backups daily weekly monthly delete old ones disk full retention policy ransomware hacker deletes encrypts protect immutable append only restic borg s3 object lock offsite prune forget safe homelab weeks months space cleanup thin rotate attacker key password second place many often',
  'backend/backups/one-customers-rows-back':
    'customer deleted their project by mistake restore only that one from backup without affecting others single tenant user undelete recover some rows table days ago everyone else kept working partial selective trash undo support request accidentally account client untouched accident put emptied',
  'backend/backups/rewind-to-a-minute':
    'restore postgres database to a point in time before accident deleted update without where yesterday undo wal archive logs missing gap base backup lose only minute instead of day rpo continuous small recover how rollback committed wrong query hour undone rows accidentally dropped table oops everything mistake get back',
  'backend/capacity/connections-across-copies':
    'too many clients already connections database postgres mysql pool size how big limit exhausted timeout waiting for connection serverless lambda functions scale out more instances pgbouncer proxy idle deploy rollout crash slow remaining slots reserved refused exceeded scaling pooler containers replicas worked yesterday error',
  'backend/event-ordering/gaps-late-and-twice':
    'events messages arrive out of order wrong late duplicate twice missing gap skipped cancelled before created status goes backwards kafka partition key sqs fifo per customer sequence number version consumer apply wait buffer resync stuck again same record newer older state',
  'backend/event-ordering/read-changes-in-commit-order':
    'polling table where id greater than last misses rows sometimes skipped record never processed outbox postgres sequence serial bigserial concurrent transactions commit later sync incremental export lost random hard to reproduce job worker load cursor read gap hole order several writers busy',
  'backend/observability/alarm-on-silence':
    'backup stopped weeks ago nobody noticed cron job silently failed did not run monitor scheduled task missing no alert when nothing happens heartbeat ping dead man switch who watches the monitoring server down email uptime cheap free script quiet expected late nightly report didnt',
  'backend/observability/log-budget':
    'logs too expensive bill gigabytes per day disk full reduce log volume retention how long keep what to debug info noisy loop filled overnight sampling loki datadog cloudwatch journald cheap homelab health check lines drop limit storage growing save money delete older files filling up fill server eating space huge',
  'backend/queue-pressure/fair-turns-for-customers':
    'one customer big import blocks everyone else waiting jobs queue fair multi tenant noisy neighbor hog all workers upload thousands others stuck priority paid plan small customers first round robin limit per account sqs shared wait hours biggest slows balance turn heavy',
  'backend/queue-pressure/set-aside-and-send-back':
    'dead letter queue full failed jobs messages poison stuck retry forever blocks others same error again reprocess replay resend safely after fixing bug what to do with old ones expire lost order wrong duplicates sqs rabbitmq table fix parked backlog bulk hundreds',
  'backend/queue-pressure/when-is-the-backlog-gone':
    'queue behind backlog piled up millions messages jobs waiting delayed catch how long until workers were down outage recover emails late add more old new first priority skip stale drop clear purge lag growing consumer slow kafka sqs rabbitmq estimate',
  'backend/region-outage/move-once-and-fence':
    'region down aws azure cloud outage data center offline switch to other failover when decide how dns ttl still going old server both active split writes lost standby disaster recovery plan small team one enough second copy datacenter location europe provider hosting',
  'backend/region-outage/sort-out-the-lost-writes':
    'failover happened old server back online now what switch failback both have different data missing orders last minutes lost writes merge two databases diverged resync primary standby after outage reconcile safely return original region split sides compare copy customers rewind duplicate numbers',
  'backend/small-host/power-cut-shutdown-order':
    'power outage electricity cut battery backup ups apc homelab nas shut down automatically safely before empty order servers storage first last corrupted after blackout did not turn back on again restart boot nut synology proxmox runtime minutes unplug test off',
  'backend/small-host/room-for-one-more':
    'homelab home lab server mini pc nas proxmox vm container docker how many more fit ram memory full cpu slow swapping oom killed disk space runs out when buy bigger second machine capacity headroom enough upgrade virtual machines services one box nuc overloaded sluggish',
  'backend/small-host/two-nodes-and-a-vote':
    'two servers cluster homelab proxmox failover automatic high availability ha second node takes over split brain both running same vm quorum lost read only cannot start witness raspberry pi third vote tie breaker fence stonith shared storage corrupted mini pcs restart majority',
  'mobile/offline-sync/clocks-you-cant-trust':
    'wrong time on phone clock skew newer change overwritten by older edit device timestamp cannot trust order of changes offline sync which is later lamport vector hybrid logical future date always wins timezone hour ahead behind newest set manually conflict tablet',
  'mobile/offline-sync/deletes-that-stay-deleted':
    'deleted items come back reappear zombie after sync old phone tablet offline for months delete on one device still other tombstone how long keep flag full resync first cursor expired notes todo app multi undelete removed item comes gone resurrected again synced reconnects reconnect wifi coming return syncs',
  'mobile/offline-sync/merge-field-by-field':
    'two people edited same record offline conflict which one wins lost changes overwrite merge fields automatically keep both tags list quantity counter form crm notes field app screen last write bad three way combine automatic choose version colleague users time device',
  'saas/entitlements/one-purchase-one-grant':
    'one time purchase lifetime license credits pack tokens buy once give access granted twice double paid but did not get webhook and success page both balance wrong negative spend expire top up wallet prepaid usage database table design refund licence',
  'saas/entitlements/refunds-and-disputes':
    'customer refunded still has access remove license after refund chargeback dispute stripe won lost partial credits already used failed pending account locked wrongly restore google play voided app store webhook handling bank card money back switched off again reopen paid once lifetime wants',
  'saas/webhooks/find-what-never-arrived':
    'webhook endpoint was down missed events stripe github how to replay resend recover payments not recorded customers paid but nothing happened disabled wrong secret 500 errors catch up list 30 days reconcile compare nightly lost skipped notification weekend repair poll gap',
  'saas/webhooks/send-to-customers':
    'build webhooks for my own api send events to customers url sign secret retry failed delivery how many times disable endpoint internal ip localhost metadata ssrf security timeout redirect log resend button integration zapier notify signature slow receiver address outgoing notifications receive',
  'custom/media-production/description-that-fits-the-gaps':
    'audio description describe blind cannot see screen reader video accessible accessibility wcag aa narrator says look here on text silent demo tutorial trailer pauses between dialogue gap fit voice extra track pause speech overlap words room too long shorten sighted visual only shown captions',
  'custom/media-production/flashing-counted-in-frames':
    'flash flashing flashes strobe epilepsy seizure warning trailer explosion lightning glitch effect fast cuts flicker safe per second test check video red muzzle fire blink blinking screen photosensitive rule dangerous legal broadcast tv youtube steam twitch camera shake harding pulse dizzy',
  'custom/media-production/image-sequences-that-resume':
    'render rendering animation video crashed crash halfway start again resume continue frames frame missing gap sequence png images into mp4 ffmpeg colours shifted different short jumps stutter overnight power cut several computers join interrupted broken corrupt unfinished numbered encode exr h264 shorter',
  'custom/media-production/live-captions-during-a-stream':
    'live captions captioning captioner cart real time realtime subtitles stream streaming livestream broadcast webinar event conference talk speaker presentation audience deaf hearing delay delayed lagging behind outage stopped froze hybrid automatic accuracy jargon names twitch youtube zoom obs backup feed replay human',
  'custom/media-production/repair-lip-sync':
    'lip sync lips mouth audio sound voice video drift drifting drifts slowly out unsynced mismatch early late ahead behind delay delayed offset ffmpeg blender sequencer variable frame rate vfr timestamps phone recording obs bluetooth headphones longer end clap clapperboard export dubbed shift milliseconds',
  'custom/media-production/sign-language-video':
    'sign language interpreter interpretation signed signing signer deaf asl bsl inset video hands fingers fingerspelling cropped cut off overlay panel corner picture window bubble able player separate synchronised version hearing translate translated translator covers controls gestures prerecorded british american accessibility',
  'custom/media-production/transcript-and-player-for-everyone':
    'transcript text of video captions vtt convert to html page website embed player controls keyboard autoplay background loop hero stop pause button deaf search engine speakers names jump time track tag subtitles webvtt srt accessible tab focus mute muted read along written version',
  'game/animation/fewer-keys-with-a-measured-error':
    'animation file size too big clips memory shrink compress compression keys keyframes remove reduce jitter shaking wobble fingers feet swim slide after import bake 30 fps 60 curves simplify tolerance linear interpolation mocap megabytes tremble curve optimise thin out foot contact sliding',
  'game/generated-models/known-size-and-floor':
    'glb wrong size huge tiny giant scale metres centimetres floating above ground sunk half in floor lying on its side facing sideways way rotate forward pivot origin centre bottom fix automatically script batch different sources height gltf bounding box upright tilt',
  'game/generated-models/low-poly-request-within-limits':
    'tripo meshy api request settings parameters face limit target count low poly generate generated model image to 3d quad quads triangles error 400 refused rejected credits wasted million faces heavy which version p1 p2 smart topology t2 t3 budget prompt parameter order',
  'game/generated-models/rig-service-there-and-back':
    'auto rig automatic rigging service skeleton tripo meshy walk animation task failed expired link download gone 404 pending running stuck resume after crash pay twice limit faces mixamo unreal bones wrong direction came back different retarget character creature id delete kept',
  'game/rigging/face-shapes-and-correctives':
    'blend shapes blendshapes talking face facial expression expressions smile frown lips mouth jaw teeth eyes blink eyebrow cheek corrective correctives morph targets sliders pinches pinching collapses arkit blender export gltf speaking speech dialogue phonemes visemes singing emotion character head capture iphone mirrored wrong side left right combine stacked vanished sculpt',
  'game/rigging/hair-cards':
    'hair haircut hairstyle hairstyles cards groom strands strand curves scalp bald locks clumps ponytail braid fringe bangs beard fur strips blender bake baked alpha transparent cutout fluffy realistic wig character head flyaways parting hairline curly polygons expensive particle flat planes ribbons folds texture',
  'game/materials/paint-wear':
    'blender painted metal steel edge edges wear worn chips chipping chipped paint realistic believable enamel damage damaged contact scratches scratched roughness metallic mask bevels procedural texture scuffed peeling exposed old used weathered rust battered grunge plastic fake looking tool machine button lever industrial',
  'game/lighting/cycles-flicker':
    'blender cycles animation animations renders render rendering noisy noise fireflies flicker flickering sparkle sparkles specks bright white dots dancing highlights glossy reflections grain grainy samples sampling denoise denoiser denoising smears temporal between frames shimmer crawl crawling caustics clamp indirect light remove reduce rid artifacts changing clean seed',
  'game/lighting/camera-distance-and-focus':
    'blender cinematic camera lens lenses focal length depth field aperture sharp blurry blur background foreground subject telephoto wide close up portrait dolly zoom distance perspective compression face stretched distortion framing match sensor focus pull actors shot film movement move size same composition angle keep sharpness bokeh fstop',
  'game/lighting/glossy-black-prop':
    'blender glossy dark black product prop object disappears background invisible shape reflections reflection perfume bottle photography lights strip lighting light area studio highlight highlights silhouette rim edge roughness shiny glass cycles render label floor glare contrast outline separate separation camera cap softbox cards lacquer material shine photograph luxury',
  'game/lighting/lightmap-size-before-baking':
    'bake baking light baked lightmap lightmaps hours overnight slow huge memory resolution texels per metre blotchy spots leaking dark corner probe probes moving character does not match room static dynamic realtime mixed vr mobile indoor texel sheets unwrap lamp gi occlusion patch',
  'game/lighting/lights-in-real-units':
    'light lights brightness lamp bulb sun strength units lux lumen candela watt watts blender export too bright blown out dark exposure ev indoor outdoor numbers realistic real values candle street torch spot godot unity unreal intensity power photometric daylight moon overexposed',
  'game/lighting/same-colours-as-in-blender':
    'looks different blender engine colours colors washed out pale dull contrast saturated render viewport vs game export agx filmic standard aces tone mapping tonemap logo brand red wrong exact match screenshot product shop curve display colour hue desaturated paler contrasty neutral look color model material shader lighting in dark',
  'game/materials/base-colour-and-metal-in-range':
    'material looks wrong too dark bright black white glowing plastic metal grey colour color albedo base value range check pbr physically based roughness metallic shadows painted baked in light texture generated ai noon night scene inconsistent coal snow gold rust calibrate',
  'game/materials/ktx2-for-each-map':
    'ktx ktx2 basis universal webp png jpeg glb textures web browser three babylon compress smaller download gpu memory etc1s uastc which normal map blocky blocks artifacts colours wrong washed dark command line tool convert transcode supercompressed decoder wasm loader mipmap',
  'game/materials/leaves-that-keep-their-edges':
    'leaves leaf tree trees foliage grass hair fence wire disappear vanish bald thin far away distance flicker shimmer transparent transparency sorting order white rim halo outline around dark edge cutout mask blend alpha holes bush plant sorted strands scissor mip bare',
  'game/materials/texture-memory-before-painting':
    'texture textures memory vram gpu ram out of crash loading phone mobile 4k 2k 8k size budget how much megabytes png small on disk big in game compress format bc7 astc etc2 dxt blurry stream streaming which resolution halve video card',
  'game/mesh-preparation/cleanup-in-a-fixed-order':
    'clean cleanup messy mesh doubles duplicate vertices points merge distance tidy junk stray floating bits black faces dark patches recalculate outside sculpt scan photogrammetry bought import apply scale rotation negative script batch hundred files undo lost detail eyelids lips glued together order steps first',
  'game/mesh-preparation/collision-shapes-beside-the-model':
    'collision collider collide physics invisible wall stuck snag falls through floor simple shape hull ucx prefix name naming suffix import unreal unity godot blender bullet passes doorway cannot walk arch hitbox box capsule moving body heavy slow convex decomposition solid',
  'game/mesh-preparation/faults-that-matter':
    'manifold watertight closed holes hole leak boolean fails 3d print printing slicer inside visible one side only invisible backwards normals warning ignore serious error which checker list solid volume cloth physics fracture leaf plane two sided gap crack orientation backface normal',
  'game/mesh-preparation/fewer-faces-with-a-measured-error':
    'too many polygons triangles million reduce reduction decimate retopo retopology quads quad draw auto automatic remesh lower count keep shape silhouette how low can go heavy sculpt zbrush scan loops elbows deform topology ratio quadriflow instant game ready simplify outline',
  'game/mesh-preparation/hard-edges-and-vertex-count':
    'auto smooth missing gone disappeared blender 4 shading weird bulge pillow gradient flat face bevel hard surface weapon crate group sharp mark more vertices than says engine double count twice unreal unity polygon budget normals weighted modifier angle 30 smoothing groups',
  'game/rigging/joints-tested-before-animating':
    'elbow collapse collapses wrist twist twisted sweet wrapper shoulder armpit caves knee bends badly pinched thin arm rotate forearm helper roll bones correct shape range motion pose test before animation dual quaternion preserve volume differs engine deform deformation squash hip crease',
  'game/rigging/skin-weights-ready-for-the-engine':
    'vertices points left behind stay fly off spike stretch to origin weights paint weight painting limit four 4 influences per vertex warning import normalize total bones too many control ik rigify export only deform skeleton mobile eight unassigned joint skinning detached',
  'game/uv-layout/packing-and-a-second-channel':
    'pack packing islands margin gap pixels between bleeding overlap overlapping second uv channel uv2 lightmap generate blotchy wasted space empty half picture stacked mirrored halves outside zero one tile bake wrong part ghost layout spacing seam bleed texel arrange fill',
  'game/uv-layout/seams-and-even-detail':
    'unwrap unwrapping seams where cut stretched squashed checker blurry one part sharper than other pixels per metre density islands too many pieces smart project automatic flatten distortion hide seam texture resolution uneven sleeve head cylinder low res pixelated unfold edge mirrored',
  'game/visual-checks/blender-jobs-that-fail-loudly':
    'blender command line headless background batch script python nightly server ci build export many files exit code zero success but nothing silently failed works on my machine addon update version 4 5 broke api changed automate without opening bpy render crash',
  'game/visual-checks/turntable-pictures-compared':
    'compare pictures before after change model changed broke lost part missing nobody noticed turntable render angles sides screenshot screenshots automatic look check review hundreds assets regression difference diff golden reference nightly noise threshold thumbnail contact sheet eight views camera silhouette',
  'data/charts/fewer-points-same-picture':
    'downsample decimate decimation million line chart slow draw peaks spikes vanish disappear averaging m4 lttb minmax pixel column resolution zoom rollup aggregate series large sampling thin reduce freezes blob highs lows readings overplotted dense measurements oversampled raw envelope maximum minimum resample binning simplify smooth lossless width history archive graph graphs super points many',
  'data/charts/log-axes-and-color-steps':
    'logarithmic log scale axis symlog zero negative heatmap heat map colour color palette sequential diverging middle midpoint gradient rainbow steps classes legend choropleth outlier dominates magnitude orders exponential growth blind red green squashed squeezed tiny huge largest smallest bars bottom flat small differences shade invisible cells temperature sizes range bytes',
  'data/charts/many-marks-on-canvas':
    'canvas svg webgl scatter plot scatterplot dots marks stutter hover tooltip hit test nearest pointer quadtree spatial index grid blurry sharp retina pixel ratio overplotting overlap density opacity keyboard accessible elements lag sluggish hitbox cursor drawing repaint redraw circles bubble transparency crisp layers offscreen jittery cluster graph graphs slow points lots',
  'data/charts/select-a-span-on-the-chart':
    'brush drag select selection range span chart zoom linked crossfilter table follows handles slider keyboard wheel pinch pan reset clear invert pixel scale snap highlight filter timeline rubberband window interval period dates marquee lasso narrow sync touchscreen arrow thumb double endpoints detail overview bounds region',
  'data/distributions/see-the-shape-first':
    'distribution histogram bins width buckets boxplot box whisker quartile median percentile p95 p99 ecdf cumulative curve skew tail outlier peaks bimodal spread shape average misleading latency freedman typical bunched lopsided hide salary numbers summary single customers complain spike normal gaussian density violin interquartile sample variance',
  'data/exports/a-file-that-matches-the-screen':
    'export csv download file excel opens columns umlauts garbled encoding utf8 bom semicolon quotes injection equals sign leading zeros report save filtered rows match numbers differ accounting colleague cleanly note used hidden totals comma tab separated character broken letters mangled dates date wrong',
  'data/grouping/totals-that-add-up':
    'group pivot subtotal total average weighted ratio share percent percentage add up 100 99 rounding distinct unique customers sum rollup expand collapse footer grand conversion rate margin aggregate aggregation cube summary median currency denominator numerator remainder breakdown region report mismatch counted column hierarchy level',
  'data/live-charts/batch-pause-and-gaps':
    'live realtime streaming chart websocket sse updates per ring buffer memory grows slow tab pause resume freeze reading jumpy flicker reconnect lost gap sequence stale late order batch frame monitor telemetry ticker dashboard feed study moment newest readings values connection drops line joins across missing jittering messages faster',
  'data/missing-values/say-why-it-is-empty':
    'missing empty na nan null zero gap coverage reason why unknown applicable withheld suppressed hidden privacy detection limit incomplete sensor broken survey nonresponse impute guess fill interpolate legend marker partial sample blank skipped nothing recorded counted average lower low honestly misreading totals answered left out',
  'data/time-axes/days-of-23-and-25-hours':
    'timezone zone daylight saving dst summer winter clock change twice missing daily bucket midnight 23 25 utc offset local iana axis tick hourly spike dip march october temporal shift schedule chart heatmap calendar grouped bars spring autumn fall repeated skipped label greenwich gmt cest cet duplicate shorter longer berlin graph plot',
  'data/uncertainty/ranges-people-can-use':
    'uncertainty uncertain confidence interval error bar margin estimate forecast prediction chance probability range likely sample size dotplot dots significant difference overlap rounding precision decimals band whisker poll projection off fuzzy managers management friendlier boss could land anywhere confident hate explain exact guess',
  'desktop/large-graphs/start-from-one-node':
    'graph network hairball nodes edges links neighbours neighborhood neighbor connections dependency knowledge relationship explore focus expand hub path between connected shortest zoom minimap cluster clutter overview unreadable lost one customer supplier account companies picture lines force layout topology ego centre degree hidden adjacency traverse neo4j visualisation',
  'desktop/large-trees/open-load-and-find':
    'tree treeview folder explorer outline nested hierarchy branch node expand collapse lazy load children spinner typeahead jump letter arrow left right level setsize posinset search filter ancestors parent virtual indent deep freezes hangs huge category directory files subfolder keyboard chevron toggle unload path breadcrumb',
  'web/accessibility/a-chart-in-words':
    'describe description chart graph alt text alternative screenreader blind words sentence summary caption figure longdesc trend highest lowest generated automatic aria label svg image accessible table details trendline explain accessibility visually impaired nvda jaws voiceover pattern outliers insight narrative automatically dashboard spoken median takeaway plain written',
  'web/accessible-tables/headers-caption-and-narrow-screens':
    'table headers th scope caption screenreader blind read aloud numbers rowheader colspan merged level heading phone narrow mobile wide overflow sideways scroll zoom sticky frozen column responsive cards semantics accessible html markup pivot rowgroup colgroup tabindex focusable region stacked announce spreadsheet layout grouped',
  'web/data-grid/edit-a-cell':
    'edit inline cell editor typing enter escape f2 commit cancel revert invalid value input validate refuse overwrite doubleclick blur ime composition japanese chinese keyboard checkbox dropdown paste price quantity readonly spreadsheet character accepts letters money rules field number finished saves anyway stores click',
  'web/data-grid/facet-counts':
    'facet counts number beside checkbox refine narrow category brand sidebar options zero disappear multiselect multi select disjunctive group remaining results shop catalogue inventory checked values approximate tag tally greyed disabled recount hits colour size ecommerce listing aggregation stale choice availability',
  'web/data-grid/filters-that-explain-themselves':
    'filter builder condition and or not nested group empty null blank unknown contains equals between operator url link share saved view query tree rows vanish missing matches sql where exclude negate chips brackets criteria advanced rule bookmark serialize combine include parentheses',
  'web/data-grid/ranges-and-clipboard':
    'range block copy paste copied clipboard excel sheets tsv tab separated quotes linebreak newline multiple cells rectangle shift select selection fill repeat hidden rows filtered readonly partial undo ctrl anchor corner spreadsheet google overflow truncated grow transpose mapping column validate undone atomic highlight drag',
  'web/data-grid/rows-and-columns-on-demand':
    'virtual virtualized virtualization rows columns million wide sheet scroll scrollbar height measured variable offset fenwick prefix aria rowcount rowindex colcount frozen pinned sticky blank flicker overscan limit maximum element pixels jump dom nodes both directions windowing recycle render lagging table huge browser announce',
  'web/data-grid/save-queue-and-conflicts':
    'autosave save unsaved dirty offline connection dropped retry queue conflict version etag 412 409 lost update overwritten merge field record server request pending failed resend draft sync background idempotency key close tab warning edits lose changes flaky network signal wifi row together rejected throws',
  'web/data-grid/sort-that-holds':
    'sort order column secondary multi ascending descending empty null accent umlaut numeric natural item10 item2 alphabet locale collator stable duplicate skipped page keyset cursor arrow triangle header ariasort each refresh reload jump around top bottom blank city name score ties odd compare text',
  'web/data-grid/table-or-grid-keys':
    'table grid role aria arrows home tab roving tabindex cell keyboard spreadsheet focus lost row deleted native div datagrid treegrid interactive screenreader navigate rtl pageup pagedown ctrl header element choose semantics widget accessible navigation focusable click cursor pattern jaws nvda editable application',
  'web/data-grid/undo-beside-other-people':
    'undo redo shared colleague teammate changed meanwhile overwrite erased bulk batch history patch inverse before after stack group live collaboration multiplayer cells snapshot restore revert mine theirs concurrent skipped ctrl z revision log own local reverse compensating version edits simultaneously coediting realtime spreadsheet lost conflict',
  'web/internationalization/numbers-and-dates-people-type':
    'locale typed number decimal comma dot separator parse amount price currency 1234 european german french swiss indian lakh date dmy mdy order ambiguous slash digits arabic spaces nonbreaking import format calendar keyboard input field validation misread swapped wrongly grouping language region culture american british',
  'desktop/background/close-quit-and-shutdown':
    'windows update restarted overnight lost document save before exit dialog do you want to changes asked twice cancel still closes app wont quit logoff stops pc turning off task killed closing last window x button alt f4 cmd q running export upload interrupted loses work',
  'desktop/background/sleep-wake-and-clock':
    'machine overnight timer notebook hours lid closed laptop wakes up reminder late backup did not run at night hibernate standby network dead after resume spinning reconnect all clients once summer time winter zone travel clock set back elapsed negative poll battery modern',
  'desktop/background/tray-that-can-go-missing':
    'systray small symbol lost icon next to clock disappeared explorer restarted app still running cannot open close button hides program where did it go ghost icons gnome ubuntu no tray monochrome taskbar invisible hidden behind arrow left click menu quit double after update',
  'desktop/displays/crisp-lines-at-any-scale':
    'sharpness curve quality fuzzy soft picture graph waveform grid border thin thick different lines not crisp laptop windows scaling 125 150 percent high resolution display png logo small jagged one pixel rule image pixelated zoomed text fine but drawing bad blurry app looks',
  'desktop/displays/moving-between-scales':
    'second monitor laptop 4k window jumps grows shrinks flickers when dragged across screens dropdown tooltip opens wrong display offset place blurry undock remote desktop zoom percent 125 150 200 left hand mouse position tear off tab follow cursor edge between external',
  'desktop/file-types/cloud-and-network-files':
    'shared drive sync remote onedrive dropbox icloud google nas smb server folder slow hang online only file downloads everything thumbnail index somebody else changed it meanwhile overwrite conflicted copy permission denied in use by another process antivirus unplugged vpn autosave',
  'desktop/file-types/register-and-leave-cleanly':
    'associate files handler launch double click opens wrong program extension register own document icon explorer finder linux file manager right open with list missing set as default windows 11 settings page stole my uninstall left broken icons custom format mimetype xdg',
  'desktop/focus/f6-between-regions':
    'move around layout tree next jump sidebar editor terminal panel without mouse too many tab presses cycle areas window switch pane hide cursor disappears escape closes wrong thing return to last place alt back forgets field focus sections shortcut accessibility panes',
  'desktop/focus/where-it-goes-after-a-change':
    'tabbing starts over tab from beginning after deleting row pressing delete twice removes one then nothing closing popup keyboard position gone list reloads cursor jumps out of field screen reader silent save where should focus go react rerender blur body element',
  'desktop/inspector/many-items-mixed-values':
    'side panel properties several objects selected different values blank field dash three state tick box change all at once add ten percent to each wrong object edited after clicking another shows only first one settings overwritten layers clips photos metadata editor',
  'desktop/inspector/number-field-type-drag-undo':
    'draw adjust figure blender figma photoshop style field comma instead of dot european format type half plus ten units mm px percent scrub label sideways slow with shift fast hundred undo entries per drag rounding strange decimals arrow keys step wheel changes by accident',
  'desktop/native-menus/one-template-three-systems':
    'main bar toolbar strip entries names file edit view window help top menu mac cmd c does nothing about preferences quit exit where alt letter underlined greyed out commands accelerators template platform differences close hide app ellipsis three dots recent',
  'desktop/native-menus/right-click-on-this-thing':
    'actions options popup cursor secondary click wrong file deleted row under mouse not selected menu opens top left keyboard application key greyed too many entries submenu stays open after item gone copy missing empty area background new folder bold default',
  'desktop/pen-input/pressure-that-feels-right':
    'adjust setting wacom huion drawing pad settings thick thin press hard light heavy hand force range test page feel wrong oval egg shaped stretched two monitors cursor lands elsewhere wobbly shaky line steady artist brush size mouse half driver restarted reset',
  'desktop/pen-input/strokes-from-a-pen':
    'ink smooth sketchpad notes ipad pencil hover pen drawing app wacom surface lines angular fast handwriting lag behind tip rest hand on screen draws dots flip rub out canvas sketch signature missing points finger scrolls page while writing vanishes stroke interrupted',
  'desktop/preferences/older-and-newer-settings':
    'renamed option after update lost my choice went back to previous version broke config beta and stable same folder one wrong line wipes all invalid number changed default for everybody import export profile hand edited typo new field missing json settings gone reset',
  'desktop/preferences/save-that-survives-a-crash':
    'config reset to default after crash blue screen battery died empty json unexpected end of input zero bytes null characters settings lost again start from scratch save often two windows write same time locked by virus scanner backup copy electron store gone forgets forgotten restart',
  'desktop/text-input/composition-comes-first':
    'foreign language japanese chinese korean typing pinyin kana hangul message sent too early half word enter confirms candidate list characters doubled lost letters accent emoji panel limit counter cuts search box jumps field resets while writing vietnamese telex phone keyboard suggestions',
  'desktop/text-input/editor-you-draw-yourself':
    'own code editor from scratch drawn text game engine terminal emulator spreadsheet cell typing ime popup far away top left corner cursor blinking emoji backspace deletes half dictation handwriting on screen keyboard does not open reader silent underline unfinished word',
  'desktop/text-input/shortcuts-on-every-layout':
    'german french polish russian greek hebrew arabic keyboard ctrl z y swapped hotkey not working non english slash bracket at sign cannot type letter opens something option key mac strange symbols number row shift dvorak rebind custom keys label wrong',
  'desktop/trees/arrows-letters-and-ranges':
    'sidebar outline branch typing name jumps navigate folders without mouse left right open close jump by first letter select range shift click ctrl toggle collapse parent hidden children still selected delete wrong files explorer finder behaviour enter opens asterisk home end',
  'desktop/trees/big-tree-few-rows':
    'lag flat list file browser sidebar folders slow many nodes scroll expand collapse thousands layers panel blind user nvda narrator voiceover reads wrong number position lost focus when scrolled away render only visible rows load children later huge project explorer height limit',
  'desktop/upgrade-ux/restart-at-a-good-moment':
    'nag popup new version available later annoying remind restarts in the middle of call meeting presentation lost tabs windows after updating reopen where i left off keeps crashing on launch changelog window show once critical security fix force everyone old forever',
  'desktop/window-chrome/own-title-bar-keeps-snap':
    'windows 11 maximize button hover menu missing grid win z borderless hidden frame move by top strip cannot click tabs buttons in header close minimise double right side traffic lights mac space half screen third narrow does not fit system edge cursor',
  'mobile/accessibility-switches/switch-and-keyboard-scanning':
    'disabled hands cannot touch highlight moves item by single big external usb bluetooth paralysed tremor wheelchair wait forever slow long list reach swipe delete alternative hidden stops skips nothing happens stuck loop sip puff head camera face navigate assistive scan row box motor swiping drag without gestures',
  'mobile/accessibility-switches/voice-control-names-and-timeouts':
    'spoken commands talking phone hands free says wrong several numbers icon unlabeled call it different accessibility label mismatch toast disappears too fast undo missed read slower logged out expired countdown warning extend minutes more seconds popup banner closes automatically older people dictation tap microphone command',
  'mobile/background-transfers/downloads-verify-and-swap':
    'damaged corrupted plays stops partway interrupted continue percent episode podcast movie map language pack model gigabytes space full delete old update version mixed halves wrong size opens error plane without internet keep wifi airplane saved locally pause restart broken zip crash loading sha256 verify hash',
  'mobile/background-transfers/large-upload-resumes':
    'gallery video backup gigabyte wifi mobile data drops percent stuck 99 again from beginning restarts lost signal train lock screen leaves app continues closed swipe away slow send file cloud pause cancel button notification bar twice duplicate copy hours six limit battery photo huge failed tap reboot',
  'mobile/deep-link-recovery/check-the-domain-files':
    'safari chrome instead installed redirect www subdomain play store signing certificate changed works locally fails production website hosting cdn cloudflare 403 json content type wrong path excluded pattern question mark hash testflight debug release reinstall cache days wait association file domain redirects shortener newsletter tap settings missing',
  'mobile/deep-link-recovery/resume-after-sign-in-and-update':
    'tapped invitation login then lost start page forgot where clicked opens home instead product installed store first time join team password reset magic mail keeps reopening every launch back button exits closes missing screen older version must update onboarding forwarded shared friend account switch expired remember destination',
  'mobile/foldables/fold-and-hinge-layout':
    'bend bending crease middle samsung galaxy pixel flip opened closed halfway laptop table camera stand button hidden gap unreachable popup cut spine left right halves two sides unfolded inner cover split video top controls bottom kitchen tent propped dialog lands across surface duo device posture detect angle',
  'mobile/foldables/keep-your-place-when-folding':
    'jumps back beginning lost where i was unfold book article chat list scrolls wrong spot after opening closing cover rotates turning tablet restarts same message selected disappears typed half sentence cursor gone reset reloads small big outer inner display continue paragraph page flicker position forgets',
  'mobile/keyboard-insets/field-stays-visible':
    'typing hidden behind chat input box bottom covered jumps white empty space android 15 target 35 login save button unreachable scroll up cannot see what write emoji panel suggestions strip ipad split small detached rotation closes itself notch gesture bar twice padding screen pushes whole layout form textarea long keyboard covers hides text',
  'mobile/keyboard-insets/right-keyboard-autofill-and-codes':
    'login verification six digits boxes copy sms otp 2fa message not suggested username email address capital letter autocorrect changes phone card spaces dashes rejected invalid type manually keypad letters shown next done button missing passcode sign up fill in saved wrong typing expired resend read messages permission',
  'mobile/media-playback/audio-focus-and-interruptions':
    'phone rings podcast pauses continues earbuds bluetooth disconnect loudspeaker embarrassing bus spotify navigation voice lowers volume quiet alarm mixes together silent background nothing plays android 17 incoming facetime starts by itself hours later unplug wireless audiobook missed words song player siri game hangup video pocket suddenly',
  'mobile/media-playback/lock-screen-controls-and-queue':
    'music podcast radio headset button car android auto watch next previous skip fifteen seconds artwork cover title old wrong song disappears closed swiped away reboot continue where stopped position saved playlist resume control center notification shade stops off minutes seek bar jumps audiobook chapter plays playing',
  'mobile/media-playback/picture-in-picture':
    'tiny corner floating youtube watch while other app home swipe continues call navigation shrinks stops black flashes controls too small overlaps two videos same time sound keeps after closing x expand back full screen subtitles unreadable vertical portrait clip ratio crash minimize multitask movie bubble leaving gesture',
  'mobile/notification-actions/act-once-from-a-notification':
    'buttons quick answer message typed vanished lost sending forever circle locked phone lock screen press again wrong conversation chat person mark read done snooze delete without opening background killed switched user logged out offline later expired two times accept decline payment confirm face fingerprint wearable watch',
  'mobile/notification-actions/group-update-and-clear':
    'spam many messages bundle stack together badge count number wrong still there old read already laptop computer dismissed returns buzz vibrate every percent delivery order taxi arriving score timer ongoing lock screen private hide content summary clear all shade annoying noise repeated beep flood stale',
  'mobile/offline-sync-ui/conflict-and-stuck-queue':
    'both edited same note overwritten disappeared mine theirs keep which version compare choose blocked nothing goes through error again endless failed item behind order created then changed colleague deleted while typing two phones tablet laptop combine undo restore copy waiting list pending merge jam skip reject',
  'mobile/offline-sync-ui/deletes-and-first-download':
    'new phone loading everything setup progress half empty list returns zombie ghost again removed elsewhere months unused old tablet missing entries wrong count thousands slow start usable while downloading reset interrupted continue page token too 410 duplicate lost access shared folder reappear initial large library',
  'mobile/offline-sync-ui/say-what-is-saved':
    'cloud did it upload uploaded icon checkmark spinner flicker airplane mode tunnel elevator no internet message worry lost work close app safely waiting changes count bar top yellow red refresh old yesterday wifi connected but nothing loads screen reader announces trust indicator reassure sent pending signal without still',
  'mobile/right-to-left/mirror-and-mixed-text':
    'urdu persian farsi israel dubai middle east language reversed backwards jumbled punctuation wrong side question mark plus sign telephone flipped icons arrow back pointing progress bar slider clock logo filename spoof fake exe english words inside sentence translation align numerals sql crash locale gesture swiping',
  'mobile/stylus/ink-and-palm':
    's-pen spen hand resting wrist dots marks stray smudge handwriting jagged corners angular curve lag behind tip late ink sketch notes signature thickness tilt eraser end button scrolls moves canvas while writing finger pan zoom straight segments fast missing beginning line whiteboard tablet draw touch rejects smooth',
  'mobile/stylus/strokes-saved-undone-and-erased':
    'pencil sketch gone after crash lost drawing rubber rub out middle line splits whole disappears take back step ctrl z order wrong redo page file huge slow open hundreds strokes notebook autosave battery dies torn half written write words into box instead of typing recognize letters password tablet pen signature',
  'mobile/tablets/drop-between-apps':
    'photo picture gallery pull side finger release two windows multitasking empty broken image after restart missing permission denied mail attachment several items half worked freezes heavy video copy move original deleted accept highlight zone ipad samsung ten pictures only some arrived share text link tablet dragging',
  'mobile/tablets/pointer-keyboard-and-focus':
    'magic case attached bluetooth typing arrow enter escape ctrl command c save hold letter fires while writing cursor over context menu goes nowhere outline invisible selected chromebook samsung dex desktop physical keys external scroll wheel delete row jumps cheat sheet list ipad android plug press twice navigation',
  'mobile/tablets/resizable-windows-and-orientation-locks':
    'ipad android sideways landscape forced upright only ignored stretched buttons wide huge empty space black bars locked rotate freely drag window smaller split two apps next screen fixed chromebook desktop mode camera picture turned wrong way squashed update google play requirement policy opt out disappear phone-only layout',
  'mobile/text-scaling/nonlinear-sizes-and-reflow':
    'huge letters grandma eyesight glasses bigger fonts setting 200 percent dots ellipsis truncated wraps ugly two lines tab bar title overlaps price button tiny magnify zoom readable scaledDensity wrong pixels convert custom typeface does not grow heading same body broken accessibility settings slider maximum squeezed columns old people big text cut off',
  'mobile-game/asset-delivery/switch-all-or-nothing':
    'download stops halfway tunnel stuck percent forever pink missing models after patch old and new mixed friend different map version invisible wall storage full wifi only mobile data ask resume continue from where delete level pack extra content update inside game without store files broken interrupted partway levels crash',
  'mobile-game/audio-latency/sound-on-the-tap':
    'sound late delayed after pressing drum piano notes beat timing music off sync wireless earbuds airpods bluetooth headphones speaker fine crackle pops clicks noise android slower than iphone calibrate offset milliseconds song drift hit perfect early shot heard afterwards guitar karaoke lag tap hear effects behind',
  'mobile-game/cloud-saves/two-phones-one-save':
    'tablet and phone both played lost level coins gone doubled twice old progress overwrote newer sync choose which one keep dialog new transfer another device airplane offline evening ipad iphone android same account overwritten reinstall guest sign in replaced merge combine different devices saves syncing',
  'mobile-game/cold-restore/back-into-the-match':
    'lost round run progress gone came back app restarted from title menu after reply message camera browser few minutes boss fight half finished level continue exactly same second killed background everything reset roguelike puzzle hour vanished reopen icon splash again crash when loading save loop left kicked resume match call switching apps interrupted unfinished game switched',
  'mobile-game/controllers/change-hands-in-a-fight':
    'connect gamepad bluetooth pad mid game touch buttons disappear flicker keep appearing unplugged battery dead character keeps walking wrong icons xbox playstation nintendo letters a b swapped switching between screen and stick clip on phone pressed twice trigger second player switch disconnects reconnect confused stops working plugged',
  'mobile-game/frame-pacing/a-rate-the-screen-can-show':
    'stutter judder uneven jerky though average good fps counter says forty five fifty ninety hundred twenty hertz oled display battery saver low power mode halves double speed fast phone twice smooth scrolling hiccup every few frames which framerate cap lock limit option setting stutters stuttering animation motion devices phones timing refresh',
  'mobile-game/gpu-cost/bytes-per-frame':
    'post processing bloom blur expensive mobile gpu drains warm many transparent layers smoke ui panels fullscreen second camera render texture halves speed tiles pixels painted twice same resolution mali adreno apple cheap pc fine depth buffer msaa free clear shadows mirror refraction battery hot effects lots glow stacked slow',
  'mobile-game/input-latency/touch-to-photon':
    'finger drag behind trails sluggish heavy mushy slow react tap screen swipe response late instant feels rubber band aim camera follows afterwards 120hz still smooth numbers fine other phone snappier high speed video filming milliseconds between press pressing jump character delayed touching buttons taps register respond delay moment feedback control',
  'mobile-game/memory-pressure/let-go-in-steps':
    'closes itself suddenly kicked home screen no crash report message cheap phone 4gb ram after whatsapp switching apps back restart loading bigger level long session disappears vanishes killed background players say crashes but dashboard clean leak grows limit how much may use iphone old crashing memory kills older minutes play',
  'mobile-game/offline-events/play-now-count-later':
    'airplane subway no internet weekend event finished challenge reward missing afterwards says expired over changed phone date clock forward cheat cheater daily quest early timezone travel restart reboot connected later upload result leaderboard late arrive prize season ended roaming abroad tournament rewards wifi limited time seasonal connection',
  'mobile-game/replay-checks/same-match-on-every-phone':
    'replay shows different ending other winner two devices disagree out of sync lockstep recorded match iphone android math rounding sin random numbers seed repeat bug again exactly tester phone automatic play test every build compare performance same route ghost speedrun spectator recording identical moves version playback',
  'mobile-game/shader-warm-up/compile-before-the-fight':
    'first time explosion freezes only once second fine new enemy appears hiccup hitch after updating phone android update game loading screen compiling shaders percent long wait material effect spell stutters initial playthrough smooth later reinstall clear cache pipeline precompile boss magic pause moment effects split stutter beginning',
  'mobile-game/texture-streaming/what-stays-in-memory':
    'blurry walls low resolution after respawn fast travel cutscene sharpen slowly pop in appear late world loads around running quickly ground mud open big map memory over limit streaming enabled mips pool size warning hitch when loading textures sniper scope zoom character closeup quality soft pictures images area new moment load sharp',
  'mobile-game/touch-controls/one-owner-per-finger':
    'two fingers zoom accidentally selects places building camera jumps teleports lifting thumb palm grip edge presses shoots wrong while moving looking both hands same time third stuck button held scroll map strategy tapping drag starts instead of click confuses gestures hud through ui hold holding another missed ignored controls mixed',
  'desktop/clipboard/pasting-from-other-programs':
    'paste pasting from word microsoft office google docs turns bold strange styles fonts colors dark mode excel spreadsheet cells picture image instead text screenshot png jpeg webp safe untrusted website html xss script strip without formatting plain shortcut ctrl shift v cmd option clipboarddata',
  'desktop/clipboard/several-formats-in-one-copy':
    'copy clipboard html image png picture table formatting word outlook electron upgrade writehtml writeimage writebuffer readbuffer not a function atomic formats flavour password secret token api key windows history cloud sync concealed transient kde files folder explorer finder paste uri list accented letters utf8 truncated cut off',
  'desktop/drag-out/files-for-other-programs':
    'drag dragging outside window onto desktop explorer finder folder attachment mail email chat slack icon thumbnail file files several export report recording photo temp temporary delete afterwards cleanup drop dropped nothing happens silently empty zero bytes not finished ready original disappeared moved instead copy ghost picture electron ondragstart',
  'custom/marketing/sound-layers':
    'show sound layer layers stacked waveform waveforms playing together sounds blend separate tracks solo mute three audio stems mix reel video behind scenes watch hear listen timeline animated bars editor rows clip effects mixing visualizer breakdown game latch gate room microphone recording dry wet echo reveal marketing process foley',
  'custom/marketing/blender-breakdown':
    'blender scene coming together build timelapse speed art making behind scenes reel animation video film viewport camera render gray grey blocks final clay solid wireframe workbench layers collections lighting materials textures foliage shot reveal pass comparison process scale character show editor timeline before after assembly game cinematic transitions',
  'custom/marketing/app-walkthrough':
    'record app demo walkthrough screen software showcase desktop private chats without exposing hide client information personal names account recording mode mask safe clean fake profile privacy window capture obs tutorial explain behind scenes handoff social reel short video phone store muted captions cursor highlight product nightport settings demonstration',
  'game/engine-godot/gi-debug-views-and-hdr':
    'godot global illumination gi debug draw views viewport normal buffer overdraw lighting mode lightmapgi voxelgi sdfgi light leak leaks dark faces inverted normals flipped mesh hdr output wide color washed out clipped highlights linux wayland x11 android web macos windows forward plus mobile compatibility renderer arealight3d interior room voxel size bias',
  'game/engine-unity/apv-light-leaks':
    'unity adaptive probe volumes apv light leak leaks leaking bleeding bleed exterior outdoor sky sunlight through interior dark room wall walls corner ceiling floor brick seam seams blocky indirect gi global illumination normal bias view reduction mode adjustment volume rendering layer mask occlusion day night bake urp hdrp thin virtual offset glowing hallway indoor lighting',
  'game/engine-unity/hdrp-urp-material-checks':
    'unity hdrp urp material check audit lit shader normal map maps srgb linear mask metallic smoothness roughness bent crevice specular glossy plastic glow mipmap streaming blurry fuzzy texture pop bc5 bc7 dxt5nm astc bc1 blocky compression project auditor variant bloat keywords frame debugger volumetric density cutoff fog pass import settings reimport',
  'game/engine-unreal/lumen-vsm-and-tsr-buffers':
    'unreal engine ue5 lumen virtual shadow maps vsm tsr temporal super resolution buffer visualization overview noisy boiling shimmering reflections foliage trees wind swaying grass cache invalidation page pool spike wpo world position offset disable distance rigid static ghosting smear blurry trails motion screen percentage alpha channel shader complexity overdraw viewport modes',
  'game/lighting/blender-eevee-probes-and-shadows':
    'blender eevee next light probe volume irradiance bake shadow leak leaks bleeding sunlight through interior wall walls dark room spatial reuse raytracing denoising backface culling normal bias facing validity dilation threshold surfel jittered shadows cube cascade size high bitdepth blocky banding step count overlapping casters thin plane enclosure indirect lighting',
  'game/performance/reading-a-renderdoc-capture':
    'renderdoc rdc frame capture gpu debug debugging black squares boxes rectangles bloom explosion nan inf infinity negative display texture viewer pixel history pipeline state mesh vs in out clip space winding srgb unorm linear srv view missing invisible draw call depth stencil test quad overdraw shader debugger vulkan d3d12 opengl',
  'game/playtesting/automated-play-and-screenshot-tests':
    'automated playtest playtests play testing screenshot regression visual diff comparison ci headless pipeline unity test framework batchmode runtests unreal automation functional tool godot cli quit roblox testservice flaky false fail gpu driver antialiasing tolerance pixel channel mask ignore clock animation deterministic seed bot smoke suite capture reference baseline',
  'game/save-systems/engine-save-formats-and-upgrades':
    'save data format formats file files version upgrade migration schema player progress inventory unity persistentdatapath jsonutility binaryformatter playerprefs unreal usavegame asyncsavegametoslot slot godot user configfile json resource tres res embedded script security roblox datastoreservice updateasync setasync old breaks after update patch golden fixture backwards compatibility future how game',
  'roblox/lighting/surfaceappearance-and-microprofiler':
    'roblox surfaceappearance alphamode tintmask overlay transparency dark halo border fringe outline premultiplied alpha normal map inverted flipped bumps opengl directx tangent space meshpart pbr metallic roughness lighting technology future shadowmap voxel compatibility microprofiler gpu bar cpu worker heartbeat frame spike overdraw stacked layers shadows foliage profiling laggy rendering',
  'tools/cli-design/help-flags-and-exit-codes':
    'terminal command arguments options parameters names short long dash double help page usage typo suggestion did you mean says unknown option quit status number succeeded failed print table machine readable script parse pipe colours garbage characters log prompt question asks yes confirm delete dangerous version quiet verbose stdin interrupt ctrl weird ansi escape codes color powershell bash batch code silent spinner nightly job cron github actions jenkins pipeline broke hangs waits input exe program run other reads admin sysadmin server build failure success successful',
  'tools/cli-design/installs-and-updates-itself':
    'install installer download newest version latest upgrade updates updating itself command line binary curl pipe shell path variable brew scoop apt package manager mac gatekeeper blocked unidentified developer smartscreen quarantine access denied file in use busy replace exe while running half finished broke roll back downgrade signature checksum notify notice quiet',
  'tools/cli-design/settings-in-layers':
    'settings preferences options saved stored remember json yaml toml rc dot home folder appdata which wins overrides override ignored not picked up default value per project user machine environment variable flag order api key password committed leaked format changed rename old upgrade convert backup typo misspelled unknown where does it come from cloned repo untrusted typed setting name wrong nothing',
  'tools/code-review/findings-with-a-failing-input':
    'look over someones change before merging approve comments nitpick style bikeshedding miss bugs slipped through too big thousand lines how long where to start reading what for checklist colleague teammate feedback polite blocking second pair of eyes worth it quality review check my code good',
  'tools/repositories/get-lost-git-work-back':
    'undo get back recover work gone disappeared accidentally deleted branch wrong command overwrote stash dropped mistake commits vanished rebase messed up merging conflict stuck in the middle cancel already pushed 100 mb file rejected too large history remove password folder still checked out elsewhere repair git github big mess lost my code',
  'tools/repositories/one-or-several-and-only-what-changed':
    'one big repo or many small repos split separate folders projects together shared code library between apps build takes forever slow test everything every time only changed skip untouched packages pull request stuck waiting pending check never finishes which does this change touch team owners release apart github workflow skipped stays required',
  'tools/sdk-design/errors-pages-and-a-retry-budget':
    'client library wrapper errors error body json codes list next page cursor empty resume continue where stopped thousands of results try again too often overload outage hammering server everyone retries at once new api version old sdk upgrade deprecated warning turned off which release supports',
  'tools/sdk-design/generated-or-by-hand':
    'swagger spec yaml generate code automatically make client from description types typescript python csharp java ugly method names thousands of files regenerate lost my changes diff huge keep in sync out date server changed field missing which tool worth it small api maintain several languages wrapper on top',
  'tools/supply-chain/licence-expressions-and-what-fits':
    'may i use this library combine mix gpl apache mit together closed source commercial sell open legal allowed conflict and or brackets with exception later only dual licensed choose which one license field package json means unknown custom text lawyer viral share code free',
  'tools/supply-chain/part-names-and-bad-parts':
    'same package different spelling name upper lower case underscore dash dot scope at sign percent group artifact vulnerability match found not hacked compromised infected npm pip library virus stolen maintainer unmaintained dead nobody updates archived should i install add new dependency wait days brand version postinstall',
  'tools/supply-chain/parts-list-and-proof-of-origin':
    'software bill of materials list parts ingredients customer government asks for required fields hash licence supplier author tool unknown missing withheld signed proof where built who really from this source github attest certificate signature verify download trust tampered europe law deadline',
  'tools/testing/flaky-found-proved-fixed':
    'sometimes fails red then green again rerun run randomly random now and once in a while unreliable unstable trust build pipeline passes alone together order sleep timeout wait too slow machine time zone midnight leftover state shared database port how often many times sure really fixed ignore skip disable tests fail pass',
  'tools/testing/golden-files-and-fake-programs':
    'expected output text compare saved file difference changed on purpose approve print folder path slash backslash line ending crlf username date time in pretend fake git docker compiler shell mock mocking call arguments without installing really running end to space umlaut long drive letter build server passes here fails there',
  'web/collaboration/two-people-typing-in-one-text':
    'two people type typing write edit editing same text paragraph note cell document at once time together live collaborative google docs merge words lost overwritten cursor jumps offline later sync conflict free replicated crdt interleaved letters mixed up multiplayer teammate colleague simultaneous simultaneously realtime chars characters duplicated disappear cursors presence reconnect websocket like',
  'web/contrast/contrast-and-red-flashes-measured':
    'contrast measure calculate readable text color colour pair ratio 4.5 red flash flashes flashing flicker blinking strobe strobing seizure epilepsy photosensitive safe rule rules break allowed warning light alarm effect saturated how many per second transparent overlay opacity test luminance grey gray white dark legible see formula wcag audit accessibility animation pulsing',
  'web/data-grid/columns-people-arrange-themselves':
    'resize column columns wider narrower drag move reorder order freeze frozen pin pinned sticky first stay while scrolling hide show saved view views remember layout arrangement reset share with team customize table spreadsheet width widths rearrange personalise personalize settings persist reload update broke default double click handle keyboard phone narrow per user',
  'web/data-grid/right-to-left-and-sideways-text':
    'right to left rtl arabic hebrew persian urdu table grid chart charts axis mirrored backwards arrow keys wrong way scroll negative minus sign on the side numbers vertical sideways text writing japanese chinese mongolian script rotated headings columns top bottom rtl-layout farsi mirror flip flipped direction bidi scrollbar phone',
  'web/onboarding/a-first-run-for-complete-beginners':
    'beginner beginners newcomer newbie never used before first time open app start easy beginning welcome screens wizard setup questions one question per screen skip tour tutorial coach marks walkthrough teach learn by doing example demo content confused lost what do i simple guide new people signup newcomers learning',
  'web/printing/long-tables-on-paper-and-pdf':
    'print printing printed printer paper pdf export long table many pages heading headings header repeat every page number numbers landscape portrait margins cut off columns missing rows break split row report a4 letter setup document browser stylesheet css blank sheet sheets total wide invoice dark background black ink virtual list only visible web website',
  'web/progressive-disclosure/simple-first-expert-within-reach':
    'simple mode expert advanced basic beginners experts power users too many settings options overwhelming cluttered busy screen hide hidden show more less details toggle switch where did the setting go find a search usual defaults reduce complexity hiding complicated easy novice professional collapse expand accordion section features preferences changed',
  'web/risky-actions/undo-first-then-ask-well':
    'are you sure warning warnings confirm confirmation popup dangerous delete by accident mistake take back undo undone cannot be click yes without reading ignore prompts approval approvals approve fatigue allow permission permissions explain risk in plain words type the name to irreversible send money bin trash restore dialogs',
  'web/system-preferences/follow-the-system-while-running':
    'follow system theme dark light mode switch automatically while running live without restart evening night windows high contrast forced colors reduce motion animations off setting os changes appearance invisible buttons icons disappear flash of white at start electron sunset changed canvas chart colours outline focus ring transition accessibility nativetheme preference remember choice',
  'web/ui-states/offline-old-and-partly-there':
    'offline no internet connection lost spinner spinners stale old data outdated last updated partial some parts missing waiting to send unsaved changes pending reconnect retry button error box boxes every widget panel dashboard states together consistent late response wrong order flicker stuck loading forever skeleton banner',
  'data/accessible-charts/hear-and-feel-the-line':
    'listen play tones beep sound audio blind sighted visually impaired eyes closed music notes high low pitch rising falling hear graph line sonify buzz phone finger touch braille vibrate arrow keys walk through points gap missing silence annoying crack volume stop speaker headphones muted',
  'data/database-choice/sqlite-duckdb-postgres-or-warehouse':
    'which database should i use pick choose between small app server one file slow report analytics big million rows locked writers at same time snowflake bigquery bill expensive cheap enough mysql cost money compare speed benchmark fast scale startup need really parquet local embedded lots of data',
  'data/exports/formulas-that-calculate-again':
    'excel spreadsheet download xlsx accountant change number total updates itself green cells colored add up sum by color zero shows opens repair broken corrupt formula live google sheets libreoffice calc write file code customer name starting equals sign text recalculates filtered visible rows',
  'data/governance-privacy/gone-from-copies-and-backups':
    'delete my account forget me customer asks remove erase still there backup old copies restore brought back came gdpr privacy law how long days month answer files sent out partners deleted row recover forensic disk bytes logs stream encryption key throw away really bucket versions',
  'data/maps/areas-circles-and-clusters':
    'map country countries world customers where live city region state pins dots too many overlap zoom heat colored shading population bubbles circles size globe flat greenland huge distorted latitude longitude swapped ocean addresses geography group nearby markers pacific date line location show on put places',
  'data/network-views/matrix-sankey-or-what-changed':
    'money goes where flows from to budget visitors path energy connections spider web hairball tangled lines arrows boxes who talks whom depends parts relationship links nodes difference between last month new removed before after loop circle thick bands grid instead unreadable messy',
  'data/orchestration/a-year-of-history-again':
    'recalculate old numbers past days months redo everything rule changed bug was wrong history fix while people use running takes forever crashed halfway continue where stopped resume workers slow down database progress switch over compare new differ why go back counted revenue refill column',
  'data/quality/hold-the-load-until-it-adds-up':
    'nightly import green but report wrong missing half shops stores rows twice yesterday file empty column suddenly nobody noticed stop block before boss sees alert warn incomplete data arrived count check sums match source holiday false alarm let through bad feed delivery verify supplier numbers',
  'data/small-multiples/same-scale-and-notes-that-stay':
    'many little charts grid side by too lines spaghetti mess one each country product compare same axis remark comment label arrow points wrong spot place after update new numbers data refresh text overlaps moves note callout outdated explanation event marked height order next other',
  'desktop/native-data-views/a-million-rows':
    'long list scroll scrolling stutters lag jank memory grows huge table grid slow app window hangs phone desktop android iphone mac windows load rows lazily only visible on screen jump end million records freezes column sort checkbox wrong row recycled unbounded height error',
  'desktop/native-data-views/charts-drawn-natively':
    'draw line graph chart myself own code without library webview browser embedded app android iphone mac windows canvas paint drawing slow redraw every frame battery hot peak spike disappears blurry points thousands plot axis screen reader silent name swiftui kotlin dart xaml custom control',
  'web/data-grid/pivot-people-build-themselves':
    'customers want another report own drag drop fields build group cross rows columns totals average count filter like excel analysis tool users let them choose summary click number see behind which region sold most self made custom question ask every week too big wrong',
  'web/scheduling/a-time-that-suits-every-zone':
    'call abroad remote team countries when everybody awake night early morning late find slot overlap hours berlin new york india sydney colleague fair turns schedule appointment book calendar invite guests poll suggest times local clock world nobody free plan meeting three places zoom',
  'ai/agent-identity/between-two-companies':
    'agent agents two companies company partner supplier customer prove identity identify who they are each other another firm outside external trust delegate delegated behalf for person user employee credentials token tokens share password api key handshake sign signed login between organisations organizations talk access rights impersonate federation b2b',
  'ai/agent-memory/save-little-check-before-use':
    'remember remembers remembering memory memories notes note save saved saving store between chats sessions forget forgets forgotten old outdated stale wrong no longer true changed contradicts contradiction preference preferences facts learn learns about me my too much clutter keep delete erase update expire moved job next time',
  'ai/image-document-input/size-cost-and-doubt':
    'image images picture pictures photo photos screenshot scan scanned pdf pdfs document documents page pages invoice receipt form read reads misread small print text blurry rotated sideways size sizes big large megabytes resolution shrink resize crop cost tokens price expensive refused rejected limit table numbers extract upload',
  'ai/local-inference/judge-a-smaller-copy':
    'smaller small cheaper lighter compressed shrunk quantised quantized version model swap replace replacement old original big full dumber worse quality lost lose loss good enough same answers compare prove before switching q4 q8 distilled mini nano degraded noticeable difference acceptable downgrade weaker stupid drop switch testing examples results measure fair loses',
  'ai/local-inference/pick-for-your-hardware':
    'which what model models run my computer pc laptop mac card graphics gpu gigabytes gb 8gb 12gb 16gb 24gb 32gb ram vram enough big biggest largest hardware buy size q4 q8 quant quantised quantized compressed smaller slow crawl speed words second context window long strong home offline recommend spill offload shared recommended graphic ai own free internet lm studio gaming nvidia rtx crash freezes small huge file 7b 13b privately office shrink version requirements powerful customers',
  'ai/local-inference/serve-and-read-the-signs':
    'ollama lmstudio lm studio vllm llama cpp server serve serving localhost port 11434 1234 8080 8000 connection refused econnrefused 503 404 busy overloaded loading hangs waiting slow first answer unload unloads forgets forgot instructions cut stops middle stream half empty run host team office endpoint url switch queue',
  'ai/long-tasks/plan-prove-notice-stuck':
    'long task tasks hours overnight days big job project plan planning steps list progress checkpoint continue resume resumes where left off new session fresh start forgets thread lost stuck no nowhere busy same mistake finished too early claims says done not really half handover notes context ran out',
  'ai/parallel-agents/owners-merge-review':
    'several many multiple agents team teammates same repo repository code base codebase owner owns ownership files overwrite overwrites overwrote each other merge merging order queue combine together breaks broken green alone review reviewer reviews approve approval own work who decides shared file lock integrate landing main coordinate',
  'ai/retrieval/check-claim-by-claim':
    'claim claims sentence sentences statement statements fact facts checking check verify true false made up invented source sources quote quoted cites citation citations footnote link does not say says really supports support backed evidence report summary wrong number figure each every line by proof prove hallucinated bot makes making stuff lies lying',
  'ai/safety-injection/attack-tests':
    'test testing tests attack attacks attacker hacker prompt injection inject injected hidden instructions jailbreak red team hijack hijacked tricked trick fool steer steal leak data mail email page document safe secure proof how often rate before release simulate canary fake tools harness defence defense works',
  'ai/speech/listen-and-take-turns':
    'speech speak speaking voice talk talking microphone mic listen listening hears dictate dictation transcribe transcription words said nobody invented silence pause cuts off interrupts interrupt too early waits finished sentence turn echo itself offline on device phone recogniser recognizer recognition language pack permission denied noise',
  'ai/tool-design/names-errors-retries-size':
    'tool tools function functions agent picks chooses wrong one confused similar name naming names describe description parameters arguments error errors message repeats same call again retry retries twice duplicate huge long result output tokens context full too many split combine merge design helpful returns json fields',
  'mobile/background-location/climb-only-as-far-as-needed':
    'record recorded recording goes supermarket shop arrives location gps track tracking route run walk follow where position background screen off pocket stops closed always allow all the time while using arrive leave place home reminder geofence near rejected review play store declaration video battery share friends precise',
  'mobile/bluetooth-devices/find-once-then-reconnect':
    'heart rate monitor strap talk read write bluetooth ble device sensor scale lock band headset gadget pair pairing connect connection drops lost disconnects again reconnect comes back range scan find nearby list empty android iphone background closed app battery permission location notification values stop',
  'mobile/camera-scanning/the-systems-scanner-first':
    'scan scanner barcode qr code camera read ticket product label box wrong digits twice beep many times same blurry dark far away torch link opens by itself dangerous permission refused typed hand number check digit shop warehouse stock picture document',
  'mobile/flutter-platform/widget-package-or-own-channel':
    'flutter dart app widget package plugin pub dev native kotlin swift method channel call platform code back button gesture text field hidden keyboard safe area insets restore state lost killed lifecycle save draft camera scan health bluetooth home screen how do i in version of my own which',
  'mobile/health-data/read-changes-not-days':
    'calories running exercise pulse total counted health fitness steps step count twice double wrong zero no data heart rate sleep weight workout watch band google fit apple connect read write sync permission denied refused history days old delete deleted privacy store review medical diary',
  'mobile/home-widgets/fresh-without-running':
    'widget home screen lock homescreen lockscreen stays up to date old stale data never updates refresh stuck wrong number small box app tile phone main page shows yesterday counter tap button tick off without opening private hidden iphone android today glance',
  'mobile/protected-media/licence-cast-and-capture':
    'television mirror sell course films flight plane drm protected video movie film stream cast casting tv chromecast airplay big screen black picture screenshot recording record microphone sound voice memo offline download licence license key rented expired stop copying piracy play on',
  'mobile/react-native-platform/insets-back-and-drafts':
    'empty strip above white space react native expo rn javascript typescript edge to insets safe area view notch status navigation bar content under header tabs gap android back button closes app state background gone draft save turbo module codegen kotlin swift widget scan how do i in version of package',
  'mobile/swift-examples/a-screen-that-keeps-its-work':
    'swift swiftui ios iphone ipad example sample code show me screen form note text draft save saves saved lost goes background killed restore state keyboard focus large dynamic type link open url refresh observable model task cancel app xcode view scene',
  'mobile/swift-examples/two-panes-swiftui-and-compose':
    'big screen page chosen wide foldable fold folding phone iphone duo layout two panes side by list detail split open closed half compose swiftui swift kotlin both same hinge middle tablet back selected scroll position lost unfold tabletop book player controls',
  'mobile/watch-car-tv/one-job-per-screen':
    'cars remote apple android wrist watch smartwatch wear car carplay auto driving dashboard tv television sofa version of my app which features leave out worth it stick arrow keys buttons unreachable refused store category screen bigger smaller other devices port',
  'desktop/colour/hdr-next-to-sdr':
    'hdr sdr colours colors washed out pale grey too bright dark dull oversaturated neon second monitor mixed screens wide gamut p3 srgb icc profile white level nits brightness highlights tone mapping photo video game canvas swap chain format display monitors look different one',
  'desktop/documents/two-windows-one-undo':
    'two several windows one same document file open twice second window shared state sync undo redo history stack which dirty unsaved asterisk close prompt ask last overwrite lost conflict detach tab panel split view multi electron nsdocument both show other',
  'desktop/native-toolkits/one-model-wpf-avalonia-winui':
    'wpf avalonia winui xaml csharp view model mvvm structure app binding bind data context property changed list observable collection dispatcher background thread async await ui freezes empty blank textblock publish package msix trimming self contained single file size port migrate windows mac linux toolkit build write models hangs fills task work',
  'desktop/native-toolkits/qt-model-and-worker':
    'qt c plus cplusplus cpp qml widgets model view list table rows worker thread qthread signal slot queued crash destroyed running freeze deploy package cmake plugin platform could not load initialize windeployqt macdeployqt linux windows mac wayland xcb missing another computer start app build write thousands',
  'desktop/printing/pages-that-fit-the-paper':
    'print printing printer paper page setup size a4 letter landscape portrait margins cut off edge clipped header footer numbers break table preview pdf save export css dialog wrong scale shrink blank report invoice label copies duplex electron window button missing colours lines word rows split hundred millimetres prints',
  'desktop/recent-files/lists-the-system-keeps':
    'recent files recently opened documents list open menu jump jumplist taskbar right click icon pinned dock mac windows linux launcher quick actions new window clear history private missing file gone empty not showing removed item add remember last used start page appear electron',
  'desktop/secrets/the-systems-own-store':
    'where save store keep api key token password secret credential login remember safely desktop windows mac linux keychain keyring manager dpapi encrypt plain text file config safestorage libsecret kwallet locked missing none headless server signed out again after update new computer electron app user gone',
  'desktop/system-text/spelling-and-dictation':
    'spelling spell check checker spellcheck red underline wavy misspelled word suggestions dictionary add learn language german own text box editor right click menu dictate dictation voice typing speech speak replacement autocorrect grammar writing tools services emoji highlight typos mistakes marked place offset electron field',
  'desktop/window-lifecycle/wayland-size-and-session':
    'wayland linux window position place location remember restore reopen wrong monitor screen ignored setposition getbounds move centre center gnome kde plasma sway session restart login reboot x11 xwayland ozone blurry size maximized only electron gtk qt desktop app windows put back again saved name',
  'game/architecture/merging-scenes-and-agent-safe-edits':
    'merge conflict scene prefab blueprint yaml binary uasset umap unity smart unityyamlmerge force text visible meta files unreal perforce anchorpoint lore one file per actor world partition mcp editor bridge godot tscn tres uid sidecar git mv dot folder what can coding agent safely edit directly without breaking references',
  'game/materials/engine-texture-formats-and-streaming':
    'texture compression format streaming pool budget vram memory gpu unity 6 7 lts dxt1 bc1 bc5 bc6h bc7 astc etc2 mipmap max level reduction neural unreal r poolsize limitpoolsizetovram mipbias dropmips godot 4 8 lossless compressed high quality bptc rgtc basis universal streamedtexture2d pixel art blurry',
  'game/performance/separating-shader-loading-and-gc-stutter':
    'game stutters hitches freezes frame spikes during play tell apart distinguish shader compile pso precaching synchronous asset loading garbage collection gc spike cold vs warm cache rerun first time only periodic once a minute unity graphicsstatecollection unreal numprecompilesremaining insights loadtime godot pipeline compilations draw compatibility ubershader non allocating physics queries second',
  'game/release/engine-versions-and-safe-upgrades':
    'which engine version should lock for shipping support window end of life eol december 2026 unity 6 7 lts 3 0 beta coreclr project auditor unreal 5 9 8 no godot 4 stable dev pre release policy upgrade safely upgrading migrate migrating without breaking corrupting branch rollback tag',
  'game/release/headless-builds-and-ci-failures':
    'headless build ci automation command line flags exit code zero silent green failure unity cli hub batchmode nographics quit activebuildprofile executemethod nunit xml testresults unreal runuat buildcookrun unrealeditor cmd execcmds nullrhi reportexportpath resumeruntest gauntlet godot import export release fixed fps script error log parser machine pipeline',
  'game/rendering/choosing-a-render-path-2026':
    'choose render pipeline path unity 6 7 lts urp hdrp deprecated built in obsolete removed single migrate wizard project auditor unreal engine 5 9 desktop deferred forward shading msaa mobile quest vr web webgpu wasm nanite lumen vsm godot 4 8 plus compatibility decals webgl 2 which renderer to pick',
  'backend/cloud-recovery/restore-a-managed-database':
    'restore managed cloud database to yesterday earlier time accidentally deleted rows table dropped wrong update without where undo get back lost data aws google azure supabase neon rds new instance endpoint connection string how long does it take settings missing after copy only some merge keep orders backups gone',
  'backend/event-ordering/commit-order-in-mysql-and-sql-server':
    'mysql mssql mariadb sql server sync export polling worker reads last id greater than skipped rows missing now and then some changes never arrive lost identity autoincrement updated at timestamp cursor bookmark checkpoint long transaction late commit order follow feed warehouse incremental copy high water mark',
  'backend/migrations/add-a-rule-to-a-live-table':
    'two accounts same email already exists twice doubles remove keep one prevent forbid again rule enforce later afterwards existing production live busy big table without lock downtime rows pointing missing parent deleted customer leftover children relation reference link between tables constraint failed could not create index violates key clean postgres soft case capital letters locking foreign add adding',
  'backend/migrations/change-a-column-type-live':
    'alter integer numbers running out maximum two billion ids overflow bigger wider type convert existing busy production live table without downtime locked frozen hours rewrite new column copy rows switch over swap rename sequence serial primary nextval reached limit emergency tomorrow cannot insert anymore twenty one hundred forty seven million postgres decimal varchar text',
  'backend/migrations/live-changes-in-mysql-and-sql-server':
    'mysql mariadb mssql azure sql alter table without blocking downtime big busy live production int to bigint primary key running out convert foreign unique index duplicates copy whole hangs waiting metadata ddl gh ost percona pt online schema change rename swap trigger instant inplace nocheck trusted enterprise standard edition percent',
  'backend/queue-pressure/scale-workers-by-queue-age':
    'add more workers when queue gets old jobs waiting too long automatically start stop busy night idle cost how many needed scaling autoscale kubernetes keda sqs rabbitmq postgres table flapping up down constantly cpu low but growing minutes late promise sidekiq celery',
  'backend/storage/when-to-replace-a-disk':
    'when should i replace a disk read errors hard drive dying failing warning smart reallocated pending sectors bad nas server raid degraded rebuild spare how many keep shelf scrub monthly checksum silent corruption bit rot old age hours ssd hdd swap before it dies cable crc mirror broken',
  'backend/telemetry-pipeline/what-metrics-cost':
    'how much does it cost to keep metrics for a year monitoring bill too high expensive storage gigabytes disk space needed prometheus grafana cloudwatch hosted price per million samples series labels many reduce cheaper retention months long old data average down histogram buckets calculate estimate',
  'saas/billing/several-products-and-moving-a-subscription':
    'customer bought two products addon extra second plan same account seats both features add up transfer subscription to different another company owner sold business moved merge accounts change billing wrong email signed paid hand over reseller give license colleague bundle',
  'saas/entitlements/apple-refund-notices':
    'apple iphone ios app store customer got money back refund in purchase coins already spent take away access notification server handle partial prorated reversed given again family sharing stopped consumption request answer twelve hours missed notices down history sandbox test subscription bundle upgrade revoked',
  'saas/incident-communication/status-page-in-an-outage':
    'what do i tell customers during outage site down apologise write message how often update public page twitter email everyone waiting angry support tickets flood wording example template investigating identified monitoring resolved green although broken honest maintenance announce after incident report credit sla who writes',
  'saas/licensing/offline-licence-that-can-be-revoked':
    'licence license key works without internet offline desktop app check validity activate machine computer customer refunded still revoke block stolen leaked shared on forum crack serial number expire renew subscription air gapped server usb stick clock turned back date trick sign file public private',
  'saas/metering/count-usage-once-and-stop-at-the-limit':
    'charge per use api call count tokens minutes gigabytes customers billed by consumption usage counted twice missing late arrived after invoice month closed monthly limit included free units overage extra price hard stop soft warn eighty percent surprise bill cap budget stripe meter send numbers wrong correct dispute how was this calculated people for what they',
  'saas/subscription-billing/trial-to-paid-and-failed-payments':
    'free trial without credit card ends reminder second again abuse upgrade middle month how much charge difference downgrade next renewal yearly monthly switch plan declined expired lost email retry often stop cancel unpaid recover revenue customers leave because payment failed bank confirm prorate preview price change got',
  'saas/support/inbox-admin-and-acting-as-a-customer':
    'log in as customer see what they help desk shared mailbox replies land new ticket thread email reply auto loop out of office admin page internal tool staff change data by hand database dangerous button refund delete second person approve view user safely privacy employee snooping support agent',
  'saas/webhooks/thin-events-in-and-outbox-out':
    'stripe thin event payload has no data object only id fetch migrate old webhook new format both at once twice duplicate v1 prefix api version upgrade send outbox table worker emails stuck pending sent crash while sending retry wait longer give up failed messages parked several workers same row claim lock',
  'vr/augmented-reality/when-a-person-says-no-to-room-data':
    'permission permissions denied refused refuse says no allow ask asking room walls table scan scanning scanned space setup empty nothing found zero anchors scene spatial data mixed reality quest android xr vision pro visionos plane planes depth occlusion hands tracking privacy home fallback without manual place placing prompt dialog again settings',
  'vr/comfort-locomotion/what-the-comfort-studies-show':
    'study studies research evidence proof proven scientific science paper cybersickness motion sickness vr comfort settings defaults default vignette tunnel snap turning together both combined stacked combine teleport help helps work works really actually sample size participants testers many people questionnaire ssq score compare playtest statistics significant frame jitter head fixed',
  'vr/spatial-ui/target-sizes-for-finger-ray-and-gaze':
    'how big large should buttons button be vr mr headset finger poke touch fingertip ray laser pointer pointing gaze eye eyes look pinch miss missed misses wrong neighbour neighbor gap spacing apart centimetres cm millimetres mm degrees hit area target accuracy tracking error selecting tap tiny press pressing hover aim quest vision pro android xr',
  'vr/standalone-performance/passthrough-lowers-the-clocks':
    'quest passthrough mixed reality slow slower drops frames fps stutters stutter lag cable plugged unplugged usb link charging charger battery clock clocks mhz ghz cpu gpu level levels limit limited cap capped boost seconds throttling hot heat measure measuring profile profiling desk smooth testers performance speed same build dynamic resolution',
  'vr/store-requirements/ages-privacy-and-pictures':
    'age group rating children kids teens 13 under what do i pick choose fill in form quest meta store page listing privacy policy need template write link delete deletion data user refused rejected failed cover art screenshot screenshots picture pictures image images size sizes logo trailer icon text banner checkup certification iarc paperwork upload',
  'game/accessibility/engine-input-subtitles-and-screen-readers':
    'input remapping rebind keys text size scaling font shrink subtitles closed captions screen reader talkback voiceover narrator nvda jaws cvaa unity 6 7 accessibility module system platform toolkit unreal 5 9 enhanced plugin tts english only godot 4 8 accesskit accessibilityserver inputmap pseudolocalization what engine gives you build',
  'game/multiplayer-netcode/engine-multiplayer-stacks-and-limits':
    'multiplayer stack engine limits dedicated hosted server vs listen peer to unity netcode for gameobjects ngo 3 distributed authority entities dots client prediction unreal legacy replication graph iris fortnite 100 players godot high level enet multiplayersynchronizer multiplayerspawner rpc lobbies matchmaking nat relay anti cheat competitive pvp coop make game online play with friends add',
  'game/release/choosing-an-engine-small-team':
    'which game engine should a small team solo developer pick choose compare unity 6 7 lts vs unreal 5 9 godot 4 8 pros cons reasons against dealbreakers 1 to people indie studio 2d pixel art mobile 3d standalone quest vr photorealistic pc console web browser multiplayer coding agents make first beginner beginners start or',
  'game/release/engine-licences-and-fees-2026':
    'engine license licence fees pricing cost royalty royalties revenue threshold how much does unity pro personal 200k 200000 enterprise 25m industry 1m three concurrent editor instances section 2 8 unreal 5 9 eula percent 3 launch everywhere 10m seat 1850 linear video ai agents godot mit attribution credits legal commercial',
  'backend/break-in/the-first-hours':
    'broke got into my app hacked hack hacker keys attacked attacker stolen leak leaked breach compromised intruder unauthorized what first now emergency hours used them password passwords database tell notify inform report law deadline gdpr 72 authority police evidence logs account help hijacked suspicious logins phished data',
  'backend/chat-bots/first-discord-bot':
    'discord bot make build create my server first slash command commands show up appear missing not respond responding did token leaked intents intent message content permission invite add offline online keep running all time 24 7 host hosting free restart javascript discordjs python guild role welcome beginner reply reset embed moderation',
  'data/web-collection/prices-and-pages-from-other-sites':
    'scrape scraping scraper crawl crawler track watch follow monitor collect read get prices price competitor competitors shops shop other sites websites website pages page automatically automatic legal allowed law illegal blocked block ban banned 403 429 robots txt api feed data table bot polite slow often daily change alert compare copy',
  'vr/pc-connection/headset-will-not-connect':
    'quest link air cable pc vr headset connect connecting connects connected disconnect disconnects disconnecting disconnected keeps not working work see detect detected found steamvr steam meta horizon oculus computer windows laptop usb wifi wireless black screen runtime openxr error 108 driver drivers mac wired game opens monitor psvr2 vive index plug recognized',
  'web/first-website/online-with-your-own-domain':
    'do get put publish my first website page internet live web folder html hosting host free where buy domain name address registrar cost price year renew renewal expired lost points pointing point wrong dns records record cname nameserver connect custom https secure www beginner going newbie',
  'web/site-search/full-text-typos-and-ranking':
    'search box shop store product products nothing misspelled misspell misspelling typo typos spelling typed wrong results result best right first top order rank ranking relevance relevant add own full text fuzzy empty no bad slow like query postgres postgresql sqlite fts5 trigram synonym synonyms plural accents suggest autocomplete catalogue articles blog searches searching bar',
  'web/wordpress/broken-after-a-change':
    'wordpress wp site website broke broken white screen blank critical error there has been on this after update updating updated plugin plugins theme locked out login log in admin dashboard password forgot fix undo restore losing maintenance briefly unavailable 500 establishing connection recovery mode rename folder ftp crashed',
};
