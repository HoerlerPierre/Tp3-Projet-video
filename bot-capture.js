require('dotenv').config();
const WebSocket = require('ws');
const http = require('http');

const SERVER_IP = 'localhost'; // Puisque le bot est sur la même VM
const WEB_PORT = process.env.WEB_PORT || 3000;

let lastImageBuffer = null;

function startBot() {
    console.log(`🔗 Tentative connexion à ws://${SERVER_IP}:${WEB_PORT}`);
    const ws = new WebSocket(`ws://${SERVER_IP}:${WEB_PORT}`);

    ws.on('open', () => {
        console.log('🤖 Bot VM connecté au flux.');
    });

    ws.on('error', (err) => {
        console.error('❌ Erreur WebSocket:', err.message);
    });

    ws.on('message', (data) => {
        if (Buffer.isBuffer(data)) {
            // Vérifier si c'est du JSON (commence par 0x7B = '{')
            if (data.length > 0 && data[0] === 0x7B) {
                // C'est du JSON en Buffer
                try {
                    const str = data.toString('utf8');
                    const msg = JSON.parse(str);
                    console.log('✅ Message JSON parsé:', msg);
                    if (msg.action === 'TAKE_SCREENSHOT') {
                        if (lastImageBuffer && lastImageBuffer.length > 0) {
                            console.log('🎬 CAPTURE EN COURS');
                            sendCapture();
                        } else {
                            console.warn('⏳ Ordre reçu mais pas d\'image encore.');
                        }
                    }
                } catch (e) {
                    console.error('❌ Erreur parsing JSON buffer:', e.message);
                }
            } else if (data.length > 10 && data[0] === 0xFF && data[1] === 0xD8) {
                // C'est une image JPEG (commence par FFD8)
                console.log(`📸 Image JPEG reçue: ${data.length} bytes`);
                lastImageBuffer = data;
            }
        }
    });

    ws.on('close', () => setTimeout(startBot, 2000));
}

function sendCapture() {
    // Vérifier que le buffer d'image existe et n'est pas vide
    if (!lastImageBuffer || lastImageBuffer.length === 0) {
        console.warn('⚠️ Pas d\'image disponible, capture impossible.');
        return;
    }
    
    const now = new Date();
    const folderName = `BOT_${now.getHours()}h${now.getMinutes()}m${now.getSeconds()}s`;
    
    const boundary = '----BotBoundary' + Math.random().toString(36).substring(2);
    let payload = `--${boundary}\r\n`;
    payload += `Content-Disposition: form-data; name="folderName"\r\n\r\n${folderName}\r\n`;
    payload += `--${boundary}\r\n`;
    payload += `Content-Disposition: form-data; name="global"; filename="global.jpg"\r\n`;
    payload += `Content-Type: image/jpeg\r\n\r\n`;

    const footer = `\r\n--${boundary}--\r\n`;

    const req = http.request({
        method: 'POST',
        host: SERVER_IP,
        port: WEB_PORT,
        path: '/screenshot',
        headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
        timeout: 10000
    }, (res) => {
        if (res.statusCode !== 200) {
            console.error(`❌ Erreur serveur: ${res.statusCode}`);
        }
    });

    req.on('error', (err) => {
        console.error('❌ Erreur envoi capture:', err.message);
    });

    req.write(Buffer.from(payload));
    req.write(lastImageBuffer);
    req.write(Buffer.from(footer));
    req.end();
    console.log(`✅ Capture bot envoyée : ${folderName}`);
}

startBot();