// ─────────────────────────────────────────────────────────────────────────────
// booking.js  –  "Book appointment" pill button + accessible modal
// Talks to the booking Cloudflare Worker with the Firebase ID token as Bearer.
// Exports: initBooking(user, topbarEl), destroyBooking()
// ─────────────────────────────────────────────────────────────────────────────

import { BOOKING_API } from "./config.js";

const STATUS_POLL_MS  = 5 * 60 * 1000;
const STATUS_TIMEOUT  = 5000;    // AbortSignal.timeout for /status
const REQUEST_TIMEOUT = 15000;   // /slots and /book

// ── Mock mode (?mock=1 → fake backend, ?mock=down → unavailable) ─────────────
const MOCK = (() => {
    const raw = new URLSearchParams(location.search).get("mock");
    return raw === "1" ? "up" : raw === "down" ? "down" : null;
})();

// ── Webmail inbox links by email domain (fallback: mailto: → default mail app) ─
// Keys ending in ".*" match any TLD (e.g. "hotmail.*" → hotmail.de, hotmail.co.uk …).
const WEBMAIL_URLS = {
    "gmail.com":      "https://mail.google.com/mail/",
    "googlemail.com": "https://mail.google.com/mail/",
    "outlook.de":     "https://outlook.live.com/mail/",
    "outlook.com":    "https://outlook.live.com/mail/",
    "hotmail.*":      "https://outlook.live.com/mail/",
    "live.*":         "https://outlook.live.com/mail/",
    "msn.com":        "https://outlook.live.com/mail/",
    "web.de":         "https://web.de/email/",
    "gmx.de":         "https://www.gmx.net/mail/",
    "gmx.net":        "https://www.gmx.net/mail/",
    "gmx.at":         "https://www.gmx.net/mail/",
    "gmx.ch":         "https://www.gmx.net/mail/",
    "t-online.de":    "https://email.t-online.de/",
    "icloud.com":     "https://www.icloud.com/mail/",
    "me.com":         "https://www.icloud.com/mail/",
    "mac.com":        "https://www.icloud.com/mail/",
    "yahoo.*":        "https://mail.yahoo.com/",
    "proton.me":      "https://mail.proton.me/",
    "protonmail.com": "https://mail.proton.me/",
    "pm.me":          "https://mail.proton.me/",
    "posteo.de":      "https://posteo.de/webmail/",
    "posteo.net":     "https://posteo.de/webmail/",
};

function mailLink(email) {
    const domain = String(email || "").trim().toLowerCase().split("@")[1] || "";
    if (!domain) return "mailto:";
    if (WEBMAIL_URLS[domain]) return WEBMAIL_URLS[domain];
    const dot = domain.indexOf(".");
    if (dot !== -1) {
        const wildcard = WEBMAIL_URLS[domain.slice(0, dot + 1) + "*"];
        if (wildcard) return wildcard;
    }
    return "mailto:";
}

// ── i18n (reads the same localStorage key app.js writes) ─────────────────────
const STRINGS = {
    en: {
        button: "Book appointment",
        title: "Book appointment",
        close: "Close",
        firstName: "First name",
        lastName: "Last name",
        confirmTo: "Confirmation will be sent to {email}",
        noEmail: "Your account has no email address, so booking is not possible. Make an email address available in your GitHub/FramaGit/openCode profile and sign in again.",
        date: "Date",
        timesShownIn: "Times shown in:",
        slots: "Available times",
        submit: "Request appointment",
        submitting: "Sending…",
        done: "Done",
        loadingSlots: "Loading times…",
        noSlots: "No slots on this day.",
        missingFirstName: "Please enter your first name.",
        missingLastName: "Please enter your last name.",
        missingDate: "Please pick a date.",
        pickSlot: "Please pick a time slot.",
        rejected: "That slot was just taken. Please pick another one.",
        error: "Could not complete the booking. Please try again.",
        down: "Booking is temporarily unavailable.",
        successTitle: "Appointment requested",
        successHeading: "Almost there",
        successText: "Please confirm the appointment using the email sent to {email}. The appointment only becomes binding after you confirm it.",
        successHint: "Nothing there? Check your spam folder too.",
        openMail: "Open email app",
    },
    de: {
        button: "Termin buchen",
        title: "Termin buchen",
        close: "Schließen",
        firstName: "Vorname",
        lastName: "Nachname",
        confirmTo: "Bestätigung wird an {email} gesendet",
        noEmail: "Dein Konto hat keine E-Mail-Adresse, daher ist eine Buchung nicht möglich. Hinterlege eine E-Mail-Adresse in deinem GitHub-/FramaGit-/openCode-Profil und melde dich erneut an.",
        date: "Datum",
        timesShownIn: "Zeiten in:",
        slots: "Freie Zeiten",
        submit: "Termin anfragen",
        submitting: "Wird gesendet…",
        done: "Fertig",
        loadingSlots: "Zeiten werden geladen…",
        noSlots: "Keine Termine an diesem Tag.",
        missingFirstName: "Bitte gib deinen Vornamen ein.",
        missingLastName: "Bitte gib deinen Nachnamen ein.",
        missingDate: "Bitte wähle ein Datum aus.",
        pickSlot: "Bitte wähle eine Uhrzeit aus.",
        rejected: "Dieser Termin wurde gerade vergeben. Bitte wähle einen anderen.",
        error: "Die Buchung konnte nicht abgeschlossen werden. Bitte versuche es erneut.",
        down: "Buchung ist vorübergehend nicht verfügbar.",
        successTitle: "Termin angefragt",
        successHeading: "Fast geschafft",
        successText: "Bitte bestätige den Termin über die E-Mail, die an {email} gesendet wurde. Der Termin ist erst nach der Bestätigung verbindlich.",
        successHint: "Nichts erhalten? Schau auch im Spam-Ordner nach.",
        openMail: "Mailprogramm öffnen",
    },
};

// ── Small helpers ────────────────────────────────────────────────────────────

function currentLang() {
    try { return localStorage.getItem("lang") === "de" ? "de" : "en"; }
    catch (_) { return "en"; }
}

function t(key) {
    const dict = STRINGS[currentLang()] || STRINGS.en;
    return dict[key] ?? STRINGS.en[key] ?? key;
}

function esc(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;").replace(/</g, "&lt;")
        .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function ymd(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
}

function userTimeZone() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; }
    catch (_) { return "UTC"; }
}

// "Gero von Manstein" → { firstName: "Gero von", lastName: "Manstein" }
// A single word → firstName only (user still has to fill in the last name).
function splitDisplayName(displayName) {
    const trimmed = String(displayName || "").trim().replace(/\s+/g, " ");
    if (!trimmed) return { firstName: "", lastName: "" };
    const idx = trimmed.lastIndexOf(" ");
    if (idx === -1) return { firstName: trimmed, lastName: "" };
    return { firstName: trimmed.slice(0, idx), lastName: trimmed.slice(idx + 1) };
}

// ── Module state ─────────────────────────────────────────────────────────────
let state = null;
let slotsRawLogged = false;
let bookRawLogged = false;

// ── Public API ───────────────────────────────────────────────────────────────

export function initBooking(user, topbarEl) {
    if (!user || !topbarEl) return;

    // Same user, CV re-rendered (e.g. language switch): re-attach to new topbar.
    if (state && state.uid === user.uid) {
        state.user = user;
        state.topbarEl = topbarEl;
        renderButton();
        return;
    }

    destroyBooking();

    state = {
        uid: user.uid,
        user,
        topbarEl,
        available: false,
        button: null,
        modal: null,
        lastFocus: null,
        pollTimer: null,
        onVisibility: null,
    };

    state.onVisibility = () => {
        if (document.visibilityState === "visible") checkStatus();
    };
    document.addEventListener("visibilitychange", state.onVisibility);
    state.pollTimer = setInterval(checkStatus, STATUS_POLL_MS);

    checkStatus();
}

export function destroyBooking() {
    if (!state) return;
    const s = state;
    state = null;
    clearInterval(s.pollTimer);
    document.removeEventListener("visibilitychange", s.onVisibility);
    removeButton(s);
    closeModal(s, false);
    document.querySelectorAll(".booking-toast").forEach(el => el.remove());
}

// ── Availability (/status) ───────────────────────────────────────────────────

async function checkStatus() {
    const s = state;
    if (!s) return;

    let ok = false;
    try {
        if (MOCK === "up") {
            ok = true;
        } else if (MOCK === "down") {
            ok = false;
        } else {
            const res = await apiFetch(s, "/status", {
                signal: AbortSignal.timeout(STATUS_TIMEOUT),
            });
            if (res.ok) {
                const data = await res.json().catch(() => null);
                ok = !!(data && data.available === true);
            } else {
                console.warn("[booking] /status returned HTTP", res.status);
            }
        }
    } catch (err) {
        console.warn("[booking] /status failed:", err && err.message ? err.message : err);
        ok = false;
    }

    if (state !== s) return; // session changed while waiting
    s.available = ok;

    if (ok) {
        renderButton();
        return;
    }

    removeButton(s);
    if (s.modal) {
        closeModal(s, true);
        showToast(t("down"));
    }
}

// ── Pill button in the sticky topbar ─────────────────────────────────────────

function renderButton() {
    const s = state;
    if (!s) return;

    if (!s.available) {
        removeButton(s);
        return;
    }
    if (!s.topbarEl || !s.topbarEl.isConnected) return;

    if (s.button && s.button.isConnected) {
        const label = s.button.querySelector(".booking-btn-label");
        if (label) label.textContent = t("button");
        s.button.setAttribute("aria-label", t("button"));
        return;
    }

    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "booking-btn";
    btn.className = "booking-btn";
    btn.setAttribute("aria-label", t("button"));
    btn.innerHTML = `
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
             stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="3" y="4" width="18" height="18" rx="2"/>
            <line x1="16" y1="2" x2="16" y2="6"/>
            <line x1="8" y1="2" x2="8" y2="6"/>
            <line x1="3" y1="10" x2="21" y2="10"/>
        </svg>
        <span class="booking-btn-label">${esc(t("button"))}</span>`;
    btn.addEventListener("click", () => openModal(s));

    const controls = s.topbarEl.querySelector(".topbar-controls");
    if (controls) {
        const anchor = controls.querySelector("#lang-btn");
        controls.insertBefore(btn, anchor || controls.firstChild);
    } else {
        s.topbarEl.appendChild(btn);
    }
    s.button = btn;
}

function removeButton(s) {
    if (!s || !s.button) return;
    s.button.remove();
    s.button = null;
}

// ── Network helpers ──────────────────────────────────────────────────────────

async function apiFetch(s, path, options = {}) {
    const headers = new Headers(options.headers || {});
    try {
        const token = await s.user.getIdToken();
        if (token) headers.set("Authorization", `Bearer ${token}`);
    } catch (_) { /* request goes out unauthenticated → handled as error */ }
    return fetch(BOOKING_API + path, { ...options, headers });
}

function isNetworkError(err) {
    if (!err) return false;
    if (err instanceof TypeError) return true; // fetch network failure
    return err.name === "TimeoutError" || err.name === "AbortError";
}

function showToast(message) {
    document.querySelectorAll(".booking-toast").forEach(el => el.remove());
    const toast = document.createElement("div");
    toast.className = "booking-toast";
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-live", "polite");
    toast.textContent = message;
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 5000);
}

function handleBackendDown(s) {
    if (s) {
        s.available = false;
        removeButton(s);
        if (s.modal) closeModal(s, true);
    }
    showToast(t("down"));
}

// ── Modal ────────────────────────────────────────────────────────────────────

function openModal(s) {
    if (!s || s.modal || !s.available) return;

    s.lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const backdrop = document.createElement("div");
    backdrop.className = "booking-backdrop";

    const card = document.createElement("div");
    card.className = "booking-card";
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");
    card.setAttribute("aria-labelledby", "booking-title");
    card.tabIndex = -1;
    card.innerHTML = buildModalHTML(s);

    backdrop.appendChild(card);
    document.body.appendChild(backdrop);
    document.body.classList.add("booking-open");

    s.modal = { backdrop, card, slots: [], selected: null, loadSeq: 0, submitting: false };

    s.modal.onKey = ev => onModalKey(s, ev);
    document.addEventListener("keydown", s.modal.onKey, true);
    backdrop.addEventListener("mousedown", ev => {
        if (ev.target === backdrop) closeModal(s, true);
    });

    wireModal(s);
    if (hasEmail(s.user)) {
        card.focus();
        loadSlots(s, ymd(new Date()));
    } else {
        const done = card.querySelector("#booking-done");
        if (done) done.focus();
        else card.focus();
    }
}

function closeModal(s, restoreFocus) {
    if (!s || !s.modal) return;
    const { backdrop, onKey } = s.modal;
    document.removeEventListener("keydown", onKey, true);
    if (backdrop.isConnected) backdrop.remove();
    s.modal = null;
    document.body.classList.remove("booking-open");
    if (restoreFocus) {
        const target = (s.button && s.button.isConnected)
            ? s.button
            : (s.lastFocus && s.lastFocus.isConnected ? s.lastFocus : null);
        if (target) {
            try { target.focus(); } catch (_) { /* ignore */ }
        }
    }
}

function onModalKey(s, ev) {
    const m = s.modal;
    if (!m) return;

    if (ev.key === "Escape") {
        ev.preventDefault();
        closeModal(s, true);
        return;
    }
    if (ev.key !== "Tab") return;

    const focusables = getFocusables(m.card);
    if (!focusables.length) {
        ev.preventDefault();
        m.card.focus();
        return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;

    if (ev.shiftKey) {
        if (active === first || active === m.card || !m.card.contains(active)) {
            ev.preventDefault();
            last.focus();
        }
    } else if (active === last || !m.card.contains(active)) {
        ev.preventDefault();
        first.focus();
    }
}

function getFocusables(root) {
    const selector = [
        "button:not([disabled]):not([hidden])",
        "input:not([disabled]):not([type=\"hidden\"])",
        "textarea:not([disabled])",
        "select:not([disabled])",
        "a[href]",
        "[tabindex]:not([tabindex=\"-1\"])",
    ].join(", ");
    return Array.from(root.querySelectorAll(selector)).filter(el => el.offsetParent !== null);
}

// ── Modal markup + wiring ────────────────────────────────────────────────────

function hasEmail(user) {
    return !!(user && String(user.email || "").trim());
}

function buildModalHTML(s) {
    const today = ymd(new Date());
    const { firstName, lastName } = splitDisplayName(s.user.displayName);
    const tz = userTimeZone();
    const userEmail = String(s.user.email || "").trim();
    const canBook = !!userEmail;

    return `
    <div class="booking-head">
        <h2 class="booking-title" id="booking-title">${esc(t("title"))}</h2>
        <button type="button" class="booking-close" id="booking-close" aria-label="${esc(t("close"))}">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
                 stroke-linecap="round" aria-hidden="true">
                <line x1="18" y1="6" x2="6" y2="18"/>
                <line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
        </button>
    </div>
    <form class="booking-form" id="booking-form" novalidate${canBook ? "" : " hidden"}>
        <div class="booking-field">
            <label class="booking-label" for="booking-first">${esc(t("firstName"))}</label>
            <input id="booking-first" class="booking-input" type="text" required autocomplete="given-name"
                   maxlength="60" value="${esc(firstName)}">
        </div>
        <div class="booking-field">
            <label class="booking-label" for="booking-last">${esc(t("lastName"))}</label>
            <input id="booking-last" class="booking-input" type="text" required autocomplete="family-name"
                   maxlength="60" value="${esc(lastName)}">
        </div>
        ${canBook ? `<div class="booking-field">
            <p class="booking-muted">${esc(t("confirmTo").replace("{email}", userEmail))}</p>
        </div>` : ""}
        <div class="booking-field">
            <label class="booking-label" for="booking-date">${esc(t("date"))}</label>
            <input id="booking-date" class="booking-input" type="date" min="${today}" value="${today}" required>
            <p class="booking-muted">${esc(t("timesShownIn"))} ${esc(tz)}</p>
        </div>
        <div class="booking-field">
            <span class="booking-label" id="booking-slots-label">${esc(t("slots"))}</span>
            <div class="booking-slots" id="booking-slots" role="group" aria-labelledby="booking-slots-label"></div>
            <p class="booking-slots-msg" id="booking-slots-msg" role="status" aria-live="polite"></p>
        </div>
        <button type="submit" class="booking-submit" id="booking-submit" disabled>${esc(t("submit"))}</button>
    </form>
    <div class="booking-status${canBook ? "" : " is-error"}" id="booking-status" role="status" aria-live="polite">${canBook ? "" : esc(t("noEmail"))}</div>
    <button type="button" class="booking-submit" id="booking-done"${canBook ? " hidden" : ""}>${esc(t("done"))}</button>`;
}

function wireModal(s) {
    const m = s.modal;
    const card = m.card;

    card.querySelector("#booking-close").addEventListener("click", () => closeModal(s, true));
    card.querySelector("#booking-done").addEventListener("click", () => closeModal(s, true));
    card.querySelector("#booking-form").addEventListener("submit", ev => handleSubmit(s, ev));

    ["#booking-first", "#booking-last"].forEach(sel => {
        const input = card.querySelector(sel);
        if (!input) return;
        input.addEventListener("input", () => {
            if (input.maxLength > 0 && input.value.length > input.maxLength) {
                input.value = input.value.slice(0, input.maxLength);
            }
            setStatus(s, "", "");
            updateSubmitState(s);
        });
    });

    const dateInput = card.querySelector("#booking-date");
    dateInput.addEventListener("change", () => {
        setStatus(s, "", "");
        if (!dateInput.value) {
            clearSlots(s, "");
            return;
        }
        loadSlots(s, dateInput.value);
    });

    updateSubmitState(s);
}

// Submit stays disabled until first name, last name and a time slot are set.
function canSubmit(s) {
    const m = s && s.modal;
    if (!m || m.submitting || !m.selected) return false;
    const first = m.card.querySelector("#booking-first");
    const last = m.card.querySelector("#booking-last");
    return !!((first ? first.value.trim() : "") && (last ? last.value.trim() : ""));
}

function updateSubmitState(s) {
    const m = s && s.modal;
    if (!m) return;
    const submitBtn = m.card.querySelector("#booking-submit");
    if (!submitBtn) return;
    submitBtn.disabled = !canSubmit(s);
}

function setStatus(s, text, cls) {
    const m = s && s.modal;
    if (!m) return;
    const el = m.card.querySelector("#booking-status");
    if (!el) return;
    el.textContent = text;
    el.className = "booking-status" + (cls ? " " + cls : "");
}

function setSlotsMessage(s, text, cls) {
    const m = s && s.modal;
    if (!m) return;
    const el = m.card.querySelector("#booking-slots-msg");
    if (!el) return;
    el.textContent = text;
    el.className = "booking-slots-msg" + (cls ? " " + cls : "");
}

// ── Slots (GET /slots) ───────────────────────────────────────────────────────

function clearSlots(s, message) {
    const m = s && s.modal;
    if (!m) return;
    m.slots = [];
    m.selected = null;
    const slotsEl = m.card.querySelector("#booking-slots");
    if (slotsEl) slotsEl.innerHTML = "";
    setSlotsMessage(s, message || "", "");
    updateSubmitState(s);
}

async function loadSlots(s, dateStr) {
    const m = s.modal;
    if (!m || !dateStr) return;

    const seq = ++m.loadSeq;
    m.slots = [];
    m.selected = null;

    const slotsEl = m.card.querySelector("#booking-slots");
    slotsEl.innerHTML =
        `<span class="booking-skel" aria-hidden="true"></span>` +
        `<span class="booking-skel" aria-hidden="true"></span>` +
        `<span class="booking-skel" aria-hidden="true"></span>`;
    setSlotsMessage(s, t("loadingSlots"), "");
    updateSubmitState(s);

    if (MOCK === "up") {
        await new Promise(resolve => setTimeout(resolve, 300));
        if (state !== s || s.modal !== m || seq !== m.loadSeq) return;
        applySlots(s, mockSlots(dateStr), dateStr);
        return;
    }

    let raw;
    try {
        const res = await apiFetch(
            s,
            `/slots?date=${encodeURIComponent(dateStr)}&tz=${encodeURIComponent(userTimeZone())}`,
            { signal: AbortSignal.timeout(REQUEST_TIMEOUT) }
        );
        if (res.status === 503) {
            handleBackendDown(s);
            return;
        }
        if (!res.ok) {
            console.warn("[booking] /slots returned HTTP", res.status);
            if (state === s && s.modal === m && seq === m.loadSeq) {
                clearSlots(s, "");
                setSlotsMessage(s, t("error"), "is-error");
            }
            return;
        }
        raw = await res.json();
    } catch (err) {
        if (state !== s || s.modal !== m || seq !== m.loadSeq) return;
        if (isNetworkError(err)) {
            handleBackendDown(s);
        } else {
            console.warn("[booking] /slots failed:", err && err.message ? err.message : err);
            clearSlots(s, "");
            setSlotsMessage(s, t("error"), "is-error");
        }
        return;
    }

    if (state !== s || s.modal !== m || seq !== m.loadSeq) return;

    // Response shape is not final yet – log the first real payload once.
    if (!slotsRawLogged) {
        console.log("[booking] /slots raw response:", raw);
        slotsRawLogged = true;
    }
    applySlots(s, raw, dateStr);
}

function applySlots(s, raw, dateStr) {
    const m = s && s.modal;
    if (!m) return;

    const slots = normalizeSlots(raw);
    m.slots = slots;
    m.selected = null;

    const slotsEl = m.card.querySelector("#booking-slots");
    if (!slotsEl) return;

    if (!slots.length) {
        slotsEl.innerHTML = "";
        setSlotsMessage(s, t("noSlots"), "");
        updateSubmitState(s);
        return;
    }

    setSlotsMessage(s, "", "");
    slotsEl.innerHTML = "";
    slots.forEach((slot, index) => {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "slot-chip";
        chip.dataset.index = String(index);
        chip.setAttribute("aria-pressed", "false");
        chip.textContent = slotLabel(slot, dateStr);
        chip.addEventListener("click", () => {
            m.selected = slot;
            slotsEl.querySelectorAll(".slot-chip").forEach(el => {
                el.setAttribute("aria-pressed", el === chip ? "true" : "false");
            });
            setStatus(s, "", "");
            updateSubmitState(s);
        });
        slotsEl.appendChild(chip);
    });
    updateSubmitState(s);
}

function slotLabel(slot, dateStr) {
    const locale = currentLang() === "de" ? "de-DE" : "en-GB";
    const timeFmt = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" });
    const dayFmt = new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit" });
    const start = new Date(slot.startMs);
    let label = timeFmt.format(start);
    if (slot.endMs != null) label += " – " + timeFmt.format(new Date(slot.endMs));
    if (dateStr && ymd(start) !== dateStr) label = dayFmt.format(start) + " " + label;
    return label;
}

// ── Slot parsing (be liberal – backend shape may still change) ───────────────

function toMillis(value) {
    if (value == null) return null;
    if (typeof value === "number") return value < 1e12 ? value * 1000 : value;
    if (typeof value === "string") {
        if (/^\d+$/.test(value)) return toMillis(Number(value));
        const parsed = Date.parse(value);
        return Number.isNaN(parsed) ? null : parsed;
    }
    if (typeof value === "object") {
        for (const key of ["timestamp", "unix", "time", "date", "value"]) {
            if (value[key] != null) return toMillis(value[key]);
        }
    }
    return null;
}

function extractSlotList(raw) {
    if (Array.isArray(raw)) return raw;
    if (!raw || typeof raw !== "object") return [];
    for (const key of ["slots", "data", "results", "items", "available"]) {
        const value = raw[key];
        if (Array.isArray(value)) return value;
        if (value && typeof value === "object") {
            const arrays = Object.values(value).filter(Array.isArray);
            if (arrays.length) return arrays.flat();
            for (const nested of Object.values(value)) {
                if (nested && typeof nested === "object") {
                    const deeper = Object.values(nested).find(Array.isArray);
                    if (deeper) return deeper;
                }
            }
        }
    }
    return [];
}

function normalizeSlots(raw) {
    const list = extractSlotList(raw);
    const out = [];
    for (const item of list) {
        if (item == null) continue;
        if (typeof item !== "object") {
            const ms = toMillis(item);
            if (ms != null) out.push({ startMs: ms, endMs: null, rawStart: item, rawEnd: null });
            continue;
        }
        const rawStart = item.start ?? item.from ?? item.begin ?? item.timestamp ?? null;
        const rawEnd = item.end ?? item.to ?? item.finish ?? null;
        const startMs = toMillis(rawStart);
        if (startMs == null) continue;
        out.push({ startMs, endMs: toMillis(rawEnd), rawStart, rawEnd });
    }
    out.sort((a, b) => a.startMs - b.startMs);
    return out.filter((slot, i, arr) => i === 0 || slot.startMs !== arr[i - 1].startMs);
}

// ── Mock data (?mock=1) – unix seconds, same shape the Worker returns ────────

function mockSlots(dateStr) {
    const [y, mo, d] = dateStr.split("-").map(Number);
    const mk = (h, min, durMin) => {
        const start = new Date(y, mo - 1, d, h, min, 0, 0);
        const end = new Date(start.getTime() + durMin * 60000);
        return {
            start: Math.floor(start.getTime() / 1000),
            end: Math.floor(end.getTime() / 1000),
        };
    };
    return { slots: [mk(9, 0, 30), mk(10, 30, 30), mk(14, 0, 45), mk(16, 15, 30)] };
}

// ── Booking (POST /book) ─────────────────────────────────────────────────────

async function handleSubmit(s, ev) {
    ev.preventDefault();
    const m = s.modal;
    if (!m || m.submitting) return;

    const card = m.card;
    const firstInput = card.querySelector("#booking-first");
    const lastInput = card.querySelector("#booking-last");
    const dateInput = card.querySelector("#booking-date");
    const submitBtn = card.querySelector("#booking-submit");

    const firstName = (firstInput ? firstInput.value : "").trim().slice(0, 60);
    const lastName = (lastInput ? lastInput.value : "").trim().slice(0, 60);
    const dateStr = dateInput ? dateInput.value : "";

    if (!firstName) {
        setStatus(s, t("missingFirstName"), "is-error");
        if (firstInput) firstInput.focus();
        return;
    }
    if (!lastName) {
        setStatus(s, t("missingLastName"), "is-error");
        if (lastInput) lastInput.focus();
        return;
    }
    if (!dateStr) {
        setStatus(s, t("missingDate"), "is-error");
        if (dateInput) dateInput.focus();
        return;
    }
    if (!m.selected) {
        setStatus(s, t("pickSlot"), "is-error");
        return;
    }

    // API contract: the Worker derives email + provider username server-side.
    // Only these four fields are sent; start/end are echoed exactly as /slots
    // returned them (unix seconds, ms or ISO string).
    const payload = {
        start: m.selected.rawStart ?? m.selected.startMs,
        end: m.selected.rawEnd ?? m.selected.endMs ?? undefined,
        timeZone: userTimeZone(),
        firstName,
        lastName,
    };

    m.submitting = true;
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = t("submitting");
    }
    setStatus(s, "", "");

    let outcome = "error"; // ok | rejected | down | error
    try {
        if (MOCK === "up") {
            await new Promise(resolve => setTimeout(resolve, 400));
            outcome = "ok";
        } else {
            const res = await apiFetch(s, "/book", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
                signal: AbortSignal.timeout(REQUEST_TIMEOUT),
            });
            const raw = await res.json().catch(() => null);
            if (!bookRawLogged) {
                console.log("[booking] /book raw response (HTTP " + res.status + "):", raw);
                bookRawLogged = true;
            }
            if (res.ok) outcome = "ok";
            else if (res.status === 503) outcome = "down";
            else if (res.status === 422 && raw && raw.error === "no_email") outcome = "noemail";
            else if ([400, 409, 422, 423].includes(res.status)) outcome = "rejected";
            else outcome = "error";
        }
    } catch (err) {
        if (isNetworkError(err)) {
            outcome = "down";
        } else {
            console.warn("[booking] /book failed:", err && err.message ? err.message : err);
            outcome = "error";
        }
    }

    m.submitting = false;
    if (state !== s || s.modal !== m) return; // modal closed meanwhile

    if (outcome === "down") {
        handleBackendDown(s);
        return;
    }
    if (outcome === "noemail") {
        showNoEmail(s);
        return;
    }
    if (outcome === "rejected") {
        if (submitBtn) submitBtn.textContent = t("submit");
        setStatus(s, t("rejected"), "is-error");
        loadSlots(s, dateStr); // slot was taken → reload the day
        return;
    }
    if (outcome === "error") {
        if (submitBtn) submitBtn.textContent = t("submit");
        updateSubmitState(s);
        setStatus(s, t("error"), "is-error");
        return;
    }
    showSuccess(s);
}

function longDate(ms) {
    const locale = currentLang() === "de" ? "de-DE" : "en-GB";
    return new Intl.DateTimeFormat(locale, {
        weekday: "long", day: "numeric", month: "long", year: "numeric",
    }).format(new Date(ms));
}

function showSuccess(s) {
    const m = s && s.modal;
    if (!m) return;

    const form = m.card.querySelector("#booking-form");
    const statusEl = m.card.querySelector("#booking-status");
    const done = m.card.querySelector("#booking-done");
    const titleEl = m.card.querySelector("#booking-title");

    if (form) form.hidden = true;
    if (titleEl) titleEl.textContent = t("successTitle");

    const email = String(s.user.email || "").trim();
    const slot = m.selected;
    const tz = userTimeZone();

    const summaryHTML = slot && slot.startMs != null ? `
        <div class="booking-summary">
            <svg class="booking-summary-icon" width="16" height="16" viewBox="0 0 24 24" fill="none"
                 stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <rect x="3" y="4" width="18" height="18" rx="2"/>
                <line x1="16" y1="2" x2="16" y2="6"/>
                <line x1="8" y1="2" x2="8" y2="6"/>
                <line x1="3" y1="10" x2="21" y2="10"/>
            </svg>
            <div class="booking-summary-body">
                <div class="booking-summary-date">${esc(longDate(slot.startMs))}</div>
                <div class="booking-summary-time">${esc(slotLabel(slot, "") + " · " + tz)}</div>
            </div>
        </div>` : "";

    const textHTML = esc(t("successText")).replace("{email}", `<b>${esc(email)}</b>`);

    if (statusEl) {
        statusEl.className = "booking-status booking-success";
        statusEl.innerHTML = `
            <div class="booking-success-badge" aria-hidden="true">
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
                     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <rect x="2" y="4" width="20" height="16" rx="2"/>
                    <polyline points="22,6 12,13 2,6"/>
                    <polyline points="12.5,17 14.7,19.2 19.2,14.7"/>
                </svg>
            </div>
            <h3 class="booking-success-heading">${esc(t("successHeading"))}</h3>
            ${summaryHTML}
            <p class="booking-success-text">${textHTML}</p>
            <p class="booking-success-hint">${esc(t("successHint"))}</p>
            <a class="booking-submit booking-mail-link" id="booking-mail-link" href="${esc(mailLink(email))}"
               target="_blank" rel="noopener noreferrer">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
                     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <rect x="2" y="4" width="20" height="16" rx="2"/>
                    <polyline points="22,6 12,13 2,6"/>
                </svg>
                ${esc(t("openMail"))}
            </a>`;
    }

    if (done) {
        done.hidden = false;
        done.classList.add("is-secondary");
    }

    const mailEl = m.card.querySelector("#booking-mail-link");
    if (mailEl) mailEl.focus();
    else if (done) done.focus();
}

// Worker answered 422 {error:"no_email"}: same message as a missing account email.
function showNoEmail(s) {
    const m = s && s.modal;
    if (!m) return;
    const form = m.card.querySelector("#booking-form");
    const done = m.card.querySelector("#booking-done");
    if (form) form.hidden = true;
    if (done) {
        done.hidden = false;
        done.focus();
    }
    setStatus(s, t("noEmail"), "is-error");
}
