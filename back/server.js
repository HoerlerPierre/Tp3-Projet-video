require('dotenv').config(); // Charge les variables du fichier .env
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

// Utilisation des variables d'environnement avec des valeurs par défaut (fallback)
const WEB_PORT = process.env.WEB_PORT || 3000;
const ARDUINO_TCP_PORT = process.env.ARDUINO_TCP_PORT || 3001;
const SERVER_IP = process.env.SERVER_IP || '172.29.19.58';

const upload = multer({ storage: multer.memoryStorage() });

// --- SERVEUR TCP POUR L'ARDUINO (PORT 3001) ---
const arduinoServer = net.createServer((socket) => {
    console.log(`✅ Arduino connecté sur le port ${ARDUINO_TCP_PORT}`);

    socket.on('data', (data) => {
        const message = data.toString().trim();
        console.log(`🔵 Message Arduino reçu : [${message}]`);
        
        if (message === "1") {
            console.log("🚀 BOUTON PRESSÉ -> Ordre de Screenshot envoyé au Web");
            
            // Envoi de l'ordre via WebSocket aux clients Web
            wss.clients.forEach(client => {
                if (client.readyState === WebSocket.OPEN) {
                    client.send(JSON.stringify({ action: 'TAKE_SCREENSHOT' }));
                }
            });
        }
    });

    socket.on('error', (err) => console.log('Socket Error:', err.message));
});

arduinoServer.listen(ARDUINO_TCP_PORT, '0.0.0.0', () => {
    console.log(`📡 Arduino TCP Server prêt sur le port ${ARDUINO_TCP_PORT}`);
});

// --- ROUTES EXPRESS ---
app.use(express.static('../'));

app.post('/screenshot', upload.any(), (req, res) => {
    try {
        const folderName = req.body.folderName || 'auto_capture_' + Date.now();
        const baseDir = path.join(__dirname, '..', 'screen');
        const screenDir = path.join(baseDir, folderName);
        
        if (!fs.existsSync(baseDir)) fs.mkdirSync(baseDir, { recursive: true });
        if (!fs.existsSync(screenDir)) fs.mkdirSync(screenDir, { recursive: true });
        
        req.files.forEach(file => {
            fs.writeFileSync(path.join(screenDir, file.originalname), file.buffer);
        });

        console.log(`📸 Screenshot sauvegardé dans : ${folderName}`);
        res.json({ success: true, folder: folderName });
    } catch (e) { 
        console.error('Erreur screenshot:', e.message);
        res.status(500).send(e.message); 
    }
});

// --- CONFIGURATION CAMÉRA VIA .ENV ---
const CAMERA_CONFIG = {
    url: process.env.CAMERA_URL,
    user: process.env.CAMERA_USER,
    pass: process.env.CAMERA_PASS
};

wss.on('connection', (ws) => {
    console.log('[WS] Client Web connecté');
    let streamActive = true;
    let buffer = Buffer.alloc(0);

    const camStream = request({
        url: CAMERA_CONFIG.url,
        auth: { 
            user: CAMERA_CONFIG.user, 
            pass: CAMERA_CONFIG.pass, 
            sendImmediately: false 
        },
        forever: true
    });

    camStream.on('data', (chunk) => {
        if (!streamActive) return;
        buffer = Buffer.concat([buffer, chunk]);
        while (true) {
            const start = buffer.indexOf(Buffer.from([0xFF, 0xD8]));
            const end = buffer.indexOf(Buffer.from([0xFF, 0xD9]));
            if (start !== -1 && end !== -1 && end > start) {
                const frame = buffer.slice(start, end + 2);
                buffer = buffer.slice(end + 2);
                if (ws.readyState === WebSocket.OPEN) ws.send(frame);
            } else break;
        }
    });

    ws.on('close', () => { 
        streamActive = false; 
        camStream.abort(); 
    });
});

server.listen(WEB_PORT, '0.0.0.0', () => {
    console.log(`\n🚀 Serveur démarré avec succès !`);
    console.log(`🌐 Interface Web : http://${SERVER_IP}:${WEB_PORT}`);
});