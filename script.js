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
        
        // Charger le modèle SSD MobilenetV1 (meilleure détection que TinyFace)
        await faceapi.nets.ssdMobilenetv1.loadFromUri(modelURL);
        
        modelesCharges = true;
        statusDiv.innerHTML = 'Système prêt';
        startBtn.disabled = false;
    } catch (error) {
        console.error('Erreur chargement modèles:', error);
        statusDiv.innerHTML = '✗ CRITICAL ERROR - SYSTEM FAILURE';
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
        // Détection SSD avec options optimisées
        const detections = await faceapi.detectAllFaces(
            img,
            new faceapi.SsdMobilenetv1Options({
                minConfidence: 0.3, // Seuil de confiance (0.2-0.5)
                maxResults: 50      // Maximum de visages détectés
            })
        );

        lastDetections = detections;
        dessinerDetections(detections);

        // Calculer confiance moyenne
        if (detections.length > 0) {
            const avgConf = detections.reduce((sum, d) => sum + d.score, 0) / detections.length;
            avgConfidenceDiv.textContent = Math.round(avgConf * 100) + '%';
        } else {
            avgConfidenceDiv.textContent = '0%';
        }

        // Mettre à jour compteur
        faceCountDiv.textContent = detections.length;
        
        // Calculer FPS détection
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
// Dessiner les détections sur le canvas (Style HUD Militaire)
function dessinerDetections(detections) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Dessiner un réticule central (optionnel, pour le style)
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    ctx.strokeStyle = 'rgba(0, 255, 65, 0.3)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - 20, cy); ctx.lineTo(cx + 20, cy);
    ctx.moveTo(cx, cy - 20); ctx.lineTo(cx, cy + 20);
    ctx.stroke();

    detections.forEach((detection, index) => {
        const box = detection.box;
        const confidence = Math.round(detection.score * 100);
        
        // Palette de couleurs tactique
        let color, glowColor;
        if (confidence >= 80) {
            color = '#00ff41';      // Vert (Lock solide)
            glowColor = 'rgba(0, 255, 65, 0.5)';
        } else if (confidence >= 60) {
            color = '#ffcc00';      // Ambre (Analyse en cours)
            glowColor = 'rgba(255, 204, 0, 0.5)';
        } else {
            color = '#ff3333';      // Rouge (Signal faible)
            glowColor = 'rgba(255, 51, 51, 0.5)';
        }
        
        // Effet de lueur (Glow)
        ctx.shadowBlur = 10;
        ctx.shadowColor = glowColor;

        // Coins de visée (au lieu d'un rectangle complet)
        const cornerLen = box.width * 0.2; // Taille des coins proportionnelle
        ctx.lineWidth = 3;
        ctx.strokeStyle = color;
        
        ctx.beginPath();
        // Haut-Gauche
        ctx.moveTo(box.x, box.y + cornerLen);
        ctx.lineTo(box.x, box.y);
        ctx.lineTo(box.x + cornerLen, box.y);
        // Haut-Droit
        ctx.moveTo(box.x + box.width - cornerLen, box.y);
        ctx.lineTo(box.x + box.width, box.y);
        ctx.lineTo(box.x + box.width, box.y + cornerLen);
        // Bas-Droit
        ctx.moveTo(box.x + box.width, box.y + box.height - cornerLen);
        ctx.lineTo(box.x + box.width, box.y + box.height);
        ctx.lineTo(box.x + box.width - cornerLen, box.y + box.height);
        // Bas-Gauche
        ctx.moveTo(box.x + cornerLen, box.y + box.height);
        ctx.lineTo(box.x, box.y + box.height);
        ctx.lineTo(box.x, box.y + box.height - cornerLen);
        ctx.stroke();
        
        // Reset shadow pour le texte
        ctx.shadowBlur = 0;

        // Ligne fine reliant les coins (cadre complet très fin)
        ctx.lineWidth = 1;
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.5;
        ctx.strokeRect(box.x, box.y, box.width, box.height);
        ctx.globalAlpha = 1.0;

        // Label style militaire
        const label = `TARGET [${index + 1}]`;
        const data = `CONF: ${confidence}%`;
        
        ctx.font = 'bold 12px "Share Tech Mono", monospace';
        const labelWidth = ctx.measureText(label + " " + data).width;
        
        // Fond du label (Barre tactique)
        ctx.fillStyle = color;
        ctx.fillRect(box.x, box.y - 20, labelWidth + 10, 20);
        
        // Texte
        ctx.fillStyle = '#000'; // Texte noir sur fond coloré pour contraste max
        ctx.fillText(`${label} | ${data}`, box.x + 5, box.y - 6);
    });
}

// Démarrer le stream WebSocket
function demarrerStream() {
    if (!modelesCharges) return;

    ws = new WebSocket(WS_URL);
    
    ws.onopen = () => {
        console.log('[WebSocket] Connecté');
        statusDiv.innerHTML = '▮▮▮ SURVEILLANCE ACTIVE - OPERATION IN PROGRESS';
        videoContainer.style.display = 'inline-block';
        statsDiv.style.display = 'grid';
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

        // Calculer FPS vidéo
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
        statusDiv.innerHTML = '✗ CONNECTION FAILURE - CHECK NETWORK';
    };

    ws.onclose = () => {
        console.log('[WebSocket] Fermé');
        if (detectionActive) {
            statusDiv.innerHTML = '○ FEED TERMINATED - RECONNECTION REQUIRED';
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
    statusDiv.innerHTML = '○ OPERATION TERMINATED - STANDBY MODE';
}

// Event listeners
startBtn.addEventListener('click', demarrerStream);
stopBtn.addEventListener('click', arreterStream);

// Initialisation au chargement de la page
document.addEventListener('DOMContentLoaded', () => {
    chargerModeles();
});