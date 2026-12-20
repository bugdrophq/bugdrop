import type {
  CurrentSelectionDependencies,
  CurrentSelector,
  QualifiedFence,
  ProvisionedAuthority,
} from '../../../src/managed/opt-in/outcomes-entry';

// A private consumer can compare the selected version and provide a matching fence.
export function closedSelection(
  provision: (digest: string, ref: string) => Promise<ProvisionedAuthority | undefined>,
  selected?: CurrentSelector
): CurrentSelectionDependencies {
  const sourceEpoch = '44444444-4444-4444-8444-444444444444';
  const fence = (): QualifiedFence | undefined =>
    selected && { ...selected, qualified: true, sourceEpoch };
  return {
    pin: { realm: 'staging', sourceId: 'test', sourceEpoch },
    key: () => undefined,
    fence,
    provision,
  };
}
