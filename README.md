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
