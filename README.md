# Recreate Missing Library Styles

A Figma plugin that automatically recreates missing library styles as local styles. This is useful when you have a Figma file that references styles from libraries you no longer have access to.

## What it does

The plugin walks through your Figma document and:

1. **Identifies missing library styles** - Finds style references that can't be resolved (from libraries you no longer have access to)
2. **Recreates them locally** - Creates new local styles with the same visual properties as the original
3. **Replaces references** - Updates all nodes to use the newly created local styles
4. **Avoids duplicates** - Uses intelligent deduplication to prevent creating multiple identical styles
5. **Provides feedback** - Shows you exactly what was processed and recreated

## Features

- **Multiple scope options**: Process current selection, current page, or entire document
- **Smart deduplication**: Avoids creating duplicate styles with identical properties
- **Comprehensive style support**: Handles fill styles, stroke styles, text styles, and effect styles
- **Progress tracking**: Real-time feedback on processing status
- **Detailed statistics**: See exactly how many nodes were processed and styles recreated

## How to use

1. **Install the plugin** in Figma from the Community or by importing the manifest
2. **Open your Figma file** that has missing library styles
3. **Run the plugin** from Plugins → Development → Recreate Missing Library Styles
4. **Choose your scope**:
   - **Current selection**: Process only selected elements (or current page if nothing is selected)
   - **Entire document**: Process all pages in the document
5. **Click "Recreate Styles"** and wait for processing to complete
6. **Review the results** - The plugin will show you statistics about what was processed

## Development

### Prerequisites

- Node.js (which includes NPM)
- TypeScript

### Setup

1. Clone this repository
2. Install dependencies:
   ```bash
   npm install
   ```
3. Build the plugin:
   ```bash
   npm run build
   ```
4. Import the plugin in Figma:
   - Go to `Figma` → `Plugins` → `Development` → `Import plugin from manifest...`
   - Select this folder

### Development workflow

1. Make changes to `code.ts` or `ui.html`
2. Run the build command:
   ```bash
   npm run build
   ```
3. Reload the plugin in Figma

### Available scripts

- `npm run build` - Compile TypeScript to JavaScript
- `npm run watch` - Watch for changes and rebuild automatically
- `npm run lint` - Run ESLint
- `npm run lint:fix` - Run ESLint and fix issues automatically

## Technical details

The plugin works by:

1. **Walking the document tree** recursively through all nodes
2. **Checking style references** for each node (fillStyleId, strokeStyleId, textStyleId, effectStyleId)
3. **Testing style resolution** using `figma.getStyleById()` to see if the style exists
4. **Extracting visual properties** from nodes that have unresolved style references
5. **Creating local styles** with the same properties and meaningful names
6. **Updating node references** to point to the newly created local styles
7. **Deduplicating** by creating a hash of style properties to avoid recreating identical styles

## Limitations

- **Style names**: Since the original style names from missing libraries aren't accessible, the plugin generates descriptive names like "Recreated Fill [ID]"
- **Mixed values**: When text nodes have mixed formatting, the plugin handles this gracefully by only setting properties that aren't mixed
- **Complex styles**: Some very complex styles with advanced features might not be perfectly recreated

## Contributing

Feel free to submit issues and pull requests to improve the plugin!