const LOCAL_BACKEND_URL = "http://localhost:8000";
const DEPLOYED_BACKEND_URL = "https://the-pong-games-00f991965219.herokuapp.com";
const ROOM_IDS = Array.from({ length: 6 }, (_, index) => `room-${index + 1}`);
const ARENA_WIDTH = 900;
const ARENA_HEIGHT = 520;
const IS_TOUCH_DEVICE = window.matchMedia("(pointer: coarse)").matches || /android|iphone|ipad|ipod/i.test(window.navigator.userAgent);
const USE_MOBILE_LAYOUT = IS_TOUCH_DEVICE || window.innerWidth < 700;
const VIEW_WIDTH = USE_MOBILE_LAYOUT ? 540 : 900;
const VIEW_HEIGHT = USE_MOBILE_LAYOUT ? 960 : 520;
const STORAGE_KEY = "mobile-pong-settings-v2";

const PADDLES = {
  balanced: { name: "Balanced", color: "#f8fafc", stats: { speed: 7, control: 7, power: 7 }, width: 14, height: 92 },
  speed: { name: "Speedster", color: "#38bdf8", stats: { speed: 9, control: 5, power: 5 }, width: 12, height: 84 },
  control: { name: "Controller", color: "#2dd4bf", stats: { speed: 6, control: 9, power: 6 }, width: 14, height: 102 },
  power: { name: "Power Wall", color: "#fb7185", stats: { speed: 5, control: 6, power: 9 }, width: 18, height: 94 },
};

const BALL_THEMES = {
  classic: { name: "Classic", ball: 0xffffff, trail: 0x93c5fd, accent: "#e2e8f0" },
  neon: { name: "Neon", ball: 0x22d3ee, trail: 0x67e8f9, accent: "#67e8f9" },
  ember: { name: "Ember", ball: 0xfb7185, trail: 0xfdba74, accent: "#fdba74" },
  ice: { name: "Ice", ball: 0xbfdbfe, trail: 0x7dd3fc, accent: "#bfdbfe" },
  retro: { name: "Retro", ball: 0xa3e635, trail: 0x86efac, accent: "#bef264" },
};

const LEVELS = {
  "room-1": { name: "Harbor Warmup", requiredWins: 0,  coinBonus: 0,  themeName: "Azure"   },
  "room-2": { name: "Sky Sprint",   requiredWins: 8,  coinBonus: 2,  themeName: "Mint"    },
  "room-3": { name: "Ember Court",  requiredWins: 18, coinBonus: 3,  themeName: "Ember"   },
  "room-4": { name: "Gate Clash",   requiredWins: 32, coinBonus: 5,  themeName: "Lime"    },
  "room-5": { name: "Dual Core",    requiredWins: 50, coinBonus: 7,  themeName: "Violet"  },
  "room-6": { name: "Diamond Run",  requiredWins: 70, coinBonus: 10, themeName: "Diamond" },
};

const textCache = new WeakMap();

function makeGuestAccount() {
  const guestId = Math.floor(Math.random() * 90000 + 10000);
  return {
    username: `guest_${guestId}`,
    displayName: `guest_${guestId}`,
    email: "",
    isGuest: true,
  };
}

const APP_STATE = {
  selectedRoom: ROOM_IDS[0],
  selectedPaddle: "balanced",
  selectedBallTheme: "classic",
  soundEnabled: true,
  hapticsEnabled: true,
  touchHandedness: "right",
  sfxVolume: 0.45,
  wins: 0,
  gamesPlayed: 0,
  coins: 0,
  latestState: null,
  playerSide: "spectator",
  account: makeGuestAccount(),
};

class SoundFx {
  constructor() {
    this.context = null;
  }

  ensureContext() {
    if (!APP_STATE.soundEnabled) {
      return null;
    }
    if (!this.context) {
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtor) {
        return null;
      }
      this.context = new AudioCtor();
    }
    if (this.context.state === "suspended") {
      this.context.resume();
    }
    return this.context;
  }

  tone(frequency, duration, type = "square", gainMultiplier = 1) {
    const context = this.ensureContext();
    if (!context) {
      return;
    }
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, context.currentTime);
    gain.gain.setValueAtTime(APP_STATE.sfxVolume * gainMultiplier, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + duration);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + duration);
  }

  click() { this.tone(700, 0.04, "square", 0.7); }
  paddle() { this.tone(280, 0.028, "triangle", 0.95); }
  score() { this.tone(190, 0.08, "sawtooth", 1.0); }
  serve() { this.tone(500, 0.05, "square", 0.7); }
  win() { this.tone(740, 0.12, "triangle", 1.0); }
}

const SOUND = new SoundFx();

function isSignedInAccount() {
  return !!APP_STATE.account.username && !APP_STATE.account.isGuest && !APP_STATE.account.username.startsWith("guest_");
}

function sanitizeUsername(value) {
  if (typeof value !== "string") {
    return "";
  }
  return value.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 24);
}

function ensureAccountDefaults() {
  if (!APP_STATE.account || !sanitizeUsername(APP_STATE.account.username)) {
    APP_STATE.account = makeGuestAccount();
    return;
  }
  APP_STATE.account.username = sanitizeUsername(APP_STATE.account.username) || makeGuestAccount().username;
  APP_STATE.account.displayName = String(APP_STATE.account.displayName || APP_STATE.account.username).slice(0, 32);
  APP_STATE.account.email = String(APP_STATE.account.email || "").slice(0, 120);
  APP_STATE.account.isGuest = APP_STATE.account.isGuest !== false && APP_STATE.account.username.startsWith("guest_");
}

function currentLevelConfig() {
  return LEVELS[APP_STATE.selectedRoom] || LEVELS[ROOM_IDS[0]];
}

function levelUnlocked(roomId) {
  const config = LEVELS[roomId] || { requiredWins: 0 };
  return APP_STATE.wins >= config.requiredWins;
}

function loadSettingsFromStorage() {
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    ensureAccountDefaults();
    return;
  }
  try {
    const parsed = JSON.parse(raw);
    if (ROOM_IDS.includes(parsed.selectedRoom)) {
      APP_STATE.selectedRoom = parsed.selectedRoom;
    }
    if (PADDLES[parsed.selectedPaddle]) {
      APP_STATE.selectedPaddle = parsed.selectedPaddle;
    }
    if (BALL_THEMES[parsed.selectedBallTheme]) {
      APP_STATE.selectedBallTheme = parsed.selectedBallTheme;
    }
    APP_STATE.soundEnabled = parsed.soundEnabled !== false;
    APP_STATE.hapticsEnabled = parsed.hapticsEnabled !== false;
    APP_STATE.touchHandedness = parsed.touchHandedness === "left" ? "left" : "right";
    if (typeof parsed.sfxVolume === "number") {
      APP_STATE.sfxVolume = Phaser.Math.Clamp(parsed.sfxVolume, 0.05, 1);
    }
    if (typeof parsed.wins === "number") {
      APP_STATE.wins = Math.max(0, Math.floor(parsed.wins));
    }
    if (typeof parsed.gamesPlayed === "number") {
      APP_STATE.gamesPlayed = Math.max(0, Math.floor(parsed.gamesPlayed));
    }
    if (typeof parsed.coins === "number") {
      APP_STATE.coins = Math.max(0, Math.floor(parsed.coins));
    }
    if (parsed.account && typeof parsed.account === "object") {
      APP_STATE.account = {
        username: parsed.account.username,
        displayName: parsed.account.displayName,
        email: parsed.account.email,
        isGuest: parsed.account.isGuest,
      };
    }
  } catch {
    APP_STATE.account = makeGuestAccount();
  }
  ensureAccountDefaults();
}

function saveSettingsToStorage() {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
    selectedRoom: APP_STATE.selectedRoom,
    selectedPaddle: APP_STATE.selectedPaddle,
    selectedBallTheme: APP_STATE.selectedBallTheme,
    soundEnabled: APP_STATE.soundEnabled,
    hapticsEnabled: APP_STATE.hapticsEnabled,
    touchHandedness: APP_STATE.touchHandedness,
    sfxVolume: APP_STATE.sfxVolume,
    wins: APP_STATE.wins,
    gamesPlayed: APP_STATE.gamesPlayed,
    coins: APP_STATE.coins,
    account: APP_STATE.account,
  }));
}

function triggerHaptic(durationMs = 16) {
  if (!APP_STATE.hapticsEnabled) {
    return;
  }
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    navigator.vibrate(durationMs);
  }
}

function backendUrl() {
  const explicitBackend = new URLSearchParams(window.location.search).get("backend");
  if (explicitBackend) {
    return explicitBackend;
  }
  if (window.location.protocol.startsWith("http") && ["localhost", "127.0.0.1"].includes(window.location.hostname)) {
    return LOCAL_BACKEND_URL;
  }
  return DEPLOYED_BACKEND_URL;
}

async function saveProfileToBackend() {
  if (!isSignedInAccount()) {
    throw new Error("Sign in required");
  }
  const response = await fetch(`${backendUrl()}/api/player`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: APP_STATE.account.username,
      displayName: APP_STATE.account.displayName,
      email: APP_STATE.account.email,
      preferredPaddle: APP_STATE.selectedPaddle,
      ballTheme: APP_STATE.selectedBallTheme,
      soundEnabled: APP_STATE.soundEnabled,
      wins: APP_STATE.wins,
      gamesPlayed: APP_STATE.gamesPlayed,
      coins: APP_STATE.coins,
      isGuest: false,
    }),
  });
  if (!response.ok) {
    throw new Error("Failed to save profile");
  }
  return response.json();
}

async function loadProfileFromBackend() {
  if (!isSignedInAccount()) {
    throw new Error("Sign in required");
  }
  const response = await fetch(`${backendUrl()}/api/player/${APP_STATE.account.username}`);
  if (!response.ok) {
    throw new Error("Failed to load profile");
  }
  return response.json();
}

function setTextIfChanged(textObject, value) {
  if (textCache.get(textObject) !== value) {
    textObject.setText(value);
    textCache.set(textObject, value);
  }
}

function createBackdrop(scene) {
  const graphics = scene.add.graphics();
  graphics.fillStyle(0x071225, 1);
  graphics.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);
  for (let y = 0; y < VIEW_HEIGHT; y += 10) {
    graphics.fillStyle(y % 20 === 0 ? 0x102348 : 0x0b1731, 0.35);
    graphics.fillRect(0, y, VIEW_WIDTH, 5);
  }
  for (let x = 0; x < VIEW_WIDTH; x += 22) {
    graphics.fillStyle(0x38bdf8, 0.06);
    graphics.fillRect(x, 0, 2, VIEW_HEIGHT);
  }
  return graphics;
}

function createMainMenuBackdrop(scene) {
  createBackdrop(scene);
  const glow = scene.add.graphics();
  glow.fillStyle(0x38bdf8, 0.14);
  glow.fillCircle(120, 130, 110);
  glow.fillStyle(0xfacc15, 0.1);
  glow.fillCircle(VIEW_WIDTH - 120, 150, 130);
  glow.fillStyle(0x2dd4bf, 0.08);
  glow.fillCircle(VIEW_WIDTH / 2, VIEW_HEIGHT - 110, 180);
}

function ensureArtTextures(scene) {
  Object.entries(PADDLES).forEach(([key, paddle]) => {
    const textureKey = `paddle-art-${key}`;
    if (scene.textures.exists(textureKey)) {
      return;
    }
    const graphics = scene.make.graphics({ x: 0, y: 0, add: false });
    const baseColor = Phaser.Display.Color.HexStringToColor(paddle.color).color;
    graphics.fillStyle(baseColor, 1);
    graphics.fillRoundedRect(8, 8, 48, 144, 14);
    graphics.fillStyle(0xffffff, 0.22);
    graphics.fillRoundedRect(14, 14, 10, 132, 8);
    graphics.fillStyle(0x071225, 0.2);
    graphics.fillRect(32, 18, 10, 116);
    graphics.lineStyle(4, 0xffffff, 0.18);
    graphics.strokeRoundedRect(8, 8, 48, 144, 14);
    graphics.generateTexture(textureKey, 64, 160);
    graphics.destroy();
  });

  Object.entries(BALL_THEMES).forEach(([key, theme]) => {
    const textureKey = `ball-art-${key}`;
    if (scene.textures.exists(textureKey)) {
      return;
    }
    const graphics = scene.make.graphics({ x: 0, y: 0, add: false });
    graphics.fillStyle(theme.trail, 0.2);
    graphics.fillCircle(36, 36, 28);
    graphics.fillStyle(theme.ball, 1);
    graphics.fillCircle(36, 36, 16);
    graphics.fillStyle(0xffffff, 0.7);
    graphics.fillCircle(28, 28, 5);
    graphics.fillStyle(theme.trail, 0.65);
    graphics.fillCircle(52, 36, 4);
    graphics.fillStyle(theme.trail, 0.35);
    graphics.fillCircle(60, 36, 2);
    graphics.generateTexture(textureKey, 72, 72);
    graphics.destroy();
  });
}

function createTitle(scene, title, subtitle) {
  const titleY = USE_MOBILE_LAYOUT ? 68 : 56;
  const subtitleY = USE_MOBILE_LAYOUT ? 112 : 92;
  scene.add.text(VIEW_WIDTH / 2, titleY, title, {
    color: "#f8fbff",
    fontFamily: "Segoe UI",
    fontSize: USE_MOBILE_LAYOUT ? "42px" : "44px",
    fontStyle: "700",
    shadow: { offsetX: 0, offsetY: 0, color: "#22d3ee", blur: 18, fill: true },
  }).setOrigin(0.5);

  scene.add.text(VIEW_WIDTH / 2, subtitleY, subtitle, {
    color: "#bfd4f6",
    fontFamily: "Segoe UI",
    fontSize: USE_MOBILE_LAYOUT ? "18px" : "16px",
  }).setOrigin(0.5);
}

function createPanel(scene, x, y, width, height, title, subtitle = "") {
  const titleOffsetY = USE_MOBILE_LAYOUT ? 16 : 14;
  const subtitleOffsetY = USE_MOBILE_LAYOUT ? 46 : 38;
  const panel = scene.add.rectangle(x, y, width, height, 0x0d1f3f, 0.92)
    .setStrokeStyle(1, 0x2a6fcb, 0.9)
    .setOrigin(0.5);
  scene.add.text(x - width / 2 + 18, y - height / 2 + titleOffsetY, title, {
    color: "#f8fafc",
    fontFamily: "Segoe UI",
    fontSize: USE_MOBILE_LAYOUT ? "22px" : "18px",
    fontStyle: "700",
  }).setOrigin(0, 0);
  if (subtitle) {
    scene.add.text(x - width / 2 + 18, y - height / 2 + subtitleOffsetY, subtitle, {
      color: "#9bb5dd",
      fontFamily: "Segoe UI",
      fontSize: USE_MOBILE_LAYOUT ? "14px" : "12px",
    }).setOrigin(0, 0);
  }
  return panel;
}

function createButton(scene, label, x, y, onClick, options = {}) {
  const selected = !!options.selected;
  const defaultPadding = USE_MOBILE_LAYOUT
    ? { left: 14, right: 14, top: 10, bottom: 10 }
    : { left: 12, right: 12, top: 7, bottom: 7 };
  const button = scene.add.text(x, y, label, {
    color: selected ? "#071225" : "#e2e8f0",
    fontFamily: "Segoe UI",
    fontSize: options.fontSize || (USE_MOBILE_LAYOUT ? "22px" : "18px"),
    fontStyle: "700",
    backgroundColor: selected ? (options.selectedBackgroundColor || "#5eead4") : (options.backgroundColor || "#102348"),
    padding: options.padding || defaultPadding,
  }).setOrigin(0.5).setInteractive({ useHandCursor: true });
  button._selected = selected;
  button._normalColor = options.backgroundColor || "#102348";
  button._selectedColor = options.selectedBackgroundColor || "#5eead4";
  button.on("pointerover", () => {
    button.setStyle({ backgroundColor: button._selected ? button._selectedColor : "#17305e" });
  });
  button.on("pointerout", () => {
    button.setStyle({ backgroundColor: button._selected ? button._selectedColor : button._normalColor });
  });
  button.on("pointerdown", () => {
    SOUND.click();
    onClick();
  });
  return button;
}

function createIconButton(scene, icon, x, y, onClick, size = 52) {
  const circle = scene.add.circle(x, y, size / 2, 0x102348, 0.96)
    .setStrokeStyle(2, 0x38bdf8, 0.85)
    .setInteractive({ useHandCursor: true });
  const label = scene.add.text(x, y, icon, {
    color: "#e2e8f0",
    fontFamily: "Segoe UI Emoji, Segoe UI Symbol, Segoe UI",
    fontSize: `${Math.floor(size * 0.45)}px`,
  }).setOrigin(0.5);
  circle.on("pointerdown", () => {
    SOUND.click();
    onClick();
  });
  return { circle, label };
}

function createSlider(scene, x, y, width, valueGetter, valueSetter) {
  const track = scene.add.rectangle(x, y, width, 10, 0x163154, 1).setOrigin(0.5).setInteractive();
  const fill = scene.add.rectangle(x - width / 2, y, width * valueGetter(), 10, 0x38bdf8, 1).setOrigin(0, 0.5);
  const thumb = scene.add.circle(x - width / 2 + width * valueGetter(), y, 12, 0xf8fafc, 1).setStrokeStyle(2, 0x0ea5e9, 1).setInteractive({ draggable: true, useHandCursor: true });

  const update = (pointerX) => {
    const local = Phaser.Math.Clamp((pointerX - (x - width / 2)) / width, 0, 1);
    valueSetter(local);
    fill.width = width * local;
    thumb.x = x - width / 2 + width * local;
  };

  track.on("pointerdown", (pointer) => update(pointer.x));
  scene.input.setDraggable(thumb);
  thumb.on("drag", (pointer, dragX) => update(dragX));

  return {
    track,
    fill,
    thumb,
    refresh() {
      const current = valueGetter();
      fill.width = width * current;
      thumb.x = x - width / 2 + width * current;
    },
  };
}

function getArenaLayout() {
  const topPadding = USE_MOBILE_LAYOUT ? 160 : 86;
  const bottomPadding = USE_MOBILE_LAYOUT ? 190 : 82;
  const scale = Math.min((VIEW_WIDTH - 42) / ARENA_WIDTH, (VIEW_HEIGHT - topPadding - bottomPadding) / ARENA_HEIGHT);
  const width = ARENA_WIDTH * scale;
  const height = ARENA_HEIGHT * scale;
  return {
    x: (VIEW_WIDTH - width) / 2,
    y: topPadding,
    width,
    height,
    scale,
  };
}

function toArenaX(layout, value) {
  return layout.x + value * layout.scale;
}

function toArenaY(layout, value) {
  return layout.y + value * layout.scale;
}

function resolveBallThemeForClient(state) {
  if (APP_STATE.playerSide === "left" && state.ballThemes && BALL_THEMES[state.ballThemes.left]) {
    return BALL_THEMES[state.ballThemes.left];
  }
  if (APP_STATE.playerSide === "right" && state.ballThemes && BALL_THEMES[state.ballThemes.right]) {
    return BALL_THEMES[state.ballThemes.right];
  }
  return BALL_THEMES[APP_STATE.selectedBallTheme] || BALL_THEMES.classic;
}

function signInFlow() {
  const username = sanitizeUsername(window.prompt("Username", APP_STATE.account.username.replace(/^guest_/, "player_")) || "");
  if (!username || username.startsWith("guest_")) {
    return false;
  }
  const displayName = (window.prompt("Display Name", username) || username).trim().slice(0, 32);
  const email = (window.prompt("Email", APP_STATE.account.email || "") || "").trim().slice(0, 120);
  APP_STATE.account = {
    username,
    displayName,
    email,
    isGuest: false,
  };
  saveSettingsToStorage();
  return true;
}

function switchToGuest() {
  APP_STATE.account = makeGuestAccount();
  saveSettingsToStorage();
}

function createAccountAction(scene, label, x, y, onClick, width = 140) {
  const bg = scene.add.rectangle(x, y, width, 38, 0x102348, 0.96)
    .setStrokeStyle(1, 0x31567f, 0.9)
    .setInteractive({ useHandCursor: true });
  const text = scene.add.text(x, y, label, {
    color: "#e2e8f0",
    fontFamily: "Segoe UI",
    fontSize: USE_MOBILE_LAYOUT ? "15px" : "13px",
    fontStyle: "700",
  }).setOrigin(0.5);
  bg.on("pointerdown", () => {
    SOUND.click();
    onClick();
  });
  return { bg, text };
}

class MainMenuScene extends Phaser.Scene {
  constructor() { super("MainMenuScene"); }

  create() {
    createMainMenuBackdrop(this);
    createTitle(this, "Mobile Pong", USE_MOBILE_LAYOUT ? "Win matches to unlock levels and earn coins" : "Six live arenas — win more to unlock higher levels");
    this.add.text(VIEW_WIDTH / 2, 146, "Arcade League", {
      color: "#fde68a",
      fontFamily: "Segoe UI",
      fontSize: USE_MOBILE_LAYOUT ? "20px" : "17px",
      fontStyle: USE_MOBILE_LAYOUT ? "700" : "600",
      shadow: { offsetX: 0, offsetY: 0, color: "#f59e0b", blur: 10, fill: true },
    }).setOrigin(0.5);

    createButton(this, "Play", VIEW_WIDTH / 2, USE_MOBILE_LAYOUT ? 280 : 220, () => this.scene.start("RoomsScene"), { selected: true, selectedBackgroundColor: "#facc15" });
    createButton(this, "Player", VIEW_WIDTH / 2, USE_MOBILE_LAYOUT ? 360 : 290, () => this.scene.start("PlayerScene"));
    createButton(this, "Settings", VIEW_WIDTH / 2, USE_MOBILE_LAYOUT ? 440 : 360, () => this.scene.start("SettingsScene"));

    const level = currentLevelConfig();
    this.add.text(VIEW_WIDTH / 2, VIEW_HEIGHT - 126, `Level: ${level.name} (${APP_STATE.selectedRoom.toUpperCase()})`, {
      color: "#7dd3fc",
      fontFamily: "Segoe UI",
      fontSize: USE_MOBILE_LAYOUT ? "18px" : "15px",
      fontStyle: USE_MOBILE_LAYOUT ? "700" : "600",
    }).setOrigin(0.5);

    this.add.text(VIEW_WIDTH / 2, VIEW_HEIGHT - 102, `Wins ${APP_STATE.wins}  |  Coins ${APP_STATE.coins}`, {
      color: "#c4b5fd",
      fontFamily: "Segoe UI",
      fontSize: USE_MOBILE_LAYOUT ? "16px" : "14px",
    }).setOrigin(0.5);

    this.add.text(VIEW_WIDTH / 2, VIEW_HEIGHT - 76, isSignedInAccount() ? `Signed in as ${APP_STATE.account.displayName}` : `Guest profile: ${APP_STATE.account.displayName}`, {
      color: "#f8fafc",
      fontFamily: "Segoe UI",
      fontSize: USE_MOBILE_LAYOUT ? "16px" : "14px",
    }).setOrigin(0.5);

    this.add.text(VIEW_WIDTH / 2, VIEW_HEIGHT - 50, USE_MOBILE_LAYOUT ? "Slide the rail to move your paddle." : "W/S and ↑/↓ to move. Levels unlock by winning.", {
      color: "#cbd5e1",
      fontFamily: "Segoe UI",
      fontSize: USE_MOBILE_LAYOUT ? "14px" : "13px",
    }).setOrigin(0.5);
  }
}

class RoomsScene extends Phaser.Scene {
  constructor() {
    super("RoomsScene");
    this.levelCards = [];
  }

  create() {
    createBackdrop(this);
    createTitle(this, "Levels", "Win matches to reach the next arena");

    const columns = USE_MOBILE_LAYOUT ? 2 : 3;
    const cardWidth = USE_MOBILE_LAYOUT ? 202 : 248;
    const cardHeight = USE_MOBILE_LAYOUT ? 124 : 116;
    const startX = USE_MOBILE_LAYOUT ? 152 : 178;
    const startY = USE_MOBILE_LAYOUT ? 236 : 198;
    const rowGap = USE_MOBILE_LAYOUT ? 138 : 128;
    const colGap = USE_MOBILE_LAYOUT ? 18 : 28;

    ROOM_IDS.forEach((roomId, index) => {
      const level = LEVELS[roomId] || { name: roomId.toUpperCase(), requiredWins: 0, themeName: "Classic", coinBonus: 0 };
      const row = Math.floor(index / columns);
      const col = index % columns;
      const x = startX + col * (cardWidth + colGap);
      const y = startY + row * rowGap;

      const card = this.add.rectangle(x, y, cardWidth, cardHeight, 0x102348, 0.97)
        .setStrokeStyle(1, 0x31567f, 0.95)
        .setInteractive({ useHandCursor: true });
      const title = this.add.text(x - cardWidth / 2 + 14, y - cardHeight / 2 + 12, level.name, {
        color: "#f8fafc",
        fontFamily: "Segoe UI",
        fontSize: USE_MOBILE_LAYOUT ? "17px" : "15px",
        fontStyle: USE_MOBILE_LAYOUT ? "700" : "600",
      });
      const sub = this.add.text(x - cardWidth / 2 + 14, y - 4, `${roomId.toUpperCase()}  |  Theme ${level.themeName}`, {
        color: "#a7c1e8",
        fontFamily: "Segoe UI",
        fontSize: USE_MOBILE_LAYOUT ? "13px" : "12px",
      });
      const reward = this.add.text(x - cardWidth / 2 + 14, y + 22, `Win reward: ${24 + level.coinBonus} coins`, {
        color: "#fde68a",
        fontFamily: "Segoe UI",
        fontSize: USE_MOBILE_LAYOUT ? "13px" : "12px",
      });
      const lockText = this.add.text(x + cardWidth / 2 - 14, y + cardHeight / 2 - 12, "", {
        color: "#fca5a5",
        fontFamily: "Segoe UI",
        fontSize: USE_MOBILE_LAYOUT ? "12px" : "11px",
        align: "right",
      }).setOrigin(1, 1);

      card.on("pointerdown", () => {
        if (!levelUnlocked(roomId)) {
          this.statusText.setText(`Level locked: need ${level.requiredWins} wins. You have ${APP_STATE.wins}.`);
          return;
        }
        APP_STATE.selectedRoom = roomId;
        saveSettingsToStorage();
        this.refreshRoomSelection();
      });

      this.levelCards.push({ roomId, card, title, sub, reward, lockText, requiredWins: level.requiredWins });
    });

    this.selectionText = this.add.text(VIEW_WIDTH / 2, USE_MOBILE_LAYOUT ? 558 : 446, "", {
      color: "#93c5fd",
      fontFamily: "Segoe UI",
      fontSize: USE_MOBILE_LAYOUT ? "17px" : "15px",
      fontStyle: USE_MOBILE_LAYOUT ? "700" : "600",
      align: "center",
    }).setOrigin(0.5);

    this.statusText = this.add.text(VIEW_WIDTH / 2, USE_MOBILE_LAYOUT ? 592 : 474, "", {
      color: "#fda4af",
      fontFamily: "Segoe UI",
      fontSize: USE_MOBILE_LAYOUT ? "14px" : "12px",
      align: "center",
    }).setOrigin(0.5);

    this.startButton = createButton(this, "Enter Level", VIEW_WIDTH / 2, VIEW_HEIGHT - 110, () => {
      if (!levelUnlocked(APP_STATE.selectedRoom)) {
        const level = LEVELS[APP_STATE.selectedRoom] || { requiredWins: 0 };
        this.statusText.setText(`Locked: need ${level.requiredWins} wins.`);
        return;
      }
      this.scene.start("MatchScene", { room: APP_STATE.selectedRoom });
    }, { selected: true, selectedBackgroundColor: "#5eead4" });
    createButton(this, "Back", VIEW_WIDTH / 2, VIEW_HEIGHT - 52, () => this.scene.start("MainMenuScene"), { fontSize: "18px" });
    this.refreshRoomSelection();
  }

  refreshRoomSelection() {
    if (!levelUnlocked(APP_STATE.selectedRoom)) {
      const fallback = ROOM_IDS.find((roomId) => levelUnlocked(roomId)) || ROOM_IDS[0];
      APP_STATE.selectedRoom = fallback;
      saveSettingsToStorage();
    }

    this.levelCards.forEach((entry) => {
      const unlocked = levelUnlocked(entry.roomId);
      const selected = entry.roomId === APP_STATE.selectedRoom;
      entry.card.setFillStyle(unlocked ? (selected ? 0x13345d : 0x102348) : 0x1e1b2d, 0.97);
      entry.card.setStrokeStyle(selected ? 3 : 1, unlocked ? (selected ? 0x5eead4 : 0x31567f) : 0x7f1d1d, 0.95);
      entry.card.setScale(selected ? 1.02 : 1);
      entry.title.setAlpha(unlocked ? 1 : 0.62);
      entry.sub.setAlpha(unlocked ? 1 : 0.55);
      entry.reward.setAlpha(unlocked ? 1 : 0.55);
      entry.lockText.setColor(unlocked ? "#86efac" : "#fda4af");
      entry.lockText.setText(unlocked ? "Unlocked" : `Need ${entry.requiredWins} wins`);
    });

    const level = LEVELS[APP_STATE.selectedRoom] || { name: APP_STATE.selectedRoom.toUpperCase(), requiredWins: 0, coinBonus: 0 };
    this.startButton.setStyle({
      backgroundColor: levelUnlocked(APP_STATE.selectedRoom) ? "#5eead4" : "#1e293b",
      color: levelUnlocked(APP_STATE.selectedRoom) ? "#071225" : "#64748b",
    });
    setTextIfChanged(this.selectionText, `${level.name}  ·  ${APP_STATE.wins} wins  ·  ${APP_STATE.coins} coins`);
    setTextIfChanged(this.statusText, levelUnlocked(APP_STATE.selectedRoom) ? "Press Enter Level to start matchmaking." : `This level requires ${level.requiredWins} wins to unlock.`);
  }
}

class SettingsScene extends Phaser.Scene {
  constructor() {
    super("SettingsScene");
    this.hapticsButton = null;
    this.handednessButton = null;
    this.controlsText = null;
  }

  create() {
    createBackdrop(this);
    ensureArtTextures(this);
    createTitle(this, "Settings", USE_MOBILE_LAYOUT ? "Account · Audio · Touch Controls" : "Account · Audio · Keyboard Controls");

    // ── Layout coordinates ─────────────────────────────────────────
    const L = USE_MOBILE_LAYOUT
      ? {
          // Account panel  tl=(23,140)  br=(517,428)
          accountPanel: { x: VIEW_WIDTH / 2, y: 284, w: VIEW_WIDTH - 46, h: 288 },
          // Audio panel    tl=(23,439)  br=(517,617)
          audioPanel: { x: VIEW_WIDTH / 2, y: 528, w: VIEW_WIDTH - 46, h: 178 },
          // Touch controls tl=(23,633)  br=(517,815)
          controlsPanel: { x: VIEW_WIDTH / 2, y: 724, w: VIEW_WIDTH - 46, h: 182 },
          statusY: VIEW_HEIGHT - 24,
          accountBadge: { x: 50, y: 160 },
          signButton: { x: VIEW_WIDTH - 122, y: 166 },
          accountText: { x: 50, y: 202 },
          accountActionsX: [112, 270, VIEW_WIDTH - 112],
          accountActionsY: 354,
          saveButton: { x: VIEW_WIDTH / 2 - 74, y: 404 },
          loadButton: { x: VIEW_WIDTH / 2 + 74, y: 404 },
          soundIcon: { x: 78, y: 526, size: 52 },
          volumeLabel: { x: 118, y: 464 },
          sliderLabel: { x: 118, y: 490 },
          volumeSlider: { x: VIEW_WIDTH / 2 + 46, y: 528, width: VIEW_WIDTH - 200 },
          hapticsButton: { x: VIEW_WIDTH / 2 - 82, y: 764 },
          handednessButton: { x: VIEW_WIDTH / 2 + 82, y: 764 },
          backY: VIEW_HEIGHT - 58,
        }
      : {
          // Account panel  tl=(17,137)  br=(439,479)
          accountPanel: { x: 228, y: 308, w: 422, h: 342 },
          // Audio panel    tl=(450,142) br=(894,270)
          audioPanel: { x: 672, y: 206, w: 444, h: 128 },
          // Controls panel tl=(450,276) br=(894,488)
          controlsPanel: { x: 672, y: 382, w: 444, h: 212 },
          statusY: VIEW_HEIGHT - 8,
          accountBadge: { x: 34, y: 152 },
          signButton: { x: 396, y: 152 },
          accountText: { x: 34, y: 190 },
          accountActionsX: [100, 228, 358],
          accountActionsY: 326,
          saveButton: { x: 136, y: 372 },
          loadButton: { x: 276, y: 372 },
          soundIcon: { x: 466, y: 222, size: 44 },
          volumeLabel: { x: 504, y: 162 },
          sliderLabel: { x: 504, y: 184 },
          volumeSlider: { x: 714, y: 222, width: 250 },
          controlsText: { x: 462, y: 290 },
          backY: VIEW_HEIGHT - 18,
        };

    // ── Panels ────────────────────────────────────────────────────
    createPanel(this, L.accountPanel.x, L.accountPanel.y, L.accountPanel.w, L.accountPanel.h, "Account", "Play as guest immediately or sign in to save progress.");
    createPanel(this, L.audioPanel.x, L.audioPanel.y, L.audioPanel.w, L.audioPanel.h, "Audio", "");
    createPanel(this, L.controlsPanel.x, L.controlsPanel.y, L.controlsPanel.w, L.controlsPanel.h, USE_MOBILE_LAYOUT ? "Touch Controls" : "Keyboard Controls", USE_MOBILE_LAYOUT ? "Slide rail moves your paddle. Adjust side & haptics." : "");

    this.statusText = this.add.text(VIEW_WIDTH / 2, L.statusY, "", {
      color: "#93c5fd",
      fontFamily: "Segoe UI",
      fontSize: USE_MOBILE_LAYOUT ? "14px" : "13px",
    }).setOrigin(0.5, 1);

    // ── Status line ───────────────────────────────────────────────
    this.accountBadge = this.add.text(L.accountBadge.x, L.accountBadge.y, "", {
      color: "#071225",
      fontFamily: "Segoe UI",
      fontSize: "12px",
      fontStyle: "700",
      backgroundColor: "#facc15",
      padding: { left: 9, right: 9, top: 4, bottom: 4 },
    });

    this.accountText = this.add.text(L.accountText.x, L.accountText.y, "", {
      color: "#dbeafe",
      fontFamily: "Segoe UI",
      fontSize: USE_MOBILE_LAYOUT ? "16px" : "14px",
      lineSpacing: USE_MOBILE_LAYOUT ? 12 : 10,
    });

    this.signInButton = createButton(this, "", L.signButton.x, L.signButton.y, () => {
      if (isSignedInAccount()) {
        switchToGuest();
        this.statusText.setText("Switched to guest mode.");
      } else if (signInFlow()) {
        this.statusText.setText("Signed in. Save to sync stats to the server.");
      }
      this.refreshTexts();
    }, { fontSize: USE_MOBILE_LAYOUT ? "17px" : "14px" });

    // ── Account: edit actions (horizontal row) ────────────────────
    this.editUsernameAction = createAccountAction(this, "Username",
      L.accountActionsX[0], L.accountActionsY, () => {
        const next = sanitizeUsername(
          window.prompt("Username", APP_STATE.account.username.replace(/^guest_/, "player_")) || APP_STATE.account.username
        );
        if (!next || next.startsWith("guest_")) return;
        APP_STATE.account.username = next;
        APP_STATE.account.isGuest = false;
        saveSettingsToStorage();
        this.refreshTexts();
      }, USE_MOBILE_LAYOUT ? 128 : 112);

    this.editDisplayAction = createAccountAction(this, "Display Name",
      L.accountActionsX[1], L.accountActionsY, () => {
        const next = (window.prompt("Display Name", APP_STATE.account.displayName) || APP_STATE.account.displayName).trim().slice(0, 32);
        APP_STATE.account.displayName = next;
        saveSettingsToStorage();
        this.refreshTexts();
      }, USE_MOBILE_LAYOUT ? 128 : 112);

    this.editEmailAction = createAccountAction(this, "Email",
      L.accountActionsX[2], L.accountActionsY, () => {
        const next = (window.prompt("Email", APP_STATE.account.email || "") || APP_STATE.account.email).trim().slice(0, 120);
        APP_STATE.account.email = next;
        saveSettingsToStorage();
        this.refreshTexts();
      }, USE_MOBILE_LAYOUT ? 128 : 112);

    // ── Account: save / load ──────────────────────────────────────
    this.saveProfileButton = createButton(this, "Save Profile",
      L.saveButton.x, L.saveButton.y, async () => {
        try {
          await saveProfileToBackend();
          this.statusText.setText("Profile saved to backend.");
        } catch {
          this.statusText.setText("Sign in before saving.");
        }
        this.refreshTexts();
      }, { fontSize: USE_MOBILE_LAYOUT ? "17px" : "14px", selected: true, selectedBackgroundColor: "#38bdf8" });

    this.loadProfileButton = createButton(this, "Load Profile",
      L.loadButton.x, L.loadButton.y, async () => {
        try {
          const payload = await loadProfileFromBackend();
          if (payload.ok && payload.profile) {
            APP_STATE.account.displayName = payload.profile.displayName;
            APP_STATE.account.email = payload.profile.email || "";
            APP_STATE.account.isGuest = !!payload.profile.isGuest;
            APP_STATE.wins = Math.max(APP_STATE.wins, payload.profile.wins || 0);
            APP_STATE.gamesPlayed = Math.max(APP_STATE.gamesPlayed, payload.profile.gamesPlayed || 0);
            APP_STATE.coins = Math.max(APP_STATE.coins, payload.profile.coins || 0);
            APP_STATE.selectedPaddle = PADDLES[payload.profile.preferredPaddle] ? payload.profile.preferredPaddle : APP_STATE.selectedPaddle;
            APP_STATE.selectedBallTheme = BALL_THEMES[payload.profile.ballTheme] ? payload.profile.ballTheme : APP_STATE.selectedBallTheme;
            APP_STATE.soundEnabled = payload.profile.soundEnabled !== false;
            saveSettingsToStorage();
            this.statusText.setText("Profile loaded.");
          } else {
            this.statusText.setText("No profile found for this account.");
          }
        } catch {
          this.statusText.setText("Could not reach the server.");
        }
        this.refreshTexts();
      }, { fontSize: USE_MOBILE_LAYOUT ? "17px" : "14px" });

    // ── Audio: sound toggle + volume slider ───────────────────────
    this.soundIcon = createIconButton(this, APP_STATE.soundEnabled ? "🔊" : "🔇", L.soundIcon.x, L.soundIcon.y, () => {
      APP_STATE.soundEnabled = !APP_STATE.soundEnabled;
      saveSettingsToStorage();
      this.refreshTexts();
    }, L.soundIcon.size);

    this.volumeLabel = this.add.text(L.volumeLabel.x, L.volumeLabel.y, "SFX Volume", {
      color: "#f8fafc",
      fontFamily: "Segoe UI",
      fontSize: USE_MOBILE_LAYOUT ? "17px" : "14px",
      fontStyle: USE_MOBILE_LAYOUT ? "700" : "600",
    });

    this.sliderLabel = this.add.text(L.sliderLabel.x, L.sliderLabel.y, "", {
      color: "#93c5fd",
      fontFamily: "Segoe UI",
      fontSize: "13px",
    });

    this.volumeSlider = createSlider(this, L.volumeSlider.x, L.volumeSlider.y, L.volumeSlider.width, () => APP_STATE.sfxVolume, (value) => {
      APP_STATE.sfxVolume = Phaser.Math.Clamp(value, 0.05, 1);
      saveSettingsToStorage();
      this.refreshTexts();
    });

    // ── Controls: desktop = keyboard only, mobile = touch only ────
    if (USE_MOBILE_LAYOUT) {
      this.hapticsButton = createButton(this, "", L.hapticsButton.x, L.hapticsButton.y, () => {
        APP_STATE.hapticsEnabled = !APP_STATE.hapticsEnabled;
        saveSettingsToStorage();
        this.refreshTexts();
        if (APP_STATE.hapticsEnabled) triggerHaptic(18);
      }, { fontSize: "18px" });

      this.handednessButton = createButton(this, "", L.handednessButton.x, L.handednessButton.y, () => {
        APP_STATE.touchHandedness = APP_STATE.touchHandedness === "left" ? "right" : "left";
        saveSettingsToStorage();
        this.refreshTexts();
      }, { fontSize: "18px" });
    } else {
      this.controlsText = this.add.text(L.controlsText.x, L.controlsText.y,
        [
          "W / S          —  Left paddle",
          "↑ / ↓         —  Right paddle",
          "Space        —  Restart round",
          "Escape       —  Return to menu",
        ].join("\n"), {
          color: "#dbeafe",
          fontFamily: "Segoe UI",
          fontSize: "14px",
          lineSpacing: 14,
        });
    }

    createButton(this, "Back", VIEW_WIDTH / 2, L.backY, () => this.scene.start("MainMenuScene"), { fontSize: USE_MOBILE_LAYOUT ? "18px" : "16px" });
    this.refreshTexts();
  }

  refreshTexts() {
    const signed = isSignedInAccount();
    this.accountBadge.setText(signed ? "SIGNED IN" : "GUEST");
    this.accountBadge.setStyle({ backgroundColor: signed ? "#5eead4" : "#facc15" });
    this.accountText.setText([
      `${APP_STATE.account.username}`,
      `Display:  ${APP_STATE.account.displayName}`,
      `Email:       ${APP_STATE.account.email || "—"}`,
      `${APP_STATE.wins} wins  ·  ${APP_STATE.gamesPlayed} played  ·  ${APP_STATE.coins} coins`,
      signed ? "Gear unlocked — save stats to backend anytime" : "Sign in to unlock gear and backend sync",
    ].join("\n"));

    this.signInButton.setText(signed ? "Use Guest" : "Sign In");
    const actionsEnabled = signed;
    [this.editUsernameAction, this.editDisplayAction, this.editEmailAction].forEach((action) => {
      action.bg.setAlpha(actionsEnabled ? 1 : 0.45);
      action.text.setAlpha(actionsEnabled ? 1 : 0.45);
      actionsEnabled
        ? action.bg.setInteractive({ useHandCursor: true })
        : action.bg.disableInteractive();
    });
    this.saveProfileButton.setAlpha(signed ? 1 : 0.45);
    this.loadProfileButton.setAlpha(signed ? 1 : 0.45);
    this.soundIcon.label.setText(APP_STATE.soundEnabled ? "🔊" : "🔇");
    this.sliderLabel.setText(`${Math.round(APP_STATE.sfxVolume * 100)}%`);
    this.volumeSlider.refresh();
    if (this.hapticsButton) {
      this.hapticsButton.setText(`Haptics: ${APP_STATE.hapticsEnabled ? "On" : "Off"}`);
    }
    if (this.handednessButton) {
      this.handednessButton.setText(`Rail: ${APP_STATE.touchHandedness === "left" ? "Left" : "Right"}`);
    }
  }
}

class PlayerScene extends Phaser.Scene {
  constructor() {
    super("PlayerScene");
    this.paddleCards = [];
    this.ballCards = [];
  }

  create() {
    createBackdrop(this);
    ensureArtTextures(this);
    createTitle(this, "Player Lab", USE_MOBILE_LAYOUT ? "Choose your paddle and ball theme" : "Customize your match loadout");

    if (!isSignedInAccount()) {
      createPanel(this, VIEW_WIDTH / 2, VIEW_HEIGHT / 2, VIEW_WIDTH - 56, 250, "Locked For Guests", "Sign in to unlock player gear and backend profile sync.");
      this.add.text(VIEW_WIDTH / 2, VIEW_HEIGHT / 2 + 8, "Guest mode can play instantly, but paddle and ball gear are account-only.", {
        color: "#dbeafe",
        fontFamily: "Segoe UI",
        fontSize: "18px",
        align: "center",
        wordWrap: { width: VIEW_WIDTH - 120 },
      }).setOrigin(0.5);
      createButton(this, "Go To Settings", VIEW_WIDTH / 2, VIEW_HEIGHT / 2 + 88, () => this.scene.start("SettingsScene"), { selected: true, selectedBackgroundColor: "#38bdf8" });
      createButton(this, "Back", VIEW_WIDTH / 2, VIEW_HEIGHT - 62, () => this.scene.start("MainMenuScene"), { fontSize: "18px" });
      return;
    }

    const layout = USE_MOBILE_LAYOUT
      ? {
          paddlePanel: { x: VIEW_WIDTH / 2, y: 286, w: VIEW_WIDTH - 44, h: 300 },
          ballPanel: { x: VIEW_WIDTH / 2, y: 676, w: VIEW_WIDTH - 44, h: 286 },
          paddleBaseX: 150,
          paddleBaseY: 216,
          paddleColGap: 240,
          paddleRowGap: 112,
          paddleCard: { w: 200, h: 94 },
          ballBaseX: 150,
          ballBaseY: 596,
          ballColGap: 240,
          ballRowGap: 92,
          ballCard: { w: 200, h: 76 },
          infoY: VIEW_HEIGHT - 104,
          backY: VIEW_HEIGHT - 52,
        }
      : {
          paddlePanel: { x: 230, y: 286, w: 410, h: 324 },
          ballPanel: { x: 670, y: 286, w: 410, h: 324 },
          paddleBaseX: 136,
          paddleBaseY: 202,
          paddleColGap: 188,
          paddleRowGap: 102,
          paddleCard: { w: 170, h: 84 },
          ballBaseX: 576,
          ballBaseY: 198,
          ballColGap: 188,
          ballRowGap: 78,
          ballCard: { w: 170, h: 66 },
          infoY: VIEW_HEIGHT - 58,
          backY: VIEW_HEIGHT - 26,
        };

    createPanel(this, layout.paddlePanel.x, layout.paddlePanel.y, layout.paddlePanel.w, layout.paddlePanel.h, "Paddles", "Each paddle card previews the in-match shape and color.");
    createPanel(this, layout.ballPanel.x, layout.ballPanel.y, layout.ballPanel.w, layout.ballPanel.h, "Balls", "Ball theme controls the glow and trail you see in-match.");

    const paddleEntries = Object.entries(PADDLES);
    paddleEntries.forEach(([key, paddle], index) => {
      const col = index % 2;
      const row = Math.floor(index / 2);
      const cardX = layout.paddleBaseX + col * layout.paddleColGap;
      const cardY = layout.paddleBaseY + row * layout.paddleRowGap;
      const card = this.add.rectangle(cardX, cardY, layout.paddleCard.w, layout.paddleCard.h, 0x102348, 0.96)
        .setStrokeStyle(APP_STATE.selectedPaddle === key ? 3 : 1, APP_STATE.selectedPaddle === key ? 0x5eead4 : 0x31567f)
        .setInteractive({ useHandCursor: true });
      const preview = this.add.image(cardX - 72, cardY, `paddle-art-${key}`)
        .setDisplaySize(24 + paddle.width * (USE_MOBILE_LAYOUT ? 1.6 : 1.45), USE_MOBILE_LAYOUT ? 82 : 72)
        .setAngle(key === "speed" ? -2 : key === "power" ? 2 : 0);
      const label = this.add.text(cardX - 40, cardY - 26, paddle.name, {
        color: "#f8fafc",
        fontFamily: "Segoe UI",
        fontSize: USE_MOBILE_LAYOUT ? "18px" : "16px",
        fontStyle: USE_MOBILE_LAYOUT ? "700" : "600",
      });
      const stats = this.add.text(cardX - 40, cardY + 2, `SPD ${paddle.stats.speed}  CTRL ${paddle.stats.control}  PWR ${paddle.stats.power}`, {
        color: "#b7cbe8",
        fontFamily: "Segoe UI",
        fontSize: USE_MOBILE_LAYOUT ? "13px" : "12px",
      });
      card.on("pointerdown", () => {
        APP_STATE.selectedPaddle = key;
        saveSettingsToStorage();
        this.refreshSelections();
      });
      this.paddleCards.push({ key, card, preview, label, stats });
    });

    Object.entries(BALL_THEMES).forEach(([key, theme], index) => {
      const col = index % 2;
      const row = Math.floor(index / 2);
      const cardX = layout.ballBaseX + col * layout.ballColGap;
      const cardY = layout.ballBaseY + row * layout.ballRowGap;
      const card = this.add.rectangle(cardX, cardY, layout.ballCard.w, layout.ballCard.h, 0x102348, 0.96)
        .setStrokeStyle(APP_STATE.selectedBallTheme === key ? 3 : 1, APP_STATE.selectedBallTheme === key ? 0xfacc15 : 0x31567f)
        .setInteractive({ useHandCursor: true });
      const glow = this.add.image(cardX - 54, cardY, `ball-art-${key}`).setDisplaySize(USE_MOBILE_LAYOUT ? 52 : 46, USE_MOBILE_LAYOUT ? 52 : 46).setAlpha(0.98);
      const ball = this.add.image(cardX - 54, cardY, `ball-art-${key}`).setDisplaySize(USE_MOBILE_LAYOUT ? 38 : 34, USE_MOBILE_LAYOUT ? 38 : 34);
      const dot1 = this.add.image(cardX - 34, cardY, `ball-art-${key}`).setDisplaySize(USE_MOBILE_LAYOUT ? 16 : 14, USE_MOBILE_LAYOUT ? 16 : 14).setAlpha(0.55);
      const dot2 = this.add.image(cardX - 24, cardY, `ball-art-${key}`).setDisplaySize(USE_MOBILE_LAYOUT ? 9 : 8, USE_MOBILE_LAYOUT ? 9 : 8).setAlpha(0.35);
      const label = this.add.text(cardX - 34, cardY - 12, theme.name, {
        color: "#f8fafc",
        fontFamily: "Segoe UI",
        fontSize: USE_MOBILE_LAYOUT ? "18px" : "16px",
        fontStyle: USE_MOBILE_LAYOUT ? "700" : "600",
      });
      const hint = this.add.text(cardX - 34, cardY + 12, `Glow ${theme.accent}`, {
        color: "#b7cbe8",
        fontFamily: "Segoe UI",
        fontSize: "12px",
      });
      card.on("pointerdown", () => {
        APP_STATE.selectedBallTheme = key;
        saveSettingsToStorage();
        this.refreshSelections();
      });
      this.ballCards.push({ key, card, glow, ball, dot1, dot2, label, hint });
    });

    this.infoText = this.add.text(VIEW_WIDTH / 2, layout.infoY, "", {
      color: "#93c5fd",
      fontFamily: "Segoe UI",
      fontSize: USE_MOBILE_LAYOUT ? "16px" : "14px",
      align: "center",
      wordWrap: { width: USE_MOBILE_LAYOUT ? VIEW_WIDTH - 80 : VIEW_WIDTH - 140 },
    }).setOrigin(0.5);

    createButton(this, "Back", VIEW_WIDTH / 2, layout.backY, () => this.scene.start("MainMenuScene"), { fontSize: USE_MOBILE_LAYOUT ? "18px" : "16px" });
    this.refreshSelections();
  }

  refreshSelections() {
    this.paddleCards.forEach((entry) => {
      const selected = APP_STATE.selectedPaddle === entry.key;
      entry.card.setStrokeStyle(selected ? 3 : 1, selected ? 0x5eead4 : 0x31567f);
      entry.card.setScale(selected ? 1.02 : 1);
    });
    this.ballCards.forEach((entry) => {
      const selected = APP_STATE.selectedBallTheme === entry.key;
      entry.card.setStrokeStyle(selected ? 3 : 1, selected ? 0xfacc15 : 0x31567f);
      entry.card.setScale(selected ? 1.02 : 1);
    });
    const paddle = PADDLES[APP_STATE.selectedPaddle];
    const ball = BALL_THEMES[APP_STATE.selectedBallTheme];
    this.infoText.setText(`Selected loadout: ${paddle.name} paddle + ${ball.name} ball theme. Your in-match paddle size and color now reflect this choice.`);
  }
}

class MatchScene extends Phaser.Scene {
  constructor() {
    super("MatchScene");
    this.socket = null;
    this.lastDirection = 99;
    this.previousSnapshot = null;
    this.touchDirection = 0;
    this.arenaLayout = null;
    this.slideRail = null;
    this.slideThumb = null;
    this.restartButton = null;
    this.statusCards = [];
    this.summaryOverlay = [];
    this.summaryTitle = null;
    this.summaryBody = null;
    this.summaryRematchButton = null;
    this.summaryLeaveButton = null;
    this.arenaSurface = null;
    this.centerLine = null;
    this.levelText = null;
    this.levelObstacleViews = [];
    this.levelObstacleSignature = "";
    this.lastRewardStateKey = "";
  }

  init(data) {
    if (data && data.room && ROOM_IDS.includes(data.room)) {
      APP_STATE.selectedRoom = data.room;
    }
  }

  create() {
    createBackdrop(this);
    ensureArtTextures(this);
    this.arenaLayout = getArenaLayout();

    this.arenaSurface = this.add.rectangle(this.arenaLayout.x + this.arenaLayout.width / 2, this.arenaLayout.y + this.arenaLayout.height / 2, this.arenaLayout.width, this.arenaLayout.height, 0x020617, 0.96)
      .setStrokeStyle(2, 0x31567f, 1)
      .setOrigin(0.5);
    this.centerLine = this.add.rectangle(this.arenaLayout.x + this.arenaLayout.width / 2, this.arenaLayout.y + this.arenaLayout.height / 2, 3, this.arenaLayout.height - 24, 0x38bdf8, 0.22);

    this.levelText = this.add.text(VIEW_WIDTH / 2, USE_MOBILE_LAYOUT ? this.arenaLayout.y - 58 : 16, "", {
      color: "#93c5fd",
      fontFamily: "Segoe UI",
      fontSize: USE_MOBILE_LAYOUT ? "16px" : "13px",
      fontStyle: USE_MOBILE_LAYOUT ? "700" : "600",
    }).setOrigin(0.5, 0);

    this.leftPaddle = this.add.image(0, 0, `paddle-art-${APP_STATE.selectedPaddle}`).setOrigin(0.5);
    this.rightPaddle = this.add.image(0, 0, `paddle-art-${APP_STATE.selectedPaddle}`).setOrigin(0.5);
    this.ballGlow = this.add.circle(0, 0, 18, 0x67e8f9, 0.22);
    this.ball = this.add.image(0, 0, `ball-art-${APP_STATE.selectedBallTheme}`).setOrigin(0.5);

    if (!this.textures.exists("pixel-dot")) {
      const graphics = this.make.graphics({ x: 0, y: 0, add: false });
      graphics.fillStyle(0xffffff, 1);
      graphics.fillRect(0, 0, 4, 4);
      graphics.generateTexture("pixel-dot", 4, 4);
      graphics.destroy();
    }

    this.ballTrail = this.add.particles(0, 0, "pixel-dot", {
      speed: { min: 4, max: 18 },
      lifespan: 180,
      scale: { start: 1, end: 0.1 },
      quantity: 2,
      emitting: true,
      tint: 0x67e8f9,
      blendMode: "ADD",
      follow: this.ball,
    });

    this.leftScoreText = this.add.text(VIEW_WIDTH * 0.26, USE_MOBILE_LAYOUT ? 100 : 14, "0", {
      color: "#f8fafc",
      fontFamily: "Segoe UI",
      fontSize: USE_MOBILE_LAYOUT ? "38px" : "34px",
      fontStyle: "700",
    }).setOrigin(0.5, 0);
    this.rightScoreText = this.add.text(VIEW_WIDTH * 0.74, USE_MOBILE_LAYOUT ? 100 : 14, "0", {
      color: "#f8fafc",
      fontFamily: "Segoe UI",
      fontSize: USE_MOBILE_LAYOUT ? "38px" : "34px",
      fontStyle: "700",
    }).setOrigin(0.5, 0);

    this.connectionText = this.add.text(20, USE_MOBILE_LAYOUT ? 20 : 14, "Connecting...", {
      color: "#7dd3fc",
      fontFamily: "Segoe UI",
      fontSize: USE_MOBILE_LAYOUT ? "15px" : "13px",
    });
    this.roomText = this.add.text(20, USE_MOBILE_LAYOUT ? 46 : 34, `Room: ${APP_STATE.selectedRoom.toUpperCase()}`, {
      color: "#a5b4fc",
      fontFamily: "Segoe UI",
      fontSize: USE_MOBILE_LAYOUT ? "15px" : "13px",
      fontStyle: USE_MOBILE_LAYOUT ? "700" : "600",
    });
    this.sideText = this.add.text(VIEW_WIDTH - 18, USE_MOBILE_LAYOUT ? 20 : 14, "Role: spectator", {
      color: "#e2e8f0",
      fontFamily: "Segoe UI",
      fontSize: USE_MOBILE_LAYOUT ? "15px" : "13px",
    }).setOrigin(1, 0);
    this.paddleText = this.add.text(VIEW_WIDTH - 18, USE_MOBILE_LAYOUT ? 46 : 34, `Paddle: ${PADDLES[APP_STATE.selectedPaddle].name}`, {
      color: PADDLES[APP_STATE.selectedPaddle].color,
      fontFamily: "Segoe UI",
      fontSize: USE_MOBILE_LAYOUT ? "15px" : "13px",
      fontStyle: USE_MOBILE_LAYOUT ? "700" : "600",
    }).setOrigin(1, 0);
    this.ballText = this.add.text(VIEW_WIDTH / 2, USE_MOBILE_LAYOUT ? VIEW_HEIGHT - 136 : VIEW_HEIGHT - 50, `Ball: ${BALL_THEMES[APP_STATE.selectedBallTheme].name}`, {
      color: BALL_THEMES[APP_STATE.selectedBallTheme].accent,
      fontFamily: "Segoe UI",
      fontSize: USE_MOBILE_LAYOUT ? "15px" : "13px",
      fontStyle: USE_MOBILE_LAYOUT ? "700" : "600",
    }).setOrigin(0.5);
    this.statusText = this.add.text(VIEW_WIDTH / 2, USE_MOBILE_LAYOUT ? VIEW_HEIGHT - 86 : VIEW_HEIGHT - 74, "Searching for player...", {
      color: "#38bdf8",
      fontFamily: "Segoe UI",
      fontSize: USE_MOBILE_LAYOUT ? "20px" : "16px",
      fontStyle: USE_MOBILE_LAYOUT ? "700" : "600",
      align: "center",
      wordWrap: { width: VIEW_WIDTH - 90 },
    }).setOrigin(0.5);
    this.countdownText = this.add.text(VIEW_WIDTH / 2, this.arenaLayout.y + this.arenaLayout.height / 2, "", {
      color: "#f8fafc",
      fontFamily: "Segoe UI",
      fontSize: USE_MOBILE_LAYOUT ? "56px" : "50px",
      fontStyle: "700",
      shadow: { offsetX: 0, offsetY: 0, color: "#22d3ee", blur: 12, fill: true },
    }).setOrigin(0.5);
    this.helpText = this.add.text(VIEW_WIDTH / 2, VIEW_HEIGHT - 28, USE_MOBILE_LAYOUT ? "Portrait mode: slide the rail to move" : "W/S or Up/Down | Space restart | Esc menu", {
      color: "#94a3b8",
      fontFamily: "Segoe UI",
      fontSize: USE_MOBILE_LAYOUT ? "14px" : "12px",
    }).setOrigin(0.5, 1);

    this.leftKeys = this.input.keyboard.addKeys({ up: "W", down: "S" });
    this.rightKeys = this.input.keyboard.addKeys({ up: "UP", down: "DOWN" });
    this.restartKey = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE);
    this.escapeKey = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.ESC);

    this.menuButton = createButton(this, "Menu", VIEW_WIDTH - 60, USE_MOBILE_LAYOUT ? 88 : 74, () => {
      this.cleanupSocket();
      this.scene.start("MainMenuScene");
    }, {
      fontSize: USE_MOBILE_LAYOUT ? "16px" : "14px",
      padding: USE_MOBILE_LAYOUT ? { left: 10, right: 10, top: 6, bottom: 6 } : { left: 9, right: 9, top: 5, bottom: 5 },
    });
    this.restartButton = createButton(this, "Restart", VIEW_WIDTH - 68, USE_MOBILE_LAYOUT ? 126 : 106, () => {
      if (this.socket && this.socket.connected && APP_STATE.latestState && !APP_STATE.latestState.running) {
        this.socket.emit("restart_game");
      }
    }, {
      fontSize: USE_MOBILE_LAYOUT ? "16px" : "14px",
      padding: USE_MOBILE_LAYOUT ? { left: 10, right: 10, top: 6, bottom: 6 } : { left: 9, right: 9, top: 5, bottom: 5 },
    });

    this.createMatchmakingCards();
    this.createSummaryOverlay();
    this.createSlideRail();

    APP_STATE.latestState = null;
    APP_STATE.playerSide = "spectator";
    this.connectSocket();
    this.events.on("shutdown", () => this.cleanupSocket());
    this.events.on("destroy", () => this.cleanupSocket());
  }

  createSlideRail() {
    const railX = APP_STATE.touchHandedness === "left" ? 44 : VIEW_WIDTH - 44;
    const railY = this.arenaLayout.y + this.arenaLayout.height / 2;
    const railHeight = this.arenaLayout.height;
    this.slideRail = this.add.rectangle(railX, railY, 56, railHeight, 0x102348, 0.88)
      .setStrokeStyle(2, 0x38bdf8, 0.65)
      .setInteractive();
    this.slideThumb = this.add.circle(railX, railY, 22, 0x5eead4, 0.94).setStrokeStyle(2, 0xe2e8f0, 0.9);
    this.slideLabel = this.add.text(railX, railY - railHeight / 2 - 18, "SLIDE", {
      color: "#93c5fd",
      fontFamily: "Segoe UI",
      fontSize: "13px",
      fontStyle: USE_MOBILE_LAYOUT ? "700" : "600",
    }).setOrigin(0.5);

    const updateTouch = (pointer) => {
      const local = Phaser.Math.Clamp((pointer.y - (railY - railHeight / 2)) / railHeight, 0, 1);
      this.touchDirection = Phaser.Math.Clamp((local - 0.5) * 2, -1, 1);
      this.slideThumb.y = railY - railHeight / 2 + local * railHeight;
    };

    const releaseTouch = () => {
      this.touchDirection = 0;
      this.slideThumb.y = railY;
    };

    this.slideRail.on("pointerdown", (pointer) => {
      triggerHaptic(10);
      updateTouch(pointer);
    });
    this.slideRail.on("pointermove", (pointer) => {
      if (pointer.isDown) {
        updateTouch(pointer);
      }
    });
    this.slideRail.on("pointerup", releaseTouch);
    this.slideRail.on("pointerout", releaseTouch);
  }

  createMatchmakingCards() {
    const cardY = USE_MOBILE_LAYOUT ? this.arenaLayout.y - 30 : this.arenaLayout.y + 16;
    const positions = [VIEW_WIDTH * 0.24, VIEW_WIDTH * 0.5, VIEW_WIDTH * 0.76];
    const labels = ["Scanning", "Matching", "AI Ready"];
    const colors = [0x38bdf8, 0x5eead4, 0xfacc15];

    positions.forEach((x, index) => {
      const card = this.add.rectangle(x, cardY, USE_MOBILE_LAYOUT ? 112 : 102, USE_MOBILE_LAYOUT ? 42 : 38, 0x102348, 0.94)
        .setStrokeStyle(2, colors[index], 0.9)
        .setOrigin(0.5);
      const text = this.add.text(x, cardY, labels[index], {
        color: "#e2e8f0",
        fontFamily: "Segoe UI",
        fontSize: USE_MOBILE_LAYOUT ? "14px" : "13px",
        fontStyle: USE_MOBILE_LAYOUT ? "700" : "600",
      }).setOrigin(0.5);
      this.tweens.add({
        targets: card,
        alpha: { from: 0.62, to: 1 },
        scaleX: { from: 0.96, to: 1.02 },
        scaleY: { from: 0.96, to: 1.02 },
        duration: 900 + index * 120,
        yoyo: true,
        repeat: -1,
        ease: "Sine.easeInOut",
      });
      this.statusCards.push({ card, text, key: labels[index].toLowerCase() });
    });
  }

  setStatusCardsState(mode) {
    const visibility = {
      search: [true, true, false],
      ai: [false, true, true],
      live: [false, false, false],
      end: [false, false, false],
    }[mode] || [false, false, false];

    this.statusCards.forEach((entry, index) => {
      entry.card.setVisible(visibility[index]);
      entry.text.setVisible(visibility[index]);
    });
  }

  createSummaryOverlay() {
    const bg = this.add.rectangle(VIEW_WIDTH / 2, VIEW_HEIGHT / 2, VIEW_WIDTH, VIEW_HEIGHT, 0x020617, 0.64).setVisible(false);
    const panel = this.add.rectangle(VIEW_WIDTH / 2, VIEW_HEIGHT / 2 + 10, Math.min(VIEW_WIDTH - 52, 380), 220, 0x0d1f3f, 0.98)
      .setStrokeStyle(2, 0x38bdf8, 0.95)
      .setVisible(false);
    this.summaryTitle = this.add.text(VIEW_WIDTH / 2, VIEW_HEIGHT / 2 - 52, "", {
      color: "#f8fafc",
      fontFamily: "Segoe UI",
      fontSize: "28px",
      fontStyle: "700",
      align: "center",
    }).setOrigin(0.5).setVisible(false);
    this.summaryBody = this.add.text(VIEW_WIDTH / 2, VIEW_HEIGHT / 2 - 4, "", {
      color: "#cbd5e1",
      fontFamily: "Segoe UI",
      fontSize: "16px",
      align: "center",
      wordWrap: { width: Math.min(VIEW_WIDTH - 110, 320) },
    }).setOrigin(0.5).setVisible(false);
    this.summaryRematchButton = createButton(this, "Rematch", VIEW_WIDTH / 2 - 84, VIEW_HEIGHT / 2 + 66, () => {
      if (this.socket && this.socket.connected && APP_STATE.latestState && !APP_STATE.latestState.running) {
        this.socket.emit("restart_game");
      }
    }, { selected: true, selectedBackgroundColor: "#5eead4", fontSize: "18px" });
    this.summaryLeaveButton = createButton(this, "Leave", VIEW_WIDTH / 2 + 84, VIEW_HEIGHT / 2 + 66, () => {
      this.cleanupSocket();
      this.scene.start("MainMenuScene");
    }, { fontSize: "18px" });
    [this.summaryRematchButton, this.summaryLeaveButton].forEach((button) => button.setVisible(false));
    this.summaryOverlay = [bg, panel, this.summaryTitle, this.summaryBody, this.summaryRematchButton, this.summaryLeaveButton];
  }

  setSummaryVisible(visible, state = null) {
    this.summaryOverlay.forEach((item) => item.setVisible(visible));
    if (!visible || !state) {
      return;
    }
    const didWin = state.winner === APP_STATE.playerSide;
    const leftName = state.usernames?.left || (state.ai?.left ? "AI Left" : "Left Player");
    const rightName = state.usernames?.right || (state.ai?.right ? "AI Right" : "Right Player");
    this.summaryTitle.setText(didWin ? "Victory" : state.winner ? "Match Complete" : "Round Over");
    this.summaryBody.setText([
      `${leftName} ${state.score.left} - ${state.score.right} ${rightName}`,
      state.ai?.left || state.ai?.right ? "This match used AI fallback." : "This match was against a human player.",
      didWin ? "Queue again for a rematch or head back to matchmaking." : "Try again, switch gear, or leave to the lobby.",
    ].join("\n"));
  }

  refreshSlideRail() {
    const active = USE_MOBILE_LAYOUT && (APP_STATE.playerSide === "left" || APP_STATE.playerSide === "right");
    if (!this.slideRail) {
      return;
    }
    this.slideRail.setVisible(active);
    this.slideThumb.setVisible(active);
    this.slideLabel.setVisible(active);
    if (!active) {
      this.touchDirection = 0;
      this.slideThumb.y = this.slideRail.y;
    }
  }

  update() {
    this.ballGlow.setPosition(this.ball.x, this.ball.y);
    if (Phaser.Input.Keyboard.JustDown(this.escapeKey)) {
      this.cleanupSocket();
      this.scene.start("MainMenuScene");
      return;
    }
    if (!this.socket || !this.socket.connected) {
      return;
    }
    const direction = this.readLocalDirection();
    if (Math.abs(direction - this.lastDirection) > 0.02) {
      this.socket.emit("move_paddle", { direction });
      this.lastDirection = direction;
    }
    if (Phaser.Input.Keyboard.JustDown(this.restartKey) && APP_STATE.latestState && !APP_STATE.latestState.running) {
      this.socket.emit("restart_game");
    }
  }

  readLocalDirection() {
    if (USE_MOBILE_LAYOUT && (APP_STATE.playerSide === "left" || APP_STATE.playerSide === "right")) {
      return this.touchDirection;
    }
    if (APP_STATE.playerSide === "left") {
      if (this.leftKeys.up.isDown) {
        return -1;
      }
      if (this.leftKeys.down.isDown) {
        return 1;
      }
    }
    if (APP_STATE.playerSide === "right") {
      if (this.rightKeys.up.isDown) {
        return -1;
      }
      if (this.rightKeys.down.isDown) {
        return 1;
      }
    }
    return 0;
  }

  connectSocket() {
    this.socket = io(backendUrl(), { transports: ["websocket", "polling"] });

    this.socket.on("connect", () => {
      setTextIfChanged(this.connectionText, `Connected: ${this.socket.id}`);
      setTextIfChanged(this.statusText, `Entering ${currentLevelConfig().name}...`);
      this.setStatusCardsState("search");
      this.setSummaryVisible(false);
      this.socket.emit("join_game", {
        room: APP_STATE.selectedRoom,
        paddleProfile: APP_STATE.selectedPaddle,
        ballTheme: APP_STATE.selectedBallTheme,
        soundEnabled: APP_STATE.soundEnabled,
        wins: APP_STATE.wins,
        gamesPlayed: APP_STATE.gamesPlayed,
        coins: APP_STATE.coins,
        progressWins: APP_STATE.wins,
        account: APP_STATE.account,
      });
    });

    this.socket.on("disconnect", () => {
      APP_STATE.playerSide = "spectator";
      APP_STATE.latestState = null;
      this.lastDirection = 99;
      this.previousSnapshot = null;
      this.lastRewardStateKey = "";
      this.touchDirection = 0;
      this.refreshSlideRail();
      this.setStatusCardsState("search");
      this.setSummaryVisible(false);
      setTextIfChanged(this.connectionText, "Disconnected");
      setTextIfChanged(this.sideText, "Role: spectator");
      setTextIfChanged(this.statusText, "Connection lost. Reconnecting...");
      setTextIfChanged(this.countdownText, "");
    });

    this.socket.on("connect_error", (error) => {
      setTextIfChanged(this.connectionText, "Connection failed");
      setTextIfChanged(this.statusText, `Socket error: ${error.message}`);
    });

    this.socket.on("joined", (payload) => {
      APP_STATE.playerSide = payload.side;
      APP_STATE.selectedRoom = payload.room || APP_STATE.selectedRoom;
      this.touchDirection = 0;
      this.lastDirection = 99;
      this.lastRewardStateKey = "";
      this.refreshSlideRail();
      this.setSummaryVisible(false);
      setTextIfChanged(this.sideText, `Role: ${APP_STATE.playerSide}`);
      setTextIfChanged(this.roomText, `Room: ${APP_STATE.selectedRoom.toUpperCase()}`);
      if (payload.state) {
        APP_STATE.latestState = payload.state;
        this.applyServerState(payload.state, this.previousSnapshot);
        this.previousSnapshot = payload.state;
      }
    });

    this.socket.on("game_state", (state) => {
      APP_STATE.latestState = state;
      this.applyServerState(state, this.previousSnapshot);
      this.previousSnapshot = state;
    });

    this.socket.on("restarted", (state) => {
      APP_STATE.latestState = state;
      this.lastRewardStateKey = "";
      this.applyServerState(state, this.previousSnapshot);
      this.previousSnapshot = state;
    });

    this.socket.on("join_denied", (payload) => {
      const requiredWins = payload?.requiredWins || 0;
      setTextIfChanged(this.statusText, `Level locked. Need ${requiredWins} wins.`);
      this.cleanupSocket();
      this.scene.start("RoomsScene");
    });
  }

  renderLevelObstacles(obstacles) {
    const signature = JSON.stringify(obstacles || []);
    if (signature === this.levelObstacleSignature) {
      return;
    }
    this.levelObstacleSignature = signature;
    this.levelObstacleViews.forEach((view) => view.destroy());
    this.levelObstacleViews = [];

    (obstacles || []).forEach((obstacle) => {
      const width = (obstacle.width || 0) * this.arenaLayout.scale;
      const height = (obstacle.height || 0) * this.arenaLayout.scale;
      const x = toArenaX(this.arenaLayout, obstacle.x || ARENA_WIDTH / 2);
      const y = toArenaY(this.arenaLayout, obstacle.y || ARENA_HEIGHT / 2);
      const block = this.add.rectangle(x, y, width, height, 0x1e293b, 0.95)
        .setStrokeStyle(2, 0xf8fafc, 0.65)
        .setOrigin(0.5);
      this.levelObstacleViews.push(block);
    });
  }

  applyServerState(state, previousState) {
    const leftProfile = PADDLES[state.paddleProfiles?.left] || PADDLES.balanced;
    const rightProfile = PADDLES[state.paddleProfiles?.right] || PADDLES.balanced;
    const ballTheme = resolveBallThemeForClient(state);

    this.leftPaddle.setTexture(`paddle-art-${state.paddleProfiles?.left || "balanced"}`);
    this.rightPaddle.setTexture(`paddle-art-${state.paddleProfiles?.right || "balanced"}`);
    this.leftPaddle.setDisplaySize((state.leftPaddle.width || leftProfile.width) * this.arenaLayout.scale + 10, (state.leftPaddle.height || leftProfile.height) * this.arenaLayout.scale);
    this.rightPaddle.setDisplaySize((state.rightPaddle.width || rightProfile.width) * this.arenaLayout.scale + 10, (state.rightPaddle.height || rightProfile.height) * this.arenaLayout.scale);
    this.leftPaddle.setPosition(toArenaX(this.arenaLayout, state.leftPaddle.x), toArenaY(this.arenaLayout, state.leftPaddle.y));
    this.rightPaddle.setPosition(toArenaX(this.arenaLayout, state.rightPaddle.x), toArenaY(this.arenaLayout, state.rightPaddle.y));
    this.ball.setTexture(`ball-art-${Object.keys(BALL_THEMES).find((key) => BALL_THEMES[key] === ballTheme) || APP_STATE.selectedBallTheme}`);
    this.ball.setPosition(toArenaX(this.arenaLayout, state.ball.x), toArenaY(this.arenaLayout, state.ball.y));
    this.ball.setDisplaySize((state.ball.radius || 9) * this.arenaLayout.scale * 3.2, (state.ball.radius || 9) * this.arenaLayout.scale * 3.2);
    this.ballGlow.setPosition(this.ball.x, this.ball.y);
    this.ballGlow.setRadius(18 * this.arenaLayout.scale);
    if (typeof this.ball.setTint === "function") {
      this.ball.setTint(ballTheme.ball);
    }
    this.ballGlow.setFillStyle(ballTheme.trail, 0.26);
    if (typeof this.ballTrail.setTint === "function") {
      this.ballTrail.setTint(ballTheme.trail);
    }

    const levelTheme = state.level?.theme || { arena: "#020617", line: "#38bdf8", accent: "#93c5fd", name: APP_STATE.selectedRoom.toUpperCase() };
    const arenaColor = Phaser.Display.Color.HexStringToColor(levelTheme.arena || "#020617").color;
    const lineColor = Phaser.Display.Color.HexStringToColor(levelTheme.line || "#38bdf8").color;
    this.arenaSurface.setFillStyle(arenaColor, 0.96);
    this.centerLine.setFillStyle(lineColor, 0.22);
    setTextIfChanged(this.levelText, `Level: ${state.level?.name || currentLevelConfig().name}`);
    this.renderLevelObstacles(state.obstacles || []);

    setTextIfChanged(this.leftScoreText, String(state.score.left));
    setTextIfChanged(this.rightScoreText, String(state.score.right));
    setTextIfChanged(this.paddleText, `Paddle: ${(APP_STATE.playerSide === "right" ? rightProfile : leftProfile).name || PADDLES[APP_STATE.selectedPaddle].name}`);
    setTextIfChanged(this.ballText, `Ball: ${ballTheme.name}`);

    if (!state.running) {
      const winner = state.winner === "left" ? (state.usernames?.left || "Left") : (state.usernames?.right || "Right");
      setTextIfChanged(this.statusText, `${winner} wins. Restart is now enabled.`);
      this.setStatusCardsState("end");
      this.setSummaryVisible(true, state);
    } else if ((state.ai?.left || state.ai?.right) && (state.players.left || state.players.right)) {
      const aiSide = state.ai.left ? "left" : "right";
      setTextIfChanged(this.statusText, `No human found. ${aiSide.toUpperCase()} side is now AI.`);
      this.setStatusCardsState("ai");
      this.setSummaryVisible(false);
    } else if (!state.players.left || !state.players.right) {
      setTextIfChanged(this.statusText, "Waiting for the second slot...");
      this.setStatusCardsState("search");
      this.setSummaryVisible(false);
    } else if (state.countdown > 0) {
      setTextIfChanged(this.statusText, "Serve incoming...");
      this.setStatusCardsState("live");
      this.setSummaryVisible(false);
    } else {
      setTextIfChanged(this.statusText, "Match live");
      this.setStatusCardsState("live");
      this.setSummaryVisible(false);
    }

    setTextIfChanged(this.countdownText, state.countdown > 0 ? String(state.countdown) : "");
    this.restartButton.setStyle({
      backgroundColor: state.running ? "#1e293b" : "#102348",
      color: state.running ? "#64748b" : "#e2e8f0",
    });

    if (previousState) {
      if (state.score.left !== previousState.score.left || state.score.right !== previousState.score.right) {
        SOUND.score();
        triggerHaptic(22);
      } else if (state.running && previousState.ball && state.ball && previousState.ball.vx !== 0 && Math.sign(state.ball.vx) !== Math.sign(previousState.ball.vx)) {
        SOUND.paddle();
        triggerHaptic(10);
      }
      if (previousState.countdown > 0 && state.countdown === 0 && state.running) {
        SOUND.serve();
      }
      if (previousState.running && !state.running) {
        const rewardKey = `${state.room}:${state.score.left}-${state.score.right}:${state.winner}:${APP_STATE.playerSide}`;
        if (this.lastRewardStateKey !== rewardKey && (APP_STATE.playerSide === "left" || APP_STATE.playerSide === "right")) {
          const didWin = state.winner === APP_STATE.playerSide;
          const levelBonus = (LEVELS[state.room || APP_STATE.selectedRoom]?.coinBonus || 0);
          APP_STATE.gamesPlayed += 1;
          APP_STATE.coins += (didWin ? 24 : 10) + levelBonus;
          if (didWin) {
            APP_STATE.wins += 1;
          }
          saveSettingsToStorage();
          this.lastRewardStateKey = rewardKey;
        }
        SOUND.win();
        triggerHaptic(40);
      }
    }
  }

  cleanupSocket() {
    if (!this.socket) {
      return;
    }
    this.socket.removeAllListeners();
    this.socket.disconnect();
    this.socket = null;
  }
}

loadSettingsFromStorage();

const config = {
  type: Phaser.AUTO,
  width: VIEW_WIDTH,
  height: VIEW_HEIGHT,
  parent: "game",
  backgroundColor: "#071225",
  pixelArt: true,
  roundPixels: true,
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
  },
  scene: [MainMenuScene, RoomsScene, SettingsScene, PlayerScene, MatchScene],
};

new Phaser.Game(config);
