// Expected persisted keys and request budgets, independent of the Worker implementation.
export const INSTALLATION_CLEANUP_AUDIT_KEY = 'operations:installation-cleanup:last-success';
export const INSTALLATION_CLEANUP_CHECKPOINT_KEY = 'operations:installation-cleanup:checkpoint';
export const MAX_GITHUB_INSTALLATION_PAGES = 20;
export const INSTALLATION_COUNT_KEY = 'public:github-app-installations:v1';
export const INSTALLATION_RECONCILIATION_AUDIT_KEY =
  'operations:installation-reconciliation:last-success';
export const MAX_CONCURRENT_CLEANUP_OPERATIONS = 6;
export const MAX_SCHEDULED_GITHUB_REQUESTS = 50;
