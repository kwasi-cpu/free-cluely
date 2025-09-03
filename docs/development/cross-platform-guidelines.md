# Cross-Platform Development Guidelines  
*(Electron • macOS • Windows)*

> Use this document as a living reference while building the MVP and when we later extend the app to Windows.  
> **Goal:** keep one healthy, maintainable code-base that runs well on both macOS and Windows with minimal refactor.

---

## 1  Introduction & Purpose
This guide explains **how we write and organize code so the project can ship on macOS first and later on Windows** without large rewrites.  
It covers patterns already in use (`electron/` helpers) and adds recommendations for:

* file/folder layout  
* conditional platform code  
* abstraction layers  
* documentation & testing practices

---

## 2  Core Principles

1. **Single Repository, Single Code-Base**  
   Keep everything in one repo; branch logic, not files.

2. **Platform Logic Isolated & Discoverable**  
   All platform-specific code lives behind obvious flags (`process.platform`) or helper modules.

3. **Abstraction Over Direct Calls**  
   Wrap OS-level APIs in services (e.g. `WindowService`, `TrayService`).

4. **Capability > Platform Detection**  
   Prefer “does this API exist?” checks over `darwin` vs `win32` when possible.

5. **Document Decisions Inline & in Docs**  
   Every OS-special branch has a `// PLATFORM:` comment pointing here.

6. **Test Early on All Targets**  
   Smoke-test Windows in CI or VM even while macOS is primary.

---

## 3  Code Organisation & Structure

```
electron/
  WindowHelper.ts           ← window management abstraction
  ScreenshotHelper.ts       ← cross-platform, uses screenshot-desktop
  shortcuts.ts              ← global shortcuts
  platform/
    mac.ts                  ← macOS-specific helpers
    windows.ts              ← Windows-specific helpers (stub for now)

src/
  lib/
    platform.ts             ← runtime helpers: isMac, isWindows, etc.
docs/
  development/
    cross-platform-guidelines.md
```

### Guidelines
* **Shared logic** lives in existing helpers (`ScreenshotHelper`, processors, React components).  
* **Platform implementations** go under `electron/platform/`. Provide identical method names to keep imports constant.
* Export platform utilities from `src/lib/platform.ts` so renderer code never imports `os` directly.

---

## 4  Platform Detection & Conditional Code

### Simple Conditional
```ts
// PLATFORM: macOS-only window behaviour (hidden in Mission Control)
if (process.platform === 'darwin') {
  this.mainWindow.setHiddenInMissionControl(true)
}
```

### Utility Approach
```ts
// src/lib/platform.ts
export const isMac  = process.platform === 'darwin'
export const isWin  = process.platform === 'win32'

// usage
import { isMac } from '@/lib/platform'
if (isMac) app.dock?.hide()
```

### Capability Detection
```ts
// Better than platform check when feasible
if ('setHiddenInMissionControl' in this.mainWindow) {
  (this.mainWindow as any).setHiddenInMissionControl(true)
}
```

---

## 5  Abstraction Layers

### 5.1  Tray Service Example
```ts
// electron/platform/mac.ts
export function createTray(appState: AppState) {
  const tray = new Tray(nativeImage.createEmpty())
  tray.setTitle('IC')
  tray.setToolTip('Interview Coder')
  return tray
}

// electron/platform/windows.ts
export function createTray(appState: AppState) {
  const tray = new Tray(nativeImage.createFromPath('assets/icons/win/icon.ico'))
  tray.setToolTip('Interview Coder')
  return tray
}

// electron/TrayHelper.ts
import * as mac from './platform/mac'
import * as win from './platform/windows'
import { isMac } from '../src/lib/platform'

export function createTray(appState: AppState) {
  return (isMac ? mac : win).createTray(appState)
}
```

Renderer or main code just calls `createTray()`, unaware of underlying platform.

### 5.2  Screenshot Service Stub
`screenshot-desktop` works on both OSes, but if we swap libraries later we only touch `ScreenshotService`.

---

## 6  Documentation Standards

1. **Inline comments** begin with `// PLATFORM:`  
   Example: `// PLATFORM: macOS window layering`
2. **Platform docs table** lives in `docs/development/platform-specific-features.md`.
3. Update this file whenever:
   * A new platform branch is added  
   * A new abstraction layer is introduced

---

## 7  Testing Recommendations

| Phase                | macOS | Windows |
|----------------------|:-----:|:-------:|
| Unit tests (Jest/ Vitest) | ✓ | ✓ |
| Electron smoke test (Spectron / Playwright) | ✓ | ✓ (VM) |
| CI build (`npm run app:build`) | ✓ | ✓ (GitHub Actions Windows runner) |
| Manual UX review | ✓ | ✓ (VM acceptable pre-alpha) |

**Tip:** set up a cheap Windows VM locally or use CI artifacts to run the built `.exe`.

---

## 8  Examples

### 8.1  Good Practice
```ts
// electron/main.ts
import { isMac } from '../src/lib/platform'

// Dock icon is irrelevant on Windows
if (isMac) {
  app.dock?.hide()
}
```

### 8.2  Bad Practice
```ts
// Reference to macOS API directly, no fallback
app.dock.hide()        // 💥 Crashes on Windows
```

### 8.3  Good Abstraction
```ts
// WindowHelper.ts
import { isMac } from '@/lib/platform'
this.mainWindow.setAlwaysOnTop(true, isMac ? 'floating' : 'normal')
```

### 8.4  Bad Abstraction
```ts
// Hard-coded 'floating' level, unsupported on Windows
this.mainWindow.setAlwaysOnTop(true, 'floating')
```

---

## Summary Checklist

- [ ] All new code that touches OS APIs goes through a service or `platform.ts`
- [ ] Add `// PLATFORM:` comment for every conditional branch
- [ ] Keep Windows stubs in place even if not yet implemented
- [ ] Update docs tables when features diverge
- [ ] Run smoke test on Windows VM before merging

Following these guidelines lets us iterate fast on macOS MVP **and** keep a clear path to Windows parity.
