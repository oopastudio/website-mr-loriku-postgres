import 'server-only';
import { cache } from 'react';
import { requireStaff } from '@/lib/auth/staff';
import { trFor } from './tr';

/** The signed-in staff member's translator, once per request. */
export const staffTr = cache(async () => trFor((await requireStaff()).staff.language));
