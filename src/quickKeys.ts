// The keys that open a quick question from any program, as this computer's keyboard has them.
import { shortcutKeys, shortcutShown } from '../electron/shared/shortcut-keys';

export const onMac = (): boolean => typeof navigator !== 'undefined' && /mac/i.test(navigator.platform);

export const quickKeys = (accelerator: string): string => shortcutShown(accelerator, onMac());

/** As the Help page's list names them (electron/shared/guide.ts). */
export const QUICK_KEYS = 'Ctrl+Alt+Space';

export const quickKeyList = (): string[] => shortcutKeys('CommandOrControl+Alt+Space', onMac());
