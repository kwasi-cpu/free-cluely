import { BrowserWindow, screen, ipcMain } from "electron";
import { AppState } from "main"
import path from "node:path"

const isDev = process.env.NODE_ENV === "development"

// Dev server (Vite) runs on 5173; fallback is the built file.
const fileUrl = `file://${path.join(__dirname, "../dist/index.html")}`
const startUrl = isDev ? "http://localhost:5173" : fileUrl

export class WindowHelper {
  private mainWindow: BrowserWindow | null = null
  private isWindowVisible: boolean = false
  private windowPosition: { x: number; y: number } | null = null
  private windowSize: { width: number; height: number } | null = null
  private appState: AppState

  // Initialize with explicit number type and 0 value
  private screenWidth: number = 0
  private screenHeight: number = 0
  private step: number = 0
  private currentX: number = 0
  private currentY: number = 0

  // Track mouse ignoring state
  private _ignoringMouse: boolean = true

  constructor(appState: AppState) {
    this.appState = appState
  }

  public setWindowDimensions(width: number, height: number): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return

    // Get current window position
    const [currentX, currentY] = this.mainWindow.getPosition()

    // Get screen dimensions
    const primaryDisplay = screen.getPrimaryDisplay()
    const workArea = primaryDisplay.workAreaSize

    // Use 75% width if debugging has occurred, otherwise use 60%
    const maxAllowedWidth = Math.floor(
      workArea.width * (this.appState.getHasDebugged() ? 0.75 : 0.5)
    )

    // Ensure width doesn't exceed max allowed width and height is reasonable
    // Removed +32 padding to make window exactly match content size
    const newWidth = Math.min(Math.ceil(width), maxAllowedWidth)
    const newHeight = Math.ceil(height)

    // Center the window horizontally if it would go off screen
    const maxX = workArea.width - newWidth
    const newX = Math.min(Math.max(currentX, 0), maxX)

    // Update window content bounds with animation on macOS
    this.mainWindow.setContentBounds({
      x: newX,
      y: currentY,
      width: newWidth,
      height: newHeight
    }, /* animate = */ false)   // Disable animation to reduce macOS resize-HUD flashes

    // Update internal state
    this.windowPosition = { x: newX, y: currentY }
    this.windowSize = { width: newWidth, height: newHeight }
    this.currentX = newX
  }

  public createWindow(): void {
    if (this.mainWindow !== null) return

    const primaryDisplay = screen.getPrimaryDisplay()
    const workArea = primaryDisplay.workAreaSize
    this.screenWidth = workArea.width
    this.screenHeight = workArea.height

    
    const windowSettings: Electron.BrowserWindowConstructorOptions = {
      width: 400,
      height: 600,
      minWidth: 300,
      // Allow the overlay to shrink well below 200 px
      minHeight: 40,
      webPreferences: {
        nodeIntegration: true,
        contextIsolation: true,
        preload: path.join(__dirname, "preload.js")
      },
      show: false, // Start hidden, then show after setup
      alwaysOnTop: true,
      frame: false,
      transparent: true,
      fullscreenable: false,
      hasShadow: false,
      backgroundColor: "#00000000",
      focusable: true,
      resizable: true,
      movable: true,
      useContentSize: true, // Added to make window bounds match content exactly
      x: 100, // Start at a visible position
      y: 100
    }
this.mainWindow = new BrowserWindow(windowSettings);

// (dev convenience) avoid duplicate listeners on hot reload
ipcMain.removeAllListeners("overlay:enable-click");
ipcMain.removeAllListeners("overlay:disable-click");

// force open DevTools on launch
this.mainWindow.webContents.openDevTools({ mode: "detach" });
this.mainWindow.setContentProtection(true)

// Start in pass-through mode by default
this.mainWindow.setIgnoreMouseEvents(true, { forward: true });
this._ignoringMouse = true;
    if (process.platform === "darwin") {
      this.mainWindow.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true
      })
      this.mainWindow.setHiddenInMissionControl(true)
      this.mainWindow.setAlwaysOnTop(true, "floating")
    }
    if (process.platform === "linux") {
      // Linux-specific optimizations for stealth overlays
      if (this.mainWindow.setHasShadow) {
        this.mainWindow.setHasShadow(false)
      }
      this.mainWindow.setFocusable(false)
    } 
    this.mainWindow.setSkipTaskbar(true)
    this.mainWindow.setAlwaysOnTop(true)

    // Try dev server first (if in dev); fall back to local file on failure.
    this.mainWindow.loadURL(startUrl).catch((err) => {
      console.error("Initial load failed, falling back to file URL:", err)
      this.mainWindow?.loadURL(fileUrl).catch((e) =>
        console.error("Fallback load failed:", e)
      )
    })

    // If dev server responds 404 / fails after navigation has begun.
    this.mainWindow.webContents.once("did-fail-load", () => {
      if (!this.mainWindow?.isDestroyed()) {
        this.mainWindow
          .loadURL(fileUrl)
          .catch((e) => console.error("Fallback load failed:", e))
      }
    })

    // Show window after loading URL and center it
    this.mainWindow.once('ready-to-show', () => {
      if (this.mainWindow) {
        // Center the window first
        this.centerWindow()
        this.mainWindow.show()
        this.mainWindow.focus()
        this.mainWindow.setAlwaysOnTop(true)
        console.log("Window is now visible and centered")
      }
    })

    const bounds = this.mainWindow.getBounds()
    this.windowPosition = { x: bounds.x, y: bounds.y }
    this.windowSize = { width: bounds.width, height: bounds.height }
    this.currentX = bounds.x
    this.currentY = bounds.y

    this.setupWindowListeners()
    this.setupIpcHandlers()
    this.isWindowVisible = true
  }

  private setupWindowListeners(): void {
    if (!this.mainWindow) return

    this.mainWindow.on("move", () => {
      if (this.mainWindow) {
        const bounds = this.mainWindow.getBounds()
        this.windowPosition = { x: bounds.x, y: bounds.y }
        this.currentX = bounds.x
        this.currentY = bounds.y
      }
    })

    this.mainWindow.on("resize", () => {
      if (this.mainWindow) {
        const bounds = this.mainWindow.getBounds()
        this.windowSize = { width: bounds.width, height: bounds.height }
      }
    })

    this.mainWindow.on("closed", () => {
      this.mainWindow = null
      this.isWindowVisible = false
      this.windowPosition = null
      this.windowSize = null
    })
  }

  private setupIpcHandlers(): void {
    // Click-through functionality handlers
    ipcMain.on("overlay:enable-click", () => {
      if (this.mainWindow && !this.mainWindow.isDestroyed()) {
        this.mainWindow.setIgnoreMouseEvents(false)
        this._ignoringMouse = false
      }
    })

    ipcMain.on("overlay:disable-click", () => {
      if (this.mainWindow && !this.mainWindow.isDestroyed()) {
        this.mainWindow.setIgnoreMouseEvents(true, { forward: true })
        this._ignoringMouse = true
      }
    })
  }

  public getMainWindow(): BrowserWindow | null {
    return this.mainWindow
  }

  public isVisible(): boolean {
    return this.isWindowVisible
  }

  public hideMainWindow(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) {
      console.warn("Main window does not exist or is destroyed.")
      return
    }

    const bounds = this.mainWindow.getBounds()
    this.windowPosition = { x: bounds.x, y: bounds.y }
    this.windowSize = { width: bounds.width, height: bounds.height }
    this.mainWindow.hide()
    this.isWindowVisible = false
  }

  public showMainWindow(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) {
      console.warn("Main window does not exist or is destroyed.")
      return
    }

    if (this.windowPosition && this.windowSize) {
      this.mainWindow.setBounds({
        x: this.windowPosition.x,
        y: this.windowPosition.y,
        width: this.windowSize.width,
        height: this.windowSize.height
      })
    }

    this.mainWindow.showInactive()

    this.isWindowVisible = true
  }

  public toggleMainWindow(): void {
    if (this.isWindowVisible) {
      this.hideMainWindow()
    } else {
      this.showMainWindow()
    }
  }

  private centerWindow(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) {
      return
    }

    const primaryDisplay = screen.getPrimaryDisplay()
    const workArea = primaryDisplay.workAreaSize
    
    // Get current window size or use defaults
    const windowBounds = this.mainWindow.getBounds()
    const windowWidth = windowBounds.width || 400
    const windowHeight = windowBounds.height || 600
    
    // Calculate center position
    const centerX = Math.floor((workArea.width - windowWidth) / 2)
    const centerY = Math.floor((workArea.height - windowHeight) / 2)
    
    // Set window position
    this.mainWindow.setBounds({
      x: centerX,
      y: centerY,
      width: windowWidth,
      height: windowHeight
    })
    
    // Update internal state
    this.windowPosition = { x: centerX, y: centerY }
    this.windowSize = { width: windowWidth, height: windowHeight }
    this.currentX = centerX
    this.currentY = centerY
  }

  public centerAndShowWindow(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) {
      console.warn("Main window does not exist or is destroyed.")
      return
    }

    this.centerWindow()
    this.mainWindow.show()
    this.mainWindow.focus()
    this.mainWindow.setAlwaysOnTop(true)
    this.isWindowVisible = true
    
    console.log(`Window centered and shown`)
  }

  // New methods for window movement
  public moveWindowRight(): void {
    if (!this.mainWindow) return

    const windowWidth = this.windowSize?.width || 0
    const halfWidth = windowWidth / 2

    // Ensure currentX and currentY are numbers
    this.currentX = Number(this.currentX) || 0
    this.currentY = Number(this.currentY) || 0

    this.currentX = Math.min(
      this.screenWidth - halfWidth,
      this.currentX + this.step
    )
    this.mainWindow.setPosition(
      Math.round(this.currentX),
      Math.round(this.currentY)
    )
  }

  public moveWindowLeft(): void {
    if (!this.mainWindow) return

    const windowWidth = this.windowSize?.width || 0
    const halfWidth = windowWidth / 2

    // Ensure currentX and currentY are numbers
    this.currentX = Number(this.currentX) || 0
    this.currentY = Number(this.currentY) || 0

    this.currentX = Math.max(-halfWidth, this.currentX - this.step)
    this.mainWindow.setPosition(
      Math.round(this.currentX),
      Math.round(this.currentY)
    )
  }

  public moveWindowDown(): void {
    if (!this.mainWindow) return

    const windowHeight = this.windowSize?.height || 0
    const halfHeight = windowHeight / 2

    // Ensure currentX and currentY are numbers
    this.currentX = Number(this.currentX) || 0
    this.currentY = Number(this.currentY) || 0

    this.currentY = Math.min(
      this.screenHeight - halfHeight,
      this.currentY + this.step
    )
    this.mainWindow.setPosition(
      Math.round(this.currentX),
      Math.round(this.currentY)
    )
  }

  public moveWindowUp(): void {
    if (!this.mainWindow) return

    const windowHeight = this.windowSize?.height || 0
    const halfHeight = windowHeight / 2

    // Ensure currentX and currentY are numbers
    this.currentX = Number(this.currentX) || 0
    this.currentY = Number(this.currentY) || 0

    this.currentY = Math.max(-halfHeight, this.currentY - this.step)
    this.mainWindow.setPosition(
      Math.round(this.currentX),
      Math.round(this.currentY)
    )
  }

  /**
   * Shrinks the overlay to its minimum height (40 px) while
   * keeping the current x, y, and width. Useful for a “minimize”
   * affordance from the renderer (e.g., an ✕ button).
   */
  public minimizeToMinHeight(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return

    // Prefer content bounds (ignores window frame), fall back to full bounds.
    const bounds = (this.mainWindow as any).getContentBounds
      ? (this.mainWindow as BrowserWindow).getContentBounds()
      : this.mainWindow.getBounds()

    const newBounds = {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: 40
    }

    // Apply bounds (animate on macOS for smoother UX)
    this.mainWindow.setContentBounds(newBounds, /* animate = */ false)

    // Update cached size
    this.windowSize = { width: newBounds.width, height: 40 }
  }

  /**
   * Standard OS minimise – sends the window to the Dock / task-bar
   * so the user can restore it like a normal application window.
   */
  public minimizeToDock(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return

    /* 1️⃣ – Make sure the window shows up in the Dock / task-bar */
    this.mainWindow.setSkipTaskbar(false)

    /* 2️⃣ – Ask Electron to perform a normal minimise */
    this.mainWindow.minimize()
  }

  // Click-through functionality methods
  public enableClickThrough(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return
    this.mainWindow.setIgnoreMouseEvents(true, { forward: true })
    this._ignoringMouse = true
  }

  public disableClickThrough(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return
    this.mainWindow.setIgnoreMouseEvents(false)
    this._ignoringMouse = false
  }

  public toggleClickThrough(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return
    this._ignoringMouse = !this._ignoringMouse
    this.mainWindow.setIgnoreMouseEvents(this._ignoringMouse, { forward: true })
  }
}
