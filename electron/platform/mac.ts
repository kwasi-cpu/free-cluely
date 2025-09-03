/**
 * macOS Platform-Specific Implementations
 * 
 * This module contains all macOS-specific functionality extracted from the main codebase.
 * It's designed to be used alongside a similar windows.ts file for cross-platform development.
 */

import { app, BrowserWindow, Tray, nativeImage } from 'electron';
import { AppState } from '../main';
import path from 'path';

/**
 * Configure macOS-specific window settings
 * 
 * @param window The BrowserWindow instance to configure
 */
export function configureWindow(window: BrowserWindow): void {
  // macOS-specific window configurations
  window.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true
  });
  window.setHiddenInMissionControl(true);
  window.setAlwaysOnTop(true, 'floating');
  
  // Hide dock icon if needed
  if (app.dock) {
    app.dock.hide();
  }
}

/**
 * Create a macOS-specific tray
 * 
 * @param appState The application state
 * @returns Configured Tray instance
 */
export function createTray(appState: AppState): Tray {
  // Create a minimal icon - macOS can use an empty image with a title
  const trayImage = nativeImage.createEmpty();
  const tray = new Tray(trayImage);
  
  // Set macOS-specific title (appears in menu bar)
  tray.setTitle('IC');
  tray.setToolTip('Interview Coder - Press Cmd+Shift+Space to show');
  
  return tray;
}

/**
 * Apply macOS-specific window animations
 * 
 * @param window The BrowserWindow instance
 * @param bounds The bounds to set with animation
 */
export function animateWindowBounds(
  window: BrowserWindow, 
  bounds: Electron.Rectangle
): void {
  // macOS supports animated content bounds changes
  window.setContentBounds(bounds, true);
}

/**
 * Handle macOS-specific window focus behavior
 * 
 * @param window The BrowserWindow to bring to front
 */
export function bringWindowToFront(window: BrowserWindow): void {
  // On macOS, temporarily changing the window level helps ensure it comes to front
  window.setAlwaysOnTop(true, 'normal');
  window.show();
  window.focus();
  
  // Reset to floating level after a brief delay
  setTimeout(() => {
    if (!window.isDestroyed()) {
      window.setAlwaysOnTop(true, 'floating');
    }
  }, 100);
}

/**
 * Handle app quit behavior for macOS
 * 
 * @returns Whether the app should quit on window close
 */
export function shouldQuitOnWindowClose(): boolean {
  // On macOS, applications generally stay active even when all windows are closed
  return false;
}

/**
 * Get macOS-specific keyboard shortcut display strings
 * 
 * @param shortcut The shortcut to format
 * @returns Formatted shortcut string for display
 */
export function formatShortcutForDisplay(shortcut: string): string {
  return shortcut.replace('CommandOrControl', 'Cmd');
}

/**
 * Configure screenshot capture for macOS
 * 
 * @param options Screenshot options
 * @returns Platform-specific screenshot options
 */
export function getScreenshotOptions(options: any): any {
  // Return macOS-specific screenshot options if needed
  return options;
}

/**
 * Setup macOS-specific app behaviors
 */
export function setupAppBehaviors(): void {
  // Hide from dock if needed
  if (app.dock) {
    app.dock.hide();
  }
  
  // Disable background throttling (important for overlay apps)
  app.commandLine.appendSwitch('disable-background-timer-throttling');
}
