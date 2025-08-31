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
   * @param query         The user’s natural-language question.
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
      const docs = JSON.parse(documentsJson)
      if (!Array.isArray(docs) || docs.length === 0) return ""

      // ---------- simple keyword-match relevance ----------
      const keywords = query
        .toLowerCase()
        .split(/\s+/)
        .filter(w => w.length > 3)

      const scored = docs.map((d: any) => {
        const txt = (d.content || "").toLowerCase()
        const matches = keywords.filter(k => txt.includes(k)).length
        const score = matches / Math.max(keywords.length, 1)
        return { ...d, score }
      })

      const top = scored
        .filter((d: any) => d.score > 0)
        .sort((a: any, b: any) => b.score - a.score)
        .slice(0, 3)

      /* ---------- debug: log document-selection details ---------- */
      console.log("[LLMHelper] Document search results")
      console.log(`[LLMHelper] Query keywords: ${keywords.join(", ")}`)
      console.log(`[LLMHelper] Total documents: ${docs.length}`)
      console.log(
        `[LLMHelper] Docs with matches: ${scored.filter((d: any) => d.score > 0).length}`
      )
      top.forEach((doc: any, idx: number) =>
        console.log(
          `[LLMHelper] Selected doc #${idx + 1}: ${doc.name} (score ${doc.score.toFixed(
            2
          )})`
        )
      )

      if (top.length === 0) return ""

      let context = "Information from your documents:\n\n"
      top.forEach((d: any) => {
        const snip =
          d.content.length > 2000 ? d.content.slice(0, 2000) + "…" : d.content
        context += `[Document: ${d.name}]\n${snip}\n\n`
      })
      return context.trim()
    } catch (err) {
      console.error("Error parsing documents for context:", err)
      return ""
    }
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
      const transcript = await this.client.audio.transcriptions.create({
        file: stream as any,
        model: "whisper-1"
      });
      
      // Now use the transcript to generate a response
      const prompt = `Describe this audio transcript in a short, concise answer. In addition to your main answer, suggest several possible actions or responses the user could take next based on the audio. Do not return a structured JSON object, just answer naturally as you would to a user.`;
      
      const result = await this.client.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [
          { role: "system", content: this.systemPrompt },
          { role: "user", content: `${prompt}\n\nTranscript: "${transcript.text}"` }
        ],
        max_tokens: 256
      });
      
      const text = result.choices[0]?.message?.content || "";
      return { text, timestamp: Date.now() };
    } catch (error) {
      console.error("Error analyzing audio file:", error);
      throw error;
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
        "audio/mpga": "mpga"
      };
      const ext = mimeToExt[cleanMime] || "webm";

      // Create a temporary file with the sanitized extension
      const tempDir = os.tmpdir();
      const tempFile = path.join(tempDir, `audio-${Date.now()}.${ext}`);
      
      // Write the base64 data to the temp file
      const buffer = Buffer.from(data, 'base64');
      await fs.promises.writeFile(tempFile, buffer);
      
      let transcript;
      try {
        const stream = fs.createReadStream(tempFile);
        transcript = await this.client.audio.transcriptions.create({
          file: stream as any,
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
      
      // Now use the transcript to generate a response
      const prompt = `Describe this audio transcript in a short, concise answer. In addition to your main answer, suggest several possible actions or responses the user could take next based on the audio. Do not return a structured JSON object, just answer naturally as you would to a user and be concise.`;
      
      const result = await this.client.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [
          { role: "system", content: this.systemPrompt },
          { role: "user", content: `${prompt}\n\nTranscript: "${transcript.text}"` }
        ],
        max_tokens: 256
      });
      
      const text = result.choices[0]?.message?.content || "";
      return { text, timestamp: Date.now() };
    } catch (error) {
      console.error("Error analyzing audio from base64:", error);
      throw error;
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
   * query with relevant snippets from uploaded documents.
   *
   * @param message        User’s question or prompt.
   * @param documentsJson  Optional JSON string with uploaded documents for
   *                       context enrichment.
   */
  public async chatWithAI(
    message: string,
    documentsJson?: string
  ): Promise<string> {
    try {
      let docContext = ""
      if (documentsJson) {
        docContext = await this.findRelevantDocumentContent(
          message,
          documentsJson
        )
      }

      const userMsg = docContext
        ? `I need information about: ${this.normalizeUserMessage(message)}

${docContext}

IMPORTANT INSTRUCTIONS:
1. If the documents above contain information relevant to my question, use that information first and foremost.
2. Be specific about which document you're referencing when answering (e.g., "According to [Document Name] ...").
3. If the documents don't contain relevant information, clearly state that and then answer based on your general knowledge.
4. Do not fabricate information or citations.`
        : this.normalizeUserMessage(message)

      // ---------- debug: log prompt and context usage ----------
      if (docContext) {
        console.log("[LLMHelper] Using document context in chat")
        console.log(
          `[LLMHelper] Document context length: ${docContext.length} chars`
        )
        console.log(
          `[LLMHelper] Total prompt length: ${userMsg.length} chars`
        )
      } else {
        console.log("[LLMHelper] No document context used in chat")
      }

      const result = await this.client.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [
          { role: "system", content: this.chatSystemPrompt },
          { role: "user", content: userMsg }
        ],
        /* allow very long answers if needed */
        max_tokens: 3000
      })
      
      const text = result.choices[0]?.message?.content || ""
      return this.stripAcks(text)
    } catch (error) {
      console.error("[LLMHelper] Error in chatWithAI:", error)
      throw error;
    }
  }

  /* ------------------------------------------------------------------ *
   * Backward-compat shim – remove once all call-sites have migrated.    *
   * ------------------------------------------------------------------ */
  // eslint-disable-next-line @typescript-eslint/naming-convention
  public async chatWithGemini(
    message: string,
    documentsJson?: string
  ): Promise<string> {
    console.warn(
      "[LLMHelper] chatWithGemini() is deprecated – use chatWithAI() instead."
    )
    return this.chatWithAI(message, documentsJson)
  }

  /**
   * Post-process a full transcript using the user–selected template directions.
   * Unlike chatWithGemini, this uses a dedicated system prompt that allows
   * verbose, fully-formed output (no terseness limits) and a higher token cap.
   *
   * @param prompt – A single prompt that already contains directions,
   *                template, patient context, and raw transcript.
   * @returns The model’s formatted transcript text.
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
