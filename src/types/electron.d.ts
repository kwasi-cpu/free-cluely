export interface ElectronAPI {
  updateContentDimensions: (dimensions: {
    width: number
    height: number
  }) => Promise<void>
  getScreenshots: () => Promise<Array<{ path: string; preview: string }>>
  deleteScreenshot: (path: string) => Promise<{ success: boolean; error?: string }>
  onScreenshotTaken: (callback: (data: { path: string; preview: string }) => void) => () => void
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
  minimizeOverlay: () => Promise<void>
  analyzeAudioFromBase64: (data: string, mimeType: string) => Promise<{ text: string; timestamp: number }>
  analyzeAudioFile: (path: string) => Promise<{ text: string; timestamp: number }>
  quitApp: () => Promise<void>
  invoke: (channel: string, ...args: any[]) => Promise<any>

  /* ---------- MCP (clinical protocols) ---------- */
  mcpChooseRoot: () => Promise<string | null>
  mcpSetConfig: (cfg: { enabled: boolean; root: string }) => Promise<{ success: true }>
  mcpSaveUpload: (name: string, content: string) => Promise<{ success: boolean; path?: string; error?: string }>
  /** Save binary (base-64) content — e.g. PDF, DOCX — to the MCP folder */
  mcpSaveUploadBinary: (name: string, base64: string) => Promise<{ success: boolean; path?: string; error?: string }>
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
}

declare global {
  interface Window {
    electronAPI: ElectronAPI
    overlay?: {
      enableClick?: () => void;
      disableClick?: () => void;
    };
  }
} 