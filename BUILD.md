# Building FTP Sync Tool

## Prerequisites

1. **Node.js** (v16 or higher)
2. **npm** (comes with Node.js)
3. **Platform-specific tools:**
   - **macOS**: No additional tools needed
   - **Windows**: Requires building on Windows (or use WSL)

## Build Commands

### Build for macOS
```bash
npm run dist:mac
```
This creates:
- `dist/mac/FTP Sync Tool-<version>.dmg` - Installer disk image
- `dist/mac/FTP Sync Tool-<version>-mac.zip` - Portable app bundle

### Build for Windows
```bash
npm run dist:win
```
**⚠️ Important**: Building Windows on macOS uses Wine and may fail. For best results:
- Build Windows apps on a Windows machine
- Or use GitHub Actions/CI for cross-platform builds

This creates:
- `dist/win/FTP Sync Tool <version>.exe` - Portable executable

### Build for Both Platforms
```bash
npm run dist:all
```
**Note**: On macOS, this only builds for macOS. Windows builds should be done on Windows.

## Building on Different Platforms

### Building Windows EXE on macOS
**Note**: You cannot build Windows executables directly on macOS. You have two options:

1. **Use a Windows machine or VM**
   - Install Node.js and npm on Windows
   - Clone the repository
   - Run `npm install` then `npm run dist:win`

2. **Use GitHub Actions** (recommended)
   - Set up a GitHub Actions workflow to build on Windows
   - Push code to GitHub, Actions will build automatically

### Building macOS DMG on Windows
**Not possible** - macOS builds require macOS due to code signing and notarization requirements.

## Build Output Locations

- **macOS**: `dist/mac/`
- **Windows**: `dist/win/`

## Icon Requirements

- **macOS**: Uses `icon.png` (512x512 PNG)
- **Windows**: Uses `icon.png` (electron-builder converts to ICO automatically)

The icon is automatically generated from `icon.svg` when you run the build commands.

## Troubleshooting

### macOS Build Issues
- **Code signing errors**: Remove signing requirements for development:
  ```json
  "mac": {
    "identity": null
  }
  ```
- **Notarization errors**: Skip notarization for development builds

### Windows Build Issues
- **NSIS not found**: Install NSIS or use portable target only:
  ```json
  "win": {
    "target": ["portable"]
  }
  ```

## Distribution

### macOS
- **DMG**: Best for distribution - users double-click to install
- **ZIP**: Portable version - just extract and run

### Windows
- **NSIS Installer**: Standard Windows installer with Start Menu shortcuts
- **Portable**: Single EXE file - no installation needed

## Development vs Production Builds

For development/testing, you can skip code signing and notarization:

```json
"mac": {
  "identity": null,
  "gatekeeperAssess": false
}
```

For production, you'll need:
- **macOS**: Apple Developer account for code signing and notarization
- **Windows**: Code signing certificate (optional but recommended)

