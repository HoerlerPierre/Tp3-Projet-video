// Configuration
const WS_URL = 'ws://172.29.19.58:3000';
const DETECTION_INTERVAL = 200;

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

// Log
function log(message) {
    console.log(message);
    if (logEntry) {
        const time = new Date().toLocaleTimeString('fr-FR');
        logEntry.textContent = `[${time}] ${message}`;
    }
}

// Obtenir l'expression dominante
function getDominantExpression(expressions) {
    if (!expressions) return null;
    
    const expMap = {
        neutral: { label: 'Neutre', emoji: '😐' },
        happy: { label: 'Heureux', emoji: '😊' },
        sad: { label: 'Triste', emoji: '😢' },
        angry: { label: 'En colère', emoji: '😠' },
        fearful: { label: 'Effrayé', emoji: '😨' },
        disgusted: { label: 'Dégoûté', emoji: '🤢' },
        surprised: { label: 'Surpris', emoji: '😲' }
    };
    
    let maxExp = 'neutral';
    let maxVal = 0;
    
    for (const [exp, val] of Object.entries(expressions)) {
        if (val > maxVal) {
            maxVal = val;
            maxExp = exp;
        }
    }
    
    return maxVal > 0.4 ? { ...expMap[maxExp], probability: maxVal } : null;
}

// Screenshot
async function prendreScreenshot() {
    if (!img || !img.src || !img.complete || img.naturalWidth === 0) {
        log('Erreur: Image non disponible');
        return;
    }
    
    const now = new Date();
    const heureStr = `${String(now.getHours()).padStart(2, '0')}h${String(now.getMinutes()).padStart(2, '0')}m${String(now.getSeconds()).padStart(2, '0')}s`;
    const folderName = `SCREEN_${heureStr}_${screenshotCounter}`;
    screenshotCounter++;

    log(`Capture: ${folderName}`);

    try {
        const globalCanvas = document.createElement('canvas');
        globalCanvas.width = img.naturalWidth;
        globalCanvas.height = img.naturalHeight;
        const globalCtx = globalCanvas.getContext('2d');
        
        globalCtx.drawImage(img, 0, 0);
        globalCtx.drawImage(canvas, 0, 0, canvas.width, canvas.height, 0, 0, img.naturalWidth, img.naturalHeight);
        
        const globalBlob = await new Promise(resolve => globalCanvas.toBlob(resolve, 'image/jpeg', 0.95));

        const faceBlobs = [];
        for (let i = 0; i < lastDetections.length; i++) {
            const det = lastDetections[i];
            const box = det.detection.box;
            
            const margin = 30;
            const x = Math.max(0, box.x - margin);
            const y = Math.max(0, box.y - margin);
            const w = Math.min(img.naturalWidth - x, box.width + margin * 2);
            const h = Math.min(img.naturalHeight - y, box.height + margin * 2);
            
            const faceCanvas = document.createElement('canvas');
            faceCanvas.width = w;
            faceCanvas.height = h;
            const faceCtx = faceCanvas.getContext('2d');
            faceCtx.drawImage(img, x, y, w, h, 0, 0, w, h);
            
            const faceBlob = await new Promise(resolve => faceCanvas.toBlob(resolve, 'image/jpeg', 0.95));
            faceBlobs.push({ blob: faceBlob, index: i + 1 });
        }

        await envoyerScreenshots(folderName, globalBlob, faceBlobs);
        log(`Sauvegardé: ${folderName}`);

    } catch (error) {
        console.error('Erreur screenshot:', error);
        log('Erreur capture');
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

    if (!response.ok) throw new Error('Erreur serveur');
    return await response.json();
}

// Charger les modèles
async function chargerModeles() {
    try {
        statusDiv.textContent = 'Chargement...';
        log('Chargement des modèles...');
        
        const modelURL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model/';
        
        await faceapi.nets.ssdMobilenetv1.loadFromUri(modelURL);
        log('Modèle SSD chargé');
        
        await faceapi.nets.faceLandmark68Net.loadFromUri(modelURL);
        log('Modèle Landmarks chargé');
        
        await faceapi.nets.ageGenderNet.loadFromUri(modelURL);
        log('Modèle Age/Genre chargé');
        
        await faceapi.nets.faceExpressionNet.loadFromUri(modelURL);
        log('Modèle Expressions chargé');
        
        modelesCharges = true;
        statusDiv.textContent = 'Prêt';
        startBtn.disabled = false;
        log('Tous les modèles sont chargés !');
    } catch (error) {
        console.error('Erreur chargement:', error);
        statusDiv.textContent = 'Erreur';
        log('Erreur: ' + error.message);
    }
}

// Détecter les visages
async function detecterVisages() {
    if (!detectionActive || !img.complete || img.naturalWidth === 0) {
        return;
    }

    const now = Date.now();
    if (now - lastDetectionTimestamp < DETECTION_INTERVAL) {
        return;
    }
    lastDetectionTimestamp = now;

    // Mettre à jour la taille du canvas
    if (canvas.width !== img.width || canvas.height !== img.height) {
        canvas.width = img.width;
        canvas.height = img.height;
        log(`Canvas redimensionné: ${img.width}x${img.height}`);
    }

    const startDetect = performance.now();

    try {
        const detections = await faceapi
            .detectAllFaces(img, new faceapi.SsdMobilenetv1Options({
                minConfidence: 0.3,
                maxResults: 20
            }))
            .withFaceLandmarks()
            .withAgeAndGender()
            .withFaceExpressions();

        const detectTime = Math.round(performance.now() - startDetect);
        if (latencyDiv) latencyDiv.textContent = `${detectTime}ms`;

        lastDetections = detections;
        
        // Log pour debug
        if (detections.length > 0) {
            log(`${detections.length} visage(s) détecté(s)`);
        }
        
        // Dessiner
        dessinerDetections(detections);

        // Stats
        faceCountDiv.textContent = detections.length;
        
        if (detections.length > 0) {
            const avgConf = detections.reduce((sum, d) => sum + d.detection.score, 0) / detections.length;
            avgConfidenceDiv.textContent = Math.round(avgConf * 100) + '%';
            if (confidenceBar) confidenceBar.style.width = Math.round(avgConf * 100) + '%';
        } else {
            avgConfidenceDiv.textContent = '—';
            if (confidenceBar) confidenceBar.style.width = '0%';
        }
        
        detectionCount++;
        if (now - lastDetectionTime >= 1000) {
            detectionFpsDiv.textContent = detectionCount;
            detectionCount = 0;
            lastDetectionTime = now;
        }

    } catch (error) {
        console.error('Erreur détection:', error);
        log('Erreur: ' + error.message);
    }
}

// Dessiner les détections
function dessinerDetections(detections) {
    // Effacer le canvas
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    
    if (detections.length === 0) return;

    detections.forEach((result, index) => {
        const box = result.detection.box;
        const score = Math.round(result.detection.score * 100);
        const age = Math.round(result.age);
        const gender = result.gender;
        const genderProb = Math.round(result.genderProbability * 100);
        const expression = getDominantExpression(result.expressions);
        
        // Couleurs
        const color = gender === 'male' ? '#3b82f6' : '#ec4899';
        const genderText = gender === 'male' ? 'Homme' : 'Femme';
        const genderIcon = gender === 'male' ? '♂' : '♀';
        
        // ========== RECTANGLE PRINCIPAL ==========
        ctx.strokeStyle = color;
        ctx.lineWidth = 3;
        ctx.strokeRect(box.x, box.y, box.width, box.height);
        
        // ========== BADGE NUMÉRO (haut gauche) ==========
        ctx.fillStyle = color;
        ctx.fillRect(box.x, box.y, 28, 24);
        
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 14px Arial';
        ctx.textAlign = 'center';
        ctx.fillText(String(index + 1), box.x + 14, box.y + 17);
        ctx.textAlign = 'left';
        
        // ========== BADGE GENRE (haut droite) ==========
        if (genderProb > 70) {
            ctx.fillStyle = color;
            ctx.fillRect(box.x + box.width - 24, box.y, 24, 24);
            
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 14px Arial';
            ctx.textAlign = 'center';
            ctx.fillText(genderIcon, box.x + box.width - 12, box.y + 17);
            ctx.textAlign = 'left';
        }
        
        // ========== PANNEAU INFO (en dessous) ==========
        const panelX = box.x;
        const panelY = box.y + box.height + 6;
        const panelW = Math.max(box.width, 140);
        const panelH = expression ? 70 : 52;
        
        // Fond blanc
        ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
        ctx.fillRect(panelX, panelY, panelW, panelH);
        
        // Bordure grise
        ctx.strokeStyle = '#cccccc';
        ctx.lineWidth = 1;
        ctx.strokeRect(panelX, panelY, panelW, panelH);
        
        // Barre colorée à gauche
        ctx.fillStyle = color;
        ctx.fillRect(panelX, panelY, 4, panelH);
        
        // Texte ligne 1: Genre + Age
        ctx.fillStyle = '#000000';
        ctx.font = 'bold 13px Arial';
        ctx.fillText(`${genderIcon} ${genderText}, ${age} ans`, panelX + 10, panelY + 18);
        
        // Texte ligne 2: Confiance
        ctx.fillStyle = '#555555';
        ctx.font = '11px Arial';
        ctx.fillText(`Confiance: ${score}%`, panelX + 10, panelY + 36);
        
        // Mini barre de confiance
        ctx.fillStyle = '#e0e0e0';
        ctx.fillRect(panelX + 85, panelY + 28, 45, 5);
        ctx.fillStyle = color;
        ctx.fillRect(panelX + 85, panelY + 28, 45 * score / 100, 5);
        
        // Texte ligne 3: Expression (si dispo)
        if (expression) {
            ctx.fillStyle = '#333333';
            ctx.font = '12px Arial';
            ctx.fillText(`${expression.emoji} ${expression.label}`, panelX + 10, panelY + 54);
        }
    });
}

// Démarrer
function demarrerStream() {
    if (!modelesCharges) {
        log('Modèles non chargés !');
        return;
    }

    ws = new WebSocket(WS_URL);
    log('Connexion WebSocket...');
    if (networkStatus) networkStatus.textContent = 'Connexion...';
    
    ws.onopen = () => {
        log('WebSocket connecté !');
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
        // Message texte (commande)
        if (typeof event.data === 'string') {
            try {
                const data = JSON.parse(event.data);
                if (data.action === 'TAKE_SCREENSHOT') {
                    log('Screenshot demandé par Arduino');
                    prendreScreenshot();
                }
            } catch (e) {}
            return;
        }

        // Message binaire (image)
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
        console.error('WebSocket erreur:', error);
        statusDiv.textContent = 'Erreur connexion';
        if (networkStatus) networkStatus.textContent = 'Erreur';
        log('Erreur WebSocket');
    };

    ws.onclose = () => {
        log('WebSocket fermé');
        if (detectionActive) {
            statusDiv.textContent = 'Déconnecté';
            if (networkStatus) networkStatus.textContent = 'Déconnecté';
        }
    };
}

// Arrêter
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
    log('Arrêté');
}

// Events
startBtn.addEventListener('click', demarrerStream);
stopBtn.addEventListener('click', arreterStream);
screenshotBtn.addEventListener('click', prendreScreenshot);

// Init
document.addEventListener('DOMContentLoaded', () => {
    log('Initialisation...');
    chargerModeles();
});