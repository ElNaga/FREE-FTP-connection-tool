# App Icon Setup

## Icon Design

The app icon (`icon.svg`) features:
- **Two folders**: Local (gray/white) and Remote (orange/yellow)
- **Git branch symbol** on the local folder
- **Cloud/server symbol** on the remote folder  
- **Sync arrows** (green upload, blue download) between them
- **Blue gradient background** matching the app theme

## Converting to PNG

To use the icon with electron-builder, convert the SVG to PNG:

### Option 1: Use the conversion script
```bash
./convert-icon.sh
```

This requires ImageMagick or Inkscape:
- **ImageMagick**: `brew install imagemagick`
- **Inkscape**: `brew install --cask inkscape`

### Option 2: Online converter
1. Open `icon.svg` in a browser or online SVG editor
2. Export/save as PNG at 512x512 pixels
3. Save as `icon.png` in the project root

### Option 3: Using macOS Preview
1. Open `icon.svg` in Preview
2. File → Export
3. Format: PNG
4. Size: 512x512 pixels
5. Save as `icon.png`

## Build Configuration

The icon is configured in `package.json`:
```json
"mac": {
  "icon": "icon.png"
}
```

When you run `npm run dist`, electron-builder will:
- Use `icon.png` for the app bundle
- Automatically create `.icns` format for macOS
- Include it in the DMG and app bundle

## Icon Sizes

For best quality, electron-builder will use:
- 512x512 for the main icon
- Automatically generates all required sizes for macOS

