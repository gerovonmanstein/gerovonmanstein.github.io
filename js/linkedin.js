// ─────────────────────────────────────────────────────────────────────────────
// linkedin.js  –  LinkedIn "Member Data Portability API" snapshot (career + posts)
// fetchLinkedIn(user) never throws (returns null on failure); pure helpers merge
// the snapshot into the CV and render the posts carousel.
// ─────────────────────────────────────────────────────────────────────────────

import { BOOKING_API } from "./config.js";

const LINKEDIN_TIMEOUT = 10000;

// Mock mode: ?mock=1 → fake snapshot, ?mock=down → request fails (null).
const MOCK = (() => {
    const raw = new URLSearchParams(location.search).get("mock");
    return raw === "1" ? "up" : raw === "down" ? "down" : null;
})();

// Detail pages on the LinkedIn profile for each career item kind.
const DETAIL_PATHS = {
    work: "experience",
    education: "education",
    volunteering: "volunteering-experiences",
    certification: "certifications",
};

const STRINGS = {
    en: {
        posts: "Posts",
        openOnLinkedIn: "Open on LinkedIn",
        presence: "Present",
        previous: "Previous posts",
        next: "Next posts",
        linkedin: "LinkedIn",
    },
    de: {
        posts: "Beiträge",
        openOnLinkedIn: "Auf LinkedIn öffnen",
        presence: "heute",
        previous: "Vorherige Beiträge",
        next: "Nächste Beiträge",
        linkedin: "LinkedIn",
    },
};

function dict(lang) {
    return STRINGS[lang] || STRINGS.en;
}

function esc(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;").replace(/</g, "&lt;")
        .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// ── Fetch ─────────────────────────────────────────────────────────────────────

export async function fetchLinkedIn(user) {
    try {
        if (!user || typeof user.getIdToken !== "function") return null;

        if (MOCK === "up") {
            await new Promise(resolve => setTimeout(resolve, 300));
            return mockData();
        }
        if (MOCK === "down") {
            await new Promise(resolve => setTimeout(resolve, 120));
            return null;
        }

        const token = await user.getIdToken();
        const res = await fetch(BOOKING_API + "/linkedin", {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
            signal: AbortSignal.timeout(LINKEDIN_TIMEOUT),
        });
        if (!res.ok) {
            console.warn("[linkedin] HTTP", res.status);
            return null;
        }
        const data = await res.json();
        if (!data || typeof data !== "object") return null;
        return normalizeEnvelope(data);
    } catch (err) {
        console.warn("[linkedin] request failed:", err && err.message ? err.message : err);
        return null;
    }
}

function asGroup(group) {
    return {
        syncedAt: group && group.syncedAt != null ? group.syncedAt : null,
        items: group && Array.isArray(group.items) ? group.items : [],
    };
}

function normalizeEnvelope(data) {
    // ok === false still carries usable (cached) items with the real sync time.
    return {
        ok: data.ok !== false,
        posts: asGroup(data.posts),
        career: asGroup(data.career),
    };
}

// ── Dates & formatting ────────────────────────────────────────────────────────

const MONTHS = {
    jan: 1, january: 1, januar: 1, jän: 1,
    feb: 2, february: 2, februar: 2,
    mar: 3, march: 3, mär: 3, märz: 3,
    apr: 4, april: 4,
    may: 5, mai: 5,
    jun: 6, june: 6, juni: 6,
    jul: 7, july: 7, juli: 7,
    aug: 8, august: 8,
    sep: 9, sept: 9, september: 9,
    oct: 10, okt: 10, october: 10, oktober: 10,
    nov: 11, november: 11,
    dec: 12, dez: 12, december: 12, dezember: 12,
};

function toDate(value) {
    if (value == null) return null;
    if (typeof value === "number") return new Date(value < 1e12 ? value * 1000 : value);
    if (typeof value === "string") {
        const s = value.trim();
        if (!s) return null;
        if (/^\d+$/.test(s)) return toDate(Number(s));
        const ms = Date.parse(s);
        return Number.isNaN(ms) ? null : new Date(ms);
    }
    if (typeof value === "object" && value.seconds != null) return new Date(value.seconds * 1000);
    return null;
}

// "dd.mm.yy - HH:mm" in the visitor's local time zone.
export function formatSyncStamp(value) {
    const d = toDate(value);
    if (!d) return "";
    const p = n => String(n).padStart(2, "0");
    return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${String(d.getFullYear()).slice(-2)} - ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function parseYm(value) {
    const m = /^(\d{4})-(\d{1,2})/.exec(String(value || "").trim());
    if (!m) return null;
    const month = Number(m[2]);
    if (month < 1 || month > 12) return null;
    return { y: Number(m[1]), m: month };
}

function formatYm(value, lang) {
    if (value == null || value === "") return "";
    const p = parseYm(value);
    if (!p) return String(value);
    const locale = lang === "de" ? "de-DE" : "en-GB";
    return new Intl.DateTimeFormat(locale, { month: "short", year: "numeric" })
        .format(new Date(p.y, p.m - 1, 1));
}

function formatRange(start, end, lang) {
    const from = formatYm(start, lang);
    const to = end == null || end === "" ? dict(lang).presence : formatYm(end, lang);
    return [from, to].filter(Boolean).join(" – ");
}

function formatIssued(value, lang) {
    if (value == null || value === "") return "";
    if (/^\d{4}$/.test(String(value).trim())) return String(value).trim();
    return formatYm(value, lang);
}

// Sort key (YYYYMM-like) parsed from a human date string such as
// "Oct 2023 – Present", "Okt. 2023 – heute", "2024 – 2026" or "Jul 2026".
function keyFromText(text) {
    const s = String(text || "");
    const yearMatch = /(\d{4})/.exec(s);
    if (!yearMatch) return null;
    const year = Number(yearMatch[1]);
    const before = s.slice(0, yearMatch.index).toLowerCase().replace(/[^a-zäöüß]+/g, " ").trim();
    let month = 0;
    for (const token of before.split(/\s+/)) {
        if (MONTHS[token]) month = MONTHS[token];
    }
    return year * 100 + month;
}

function keyFromYm(value) {
    const p = parseYm(value);
    return p ? p.y * 100 + p.m : null;
}

function pick(value, lang) {
    if (value == null) return "";
    if (typeof value === "string") return value;
    return value[lang] || value.en || "";
}

function sortItems(list) {
    return list.sort((a, b) => {
        const ap = a.__present ? 1 : 0;
        const bp = b.__present ? 1 : 0;
        if (ap !== bp) return bp - ap; // ongoing items first
        const ak = a.__key == null ? -1 : a.__key;
        const bk = b.__key == null ? -1 : b.__key;
        return bk - ak;
    });
}

// ── Provenance badge for LinkedIn-sourced entries ("in" circle) ───────────────

export function linkedInProfileBase(cv) {
    const raw = cv && typeof cv.linkedin === "string" ? cv.linkedin.trim() : "";
    return raw ? raw.replace(/\/+$/, "") : "";
}

function tagLabel(syncedAt, lang) {
    const stamp = formatSyncStamp(syncedAt);
    const name = dict(lang).linkedin;
    return stamp ? `${name} (${stamp})` : name;
}

// Small "in" circle (white on blue); the full sync stamp lives in title/aria-label.
function linkedInBadge(base, path, syncedAt, lang) {
    const full = tagLabel(syncedAt, lang);
    const inner = `<span aria-hidden="true">in</span>`;
    if (base && path) {
        return `<a class="prov-badge li-badge" href="${esc(base + "/details/" + path + "/")}" target="_blank" rel="noopener noreferrer"`
            + ` title="${esc(full)}" aria-label="${esc(full + " – " + dict(lang).openOnLinkedIn)}">${inner}</a>`;
    }
    return `<span class="prov-badge li-badge" role="img" title="${esc(full)}" aria-label="${esc(full)}">${inner}</span>`;
}

// ── Duplicate detection: Firestore entry that LinkedIn now also provides ─────

const STOPWORDS = new Set([
    "the", "and", "for", "of", "in", "at", "to", "with", "a", "an", "on", "by", "from",
    "der", "die", "das", "und", "fur", "für", "von", "am", "im", "zu", "den", "dem", "des",
]);

function normText(value) {
    return String(value || "")
        .toLowerCase()
        .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .replace(/ß/g, "ss")
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
}

function words(value) {
    return normText(value).split(/\s+/)
        .filter(w => w.length >= 2 && !STOPWORDS.has(w))
        .map(w => (w.length > 4 && w.endsWith("s") ? w.slice(0, -1) : w));
}

function overlap(a, b) {
    const A = new Set(a), B = new Set(b);
    let inter = 0;
    for (const w of A) if (B.has(w)) inter++;
    return { inter, min: Math.min(A.size, B.size), max: Math.max(A.size, B.size) };
}

function textOf(value) {
    if (value == null) return "";
    if (typeof value === "string") return value;
    return value.en || value.de || "";
}

function primaryOrg(value) {
    return textOf(value).split("·")[0].replace(/\([^)]*\)/g, " ");
}

function orgSimilar(a, b) {
    const na = normText(primaryOrg(a)), nb = normText(primaryOrg(b));
    if (!na || !nb) return false;
    if (na.includes(nb) || nb.includes(na)) return true;
    const r = overlap(words(primaryOrg(a)), words(primaryOrg(b)));
    return r.inter > 0 && r.inter / r.min >= 0.5;
}

function matchInfo(title, org, key) {
    return {
        title: textOf(title),
        org: textOf(org),
        year: key != null ? Math.floor(key / 100) : null,
    };
}

// True when the Firestore entry is the same item the LinkedIn snapshot carries.
function isDuplicateEntry(fs, li) {
    const ta = normText(fs.title), tb = normText(li.title);
    const r = overlap(words(fs.title), words(li.title));
    const tStrong = (ta !== "" && ta === tb) ||
        (r.inter > 0 && (r.inter / r.max >= 0.75 || (r.inter === r.min && r.max <= r.min + 2)));
    if (tStrong) return true;
    const oMatch = orgSimilar(fs.org, li.org);
    if (oMatch && r.inter > 0 && r.inter === r.min) return true;
    if (oMatch && r.inter > 0 && fs.year != null && li.year != null && fs.year === li.year) return true;
    return false;
}

// ── Merge LinkedIn career items into the Firestore CV sections ───────────────

export function mergeLinkedInIntoCV(cv, li, lang = "en") {
    const base = linkedInProfileBase(cv);
    const career = li && li.career ? li.career : { syncedAt: null, items: [] };
    const syncedAt = career.syncedAt;
    const items = Array.isArray(career.items) ? career.items : [];

    // LinkedIn entries (text shown as is – no translation) with their "in" badge.
    const linked = { work: [], education: [], volunteering: [], awards: [] };
    const linkedInfo = { work: [], education: [], volunteering: [], awards: [] };

    for (const it of items) {
        if (!it || typeof it !== "object") continue;
        if (it.kind === "work") {
            const key = keyFromYm(it.start);
            linked.work.push({
                color: "blue",
                title: it.title || "",
                org: [it.org, it.location].filter(Boolean).join(" · "),
                date: formatRange(it.start, it.end, lang),
                desc: it.description || "",
                tags: [],
                badgeHTML: linkedInBadge(base, DETAIL_PATHS.work, syncedAt, lang),
                __key: key,
                __present: it.end == null || it.end === "",
            });
            linkedInfo.work.push(matchInfo(it.title, it.org, key));
        } else if (it.kind === "education") {
            const key = keyFromYm(it.start);
            const title = [it.degree, it.field].filter(Boolean).join(" – ") || it.school || "";
            linked.education.push({
                color: "blue",
                title,
                org: it.school || "",
                date: formatRange(it.start, it.end, lang),
                desc: it.description || "",
                tags: [],
                badgeHTML: linkedInBadge(base, DETAIL_PATHS.education, syncedAt, lang),
                __key: key,
                __present: it.end == null || it.end === "",
            });
            linkedInfo.education.push(matchInfo(title, it.school, key));
        } else if (it.kind === "volunteering") {
            const key = keyFromYm(it.start);
            linked.volunteering.push({
                color: "purple",
                title: it.role || "",
                org: it.org || "",
                date: formatRange(it.start, it.end, lang),
                desc: it.description || "",
                tags: [],
                badgeHTML: linkedInBadge(base, DETAIL_PATHS.volunteering, syncedAt, lang),
                __key: key,
                __present: it.end == null || it.end === "",
            });
            linkedInfo.volunteering.push(matchInfo(it.role, it.org, key));
        } else if (it.kind === "certification") {
            const key = keyFromYm(it.issued) != null ? keyFromYm(it.issued) : keyFromText(String(it.issued || ""));
            const issuedText = formatIssued(it.issued, lang);
            linked.awards.push({
                title: it.name || "",
                org: [it.issuer, issuedText].filter(Boolean).join(" · "),
                badgeHTML: linkedInBadge(base, DETAIL_PATHS.certification, syncedAt, lang),
                __key: key,
                __present: false,
            });
            linkedInfo.awards.push(matchInfo(it.name, it.issuer, key));
        }
    }

    // Firestore entries; a copy that LinkedIn already carries is dropped.
    const out = { work: [], education: [], volunteering: [], awards: [], posts: [] };

    const fsWork = [];
    for (const item of cv.work || []) {
        const dateText = pick(item.date, lang);
        const key = keyFromText(dateText);
        if (linkedInfo.work.some(info => isDuplicateEntry(matchInfo(item.title, item.org, key), info))) continue;
        fsWork.push({ ...item, __key: key, __present: /present|heute|current|now/i.test(dateText) });
    }
    const fsEducation = [];
    for (const item of cv.education || []) {
        const dateText = pick(item.date, lang);
        const key = keyFromText(dateText);
        if (linkedInfo.education.some(info => isDuplicateEntry(matchInfo(item.title, item.org, key), info))) continue;
        fsEducation.push({ ...item, __key: key, __present: /present|heute|current|now/i.test(dateText) });
    }
    const fsVolunteering = [];
    for (const item of cv.volunteering || []) {
        const dateText = pick(item.date, lang);
        const key = keyFromText(dateText);
        if (linkedInfo.volunteering.some(info => isDuplicateEntry(matchInfo(item.title, item.org, key), info))) continue;
        fsVolunteering.push({ ...item, __key: key, __present: /present|heute|current|now/i.test(dateText) });
    }
    const fsAwards = [];
    for (const award of cv.awards || []) {
        const key = keyFromText(pick(award.org, lang) + " " + pick(award.title, lang));
        const info = matchInfo(award.title, award.org, keyFromText(pick(award.org, "en")));
        if (linkedInfo.awards.some(liInfo => isDuplicateEntry(info, liInfo))) continue;
        fsAwards.push({ ...award, __key: key, __present: false });
    }

    out.work = sortItems([...linked.work, ...fsWork]);
    out.education = sortItems([...linked.education, ...fsEducation]);
    out.volunteering = sortItems([...linked.volunteering, ...fsVolunteering]);
    out.awards = sortItems([...linked.awards, ...fsAwards]);
    out.posts = li && li.posts && Array.isArray(li.posts.items) ? li.posts.items : [];
    return out;
}

// ── Posts carousel ────────────────────────────────────────────────────────────

function formatPostDate(value, locale) {
    const d = toDate(value);
    if (d) {
        try {
            return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" }).format(d);
        } catch (_) { /* fall through to raw value */ }
    }
    const raw = value == null ? "" : String(value).trim();
    return raw.length > 24 ? "" : raw;
}

function linkHost(url) {
    try {
        return new URL(String(url)).hostname.replace(/^www\./i, "");
    } catch (_) {
        return "";
    }
}

function postCardHTML(post, badgeHTML, locale) {
    const imageHTML = post.imageUrl
        ? `<div class="post-media"><img src="${esc(post.imageUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer"></div>`
        : "";
    const dateText = formatPostDate(post.date, locale);
    const text = String(post.text || "").trim();
    const host = post.linkUrl ? linkHost(post.linkUrl) : "";
    return `<a class="post-card" href="${esc(post.url)}" target="_blank" rel="noopener noreferrer">
        ${imageHTML}
        <div class="post-body">
            ${dateText ? `<time class="post-date">${esc(dateText)}</time>` : ""}
            ${text ? `<p class="post-text">${esc(text)}</p>` : ""}
            ${host ? `<span class="post-link">${esc(host)}</span>` : ""}
            <div class="post-foot">${badgeHTML}</div>
        </div>
    </a>`;
}

export function renderPostsSection(li, lang = "en") {
    const posts = li && li.posts ? li.posts : null;
    const items = posts && Array.isArray(posts.items) ? posts.items.filter(p => p && p.url) : [];
    if (!items.length) return "";

    const strings = dict(lang);
    const locale = lang === "de" ? "de-DE" : "en-GB";
    const badgeHTML = linkedInBadge("", "", posts.syncedAt, lang);
    const label = esc(strings.posts);
    const cards = items.map(p => postCardHTML(p, badgeHTML, locale)).join("");

    return `
    <section class="posts-section" id="posts-section" data-section="posts" aria-labelledby="posts-title">
        <div class="posts-head">
            <h2 class="block-title" id="posts-title">${label}</h2>
            <span class="posts-sync">${badgeHTML}</span>
        </div>
        <div class="posts-rail">
            <button type="button" class="posts-nav posts-prev" aria-label="${esc(strings.previous)}">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
                     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>
            </button>
            <div class="posts-track" id="posts-track" role="region" aria-roledescription="carousel"
                 aria-label="${label}" tabindex="0">
                ${cards}
            </div>
            <button type="button" class="posts-nav posts-next" aria-label="${esc(strings.next)}">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
                     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
            </button>
        </div>
    </section>`;
}

export function renderPostsSkeleton(lang = "en") {
    const label = esc(dict(lang).posts);
    const card = `
            <div class="post-card post-card-skel" aria-hidden="true">
                <div class="post-skel-media"></div>
                <div class="post-body">
                    <div class="post-skel-line is-short"></div>
                    <div class="post-skel-line is-long"></div>
                    <div class="post-skel-line is-mid"></div>
                </div>
            </div>`;
    return `
    <section class="posts-section posts-loading" id="posts-section" data-section="posts" aria-busy="true" aria-labelledby="posts-title">
        <div class="posts-head">
            <h2 class="block-title" id="posts-title">${label}</h2>
        </div>
        <div class="posts-track posts-skel-track" aria-hidden="true">${card.repeat(3)}
        </div>
    </section>`;
}

// ── Carousel behaviour (nav, keys, drag, image fallback) ─────────────────────

function prefersReducedMotion() {
    try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; }
    catch (_) { return false; }
}

export function wirePosts(root = document) {
    const section = root.querySelector ? root.querySelector("#posts-section") : null;
    if (!section) return;
    const track = section.querySelector("#posts-track");
    if (!track || track.dataset.wired === "1") return;
    track.dataset.wired = "1";

    // Images: drop the media block gracefully when a picture fails to load.
    track.querySelectorAll(".post-media img").forEach(img => {
        const drop = () => {
            const media = img.closest(".post-media");
            if (media) media.remove();
        };
        if (img.complete && img.naturalWidth === 0) drop();
        else img.addEventListener("error", drop, { once: true });
    });

    const prev = section.querySelector(".posts-prev");
    const next = section.querySelector(".posts-next");
    const step = () => {
        const card = track.querySelector(".post-card");
        return card ? card.getBoundingClientRect().width + 16 : 316;
    };
    const updateNav = () => {
        const max = track.scrollWidth - track.clientWidth;
        if (prev) prev.disabled = track.scrollLeft <= 2;
        if (next) next.disabled = track.scrollLeft >= max - 2;
    };
    const scrollByDir = dir => {
        track.scrollBy({ left: dir * step(), behavior: prefersReducedMotion() ? "auto" : "smooth" });
    };

    if (prev) prev.addEventListener("click", () => scrollByDir(-1));
    if (next) next.addEventListener("click", () => scrollByDir(1));
    track.addEventListener("scroll", () => {
        if (typeof window.requestAnimationFrame === "function") window.requestAnimationFrame(updateNav);
        else updateNav();
    }, { passive: true });
    updateNav();

    // Arrow keys while the track has focus.
    track.addEventListener("keydown", ev => {
        if (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight") return;
        ev.preventDefault();
        scrollByDir(ev.key === "ArrowLeft" ? -1 : 1);
    });

    // Mouse drag-to-scroll (touch devices keep native scrolling).
    let dragging = false, moved = false, startX = 0, startScroll = 0, pointerId = null;
    track.addEventListener("dragstart", ev => ev.preventDefault());
    track.addEventListener("pointerdown", ev => {
        if (ev.pointerType !== "mouse" || ev.button !== 0) return;
        dragging = true;
        moved = false;
        startX = ev.clientX;
        startScroll = track.scrollLeft;
        pointerId = ev.pointerId;
        track.classList.add("is-dragging");
        track.style.scrollSnapType = "none";
    });
    track.addEventListener("pointermove", ev => {
        if (!dragging || ev.pointerId !== pointerId) return;
        const dx = ev.clientX - startX;
        if (!moved && Math.abs(dx) > 5) moved = true;
        if (moved) track.scrollLeft = startScroll - dx;
    });
    const endDrag = ev => {
        if (!dragging) return;
        if (ev && ev.pointerId != null && ev.pointerId !== pointerId) return;
        dragging = false;
        pointerId = null;
        track.classList.remove("is-dragging");
        track.style.scrollSnapType = "";
    };
    track.addEventListener("pointerup", endDrag);
    track.addEventListener("pointercancel", endDrag);
    track.addEventListener("pointerleave", endDrag);
    // A drag must not trigger the card link.
    track.addEventListener("click", ev => {
        if (moved) {
            ev.preventDefault();
            ev.stopPropagation();
            moved = false;
        }
    }, true);
}

// ── Mock snapshot (?mock=1) – synthetic placeholder data only ─────────────────

function mockImage(label) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="375">` +
        `<rect width="600" height="375" fill="#dfe4ea"/>` +
        `<text x="50%" y="50%" text-anchor="middle" fill="#5b6673" font-family="sans-serif" font-size="28">${label}</text>` +
        `</svg>`;
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

function mockData() {
    const syncedAt = Math.floor(Date.now() / 1000);
    const dates = ["2026-12-01", "2026-11-18", "2026-11-02", "2026-10-21", "2026-10-05", "2026-09-14"];
    const posts = dates.map((date, i) => {
        const n = i + 1;
        return {
            kind: "post",
            url: "https://example.social/posts/" + n,
            text: "Sample post #" + n + " – placeholder text used to test the posts carousel layout without real content.",
            date,
            imageUrl: n === 2 ? null : mockImage("Sample " + n),
            linkUrl: n === 3 ? "https://example.org/article" : null,
        };
    });
    return {
        ok: true,
        posts: { syncedAt, items: posts },
        career: {
            syncedAt,
            items: [
                { kind: "work", title: "Sample Role A", org: "Example Org", location: "Remote", start: "2024-01", end: null, description: "Placeholder description for the current role." },
                { kind: "work", title: "Sample Role B", org: "Example Org", location: "Example City", start: "2022-06", end: "2023-12", description: "Placeholder description for an earlier role." },
                { kind: "education", school: "Example University", degree: "B.Sc.", field: "Example Field", start: "2019-10", end: "2023-09", description: "" },
                { kind: "volunteering", role: "Sample Volunteer Role", org: "Example Association", start: "2021-01", end: null, description: "Placeholder volunteering description." },
                { kind: "certification", name: "Sample Certificate", issuer: "Example Institute", issued: "2023-05" },
            ],
        },
    };
}