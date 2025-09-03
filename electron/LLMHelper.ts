import OpenAI from "openai"
import fs from "fs"
import os from "os"
import path from "path"

export class LLMHelper {
  private client: OpenAI
  private readonly systemPrompt = `You are Wingman AI, a helpful, proactive assistant for any kind of problem or situation (not just coding). For any user input, analyze the situation, provide a clear problem statement, relevant context, and suggest several possible responses or actions the user could take next. Always explain your reasoning. Present your suggestions as a list of options or next steps.`

  // Chat-specific system prompt used to keep answers ultra-concise and in the
  // style requested by the product team.
  private readonly chatSystemPrompt = `You're a real-time assistant that gives the user info during meetings and other workflows. Your goal is to answer the user's query directly.

Responses must be EXTREMELY short and terse

- Aim for 1-2 sentences, and if longer, use bullet points for structure

- Get straight to the point and NEVER add filler, preamble, or meta-comments

- Never give the user a direct script or word track to say, your responses must be informative

- Don't end with a question or prompt to the user

- If an example story is needed, give one specific example story without making up details

- If a response calls for code, write all code required with detailed comments

Tone must be natural, human, and conversational

- Never be robotic or overly formal

- Use contractions naturally ("it's" not "it is")

- Occasionally start with "And" or "But" or use a sentence fragment for flow

- NEVER use hyphens or dashes, split into shorter sentences or use commas

- Avoid unnecessary adjectives or dramatic emphasis unless it adds clear value`

  constructor(apiKey: string) {
    this.client = new OpenAI({ apiKey })
  }

  /**
   * Remove model's "Sure, I understand …" style acknowledgements so only the
   * substantive answer is returned to the UI.
   */
  private stripAcks(text: string): string {
    const lines = text.split(/\r?\n/).map(l => l.trim())
    const ackPatterns = [
      /^(ok|okay|sure|got it|understood|i understand|sounds good)[.!]?\s*$/i,
      /(i'?ll|i will)\s+(keep|give|provide|make|be)/i,
      /as a real[\s-]*time assistant/i,
      /i'?ll\s+(answer|respond)/i,
      /here('?s| is)\s+(what|the answer)/i,
      /your query/i,
      /short (answers|reply|responses?)/i
    ]
    while (lines.length && ackPatterns.some(rx => rx.test(lines[0]))) {
      lines.shift()
    }
    const cleaned = lines.join('\n').trim()
    // Fallback to original if we stripped everything
    return cleaned.length ? cleaned : text.trim()
  }

  /**
   * If the user message is extremely short (≤ 4 tokens) and has no ending
   * punctuation, rephrase it so the model treats it as a query instead of an
   * instruction acknowledgement trigger.
   */
  private normalizeUserMessage(message: string): string {
    const m = (message || "").trim()
    if (!m) return m
    const hasPunct = /[?.!]/.test(m)
    const tokens = m.split(/\s+/).filter(Boolean)
    if (!hasPunct && tokens.length <= 4) {
      return `Give a concise answer about: ${m}`
    }
    return m
  }

  private cleanJsonResponse(text: string): string {
    // Remove markdown code block syntax if present
    text = text.replace(/^```(?:json)?\n/, '').replace(/\n```$/, '');
    // Remove any leading/trailing whitespace
    text = text.trim();
    return text;
  }

  /**
   * Find relevant snippets inside a list-of-documents JSON string.  This uses a
   * very light-weight keyword match to avoid the complexity of embedding every
   * document up-front, yet still surfaces context that can help the LLM ground
   * its answer.
   *
   * @param query         The user's natural-language question.
   * @param documentsJson JSON-encoded array of uploaded documents
   *                      [{ id,name,content,date,type }, …].
   * @returns             A formatted string containing the most relevant
   *                      snippets, or an empty string if nothing matched.
   */
  public async findRelevantDocumentContent(
    query: string,
    documentsJson: string
  ): Promise<string> {
    try {
      const docs: Array<{ id?: string; name: string; content: string }> =
        JSON.parse(documentsJson)
      if (!Array.isArray(docs) || docs.length === 0) return ""

      /* -----------------------------------------------------------
       * 1) Keyword-window retrieval
       * ----------------------------------------------------------- */
      const qTokens = query
        .toLowerCase()
        .split(/\s+/)
        .map(t => this.stem(t))
        .filter(t => t.length >= 2)

      type Window = {
        doc: any
        start: number
        end: number
        score: number
      }
      const kwWindows: Window[] = []

      docs.forEach(doc => {
        const txt = (doc.content || "").toLowerCase()
        qTokens.forEach(tok => {
          let idx = txt.indexOf(tok)
          while (idx !== -1) {
            const wStart = Math.max(0, idx - 400)
            const wEnd = Math.min(txt.length, idx + tok.length + 400)
            kwWindows.push({ doc, start: wStart, end: wEnd, score: 1 })
            idx = txt.indexOf(tok, idx + tok.length)
          }
        })
      })

      // merge overlapping windows in same doc
      kwWindows.sort((a, b) =>
        a.doc.name === b.doc.name ? a.start - b.start : a.doc.name.localeCompare(b.doc.name)
      )
      const merged: Window[] = []
      kwWindows.forEach(w => {
        const last = merged[merged.length - 1]
        if (
          last &&
          last.doc === w.doc &&
          w.start <= last.end + 50 /* small gap tolerance */
        ) {
          last.end = Math.max(last.end, w.end)
          last.score += w.score
        } else {
          merged.push({ ...w })
        }
      })

      // compute density score
      merged.forEach(w => {
        const len = w.end - w.start
        w.score = w.score / Math.max(len, 1)
      })

      merged.sort((a, b) => b.score - a.score)
      const topKeyword = merged.slice(0, 8)

      /* -----------------------------------------------------------
       * 2) Embedding retrieval (best-effort fallback)
       * ----------------------------------------------------------- */
      type Chunk = { doc: any; start: number; end: number; emb?: number[]; score?: number }
      const embChunks: Chunk[] = []
      try {
        // build chunks
        docs.forEach(doc => {
          const pieces = this.chunkText(doc.content || "", 800, 200)
          pieces.forEach(({ start, end }) =>
            embChunks.push({ doc, start, end })
          )
        })

        // embed query
        const qEmb =
          (
            await this.client.embeddings.create({
              model: "text-embedding-3-small",
              input: [query]
            })
          ).data[0].embedding ?? []

        // embed chunks in batches of 96 (rate-limit safe)
        for (let i = 0; i < embChunks.length; i += 96) {
          const batch = embChunks.slice(i, i + 96)
          const texts = batch.map(c =>
            (c.doc.content || "").slice(c.start, c.end)
          )
          const resp = await this.client.embeddings.create({
            model: "text-embedding-3-small",
            input: texts
          })
          resp.data.forEach((ed, idx) => {
            batch[idx].emb = ed.embedding
            batch[idx].score = this.cosineSim(qEmb, ed.embedding)
          })
        }

        embChunks.sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
      } catch (e) {
        console.warn("[LLMHelper] embedding retrieval failed:", e)
      }

      const topEmb = embChunks.slice(0, 8)

      /* -----------------------------------------------------------
       * 3) Fusion + dedupe
       * ----------------------------------------------------------- */
      const combined: Array<{ doc: any; start: number; end: number; score: number }> =
        []
      topKeyword.forEach((w, idx) =>
        combined.push({ ...w, score: 1 / (idx + 1) })
      )
      topEmb.forEach((c, idx) =>
        combined.push({
          doc: c.doc,
          start: c.start,
          end: c.end,
          score: 1 / (idx + 1)
        })
      )

      // dedupe overlapping spans within same doc (200-char tolerance)
      combined.sort((a, b) =>
        a.doc.name === b.doc.name ? a.start - b.start : a.doc.name.localeCompare(b.doc.name)
      )
      const deduped: typeof combined = []
      combined.forEach(c => {
        const last = deduped[deduped.length - 1]
        if (
          last &&
          last.doc === c.doc &&
          c.start <= last.end + 200
        ) {
          // keep higher score segment
          if (c.score > last.score) {
            last.start = c.start
            last.end = c.end
            last.score = c.score
          }
        } else {
          deduped.push({ ...c })
        }
      })

      // sort by fused score desc
      deduped.sort((a, b) => b.score - a.score)

      /* -----------------------------------------------------------
       * 4) Build context string (≤3500 chars)
       * ----------------------------------------------------------- */
      let context = ""
      let total = 0
      for (const sn of deduped) {
        const snippet = sn.doc.content.slice(sn.start, sn.end).trim()
        const header = `[Document: ${sn.doc.name}]\n`
        if (total + header.length + snippet.length + 2 > 3500) break
        context += header + snippet + "\n\n"
        total = context.length
      }

      if (!context.trim()) return ""
      return "Information from your documents:\n\n" + context.trim()
    } catch (err) {
      console.error("Error parsing documents for context:", err)
      return ""
    }
  }

  /* ------------------------ helper utils ----------------------- */
  private stem(w: string): string {
    return w
      .replace(/(ing|ed|es|s)$/i, "")
      .replace(/[^a-z0-9]/g, "")
  }

  private chunkText(
    txt: string,
    size = 800,
    overlap = 200
  ): Array<{ start: number; end: number }> {
    const res: Array<{ start: number; end: number }> = []
    for (let i = 0; i < txt.length; i += size - overlap) {
      res.push({ start: i, end: Math.min(txt.length, i + size) })
      if (i + size >= txt.length) break
    }
    return res
  }

  private cosineSim(a: number[], b: number[]): number {
    if (!a.length || !b.length) return 0
    let dot = 0,
      aMag = 0,
      bMag = 0
    for (let i = 0; i < a.length && i < b.length; i++) {
      dot += a[i] * b[i]
      aMag += a[i] * a[i]
      bMag += b[i] * b[i]
    }
    return dot / (Math.sqrt(aMag) * Math.sqrt(bMag) + 1e-8)
  }

  public async extractProblemFromImages(imagePaths: string[]) {
    try {
      // Read all images and convert to data URLs
      const imageDataUrls = await Promise.all(
        imagePaths.map(async (path) => {
          const imageData = await fs.promises.readFile(path)
          return `data:image/png;base64,${imageData.toString("base64")}`
        })
      )
      
      const prompt = `Please analyze these images and extract the following information in JSON format:
{
  "problem_statement": "A clear statement of the problem or situation depicted in the images.",
  "context": "Relevant background or context from the images.",
  "suggested_responses": ["First possible answer or action", "Second possible answer or action", "..."],
  "reasoning": "Explanation of why these suggestions are appropriate."
}
Important: Return ONLY the JSON object, without any markdown formatting or code blocks.`

      // Create messages with system prompt and user content containing text and images
      const messages = [
        { role: "system", content: this.systemPrompt },
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            ...imageDataUrls.map(url => ({
              type: "image_url",
              image_url: { url }
            }))
          ]
        }
      ]

      const result = await this.client.chat.completions.create({
        model: "gpt-4o",
        messages: messages as any,
        max_tokens: 512
      })
      
      const text = this.cleanJsonResponse(result.choices[0]?.message?.content || "")
      return JSON.parse(text)
    } catch (error) {
      console.error("Error extracting problem from images:", error)
      throw error
    }
  }

  public async generateSolution(problemInfo: any) {
    const prompt = `Given this problem or situation:
${JSON.stringify(problemInfo, null, 2)}

Please provide your response in the following JSON format:
{
  "solution": {
    "code": "The code or main answer here.",
    "problem_statement": "Restate the problem or situation.",
    "context": "Relevant background/context.",
    "suggested_responses": ["First possible answer or action", "Second possible answer or action", "..."],
    "reasoning": "Explanation of why these suggestions are appropriate."
  }
}
Important: Return ONLY the JSON object, without any markdown formatting or code blocks.`

    console.log("[LLMHelper] Calling OpenAI for solution...");
    try {
      const result = await this.client.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [
          { role: "system", content: this.systemPrompt },
          { role: "user", content: prompt }
        ],
        max_tokens: 512
      })
      
      console.log("[LLMHelper] OpenAI returned result.");
      const text = this.cleanJsonResponse(result.choices[0]?.message?.content || "")
      const parsed = JSON.parse(text)
      console.log("[LLMHelper] Parsed LLM response:", parsed)
      return parsed
    } catch (error) {
      console.error("[LLMHelper] Error in generateSolution:", error);
      throw error;
    }
  }

  public async debugSolutionWithImages(problemInfo: any, currentCode: string, debugImagePaths: string[]) {
    try {
      // Read all images and convert to data URLs
      const imageDataUrls = await Promise.all(
        debugImagePaths.map(async (path) => {
          const imageData = await fs.promises.readFile(path)
          return `data:image/png;base64,${imageData.toString("base64")}`
        })
      )
      
      const prompt = `Given:
1. The original problem or situation: ${JSON.stringify(problemInfo, null, 2)}
2. The current response or approach: ${currentCode}
3. The debug information in the provided images

Please analyze the debug information and provide feedback in this JSON format:
{
  "solution": {
    "code": "The code or main answer here.",
    "problem_statement": "Restate the problem or situation.",
    "context": "Relevant background/context.",
    "suggested_responses": ["First possible answer or action", "Second possible answer or action", "..."],
    "reasoning": "Explanation of why these suggestions are appropriate."
  }
}
Important: Return ONLY the JSON object, without any markdown formatting or code blocks.`

      // Create content array with text and images
      const content = [
        { type: "text", text: prompt },
        ...imageDataUrls.map(url => ({
          type: "image_url",
          image_url: { url }
        }))
      ]

      const result = await this.client.chat.completions.create({
        model: "gpt-4o",
        messages: [
          { role: "system", content: this.systemPrompt },
          { role: "user", content }
        ] as any,
        max_tokens: 512
      })
      
      const text = this.cleanJsonResponse(result.choices[0]?.message?.content || "")
      const parsed = JSON.parse(text)
      console.log("[LLMHelper] Parsed debug LLM response:", parsed)
      return parsed
    } catch (error) {
      console.error("Error debugging solution with images:", error)
      throw error
    }
  }

  public async analyzeAudioFile(audioPath: string) {
    try {
      const stream = fs.createReadStream(audioPath);
      let transcript;
      let modelUsed = "gpt-4o-mini-transcribe";
      
      try {
        // First attempt with modern model
        transcript = await this.client.audio.transcriptions.create({
          file: stream as any,
          model: "gpt-4o-mini-transcribe"
        });
      } catch (err) {
        console.warn("[LLMHelper] Modern transcription failed, falling back to whisper-1:", err);
        // Close and reopen stream for second attempt
        stream.destroy();
        const fallbackStream = fs.createReadStream(audioPath);
        modelUsed = "whisper-1";
        transcript = await this.client.audio.transcriptions.create({
          file: fallbackStream as any,
          model: "whisper-1"
        });
      }
      
      // Validate transcript
      if (!transcript || !transcript.text || transcript.text.trim() === "") {
        throw new Error(`Audio transcription failed: empty transcript from ${modelUsed}`);
      }
      
      // Trim transcript text
      const trimmedText = transcript.text.trim();
      
      // Now use the transcript to generate a response
      const prompt = `Describe this audio transcript in a short, concise answer. In addition to your main answer, suggest several possible actions or responses the user could take next based on the audio. Do not return a structured JSON object, just answer naturally as you would to a user.`;
      
      const result = await this.client.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [
          { role: "system", content: this.systemPrompt },
          { role: "user", content: `${prompt}\n\nTranscript: "${trimmedText}"` }
        ],
        max_tokens: 256
      });
      
      const text = result.choices[0]?.message?.content || "";
      return { text, timestamp: Date.now() };
    } catch (error) {
      console.error("Error analyzing audio file:", error);
      throw new Error(`Audio analysis failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  public async analyzeAudioFromBase64(data: string, mimeType: string) {
    try {
      // ---------------- Sanitize mime and pick proper extension ----------------
      const cleanMime = (mimeType || "").toLowerCase().split(";")[0].trim();
      const mimeToExt: Record<string, string> = {
        "audio/webm": "webm",
        "audio/ogg": "ogg",
        "audio/oga": "oga",
        "audio/mpeg": "mp3",
        "audio/mp3": "mp3",
        "audio/mp4": "mp4",
        "audio/wav": "wav",
        "audio/x-wav": "wav",
        "audio/flac": "flac",
        "audio/mpga": "mpga",
        "audio/x-m4a": "m4a",
        "audio/aac": "aac",
        "audio/3gpp": "3gp",
        "audio/3gpp2": "3g2"
      };
      const ext = mimeToExt[cleanMime] || "webm";

      // Create a temporary file with the sanitized extension
      const tempDir = os.tmpdir();
      const tempFile = path.join(tempDir, `audio-${Date.now()}.${ext}`);
      
      // Write the base64 data to the temp file
      const buffer = Buffer.from(data, 'base64');
      await fs.promises.writeFile(tempFile, buffer);
      
      let transcript;
      let modelUsed = "gpt-4o-mini-transcribe";
      
      try {
        // First attempt with modern model
        const stream = fs.createReadStream(tempFile);
        transcript = await this.client.audio.transcriptions.create({
          file: stream as any,
          model: "gpt-4o-mini-transcribe"
        });
      } catch (err) {
        console.warn("[LLMHelper] Modern transcription failed, falling back to whisper-1:", err);
        // Try again with whisper-1
        const fallbackStream = fs.createReadStream(tempFile);
        modelUsed = "whisper-1";
        transcript = await this.client.audio.transcriptions.create({
          file: fallbackStream as any,
          model: "whisper-1"
        });
      } finally {
        // Clean up the temp file
        try {
          await fs.promises.unlink(tempFile);
        } catch (e) {
          console.error("Error removing temp file:", e);
        }
      }
      
      // Validate transcript
      if (!transcript || !transcript.text || transcript.text.trim() === "") {
        throw new Error(`Audio transcription failed: empty transcript from ${modelUsed}`);
      }
      
      // Trim transcript text
      const trimmedText = transcript.text.trim();
      
      // Now use the transcript to generate a response
      const prompt = `Describe this audio transcript in a short, concise answer. In addition to your main answer, suggest several possible actions or responses the user could take next based on the audio. Do not return a structured JSON object, just answer naturally as you would to a user and be concise.`;
      
      const result = await this.client.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [
          { role: "system", content: this.systemPrompt },
          { role: "user", content: `${prompt}\n\nTranscript: "${trimmedText}"` }
        ],
        max_tokens: 256
      });
      
      const text = result.choices[0]?.message?.content || "";
      return { text, timestamp: Date.now() };
    } catch (error) {
      console.error("Error analyzing audio from base64:", error);
      const modelInfo = error instanceof Error && error.message.includes("model") 
        ? error.message 
        : "transcription failed";
      throw new Error(`Audio analysis failed: ${modelInfo}`);
    }
  }

  public async analyzeImageFile(imagePath: string) {
    try {
      const imageData = await fs.promises.readFile(imagePath);
      const dataUrl = `data:image/png;base64,${imageData.toString("base64")}`;
      
      const prompt = `Describe the content of this image in a short, concise answer. In addition to your main answer, suggest several possible actions or responses the user could take next based on the image. Do not return a structured JSON object, just answer naturally as you would to a user. Be concise and brief.`;
      
      const result = await this.client.chat.completions.create({
        model: "gpt-4o",
        messages: [
          { role: "system", content: this.systemPrompt },
          { 
            role: "user", 
            content: [
              { type: "text", text: prompt },
              { type: "image_url", image_url: { url: dataUrl } }
            ]
          }
        ] as any,
        max_tokens: 256
      });
      
      const text = result.choices[0]?.message?.content || "";
      return { text, timestamp: Date.now() };
    } catch (error) {
      console.error("Error analyzing image file:", error);
      throw error;
    }
  }

  /**
   * Main chat entry-point used by the renderer.  Optionally augments the user
   * query with relevant snippets from uploaded documents and clinical protocols.
   *
   * @param message             User's question or prompt.
   * @param documentsJson       Optional JSON string with uploaded documents for
   *                            context enrichment.
   * @param chatDirections      Optional system-prompt override provided by the
   *                            renderer's Chat Settings panel.
   * @param protocolSnippetsJson Optional JSON string with protocol snippets
   *                            from MCP search for clinical guidance.
   */
  public async chatWithAI(
    message: string,
    documentsJson?: string,
    chatDirections?: string,
    protocolSnippetsJson?: string
  ): Promise<string> {
    try {
      /* ---------------- document context ---------------- */
      let docContext = ""
      if (documentsJson) {
        docContext = await this.findRelevantDocumentContent(
          message,
          documentsJson
        )
      }

      /* ---------------- system message ------------------ */
      const systemMsg = chatDirections?.trim() || ""

      /* ---------------- user message -------------------- */
      let userMsg = ""

      // ---- protocol snippets take precedence ----
      if (protocolSnippetsJson) {
        try {
          const snippets: Array<{
            file: string
            snippet: string
            startLine?: number
            endLine?: number
            score: number
          }> = JSON.parse(protocolSnippetsJson)

          if (Array.isArray(snippets) && snippets.length > 0) {
            let protocolContext = ""
            snippets.forEach((s) => {
              const lineInfo =
                s.startLine && s.endLine ? `${s.startLine}–${s.endLine}` : "~"
              protocolContext += `[${s.file}: ${lineInfo}]\n${s.snippet.trim()}\n\n`
            })

            userMsg =
              `Question: ${this.normalizeUserMessage(message)}\n\n` +
              `${protocolContext.trim()}\n\n` +
              "Answer ONLY using the information above. Do not add external knowledge. Cite the source after each point using the same [file: lines] format."
          }
        } catch (err) {
          console.error("[LLMHelper] Error parsing protocol snippets:", err)
        }
      }

      // ---- fallback to documents or plain query ----
      if (!userMsg) {
        if (docContext) {
          userMsg =
            `Question: ${this.normalizeUserMessage(message)}\n\n` +
            `${docContext}`
        } else {
          userMsg = this.normalizeUserMessage(message)
        }
      }

      /* ---------- build messages array ---------- */
      const messages: Array<{ role: "system" | "user"; content: string }> = []
      if (systemMsg) messages.push({ role: "system", content: systemMsg })
      messages.push({ role: "user", content: userMsg })

      const result = await this.client.chat.completions.create({
        model: "gpt-4o-mini",
        messages,
        max_tokens: 500
      })
      
      const text = result.choices[0]?.message?.content || ""
      return this.stripAcks(text)
    } catch (error) {
      console.error("[LLMHelper] Error in chatWithAI:", error)
      throw error;
    }
  }

  /* ------------------------------------------------------------------ *
   * Streaming chat – returns the raw stream (AsyncIterable) so the     *
   * caller can iterate chunks and pipe them to the UI.                  *
   * ------------------------------------------------------------------ */
  public async streamChat(
    messages: Array<{ role: "system" | "user" | "assistant"; content: any }>,
    model = "gpt-4o-mini",
    max_tokens = 500
  ): Promise<any> {
    return this.client.chat.completions.create({
      model,
      messages,
      max_tokens,
      stream: true
    } as any)
  }

  /* ------------------------------------------------------------------ *
   * Rolling-summary compressor – keeps a single concise memory string. *
   * ------------------------------------------------------------------ */
  public async summarizeRolling(
    previousSummary: string,
    recentMessages: Array<{ role: string; content: string }>,
    targetTokens = 400
  ): Promise<string> {
    try {
      const systemPrompt =
        "You compress multi-turn chats into a concise running summary for future turns. " +
        "Preserve key facts, constraints, decisions, names, and dates. Avoid filler.";

      const userPrompt =
        `Previous summary (may be empty):\n${previousSummary || "(none)"}\n\n` +
        `Recent messages:\n${recentMessages
          .map((m) => `[${m.role}] ${m.content}`)
          .join("\n")}\n\n` +
        `Produce a standalone summary ≤ ${targetTokens} tokens. Use neutral, factual prose.`;

      const result = await this.client.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt }
        ],
        max_tokens: targetTokens
      })

      return (result.choices[0]?.message?.content || "").trim()
    } catch (err) {
      console.error("[LLMHelper] summarizeRolling failed:", err)
      return previousSummary // fallback – keep old summary
    }
  }

  /* ------------------------------------------------------------------ *
   * Backward-compat shim – remove once all call-sites have migrated.    *
   * ------------------------------------------------------------------ */
  // eslint-disable-next-line @typescript-eslint/naming-convention
  public async chatWithGemini(
    message: string,
    documentsJson?: string,
    chatDirections?: string
  ): Promise<string> {
    console.warn(
      "[LLMHelper] chatWithGemini() is deprecated – use chatWithAI() instead."
    )
    return this.chatWithAI(message, documentsJson, chatDirections)
  }

  /**
   * Post-process a full transcript using the user–selected template directions.
   * Unlike chatWithGemini, this uses a dedicated system prompt that allows
   * verbose, fully-formed output (no terseness limits) and a higher token cap.
   *
   * @param prompt – A single prompt that already contains directions,
   *                template, patient context, and raw transcript.
   * @returns The model's formatted transcript text.
   */
  public async postProcessTranscript(prompt: string): Promise<string> {
    try {
      const result = await this.client.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [
          {
            role: "system",
            content:
              "You format and transform transcripts according to provided directions. " +
              "Return the full, final output without omitting sections. Do not be terse."
          },
          { role: "user", content: prompt }
        ],
        max_tokens: 3000
      })

      return result.choices[0]?.message?.content || ""
    } catch (error) {
      console.error("[LLMHelper] Error in postProcessTranscript:", error)
      throw error
    }
  }
}

/* ------------------------------------------------------------------ *
 * Renderer ↔︎ LLM role mapper                                         *
 * ------------------------------------------------------------------ */
export function mapRendererMessageToChat(
  msg: { role: string; text: string }
): { role: "user" | "assistant"; content: string } {
  if (msg.role === "user") return { role: "user", content: msg.text }
  if (msg.role === "gemini") return { role: "assistant", content: msg.text }
  throw new Error(`Unknown renderer role: ${msg.role}`)
}
