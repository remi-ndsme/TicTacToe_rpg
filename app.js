const UKURAN = 16;
const BASE_DMG = 10;

const daftarMenang = [
  [0,1,2],[1,2,3], [4,5,6],[5,6,7], [8,9,10],[9,10,11], [12,13,14],[13,14,15],
  [0,4,8],[4,8,12], [1,5,9],[5,9,13], [2,6,10],[6,10,14], [3,7,11],[7,11,15],
  [0,5,10],[5,10,15], [1,6,11], [4,9,14],
  [2,5,8], [3,6,9],[6,9,12], [7,10,13]
];

const POWER_LIST = [
  { id: "crit", icon: "💥", label: "Critical (+15 Dmg)", desc: "Critical: Serangan berikutnya +15 Damage" },
  { id: "heal", icon: "💚", label: "Heal (+20 HP)", desc: "Heal: Pulihkan +20 HP langsung" },
  { id: "freeze", icon: "❄️", label: "Freeze (Lewati 1 turn)", desc: "Freeze: Bekukan lawan (lewati 1 giliran)" },
  { id: "poison", icon: "☠️", label: "Poison (5 Dmg x 3)", desc: "Poison: Racun 5 Damage selama 3 giliran" },
  { id: "shield", icon: "🛡️", label: "Shield (-50% Dmg)", desc: "Shield: Kurangi 50% Damage serangan lawan" }
];

let mode = "AI";
let maxHpX = 100, maxHpO = 120;
let papan, itemPapan, hpX, hpO, comboX, comboO, lastIdx;
let buffX, buffO, selesai, giliran, terkunci, hostTransitioning, polaHighlight, timerAksi, timerGiliran;

// Online state (PeerJS)
const PEER_PREFIX = "tttrpg-";
const TURN_STORAGE_KEY = "tttrpg_turn_custom";
const DEFAULT_STUN_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:global.stun.twilio.com:3478" },
  { urls: "stun:stun.relay.metered.ca:80" }
];
const TURN_SERVERS = Array.isArray(window.TTTRPG_TURN_SERVERS) ? window.TTTRPG_TURN_SERVERS : [];
let activePeerConfig = {
  config: {
    iceTransportPolicy: "all",
    iceCandidatePoolSize: 4,
    iceServers: [...DEFAULT_STUN_SERVERS, ...TURN_SERVERS]
  }
};
let peer = null;
let conn = null;
let myRole = null; // "X" (host) atau "O" (guest)
let roomCode = "";
let roomRetryCount = 0;
let connectionState = "idle"; // "idle" | "connecting" | "connected" | "reconnecting" | "disconnected"
let pendingFx = [];
let currentPopup = null;
let myUsername = "";
let usernameX = "Player X";
let usernameO = "Player O";
let myAvatar = "warrior";
let avatarX = "warrior";
let avatarO = "paladin";
let scoreX = 0;
let scoreO = 0;
let timerJoinTimeout = null;
let timerRoomRetry = null;
let pendingGuestHello = null;
let pendingInitialState = null;
let peerConfigPromise = null;
let audioCtx = null;
let isMuted = false;
let unreadChatCount = 0;

const AVATAR_PATHS = {
  warrior: `<path d="M14.5 17.5 3 6V3h3l11.5 11.5"/><path d="M13 19l6-6"/><path d="M16 16l4 4"/>`,
  paladin: `<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>`,
  mage: `<path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1 1.275-1.275L12 3Z"/>`,
  rogue: `<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>`,
  skull: `<circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><path d="M8 20v2h8v-2"/><path d="m12.5 17-.5-1-.5 1h1z"/><path d="M16 20a2 2 0 0 0 1.56-3.25 8 8 0 1 0-11.12 0A2 2 0 0 0 8 20"/>`,
  bot: `<rect width="18" height="10" x="3" y="11" rx="2"/><circle cx="12" cy="5" r="2"/><path d="M12 7v4"/><line x1="8" x2="8" y1="16" y2="16"/><line x1="16" x2="16" y1="16" y2="16"/>`
};

function safeStorageGet(key) {
  try { return window.localStorage.getItem(key) || ""; } catch (e) { return ""; }
}

function safeStorageSet(key, val) {
  try { window.localStorage.setItem(key, val); } catch (e) {}
}

function getAvatarSvg(key, color) {
  const paths = AVATAR_PATHS[key] || AVATAR_PATHS.warrior;
  return `<svg class="ico ico-lg" style="color:${color}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
}

function pilihAvatar(key) {
  if (!AVATAR_PATHS[key]) return;
  myAvatar = key;
  document.querySelectorAll("#avatarPicker .avatar-opt").forEach(btn => {
    btn.classList.toggle("selected", btn.dataset.avatar === key);
  });
  safeStorageSet("tttrpg_avatar", key);
}

function playSfx(jenis) {
  if (isMuted) return;
  try {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      audioCtx = new Ctx();
    }
    if (audioCtx.state === "suspended") audioCtx.resume();
    const now = audioCtx.currentTime;

    const tone = (freq, dur, type = "sine", vol = 0.08, delay = 0, endFreq = null) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + delay);
      if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, now + delay + dur);
      gain.gain.setValueAtTime(vol, now + delay);
      gain.gain.exponentialRampToValueAtTime(0.001, now + delay + dur);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + delay);
      osc.stop(now + delay + dur);
    };

    if (jenis === "place") tone(420, 0.07, "triangle", 0.07, 0, 560);
    else if (jenis === "attack") tone(190, 0.16, "sawtooth", 0.09, 0, 70);
    else if (jenis === "crit") { tone(260, 0.18, "sawtooth", 0.11, 0, 65); tone(520, 0.12, "square", 0.06, 0.04, 180); }
    else if (jenis === "heal") { tone(523, 0.1, "sine", 0.07, 0); tone(659, 0.14, "sine", 0.07, 0.07); }
    else if (jenis === "freeze") tone(880, 0.18, "sine", 0.06, 0, 1320);
    else if (jenis === "poison") tone(150, 0.18, "triangle", 0.08, 0, 95);
    else if (jenis === "win") { tone(523, 0.12, "triangle", 0.08, 0); tone(659, 0.12, "triangle", 0.08, 0.1); tone(784, 0.22, "triangle", 0.09, 0.2); }
    else if (jenis === "lose") { tone(330, 0.15, "sawtooth", 0.07, 0, 220); tone(220, 0.25, "sawtooth", 0.07, 0.14, 130); }
    else if (jenis === "chat") tone(720, 0.07, "sine", 0.04, 0, 880);
  } catch (e) {}
}

function toggleMute() {
  isMuted = !isMuted;
  safeStorageSet("tttrpg_muted", isMuted ? "1" : "0");
  updateMuteBtn();
}

function updateMuteBtn() {
  const btn = document.getElementById("btnMute");
  if (!btn) return;
  btn.innerHTML = isMuted
    ? `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="22" x2="16" y1="9" y2="15"/><line x1="16" x2="22" y1="9" y2="15"/></svg> Bisu`
    : `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg> Suara`;
}

function updateScoreUI() {
  document.getElementById("scoreXText").textContent = scoreX;
  document.getElementById("scoreOText").textContent = scoreO;
}

function syncUsername(val) {
  myUsername = val.slice(0, 16);
  const menuEl = document.getElementById("inputUsernameMenu");
  const lobbyEl = document.getElementById("inputUsernameLobby");
  if (menuEl && menuEl.value !== myUsername) menuEl.value = myUsername;
  if (lobbyEl && lobbyEl.value !== myUsername) lobbyEl.value = myUsername;
  safeStorageSet("tttrpg_username", myUsername);
}

function getMyDisplayName(fallback) {
  const bersih = myUsername.trim();
  return bersih || fallback;
}

function mulaiMode(pilihan) {
  mode = pilihan;
  scoreX = 0;
  scoreO = 0;
  updateScoreUI();
  document.getElementById("menuMode").classList.add("hidden");
  document.getElementById("onlineLobby").classList.add("hidden");
  document.getElementById("gameArea").classList.remove("hidden");

  const onlineBadge = document.getElementById("onlineBadge");
  const chatBox = document.getElementById("onlineChatBox");
  const chatBtn = document.getElementById("chatToggleBtn");
  const gameAreaEl = document.getElementById("gameArea");
  toggleChatDrawer(false);
  toggleChatMinimize(false);
  unreadChatCount = 0;
  updateUnreadBadge();
  if (mode === "ONLINE") {
    gameAreaEl.classList.add("online-layout");
    document.body.classList.toggle("online-sidebar-open", window.innerWidth >= 1025);
    onlineBadge.classList.remove("hidden");
    setConnectionStatus(conn && conn.open ? "connected" : "connecting");
    chatBox.classList.remove("hidden");
    chatBtn.classList.add("online-aktif");
    clearChatLog();
    tambahChatLog(null, "Terhubung ke room " + roomCode + ".", "sys");
    maxHpX = 100; maxHpO = 100;
    document.getElementById("labelMode").textContent = "ONLINE PVP - 1V1";
    if (myRole === "X") {
      usernameX = getMyDisplayName("Player X");
      usernameO = pendingGuestHello ? pendingGuestHello.name : "Player O";
      avatarX = myAvatar;
      avatarO = pendingGuestHello ? pendingGuestHello.avatar : "paladin";
      pendingGuestHello = null;
    } else {
      usernameX = "Player X";
      usernameO = getMyDisplayName("Player O");
      avatarX = "warrior";
      avatarO = myAvatar;
    }
    document.getElementById("namaX").textContent = `${usernameX} (X)`;
    document.getElementById("namaO").textContent = `${usernameO} (O)`;
    document.getElementById("avatarX").innerHTML = getAvatarSvg(avatarX, "#3b82f6");
    document.getElementById("avatarO").innerHTML = getAvatarSvg(avatarO, "#ef4444");
    if (myRole === "X") {
      reset();
    } else if (pendingInitialState) {
      const stateToApply = pendingInitialState;
      pendingInitialState = null;
      terapkanStateOnline(stateToApply);
    }
    return;
  }

  gameAreaEl.classList.remove("online-layout");
  document.body.classList.remove("online-sidebar-open");
  onlineBadge.classList.add("hidden");
  chatBox.classList.add("hidden");
  chatBtn.classList.remove("online-aktif");
  if (mode === "AI") {
    maxHpX = 100; maxHpO = 120;
    usernameX = getMyDisplayName("Kamu");
    avatarX = myAvatar;
    avatarO = "bot";
    document.getElementById("labelMode").textContent = "VS AI - HARD MODE";
    document.getElementById("namaX").textContent = `${usernameX} (X)`;
    document.getElementById("namaO").textContent = "AI Boss (O)";
    document.getElementById("avatarX").innerHTML = getAvatarSvg(avatarX, "#3b82f6");
    document.getElementById("avatarO").innerHTML = getAvatarSvg("bot", "#ef4444");
  } else {
    maxHpX = 100; maxHpO = 100;
    avatarX = myAvatar;
    avatarO = "paladin";
    document.getElementById("labelMode").textContent = "PVP - 2 PEMAIN";
    document.getElementById("namaX").textContent = "P1 (X)";
    document.getElementById("namaO").textContent = "P2 (O)";
    document.getElementById("avatarX").innerHTML = getAvatarSvg(avatarX, "#3b82f6");
    document.getElementById("avatarO").innerHTML = getAvatarSvg(avatarO, "#ef4444");
  }
  reset();
}

function setConnectionStatus(state) {
  connectionState = state;
  const badge = document.getElementById("onlineBadge");
  if (!badge) return;
  badge.classList.remove("status-connecting", "status-connected", "status-reconnecting", "status-disconnected");
  if (state === "idle") {
    badge.textContent = "";
    return;
  }
  const labels = {
    connecting: `🟡 Connecting... • Room ${roomCode}`,
    connected: `🟢 Connected • Room ${roomCode} • Kamu: ${myRole || "-"}`,
    reconnecting: `🟠 Reconnecting... • Room ${roomCode}`,
    disconnected: `🔴 Disconnected • Room ${roomCode}`
  };
  badge.classList.add(`status-${state}`);
  badge.textContent = labels[state] || "";
}

function isValidBoardIndex(idx) {
  return typeof idx === "number" && Number.isInteger(idx) && idx >= 0 && idx < UKURAN;
}

function tutupKoneksiOnline() {
  clearTimeout(timerJoinTimeout);
  timerJoinTimeout = null;
  clearTimeout(timerRoomRetry);
  timerRoomRetry = null;
  pendingGuestHello = null;
  pendingInitialState = null;
  const oldConn = conn;
  conn = null;
  if (oldConn) {
    try { oldConn.close(); } catch (e) {}
  }
  const oldPeer = peer;
  peer = null;
  if (oldPeer) {
    try { oldPeer.destroy(); } catch (e) {}
  }
  myRole = null;
  roomCode = "";
  roomRetryCount = 0;
  setConnectionStatus("idle");
}

function kembaliMenu() {
  clearTimeout(timerAksi);
  clearTimeout(timerGiliran);
  toggleChatDrawer(false);
  document.getElementById("chatToggleBtn").classList.remove("online-aktif");
  document.getElementById("gameArea").classList.remove("online-layout");
  document.body.classList.remove("online-sidebar-open");
  mode = "MENU";
  tutupKoneksiOnline();
  document.getElementById("popup").classList.remove("tampil");
  document.getElementById("gameArea").classList.add("hidden");
  document.getElementById("onlineLobby").classList.add("hidden");
  document.getElementById("menuMode").classList.remove("hidden");
  resetLobbyUI();
}

function resetLobbyUI() {
  document.getElementById("roomCreatedArea").classList.add("hidden");
  document.getElementById("btnBuatRoom").disabled = false;
  document.getElementById("btnGabungRoom").disabled = false;
  document.getElementById("boxBuatRoom").classList.remove("hidden");
  document.getElementById("boxGabungRoom").classList.remove("hidden");
  document.getElementById("lobbyStatus").textContent = "";
  document.getElementById("lobbyStatus").style.color = "#d4d4d8";
}

function getCustomTurnServer() {
  try {
    const raw = safeStorageGet(TURN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.urls === "string" && parsed.urls.trim()) {
      const entry = { urls: parsed.urls.trim() };
      if (parsed.username) entry.username = String(parsed.username);
      if (parsed.credential) entry.credential = String(parsed.credential);
      return entry;
    }
  } catch (e) {}
  return null;
}

function updateTurnStatusUI(modeText, isActive) {
  const pill = document.getElementById("turnStatusPill");
  if (!pill) return;
  pill.textContent = modeText;
  pill.classList.toggle("aktif", Boolean(isActive));
}

function syncTurnFormInputs() {
  const custom = getCustomTurnServer();
  const urlEl = document.getElementById("inputTurnUrl");
  const userEl = document.getElementById("inputTurnUser");
  const passEl = document.getElementById("inputTurnPass");
  if (urlEl) urlEl.value = custom ? custom.urls : "";
  if (userEl) userEl.value = custom && custom.username ? custom.username : "";
  if (passEl) passEl.value = custom && custom.credential ? custom.credential : "";
}

function mergeUniqueIceServers(...groups) {
  const merged = [];
  const seen = new Set();
  groups.forEach(list => {
    if (!Array.isArray(list)) return;
    list.forEach(server => {
      if (!server || !server.urls) return;
      const sig = JSON.stringify({
        urls: server.urls,
        username: server.username || "",
        credential: server.credential || ""
      });
      if (seen.has(sig)) return;
      seen.add(sig);
      merged.push(server);
    });
  });
  return merged;
}

function simpanTurnCustom() {
  const urls = (document.getElementById("inputTurnUrl")?.value || "").trim();
  const username = (document.getElementById("inputTurnUser")?.value || "").trim();
  const credential = (document.getElementById("inputTurnPass")?.value || "").trim();
  if (!urls) {
    return setLobbyStatus("Masukkan URL server TURN terlebih dahulu.", "#e4e4e7");
  }
  safeStorageSet(TURN_STORAGE_KEY, JSON.stringify({ urls, username, credential }));
  loadPeerConfig(true);
  setLobbyStatus("Pengaturan TURN lokal disimpan.", "#86efac");
}

function resetTurnCustom() {
  try { window.localStorage.removeItem(TURN_STORAGE_KEY); } catch (e) {}
  syncTurnFormInputs();
  updateTurnStatusUI("STUN", false);
  loadPeerConfig(true);
  setLobbyStatus("Pengaturan TURN lokal dihapus.", "#d4d4d8");
}

async function loadPeerConfig(force = false) {
  const custom = getCustomTurnServer();
  if (custom) {
    peerConfigPromise = null;
    activePeerConfig = {
      config: {
        iceTransportPolicy: "all",
        iceCandidatePoolSize: 4,
        iceServers: mergeUniqueIceServers(DEFAULT_STUN_SERVERS, TURN_SERVERS, [custom])
      }
    };
    updateTurnStatusUI("TURN Lokal", true);
    return activePeerConfig;
  }

  if (!force && peerConfigPromise) return peerConfigPromise;

  const task = (async () => {
    if (window.location.protocol === "http:" || window.location.protocol === "https:") {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 7000);
        const res = await fetch("/api/turn", { signal: controller.signal, cache: "no-store" });
        clearTimeout(timer);
        if (res.ok) {
          const data = await res.json();
          if (data && Array.isArray(data.iceServers) && data.iceServers.length > 0) {
            activePeerConfig = {
              config: {
                iceTransportPolicy: "all",
                iceCandidatePoolSize: 4,
                iceServers: mergeUniqueIceServers(data.iceServers, TURN_SERVERS)
              }
            };
            updateTurnStatusUI(data.turnEnabled ? "TURN Server" : "STUN", Boolean(data.turnEnabled));
            return activePeerConfig;
          }
        }
      } catch (e) {}
    }

    activePeerConfig = {
      config: {
        iceTransportPolicy: "all",
        iceCandidatePoolSize: 4,
        iceServers: mergeUniqueIceServers(DEFAULT_STUN_SERVERS, TURN_SERVERS)
      }
    };
    updateTurnStatusUI(TURN_SERVERS.length > 0 ? "TURN Config" : "STUN", TURN_SERVERS.length > 0);
    return activePeerConfig;
  })();

  peerConfigPromise = task;
  try {
    return await task;
  } finally {
    if (peerConfigPromise === task) peerConfigPromise = null;
  }
}

function bukaLobbyOnline() {
  mode = "MENU";
  tutupKoneksiOnline();
  resetLobbyUI();
  syncTurnFormInputs();
  loadPeerConfig();
  document.getElementById("menuMode").classList.add("hidden");
  document.getElementById("onlineLobby").classList.remove("hidden");
}

function setLobbyStatus(teks, warna = "#d4d4d8") {
  const el = document.getElementById("lobbyStatus");
  el.textContent = teks;
  el.style.color = warna;
}

function generateRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 5; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function formatPeerError(err) {
  const type = err && err.type ? err.type : "";
  if (type === "peer-unavailable") return "Room tidak ditemukan. Pastikan kode benar & host masih membuka room.";
  if (type === "unavailable-id") return "Kode room sedang dipakai. Coba lagi.";
  if (type === "network" || type === "socket-error" || type === "socket-closed") {
    return "Koneksi ke server online terputus. Cek jaringan internet.";
  }
  if (type === "webrtc") return "Koneksi WebRTC diblokir jaringan. Coba aktifkan TURN atau ganti jaringan.";
  if (type === "server-error") return "Server online sedang gangguan. Coba beberapa saat lagi.";
  return type || (err && err.message) || "Kesalahan tidak diketahui";
}

function initHostPeer() {
  clearTimeout(timerRoomRetry);
  timerRoomRetry = null;
  roomCode = generateRoomCode();
  myRole = "X";
  if (peer) {
    try { peer.destroy(); } catch (e) {}
    peer = null;
  }

  const hostPeer = new Peer(PEER_PREFIX + roomCode, activePeerConfig);
  peer = hostPeer;
  hostPeer.on("open", () => {
    if (peer !== hostPeer) return;
    roomRetryCount = 0;
    document.getElementById("displayRoomCode").textContent = roomCode;
    document.getElementById("roomCreatedArea").classList.remove("hidden");
    setLobbyStatus("Menunggu lawan bergabung...", "#d4d4d8");
    if (conn && conn.open) setConnectionStatus("connected");
  });
  hostPeer.on("connection", (incoming) => {
    if (peer !== hostPeer) return;
    if (conn && conn.open) {
      incoming.close();
      return;
    }
    if (conn && conn !== incoming) {
      try { conn.close(); } catch (e) {}
    }
    conn = incoming;
    pendingGuestHello = null;
    setConnectionStatus("connecting");
    pasangListenerKoneksi();
    const handleOpen = () => {
      if (conn !== incoming || incoming._handledOpen) return;
      incoming._handledOpen = true;
      pasangIceListener(incoming);
      setConnectionStatus("connected");
      mulaiMode("ONLINE");
    };
    if (incoming.open) {
      handleOpen();
    } else {
      incoming.on("open", handleOpen);
    }
  });
  hostPeer.on("disconnected", () => {
    if (peer !== hostPeer || hostPeer.destroyed || !myRole) return;
    if (!(conn && conn.open)) {
      if (mode === "ONLINE") {
        setConnectionStatus("reconnecting");
        tambahChatLog(null, "Koneksi signaling terputus, mencoba menyambung ulang...", "sys");
      } else {
        setLobbyStatus("Koneksi signaling terputus, menyambung ulang...", "#a1a1aa");
      }
    }
    try { hostPeer.reconnect(); } catch (e) {}
  });
  hostPeer.on("error", (err) => {
    if (peer !== hostPeer) return;
    if (err && err.type === "unavailable-id" && roomRetryCount < 5 && !(conn && conn.open)) {
      roomRetryCount += 1;
      setLobbyStatus("Kode bentrok, membuat kode baru...", "#a1a1aa");
      timerRoomRetry = setTimeout(() => {
        if (peer === hostPeer && !hostPeer.destroyed) initHostPeer();
      }, 250);
      return;
    }
    if (conn && conn.open && (err?.type === "network" || err?.type === "socket-error" || err?.type === "socket-closed")) {
      return;
    }
    tutupKoneksiOnline();
    setConnectionStatus("disconnected");
    setLobbyStatus("Gagal membuat room: " + formatPeerError(err), "#e4e4e7");
    document.getElementById("btnBuatRoom").disabled = false;
    document.getElementById("boxGabungRoom").classList.remove("hidden");
  });
}

async function buatRoom() {
  if (typeof Peer === "undefined") {
    return setLobbyStatus("Library online gagal dimuat. Cek koneksi internet.", "#e4e4e7");
  }
  tutupKoneksiOnline();
  document.getElementById("btnBuatRoom").disabled = true;
  document.getElementById("boxGabungRoom").classList.add("hidden");
  setLobbyStatus("Menyiapkan koneksi & membuat room...", "#a1a1aa");
  await loadPeerConfig();
  initHostPeer();
}

async function gabungRoom() {
  if (typeof Peer === "undefined") {
    return setLobbyStatus("Library online gagal dimuat. Cek koneksi internet.", "#e4e4e7");
  }
  const kode = document.getElementById("inputRoomCode").value.trim().toUpperCase();
  if (kode.length < 4) {
    return setLobbyStatus("Masukkan kode room yang valid.", "#e4e4e7");
  }
  tutupKoneksiOnline();
  roomCode = kode;
  myRole = "O";
  document.getElementById("btnGabungRoom").disabled = true;
  document.getElementById("boxBuatRoom").classList.add("hidden");
  setLobbyStatus(`Menghubungkan ke room ${roomCode}...`, "#a1a1aa");
  await loadPeerConfig();

  const guestPeer = new Peer(activePeerConfig);
  peer = guestPeer;
  setConnectionStatus("connecting");
  timerJoinTimeout = setTimeout(() => {
    if (peer !== guestPeer || (conn && conn.open)) return;
    tutupKoneksiOnline();
    setConnectionStatus("disconnected");
    setLobbyStatus("Room tidak ditemukan atau jaringan memblokir WebRTC.", "#e4e4e7");
    document.getElementById("btnGabungRoom").disabled = false;
    document.getElementById("boxBuatRoom").classList.remove("hidden");
  }, 20000);

  guestPeer.on("open", () => {
    if (peer !== guestPeer || guestPeer.destroyed) return;
    const outgoing = guestPeer.connect(PEER_PREFIX + roomCode, { reliable: true });
    conn = outgoing;
    pasangListenerKoneksi();
    const handleOpen = () => {
      if (conn !== outgoing || outgoing._handledOpen) return;
      outgoing._handledOpen = true;
      clearTimeout(timerJoinTimeout);
      timerJoinTimeout = null;
      pasangIceListener(outgoing);
      setConnectionStatus("connected");
      mulaiMode("ONLINE");
      kirimPesan({ type: "hello", name: getMyDisplayName("Player O"), avatar: myAvatar });
    };
    if (outgoing.open) {
      handleOpen();
    } else {
      outgoing.on("open", handleOpen);
    }
  });
  guestPeer.on("disconnected", () => {
    if (peer !== guestPeer || guestPeer.destroyed || !myRole) return;
    if (!(conn && conn.open)) {
      if (mode === "ONLINE") {
        setConnectionStatus("reconnecting");
        tambahChatLog(null, "Koneksi signaling terputus, mencoba menyambung ulang...", "sys");
      } else {
        setLobbyStatus("Koneksi signaling terputus, menyambung ulang...", "#a1a1aa");
      }
    }
    try { guestPeer.reconnect(); } catch (e) {}
  });
  guestPeer.on("error", (err) => {
    if (peer !== guestPeer) return;
    if (conn && conn.open && (err?.type === "network" || err?.type === "socket-error" || err?.type === "socket-closed")) {
      return;
    }
    const pesan = formatPeerError(err);
    tutupKoneksiOnline();
    setConnectionStatus("disconnected");
    setLobbyStatus("Tidak bisa terhubung ke room: " + pesan, "#e4e4e7");
    document.getElementById("btnGabungRoom").disabled = false;
    document.getElementById("boxBuatRoom").classList.remove("hidden");
  });
}

function salinFallback(teks) {
  const ta = document.createElement("textarea");
  ta.value = teks;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.top = "-9999px";
  ta.style.left = "-9999px";
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  ta.setSelectionRange(0, teks.length);
  let ok = false;
  try { ok = document.execCommand("copy"); } catch (e) {}
  document.body.removeChild(ta);
  return ok;
}

function flashTombolSalin(btnId, berhasil) {
  const btn = document.getElementById(btnId);
  if (!btn) return;
  if (!btn.dataset.origHtml) btn.dataset.origHtml = btn.innerHTML;
  btn.textContent = berhasil ? "✓ Tersalin" : "Gagal salin";
  clearTimeout(btn._copyTimer);
  btn._copyTimer = setTimeout(() => {
    if (btn.dataset.origHtml) btn.innerHTML = btn.dataset.origHtml;
  }, 1500);
}

async function salinTeks(teks, pesanSukses, btnId) {
  if (!teks) return;
  let berhasil = false;
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(teks);
      berhasil = true;
    } catch (e) {}
  }
  if (!berhasil) {
    berhasil = salinFallback(teks);
  }
  flashTombolSalin(btnId, berhasil);
  if (berhasil) {
    setLobbyStatus(pesanSukses, "#ffffff");
  } else {
    setLobbyStatus("Salin manual: " + teks, "#e4e4e7");
  }
}

function salinKodeRoom() {
  salinTeks(roomCode, "Kode room disalin: " + roomCode, "btnSalinKode");
}

function salinLinkRoom() {
  const baseUrl = window.location.href.split("?")[0].split("#")[0];
  const url = `${baseUrl}?room=${roomCode}`;
  salinTeks(url, "Link undangan disalin!", "btnSalinLink");
}

function pasangIceListener(activeConn) {
  if (!activeConn || !activeConn.peerConnection || activeConn._iceListenerAttached) return;
  activeConn._iceListenerAttached = true;
  const pc = activeConn.peerConnection;
  const syncIce = () => {
    if (mode !== "ONLINE" || activeConn !== conn) return;
    const iceState = pc.iceConnectionState;
    if (iceState === "checking" || iceState === "new") {
      if (!activeConn.open) setConnectionStatus("connecting");
    } else if (iceState === "connected" || iceState === "completed") {
      setConnectionStatus("connected");
    } else if (iceState === "disconnected") {
      setConnectionStatus("reconnecting");
    } else if (iceState === "failed" || iceState === "closed") {
      setConnectionStatus("disconnected");
    }
  };
  pc.addEventListener("iceconnectionstatechange", syncIce);
}

function pasangListenerKoneksi() {
  const activeConn = conn;
  if (!activeConn) return;
  pasangIceListener(activeConn);

  activeConn.on("data", (data) => {
    if (activeConn !== conn || !data || typeof data !== "object" || !data.type) return;
    if (data.type === "hello" && myRole === "X") {
      const nextName = (typeof data.name === "string" ? data.name : "").trim().slice(0, 16) || "Player O";
      const nextAvatar = AVATAR_PATHS[data.avatar] ? data.avatar : "paladin";
      if (mode !== "ONLINE" || !Array.isArray(papan) || papan.length !== UKURAN) {
        pendingGuestHello = { name: nextName, avatar: nextAvatar };
        return;
      }
      usernameO = nextName;
      avatarO = nextAvatar;
      document.getElementById("namaO").textContent = `${usernameO} (O)`;
      document.getElementById("avatarO").innerHTML = getAvatarSvg(avatarO, "#ef4444");
      kirimStateOnline(document.getElementById("status").textContent);
    } else if (data.type === "move" && myRole === "X") {
      if (mode !== "ONLINE" || !Array.isArray(papan) || papan.length !== UKURAN) return;
      if (
        selesai ||
        hostTransitioning ||
        polaHighlight.length > 0 ||
        giliran !== "O" ||
        !isValidBoardIndex(data.idx) ||
        papan[data.idx] !== ""
      ) {
        if (!hostTransitioning && polaHighlight.length === 0) {
          kirimStateOnline(document.getElementById("status").textContent);
        }
        return;
      }
      prosesLangkah(data.idx, "O");
    } else if (data.type === "reset" && myRole === "X") {
      if (mode === "ONLINE") reset();
    } else if (data.type === "emote") {
      if ((data.role === "X" || data.role === "O") && typeof data.text === "string") {
        tampilkanEmote(data.role, data.text.slice(0, 24));
      }
    } else if (data.type === "chat") {
      if ((data.role === "X" || data.role === "O") && typeof data.text === "string") {
        const pengirim = data.role === "X" ? usernameX : usernameO;
        tambahChatLog(pengirim, data.text.slice(0, 120), data.role === "X" ? "x" : "o");
        playSfx("chat");
      }
    } else if (data.type === "state" && myRole === "O") {
      if (mode !== "ONLINE") {
        pendingInitialState = data;
        return;
      }
      terapkanStateOnline(data);
    }
  });
  activeConn.on("close", () => {
    if (activeConn !== conn) return;
    conn = null;
    setConnectionStatus("disconnected");
    if (mode === "ONLINE" && !document.getElementById("gameArea").classList.contains("hidden")) {
      selesai = true;
      terkunci = true;
      gambar();
      tambahChatLog(null, "Lawan keluar dari room.", "sys");
      tampilkanPopup("Koneksi Terputus", "Lawan keluar dari room.");
    }
  });
  activeConn.on("error", () => {
    if (activeConn !== conn || activeConn.open) return;
    setConnectionStatus("disconnected");
  });
}

function updateUnreadBadge() {
  const text = unreadChatCount > 9 ? "9+" : String(unreadChatCount);
  ["chatUnreadBadge", "chatUnreadDesktop"].forEach(id => {
    const badge = document.getElementById(id);
    if (!badge) return;
    if (unreadChatCount > 0) {
      badge.textContent = text;
      badge.classList.remove("hidden");
    } else {
      badge.classList.add("hidden");
    }
  });
}

function toggleChatMinimize(paksa) {
  const box = document.getElementById("onlineChatBox");
  const area = document.getElementById("gameArea");
  const btn = document.getElementById("chatMinBtn");
  if (!box || !area || !btn) return;
  const isMin = typeof paksa === "boolean" ? paksa : !box.classList.contains("minimized");
  box.classList.toggle("minimized", isMin);
  area.classList.toggle("chat-minimized", isMin);
  document.body.classList.toggle("online-sidebar-open", mode === "ONLINE" && window.innerWidth >= 1025 && !isMin);
  btn.innerHTML = isMin
    ? `<svg class="ico" style="width:15px;height:15px" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 3 6 6"/><path d="M9 21H3v-6"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/></svg>`
    : `<svg class="ico" style="width:15px;height:15px" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/></svg>`;
  if (!isMin) {
    unreadChatCount = 0;
    updateUnreadBadge();
  }
}

function toggleChatDrawer(buka) {
  const box = document.getElementById("onlineChatBox");
  const backdrop = document.getElementById("chatBackdrop");
  if (!box || !backdrop) return;
  const isOpen = typeof buka === "boolean" ? buka : !box.classList.contains("open");
  box.classList.toggle("open", isOpen);
  backdrop.classList.toggle("tampil", isOpen);
  if (isOpen) {
    unreadChatCount = 0;
    updateUnreadBadge();
  }
}

function clearChatLog() {
  const log = document.getElementById("chatLog");
  if (log) log.innerHTML = "";
}

function tambahChatLog(sender, text, jenis) {
  const log = document.getElementById("chatLog");
  if (!log) return;
  const row = document.createElement("div");
  row.className = "chat-msg";
  if (jenis === "sys") {
    row.classList.add("chat-sys");
    row.textContent = text;
  } else {
    const span = document.createElement("span");
    span.className = jenis === "x" ? "chat-sender-x" : "chat-sender-o";
    span.textContent = sender + ": ";
    row.appendChild(span);
    row.appendChild(document.createTextNode(text));
    const box = document.getElementById("onlineChatBox");
    const isHiddenMobile = window.innerWidth <= 1024 && box && !box.classList.contains("open");
    const isMinDesktop = window.innerWidth > 1024 && box && box.classList.contains("minimized");
    if (isHiddenMobile || isMinDesktop) {
      unreadChatCount += 1;
      updateUnreadBadge();
    }
  }
  log.appendChild(row);
  log.scrollTop = log.scrollHeight;
}

function kirimChat(e) {
  e.preventDefault();
  if (mode !== "ONLINE" || !conn || !conn.open) return;
  const input = document.getElementById("chatInput");
  const text = input.value.trim().slice(0, 120);
  if (!text) return;
  input.value = "";
  const nama = myRole === "X" ? usernameX : usernameO;
  tambahChatLog(nama, text, myRole === "X" ? "x" : "o");
  kirimPesan({ type: "chat", role: myRole, text });
}

function tampilkanEmote(role, text) {
  const cardId = role === "X" ? "cardX" : "cardO";
  floatingText(cardId, text, "#facc15");
  playSfx("chat");
}

function kirimEmote(text) {
  if (mode !== "ONLINE" || !conn || !conn.open) return;
  tampilkanEmote(myRole, text);
  kirimPesan({ type: "emote", role: myRole, text });
}

function kirimPesan(payload) {
  if (conn && conn.open) {
    conn.send(payload);
  }
}

function kirimStateOnline(statusText) {
  if (mode !== "ONLINE" || myRole !== "X") return;
  kirimPesan({
    type: "state",
    papan: [...papan],
    itemPapan: itemPapan.map(it => it ? { ...it } : null),
    hpX, hpO, comboX, comboO, lastIdx,
    buffX: { ...buffX },
    buffO: { ...buffO },
    selesai,
    giliran,
    polaHighlight: [...polaHighlight],
    statusText,
    usernameX,
    usernameO,
    avatarX,
    avatarO,
    scoreX,
    scoreO,
    popup: currentPopup,
    fx: [...pendingFx]
  });
  pendingFx = [];
}

function terapkanStateOnline(data) {
  if (!data || !Array.isArray(data.papan) || data.papan.length !== UKURAN || !Array.isArray(data.itemPapan) || data.itemPapan.length !== UKURAN) {
    return;
  }
  papan = data.papan;
  itemPapan = data.itemPapan;
  hpX = data.hpX;
  hpO = data.hpO;
  comboX = data.comboX;
  comboO = data.comboO;
  lastIdx = data.lastIdx;
  buffX = data.buffX;
  buffO = data.buffO;
  selesai = data.selesai;
  giliran = data.giliran;
  polaHighlight = data.polaHighlight || [];
  terkunci = selesai || (giliran !== myRole) || polaHighlight.length > 0;
  if (data.usernameX) usernameX = data.usernameX;
  if (data.usernameO) usernameO = data.usernameO;
  if (data.avatarX && AVATAR_PATHS[data.avatarX]) avatarX = data.avatarX;
  if (data.avatarO && AVATAR_PATHS[data.avatarO]) avatarO = data.avatarO;
  if (typeof data.scoreX === "number") scoreX = data.scoreX;
  if (typeof data.scoreO === "number") scoreO = data.scoreO;
  updateScoreUI();
  document.getElementById("namaX").textContent = `${usernameX} (X)`;
  document.getElementById("namaO").textContent = `${usernameO} (O)`;
  document.getElementById("avatarX").innerHTML = getAvatarSvg(avatarX, "#3b82f6");
  document.getElementById("avatarO").innerHTML = getAvatarSvg(avatarO, "#ef4444");

  setStatus(data.statusText || "");
  gambar();

  if (Array.isArray(data.fx)) {
    data.fx.forEach(fx => {
      if (fx.sfx) playSfx(fx.sfx);
      if (fx.anim && fx.elId) triggerAnim(document.getElementById(fx.elId), fx.anim);
      if (fx.floatText && fx.cardId) floatingText(fx.cardId, fx.floatText, fx.color);
    });
  }

  if (data.popup) {
    tampilkanPopup(data.popup.judul, data.popup.pesan);
  } else {
    document.getElementById("popup").classList.remove("tampil");
  }
}

function initState() {
  papan = Array(UKURAN).fill("");
  itemPapan = Array(UKURAN).fill(null);
  hpX = maxHpX;
  hpO = maxHpO;
  comboX = 1;
  comboO = 1;
  lastIdx = -1;
  buffX = { crit: false, shield: false, freeze: 0, poison: 0 };
  buffO = { crit: false, shield: false, freeze: 0, poison: 0 };
  selesai = false;
  giliran = "X";
  terkunci = false;
  hostTransitioning = false;
  polaHighlight = [];
  spawnItem(3);
}

function namaPemain(siapa) {
  if (mode === "AI") return siapa === "X" ? usernameX : "AI Boss";
  if (mode === "ONLINE") return siapa === "X" ? usernameX : usernameO;
  return siapa === "X" ? "P1" : "P2";
}

function spawnItem(jumlah) {
  let kosong = papan.map((v, i) => (v === "" && !itemPapan[i]) ? i : null).filter(v => v !== null);
  for (let k = 0; k < jumlah && kosong.length > 0; k++) {
    let idx = kosong.splice(Math.floor(Math.random() * kosong.length), 1)[0];
    itemPapan[idx] = POWER_LIST[Math.floor(Math.random() * POWER_LIST.length)];
  }
}

function triggerAnim(el, cls) {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

function floatingText(cardId, teks, warna) {
  const card = document.getElementById(cardId);
  const span = document.createElement("span");
  span.className = "float-text";
  span.textContent = teks;
  span.style.color = warna;
  card.appendChild(span);
  setTimeout(() => span.remove(), 900);
}

function updateHUD() {
  hpX = Math.max(0, Math.min(maxHpX, hpX));
  hpO = Math.max(0, Math.min(maxHpO, hpO));
  document.getElementById("hpXText").textContent = `${hpX} / ${maxHpX}`;
  document.getElementById("hpOText").textContent = `${hpO} / ${maxHpO}`;
  document.getElementById("hpXBar").style.width = `${(hpX / maxHpX) * 100}%`;
  document.getElementById("hpOBar").style.width = `${(hpO / maxHpO) * 100}%`;
  document.getElementById("comboXText").textContent = `x${comboX}`;
  document.getElementById("comboOText").textContent = `x${comboO}`;
  document.getElementById("buffX").textContent = formatBuff(buffX);
  document.getElementById("buffO").textContent = formatBuff(buffO);

  document.getElementById("cardX").classList.toggle("aktif", !selesai && giliran === "X");
  document.getElementById("cardO").classList.toggle("aktif", !selesai && giliran === "O");
}

function formatBuff(b) {
  let arr = [];
  if (b.crit) arr.push("💥");
  if (b.shield) arr.push("🛡️");
  if (b.freeze > 0) arr.push(`❄️${b.freeze}`);
  if (b.poison > 0) arr.push(`☠️${b.poison}`);
  return arr.join(" ");
}

function gambar() {
  let html = "";
  for (let i = 0; i < UKURAN; i++) {
    let kelas = "kotak";
    const terisi = papan[i] !== "";
    const nonaktif = selesai || terkunci || terisi;
    if (papan[i] === "X") kelas += " terisi x";
    if (papan[i] === "O") kelas += " terisi o";
    if (i === lastIdx && terisi) kelas += " baru";
    if (selesai || terkunci) kelas += " nonaktif";
    if (polaHighlight.includes(i)) kelas += " menang";
    const item = itemPapan[i];
    const itemDesc = item ? (item.desc || item.label) : "";
    const badge = item ? `<span class="badge" aria-hidden="true">${item.icon}</span>` : "";
    const isi = terisi ? `<span class="simbol">${papan[i]}</span>` : "";
    const tooltipAttrs = item ? ` data-tooltip="${itemDesc}" title="${itemDesc}"` : "";
    const row = Math.floor(i / 4) + 1;
    const col = (i % 4) + 1;
    const ariaLabel = terisi
      ? `Baris ${row} Kolom ${col}, terisi ${papan[i]}`
      : `Baris ${row} Kolom ${col}, kosong${itemDesc ? ", item " + itemDesc : ""}`;
    html += `<button type="button" class="${kelas}" data-idx="${i}" onclick="klik(${i})" aria-label="${ariaLabel}"${tooltipAttrs}${nonaktif ? " disabled" : ""}>${isi}${badge}</button>`;
  }
  document.getElementById("papan").innerHTML = html;
  updateHUD();
}

function cekGaris(pemain) {
  for (let pola of daftarMenang) {
    if (pola.every(i => papan[i] === pemain)) return pola;
  }
  return null;
}

function terapkanItem(idx, siapa) {
  let item = itemPapan[idx];
  if (!item) return "";
  itemPapan[idx] = null;

  let sendiri = siapa === "X" ? buffX : buffO;
  let lawan = siapa === "X" ? buffO : buffX;
  let cardId = siapa === "X" ? "cardX" : "cardO";

  if (item.id === "crit") {
    sendiri.crit = true;
    floatingText(cardId, "CRIT", "#ef4444");
    pendingFx.push({ cardId, floatText: "CRIT", color: "#ef4444" });
  }
  if (item.id === "shield") {
    sendiri.shield = true;
    floatingText(cardId, "SHIELD", "#3b82f6");
    pendingFx.push({ cardId, floatText: "SHIELD", color: "#3b82f6" });
  }
  if (item.id === "heal") {
    if (siapa === "X") hpX += 20; else hpO += 20;
    triggerAnim(document.getElementById(cardId), "heal");
    floatingText(cardId, "+20 HP", "#22c55e");
    playSfx("heal");
    pendingFx.push({ elId: cardId, anim: "heal", cardId, floatText: "+20 HP", color: "#22c55e", sfx: "heal" });
  }
  if (item.id === "freeze") {
    lawan.freeze += 1;
    let targetCard = siapa === "X" ? "cardO" : "cardX";
    floatingText(targetCard, "FREEZE", "#3b82f6");
    playSfx("freeze");
    pendingFx.push({ cardId: targetCard, floatText: "FREEZE", color: "#3b82f6", sfx: "freeze" });
  }
  if (item.id === "poison") {
    lawan.poison = 3;
    let targetCard = siapa === "X" ? "cardO" : "cardX";
    floatingText(targetCard, "POISON", "#ef4444");
    playSfx("poison");
    pendingFx.push({ cardId: targetCard, floatText: "POISON", color: "#ef4444", sfx: "poison" });
  }

  return ` Dapat ${item.icon} ${item.label}!`;
}

function serang(siapa, pola) {
  polaHighlight = pola;
  let combo = siapa === "X" ? comboX : comboO;
  let sendiri = siapa === "X" ? buffX : buffO;
  let lawan = siapa === "X" ? buffO : buffX;

  let dmg = BASE_DMG * combo;
  let isCrit = sendiri.crit;
  if (isCrit) { dmg += 15; sendiri.crit = false; }
  if (lawan.shield) { dmg = Math.ceil(dmg * 0.5); lawan.shield = false; }

  const targetCard = siapa === "X" ? "cardO" : "cardX";
  if (siapa === "X") {
    hpO -= dmg;
    comboX = Math.min(5, comboX + 1);
  } else {
    hpX -= dmg;
    comboO = Math.min(5, comboO + 1);
  }

  triggerAnim(document.getElementById(targetCard), "hit");
  triggerAnim(document.getElementById("papan"), "shake-board");
  floatingText(targetCard, `${isCrit ? "CRIT " : ""}-${dmg}`, "#ef4444");
  playSfx(isCrit ? "crit" : "attack");
  pendingFx.push(
    { elId: targetCard, anim: "hit" },
    { elId: "papan", anim: "shake-board" },
    { cardId: targetCard, floatText: `${isCrit ? "CRIT " : ""}-${dmg}`, color: "#ef4444", sfx: isCrit ? "crit" : "attack" }
  );
  const teksSerang = `${namaPemain(siapa)} menyerang! -${dmg} HP (x${combo})`;
  setStatus(teksSerang);
  gambar();
  kirimStateOnline(teksSerang);

  timerAksi = setTimeout(() => {
    pola.forEach(i => papan[i] = "");
    polaHighlight = [];
    lastIdx = -1;
    spawnItem(1);
    cekAkhirGame(siapa) || lanjutGiliran(siapa === "X" ? "O" : "X");
  }, 700);
}

function cekAkhirGame(prioritas = null) {
  updateHUD();

  const xHabis = hpX <= 0;
  const oHabis = hpO <= 0;

  if (!xHabis && !oHabis) return false;

  let oMenang = false;
  if (xHabis && oHabis) {
    oMenang = prioritas === "O";
  } else {
    oMenang = xHabis;
  }

  selesai = true;
  terkunci = true;
  gambar();

  if (oMenang) {
    scoreO += 1;
    updateScoreUI();
    playSfx(mode === "AI" ? "lose" : "win");
    currentPopup = {
      judul: mode === "AI" ? "Kamu Kalah" : `${namaPemain("O")} Menang`,
      pesan: `HP ${namaPemain("X")} habis.`
    };
  } else {
    scoreX += 1;
    updateScoreUI();
    playSfx("win");
    currentPopup = {
      judul: mode === "AI" ? "Kamu Menang" : `${namaPemain("X")} Menang`,
      pesan: `HP ${namaPemain("O")} habis.`
    };
  }
  tampilkanPopup(currentPopup.judul, currentPopup.pesan);
  kirimStateOnline(document.getElementById("status").textContent);
  return true;
}

function cekPoison(siapa) {
  let b = siapa === "X" ? buffX : buffO;
  if (b.poison > 0) {
    b.poison--;
    let cardId = siapa === "X" ? "cardX" : "cardO";
    if (siapa === "X") hpX -= 5; else hpO -= 5;
    triggerAnim(document.getElementById(cardId), "hit");
    floatingText(cardId, "-5 Poison", "#ef4444");
    pendingFx.push({ elId: cardId, anim: "hit", cardId, floatText: "-5 Poison", color: "#ef4444" });
    return " -5 Poison";
  }
  return "";
}

function klik(i) {
  if (!isValidBoardIndex(i) || papan[i] !== "" || selesai || terkunci) return;
  if (mode === "AI" && giliran !== "X") return;
  if (mode === "ONLINE") {
    if (!conn || !conn.open || connectionState === "disconnected" || giliran !== myRole) return;
    if (myRole === "O") {
      terkunci = true;
      gambar();
      kirimPesan({ type: "move", idx: i });
      return;
    }
  }
  prosesLangkah(i, giliran);
}

function prosesLangkah(i, siapa) {
  if (!isValidBoardIndex(i) || papan[i] !== "" || selesai || hostTransitioning || giliran !== siapa) return;
  hostTransitioning = true;
  papan[i] = siapa;
  lastIdx = i;
  let infoItem = terapkanItem(i, siapa);
  let garis = cekGaris(siapa);

  if (garis) {
    terkunci = true;
    return serang(siapa, garis);
  }

  playSfx("place");
  pendingFx.push({ sfx: "place" });

  if (!papan.includes("")) {
    papan = Array(UKURAN).fill("");
    lastIdx = -1;
    spawnItem(2);
    setStatus("Papan penuh! Reset otomatis (HP tetap).");
  } else if (infoItem) {
    setStatus(`${namaPemain(siapa)}:${infoItem}`);
  }

  terkunci = true;
  gambar();
  kirimStateOnline(document.getElementById("status").textContent);
  timerGiliran = setTimeout(() => lanjutGiliran(siapa === "X" ? "O" : "X"), 400);
}

function lanjutGiliran(siapa) {
  const lawan = siapa === "X" ? "O" : "X";
  if (selesai || cekAkhirGame(lawan)) return;

  giliran = siapa;
  let poisonMsg = cekPoison(siapa);
  if (cekAkhirGame(lawan)) return;

  let b = siapa === "X" ? buffX : buffO;
  if (b.freeze > 0) {
    b.freeze--;
    const teksFreeze = `${namaPemain(siapa)} terkena Freeze!${poisonMsg}`;
    setStatus(teksFreeze);
    gambar();
    kirimStateOnline(teksFreeze);
    timerGiliran = setTimeout(() => lanjutGiliran(lawan), 700);
    return;
  }

  if (mode === "AI" && siapa === "O") {
    terkunci = true;
    hostTransitioning = true;
    setStatus(`AI Boss mikir...${poisonMsg}`);
    gambar();
    timerGiliran = setTimeout(giliranKomputer, 450);
  } else {
    hostTransitioning = false;
    terkunci = (mode === "ONLINE" && siapa !== myRole);
    const teksGiliran = `Giliran ${namaPemain(siapa)} (${siapa})${poisonMsg}`;
    setStatus(teksGiliran);
    gambar();
    kirimStateOnline(teksGiliran);
  }
}

function pilihLangkahAI() {
  let kosong = papan.map((v, i) => v === "" ? i : null).filter(v => v !== null);
  for (let pola of daftarMenang) {
    let isi = pola.map(i => papan[i]);
    if (isi.filter(x => x === "O").length === 2 && isi.includes("")) return pola[isi.indexOf("")];
  }
  for (let pola of daftarMenang) {
    let isi = pola.map(i => papan[i]);
    if (isi.filter(x => x === "X").length === 2 && isi.includes("")) return pola[isi.indexOf("")];
  }
  let prioritasItem = kosong.filter(i => itemPapan[i]);
  if (prioritasItem.length > 0) return prioritasItem[Math.floor(Math.random() * prioritasItem.length)];

  let kandidat = [];
  for (let pola of daftarMenang) {
    let isi = pola.map(i => papan[i]);
    if (isi.filter(x => x === "O").length === 1 && isi.filter(x => x === "").length === 2) {
      pola.forEach(idx => { if (papan[idx] === "") kandidat.push(idx); });
    }
  }
  if (kandidat.length > 0) return kandidat[Math.floor(Math.random() * kandidat.length)];

  let tengah = [5, 6, 9, 10].filter(i => papan[i] === "");
  if (tengah.length > 0) return tengah[Math.floor(Math.random() * tengah.length)];
  return kosong[Math.floor(Math.random() * kosong.length)];
}

function giliranKomputer() {
  if (selesai) return;
  if (!papan.includes("")) {
    papan = Array(UKURAN).fill("");
    lastIdx = -1;
    spawnItem(2);
    return lanjutGiliran("X");
  }

  let pilihan = pilihLangkahAI();
  papan[pilihan] = "O";
  lastIdx = pilihan;
  let infoItem = terapkanItem(pilihan, "O");

  let garis = cekGaris("O");
  if (garis) return serang("O", garis);

  if (!papan.includes("")) {
    papan = Array(UKURAN).fill("");
    lastIdx = -1;
    spawnItem(2);
    setStatus("Papan penuh! Reset otomatis.");
  } else if (infoItem) {
    setStatus("AI Boss:" + infoItem);
  }

  gambar();
  timerGiliran = setTimeout(() => lanjutGiliran("X"), 450);
}

function setStatus(teks) {
  document.getElementById("status").textContent = teks;
}

function tampilkanPopup(judul, pesan) {
  document.getElementById("popupJudul").textContent = judul;
  document.getElementById("popupPesan").textContent = pesan;
  document.getElementById("popup").classList.add("tampil");
}

function tutupPopup() {
  if (mode === "ONLINE" && (!conn || !conn.open)) {
    kembaliMenu();
    return;
  }
  document.getElementById("popup").classList.remove("tampil");
  reset();
}

function reset() {
  if (mode === "ONLINE" && myRole === "O") {
    kirimPesan({ type: "reset" });
    return;
  }
  clearTimeout(timerAksi);
  clearTimeout(timerGiliran);
  currentPopup = null;
  pendingFx = [];
  document.getElementById("popup").classList.remove("tampil");
  initState();
  const teksAwal = `Giliran ${namaPemain("X")} (X)`;
  setStatus(teksAwal);
  gambar();
  kirimStateOnline(teksAwal);
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  if (myRole && peer && !peer.destroyed && peer.disconnected) {
    try { peer.reconnect(); } catch (e) {}
  }
});

window.addEventListener("resize", () => {
  const box = document.getElementById("onlineChatBox");
  const isMin = box && box.classList.contains("minimized");
  document.body.classList.toggle("online-sidebar-open", mode === "ONLINE" && window.innerWidth >= 1025 && !isMin);
  if (window.innerWidth >= 1025) toggleChatDrawer(false);
});

// Auto-buka lobby jika ada parameter ?room=KODE di URL
window.addEventListener("DOMContentLoaded", () => {
  const savedName = safeStorageGet("tttrpg_username");
  if (savedName) syncUsername(savedName);
  const savedAvatar = safeStorageGet("tttrpg_avatar");
  if (savedAvatar && AVATAR_PATHS[savedAvatar]) pilihAvatar(savedAvatar);
  isMuted = safeStorageGet("tttrpg_muted") === "1";
  updateMuteBtn();

  const papanEl = document.getElementById("papan");
  if (papanEl) {
    papanEl.addEventListener("keydown", (e) => {
      const target = e.target.closest(".kotak");
      if (!target) return;
      const idx = Number(target.dataset.idx);
      if (!Number.isInteger(idx)) return;
      let next = null;
      if (e.key === "ArrowRight") next = (idx + 1) % UKURAN;
      else if (e.key === "ArrowLeft") next = (idx - 1 + UKURAN) % UKURAN;
      else if (e.key === "ArrowDown") next = (idx + 4) % UKURAN;
      else if (e.key === "ArrowUp") next = (idx - 4 + UKURAN) % UKURAN;
      if (next === null) return;
      e.preventDefault();
      const buttons = papanEl.querySelectorAll(".kotak");
      // Cari tombol terdekat yang tidak disabled jika target disabled, atau fokuskan langsung jika enabled
      for (let step = 0; step < UKURAN; step++) {
        const candidateIdx = (next + step * (e.key === "ArrowLeft" || e.key === "ArrowUp" ? UKURAN - 1 : 1)) % UKURAN;
        const btn = buttons[candidateIdx];
        if (btn && !btn.disabled) {
          btn.focus();
          break;
        }
      }
    });
  }

  const params = new URLSearchParams(window.location.search);
  const roomParam = params.get("room");
  if (roomParam) {
    bukaLobbyOnline();
    document.getElementById("inputRoomCode").value = roomParam.trim().toUpperCase().slice(0, 6);
    setLobbyStatus("Klik Gabung untuk masuk ke room.", "#ffffff");
  }
});
