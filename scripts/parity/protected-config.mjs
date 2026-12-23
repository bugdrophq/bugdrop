// Reserved identity for the reviewed Web qualification workflow on protected main.
// Only a separately provisioned protected release adapter may supply its Ed25519
// SPKI bytes and independently pinned SHA-256 fingerprint. No dispatch, environment
// variable, fixture or default key is a trust source in this checkout.
export function protectedQualification() {
  throw new Error('Qualification verification has not been provisioned');
}
