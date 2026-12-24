import { createContext, type MouseEvent } from 'react';
import type { ChatCandidate } from '../../electron/shared/chat-resolver';

/** Lets a code block anywhere in the transcript save itself into the chat's artifacts. */
export const SaveSnippetContext = createContext<((lang: string | undefined, text: string) => void) | null>(null);

/** Where a link is written: the file it's in (LinkFromContext) and the chat (LinkChatContext), when known. */
export interface LinkPlace {
  from: string | null;
  chatId: number | null;
}

/** Opens a link in a message that isn't a web page: a file or folder, by the chat it's in. */
export const OpenLinkContext = createContext<((href: string, place: LinkPlace) => void) | null>(null);

/** A right-click on such a link: its file's menu (open in Nightport, save a copy, copy, show in folder), or its folder's. */
export const LinkMenuContext = createContext<((e: MouseEvent, href: string, place: LinkPlace) => void) | null>(null);

/** The file this Markdown is from, so a link in it to the file beside it is found. */
export const LinkFromContext = createContext<string | null>(null);

/** The chat this Markdown is from, where several chats' messages share one page (a huddle). */
export const LinkChatContext = createContext<number | null>(null);

export interface ChatHotlinkResolver {
  lookup(chatId: number): ChatCandidate | null;
  open(chat: ChatCandidate): void;
  peek(chat: ChatCandidate): void;
}

/** Resolves explicit `chat:<id>` hotlinks inside chat transcripts (switch on click, peek on Shift/Ctrl+click). */
export const ChatHotlinkContext = createContext<ChatHotlinkResolver | null>(null);
