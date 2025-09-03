import { spawn, ChildProcess } from 'child_process';
import fs from 'fs/promises';
import path from 'path';
import pdfParse from 'pdf-parse';

export class MCPManager {
  private enabled: boolean = false;
  private root: string | null = null;
  private mcpProcess: ChildProcess | null = null;
  private abortController: AbortController | null = null;

  /**
   * Configure the MCP manager with enabled state and root directory
   */
  public async configure({ enabled, root }: { enabled: boolean; root: string }): Promise<void> {
    // If disabling, stop any running process first
    if (!enabled && this.enabled) {
      await this.stop();
    }

    this.enabled = enabled;
    this.root = root;

    // If enabling and root is set, try to start the MCP server
    if (enabled && root) {
      try {
        // Create the directory if it doesn't exist
        await fs.mkdir(root, { recursive: true });
        
        // Start the MCP server (pass root path directly – no flag)
        this.mcpProcess = spawn(
          'npx',
          ['@modelcontextprotocol/server-filesystem', root],
          {
          stdio: 'pipe',
          shell: true
          }
        );

        this.mcpProcess.on('error', (err) => {
          console.error('Failed to start MCP server:', err);
          this.mcpProcess = null;
        });

        this.mcpProcess.on('exit', (code) => {
          console.log(`MCP server exited with code ${code}`);
          this.mcpProcess = null;
        });

        // Capture stdout/stderr for debugging
        if (this.mcpProcess.stdout) {
          this.mcpProcess.stdout.on('data', (data) => {
            console.log(`[MCP] ${data.toString().trim()}`);
          });
        }
        
        if (this.mcpProcess.stderr) {
          this.mcpProcess.stderr.on('data', (data) => {
            console.error(`[MCP Error] ${data.toString().trim()}`);
          });
        }

        console.log(`MCP server started with root: ${root}`);
      } catch (error) {
        console.error('Error starting MCP server:', error);
        // Even if server fails to start, we'll still use direct filesystem access
      }
    }
  }

  /**
   * Check if MCP is enabled
   */
  public isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * Get the configured root directory
   */
  public getRoot(): string | null {
    return this.root;
  }

  /**
   * Stop the MCP server if running
   */
  public async stop(): Promise<void> {
    if (this.mcpProcess) {
      try {
        // Kill the process
        this.mcpProcess.kill();
        this.mcpProcess = null;
      } catch (error) {
        console.error('Error stopping MCP server:', error);
      }
    }

    // Cancel any ongoing searches
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }

    this.enabled = false;
  }

  /**
   * Save an uploaded document to the MCP root directory
   */
  public async saveUpload(name: string, content: string): Promise<{ success: boolean; path?: string; error?: string }> {
    if (!this.enabled || !this.root) {
      return { success: false, error: 'MCP not enabled or root not set' };
    }

    try {
      // Sanitize filename
      const sanitizedName = name.replace(/[^\w\s.-]/g, '_');
      const filePath = path.join(this.root, sanitizedName);
      
      await fs.writeFile(filePath, content, 'utf8');
      return { success: true, path: filePath };
    } catch (error) {
      console.error('Error saving upload:', error);
      return { 
        success: false, 
        error: error instanceof Error ? error.message : 'Unknown error saving file' 
      };
    }
  }

  /**
   * Save an uploaded **binary** document (passed as base-64) to the MCP root.
   * Useful for PDF, DOCX, images, etc.  Unlike `saveUpload`, no encoding flag
   * is provided – we write the raw buffer.
   */
  public async saveUploadBinary(
    name: string,
    base64: string
  ): Promise<{ success: boolean; path?: string; error?: string }> {
    if (!this.enabled || !this.root) {
      return { success: false, error: "MCP not enabled or root not set" }
    }

    try {
      const sanitizedName = name.replace(/[^\w\s.-]/g, "_")
      const filePath = path.join(this.root, sanitizedName)

      const buffer = Buffer.from(base64, "base64")
      await fs.writeFile(filePath, buffer) // binary write

      return { success: true, path: filePath }
    } catch (error) {
      console.error("Error saving binary upload:", error)
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error saving binary file"
      }
    }
  }

  /**
   * Expand query with relevant medical synonyms and related phrases
   */
  private expandQueryPhrases(query: string): string[] {
    const phrases: string[] = [];
    const lowerQuery = query.toLowerCase();
    const tokens = lowerQuery.split(/\s+/);
    
    // OCD expansions
    if (lowerQuery.includes('ocd')) {
      phrases.push('obsessive compulsive disorder');
      phrases.push('obsessive-compulsive disorder');
      phrases.push('obsessive compulsive');
    }
    
    // Anorexia expansions
    if (
      lowerQuery.includes('anorexia') || 
      lowerQuery.includes('anorexic') ||
      tokens.includes('an')
    ) {
      phrases.push('anorexia nervosa');
    }
    
    return phrases;
  }

  /**
   * Search for content in files within the MCP root
   */
  public async search(query: string): Promise<Array<{ 
    file: string; 
    snippet: string; 
    startLine?: number; 
    endLine?: number; 
    score: number 
  }>> {
    if (!this.enabled || !this.root) {
      return [];
    }

    // Create a new abort controller for this search
    if (this.abortController) {
      this.abortController.abort();
    }
    this.abortController = new AbortController();
    const signal = this.abortController.signal;

    try {
      // Tokenize and stem the query
      const queryTokens = this.tokenize(query);
      
      // Get synonym phrases to search for
      const phrases = this.expandQueryPhrases(query);
      
      // Get all files recursively
      const files = await this.getAllFiles(this.root, signal);
      
      // Process each file and find matches
      const results: Array<{ 
        file: string; 
        snippet: string; 
        start: number; 
        end: number;
        startLine: number;
        endLine: number;
        score: number 
      }> = [];

      for (const file of files) {
        if (signal.aborted) break;
        
        try {
          // Get file content based on file type
          const content = await this.getFileContent(file);
          
          // Skip if no content
          if (!content) continue;
          
          // Find windows around query matches
          const windows = this.findMatchingWindows(content, queryTokens, phrases, file);
          
          // Add windows to results
          results.push(...windows);
        } catch (error) {
          console.error(`Error processing file ${file}:`, error);
        }
      }
      
      // Sort by score descending and take top 8
      results.sort((a, b) => b.score - a.score);
      const topResults = results.slice(0, 8);
      
      // Format results
      return topResults.map(({ file, snippet, startLine, endLine, score }) => ({
        file: path.basename(file),
        snippet,
        startLine,
        endLine,
        score
      }));
    } catch (error) {
      console.error('Error searching files:', error);
      return [];
    }
  }

  /**
   * Get all files recursively from a directory
   */
  private async getAllFiles(dir: string, signal: AbortSignal): Promise<string[]> {
    const files: string[] = [];
    
    async function traverse(directory: string) {
      if (signal.aborted) return;
      
      const entries = await fs.readdir(directory, { withFileTypes: true });
      
      for (const entry of entries) {
        if (signal.aborted) break;
        
        const fullPath = path.join(directory, entry.name);
        
        if (entry.isDirectory()) {
          await traverse(fullPath);
        } else if (entry.isFile()) {
          // Only include supported file types
          const ext = path.extname(entry.name).toLowerCase();
          if (['.txt', '.md', '.pdf', '.xml'].includes(ext)) {
            files.push(fullPath);
          }
        }
      }
    }
    
    await traverse(dir);
    return files;
  }

  /**
   * Get content from a file based on its type
   */
  private async getFileContent(filePath: string): Promise<string> {
    const ext = path.extname(filePath).toLowerCase();
    
    try {
      switch (ext) {
        case '.pdf':
          return await this.extractPdfText(filePath);
        case '.xml':
          const xmlContent = await fs.readFile(filePath, 'utf8');
          return this.stripXmlTags(xmlContent);
        default:
          // For .txt, .md, and other text files
          return await fs.readFile(filePath, 'utf8');
      }
    } catch (error) {
      console.error(`Error reading file ${filePath}:`, error);
      return '';
    }
  }

  /**
   * Extract text from PDF file
   */
  private async extractPdfText(filePath: string): Promise<string> {
    try {
      const dataBuffer = await fs.readFile(filePath);
      const data = await pdfParse(dataBuffer);
      return data.text || '';
    } catch (error) {
      console.error(`Error parsing PDF ${filePath}:`, error);
      return '';
    }
  }

  /**
   * Strip XML tags from content
   */
  private stripXmlTags(content: string): string {
    // Simple regex to remove XML tags
    const withoutTags = content.replace(/<[^>]*>/g, ' ');
    
    // Basic entity decoding for common entities
    return withoutTags
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Tokenize and stem a string
   */
  private tokenize(text: string): string[] {
    return text
      .toLowerCase()
      .split(/\s+/)
      .map(token => this.stem(token))
      .filter(token => token.length >= 2);
  }

  /**
   * Simple stemming by removing common suffixes
   */
  private stem(word: string): string {
    return word
      .replace(/(ing|ed|es|s)$/i, '')
      .replace(/[^a-z0-9]/g, '');
  }

  /**
   * Find windows around matching terms in content
   */
  private findMatchingWindows(
    content: string, 
    queryTokens: string[], 
    phrases: string[],
    filePath: string
  ): Array<{ 
    file: string; 
    snippet: string; 
    start: number; 
    end: number;
    startLine: number;
    endLine: number;
    score: number 
  }> {
    const windows: Array<{ 
      file: string; 
      start: number; 
      end: number; 
      score: number 
    }> = [];
    
    const contentLower = content.toLowerCase();
    
    // Find all occurrences of each token
    for (const token of queryTokens) {
      let index = contentLower.indexOf(token);
      while (index !== -1) {
        const windowStart = Math.max(0, index - 400);
        const windowEnd = Math.min(content.length, index + token.length + 400);
        
        windows.push({
          file: filePath,
          start: windowStart,
          end: windowEnd,
          score: 1
        });
        
        index = contentLower.indexOf(token, index + token.length);
      }
    }
    
    // Find all occurrences of each phrase (exact match)
    for (const phrase of phrases) {
      let index = contentLower.indexOf(phrase);
      while (index !== -1) {
        const windowStart = Math.max(0, index - 400);
        const windowEnd = Math.min(content.length, index + phrase.length + 400);
        
        // Phrases are more valuable than individual tokens
        windows.push({
          file: filePath,
          start: windowStart,
          end: windowEnd,
          score: 2 // Higher score for phrase matches
        });
        
        index = contentLower.indexOf(phrase, index + phrase.length);
      }
    }
    
    // Merge overlapping windows
    windows.sort((a, b) => a.start - b.start);
    
    const merged: typeof windows = [];
    for (const window of windows) {
      const last = merged[merged.length - 1];
      
      if (last && window.start <= last.end + 50) {
        // Merge windows
        last.end = Math.max(last.end, window.end);
        last.score += window.score;
      } else {
        merged.push({ ...window });
      }
    }
    
    // Calculate density score and line numbers
    return merged.map(window => {
      const snippet = content.substring(window.start, window.end);
      const windowLength = window.end - window.start;
      const score = window.score / Math.max(windowLength, 1);
      
      // Calculate line numbers
      const contentBeforeWindow = content.substring(0, window.start);
      const startLine = (contentBeforeWindow.match(/\n/g) || []).length + 1;
      
      const windowContent = content.substring(window.start, window.end);
      const linesInWindow = (windowContent.match(/\n/g) || []).length;
      const endLine = startLine + linesInWindow;
      
      return {
        file: window.file,
        snippet,
        start: window.start,
        end: window.end,
        startLine,
        endLine,
        score
      };
    });
  }
}
