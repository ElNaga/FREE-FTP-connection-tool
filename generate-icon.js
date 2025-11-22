const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

// This script uses Electron to render SVG to PNG
async function generateIcon() {
  await app.whenReady();

  const win = new BrowserWindow({
    width: 512,
    height: 512,
    show: false,
    webPreferences: {
      nodeIntegration: true
    }
  });

  const svgPath = path.join(__dirname, 'icon.svg');
  const svgContent = fs.readFileSync(svgPath, 'utf-8');

  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <style>
        body { margin: 0; padding: 0; background: transparent; }
        img { width: 512px; height: 512px; }
      </style>
    </head>
    <body>
      <img src="data:image/svg+xml;base64,${Buffer.from(svgContent).toString('base64')}" />
    </body>
    </html>
  `;

  win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);

  win.webContents.on('did-finish-load', async () => {
    const image = await win.capturePage();
    const pngBuffer = image.toPNG();
    const outputPath = path.join(__dirname, 'icon.png');
    fs.writeFileSync(outputPath, pngBuffer);
    console.log('✓ Created icon.png');
    app.quit();
  });

  setTimeout(() => {
    console.log('Timeout waiting for page load');
    app.quit();
  }, 5000);
}

generateIcon().catch(err => {
  console.error('Error:', err);
  process.exit(1);
});

