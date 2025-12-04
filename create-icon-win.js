// Create Windows ICO file from PNG
const fs = require('fs');
const path = require('path');

async function createWindowsIcon() {
  try {
    const sharp = require('sharp');
    const pngPath = path.join(__dirname, 'icon.png');
    const icoPath = path.join(__dirname, 'icon.ico');
    
    if (!fs.existsSync(pngPath)) {
      console.log('icon.png not found, creating it first...');
      // Run the regular icon creation
      require('./create-icon.js');
    }
    
    // Convert PNG to ICO (Windows icon format)
    // ICO files can contain multiple sizes, but we'll create a simple one
    await sharp(pngPath)
      .resize(256, 256)
      .toFile(icoPath);
    
    console.log('✓ Created icon.ico for Windows');
    return true;
  } catch (err) {
    console.log('Could not create ICO file:', err.message);
    console.log('Windows build will use PNG (may have Wine issues)');
    return false;
  }
}

if (require.main === module) {
  createWindowsIcon();
}

module.exports = createWindowsIcon;


