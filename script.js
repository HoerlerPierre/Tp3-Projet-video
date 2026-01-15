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
const videoContainer = document.getElementById('videoContainer');
const statsDiv = document.getElementById('stats');
const faceCountDiv = document.getElementById('faceCount');
const fpsDiv = document.getElementById('fps');
const detectionFpsDiv = document.getElementById('detectionFps');
const avgConfidenceDiv = document.getElementById('avgConfidence');

// Statistiques
let frameCount = 0;
let lastTime = Date.now();
let lastDetections = [];
let detectionCount = 0;
let lastDetectionTime = Date.now();
let lastDetectionTimestamp = 0;

// Charger les modèles SSD MobilenetV1
async function chargerModeles() {
    try {
        statusDiv.innerHTML = '<span class="loading"></span>Chargement du modèle...';
        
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

// Détection de visages avec SSD MobilenetV1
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

// Dessiner les détections sur le canvas
function dessinerDetections(detections) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    detections.forEach((detection, index) => {
        const box = detection.box;
        const confidence = Math.round(detection.score * 100);
        
        let color;
        if (confidence >= 80) {
            color = '#4CAF50';
        } else if (confidence >= 60) {
            color = '#FF9800';
        } else {
            color = '#F44336';
        }
        
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.strokeRect(box.x, box.y, box.width, box.height);
        
        const cornerLength = 12;
        ctx.lineWidth = 3;
        
        ctx.beginPath();
        ctx.moveTo(box.x, box.y + cornerLength);
        ctx.lineTo(box.x, box.y);
        ctx.lineTo(box.x + cornerLength, box.y);
        ctx.stroke();
        
        ctx.beginPath();
        ctx.moveTo(box.x + box.width - cornerLength, box.y);
        ctx.lineTo(box.x + box.width, box.y);
        ctx.lineTo(box.x + box.width, box.y + cornerLength);
        ctx.stroke();
        
        ctx.beginPath();
        ctx.moveTo(box.x, box.y + box.height - cornerLength);
        ctx.lineTo(box.x, box.y + box.height);
        ctx.lineTo(box.x + cornerLength, box.y + box.height);
        ctx.stroke();
        
        ctx.beginPath();
        ctx.moveTo(box.x + box.width - cornerLength, box.y + box.height);
        ctx.lineTo(box.x + box.width, box.y + box.height);
        ctx.lineTo(box.x + box.width, box.y + box.height - cornerLength);
        ctx.stroke();
        
        const label = `#${index + 1} - ${confidence}%`;
        
        ctx.font = '12px Share Tech Mono, monospace';
        const textWidth = ctx.measureText(label).width;
        
        ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
        ctx.fillRect(box.x, box.y - 22, textWidth + 10, 20);
        
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.strokeRect(box.x, box.y - 22, textWidth + 10, 20);
        
        ctx.fillStyle = color;
        ctx.fillText(label, box.x + 5, box.y - 8);
    });
}

// Démarrer le stream WebSocket
function demarrerStream() {
    if (!modelesCharges) return;

    ws = new WebSocket(WS_URL);
    
    ws.onopen = () => {
        console.log('[WebSocket] Connecté');
        statusDiv.innerHTML = 'Surveillance active';
        videoContainer.style.display = 'inline-block';
        statsDiv.style.display = 'flex';
        startBtn.style.display = 'none';
        stopBtn.style.display = 'inline-block';
        detectionActive = true;
    };

    ws.onmessage = (event) => {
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
        statusDiv.innerHTML = 'Erreur de connexion';
    };

    ws.onclose = () => {
        console.log('[WebSocket] Fermé');
        if (detectionActive) {
            statusDiv.innerHTML = 'Connexion perdue';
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
    videoContainer.style.display = 'none';
    statsDiv.style.display = 'none';
    startBtn.style.display = 'inline-block';
    stopBtn.style.display = 'none';
    statusDiv.innerHTML = 'Surveillance arrêtée';
}

// Event listeners
startBtn.addEventListener('click', demarrerStream);
stopBtn.addEventListener('click', arreterStream);

// Initialisation au chargement de la page
document.addEventListener('DOMContentLoaded', () => {
    chargerModeles();
});