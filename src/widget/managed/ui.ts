export interface ManagedWidgetAPI {
  open(): void;
  close(): void;
  hide(): void;
  show(): void;
  isOpen(): boolean;
  isButtonVisible(): boolean;
  setTheme(theme: 'light' | 'dark' | 'auto'): void;
}

/** The V1 loader reads a seven-method handle from the shared page. */
export interface ManagedWidgetHost {
  BugDrop?: ManagedWidgetAPI;
  dispatchEvent(event: Event): boolean;
}
