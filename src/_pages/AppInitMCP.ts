import React, { useEffect } from 'react';

/**
 * Helper component that auto-starts MCP when enabled
 * Reads localStorage on mount and configures MCP if enabled
 */
const AppInitMCP: React.FC = () => {
  useEffect(() => {
    try {
      // Read MCP settings from localStorage
      const mcpEnabled = localStorage.getItem('mcp:enabled') === 'true';
      const mcpRoot = localStorage.getItem('mcp:root');
      
      // Configure MCP if enabled and root path is set
      if (mcpEnabled && mcpRoot) {
        console.log('[MCP] Auto-starting with root:', mcpRoot);
        window.electronAPI?.mcpSetConfig({
          enabled: true,
          root: mcpRoot
        }).catch((err: unknown) => {
          console.error('[MCP] Failed to auto-start:', err);
        });
      }
    } catch (error) {
      console.error('[MCP] Error during auto-start:', error);
    }
  }, []); // Run once on mount
  
  // No UI to render
  return null;
};

export default AppInitMCP;
