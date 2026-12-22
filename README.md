# SmashVoice — Real-Time Voice Chat for Smash Karts

> **Play Together. Talk Together. No Discord Required.**

SmashVoice is a Chrome Extension (Manifest V3) and Node.js/LiveKit backend that groups Smash Karts players into private voice channels using their Smash Karts private match room code.

---

## Room Detection Finding (Important)

An inspection of `https://smashkarts.io/` shows that Smash Karts renders its entire lobby, `Create`/`Join` buttons, and private room codes inside a **Unity WebGL `<canvas id="gameCanvas">`**. Persistent HTML DOM elements, URLs, and `document.title` do **not** expose the active private room code.

Because SmashVoice does not reverse-engineer protected protocols, hook private game-server APIs, or interfere with anti-cheat systems:
- **Automatic detection** verifies when you are on `smashkarts.io` with the Unity WebGL canvas active (and checks public URL query/hash room parameters if present).
- **Manual fallback** in the SmashVoice popup lets you enter (or paste) your Smash Karts private room code directly to connect to the shared voice channel—no separate voice code required.
- Room detection lives in [room-detector.js](extension/scripts/room-detector.js) so it can be updated independently if Smash Karts adds a public DOM or URL bridge in the future.

---

## Architecture

```
smashvoice/
├── extension/                  # Chrome Extension (Manifest V3)
│   ├── manifest.json
│   ├── popup/                  # Dark gaming UI (popup.html, popup.css, popup.js)
│   ├── scripts/
│   │   ├── messaging.js        # Shared message & UI state constants
│   │   ├── room-detector.js    # Modular Smash Karts page & room detector
│   │   ├── content.js          # Tab lifecycle & game-state reporter
│   │   └── background.js       # Service worker: tab sessions, room switching, API calls
│   ├── audio/
│   │   ├── offscreen.html/js   # Persistent LiveKit WebRTC audio session
│   │   └── permission.html/js  # User-visible microphone permission flow
│   ├── vendor/
│   │   └── livekit-client.umd.js
│   └── assets/                 # Extension icons (16, 48, 128)
│
└── server/                     # Node.js + Express + Socket.IO + LiveKit backend
    ├── src/
    │   ├── config/livekit.js
    │   ├── middleware/auth.middleware.js
    │   ├── services/room.service.js
    │   ├── services/livekit.service.js
    │   ├── controllers/voice.controller.js
    │   ├── routes/voice.routes.js
    │   ├── app.js
    │   └── server.js
    ├── test/voice.test.js
    ├── .env.example
    └── package.json
```

---

## Prerequisites

1. **Node.js** v20+ and **npm**
2. **Google Chrome** (or Chromium-based browser supporting Manifest V3 & Offscreen API)
3. **LiveKit Server** — either a free [LiveKit Cloud](https://cloud.livekit.io/) project or a self-hosted `livekit-server` instance.

---

## 1. Backend Setup & Startup

1. Navigate to the `server/` directory and install dependencies:
   ```bash
   cd server
   npm install
   ```

2. Configure environment variables in `server/.env` (copy from `server/.env.example`):
   ```env
   PORT=3001
   NODE_ENV=development
   ALLOWED_ORIGINS=http://localhost:3001,chrome-extension://*
   ROOM_HASH_SECRET=<generate-a-long-random-secret>
   LIVEKIT_URL=wss://your-project.livekit.cloud
   LIVEKIT_API_KEY=your-livekit-api-key
   LIVEKIT_API_SECRET=your-livekit-api-secret
   LIVEKIT_TOKEN_TTL=15m
   ```

3. Start the backend:
   ```bash
   npm start
   ```
   Verify health at `http://localhost:3001/health`.

---

## 2. Chrome Extension Installation

1. Open Chrome and navigate to `chrome://extensions`.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the `extension/` folder.
4. Pin **SmashVoice** to your Chrome toolbar.

---

## 3. Usage

1. Open `https://smashkarts.io/` and create or join a private match.
2. Click the **SmashVoice** extension icon.
3. Enter your Smash Karts private room code (e.g., `ABC123`) and click **Connect**.
4. If prompted, click **Enable Microphone** in the permission tab to allow microphone access.
5. Share the same Smash Karts private room code with friends—anyone using SmashVoice with that code joins the same isolated LiveKit voice channel (`private_<hmac>`).
6. Voice stays active even when the popup closes, and automatically disconnects when you leave or close the Smash Karts tab.

---

## 4. Testing

Run the backend automated test suite:
```bash
cd server
npm test
```

Manual end-to-end verification checklist (requires configured LiveKit credentials in `server/.env`):
- Open two Chrome profiles (or two devices) on `https://smashkarts.io/`, join the same room code `ABC123`, and verify bidirectional audio, mute/unmute, speaking indicators, and volume slider.
- Connect another user to `XYZ789` and confirm complete room isolation.
- Close the Smash Karts tab and verify automatic microphone release and disconnection.

---

## Security & Known Limitations

- **Code-based grouping, not match verification**: Because Smash Karts does not expose a public room-membership API, a private room code acts as a grouping identifier rather than cryptographic proof that a voice participant is physically inside the game match.
- **No secrets in extension**: LiveKit API keys/secrets remain strictly on the backend; the extension only receives short-lived (`15m`) LiveKit room tokens.
- **No raw room code storage**: Room codes are deterministically mapped via HMAC-SHA256 (`private_<hash>`) on the server.
- **No recording**: Voice streams are peer-to-SFU real-time audio via LiveKit and are never recorded.

