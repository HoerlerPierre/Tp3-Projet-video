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
        statusDiv.textContent = 'Chargement...';
        log('Chargement des modèles...');
        
        const modelURL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model/';
        
        // Charger tous les modèles nécessaires
        await Promise.all([
            faceapi.nets.ssdMobilenetv1.loadFromUri(modelURL),
            faceapi.nets.ageGenderNet.loadFromUri(modelURL),
            faceapi.nets.faceLandmark68Net.loadFromUri(modelURL)
        ]);
        
        modelesCharges = true;
        statusDiv.textContent = 'Prêt';
        startBtn.disabled = false;
        log('Modèles chargés — Prêt');
    } catch (error) {
        console.error('Erreur chargement modèles:', error);
        statusDiv.textContent = 'Erreur';
        log('Erreur de chargement');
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
            color = '#3b82f6'; // Bleu
            genderText = 'Homme';
            genderIcon = '♂';
        } else {
            color = '#ec4899'; // Rose
            genderText = 'Femme';
            genderIcon = '♀';
        }
        
        // Rectangle principal
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(box.x, box.y, box.width, box.height, 6);
        ctx.stroke();
        
        // Pas de coins angulaires - design épuré
        
        // Pas de croix centrale - design épuré
        
        // ===== LABEL SUPÉRIEUR (ID + Confidence) =====
        const labelTop = `#${index + 1} • ${confidence}%`;
        ctx.font = '500 11px Inter, sans-serif';
        const labelTopWidth = ctx.measureText(labelTop).width;
        
        ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
        ctx.beginPath();
        ctx.roundRect(box.x, box.y - 28, labelTopWidth + 16, 24, 4);
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = '#333';
        ctx.fillText(labelTop, box.x + 8, box.y - 12);
        
        // ===== LABEL INFÉRIEUR (Genre + Âge) =====
        const labelBottom = `${genderIcon} ${genderText} • ${age} ans`;
        ctx.font = '600 12px Inter, sans-serif';
        const labelBottomWidth = ctx.measureText(labelBottom).width;
        
        // Fond
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.roundRect(box.x, box.y + box.height + 6, labelBottomWidth + 18, 26, 4);
        ctx.fill();
        
        // Texte
        ctx.fillStyle = 'white';
        ctx.fillText(labelBottom, box.x + 9, box.y + box.height + 23);
        
        // Design épuré sans barre de confiance
    });
}

function demarrerStream() {
    if (!modelesCharges) return;

    ws = new WebSocket(WS_URL);
    log('Connexion...');
    if (networkStatus) networkStatus.textContent = 'Connexion...';
    
    ws.onopen = () => {
        log('Connecté — Analyse en cours');
        statusDiv.textContent = 'Analyse active';
        if (statusDot) statusDot.classList.add('active');
        if (networkStatus) networkStatus.textContent = 'Connecté';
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
        statusDiv.textContent = 'Erreur de connexion';
        if (networkStatus) networkStatus.textContent = 'Erreur';
        log('Erreur de connexion');
    };

    ws.onclose = () => {
        if (detectionActive) {
            statusDiv.textContent = 'Connexion perdue';
            if (networkStatus) networkStatus.textContent = 'Déconnecté';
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
    statusDiv.textContent = 'Arrêté';
    if (statusDot) statusDot.classList.remove('active');
    if (networkStatus) networkStatus.textContent = 'Déconnecté';
    log('Analyse arrêtée');
}

// Event listeners
startBtn.addEventListener('click', demarrerStream);
stopBtn.addEventListener('click', arreterStream);
screenshotBtn.addEventListener('click', prendreScreenshot);

document.addEventListener('DOMContentLoaded', () => {
    log('Initialisation...');
    chargerModeles();
});