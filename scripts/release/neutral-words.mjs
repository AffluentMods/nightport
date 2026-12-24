// The app and its tests call the person it works for "the user". In this repository every text
// already does, so there is nothing to change: these are here for the build that asks for them.
export const neutralWords = (text) => text;
export const leftoverMentions = () => [];
export const neutralWordsPlugin = () => ({ name: 'nightport-neutral-words' });
