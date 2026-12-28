/** The npm packages the app needs at run time, each with its licence text (`own`: package.json names it itself). */
export function licenceTexts(root: string, skip?: (name: string, own: boolean) => boolean): string;
