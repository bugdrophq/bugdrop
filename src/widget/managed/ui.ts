export interface ManagedWidgetAPI {
  open(): void;
  close(): void;
  hide(): void;
  show(): void;
  isOpen(): boolean;
  isButtonVisible(): boolean;
  setTheme(theme: 'light' | 'dark' | 'auto'): void;
}
