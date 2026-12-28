// What I press in the extension's popup: a question about the page I have open, its answer, and the
// sites chats may act on. The page's words come along only when I press Ask, as a file that says it
// is untrusted, so they never read as something I said.
import { randomUUID } from 'node:crypto';
import type { BrowserPopupHooks } from '../edition-layer';
import { cleanSite, fencePage, guarded, listed, siteOf, type PopupRequest } from './protocol';

const QUESTION_MAX = 4000;
const PAGE_MAX = 60_000;
const PICTURE_MAX = 5 * 1024 * 1024;
/** Questions whose answer the popup can still ask for. */
const KEPT = 20;

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

interface Asked {
  chatId: number;
  messageId?: number;
  queuedId?: number;
}

export class PopupRequests {
  hooks: BrowserPopupHooks | null = null;
  private readonly asked = new Map<string, Asked>();

  constructor(private readonly d: { sites(): string[]; setSites(sites: string[]): void }) {}

  async handle(name: PopupRequest, body: Record<string, unknown>): Promise<unknown> {
    const hooks = this.hooks;
    if (!hooks) throw new Error('Nightport is still starting. Try again in a moment.');
    if (name === 'info') return this.info(hooks, text(body.url, 4000));
    if (name === 'ask') return this.ask(hooks, body);
    if (name === 'site') return this.site(hooks, body);
    const asked = typeof body.id === 'string' ? this.asked.get(body.id) : undefined;
    if (!asked) throw new Error('That question is no longer here. Its answer is in the chat, in Nightport.');
    if (name === 'answer') return hooks.answer(asked);
    hooks.open(asked.chatId);
    return null;
  }

  private info(hooks: BrowserPopupHooks, url: string) {
    const site = siteOf(url);
    return {
      chats: hooks.chats(),
      sites: this.d.sites(),
      site,
      listed: listed(url, this.d.sites()),
      guarded: Boolean(site && guarded(url)),
    };
  }

  private async ask(hooks: BrowserPopupHooks, body: Record<string, unknown>) {
    const question = text(body.question, QUESTION_MAX).trim();
    if (!question) throw new Error('Write a question first.');
    const url = text(body.url, 4000);
    const site = siteOf(url);
    if (!site) throw new Error("This page can't be read. Open a web page and try again.");
    if (guarded(url) && body.sure !== true)
      throw new Error('This looks like a mail, money or account page. Say yes to that first.');
    const page = text(body.page, PAGE_MAX).trim();
    const part = body.part === true;
    const files: { name: string; data: Uint8Array }[] = [];
    const base = `page-${site.replace(/[^a-z0-9.-]/g, '-').slice(0, 60)}`;
    if (page)
      files.push({
        name: `${base}.md`,
        data: Buffer.from(
          `${fencePage(
            `Title: ${text(body.title, 300)}\nAddress: ${url.slice(0, 1000)}\n\n${part ? 'The part picked on it' : 'Its text'}:\n${page}`,
          )}\n`,
          'utf8',
        ),
      });
    const picture = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+=*)$/.exec(
      typeof body.picture === 'string' ? body.picture : '',
    );
    if (picture) {
      const data = Buffer.from(picture[1]!, 'base64');
      if (data.length > PICTURE_MAX) throw new Error('That picture is too big to send. Ask without it.');
      files.push({ name: `${base}.jpg`, data });
    }
    if (!files.length) throw new Error('There is no text on this page. Add a picture of it instead.');
    const chatId = typeof body.chatId === 'number' ? body.chatId : null;
    // Only the site is named here: the title and the address are the page's own words, and stay in the file.
    const about = part ? 'a part I picked on a page' : 'the page I have open';
    const made = await hooks.ask({
      chatId,
      question: `${question}\n\n(This is about ${about} on ${site}, attached as it was when I asked.)`,
      files,
    });
    const id = randomUUID();
    this.asked.set(id, { chatId: made.chatId, messageId: made.messageId, queuedId: made.queuedId });
    if (this.asked.size > KEPT) this.asked.delete(this.asked.keys().next().value!);
    return { id, title: made.title };
  }

  /** Taking a site off the list is done at once. Adding one is asked in Nightport, never only here. */
  private async site(hooks: BrowserPopupHooks, body: Record<string, unknown>) {
    const site = cleanSite(text(body.site, 300));
    if (!site) throw new Error("That isn't a site.");
    const sites = this.d.sites();
    if (body.allow !== true) this.d.setSites(sites.filter((s) => s !== site));
    else if (!sites.includes(site) && (await hooks.confirmSite(site))) this.d.setSites([...this.d.sites(), site]);
    return { sites: this.d.sites() };
  }
}
