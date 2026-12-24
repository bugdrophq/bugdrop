import type { FlowConfig, FlowOpenOptions } from '../flows/public-types';
import type {
  VariantConfig,
  VariantOpenOptions,
  HeadlessSubmitOptions,
} from '../variants/public-types';
import type { ManagedWidgetAPI } from './ui';

export interface ReportConsent {
  readonly signal: AbortSignal;
  readonly reportConsent: true;
}
export type SessionProvider = () => ReportConsent | null;
export interface Receipt {
  status: 'delivered';
  receiptId: string;
}
export type RichOutcome =
  | { status: 'submitted'; result: Receipt }
  | { status: 'blocked' | 'unavailable' | 'unresolved' | 'busy' | 'closed' };
export interface OpenedReport {
  readonly instanceId: string;
  readonly result: Promise<RichOutcome>;
  close(): void;
}
export interface RichWidgetAPI extends ManagedWidgetAPI {
  registerFlow(config: FlowConfig): {
    readonly id: string;
    open(options?: FlowOpenOptions): OpenedReport;
  };
  registerVariant(config: VariantConfig): {
    readonly id: string;
    open(options?: VariantOpenOptions): OpenedReport;
    mount(
      target: HTMLElement,
      options?: VariantOpenOptions
    ): {
      readonly instanceId: string;
      readonly ready: Promise<void>;
      reset(): void;
      unmount(): void;
    };
    submit(
      answers: Record<string, unknown>,
      options?: Omit<HeadlessSubmitOptions, 'submissionId'>
    ): Promise<Receipt>;
  };
}
