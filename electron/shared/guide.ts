// How to use Nightport, written once. The Help page shows it, Ask Nightport looks things up in it, and
// the website prints it (site/src/lib/guide.js). Words between ** are labels exactly as the screen has
// them: when a label changes, change it here (tests/unit/guide.test.ts checks what it can).

/** Where "Take me there" goes. */
export type GuideGo =
  | {
      page:
        | 'home'
        | 'needs'
        | 'notes'
        | 'skills'
        | 'artwork'
        | 'create'
        | 'city'
        | 'reminders'
        | 'usage'
        | 'tasks'
        | 'orchestrator'
        | 'search'
        | 'compare'
        | 'getStarted'
        | 'archived';
    }
  /** Settings, at an element's id (SETTINGS_ANCHOR_TO_SECTION in src/public-ui/catalog.ts knows its section). */
  | { settings: string }
  | { do: 'hivemind' | 'broadcast' | 'assistant' | 'tour' | 'workspace' };

export interface GuideTopic {
  id: string;
  title: string;
  /** What it is for, in a sentence or two. */
  what: string;
  steps: string[];
  /** What it needs, its limits, and what to do when it doesn't work. */
  notes?: string[];
  go?: GuideGo;
  /** The button's words, when "Take me there" isn't clear enough. */
  goLabel?: string;
  /** Other words people use for it, for the search. */
  words: string;
}

export interface GuideGroup {
  id: string;
  title: string;
  topics: GuideTopic[];
}

/** Every key that does something, by where it works. The Help page lists them; the topic below is made from them. */
export const SHORTCUTS: { title: string; keys: { keys: string; does: string }[] }[] = [
  {
    title: 'Anywhere in Nightport',
    keys: [
      { keys: 'Ctrl+K', does: 'Find a chat, a page or a command' },
      { keys: 'Ctrl+J', does: 'Ask Nightport' },
      { keys: 'Ctrl+N', does: 'Start a new chat' },
      { keys: 'Ctrl+Shift+A', does: 'Go to the next chat waiting for you' },
      { keys: 'Ctrl+Shift+F', does: 'Search every chat and note' },
      { keys: 'Ctrl+B', does: 'Hide or show the sidebar' },
      { keys: 'Ctrl+,', does: 'Open Settings' },
      { keys: 'Ctrl+/', does: 'See these keys, and choose other ones' },
      { keys: 'Alt+Left', does: 'Go back a page' },
      { keys: 'Alt+Right', does: 'Go forward a page' },
    ],
  },
  {
    title: 'With several chats open',
    keys: [
      { keys: 'Ctrl+1', does: 'Go to the first chat tab. Up to Ctrl+9 for the ninth' },
      { keys: 'Ctrl+W', does: 'Close the tab. The chat itself stays' },
      { keys: 'Ctrl+Shift+T', does: 'Open the last closed tab again' },
      { keys: 'Ctrl+\\', does: 'Two chats side by side, or one again' },
    ],
  },
  {
    title: 'In a chat',
    keys: [
      { keys: 'Enter', does: 'Send, or queue it while the AI works' },
      { keys: 'Shift+Enter', does: 'Start a new line' },
      { keys: 'Ctrl+Enter', does: 'Stop the AI and send this now' },
      { keys: 'Esc', does: 'Stop the answer' },
      { keys: 'Ctrl+F', does: 'Find in this chat' },
      { keys: 'Ctrl+`', does: 'Open or hide the terminal' },
      { keys: 'Ctrl+Shift+Space', does: 'Talk instead of typing' },
    ],
  },
  {
    title: 'In the Brain',
    keys: [
      { keys: '/', does: 'Search the Brain' },
      { keys: 'F', does: 'Show the whole Brain again' },
      { keys: 'B', does: 'Show what connects your projects' },
      { keys: '[', does: 'Hide or show the left panel' },
      { keys: 'Esc', does: 'Let go of what is selected' },
    ],
  },
  {
    title: 'From any program',
    keys: [
      { keys: 'Ctrl+Alt+Space', does: 'Open Quick Ask. You can pick other keys in Settings, Voice and Quick Ask' },
    ],
  },
];

export const GUIDE: GuideGroup[] = [
  {
    id: 'start',
    title: 'Start here',
    topics: [
      {
        id: 'first-chat',
        title: 'Your first chat',
        what: 'Ask one AI something, or have it work on a folder of yours.',
        steps: [
          'Open **Home** and write what you want in **What do you want to work on?**',
          'Pick a project under the box, or **No project** for a plain question. **Add a project folder...** in the same list adds a folder from your computer.',
          'Pick which AI answers, then press **Start chat**.',
          'Watch it work. When it needs your permission, a card appears with **Allow** and **Deny**.',
        ],
        notes: [
          'You need one AI connected first: see Connect Claude, ChatGPT or Gemini.',
          'New Claude, Codex and Gemini chats start on **Auto**: they change files and run commands without asking. Pick **Ask first** in the message box if you want to be asked.',
        ],
        go: { page: 'home' },
        words: 'begin new conversation prompt how do i use start message question tutorial',
      },
      {
        id: 'connect-ai',
        title: 'Connect Claude, ChatGPT or Gemini',
        what: "Use the plan you already pay for. Nightport works through the maker's own program on your computer, so there is no key to copy.",
        steps: [
          'Claude: install Claude Code from claude.com/claude-code.',
          'ChatGPT: in a terminal, run `npm install -g @openai/codex`.',
          "Gemini: install Google's Antigravity CLI, then run `agy` once in a terminal and sign in with Google.",
          'In Nightport, open **Settings**, **AIs and accounts**. For Claude or Codex, press **Sign in** and finish in the browser.',
          'Press **Check all**. A connected one says it is signed in.',
        ],
        notes: [
          "One of them is enough. More than one lets them check each other's work.",
          'Gemini has no Sign in button in Nightport: its sign-in happens in the terminal.',
          'To use two accounts of the same kind (work and personal), press **Add account**.',
        ],
        go: { settings: 'settings-claude-accounts' },
        words:
          'login sign in account subscription plan max pro plus openai codex anthropic google antigravity install cli not signed in',
      },
      {
        id: 'api-keys',
        title: 'Use an API key or a local model',
        what: 'Pay per use with a key, or run a free model on your own computer with Ollama.',
        steps: [
          'Open **Settings**, **AIs and accounts**, and find **API keys and model servers**.',
          'Press **Add connection** and pick Anthropic, OpenAI, Gemini, an OpenAI-compatible service such as OpenRouter or LM Studio, or Ollama.',
          'Paste the key (Ollama needs none) and press **Save connection**, then **Test**.',
          'Open **Model profiles** and press **New profile**: pick the connection, a model, a name and a color.',
          'The profile now shows up wherever you choose who answers.',
        ],
        notes: [
          'Keys are encrypted on this computer and never shown again.',
          "A chat on a key can't see your files until you press the project button under its message box and choose **Allow reading**. It can read, never change.",
          "For Ollama, start it and pull a model first, for example `ollama pull` and the model's name.",
        ],
        go: { settings: 'settings-keys' },
        words:
          'openrouter lm studio ollama offline free model byok connection profile anthropic openai gemini key base url',
      },
      {
        id: 'get-started',
        title: 'Let Nightport set things up',
        what: 'Get started connects your AIs, sets things up for what you build, and starts a first task. Three steps, about two minutes.',
        steps: [
          'Press **Get started** at the bottom of the sidebar.',
          '**Connect an AI** shows which AIs it found on this computer. Connect one if there are none.',
          '**What you build**: pick the closest card. What suits it is turned on for new chats, and it suggests which AI does which kind of work.',
          '**First task**: pick a safe first task, or add your project folder.',
          'Rather not? **Let your AI do it** gives you one prompt to paste into an AI you already use.',
        ],
        notes: ['You can leave and come back: it remembers where you were. **Start over** clears it.'],
        go: { page: 'getStarted' },
        words: 'onboarding wizard setup recommended routing who does what',
      },
      {
        id: 'around',
        title: 'Find your way around',
        what: 'Where everything is, and the few keys worth knowing.',
        steps: [
          'The sidebar on the left has your pages at the top and your projects and chats below. **Ctrl+B** hides it.',
          "**Ctrl+K** finds any chat or command by name. If you can't find a button, type what you want there.",
          'The box at the top middle is **Ask Nightport** (**Ctrl+J**): say what you want done, or ask how something works.',
          'The switcher at the top left narrows the window to one project. **All projects** goes back.',
          '**Ctrl+/** shows every key. Press one there to choose your own.',
          '**Help** at the bottom of the sidebar has this guide and the tour.',
        ],
        go: { do: 'tour' },
        goLabel: 'Take the tour',
        words: 'interface layout menu navigation sidebar tour palette lost where is',
      },
    ],
  },
  {
    id: 'chats',
    title: 'Chats',
    topics: [
      {
        id: 'permissions',
        title: 'Decide what an AI may do',
        what: 'Choose whether a chat works on its own or asks you before it changes something.',
        steps: [
          'Under the message box, open the permission list next to the model.',
          '**Ask first** asks on a card before it acts.',
          '**Auto** works without asking, except once per chat before it uses your browser, a phone on USB or a tool server you added.',
          '**Full auto** asks only for the phone. It still asks before it deletes, publishes, pays or sends a file, and on mail, money and sign-in pages.',
          'Claude also has **Accept edits** (file changes go through, commands still ask) and **Plan only** (it plans and changes nothing).',
          'On a card, press **Allow**, **Allow for this chat** or **Deny**. **Always allow** covers a file, a tool server or a site in your browser. You can write why you said no.',
        ],
        notes: [
          'What Full auto asks about comes from fixed rules that read the command, the tool or the button by name. They miss what a script does inside, so keep it for work you could undo.',
          "Codex and Gemini run their own commands without asking on Auto and Full auto, deletes included. There, Full auto's questions cover only your browser and tool servers.",
          "Codex never shows a card for its commands: on **Ask first** it can only write inside the project's parent folder and the chat's own folder, and anything else fails.",
          'Gemini runs commands and writes in those folders on both settings, and asks only for a write outside them.',
          'Files with secrets, such as .env, are blocked by rules on every setting. See Settings, **Recording and privacy**, **Advanced**.',
        ],
        words:
          'auto full auto ask first approve allow always allow deny sandbox safe permission mode plan accept edits',
      },
      {
        id: 'writing',
        title: 'Write, attach and dictate',
        what: 'What the message box can do.',
        steps: [
          '**Enter** sends and **Shift+Enter** starts a new line. The up arrow in an empty box brings back your last message.',
          'Add files with the plus button, by pasting, or by dropping them on the chat. Up to 30 files a message, 20 MB each.',
          'Type **@** to link a file or another chat, and **/** for commands.',
          'Press the microphone or **Ctrl+Shift+Space** to speak instead of typing.',
        ],
        notes: [
          'In Settings, **Voice and Quick Ask**, download the voice model for offline dictation on supported computers, or choose a speech server.',
          'The ring at the end of the row shows how full the conversation is. When it fills up, a Claude chat offers **Compact**, which goes on from a summary. Other chats offer **Sum up**: take that answer into a new chat.',
        ],
        go: { settings: 'settings-voice' },
        goLabel: 'Set up dictation',
        words:
          'microphone voice speech attach upload image screenshot file mention slash command composer context full compact summary',
      },
      {
        id: 'queue',
        title: 'Send while it is still working',
        what: "You don't have to wait for an answer to write the next message.",
        steps: [
          '**Enter** while it works puts your message in the queue. It goes when the answer is done.',
          '**Ctrl+Enter** stops it and sends yours now. **Esc** only stops it.',
          'In the queue above the box you can edit a message, send it now, remove it, or press **Send to another chat instead**.',
        ],
        words: 'stop interrupt queue wait busy cancel esc',
      },
      {
        id: 'model-effort',
        title: 'Change the model or the effort',
        what: 'Use a stronger model for a hard job and a quick one for the rest.',
        steps: [
          "Press the model's name in the message box.",
          'Pick a model, and an **Effort** if it has one. Higher effort thinks longer and uses more of your plan.',
          'To carry on with a different AI in the same chat, choose **Switch to another AI**. It gets what was said so far with your next message, and you can switch back the same way.',
        ],
        words: 'opus sonnet gpt gemini smarter faster thinking switch provider ultracode ultra',
      },
      {
        id: 'edit-retry',
        title: 'Edit, retry or undo',
        what: 'Go back when an answer went the wrong way.',
        steps: [
          'Point at your message and press **Edit**, then **Send edited message**. Later messages are removed, but files stay as they are.',
          '**Retry** on an answer asks for a new one.',
          'In Claude chats, **Rewind files to here** also puts the files back as they were at that message.',
          'To throw away single file changes, open **Changes** at the right edge and press **Discard** on a file.',
        ],
        words: 'redo revert rollback mistake undo regenerate rewind',
      },
      {
        id: 'organize',
        title: 'Organize, archive and find chats',
        what: 'Keep the sidebar tidy, and find what was said months ago.',
        steps: [
          'Each project is one row. Press it to open the chat that leads it, or the arrow at its right end to see all its chats.',
          'Right-click a chat for everything you can do with it: rename, favorite, archive, delete.',
          'The folder icon beside **Projects and chats** makes a folder for chats that are about no project. Drag chats into it, and use the filter under it to find one by name.',
          'Rather have every chat in your own folders? Press **Folders** under **Projects and chats** for that, and **Projects** to go back.',
          '**Working**, **Needs** and **Snoozed** above the list show only those chats. **All** shows everything again.',
          'Right-click a chat and choose **Snooze 1 hour** or **Snooze until tomorrow 9 AM** to hide it until then. It comes back sooner when it needs you or starts something new.',
          '**Archive** puts a chat away without losing it. **Archived chats** at the bottom of the list has it, to **Read** or **Bring back**.',
          'On **Archived chats** (or in Settings, **Storage and backup**), look under **Quiet chats** and turn on **Archive quiet chats automatically** to put inactive chats away after 30 days (or another length you pick). Anything archived by itself is listed under **Archived automatically** with **Bring back**.',
          '**Ctrl+F** searches the open chat, including commands, output and file names inside tool steps (going to a match in a closed step opens it). **Ctrl+Shift+F** searches every chat, note and changed file, and **Archived** there looks in the chats you put away.',
        ],
        notes: [
          'Automatic archiving never touches a chat that is starred, working, waiting for an answer, has queued messages, a schedule or reminder, or has unmerged, uncommitted or ignored work files. When Nightport cannot tell, it leaves the chat alone.',
          "**Delete** can't be undone for the messages. The chat's files go to the Recycle Bin.",
        ],
        go: { page: 'search' },
        goLabel: 'Search all chats',
        words:
          'snooze hide later inbox filter folder rename pin favorite star search history delete restore export markdown auto archive quiet inactive',
      },
      {
        id: 'tabs',
        title: 'Keep several chats open',
        what: 'Each chat you open gets a tab at the top, and two can be side by side.',
        steps: [
          'Press a tab, or **Ctrl+1** to **Ctrl+9**, to go to that chat. A dot on it says it is working or waiting for you.',
          'Right-click a tab or focus it and press **Shift+F10**. Choose **Close tabs to the left** or **Close tabs to the right** to keep that tab and the other side.',
          'Close one with its cross, the middle mouse button or **Ctrl+W**. Only the tab goes. **Ctrl+Shift+T** brings it back.',
          'Press **Split** at the right end of the tabs, or right-click a chat and choose **Open in split view**.',
          '**Swap sides** puts the chat on the right on the left, with its full bar and side panels.',
        ],
        notes: ['Up to 12 tabs stay open. With one more, the oldest tab closes.'],
        words: 'tab tabs split screen side by side two chats window multiple switch pane',
      },
      {
        id: 'needs-you',
        title: 'See what is waiting for you',
        what: 'One page with every question, plan and result that needs your decision.',
        steps: [
          'Open **Needs you** in the sidebar. The number is how many are waiting.',
          'Pick one in the list to see all of it: the exact command, the files, the pictures. Answer it there, or open its chat.',
          '**Decided** lists what you allowed, denied and approved.',
          '**Ctrl+Shift+A** jumps to the next chat that waits for you or has finished.',
        ],
        notes: [
          'A label such as **Deletes files** comes from fixed rules in the app, never from the AI. What may be impossible to undo offers only **Allow once**.',
          'Dots on a chat: amber waits for you, pulsing grey is working, blue finished while you were elsewhere.',
        ],
        go: { page: 'needs' },
        words: 'approve review waiting notification dot badge',
      },
      {
        id: 'tasks',
        title: 'See what is running, and stop it',
        what: 'One page with what every AI is doing now, what waits to start, and what finished today.',
        steps: [
          'Press **Tasks** at the top right. While something runs it shows how many are working.',
          'Each chat says what it is on, for how long and how many tools it used. If it needs your OK, answer right there.',
          'Press **Stop** on one, or **Stop everything**.',
          '**Waiting to start** has messages that go when their AI has finished. **Finished today** has the rest.',
        ],
        notes: [
          'Stopping keeps the files as they are at that moment.',
          'A chat that ended with an error stays under Working with **Try again**.',
          'While something runs, Nightport keeps this computer from going to sleep. Its screen can still turn off. **Awake** at the top turns that off and on.',
          'Right-click a quiet chat and choose **Put to sleep** to free its memory. Your next message wakes it.',
        ],
        go: { page: 'tasks' },
        words: 'tasks running working status stop cancel queue activity error stuck awake sleep memory ram computer',
      },
    ],
  },
  {
    id: 'together',
    title: 'Several AIs together',
    topics: [
      {
        id: 'which-one',
        title: 'Huddle, team or crew?',
        what: 'Four ways to use more than one AI. Which one depends on what you want out of it.',
        steps: [
          '**Huddle**: they talk a question through and agree on an answer. For decisions, reviews and plans.',
          '**Team**: one chat leads and gives tasks to the others, who build. For big jobs.',
          "**One chat per AI**: several separate chats on one project at once (the arrow beside **New chat**, then **Team**). They don't talk to each other until you start a huddle or team.",
          '**Crew**: a saved line-up of your model profiles, to add to a folder or a huddle in one go.',
          '**Compare models**: they each do the same task separately, and you keep the best one.',
        ],
        go: { do: 'hivemind' },
        goLabel: 'Set up a team',
        words: 'multi agent multiple models difference group swarm orchestrate hivemind',
      },
      {
        id: 'huddle',
        title: 'Hold a huddle',
        what: "Several AIs discuss a topic in rounds, read each other's answers, and stop when they agree.",
        steps: [
          'Right-click a chat and choose **Huddle**. For a whole folder, right-click the folder instead.',
          'A folder starts with one chat per model family. Press names to change the lineup, including a second chat on the same model. Choose two to six chats.',
          'Pick **Talk it through**, or **Plan, then work** if they should start on the plan afterwards.',
          'Write the topic and press **Enter**. You can write to them while it runs.',
          "Before you start you can cap it at one or three rounds, and have **One disagrees on purpose** test the others' view.",
          '**Where they stand** shows who agrees and the one point still open. **Go with this** or **Leave it** settles it for them.',
          '**Add an AI** (or **Add a chat**, in a folder) under Members brings one more in while it runs.',
          'When the rounds are over, press the **End huddle** button to get the result written up, or keep writing and they go on.',
        ],
        notes: [
          'It runs up to 30 minutes or 8 rounds. **30 more min** appears in the last 5 minutes.',
          'A folder needs at least two chats, and up to six can join.',
          "A huddle's room is gone once Nightport closes. What was said stays in the chats.",
          "An AI that isn't connected can't answer: leave it out.",
        ],
        words: 'discussion debate meeting agree consensus rounds second opinion review group chat',
      },
      {
        id: 'team',
        title: 'Set up a team that builds',
        what: 'One lead assigns work to up to 20 builders. Up to eight build at the same time.',
        steps: [
          'Press the arrow beside **New chat**, choose **Team**, then **Team with a lead**. Or right-click a folder and choose **Set up a team**.',
          'Say what it should finish, pick the project folder, who leads, and what each of the others does: builder, tester, designer, security reviewer or writer.',
          'With **Show me the plan first** the lead writes the list of tasks and waits. Read it over the message box, write to the lead to change it, then press **Start building**.',
          "During an assigned task, Nightport checks routine tool requests against the lead's current permission mode. Builders in Plan or Accept edits keep those restrictions. Answer outstanding requests above the lead's message box or in **Needs you**.",
          "The lead checks each result and sends back what isn't right.",
          "Follow it on the project's **Crew** page: pick the project at the top left, then **Crew**.",
        ],
        notes: [
          "Leads and builders must be Claude, Codex or Gemini chats. Chats on an API key or Ollama can't change files.",
          'After a restart the team waits until you press **Go on**.',
          'Eight AIs at once use your plans quickly. **Stop and ask me** pauses the team once a weekly plan is that full.',
          '**Save for next time** starts your next team the same way.',
        ],
        go: { do: 'hivemind' },
        goLabel: 'Set up a team',
        words: 'lead builder crew tasks parallel agents delegate roles architect',
      },
      {
        id: 'compare',
        title: 'Compare models',
        what: "Give two to four AIs the same task and keep the best result. Each works in its own copy, so your folder isn't touched.",
        steps: [
          'Press the arrow beside **New chat** and choose **Compare**.',
          'Write the task, pick the project and the models, then press **Start**.',
          'Look at what each one changed, side by side, and whether its tests passed. **Suggested** marks the one to look at first.',
          'Press **Keep this one** to merge it into your project, then **Archive the others**.',
        ],
        notes: [
          "The project must use git and have at least one commit. Files you haven't committed aren't seen by the attempts.",
          '**Suggested** follows fixed rules: tests that passed, then the smallest change. Nothing is merged until you say so.',
          '**Add another attempt** gives the same task to one more AI, up to four.',
          'Each attempt uses its own plan. Only Claude, Codex and Gemini can take part.',
        ],
        go: { page: 'compare' },
        words: 'best of parallel attempts versus race benchmark side by side',
      },
      {
        id: 'broadcast',
        title: 'Send one message to several chats',
        what: 'Say something once instead of pasting it into every chat.',
        steps: [
          'Press the arrow beside **New chat** and choose **Broadcast**.',
          'Tick the chats, write the message and press **Send**.',
          'The strip at the bottom shows how many are done. **Stop All** stops them.',
        ],
        go: { do: 'broadcast' },
        words: 'all chats everyone mass message',
      },
      {
        id: 'handoff',
        title: 'Pass work to another AI',
        what: 'Get a second opinion, or let one chat continue what another started.',
        steps: [
          'In a chat, open the menu at the top right and choose **Second opinion**.',
          'Choose **Review the changes** or **Ask a question**, pick a model and press **Ask**.',
          'Read the answer, then send it back into your chat.',
          'When a chat itself wants to pass work on, it shows in **Needs you** under **Work to pass on**. Nothing is sent until you say so.',
        ],
        words: 'second opinion review handoff check another model',
      },
    ],
  },
  {
    id: 'projects',
    title: 'Projects and code',
    topics: [
      {
        id: 'projects',
        title: 'Work in a project',
        what: 'A project is a folder on your computer. Everything about it, from chats to assets, is together on its own pages.',
        steps: [
          'Add one on **Home**: open the project list under the box and choose **Add a project folder...**',
          'Pick the project in the switcher at the top left. The sidebar now shows only that project.',
          '**Overview** shows what waits for you, what each agent does, what changed and the checkpoints you can go back to.',
          '**Crew** shows its chats. Pick a role for each there, and which one leads.',
          'Choose **All projects** to go back.',
        ],
        notes: ["A chat's project is fixed once you have sent the first message."],
        go: { page: 'home' },
        words: 'folder repository repo workspace add project overview crew focus',
      },
      {
        id: 'lead',
        title: 'Let one chat lead a project',
        what: 'You talk to one chat that has the whole picture, and the rest stay out of the way until you want them.',
        steps: [
          'Right-click the project in the sidebar and choose **Pick its lead chat**. Press **Make lead** beside the chat that knows it best.',
          "From then on the project's row opens that chat. The project's name at the top of it goes to the project with all its chats.",
          'With each message you send it, the lead hears in a few lines what the other chats finished since. You see only what you wrote.',
          'Ask it how the project stands. When it needs more, it asks the chat that did the work.',
          '**Needs you** on the row goes straight to the chat that waits for you.',
        ],
        notes: [
          "A team's lead, or the one a workspace was set up with, leads its project by itself until you pick another. A project's only chat does too.",
          'Leading allows a chat nothing new. What needs your OK still does.',
          'A chat on a local model or an API key can lead, but it cannot ask the others by itself.',
          'What a local model writes is not passed on to a lead in the cloud. The lead only hears that there is a new answer.',
        ],
        words: 'lead main chat overview crew coordinator manager arrow sidebar clutter one row',
      },
      {
        id: 'changes',
        title: 'See and commit changes',
        what: 'What the AI changed in your files, line by line.',
        steps: [
          'In a chat, press **Changes** at the right edge.',
          'Press a file to see what changed. **Discard** puts one back. **Side by side** shows the old and the new lines next to each other.',
          'Press the plus on a line to write a comment on it. When you have them all, send them to the chat in one message.',
          'Write a **Commit message**, or press **Draft with Claude**, then **Commit**.',
        ],
        notes: [
          "The project must be a git repository. If it isn't, ask the chat to run `git init`.",
          'Git hooks are skipped for commits made here.',
        ],
        words: 'git diff commit stage discard files changed review comment line side by side',
      },
      {
        id: 'worktree',
        title: 'Let an AI work in its own copy',
        what: 'A worktree chat works on its own branch in its own folder, so your files stay as they are until you merge.',
        steps: [
          'Right-click a chat in the project and choose **New worktree chat here**.',
          'When it has changed something, a bar above the messages says how many files. Press **Review changes** to look.',
          'Commit in **Changes**, then press **Merge into** your branch.',
          "Don't want it? Press **Discard changes**. A checkpoint is saved first, so **Checkpoints** can put the files back.",
        ],
        notes: [
          'It needs a git repository with at least one commit.',
          'A copy starts without installed dependencies. **Link from main repo** in **Changes** uses the ones in your project folder. What the chat changes in them changes there too.',
          'A `nightport.json` in the project can list files a new copy starts with, such as `.env.example`: `{"worktree": {"copyFiles": [".env.example"]}}`. Files that may hold keys are never copied.',
          'With Codex and Gemini, a copy also gets a checkpoint before each of your messages, the last 15. Claude keeps its own.',
          'Checkpoints last until the chat is archived.',
          'If the merge says your branch has new commits, ask the chat to rebase first.',
          'Nothing is pushed to the internet by merging.',
        ],
        words:
          'node_modules dependencies install branch isolated copy parallel merge discard checkpoint restore git worktree',
      },
      {
        id: 'pull-request',
        title: 'Open a pull request',
        what: "Send a chat's branch to GitHub and follow its checks and comments without leaving Nightport.",
        steps: [
          "Install GitHub's `gh` program and run `gh auth login` in a terminal, once.",
          'In a chat that works on its own branch, open **Changes** and press **Open a pull request**.',
          'Check the title and description, then confirm **Push and open pull request**.',
          'Failed checks and comments show there. Tick them and send them to the chat to fix.',
        ],
        notes: ["The project needs a GitHub remote, and the branch can't be your main one."],
        words: 'github pr review ci checks push gh',
      },
      {
        id: 'files',
        title: 'Find what an AI made',
        what: 'Documents, pictures and other files a chat made for you, with a preview.',
        steps: [
          'In a chat, press **Files** at the right edge.',
          'Press a file to look at it. You can copy it, save a copy or open it in its own program.',
          '**Open folder** at the top of the chat opens the folder on your computer.',
        ],
        words: 'artifacts output download documents save where are my files',
      },
      {
        id: 'terminal',
        title: 'Use a terminal under the chat',
        what: "A real shell in the chat's own folder, so you can run a command without leaving Nightport.",
        steps: [
          'In a chat, press **Terminal** at the right edge, or **Ctrl+`**.',
          'Type a command. The arrow beside the plus button starts another shell, such as Command Prompt or Git Bash.',
          'Select some output and press **Add to message** to ask the chat about it. Nothing is sent until you send it.',
          '**Ctrl+`** inside the terminal hides it. What runs in it goes on until you close its tab or Nightport.',
        ],
        notes: [
          'Only you can type in it. Chats, your phone and linked computers have no way in.',
          'Ctrl+C copies when something is selected, and stops the running program otherwise.',
          'It is hidden while recording mode is on.',
        ],
        words: 'shell command line console powershell cmd bash run npm git prompt',
      },
      {
        id: 'device',
        title: 'Test on Android next to the chat',
        what: 'See and control an Android emulator or a phone on USB beside the chat that builds your app.',
        steps: [
          'In a chat, press the phone icon (**Device**) at the right edge.',
          'Pick an emulator and press **Start emulator**, or plug in a phone with USB debugging on.',
          'Press **Show screen**. You can click and type on it.',
          '**Send frame to chat** puts a picture of the screen in your message.',
        ],
        notes: [
          "It needs Google's Android SDK Platform Tools, and the Emulator for emulators. Android Studio installs both.",
        ],
        words: 'emulator phone usb adb apk logcat screenshot mobile app testing',
      },
      {
        id: 'workspace',
        title: 'Set up a project for the kind of work it is',
        what: 'Desktop, mobile, web, backend, games, VR, AI, data and more: Nightport sees what a project is, suggests specialists and gives them what they need to know.',
        steps: [
          "Press **Set up workspace** on the project's **Overview**. It is also in the menu when you right-click the project in the sidebar.",
          'Under **What are you building?**, check the detected project types. You can select several.',
          'Under **Workflow depth**, pick **Quick**, **Studio** or **Studio Pro**. Quick is one chat and uses the least.',
          'Press **Continue to team**. Under **Existing chats**, choose a role for each chat or leave it general.',
          'To add a specialist, open **Add missing specialists (optional)**, tick one and choose which AI it runs on.',
          'Press **Review changes**. Use **Customize** to untick anything you do not want, then press **Apply setup**.',
        ],
        notes: [
          'Nothing changes until you press **Apply setup**. Your messages, files and the roles you wrote yourself stay as they are.',
          'If it makes a team, that team starts with a plan. Nothing is built before you agree to it.',
          'You can also ask Nightport: "set up my shop project for web and backend". It prepares the preview, and you apply it.',
          'It works only in the Nightport window on this computer, not from your phone.',
        ],
        go: { do: 'workspace' },
        goLabel: 'Set up workspace',
        words:
          'development workspaces setup wizard specialists roles stack desktop mobile web saas backend api vr ai data tools convert existing project workflow studio mode',
      },
      {
        id: 'game-studio',
        title: 'Turn a game project into a studio',
        what: 'Give the chats of a game their jobs, add the specialists it lacks, and keep its design written down.',
        steps: [
          'Open **Set up workspace** for the game. An Unreal, Unity, Godot or Roblox project is recognised. Otherwise turn on the game kind yourself.',
          'Press **Continue to team**. Under **Existing chats**, check who does what: gameplay, world, art, sound, review and so on.',
          'Press **Review changes**, then **Customize**. Leave the design notes ticked to get drafts in docs/game: vision, mechanics, art style, budgets, decisions and more.',
          'Press **Apply setup**.',
          "Write what you want to build in the studio lead's chat, and press **Start building** when its plan is right.",
        ],
        notes: [
          'The notes are new files. A note or document you have already is linked, never replaced.',
          'A draft holds only what can be seen in the project. Correct it, or ask the studio lead to go through it with you.',
          'With Unreal, Unity or Godot, the setup can also turn on **Check after every change**.',
          'Only you can say whether it is fun, or comfortable in a headset.',
        ],
        go: { do: 'workspace' },
        goLabel: 'Set up workspace',
        words:
          'game studio convert conversion existing game specialists design document gdd unreal unity godot roblox gameplay artist animator sound',
      },
      {
        id: 'workspace-upgrade',
        title: 'Upgrade a workspace, or only its knowledge',
        what: 'When Nightport has a better setup or better knowledge for a project, you see each change and choose which ones it gets.',
        steps: [
          "**Workspace upgrade available** shows on the project's **Overview**. Press **Review upgrade**. **Upgrade workspace** in the project's right-click menu opens the same.",
          'Open **Review & apply**, then **Customize individual changes** to choose what to update.',
          'For better knowledge alone, press **Clear**, then **Select section** beside **Knowledge pack updates (independent)**.',
          'Press the button at the bottom right, which says how many are selected.',
        ],
        notes: [
          'Each knowledge pack has a version of its own, so one can be updated without touching jobs, notes or the team.',
          'A project keeps the knowledge it has until you agree to newer. A chat that is already going gets the new one with your next message.',
          'Role words you changed yourself are never replaced.',
          '**Remind later** puts it off until there is something newer still.',
        ],
        go: { do: 'workspace' },
        goLabel: 'Open workspace setup',
        words:
          'upgrade update new version knowledge pack packs specialists playbook migrate selective postpone available',
      },
      {
        id: 'workspace-rollback',
        title: 'Take back a workspace setup or upgrade',
        what: 'Each setup and upgrade can be undone, without losing what you did since.',
        steps: [
          "Open **Workspace setup** from the project's right-click menu, then choose **Review & apply** and open **Previous runs (rollback)**.",
          'Press **Roll back** beside the one you want to undo. It first shows what would happen.',
          'Press **Confirm rollback**, then **Roll back** once more.',
        ],
        notes: [
          'Right after applying, **Preview rollback** is on the result itself.',
          'Files you edited, chats you used and work already on the list stay, and the result names them.',
          'A chat the setup made and nobody used is archived, not deleted.',
          'It undoes the setup, not what your AIs built. For that, use the checkpoints of the chat.',
        ],
        go: { do: 'workspace' },
        goLabel: 'Open workspace setup',
        words: 'rollback roll back undo revert restore workspace studio upgrade setup go back',
      },
      {
        id: 'project-checks',
        title: "Run a project's own checks",
        what: 'Type check, lint, tests and build of an app, site or server, with what failed by file and line.',
        steps: [
          "Open **Workspace setup** from the project's right-click menu, then choose **Review & apply** and open **Project checks**.",
          'Press **Preview checks**. It lists what the project has and the exact commands and scripts. Nothing runs yet.',
          'Tick the ones you want and press **Allow and run**.',
          'The result shows here: what passed, what failed and where. **Command and output** has the rest.',
        ],
        notes: [
          'You agree each time. If a script changed after you looked, nothing starts and you look again.',
          'Nightport installs nothing. If packages are missing, it says so, and usually which command to run yourself.',
          'A script can still change files or use the network, so only run projects you trust.',
          'It knows npm, pnpm, Yarn, Bun, Flutter, Dart, Rust, Go, .NET, Python and Gradle. Games have their own **Checks** page.',
        ],
        go: { do: 'workspace' },
        goLabel: 'Open workspace setup',
        words:
          'verify verification test tests lint typecheck type check build npm flutter pytest cargo gradle dotnet run checks failing',
      },
      {
        id: 'game-team',
        title: 'Build a game with a team',
        what: 'A lead that plans, and four that build it: gameplay, the world, a reviewer on another AI, and a playtester.',
        steps: [
          'Press the arrow beside **New chat** and choose **Team**, then pick the folder of your game. It can still be empty.',
          'Turn on **Game project**. With an Unreal, Unity or Godot project in the folder it is on already. The team gets those four jobs, and you can change each one.',
          'Write what you want to be able to play first, such as one room and one thing to do in it. Then create the team.',
          "Read the plan in the lead's chat, and press **Start building** when it is right.",
          'Turn on **Check after every change** under **Checks**, so the engine looks at what they made.',
        ],
        notes: [
          'Your AIs know how to work in Unreal, Unity and Godot, on game feel and on headset speed. The **Games** part of the Skills page lists it.',
          'Only you can say whether it is fun, or comfortable in a headset. Play each build and write what happened: the lead turns it into tasks.',
          'Small game, or a small plan? One chat with the checks goes a long way.',
        ],
        go: { do: 'hivemind' },
        goLabel: 'Set up a team',
        words: 'unreal unity godot game team gameplay level world playtest vr quest prototype',
      },
      {
        id: 'game-checks',
        title: 'Check a game with its own engine',
        what: 'Compile, Blueprints, data validation, tests, heavy models and textures, and packaging for Unreal. The same idea for Unity and Godot, with every error by file and line.',
        steps: [
          'Pick the game at the top left. **Checks** is in its sidebar when Nightport knows its engine.',
          'Press **Run all checks**, or **Run** beside one of them.',
          'If something fails, **Ask a chat to fix it** opens a new chat with the errors ready. You send it.',
          'Turn on **Check after every change** to have each change checked by itself. Errors go back to the chat that made it, up to 3 rounds.',
          'Under **What the work has to show**, look at the pictures and answer what only you can say. A no with a few words goes back to whoever built it.',
        ],
        notes: [
          'It uses the engine on this computer and installs nothing. If Nightport does not find it, press **Choose the program**.',
          'A chat in a game project can run the checks itself: ask it to.',
          'A build that works was not played. Ask for a picture of it running, the speed it holds or a try on a real phone or headset: the chat shows each one, and a team can hand nothing in without them.',
          'The page says who a yes comes from: measured by Nightport, seen by a chat that did not build it, or said by you. What could not be shown here is named, never counted.',
          'Frame times are read from Unreal, Unity, Godot, PresentMon or OVR Metrics Tool files of 10 seconds or more.',
          'Unity has to be closed for that project while its checks run, and Unreal while the code compiles.',
          '**Model and texture sizes** only ever warns. What is heavy depends on whether the game is made for a computer, a phone or a headset.',
          'A Roblox game has checks of its own, which you turn on first: see **Roblox checks**.',
        ],
        words:
          'unreal unity godot game engine compile build blueprint automation test validate package quest vr error verify proof screenshot fps frame rate headset review',
      },
      {
        id: 'roblox-checks',
        title: 'Roblox checks',
        what: "Checks a Roblox game's files with Rojo, luau-lsp, Selene, StyLua and a file check of Nightport's own. It doesn't open or play the game in Roblox Studio.",
        steps: [
          'Pick the game at the top left, then **Checks** in its sidebar. The folder needs a Rojo project (default.project.json).',
          'Press **Look at the game**. You see its id, place and stage, what is unknown and what is in the way. Nothing in its folder is changed.',
          'Answer what it asks, if anything, and press **Turn on Roblox checks**.',
          'Press **Run all checks**.',
          "To give this project's chats notes on making Roblox games: under **Roblox knowledge** press **See what it adds**, then the button that adds the missing files. Click a note to read it there.",
          '**Turn off Roblox checks** ends it. The game stays as it is, and Nightport remembers its id.',
        ],
        notes: [
          'It is off for every project until you turn it on for that one.',
          'A pass means the files read well. Play it in Roblox Studio yourself: under **What only playing it shows** is what Nightport can not check.',
          '**Needs something first** lists checks that did not run, such as one whose tool or settings file is missing. They count as nothing, not as a pass.',
          'Nightport installs none of the tools and never runs one that came with the project.',
          "The knowledge goes into knowledge/agent and docs/briefs in the game's folder. A note that is there already is never replaced. Once the checks are on, the Brain leaves out your own knowledge/human folder and your rules in that project, and the Roblox notes until you say yes to them. Turning the checks off takes the Roblox notes out again and your own stay out. No file is removed.",
          'If the folder or the marker with the game id changes, the checks stop and earlier results no longer count. Put it back, or look at the game and turn it on again.',
          "A chat that works on its own copy may not have the marker there. Then Rojo can't put the place together in that copy, and the result says so.",
        ],
        words:
          'roblox rojo luau selene stylua weldbox studio adopt marker game id place check lint types enable turn on knowledge notes pack brain',
      },
      {
        id: 'ship',
        title: 'Checklists for shipping an app or game',
        what: 'A checklist for the app stores or Steam that you tick off yourself.',
        steps: [
          'Open **Settings**, **Tools and MCP**, **Project profiles**.',
          'Pick the project, then **Mobile app** or **Game / Steam**.',
          'Pick that project at the top left. **Ship / Store** is now in its sidebar.',
          '**Help with this** beside a step opens a new chat with the question ready. You send it.',
        ],
        go: { settings: 'project-profiles' },
        words: 'release publish store steam app store google play launch checklist profile',
      },
    ],
  },
  {
    id: 'knowledge',
    title: 'What the AIs know',
    topics: [
      {
        id: 'about-me',
        title: 'Tell every AI about you',
        what: 'Write who you are and how you like to work once. Every chat starts with it.',
        steps: [
          'Open **Settings**, **Memory and vault**.',
          'Press **Edit about me** for who you are, or **Edit my rules** for what they must always or never do.',
          'Press **Edit**, write in plain words, and **Save**.',
        ],
        notes: [
          "Changes reach new chats. It is sent to the AI you chat with, so leave out what you don't want to share.",
        ],
        go: { settings: 'settings-folder' },
        words: 'memory instructions rules preferences personalize custom claude.md',
      },
      {
        id: 'notes',
        title: 'What your AIs remember',
        what: 'Short facts and rules that every new chat in a project starts with.',
        steps: [
          'Press **Ctrl+K** and choose **Notes**.',
          'Write one in the box, choose whether it is for one project or every project, and press **Remember it**.',
          "Chats can suggest notes too. They wait at the top until you press **Remember**, **For every project** or **Don't remember**.",
          '**Forget** takes one back out. New chats stop starting with it.',
          'Right-click a chat and choose **Save what it learned as a note** to keep its lesson.',
        ],
        go: { page: 'notes' },
        words: 'remember facts decisions memory approve knowledge',
      },
      {
        id: 'skills',
        title: 'Teach them how you want something done',
        what: 'A skill is a set of instructions for one kind of task, such as writing release notes your way.',
        steps: [
          'Open **Skills** in the sidebar and press **New skill**.',
          'Name it and say when a model should use it.',
          'Describe what you want and press **Draft with AI**, or press **Start blank** and write it yourself.',
          'Press **Make this skill**. To change it later, describe the change and press **Draft change**.',
        ],
        notes: [
          'Nightport comes with 35 skills, such as **Plan first**, **Fix a bug** and **Review my changes**. The Skills page shows what each one does.',
          'Not sure which one runs? **Try a request** on the Skills page shows it, for free.',
          'You rarely have to pick one: ask for what you want, and your AI uses the skill that fits. To be sure, type / and its name, or press one under **Start with a skill** in a new chat.',
          '**Always ready** tells every new chat about a skill. **When it fits** costs nothing until a task asks for it. **Off** means never on its own.',
        ],
        go: { page: 'skills' },
        words: 'instructions template workflow prompt library recipe teach',
      },
      {
        id: 'brain',
        title: 'Look around in the Brain',
        what: 'A 3D map of your projects, chats, notes and the files AIs changed, and how they connect.',
        steps: [
          'Open **Brain** in the sidebar. Drag to turn it and scroll to zoom.',
          'Press a dot to see what it is, and open it from its card.',
          'Press **/** to find a project, chat or note.',
          'The panel on the left chooses what is shown. **[** hides it.',
          '**Timeline** plays back how it grew.',
          '**What your AIs remember** opens the facts and rules every new chat starts with.',
          '**Knowledge** opens the built-in guides: pick a kind of work and a topic, or search them all.',
        ],
        notes: [
          'Close up, you can press a single file to see its last change or attach it to a chat.',
          'The question bar in the Brain only shows with a Claude API key.',
          'It needs 3D graphics (WebGL). Everything else works without it.',
        ],
        go: { page: 'city' },
        words: 'graph map 3d visualize connections nodes dots timeline knowledge guides topics development',
      },
      {
        id: 'folder',
        title: 'Where your chats and files are kept',
        what: 'Everything is on your own computer, in a folder you can open.',
        steps: [
          'Open **Settings**, **Memory and vault**, and press **Open folder**.',
          'Each chat has its own folder with its transcript, its notes and what it made.',
          'For a copy of the database, open **Storage and backup** and press **Back up now**.',
        ],
        notes: ['There is no restore button yet: keep the copy, and ask for help on Discord if you need it back.'],
        go: { settings: 'settings-folder' },
        words: 'data location backup export vault obsidian transcripts',
      },
      {
        id: 'storage',
        title: 'Free up disk space',
        what: 'A chat that worked in its own copy of a project keeps the whole copy until you clean it up.',
        steps: [
          'Open **Settings**, **Storage and backup**. Each copy shows its size and whether its work is merged.',
          'Press **Clean up** on a finished one, or **Clean up all** when there are several.',
        ],
        notes: [
          'Only a copy with nothing unsaved, everything merged and a quiet day behind it can go. Its chat moves to Archived with all its messages.',
        ],
        go: { settings: 'settings-copies' },
        words: 'disk space storage clean worktree copy delete room full',
      },
    ],
  },
  {
    id: 'tools',
    title: 'Tools and making things',
    topics: [
      {
        id: 'tool-servers',
        title: 'Connect other apps (MCP)',
        what: 'Tool servers let your chats use other services: GitHub, Notion, Blender, Unity, Cloudflare and many more.',
        steps: [
          'Open **Settings**, **Tools and MCP**, and find **Plugins**.',
          'Search for the app and press **Set up**.',
          'Add its key, or press **Sign in in browser**.',
          'Press **Test the server**. It says how many tools it offers.',
          'Choose which chats may use it, then press **Add server**.',
        ],
        notes: [
          'Not in the list? Press **Add a tool server** and paste the setup text from its own page.',
          'You can also ask in Ask Nightport: "Set up Cloudflare for me".',
          'If it says **Session expired**, open its menu and choose **Sign in again**.',
          'After a test, its row says about how many tokens its list of tools takes. Switch off the ones you rarely use.',
        ],
        go: { settings: 'mcp-servers' },
        words: 'mcp plugin integration connector github notion blender unity server oauth tools',
      },
      {
        id: 'browser',
        title: 'Let chats use your browser',
        what: 'A chat can read pages and fill things in, in your own Chrome, Edge or Brave, in its own group of tabs.',
        steps: [
          'Open **Settings**, **Browser**, and turn on **Let chats use my browser**.',
          'In your browser, open the extensions page, turn on **Developer mode** and press **Load unpacked**. Pick the folder Nightport shows.',
          'In Nightport press **Copy code**. Click the Nightport extension in the browser and paste it, then press **Pair**.',
          'Ask any chat to look something up in your browser.',
          'To show a chat one part of a web page, open the page in a Nightport tab, choose **Pick element from browser** in the menu at the top right of the chat, and click it in the browser.',
          'To ask about a page you have open, click the Nightport extension on it, write your question and press Ask. The answer shows there and stays in the chat.',
        ],
        notes: [
          'The extension reads the page you are on only when you press Ask. You can pick just a part of it, or add a picture.',
          'Its Watch tab shows the tabs chats have open and what they did, and its switch stops them at once. Its Sites tab shows where they may click without asking.',
          'It asks before it opens a site, clicks or types, unless you listed the site under **Sites it may use without asking**.',
          'Mail, banks and sign-in pages ask even when listed. In a chat on **Auto**, your first yes covers every page, those too, until the chat closes.',
        ],
        go: { settings: 'browser-settings' },
        words:
          'chrome edge brave extension web automation click pair website page explain summarize pick element design',
      },
      {
        id: 'images',
        title: 'Make images',
        what: 'Ask for a picture in any chat, or type /image and describe it.',
        steps: [
          'Open **Settings**, **Images and local AI**.',
          'Paste a Gemini key and press **Save key**. The key needs billing turned on.',
          'Or choose your ComfyUI folder to make pictures on your own computer.',
          'In a chat, type **/image** and what you want. The picture is saved with the chat.',
        ],
        notes: ['**Images a day** stops surprises on the bill.'],
        go: { settings: 'settings-images' },
        words: 'picture generate art comfyui gemini draw photo logo',
      },
      {
        id: 'assets',
        title: 'Find shared assets, models, images, sounds and videos',
        what: "Everything in your projects' assets folders, with what uses each file, and packs you can copy from.",
        steps: [
          'Open **Assets** in the sidebar.',
          '**In my projects** shows what your projects have. Press one to see its size, its project and the files that name it.',
          'From there you can see it large, make another like it, copy it to another project or show it in its folder.',
          'Choose **Save to Shared** to copy one file to the **assets** folder of your Nightport folder, for all local chats. The original stays put. For a scan with separate textures, use **Shared** then **Open shared folder** and copy the complete folder there. Press **Look again**.',
          'Choose **Videos** to find clips. Use **Show in folder** to play them. Copy shared files to your project before editing.',
          'In **My packs**, install a .zip pack and copy its files into a project.',
        ],
        notes: ["The Official Cloud isn't open yet.", '3D previews work for .glb files.'],
        go: { page: 'artwork' },
        words: '3d model glb texture audio sound pack vault store game video shared files scans',
      },
      {
        id: 'create',
        title: 'Make pictures, 3D models and sounds',
        what: 'Describe what you need. A chat makes a picture; Tripo3D, Meshy or ElevenLabs makes a model or a sound.',
        steps: [
          'Open **Assets**, then **Make**, and choose **Picture**, **3D model** or **Sound**.',
          'For a picture, write it, choose the project and press **Open a chat with this**.',
          'For a model or a sound, press the service you use at the top and paste its API key.',
          'Describe what you want, choose the detail and where to save it, and press **Queue for approval**.',
          'Press **Approve and run**. Nothing is sent or charged before that.',
        ],
        notes: ['The service bills you, not Nightport. **Daily cap** limits what a day can cost.'],
        go: { page: 'create' },
        words: 'tripo meshy elevenlabs generate model sound effect game asset',
      },
      {
        id: 'reminders',
        title: 'Reminders and schedules',
        what: 'A reminder writes to a chat once, later. A schedule repeats a job every day, weekday, week or month.',
        steps: [
          'Open **Schedules** in the sidebar.',
          'Write when and what in the box: "every Monday at 9:00, build the app and tell me what broke", or "in 20 minutes, check the build". Press **Add**.',
          'Check the form it fills in, then press **Make schedule** or **Set reminder**.',
          'In the list, **Run now** starts one at once and the switch pauses it.',
          'Or just say it in a chat: "remind yourself in 20 minutes to check the build".',
        ],
        notes: [
          'They only run while Nightport is open. Missed ones run when you open it again.',
          "A schedule a chat asked for doesn't run until you press **Accept**.",
          'The box is read on this PC, so writing in it uses none of your plan.',
        ],
        go: { page: 'reminders' },
        words: 'timer cron automate repeat daily later alarm routine',
      },
    ],
  },
  {
    id: 'anywhere',
    title: 'Quick access and your phone',
    topics: [
      {
        id: 'ask-nightport',
        title: 'Ask Nightport',
        what: 'The helper at the top of the window. It sets things up in Nightport, hands work to the right chat, and explains how to do something.',
        steps: [
          'Press **Ctrl+J**, or the box at the top middle.',
          'Say what you want: "Make a folder called Harbor with a Claude and a Codex chat in it", or "How do I pair my phone?"',
          'When it wants to change a setting or run something, a card asks you first.',
        ],
        notes: [
          'It needs one connected AI. Pick which at the top of its panel.',
          "It can't delete anything, and it never sees or types your keys.",
        ],
        go: { do: 'assistant' },
        words: 'assistant helper bot do it for me question support',
      },
      {
        id: 'quick-ask',
        title: 'Ask from any program',
        what: 'A small window over whatever you are doing, with a screenshot if you want.',
        steps: [
          'Press **Ctrl+Alt+Space** anywhere on your computer.',
          'Write your question. **Part of the screen** adds a picture you cut out, and **Paste** adds what you copied, words or a picture.',
          'Press **Enter**. **Answer here** shows the answer in the small window, **Open in a chat** takes you to Nightport.',
        ],
        notes: ['Change the shortcut in Settings, **Voice and Quick Ask**.'],
        go: { settings: 'settings-quickask' },
        words: 'overlay hotkey global shortcut screenshot snip anywhere',
      },
      {
        id: 'phone',
        title: 'Use your chats from your phone',
        what: 'Follow and answer your chats from the Nightport phone app while your computer does the work.',
        steps: [
          'Open **Settings**, **Devices and phone**.',
          'Turn on **Let the Nightport phone app connect**.',
          'Press **Pair a phone**, then **Show pairing code**.',
          'Scan the code in the phone app. It works once, for 10 minutes.',
        ],
        notes: [
          'Your computer must be on with Nightport open, and the phone on the same network or your Tailscale.',
          "Can't scan it? Press **Copy link**, send it to yourself and paste it in the phone app.",
          "The downloads page on Nightport's website says whether the app is out for your phone.",
          "If it can't connect, check that the firewall lets Nightport use port 47821.",
        ],
        go: { settings: 'settings-phone' },
        words: 'mobile android iphone ios pair qr code remote link tailscale',
      },
    ],
  },
  {
    id: 'yours',
    title: 'Plans, privacy and settings',
    topics: [
      {
        id: 'usage',
        title: 'See how much you have used',
        what: 'How much of each plan is left, and what your API keys cost.',
        steps: [
          "The bottom right of the window shows your plan's use. Press it for the details and when it resets.",
          'For every account in one place, press **Ctrl+K** and choose **Usage**. **Check now** asks each AI again.',
          '**Tokens by model** shows what was read, read again and written, today, in the last 7 days or this month.',
          'Under **When a plan runs out in a chat**, pick **Ask me** or **Go on by itself**.',
          'With a Claude API key, that page also has **Monthly cap in dollars**.',
        ],
        go: { page: 'usage' },
        words: 'tokens cost limit reset weekly session 5 hours money bill spend',
      },
      {
        id: 'limits',
        title: 'Set a limit for a project',
        what: 'Stop one project from using up your whole plan.',
        steps: [
          'Open **Settings**, **Model profiles**, and press **Usage limits**.',
          'Press **Set a limit** beside the project.',
          'Choose at how many percent it stops, counted over what time, and what happens then.',
          'Press **Save limit**. **Resume project** lets it go on.',
        ],
        go: { page: 'orchestrator' },
        words: 'budget cap pause quota spend percent',
      },
      {
        id: 'recording',
        title: 'Hide names when you share your screen',
        what: 'Recording mode swaps project names, paths and accounts for made-up ones on the screen.',
        steps: [
          'Press **Rec** at the top right. It turns into **Recording mode**.',
          'Take your screenshot or record with your own program.',
          'Press **Recording mode** to turn it off.',
        ],
        notes: ["It doesn't record anything itself, and it can't hide what a model writes or a command prints."],
        go: { settings: 'settings-recording' },
        words: 'rec screenshot stream privacy blur video demo',
      },
      {
        id: 'privacy',
        title: 'What leaves your computer',
        what: "Your chats, keys and notes stay on this computer. What you send to an AI goes to that AI's maker.",
        steps: [
          "A message, the files you attach and the files the AI reads go to that AI's maker. A model on your own computer keeps them there.",
          'About me and your rules go along with every chat.',
          "To keep folders away from models, open **Settings**, **Memory and vault**, and fill in **Folders models can't see**.",
          'To block more kinds of files, open **Recording and privacy**, **Advanced**, **Deny rules**.',
        ],
        go: { settings: 'settings-safety' },
        words: 'security data secret keys telemetry private safe env',
      },
      {
        id: 'look',
        title: 'Change how it looks',
        what: 'Seven dark themes and a tighter layout.',
        steps: [
          'Open **Settings**, **Appearance**.',
          'Press a theme. For smaller spacing, pick **Compact** under **Layout**.',
        ],
        notes: ['There is no light theme.'],
        go: { settings: 'settings-appearance' },
        words: 'theme dark light color compact density appearance',
      },
      {
        id: 'updates',
        title: 'Update Nightport',
        what: 'Nightport looks for updates by itself and tells you at the top right.',
        steps: [
          'Press **Update ready**, or open **Settings**, **About and updates**, and press **Check now**.',
          'Press **Restart to update**. Your chats and settings stay.',
          'Turn on **Install updates when I quit** to never think about it.',
        ],
        notes: ['Windows may ask for permission. Its question can be behind the window.'],
        go: { settings: 'settings-updates' },
        words: 'version upgrade new release install changelog',
      },
      {
        id: 'shortcuts',
        title: 'Keyboard shortcuts',
        what: 'Every key that does something, by where it works.',
        steps: SHORTCUTS.flatMap((g) => g.keys.map((k) => `**${k.keys}**: ${k.does} (${g.title.toLowerCase()}).`)),
        words: 'keys hotkeys keyboard keybindings rebind change customize',
      },
    ],
  },
  {
    id: 'trouble',
    title: 'When something is wrong',
    topics: [
      {
        id: 'not-signed-in',
        title: "It says an AI isn't installed or signed in",
        what: "Nightport uses the maker's own program. It has to be installed and signed in on this computer.",
        steps: [
          'Open **Settings**, **AIs and accounts**, and press **Check all**.',
          'Claude or Codex: press **Sign in again** and finish in the browser.',
          'Gemini: run `agy` in a terminal and sign in there.',
          'Just installed one? Close Nightport and open it again, so it finds the program.',
        ],
        go: { settings: 'settings-claude-accounts' },
        words: 'error login expired not found path sign in again',
      },
      {
        id: 'out-of-usage',
        title: 'A chat stopped because the plan is used up',
        what: 'Claude, ChatGPT and Gemini plans have limits that come back after some hours or days.',
        steps: [
          'The card under the last message says when the plan is back.',
          'Press **Go on when it is back** and the chat carries on by itself. Nightport has to be open then.',
          'To carry on now, press **Go on with** and the name of another AI. It reads a recap first.',
          'A lower **Effort** or a smaller model makes the plan last longer.',
        ],
        notes: ['To have every chat wait by itself, open **Usage** and pick **Go on by itself**.'],
        go: { page: 'usage' },
        words: 'limit reached rate limit quota exceeded weekly paused out of tokens',
      },
      {
        id: 'cant-see-files',
        title: "The AI can't see or change my files",
        what: 'It depends on what kind of chat it is and where it works.',
        steps: [
          'Check the project at the top of the chat. A chat with no project has no folder of yours to look in.',
          "On an API key or Ollama profile, press the project button in the message box and choose **Allow reading**. Those chats can't change files.",
          'To have files changed, use a Claude, Codex or Gemini chat.',
          "Codex on **Ask first** can't write outside its folders. Choose **Auto** if you trust it with the job.",
        ],
        words: 'access denied read only permission project folder blocked',
      },
      {
        id: 'get-help',
        title: 'Get help or report a problem',
        what: "If this guide doesn't answer it, a person can.",
        steps: [
          'Ask **Ask Nightport** first (**Ctrl+J**): it knows this guide.',
          'Open **Settings**, **About and updates**, **Diagnostics**, and press **Copy debug bundle**.',
          'Press **Support page** below it, write to us from there and paste it.',
        ],
        go: { settings: 'settings-about' },
        words: 'support contact bug crash discord email broken',
      },
    ],
  },
];

export const GUIDE_TOPICS: GuideTopic[] = GUIDE.flatMap((g) => g.topics);

/** Without the ** and ` marks, for plain text. */
export const plainGuide = (s: string): string => s.replace(/\*\*|`/g, '');

const SKIP = new Set(
  'a an the i my me you your to of in on for and or is are it its do does how what where when why can could with this that be have has get'.split(
    ' ',
  ),
);

/** The topics that fit what someone typed, best first. An empty question finds nothing. */
export function searchGuide(query: string, most = 12): GuideTopic[] {
  const all = query
    .toLowerCase()
    .split(/[^\p{L}\p{N}/@.+-]+/u)
    .filter(Boolean);
  const words = all.filter((w) => !SKIP.has(w));
  if (!words.length) return [];
  return GUIDE_TOPICS.map((t) => {
    const title = t.title.toLowerCase();
    const near = `${t.id} ${t.words} ${t.what}`.toLowerCase();
    const body = plainGuide([...t.steps, ...(t.notes ?? [])].join(' ')).toLowerCase();
    let score = 0;
    let hits = 0;
    for (const word of words) {
      // "phones" finds "phone", "pairing" finds "pair".
      const w = word.length > 4 ? word.replace(/(ing|es|s)$/, '') : word;
      const s = title.includes(w) ? 6 : near.includes(w) ? 3 : body.includes(w) ? 1 : 0;
      if (s) hits++;
      score += s;
    }
    return { t, hits, score };
  })
    .filter((r) => r.hits >= Math.ceil(words.length / 2))
    .sort((a, b) => b.hits - a.hits || b.score - a.score)
    .slice(0, most)
    .map((r) => r.t);
}

/** One topic as plain text, for the assistant. */
export function guideText(t: GuideTopic): string {
  return [
    `${t.title} (topic ${t.id})${t.go ? '' : ' [no page of its own to open]'}`,
    plainGuide(t.what),
    ...t.steps.map((s, i) => `${i + 1}. ${plainGuide(s)}`),
    ...(t.notes ?? []).map((n) => `Note: ${plainGuide(n)}`),
  ].join('\n');
}
