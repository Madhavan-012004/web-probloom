const fs = require('fs');
const path = require('path');

const srcPath = 'C:\\Users\\acer\\.gemini\\antigravity\\brain\\21ffc91b-b9b2-4bd1-b497-b9a62febbed9\\media__1787900481857.png';
const pngBuffer = fs.readFileSync(srcPath);

// Target destinations for PNG
const targetsPng = [
    path.join(__dirname, 'build', 'icon.png'),
    path.join(__dirname, 'public', 'logo.png'),
    path.join(__dirname, 'public', 'assets', 'logo.png'),
    path.join(__dirname, 'electron', 'app-icon.png')
];

targetsPng.forEach(t => {
    fs.mkdirSync(path.dirname(t), { recursive: true });
    fs.writeFileSync(t, pngBuffer);
    console.log('Saved PNG:', t);
});

// Construct standard ICO binary structure with embedded PNG frame (256x256)
const icoHeader = Buffer.alloc(6);
icoHeader.writeUInt16LE(0, 0); // Reserved
icoHeader.writeUInt16LE(1, 2); // ICO format
icoHeader.writeUInt16LE(1, 4); // 1 image count

const dirEntry = Buffer.alloc(16);
dirEntry.writeUInt8(0, 0);   // Width 0 = 256px
dirEntry.writeUInt8(0, 1);   // Height 0 = 256px
dirEntry.writeUInt8(0, 2);   // Color palette
dirEntry.writeUInt8(0, 3);   // Reserved
dirEntry.writeUInt16LE(1, 4);  // Color planes
dirEntry.writeUInt16LE(32, 6); // Bits per pixel
dirEntry.writeUInt32LE(pngBuffer.length, 8); // Image size in bytes
dirEntry.writeUInt32LE(22, 12);              // Image offset (6 + 16 = 22)

const icoBuffer = Buffer.concat([icoHeader, dirEntry, pngBuffer]);

const targetsIco = [
    path.join(__dirname, 'build', 'icon.ico'),
    path.join(__dirname, 'public', 'favicon.ico'),
    path.join(__dirname, 'electron', 'logo.ico')
];

targetsIco.forEach(t => {
    fs.mkdirSync(path.dirname(t), { recursive: true });
    fs.writeFileSync(t, icoBuffer);
    console.log('Saved ICO:', t);
});

console.log('Successfully generated ProBloom green flower ICO and PNG icon assets!');
