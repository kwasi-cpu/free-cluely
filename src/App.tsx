import { ToastProvider } from "./components/ui/toast"
import Queue from "./_pages/Queue"
import { ToastViewport } from "@radix-ui/react-toast"
import { useEffect, useRef, useState } from "react"
import Solutions from "./_pages/Solutions"
import { QueryClient, QueryClientProvider } from "react-query"
import AppInitMCP from "./_pages/AppInitMCP"

console.log("[overlay] App.tsx file loaded");

declare global {
  interface Window {
    electronAPI: {
      //RANDOM GETTER/SETTERS
      updateContentDimensions: (dimensions: {
        width: number
        height: number
      }) => Promise<void>
      getScreenshots: () => Promise<Array<{ path: string; preview: string }>>

      //GLOBAL EVENTS
      //TODO: CHECK THAT PROCESSING NO SCREENSHOTS AND TAKE SCREENSHOTS ARE BOTH CONDITIONAL
      onUnauthorized: (callback: () => void) => () => void
      onScreenshotTaken: (
        callback: (data: { path: string; preview: string }) => void
      ) => () => void
      onProcessingNoScreenshots: (callback: () => void) => () => void
      onResetView: (callback: () => void) => () => void
      takeScreenshot: () => Promise<void>

      //INITIAL SOLUTION EVENTS
      deleteScreenshot: (
        path: string
      ) => Promise<{ success: boolean; error?: string }>
      onSolutionStart: (callback: () => void) => () => void
      onSolutionError: (callback: (error: string) => void) => () => void
      onSolutionSuccess: (callback: (data: any) => void) => () => void
      onProblemExtracted: (callback: (data: any) => void) => () => void

      onDebugSuccess: (callback: (data: any) => void) => () => void

      onDebugStart: (callback: () => void) => () => void
      onDebugError: (callback: (error: string) => void) => () => void

      // Audio Processing
      analyzeAudioFromBase64: (data: string, mimeType: string) => Promise<{ text: string; timestamp: number }>
      analyzeAudioFile: (path: string) => Promise<{ text: string; timestamp: number }>

      moveWindowLeft: () => Promise<void>
      moveWindowRight: () => Promise<void>
      moveWindowUp: () => Promise<void>
      moveWindowDown: () => Promise<void>
      quitApp: () => Promise<void>
      invoke: (channel: string, ...args: any[]) => Promise<any>
      minimizeOverlay?: () => Promise<void>

      /* ------------- MCP (clinical protocols) ------------- */
      mcpChooseRoot: () => Promise<string | null>
      mcpSetConfig: (cfg: { enabled: boolean; root: string }) => Promise<{ success: true }>
      mcpSaveUpload: (
        name: string,
        content: string
      ) => Promise<{ success: boolean; path?: string; error?: string }>
      /** Save binary (base-64) content — e.g. PDF, DOCX — to the MCP folder */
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
      /* Retrieve current MCP configuration */
      mcpGetConfig: () => Promise<{ enabled: boolean; root: string | null }>
    }
  }
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: Infinity,
      cacheTime: Infinity
    }
  }
})

const App: React.FC = () => {
  console.log("[overlay] App component rendering");
  const [view, setView] = useState<"queue" | "solutions" | "debug">("queue")
  const containerRef = useRef<HTMLDivElement>(null)

  // Effect for height monitoring
  useEffect(() => {
    const cleanup = window.electronAPI.onResetView(() => {
      console.log("Received 'reset-view' message from main process.")
      queryClient.invalidateQueries(["screenshots"])
      queryClient.invalidateQueries(["problem_statement"])
      queryClient.invalidateQueries(["solution"])
      queryClient.invalidateQueries(["new_solution"])
      setView("queue")
    })

    return () => {
      cleanup()
    }
  }, [])

  /* ------------------------------------------------------------------
   * One-shot dimension report
   * ------------------------------------------------------------------
   * Queue.tsx already installs its own ResizeObserver / MutationObserver
   * (with throttling) when any overlay panel is open.  Having a second
   * set here was causing an IPC call on every keystroke inside large
   * textareas, leading to noticeable typing latency.
   *
   * We now compute the height *once* whenever the top-level `view`
   * changes.  Fine-grained resizing is delegated to Queue.tsx.
   * ------------------------------------------------------------------ */
  useEffect(() => {
    if (!containerRef.current) return

    const height = containerRef.current.scrollHeight
    const width = 333 // fixed overlay width
    window.electronAPI?.updateContentDimensions({ width, height })
  }, [view])

  useEffect(() => {
    const cleanupFunctions = [
      window.electronAPI.onSolutionStart(() => {
        setView("solutions")
        console.log("starting processing")
      }),

      window.electronAPI.onUnauthorized(() => {
        queryClient.removeQueries(["screenshots"])
        queryClient.removeQueries(["solution"])
        queryClient.removeQueries(["problem_statement"])
        setView("queue")
        console.log("Unauthorized")
      }),
      // Update this reset handler
      window.electronAPI.onResetView(() => {
        console.log("Received 'reset-view' message from main process")

        queryClient.removeQueries(["screenshots"])
        queryClient.removeQueries(["solution"])
        queryClient.removeQueries(["problem_statement"])
        setView("queue")
        console.log("View reset to 'queue' via Command+R shortcut")
      }),
      window.electronAPI.onProblemExtracted((data: any) => {
        if (view === "queue") {
          console.log("Problem extracted successfully")
          queryClient.invalidateQueries(["problem_statement"])
          queryClient.setQueryData(["problem_statement"], data)
        }
      })
    ]
    return () => cleanupFunctions.forEach((cleanup) => cleanup())
  }, [])

  // Simplified approach - always keep window interactive
  useEffect(() => {
    console.log("[overlay] App component mounted");
    
    // Always keep the window interactive for dragging
    console.log("[overlay] Keeping window interactive for dragging");
    try {
      window.overlay?.enableClick?.();
    } catch (e) {
      console.error("[overlay] Failed to enable clicks:", e);
    }

  }, []);

  /* ------------------------------------------------------------------
   * Prevent the *overlay window itself* from scrolling.  We still allow
   * wheel/touch scrolling **inside** elements that explicitly set
   * `overflow-y: auto | scroll` **and** have content taller than the
   * element.  Everywhere else we call preventDefault() so the invisible
   * Electron layer never slides off-screen.
   * ------------------------------------------------------------------ */
  useEffect(() => {
    const allowScroll = (start: HTMLElement | null): boolean => {
      let el: HTMLElement | null = start
      while (el && el !== document.body) {
        const cs = window.getComputedStyle(el)
        const oy = cs.overflowY
        const canScroll =
          (oy === "auto" || oy === "scroll") && el.scrollHeight > el.clientHeight
        if (canScroll) return true
        el = el.parentElement
      }
      return false
    }

    const onWheel = (e: WheelEvent) => {
      if (!allowScroll(e.target as HTMLElement)) {
        e.preventDefault()
      }
    }

    const onTouchMove = (e: TouchEvent) => {
      if (!allowScroll(e.target as HTMLElement)) {
        e.preventDefault()
      }
    }

    window.addEventListener("wheel", onWheel, { passive: false })
    window.addEventListener("touchmove", onTouchMove, { passive: false })

    return () => {
      window.removeEventListener("wheel", onWheel as any)
      window.removeEventListener("touchmove", onTouchMove as any)
    }
  }, [])

  return (
    <div 
      ref={containerRef} 
      className="min-h-0"
      style={{ 
        display: 'inline-flex',
        width: 333,
        maxWidth: 333,
        minWidth: 333,
        flexDirection: 'column',
        overflow: 'hidden',
        minHeight: '40px',
        position: 'relative' // allow absolute positioned X button
      } as React.CSSProperties}
      data-overlay-panel="true"
    >

      {/* Auto-start MCP if enabled */}
      <AppInitMCP />

      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          {view === "queue" ? (
            <Queue setView={setView} />
          ) : view === "solutions" ? (
            <Solutions setView={setView} />
          ) : (
            <></>
          )}
          <ToastViewport />
        </ToastProvider>
      </QueryClientProvider>
    </div>
  )
}

export default App
