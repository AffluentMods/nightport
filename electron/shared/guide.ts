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
        | 'tasks'
        | 'orchestrator'
        | 'search'
        | 'compare'
        | 'team'
        | 'getStarted'
        | 'archived'
        | 'projects'
        | 'library';
    }
  /** Settings, at an element's id (src/settings/catalog.ts knows its page). */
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
      { keys: 'Ctrl+K', does: 'Find a chat, a setting, a file or a command' },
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
    title: 'On the map of your work',
    keys: [
      { keys: '/', does: 'Search the map' },
      { keys: 'F', does: 'Show the whole map again' },
      { keys: 'B', does: 'Show what connects your projects' },
      { keys: '[', does: 'Hide or show the left panel' },
      { keys: 'Esc', does: 'Let go of what is selected' },
    ],
  },
  {
    title: 'From any program',
    keys: [
      {
        keys: 'Ctrl+Alt+Space',
        does: 'Ask a quick question. You can pick other keys in Settings, Extra tools',
      },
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
        what: 'A chat is a conversation with one AI. It can answer a question, or work on the files in a folder of yours.',
        steps: [
          'Open **Home** and write what you want in the box **What do you want done?**',
          'Under the box, pick the folder it is about, or **No project** for a plain question. **Add a folder...** in the same list adds one from your computer.',
          'Beside it, pick which AI answers and what it may do by itself, then press **Start**.',
          'Watch it work. When it needs your yes, a card says what it wants to do. Press the button that says it, or **No, and say why**.',
        ],
        notes: [
          'You need one AI connected first: see Connect Claude, ChatGPT or Gemini. No account? See Pay less, or use a free AI.',
          'If Nightport is new on this computer, a new Claude chat starts on **Asks first**. ChatGPT and Gemini can not ask before each step: the same list says what they do instead. If you had Nightport before 2.0, new chats start on **Auto** as before, and go ahead without asking.',
          'To change how new chats start, open **Settings**, **Common**, and press **Change** beside **What AIs may do**.',
        ],
        go: { page: 'home' },
        words: 'begin new conversation prompt how do i use start message question tutorial',
      },
      {
        id: 'connect-ai',
        title: 'Connect Claude, ChatGPT or Gemini',
        what: 'Nightport uses the account you already have with an AI company. One is enough to begin.',
        steps: [
          'Open **Settings**, then **Your AIs**.',
          'Press **Sign in** beside Claude, ChatGPT or Gemini. Your browser opens the sign-in page.',
          'Sign in there and come back. Nightport sees it by itself. Your password is never typed in Nightport.',
          'Nightport says hello to the AI to see that it answers. Then it says **Ready**, and you can pick it on Home.',
        ],
        notes: [
          "Each one works through a free program from its maker. If that program is not on this computer yet, the popup shows the steps: copy one line, run it, come back and press **I installed it, check again**. **Open the page** takes you to the maker's page.",
          'Claude and ChatGPT use the plan you pay for. Gemini uses your Google account.',
          'To use two accounts of the same AI (work and personal), press **Sign in** beside **Add another AI or account**.',
          'For the questions from the first start once more, press **Start** beside **Set up again**. Nothing you have is changed.',
        ],
        go: { settings: 'settings-claude-accounts' },
        words:
          'login sign in account subscription plan max pro plus openai codex anthropic google antigravity install cli not signed in',
      },
      {
        id: 'api-keys',
        title: 'Use an API key or your own server',
        what: 'An API key is a long password from an AI company that lets an app use its AI. You pay that company for what you use, without a monthly plan. An AI server you run yourself works too.',
        steps: [
          'Open **Settings**, **Your AIs**, and press **Add** beside **Add a key or your own server**.',
          'Say whose key it is, such as Anthropic, OpenAI, Gemini or OpenRouter, or give the address of your own server.',
          'Paste the key and press **Test and save**. Then pick a model and press **Use this model**.',
          'It now shows up wherever you choose who answers.',
        ],
        notes: [
          'Keys are encrypted on this computer and never shown again.',
          "A chat on a key can't see your files until you press **Project: off** under its message box and choose **Allow reading**. It can read, never change.",
          'To give it a name, a color and words it always gets, see Make your own version of an AI.',
          'For a free AI on this computer, see Pay less, or use a free AI.',
        ],
        go: { settings: 'settings-keys' },
        words:
          'openrouter lm studio ollama offline free model byok connection profile own version anthropic openai gemini key base url',
      },
      {
        id: 'own-version',
        title: 'Make your own version of an AI',
        what: 'The same AI with a name you choose, how hard it thinks, and what it should always do. For example "Careful reviewer".',
        steps: [
          'Open **Settings**, **Your AIs**, and press **Make one** under **Your own versions**.',
          'Give it a name and say what it is based on: an AI you are signed in to, the free one, or your own key.',
          'Choose how hard it thinks, write what it should always do, and press **Save**.',
          'Pick it by its name for a new chat on Home, or under the message box of any chat.',
        ],
        notes: [
          'What you write describes the job. What the AI may do stays the setting of each chat.',
          'A team, somebody who joins a talk later and **Try it side by side** take the AI itself, or a version on a key.',
        ],
        go: { settings: 'settings-profiles' },
        words: 'custom persona instructions system prompt reviewer fast deep effort name color assistant gem gpt',
      },
      {
        id: 'free-ai',
        title: 'Pay less, or use a free AI',
        what: 'A free AI can run on this computer. It needs no account and works with no internet, and what you write stays here. It is good for questions and writing, and weaker than the paid ones on big jobs.',
        steps: [
          'Open **Settings**, **Your AIs**, and press **Set up** beside **An AI on this computer**.',
          'Pick **Small and quick** or **Larger and better**. Each says how big the download is and whether it fits this computer.',
          'Press **Download and set up** and wait until it is ready.',
          'On **Home**, pick **Private AI** where you choose the AI, and ask.',
        ],
        notes: [
          'It can read a project once you press **Project: off** under the message box and choose **Allow reading**. It never changes a file.',
          "To make a plan you pay for last longer, press the AI's name under the message box and pick **Quick**.",
          '**Settings**, **Plans and usage** shows what is left of each plan and what your keys cost.',
        ],
        go: { settings: 'settings-models' },
        words: 'cheap cheaper money save cost free local private offline ollama llama gemma no account price effort',
      },
      {
        id: 'get-started',
        title: 'Practice on made-up files',
        what: 'Your first change, in about a minute: ask for it, look at it, say yes, and take it back. No AI is needed and nothing of yours is touched.',
        steps: [
          'Open **Help** and press **Practice again**. Before your first chat, Home has **Practice with made-up files** too.',
          'A request is written for you. Press **Send**, or change the words first.',
          'Look at the page before and after, then press **Keep changes**.',
          'Press **Undo** to take it back, as you can with a real one.',
        ],
        notes: ['The page is a small file made for this. It is deleted when you finish.'],
        go: { page: 'getStarted' },
        words: 'onboarding wizard setup practice try example first change learn beginner',
      },
      {
        id: 'around',
        title: 'Find your way around',
        what: 'Where everything is, and how to find what you can not see.',
        steps: [
          'The sidebar on the left has your pages at the top and your chats below. It is the same on every page.',
          '**More** at the bottom of the sidebar shows the rest: Team up, Schedules, Files and media, and a few buttons at the top of the window. **Show less** puts them away again. Nothing is switched off by it.',
          'The box at the top finds any chat, page or setting: press it or **Ctrl+K** and type what you want.',
          '**Ask** at the end of that box (**Ctrl+J**) opens Ask Nightport. Say what you want done, or ask how something works.',
          '**Projects** lists your folders. Press one to see everything about it on one page.',
          '**Help** at the bottom of the sidebar has this guide and the tour. **Ctrl+/** shows every key.',
        ],
        go: { do: 'tour' },
        goLabel: 'Take the tour',
        words:
          'interface layout menu navigation sidebar tour palette lost where is simple view more missing button hidden',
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
        what: 'Choose how much a chat does by itself, and what it asks you first. The choices are not the same for every AI.',
        steps: [
          "Under the message box, press the button beside the AI's name. It says what this chat may do now, such as **Asks first**.",
          'Claude: **Asks first** shows each change and command and waits for your yes. **Asks when it matters** changes files by itself and asks before commands. **Looks only** reads and explains, and changes nothing.',
          'ChatGPT: **Stays in the folder** changes files and runs commands without asking. **Looks only** changes nothing.',
          'Gemini: **Works without asking** is the only one. Use Claude if you want to say yes to every step.',
          'When Claude asks, a card says what it wants, whether it can be undone and why it asks. Press the button that says what will happen, or **No, and say why**.',
          'Tired of the same question? Open **Do not ask for this again** on the card and press **Allow for this chat**.',
        ],
        notes: [
          'How new chats start is in **Settings**, **Common**, **What AIs may do**. **Auto** there lets an AI go on without asking, as **Auto** in a chat does.',
          "ChatGPT can write in the folder your project is in, other projects there too, in the chat's own folder and in temporary folders. Writing anywhere else fails. On Windows its commands can still delete your files outside those folders.",
          'On **Looks only**, ChatGPT changes and deletes nothing. On Windows it has no command line there and reads files and git through Nightport, which needs Node.js. Files with secrets stay closed to it then.',
          'Gemini deletes without asking too. It asks only before it writes a file outside the folder your project is in.',
          'The free AI and an AI on a key only read and answer.',
          'Claude and Gemini are told to leave files with passwords and keys alone, such as .env. ChatGPT can still read them, except on **Looks only** on Windows, and so can a command an AI runs. Keep such files outside the folder.',
          'A scheduled job that asks waits at its card until you answer, and **Needs you** lists it. While it waits, its next run waits too.',
          '**Exact levels** in the same list has the names from before 2.0. It shows once you pressed **More** at the bottom of the sidebar. On **Auto**, Claude works without asking, except once per chat before it uses your browser, a phone on USB or a tool you added. On **Full auto** it asks only for the phone, and before it deletes, publishes, pays or sends a file, and on mail, money and sign-in pages. ChatGPT and Gemini run their own commands without any of these questions, deletes included.',
          'Nightport goes by what a command says. It can miss what a script does inside, so let an AI work by itself only on what you could undo.',
          'What you allowed for good is listed in **Settings**, **Privacy**, under **Always allowed**. You can end it there.',
        ],
        words:
          'auto full auto ask first asks first works by itself approve allow always allow deny sandbox safe permission mode plan accept edits looks only',
      },
      {
        id: 'writing',
        title: 'Write, attach and dictate',
        what: 'What the message box can do.',
        steps: [
          '**Enter** sends and **Shift+Enter** starts a new line. The up arrow in an empty box brings back your last message.',
          'Press **Add** for a file or picture, a piece of your screen, another chat or a skill. You can also paste, or drop files on the chat. Up to 30 files a message, 20 MB each.',
          'Type **@** to link a file or another chat, and **/** for commands.',
          'Press the microphone or **Ctrl+Shift+Space** to speak instead of typing.',
        ],
        notes: [
          'To speak without the internet, open **Settings**, **Extra tools**, and press **Download** beside **Speak instead of typing**. Under **More** there you can choose a speech server instead.',
          '**Memory** under the box shows how full the chat is. When it fills up, press it and then **Shorten it now**. A Claude chat goes on from a short summary. With other AIs, a request for a summary is put in your message box: send it, and take the answer to a new chat.',
        ],
        go: { settings: 'settings-voice' },
        goLabel: 'Set up dictation',
        words:
          'microphone voice speech attach upload image screenshot file mention slash command composer context full compact sum up summary shorten memory',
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
        title: 'Change the AI, or how hard it thinks',
        what: 'Use a strong AI for a hard job and a quick one for the rest. You can change it in the middle of a chat.',
        steps: [
          "Under the message box, press the AI's name.",
          'Pick another AI to go on with that one. In a chat with messages, Nightport first says how much the new one has to read. Press **Switch to** and its name.',
          'Under **How hard should it think?**, pick **Quick**, **Normal** or **Deep**. Deep takes longer and uses more of your plan.',
          '**More models** lists the exact versions of the AI that answers.',
        ],
        notes: ['The new AI reads what was said so far with your next message. You can go back the same way.'],
        words:
          'opus sonnet gpt gemini smarter faster thinking switch provider ultracode ultra model effort another ai who answers',
      },
      {
        id: 'edit-retry',
        title: 'Edit, retry or undo',
        what: 'Go back when an answer went the wrong way.',
        steps: [
          'Point at your message, press **Edit**, change it and press **Send**. Messages after it are removed, but files stay as they are.',
          '**Try again** under an answer asks for a new one.',
          'To put files back, open the menu at the top right of the chat (three dots) and choose **Undo to an earlier point**. Pick a point and press **Undo to here**.',
          'For a single file, press **Changes** at the top right, then **Undo** beside the file.',
        ],
        notes: [
          'In a Claude chat, **Rewind files to here** on your message puts the files back as they were at that message.',
          'How your files are now is saved as a point first, so you can come forward again.',
        ],
        words: 'redo revert rollback mistake undo regenerate rewind',
      },
      {
        id: 'bring-back',
        title: 'Bring something back',
        what: 'A chat you put away, a file an AI changed, or everything as it was in a backup. Here is where each one waits.',
        steps: [
          'A chat: press **Archived chats** at the bottom of your chats, then **Bring back** beside it. Just archived it? **Undo** in the message that appears does it at once.',
          'Files an AI changed: in that chat, open the menu at the top right (three dots), choose **Undo to an earlier point**, pick a point and press **Undo to here**.',
          'One file only: press **Changes** at the top right of the chat, then **Undo** beside the file.',
          'Something your AIs should still remember: press **Undo** right after **Forget**.',
          'Everything: see Make a backup, or put one back.',
        ],
        notes: [
          'The messages of a chat you deleted do not come back. The files in its folder are in the Recycle Bin, or in the Trash on a Mac or Linux.',
          'Undo works from copies Nightport saves of your files. They stay 30 days unless you change that. A file without a copy is named, and stays as it is.',
          'What was sent, published or done online stays done.',
        ],
        go: { page: 'archived' },
        goLabel: 'Open Archived chats',
        words: 'restore recover lost deleted gone get back undo unarchive archived missing chat file return',
      },
      {
        id: 'organize',
        title: 'Organize, archive and find chats',
        what: 'Keep the sidebar tidy, and find what was said months ago.',
        steps: [
          'Your chats are in the sidebar, newest first. Right-click one for what you can do with it: **Rename**, **Add to Favorites** (it stays on top), **Archive**. **More actions** has the rest, such as **Delete**.',
          '**Archive** puts a chat away without losing it. **Archived chats** at the bottom of the list has it, to **Read** or **Bring back**.',
          '**Ctrl+Shift+F** searches every chat, file and note. **Archived** there looks in the chats you put away. **Ctrl+F** searches the open chat.',
          'Press **More** at the bottom of the sidebar for a fuller list. **Projects** there has one row for each project: the arrow at its right end shows its chats. **Folders** has every chat, in folders you make with the folder button beside **Projects and chats**.',
          'Above that list, **Working**, **Needs** and **Snoozed** show only those chats. **All** shows everything again.',
          'To hide a chat for a while, right-click it, then **More actions**, **Snooze 1 hour** or **Snooze until tomorrow 9 AM**. It comes back sooner when it needs you or starts something new.',
        ],
        notes: [
          'On **Archived chats**, **Put quiet chats away by itself** does it for you after 30 days with nothing new, or another length you pick. What it put away is listed in **Settings**, **Storage and backup**, under **Archived automatically**.',
          'It never touches a chat that is a favorite, working, waiting for an answer, has queued messages, a schedule or reminder, or has work that is not saved in the project. When Nightport cannot tell, it leaves the chat alone.',
          "**Delete** can't be undone for the messages. The chat's files go to the Recycle Bin, or to the Trash on a Mac or Linux.",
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
          'The one that waits longest is on top. Each card says what the AI wants in plain words, whether it can be undone, and why it asks. The exact command is in it too.',
          'Press the button that says what will happen, or **No, and say why**. What you write goes back to the AI.',
          '**What you said** lists what you allowed and what you said no to.',
          '**Ctrl+Shift+A** jumps to the next chat that waits for you or has finished.',
        ],
        notes: [
          'A label such as **Deletes files** comes from fixed rules in the app, never from the AI. For what may be impossible to undo, your yes covers that one step only.',
          'Dots on a chat: amber waits for you, pulsing grey is working, blue finished while you were elsewhere.',
        ],
        go: { page: 'needs' },
        words: 'approve review waiting dot badge',
      },
      {
        id: 'notices',
        title: 'Choose when your computer tells you something',
        what: 'A message from your computer when an AI needs you or is finished, while you are in another app.',
        steps: [
          'Open **Settings**, **Common**, and go to **Tell me when**.',
          'Press **Choose** to keep only one of the two: **An AI needs me** or **An AI is finished**.',
          'The switch beside it turns both off, and on again.',
        ],
        notes: [
          'With both off nothing is lost: Nightport still shows them in its own window, and **Needs you** in the sidebar has the number.',
          'Both on and still no message? Your computer may hold them back. On Windows look in its own Settings, under System, Notifications.',
        ],
        go: { settings: 'set-notices' },
        words:
          'notice notices notify notified stop notification notifications alert alerts message sound sounds loud quiet silence mute bell bother disturb',
      },
      {
        id: 'tasks',
        title: 'See what is running, and stop it',
        what: 'One page with what every AI is doing now, what waits to start, and what finished today.',
        steps: [
          'While an AI works, a button at the top right says how many are working. Press it. At other times, press **More** at the bottom of the sidebar, then **Running now**.',
          'Each chat says who works in it, what it is on and for how long. If it waits for you, press **Answer**.',
          'Press **Stop** on one, or **Stop everything**. That one first says what it stops.',
          '**Waiting to start** has messages that go when their AI has finished. **Finished today** has the rest.',
        ],
        notes: [
          'Stopping keeps the files as they are at that moment.',
          'A chat that ended with an error is on top of **Finished today**, with **Try again**.',
          'While something runs, Nightport keeps this computer from going to sleep. Its screen can still turn off. To change that, open **Settings**, **Your phone**, and find **Keep this computer awake while an AI works**.',
          "To free a quiet chat's memory, right-click it, then **More actions**, **Put to sleep**. Your next message wakes it.",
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
        title: 'Which way of working together?',
        what: 'Four ways to use more than one AI, all on the **Team up** page. Which one depends on what you want out of it.',
        steps: [
          'Press **More** at the bottom of the sidebar, then **Team up**, and pick one.',
          '**Talk it over**: they discuss a question and give you one answer. For decisions, reviews and plans. It was called Huddle.',
          '**Split the work**: one leads and hands out the parts, the others build and test them. For big jobs. It was called Team, Hivemind and Crew.',
          '**Try it side by side**: each makes its own version of the same job, and you keep the best one. It was called Compare.',
          '**Tell several chats the same thing**: one message, many chats. It was called Broadcast.',
        ],
        notes: ['Two AIs use about twice as much of your plans as one.'],
        go: { page: 'team' },
        words: 'multi agent multiple models difference group swarm orchestrate hivemind huddle crew team up',
      },
      {
        id: 'huddle',
        title: 'Talk it over',
        what: "Several AIs discuss a question in rounds, read each other's answers, and stop when they agree. This was called a huddle.",
        steps: [
          'Open **Team up** in the sidebar (it is under **More**) and choose **Talk it over**. A project has it on its page too.',
          'Write the question, pick who joins, two to six, and press **Start talking**.',
          'While they talk you see who agrees and the one point still open. Settle it with one press, or write to them.',
          'The answer is on top when they are done. **Build it** opens the chat that wrote it, with the words ready to send.',
        ],
        notes: [
          'Under **More choices** they can make a plan and work on it afterwards (**Plan, then work**), one can disagree on purpose, and you can bring a chat along that knows the project.',
          '**Add an AI** brings another one in while they talk. **Leave out** goes on without one that fails.',
          'It stops by itself after 30 minutes or 8 rounds, or sooner if you picked that. Near the end you can give them more time.',
          'A talk is gone from its page once Nightport closes. What was said stays in the chats.',
          "An AI that isn't connected can't answer: it is left out until you sign in.",
        ],
        go: { page: 'team' },
        goLabel: 'Open Team up',
        words: 'discussion debate meeting agree consensus rounds second opinion review group chat huddle hold',
      },
      {
        id: 'team',
        title: 'Split the work in a team',
        what: 'You talk to one lead. It hands out the parts to up to 20 others and checks them. Up to eight work at the same time.',
        steps: [
          'Open **Team up** in the sidebar (it is under **More**) and choose **Split the work**.',
          'Say what the job is and pick the project. The team is filled in from the AIs you have connected. **Change** puts another AI or another job in a place, and **Add one more** makes it bigger.',
          'With **Show me the plan first** under **More choices**, nobody builds until you have read the parts.',
          'Press **Start the team**. If you asked for the plan, write to the lead to change something, then press **Start building**.',
          "The team's page shows what needs you on top, then every part and who has it. **Message the lead** opens its chat.",
          "The lead checks each part and sends back what isn't right.",
        ],
        notes: [
          "While a part is being built, Nightport checks routine requests against what the lead may do. Anything else asks you, on that page, over the lead's message box and in **Needs you**.",
          "Only Claude, ChatGPT and Gemini chats can be on a team. An AI on a key or on this computer can't change files.",
          'After a restart the team waits until you press **Go on**.',
          'Eight AIs at once use your plans quickly. **Stop and ask me** pauses the team once a weekly plan is that full.',
          '**Save this team for next time** starts your next team the same way.',
        ],
        go: { do: 'hivemind' },
        goLabel: 'Set up a team',
        words: 'lead builder crew tasks parallel agents delegate roles architect hivemind split work',
      },
      {
        id: 'compare',
        title: 'Try it side by side',
        what: "Give two to four AIs the same job and keep the best version. Each works in its own copy, so your folder isn't touched. This was called Compare.",
        steps: [
          'Open **Team up** in the sidebar (it is under **More**) and choose **Try it side by side**.',
          'Write the job, pick who makes a version and the project, then press the start button. It says how many versions it makes.',
          'Each version shows whether its tests passed and how much it changed. **See changes** puts the files next to each other.',
          'Press **Keep this one** to put it in your project. The others stay until you put them away.',
        ],
        notes: [
          "The project must use Git, a free program that keeps the history of a folder, and have at least one saved version (a commit). Files you haven't committed aren't seen by the versions.",
          "Your own changes are never written over: if they are in the way, nothing happens and you're told.",
          'Which one to look at first follows fixed rules: tests that passed, then the smallest change.',
          'Each version uses its own plan. Only Claude, ChatGPT and Gemini can take part.',
        ],
        go: { page: 'compare' },
        words: 'best of parallel attempts versus race benchmark side by side compare models versions',
      },
      {
        id: 'broadcast',
        title: 'Tell several chats the same thing',
        what: 'Say something once instead of pasting it into every chat. This was called Broadcast.',
        steps: [
          'Open **Team up** in the sidebar (it is under **More**) and choose **Tell several chats the same thing**.',
          'Write the message, tick the chats and press **Send**.',
          'The page shows how each one is doing with it, and lets you stop them or send it to one again.',
        ],
        go: { do: 'broadcast' },
        words: 'all chats everyone mass message broadcast',
      },
      {
        id: 'handoff',
        title: 'Ask another AI to check the work',
        what: 'Get a second opinion on what one AI said or changed.',
        steps: [
          'Under an answer, press **Ask another AI too**. Or open the menu at the top right of the chat (three dots) and choose **Ask other AIs about this**.',
          'Choose **Review the changes** or **Ask a question**, pick an AI and press **Ask**. It reads this chat and what it changed, and answers once.',
          'Read the answer. Press **Send to** and the name of your AI to pass it on. You can change the words first.',
        ],
        notes: [
          'To let another AI go on with the work instead, see Change the AI, or how hard it thinks.',
          'When a chat itself wants to pass work on, it shows in **Needs you** under **Work to pass on**. Nothing is sent until you say so.',
        ],
        words: 'second opinion review handoff pass work check another model',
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
        what: 'A project is a folder on your computer. Everything about it, from chats to files, is together on its own page.',
        steps: [
          'Open **Projects** in the sidebar and press **Add a folder**.',
          'Choose **Pick a folder I have**, **Make a new, empty one** or **Get one from GitHub**. A folder you have stays where it is.',
          'Press the project. Its page shows what waits for you, what changed and its chats. **New chat here** starts one in that folder.',
          'Under **In this project** are its files and media, its checks, its team and the way back to an earlier point.',
          '**More about this project** has what your AIs remember about it, its skills and **Guides**: what Nightport knows about building this kind of project.',
        ],
        notes: [
          "A chat's project is fixed once you have sent the first message.",
          '**Take this project off the list** is at the end of **More about this project**. It asks first, and says what stays.',
        ],
        go: { page: 'projects' },
        words:
          'folder repository repo workspace add project overview crew focus switcher assets use a folder i already have',
      },
      {
        id: 'lead',
        title: 'Let one chat lead a project',
        what: 'You talk to one chat that has the whole picture, and the rest stay out of the way until you want them.',
        steps: [
          'Open the project from **Projects** and press **Team up**. Under **Every chat of this project**, open the menu (three dots) of the chat that knows it best and press **Let it lead the project**.',
          "From then on the project's row in the sidebar opens that chat. You see those rows after **More** at the bottom of the sidebar, then **Projects** above the list.",
          'With each message you send it, the lead hears in a few lines what the other chats finished since. You see only what you wrote.',
          'Ask it how the project stands. When it needs more, it asks the chat that did the work.',
        ],
        notes: [
          "The project's name at the top of a chat goes to the project with all its chats.",
          "A team's lead, or the one a workspace was set up with, leads its project by itself until you pick another. A project's only chat does too.",
          'Leading allows a chat nothing new. What needs your OK still does.',
          'A chat on the free AI or on a key can lead, but it cannot ask the others by itself.',
          'What the AI on this computer writes is not passed on to a lead in the cloud. The lead only hears that there is a new answer.',
        ],
        go: { page: 'projects' },
        goLabel: 'Open Projects',
        words: 'lead main chat overview crew coordinator manager arrow sidebar clutter one row',
      },
      {
        id: 'changes',
        title: 'See, keep or undo changes',
        what: 'What the AI changed in your files: one line for each file, and the code one press away.',
        steps: [
          'In a chat, press **Changes** at the top right.',
          'Press **Show the code** on a file to see its lines. **Side by side** shows the old and the new ones next to each other.',
          'Happy with it? Press **Keep changes**.',
          'Not happy? **Undo** on a file puts that file back. **Undo changes** goes back to an earlier point of the chat: pick it and press **Undo to here**.',
          'To ask for something else, press the plus on a line and write a comment. When you have them all, send them to the chat in one message.',
        ],
        notes: [
          'Undo works from the saved copy Nightport makes of a folder when you add it. A new chat says when that copy is done. Files that may hold keys are never copied, and what was sent or done online stays done.',
          'Copies stay 30 days and take 5 GB at most, for all projects together. Change that, or delete them, in Settings, **Storage and backup**, **Saved copies for undo**. Removing a project deletes its copies.',
          "On your phone, **See what changed** in a chat's menu has **Undo changes** too, once **Answer from anywhere** is on for that phone in Settings, **Your phone**.",
          'Git is a free program that keeps the history of a folder. In a folder with Git, **Keep changes** asks what changed in a few words and saves it as a version you can find later (a commit), on this computer.',
          "In a folder without Git, **Keep changes** only puts the line away. Undo still works from Nightport's saved copies. The page then shows what the last answer changed, and **Turn on** there starts a history if Git is on this computer. Nothing leaves this computer.",
          'Branch, staging, commit message and pull request are under **For people who know Git**. Git hooks are skipped for commits made here.',
        ],
        words: 'git diff commit stage discard keep undo save files changed review comment line side by side no git',
      },
      {
        id: 'see-it-running',
        title: 'See it running',
        what: 'The page or app you are making, beside the chat.',
        steps: [
          'In a chat, press **Preview** at the top right. A page in your project opens by itself. For an app, start it first: it shows as soon as it runs.',
          '**Phone** and **Computer** show it at that size.',
          'Press **Point at a part to change** and press a part of the page. It goes into your message with its place, and you say what should be different.',
        ],
        notes: [
          'The page runs apart from Nightport and can reach nothing in it.',
          'For a real phone or an emulator, open **More** under the page.',
        ],
        words: 'preview run page website app localhost phone computer point picture screenshot see',
      },
      {
        id: 'worktree',
        title: 'Let an AI work in its own copy',
        what: 'The chat gets its own copy of the project, so your files stay as they are until you bring its changes over. Good for two chats on one project, or for trying something.',
        steps: [
          'In a chat of the project, open the menu at the top right (three dots), then **More actions**, and choose **Work in a separate copy**. Press **Make a copy**.',
          'Say what you want. When it has changed something, a bar above the messages says how many files. Press **Review changes** to look.',
          'Press **Keep changes** in **Changes**, then press **Merge into** your branch. Now the changes are in your project.',
          "Don't want it? Press **Discard changes**. A point is saved first, so **Undo to an earlier point** in the menu at the top right can put the files back.",
        ],
        notes: [
          'It needs Git, a free program that keeps the history of a folder. If the folder has no history yet, open **Changes** and press **Turn on**.',
          'People who use Git know this as a worktree. Right-clicking a chat has it too, under **More actions**, as **New worktree chat here**.',
          'A copy starts without installed dependencies. **Link from main repo** in **Changes** uses the ones in your project folder. What the chat changes in them changes there too.',
          'A `nightport.json` in the project can list files a new copy starts with, such as `.env.example`: `{"worktree": {"copyFiles": [".env.example"]}}`. Files that may hold keys are never copied.',
          'With ChatGPT and Gemini, a copy also gets a checkpoint before each of your messages, the last 15. Claude keeps its own.',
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
        what: "For people who use GitHub: send a chat's branch there and follow its checks and comments without leaving Nightport.",
        steps: [
          "Install GitHub's `gh` program and run `gh auth login` in a terminal, once.",
          'In a chat that works in its own copy, open **Changes**, then **For people who know Git**, and press **Open a pull request**.',
          'Check the title and description, press **Open pull request**, then confirm **Push and open pull request**.',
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
          '**Open folder** there opens the folder of the chat on your computer.',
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
          'It is hidden while names are hidden for sharing your screen.',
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
        what: 'Desktop, mobile, web, backend, games, VR, AI, data and more: Nightport sees what a project is, suggests specialists and gives them what they need to know. A specialist is a chat with one job, such as testing.',
        steps: [
          'Open the project from **Projects** and press **Set up this project**, then **More choices**. After a first setup that button says **More choices and the way back**.',
          'Under **What are you building?**, check the detected project types. You can select several.',
          'Under **How many work on it**, pick **Quick**, **Studio** or **Studio Pro**. Quick is one chat and uses the least.',
          'Press **Continue to team**. Under **Existing chats**, choose a role for each chat or leave it general.',
          'To add a specialist, open **Add specialists and choose models**, tick one and choose which AI it runs on.',
          'Press **Review changes**. Use **Customize** to untick anything you do not want, then press **Apply setup**.',
        ],
        notes: [
          'Nothing changes until you press **Apply setup**. Your messages, files and the roles you wrote yourself stay as they are.',
          'If it makes a team, that team starts with a plan. Nothing is built before you agree to it.',
          'You can also ask Nightport: "set up my shop project for web and backend". It prepares the preview, and you apply it.',
          'It works only in the Nightport window on this computer, not from your phone.',
        ],
        go: { do: 'workspace' },
        goLabel: 'Set up a project',
        words:
          'development workspaces setup wizard specialists roles stack desktop mobile web saas backend api vr ai data tools convert existing project workflow studio mode',
      },
      {
        id: 'game-studio',
        title: 'Turn a game project into a studio',
        what: 'Give the chats of a game their jobs, add the specialists it lacks, and keep its design written down.',
        steps: [
          'Open the game from **Projects**, press **Set up this project**, then **More choices**. An Unreal, Unity, Godot or Roblox project is recognised. Otherwise turn on the game kind yourself.',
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
        goLabel: 'Set up a project',
        words:
          'game studio convert conversion existing game specialists design document gdd unreal unity godot roblox gameplay artist animator sound',
      },
      {
        id: 'workspace-upgrade',
        title: "Update a project's setup, or only what its AIs know",
        what: 'When Nightport has a better setup or better knowledge for a project, you see each change and choose which ones it gets.',
        steps: [
          "The project's page says **There is more to set up than last time**. Press **Look at it**.",
          'Open **Review & apply**, then **Customize individual changes** to choose what to update.',
          'For better knowledge alone, press **Clear**, then **Select section** beside **What your AIs know**.',
          'Press the button at the bottom right, which says how many are selected.',
        ],
        notes: [
          'A knowledge pack is a set of guides your AIs look things up in. Each has a version of its own, so one can be updated without touching jobs, notes or the team.',
          'A project keeps the knowledge it has until you agree to newer. A chat that is already going gets the new one with your next message.',
          'Role words you changed yourself are never replaced.',
          '**Remind later** puts it off until there is something newer still.',
        ],
        go: { do: 'workspace' },
        goLabel: 'Open the setup',
        words:
          'upgrade update new version knowledge pack packs specialists playbook migrate selective postpone available',
      },
      {
        id: 'workspace-rollback',
        title: "Take back a project's setup",
        what: 'Each setup and upgrade can be undone, without losing what you did since.',
        steps: [
          'Open the project from **Projects**, press **Set up this project**, then **More choices and the way back**. Choose **Review & apply** and open **Previous runs (rollback)**.',
          'Press **Roll back** beside the one you want to undo. It first shows what would happen.',
          'Press **Confirm rollback**, then **Roll back** once more.',
        ],
        notes: [
          'Right after applying, **Preview rollback** is on the result itself.',
          'Files you edited, chats you used and work already on the list stay, and the result names them.',
          'A chat the setup made and nobody used is archived, not deleted.',
          'It undoes the setup, not what your AIs built. For that, see Bring something back.',
        ],
        go: { do: 'workspace' },
        goLabel: 'Open the setup',
        words: 'rollback roll back undo revert restore workspace studio upgrade setup go back',
      },
      {
        id: 'project-checks',
        title: "Run a project's own checks",
        what: 'See whether an app, site or server still works, with what failed by file and line. A check is a command the project has for this: type check, lint, tests or build.',
        steps: [
          'Open the project from **Projects** and press **Checks**. It lists what the project has. Nothing runs yet.',
          '**What it runs** under each one shows the exact command.',
          'Press **Run** beside one, or **Run all now** for all that only look.',
          'If something fails, **Ask an AI to fix it** opens a new chat with the errors ready. You send it.',
        ],
        notes: [
          'Nightport installs nothing. If packages are missing, it says so, and usually which command to run yourself.',
          'A check can change files or use the network, so only run projects you trust.',
          'A project without checks offers **Ask an AI to suggest some**.',
          'It knows npm, pnpm, Yarn, Bun, Flutter, Dart, Rust, Go, .NET, Python and Gradle. For games, see Check a game with its own engine.',
        ],
        go: { page: 'projects' },
        goLabel: 'Open Projects',
        words:
          'verify verification test tests lint typecheck type check build npm flutter pytest cargo gradle dotnet run checks failing',
      },
      {
        id: 'game-team',
        title: 'Build a game with a team',
        what: 'A lead that plans, and four that build it: gameplay, the world, a reviewer on another AI, and a playtester.',
        steps: [
          'Open **Team up** in the sidebar (it is under **More**), choose **Split the work**, then pick the folder of your game. It can still be empty.',
          'Under **More choices**, turn on **This project is a game**. With an Unreal, Unity or Godot project in the folder it is on already. The team gets those four jobs, and you can change each one.',
          'Write what you want to be able to play first, such as one room and one thing to do in it. Then press **Start the team**.',
          "Read the plan in the lead's chat, and press **Start building** when it is right.",
          "On the project's page, open **Checks** and turn on **Run after every change**, so the engine looks at what they made.",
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
          'Open the game from **Projects** and press **Checks**. Nightport looks for its engine by itself.',
          'Press **Run all now**, or **Run** beside one of them.',
          'If something fails, **Ask an AI to fix it** opens a new chat with the errors ready. You send it.',
          'Turn on **Run after every change** to have each change checked by itself. Errors go back to the chat that made it, up to 3 rounds.',
          '**Logs, earlier runs and everything else** opens the whole page. Under **What the work has to show** there, look at the pictures and answer what only you can say. A no with a few words goes back to whoever built it.',
        ],
        notes: [
          'It uses the engine on this computer and installs nothing. If Nightport does not find it, press **Choose the program** on the whole page.',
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
          'Open the game from **Projects**, press **Checks**, then **Logs, earlier runs and everything else**. The folder needs a Rojo project (default.project.json).',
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
          "The knowledge goes into knowledge/agent and docs/briefs in the game's folder. A note that is there already is never replaced. Once the checks are on, chats in that project no longer get your own knowledge/human folder and your rules, nor the Roblox notes until you say yes to them. Turning the checks off takes the Roblox notes out again and your own stay out. No file is removed.",
          'If the folder or the marker with the game id changes, the checks stop and earlier results no longer count. Put it back, or look at the game and turn it on again.',
          "A chat that works on its own copy may not have the marker there. Then Rojo can't put the place together in that copy, and the result says so.",
        ],
        words:
          'roblox rojo luau selene stylua weldbox studio adopt marker game id place check lint types enable knowledge notes pack',
      },
      {
        id: 'ship',
        title: 'Checklists for shipping an app or game',
        what: 'A checklist for the app stores or Steam that you tick off yourself.',
        steps: [
          'Open **Settings**, **Extra tools**, and press **Choose** beside **What kind of project it is**.',
          'Pick the project, then **Mobile app**, **Game** or **Website or program**.',
          "Open the project's page and press **Get it ready for the stores**, or **Get it ready for Steam**.",
          '**Help me** beside a step, or **Do it with me** on the next one, opens a new chat with the question ready. You send it. Tick each step yourself when it is done.',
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
          'Open **Settings**, **Your AIs**, and find **What every AI knows** near the bottom.',
          'Press **Change** beside **About you** for who you are, or beside **Your rules** for what they must always or never do.',
          'Write in plain words and press **Save**.',
        ],
        notes: [
          "Changes reach new chats. It is sent to the AI you chat with, so leave out what you don't want to share.",
          'Both are in **Library**, **What they remember** too, as **About you** and **Your rules**.',
        ],
        go: { settings: 'settings-memory' },
        words: 'memory instructions rules preferences personalize custom claude.md',
      },
      {
        id: 'notes',
        title: 'What your AIs remember',
        what: 'Short facts and rules that every new chat in a project starts with.',
        steps: [
          'Open **Library** in the sidebar, then **What they remember**.',
          'Write a fact in the box, choose whether it is for one project or every project, and press **Add**.',
          'Chats can suggest one too. It waits at the top until you press **Remember it**, **For every project** or **No**.',
          '**Forget** takes one back out, and **Undo** brings it back. New chats stop starting with it.',
        ],
        notes: [
          '**About you** and **Your rules** are at the top of the same page.',
          'To keep what a chat learned, right-click it, then **More actions**, **Save what it learned as a note**.',
        ],
        go: { page: 'notes' },
        words: 'notes remember facts decisions memory approve knowledge',
      },
      {
        id: 'skills',
        title: 'Teach them how you want something done',
        what: 'A skill is a set of instructions for one kind of job, such as writing release notes your way.',
        steps: [
          'Open **Library** in the sidebar, then **Skills**, and press **Make a skill**.',
          'Say what it should know how to do and press **Draft it for me**, or press **Write it myself**.',
          'Read the draft and press **Keep this skill**. To change it later, open it, describe the change and press **Draft change**.',
        ],
        notes: [
          'Nightport comes with 36 skills, such as **Plan first**, **Fix a bug** and **Review my changes**. The Skills page shows what each one does.',
          'You rarely have to pick one: ask for what you want, and your AI uses the skill that fits. To be sure, type / and its name, or press **Add** under the message box and choose a skill.',
          'Not sure which one runs? **Try a request** on the Skills page shows it, for free.',
          '**Always ready** tells every new chat about a skill. **When it fits** costs nothing until a task asks for it. **Off** means never on its own.',
        ],
        go: { page: 'skills' },
        words: 'instructions template workflow prompt library recipe teach',
      },
      {
        id: 'guides',
        title: 'Read the built-in guides',
        what: 'Checked know-how on building apps, sites and games. Your AIs look things up in it, and you can read it too.',
        steps: [
          'Open **Library** in the sidebar, then **Guides**.',
          'Ask in your own words in the box, or pick a subject such as **Websites** or **Games**.',
          "For the ones that fit a project, open the project's page, then **More about this project**, **Guides**.",
        ],
        notes: ['They are kept on this computer. What you ask there stays here too.'],
        go: { page: 'library' },
        goLabel: 'Open Library',
        words: 'guides topics development learn read advice best practice handbook know-how subject',
      },
      {
        id: 'brain',
        title: 'Look around on the map of your work',
        what: 'A 3D map of your projects, chats, notes and the files AIs changed, and how they connect.',
        steps: [
          'Open **Library** in the sidebar, then **Map of your work**. Drag to turn it and scroll to zoom.',
          'Press a dot to see what it is, and open it from its card.',
          'Press **/** to find a project, chat or note.',
          'The panel on the left chooses what is shown. **[** hides it.',
          '**Timeline** plays back how it grew.',
          '**Show as a list** gives the same things as plain lists, with a search.',
        ],
        notes: [
          'Close up, you can press a single file to see its last change or attach it to a chat.',
          'The question bar on the map only shows with a Claude API key.',
          'It needs 3D graphics (WebGL). Everything else works without it.',
        ],
        go: { page: 'city' },
        words: 'brain graph map 3d visualize connections nodes dots timeline knowledge',
      },
      {
        id: 'folder',
        title: 'Where your chats and files are kept',
        what: 'Everything is on your own computer, in a folder you can open.',
        steps: [
          'Open **Settings**, **Storage and backup**, and find **Your Nightport folder**. Press **Open folder** under it.',
          'Each chat has its own folder there, with its text, your notes on it and its files.',
          '**Where things are kept**, higher on the same page, has what Nightport itself needs. Leave those files as they are.',
        ],
        notes: ['Your projects stay in their own folders. Nightport does not move them.'],
        go: { settings: 'settings-folder' },
        words: 'data location export vault obsidian transcripts where saved',
      },
      {
        id: 'backup',
        title: 'Make a backup, or put one back',
        what: 'A backup is one file with your chats, your settings and your notes. Use it for a new computer, or when something went wrong.',
        steps: [
          'Open **Settings**, **Storage and backup**, and press **Back up now**. It says where the file is.',
          'Copy that file to another disk or a USB stick, so you still have it if this computer breaks.',
          'To put one back, press **Choose one** beside **Use a backup** and pick the file.',
          'It shows when the backup was made and what is in it. Press **Put it back and restart**.',
        ],
        notes: [
          'What you have now is kept in a folder when you put a backup back, so nothing is lost.',
          'Keys, sign-ins, the files and pictures of chats and your projects are never in a backup. On a new computer, sign in to your AIs again.',
          'Colors, text size, shortcuts and your picture come back too. A backup made before 2.0 has none of them, so they stay as they are.',
          'It is not encrypted: whoever has the file can read your chats.',
          'Schedules and added tools can be off afterwards until you say yes again. Nightport lists them after the restart.',
        ],
        go: { settings: 'set-backup' },
        words: 'backup back up restore copy export new computer move transfer save everything put back',
      },
      {
        id: 'storage',
        title: 'Free up disk space',
        what: 'Two things take the most room: copies of a project that chats worked in, and the saved copies for undo.',
        steps: [
          "Open **Settings**, **Storage and backup**, and find **Chats' own copies of a project**. Each shows its size and whether its work is merged.",
          'Press **Clean up** on a finished one, or **Clean up all** of them when there are several.',
          '**Saved copies for undo** on the same page has how long copies stay and how much room they may take.',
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
        what: 'Let your chats use other services: GitHub, Notion, Blender, Unity, Cloudflare and many more. The small program that connects one is called a tool server, or MCP server.',
        steps: [
          'Open **Settings**, **Extra tools**, and press **Connect** beside **Connect a tool**.',
          "Paste what the tool's own page gives you: an address, a command or a setup text. Nightport works out which it is.",
          'Press **Check it**. You see exactly what would run or be asked. Nothing has run yet.',
          'Add its key if it needs one, and press **Run it and see** or **Ask it and see**. It says what the tool can do.',
          'Press **Connect it**.',
        ],
        notes: [
          'Many are ready-made: press **Look** beside **Ready-made tools** and search for the app.',
          'You can also ask in Ask Nightport: "Set up Cloudflare for me".',
          'If it says **Session expired**, open its menu and choose **Sign in again**.',
          'After a test, its row says about how many tokens its list of tools takes. Tokens are the bits of words an AI reads, and they use up your plan. Switch off the ones you rarely use.',
        ],
        go: { settings: 'mcp-servers' },
        words: 'mcp plugin integration connector github notion blender unity server oauth tools',
      },
      {
        id: 'browser',
        title: 'Let chats use your browser',
        what: 'A chat can read pages and fill things in, in your own Chrome, Edge or Brave, in its own group of tabs.',
        steps: [
          'Open **Settings**, **Extra tools**, turn on **Your browser** and press **Set up**.',
          'In your browser, open the extensions page, turn on **Developer mode** and press **Load unpacked**. Pick the folder Nightport shows.',
          'In Nightport press **Copy code**. Click the Nightport extension in the browser and paste it, then press **Pair**.',
          'Ask any chat to look something up in your browser.',
          'To show a chat one part of a web page, open the page in a Nightport tab, open the menu at the top right of the chat (three dots), **More actions**, choose **Pick element from browser**, and click it in the browser.',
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
          'Signed in to Gemini? Then there is nothing to set up: your Google plan makes the pictures, and they count toward its limits.',
          'To use a Gemini key instead, open **Settings**, **Extra tools**, **Make pictures**, paste it and press **Save key**. The key needs billing turned on.',
          'Or choose the folder of ComfyUI, a free program you install yourself, to make pictures on your own computer.',
          'In a chat, type **/image** and what you want. The picture is saved with the chat.',
        ],
        notes: ['**Pictures a day** stops surprises on the bill.'],
        go: { settings: 'settings-images' },
        words: 'picture generate art comfyui gemini draw photo logo',
      },
      {
        id: 'assets',
        title: 'Find shared assets, models, images, sounds and videos',
        what: "Everything in your projects' assets folders, with what uses each file, and packs you can copy from.",
        steps: [
          'Open a project and press **Files and media**. For every project at once, press **More** at the bottom of the sidebar, then **Files and media**.',
          'Press a file to see it large, with its size, its project and the files that name it.',
          'From there you can **Make another like it**, copy it to another project or show it in its folder.',
          'Choose **Save to Shared** to copy one file to the **assets** folder of your Nightport folder, for all local chats. The original stays put. For a scan with separate textures, use **More**, **Open the shared folder** and copy the complete folder there. Then press **Look again**.',
          'Choose **Video** to find clips. Use **Show in its folder** to play them. Copy shared files to your project before editing.',
          'Under **More**, **Packs**, install a .zip pack and copy its files into a project.',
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
          'Open **Files and media**, press **Make one**, and choose **Picture**, **Sound** or **3D model**.',
          'Describe what you want and choose the project. Under it you read who makes it and what it uses up.',
          'For a model or a sound, paste the API key of the service once. If nothing can make it here yet, press **Open a chat with this**.',
          'Press **Make it**. A model or a sound then asks once more under **Waiting for your yes**. Nothing is sent or charged before that.',
        ],
        notes: ['The service bills you, not Nightport. The limit for a day is in the same window.'],
        go: { page: 'artwork' },
        words: 'tripo meshy elevenlabs generate model sound effect game asset',
      },
      {
        id: 'reminders',
        title: 'Reminders and schedules',
        what: 'A reminder writes to a chat once, later. A schedule repeats a job every day, weekday, week or month.',
        steps: [
          'Press **More** at the bottom of the sidebar, then **Schedules**.',
          'Press **New schedule** and write when and what: "every Monday at 9:00, build the app and tell me what broke", or "in 20 minutes, check the build".',
          'Check the lines it fills in, then press **Save schedule** or **Set reminder**.',
          'In the list, **Run now** starts one at once and the switch pauses it.',
          'Or just say it in a chat: "remind yourself in 20 minutes to check the build".',
        ],
        notes: [
          'They only run while Nightport is open. Missed ones run when you open it again.',
          '**May it change files?** decides whether a job only looks or also changes files. If it asks before a step, it waits for you at its card.',
          "A schedule a chat asked for doesn't run until you press **Accept**.",
          'What you write there is read on this computer, so it uses none of your plan.',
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
          'Press **Ask** at the end of the search box at the top, or **Ctrl+J**.',
          'Say what you want: "Make a folder called Harbor with a Claude and a ChatGPT chat in it", or "How do I pair my phone?"',
          'Under an answer about how something works, **Take me there** opens the page with the steps beside it.',
          'When it wants to change a setting or run something, a card asks you first.',
        ],
        notes: [
          'It needs one connected AI. Pick which under its box.',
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
          'Write your question. **Show part of my screen** adds a picture you cut out, and **Use what I copied** adds what you copied, words or a picture.',
          'Press **Enter**. Who answers is at the right. Which chat it goes to, and **Answer here** or **Open in a chat**, are in the fold under it.',
        ],
        notes: ['Change the keys in **Settings**, **Extra tools**: press **Change** beside **Quick question**.'],
        go: { settings: 'settings-quickask' },
        words: 'quick question overlay hotkey global shortcut screenshot snip anywhere',
      },
      {
        id: 'phone',
        title: 'Use your chats from your phone',
        what: 'Follow and answer your chats from the Nightport phone app while your computer does the work.',
        steps: [
          'Get the Nightport app on your phone. **Show me how** on the page of the next step has the way for your phone.',
          'On the computer, open **Settings**, **Your phone**, and press **Show the code**.',
          'In the phone app, press Connect to my computer and point the phone at the code. It works once, for 10 minutes.',
        ],
        notes: [
          'Your computer must be on with Nightport open, and the phone on the same network or your Tailscale.',
          "Can't scan it? Press **Copy link**, send it to yourself and paste it in the phone app.",
          "The downloads page on Nightport's website says whether the app is out for your phone.",
          "If it can't connect, press **It does not work** under the code. It says what to check.",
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
          'Open **Settings**, **Plans and usage**. It shows what is left of each plan and when it is full again. **Check again** asks each AI anew.',
          'To see it all the time, press **More** at the bottom of the sidebar. The use of your plan then shows there. Press it for the details.',
          '**Details for each AI** shows what was read, read again and written, today, in the last 7 days or this month.',
          'Under **When a plan runs out**, pick **Wait, and go on by itself** or **Ask me which other AI to use**.',
          'With a Claude API key, that page also has **Monthly limit in dollars**.',
        ],
        go: { settings: 'settings-usage' },
        words: 'tokens cost limit reset weekly session 5 hours money bill spend',
      },
      {
        id: 'limits',
        title: 'Set a limit for a project',
        what: 'Stop one project from using up your whole plan.',
        steps: [
          'Open **Settings**, **Plans and usage**, and press **Set one** beside **Limits for each project**.',
          'Press **Set a limit** beside the project.',
          'Choose at how many percent it stops, counted over what time, and what happens then.',
          'Press **Save limit**. **Resume project** lets it go on.',
        ],
        go: { page: 'orchestrator' },
        words: 'usage budget cap pause quota spend percent',
      },
      {
        id: 'recording',
        title: 'Hide names when you share your screen',
        what: 'Nightport shows made-up names for your projects, folders and accounts while you share your screen.',
        steps: [
          'Open **Settings**, **Privacy**, and press **Turn on** beside **Hide names while I share my screen**. Turn on the switch **Hide names**. **Names hidden** then shows at the top.',
          'Take your screenshot or record with your own program.',
          'To show your names again, press **Names hidden**, and turn off **Hide names**.',
        ],
        notes: [
          'After **More** at the bottom of the sidebar, **Hide names** at the top right turns it on with one press.',
          "It doesn't record anything itself, and it can't hide what an AI writes or a command prints.",
        ],
        go: { settings: 'settings-recording' },
        words: 'rec screenshot stream privacy blur video demo',
      },
      {
        id: 'privacy',
        title: 'What leaves your computer',
        what: "Your chats, keys and notes stay on this computer. What you send to an AI goes to that AI's maker.",
        steps: [
          "A message, the files you attach and the files the AI reads go to that AI's maker. The free AI on this computer keeps them there.",
          'About you and your rules go along with every chat.',
          'To keep a folder away from them, open **Settings**, **Privacy**, and press **Add a folder** under **Closed folders**. It has to be in your Nightport folder.',
          'To block more for Claude, open **Things Claude may never do** on the same page.',
        ],
        notes: [
          'Claude and Gemini are told to leave files with passwords and keys alone, such as .env. ChatGPT can still read them, and a folder you closed, and so can a command an AI runs. Keep such files outside the folders they work in.',
        ],
        go: { settings: 'settings-safety' },
        words: 'security data secret keys telemetry private safe env',
      },
      {
        id: 'look',
        title: 'Change how it looks',
        what: 'Colors, the size of the text, and how close things stand.',
        steps: [
          'Open **Settings**, **Look and text**.',
          'Press a theme. It changes at once.',
          '**Text size** makes everything bigger or smaller. For less room between things, pick **Compact**.',
        ],
        go: { settings: 'settings-appearance' },
        words: 'theme dark light color compact density appearance text size bigger smaller font',
      },
      {
        id: 'updates',
        title: 'Update Nightport',
        what: 'Nightport looks for updates by itself and tells you at the top right.',
        steps: [
          'Press **Update ready**, or open **Settings**, **About**, and press **Check now**.',
          'Press **Restart to update**. Your chats and settings stay.',
          'Turn on **Install updates when I quit** to never think about it.',
        ],
        notes: ['Your computer may ask for permission. Its question can be behind the window.'],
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
          'Open **Settings**, **Your AIs**. Each one says whether it is ready.',
          "Press **Sign in** beside it. If its program is missing, the popup says so, and **Open the page** goes to the maker's own page for it.",
          'Finish in your browser and come back. Nightport sees it by itself.',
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
          'To make the plan last longer next time, pick **Quick** under **How hard should it think?**. Press the name of the AI under the message box for it.',
        ],
        notes: [
          'To have every chat wait by itself, open **Settings**, **Plans and usage**, and pick **Wait, and go on by itself**.',
        ],
        go: { settings: 'settings-usage' },
        words: 'limit reached rate limit quota exceeded weekly paused out of tokens',
      },
      {
        id: 'cant-see-files',
        title: "The AI can't see or change my files",
        what: 'It depends on what kind of chat it is and where it works.',
        steps: [
          'Check the project at the top of the chat. A chat with no project has no folder of yours to look in.',
          "With the free AI or an AI on a key, press **Project: off** under the message box and choose **Allow reading**. Those chats can't change files.",
          'To have files changed, use Claude, ChatGPT or Gemini.',
          'On **Looks only**, no AI changes anything. Press that button under the message box and pick another one.',
          '**Stays in the folder** means ChatGPT can not write anywhere else. Start the chat in the project where the files are.',
        ],
        words: 'access denied read only permission project folder blocked',
      },
      {
        id: 'get-help',
        title: 'Get help or report a problem',
        what: "If this guide doesn't answer it, a person can.",
        steps: [
          'Ask **Ask Nightport** first (**Ctrl+J**): it knows this guide.',
          'Open **Settings**, **About**, and press **Report** beside **Report a problem**.',
          'Write what happened and press **Read the report**. You read all of it first, and you send it yourself.',
          'Copy it and paste it on the page that opens.',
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
  'a an the i my me you your to of in on off for and or is are it its do does did how what where when why can could with this that be have has get turn mean means meaning word'.split(
    ' ',
  ),
);

const wordsIn = (s: string): string[] =>
  s
    .toLowerCase()
    .split(/[^\p{L}\p{N}/@+]+/u)
    .filter(Boolean);
/** "phones" finds "phone", "pairing" finds "pair". */
const stem = (w: string): string => (w.length > 4 ? w.replace(/(ing|es|s)$/, '') : w);

interface Indexed {
  t: GuideTopic;
  title: string[];
  near: string[];
  body: string[];
}
let indexed: Indexed[] | null = null;
const index = (): Indexed[] =>
  (indexed ??= GUIDE_TOPICS.map((t) => ({
    t,
    title: wordsIn(t.title),
    near: wordsIn(`${t.id} ${t.words} ${t.what}`),
    body: wordsIn(plainGuide([...t.steps, ...(t.notes ?? [])].join(' '))),
  })));

/** The topics that fit what someone typed, best first. An empty question finds nothing. */
export function searchGuide(query: string, most = 12): GuideTopic[] {
  const words = [...new Set(wordsIn(query).filter((w) => !SKIP.has(w)))];
  if (!words.length) return [];
  const all = index();
  // Whole words, or the start of a longer one: "off" is not in "office", and "brain" stays one while it is typed.
  const asked = words.map((word) => {
    const w = stem(word);
    const has = (list: string[]) => list.some((x) => x === w || (w.length > 2 && x.startsWith(w)));
    const at = all.map((d) => (has(d.title) ? 6 : has(d.near) ? 3 : has(d.body) ? 1 : 0));
    // A word that only a few topics know says more about what is meant than one they all use.
    return { at, weight: Math.log(1 + all.length / (1 + at.filter(Boolean).length)) };
  });
  return all
    .map(({ t }, i) => ({
      t,
      hits: asked.filter((a) => a.at[i]).length,
      score: asked.reduce((sum, a) => sum + a.at[i]! * a.weight, 0),
    }))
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
