const fs = require('fs');
let code = fs.readFileSync('client/src/main.ts', 'utf-8');

// 1. Remove network.onMapsCatalog
code = code.replace(/network\.onMapsCatalog = \(\) => \{[\s\S]*?\};\n/, '');

// 2. Fetch /api/maps and set it on network
const fetchCode = `
// Fetch map catalog via HTTP cache so WebSocket doesn't waste bandwidth
fetch((import.meta.env.VITE_SERVER_URL || '') + '/api/maps')
  .then(r => r.json())
  .then(maps => {
    network.mapsCatalog = maps;
    const host = document.getElementById('lobby-create-host');
    if (host && host.style.display !== 'none') renderMapPickerGrid();
  })
  .catch(err => console.error('Failed to load map catalog:', err));
`;

code = code.replace(/const network = new NetworkClient\(\);\n/, 'const network = new NetworkClient();\n' + fetchCode);

fs.writeFileSync('client/src/main.ts', code);
