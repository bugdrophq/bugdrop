import { resolveTheme, applyThemeClass, applyCustomStyles } from './theme';
import {
  escapeHtml,
  sanitizeCssFontFamily,
  sanitizeNonNegativePixelValue,
  sanitizeUrl,
} from './sanitize';
import { DEFAULT_ACCENT_COLOR, getAccentHoverColor } from '../defaults';
import { escapeWidgetText, t } from './i18n';
import { manageLegacyModal } from './legacy-modal-accessibility';

declare const __BUGDROP_VERSION__: string;

const MODAL_VIEWPORT_MARGIN_PX = 8;
const DISABLE_MODAL_DRAG_MEDIA_QUERY = '(hover: none), (pointer: coarse)';
const MOBILE_MODAL_MEDIA_QUERY = '(max-width: 640px)';
let modalTitleSequence = 0;

interface WidgetConfig {
  repo: string;
  apiUrl: string;
  position: 'bottom-right' | 'bottom-left';
  theme: 'light' | 'dark' | 'auto';
  accentColor?: string;
  font?: string;
  radius?: string;
  bgColor?: string;
  textColor?: string;
  borderWidth?: string;
  borderColor?: string;
  shadow?: string;
}

export type IssueLinkVisibility = 'public' | 'always' | 'never';

function shouldRenderIssueLink(
  issueUrl: string | undefined,
  isPublic: boolean,
  issueLinkVisibility: IssueLinkVisibility
): boolean {
  const safeIssueUrl = sanitizeUrl(issueUrl);
  return Boolean(
    safeIssueUrl &&
    safeIssueUrl !== 'none' &&
    safeIssueUrl !== '#' &&
    issueLinkVisibility !== 'never' &&
    (isPublic || issueLinkVisibility === 'always')
  );
}

export function injectStyles(shadow: ShadowRoot, config: WidgetConfig) {
  const pos = config.position === 'bottom-left' ? 'left: 0' : 'right: 0';
  const resolved = resolveTheme(config.theme);

  // Determine font settings
  const useInheritFont = config.font === 'inherit';
  const customFont =
    config.font && config.font !== 'inherit' ? sanitizeCssFontFamily(config.font) : null;
  const fontImport =
    useInheritFont || customFont
      ? ''
      : `@import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&display=swap');`;
  const fontFamily = useInheritFont
    ? 'inherit'
    : customFont
      ? `${customFont}, system-ui, sans-serif`
      : `'Space Grotesk', system-ui, sans-serif`;

  // Determine radius settings
  const radiusPx = sanitizeNonNegativePixelValue(config.radius) ?? null;
  const radiusSm = radiusPx !== null ? `${radiusPx}px` : '6px';
  const radiusMd = radiusPx !== null ? `${Math.round(radiusPx * 1.4)}px` : '10px';
  const radiusLg = radiusPx !== null ? `${Math.round(radiusPx * 2)}px` : '14px';

  // Determine border width for CSS variable (still needed by the style block below)
  const borderW = sanitizeNonNegativePixelValue(config.borderWidth) ?? null;

  const styles = document.createElement('style');
  styles.textContent = `
    :host {
      /* Typography */
      --bd-font: ${fontFamily};

      /* Radius */
      --bd-radius-sm: ${radiusSm};
      --bd-radius-md: ${radiusMd};
      --bd-radius-lg: ${radiusLg};

      /* Border */
      --bd-border-width: ${borderW !== null ? `${borderW}px` : '1px'};

      /* Transitions */
      --bd-transition: 0.15s ease;
      --bd-transition-slow: 0.3s cubic-bezier(0.16, 1, 0.3, 1);
    }

    /* Light Theme (Default) */
    .bd-root {
      --bd-bg-primary: #fafaf9;
      --bd-bg-secondary: #f5f5f4;
      --bd-bg-tertiary: #e7e5e4;
      --bd-text-primary: #1c1917;
      --bd-text-secondary: #57534e;
      --bd-text-muted: #a8a29e;
      --bd-border: #e7e5e4;
      --bd-border-style: var(--bd-border-width) solid var(--bd-border);
      --bd-border-focus: ${DEFAULT_ACCENT_COLOR};
      --bd-primary: ${DEFAULT_ACCENT_COLOR};
      --bd-primary-hover: ${getAccentHoverColor(DEFAULT_ACCENT_COLOR)};
      --bd-primary-text: #ffffff;
      --bd-overlay-bg: rgba(0, 0, 0, 0.4);
      --bd-shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.05);
      --bd-shadow-md: 0 4px 12px rgba(0, 0, 0, 0.08);
      --bd-shadow-lg: 0 12px 40px rgba(0, 0, 0, 0.12);
      --bd-shadow-glow: none;
      --bd-success: #22c55e;
      --bd-error: #ef4444;
    }

    /* Dark Theme */
    .bd-root.bd-dark {
      --bd-bg-primary: #0f172a;
      --bd-bg-secondary: #1e293b;
      --bd-bg-tertiary: #334155;
      --bd-text-primary: #f1f5f9;
      --bd-text-secondary: #94a3b8;
      --bd-text-muted: #64748b;
      --bd-border: #334155;
      --bd-border-focus: #22d3ee;
      --bd-primary: #22d3ee;
      --bd-primary-hover: #06b6d4;
      --bd-primary-text: #0f172a;
      --bd-overlay-bg: rgba(0, 0, 0, 0.6);
      --bd-shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.2);
      --bd-shadow-md: 0 4px 12px rgba(0, 0, 0, 0.3);
      --bd-shadow-lg: 0 12px 40px rgba(0, 0, 0, 0.4);
      --bd-shadow-glow: 0 0 40px rgba(34, 211, 238, 0.15);
      --bd-success: #34d399;
      --bd-error: #f87171;
    }

    .bd-root {
      font-family: var(--bd-font);
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
    }

    * {
      box-sizing: border-box;
      font-family: inherit;
    }

    /* Trigger Button (edge label) */
    .bd-trigger {
      position: fixed;
      bottom: 20px;
      ${pos};
      height: 44px;
      min-width: 0;
      padding: 0 0 0 16px;
      border-radius: ${radiusPx !== null ? `${radiusPx * 2}px 0 0 ${radiusPx * 2}px` : '22px 0 0 22px'};
      border: ${borderW !== null ? 'var(--bd-border-style)' : 'none'};
      background: var(--bd-primary);
      color: var(--bd-primary-text);
      cursor: pointer;
      box-shadow:
        var(--bd-shadow-md),
        0 0 0 0 var(--bd-primary);
      z-index: 999999;
      transition: transform var(--bd-transition), box-shadow var(--bd-transition), opacity var(--bd-transition);
      display: flex;
      align-items: center;
      gap: 8px;
      overflow: visible;
      animation: bd-triggerSlideIn 0.4s cubic-bezier(0.16, 1, 0.3, 1);
      touch-action: none;
      user-select: none;
      -webkit-user-select: none;
    }

    .bd-trigger--left {
      padding: 0 16px 0 0;
      border-radius: ${radiusPx !== null ? `0 ${radiusPx * 2}px ${radiusPx * 2}px 0` : '0 22px 22px 0'};
    }

    .bd-trigger--positioned {
      animation: none;
    }

    .bd-trigger:hover {
      transform: scale(1.03);
      box-shadow:
        var(--bd-shadow-lg),
        0 0 20px color-mix(in srgb, var(--bd-primary) 30%, transparent);
    }

    .bd-trigger:active {
      transform: scale(0.97);
    }

    .bd-trigger-icon {
      font-size: 18px;
      line-height: 1;
    }

    .bd-trigger-icon img {
      width: 18px;
      height: 18px;
      object-fit: contain;
      display: block;
    }

    .bd-trigger-label {
      font-size: 14px;
      font-weight: 600;
      letter-spacing: 0;
      white-space: nowrap;
    }

    .bd-trigger-drag-handle {
      align-self: center;
      width: 30px;
      height: calc(100% - 8px);
      margin: 4px;
      border-radius: 7px;
      background: transparent;
      cursor: grab;
      display: flex;
      align-items: center;
      justify-content: center;
      color: var(--bd-primary-text);
      opacity: 0.95;
      touch-action: none;
    }

    .bd-trigger--left .bd-trigger-drag-handle {
      order: -1;
    }

    .bd-trigger-drag-handle:hover,
    .bd-trigger-drag-handle:active,
    .bd-trigger--dragging .bd-trigger-drag-handle {
      background: color-mix(in srgb, var(--bd-primary-text) 18%, transparent);
      opacity: 1;
    }

    .bd-trigger-drag-handle:hover {
      cursor: grab;
    }

    .bd-trigger-drag-handle:active,
    .bd-trigger--dragging .bd-trigger-drag-handle {
      cursor: grabbing;
    }

    .bd-trigger-drag-handle svg {
      display: block;
      width: 14px;
      height: 22px;
      pointer-events: none;
    }

    @keyframes bd-triggerSlideIn {
      from {
        opacity: 0;
        transform: translateY(20px) scale(0.9);
      }
      to {
        opacity: 1;
        transform: translateY(0) scale(1);
      }
    }

    /* Pull Tab (shown after dismissal) */
    .bd-pull-tab {
      position: fixed;
      bottom: 20px;
      right: 0;
      width: 24px;
      height: 48px;
      border-radius: 8px 0 0 8px;
      border: none;
      background: var(--bd-primary);
      color: var(--bd-primary-text);
      cursor: pointer;
      box-shadow: -2px 4px 12px color-mix(in srgb, var(--bd-primary) 30%, transparent);
      z-index: 999999;
      transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1);
      display: flex;
      align-items: center;
      justify-content: center;
      animation: bd-pullTabSlideIn 0.3s cubic-bezier(0.16, 1, 0.3, 1);
    }

    .bd-pull-tab:hover {
      width: 32px;
      box-shadow: -4px 6px 16px color-mix(in srgb, var(--bd-primary) 40%, transparent);
    }

    .bd-pull-tab:active {
      width: 28px;
    }

    .bd-pull-tab-chevron {
      font-size: 16px;
      font-weight: bold;
      transition: transform 0.2s;
    }

    .bd-pull-tab:hover .bd-pull-tab-chevron {
      transform: translateX(-2px);
    }

    /* Pull tab position for bottom-left */
    .bd-pull-tab--left {
      right: auto;
      left: 0;
      border-radius: 0 8px 8px 0;
      box-shadow: 2px 4px 12px color-mix(in srgb, var(--bd-primary) 30%, transparent);
    }

    .bd-pull-tab--left:hover {
      box-shadow: 4px 6px 16px color-mix(in srgb, var(--bd-primary) 40%, transparent);
    }

    .bd-pull-tab--left .bd-pull-tab-chevron {
      transform: rotate(180deg);
    }

    .bd-pull-tab--left:hover .bd-pull-tab-chevron {
      transform: rotate(180deg) translateX(-2px);
    }

    @media (max-width: 640px) {
      .bd-pull-tab {
        bottom: 16px;
        height: 44px;
        width: 22px;
      }

      .bd-pull-tab:hover {
        width: 28px;
      }
    }

    /* Touch devices - always slightly expanded */
    @media (hover: none) {
      .bd-pull-tab {
        width: 28px;
      }
    }

    /* Dismissible close button */
    .bd-trigger-close {
      position: absolute;
      top: -4px;
      right: 4px;
      width: 20px;
      height: 20px;
      border-radius: 50%;
      border: none;
      background: var(--bd-text-primary);
      color: var(--bd-bg-primary);
      font-size: 14px;
      font-weight: 600;
      line-height: 1;
      cursor: pointer;
      opacity: 0;
      pointer-events: none;
      transform: scale(0.8);
      transition: opacity var(--bd-transition), transform var(--bd-transition);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 0;
      box-shadow: var(--bd-shadow-sm);
    }

    .bd-trigger--left .bd-trigger-close {
      right: auto;
      left: 36px;
    }

    .bd-trigger--right .bd-trigger-close {
      right: 36px;
    }

    .bd-trigger:hover .bd-trigger-close,
    .bd-trigger-close:focus-visible {
      opacity: 1;
      pointer-events: auto;
      transform: scale(1);
    }

    .bd-trigger-close:hover {
      background: var(--bd-error);
      color: white;
    }

    /* Opt-in vertical launcher and its restore control */
    .bd-trigger.bd-trigger--tab,
    .bd-pull-tab.bd-pull-tab--lower {
      top: 30%;
      bottom: 0;
      margin-block: auto;
    }

    .bd-trigger.bd-trigger--tab {
      width: 44px;
      height: max-content;
      min-height: 44px;
      max-height: calc(70dvh - 24px);
      padding: 12px 0;
      border-radius: var(--bd-radius-md) 0 0 var(--bd-radius-md);
      flex-direction: column;
      justify-content: center;
      touch-action: manipulation;
    }

    @supports (color: contrast-color(black)) {
      .bd-trigger.bd-trigger--tab {
        color: contrast-color(var(--bd-primary));
      }
    }

    .bd-trigger--tab.bd-trigger--left {
      border-radius: 0 var(--bd-radius-md) var(--bd-radius-md) 0;
      --bd-trigger-slide-offset: -100px;
    }

    .bd-trigger--tab:not(.bd-trigger--dismissing, .bd-trigger--restoring) {
      animation: none;
    }

    .bd-trigger--tab:hover,
    .bd-trigger--tab:active {
      transform: none;
    }

    .bd-trigger--tab:focus-visible {
      outline: 2px solid currentColor;
      outline-offset: -4px;
    }

    .bd-trigger--tab .bd-trigger-label {
      writing-mode: vertical-rl;
      text-orientation: sideways;
      min-height: 0;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .bd-trigger--tab.bd-trigger--right .bd-trigger-label {
      rotate: 180deg;
    }

    .bd-trigger--tab .bd-trigger-close {
      top: -10px;
      left: calc(50% - 10px);
      right: auto;
    }

    /* Modal Overlay */
    .bd-overlay {
      position: fixed;
      inset: 0;
      background: var(--bd-overlay-bg);
      z-index: 1000000;
      display: flex;
      align-items: center;
      justify-content: center;
      animation: bd-fadeIn 0.2s ease;
    }

    /* Modal */
    .bd-modal {
      color: var(--bd-text-primary);
      background: var(--bd-bg-primary);
      border-radius: var(--bd-radius-lg);
      border: var(--bd-border-style);
      box-shadow: var(--bd-shadow-lg), var(--bd-shadow-glow);
      max-width: 600px;
      width: 90%;
      max-height: 90vh;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      animation: bd-slideUp var(--bd-transition-slow);
    }

    .bd-modal--positioned {
      position: fixed;
      margin: 0;
      animation: none;
    }

    .bd-modal--dragging {
      user-select: none;
    }

    .bd-modal--annotator {
      /* The fixed overlay can be smaller than viewport units under host CSS zoom. */
      max-height: min(90vh, 100%);
      width: min(96vw, 1100px);
      max-width: 1100px;
      position: relative;
    }

    .bd-annotation-nav, .bd-annotation-send, .bd-annotation-review-instruction {
      display: none;
    }

    .bd-annotation-instruction {
      margin: 0 0 12px;
      color: var(--bd-text-secondary);
      font-size: 13px;
    }

    .bd-retake-confirm[hidden] { display: none; }
    .bd-retake-confirm {
      position: absolute;
      inset: 0;
      z-index: 5;
      display: grid;
      place-items: center;
      padding: 20px;
      background: var(--bd-overlay-bg);
    }
    .bd-retake-confirm-card {
      width: min(100%, 400px);
      padding: 20px;
      border-radius: var(--bd-radius-lg);
      background: var(--bd-bg-primary);
      box-shadow: var(--bd-shadow-lg);
    }
    .bd-retake-confirm-card h3 { margin: 0 0 8px; color: var(--bd-text-primary); }
    .bd-retake-confirm-card p { margin: 0 0 20px; color: var(--bd-text-secondary); }
    .bd-retake-confirm-card .bd-btn { min-height: 44px; margin: 4px 4px 4px 0; }

    /* Modal Header */
    .bd-header {
      position: relative;
      padding: 16px 20px;
      border-bottom: var(--bd-border-style);
      display: flex;
      justify-content: space-between;
      align-items: center;
      background: var(--bd-bg-primary);
      animation: bd-fadeIn 0.2s ease 0.05s both;
      cursor: grab;
      user-select: none;
      touch-action: none;
    }

    .bd-modal-drag-indicator {
      position: absolute;
      top: 6px;
      left: 50%;
      transform: translateX(-50%);
      width: 28px;
      height: 10px;
      display: grid;
      grid-template-columns: repeat(3, 4px);
      grid-auto-rows: 4px;
      gap: 3px 5px;
      justify-content: center;
      align-content: center;
      color: var(--bd-text-muted);
      opacity: 0.8;
      pointer-events: none;
    }

    .bd-modal-drag-indicator span {
      width: 4px;
      height: 4px;
      border-radius: 50%;
      background: currentColor;
    }

    .bd-modal--dragging .bd-header {
      cursor: grabbing;
    }

    .bd-title {
      margin: 0;
      font-size: 18px;
      font-weight: 600;
      letter-spacing: -0.02em;
      color: var(--bd-text-primary);
    }

    .bd-close {
      width: 32px;
      height: 32px;
      display: flex;
      align-items: center;
      justify-content: center;
      background: transparent;
      border: none;
      border-radius: var(--bd-radius-sm);
      font-size: 24px;
      cursor: pointer;
      color: var(--bd-text-secondary);
      padding: 0;
      line-height: 1;
      transition: background var(--bd-transition), color var(--bd-transition);
    }

    .bd-close:hover {
      background: var(--bd-bg-secondary);
      color: var(--bd-text-primary);
    }

    /* Modal Body with staggered animation */
    .bd-body {
      padding: 20px;
      overflow-y: auto;
      flex: 1;
    }

    .bd-modal--annotator .bd-body {
      padding-top: 0;
    }

    .bd-body > *:nth-child(1) { animation: bd-fadeIn 0.2s ease 0.1s both; }
    .bd-body > *:nth-child(2) { animation: bd-fadeIn 0.2s ease 0.15s both; }
    .bd-body > *:nth-child(3) { animation: bd-fadeIn 0.2s ease 0.2s both; }
    .bd-body > *:nth-child(4) { animation: bd-fadeIn 0.2s ease 0.25s both; }
    .bd-body > *:nth-child(5) { animation: bd-fadeIn 0.2s ease 0.3s both; }

    .bd-version {
      text-align: center;
      padding: 4px 0;
      font-size: 0.7rem;
      color: var(--bd-text-secondary);
      opacity: 0.5;
    }

    /* Form Elements */
    .bd-form-group {
      margin-bottom: 16px;
    }

    .bd-label {
      display: block;
      margin-bottom: 6px;
      font-weight: 500;
      font-size: 13px;
      color: var(--bd-text-secondary);
      letter-spacing: 0.01em;
    }

    .bd-input, .bd-textarea {
      width: 100%;
      padding: 12px 14px;
      background: var(--bd-bg-primary);
      border: var(--bd-border-style);
      border-radius: var(--bd-radius-sm);
      font-size: 14px;
      color: var(--bd-text-primary);
      transition: border-color var(--bd-transition), box-shadow var(--bd-transition);
    }

    .bd-input::placeholder, .bd-textarea::placeholder {
      color: var(--bd-text-muted);
    }

    .bd-input:focus, .bd-textarea:focus {
      outline: none;
      border-color: var(--bd-border-focus);
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--bd-border-focus) 15%, transparent);
    }

    .bd-custom-accent :focus-visible {
      outline: 3px solid var(--bd-border-focus);
      outline-offset: 4px;
      box-shadow: 0 0 0 2px #fff, 0 0 0 4px #000;
    }

    [data-role="receipt"] { overflow-wrap: anywhere; }
    .bd-textarea {
      min-height: 100px;
      resize: vertical;
    }

    /* Buttons */
    .bd-btn {
      padding: 11px 20px;
      border-radius: var(--bd-radius-sm);
      font-size: 14px;
      font-weight: 500;
      cursor: pointer;
      transition: all var(--bd-transition);
      position: relative;
    }

    .bd-btn-primary {
      background: var(--bd-primary);
      color: var(--bd-primary-text);
      border: none;
      box-shadow: var(--bd-shadow-sm);
    }

    .bd-btn-primary:hover {
      background: var(--bd-primary-hover);
      box-shadow: var(--bd-shadow-md);
    }

    /* Keep the evaluated foreground paired with its original accent. */
    .bd-custom-accent .bd-btn-primary:hover {
      background: var(--bd-primary);
    }

    .bd-dark .bd-btn-primary:hover {
      box-shadow: var(--bd-shadow-md), 0 0 20px rgba(34, 211, 238, 0.2);
    }

    .bd-btn-secondary {
      background: var(--bd-bg-primary);
      border: var(--bd-border-style);
      color: var(--bd-text-primary);
    }

    .bd-btn-secondary:hover {
      background: var(--bd-bg-secondary);
    }

    .bd-btn-quiet {
      background: transparent;
      border: none;
      color: var(--bd-text-secondary);
      padding-left: 12px;
      padding-right: 12px;
    }

    .bd-btn-quiet:hover {
      background: var(--bd-bg-secondary);
      color: var(--bd-text-primary);
    }

    .bd-btn:disabled {
      opacity: 0.6;
      cursor: not-allowed;
    }

    .bd-evidence-block {
      margin: 8px 0 16px;
    }

    .bd-evidence-row {
      display: grid;
      grid-template-columns: minmax(220px, 1fr) auto;
      align-items: center;
      gap: 14px;
    }

    .bd-screenshot-control {
      min-height: 36px;
      display: flex;
      align-items: center;
      gap: 10px;
      padding-top: 3px;
    }

    .bd-checkbox {
      width: 18px;
      height: 18px;
      accent-color: var(--bd-primary);
      cursor: pointer;
      flex: 0 0 auto;
    }

    .bd-checkbox-label {
      color: var(--bd-text-secondary);
      cursor: pointer;
      font-size: 0.95rem;
      line-height: 1.35;
      user-select: none;
    }

    .bd-upload-group {
      min-width: 0;
      justify-self: end;
    }

    .bd-upload-row {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .bd-upload-button {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-height: 32px;
      padding: 6px 9px;
      font-size: 13px;
      white-space: nowrap;
    }

    .bd-upload-icon {
      width: 14px;
      height: 14px;
      flex: 0 0 auto;
    }

    .bd-upload-input {
      display: none;
    }

    .bd-upload-list {
      display: grid;
      gap: 6px;
      margin-top: 10px;
    }

    .bd-upload-item {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto 28px;
      align-items: center;
      gap: 8px;
      min-height: 34px;
      padding: 5px 5px 5px 10px;
      background: var(--bd-bg-secondary);
      border: var(--bd-border-style);
      border-radius: var(--bd-radius-sm);
    }

    .bd-upload-item--image {
      grid-template-columns: 40px minmax(0, 1fr) auto 28px;
    }

    .bd-upload-item__preview {
      display: block;
      width: 40px;
      height: 40px;
      object-fit: contain;
      border-radius: var(--bd-radius-sm);
    }

    .bd-upload-item__name {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: var(--bd-text-primary);
      font-size: 13px;
    }

    .bd-upload-item__meta {
      color: var(--bd-text-secondary);
      font-size: 12px;
      white-space: nowrap;
    }

    .bd-upload-remove {
      width: 28px;
      height: 28px;
      display: inline-grid;
      place-items: center;
      border: none;
      border-radius: var(--bd-radius-sm);
      background: transparent;
      color: var(--bd-text-secondary);
      cursor: pointer;
      font-size: 20px;
      line-height: 1;
      transition: background var(--bd-transition), color var(--bd-transition);
    }

    .bd-upload-remove:hover {
      background: var(--bd-bg-tertiary);
      color: var(--bd-text-primary);
    }

    /* Loading States */
    .bd-btn--loading {
      color: transparent !important;
      pointer-events: none;
    }

    .bd-btn--loading::after {
      content: '';
      position: absolute;
      width: 16px;
      height: 16px;
      top: 50%;
      left: 50%;
      margin: -8px 0 0 -8px;
      border: 2px solid currentColor;
      border-color: var(--bd-primary-text) transparent var(--bd-primary-text) transparent;
      border-radius: 50%;
      animation: bd-spin 0.8s linear infinite;
    }

    .bd-spinner {
      width: 20px;
      height: 20px;
      border: 2px solid var(--bd-border);
      border-top-color: var(--bd-primary);
      border-radius: 50%;
      animation: bd-spin 0.8s linear infinite;
    }

    .bd-spinner--lg {
      width: 32px;
      height: 32px;
      border-width: 3px;
    }

    .bd-loading-overlay {
      position: absolute;
      inset: 0;
      background: var(--bd-bg-primary);
      opacity: 0.95;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 12px;
      z-index: 10;
      border-radius: var(--bd-radius-lg);
    }

    .bd-loading-text {
      font-size: 14px;
      color: var(--bd-text-secondary);
      font-weight: 500;
    }

    .bd-skeleton {
      background: linear-gradient(
        90deg,
        var(--bd-bg-secondary) 0%,
        var(--bd-bg-tertiary) 50%,
        var(--bd-bg-secondary) 100%
      );
      background-size: 200% 100%;
      animation: bd-shimmer 1.5s ease-in-out infinite;
      border-radius: var(--bd-radius-sm);
    }

    /* Error States */
    .bd-error-message {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      padding: 12px 14px;
      background: rgba(239, 68, 68, 0.1);
      border: 1px solid rgba(239, 68, 68, 0.2);
      border-radius: var(--bd-radius-sm);
      color: var(--bd-error);
      font-size: 13px;
      margin-bottom: 16px;
    }

    .bd-dark .bd-error-message {
      background: rgba(248, 113, 113, 0.1);
      border-color: rgba(248, 113, 113, 0.2);
    }

    .bd-error-message__icon {
      flex-shrink: 0;
      width: 16px;
      height: 16px;
    }

    .bd-error-message__text {
      flex: 1;
      line-height: 1.4;
    }

    .bd-error-message__retry {
      background: none;
      border: none;
      color: inherit;
      font-weight: 600;
      cursor: pointer;
      text-decoration: underline;
      padding: 0;
      font-size: 13px;
    }

    .bd-input--error, .bd-textarea--error {
      border-color: var(--bd-error) !important;
    }

    /* Success Modal */
    .bd-success-content {
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      padding: 8px 0 16px;
    }

    .bd-success-icon {
      width: 56px;
      height: 56px;
      border-radius: 50%;
      background: var(--bd-success);
      display: flex;
      align-items: center;
      justify-content: center;
      margin-bottom: 16px;
    }

    .bd-success-icon svg {
      width: 28px;
      height: 28px;
      color: white;
    }

    .bd-success-issue {
      margin: 0 0 12px;
      color: var(--bd-text-primary);
      font-size: 15px;
    }

    .bd-issue-link {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      color: var(--bd-primary);
      text-decoration: none;
      font-weight: 500;
      font-size: 14px;
      padding: 8px 16px;
      border-radius: var(--bd-radius-sm);
      background: var(--bd-bg-secondary);
      transition: background var(--bd-transition), color var(--bd-transition);
    }

    .bd-issue-link:hover {
      background: var(--bd-bg-tertiary);
      color: var(--bd-primary-hover);
    }

    .bd-issue-link svg {
      flex-shrink: 0;
    }

    .bd-powered-by {
      margin-top: 12px;
      padding-top: 12px;
      border-top: 1px solid var(--bd-border);
      text-align: center;
    }

    .bd-powered-by a {
      color: var(--bd-text-secondary);
      text-decoration: none;
      font-size: 12px;
      transition: color var(--bd-transition);
    }

    .bd-powered-by a:hover {
      color: var(--bd-text-primary);
    }

    .bd-input--error:focus, .bd-textarea--error:focus {
      box-shadow: 0 0 0 3px rgba(239, 68, 68, 0.15) !important;
    }

    .bd-field-error {
      color: var(--bd-error);
      font-size: 12px;
      margin-top: 4px;
    }

    /* Actions */
    .bd-actions {
      display: flex;
      gap: 12px;
      justify-content: flex-end;
      margin-top: 20px;
    }

    .bd-success-actions {
      justify-content: center;
    }

    .bd-screenshot-actions {
      flex-wrap: wrap;
      gap: 8px;
    }

    /* Tools Toolbar */
    .bd-tools {
      display: flex;
      gap: 6px;
      padding: 8px;
      background: var(--bd-bg-secondary);
      border: var(--bd-border-style);
      border-radius: var(--bd-radius-md);
      margin-bottom: 12px;
    }

    .bd-tool {
      padding: 8px 14px;
      background: transparent;
      border: none;
      border-radius: var(--bd-radius-sm);
      font-size: 13px;
      font-weight: 500;
      color: var(--bd-text-secondary);
      cursor: pointer;
      transition: all var(--bd-transition);
    }

    .bd-tool:hover {
      background: var(--bd-bg-tertiary);
      color: var(--bd-text-primary);
    }

    .bd-tool.active {
      background: var(--bd-bg-primary);
      color: var(--bd-primary);
      box-shadow: var(--bd-shadow-sm);
    }

    .bd-tool-icon { margin-right: 4px; }

    .bd-annotation-stage {
      min-height: 240px;
      max-height: min(58vh, 620px);
      padding: 18px;
      border: 1px solid var(--bd-border, #e7e5e4);
      border-radius: var(--bd-radius-md);
      background:
        linear-gradient(45deg, var(--bd-bg-secondary) 25%, transparent 25%),
        linear-gradient(-45deg, var(--bd-bg-secondary) 25%, transparent 25%),
        linear-gradient(45deg, transparent 75%, var(--bd-bg-secondary) 75%),
        linear-gradient(-45deg, transparent 75%, var(--bd-bg-secondary) 75%),
        var(--bd-bg-primary);
      background-position: 0 0, 0 8px, 8px -8px, -8px 0;
      background-size: 16px 16px;
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--bd-border) 60%, transparent);
      display: block;
      overflow: auto;
      overscroll-behavior: contain;
    }

    .bd-annotation-stage canvas {
      display: block;
      touch-action: none;
      max-width: none;
      max-height: none;
      width: 100%;
      height: auto;
      margin-inline: auto;
      background: #ffffff;
      box-shadow: var(--bd-shadow-md);
    }

    .bd-view-controls {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      margin: 8px 0;
    }

    .bd-view-controls .bd-tool {
      min-width: 0;
    }

    .bd-zoom-level {
      min-width: 42px;
      text-align: center;
      font-size: 12px;
      color: var(--bd-text-secondary);
    }

    .bd-view-toggle { display: none; }

    /* Preview */
    .bd-preview {
      border: var(--bd-border-style);
      border-radius: var(--bd-radius-md);
      overflow: hidden;
      margin-bottom: 16px;
      box-shadow: var(--bd-shadow-sm);
    }

    .bd-preview img {
      width: 100%;
      display: block;
    }

    /* Toast Notifications */
    .bd-toast {
      position: fixed;
      bottom: 100px;
      right: 20px;
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 14px 18px;
      border-radius: var(--bd-radius-md);
      color: white;
      font-size: 14px;
      font-weight: 500;
      z-index: 1000001;
      box-shadow: var(--bd-shadow-lg);
      animation: bd-slideIn 0.3s ease;
    }

    .bd-toast.success {
      background: var(--bd-success);
    }

    .bd-toast.error {
      background: var(--bd-error);
    }

    /* Animations */
    @keyframes bd-fadeIn {
      from { opacity: 0; transform: translateY(8px); }
      to { opacity: 1; transform: translateY(0); }
    }

    @keyframes bd-slideUp {
      from { opacity: 0; transform: translateY(24px) scale(0.96); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }

    @keyframes bd-slideIn {
      from { transform: translateX(100%); opacity: 0; }
      to { transform: translateX(0); opacity: 1; }
    }

    @keyframes bd-pullTabSlideIn {
      from { transform: translateX(100%); opacity: 0; }
      to { transform: translateX(0); opacity: 1; }
    }

    /* Directional animations for dismiss/restore */
    @keyframes bd-triggerSlideInFromRight {
      from {
        opacity: 0;
        transform: translateX(var(--bd-trigger-slide-offset, 100px)) scale(0.8);
      }
      to {
        opacity: 1;
        transform: translateX(0) scale(1);
      }
    }

    @keyframes bd-triggerSlideOutToRight {
      from {
        opacity: 1;
        transform: translateX(0) scale(1);
      }
      to {
        opacity: 0;
        transform: translateX(var(--bd-trigger-slide-offset, 100px)) scale(0.8);
      }
    }

    .bd-trigger--dismissing {
      animation: bd-triggerSlideOutToRight 0.3s cubic-bezier(0.4, 0, 1, 1) forwards;
    }

    .bd-trigger--restoring {
      animation: bd-triggerSlideInFromRight 0.4s cubic-bezier(0.16, 1, 0.3, 1);
    }

    @keyframes bd-spin {
      to { transform: rotate(360deg); }
    }

    @keyframes bd-shimmer {
      0% { background-position: 200% 0; }
      100% { background-position: -200% 0; }
    }

    /* Mobile Responsiveness */
    @media (max-width: 640px) {
      .bd-trigger {
        height: 40px;
        padding: 0 0 0 14px;
        bottom: 16px;
        gap: 6px;
      }

      .bd-trigger--left {
        padding: 0 14px 0 0;
      }

      .bd-trigger-drag-handle {
        width: 28px;
      }

      .bd-trigger-icon {
        font-size: 16px;
      }

      .bd-trigger-icon img {
        width: 16px;
        height: 16px;
      }

      .bd-trigger-label {
        font-size: 13px;
      }

      .bd-overlay {
        align-items: flex-end;
      }

      .bd-modal {
        width: 100%;
        max-width: 100%;
        max-height: 95vh;
        border-radius: var(--bd-radius-lg) var(--bd-radius-lg) 0 0;
        animation: bd-slideUpMobile var(--bd-transition-slow);
      }

      .bd-modal--positioned {
        position: static;
        width: 100%;
      }

      .bd-modal--annotator {
        width: calc(100% - 16px);
        max-width: calc(100% - 16px);
      }

      .bd-header {
        padding: 16px;
        position: sticky;
        top: 0;
        z-index: 1;
      }

      .bd-close {
        width: 44px;
        height: 44px;
        font-size: 28px;
      }

      .bd-body {
        padding: 16px;
        padding-bottom: 32px;
      }

      .bd-btn {
        padding: 14px 24px;
        font-size: 16px;
        min-height: 48px;
      }

      .bd-input, .bd-textarea {
        padding: 14px;
        font-size: 16px;
        min-height: 48px;
      }

      .bd-category-option {
        gap: 4px !important;
        padding: 8px !important;
        min-width: max-content;
        flex: 1 1 auto !important;
      }

      .bd-category-selector {
        flex-wrap: wrap;
      }

      .bd-category-option span {
        font-size: 0.85rem !important;
        white-space: nowrap;
      }

      .bd-textarea {
        min-height: 120px;
      }

      .bd-evidence-row {
        grid-template-columns: minmax(0, 1fr) auto;
        gap: 8px;
      }

      .bd-upload-button {
        min-height: 34px;
        padding: 7px 10px;
        font-size: 14px;
      }

      .bd-actions {
        flex-direction: column-reverse;
        gap: 8px;
      }

      .bd-actions .bd-btn {
        width: 100%;
      }

      .bd-screenshot-actions {
        flex-direction: column;
      }

      .bd-tools {
        flex-wrap: wrap;
      }

      .bd-annotation-stage {
        min-height: 180px;
        max-height: 46vh;
        padding: 12px;
      }

      .bd-tool {
        flex: 1;
        min-width: calc(50% - 4px);
        justify-content: center;
        padding: 12px;
        text-align: center;
      }

      .bd-view-controls .bd-tool {
        flex: 0 1 auto;
        min-width: 44px;
        min-height: 44px;
        padding: 10px;
        touch-action: manipulation;
      }

      .bd-toast {
        left: 16px;
        right: 16px;
        bottom: 80px;
        justify-content: center;
      }
    }

    @keyframes bd-slideUpMobile {
      from { opacity: 0; transform: translateY(100%); }
      to { opacity: 1; transform: translateY(0); }
    }

    @media (max-width: 640px), (max-width: 1024px) and (max-height: 500px) {
      .bd-modal--annotator {
        width: 100%;
        max-width: 100%;
        height: 100dvh;
        max-height: min(100dvh, 100%);
        border-radius: 0;
        padding-left: env(safe-area-inset-left, 0px);
        padding-right: env(safe-area-inset-right, 0px);
      }
      .bd-modal--annotator .bd-header {
        flex: none;
        padding: 6px 12px;
        cursor: default;
        touch-action: auto;
      }
      .bd-modal--annotator .bd-title { font-size: 15px; }
      .bd-modal--annotator .bd-close {
        width: 44px;
        height: 44px;
        flex: none;
        font-size: 28px;
      }
      .bd-modal--annotator .bd-body {
        display: flex;
        flex-direction: column;
        min-height: 0;
        overflow: hidden;
        padding: 0;
      }
      .bd-annotation-nav {
        order: 0;
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        align-items: center;
        gap: 6px;
        padding: 8px 10px;
        border-bottom: var(--bd-border-style);
      }
      .bd-annotation-nav .bd-btn {
        width: 100%;
        min-height: 48px;
        padding: 8px;
        font-size: 14px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .bd-annotation-retake, .bd-annotation-back { grid-column: 1; grid-row: 1; }
      .bd-annotation-next { grid-column: 2; grid-row: 1; }
      .bd-annotation-back { display: none; }
      .bd-annotation-notes {
        order: 1;
        flex: none;
        max-height: min(20vh, 110px);
        overflow-y: auto;
        padding: 8px 14px 0;
      }
      .bd-annotation-notes .bd-redaction-note { margin-bottom: 6px !important; }
      .bd-annotation-instruction { display: none; }
      .bd-canvas-area {
        order: 2;
        display: flex;
        flex: 1 1 auto;
        flex-direction: column;
        min-height: 0;
        position: relative;
      }
      .bd-modal--annotator .bd-view-toggle {
        position: absolute;
        z-index: 2;
        top: 8px;
        right: 18px;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        min-width: 88px;
        min-height: 44px;
        padding: 0 10px;
        border: var(--bd-border-style);
        border-radius: 999px;
        background: var(--bd-bg-primary);
        box-shadow: var(--bd-shadow-md);
        color: var(--bd-text-primary);
      }
      .bd-modal--annotator .bd-view-controls {
        display: none;
        position: absolute;
        z-index: 1;
        top: 58px;
        right: 18px;
        flex-wrap: nowrap;
        justify-content: center;
        gap: 0;
        margin: 0;
        padding: 2px;
        border: var(--bd-border-style);
        border-radius: 999px;
        background: var(--bd-bg-primary);
        box-shadow: var(--bd-shadow-md);
      }
      .bd-modal--annotator .bd-canvas-area--view-open .bd-view-controls { display: flex; }
      .bd-modal--annotator .bd-view-controls .bd-tool {
        flex: none;
        width: 44px;
        height: 44px;
        padding: 0;
        color: var(--bd-text-primary);
      }
      .bd-modal--annotator .bd-zoom-level { color: var(--bd-text-primary); }
      .bd-modal--annotator .bd-view-controls [data-view="fit"] { display: none; }
      .bd-modal--annotator .bd-view-controls [data-view="reset"] { font-size: 0; }
      .bd-modal--annotator .bd-view-controls [data-view="reset"]::before { content: '↺'; font-size: 24px; }
      .bd-modal--annotator .bd-annotation-stage {
        flex: 1 1 auto;
        min-height: 0;
        max-height: none;
        margin: 0 10px 8px;
        padding: 10px;
      }
      .bd-modal--annotator .bd-tools {
        order: 3;
        display: grid;
        grid-template-columns: repeat(6, minmax(0, 1fr));
        flex: none;
        gap: 4px;
        margin: 0;
        padding: 8px 10px;
        border-radius: 0;
      }
      .bd-modal--annotator .bd-tools .bd-tool {
        min-width: 0;
        width: 100%;
        min-height: 60px;
        padding: 6px 2px;
        overflow: hidden;
        touch-action: manipulation;
      }
      .bd-modal--annotator .bd-tool-icon {
        display: block;
        margin: 0 auto 2px;
        font-size: 20px;
        line-height: 22px;
      }
      .bd-modal--annotator .bd-tool-label {
        display: block;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 10px;
      }
      .bd-modal--annotator .bd-actions { display: none; }
      .bd-annotation-send {
        order: 4;
        padding: 10px 14px;
        border-top: var(--bd-border-style);
      }
      .bd-annotation-send .bd-btn { width: 100%; min-height: 48px; }
      .bd-annotation--review .bd-annotation-retake,
      .bd-annotation--review .bd-annotation-next,
      .bd-annotation--review .bd-tools,
      .bd-annotation--review .bd-view-toggle,
      .bd-annotation--review .bd-view-controls,
      .bd-annotation--review .bd-annotation-instruction { display: none; }
      .bd-annotation--review .bd-annotation-back,
      .bd-annotation--review .bd-annotation-review-instruction,
      .bd-annotation--review .bd-annotation-send { display: block; }
      .bd-annotation--review .bd-annotation-stage canvas { pointer-events: none; }
      .bd-annotation--review .bd-annotation-stage { touch-action: pan-x pan-y; }
    }

    @media (max-width: 360px) {
      .bd-annotation-nav .bd-btn { font-size: 12px; }
      .bd-modal--annotator .bd-tool-label { display: none; }
      .bd-modal--annotator .bd-tools .bd-tool { min-height: 52px; }
      .bd-modal--annotator .bd-tool-icon { margin-bottom: 0; font-size: 24px; }
    }

    @media (max-height: 500px) and (max-width: 1024px) {
      .bd-modal--annotator .bd-annotation-notes { max-height: 46px; }
      .bd-modal--annotator .bd-tools .bd-tool { min-height: 48px; }
    }

    /* Touch-friendly hover states */
    @media (hover: none) {
      .bd-trigger:hover {
        transform: none;
        box-shadow: var(--bd-shadow-md);
      }

      .bd-trigger:active {
        transform: scale(0.97);
      }

      /* Always show close button on touch devices */
      .bd-trigger-close {
        opacity: 1;
        pointer-events: auto;
        transform: scale(1);
      }

      .bd-header {
        cursor: default;
        user-select: auto;
        touch-action: auto;
      }

      .bd-modal-drag-indicator {
        display: none;
      }

      .bd-btn:hover {
        background: inherit;
      }

      .bd-btn-primary:hover {
        background: var(--bd-primary);
      }

      .bd-btn-primary:active {
        background: var(--bd-primary-hover);
      }

      .bd-btn-secondary:hover {
        background: var(--bd-bg-primary);
      }

      .bd-btn-secondary:active {
        background: var(--bd-bg-secondary);
      }
    }

    /* Safe area support for notched devices */
    @supports (padding-bottom: env(safe-area-inset-bottom)) {
      .bd-modal {
        padding-bottom: env(safe-area-inset-bottom);
      }
    }

    /* Reduced motion preference */
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after {
        animation-duration: 0.01ms !important;
        animation-iteration-count: 1 !important;
        transition-duration: 0.01ms !important;
      }
    }
  `;

  shadow.appendChild(styles);
  // Keep the launcher usable while WebKit waits for an optional font stylesheet.
  if (fontImport) {
    const fonts = document.createElement('style');
    fonts.textContent = fontImport;
    shadow.appendChild(fonts);
  }

  // Create root wrapper and apply theme class + custom styles
  const root = document.createElement('div');
  root.className = 'bd-root';
  applyThemeClass(root, resolved);
  applyCustomStyles(root, config, resolved);

  shadow.appendChild(root);

  return root;
}

export function redactionNoteHtml(message: string): string {
  return `<p class="bd-redaction-note" style="margin: 0 0 12px; padding: 8px 12px; background: var(--bd-warning-bg, #fff8e1); border-radius: 6px; font-size: 13px; color: var(--bd-text-secondary);">${escapeHtml(message)}</p>`;
}

export function createModal(
  container: HTMLElement,
  title: string,
  content: string,
  showVersion: boolean = false,
  modalClass: string = ''
): HTMLElement {
  const overlay = document.createElement('div');
  overlay.className = 'bd-overlay';
  const modalClasses = ['bd-modal', modalClass].filter(Boolean).join(' ');

  const versionBadge = showVersion
    ? `<div class="bd-version">BugDrop v${typeof __BUGDROP_VERSION__ !== 'undefined' ? __BUGDROP_VERSION__ : 'dev'}</div>`
    : '';
  const titleId = `bd-modal-title-${++modalTitleSequence}`;
  const flowCapture = container.dataset.flowCapture === 'true';
  const progress = flowCapture
    ? `<p class="bd-flow-progress">${escapeHtml(container.dataset.flowProgress ?? '')}</p>`
    : '';

  overlay.innerHTML = `
    <div class="${modalClasses}" role="dialog" aria-modal="true" aria-labelledby="${titleId}" tabindex="-1">
      <div class="bd-header">
        ${
          flowCapture
            ? ''
            : `<span class="bd-modal-drag-indicator" aria-hidden="true">
          <span></span><span></span><span></span>
          <span></span><span></span><span></span>
        </span>`
        }
        ${progress}
        <h2 class="bd-title" id="${titleId}">${escapeHtml(title)}</h2>
        <button class="bd-close" type="button" aria-label="${escapeHtml(t().closeDialog)}">&times;</button>
      </div>
      <div class="bd-body">
        ${content}
      </div>
      ${versionBadge}
    </div>
  `;

  container.appendChild(overlay);
  manageLegacyModal(container, overlay);
  if (!flowCapture) attachModalDragBehavior(overlay);
  return overlay;
}

function attachModalDragBehavior(overlay: HTMLElement): void {
  if (
    typeof window.matchMedia !== 'function' ||
    window.matchMedia(DISABLE_MODAL_DRAG_MEDIA_QUERY).matches
  ) {
    return;
  }

  const modal = overlay.querySelector<HTMLElement>('.bd-modal');
  const header = overlay.querySelector<HTMLElement>('.bd-header');
  if (!modal || !header) return;
  const modalEl = modal;
  const headerEl = header;

  let pointerId: number | null = null;
  let startPointerX = 0;
  let startPointerY = 0;
  let startLeft = 0;
  let startTop = 0;

  let cleanupComplete = false;
  let removalObserver: MutationObserver | null = null;

  const cleanup = () => {
    if (cleanupComplete) return;
    cleanupComplete = true;
    endDrag();
    window.removeEventListener('resize', handleResize);
    window.visualViewport?.removeEventListener('resize', handleResize);
    removalObserver?.disconnect();
  };

  function clampPosition(left: number, top: number): { left: number; top: number } {
    const rect = modalEl.getBoundingClientRect();
    const maxLeft = Math.max(
      MODAL_VIEWPORT_MARGIN_PX,
      window.innerWidth - rect.width - MODAL_VIEWPORT_MARGIN_PX
    );
    const maxTop = Math.max(
      MODAL_VIEWPORT_MARGIN_PX,
      window.innerHeight - rect.height - MODAL_VIEWPORT_MARGIN_PX
    );

    return {
      left: Math.min(Math.max(left, MODAL_VIEWPORT_MARGIN_PX), maxLeft),
      top: Math.min(Math.max(top, MODAL_VIEWPORT_MARGIN_PX), maxTop),
    };
  }

  function setModalPosition(left: number, top: number): void {
    const position = clampPosition(left, top);
    modalEl.style.left = `${position.left}px`;
    modalEl.style.top = `${position.top}px`;
  }

  function handleResize(): void {
    if (!overlay.isConnected) {
      cleanup();
      return;
    }

    if (!modalEl.classList.contains('bd-modal--positioned')) return;
    if (window.matchMedia(MOBILE_MODAL_MEDIA_QUERY).matches) {
      resetPositionedModal();
      return;
    }

    reflowPositionedModalWidth();
    const rect = modalEl.getBoundingClientRect();
    setModalPosition(rect.left, rect.top);
  }

  function reflowPositionedModalWidth(): void {
    modalEl.style.removeProperty('width');
    modalEl.style.removeProperty('max-width');
    const rect = modalEl.getBoundingClientRect();
    const maxResponsiveWidth = Math.floor(window.innerWidth * 0.9);
    modalEl.style.width = `${Math.min(rect.width, maxResponsiveWidth)}px`;
    modalEl.style.maxWidth = 'none';
  }

  function resetPositionedModal(): void {
    modalEl.classList.remove('bd-modal--positioned', 'bd-modal--dragging');
    modalEl.style.removeProperty('left');
    modalEl.style.removeProperty('top');
    modalEl.style.removeProperty('width');
    modalEl.style.removeProperty('max-width');
  }

  function endDrag(): void {
    if (pointerId === null) return;
    pointerId = null;
    modalEl.classList.remove('bd-modal--dragging');
    window.removeEventListener('pointermove', handlePointerMove);
    window.removeEventListener('pointerup', handlePointerUp);
    window.removeEventListener('pointercancel', handlePointerCancel);
  }

  function handlePointerMove(e: PointerEvent): void {
    if (pointerId !== e.pointerId) return;
    setModalPosition(startLeft + e.clientX - startPointerX, startTop + e.clientY - startPointerY);
  }

  function handlePointerUp(e: PointerEvent): void {
    if (pointerId !== e.pointerId) return;
    endDrag();
  }

  function handlePointerCancel(e: PointerEvent): void {
    if (pointerId !== e.pointerId) return;
    endDrag();
  }

  headerEl.addEventListener('pointerdown', e => {
    if ((e.target as HTMLElement).closest('button, a, input, textarea, select, label')) return;

    e.preventDefault();
    const rect = modalEl.getBoundingClientRect();

    pointerId = e.pointerId;
    startPointerX = e.clientX;
    startPointerY = e.clientY;
    startLeft = rect.left;
    startTop = rect.top;

    modalEl.classList.add('bd-modal--positioned', 'bd-modal--dragging');
    modalEl.style.width = `${rect.width}px`;
    modalEl.style.maxWidth = 'none';
    setModalPosition(startLeft, startTop);

    headerEl.setPointerCapture(e.pointerId);
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerCancel);
  });

  window.addEventListener('resize', handleResize);
  window.visualViewport?.addEventListener('resize', handleResize);

  if (overlay.parentNode) {
    removalObserver = new MutationObserver(() => {
      if (!overlay.isConnected) cleanup();
    });
    removalObserver.observe(overlay.parentNode, { childList: true });
  }
}

export function showSuccessModal(
  container: HTMLElement,
  issueNumber: number,
  issueUrl: string | undefined,
  isPublic: boolean,
  issueLinkVisibility: IssueLinkVisibility = 'public'
): Promise<void> {
  return new Promise(resolve => {
    const safeIssueUrl = sanitizeUrl(issueUrl);
    const shouldShowIssueLink = shouldRenderIssueLink(issueUrl, isPublic, issueLinkVisibility);
    const issueLink =
      shouldShowIssueLink && safeIssueUrl
        ? `<a href="${escapeHtml(safeIssueUrl)}" target="_blank" rel="noopener noreferrer" class="bd-issue-link">
          <svg viewBox="0 0 16 16" fill="currentColor" width="16" height="16">
            <path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"/>
          </svg>
          ${escapeWidgetText(t().viewOnGitHub)}
        </a>`
        : '';
    const issueInfo =
      isPublic || (issueLinkVisibility === 'always' && shouldShowIssueLink)
        ? `
        <p class="bd-success-issue">${t().issueCreated(`<strong>#${issueNumber}</strong>`)}</p>
        ${issueLink}
      `
        : `<p class="bd-success-issue">${escapeWidgetText(t().feedbackSubmittedMessage)}</p>`;

    const modal = createModal(
      container,
      t().successTitle,
      `
        <div class="bd-success-content">
          <div class="bd-success-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
              <polyline points="22 4 12 14.01 9 11.01"/>
            </svg>
          </div>
          ${issueInfo}
        </div>
        <div class="bd-actions bd-success-actions">
          <button class="bd-btn bd-btn-primary" data-action="done">${escapeWidgetText(t().done)}</button>
        </div>
        <div class="bd-powered-by">
          <a href="https://github.com/bugdrophq/bugdrop" target="_blank" rel="noopener noreferrer">Powered by BugDrop</a>
        </div>
      `,
      true
    );

    const closeBtn = modal.querySelector('.bd-close') as HTMLElement;
    const doneBtn = modal.querySelector('[data-action="done"]') as HTMLElement;

    const closeModal = () => {
      modal.remove();
      resolve();
    };

    closeBtn?.addEventListener('click', closeModal);
    doneBtn?.addEventListener('click', closeModal);
  });
}
