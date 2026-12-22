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
