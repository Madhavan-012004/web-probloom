const fs = require('fs');
const path = require('path');

let decode, encode;
try {
    const fastPng = require('fast-png');
    decode = fastPng.decode;
    encode = fastPng.encode;
} catch (e) {
    console.error('fast-png missing:', e);
    process.exit(1);
}

const srcPath = 'C:\\Users\\acer\\.gemini\\antigravity\\brain\\21ffc91b-b9b2-4bd1-b497-b9a62febbed9\\media__1787900481857.png';
const buffer = fs.readFileSync(srcPath);
const img = decode(buffer);

console.log(`Original image decoded: ${img.width}x${img.height}, channels: ${img.channels}`);

// Remove white/light-grey background and convert to RGBA
const width = img.width;
const height = img.height;
const rgbaData = new Uint8Array(width * height * 4);

for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
        const srcIdx = (y * width + x) * img.channels;
        const dstIdx = (y * width + x) * 4;

        let r = img.data[srcIdx];
        let g = img.data[srcIdx + 1];
        let b = img.data[srcIdx + 2];
        let a = img.channels === 4 ? img.data[srcIdx + 3] : 255;

        // If background pixel (white/near-white), make transparent
        if (r > 235 && g > 235 && b > 235) {
            a = 0;
        } else {
            // Enhance lime green contrast for crisp app icon display
            // If green petal, ensure vibrant green
            if (g > 180 && r > 150 && b < 100) {
                r = 163; // #a3e635
                g = 230;
                b = 53;
                a = 255;
            }
        }

        rgbaData[dstIdx] = r;
        rgbaData[dstIdx + 1] = g;
        rgbaData[dstIdx + 2] = b;
        rgbaData[dstIdx + 3] = a;
    }
}

const transparentPng = encode({
    width: width,
    height: height,
    data: rgbaData,
    channels: 4,
    depth: 8
});

// Save transparent PNG to build and public directories
const pngPaths = [
    path.join(__dirname, 'build', 'icon.png'),
    path.join(__dirname, 'public', 'logo.png'),
    path.join(__dirname, 'public', 'assets', 'logo.png'),
    path.join(__dirname, 'electron', 'app-icon.png')
];

pngPaths.forEach(p => {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, transparentPng);
    console.log('Saved transparent PNG:', p);
});

// Generate Windows ICO with embedded PNG frame
const icoHeader = Buffer.alloc(6);
icoHeader.writeUInt16LE(0, 0); // Reserved
icoHeader.writeUInt16LE(1, 2); // ICO format
icoHeader.writeUInt16LE(1, 4); // 1 image count

const dirEntry = Buffer.alloc(16);
dirEntry.writeUInt8(width >= 256 ? 0 : width, 0);
dirEntry.writeUInt8(height >= 256 ? 0 : height, 1);
dirEntry.writeUInt8(0, 2);   // Color palette
dirEntry.writeUInt8(0, 3);   // Reserved
dirEntry.writeUInt16LE(1, 4);  // Color planes
dirEntry.writeUInt16LE(32, 6); // Bits per pixel
dirEntry.writeUInt32LE(transparentPng.length, 8); // Image size
dirEntry.writeUInt32LE(22, 12);                    // Offset 22

const icoBuffer = Buffer.concat([icoHeader, dirEntry, Buffer.from(transparentPng)]);

const icoPaths = [
    path.join(__dirname, 'build', 'icon.ico'),
    path.join(__dirname, 'public', 'favicon.ico'),
    path.join(__dirname, 'electron', 'logo.ico')
];

icoPaths.forEach(p => {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, icoBuffer);
    console.log('Saved transparent ICO:', p);
});

console.log('✅ Transparent ProBloom green flower logo assets generated successfully!');
