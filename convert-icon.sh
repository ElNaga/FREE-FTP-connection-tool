#!/bin/bash
# Convert SVG icon to PNG for electron-builder
# Requires: ImageMagick or Inkscape

# Check for ImageMagick
if command -v convert &> /dev/null; then
    echo "Using ImageMagick to convert icon..."
    convert -background none -resize 512x512 icon.svg icon.png
    echo "✓ Created icon.png (512x512)"
    
    # Also create different sizes for better quality
    convert -background none -resize 256x256 icon.svg icon-256.png
    convert -background none -resize 128x128 icon.svg icon-128.png
    convert -background none -resize 64x64 icon.svg icon-64.png
    echo "✓ Created additional sizes"
    
# Check for Inkscape
elif command -v inkscape &> /dev/null; then
    echo "Using Inkscape to convert icon..."
    inkscape --export-type=png --export-width=512 --export-height=512 icon.svg --export-filename=icon.png
    echo "✓ Created icon.png (512x512)"
    
# Check for sips (macOS built-in)
elif command -v sips &> /dev/null; then
    echo "Note: sips doesn't support SVG. Please install ImageMagick or Inkscape,"
    echo "or use an online converter to convert icon.svg to icon.png (512x512)"
    exit 1
else
    echo "Error: No suitable converter found."
    echo "Please install ImageMagick (brew install imagemagick) or Inkscape"
    echo "Or use an online SVG to PNG converter"
    exit 1
fi

echo ""
echo "Icon conversion complete! icon.png is ready for electron-builder."

