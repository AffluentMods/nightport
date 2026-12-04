import { createContext } from 'react';

/** Lets a code block anywhere in the transcript save itself into the chat's artifacts. */
export const SaveSnippetContext = createContext<((lang: string | undefined, text: string) => void) | null>(null);

/** Opens a link in a message that isn't a web page: a file or folder, by the chat it's in. */
export const OpenLinkContext = createContext<((href: string) => void) | null>(null);
