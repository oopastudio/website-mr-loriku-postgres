// Labels shared by the docket pages and the order page.

export const DOCKET_STATUS: Record<string, string> = {
  draft: 'Draft',
  dispatched: 'Dispatched',
  delivered: 'Delivered',
  delivered_with_exceptions: 'Delivered with exceptions',
  cancelled: 'Cancelled',
};
export const DOCKET_PILL: Record<string, string> = { draft: 'warn', dispatched: 'lim', delivered: 'ok', delivered_with_exceptions: 'bad', cancelled: '' };
export const EXCEPTION: Record<string, string> = { short: 'Short', damaged: 'Damaged', refused: 'Refused' };
