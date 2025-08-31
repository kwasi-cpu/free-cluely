// ipcHandlers.ts

import { ipcMain, app } from "electron"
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
    // keep the old signature but allow a 3rd param for docs
    async (event, message: string, documentsJson?: string) => {
    try {
      /* ------------------------------------------------------------------
       * Chat endpoint – kept as `"gemini-chat"` for backward-compat
       *
       * Args:
       *   message        – User’s question or prompt
       *   documentsJson? – Optional JSON string of uploaded docs used to
       *                    enrich the prompt with relevant context.
       * ------------------------------------------------------------------ */
      // ------------------------------------------------------------------
      // Resolve document context: prefer explicit param, fallback to legacy
      // position-based arg (senderFrame.args[2]).
      // ------------------------------------------------------------------
      if (!documentsJson) {
        documentsJson = (event as any).senderFrame?.args?.[2]
      }

      /* ---------- inbound debug ---------- */
      console.log("[ipc] gemini-chat invoked.")
      console.log("        question:", message)

      if (documentsJson) {
        try {
          const docs = JSON.parse(documentsJson)
          console.log(
            `[ipc] document context provided (${Array.isArray(docs) ? docs.length : "?"} docs)`
          )
          if (Array.isArray(docs)) {
            docs.slice(0, 3).forEach((d: any, i: number) =>
              console.log(
                `        doc ${i + 1}: "${d.name}" (${(d.content || "").length} chars)`
              )
            )
          }
        } catch (err) {
          console.warn("[ipc] Could not parse documents JSON:", err)
        }
      } else {
        console.log("[ipc] no document context")
      }

      // ---------- call LLM helper ----------
      console.time("[ipc] chat latency")
      const result = await appState.processingHelper
        .getLLMHelper()
        .chatWithAI(message, documentsJson)
      console.timeEnd("[ipc] chat latency")

      /* ---------- outbound debug ---------- */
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
}
