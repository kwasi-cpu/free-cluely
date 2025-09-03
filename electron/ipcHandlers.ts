// ipcHandlers.ts

import { ipcMain, app, dialog } from "electron"
import { AppState } from "./main"

export function initializeIpcHandlers(appState: AppState): void {
  ipcMain.handle(
    "update-content-dimensions",
    async (event, { width, height }: { width: number; height: number }) => {
      if (width && height) {
        appState.setWindowDimensions(width, height)
      }
    }
  )

  ipcMain.handle("delete-screenshot", async (event, path: string) => {
    return appState.deleteScreenshot(path)
  })

  ipcMain.handle("take-screenshot", async () => {
    try {
      const screenshotPath = await appState.takeScreenshot()
      const preview = await appState.getImagePreview(screenshotPath)
      return { path: screenshotPath, preview }
    } catch (error) {
      console.error("Error taking screenshot:", error)
      throw error
    }
  })

  ipcMain.handle("get-screenshots", async () => {
    console.log({ view: appState.getView() })
    try {
      let previews = []
      if (appState.getView() === "queue") {
        previews = await Promise.all(
          appState.getScreenshotQueue().map(async (path) => ({
            path,
            preview: await appState.getImagePreview(path)
          }))
        )
      } else {
        previews = await Promise.all(
          appState.getExtraScreenshotQueue().map(async (path) => ({
            path,
            preview: await appState.getImagePreview(path)
          }))
        )
      }
      previews.forEach((preview: any) => console.log(preview.path))
      return previews
    } catch (error) {
      console.error("Error getting screenshots:", error)
      throw error
    }
  })

  ipcMain.handle("toggle-window", async () => {
    appState.toggleMainWindow()
  })

  ipcMain.handle("reset-queues", async () => {
    try {
      appState.clearQueues()
      console.log("Screenshot queues have been cleared.")
      return { success: true }
    } catch (error: any) {
      console.error("Error resetting queues:", error)
      return { success: false, error: error.message }
    }
  })

  // IPC handler for analyzing audio from base64 data
  ipcMain.handle("analyze-audio-base64", async (event, data: string, mimeType: string) => {
    try {
      const result = await appState.processingHelper.processAudioBase64(data, mimeType)
      return result
    } catch (error: any) {
      console.error("Error in analyze-audio-base64 handler:", error)
      throw error
    }
  })

  // IPC handler for analyzing audio from file path
  ipcMain.handle("analyze-audio-file", async (event, path: string) => {
    try {
      const result = await appState.processingHelper.processAudioFile(path)
      return result
    } catch (error: any) {
      console.error("Error in analyze-audio-file handler:", error)
      throw error
    }
  })

  // IPC handler for analyzing image from file path
  ipcMain.handle("analyze-image-file", async (event, path: string) => {
    try {
      const result = await appState.processingHelper.getLLMHelper().analyzeImageFile(path)
      return result
    } catch (error: any) {
      console.error("Error in analyze-image-file handler:", error)
      throw error
    }
  })

  ipcMain.handle(
    "gemini-chat",
    async (
      _event,
      message: string,
      options?: {
        documentsJson?: string
        chatDirections?: string
        protocolSnippetsJson?: string
      }
    ) => {
    try {
      /* ------------------------------------------------------------------
       * Chat endpoint – kept as `"gemini-chat"` for backward-compat
       *
       * Args:
       *   message        – User’s question or prompt
       *   documentsJson? – Optional JSON string of uploaded docs used to
       *                    enrich the prompt with relevant context.
       *   chatDirections?– Optional system-prompt override coming from
       *                    Chat Settings in the renderer.
       * ------------------------------------------------------------------ */
      const documentsJson = options?.documentsJson
      const chatDirections = options?.chatDirections
      const protocolSnippetsJson = options?.protocolSnippetsJson

      // Debug trace inbound request
      console.log("[ipc] gemini-chat invoked with:", message)
      if (documentsJson) console.log("[ipc] documents provided: yes")
      if (chatDirections) console.log("[ipc] custom chat directions: yes")
      if (protocolSnippetsJson) console.log("[ipc] protocol snippets: yes")

      // Use the new helper that supports document context
      const result =
        await appState.processingHelper
          .getLLMHelper()
          .chatWithAI(message, documentsJson, chatDirections, protocolSnippetsJson)

      // Debug trace outbound response
      console.log(
        "[ipc] chat response length:",
        typeof result === "string" ? result.length : -1
      )
      return result
    } catch (error: any) {
      console.error("Error in gemini-chat handler:", error);
      throw error;
    }
  });

  // ---------- transcript post-processing (no terse prompt) ----------
  ipcMain.handle("postprocess-transcript", async (event, prompt: string) => {
    try {
      const result =
        await appState.processingHelper.getLLMHelper().postProcessTranscript(prompt)
      return result
    } catch (error: any) {
      console.error("Error in postprocess-transcript handler:", error)
      throw error
    }
  })

  ipcMain.handle("quit-app", () => {
    app.quit()
  })

  // Window movement handlers
  ipcMain.handle("move-window-left", async () => {
    appState.moveWindowLeft()
  })

  ipcMain.handle("move-window-right", async () => {
    appState.moveWindowRight()
  })

  ipcMain.handle("move-window-up", async () => {
    appState.moveWindowUp()
  })

  ipcMain.handle("move-window-down", async () => {
    appState.moveWindowDown()
  })

  ipcMain.handle("center-and-show-window", async () => {
    appState.centerAndShowWindow()
  })

  // Minimize overlay to its minimum height (40 px)
  ipcMain.handle("minimize-overlay", async () => {
    appState.minimizeOverlay()
  })

  /* ------------------------------------------------------------------
   * Chat streaming + rolling-summary helpers
   * ------------------------------------------------------------------ */

  // Start a streaming chat completion.  Renderer listens for:
  //   • chat-stream-chunk { requestId, delta }
  //   • chat-stream-end   { requestId }
  //   • chat-stream-error { requestId, error }
  ipcMain.handle(
    "chat-stream-start",
    async (
      _e,
      {
        requestId,
        messages,
        model,
        max_tokens
      }: {
        requestId: string
        messages: Array<{
          role: "system" | "user" | "assistant"
          content: any
        }>
        model?: string
        max_tokens?: number
      }
    ) => {
      const mainWindow = appState.getMainWindow()
      try {
        const stream =
          await appState.processingHelper
            .getLLMHelper()
            .streamChat(messages, model, max_tokens)

        for await (const chunk of stream as any) {
          const delta = chunk?.choices?.[0]?.delta?.content || ""
          if (delta) {
            mainWindow?.webContents.send("chat-stream-chunk", {
              requestId,
              delta
            })
          }
        }
        mainWindow?.webContents.send("chat-stream-end", { requestId })
      } catch (err: any) {
        console.error("[ipc] chat-stream error:", err)
        mainWindow?.webContents.send("chat-stream-error", {
          requestId,
          error: String(err)
        })
        throw err
      }
    }
  )

  // Rolling summary helper
  ipcMain.handle(
    "chat-summarize",
    async (
      _e,
      previousSummary: string,
      recentMessages: Array<{ role: string; content: string }>,
      targetTokens = 400
    ) => {
      try {
        return appState.processingHelper
          .getLLMHelper()
          .summarizeRolling(previousSummary, recentMessages, targetTokens)
      } catch (err) {
        console.error("[ipc] chat-summarize error:", err)
        throw err
      }
    }
  )

  /* ------------------------------------------------------------------
   * Lightweight document-retrieval helper for RAG (uploaded docs)
   * ------------------------------------------------------------------ */
  ipcMain.handle(
    "doc-retrieve",
    async (_e, query: string, documentsJson: string) => {
      try {
        return appState.processingHelper
          .getLLMHelper()
          .findRelevantDocumentContent(query, documentsJson)
      } catch (err) {
        console.error("[ipc] doc-retrieve error:", err)
        throw err
      }
    }
  )

  /* ------------------------------------------------------------------
   * Model Context Protocol (MCP) integration
   * ------------------------------------------------------------------ */

  // Choose (or change) the clinical-protocols root folder
  ipcMain.handle("mcp-choose-root", () => {
    // Use synchronous picker for broader type-safety across Electron versions
    const filePaths = dialog.showOpenDialogSync({
      title: "Select Clinical Protocols Folder",
      properties: ["openDirectory", "createDirectory"]
    })
    if (!filePaths || filePaths.length === 0) return null
    return filePaths[0]
  })

  // Enable/disable + configure MCP (auto-starts server if enabled)
  ipcMain.handle(
    "mcp-set-config",
    async (_e, cfg: { enabled: boolean; root: string }) => {
      await appState.getMCPManager().configure(cfg)
      return { success: true }
    }
  )

  // Save an uploaded document to MCP root (called from renderer)
  ipcMain.handle(
    "mcp-save-upload",
    async (_e, name: string, content: string) => {
      return appState.getMCPManager().saveUpload(name, content)
    }
  )

  // Save a binary (base-64) upload – e.g. PDF, DOCX – to MCP root
  ipcMain.handle(
    "mcp-save-upload-binary",
    async (_e, name: string, base64: string) => {
      return appState.getMCPManager().saveUploadBinary(name, base64)
    }
  )

  // Search clinical protocols for relevant snippets
  ipcMain.handle("mcp-search-docs", async (_e, query: string) => {
    return appState.getMCPManager().search(query)
  })

  // Retrieve current MCP configuration (enabled flag & root path)
  ipcMain.handle("mcp-get-config", async () => {
    const mgr = appState.getMCPManager()
    return { enabled: mgr.isEnabled(), root: mgr.getRoot() }
  })
}
