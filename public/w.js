/* waterline visits dccd18660702cbf4. Made by scripts/build-w.mjs: don't edit. */
/* eslint-disable */
(function () {
"use strict";
const client = (function () {
const VISIT_GAP_MS = 30 * 60 * 1000;
const LINK_LABELS = ["source", "medium", "campaign", "content"];
const REMOVED = "[removed]";
function nextVisit(stored, now, tag, mint) {
if (!stored)
return { stored: { visitor: mint("v"), visit: mint("s"), last: now, tag }, isNew: true };
const tooLong = now - stored.last > VISIT_GAP_MS;
const otherLink = tag !== null && tag !== stored.tag;
if (tooLong || otherLink) {
return { stored: { visitor: stored.visitor, visit: mint("s"), last: now, tag }, isNew: true };
}
return { stored: { visitor: stored.visitor, visit: stored.visit, last: now, tag: stored.tag }, isNew: false };
}
function pageHit(input) {
const page = webAddress(input.url);
return {
path: page ? cleanPath(page.pathname) : "/",
title: input.title,
link: page ? readLabels((label) => page.searchParams.get("utm_" + label)) : null,
from: cameFrom(input.referrer, page),
};
}
function cameFrom(referrer, page) {
const previous = webAddress(referrer);
if (!previous)
return null;
const host = bareHost(previous.hostname);
return page && host === bareHost(page.hostname) ? null : host;
}
function readLabels(read) {
const link = {};
LINK_LABELS.forEach((label) => {
const value = read(label);
if (isUsableLabel(value))
link[label] = value;
});
return Object.keys(link).length > 0 ? link : null;
}
function isUsableLabel(value) {
return typeof value === "string" && value.trim() !== "" && !holdsAt(value);
}
function cleanPath(path) {
return path
.split(/[?#]/)[0]
.split("/")
.map((part) => (isPrivate(part) ? REMOVED : part))
.join("/");
}
function isPrivate(part) {
const text = decoded(part);
if (holdsAt(text))
return true;
if (isHexId(text))
return false;
return hasPhoneNumber(text);
}
function holdsAt(text) {
return /@|%40/i.test(text);
}
function isHexId(text) {
return /^[0-9a-f]{32}$/i.test(text.replace(/-/g, ""));
}
function hasPhoneNumber(text) {
const withoutDates = text.replace(/(^|\D)(?:19|20)\d\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?!\d)/g, "$1x");
return /\d{10}/.test(withoutDates.replace(/[\s.+()[\]{}\-\u2010-\u2015]/g, ""));
}
function decoded(part) {
const text = attempt(() => decodeURIComponent(part));
return text === null ? part : text;
}
function webAddress(text) {
const url = attempt(() => new URL(text));
return url && /^https?:$/.test(url.protocol) ? url : null;
}
function bareHost(host) {
return host.toLowerCase().replace(/^www\./, "");
}
function attempt(make) {
try {
return make();
}
catch (_error) {
return null;
}
}
function consentMode(input) {
if (input.signal)
return "off";
const country = placeCode(input.country);
const region = placeCode(input.region);
if (country === "US")
return "notice";
if (country === "CA" && region !== "" && region !== "QC")
return "notice";
return "ask";
}
function placeCode(code) {
return (code || "").trim().toUpperCase();
}
return { LINK_LABELS, nextVisit, pageHit, readLabels, cleanPath, isHexId, webAddress, bareHost, consentMode };
})();
const { consentMode, nextVisit, pageHit } = client;
const VISIT_KEY = "w_visit";
const ANSWER_KEY = "w_answer";
const TITLE_WAIT_MS = 200;
const MAX_CHARS = { path: 200, title: 120, label: 100 };
const TAP_NAMES = ["call", "email", "booking", "chat_open", "step", "guide"];
function start(win, doc, script) {
const siteId = script ? script.getAttribute("data-site") : null;
if (win.waterline || !script || !siteId)
return;
const server = new URL(script.src).origin;
let isOn = false;
let current = null;
let path = "";
let visibleSince = null;
let unsentMs = 0;
let waitingPage = null;
let closeBar = () => undefined;
let arrived = Promise.resolve();
win.waterline = { visitId: () => (isAllowed() && current ? current.visit : null), stop: safely(sayNo) };
safely(askMode)();
function isAllowed() {
if (isOn && readAnswer() === "no")
isOn = false;
return isOn;
}
function askMode() {
const signal = win.navigator.globalPrivacyControl === true;
if (consentMode({ country: null, region: null, signal }) === "off")
return;
if (readAnswer() === "no")
return forgetVisitor();
win.fetch(server + "/api/visit/notice?site=" + encodeURIComponent(siteId), { credentials: "omit", referrerPolicy: "no-referrer" })
.then((answer) => answer.json())
.then(safely((said) => decide(said.mode)))
.catch(nothing);
}
function decide(mode) {
const answer = readAnswer();
if (answer === "no")
return;
if (mode === "notice") {
begin();
if (answer === null) {
showBar({
text: "This site remembers the pages you read, to see what helps. If you contact us, we see them with your message.",
yes: "OK",
onYes: () => saveAnswer("ok"),
});
}
}
else if (mode === "ask") {
if (answer === "yes")
return begin();
showBar({
text: "Can this site remember the pages you read, to see what helps? If you contact us, we would see them with your message.",
yes: "Yes",
onYes: () => {
saveAnswer("yes");
begin();
},
});
}
}
function sayNo() {
saveAnswer("no");
closeBar();
isOn = false;
if (waitingPage !== null)
win.clearTimeout(waitingPage);
fillVisitIds("");
forgetVisitor();
}
function forgetVisitor() {
const known = readVisit() || current;
current = null;
if (!known)
return;
arrived.then(() => win.fetch(server + "/api/visit", {
method: "DELETE", credentials: "omit", referrerPolicy: "no-referrer",
body: JSON.stringify({ siteId, visitor: known.visitor }),
})).then(safely(() => win.localStorage.removeItem(VISIT_KEY))).catch(nothing);
}
function readAnswer() {
return win.localStorage.getItem(ANSWER_KEY);
}
function saveAnswer(answer) {
win.localStorage.setItem(ANSWER_KEY, answer);
}
function readVisit() {
try {
const known = JSON.parse(win.localStorage.getItem(VISIT_KEY) || "null");
const isWhole = known && /^v_[a-z0-9]{16,32}$/.test(known.visitor) && /^s_[a-z0-9]{16,32}$/.test(known.visit) && typeof known.last === "number";
return isWhole ? known : null;
}
catch (_error) {
return null;
}
}
function saveVisit(visit) {
win.localStorage.setItem(VISIT_KEY, JSON.stringify(visit));
}
function keepAlive() {
if (!current)
return;
current.last = Date.now();
const known = readVisit();
if (known && known.visit === current.visit)
saveVisit(current);
}
function mint(prefix) {
const letters = "abcdefghijklmnopqrstuvwxyz0123456789";
return prefix + "_" + Array.from(win.crypto.getRandomValues(new Uint8Array(20)), (n) => letters[n % letters.length]).join("");
}
function send(hit) {
if (!current || !isAllowed())
return;
const body = JSON.stringify(Object.assign({ siteId, visitor: current.visitor, visit: current.visit }, hit));
const url = server + "/api/visit";
if (hit.type === "leave" && !("keepalive" in win.Request.prototype) && win.navigator.sendBeacon) {
win.navigator.sendBeacon(url, body);
return;
}
const sent = win.fetch(url, { method: "POST", body, keepalive: true, credentials: "omit", referrerPolicy: "no-referrer" }).catch(nothing);
arrived = Promise.all([arrived, sent]);
}
function begin() {
if (isOn)
return;
if (doc.visibilityState === "hidden") {
doc.addEventListener("visibilitychange", safely(begin), { once: true });
return;
}
isOn = true;
if (!isAllowed())
return;
openPage(doc.referrer);
listen();
}
function openPage(referrer) {
if (!isAllowed())
return;
const page = pageHit({ url: win.location.href, referrer, title: doc.title });
const link = page.link ? cutLabels(page.link) : null;
current = nextVisit(readVisit(), Date.now(), link ? JSON.stringify(link) : null, mint).stored;
saveVisit(current);
path = page.path.slice(0, MAX_CHARS.path);
startClock();
send({ type: "page", path, title: page.title.slice(0, MAX_CHARS.title), link, from: page.from });
fillVisitIds(current.visit);
}
function cutLabels(link) {
Object.keys(link).forEach((label) => {
link[label] = String(link[label]).slice(0, MAX_CHARS.label);
});
return link;
}
function startClock() {
unsentMs = 0;
visibleSince = doc.visibilityState === "hidden" ? null : Date.now();
}
function sendSeconds() {
sendWaitingPage();
if (visibleSince !== null) {
const now = Date.now();
unsentMs += now - visibleSince;
visibleSince = doc.visibilityState === "hidden" ? null : now;
}
const seconds = Math.floor(unsentMs / 1000);
if (seconds < 1)
return;
unsentMs -= seconds * 1000;
send({ type: "leave", path, seconds });
}
function addressChanged() {
if (!isAllowed())
return;
const next = pageHit({ url: win.location.href, referrer: "", title: "" }).path.slice(0, MAX_CHARS.path);
if (next === path)
return;
if (waitingPage !== null)
win.clearTimeout(waitingPage);
else
sendSeconds();
path = next;
startClock();
waitingPage = win.setTimeout(safely(sendWaitingPage), TITLE_WAIT_MS);
}
function sendWaitingPage() {
if (waitingPage === null)
return;
win.clearTimeout(waitingPage);
waitingPage = null;
const opened = visibleSince;
openPage("");
visibleSince = opened;
}
function stillHere() {
sendWaitingPage();
if (!current)
return;
if (nextVisit(current, Date.now(), null, mint).isNew) {
sendSeconds();
openPage("");
}
else
keepAlive();
}
function listen() {
on(doc, "visibilitychange", () => {
if (doc.visibilityState === "hidden") {
sendSeconds();
return keepAlive();
}
stillHere();
if (visibleSince === null)
visibleSince = Date.now();
});
on(win, "pagehide", () => {
sendSeconds();
keepAlive();
visibleSince = null;
});
on(win, "pageshow", (event) => {
if (event.persisted)
openPage("");
});
on(win, "popstate", addressChanged);
["pushState", "replaceState"].forEach((name) => {
const original = win.history[name];
win.history[name] = function (...args) {
const result = original.apply(this, args);
safely(addressChanged)();
return result;
};
});
on(doc, "click", (event) => sendTap(event.target));
on(doc, "submit", (event) => sendForm(event.target));
on(doc, "focusin", () => fillVisitIds(current ? current.visit : ""));
}
function on(target, name, handle) {
target.addEventListener(name, safely((event) => {
if (isAllowed())
handle(event);
}), { capture: true, passive: true });
}
function sendTap(target) {
const found = target && target.closest ? target.closest("[data-w],a[href]") : null;
if (!found)
return;
const marked = found.getAttribute("data-w") || nameFromLink(found) || "";
const colon = marked.indexOf(":");
const tap = colon < 0 ? marked : marked.slice(0, colon);
if (TAP_NAMES.indexOf(tap) < 0)
return;
stillHere();
send({ type: "tap", path, tap, ref: colon < 0 ? null : marked.slice(colon + 1) });
}
function nameFromLink(link) {
const href = link.getAttribute("href") || "";
if (/^\s*tel:/i.test(href))
return "call";
if (/^\s*mailto:/i.test(href))
return "email";
const around = link.closest("[data-w]");
return around ? around.getAttribute("data-w") : null;
}
function sendForm(form) {
if (!form.querySelector || form.closest("[role=search]") || form.querySelector("input[type=search]"))
return;
stillHere();
fillVisitIds(current ? current.visit : "");
send({ type: "form_sent", path });
}
function fillVisitIds(visit) {
doc.querySelectorAll('input[type=hidden][name="visitId"]').forEach((field) => {
field.value = visit;
});
}
function showBar(bar) {
if (!doc.body) {
doc.addEventListener("DOMContentLoaded", safely(() => showBar(bar)), { once: true });
return;
}
const holder = doc.createElement("div");
const root = holder.attachShadow({ mode: "open" });
closeBar = () => holder.remove();
addStyle(root);
const box = doc.createElement("div");
box.className = "bar";
box.setAttribute("role", "region");
box.setAttribute("aria-label", "What this site remembers");
const text = doc.createElement("p");
text.textContent = bar.text;
box.append(text, barButton(bar.yes, () => {
closeBar();
bar.onYes();
}), barButton("No thanks", sayNo));
root.appendChild(box);
doc.body.appendChild(holder);
}
function addStyle(root) {
if (root.adoptedStyleSheets && win.CSSStyleSheet && "replaceSync" in win.CSSStyleSheet.prototype) {
const sheet = new win.CSSStyleSheet();
sheet.replaceSync(BAR_STYLE);
root.adoptedStyleSheets = [sheet];
return;
}
const style = doc.createElement("style");
style.textContent = BAR_STYLE;
root.appendChild(style);
}
function barButton(label, press) {
const button = doc.createElement("button");
button.type = "button";
button.textContent = label;
button.addEventListener("click", safely(press));
return button;
}
}
function safely(work) {
return (...args) => {
try {
work(...args);
}
catch (_error) {
}
};
}
function nothing() {
}
const BAR_STYLE = `
:host { all: initial; }
.bar {
position: fixed; z-index: 2147483000; left: 12px; bottom: calc(12px + env(safe-area-inset-bottom, 0px));
box-sizing: border-box; width: 340px; max-width: calc(100vw - 24px); padding: 12px 14px;
font: 14px/1.45 var(--w-font, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif);
color: var(--w-text, #1c1c1c); background: var(--w-background, #ffffff);
border: 1px solid var(--w-border, #c9c9c9); border-radius: var(--w-radius, 10px);
box-shadow: 0 2px 12px rgba(0, 0, 0, .15);
}
p { margin: 0 0 10px; }
button {
min-height: 40px; margin: 0 8px 0 0; padding: 0 16px; font: inherit; font-weight: 600; cursor: pointer;
color: var(--w-button-text, #1c1c1c); background: var(--w-button-background, #ececec);
border: 1px solid var(--w-border, #c9c9c9); border-radius: var(--w-radius, 10px);
}
button:focus-visible { outline: 2px solid var(--w-text, #1c1c1c); outline-offset: 2px; }
@media print { .bar { display: none; } }
`;

try {
start(window, document, document.currentScript || document.querySelector("script[data-site][src*='/w.js']"));
} catch (_error) {}
})();
