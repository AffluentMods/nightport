import type { Plugin } from 'vite';

export function neutralWords(text: string): string;
export function leftoverMentions(text: string): number[];
export function neutralWordsPlugin(): Plugin;
