import React, { useState, useEffect, useRef } from "react"
import { useQuery } from "react-query"
import ScreenshotQueue from "../components/Queue/ScreenshotQueue"
import {
  Toast,
  ToastTitle,
  ToastDescription,
  ToastVariant,
  ToastMessage
} from "../components/ui/toast"
import QueueCommands from "../components/Queue/QueueCommands"

// Helper function to soft-format assistant output
function softFormat(text: string) {
  // 1) strip bold markers
  let t = text.replace(/\*\*([^*]+)\*\*/g, '$1')

  // 2) normalize markdown bullets (-, *) at line start to •
  t = t.replace(/^\s*[-*]\s+/gm, '• ')

  // 3) if a bullet appears inline (e.g. "… text • item"), split to new line
  t = t.replace(/([^\n])\s*•\s+/g, '$1\n• ')

  // 4) ensure each bullet line ends with a *blank* line (double newline)
  t = t.replace(/^(• .+)(?:\n)?$/gm, '$1\n\n')

  // 5) remove any orphan lines that contain just a closing bracket
  t = t.replace(/^\s*\]\s*$/gm, '')

  // 6) collapse 3+ consecutive newlines down to exactly 2
  t = t.replace(/\n{3,}/g, '\n\n')

  return t.trim()
}

interface QueueProps {
  setView: React.Dispatch<React.SetStateAction<"queue" | "solutions" | "debug">>
}

const Queue: React.FC<QueueProps> = ({ setView }) => {
  const [toastOpen, setToastOpen] = useState(false)
  const [toastMessage, setToastMessage] = useState<ToastMessage>({
    title: "",
    description: "",
    variant: "neutral"
  })

  const [settingsVisible, setSettingsVisible] = useState(false)
  const [tooltipHeight, setTooltipHeight] = useState(0)
  const contentRef = useRef<HTMLDivElement>(null)

  const [chatInput, setChatInput] = useState("")
  const [chatMessages, setChatMessages] = useState<{role: "user"|"gemini", text: string}[]>([])
  const [chatLoading, setChatLoading] = useState(false)
  const [useDocumentContext, setUseDocumentContext] = useState(true)
  /* Rolling summary (hybrid memory) */
  const [rollingSummary, setRollingSummary] = useState("")
  const chatInputRef = useRef<HTMLInputElement>(null)
  /* ---------- chat scroll container ref ---------- */
  const chatScrollRef = useRef<HTMLDivElement | null>(null)

  /* --------------------------------------------------------------
   * Debounced window-resize helpers (mitigate macOS size HUD)
   * -------------------------------------------------------------- */
  const resizeTimerRef = useRef<number | null>(null)
  const lastDimsRef = useRef<{ width: number; height: number } | null>(null)
  const lastAppliedHeightRef = useRef<number | null>(null)
  const scheduleWindowResize = (dims: { width: number; height: number }) => {
    lastDimsRef.current = dims
    if (resizeTimerRef.current) {
      window.clearTimeout(resizeTimerRef.current)
    }
    resizeTimerRef.current = window.setTimeout(() => {
      const d = lastDimsRef.current
      if (d) {
        window.electronAPI.updateContentDimensions(d)
        lastAppliedHeightRef.current = d.height
      }
      resizeTimerRef.current = null
    }, 500) // debounce delay (ms) – raise to cut HUD frequency
  }

  // MCP state
  const [mcpEnabled, setMcpEnabled] = useState(false)
  const [mcpRoot, setMcpRoot] = useState("")

  const barRef = useRef<HTMLDivElement>(null)

  // Add unified overlay control
  const [activeOverlay, setActiveOverlay] = useState<'none'|'chat'|'settings'|'newSession'|'audioResult'>('none')

  /* --------------------------------------------------------------
   * Feature-flag: scrollable transcript panel test mode
   * Enable by running the renderer with  VITE_TEST_SCROLL_PANEL=true
   * -------------------------------------------------------------- */
  const TEST_SCROLL_PANEL =
    import.meta.env.VITE_TEST_SCROLL_PANEL === "true"

  const { data: screenshots = [], refetch } = useQuery<Array<{ path: string; preview: string }>, Error>(
    ["screenshots"],
    async () => {
      try {
        const existing = await window.electronAPI.getScreenshots()
        return existing
      } catch (error) {
        console.error("Error loading screenshots:", error)
        showToast("Error", "Failed to load existing screenshots", "error")
        return []
      }
    },
    {
      staleTime: Infinity,
      cacheTime: Infinity,
      refetchOnWindowFocus: true,
      refetchOnMount: true
    }
  )

  // Load MCP settings on component mount
  useEffect(() => {
    (async () => {
      try {
        /* ----------------------------------------------------------
         * 1. Ask the main-process for its current MCP configuration
         * ---------------------------------------------------------- */
        let cfg: { enabled: boolean; root: string | null } | null = null
        try {
          if (typeof window.electronAPI?.mcpGetConfig === "function") {
            cfg = await window.electronAPI.mcpGetConfig()
          }
        } catch (err) {
          // IPC call failed – will fall back to localStorage
          console.warn("[Queue] mcpGetConfig IPC failed:", err)
        }

        if (cfg && typeof cfg.enabled === "boolean") {
          // Use values from main process
          setMcpEnabled(cfg.enabled)
          setMcpRoot(cfg.root || "")

          // Persist for future renderer reloads
          localStorage.setItem("mcp:enabled", cfg.enabled.toString())
          if (cfg.root) localStorage.setItem("mcp:root", cfg.root)
          return
        }

        /* ----------------------------------------------------------
         * 2. Fallback to renderer-side persistence
         * ---------------------------------------------------------- */
        const lsEnabledRaw = localStorage.getItem("mcp:enabled")
        const enabled =
          lsEnabledRaw === null ? true /* default if missing */ : lsEnabledRaw === "true"
        const root = localStorage.getItem("mcp:root") || ""

        setMcpEnabled(enabled)
        setMcpRoot(root)

        // Ensure default flag persists
        if (lsEnabledRaw === null) {
          localStorage.setItem("mcp:enabled", "true")
        }
      } catch (error) {
        console.error("Error loading MCP settings:", error)
      }
    })()
  }, [])

  const showToast = (
    title: string,
    description: string,
    variant: ToastVariant
  ) => {
    setToastMessage({ title, description, variant })
    setToastOpen(true)
  }

  /* ------------------------------------------------------------------
   * Build chat-completion payload
   * ------------------------------------------------------------------ */
  const buildMessages = (
    userText: string,
    mode: "normal" | "seeMore" = "normal"
  ): {
    messages: Array<{
      role: "system" | "user" | "assistant"
      content: any
    }>
    chatDirections?: string
  } => {
    const chatDirections =
      localStorage.getItem("chat:directions") || undefined

    const messages: Array<{
      role: "system" | "user" | "assistant"
      content: any
    }> = []

    /* ---- System-level directions (from Settings panel) ---- */
    if (chatDirections) {
      messages.push({ role: "system", content: chatDirections })
    }

    /* ---- Rolling summary (hybrid memory) ---- */
    if (rollingSummary) {
      messages.push({
        role: "system",
        content:
          "Conversation summary so far (for context only):\n" +
          rollingSummary
      })
    }

    /* ---- Recent history (last 6–8 turns) ---- */
    chatMessages
      .slice(-8)
      .forEach((m) =>
        messages.push({
          role: m.role === "gemini" ? "assistant" : "user",
          content: m.text
        })
      )

    /* ---- Current turn ---- */
    if (mode === "normal") {
      messages.push({ role: "user", content: userText })
    } else {
      messages.push({
        role: "user",
        content:
          "Continue and deepen the last answer without repeating sentences. " +
          "Add helpful details, examples, and next steps."
      })
    }

    return { messages, chatDirections }
  }

  /* --------------------------------------------------------------
   * Helper: detect if streaming APIs are available in this build
   * -------------------------------------------------------------- */
  const supportsStreaming = () =>
    typeof (window as any)?.electronAPI?.onChatStreamChunk === "function" &&
    typeof (window as any)?.electronAPI?.chatStreamStart === "function"

  const handleDeleteScreenshot = async (index: number) => {
    const screenshotToDelete = screenshots[index]

    try {
      const response = await window.electronAPI.deleteScreenshot(
        screenshotToDelete.path
      )

      if (response.success) {
        refetch()
      } else {
        console.error("Failed to delete screenshot:", response.error)
        showToast("Error", "Failed to delete the screenshot file", "error")
      }
    } catch (error) {
      console.error("Error deleting screenshot:", error)
    }
  }

  const handleChatSend = async () => {
    if (!chatInput.trim()) return
    const userText = chatInput
    // keep history; just append the new user message
    setChatMessages((msgs) => [...msgs, { role: "user", text: userText }])
    setChatInput("")
    setChatLoading(true)
    setActiveOverlay("chat")

    /* --------------------------------------------------------------
     * Fallback path – use non-streaming `gemini-chat` IPC if the
     * streaming helpers aren't exposed (older preload/main build).
     * -------------------------------------------------------------- */
    if (!supportsStreaming()) {
      try {
        const chatDirections =
          localStorage.getItem("chat:directions") || undefined

        // Optional protocol snippets
        let protocolSnippetsJson: string | undefined
        if (mcpEnabled) {
          try {
            const prot = await window.electronAPI.mcpSearchDocs(userText)
            if (prot && prot.length) {
              protocolSnippetsJson = JSON.stringify(prot)
            }
          } catch {/* ignore */}
        }

        const documentsJson =
          useDocumentContext
            ? localStorage.getItem("uploadedDocuments:list") || undefined
            : undefined

        const text: string = await window.electronAPI.invoke(
          "gemini-chat",
          userText,
          { documentsJson, chatDirections, protocolSnippetsJson }
        )
        setChatMessages((msgs) => [...msgs, { role: "gemini", text }])
      } catch (err) {
        setChatMessages((msgs) => [
          ...msgs,
          { role: "gemini", text: `Error: ${String(err)}` },
        ])
      } finally {
        setChatLoading(false)
      }
      return
    }

    /* --------------------------------------------------------------
     * ---- Optional RAG grounding (MCP + uploaded docs) ----
     * -------------------------------------------------------------- */
    let prefaceSystem: string | undefined
    if (useDocumentContext) {
      const sections: string[] = []

      /* ---- MCP protocol search ---- */
      try {
        if (mcpEnabled) {
          const prot = await window.electronAPI.mcpSearchDocs(userText)
          if (prot && prot.length) {
            const lines = prot.map((s: any) => {
              const span =
                s.startLine && s.endLine ? `${s.startLine}–${s.endLine}` : "~"
              return `[${s.file}: ${span}]\n${(s.snippet || "").trim()}`
            })
            sections.push(`Clinical protocols:\n${lines.join("\n\n")}`)
          }
        }
      } catch (e) {
        /* non-fatal – ignore */
      }

      /* ---- Uploaded documents retrieval ---- */
      try {
        const docsJson = localStorage.getItem("uploadedDocuments:list")
        if (docsJson) {
          const docText = await window.electronAPI.chatDocRetrieve(
            userText,
            docsJson
          )
          if (docText && docText.trim()) sections.push(docText.trim())
        }
      } catch (e) {
        /* non-fatal – ignore */
      }

      if (sections.length) {
        prefaceSystem =
          "Grounding context (use as primary source; cite [file:lines] when possible). " +
          "If information is missing here, say so.\n\n" +
          sections.join("\n\n")
      }
    }

    /* ---- Build chat payload & inject preface ---- */
    const built = buildMessages(userText, "normal")
    const messages = built.messages
    if (prefaceSystem) {
      const insertAt = messages.findIndex((m) => m.role !== "system")
      const idx = insertAt === -1 ? messages.length : insertAt
      messages.splice(idx, 0, { role: "system", content: prefaceSystem })
    }
    const requestId = `req_${Date.now()}_${Math.random()
      .toString(36)
      .slice(2, 8)}`

    // Placeholder assistant message to stream into
    setChatMessages((msgs) => [...msgs, { role: "gemini", text: "" }])

    let ended = false

    const offChunk = window.electronAPI.onChatStreamChunk(
      ({ requestId: id, delta }) => {
        if (id !== requestId || ended) return
        setChatMessages((msgs) => {
          const copy = msgs.slice()
          for (let i = copy.length - 1; i >= 0; i--) {
            if (copy[i].role === "gemini") {
              copy[i] = { ...copy[i], text: copy[i].text + (delta || "") }
              break
            }
          }
          return copy
        })
      }
    )

    const offEnd = window.electronAPI.onChatStreamEnd(({ requestId: id }) => {
      if (id !== requestId) return
      ended = true
      setChatLoading(false)
      offChunk()
      offEnd()
      offErr()

      // refresh rolling summary asynchronously
      setTimeout(async () => {
        try {
          const recent = [...chatMessages, { role: "user", text: userText }]
            .slice(-4)
            .map((m) => ({
              role: m.role === "gemini" ? "assistant" : "user",
              content: m.text,
            }))
          const next = await window.electronAPI.chatSummarize(
            rollingSummary,
            recent,
            400
          )
          setRollingSummary(next)
        } catch {
          /* ignore summarization errors */
        }
      }, 0)
    })

    const offErr = window.electronAPI.onChatStreamError(
      ({ requestId: id, error }) => {
        if (id !== requestId) return
        ended = true
        setChatLoading(false)
        offChunk()
        offEnd()
        offErr()
        setChatMessages((msgs) => {
          const copy = msgs.slice()
          for (let i = copy.length - 1; i >= 0; i--) {
            if (copy[i].role === "gemini") {
              copy[i] = { ...copy[i], text: `Error: ${String(error)}` }
              break
            }
          }
          return copy
        })
      }
    )

    try {
      await window.electronAPI.chatStreamStart({
        requestId,
        messages,
        model: "gpt-4o-mini",
        max_tokens: 500,
      })
    } catch (err) {
      // fallback on error
      setChatMessages((msgs) => {
        const copy = msgs.slice()
        for (let i = copy.length - 1; i >= 0; i--) {
          if (copy[i].role === "gemini") {
            copy[i] = { ...copy[i], text: `Error: ${String(err)}` }
            break
          }
        }
        return copy
      })
      setChatLoading(false)
      offChunk()
      offEnd()
      offErr()
    }
  }

  /* ---------- "Say more" helper --------- */
  const handleSayMore = async () => {
    // Find last assistant reply
    const lastGemini = [...chatMessages].reverse().find(m => m.role === 'gemini')
    if (!lastGemini) return

    /* --------------------------------------------------------------
     * Non-streaming fallback (same logic as handleChatSend)
     * -------------------------------------------------------------- */
    if (!supportsStreaming()) {
      setChatLoading(true)
      try {
        const chatDirections =
          localStorage.getItem("chat:directions") || undefined
        const documentsJson =
          useDocumentContext
            ? localStorage.getItem("uploadedDocuments:list") || undefined
            : undefined

        const message =
          "Continue and deepen this answer without repeating sentences. " +
          "Add helpful details, examples, and next steps.\n\nPrevious answer:\n" +
          lastGemini.text

        const text: string = await window.electronAPI.invoke(
          "gemini-chat",
          message,
          { documentsJson, chatDirections }
        )
        setChatMessages((msgs) => [...msgs, { role: "gemini", text }])
      } catch (err) {
        setChatMessages((msgs) => [
          ...msgs,
          { role: "gemini", text: `Error: ${String(err)}` },
        ])
      } finally {
        setChatLoading(false)
      }
      return
    }

    setActiveOverlay('chat')
    setChatLoading(true)

    const { messages } = buildMessages('', 'seeMore')
    const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2,8)}`

    // Insert placeholder assistant message
    setChatMessages(msgs => [...msgs, { role: 'gemini', text: '' }])

    let ended = false
    const offChunk = window.electronAPI.onChatStreamChunk(({ requestId: id, delta }) => {
      if (id !== requestId || ended) return
      setChatMessages((msgs) => {
        const copy = msgs.slice()
        for (let i = copy.length - 1; i >= 0; i--) {
          if (copy[i].role === 'gemini') { copy[i] = { ...copy[i], text: copy[i].text + (delta || '') }; break }
        }
        return copy
      })
    })
    const offEnd = window.electronAPI.onChatStreamEnd(({ requestId: id }) => {
      if (id !== requestId) return
      ended = true
      setChatLoading(false)
      offChunk(); offEnd(); offErr();
      // Background refresh of rolling summary with the latest few turns
      setTimeout(async () => {
        try {
          const recent = chatMessages.slice(-4).map(m => ({ role: m.role === 'gemini' ? 'assistant' : 'user', content: m.text }))
          const next = await window.electronAPI.chatSummarize(rollingSummary, recent, 400)
          setRollingSummary(next)
        } catch {}
      }, 0)
    })
    const offErr = window.electronAPI.onChatStreamError(({ requestId: id, error }) => {
      if (id !== requestId) return
      ended = true
      setChatLoading(false)
      offChunk(); offEnd(); offErr();
      setChatMessages((msgs) => {
        const copy = msgs.slice()
        for (let i = copy.length - 1; i >= 0; i--) {
          if (copy[i].role === 'gemini') { copy[i] = { ...copy[i], text: `Error: ${String(error)}` }; break }
        }
        return copy
      })
    })

    try {
      await window.electronAPI.chatStreamStart({ requestId, messages, model: 'gpt-4o-mini', max_tokens: 400 })
    } catch (err) {
      setChatLoading(false)
      offChunk(); offEnd(); offErr();
      setChatMessages((msgs) => {
        const copy = msgs.slice()
        for (let i = copy.length - 1; i >= 0; i--) {
          if (copy[i].role === 'gemini') { copy[i] = { ...copy[i], text: `Error: ${String(err)}` }; break }
        }
        return copy
      })
    }
  }

  useEffect(() => {
    /**
     * Re-calculates the overlay's dimensions so that the *invisible*
     * electron window exactly hugs the *visible* glass UI.  
     *
     * Algorithm:
     *   1. Query every element that uses the glass style
     *      (`.liquid-glass` or `.liquid-glass-bar`).
     *   2. Compute the top-most and bottom-most Y coordinates across
     *      those elements (including their margins).
     *   3. Derive the required height from that span and add a tiny
     *      buffer so borders/shadows are never clipped.
     */
    const updateDimensions = () => {
      if (!contentRef.current) return

      const GLASS_SELECTOR = ".liquid-glass, .liquid-glass-bar"
      const glassEls = contentRef.current.querySelectorAll<HTMLElement>(GLASS_SELECTOR)

      if (glassEls.length === 0) {
        // Fallback – just size to the command bar
        window.electronAPI.updateContentDimensions({ width: 333, height: 40 })
        return
      }

      let minY = Infinity
      let maxY = -Infinity

      glassEls.forEach((el) => {
        const rect = el.getBoundingClientRect()
        const styles = window.getComputedStyle(el)
        const marginTop = parseFloat(styles.marginTop) || 0
        const marginBottom = parseFloat(styles.marginBottom) || 0

        minY = Math.min(minY, rect.top - marginTop)
        maxY = Math.max(maxY, rect.bottom + marginBottom)
      })

      // Visible height of all glass content
      // +8-px buffer prevents border/shadow clipping
      // NOTE: `contentHeight` already accounts for the settings panel /
      // tooltip because those elements carry the `.liquid-glass` class.
      // Adding `tooltipHeight` again caused the overlay to be ~2× too tall.
      let contentHeight = maxY - minY + 8 /* small buffer */

      // Optional cap when running in scroll-test mode
      if (TEST_SCROLL_PANEL) {
        const MAX_H = 1000
        contentHeight = Math.min(contentHeight, MAX_H)
      }

      const target = { width: 333, height: Math.ceil(contentHeight) }
      if (lastAppliedHeightRef.current !== null) {
        const delta = Math.abs(target.height - lastAppliedHeightRef.current)
        // Ignore tiny jitters (<8 px) so we don't spam window resizes
        if (delta < 8) return
      }
      scheduleWindowResize(target)
    }

    /* ------------------------------------------------------------------
     * Resize-observer: watch the container *and* every glass element so the
     * overlay resizes when any panel grows / shrinks.
     * ------------------------------------------------------------------ */
    const resizeObserver = new ResizeObserver(() => {
      // Wait one frame so the DOM has settled before measuring
      requestAnimationFrame(updateDimensions)
    })

    if (contentRef.current) {
      // Always observe the root container
      resizeObserver.observe(contentRef.current)

      // Observe each existing glass element
      contentRef.current
        .querySelectorAll<HTMLElement>(".liquid-glass, .liquid-glass-bar")
        .forEach((el) => resizeObserver.observe(el))
    }

    // Initial measurement
    updateDimensions()

    /* ------------------------------------------------------------------
     * Mutation observer: if new glass elements appear (or class/style
     * changes make elements visible/hidden) we re-attach the resizeObserver
     * and recalc dimensions.
     * ------------------------------------------------------------------ */
    const mutationObserver = new MutationObserver(() => {
      if (contentRef.current) {
        // Observe any *new* glass elements
        contentRef.current
          .querySelectorAll<HTMLElement>(".liquid-glass, .liquid-glass-bar")
          .forEach((el) => {
            try {
              resizeObserver.observe(el)
            } catch {
              /* element might already be observed – ignore */
            }
          })
      }
      // Re-measure after DOM settles
      requestAnimationFrame(updateDimensions)
    })

    if (contentRef.current) {
      mutationObserver.observe(contentRef.current, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "style"],
      })
    }

    const cleanupFunctions = [
      window.electronAPI.onScreenshotTaken(() => refetch()),
      window.electronAPI.onResetView(() => refetch()),
      window.electronAPI.onSolutionError((error: string) => {
        showToast(
          "Processing Failed",
          "There was an error processing your screenshots.",
          "error"
        )
        setView("queue")
        console.error("Processing error:", error)
      }),
      window.electronAPI.onProcessingNoScreenshots(() => {
        showToast(
          "No Screenshots",
          "There are no screenshots to process.",
          "neutral"
        )
      })
    ]

    return () => {
      /* ---------------- Flush any pending debounced resize --------------- */
      if (resizeTimerRef.current) {
        window.clearTimeout(resizeTimerRef.current)
        if (lastDimsRef.current) {
          window.electronAPI.updateContentDimensions(lastDimsRef.current)
          lastAppliedHeightRef.current = lastDimsRef.current.height
        }
        resizeTimerRef.current = null
      }

      resizeObserver.disconnect()
      mutationObserver.disconnect()
      cleanupFunctions.forEach((cleanup) => cleanup())
    }
  }, [settingsVisible, tooltipHeight])

  // Seamless screenshot-to-LLM flow
  useEffect(() => {
    // Listen for screenshot taken event
    const unsubscribe = window.electronAPI.onScreenshotTaken(async (data) => {
      // Refetch screenshots to update the queue
      await refetch();
      // Show loading in chat
      setChatLoading(true);
      try {
        // Get the latest screenshot path
        const latest = data?.path || (Array.isArray(data) && data.length > 0 && data[data.length - 1]?.path);
        if (latest) {
          // Call the LLM to process the screenshot
          const response = await window.electronAPI.invoke("analyze-image-file", latest);
          setChatMessages((msgs) => [...msgs, { role: "gemini", text: response.text }]);
        }
      } catch (err) {
        setChatMessages((msgs) => [...msgs, { role: "gemini", text: "Error: " + String(err) }]);
      } finally {
        setChatLoading(false);
      }
    });
    return () => {
      unsubscribe && unsubscribe();
    };
  }, [refetch]);

  const handleTooltipVisibilityChange = (visible: boolean, height: number) => {
    setSettingsVisible(visible)
    setTooltipHeight(height)
  }

  /* ------------------------------------------------------------------
   * Auto-scroll chat history to bottom whenever:
   *   • Chat overlay opens
   *   • A new message arrives
   * ------------------------------------------------------------------ */
  useEffect(() => {
    if (activeOverlay !== "chat") return
    const el = chatScrollRef.current
    if (!el) return
    // wait a frame so the scrollHeight is accurate
    requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight
    })
  }, [activeOverlay, chatMessages.length])

  return (
    <div
      ref={barRef}
      style={{
        position: "relative",
        width: "100%",
        pointerEvents: "auto"
      }}
      className="select-none"
    >
      <div className="bg-transparent w-full">
        <div
          className="px-2 py-1"
          ref={contentRef}
          style={{
            paddingBottom: settingsVisible ? Math.max(tooltipHeight, 0) : 0
          }}
        >
          <Toast
            open={toastOpen}
            onOpenChange={setToastOpen}
            variant={toastMessage.variant}
            duration={3000}
          >
            <ToastTitle>{toastMessage.title}</ToastTitle>
            <ToastDescription>{toastMessage.description}</ToastDescription>
          </Toast>
          <div className="w-fit">
            <QueueCommands
              screenshots={screenshots}
              onTooltipVisibilityChange={handleTooltipVisibilityChange}
              activeOverlay={activeOverlay}
              setActiveOverlay={setActiveOverlay}
            />
          </div>
          {/* Conditional Chat Interface */}
          {activeOverlay === 'chat' && (
            chatMessages.length === 0 ? (
              /* ------------- EMPTY STATE: only input form ------------- */
              <div
                className="mt-4 w-full mx-auto liquid-glass chat-container p-4 flex flex-col relative"
                style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
              >
                <button
                  onClick={() => setActiveOverlay('none')}
                  title="Close"
                  className="interactive"
                  style={{
                    position: 'absolute',
                    top: 6,
                    right: 6,
                    width: 18,
                    height: 18,
                    lineHeight: '16px',
                    fontSize: 11,
                    textAlign: 'center',
                    cursor: 'pointer',
                    background: 'rgba(0,0,0,0.6)',
                    border: '1px solid rgba(255,255,255,0.25)',
                    boxShadow: '0 1px 2px rgba(0,0,0,0.5)',
                    color: '#fff',
                    borderRadius: 4,
                    zIndex: 1200
                  } as React.CSSProperties}
                >
                  ✕
                </button>
                <form
                  className="flex gap-2 items-center glass-content"
                  onSubmit={(e) => {
                    e.preventDefault()
                    handleChatSend()
                  }}
                  style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                >
                  <input
                    ref={chatInputRef}
                    className="flex-1 rounded-lg px-3 py-2 bg-white/25 backdrop-blur-md text-gray-800 placeholder-gray-500 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400/60 border border-white/40 shadow-lg transition-all duration-200"
                    placeholder="Type your message..."
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    disabled={chatLoading}
                  />
                  <button
                    type="submit"
                    className="p-2 rounded-lg bg-gray-600/80 hover:bg-gray-700/80 border border-gray-500/60 flex items-center justify-center transition-all duration-200 backdrop-blur-sm shadow-lg disabled:opacity-50"
                    disabled={chatLoading || !chatInput.trim()}
                    tabIndex={-1}
                    aria-label="Send"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth={2}
                      stroke="white"
                      className="w-4 h-4"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M4.5 19.5l15-7.5-15-7.5v6l10 1.5-10 1.5v6z"
                      />
                    </svg>
                  </button>
                </form>

                {/* Form footer with document context checkbox */}
                <div
                  className="flex items-center justify-between mt-1 text-[10px] text-white/60"
                  style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                >
                  <label className="flex items-center gap-1 cursor-pointer hover:text-white/80 transition-colors">
                    <input
                      type="checkbox"
                      checked={useDocumentContext}
                      onChange={(e) => setUseDocumentContext(e.target.checked)}
                      className="h-3 w-3 rounded accent-gray-600"
                    />
                    <span>Use document context</span>
                  </label>
                  {useDocumentContext && (
                    <span className="flex items-center gap-1">
                      <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" fill="currentColor" className="bi bi-file-text" viewBox="0 0 16 16">
                        <path d="M5 4a.5.5 0 0 0 0 1h6a.5.5 0 0 0 0-1H5zm-.5 2.5A.5.5 0 0 1 5 6h6a.5.5 0 0 1 0 1H5a.5.5 0 0 1-.5-.5zM5 8a.5.5 0 0 0 0 1h6a.5.5 0 0 0 0-1H5zm0 2a.5.5 0 0 0 0 1h3a.5.5 0 0 0 0-1H5z"/>
                        <path d="M2 2a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V2zm10-1H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V2a1 1 0 0 0-1-1z"/>
                      </svg>
                      <span>AI will use your documents</span>
                    </span>
                  )}
                </div>
              </div>
            ) : (
              /* ------------- FULL CHAT (history + input) ------------- */
              <div
                className="mt-4 w-full mx-auto liquid-glass chat-container p-4 flex flex-col relative"
                style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
              >
            {/* in-content minimize (✕) */}
            <button
              onClick={() => setActiveOverlay('none')}
              title="Close"
              className="interactive"
              style={{
                position: 'absolute',
                top: 6,
                right: 6,
                width: 18,
                height: 18,
                lineHeight: '16px',
                fontSize: 11,
                textAlign: 'center',
                cursor: 'pointer',
                background: 'rgba(0,0,0,0.6)',
                border: '1px solid rgba(255,255,255,0.25)',
                boxShadow: '0 1px 2px rgba(0,0,0,0.5)',
                color: '#fff',
                borderRadius: 4,
                zIndex: 1200
              } as React.CSSProperties}
            >
              ✕
            </button>
            <div
              className="flex-1 overflow-y-auto mb-3 p-3 rounded-lg bg-white/10 backdrop-blur-md max-h-64 min-h-[120px] glass-content border border-white/20 shadow-lg"
              ref={chatScrollRef}
              style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
            >
              {chatMessages.map((msg, idx) => (
                <div
                  key={idx}
                  className={`w-full flex ${
                    msg.role === "user" ? "justify-end" : "justify-start"
                  } mb-3`}
                >
                  <div
                    className={`${
                      msg.role === "user"
                        ? "max-w-[80%] ml-12 bg-gray-700/80 text-gray-100 border-gray-600/40"
                        : "w-full bg-gray-800/85 text-white border-gray-700/50"
                    } px-3 py-1.5 rounded-xl text-xs shadow-md backdrop-blur-sm border`}
                    style={msg.role === "gemini" ? 
                      { whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: '1.4' } : 
                      { wordBreak: "break-word", lineHeight: "1.4" }
                    }
                  >
                    {msg.role === "gemini" ? softFormat(msg.text) : msg.text}
                  </div>
                </div>
              ))}


            {/* ---------- "Say more" button ---------- */}
            {!chatLoading && chatMessages.some(m => m.role === "gemini") && (
              <div className="flex justify-start mb-3">
                <button
                  type="button"
                  onClick={handleSayMore}
                  style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                  className="px-3 py-1.5 rounded-md text-xs bg-white/10 hover:bg-white/20 backdrop-blur-sm border border-white/20 text-white/80 shadow-md transition-colors"
                >
                  Say more
                </button>
              </div>
            )}

              {chatLoading && (
                <div className="flex justify-start mb-3">
                  <span className="text-xs text-white/70 inline-flex items-center pl-0">
                    <span className="animate-pulse text-gray-400">●</span>
                    <span className="animate-pulse animation-delay-200 text-gray-400">●</span>
                    <span className="animate-pulse animation-delay-400 text-gray-400">●</span>
                    <span className="ml-2">thinking...</span>
                  </span>
                </div>
              )}
            </div>
            <form
              className="flex gap-2 items-center glass-content"
              onSubmit={e => {
                e.preventDefault();
                handleChatSend();
              }}
              style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
            >
              <input
                ref={chatInputRef}
                className="flex-1 rounded-lg px-3 py-2 bg-white/25 backdrop-blur-md text-gray-800 placeholder-gray-500 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400/60 border border-white/40 shadow-lg transition-all duration-200"
                placeholder="Type your message..."
                value={chatInput}
                onChange={e => setChatInput(e.target.value)}
                disabled={chatLoading}
              />
              <button
                type="submit"
                className="p-2 rounded-lg bg-gray-600/80 hover:bg-gray-700/80 border border-gray-500/60 flex items-center justify-center transition-all duration-200 backdrop-blur-sm shadow-lg disabled:opacity-50"
                disabled={chatLoading || !chatInput.trim()}
                tabIndex={-1}
                aria-label="Send"
              >
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="white" className="w-4 h-4">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 19.5l15-7.5-15-7.5v6l10 1.5-10 1.5v6z" />
                </svg>
              </button>
            </form>

            {/* Form footer with document context checkbox */}
            <div
              className="flex items-center justify-between mt-1 text-[10px] text-white/60"
              style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
            >
              <label className="flex items-center gap-1 cursor-pointer hover:text-white/80 transition-colors">
                <input
                  type="checkbox"
                  checked={useDocumentContext}
                  onChange={(e) => setUseDocumentContext(e.target.checked)}
                  className="h-3 w-3 rounded accent-gray-600"
                />
                <span>Use document context</span>
              </label>
              {useDocumentContext && (
                <span className="flex items-center gap-1">
                  <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" fill="currentColor" className="bi bi-file-text" viewBox="0 0 16 16">
                    <path d="M5 4a.5.5 0 0 0 0 1h6a.5.5 0 0 0 0-1H5zm-.5 2.5A.5.5 0 0 1 5 6h6a.5.5 0 0 1 0 1H5a.5.5 0 0 1-.5-.5zM5 8a.5.5 0 0 0 0 1h6a.5.5 0 0 0 0-1H5zm0 2a.5.5 0 0 0 0 1h3a.5.5 0 0 0 0-1H5z"/>
                    <path d="M2 2a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V2zm10-1H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V2a1 1 0 0 0-1-1z"/>
                  </svg>
                  <span>AI will use your documents</span>
                </span>
              )}
            </div>
          </div>
            )
          )}
        </div>
      </div>
    </div>
  )
}

export default Queue
