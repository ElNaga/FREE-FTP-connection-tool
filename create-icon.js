// Simple script to create icon.png from icon.svg
// Uses sharp if available, otherwise provides instructions

const fs = require('fs');
const path = require('path');

async function createIcon() {
  const svgPath = path.join(__dirname, 'icon.svg');
  const pngPath = path.join(__dirname, 'icon.png');

  if (!fs.existsSync(svgPath)) {
    console.error('icon.svg not found!');
    process.exit(1);
  }

  try {
    // Try using sharp
    const sharp = require('sharp');
    await sharp(svgPath)
      .resize(512, 512)
      .png()
      .toFile(pngPath);
    console.log('✓ Created icon.png using sharp');
    return;
  } catch (e) {
    // sharp not available, try alternative
  }

  try {
    // Try using canvas
    const { createCanvas, loadImage } = require('canvas');
    const svgData = fs.readFileSync(svgPath);
    // Canvas can't directly load SVG, need to convert
    console.log('Canvas available but SVG support limited');
  } catch (e) {
    // canvas not available
  }

  // Fallback: provide instructions
  console.log('\n⚠️  Could not automatically convert icon.svg to icon.png');
  console.log('\nPlease convert manually:');
  console.log('1. Open icon.svg in macOS Preview');
  console.log('2. File → Export');
  console.log('3. Format: PNG, Size: 512x512');
  console.log('4. Save as icon.png in the project root');
  console.log('\nOr install sharp: npm install --save-dev sharp');
  console.log('Then run: node create-icon.js');
}

createIcon().catch(err => {
  console.error('Error:', err.message);
  process.exit(1);
});

