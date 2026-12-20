// Private library boundary. Callers must supply the authority, peer and SQL dependencies.
export { CurrentSelection, controlMac } from './current-selection';
export type {
  CurrentSelectionDependencies,
  CurrentBundle,
  CurrentSelector,
  QualifiedFence,
  ProvisionedAuthority,
  ControlEnvelope,
} from './current-selection';
export { executeScopedOutcome } from './current-adapter';
export type { OutcomePeer, SignedOutcomeReceipt } from './current-adapter';
export { consumeOutcome } from './outcome-consumer';
export type { OutcomePending, OutcomeConsumption } from './outcome-consumer';
export type { OutcomeTransport } from './outcome-dispatcher';
export { outcomeSqlTransport } from './outcome-sql';
export type { OutcomeSqlExecutor } from './outcome-sql';
