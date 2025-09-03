# Platform-Specific Features Reference  
*(macOS ⇄ Windows)*

This document catalogs every platform-specific feature or API call presently in the code-base.  
Use it as a checklist when adding Windows support or auditing for cross-platform parity.

| # | Feature / Behaviour | File & Function | macOS Implementation | Windows Implementation / Plan | Notes & Considerations |
|---|---------------------|-----------------|----------------------|-------------------------------|------------------------|
| 1 | Hide dock icon | `electron/main.ts` → `initializeApp()` | `app.dock?.hide()` | *N/A* (no dock on Windows) | Safe to wrap with `if (isMac)`; no action required for Windows |
| 2 | Tray title instead of icon | `electron/AppState.createTray()` | `tray.setTitle('IC')` | Use actual icon (`icon.ico`) via `new Tray(iconPath)` | Windows tray doesn’t support text titles |
| 3 | Empty image for tray | `electron/AppState.createTray()` | `nativeImage.createEmpty()` fallback | Load `assets/icons/win/icon.ico` | Provide 16×16 and 32×32 ICO sizes |
| 4 | Window visible on all work-spaces & full-screen | `electron/WindowHelper.createWindow()` | `setVisibleOnAllWorkspaces(true, {visibleOnFullScreen:true})` | Omit – default behaviour acceptable | No direct Win32 analogue; normal always-on-top is fine |
| 5 | Hide window from Mission Control | `electron/WindowHelper.createWindow()` | `setHiddenInMissionControl(true)` | Omit (not available) | No equivalent; leaving visible is acceptable |
| 6 | “Floating” always-on-top level | `electron/WindowHelper.createWindow()` & shortcuts helper | `setAlwaysOnTop(true, 'floating')` | `setAlwaysOnTop(true)` (default level) | Windows ignores second arg; OK |
| 7 | Animate `setContentBounds` | `electron/WindowHelper.setWindowDimensions()` & `minimizeToMinHeight()` | Pass `animate=true` when `process.platform==='darwin'` | Pass `false`  | Windows animations differ; skip for performance |
| 8 | Window-closing behaviour | `electron/main.ts` (event `window-all-closed`) | Quit **except** on mac (`if (platform !== 'darwin')`) | No conditional—Windows quits normally | Keep logic as-is |
| 9 | Bring window to front after toggle | `electron/shortcuts.ts` (Cmd/Ctrl+B) | Temporarily switch `alwaysOnTop` level from `'normal'` → `'floating'` | Call `focus()` then `setAlwaysOnTop(true)` | Tested to work; may need `BrowserWindow.show()` before focus |
|10 | Tray context-menu accelerator labels | `electron/AppState.createTray()` | Uses mac key names (`Cmd+Q`) | Use default `Ctrl+Q` (Electron auto-maps) | Verify tooling shows correct glyphs |
|11 | build targets (packaging) | `package.json` `"build"` section | `"mac": { target: ["dmg","zip"] }` | `"win": { target: ["nsis","portable"] }` (already present) | Test installer scripts; add code-signing later |
|12 | Window layer type “floating” | `WindowHelper.createWindow()` | same as #6 | Use default | No Windows type mapping |
|13 | Platform-specific shortcuts | `shortcuts.ts` | `CommandOrControl+` prefix covers both | No change | Works cross-platform |
|14 | Path separators / userData location | `ScreenshotHelper` | `app.getPath('userData')` – cross-platform | Same | No change needed |

**Legend**

* **isMac / isWindows** – helpers exported from `src/lib/platform.ts`
* Rows marked “Omit” mean the call is mac-only and safely ignored on Windows
* Update this table whenever new `// PLATFORM:` comments are added

