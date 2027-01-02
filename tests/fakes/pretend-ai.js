// Stands in for the three programs people sign in to an AI with, in the words the real ones use (seen in an empty home,
// 31 December 2026). Which one it is, it tells by its arguments. PRETEND_AI says how it goes, and PRETEND_DIR is a
// folder where it notes what it was given and which programs run.
const { appendFileSync, existsSync, writeFileSync } = require('node:fs');
const path = require('node:path');

const args = process.argv.slice(2);
const how = process.env.PRETEND_AI ?? 'yes';
const dir = process.env.PRETEND_DIR;
const line = args.join(' ');
const note = (name, text) => dir && appendFileSync(path.join(dir, name), `${text}\n`);
const signedIn = () => how === 'signed-in' || (dir && existsSync(path.join(dir, 'signed-in')));
const out = (s) => process.stdout.write(s);
const err = (s) => process.stderr.write(s);
let hanging;
const end = (code) => {
  clearInterval(hanging);
  process.exitCode = code;
  process.stdin.destroy();
};
const hang = () => (hanging = setInterval(() => undefined, 1000));

note('args', line);
note('pids', process.pid);

const ai =
  args[0] === 'auth' || args[0] === '-p'
    ? 'claude'
    : line.includes('--status') || args[0] === '--input-format' || process.env.PRETEND_IS === 'gemini'
      ? 'gemini'
      : 'codex';

const LINKS = {
  claude: 'https://claude.ai/oauth/authorize?z-made-up-link',
  codex: 'https://auth.openai.com/oauth/authorize?response_type=code&state=made-up-state',
  gemini: 'https://accounts.google.com/o/oauth2/auth?prompt=consent&state=made-up-state',
};

function status() {
  if (how === 'old') {
    err("error: unknown command 'auth'\n");
    return end(1);
  }
  const yes = signedIn();
  if (ai === 'claude') out(`${JSON.stringify({ loggedIn: yes, authMethod: yes ? 'claude.ai' : 'none' }, null, 2)}\n`);
  else if (ai === 'codex') err(yes ? 'Logged in using ChatGPT\n' : 'Not logged in\n');
  else if (yes) out('Signed in as somebody@example.com (Google OAuth).\n');
  else err("Error: not signed in; run 'agy login' to sign in\n");
  end(yes ? 0 : 1);
}

function signIn() {
  if (how === 'no-link') out('Opening browser to sign in...\n');
  else if (ai === 'codex') {
    // In two pieces, cut in the middle of the link.
    const all = `Starting local login server on http://localhost:1455.\nIf your browser did not open, navigate to this URL to authenticate:\n\n${LINKS.codex}\n\n`;
    err(all.slice(0, 150));
    setTimeout(() => err(all.slice(150)), 60);
  } else if (ai === 'claude')
    out(
      `Opening browser to sign in…\nIf the browser didn't open, visit:\n${LINKS.claude}\nPaste code here if prompted > `,
    );
  else
    out(
      `Opening your browser to sign in with Google...\nIf the browser doesn't open automatically, visit:\n\n  ${LINKS.gemini}\n\n`,
    );
  const done = () => {
    if (dir) writeFileSync(path.join(dir, 'signed-in'), '');
    out('Login successful.\n');
    if (how === 'browser-stays') {
      // As a browser does that wasn't open before: it goes on, and holds on to the output it was started with.
      const browser = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => 0, 20000)'], {
        stdio: 'inherit',
        detached: true,
      });
      note('browser', browser.pid);
      browser.unref();
    }
    if (how !== 'stays') end(0);
    else hang();
  };
  process.stdin.on('data', (d) => {
    note('codes', String(d).trim());
    if (String(d).trim() === 'good-code') return done();
    err("Couldn't log in: That code wasn't accepted. It may be incomplete, expired, already used.\n");
    end(1);
  });
  if (how === 'hangs' || how === 'no-link' || how === 'code') return hang();
  setTimeout(() => {
    if (['yes', 'stays', 'browser-stays'].includes(how)) return done();
    if (how === 'says-yes-is-not') return end(0);
    if (how === 'refused') err('Error logging in: Sign-in failed: access_denied\n');
    else if (how === 'not-included') err('Your organization does not have access to this.\n');
    else err('Something the program said about somebody@example.com\n');
    end(1);
  }, 200);
}

function hello() {
  let asked = '';
  process.stdin.on('data', (d) => (asked += d));
  process.stdin.on('end', () => {
    note('asked', asked.trim());
    note('cwd', process.cwd());
    if (how === 'hangs') return hang();
    if (how === 'hangs-with-child') {
      const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => 0, 1000)'], {
        stdio: 'ignore',
      });
      note('pids', child.pid);
      return hang();
    }
    if (how === 'old-options' && /--ephemeral|--tools/.test(line)) {
      err("error: unexpected argument '--ephemeral' found\n");
      return end(2);
    }
    const said = process.env.PRETEND_SAYS;
    const text = 'Hello! I am ready.\nWhat shall we make first?';
    if (ai === 'claude') out(`${JSON.stringify({ type: 'result', is_error: !!said, result: said ?? text })}\n`);
    else if (ai === 'codex') {
      out('{"type":"thread.started","thread_id":"x"}\n');
      if (said) out(`${JSON.stringify({ type: 'turn.failed', error: { message: said } })}\n`);
      else out(`${JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text } })}\n`);
    } else {
      const result = said ? { status: 'ERROR', error: said } : { status: 'SUCCESS', response: text };
      out(`${JSON.stringify({ event: 'result', result })}\n`);
    }
    end(said ? 1 : 0);
  });
}

if (line === 'auth status' || line === 'login status' || line === 'login --status') status();
else if (line === 'auth login' || line === 'login') signIn();
else hello();
