import 'server-only';
import { makeTr, type Tr } from './tr-core';

// Text for the customer portal: /account, /checkout, /quote, /proof and the order page. English only.

/** The translator for portal pages; tr.msg() passes the services' finished messages through. */
export const portalTr = (): Tr => makeTr();
