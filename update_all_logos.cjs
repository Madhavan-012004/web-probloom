const fs = require('fs');
const path = require('path');

const srcPng = 'C:\\Users\\acer\\.gemini\\antigravity\\brain\\21ffc91b-b9b2-4bd1-b497-b9a62febbed9\\media__1787903257128.png';
if (!fs.existsSync(srcPng)) {
    console.error('Source logo file missing:', srcPng);
    process.exit(1);
}

console.log('Reading updated logo file:', srcPng);
const fileBuffer = fs.readFileSync(srcPng);

// Target PNG destinations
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
    fs.writeFileSync(t, fileBuffer);
    console.log('✔ Updated PNG/JPG logo:', t);
});

// Construct standard ICO binary structure with embedded PNG frame (256x256)
const icoHeader = Buffer.alloc(6);
icoHeader.writeUInt16LE(0, 0); // Reserved
icoHeader.writeUInt16LE(1, 2); // ICO format
icoHeader.writeUInt16LE(1, 4); // 1 image count

const dirEntry = Buffer.alloc(16);
dirEntry.writeUInt8(0, 0);   // 256px width
dirEntry.writeUInt8(0, 1);   // 256px height
dirEntry.writeUInt8(0, 2);   // Color palette
dirEntry.writeUInt8(0, 3);   // Reserved
dirEntry.writeUInt16LE(1, 4);  // Color planes
dirEntry.writeUInt16LE(32, 6); // Bits per pixel
dirEntry.writeUInt32LE(fileBuffer.length, 8); // Image data size
dirEntry.writeUInt32LE(22, 12);              // Image offset (22)

const icoBuffer = Buffer.concat([icoHeader, dirEntry, fileBuffer]);

// Target ICO destinations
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

console.log('✅ UPDATED ALL PROBLOOM LOGO ASSETS ACROSS THE ENTIRE ELECTRON CLIENT!');
