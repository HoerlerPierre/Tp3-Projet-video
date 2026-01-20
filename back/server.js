require('dotenv').config();
const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const request = require('request');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const net = require('net');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const WEB_PORT = process.env.WEB_PORT || 3000;
const ARDUINO_TCP_PORT = process.env.ARDUINO_TCP_PORT || 3001;

const upload = multer({ storage: multer.memoryStorage() });

// --- SERVEUR TCP POUR L'ARDUINO ---
const arduinoServer = net.createServer((socket) => {
    socket.on('data', (data) => {
        if (data.toString().trim() === "1") {
            console.log("🚀 Ordre Arduino : TAKE_SCREENSHOT");
            console.log(`📊 Clients connectés: ${wss.clients.size}`);
            
            const screenshotMsg = JSON.stringify({ action: 'TAKE_SCREENSHOT' });
            
            // Envoyer le message plusieurs fois pour s'assurer qu'il passe au milieu des images
            for (let i = 0; i < 3; i++) {
                setTimeout(() => {
                    let sentCount = 0;
                    wss.clients.forEach(client => {
                        if (client.readyState === WebSocket.OPEN) {
                            try {
                                client.send(screenshotMsg);
                                sentCount++;
                            } catch (e) {
                                console.error('Erreur envoi message:', e.message);
                            }
                        }
                    });
                    console.log(`✉️  Tentative ${i + 1}: ${sentCount} client(s) atteint(s)`);
                }, i * 50); // 50ms entre chaque tentative
            }
        }
    });
});
arduinoServer.listen(ARDUINO_TCP_PORT, '0.0.0.0');

// --- ROUTES ---
app.use(express.static('./'));
app.post('/screenshot', upload.any(), (req, res) => {
    const folderName = req.body.folderName || 'auto_' + Date.now();
    // Corriger le chemin pour pointer vers /var/www/html/screen au lieu de /var/www/html/back/screen
    const screenDir = path.join(__dirname, '..', 'screen', folderName);
    
    console.log(`📁 Sauvegarde screenshot dans: ${screenDir}`);
    
    if (!fs.existsSync(screenDir)) {
        fs.mkdirSync(screenDir, { recursive: true });
        console.log(`✅ Dossier créé: ${screenDir}`);
    }
    
    if (!req.files || req.files.length === 0) {
        console.warn('⚠️ Aucun fichier reçu');
        return res.json({ success: false, error: 'Aucun fichier' });
    }
    
    req.files.forEach(file => {
        const filePath = path.join(screenDir, file.originalname);
        fs.writeFileSync(filePath, file.buffer);
        console.log(`💾 Fichier sauvegardé: ${filePath} (${file.buffer.length} bytes)`);
    });
    
    console.log(`✅ Screenshot complété: ${folderName} avec ${req.files.length} fichier(s)`);
    res.json({ success: true });
});

// --- FLUX CAMÉRA UNIQUE ---
let buffer = Buffer.alloc(0);
const camStream = request({
    url: process.env.CAMERA_URL,
    auth: { user: process.env.CAMERA_USER, pass: process.env.CAMERA_PASS, sendImmediately: false },
    forever: true
});

camStream.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (true) {
        const start = buffer.indexOf(Buffer.from([0xFF, 0xD8]));
        const end = buffer.indexOf(Buffer.from([0xFF, 0xD9]));
        if (start !== -1 && end !== -1 && end > start) {
            const frame = buffer.slice(start, end + 2);
            buffer = buffer.slice(end + 2);
            // ENVOI À TOUT LE MONDE (Navigateur + Bot)
            wss.clients.forEach(c => { 
                if (c.readyState === WebSocket.OPEN) {
                    try {
                        c.send(frame);
                    } catch (e) {
                        console.error('Erreur envoi frame:', e);
                    }
                }
            });
        } else break;
    }
});

camStream.on('error', (err) => {
    console.error('❌ Erreur flux caméra:', err.message);
    setTimeout(() => {
        console.log('🔄 Tentative reconnexion caméra...');
        // La caméra se reconnectera via forever: true
    }, 5000);
});

server.listen(WEB_PORT, '0.0.0.0', () => console.log(`Serveur prêt sur le port ${WEB_PORT}`));