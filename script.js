// Configuration
const WS_URL = 'ws://172.29.19.58:3000';
const DETECTION_INTERVAL = 100; // ms entre chaque détection

// Variables globales
let ws = null;
let detectionActive = false;
let modelesCharges = false;

// Éléments DOM
const img = document.getElementById('live-image');
const canvas = document.getElementById('overlay');
const ctx = canvas.getContext('2d');
const statusDiv = document.getElementById('status');
const startBtn = document.getElementById('startBtn');
const stopBtn = document.getElementById('stopBtn');
const screenshotBtn = document.getElementById('screenshotBtn');
const videoContainer = document.querySelector('.video-container');
const placeholder = document.getElementById('placeholder');
const statsDiv = document.getElementById('stats');
const faceCountDiv = document.getElementById('faceCount');
const fpsDiv = document.getElementById('fps');
const detectionFpsDiv = document.getElementById('detectionFps');
const avgConfidenceDiv = document.getElementById('avgConfidence');
const statusDot = document.querySelector('.status-dot');

// Statistiques
let frameCount = 0;
let lastTime = Date.now();
let lastDetections = [];
let detectionCount = 0;
let lastDetectionTime = Date.now();
let lastDetectionTimestamp = 0;
let screenshotCounter = 1; // Compteur pour les screenshots

// Fonction pour prendre un screenshot
async function prendreScreenshot() {
    // Note : On autorise le screenshot même si lastDetections est vide pour pouvoir 
    // capturer une image globale via l'Arduino même sans visage
    
    // VÉRIFIER QUE L'IMAGE EST VALIDE
    if (!img || !img.src || !img.complete || img.naturalWidth === 0 || img.naturalHeight === 0) {
        console.warn('❌ Image invalide ou pas chargée. Impossible de prendre un screenshot.');
        statusDiv.innerHTML = '⚠️ Caméra non disponible';
        setTimeout(() => {
            statusDiv.innerHTML = 'Surveillance active';
        }, 3000);
        return;
    }
    
    // Créer un nom de dossier avec l'heure
    const now = new Date();
    const heureStr = `${String(now.getHours()).padStart(2, '0')}h${String(now.getMinutes()).padStart(2, '0')}m${String(now.getSeconds()).padStart(2, '0')}s`;
    const folderName = `SCREEN_${heureStr}_${screenshotCounter}`;
    screenshotCounter++;

    console.log(`📸 Création du dossier: ${folderName}`);
    statusDiv.innerHTML = `📸 Screenshot en cours...`;

    try {
        // S'assurer que le canvas a les bonnes dimensions
        if (canvas.width === 0 || canvas.height === 0) {
            canvas.width = img.naturalWidth;
            canvas.height = img.naturalHeight;
        }
        
        const globalCanvas = document.createElement('canvas');
        globalCanvas.width = img.naturalWidth;
        globalCanvas.height = img.naturalHeight;
        const globalCtx = globalCanvas.getContext('2d');
        
        // Dessiner l'image
        globalCtx.drawImage(img, 0, 0, img.naturalWidth, img.naturalHeight);
        
        // Dessiner les détections par-dessus (si elles existent)
        globalCtx.drawImage(canvas, 0, 0);
        
        const globalBlob = await new Promise(resolve => globalCanvas.toBlob(resolve, 'image/jpeg', 0.95));

        // 2. Screenshots individuels de chaque visage
        const faceBlobs = [];
        for (let i = 0; i < lastDetections.length; i++) {
            const detection = lastDetections[i];
            const box = detection.box;
            
            // Ajouter une marge autour du visage
            const margin = 20;
            const x = Math.max(0, box.x - margin);
            const y = Math.max(0, box.y - margin);
            const width = Math.min(canvas.width - x, box.width + margin * 2);
            const height = Math.min(canvas.height - y, box.height + margin * 2);
            
            // Créer un canvas pour ce visage
            const faceCanvas = document.createElement('canvas');
            faceCanvas.width = width;
            faceCanvas.height = height;
            const faceCtx = faceCanvas.getContext('2d');
            
            // Extraire la portion d'image
            faceCtx.drawImage(img, x, y, width, height, 0, 0, width, height);
            
            const faceBlob = await new Promise(resolve => faceCanvas.toBlob(resolve, 'image/jpeg', 0.95));
            faceBlobs.push({ blob: faceBlob, index: i + 1 });
        }

        // 3. Envoyer au serveur
        await envoyerScreenshots(folderName, globalBlob, faceBlobs);
        
        statusDiv.innerHTML = `✅ Screenshot sauvegardé`;
        setTimeout(() => {
            statusDiv.innerHTML = 'Surveillance active';
        }, 3000);

    } catch (error) {
        console.error('Erreur screenshot:', error);
        statusDiv.innerHTML = '❌ Erreur screenshot';
        setTimeout(() => {
            statusDiv.innerHTML = 'Surveillance active';
        }, 3000);
    }
}

// Envoyer les screenshots au serveur
async function envoyerScreenshots(folderName, globalBlob, faceBlobs) {
    const formData = new FormData();
    formData.append('folderName', folderName);
    formData.append('global', globalBlob, 'global.jpg');
    
    faceBlobs.forEach((face) => {
        formData.append(`face_${face.index}`, face.blob, `visage_${face.index}.jpg`);
    });

    const response = await fetch('http://172.29.19.58:3000/screenshot', {
        method: 'POST',
        body: formData
    });

    if (!response.ok) {
        throw new Error('Erreur serveur lors de la sauvegarde');
    }

    const result = await response.json();
    console.log('Screenshots sauvegardés:', result);
    return result;
}

async function chargerModeles() {
    try {
        statusDiv.innerHTML = '<span class="loading"></span>Chargement...';
        
        const modelURL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model/';
        await faceapi.nets.ssdMobilenetv1.loadFromUri(modelURL);
        
        modelesCharges = true;
        statusDiv.innerHTML = 'Système prêt';
        startBtn.disabled = false;
    } catch (error) {
        console.error('Erreur chargement modèles:', error);
        statusDiv.innerHTML = 'Erreur système';
    }
}

// Détection de visages
async function detecterVisages() {
    if (!detectionActive || !img.complete || img.naturalWidth === 0) {
        return;
    }

    const now = Date.now();
    if (now - lastDetectionTimestamp < DETECTION_INTERVAL) {
        dessinerDetections(lastDetections);
        return;
    }

    lastDetectionTimestamp = now;
    canvas.width = img.width;
    canvas.height = img.height;

    try {
        const detections = await faceapi.detectAllFaces(
            img,
            new faceapi.SsdMobilenetv1Options({
                minConfidence: 0.3,
                maxResults: 50
            })
        );

        lastDetections = detections;
        dessinerDetections(detections);

        if (detections.length > 0) {
            const avgConf = detections.reduce((sum, d) => sum + d.score, 0) / detections.length;
            avgConfidenceDiv.textContent = Math.round(avgConf * 100) + '%';
        } else {
            avgConfidenceDiv.textContent = '0%';
        }

        faceCountDiv.textContent = detections.length;
        
        detectionCount++;
        if (now - lastDetectionTime >= 1000) {
            detectionFpsDiv.textContent = detectionCount;
            detectionCount = 0;
            lastDetectionTime = now;
        }

    } catch (error) {
        console.error('Erreur détection:', error);
    }
}

// Dessiner les détections
function dessinerDetections(detections) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    detections.forEach((detection, index) => {
        const box = detection.box;
        const confidence = Math.round(detection.score * 100);
        
        // Couleurs violet pour matcher le thème
        let color = confidence >= 80 ? '#a78bfa' : (confidence >= 60 ? '#8b5cf6' : '#6d28d9');
        
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.strokeRect(box.x, box.y, box.width, box.height);
        
        const cornerLength = 12;
        ctx.lineWidth = 3;
        
        // Coins
        ctx.beginPath();
        ctx.moveTo(box.x, box.y + cornerLength); ctx.lineTo(box.x, box.y); ctx.lineTo(box.x + cornerLength, box.y);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(box.x + box.width - cornerLength, box.y); ctx.lineTo(box.x + box.width, box.y); ctx.lineTo(box.x + box.width, box.y + cornerLength);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(box.x + box.width, box.y + box.height - cornerLength); ctx.lineTo(box.x + box.width, box.y + box.height); ctx.lineTo(box.x + box.width - cornerLength, box.y + box.height);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(box.x + cornerLength, box.y + box.height); ctx.lineTo(box.x, box.y + box.height); ctx.lineTo(box.x, box.y + box.height - cornerLength);
        ctx.stroke();
        
        const label = `#${index + 1} • ${confidence}%`;
        ctx.font = '12px JetBrains Mono, monospace';
        const textWidth = ctx.measureText(label).width;
        ctx.fillStyle = 'rgba(0, 0, 0, 0.75)';
        ctx.fillRect(box.x, box.y - 24, textWidth + 14, 22);
        ctx.fillStyle = color;
        ctx.fillText(label, box.x + 7, box.y - 8);
    });
}

// Démarrer le stream WebSocket
function demarrerStream() {
    if (!modelesCharges) return;

    ws = new WebSocket(WS_URL);
    
    ws.onopen = () => {
        console.log('[WebSocket] Connecté');
        statusDiv.innerHTML = 'Surveillance active';
        if (statusDot) statusDot.classList.add('active');
        if (placeholder) placeholder.style.display = 'none';
        if (videoContainer) videoContainer.style.display = 'block';
        statsDiv.style.display = 'block';
        startBtn.style.display = 'none';
        stopBtn.style.display = 'flex';
        screenshotBtn.style.display = 'flex';
        detectionActive = true;
    };

    ws.onmessage = async (event) => {
        // --- GESTION DES MESSAGES TEXTE (Ordres du serveur) ---
        if (typeof event.data === 'string') {
            try {
                const data = JSON.parse(event.data);
                if (data.action === 'TAKE_SCREENSHOT') {
                    console.log("🚀 Arduino : Ordre de screenshot reçu !");
                    prendreScreenshot();
                }
            } catch (e) {
                console.log("Message texte reçu (non-JSON):", event.data);
            }
            return;
        }

        // --- GESTION DES MESSAGES BINAIRES (Flux Vidéo) ---
        const url = URL.createObjectURL(event.data);
        
        if (img.src) {
            URL.revokeObjectURL(img.src);
        }
        
        img.src = url;
        img.onload = () => {
            detecterVisages();
        };

        frameCount++;
        const now = Date.now();
        if (now - lastTime >= 1000) {
            fpsDiv.textContent = frameCount;
            frameCount = 0;
            lastTime = now;
        }
    };

    ws.onerror = (error) => {
        console.error('[WebSocket] Erreur:', error);
        statusDiv.innerHTML = 'Erreur connexion';
        if (statusDot) statusDot.classList.remove('active');
    };

    ws.onclose = () => {
        console.log('[WebSocket] Fermé');
        if (detectionActive) {
            statusDiv.innerHTML = 'Connexion perdue';
            if (statusDot) statusDot.classList.remove('active');
        }
    };
}

// Arrêter le stream
function arreterStream() {
    detectionActive = false;
    if (ws) {
        ws.close();
        ws = null;
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (placeholder) placeholder.style.display = 'block';
    if (videoContainer) videoContainer.style.display = 'none';
    statsDiv.style.display = 'none';
    startBtn.style.display = 'flex';
    stopBtn.style.display = 'none';
    screenshotBtn.style.display = 'none';
    statusDiv.innerHTML = 'Surveillance arrêtée';
    if (statusDot) statusDot.classList.remove('active');
}

// Event listeners
startBtn.addEventListener('click', demarrerStream);
stopBtn.addEventListener('click', arreterStream);
screenshotBtn.addEventListener('click', prendreScreenshot);

document.addEventListener('DOMContentLoaded', () => {
    chargerModeles();
});