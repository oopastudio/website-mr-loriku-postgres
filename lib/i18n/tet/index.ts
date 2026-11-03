// Tetun for the back office and the till, keyed by the English text. One file per area; a key may appear
// in more than one file only with the same Tetun. Drafts: a Tetun speaker checks them before launch.
import { common } from './common';
import { finance } from './finance';
import { inventory } from './inventory';
import { messages } from './messages';
import { purchasing } from './purchasing';
import { sales } from './sales';
import { system } from './system';
import { till } from './till';


export const TET: Record<string, string> = { ...common, ...messages, ...purchasing, ...inventory, ...finance, ...sales, ...system, ...till };
