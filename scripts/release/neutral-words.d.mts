import type { Plugin } from 'vite';

export function neutralWords(text: string, file?: string): string;
export function leftoverMentions(text: string, file?: string): number[];
export function neutralWordsPlugin(): Plugin;
