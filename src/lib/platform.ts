/**
 * Platform Detection & Utilities
 * 
 * This module provides platform detection constants and utilities to help
 * write cross-platform code. Use these helpers instead of directly checking
 * process.platform throughout the codebase.
 */

/**
 * Platform detection constants
 */
export const isMac = process.platform === 'darwin'
export const isWindows = process.platform === 'win32'
export const isLinux = process.platform === 'linux'

/**
 * Type definition for platform-specific options
 */
export interface PlatformOptions<T> {
  mac?: T
  windows?: T
  linux?: T
  default: T
}

/**
 * Select a value based on the current platform
 * 
 * @example
 * ```
 * // Use different window options per platform
 * const windowType = getPlatformValue({
 *   mac: 'floating',
 *   windows: 'normal',
 *   default: 'normal'
 * })
 * window.setAlwaysOnTop(true, windowType)
 * ```
 * 
 * @param options Object containing platform-specific values
 * @returns The value for the current platform or the default value
 */
export function getPlatformValue<T>(options: PlatformOptions<T>): T {
  if (isMac && options.mac !== undefined) return options.mac
  if (isWindows && options.windows !== undefined) return options.windows
  if (isLinux && options.linux !== undefined) return options.linux
  return options.default
}

/**
 * Execute platform-specific code
 * 
 * @example
 * ```
 * runPlatformSpecific({
 *   mac: () => app.dock?.hide(),
 *   windows: () => console.log('No dock to hide on Windows'),
 *   default: () => {}
 * })
 * ```
 * 
 * @param handlers Object containing platform-specific functions
 */
export function runPlatformSpecific<T>(handlers: PlatformOptions<() => T>): T | undefined {
  return getPlatformValue(handlers)()
}

/**
 * Check if a capability exists regardless of platform
 * 
 * @example
 * ```
 * if (hasCapability(window, 'setHiddenInMissionControl')) {
 *   window.setHiddenInMissionControl(true)
 * }
 * ```
 * 
 * @param object The object to check for the capability
 * @param capability The name of the capability/method/property
 * @returns True if the capability exists, false otherwise
 */
export function hasCapability<T>(object: T, capability: string): boolean {
  return object !== null && 
         object !== undefined && 
         typeof object === 'object' && 
         capability in object
}

/**
 * Safely execute a method if it exists on an object
 * 
 * @example
 * ```
 * // Safely call a method that might not exist on all platforms
 * tryExecute(window, 'setHiddenInMissionControl', true)
 * ```
 * 
 * @param object The object that might have the method
 * @param method The name of the method to call
 * @param args Arguments to pass to the method
 * @returns The result of the method call or undefined if the method doesn't exist
 */
export function tryExecute<T, R>(
  object: T, 
  method: string, 
  ...args: any[]
): R | undefined {
  if (hasCapability(object, method) && typeof (object as any)[method] === 'function') {
    return ((object as any)[method])(...args)
  }
  return undefined
}
