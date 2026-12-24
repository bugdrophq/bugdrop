import type { SubmissionResult } from './variants/public-types';
import type { Receipt as Delivered } from './managed/rich-api';

export type Delivery = SubmissionResult | Delivered;
export type Outcome<R> =
  { status: 'submitted'; result: R } | { status: 'closed' } | { status: 'busy' };
export interface Opened<R> {
  readonly instanceId: string;
  readonly result: Promise<Outcome<R>>;
  close(): void;
}
