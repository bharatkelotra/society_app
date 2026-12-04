import { HI_SERVER } from './hi-server';
import { HI_UI } from './hi-ui';

/** English text -> Hindi. See i18n/index.ts for how {} placeholders work. */
export const HI: Record<string, string> = { ...HI_SERVER, ...HI_UI };
