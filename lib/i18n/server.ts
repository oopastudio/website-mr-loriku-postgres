import 'server-only';
import { cache } from 'react';
import { requireStaff } from '@/lib/auth/staff';
import { makeTr } from './tr-core';

/** The signed-in staff member's translator, once per request. */
export const staffTr = cache(async () => { await requireStaff(); return makeTr(); });
