// The app's own guides, as the public app has them. A file of their own, fetched when somebody opens Guides or searches
// the Library: the demo's first load goes without them.
import { knowledgeFor } from '../../electron/knowledge/retrieve';

export const guides = knowledgeFor({ workspaces: ['mobile', 'web'] });
