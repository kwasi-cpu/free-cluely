/**
 * Platform Abstraction Layer
 * 
 * This module serves as the entry point for all platform-specific code.
 * It automatically exports the appropriate implementation based on the current platform,
 * allowing the rest of the application to use platform-specific functionality without
 * having to check the platform themselves.
 * 
 * Usage:
 * ```typescript
 * import { platform } from './electron/platform';
 * 
 * // Use platform-specific implementations without conditionals
 * platform.configureWindow(mainWindow);
 * const tray = platform.createTray(appState);
 * ```
 * 
 * This approach centralizes platform detection and makes it easier to:
 * 1. Add support for new platforms
 * 2. Test platform-specific code in isolation
 * 3. Maintain a clean separation of concerns
 */

import { app } from 'electron';
import * as mac from './mac';
import * as windows from './windows';

// Define a fallback implementation for unsupported platforms
// This ensures the app won't crash on platforms we don't explicitly support
const fallback = {
  configureWindow: () => {
    console.warn('Platform not fully supported, using fallback window configuration');
  },
  createTray: () => {
    console.warn('Platform not fully supported, using fallback tray implementation');
    throw new Error('Tray creation not implemented for this platform');
  },
  animateWindowBounds: (window, bounds) => {
    window.setContentBounds(bounds, false);
  },
  bringWindowToFront: (window) => {
    window.show();
    window.focus();
  },
  shouldQuitOnWindowClose: () => true,
  formatShortcutForDisplay: (shortcut) => shortcut,
  getScreenshotOptions: (options) => options,
  setupAppBehaviors: () => {
    console.warn('Platform-specific behaviors not fully implemented');
  }
};

/**
 * Determine which platform implementation to use
 */
function getPlatformImplementation() {
  switch (process.platform) {
    case 'darwin':
      return mac;
    case 'win32':
      return windows;
    default:
      console.warn(`Platform '${process.platform}' is not fully supported. Some features may not work as expected.`);
      return fallback;
  }
}

// Export constants for direct platform checks when needed
export const isMac = process.platform === 'darwin';
export const isWindows = process.platform === 'win32';
export const isLinux = process.platform === 'linux';

// Export the appropriate platform implementation
export const platform = getPlatformImplementation();

/**
 * Helper function to safely execute platform-specific code with fallbacks
 * 
 * @example
 * ```typescript
 * // Execute platform-specific code with a fallback
 * withPlatform({
 *   mac: () => macSpecificFunction(),
 *   windows: () => windowsSpecificFunction(),
 *   fallback: () => defaultFunction()
 * });
 * ```
 */
export function withPlatform<T>({ 
  mac, 
  windows, 
  fallback 
}: { 
  mac?: () => T, 
  windows?: () => T, 
  fallback: () => T 
}): T {
  if (isMac && mac) return mac();
  if (isWindows && windows) return windows();
  return fallback();
}

/**
 * Helper function to get a platform-specific value with fallback
 * 
 * @example
 * ```typescript
 * // Get a platform-specific value
 * const level = getPlatformValue({
 *   mac: 'floating',
 *   windows: 'normal',
 *   fallback: 'normal'
 * });
 * ```
 */
export function getPlatformValue<T>({
  mac,
  windows,
  fallback
}: {
  mac?: T,
  windows?: T,
  fallback: T
}): T {
  if (isMac && mac !== undefined) return mac;
  if (isWindows && windows !== undefined) return windows;
  return fallback;
}

// Re-export all platform-specific functions for convenience
export default platform;
