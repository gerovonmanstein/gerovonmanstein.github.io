// ─────────────────────────────────────────────────────────────────────────────
// config.js  –  shared site configuration
// ─────────────────────────────────────────────────────────────────────────────

// Base URL of the Cloudflare Worker (booking API, LinkedIn snapshot, health).
export const BOOKING_API = location.hostname === "localhost"
    ? "http://localhost:8787"
    : "https://book.gero.vonmanstein.de";
