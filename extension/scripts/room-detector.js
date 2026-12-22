(function (globalScope) {
  const ROOM_CODE_PATTERN = /^[A-Z0-9_-]{3,24}$/;

  /**
   * Normalizes and extracts a valid Smash Karts room code from raw text or invite URL.
   * @param {string} raw
   * @returns {string|null}
   */
  function parseRoomCode(raw) {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;

    // Support pasting full invite URLs like https://smashkarts.io/?room=ABC123
    try {
      if (/^https?:\/\//i.test(trimmed)) {
        const parsedUrl = new URL(trimmed);
        const param =
          parsedUrl.searchParams.get('room') ||
          parsedUrl.searchParams.get('code') ||
          parsedUrl.searchParams.get('join');
        if (param) {
          const candidate = param.trim().toUpperCase();
          return ROOM_CODE_PATTERN.test(candidate) ? candidate : null;
        }
      }
    } catch (_) {
      // Fall through to raw code parsing
    }

    const upper = trimmed.toUpperCase();
    return ROOM_CODE_PATTERN.test(upper) ? upper : null;
  }

  /**
   * Modular Smash Karts room detector.
   *
   * Note on Smash Karts architecture:
   * Smash Karts renders its entire lobby and private match UI inside a Unity WebGL
   * <canvas id="gameCanvas">. Persistent HTML DOM elements do not expose the private
   * room code. This detector verifies page & WebGL canvas presence, checks supported
   * public URL parameters if present, and honestly reports automatic room detection
   * as unavailable when no public signal exists so the popup offers the manual fallback.
   */
  class SmashVoiceRoomDetector {
    constructor() {
      this.lastSnapshot = null;
    }

    isSmashKartsHost() {
      const host = window.location.hostname.toLowerCase();
      return host === 'smashkarts.io' || host.endsWith('.smashkarts.io');
    }

    hasGameCanvas() {
      return Boolean(document.querySelector('canvas#gameCanvas, #gameContainer canvas'));
    }

    detectFromUrl() {
      const url = new URL(window.location.href);
      const queryCandidate =
        url.searchParams.get('room') ||
        url.searchParams.get('code') ||
        url.searchParams.get('join');

      if (queryCandidate) {
        const parsed = parseRoomCode(queryCandidate);
        if (parsed) {
          return {
            roomCode: parsed,
            method: 'url-query',
            confidence: 'high',
          };
        }
      }

      if (url.hash) {
        const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''));
        const hashCandidate = hashParams.get('room') || hashParams.get('code');
        if (hashCandidate) {
          const parsed = parseRoomCode(hashCandidate);
          if (parsed) {
            return {
              roomCode: parsed,
              method: 'url-hash',
              confidence: 'high',
            };
          }
        }
      }

      return null;
    }

    /**
     * Reserved for supported DOM-based detection if Smash Karts ever exposes
     * a public DOM element for private room codes.
     */
    detectFromDom() {
      return null;
    }

    detect() {
      const onSmashKarts = this.isSmashKartsHost();
      const canvasPresent = onSmashKarts ? this.hasGameCanvas() : false;

      if (!onSmashKarts) {
        return {
          onSmashKarts: false,
          canvasPresent: false,
          roomCode: null,
          detectionMode: 'unavailable',
          method: 'not-on-smashkarts',
          confidence: 'none',
          reason: 'Smash Karts page not active.',
        };
      }

      const urlMatch = this.detectFromUrl();
      if (urlMatch) {
        return {
          onSmashKarts: true,
          canvasPresent,
          roomCode: urlMatch.roomCode,
          detectionMode: 'automatic',
          method: urlMatch.method,
          confidence: urlMatch.confidence,
          reason: null,
        };
      }

      const domMatch = this.detectFromDom();
      if (domMatch) {
        return {
          onSmashKarts: true,
          canvasPresent,
          roomCode: domMatch.roomCode,
          detectionMode: 'automatic',
          method: domMatch.method,
          confidence: domMatch.confidence,
          reason: null,
        };
      }

      return {
        onSmashKarts: true,
        canvasPresent,
        roomCode: null,
        detectionMode: 'unavailable',
        method: canvasPresent ? 'unity-webgl-canvas' : 'waiting-for-canvas',
        confidence: 'none',
        reason:
          'Smash Karts renders room codes inside a Unity WebGL canvas, which is not exposed in the DOM.',
      };
    }
  }

  globalScope.SmashVoiceRoomDetector = SmashVoiceRoomDetector;
  globalScope.SmashVoiceParseRoomCode = parseRoomCode;
})(typeof globalThis !== 'undefined' ? globalThis : self);

