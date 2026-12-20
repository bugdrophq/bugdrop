import { hex, type Catalog } from './protocol';

// In-process only. The existing authority host owns the revocation table and shared alarm.
export { Admission } from './admission';
export type { AdmissionInput, AdmissionResult, Signer } from './admission';
export { AdmissionStore } from './admission-store';
export { PendingWork, scheduleAlarm } from './pending-work';
export type { OriginalDelivery, PendingCommand } from './pending-work';
export { verifySubmission } from './verifier';
export type { Capability, Catalog, CurrentAuthority } from './protocol';

// Compute the version catalog commitment for private provisioning. This does not
// validate a catalog or authorize a publication.
export function catalogDigest(catalog: Catalog): Promise<string> {
  return hex(
    'bugdrop:version-catalog:v1\0',
    JSON.stringify([
      catalog.schemaVersion,
      catalog.normalizationVersion,
      catalog.server,
      catalog.browser,
      catalog.widget,
    ])
  );
}
