const fs = require('fs');
const path = require('path');
const fastPng = require('fast-png');

const srcPath = 'C:\\Users\\acer\\.gemini\\antigravity\\brain\\21ffc91b-b9b2-4bd1-b497-b9a62febbed9\\media__1787900481857.png';
const buffer = fs.readFileSync(srcPath);
const img = fastPng.decode(buffer);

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

        // Strip white background
        if (r > 225 && g > 225 && b > 225) {
            a = 0;
        }

        rgbaData[dstIdx] = r;
        rgbaData[dstIdx + 1] = g;
        rgbaData[dstIdx + 2] = b;
        rgbaData[dstIdx + 3] = a;
    }
}

const transparentPng = fastPng.encode({
    width: width,
    height: height,
    data: rgbaData,
    channels: 4,
    depth: 8
});

// Construct standard ICO binary structure with embedded transparent PNG frame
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
dirEntry.writeUInt32LE(transparentPng.length, 8);
dirEntry.writeUInt32LE(22, 12);

const icoBuffer = Buffer.concat([icoHeader, dirEntry, Buffer.from(transparentPng)]);

// Write transparent PNG to all logo target paths
const pngTargets = [
    path.join(__dirname, 'build', 'icon.png'),
    path.join(__dirname, 'public', 'logo.png'),
    path.join(__dirname, 'public', 'logo.jpeg'),
    path.join(__dirname, 'public', 'assets', 'logo.png'),
    path.join(__dirname, 'src', 'assets', 'LOGO.jpeg'),
    path.join(__dirname, 'electron', 'app-icon.png')
];

pngTargets.forEach(t => {
    fs.mkdirSync(path.dirname(t), { recursive: true });
    fs.writeFileSync(t, transparentPng);
    console.log('✔ Updated PNG logo:', t);
});

// Write ICO to all icon target paths
const icoTargets = [
    path.join(__dirname, 'build', 'icon.ico'),
    path.join(__dirname, 'public', 'favicon.ico'),
    path.join(__dirname, 'electron', 'logo.ico')
];

icoTargets.forEach(t => {
    fs.mkdirSync(path.dirname(t), { recursive: true });
    fs.writeFileSync(t, icoBuffer);
    console.log('✔ Updated ICO icon:', t);
});

console.log('✅ ALL LOGO ASSETS ACROSS THE ENTIRE ELECTRON APP REPLACED WITH THE 8-PETAL LIME GREEN FLOWER LOGO!');
