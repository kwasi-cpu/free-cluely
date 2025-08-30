// src/overlayHover.ts
console.log("[overlay] overlayHover.ts script loaded");
console.log("[overlay] Script execution started");
// Simple test to see if script is running
document.addEventListener('DOMContentLoaded', () => {
  console.log("[overlay] DOM Content Loaded event fired");
});

// Test overlay API availability
console.log("[overlay] Testing overlay API:");
console.log("  window.overlay:", window.overlay);
console.log("  window.overlay?.enableClick:", window.overlay?.enableClick);
console.log("  window.overlay?.disableClick:", window.overlay?.disableClick);

function setupOverlayHover(selector: string) {
  const panel = document.querySelector(selector) as HTMLElement | null;
  if (!panel) {
    console.warn("[overlay] panel not found for selector:", selector);
    return;
  }

  let leaveTimer: number | null = null;

  const enable = () => {
    console.log("[overlay] mouseenter - enabling clicks");
    if (leaveTimer) { 
      window.clearTimeout(leaveTimer); 
      leaveTimer = null; 
    }
    try { 
      window.overlay?.enableClick?.(); 
    } catch (e) {
      console.warn("[overlay] failed to enable click:", e);
    }
  };

  const disable = () => {
    console.log("[overlay] mouseleave - disabling clicks (debounced)");
    // small debounce to avoid rapid flicker on tight hover edges
    leaveTimer = window.setTimeout(() => {
      try { 
        window.overlay?.disableClick?.(); 
        console.log("[overlay] debounced disable executed");
      } catch (e) {
        console.warn("[overlay] failed to disable click:", e);
      }
      leaveTimer = null;
    }, 120);
  };

  panel.addEventListener("mouseenter", enable);
  panel.addEventListener("mouseleave", disable);

  // start in pass-through (renderer side safety; main also sets this)
  try { 
    window.overlay?.disableClick?.(); 
  } catch (e) {
    console.warn("[overlay] failed to set initial pass-through:", e);
  }

  console.log("[overlay] hover handlers wired to", selector, "panel found:", !!panel);

  // Return cleanup function
  return () => {
    if (leaveTimer) {
      window.clearTimeout(leaveTimer);
      leaveTimer = null;
    }
    panel.removeEventListener("mouseenter", enable);
    panel.removeEventListener("mouseleave", disable);
  };
}

// Setup overlay hover for the main container
// The main container div in App.tsx is the root of the visible panel
let cleanup: (() => void) | null | undefined = null;

const setupOverlayWhenReady = () => {
  console.log("[overlay] setupOverlayWhenReady called");
  
  // Test DOM selectors
  console.log("[overlay] Testing DOM selectors:");
  const selectors = [
    "#root > div",           // Main container div
    "#root",                 // Root element
    "[data-overlay-panel]",  // Custom attribute (if we add one)
    ".liquid-glass",         // Glass panel class
    ".glass-panel"           // Alternative glass panel class
  ];
  
  selectors.forEach(selector => {
    const element = document.querySelector(selector);
    console.log(`  ${selector}:`, element);
  });
  
  let panel: HTMLElement | null = null;
  let usedSelector = "";
  
  for (const selector of selectors) {
    panel = document.querySelector(selector) as HTMLElement | null;
    if (panel) {
      usedSelector = selector;
      break;
    }
  }
  
  if (panel) {
    console.log("[overlay] found panel with selector:", usedSelector);
    // Clean up previous handlers if they exist
    if (cleanup) {
      cleanup();
    }
    // Setup new handlers
    cleanup = setupOverlayHover(usedSelector);
  } else {
    console.log("[overlay] no panel found, retrying in 100ms...");
    // If not ready yet, try again in a bit
    setTimeout(setupOverlayWhenReady, 100);
  }
};

// Start the setup process
setupOverlayWhenReady();

// Test manual overlay API call after a delay
setTimeout(() => {
  console.log("[overlay] Testing manual overlay API call:");
  try {
    console.log("  Calling window.overlay?.enableClick()...");
    window.overlay?.enableClick?.();
    console.log("  enableClick() called successfully");
    
    setTimeout(() => {
      console.log("  Calling window.overlay?.disableClick()...");
      window.overlay?.disableClick?.();
      console.log("  disableClick() called successfully");
    }, 1000);
  } catch (e) {
    console.error("[overlay] Manual API test failed:", e);
  }
}, 2000);

// Handle React hot reloading by re-setting up when the page changes
if ((module as any).hot) {
  (module as any).hot.accept(() => {
    // Re-setup overlay when hot reloading
    setTimeout(setupOverlayWhenReady, 100);
  });
}

export { setupOverlayHover };
