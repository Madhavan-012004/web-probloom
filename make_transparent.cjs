const fs = require('fs');
const path = require('path');
const PNG = require('pngjs').PNG;
const pngToIco = require('png-to-ico');

const srcPng = 'C:\\Users\\acer\\.gemini\\antigravity\\brain\\21ffc91b-b9b2-4bd1-b497-b9a62febbed9\\media__1787903257128.png';

if (!fs.existsSync(srcPng)) {
    console.error('Source logo file missing:', srcPng);
    process.exit(1);
}

console.log('Reading updated logo file:', srcPng);

fs.createReadStream(srcPng)
    .pipe(new PNG({ filterType: 4 }))
    .on('parsed', async function () {
        // Calculate dimensions to make it a perfect square
        const size = Math.max(this.width, this.height);
        const squarePng = new PNG({ width: size, height: size });

        // Initialize with fully transparent black
        for (let i = 0; i < squarePng.data.length; i++) {
            squarePng.data[i] = 0;
        }

        const offsetX = Math.floor((size - this.width) / 2);
        const offsetY = Math.floor((size - this.height) / 2);

        for (let y = 0; y < this.height; y++) {
            for (let x = 0; x < this.width; x++) {
                let srcIdx = (this.width * y + x) << 2;
                let dstIdx = (size * (y + offsetY) + (x + offsetX)) << 2;

                let r = this.data[srcIdx];
                let g = this.data[srcIdx + 1];
                let b = this.data[srcIdx + 2];
                let a = this.data[srcIdx + 3];

                // Remove white background (threshold)
                if (r > 230 && g > 230 && b > 230) {
                    a = 0; // set alpha channel to 0 (transparent)
                }

                squarePng.data[dstIdx] = r;
                squarePng.data[dstIdx + 1] = g;
                squarePng.data[dstIdx + 2] = b;
                squarePng.data[dstIdx + 3] = a;
            }
        }

        const outBuffer = PNG.sync.write(squarePng);
        const tempPngPath = path.join(__dirname, 'build', 'icon.png');

        // Target PNG destinations
        const pngTargets = [
            tempPngPath,
            path.join(__dirname, 'public', 'logo.png'),
            path.join(__dirname, 'public', 'logo.jpeg'),
            path.join(__dirname, 'public', 'assets', 'logo.png'),
            path.join(__dirname, 'src', 'assets', 'LOGO.jpeg'),
            path.join(__dirname, 'electron', 'app-icon.png')
        ];

        pngTargets.forEach(t => {
            fs.mkdirSync(path.dirname(t), { recursive: true });
            fs.writeFileSync(t, outBuffer);
            console.log('✔ Updated PNG/JPG logo:', t);
        });

        console.log('Generating fully compliant Windows ICO file via png-to-ico...');
        try {
            // Find correct function signature for CommonJS mixed import
            const generateIco = pngToIco.default ? pngToIco.default : (typeof pngToIco === 'function' ? pngToIco : pngToIco.pngToIco);

            // png-to-ico generates a properly structured multi-resolution ICO file
            // that rcedit (electron-builder) successfully parses for the .exe properties.
            const icoBuffer = await generateIco(tempPngPath);

            // Target ICO destinations
            const icoTargets = [
                path.join(__dirname, 'build', 'icon.ico'),
                path.join(__dirname, 'public', 'favicon.ico'),
                path.join(__dirname, 'electron', 'logo.ico')
            ];

            icoTargets.forEach(t => {
                fs.mkdirSync(path.dirname(t), { recursive: true });
                fs.writeFileSync(t, icoBuffer);
                console.log('✔ Updated compliant ICO icon:', t);
            });

            console.log('✅ SUCCESSFULLY FIXED ICO FORMAT AND REPLACED ALL LOGOS!');
        } catch (err) {
            console.error('Failed to generate ICO format:', err);
        }
    });
