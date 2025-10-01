// This plugin recreates missing library styles as local styles
// It walks through the document and finds styles that reference libraries
// that are no longer accessible, then recreates them locally

interface StyleInfo {
  id: string;
  name: string;
  type: 'PAINT' | 'TEXT' | 'EFFECT';
  properties: any;
}

interface ProcessingStats {
  nodesProcessed: number;
  stylesRecreated: number;
  duplicatesAvoided: number;
}

// Cache for created styles to avoid duplicates
const createdStyles = new Map<string, string>(); // hash -> styleId
// Cache to track original style IDs we've already processed
const processedOriginalStyles = new Map<string, string>(); // originalStyleId -> newStyleId

// Debug logging - set to false for production
const DEBUG_LOGGING = false;

function debugLog(message: string, ...args: any[]) {
  if (DEBUG_LOGGING) {
    console.log(message, ...args);
  }
}

figma.showUI(__html__, { width: 400, height: 300 });

figma.ui.onmessage = async (msg: { type: string; scope?: string }) => {
  if (msg.type === 'recreate-styles') {
    const scope = msg.scope || 'selection';
    debugLog('Starting style recreation with scope:', scope);
    try {
      await recreateMissingStyles(scope);
    } catch (error) {
      console.error('Error during style recreation:', error);
      figma.ui.postMessage({
        type: 'processing-error',
        error: error instanceof Error ? error.message : String(error)
      });
    }
  } else if (msg.type === 'cancel') {
    figma.closePlugin();
  }
};

async function recreateMissingStyles(scope: string) {
  // Don't clear caches - we want to persist across sessions for true deduplication
  
  const stats: ProcessingStats = {
    nodesProcessed: 0,
    stylesRecreated: 0,
    duplicatesAvoided: 0
  };

  debugLog('Processing scope:', scope);
  debugLog(`Current cache state: ${createdStyles.size} property hashes, ${processedOriginalStyles.size} original IDs`);

  // Get nodes to process
  if (scope === 'document') {
    // Process all pages in the document
    console.log('Processing entire document...');
    for (const page of figma.root.children) {
      if (page.type === 'PAGE') {
        console.log(`Processing page: ${page.name}`);
        for (const node of page.children) {
          await processNodeRecursively(node, stats);
        }
      }
    }
  } else if (scope === 'selection' && figma.currentPage.selection.length > 0) {
    // Process current selection
    console.log(`Processing selection of ${figma.currentPage.selection.length} items`);
    for (const node of figma.currentPage.selection) {
      await processNodeRecursively(node, stats);
    }
  } else {
    // Process current page
    console.log(`Processing current page: ${figma.currentPage.name}`);
    for (const node of figma.currentPage.children) {
      await processNodeRecursively(node, stats);
    }
  }

  console.log('Processing complete. Stats:', stats);

  // Also log to help user understand what happened
  if (stats.stylesRecreated > 0) {
    console.log(`✅ Success! Created ${stats.stylesRecreated} new local styles. Check the Styles panel in Figma.`);
    // Send a notification to the user
    figma.notify(`✅ Created ${stats.stylesRecreated} local styles from external libraries`, { timeout: 3000 });
  } else {
    console.log('ℹ️ No external library styles found in the selected scope.');
    figma.notify('ℹ️ No external library styles found to recreate', { timeout: 2000 });
  }

  // Send completion message to UI
  figma.ui.postMessage({
    type: 'processing-complete',
    stats: stats
  });
}

async function processNodeRecursively(node: SceneNode, stats: ProcessingStats) {
  stats.nodesProcessed++;

  // Process current node's styles
  await processNodeStyles(node, stats);

  // Process children if the node has them
  if ('children' in node) {
    // Process children in batches to avoid blocking the UI for too long
    const children = Array.from(node.children);
    for (let i = 0; i < children.length; i++) {
      await processNodeRecursively(children[i], stats);
      
      // Yield control every 50 nodes to keep UI responsive
      if (stats.nodesProcessed % 50 === 0) {
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }
  }
}

async function processNodeStyles(node: SceneNode, stats: ProcessingStats) {
  console.log(`Processing node: ${node.name || node.type}`);
  
  // Check fill styles
  if ('fillStyleId' in node && node.fillStyleId && typeof node.fillStyleId === 'string' && node.fillStyleId !== '') {
    console.log(`Node has fillStyleId: ${node.fillStyleId}`);
    try {
      const style = await figma.getStyleByIdAsync(node.fillStyleId);
      console.log(`Fill style lookup result:`, style ? `Found: ${style.name}` : 'NOT FOUND (missing library style)');
      
      if (!style) {
        console.log(`Found missing fill style: ${node.fillStyleId} on node: ${node.name || node.type}`);
        if ('fills' in node && node.fills && node.fills !== figma.mixed) {
          // Try to get the original style name from the node's bound variables or description
          const originalStyleName = await getOriginalStyleName(node, 'fill', node.fillStyleId);
          const newStyleId = await recreatePaintStyle(node.fills, 'fill', node.fillStyleId, stats, originalStyleName || undefined);
          if (newStyleId) {
            await node.setFillStyleIdAsync(newStyleId);
            stats.stylesRecreated++;
            console.log(`Recreated fill style: ${newStyleId} with name: ${originalStyleName || 'Unknown'}`);
          }
        }
      } else if (style && await isExternalLibraryStyle(style)) {
        // Style exists but is from an external library - recreate it locally
        console.log(`Found external library fill style: ${style.name} (${node.fillStyleId}) on node: ${node.name || node.type}`);
        if ('fills' in node && node.fills && node.fills !== figma.mixed) {
          const newStyleId = await recreatePaintStyle(node.fills, 'fill', node.fillStyleId, stats, style.name);
          if (newStyleId) {
            console.log(`About to set fill style ID ${newStyleId} on node type: ${node.type}`);
            if ('setFillStyleIdAsync' in node) {
              await node.setFillStyleIdAsync(newStyleId);
              stats.stylesRecreated++;
              console.log(`Recreated external fill style: ${newStyleId} with name: ${style.name}`);
            } else {
              console.log(`Node type ${(node as any).type} does not support setFillStyleIdAsync`);
            }
          }
        }
      }
    } catch (error) {
      console.log(`Error checking fill style ${node.fillStyleId}:`, error);
      // If there's an error accessing the style, it might be missing
      if ('fills' in node && node.fills && node.fills !== figma.mixed) {
        const originalStyleName = await getOriginalStyleName(node, 'fill', node.fillStyleId);
        const newStyleId = await recreatePaintStyle(node.fills, 'fill', node.fillStyleId, stats, originalStyleName || undefined);
        if (newStyleId) {
          await node.setFillStyleIdAsync(newStyleId);
          stats.stylesRecreated++;
          console.log(`Recreated fill style after error: ${newStyleId} with name: ${originalStyleName || 'Unknown'}`);
        }
      }
    }
  }

  // Check stroke styles
  if ('strokeStyleId' in node && node.strokeStyleId && typeof node.strokeStyleId === 'string' && node.strokeStyleId !== '') {
    const style = await figma.getStyleByIdAsync(node.strokeStyleId);
    if (!style) {
      console.log(`Found missing stroke style: ${node.strokeStyleId} on node: ${node.name || node.type}`);
      if ('strokes' in node && node.strokes && Array.isArray(node.strokes)) {
        const originalStyleName = await getOriginalStyleName(node, 'stroke', node.strokeStyleId);
        const newStyleId = await recreatePaintStyle(node.strokes, 'stroke', node.strokeStyleId, stats, originalStyleName || undefined);
        if (newStyleId) {
          await node.setStrokeStyleIdAsync(newStyleId);
          stats.stylesRecreated++;
          console.log(`Recreated stroke style: ${newStyleId} with name: ${originalStyleName || 'Unknown'}`);
        }
      }
    } else if (style && await isExternalLibraryStyle(style)) {
      console.log(`Found external library stroke style: ${style.name} (${node.strokeStyleId}) on node: ${node.name || node.type}`);
      if ('strokes' in node && node.strokes && Array.isArray(node.strokes)) {
        const newStyleId = await recreatePaintStyle(node.strokes, 'stroke', node.strokeStyleId, stats, style.name);
        if (newStyleId) {
          await node.setStrokeStyleIdAsync(newStyleId);
          stats.stylesRecreated++;
          console.log(`Recreated external stroke style: ${newStyleId} with name: ${style.name}`);
        }
      }
    }
  }

  // Check text styles
  if ('textStyleId' in node && node.textStyleId && typeof node.textStyleId === 'string' && node.textStyleId !== '') {
    console.log(`Node has textStyleId: ${node.textStyleId}`);
    try {
      const style = await figma.getStyleByIdAsync(node.textStyleId);
      console.log(`Text style lookup result:`, style ? `Found: ${style.name}` : 'NOT FOUND (missing library style)');
      
      if (!style) {
        console.log(`Found missing text style: ${node.textStyleId} on node: ${node.name || node.type}`);
        if (node.type === 'TEXT') {
          const originalStyleName = await getOriginalStyleName(node, 'text', node.textStyleId);
          const newStyleId = await recreateTextStyle(node, node.textStyleId, stats, originalStyleName || undefined);
          if (newStyleId) {
            await node.setTextStyleIdAsync(newStyleId);
            stats.stylesRecreated++;
            console.log(`Recreated text style: ${newStyleId} with name: ${originalStyleName || 'Unknown'}`);
          }
        }
      } else if (style && await isExternalLibraryStyle(style)) {
        // Style exists but is from an external library - recreate it locally
        console.log(`Found external library text style: ${style.name} (${node.textStyleId}) on node: ${node.name || node.type}`);
        if (node.type === 'TEXT') {
          const newStyleId = await recreateTextStyle(node, node.textStyleId, stats, style.name);
          if (newStyleId) {
            await node.setTextStyleIdAsync(newStyleId);
            stats.stylesRecreated++;
            console.log(`Recreated external text style: ${newStyleId} with name: ${style.name}`);
          }
        }
      }
    } catch (error) {
      console.log(`Error checking text style ${node.textStyleId}:`, error);
      // If there's an error accessing the style, it might be missing
      if (node.type === 'TEXT') {
        const originalStyleName = await getOriginalStyleName(node, 'text', node.textStyleId);
        const newStyleId = await recreateTextStyle(node, node.textStyleId, stats, originalStyleName || undefined);
        if (newStyleId) {
          await node.setTextStyleIdAsync(newStyleId);
          stats.stylesRecreated++;
          console.log(`Recreated text style after error: ${newStyleId} with name: ${originalStyleName || 'Unknown'}`);
        }
      }
    }
  }

  // Check effect styles
  if ('effectStyleId' in node && node.effectStyleId && typeof node.effectStyleId === 'string' && node.effectStyleId !== '') {
    const style = await figma.getStyleByIdAsync(node.effectStyleId);
    if (!style) {
      console.log(`Found missing effect style: ${node.effectStyleId} on node: ${node.name || node.type}`);
      if ('effects' in node && node.effects && Array.isArray(node.effects)) {
        const originalStyleName = await getOriginalStyleName(node, 'effect', node.effectStyleId);
        const newStyleId = await recreateEffectStyle(node.effects, node.effectStyleId, stats, originalStyleName || undefined);
        if (newStyleId) {
          await node.setEffectStyleIdAsync(newStyleId);
          stats.stylesRecreated++;
          console.log(`Recreated effect style: ${newStyleId} with name: ${originalStyleName || 'Unknown'}`);
        }
      }
    } else if (style && await isExternalLibraryStyle(style)) {
      console.log(`Found external library effect style: ${style.name} (${node.effectStyleId}) on node: ${node.name || node.type}`);
      if ('effects' in node && node.effects && Array.isArray(node.effects)) {
        const newStyleId = await recreateEffectStyle(node.effects, node.effectStyleId, stats, style.name);
        if (newStyleId) {
          await node.setEffectStyleIdAsync(newStyleId);
          stats.stylesRecreated++;
          console.log(`Recreated external effect style: ${newStyleId} with name: ${style.name}`);
        }
      }
    }
  }
}

// Cache for style names we've already looked up
const styleNameCache = new Map<string, string>();

async function isExternalLibraryStyle(style: BaseStyle): Promise<boolean> {
  // Check if the style is from an external library (not local)
  // External library styles will have a different key structure
  try {
    // Get all local styles to compare using async methods
    const localPaintStyles = await figma.getLocalPaintStylesAsync();
    const localTextStyles = await figma.getLocalTextStylesAsync();
    const localEffectStyles = await figma.getLocalEffectStylesAsync();
    
    const allLocalStyles = [...localPaintStyles, ...localTextStyles, ...localEffectStyles];
    
    // If the style is not in our local styles, it's from an external library
    const isLocal = allLocalStyles.some(localStyle => localStyle.id === style.id);
    
    return !isLocal;
  } catch (error) {
    console.log('Error checking if style is external:', error);
    return false;
  }
}

async function findExistingLocalStyleByNameAndProperties(name: string, type: 'paint' | 'text' | 'effect', properties: any): Promise<string | null> {
  try {
    let localStyles: BaseStyle[] = [];
    
    if (type === 'paint') {
      localStyles = await figma.getLocalPaintStylesAsync();
    } else if (type === 'text') {
      localStyles = await figma.getLocalTextStylesAsync();
    } else if (type === 'effect') {
      localStyles = await figma.getLocalEffectStylesAsync();
    }
    
    // Find a style with the same name
    const matchingStyle = localStyles.find(style => style.name === name);
    
    if (matchingStyle) {
      // TODO: Could add property comparison here for extra validation
      console.log(`Found existing local style with name: ${name} (${matchingStyle.id})`);
      return matchingStyle.id;
    }
    
    return null;
  } catch (error) {
    console.log('Error finding existing local style:', error);
    return null;
  }
}

async function getOriginalStyleName(node: SceneNode, styleType: string, styleId: string): Promise<string | null> {
  // Check cache first
  if (styleNameCache.has(styleId)) {
    return styleNameCache.get(styleId)!;
  }
  
  let styleName: string | null = null;
  
  // The key insight: when a library style is missing, Figma still retains some information
  // about the original style. We need to try different approaches to access this.
  
  try {
    // Method 1: Try to get the style using the regular API first, but catch any errors
    // that might give us more information
    const style = await figma.getStyleByIdAsync(styleId).catch(error => {
      console.log(`Style access error for ${styleId}:`, error);
      // Sometimes the error message contains the original style name
      if (error.message && typeof error.message === 'string') {
        const nameMatch = error.message.match(/style\s+["']([^"']+)["']/i);
        if (nameMatch) {
          return { name: nameMatch[1] };
        }
      }
      return null;
    });
    
    if (style && style.name) {
      styleName = style.name;
    }
  } catch (error) {
    console.log('Error in style lookup:', error);
  }
  
  // Method 2: Try to access the style through the importedStyleReferences
  // This might contain information about missing library styles
  if (!styleName) {
    try {
      // Check if there are any imported style references that might help
      const allStyles = [...figma.getLocalPaintStyles(), ...figma.getLocalTextStyles(), ...figma.getLocalEffectStyles()];
      
      // Look for any style that might be related or have similar properties
      for (const localStyle of allStyles) {
        if (localStyle.id === styleId) {
          styleName = localStyle.name;
          break;
        }
      }
    } catch (error) {
      console.log('Error checking local styles:', error);
    }
  }
  
  // Method 3: For text nodes, try to extract from the node's styling information
  if (!styleName && styleType === 'text' && node.type === 'TEXT') {
    // Check if the text node has any metadata that might contain the style name
    try {
      // Sometimes the style name is preserved in the node's internal data
      // This is a heuristic approach based on common naming patterns
      const nodeData = JSON.stringify(node);
      const nameMatches = nodeData.match(/["']([^"']*(?:Text|Heading|Body|Caption|Title)[^"']*)["']/gi);
      if (nameMatches && nameMatches.length > 0) {
        // Take the first match that looks like a style name
        styleName = nameMatches[0].replace(/["']/g, '');
      }
    } catch (error) {
      console.log('Error extracting from node data:', error);
    }
  }
  
  // Method 4: Check the node's description or name for style information
  if (!styleName) {
    if ('description' in node && node.description) {
      const descMatch = node.description.match(/style:\s*([^,\n]+)/i);
      if (descMatch) {
        styleName = descMatch[1].trim();
      }
    }
    
    if (!styleName && node.name) {
      // Look for style-like patterns in the node name
      const nameMatch = node.name.match(/\[([^\]]+)\]/);
      if (nameMatch) {
        styleName = nameMatch[1];
      }
    }
  }
  
  // Fallback: Use a descriptive name based on the style ID
  if (!styleName) {
    const shortId = styleId.slice(-8);
    styleName = `${styleType.charAt(0).toUpperCase() + styleType.slice(1)} ${shortId}`;
  }
  
  console.log(`Resolved style name for ${styleId}: ${styleName}`);
  
  // Cache the result
  styleNameCache.set(styleId, styleName);
  return styleName;
}

async function findSimilarStyles(node: SceneNode, styleType: string): Promise<any[]> {
  // This is a simplified version - in a real implementation you might want to
  // search through existing local styles to find naming patterns
  return [];
}

function generateNameFromPattern(existingStyles: any[], node: SceneNode, styleType: string): string | null {
  // This would analyze existing style names to determine naming patterns
  // For now, return null to fall back to other methods
  return null;
}

function getSemanticColorName(color: RGB): string {
  const r = Math.round(color.r * 255);
  const g = Math.round(color.g * 255);
  const b = Math.round(color.b * 255);
  
  // Define common color names
  if (r === 255 && g === 255 && b === 255) return 'White';
  if (r === 0 && g === 0 && b === 0) return 'Black';
  if (r > 200 && g < 100 && b < 100) return 'Red';
  if (r < 100 && g > 200 && b < 100) return 'Green';
  if (r < 100 && g < 100 && b > 200) return 'Blue';
  if (r > 200 && g > 200 && b < 100) return 'Yellow';
  if (r > 200 && g < 100 && b > 200) return 'Magenta';
  if (r < 100 && g > 200 && b > 200) return 'Cyan';
  if (r > 150 && g > 150 && b > 150) return 'Light Gray';
  if (r < 100 && g < 100 && b < 100) return 'Dark Gray';
  if (r > 100 && g < 150 && b < 100) return 'Brown';
  if (r > 200 && g > 100 && b < 100) return 'Orange';
  if (r > 150 && g < 200 && b > 150) return 'Purple';
  
  // Default to RGB values for unrecognized colors
  return `RGB(${r}, ${g}, ${b})`;
}

async function recreatePaintStyle(paints: readonly Paint[], type: 'fill' | 'stroke', originalId: string, stats?: ProcessingStats, originalName?: string): Promise<string | null> {
  const styleName = originalName || generateStyleName(type, originalId);
  
  // First check if we've already processed this exact original style ID
  if (processedOriginalStyles.has(originalId)) {
    if (stats) stats.duplicatesAvoided++;
    console.log(`Using existing recreated style for original ID: ${originalId}`);
    return processedOriginalStyles.get(originalId)!;
  }
  
  // Check if a local style with this name already exists
  const existingLocalStyleId = await findExistingLocalStyleByNameAndProperties(styleName, 'paint', paints);
  if (existingLocalStyleId) {
    if (stats) stats.duplicatesAvoided++;
    // Cache this mapping for future use
    processedOriginalStyles.set(originalId, existingLocalStyleId);
    console.log(`Using existing local style: ${styleName} (${existingLocalStyleId}) for original: ${originalId}`);
    return existingLocalStyleId;
  }
  
  // Create a hash of the paint properties for additional deduplication
  const paintHash = createPaintHash(paints, type, originalName);
  
  // Check if we've already created this style by properties in this session
  if (createdStyles.has(paintHash)) {
    if (stats) stats.duplicatesAvoided++;
    const existingStyleId = createdStyles.get(paintHash)!;
    // Also cache this original ID to the same recreated style
    processedOriginalStyles.set(originalId, existingStyleId);
    console.log(`Using existing style with same properties for original ID: ${originalId}`);
    return existingStyleId;
  }

  // Create new paint style
  const paintStyle = figma.createPaintStyle();
  paintStyle.name = styleName;
  paintStyle.paints = [...paints];

  // Cache the created style by both hash and original ID
  createdStyles.set(paintHash, paintStyle.id);
  processedOriginalStyles.set(originalId, paintStyle.id);
  
  console.log(`Created new ${type} style: ${paintStyle.name} (${paintStyle.id}) for original: ${originalId}`);
  
  return paintStyle.id;
}

async function recreateTextStyle(textNode: TextNode, originalId: string, stats?: ProcessingStats, originalName?: string): Promise<string | null> {
  const styleName = originalName || generateStyleName('text', originalId);
  
  // Load the font first if it's not mixed - do this early to avoid errors later
  if (textNode.fontName !== figma.mixed) {
    try {
      await figma.loadFontAsync(textNode.fontName as FontName);
      console.log(`Loaded font: ${(textNode.fontName as FontName).family} ${(textNode.fontName as FontName).style}`);
    } catch (fontError) {
      console.log(`Failed to load font: ${fontError}`);
      // Continue anyway - the style creation might still work with a fallback font
    }
  }
  
  // First check if we've already processed this exact original style ID
  if (processedOriginalStyles.has(originalId)) {
    if (stats) stats.duplicatesAvoided++;
    console.log(`Using existing recreated text style for original ID: ${originalId}`);
    return processedOriginalStyles.get(originalId)!;
  }
  
  // Check if a local style with this name already exists
  const existingLocalStyleId = await findExistingLocalStyleByNameAndProperties(styleName, 'text', textNode);
  if (existingLocalStyleId) {
    if (stats) stats.duplicatesAvoided++;
    // Cache this mapping for future use
    processedOriginalStyles.set(originalId, existingLocalStyleId);
    console.log(`Using existing local text style: ${styleName} (${existingLocalStyleId}) for original: ${originalId}`);
    return existingLocalStyleId;
  }
  
  // Create a hash of the text properties for additional deduplication
  const textHash = createTextHash(textNode, originalName);
  
  // Check if we've already created this style by properties in this session
  if (createdStyles.has(textHash)) {
    if (stats) stats.duplicatesAvoided++;
    const existingStyleId = createdStyles.get(textHash)!;
    // Also cache this original ID to the same recreated style
    processedOriginalStyles.set(originalId, existingStyleId);
    console.log(`Using existing text style with same properties for original ID: ${originalId}`);
    return existingStyleId;
  }

  // Create new text style
  const textStyle = figma.createTextStyle();
  textStyle.name = styleName;
  
  // Copy text properties, handling mixed values
  if (typeof textNode.fontSize === 'number') {
    textStyle.fontSize = textNode.fontSize;
  }
  
  if (textNode.fontName !== figma.mixed) {
    textStyle.fontName = textNode.fontName as FontName;
  }
  
  if (textNode.lineHeight !== figma.mixed) {
    textStyle.lineHeight = textNode.lineHeight;
  }
  
  if (textNode.letterSpacing !== figma.mixed) {
    textStyle.letterSpacing = textNode.letterSpacing;
  }
  
  if (typeof textNode.paragraphSpacing === 'number') {
    textStyle.paragraphSpacing = textNode.paragraphSpacing;
  }
  
  if (typeof textNode.paragraphIndent === 'number') {
    textStyle.paragraphIndent = textNode.paragraphIndent;
  }
  
  if (textNode.textCase !== figma.mixed) {
    textStyle.textCase = textNode.textCase;
  }
  
  if (textNode.textDecoration !== figma.mixed) {
    textStyle.textDecoration = textNode.textDecoration;
  }

  // Cache the created style by both hash and original ID
  createdStyles.set(textHash, textStyle.id);
  processedOriginalStyles.set(originalId, textStyle.id);
  
  console.log(`Created new text style: ${textStyle.name} (${textStyle.id}) for original: ${originalId}`);
  
  return textStyle.id;
}

async function recreateEffectStyle(effects: readonly Effect[], originalId: string, stats?: ProcessingStats, originalName?: string): Promise<string | null> {
  const styleName = originalName || generateStyleName('effect', originalId);
  
  // First check if we've already processed this exact original style ID
  if (processedOriginalStyles.has(originalId)) {
    if (stats) stats.duplicatesAvoided++;
    console.log(`Using existing recreated effect style for original ID: ${originalId}`);
    return processedOriginalStyles.get(originalId)!;
  }
  
  // Check if a local style with this name already exists
  const existingLocalStyleId = await findExistingLocalStyleByNameAndProperties(styleName, 'effect', effects);
  if (existingLocalStyleId) {
    if (stats) stats.duplicatesAvoided++;
    // Cache this mapping for future use
    processedOriginalStyles.set(originalId, existingLocalStyleId);
    console.log(`Using existing local effect style: ${styleName} (${existingLocalStyleId}) for original: ${originalId}`);
    return existingLocalStyleId;
  }
  
  // Create a hash of the effect properties for additional deduplication
  const effectHash = createEffectHash(effects, originalName);
  
  // Check if we've already created this style by properties in this session
  if (createdStyles.has(effectHash)) {
    if (stats) stats.duplicatesAvoided++;
    const existingStyleId = createdStyles.get(effectHash)!;
    // Also cache this original ID to the same recreated style
    processedOriginalStyles.set(originalId, existingStyleId);
    console.log(`Using existing effect style with same properties for original ID: ${originalId}`);
    return existingStyleId;
  }

  // Create new effect style
  const effectStyle = figma.createEffectStyle();
  effectStyle.name = styleName;
  effectStyle.effects = [...effects];

  // Cache the created style by both hash and original ID
  createdStyles.set(effectHash, effectStyle.id);
  processedOriginalStyles.set(originalId, effectStyle.id);
  
  console.log(`Created new effect style: ${effectStyle.name} (${effectStyle.id}) for original: ${originalId}`);
  
  return effectStyle.id;
}

function createPaintHash(paints: readonly Paint[], type: string, originalName?: string): string {
  return `${type}-${originalName || 'unnamed'}-${JSON.stringify(paints)}`;
}

function createTextHash(textNode: TextNode, originalName?: string): string {
  const fontSize = typeof textNode.fontSize === 'number' ? textNode.fontSize : 'mixed';
  const fontName = textNode.fontName !== figma.mixed ? JSON.stringify(textNode.fontName) : 'mixed';
  const lineHeight = textNode.lineHeight !== figma.mixed ? String(textNode.lineHeight) : 'mixed';
  const letterSpacing = textNode.letterSpacing !== figma.mixed ? String(textNode.letterSpacing) : 'mixed';
  
  return `text-${originalName || 'unnamed'}-${fontSize}-${fontName}-${lineHeight}-${letterSpacing}`;
}

function createEffectHash(effects: readonly Effect[], originalName?: string): string {
  return `effect-${originalName || 'unnamed'}-${JSON.stringify(effects)}`;
}

function generateStyleName(type: string, originalId: string): string {
  const timestamp = new Date().toISOString().slice(0, 19).replace(/:/g, '-');
  
  // Try to extract meaningful name from the original ID if possible
  // This is a fallback since we can't access the original style name
  const shortId = originalId.slice(-8);
  
  switch (type) {
    case 'fill':
      return `Recreated Fill ${shortId}`;
    case 'stroke':
      return `Recreated Stroke ${shortId}`;
    case 'text':
      return `Recreated Text ${shortId}`;
    case 'effect':
      return `Recreated Effect ${shortId}`;
    default:
      return `Recreated Style ${shortId}`;
  }
}
