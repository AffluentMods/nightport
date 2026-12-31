// What each guide has to do: code() runs its JavaScript, page() uses its page in a browser.
import { grid } from './grid.mjs';
import { large } from './large.mjs';
import { numbers } from './numbers.mjs';
import { table } from './table.mjs';

export const cases = { ...grid, ...table, ...numbers, ...large };
