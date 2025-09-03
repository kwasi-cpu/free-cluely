import { contextBridge, ipcRenderer } from "electron"

// Types for the exposed Electron API
interface ElectronAPI {
  updateContentDimensions: (dimensions: {
    width: number
    height: number
  }) => Promise<void>
  getScreenshots: () => Promise<Array<{ path: string; preview: string }>>
  deleteScreenshot: (
    path: string
  ) => Promise<{ success: boolean; error?: string }>
  onScreenshotTaken: (
    callback: (data: { path: string; preview: string }) => void
  ) => () => void
  onSolutionsReady: (callback: (solutions: string) => void) => () => void
  onResetView: (callback: () => void) => () => void
  onSolutionStart: (callback: () => void) => () => void
  onDebugStart: (callback: () => void) => () => void
  onDebugSuccess: (callback: (data: any) => void) => () => void
  onSolutionError: (callback: (error: string) => void) => () => void
  onProcessingNoScreenshots: (callback: () => void) => () => void
  onProblemExtracted: (callback: (data: any) => void) => () => void
  onSolutionSuccess: (callback: (data: any) => void) => () => void

  onUnauthorized: (callback: () => void) => () => void
  onDebugError: (callback: (error: string) => void) => () => void
  takeScreenshot: () => Promise<void>
  moveWindowLeft: () => Promise<void>
  moveWindowRight: () => Promise<void>
  moveWindowUp: () => Promise<void>
  moveWindowDown: () => Promise<void>
  analyzeAudioFromBase64: (data: string, mimeType: string) => Promise<{ text: string; timestamp: number }>
  analyzeAudioFile: (path: string) => Promise<{ text: string; timestamp: number }>
  analyzeImageFile: (path: string) => Promise<void>
  quitApp: () => Promise<void>
  invoke: (channel: string, ...args: any[]) => Promise<any>
  // New: shrink overlay to its minimum height (40 px)
  minimizeOverlay: () => Promise<void>

  /* ---------------- MCP (clinical protocols) ---------------- */
  mcpChooseRoot: () => Promise<string | null>
  mcpSetConfig: (cfg: { enabled: boolean; root: string }) => Promise<{ success: true }>
  mcpSaveUpload: (
    name: string,
    content: string
  ) => Promise<{ success: boolean; path?: string; error?: string }>
  mcpSaveUploadBinary: (
    name: string,
    base64: string
  ) => Promise<{ success: boolean; path?: string; error?: string }>
  mcpSearchDocs: (
    query: string
  ) => Promise<
    Array<{
      file: string
      snippet: string
      startLine?: number
      endLine?: number
      score: number
    }>
  >

  /* Fetch current MCP configuration */
  mcpGetConfig: () => Promise<{ enabled: boolean; root: string | null }>

  /* ---------------- Chat streaming + summary ---------------- */
  chatStreamStart: (payload: {
    requestId: string
    messages: Array<{
      role: "system" | "user" | "assistant"
      content: any
    }>
    model?: string
    max_tokens?: number
  }) => Promise<void>
  onChatStreamChunk: (
    cb: (data: { requestId: string; delta: string }) => void
  ) => () => void
  onChatStreamEnd: (
    cb: (data: { requestId: string }) => void
  ) => () => void
  onChatStreamError: (
    cb: (data: { requestId: string; error: string }) => void
  ) => () => void
  chatSummarize: (
    previousSummary: string,
    recentMessages: Array<{ role: string; content: string }>,
    targetTokens?: number
  ) => Promise<string>

  /* ---------------- Document snippet retrieval (uploaded docs) ---- */
  chatDocRetrieve: (query: string, documentsJson: string) => Promise<string>
}

export const PROCESSING_EVENTS = {
  //global states
  UNAUTHORIZED: "procesing-unauthorized",
  NO_SCREENSHOTS: "processing-no-screenshots",

  //states for generating the initial solution
  INITIAL_START: "initial-start",
  PROBLEM_EXTRACTED: "problem-extracted",
  SOLUTION_SUCCESS: "solution-success",
  INITIAL_SOLUTION_ERROR: "solution-error",

  //states for processing the debugging
  DEBUG_START: "debug-start",
  DEBUG_SUCCESS: "debug-success",
  DEBUG_ERROR: "debug-error"
} as const

// Expose the Electron API to the renderer process
contextBridge.exposeInMainWorld("electronAPI", {
  updateContentDimensions: (dimensions: { width: number; height: number }) =>
    ipcRenderer.invoke("update-content-dimensions", dimensions),
  takeScreenshot: () => ipcRenderer.invoke("take-screenshot"),
  getScreenshots: () => ipcRenderer.invoke("get-screenshots"),
  deleteScreenshot: (path: string) =>
    ipcRenderer.invoke("delete-screenshot", path),

  // Event listeners
  onScreenshotTaken: (
    callback: (data: { path: string; preview: string }) => void
  ) => {
    const subscription = (_: any, data: { path: string; preview: string }) =>
      callback(data)
    ipcRenderer.on("screenshot-taken", subscription)
    return () => {
      ipcRenderer.removeListener("screenshot-taken", subscription)
    }
  },
  onSolutionsReady: (callback: (solutions: string) => void) => {
    const subscription = (_: any, solutions: string) => callback(solutions)
    ipcRenderer.on("solutions-ready", subscription)
    return () => {
      ipcRenderer.removeListener("solutions-ready", subscription)
    }
  },
  onResetView: (callback: () => void) => {
    const subscription = () => callback()
    ipcRenderer.on("reset-view", subscription)
    return () => {
      ipcRenderer.removeListener("reset-view", subscription)
    }
  },
  onSolutionStart: (callback: () => void) => {
    const subscription = () => callback()
    ipcRenderer.on(PROCESSING_EVENTS.INITIAL_START, subscription)
    return () => {
      ipcRenderer.removeListener(PROCESSING_EVENTS.INITIAL_START, subscription)
    }
  },
  onDebugStart: (callback: () => void) => {
    const subscription = () => callback()
    ipcRenderer.on(PROCESSING_EVENTS.DEBUG_START, subscription)
    return () => {
      ipcRenderer.removeListener(PROCESSING_EVENTS.DEBUG_START, subscription)
    }
  },

  onDebugSuccess: (callback: (data: any) => void) => {
    ipcRenderer.on("debug-success", (_event, data) => callback(data))
    return () => {
      ipcRenderer.removeListener("debug-success", (_event, data) =>
        callback(data)
      )
    }
  },
  onDebugError: (callback: (error: string) => void) => {
    const subscription = (_: any, error: string) => callback(error)
    ipcRenderer.on(PROCESSING_EVENTS.DEBUG_ERROR, subscription)
    return () => {
      ipcRenderer.removeListener(PROCESSING_EVENTS.DEBUG_ERROR, subscription)
    }
  },
  onSolutionError: (callback: (error: string) => void) => {
    const subscription = (_: any, error: string) => callback(error)
    ipcRenderer.on(PROCESSING_EVENTS.INITIAL_SOLUTION_ERROR, subscription)
    return () => {
      ipcRenderer.removeListener(
        PROCESSING_EVENTS.INITIAL_SOLUTION_ERROR,
        subscription
      )
    }
  },
  onProcessingNoScreenshots: (callback: () => void) => {
    const subscription = () => callback()
    ipcRenderer.on(PROCESSING_EVENTS.NO_SCREENSHOTS, subscription)
    return () => {
      ipcRenderer.removeListener(PROCESSING_EVENTS.NO_SCREENSHOTS, subscription)
    }
  },

  onProblemExtracted: (callback: (data: any) => void) => {
    const subscription = (_: any, data: any) => callback(data)
    ipcRenderer.on(PROCESSING_EVENTS.PROBLEM_EXTRACTED, subscription)
    return () => {
      ipcRenderer.removeListener(
        PROCESSING_EVENTS.PROBLEM_EXTRACTED,
        subscription
      )
    }
  },
  onSolutionSuccess: (callback: (data: any) => void) => {
    const subscription = (_: any, data: any) => callback(data)
    ipcRenderer.on(PROCESSING_EVENTS.SOLUTION_SUCCESS, subscription)
    return () => {
      ipcRenderer.removeListener(
        PROCESSING_EVENTS.SOLUTION_SUCCESS,
        subscription
      )
    }
  },
  onUnauthorized: (callback: () => void) => {
    const subscription = () => callback()
    ipcRenderer.on(PROCESSING_EVENTS.UNAUTHORIZED, subscription)
    return () => {
      ipcRenderer.removeListener(PROCESSING_EVENTS.UNAUTHORIZED, subscription)
    }
  },
  moveWindowLeft: () => ipcRenderer.invoke("move-window-left"),
  moveWindowRight: () => ipcRenderer.invoke("move-window-right"),
  moveWindowUp: () => ipcRenderer.invoke("move-window-up"),
  moveWindowDown: () => ipcRenderer.invoke("move-window-down"),
  analyzeAudioFromBase64: (data: string, mimeType: string) => ipcRenderer.invoke("analyze-audio-base64", data, mimeType),
  analyzeAudioFile: (path: string) => ipcRenderer.invoke("analyze-audio-file", path),
  analyzeImageFile: (path: string) => ipcRenderer.invoke("analyze-image-file", path),
  quitApp: () => ipcRenderer.invoke("quit-app"),
  minimizeOverlay: () => ipcRenderer.invoke("minimize-overlay"),
  /* ---------- MCP (clinical protocols) ---------- */
  mcpChooseRoot: () => ipcRenderer.invoke("mcp-choose-root"),
  mcpSetConfig: (cfg: { enabled: boolean; root: string }) =>
    ipcRenderer.invoke("mcp-set-config", cfg),
  mcpSaveUpload: (name: string, content: string) =>
    ipcRenderer.invoke("mcp-save-upload", name, content),
  mcpSaveUploadBinary: (name: string, base64: string) =>
    ipcRenderer.invoke("mcp-save-upload-binary", name, base64),
  mcpSearchDocs: (query: string) => ipcRenderer.invoke("mcp-search-docs", query),
  mcpGetConfig: () => ipcRenderer.invoke("mcp-get-config"),

  /* ---------- Chat streaming ---------- */
  chatStreamStart: (payload: {
    requestId: string
    messages: Array<{
      role: "system" | "user" | "assistant"
      content: any
    }>
    model?: string
    max_tokens?: number
  }) => ipcRenderer.invoke("chat-stream-start", payload),
  onChatStreamChunk: (cb: (d: { requestId: string; delta: string }) => void) => {
    const sub = (_: any, data: { requestId: string; delta: string }) => cb(data)
    ipcRenderer.on("chat-stream-chunk", sub)
    return () => ipcRenderer.removeListener("chat-stream-chunk", sub)
  },
  onChatStreamEnd: (cb: (d: { requestId: string }) => void) => {
    const sub = (_: any, data: { requestId: string }) => cb(data)
    ipcRenderer.on("chat-stream-end", sub)
    return () => ipcRenderer.removeListener("chat-stream-end", sub)
  },
  onChatStreamError: (cb: (d: { requestId: string; error: string }) => void) => {
    const sub = (_: any, data: { requestId: string; error: string }) => cb(data)
    ipcRenderer.on("chat-stream-error", sub)
    return () => ipcRenderer.removeListener("chat-stream-error", sub)
  },
  chatSummarize: (
    previousSummary: string,
    recentMessages: Array<{ role: string; content: string }>,
    targetTokens?: number
  ) => ipcRenderer.invoke("chat-summarize", previousSummary, recentMessages, targetTokens),

  /* ---------- Doc retrieval for RAG ---------- */
  chatDocRetrieve: (query: string, documentsJson: string) =>
    ipcRenderer.invoke("doc-retrieve", query, documentsJson),

  /* Low-level invoke passthrough (keep last) */
  invoke: (channel: string, ...args: any[]) => ipcRenderer.invoke(channel, ...args)
} as ElectronAPI)
// Expose overlay API for click–through functionality
contextBridge.exposeInMainWorld("overlay", {
  enableClick: () => ipcRenderer.send("overlay:enable-click"),
  disableClick: () => ipcRenderer.send("overlay:disable-click")
});
