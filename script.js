// Configuration
const WS_URL = 'ws://172.29.19.58:3000';
const DETECTION_INTERVAL = 150; // Un peu plus lent car plus de calculs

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
const placeholder = document.getElementById('placeholder');
const videoActive = document.querySelector('.video-active');
const faceCountDiv = document.getElementById('faceCount');
const fpsDiv = document.getElementById('fps');
const detectionFpsDiv = document.getElementById('detectionFps');
const avgConfidenceDiv = document.getElementById('avgConfidence');
const confidenceBar = document.getElementById('confidenceBar');
const statusDot = document.querySelector('.status-dot');
const networkStatus = document.getElementById('networkStatus');
const logEntry = document.getElementById('logEntry');
const latencyDiv = document.getElementById('latency');

// Statistiques
let frameCount = 0;
let lastTime = Date.now();
let lastDetections = [];
let detectionCount = 0;
let lastDetectionTime = Date.now();
let lastDetectionTimestamp = 0;
let screenshotCounter = 1;

// Log fonction
function log(message) {
    if (logEntry) {
        const time = new Date().toLocaleTimeString('fr-FR');
        logEntry.textContent = `[${time}] ${message}`;
    }
    console.log(message);
}

// Fonction pour prendre un screenshot
async function prendreScreenshot() {
    if (!img || !img.src || !img.complete || img.naturalWidth === 0 || img.naturalHeight === 0) {
        log('ERREUR: Image non disponible');
        return;
    }
    
    const now = new Date();
    const heureStr = `${String(now.getHours()).padStart(2, '0')}h${String(now.getMinutes()).padStart(2, '0')}m${String(now.getSeconds()).padStart(2, '0')}s`;
    const folderName = `SCREEN_${heureStr}_${screenshotCounter}`;
    screenshotCounter++;

    log(`Capture en cours: ${folderName}`);

    try {
        if (canvas.width === 0 || canvas.height === 0) {
            canvas.width = img.naturalWidth;
            canvas.height = img.naturalHeight;
        }
        
        const globalCanvas = document.createElement('canvas');
        globalCanvas.width = img.naturalWidth;
        globalCanvas.height = img.naturalHeight;
        const globalCtx = globalCanvas.getContext('2d');
        
        globalCtx.drawImage(img, 0, 0, img.naturalWidth, img.naturalHeight);
        globalCtx.drawImage(canvas, 0, 0);
        
        const globalBlob = await new Promise(resolve => globalCanvas.toBlob(resolve, 'image/jpeg', 0.95));

        const faceBlobs = [];
        for (let i = 0; i < lastDetections.length; i++) {
            const detection = lastDetections[i];
            const box = detection.detection.box;
            
            const margin = 20;
            const x = Math.max(0, box.x - margin);
            const y = Math.max(0, box.y - margin);
            const width = Math.min(canvas.width - x, box.width + margin * 2);
            const height = Math.min(canvas.height - y, box.height + margin * 2);
            
            const faceCanvas = document.createElement('canvas');
            faceCanvas.width = width;
            faceCanvas.height = height;
            const faceCtx = faceCanvas.getContext('2d');
            
            faceCtx.drawImage(img, x, y, width, height, 0, 0, width, height);
            
            const faceBlob = await new Promise(resolve => faceCanvas.toBlob(resolve, 'image/jpeg', 0.95));
            faceBlobs.push({ blob: faceBlob, index: i + 1 });
        }

        await envoyerScreenshots(folderName, globalBlob, faceBlobs);
        log(`Capture sauvegardée: ${folderName}`);

    } catch (error) {
        console.error('Erreur screenshot:', error);
        log('ERREUR: Échec de la capture');
    }
}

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
        throw new Error('Erreur serveur');
    }

    return await response.json();
}

async function chargerModeles() {
    try {
        statusDiv.textContent = 'CHARGEMENT MODULES...';
        log('Chargement des modèles de détection...');
        
        const modelURL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model/';
        
        // Charger tous les modèles nécessaires
        await Promise.all([
            faceapi.nets.ssdMobilenetv1.loadFromUri(modelURL),
            faceapi.nets.ageGenderNet.loadFromUri(modelURL),
            faceapi.nets.faceLandmark68Net.loadFromUri(modelURL)
        ]);
        
        modelesCharges = true;
        statusDiv.textContent = 'SYSTÈME PRÊT';
        startBtn.disabled = false;
        log('Modules chargés: Détection + Âge + Genre');
    } catch (error) {
        console.error('Erreur chargement modèles:', error);
        statusDiv.textContent = 'ERREUR MODULE';
        log('ERREUR: Échec du chargement des modules');
    }
}

async function detecterVisages() {
    if (!detectionActive || !img.complete || img.naturalWidth === 0) {
        return;
    }

    const now = Date.now();
    if (now - lastDetectionTimestamp < DETECTION_INTERVAL) {
        dessinerDetections(lastDetections);
        return;
    }

    const startDetect = performance.now();
    lastDetectionTimestamp = now;
    canvas.width = img.width;
    canvas.height = img.height;

    try {
        // Détection avec âge et genre
        const detections = await faceapi
            .detectAllFaces(img, new faceapi.SsdMobilenetv1Options({
                minConfidence: 0.3,
                maxResults: 50
            }))
            .withFaceLandmarks()
            .withAgeAndGender();

        const detectTime = Math.round(performance.now() - startDetect);
        if (latencyDiv) latencyDiv.textContent = `${detectTime}ms`;

        lastDetections = detections;
        dessinerDetections(detections);

        if (detections.length > 0) {
            const avgConf = detections.reduce((sum, d) => sum + d.detection.score, 0) / detections.length;
            const avgPercent = Math.round(avgConf * 100);
            avgConfidenceDiv.textContent = avgPercent + '%';
            if (confidenceBar) confidenceBar.style.width = avgPercent + '%';
        } else {
            avgConfidenceDiv.textContent = '0%';
            if (confidenceBar) confidenceBar.style.width = '0%';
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

// Dessiner les détections avec âge et genre
function dessinerDetections(detections) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    detections.forEach((result, index) => {
        const box = result.detection.box;
        const confidence = Math.round(result.detection.score * 100);
        const age = Math.round(result.age);
        const gender = result.gender;
        const genderProb = Math.round(result.genderProbability * 100);
        
        // Couleur selon le genre
        let color, genderText, genderIcon;
        if (gender === 'male') {
            color = '#4a9fd9'; // Bleu
            genderText = 'HOMME';
            genderIcon = '♂';
        } else {
            color = '#d94a9f'; // Rose/Magenta
            genderText = 'FEMME';
            genderIcon = '♀';
        }
        
        // Rectangle principal
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.strokeRect(box.x, box.y, box.width, box.height);
        
        // Coins
        const cornerLength = 16;
        ctx.lineWidth = 3;
        
        ctx.beginPath();
        ctx.moveTo(box.x - 1, box.y + cornerLength);
        ctx.lineTo(box.x - 1, box.y - 1);
        ctx.lineTo(box.x + cornerLength, box.y - 1);
        ctx.stroke();
        
        ctx.beginPath();
        ctx.moveTo(box.x + box.width - cornerLength, box.y - 1);
        ctx.lineTo(box.x + box.width + 1, box.y - 1);
        ctx.lineTo(box.x + box.width + 1, box.y + cornerLength);
        ctx.stroke();
        
        ctx.beginPath();
        ctx.moveTo(box.x + box.width + 1, box.y + box.height - cornerLength);
        ctx.lineTo(box.x + box.width + 1, box.y + box.height + 1);
        ctx.lineTo(box.x + box.width - cornerLength, box.y + box.height + 1);
        ctx.stroke();
        
        ctx.beginPath();
        ctx.moveTo(box.x + cornerLength, box.y + box.height + 1);
        ctx.lineTo(box.x - 1, box.y + box.height + 1);
        ctx.lineTo(box.x - 1, box.y + box.height - cornerLength);
        ctx.stroke();
        
        // Croix centrale
        const centerX = box.x + box.width / 2;
        const centerY = box.y + box.height / 2;
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.3;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(centerX - 10, centerY);
        ctx.lineTo(centerX + 10, centerY);
        ctx.moveTo(centerX, centerY - 10);
        ctx.lineTo(centerX, centerY + 10);
        ctx.stroke();
        ctx.globalAlpha = 1;
        
        // ===== LABEL SUPÉRIEUR (ID + Confidence) =====
        const labelTop = `TGT-${String(index + 1).padStart(2, '0')} // ${confidence}%`;
        ctx.font = 'bold 10px Share Tech Mono, monospace';
        const labelTopWidth = ctx.measureText(labelTop).width;
        
        ctx.fillStyle = 'rgba(8, 10, 7, 0.9)';
        ctx.fillRect(box.x, box.y - 20, labelTopWidth + 12, 18);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.strokeRect(box.x, box.y - 20, labelTopWidth + 12, 18);
        ctx.fillStyle = color;
        ctx.fillText(labelTop, box.x + 6, box.y - 6);
        
        // ===== LABEL INFÉRIEUR (Genre + Âge) =====
        const labelBottom = `${genderIcon} ${genderText} // ${age} ANS`;
        ctx.font = 'bold 11px Share Tech Mono, monospace';
        const labelBottomWidth = ctx.measureText(labelBottom).width;
        
        // Fond
        ctx.fillStyle = 'rgba(8, 10, 7, 0.9)';
        ctx.fillRect(box.x, box.y + box.height + 4, labelBottomWidth + 14, 22);
        
        // Bordure colorée
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.strokeRect(box.x, box.y + box.height + 4, labelBottomWidth + 14, 22);
        
        // Texte
        ctx.fillStyle = color;
        ctx.fillText(labelBottom, box.x + 7, box.y + box.height + 19);
        
        // ===== BARRE DE CONFIANCE GENRE (coin supérieur droit) =====
        const barWidth = 40;
        const barX = box.x + box.width - barWidth - 4;
        const barY = box.y + 4;
        
        ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
        ctx.fillRect(barX, barY, barWidth, 6);
        
        ctx.fillStyle = color;
        ctx.fillRect(barX, barY, (barWidth * genderProb) / 100, 6);
        
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.strokeRect(barX, barY, barWidth, 6);
    });
}

function demarrerStream() {
    if (!modelesCharges) return;

    ws = new WebSocket(WS_URL);
    log('Connexion au flux...');
    if (networkStatus) networkStatus.textContent = 'CONNECTING';
    
    ws.onopen = () => {
        log('Flux connecté - Analyse biométrique active');
        statusDiv.textContent = 'ANALYSE ACTIVE';
        if (statusDot) statusDot.classList.add('active');
        if (networkStatus) networkStatus.textContent = 'ONLINE';
        if (placeholder) placeholder.style.display = 'none';
        if (videoActive) videoActive.style.display = 'block';
        startBtn.style.display = 'none';
        stopBtn.style.display = 'flex';
        screenshotBtn.style.display = 'flex';
        detectionActive = true;
    };

    ws.onmessage = async (event) => {
        if (typeof event.data === 'string') {
            try {
                const data = JSON.parse(event.data);
                if (data.action === 'TAKE_SCREENSHOT') {
                    log('Signal reçu: Capture automatique');
                    prendreScreenshot();
                }
            } catch (e) {
                console.log("Message texte:", event.data);
            }
            return;
        }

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
        statusDiv.textContent = 'ERREUR CONNEXION';
        if (networkStatus) networkStatus.textContent = 'ERROR';
        log('ERREUR: Connexion perdue');
    };

    ws.onclose = () => {
        if (detectionActive) {
            statusDiv.textContent = 'CONNEXION PERDUE';
            if (networkStatus) networkStatus.textContent = 'OFFLINE';
            log('Connexion fermée');
        }
    };
}

function arreterStream() {
    detectionActive = false;
    if (ws) {
        ws.close();
        ws = null;
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (placeholder) placeholder.style.display = 'block';
    if (videoActive) videoActive.style.display = 'none';
    startBtn.style.display = 'flex';
    stopBtn.style.display = 'none';
    screenshotBtn.style.display = 'none';
    statusDiv.textContent = 'SYSTÈME ARRÊTÉ';
    if (statusDot) statusDot.classList.remove('active');
    if (networkStatus) networkStatus.textContent = 'STANDBY';
    log('Analyse biométrique désengagée');
}

// Event listeners
startBtn.addEventListener('click', demarrerStream);
stopBtn.addEventListener('click', arreterStream);
screenshotBtn.addEventListener('click', prendreScreenshot);

document.addEventListener('DOMContentLoaded', () => {
    log('Initialisation analyse biométrique...');
    chargerModeles();
});