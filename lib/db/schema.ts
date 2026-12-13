// All database tables, re-exported from the module that owns them (brief A3: each module owns its tables).
// drizzle-kit reads this file to generate migrations.
export * from '../../modules/catalogue/schema';
export * from '../../modules/platform/schema';
export * from '../../modules/identity/schema';
export * from '../audit/schema';
export * from '../outbox/schema';
export * from '../idempotency/schema';
export * from '../../modules/inventory/schema';
export * from '../../modules/sales/schema';
export * from '../../modules/approvals/schema';
export * from '../../modules/finance/schema';
export * from '../../modules/purchasing/schema';
export * from '../../modules/customers/schema';
export * from '../../modules/reporting/schema';
export * from '../../modules/portal/schema';
export * from '../../modules/orders/schema';
export * from '../../modules/tenders/schema';
export * from '../../modules/wms/schema';
export * from '../../modules/enquiries/schema';
