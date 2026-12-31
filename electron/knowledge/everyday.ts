// What people say when they don't know the word for it, and the words the knowledge uses for the same
// thing. "The phone gets hot" is about thermal limits, "charged again" about billing. It works one way
// only: a plain word also looks for the technical ones, a technical word stays exactly what it is.
// Written by subject, for how people talk, not for single questions or entries. Pure.

import type { WorkspaceId } from '../shared/workspace';

/** [what is said, with | between ways to say it; the words to look for as well] */
export const EVERYDAY: readonly (readonly [said: string, means: string])[] = [
  // Seeing and using a screen
  [
    'cut off|cuts off|chopped|squashed|squished|overlap|spill|does not fit|doesnt fit|not fit|too narrow|sideways|zoom in|bigger text|font size|big font',
    'clip overflow reflow responsive layout truncate',
  ],
  [
    'blind|cannot see|cant see|bad eyesight|poor eyesight|read aloud|reads out|out loud',
    'accessibility reader contrast aria',
  ],
  ['deaf|cannot hear|cant hear|hard of hearing|sound off|muted', 'accessibility audio cue caption visual'],
  ['color blind|colour blind|red and green|same color|same colour', 'colorblind color contrast cue'],
  ['without a mouse|no mouse|tab key|tabbing|arrow keys|only keys', 'keyboard focus gamepad pointer'],
  ['tap|tapping|finger|thumb|thumbs', 'touch target mobile pointer'],
  ['wrong button|wrong thing|wrong one|next to it|too close|too small|tiny', 'target size spacing touch'],
  ['popup|pop up|popup window|little window|message box|box', 'dialog modal'],
  ['covered|covers|hidden behind|hides|underneath|in the way', 'occlusion sticky overlap focus'],
  ['banner|bar at the bottom|bottom bar|header', 'sticky footer'],
  [
    'nothing happens|no sign|no feedback|did it work|went through|did it save|is it saved',
    'status feedback async announce',
  ],
  ['button|buttons|menu|menus|screens', 'ui interface'],
  ['joystick|controller|xbox|playstation|console', 'gamepad controller interface'],
  ['tablet|laptop|phone|phones|small screen|big screen', 'mobile device responsive screen'],
  [
    'looks different|looks wrong|moved around|out of place|screenshot|screenshots',
    'visual regression screenshot layout',
  ],

  // Fast, slow, hot
  [
    'sluggish|laggy|lags|freeze|freezes|froze|hangs|hanging|choppy|jerky|jerks|hiccup|hitch|takes forever|takes ages|too slow|slows down|smooth',
    'performance latency frame stutter spike responsiveness hitch',
  ],
  ['hot|heat|warm|overheat|overheats|overheating|burning', 'thermal heat battery sustained'],
  ['drain|drains|battery|flat battery', 'battery power thermal'],
  ['cores|all the cores|one core|cpu', 'parallel thread cpu'],

  // Money
  [
    'charge|charged|charges|paid|pay|paying|paying customer|credit card|invoice|renew|renews|cancelled|canceled|cancel|free trial|refund|premium|money',
    'billing subscription payment entitlement cancellation',
  ],
  ['expensive|costs|cost too much|too much money|the bill|spend|spending|spent|cheap|cheaper|afford', 'cost budget'],

  // Twice, together, late
  [
    'twice|two times|double|doubled|doubles|two copies|two of|same one again|counted again',
    'duplicate double idempotency idempotent retry',
  ],
  ['same time|same moment|at once|both at|simultaneously', 'concurrency transaction race'],
  [
    'press again|try again|tries again|send again|sent again|sends it again|resend|run it again|run again|rerun|redo|re run',
    'retry idempotent backfill',
  ],
  ['arrive late|arrives late|come in late|days later|day late|hours late|too late|delayed', 'late delayed watermark'],
  ['wrong order|out of order|before the other', 'order sequence event'],
  ['yesterday|last week|last month|old days|past days', 'backfill partition history'],

  // Losing things
  [
    'lose|loses|lost|gone|vanish|vanishes|vanished|disappear|disappears|disappeared|wiped|start over|starts over|from scratch',
    'persistence restore recovery save loss',
  ],
  ['typed|typing in|filled in|half written|half filled', 'draft form input'],
  [
    'comes back|come back to the app|switch apps|switched apps|another app|in the background|phone call|answered a call',
    'lifecycle background process restore',
  ],
  ['go back|goes back|undo|put back|roll back|old version|previous version|return to', 'rollback recovery restore'],
  [
    'power cut|power goes|loses power|lost power|unplug|unplugs|unplugged|pulls the plug|dies halfway|halfway|half way|interrupted',
    'interrupted recovery power rollback',
  ],
  ['break|breaks|broke|broken|bricked|brick|dead', 'failure recovery'],

  // Shipping and running
  [
    'go live|goes live|went live|push out|put out|send out|everyone gets|to everyone|new version|publish',
    'release rollout deploy staged update',
  ],
  ['a few people first|some people first|some users first|small group|slowly', 'staged canary rollout'],
  ['goes down|went down|outage|falls over|is down', 'reliability failure outage'],
  ['wake|woken|alarm|alarms|get told|find out|warn us|warns us|keep an eye|watching', 'alert monitoring observability'],
  ['set it up|setup file|install|installs|installing|setup', 'installer installation'],
  [
    'gadget|gadgets|circuit|chip|chips|sensor|sensors|little device|devices we sold',
    'embedded device firmware hardware',
  ],
  ['terminal|command line|command|commands|shell|cron job', 'cli automation'],
  ['other programs|another program|other scripts|script reads|scripts read|parse', 'automation json stdout machine'],

  // Who may do what
  ['password|passwords|sign in|log in|logged in|logged out', 'auth login credential session'],
  [
    'not allowed|should not see|shouldnt see|not supposed to see|who can see|allowed to see|allowed to read|other customer|other customers|other company|see things|secret documents',
    'permission access authorization tenant',
  ],
  [
    'hacker|hackers|attacker|cheat|cheats|cheater|cheaters|cheating|hacked|fake request|exploiter',
    'security exploit validation remote server',
  ],
  [
    'trick|tricked|tricks|fooled|hijack|hijacked|sneaky|hidden text|hidden instructions|told my agent|tells the bot',
    'injection untrusted',
  ],
  [
    'personal|private information|private data|names and emails|phone numbers|addresses|about them|about me|sensitive',
    'privacy pii redact retention personal',
  ],
  [
    'forget me|erase|erased|delete everything|remove everything|wants to be deleted|wants their data deleted',
    'erasure deletion privacy retention',
  ],

  // Models
  ['bot|bots|chatbot|assistant|robot|artificial intelligence|language model|chatgpt', 'ai model agent'],
  [
    'makes things up|making things up|made up|made it up|invents|inventing|lies|lying|hallucinate|nonsense',
    'citation evaluation retrieval source',
  ],
  [
    'wrong document|wrong page|right document|right page|looks up|look up|our documents|our docs|handbook|manual|manuals|wiki|help pages',
    'retrieval document chunk rank cite',
  ],
  ['wording|reworded|rephrase|the instructions|instructions we give|what we tell it', 'prompt instruction version'],
  [
    'never stops|keeps going|goes on forever|forever|in circles|over and over|endless loop',
    'loop bounded limit budget stop',
  ],
  [
    'on my own computer|own machine|own computer|graphics card|at home|without internet|no internet|without the cloud',
    'local inference gpu memory offline',
  ],
  ['stop button|stop it|half an answer|word by word|letter by letter', 'stream stop cancel conversation'],
  ['which model|which one to use|smaller model|bigger model|other model|provider is down', 'model choice fallback'],
  ['wrong format|broken json|valid json|exact format|fill in fields', 'structured output schema validate'],
  ['use a tool|uses tools|calls the wrong|does things by itself|by itself|on its own', 'agent tool validate action'],
  [
    'learn from data|predict|prediction|predicts|too good to be true|seems too good',
    'machine learning baseline leakage model',
  ],
  ['gets worse|getting worse|worse over time|used to be better', 'drift monitoring regression quality'],

  // Is it good, is it done
  [
    'really better|any better|got better|did it help|does it help|really helps|make a difference|makes a difference|worth it|better or worse|better than before',
    'evaluation compare measure baseline experiment',
  ],
  ['judge|judges|grade|grades|grading|marks|scores|score|rate|rates', 'grader evaluation score calibration'],
  [
    'how many people|how many users|enough people|enough users|enough visitors|by chance|just luck|lucky|coincidence',
    'experiment size sample significance',
  ],
  ['finished|really done|is it done|are we done|done|sign off|signed off', 'acceptance criteria done evidence'],
  ['half done|half finished|not finished|unfinished|only part|parts missing|gave up', 'unfinished incomplete'],
  [
    'vague|unclear|what they want|what she wants|what he wants|what does the client|not sure what',
    'brief requirements acceptance scope',
  ],
  ['first time|first go|first try|right away', 'first attempt'],
  [
    'ugly|cheap looking|amateur|amateurish|unpolished|generic|bland|homemade|cheaply',
    'polish style identity quality design unfinished',
  ],
  [
    'does not match|doesnt match|dont match|match|matching|different styles|all over the place|belong together|fits together',
    'consistency style identity cohesion',
  ],

  // Data
  [
    'numbers|totals|figures|sums|add up|dont add up|report|reports|dashboard|dashboards|chart',
    'metric analytics report dashboard',
  ],
  ['different numbers|two teams|disagree|disagrees|do not agree|dont agree|means something else', 'metric definition'],
  ['renamed|new column|column changed|changed a column|changed the format|field changed', 'schema evolution contract'],
  ['bad rows|bad data|garbage|rubbish|junk|empty values|broken rows|dirty', 'quality contract quarantine validation'],
  [
    'deleted rows|deleted there|removed there|still there after|copy from|copy over|pull from|pull in|bring in|only the new',
    'ingestion deletes cursor sync',
  ],
  ['used to be|at that time|back then|changed over time|old address|old price', 'history dimension snapshot'],
  ['query|queries|join|joins|takes minutes', 'sql query'],
  ['too many rows|more rows|rows multiply|multiplied', 'fanout grain join duplicate'],
  [
    'same result|same results|cannot repeat|cant repeat|get it again|how we got|how did we get',
    'reproducibility manifest version run',
  ],
  ['lots of files|tiny files|small files|millions of files|huge table|big table', 'partition storage format'],

  // Games
  [
    'guard|guards|monster|monsters|zombie|zombies|villager|villagers|enemy|enemies|townspeople|creatures|bad guys',
    'npc enemy',
  ],
  [
    'find their way|walk into|walks into|walking into|run into walls|get stuck|gets stuck|stuck on|around walls|around corners|through the door|doors',
    'navigation pathfinding path door',
  ],
  ['all attack|attack at once|gang up|surround|all at me', 'attack turns crowd npc'],
  ['punch|punches|sword|swords|swing|swings|fight|fights|fighting|hits|kick|kicks', 'combat melee hit attack'],
  ['arrow|arrows|bullet|bullets|fireball|fireballs|throw|thrown|shoot|shoots|cannon', 'projectile'],
  ['poison|poisoned|on fire|burn|stun|stunned|frozen|buff|buffs', 'status effect'],
  ['ping|bad connection|bad internet|slow connection|far from the server|lag', 'latency lag multiplayer netcode'],
  ['sick|dizzy|nausea|nauseous|queasy|headache|throw up|seasick', 'comfort motion locomotion vr'],
  ['headset|headsets|goggles|virtual reality', 'vr xr headset'],
  [
    'where to go|which way|where the exit|wander|wanders|wandering|get lost|gets lost|getting lost|confused|confusing',
    'navigation route landmark sightline legibility objective',
  ],
  [
    'boring|bored|quit|quits|quitting|stop playing|stops playing|leave after|leaves after|never return|come back tomorrow|no reason',
    'retention onboarding progression motivation goal replay',
  ],
  ['skate|skating|slide|slides|sliding|glide|gliding|moonwalk|feet|legs', 'animation feet slide'],
  ['hold|holds|holding|grip|grab|grabs|hand|hands', 'hand contact grip'],
  ['moves|moving|jump|jumps|jumping|run speed|dash|floaty|controls', 'movement jump controller motion'],
  ['music|sound|sounds|loud|noise|noisy|hear|voice', 'audio sound mix'],
  [
    'translate|translated|german|french|spanish|japanese|other language|other languages|foreign',
    'localization translation language text',
  ],
  [
    'endless|infinite|random|randomly|generated|different every time|made by code|computer makes',
    'procedural generation seed',
  ],
  ['land|hills|mountain|mountains|valley|valleys|river|rivers|landscape', 'terrain world'],
  ['cube|cubes|blocks|dig|digging|mine', 'voxel chunk block'],
  ['gap|gaps|hole|holes|crack|cracks|seam|seams', 'seam edge chunk'],
  ['maze|locked door|locked doors|find the key|key', 'dungeon lock key'],
  ['house|houses|building|buildings|street|streets|town|city|shop|shops', 'building facade city town block'],
  ['tower|tall thing|see from far|from far away|from everywhere|in the distance', 'landmark sightline'],
  ['car|cars|drive|drives|driving|steer|steers|steering|race|races|racing', 'vehicle racing car steering lap'],
  ['hungry|hunger|thirsty|thirst|starve|starving|food', 'survival need hunger'],
  ['what they built|things they built|my base|their base|shelter', 'base build save survival'],
  ['police|doctor|jobs|pretend|play a role|act as', 'roleplay role town'],
  ['teleport|teleports|jump to|other side of the map|travel', 'travel teleport streaming'],
  [
    'another server|other server|change server|changes server|switch server|switches server|switch servers|rejoin|rejoins|hop|hops',
    'server hop session data',
  ],
  ['dies|die|died|killed|comes alive|spawn again', 'respawn reset death'],
  ['next round|new round|second round|round ends|play again|one more game|another match', 'round reset replay'],
  ['testers|friends try|friends played|friends play|let people play|watch people play', 'playtest tester'],
  ['mood|look and feel|theme|same style|art', 'art direction style identity'],
  ['stands out|stand out|blend in|blends in|hard to spot|too dark', 'color contrast read light'],

  // More ways people put it, by subject
  ['mouse|cursor|click|clicks|clicked|double click', 'pointer focus keyboard'],
  ['esc|escape|preferences|options window|settings window|close the window', 'dialog modal focus'],
  ['spinner|loading|loading bar|progress bar|please wait', 'async status progress latency'],
  ['site|website|webpage|web page|homepage', 'web page browser'],
  ['search box|text box|text field|typing|keystroke|letters appear', 'input typing interaction'],
  ['iphone|android|samsung|ipad|pixel|cell|cellphone|handset', 'mobile phone device'],
  ['couch|sofa|living room|tv|television|big tv|across the room', 'tv gamepad screen device'],
  ['letters|font|fonts|writing|captions|subtitles|read the text', 'text size language'],
  [
    'slideshow|slide show|stutters|stuttering|low fps|fps|frames|framerate|frame rate|drops frames',
    'frame performance spike pacing',
  ],
  ['half an hour|after a while|after an hour|over time|the longer', 'sustained session grow leak'],
  ['quest|quest game|vive|headsets', 'vr headset'],
  ['walking around|move around|walk around', 'locomotion movement'],
  ['spike|spikes|jumps up|all of a sudden|suddenly', 'spike'],
  ['effects|explosion|explosions|particles|smoke', 'effect visual'],

  ['server|servers|machines|computers', 'server'],
  ['updated|update|updates|upgrade|upgrading|patch|new build', 'update release upgrade rollout'],
  ['our fault|is it us|because of us|caused by|to blame', 'regression canary control compare'],
  ['traffic|busy|visitors|rush', 'load traffic'],
  ['in the field|remote site|driving out|send someone|out there|on the road', 'device embedded remote recovery'],
  ['router|thermostat|box in the|raspberry|arduino|board|boards|machine at the', 'device firmware embedded'],
  ['order|orders|ordered|checkout|cart', 'order request payment'],
  [
    'no answer|no reply|timed out|times out|connection dropped|connection drops|lost connection',
    'timeout retry lost response reconnect',
  ],
  ['script|scripts|scripting|nightly script|batch file', 'script cli automation job'],
  ['customer paid|still has access|lost access|keeps access|locked out', 'entitlement subscription access'],

  ['reply|replies|answer|answers|answering|response|responses', 'answer reply'],
  ['support|support chat|help desk|helpdesk|greeting|greeted', 'assistant ticket customer'],
  ['ai|a i|the ai|our ai|ai helper|helper|gpt|copilot', 'model assistant agent'],
  ['brackets|placeholder|placeholders|blank left|curly', 'template placeholder prompt variable'],
  ['who changed|changed the text|changed the words|changed a sentence|edited', 'version change prompt'],
  ['switching|switched|swapped|swap|moved to|changed to a newer', 'change version compare switch'],
  ['most expensive|top one|biggest one|smaller ai|smaller one|cheaper one|cheapest', 'model choice cheapest cost bar'],
  ['any good|still good|still ok|doing well|how well|good enough', 'quality evaluation measure monitor'],
  ['for months|been running|been live|in production|since launch', 'live monitor drift'],
  ['complain|complaint|complaints|complains|complaining|angry', 'complain quality feedback'],
  [
    'predictor|forecast|forecasts|guess|guesses|guessing|spot fraud|churn',
    'prediction model baseline machine learning',
  ],
  ['99|99 percent|perfect score|almost perfect|real world|in real life|useless', 'leakage baseline live score'],
  ['email|emails|mail|mails|inbox|message from', 'mail text personal'],
  ['tickets|sorting|sort|sorts', 'ticket classify'],
  ['deletes|deleted|sends money|buys|bought|without asking|did it anyway', 'action agent validate undo'],
  ['stuck in|repeats itself|repeating|same step|keeps trying', 'loop repeat bounded stop'],
  ['download|downloads|downloading|fits on|too big for|enough memory|ram', 'memory fit model weights'],
  ['privately|leaves the company|leave our|leaks|leaked|leaking', 'privacy leak personal'],
  ['quote|quotes|page number|where it got|where did it|show me where|source', 'cite source passage'],
  ['pdf|pdfs|documents|files we have|knowledge base|faq', 'document retrieval passage'],
  ['handbook makes|gives it our|library|notes help', 'retrieval library knowledge evaluation'],

  ['import|imports|imported|importing|load|loads|loaded|sync|syncs', 'ingestion load import'],
  [
    'second time|a second time|by accident|accidentally|pressed it again|started again',
    'duplicate idempotent retry backfill',
  ],
  ['revenue|sales|income|turnover|earnings', 'sales revenue total metric'],
  ['too high|twice as high|too low|way off|off by|wrong total|wrong totals', 'total wrong double fanout'],
  ['who is right|which is right|whose number|marketing says|finance says|says we have', 'metric definition agree'],
  ['coworker|colleague|co worker|my boss|a year ago|last year|next year', 'reproduce history'],
  ['different answer|different result|different results|another result', 'reproducibility run result'],
  [
    'former client|former customer|ex customer|remove her|remove him|remove me|remove them|delete my|delete me|delete her|delete him',
    'erasure personal delete person',
  ],
  ['spreadsheet|excel|csv|sheet|sheets|google sheet', 'table data column report'],
  ['copied into|copies of|all over|everywhere in our', 'lineage copy'],
  ['stale|out of date|outdated|not updated|same as yesterday|nobody noticed', 'stale freshness'],
  ['supplier|vendor|partner|other team|another team|they send us|sends us', 'source contract'],
  ['live numbers|live count|right now|real time|as it happens|minute by minute', 'streaming live window event'],
  ['last order|latest order|most recent|newest one|only the latest', 'latest window function row'],
  ['moved house|moved away|new address|changed name|changed region|switched department', 'history dimension version'],

  [
    'client|clients|customer wants|boss wants|modern|make it nice|easy to use|wish list',
    'brief acceptance outcome requirement',
  ],
  ['tick off|ticked off|checklist|check list|agree on|argue|arguing', 'acceptance checks verifiable'],
  [
    'freelancer|contractor|previous developer|took over|taking over|inherited|handed over|hand over|draft|prototype',
    'unfinished handover review',
  ],

  // More about games
  ['blade|axe|axes|knife|knives|hammer|spear|weapon|weapons|slash', 'melee sword hit attack combat'],
  [
    'went through him|through him|took nothing|no damage|did not count|doesnt count|didnt count|clearly hit|clearly touched|on my screen',
    'hit miss lag server',
  ],
  ['mash|mashing|button presses|punch punch|three hits', 'combo input timing'],
  ['hurts|hurt|damage|health|heal|bleeding', 'damage health effect'],
  ['slowed|slows me|ice|fire|poisoning', 'status effect slow stun'],
  [
    'truck|trucks|kart|karts|bike|bikes|motorbike|vehicles|wheels|rolls over|tips over|flips|flips over|skids|drift',
    'car vehicle steering flip',
  ],
  [
    'first place|second place|1st|2nd|3rd|4th|position|positions|overtake|passed me|finish line|checkpoint|checkpoints|shortcut|shortcuts',
    'place lap gate order race',
  ],
  ['fort|forts|castle|castles|wall|walls|roof|roofs|cabin|hut', 'base building wall'],
  ['kid|kids|child|children|my son|my daughter', 'player tester'],
  ['hours|spent hours|hours of work', 'progress'],
  [
    'log off|logs off|log out|exit the game|close the game|give up|gives up|uninstall',
    'leave retention quit onboarding',
  ],
  [
    'intro|introduction|tutorial|beginning|first minute|first minutes|newcomers|new players|beginners',
    'onboarding tutorial first session',
  ],
  ['nothing to do|what to do|dont know what|loads of stuff|too much to do', 'goal objective next quest'],
  [
    'feels the same|same every|always the same|repetitive|variety|every match|every round|samey',
    'replay round twist variety repeat',
  ],
  ['prize|prizes|reward|rewards|coins|gold|points|loot|gems', 'reward coin'],
  ['leaves and comes|left and came|rejoined|came back|comes back in|leaves right', 'reconnect rejoin leave late join'],
  ['match|matches|rounds|the game ends|lobby', 'round match'],
  ['lava|trap|traps|spikes|pit|danger|dangerous|step on|steps on|run into', 'hazard danger color ground contrast'],
  ['tiles|floor|ground', 'ground floor'],
  [
    'look the same|looks the same|almost like|cannot tell|cant tell|hard to see|did not see|didnt see|dont notice|overlook',
    'color contrast stand cue legible',
  ],
  [
    'door knob|doorknob|knob|handle|handles|lever|pick up|picks up|reach for|reaches|steering wheel',
    'hand contact handle reach',
  ],
  ['wave|waves|dance|dances|emote|emotes|pose|poses', 'animation emote layer'],
  ['footstep|footsteps|foot|walk cycle|floating over|sliding over|ice skating', 'feet slide walk run'],
  ['speed|faster|run faster|running', 'speed run'],
  ['fly|flying|flies|flew|speed hack|noclip|walk through walls', 'cheat movement authority server'],
  ['swim|swimming|climb|climbing|wall run|glider', 'movement controller ability'],
  ['ledge|ledges|edge|edges|platform|platforms|falls off|too late', 'jump edge forgive'],
  ['fall through|falls through|fell through|fall into nothing|falling forever|under the map', 'fall ground streaming'],
  [
    'how many kids|how many testers|five friends|ten people|a few friends|believe|trust the result',
    'playtest tester sample range',
  ],
  ['ready to show|show it to|looks finished|embarrassing|before i publish', 'unfinished ready quality'],
  ['spam|spams|spamming|thousand times|floods|flood', 'rate limit remote flood exploit'],
  ['island|islands|beach|coast|lake|ocean|sea|water|cave|caves', 'terrain world water'],
  ['forest|empty world|nothing out there|explore|exploring|explorer', 'open world exploration places'],
  ['rooms|room|corridor|hallway|treasure', 'room dungeon'],
  ['road|roads|neighborhood|village|sidewalk', 'street town city lot'],
  ['window|windows|front of|brick|bricks', 'window facade building'],
  ['boss|bosses|wolves|dogs|soldiers|goblins|pack of|horde|swarm|army', 'enemy npc group crowd'],
  ['chase|chases|chasing|follow|follows|following', 'chase npc path'],
  ['boat|bridge|river crossing|cross the|elevator|ladder', 'crossing route npc ferry'],
  ['drowns out|drown|cannot hear the|all at once|too much noise|ear|ears|volume', 'sound mix loud limit'],
  [
    'models from|free models|from the store|asset store|toolbox|different artists|friend made|friends made',
    'asset style consistent fit',
  ],
  ['everyone wants to be|wants to be|pick a job|chef|nurse|teacher|cop|cops|firefighter', 'role roleplay town'],
  ['inventory|items|item|backpack|my stuff|their stuff', 'item save data'],
  ['leftover|leftovers|still there|from before|old ones|left behind', 'leftover state reset cleanup'],
  ['slower and slower|gets slower|restart the server|needs a restart', 'leak grow server slow'],
  ['test it without|by hand|every time by hand|automatic test|automated', 'test automated script'],
  ['freezes when|loads in|builds the map|while building|while loading', 'freeze build queue hitch'],
];

/** Words that name the kind of work a question is about. Only words that hardly mean anything else. */
export const KINDS: readonly (readonly [said: string, kinds: readonly WorkspaceId[]])[] = [
  ['roblox', ['roblox']],
  ['vr headset', ['vr']],
  ['game games gamer gamers player players', ['game', 'mobile-game', 'vr', 'roblox']],
  ['ai chatbot assistant llm', ['ai']],
  ['website browser webpage', ['web']],
];

/** Words that carry little of what is meant. They count, but not as much as the rest. */
export const FILLER =
  'again always anybody anyone anything app away bad back bit case come day different else end even ever everybody everyone everything ' +
  'feel few find first friend full game happen hard hear hour important kind keep last later like little long look lot many maybe mean ' +
  'minute month more most much never new next nobody now ok okay old only other part people person place point possible probably problem ' +
  'program properly put real really same say see seem several since someone something sometimes start still stop stuff such sure take tell ' +
  'than think though time today too try turn two user very wait week well whole work wrong year yet ' +
  'roblox three four six seven eight nine ten hundred thousand half second begin today tomorrow tonight morning gets got went goes made makes';
