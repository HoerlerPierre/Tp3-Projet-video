// Configuration
const WS_URL = 'ws://172.29.19.58:3000';
const DETECTION_INTERVAL = 150;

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

// Stats
let frameCount = 0;
let lastTime = Date.now();
let lastDetections = [];
let detectionCount = 0;
let lastDetectionTime = Date.now();
let lastDetectionTimestamp = 0;
let screenshotCounter = 1;

// Historique pour stabiliser le genre
let genderHistory = new Map();

function log(msg) {
    console.log(msg);
    if (logEntry) {
        logEntry.textContent = `[${new Date().toLocaleTimeString('fr-FR')}] ${msg}`;
    }
}

// Stabiliser le genre avec historique
function getStableGender(faceId, gender, probability) {
    if (!genderHistory.has(faceId)) {
        genderHistory.set(faceId, { male: 0, female: 0, samples: 0 });
    }
    
    const hist = genderHistory.get(faceId);
    hist.samples++;
    
    if (gender === 'male') {
        hist.male += probability;
    } else {
        hist.female += probability;
    }
    
    // Garder max 30 échantillons
    if (hist.samples > 30) {
        hist.male *= 0.9;
        hist.female *= 0.9;
        hist.samples = 27;
    }
    
    const totalMale = hist.male / hist.samples;
    const totalFemale = hist.female / hist.samples;
    
    return {
        gender: totalMale > totalFemale ? 'male' : 'female',
        probability: Math.max(totalMale, totalFemale)
    };
}

// Générer un ID simple basé sur la position
function getFaceId(box) {
    return `${Math.round(box.x / 50)}_${Math.round(box.y / 50)}`;
}

// Expression emoji seulement
function getExpressionEmoji(expressions) {
    if (!expressions) return '';
    
    const emojis = {
        neutral: '',
        happy: '😊',
        sad: '😢',
        angry: '😠',
        fearful: '😨',
        disgusted: '🤢',
        surprised: '😲'
    };
    
    let max = 'neutral', maxVal = 0;
    for (const [exp, val] of Object.entries(expressions)) {
        if (val > maxVal) { maxVal = val; max = exp; }
    }
    
    return maxVal > 0.5 ? emojis[max] : '';
}

// Screenshot
async function prendreScreenshot() {
    if (!img || !img.complete || img.naturalWidth === 0) {
        log('Erreur: pas d\'image');
        return;
    }
    
    const now = new Date();
    const h = `${String(now.getHours()).padStart(2,'0')}h${String(now.getMinutes()).padStart(2,'0')}m${String(now.getSeconds()).padStart(2,'0')}s`;
    const folderName = `SCREEN_${h}_${screenshotCounter++}`;
    log(`Capture: ${folderName}`);

    try {
        const gc = document.createElement('canvas');
        gc.width = img.naturalWidth;
        gc.height = img.naturalHeight;
        const gctx = gc.getContext('2d');
        gctx.drawImage(img, 0, 0);
        gctx.drawImage(canvas, 0, 0, canvas.width, canvas.height, 0, 0, gc.width, gc.height);
        
        const globalBlob = await new Promise(r => gc.toBlob(r, 'image/jpeg', 0.95));
        const faceBlobs = [];
        
        for (let i = 0; i < lastDetections.length; i++) {
            const box = lastDetections[i].detection.box;
            const m = 30;
            const x = Math.max(0, box.x - m);
            const y = Math.max(0, box.y - m);
            const w = Math.min(gc.width - x, box.width + m * 2);
            const h = Math.min(gc.height - y, box.height + m * 2);
            
            const fc = document.createElement('canvas');
            fc.width = w; fc.height = h;
            fc.getContext('2d').drawImage(img, x, y, w, h, 0, 0, w, h);
            
            const blob = await new Promise(r => fc.toBlob(r, 'image/jpeg', 0.95));
            faceBlobs.push({ blob, index: i + 1 });
        }

        const formData = new FormData();
        formData.append('folderName', folderName);
        formData.append('global', globalBlob, 'global.jpg');
        faceBlobs.forEach(f => formData.append(`face_${f.index}`, f.blob, `visage_${f.index}.jpg`));

        await fetch('http://172.29.19.58:3000/screenshot', { method: 'POST', body: formData });
        log(`OK: ${folderName}`);
    } catch (e) {
        console.error(e);
        log('Erreur capture');
    }
}

// Charger modèles
async function chargerModeles() {
    try {
        statusDiv.textContent = 'Chargement...';
        log('Chargement modèles...');
        
        const url = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model/';
        
        await Promise.all([
            faceapi.nets.tinyFaceDetector.loadFromUri(url),
            faceapi.nets.faceLandmark68Net.loadFromUri(url),
            faceapi.nets.ageGenderNet.loadFromUri(url),
            faceapi.nets.faceExpressionNet.loadFromUri(url)
        ]);
        
        modelesCharges = true;
        statusDiv.textContent = 'Prêt';
        startBtn.disabled = false;
        log('Modèles OK');
    } catch (e) {
        console.error(e);
        statusDiv.textContent = 'Erreur';
        log('Erreur: ' + e.message);
    }
}

// Détection
async function detecterVisages() {
    if (!detectionActive || !img.complete || img.naturalWidth === 0) return;

    const now = Date.now();
    if (now - lastDetectionTimestamp < DETECTION_INTERVAL) return;
    lastDetectionTimestamp = now;

    if (canvas.width !== img.width || canvas.height !== img.height) {
        canvas.width = img.width;
        canvas.height = img.height;
    }

    const t0 = performance.now();

    try {
        // TinyFaceDetector est plus rapide et souvent meilleur pour les visages de profil
        const detections = await faceapi
            .detectAllFaces(img, new faceapi.TinyFaceDetectorOptions({
                inputSize: 416,
                scoreThreshold: 0.3
            }))
            .withFaceLandmarks()
            .withAgeAndGender()
            .withFaceExpressions();

        if (latencyDiv) latencyDiv.textContent = `${Math.round(performance.now() - t0)}ms`;

        lastDetections = detections;
        dessinerDetections(detections);

        faceCountDiv.textContent = detections.length;
        
        if (detections.length > 0) {
            const avg = detections.reduce((s, d) => s + d.detection.score, 0) / detections.length;
            avgConfidenceDiv.textContent = Math.round(avg * 100) + '%';
            if (confidenceBar) confidenceBar.style.width = Math.round(avg * 100) + '%';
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

    } catch (e) {
        console.error(e);
    }
}

// Dessiner - VERSION COMPACTE
function dessinerDetections(detections) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    
    detections.forEach((result, index) => {
        const box = result.detection.box;
        const age = Math.round(result.age);
        const faceId = getFaceId(box);
        
        // Genre stabilisé
        const stable = getStableGender(faceId, result.gender, result.genderProbability);
        const gender = stable.gender;
        const genderProb = stable.probability;
        
        const emoji = getExpressionEmoji(result.expressions);
        
        // Couleurs
        const color = gender === 'male' ? '#2196F3' : '#E91E63';
        const icon = gender === 'male' ? '♂' : '♀';
        
        // ===== RECTANGLE =====
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.strokeRect(box.x, box.y, box.width, box.height);
        
        // ===== LABEL COMPACT EN HAUT =====
        // Format: "♂ 25 😊" ou "♀ 32"
        let label = `${icon} ${age}`;
        if (emoji) label += ` ${emoji}`;
        
        ctx.font = 'bold 12px Arial';
        const textW = ctx.measureText(label).width;
        const labelW = textW + 10;
        const labelH = 20;
        const labelX = box.x;
        const labelY = box.y - labelH - 2;
        
        // Fond du label
        ctx.fillStyle = color;
        ctx.fillRect(labelX, labelY, labelW, labelH);
        
        // Texte
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, labelX + 5, labelY + labelH / 2);
        
        // ===== PETIT INDICATEUR DE CONFIANCE (ligne fine en bas) =====
        const confW = box.width * genderProb;
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.5;
        ctx.fillRect(box.x, box.y + box.height, confW, 3);
        ctx.globalAlpha = 1;
    });
}

// Démarrer
function demarrerStream() {
    if (!modelesCharges) return;

    ws = new WebSocket(WS_URL);
    log('Connexion...');
    if (networkStatus) networkStatus.textContent = 'Connexion...';
    
    ws.onopen = () => {
        log('Connecté');
        statusDiv.textContent = 'Actif';
        if (statusDot) statusDot.classList.add('active');
        if (networkStatus) networkStatus.textContent = 'Connecté';
        if (placeholder) placeholder.style.display = 'none';
        if (videoActive) videoActive.style.display = 'block';
        startBtn.style.display = 'none';
        stopBtn.style.display = 'flex';
        screenshotBtn.style.display = 'flex';
        detectionActive = true;
        genderHistory.clear();
    };

    ws.onmessage = async (event) => {
        if (typeof event.data === 'string') {
            try {
                const data = JSON.parse(event.data);
                if (data.action === 'TAKE_SCREENSHOT') prendreScreenshot();
            } catch (e) {}
            return;
        }

        const url = URL.createObjectURL(event.data);
        if (img.src) URL.revokeObjectURL(img.src);
        img.src = url;
        img.onload = detecterVisages;

        frameCount++;
        const now = Date.now();
        if (now - lastTime >= 1000) {
            fpsDiv.textContent = frameCount;
            frameCount = 0;
            lastTime = now;
        }
    };

    ws.onerror = () => {
        statusDiv.textContent = 'Erreur';
        if (networkStatus) networkStatus.textContent = 'Erreur';
        log('Erreur connexion');
    };

    ws.onclose = () => {
        if (detectionActive) {
            statusDiv.textContent = 'Déconnecté';
            if (networkStatus) networkStatus.textContent = 'Déconnecté';
        }
    };
}

// Arrêter
function arreterStream() {
    detectionActive = false;
    if (ws) { ws.close(); ws = null; }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    genderHistory.clear();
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

startBtn.addEventListener('click', demarrerStream);
stopBtn.addEventListener('click', arreterStream);
screenshotBtn.addEventListener('click', prendreScreenshot);

document.addEventListener('DOMContentLoaded', () => {
    log('Init...');
    chargerModeles();
});