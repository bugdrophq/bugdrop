import { convertV4MiniflareOptions, Miniflare } from 'miniflare';

// Keep the shared local Worker fixtures on the option shape supported by Miniflare's migration API.
/** @param {import('miniflare').V4MiniflareOptions} options */
export function createLocalMiniflare(options) {
  return new Miniflare(convertV4MiniflareOptions(options));
}
