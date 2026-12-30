// What a reviewer looks for first in a game's own Luau: a remote that uses what the client sent without checking it, a
// server that waits on a client, engine calls Roblox has replaced, a receipt handler that can never say "not yet", and
// paid random items without the policy check. Each rule is a pattern: a finding says "look here" and proves nothing, and
// no finding is no promise that a script is safe. Reads text only; nothing runs. Pure.
import { type LuauToken, tokenizeLuau } from './luau-lexer';

export type AuditSeverity = 'high' | 'medium' | 'low';

export type AuditRule =
  | 'remote_trusts_client'
  | 'invoke_client_on_server'
  | 'deprecated_api'
  | 'retired_framework'
  | 'receipt_never_retries'
  | 'paid_random_without_policy';

export interface AuditFinding {
  file: string;
  line: number | null;
  rule: AuditRule;
  severity: AuditSeverity;
  message: string;
  fix: string;
}

/** What one file tells the project-level checks. */
export interface FileFacts {
  findings: AuditFinding[];
  sellsSomething: boolean;
  usesRandom: boolean;
  checksPaidRandomPolicy: boolean;
  firstSaleLine: number | null;
}

const OPENERS = new Set(['function', 'if', 'do', 'repeat']);
const CLOSERS = new Set(['end', 'until']);
const BODY_MOVERS = new Set([
  'BodyVelocity',
  'BodyGyro',
  'BodyPosition',
  'BodyAngularVelocity',
  'BodyForce',
  'BodyThrust',
  'RocketPropulsion',
]);
const RAYCAST_OLD = new Set(['FindPartOnRay', 'FindPartOnRayWithIgnoreList', 'FindPartOnRayWithWhitelist']);
const RETIRED_FRAMEWORKS: Record<string, string> = {
  Knit: 'a single-entry bootstrap (one ServerMain and one ClientMain) with plain ModuleScripts',
  Roact: 'React-Lua or Vide',
  DataStore2: 'ProfileStore',
};
const VALIDATORS = new Set(['typeof', 'type', 'assert', 'tonumber', 'tostring', 'math']);

const isPunct = (t: LuauToken | undefined, v: string) => t?.kind === 'punct' && t.value === v;
const isIdent = (t: LuauToken | undefined, v?: string) => t?.kind === 'ident' && (v === undefined || t.value === v);

/** Index of the token after the `end` that closes the block opened just before `from`. */
function blockEnd(tokens: LuauToken[], from: number): number {
  let depth = 1;
  for (let i = from; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.kind !== 'ident') continue;
    // `a.end` or `x:do` never occur as keywords; guard against field names anyway.
    if (isPunct(tokens[i - 1], '.') || isPunct(tokens[i - 1], ':')) continue;
    if (OPENERS.has(t.value)) depth++;
    else if (CLOSERS.has(t.value)) {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return tokens.length;
}

/** Parameter names of `function(` at `openParen`, without type annotations; and the index after `)`. */
function readParams(tokens: LuauToken[], openParen: number): { names: string[]; after: number } {
  const names: string[] = [];
  let depth = 0;
  let expectName = true;
  for (let i = openParen; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.kind === 'punct' && (t.value === '(' || t.value === '{' || t.value === '[' || t.value === '<')) depth++;
    else if (t.kind === 'punct' && (t.value === ')' || t.value === '}' || t.value === ']' || t.value === '>')) {
      depth--;
      if (depth === 0) return { names, after: i + 1 };
    } else if (depth === 1 && isPunct(t, ',')) expectName = true;
    else if (depth === 1 && expectName && t.kind === 'ident') {
      names.push(t.value);
      expectName = false;
    } else if (depth === 1 && isPunct(t, '..') && isPunct(tokens[i + 1], '.')) {
      // The lexer reads `...` as `..` then `.`.
      names.push('...');
      expectName = false;
    }
  }
  return { names, after: tokens.length };
}

/** Whether a handler body checks any of the client's arguments before it trusts them. */
function bodyValidates(body: LuauToken[], args: string[]): boolean {
  const argSet = new Set(args);
  for (let i = 0; i < body.length; i++) {
    const t = body[i]!;
    // typeof(x), type(x), assert(...), tonumber(x), math.clamp(x, ...)
    const mathCheck = t.value !== 'math' || /^(clamp|floor|min|max)$/.test(body[i + 2]?.value ?? '');
    if (
      t.kind === 'ident' &&
      VALIDATORS.has(t.value) &&
      mathCheck &&
      !isPunct(body[i - 1], '.') &&
      !isPunct(body[i - 1], ':')
    ) {
      for (let j = i + 1; j < Math.min(body.length, i + 12); j++) if (argSet.has(body[j]!.value)) return true;
    }
    // The t library or a validator module: t.number(x), Check.isPlayer(x), validate(x)
    if (t.kind === 'ident' && /^(t|check|checks|validate|validator|guard|is[A-Z]\w*)$/i.test(t.value)) {
      for (let j = i + 1; j < Math.min(body.length, i + 8); j++) if (argSet.has(body[j]!.value)) return true;
    }
  }
  return false;
}

/** Audits one Luau file's text. */
export function auditLuauText(relPath: string, content: string): FileFacts {
  const tokens = tokenizeLuau(content);
  const findings: AuditFinding[] = [];
  let sellsSomething = false;
  let usesRandom = false;
  let checksPaidRandomPolicy = false;
  let firstSaleLine: number | null = null;
  let assignsReceipt: number | null = null;
  let grants = false;
  let retries = false;

  const push = (f: Omit<AuditFinding, 'file'>) => findings.push({ file: relPath, ...f });

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    const prev = tokens[i - 1];
    const next = tokens[i + 1];
    const afterDotOrColon = isPunct(prev, '.') || isPunct(prev, ':');

    // Remote handlers written inline: X.OnServerEvent:Connect(function(player, ...) ... end)
    // and X.OnServerInvoke = function(player, ...) ... end.
    if (isIdent(t, 'OnServerEvent') || isIdent(t, 'OnServerInvoke')) {
      let fnAt = -1;
      if (t.value === 'OnServerEvent' && isPunct(next, ':') && isIdent(tokens[i + 2], 'Connect'))
        fnAt = isPunct(tokens[i + 3], '(') && isIdent(tokens[i + 4], 'function') ? i + 4 : -1;
      if (t.value === 'OnServerInvoke' && isPunct(next, '=') && isIdent(tokens[i + 2], 'function')) fnAt = i + 2;
      if (fnAt >= 0 && isPunct(tokens[fnAt + 1], '(')) {
        const { names, after } = readParams(tokens, fnAt + 1);
        const fromClient = names.slice(1);
        if (fromClient.length > 0) {
          const end = blockEnd(tokens, after);
          if (!bodyValidates(tokens.slice(after, end), fromClient)) {
            push({
              line: t.line,
              rule: 'remote_trusts_client',
              severity: 'high',
              message: `This ${t.value} handler uses what the client sent (${fromClient.join(', ')}) without checking it.`,
              fix: "Check each argument's type and range on the server (typeof, math.clamp, or the t library) before using it, and rate-limit the remote.",
            });
          }
        }
      }
    }

    if (isIdent(t, 'InvokeClient') && isPunct(prev, ':')) {
      push({
        line: t.line,
        rule: 'invoke_client_on_server',
        severity: 'medium',
        message:
          'The server waits on RemoteFunction:InvokeClient, which hangs if the client never answers and errors if it leaves.',
        fix: 'Use a RemoteEvent to the client and a RemoteEvent back, with a timeout on the server.',
      });
    }

    // Deprecated engine APIs.
    if (
      t.kind === 'ident' &&
      (t.value === 'wait' || t.value === 'spawn' || t.value === 'delay') &&
      isPunct(next, '(') &&
      !afterDotOrColon &&
      !isIdent(prev, 'function') &&
      !isIdent(prev, 'local')
    ) {
      push({
        line: t.line,
        rule: 'deprecated_api',
        severity: 'medium',
        message: `Global ${t.value}() is deprecated and throttled.`,
        fix: `Use task.${t.value}() instead.`,
      });
    }
    if (isIdent(t, 'LoadAnimation') && isPunct(prev, ':') && /humanoid/i.test(tokens[i - 2]?.value ?? '')) {
      push({
        line: t.line,
        rule: 'deprecated_api',
        severity: 'medium',
        message: 'Humanoid:LoadAnimation is deprecated.',
        fix: 'Load animations through the Animator inside the Humanoid (Animator:LoadAnimation).',
      });
    }
    if (t.kind === 'ident' && RAYCAST_OLD.has(t.value) && isPunct(prev, ':')) {
      push({
        line: t.line,
        rule: 'deprecated_api',
        severity: 'medium',
        message: `${t.value} is deprecated.`,
        fix: 'Use workspace:Raycast with RaycastParams.',
      });
    }
    if (
      isIdent(t, 'Instance') &&
      isPunct(next, '.') &&
      isIdent(tokens[i + 2], 'new') &&
      isPunct(tokens[i + 3], '(') &&
      tokens[i + 4]?.kind === 'string' &&
      BODY_MOVERS.has(tokens[i + 4]!.value)
    ) {
      push({
        line: t.line,
        rule: 'deprecated_api',
        severity: 'medium',
        message: `${tokens[i + 4]!.value} is a deprecated body mover.`,
        fix: 'Use the mover constraints instead (LinearVelocity, AngularVelocity, AlignPosition, AlignOrientation, VectorForce).',
      });
    }
    if (isIdent(t, 'connect') && isPunct(prev, ':') && isPunct(next, '(')) {
      push({
        line: t.line,
        rule: 'deprecated_api',
        severity: 'low',
        message: 'Lowercase :connect is deprecated.',
        fix: 'Use :Connect.',
      });
    }
    if (isIdent(t, 'ChatServiceRunner') || isIdent(t, 'ChatService')) {
      push({
        line: t.line,
        rule: 'deprecated_api',
        severity: 'low',
        message: 'This uses the legacy chat system.',
        fix: 'Use TextChatService.',
      });
    }

    // Frameworks the house rules retire: require(path.to.Knit) and the like.
    if (isIdent(t, 'require') && isPunct(next, '(') && !afterDotOrColon) {
      let depth = 0;
      let last: string | null = null;
      for (let j = i + 1; j < tokens.length; j++) {
        const u = tokens[j]!;
        if (isPunct(u, '(')) depth++;
        else if (isPunct(u, ')')) {
          depth--;
          if (depth === 0) break;
        } else if (u.kind === 'ident' || u.kind === 'string') last = u.value;
      }
      if (last && RETIRED_FRAMEWORKS[last]) {
        push({
          line: t.line,
          rule: 'retired_framework',
          severity: 'low',
          message: `The house rules of these games have replaced ${last}.`,
          fix: `Use ${RETIRED_FRAMEWORKS[last]}.`,
        });
      }
    }

    // Selling, randomness and the policy check, for the project-level rule.
    if (isIdent(t, 'PromptProductPurchase') || isIdent(t, 'ProcessReceipt')) {
      sellsSomething = true;
      firstSaleLine ??= t.line;
    }
    if (
      (isIdent(t, 'random') && isIdent(tokens[i - 2], 'math') && isPunct(prev, '.')) ||
      (isIdent(t, 'new') && isIdent(tokens[i - 2], 'Random') && isPunct(prev, '.'))
    )
      usesRandom = true;
    if (isIdent(t, 'ArePaidRandomItemsRestricted')) checksPaidRandomPolicy = true;

    // A ProcessReceipt handler that never returns NotProcessedYet grants even when saving failed.
    if (isIdent(t, 'ProcessReceipt') && isPunct(next, '=')) assignsReceipt ??= t.line;
    if (isIdent(t, 'PurchaseGranted')) grants = true;
    if (isIdent(t, 'NotProcessedYet')) retries = true;
  }

  if (assignsReceipt !== null && grants && !retries) {
    findings.push({
      file: relPath,
      line: assignsReceipt,
      rule: 'receipt_never_retries',
      severity: 'high',
      message:
        'This ProcessReceipt handler never returns NotProcessedYet, so it grants the purchase even when saving it failed.',
      fix: 'Return Enum.ProductPurchaseDecision.NotProcessedYet unless the grant was saved; record each PurchaseId so a retry cannot grant twice.',
    });
  }

  // One finding per line, rule and message: `local ChatService = require(...ChatServiceRunner.ChatService)`
  // is one legacy-chat line, not three.
  const seen = new Set<string>();
  const unique = findings.filter((f) => {
    const k = `${f.line}|${f.rule}|${f.message}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { findings: unique, sellsSomething, usesRandom, checksPaidRandomPolicy, firstSaleLine };
}

/** Something is sold and rolled at random, and the whole game never asks PolicyService. `facts` by file. */
export function paidRandomFindings(facts: ReadonlyMap<string, FileFacts>): AuditFinding[] {
  const all = [...facts];
  if (all.some(([, f]) => f.checksPaidRandomPolicy)) return [];
  return all
    .filter(([, f]) => f.sellsSomething && f.usesRandom)
    .map(([file, f]) => ({
      file,
      line: f.firstSaleLine,
      rule: 'paid_random_without_policy',
      severity: 'high',
      message:
        'This file sells something and rolls a random result, and the game never checks PolicyService for paid random items.',
      fix: 'Check PolicyService:GetPolicyInfoForPlayerAsync(player).ArePaidRandomItemsRestricted before offering a paid random item. Where it is restricted, use one of the allowed treatments (for example an earnable path, a guaranteed direct purchase, or hiding the item), and show the odds as percentages that add up to 100.',
    }));
}
