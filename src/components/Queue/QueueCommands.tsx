import React, { useState, useEffect, useRef } from "react"
import { IoLogOutOutline } from "react-icons/io5"

// Helper to make assistant-like, soft-formatted text (same rules as Ask-a-question)
function softFormat(text: string) {
  // 1) strip **bold**
  let t = text.replace(/\*\*([^*]+)\*\*/g, '$1')
  // 2) normalize markdown bullets (-, *) at line start to •
  t = t.replace(/^\s*[-*]\s+/gm, '• ')
  // 3) if a bullet appears inline, split to new line
  t = t.replace(/([^\n])\s*•\s+/g, '$1\n• ')
  // 4) ensure each bullet line ends with a *blank* line (double newline)
  t = t.replace(/^(• .+)(?:\n)?$/gm, '$1\n\n')
  // 5) remove any orphan lines that contain just a closing bracket
  t = t.replace(/^\s*\]\s*$/gm, '')
  // 6) collapse 3+ newlines to exactly 2
  t = t.replace(/\n{3,}/g, '\n\n')
  return t.trim()
}

// Note interface for previous notes
interface Note {
  id: string;
  title: string;
  content: string;
  date: string;
}

// Document interface for uploaded documents
interface Document {
  id: string;
  name: string;
  content: string;
  date: string;
  type: string;
}

interface QueueCommandsProps {
  onTooltipVisibilityChange: (visible: boolean, height: number) => void
  screenshots: Array<{ path: string; preview: string }>
  activeOverlay: 'none'|'chat'|'settings'|'newSession'|'audioResult'
  setActiveOverlay: React.Dispatch<React.SetStateAction<'none'|'chat'|'settings'|'newSession'|'audioResult'>>
}

const QueueCommands: React.FC<QueueCommandsProps> = ({
  onTooltipVisibilityChange,
  screenshots,
  activeOverlay,
  setActiveOverlay
}) => {
  const tooltipRef = useRef<HTMLDivElement>(null)
  const [isRecording, setIsRecording] = useState(false)
  const [mediaRecorder, setMediaRecorder] = useState<MediaRecorder | null>(null)
  const [audioResult, setAudioResult] = useState<string | null>(null)
  const [audioHandled, setAudioHandled] = useState(false)
  const chunks = useRef<Blob[]>([])
  const [isPaused, setIsPaused] = useState(false)
  const [copiedTranscript, setCopiedTranscript] = useState(false)
  const [isProcessingTranscript, setIsProcessingTranscript] = useState(false)
  /* ---------- transcript textarea ref ---------- */
  const transcriptRef = useRef<HTMLTextAreaElement>(null)
  /* ---------- file input ref for document upload ---------- */
  const fileInputRef = useRef<HTMLInputElement>(null)
  /* ---------- settings → template editor state ---------- */
  const [rightPanelMode, setRightPanelMode] = useState<
    null | "intake" | "followup" | "previousNotes" | "noteDetail" | "keyboardShortcuts" | "uploadDocuments" | "chatSettings" | "mcpSettings"
  >(null)
  const [instructionsText, setInstructionsText] = useState("")
  const [templateText, setTemplateText] = useState("")
  /* ---------- chat directions state ---------- */
  const [chatDirections, setChatDirections] = useState("")
  /* ---------- previous-notes state ---------- */
  // Replace single text state with notes array and selection
  const [notes, setNotes] = useState<Note[]>([])
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null)
  /* ---------- uploaded documents state ---------- */
  const [documents, setDocuments] = useState<Document[]>([])
  const [selectedDocumentId, setSelectedDocumentId] = useState<string | null>(null)
  /* ---------- note saved state ---------- */
  const [noteSaved, setNoteSaved] = useState(false)
  /* ---------- session-scoped refs ---------- */
  const sessionPatientRef = useRef<string | null>(null)
  const sessionTemplateRef = useRef<{ instructions: string; template: string } | null>(null)
  const sessionTypeRef = useRef<"initial" | "followup" | null>(null)
  /* ---------- new-session input state ---------- */
  const [newSessionText, setNewSessionText] = useState("")
  const newSessionRef = useRef<HTMLDivElement>(null)
  /* loading-panel dom ref */
  const processingRef = useRef<HTMLDivElement>(null)
  /* ---------- MCP state ---------- */
  const [mcpEnabled, setMcpEnabled] = useState(false)
  const [mcpRoot, setMcpRoot] = useState("")
  /* ---------- saved flags state ---------- */
  const [templateSavedFlag, setTemplateSavedFlag] = useState(false)
  const [chatSavedFlag, setChatSavedFlag] = useState(false)
  const [mcpSavedFlag, setMcpSavedFlag] = useState(false)
  /* ---------- copy-note state ---------- */
  const [noteCopied, setNoteCopied] = useState(false)

  /* --------------------------------------------------------------
   * Feature-flag: scrollable transcript panel test mode
   * Enable by running the renderer with  VITE_TEST_SCROLL_PANEL=true
   * -------------------------------------------------------------- */
  const TEST_SCROLL_PANEL =
    import.meta.env.VITE_TEST_SCROLL_PANEL === "true"

  /* ---------- template persistence ---------- */
  const STORAGE_KEYS = {
    intake: {
      instructions: "template:intake:instructions",
      template: "template:intake:body"
    },
    followup: {
      instructions: "template:followup:instructions",
      template: "template:followup:body"
    },
    previousNotes: "previousNotes:list", // Changed from "previousNotes:content"
    documents: "uploadedDocuments:list", // Add this line
    chat: {
      directions: "chat:directions"
    },
    mcp: {
      enabled: "mcp:enabled",
      root: "mcp:root"
    }
  } as const

  // Function to get the currently selected note
  const getSelectedNote = () => {
    if (!selectedNoteId) return null
    return notes.find(note => note.id === selectedNoteId) || null
  }

  // Function to get the currently selected document
  const getSelectedDocument = () => {
    if (!selectedDocumentId) return null;
    return documents.find(doc => doc.id === selectedDocumentId) || null;
  }

  const handleSaveTemplate = () => {
    // Only intake / follow-up panels have a template & instructions pair.
    if (rightPanelMode !== "intake" && rightPanelMode !== "followup") return
    const k = STORAGE_KEYS[rightPanelMode]
    try {
      localStorage.setItem(k.instructions, instructionsText)
      localStorage.setItem(k.template, templateText)
      setTemplateSavedFlag(true)
      setTimeout(() => setTemplateSavedFlag(false), 1500)
    } catch {
      /* ignore quota / private-mode errors */
    }
  }

  const handleLoadTemplate = () => {
    // Only intake / follow-up panels have a template & instructions pair.
    if (rightPanelMode !== "intake" && rightPanelMode !== "followup") return
    const k = STORAGE_KEYS[rightPanelMode]
    try {
      setInstructionsText(localStorage.getItem(k.instructions) || "")
      setTemplateText(localStorage.getItem(k.template) || "")
    } catch {
      /* ignore */
    }
  }

  /* ---------- chat directions persistence helpers ---------- */
  const handleSaveChatDirections = () => {
    try {
      localStorage.setItem(STORAGE_KEYS.chat.directions, chatDirections)
      setChatSavedFlag(true)
      setTimeout(() => setChatSavedFlag(false), 1500)
    } catch {
      /* ignore quota / private-mode errors */
    }
  }

  const handleLoadChatDirections = () => {
    try {
      setChatDirections(localStorage.getItem(STORAGE_KEYS.chat.directions) || "")
    } catch {
      /* ignore */
    }
  }

  /* ---------- MCP settings persistence helpers ---------- */
  /**
   * Load MCP settings with the following priority:
   *   1. Ask the main-process for its current config via mcpGetConfig().
   *   2. Fall back to values stored in localStorage.
   *   3. If the enabled flag is *missing* in localStorage, default to true
   *      so clinical protocols are on by default for first-time users.
   */
  const handleLoadMcpSettings = () => {
    (async () => {
      try {
        /* -------- 1) Query main-process for live config -------- */
        let cfg: { enabled: boolean; root: string | null } | null = null
        try {
          if (typeof window.electronAPI?.mcpGetConfig === "function") {
            cfg = await window.electronAPI.mcpGetConfig()
          }
        } catch (err) {
          console.warn("[QueueCommands] mcpGetConfig IPC failed:", err)
        }

        if (cfg && typeof cfg.enabled === "boolean") {
          // Sync renderer state + localStorage with main-process settings
          setMcpEnabled(cfg.enabled)
          setMcpRoot(cfg.root || "")
          localStorage.setItem(STORAGE_KEYS.mcp.enabled, cfg.enabled.toString())
          if (cfg.root) localStorage.setItem(STORAGE_KEYS.mcp.root, cfg.root)
          return
        }

        /* -------- 2) Fall back to localStorage -------- */
        const lsEnabledRaw = localStorage.getItem(STORAGE_KEYS.mcp.enabled)
        const enabled =
          lsEnabledRaw === null
            ? true /* 3) default if missing */ 
            : lsEnabledRaw === "true"
        const root = localStorage.getItem(STORAGE_KEYS.mcp.root) || ""

        // Persist default flag if we just assumed it
        if (lsEnabledRaw === null) {
          localStorage.setItem(STORAGE_KEYS.mcp.enabled, "true")
        }

        setMcpEnabled(enabled)
        setMcpRoot(root)
      } catch (err) {
        console.error("Error loading MCP settings:", err)
      }
    })()
  }

  const handleSaveMcpSettings = () => {
    try {
      localStorage.setItem(STORAGE_KEYS.mcp.enabled, mcpEnabled.toString())
      localStorage.setItem(STORAGE_KEYS.mcp.root, mcpRoot)
      
      // Configure MCP in the main process
      window.electronAPI.mcpSetConfig({
        enabled: mcpEnabled,
        root: mcpRoot
      }).then(() => {
        setMcpSavedFlag(true)
        setTimeout(() => setMcpSavedFlag(false), 1500)
      }).catch(err => console.error("Error configuring MCP:", err))
    } catch {
      /* ignore quota / private-mode errors */
    }
  }

  const handleChooseMcpRoot = async () => {
    try {
      const selectedPath = await window.electronAPI.mcpChooseRoot()
      if (selectedPath) {
        setMcpRoot(selectedPath)
        // Save settings immediately when folder is selected
        localStorage.setItem(STORAGE_KEYS.mcp.root, selectedPath)
        
        // Configure MCP with new root
        if (mcpEnabled) {
          window.electronAPI.mcpSetConfig({
            enabled: mcpEnabled,
            root: selectedPath
          }).catch(err => console.error("Error configuring MCP:", err))
        }
      }
    } catch (err) {
      console.error("Error choosing MCP root:", err)
    }
  }

  const handleToggleMcp = (e: React.ChangeEvent<HTMLInputElement>) => {
    const enabled = e.target.checked
    setMcpEnabled(enabled)
    
    // Save and configure immediately when toggled
    localStorage.setItem(STORAGE_KEYS.mcp.enabled, enabled.toString())
    
    // Only configure if we have a root path
    if (mcpRoot) {
      window.electronAPI.mcpSetConfig({
        enabled,
        root: mcpRoot
      }).catch(err => console.error("Error configuring MCP:", err))
    }
  }

  /* auto-load whenever a mode becomes active */
  useEffect(() => {
    if (!rightPanelMode) return
    if (rightPanelMode === "chatSettings") {
      handleLoadChatDirections()
    } else if (rightPanelMode === "mcpSettings") {
      handleLoadMcpSettings()
    } else {
      handleLoadTemplate()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rightPanelMode])

  /* ---------- previous notes persistence helpers ---------- */
  const handleLoadPreviousNotes = () => {
    try {
      const savedNotes = localStorage.getItem(STORAGE_KEYS.previousNotes)
      const parsedNotes = savedNotes ? JSON.parse(savedNotes) : []
      setNotes(Array.isArray(parsedNotes) ? parsedNotes : [])
      
      // Select the first note if available
      if (parsedNotes.length > 0) {
        setSelectedNoteId(parsedNotes[0].id)
      } else {
        setSelectedNoteId(null)
      }
    } catch (error) {
      // If there's an error parsing, initialize with empty array
      console.error("Error loading notes:", error)
      setNotes([])
      setSelectedNoteId(null)
    }
  }

  // Function to handle note selection
  const handleSelectNote = (id: string) => {
    setSelectedNoteId(id)
  }

  /* ---------- delete a note ---------- */
  const handleDeleteNote = (id: string, e: React.MouseEvent) => {
    // prevent triggering selection
    e.stopPropagation()

    try {
      const updated = notes.filter((n) => n.id !== id)
      setNotes(updated)
      localStorage.setItem(
        STORAGE_KEYS.previousNotes,
        JSON.stringify(updated)
      )

      // fix selection if we removed the active note
      if (selectedNoteId === id) {
        setSelectedNoteId(updated.length ? updated[0].id : null)
      }
    } catch (err) {
      console.error("Error deleting note:", err)
    }
  }

  // Function to save a note from the current audio result
  const handleSaveToNotes = () => {
    if (!audioResult) return
    
    try {
      // Create a new note from the current audio result
      const newNote = {
        id: crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(),
        title: `Note ${new Date().toLocaleDateString()}`,
        content: audioResult,
        date: new Date().toLocaleString()
      }
      
      // Add to existing notes
      const updatedNotes = [...notes, newNote]
      setNotes(updatedNotes)
      
      // Save to localStorage
      localStorage.setItem(STORAGE_KEYS.previousNotes, JSON.stringify(updatedNotes))
      
      // Show temporary success state
      setNoteSaved(true)
      setTimeout(() => setNoteSaved(false), 2000)
      
      // Mark audio as handled
      setAudioHandled(true)
    } catch (error) {
      console.error("Error saving note:", error)
    }
  }

  // Load uploaded documents from localStorage
  const handleLoadDocuments = () => {
    try {
      const savedDocs = localStorage.getItem(STORAGE_KEYS.documents);
      const parsedDocs = savedDocs ? JSON.parse(savedDocs) : [];
      setDocuments(Array.isArray(parsedDocs) ? parsedDocs : []);
      
      // Select the first document if available
      if (parsedDocs.length > 0) {
        setSelectedDocumentId(parsedDocs[0].id);
      } else {
        setSelectedDocumentId(null);
      }
    } catch (error) {
      console.error("Error loading documents:", error);
      setDocuments([]);
      setSelectedDocumentId(null);
    }
  }

  // Function to handle document selection
  const handleSelectDocument = (id: string) => {
    setSelectedDocumentId(id);
  }

  // Function to handle document deletion
  const handleDeleteDocument = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const updated = documents.filter((doc) => doc.id !== id);
      setDocuments(updated);
      localStorage.setItem(STORAGE_KEYS.documents, JSON.stringify(updated));
      
      // Update selection if necessary
      if (selectedDocumentId === id) {
        setSelectedDocumentId(updated.length ? updated[0].id : null);
      }
    } catch (err) {
      console.error("Error deleting document:", err);
    }
  }

  /* ---------- open a document in a new tab ---------- */
  const handleOpenDocument = (id: string) => {
    const doc = documents.find(d => d.id === id)
    if (!doc) return

    try {
      const blob = new Blob([doc.content], { type: doc.type || "text/plain" })
      const url = URL.createObjectURL(blob)
      window.open(url, "_blank")
      // Revoke after a minute to free memory
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (err) {
      console.error("Error opening document:", err)
    }
  }

  // Function to trigger file dialog
  const triggerFileUpload = () => {
    console.log("Triggering file upload");
    fileInputRef.current?.click();
  }

  // Function to handle document upload
  const handleDocumentUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files?.length) return

    const file = e.target.files[0]
    const ext = file.name.toLowerCase().split(".").pop() || ""

    const reader = new FileReader()

    reader.onerror = (err) => console.error("FileReader error:", err)

    reader.onload = async (evt) => {
      try {
        /* ---------------- Save to MCP (if enabled) ---------------- */
        if (mcpEnabled && mcpRoot) {
          if (["pdf", "docx"].includes(ext)) {
            // evt.target?.result is a `data:...;base64,XXXX` string
            const dataUrl = evt.target?.result as string
            const base64 = dataUrl.split(",")[1] || ""
            await window.electronAPI.mcpSaveUploadBinary(file.name, base64)
          } else {
            const text = evt.target?.result as string
            await window.electronAPI.mcpSaveUpload(file.name, text)
          }
        }

        /* ---------------- Persist UI metadata ---------------- */
        const newDocument: Document = {
          id: crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(),
          name: file.name,
          content: ["pdf", "docx"].includes(ext)
            ? "" // don't try to store large binary in localStorage
            : (evt.target?.result as string),
          date: new Date().toLocaleString(),
          type:
            ext === "pdf"
              ? "application/pdf"
              : ext === "docx"
              ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              : file.type || "text/plain"
        }

        const updated = [...documents, newDocument]
        setDocuments(updated)
        setSelectedDocumentId(newDocument.id)
        localStorage.setItem(STORAGE_KEYS.documents, JSON.stringify(updated))
      } catch (err) {
        console.error("Error processing document:", err)
      } finally {
        // reset input
        if (fileInputRef.current) fileInputRef.current.value = ""
      }
    }

    // Choose an appropriate read method based on file type
    if (["pdf", "docx"].includes(ext)) {
      // Produces smaller memory footprint & safe base-64 extraction
      reader.readAsDataURL(file)
    } else {
      reader.readAsText(file)
    }
  }

  /* auto-load previous notes when that panel becomes active */
  useEffect(() => {
    if (rightPanelMode === "previousNotes") {
      handleLoadPreviousNotes()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rightPanelMode])

  // Load documents when panel becomes active
  useEffect(() => {
    if (rightPanelMode === "uploadDocuments") {
      handleLoadDocuments();
    }
  }, [rightPanelMode]);

  // Load notes when component mounts
  useEffect(() => {
    try {
      const savedNotes = localStorage.getItem(STORAGE_KEYS.previousNotes)
      if (savedNotes) {
        const parsedNotes = JSON.parse(savedNotes)
        setNotes(Array.isArray(parsedNotes) ? parsedNotes : [])
      }
      
      // Load MCP settings on mount
      handleLoadMcpSettings()
    } catch (error) {
      console.error("Error loading data on mount:", error)
    }
  }, [])

  // Update tooltip visibility based on activeOverlay
  useEffect(() => {
    let tooltipHeight = 0
    if (activeOverlay === 'settings' && tooltipRef.current) {
      tooltipHeight = tooltipRef.current.offsetHeight + 10
    }
    onTooltipVisibilityChange(activeOverlay === 'settings', tooltipHeight)
  }, [activeOverlay, onTooltipVisibilityChange])

  /* notify parent when New-Session panel opens/closes */
  useEffect(() => {
    if (activeOverlay !== 'newSession') return
    let h = 0
    if (newSessionRef.current) h = newSessionRef.current.offsetHeight + 10
    onTooltipVisibilityChange(true, h)
  }, [activeOverlay, onTooltipVisibilityChange])

  /* notify parent while "Loading notes…" panel is shown */
  useEffect(() => {
    if (isProcessingTranscript && !audioResult && activeOverlay === 'audioResult') {
      let h = 0
      if (processingRef.current) h = processingRef.current.offsetHeight + 10
      onTooltipVisibilityChange(true, h)
    }
  }, [isProcessingTranscript, audioResult, activeOverlay, onTooltipVisibilityChange])

  /* auto-scroll transcript textarea to bottom when new text lands */
  useEffect(() => {
    if (audioResult && transcriptRef.current) {
      // wait for paint so scrollHeight is correct
      requestAnimationFrame(() => {
        const el = transcriptRef.current!
        el.scrollTop = el.scrollHeight
      })
    }
  }, [audioResult])

  /* Reset audio result when entering new session panel after Save/Copy */
  useEffect(() => {
    if (activeOverlay === 'newSession' && audioHandled) {
      setAudioResult(null)
    }
  }, [activeOverlay, audioHandled])

  /* Always reset any nested Settings panel whenever the top-level overlay changes */
  useEffect(() => {
    setRightPanelMode(null)
  }, [activeOverlay])

  const handleRecordClick = async () => {
    if (!isRecording) {
      // Start recording
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        const recorder = new MediaRecorder(stream)
        recorder.ondataavailable = (e) => chunks.current.push(e.data)
        recorder.onstop = async () => {
          const blob = new Blob(chunks.current, { type: chunks.current[0]?.type || 'audio/webm' })
          chunks.current = []
          const reader = new FileReader()
          reader.onloadend = async () => {
            const base64Data = (reader.result as string).split(',')[1]
            try {
              const result = await window.electronAPI.analyzeAudioFromBase64(
                base64Data,
                blob.type
              )

              const raw = result.text || ""
              const patient = sessionPatientRef.current?.trim() || ""
              const tpl = sessionTemplateRef.current
              let finalText = raw

              try {
                if (tpl && (tpl.instructions || tpl.template)) {
                  const prompt = `Use the following directions to structure the transcript. Only use provided info.\n\n` +
                    `Patient: ${patient || "N/A"}\n\n` +
                    `Directions:\n${tpl.instructions}\n\n` +
                    `Template:\n${tpl.template}\n\n` +
                    `Transcript:\n${raw}\n\n` +
                    `Return only the final output.`

                  const pp = await window.electronAPI.invoke("postprocess-transcript", prompt)
                  finalText = typeof pp === "string" ? pp : String(pp)
                } else if (patient) {
                  finalText = `Patient: ${patient}\n\n${raw}`
                }
              } catch {
                // fallback to raw + patient on any post-process error
                finalText = patient ? `Patient: ${patient}\n\n${raw}` : raw
              }

              // reset session refs
              sessionPatientRef.current = null
              sessionTemplateRef.current = null
              sessionTypeRef.current = null
              setIsProcessingTranscript(false)

              setAudioResult(finalText)
              setAudioHandled(false) // Mark new transcript as not handled
            } catch (err) {
              const patient = sessionPatientRef.current?.trim() || ""
              sessionPatientRef.current = null
              sessionTemplateRef.current = null
              sessionTypeRef.current = null
              setIsProcessingTranscript(false)
              const fallback = patient ? `Patient: ${patient}\n\nAudio analysis failed.` : 'Audio analysis failed.'
              setAudioResult(fallback)
              setAudioHandled(false) // Mark new transcript as not handled
            }
          }
          reader.readAsDataURL(blob)
        }
        setMediaRecorder(recorder)
        recorder.start()
        setIsRecording(true)
        setIsPaused(false)
        setIsProcessingTranscript(false)
      } catch (err) {
        setAudioResult('Could not start recording.')
        setAudioHandled(false) // Mark new transcript as not handled
      }
    } else {
      // Stop recording
      setIsProcessingTranscript(true)
      setActiveOverlay('audioResult') // Set active overlay to audioResult immediately
      mediaRecorder?.stop()
      setIsRecording(false)
      setMediaRecorder(null)
      setIsPaused(false)
    }
  }

  const handlePauseToggle = () => {
    if (!mediaRecorder) return
    if (mediaRecorder.state === 'recording') {
      mediaRecorder.pause()
      setIsPaused(true)
    } else if (mediaRecorder.state === 'paused') {
      mediaRecorder.resume()
      setIsPaused(false)
    }
  }

  /* ---------- copy transcript ---------- */
  const handleCopyTranscript = async () => {
    if (!audioResult) return
    try {
      // Copy a cleaned-up version so no markdown markers appear when pasted
      await navigator.clipboard.writeText(softFormat(audioResult))
      setCopiedTranscript(true)
      setTimeout(() => setCopiedTranscript(false), 1200)
      setAudioHandled(true) // Mark audio as handled after copying
    } catch (_) {
      /* ignore clipboard errors silently */
    }
  }

  /* ---------- copy selected note ---------- */
  const handleCopyNote = async () => {
    const note = getSelectedNote()
    if (!note) return
    try {
      await navigator.clipboard.writeText(note.content)
      setNoteCopied(true)
      setTimeout(() => setNoteCopied(false), 1200)
    } catch {
      /* ignore */
    }
  }

  /* ---------- reset session helper ---------- */
  const resetSession = () => {
    // Clear recorded/transcribed data
    setAudioResult(null)
    setIsProcessingTranscript(false)
    // Empty recorded chunks
    chunks.current = []
    // Reset session-scoped refs
    sessionPatientRef.current = null
    sessionTemplateRef.current = null
    sessionTypeRef.current = null
  }

  return (
    <div className="w-full" style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}>
      <div
        className="text-xs text-white/90 liquid-glass-bar py-1 px-2 flex items-center justify-between gap-2 draggable-area relative"
        style={
          {
            WebkitAppRegion: "drag",
            overflow: "visible",
            zIndex: 1500
          } as React.CSSProperties
        }
      >
        {/* scrollable container so items never clip  */}
        <div className="w-full flex items-center gap-2 overflow-x-auto">
        {/* Show/Hide */}
        <div className="flex items-center gap-2">
          <button
            className="bg-white/10 hover:bg-white/20 transition-colors rounded-md px-2 py-1 text-[11px] leading-none text-white/70"
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
            type="button"
            onClick={() => window.electronAPI.minimizeOverlay?.()}
          >
            Hide
          </button>
          {/* (⌘ B shortcut buttons removed per request) */}
        </div>

        {/* Screenshot */}
        {/* Removed screenshot button from main bar for seamless screenshot-to-LLM UX */}

        {/* Solve Command */}
        {screenshots.length > 0 && (
          <div className="flex items-center gap-2">
            <span className="text-[11px] leading-none">Solve</span>
            <div className="flex gap-1">
                          <button className="bg-white/10 hover:bg-white/20 transition-colors rounded-md px-1.5 py-1 text-[11px] leading-none text-white/70" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
              ⌘
            </button>
            <button className="bg-white/10 hover:bg-white/20 transition-colors rounded-md px-1.5 py-1 text-[11px] leading-none text-white/70" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
              ↵
            </button>
            </div>
          </div>
        )}

        {/* Voice Recording Button */}
        <div className="flex items-center gap-2">
          <button
            className={`bg-white/10 hover:bg-white/20 transition-colors rounded-md px-2 py-1 text-[11px] leading-none text-white/70 flex items-center gap-1 ${isRecording && isPaused ? 'bg-red-500/70 hover:bg-red-500/90' : ''}`}
            onClick={() => {
              if (isRecording) {
                // stop current recording
                handleRecordClick()
              } else {
                // Check if there's unsaved audio result
                if (audioResult && !audioHandled) {
                  setActiveOverlay('audioResult')
                } else {
                  // open new-session panel
                  setActiveOverlay('newSession')
                }
              }
            }}
            type="button"
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          >
            {isRecording ? (
              <span className={`${isPaused ? '' : 'animate-pulse'} whitespace-nowrap`}>Done</span>
            ) : isProcessingTranscript ? (
              <span className="animate-pulse whitespace-nowrap">Loading...</span>
            ) : (
              <span className="whitespace-nowrap">New session</span>
            )}
          </button>

          {isRecording && (
            <button
              type="button"
              onClick={handlePauseToggle}
              disabled={!mediaRecorder}
              className={`bg-white/10 hover:bg-white/20 transition-colors rounded-md px-2 py-1 text-[11px] leading-none text-white/70 ${isPaused ? 'opacity-90' : ''}`}
              style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
              aria-label={isPaused ? 'Resume' : 'Pause'}
            >
              {isPaused ? '▶' : '⏸'}
            </button>
          )}
        </div>

        {/* Chat Button */}
        <div className="flex items-center gap-2">
          <button
            className="bg-white/10 hover:bg-white/20 transition-colors rounded-md px-2 py-1 text-[11px] leading-none text-white/70 flex items-center gap-1"
            onClick={() => setActiveOverlay(prev => prev === 'chat' ? 'none' : 'chat')}
            type="button"
            style={{ WebkitAppRegion: 'no-drag', fontFamily: '"Times New Roman", Times, serif' } as React.CSSProperties}
          >
            T&nbsp;Ask&nbsp;question
          </button>
        </div>

        {/* Question mark with tooltip */}
        <div
          className="relative inline-block"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <div
            className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 backdrop-blur-sm transition-colors flex items-center justify-center cursor-pointer z-10"
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
            onClick={() => {
              console.log("[?] clicked");
              try {
                (window as any).overlay?.enableClick?.();
              } catch {}
              setActiveOverlay('settings');
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault()
                setActiveOverlay('settings')
              }
            }}
            onMouseDown={(e) => e.stopPropagation()}
            title="Settings"
            role="button"
            tabIndex={0}
          >
            <span className="text-sm text-white/70">⚙️</span>
          </div>

          {/* Tooltip Content */}
        </div>

        {/* Separator */}
        <div className="mx-2 h-4 w-px bg-white/20" />

        {/* Sign Out Button - Moved to end */}
        <button
          className="text-red-500/70 hover:text-red-500/90 transition-colors hover:cursor-pointer"
          title="Sign Out"
          onClick={() => window.electronAPI.quitApp()}
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <IoLogOutOutline className="w-4 h-4" />
        </button>
        </div>{/* end scroll wrapper */}

        {/* thin progress bar while transcript is processing */}
        {isProcessingTranscript && (
          <div className="absolute left-0 right-0 bottom-0 h-[2px] bg-white/40 animate-pulse pointer-events-none" />
        )}
      </div>

      {/* ---------- Loading notes panel ---------- */}
      {isProcessingTranscript && !audioResult && activeOverlay === 'audioResult' && (
        <div
          ref={processingRef}
          className="mt-2 p-3 liquid-glass chat-container rounded text-white text-xs border border-white/18 backdrop-blur-md"
          style={{ lineHeight: "1.4" }}
        >
          Loading notes...
        </div>
      )}

      {/* ---------- New Session Panel ---------- */}
      {activeOverlay === 'newSession' && (
        <div
          ref={newSessionRef}
          className="mt-2 p-3 liquid-glass chat-container rounded text-white text-xs border border-white/18 backdrop-blur-md relative"
          style={{ lineHeight: "1.4" }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => setActiveOverlay('none')}
            title="Close"
            className="interactive"
            style={{
              position: "absolute",
              top: 6,
              right: 6,
              width: 18,
              height: 18,
              lineHeight: "16px",
              fontSize: 11,
              textAlign: "center",
              cursor: "pointer",
              background: "rgba(0,0,0,0.6)",
              border: "1px solid rgba(255,255,255,0.25)",
              boxShadow: "0 1px 2px rgba(0,0,0,0.5)",
              color: "#fff",
              borderRadius: 4,
              zIndex: 1200,
              WebkitAppRegion: "no-drag"
            } as React.CSSProperties}
          >
            ✕
          </button>
          <div className="space-y-2">
            <input
              type="text"
              className="w-full rounded-md px-3 py-2 bg-white/10 backdrop-blur-md text-white placeholder-white/60 text-xs focus:outline-none focus:ring-1 focus:ring-white/30 border border-white/20"
              placeholder="Name, age, gender"
              value={newSessionText}
              onChange={(e) => setNewSessionText(e.target.value)}
              style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  // store patient info & template, then start recording
                  sessionPatientRef.current = newSessionText.trim()
                  sessionTypeRef.current = 'initial'
                  const k = STORAGE_KEYS.intake
                  sessionTemplateRef.current = {
                    instructions: localStorage.getItem(k.instructions) || "",
                    template: localStorage.getItem(k.template) || ""
                  }
                  setActiveOverlay('none')
                  handleRecordClick()
                }}
                className="px-2 py-2 rounded-md bg-white/10 hover:bg-white/20 border border-white/20 text-white/80 text-[11px] leading-none"
                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
              >
                initial
              </button>
              <button
                type="button"
                onClick={() => {
                  sessionPatientRef.current = newSessionText.trim()
                  sessionTypeRef.current = 'followup'
                  const k = STORAGE_KEYS.followup
                  sessionTemplateRef.current = {
                    instructions: localStorage.getItem(k.instructions) || "",
                    template: localStorage.getItem(k.template) || ""
                  }
                  setActiveOverlay('none')
                  handleRecordClick()
                }}
                className="px-2 py-2 rounded-md bg-white/10 hover:bg-white/20 border border-white/20 text-white/80 text-[11px] leading-none"
                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
              >
                follow up
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ---------- Settings panel (gear) ---------- */}
      {activeOverlay === 'settings' && (
        <div
          ref={tooltipRef}
          className="mt-2 p-3 liquid-glass chat-container rounded text-white text-xs border border-white/18 backdrop-blur-md relative"
          style={{ whiteSpace: "normal", lineHeight: "1.4" }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* close settings ✕ */}
          <button
            type="button"
            onClick={() => setActiveOverlay('none')}
            title="Close"
            className="interactive"
            style={{
              position: "absolute",
              top: 6,
              right: 6,
              width: 18,
              height: 18,
              lineHeight: "16px",
              fontSize: 11,
              textAlign: "center",
              cursor: "pointer",
              background: "rgba(0,0,0,0.6)",
              border: "1px solid rgba(255,255,255,0.25)",
              boxShadow: "0 1px 2px rgba(0,0,0,0.5)",
              color: "#fff",
              borderRadius: 4,
              zIndex: 1200,
              WebkitAppRegion: "no-drag"
            } as React.CSSProperties}
          >
            ✕
          </button>

          {/* Conditional rendering: settings or template editor */}
          {rightPanelMode === null ? (
            /* Settings panel */
            <div className="space-y-4">
              {/* Previous Notes section */}
              <div className="space-y-2 mb-4">
                <h3 className="font-medium">Previous Notes</h3>
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => setRightPanelMode("previousNotes")}
                    className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 border border-white/20 text-white/80 text-[11px] leading-none transition-colors text-left"
                    style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                  >
                    Previous notes
                  </button>
                </div>
              </div>
              
              {/* Clinical Protocols (MCP) section */}
              <div className="space-y-2">
                <h3 className="font-medium">Clinical Protocols (MCP)</h3>
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => setRightPanelMode("mcpSettings")}
                    className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 border border-white/20 text-white/80 text-[11px] leading-none transition-colors text-left"
                    style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                  >
                    Configure Clinical Protocols
                  </button>
                </div>
              </div>
              
              {/* Templates section */}
              <div className="space-y-2">
                <h3 className="font-medium">Templates</h3>
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => setRightPanelMode("intake")}
                    className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 border border-white/20 text-white/80 text-[11px] leading-none transition-colors text-left"
                    style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                  >
                    Edit Intake Template
                  </button>
                  <button
                    type="button"
                    onClick={() => setRightPanelMode("followup")}
                    className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 border border-white/20 text-white/80 text-[11px] leading-none transition-colors text-left"
                    style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                  >
                    Edit follow up appt template
                  </button>
                </div>
              </div>

              {/* Keyboard Shortcuts section */}
              <div className="space-y-2">
                <h3 className="font-medium">Keyboard Shortcuts</h3>
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => setRightPanelMode("keyboardShortcuts")}
                    className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 border border-white/20 text-white/80 text-[11px] leading-none transition-colors text-left"
                    style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                  >
                    View Keyboard Shortcuts
                  </button>
                </div>
              </div>

              {/* Chat Settings section */}
              <div className="space-y-2">
                <h3 className="font-medium">Chat Settings</h3>
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => setRightPanelMode("chatSettings")}
                    className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 border border-white/20 text-white/80 text-[11px] leading-none transition-colors text-left"
                    style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                  >
                    Chat Settings
                  </button>
                </div>
              </div>
            </div>
          ) : (
            /* Template editor panel */
            <div>
              <div className="mb-2 text-white/80 font-medium text-[12px]">
                {rightPanelMode === "intake"
                  ? "Intake Template"
                  : rightPanelMode === "followup"
                  ? "Follow-up Appt Template"
                  : rightPanelMode === "keyboardShortcuts"
                  ? "Keyboard Shortcuts"
                  : rightPanelMode === "uploadDocuments"
                  ? "Upload Documents"
                  : rightPanelMode === "chatSettings"
                  ? "Chat Settings"
                  : rightPanelMode === "mcpSettings"
                  ? "Clinical Protocols (MCP)"
                  : rightPanelMode === "noteDetail"
                  ? "Note"
                  : "Previous Notes"}
              </div>
              {/* Save / Load actions with Back button */}
              <div className="mb-2 flex gap-2 justify-between">
                <button
                  type="button"
                  onClick={() => setRightPanelMode(rightPanelMode === "noteDetail" ? "previousNotes" : null)}
                  className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 border border-white/20 text-white/80 text-[11px] leading-none transition-colors"
                  style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                >
                  Back
                </button>
                <div className="flex gap-2">
                  {rightPanelMode !== "previousNotes" && 
                   rightPanelMode !== "keyboardShortcuts" && 
                   rightPanelMode !== "uploadDocuments" &&
                   rightPanelMode !== "mcpSettings" &&
                   rightPanelMode !== "noteDetail" ? (
                    <>
                      {rightPanelMode === "chatSettings" ? (
                        <>
                          <button
                            type="button"
                            onClick={handleLoadChatDirections}
                            className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 border border-white/20 text-white/80 text-[11px] leading-none transition-colors"
                            style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                          >
                            Load
                          </button>
                          <div className="flex flex-col items-end">
                            <button
                              type="button"
                              onClick={handleSaveChatDirections}
                              className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 border border-white/20 text-white/80 text-[11px] leading-none transition-colors"
                              style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                            >
                              Save
                            </button>
                            {chatSavedFlag && (
                              <div className="text-[10px] text-green-400 mt-1">Saved!</div>
                            )}
                          </div>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={handleLoadTemplate}
                            className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 border border-white/20 text-white/80 text-[11px] leading-none transition-colors"
                            style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                          >
                            Load
                          </button>
                          <div className="flex flex-col items-end">
                            <button
                              type="button"
                              onClick={handleSaveTemplate}
                              className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 border border-white/20 text-white/80 text-[11px] leading-none transition-colors"
                              style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                            >
                              Save
                            </button>
                            {templateSavedFlag && (
                              <div className="text-[10px] text-green-400 mt-1">Saved!</div>
                            )}
                          </div>
                        </>
                      )}
                    </>
                  ) : rightPanelMode === "mcpSettings" ? (
                    <div className="flex flex-col items-end">
                      <button
                        type="button"
                        onClick={handleSaveMcpSettings}
                        className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 border border-white/20 text-white/80 text-[11px] leading-none transition-colors"
                        style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                      >
                        Save
                      </button>
                      {mcpSavedFlag && (
                        <div className="text-[10px] text-green-400 mt-1">Saved!</div>
                      )}
                    </div>
                  ) : (
                    /* view-only: no save button for Previous Notes or Keyboard Shortcuts */
                    null
                  )}
                </div>
              </div>
              
              {rightPanelMode === "keyboardShortcuts" ? (
                /* Keyboard Shortcuts panel */
                <div className="space-y-3">
                  {/* Toggle Window */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span>Toggle Window</span>
                      <div className="flex gap-1">
                        <span className="bg-white/10 px-1.5 py-0.5 rounded text-[10px] leading-none">
                          ⌘
                        </span>
                        <span className="bg-white/10 px-1.5 py-0.5 rounded text-[10px] leading-none">
                          B
                        </span>
                      </div>
                    </div>
                    <p className="text-[10px] text-white/70">
                      Show or hide this window.
                    </p>
                  </div>

                  {/* Screenshot */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span>Take Screenshot</span>
                      <div className="flex gap-1">
                        <span className="bg-white/10 px-1.5 py-0.5 rounded text-[10px] leading-none">
                          ⌘
                        </span>
                        <span className="bg-white/10 px-1.5 py-0.5 rounded text-[10px] leading-none">
                          H
                        </span>
                      </div>
                    </div>
                    <p className="text-[10px] text-white/70">
                      Capture and process the problem.
                    </p>
                  </div>

                  {/* Solve Problem */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span>Solve Problem</span>
                      <div className="flex gap-1">
                        <span className="bg-white/10 px-1.5 py-0.5 rounded text-[10px] leading-none">
                          ⌘
                        </span>
                        <span className="bg-white/10 px-1.5 py-0.5 rounded text-[10px] leading-none">
                          ↵
                        </span>
                      </div>
                    </div>
                    <p className="text-[10px] text-white/70">
                      Generate a solution.
                    </p>
                  </div>
                </div>
              ) : rightPanelMode === "mcpSettings" ? (
                /* MCP Settings panel */
                <div className="space-y-3">
                  {/* Enable MCP toggle */}
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        id="mcp-enabled"
                        checked={mcpEnabled}
                        onChange={handleToggleMcp}
                        className="h-3 w-3 rounded accent-gray-600"
                        style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                      />
                      <label htmlFor="mcp-enabled" className="cursor-pointer">
                        Use clinical protocols (MCP)
                      </label>
                    </div>
                    <p className="text-[10px] text-white/70 ml-5">
                      Enable to search your clinical protocols when asking questions
                    </p>
                  </div>

                  {/* Folder path input and button */}
                  <div className="space-y-1">
                    <div className="text-[11px] text-white/70">
                      Clinical Protocols Folder
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={mcpRoot}
                        readOnly
                        className="flex-1 rounded-md px-3 py-2 bg-white/10 backdrop-blur-md text-white placeholder-white/60 text-xs focus:outline-none border border-white/20"
                        placeholder="No folder selected"
                        style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                      />
                      <button
                        type="button"
                        onClick={handleChooseMcpRoot}
                        className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 border border-white/20 text-white/80 text-[11px] leading-none transition-colors whitespace-nowrap"
                        style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                      >
                        Choose folder
                      </button>
                    </div>
                    <p className="text-[10px] text-white/70">
                      This folder will store your clinical protocols and uploaded documents
                    </p>
                  </div>

                  {/* Upload Documents subsection */}
                  <div className="space-y-1 mt-4">
                    <div className="text-[11px] text-white/70">
                      Upload Documents
                    </div>
                    
                    {/* Hidden file input */}
                    <input
                      ref={fileInputRef}
                      type="file"
                      onChange={handleDocumentUpload}
                      style={{ display: 'none' }}
                      accept=".txt,.md,.js,.ts,.tsx,.jsx,.html,.css,.json,.yaml,.yml,.pdf,.xml,.docx"
                    />
                    
                    {/* Upload button */}
                    <button
                      onClick={triggerFileUpload}
                      className="px-3 py-2 rounded-md bg-white/10 hover:bg-white/20 border border-white/20 text-white/80 text-[11px] leading-none transition-colors cursor-pointer"
                      style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                    >
                      Upload New Document
                    </button>
                    
                    {mcpEnabled && mcpRoot && (
                      <p className="text-[10px] text-white/70 mt-1">
                        Documents will be saved to your clinical protocols folder
                      </p>
                    )}
                  </div>

                  {/* Status information */}
                  <div className="mt-4 p-2 rounded-md bg-white/5 border border-white/10">
                    <p className="text-[11px] text-white/80">
                      {mcpEnabled && mcpRoot 
                        ? "MCP is enabled. Documents will be saved to the selected folder."
                        : mcpEnabled 
                          ? "MCP is enabled but no folder is selected. Please choose a folder."
                          : "MCP is disabled. Enable it to use your clinical protocols."}
                    </p>
                  </div>
                </div>
              ) : rightPanelMode === "uploadDocuments" ? (
                /* Upload Documents panel */
                <div>
                  {/* Hidden file input */}
                  <input
                    ref={fileInputRef}
                    type="file"
                    onChange={handleDocumentUpload}
                    style={{ display: 'none' }}
                    accept=".txt,.md,.js,.ts,.tsx,.jsx,.html,.css,.json,.yaml,.yml,.pdf,.xml,.docx"
                  />
                  
                  {/* Upload button */}
                  <div className="mb-4">
                    <button
                      onClick={triggerFileUpload}
                      className="px-3 py-2 rounded-md bg-white/10 hover:bg-white/20 border border-white/20 text-white/80 text-[11px] leading-none transition-colors cursor-pointer"
                      style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                    >
                      Upload New Document
                    </button>
                    {mcpEnabled && mcpRoot && (
                      <p className="text-[10px] text-white/70 mt-1">
                        Documents will be saved to your clinical protocols folder
                      </p>
                    )}
                  </div>
                  
                  {/* Document list and viewer */}
                  {documents.length > 0 ? (
                    <div className="space-y-4">
                      {/* List of documents */}
                      <div className="mb-2">
                        <div className="text-[11px] text-white/70 mb-1">Select a document:</div>
                        <div className="space-y-1 max-h-[120px] overflow-y-auto pr-1">
                          {documents.map(doc => (
                            <div key={doc.id} className="flex items-center gap-1">
                              {/* Select / view document button */}
                              <button
                                onClick={() => {
                                  handleSelectDocument(doc.id)
                                  handleOpenDocument(doc.id)
                                }}
                                className={`flex-1 text-left px-2 py-1 rounded-md text-xs ${
                                  selectedDocumentId === doc.id
                                    ? "bg-white/25 text-white"
                                    : "bg-white/10 text-white/80 hover:bg-white/15"
                                } transition-colors`}
                                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                              >
                                <div className="font-medium truncate">{doc.name}</div>
                                <div className="text-[10px] text-white/60">{doc.date}</div>
                              </button>

                              {/* Delete document button */}
                              <button
                                onClick={(e) => handleDeleteDocument(doc.id, e)}
                                title="Delete document"
                                className="p-1 rounded-md bg-white/10 hover:bg-red-500/40 text-white/60 hover:text-white/90 transition-colors"
                                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                              >
                                <span className="block text-[10px] leading-none">✕</span>
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                      
                      {/* Document content viewer removed per request */}
                    </div>
                  ) : (
                    <div
                      className="w-full min-h-[180px] rounded-md px-3 py-2 bg-white/10 backdrop-blur-md text-white text-xs border border-white/20 shadow-inner overflow-y-auto flex items-center justify-center"
                      style={{
                        WebkitAppRegion: "no-drag",
                        whiteSpace: "pre-wrap",
                        lineHeight: "1.4"
                      } as React.CSSProperties}
                    >
                      <span className="text-white/50">
                        No documents uploaded. Click "Upload New Document" to add a document.
                      </span>
                    </div>
                  )}
                </div>
              ) : rightPanelMode === "previousNotes" ? (
                /* Previous Notes panel - only list notes */
                <div>
                  {notes.length > 0 ? (
                    <div className="space-y-4">
                      {/* List of notes */}
                      <div className="mb-2">
                        <div className="text-[11px] text-white/70 mb-1">Select a note:</div>
                        <div className="space-y-1 max-h-[240px] overflow-y-auto pr-1">
                          {notes.map(note => (
                            <div key={note.id} className="flex items-center gap-1">
                              {/* Select note button */}
                              <button
                                onClick={() => { 
                                  handleSelectNote(note.id); 
                                  setRightPanelMode("noteDetail"); 
                                }}
                                className={`flex-1 text-left px-2 py-1 rounded-md text-xs ${
                                  selectedNoteId === note.id
                                    ? "bg-white/25 text-white"
                                    : "bg-white/10 text-white/80 hover:bg-white/15"
                                } transition-colors`}
                                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                              >
                                <div className="font-medium truncate">{note.title}</div>
                                <div className="text-[10px] text-white/60">{note.date}</div>
                              </button>

                              {/* Delete note button */}
                              <button
                                onClick={(e) => handleDeleteNote(note.id, e)}
                                title="Delete note"
                                className="p-1 rounded-md bg-white/10 hover:bg-red-500/40 text-white/60 hover:text-white/90 transition-colors"
                                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                              >
                                <span className="block text-[10px] leading-none">✕</span>
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div
                      className="w-full min-h-[240px] rounded-md px-3 py-2 bg-white/10 backdrop-blur-md text-white text-xs border border-white/20 shadow-inner overflow-y-auto flex items-center justify-center"
                      style={{
                        WebkitAppRegion: "no-drag",
                        whiteSpace: "pre-wrap",
                        lineHeight: "1.4"
                      } as React.CSSProperties}
                    >
                      <span className="text-white/50">
                        No previous notes saved.
                      </span>
                    </div>
                  )}
                </div>
              ) : rightPanelMode === "noteDetail" ? (
                /* Note Detail panel */
                <div>
                  {getSelectedNote() ? (
                    <div className="space-y-3">
                      {/* Note header */}
                      <div className="mb-2">
                        <div className="font-medium text-[13px]">{getSelectedNote()?.title}</div>
                        <div className="text-[10px] text-white/60">{getSelectedNote()?.date}</div>
                      </div>
                      
                      {/* Note content */}
                      <div
                        className="w-full h-[500px] rounded-md px-3 py-2 bg-white/10 backdrop-blur-md text-white text-xs border border-white/20 shadow-inner overflow-y-auto"
                        style={{
                          WebkitAppRegion: "no-drag",
                          whiteSpace: "pre-wrap",
                          lineHeight: "1.4"
                        } as React.CSSProperties}
                      >
                        {getSelectedNote()?.content || ""}
                      </div>
                      
                      {/* Copy button */}
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={handleCopyNote}
                          className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 border border-white/20 text-white/80 text-[11px] leading-none backdrop-blur-sm transition-colors"
                          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                        >
                          {noteCopied ? "Copied" : "Copy"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div
                      className="w-full min-h-[240px] rounded-md px-3 py-2 bg-white/10 backdrop-blur-md text-white text-xs border border-white/20 shadow-inner overflow-y-auto flex items-center justify-center"
                      style={{
                        WebkitAppRegion: "no-drag",
                        whiteSpace: "pre-wrap",
                        lineHeight: "1.4"
                      } as React.CSSProperties}
                    >
                      <span className="text-white/50">
                        Note not found.
                      </span>
                    </div>
                  )}
                </div>
              ) : rightPanelMode === "chatSettings" ? (
                /* Chat Settings panel */
                <div>
                  <div className="text-[11px] text-white/70 mb-1">
                    Chat Directions
                  </div>
                  <textarea
                    value={chatDirections}
                    onChange={(e) => setChatDirections(e.target.value)}
                    className="w-full min-h-[240px] rounded-md px-3 py-2 bg-white/10 backdrop-blur-md text-white placeholder-white/60 text-xs focus:outline-none focus:ring-1 focus:ring-white/30 border border-white/20 shadow-inner"
                    placeholder="Write directions that guide how AI chat should respond..."
                    style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                  />
                </div>
              ) : (
                /* Template editor panel */
                <div className="space-y-3">
                  <div>
                    <div className="text-[11px] text-white/70 mb-1">
                      Add instructions
                    </div>
                    <textarea
                      value={instructionsText}
                      onChange={(e) => setInstructionsText(e.target.value)}
                      className="w-full min-h-[80px] rounded-md px-3 py-2 bg-white/10 backdrop-blur-md text-white placeholder-white/60 text-xs focus:outline-none focus:ring-1 focus:ring-white/30 border border-white/20 shadow-inner"
                      placeholder="Optional guidance for how to use this template…"
                      style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                    />
                  </div>
                  <div>
                    <div className="text-[11px] text-white/70 mb-1">
                      Template
                    </div>
                    <textarea
                      value={templateText}
                      onChange={(e) => setTemplateText(e.target.value)}
                      className="w-full min-h-[140px] rounded-md px-3 py-2 bg-white/10 backdrop-blur-md text-white placeholder-white/60 text-xs focus:outline-none focus:ring-1 focus:ring-white/30 border border-white/20 shadow-inner"
                      placeholder="Write the template here…"
                      style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Audio Result Display */}
      {audioResult && activeOverlay === 'audioResult' && (
        <div
          className="mt-2 p-3 liquid-glass chat-container rounded text-white text-xs max-w-md border border-white/18 backdrop-blur-md relative"
          style={{ lineHeight: "1.4" }}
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
            }}
          >
            ✕
          </button>
          <div className="font-semibold mb-1">Audio Result:</div>

          {/* editable transcript textarea */}
          <textarea
            ref={transcriptRef}
            value={audioResult}
            onChange={(e) => setAudioResult(e.target.value)}
            className="w-full h-[500px] overflow-y-auto resize-none rounded-md px-3 py-2 bg-white/10 backdrop-blur-md text-white placeholder-white/60 text-xs focus:outline-none focus:ring-1 focus:ring-white/30 border border-white/20 shadow-inner"
            style={{
              WebkitAppRegion: "no-drag",
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              lineHeight: "1.4"
            } as React.CSSProperties}
          />

          {/* Reminder message when audio is not handled */}
          {!audioHandled && (
            <div className="mt-1 mb-2 text-[11px] text-yellow-300 text-center">
              (save or copy so you don't lose note!)
            </div>
          )}

          {/* Copy and Save buttons */}
          <div className="mt-3 flex justify-end gap-2">
            <div className="flex flex-col items-center">
              <button
                type="button"
                onClick={handleSaveToNotes}
                className={`px-2 py-1 rounded-md ${
                  noteSaved 
                    ? "bg-green-500/50 text-white" 
                    : "bg-white/10 hover:bg-white/20 text-white/80"
                } border border-white/20 text-[11px] leading-none backdrop-blur-sm transition-colors`}
                style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
              >
                {noteSaved ? "Saved!" : "Save to Notes"}
              </button>
              {noteSaved && (
                <div className="text-[10px] text-green-400 mt-1">Saved!</div>
              )}
            </div>
            <button
              type="button"
              onClick={handleCopyTranscript}
              className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 border border-white/20 text-white/80 text-[11px] leading-none backdrop-blur-sm transition-colors"
              style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
            >
              {copiedTranscript ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export default QueueCommands
