import leafUrl from "../../src/assets/autumn-leaf.png";
import "./style.css";

type Language = "es" | "en" | "it" | "fr";
type View = "home" | "library" | "reader" | "settings";
type Label = keyof typeof copy.es;
const copy = {
  es: { preview: "Previsualización de movimiento", animations: "Animaciones de interfaz", on: "Activadas", off: "Desactivadas", desktop: "PC", mobile: "Android", light: "Claro", dark: "Oscuro", home: "Inicio", library: "Biblioteca", reader: "Lector", settings: "Ajustes", appearance: "Apariencia", title: "Autumn Reader", nav: "Navegación principal", expand: "Expandir barra lateral", collapse: "Contraer barra lateral", books: "Mis libros", folders: "Carpetas", recent: "Lecturas recientes", folder: "Fantasía", back: "Volver", grid: "Cuadrícula", list: "Lista", sort: "Ordenar por", titleSort: "Título", recentSort: "Recientes", menu: "Menú", rename: "Renombrar", delete: "Eliminar", dialog: "Confirmación", dialogBody: "¿Quieres continuar?", cancel: "Cancelar", continue: "Continuar", openDialog: "Abrir diálogo", settingsPanel: "Panel de ajustes", page: "Página", theme: "Tema de la aplicación", language: "Idioma", tts: "Narración", contents: "Contenido", voice: "Voz", defaultVoice: "Predeterminada", speed: "Velocidad", play: "Reproducir", pause: "Pausar", auth: "Autenticación", welcome: "Bienvenida", signIn: "Iniciar sesión", offline: "Continuar sin conexión", email: "Correo electrónico", password: "Contraseña", forgot: "¿Olvidaste tu contraseña?", register: "Regístrate", backWelcome: "Volver a bienvenida", mock: "Datos simulados", readerText: "Una lectura tranquila comienza aquí.", reduced: "Movimiento reducido del sistema activo" },
  en: { preview: "Motion preview", animations: "Interface animations", on: "On", off: "Off", desktop: "Desktop", mobile: "Android", light: "Light", dark: "Dark", home: "Home", library: "Library", reader: "Reader", settings: "Settings", appearance: "Appearance", title: "Autumn Reader", nav: "Main navigation", expand: "Expand sidebar", collapse: "Collapse sidebar", books: "My books", folders: "Folders", recent: "Recent reads", folder: "Fantasy", back: "Back", grid: "Grid", list: "List", sort: "Sort by", titleSort: "Title", recentSort: "Recent", menu: "Menu", rename: "Rename", delete: "Delete", dialog: "Confirmation", dialogBody: "Do you want to continue?", cancel: "Cancel", continue: "Continue", openDialog: "Open dialog", settingsPanel: "Settings panel", page: "Page", theme: "App theme", language: "Language", tts: "Narration", contents: "Contents", voice: "Voice", defaultVoice: "Default", speed: "Speed", play: "Play", pause: "Pause", auth: "Authentication", welcome: "Welcome", signIn: "Sign in", offline: "Continue offline", email: "Email", password: "Password", forgot: "Forgot your password?", register: "Sign up", backWelcome: "Back to welcome", mock: "Sample data", readerText: "A quiet reading begins here.", reduced: "System reduced motion is active" },
  it: { preview: "Anteprima del movimento", animations: "Animazioni dell'interfaccia", on: "Attive", off: "Disattive", desktop: "PC", mobile: "Android", light: "Chiaro", dark: "Scuro", home: "Home", library: "Biblioteca", reader: "Lettore", settings: "Impostazioni", appearance: "Aspetto", title: "Autumn Reader", nav: "Navigazione principale", expand: "Espandi barra laterale", collapse: "Comprimi barra laterale", books: "I miei libri", folders: "Cartelle", recent: "Letture recenti", folder: "Fantasy", back: "Indietro", grid: "Griglia", list: "Elenco", sort: "Ordina per", titleSort: "Titolo", recentSort: "Recenti", menu: "Menu", rename: "Rinomina", delete: "Elimina", dialog: "Conferma", dialogBody: "Vuoi continuare?", cancel: "Annulla", continue: "Continua", openDialog: "Apri finestra", settingsPanel: "Pannello impostazioni", page: "Pagina", theme: "Tema dell'app", language: "Lingua", tts: "Narrazione", contents: "Contenuti", voice: "Voce", defaultVoice: "Predefinita", speed: "Velocità", play: "Riproduci", pause: "Pausa", auth: "Autenticazione", welcome: "Benvenuto", signIn: "Accedi", offline: "Continua offline", email: "Email", password: "Password", forgot: "Hai dimenticato la password?", register: "Registrati", backWelcome: "Torna al benvenuto", mock: "Dati di esempio", readerText: "Una lettura tranquilla inizia qui.", reduced: "Movimento ridotto del sistema attivo" },
  fr: { preview: "Aperçu des animations", animations: "Animations de l’interface", on: "Activées", off: "Désactivées", desktop: "PC", mobile: "Android", light: "Clair", dark: "Sombre", home: "Accueil", library: "Bibliothèque", reader: "Lecteur", settings: "Réglages", appearance: "Apparence", title: "Autumn Reader", nav: "Navigation principale", expand: "Développer la barre latérale", collapse: "Réduire la barre latérale", books: "Mes livres", folders: "Dossiers", recent: "Lectures récentes", folder: "Fantasy", back: "Retour", grid: "Grille", list: "Liste", sort: "Trier par", titleSort: "Titre", recentSort: "Récents", menu: "Menu", rename: "Renommer", delete: "Supprimer", dialog: "Confirmation", dialogBody: "Voulez-vous continuer ?", cancel: "Annuler", continue: "Continuer", openDialog: "Ouvrir la fenêtre", settingsPanel: "Panneau de réglages", page: "Page", theme: "Thème de l’application", language: "Langue", tts: "Narration", contents: "Contenu", voice: "Voix", defaultVoice: "Par défaut", speed: "Vitesse", play: "Lire", pause: "Pause", auth: "Authentification", welcome: "Bienvenue", signIn: "Se connecter", offline: "Continuer hors ligne", email: "E-mail", password: "Mot de passe", forgot: "Mot de passe oublié ?", register: "S’inscrire", backWelcome: "Retour à l’accueil", mock: "Données fictives", readerText: "Une lecture paisible commence ici.", reduced: "Réduction des animations du système active" }
} satisfies Record<Language, Record<string, string>>;
const state = { lang: "es" as Language, theme: "light" as "light" | "dark", device: "desktop" as "desktop" | "mobile", motion: true, view: "library" as View, sidebar: true, folder: false, layout: "grid" as "grid" | "list", settingsTab: "appearance" as "appearance" | "page", ttsTab: "contents" as "contents" | "tts", playing: false, auth: false, authMode: "welcome" as "welcome" | "signin", menu: false, dialog: false };
const t = (key: Label) => copy[state.lang][key];
const app = document.querySelector<HTMLDivElement>("#app")!;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const enabled = () => state.motion && !reduced.matches;
const easeOut = "cubic-bezier(0.23, 1, 0.32, 1)";
const easeInOut = "cubic-bezier(0.77, 0, 0.175, 1)";
const running = new WeakMap<Element, Animation>();
function move(el: Element | null, from: string, duration: number, easing = easeOut, opacity = true) {
  if (!el || !enabled()) return;
  running.get(el)?.cancel();
  const keyframes = opacity ? [{ opacity: 0, transform: from }, { opacity: 1, transform: "none" }] : [{ transform: from }, { transform: "none" }];
  const animation = el.animate(keyframes, { duration, easing });
  running.set(el, animation);
  animation.onfinish = () => running.delete(el);
}
function flip(elements: HTMLElement[], first: Map<HTMLElement, DOMRect>, duration: number) {
  if (!enabled()) return;
  for (const element of elements) {
    const a = first.get(element), b = element.getBoundingClientRect();
    if (!a || !b.width) continue;
    const dx = a.left - b.left, dy = a.top - b.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
    running.get(element)?.cancel();
    const animation = element.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration, easing: easeInOut });
    running.set(element, animation);
    animation.onfinish = () => running.delete(element);
  }
}
const icons: Record<string, string> = {
  home: '<path d="m3 10 9-7 9 7v11H3z"/><path d="M9 21v-7h6v7"/>', library: '<path d="M4 4h5v17H4zM10 4h5v17h-5zM16 6h4v15h-4z"/>', reader: '<path d="M12 6c-3-2-6-2-9-1v15c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1zM12 6v15"/>', settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M19 5l-2 2M7 17l-2 2"/>', folder: '<path d="M2 6h8l2 2h10v12H2z"/>', chevron: '<path d="m9 6 6 6-6 6"/>', menu: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>', grid: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>', list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h1M3 12h1M3 18h1"/>', play: '<path d="m8 5 11 7-11 7z"/>', pause: '<path d="M7 5v14M17 5v14"/>' };
function icon(name: string) { return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`; }
function bookRows() { return ["El jardín secreto", "Cartas de invierno", "La última página"].map((title, i) => `<div class="book-row" data-book="${i}"><span class="book-cover cover-${i}"></span><span class="book-copy"><strong>${title}</strong><small>${["Frances H. Burnett", "A. Moretti", "Elena R. Salas"][i]}</small></span></div>`).join(""); }
function navButton(view: View) { return `<button class="nav-button ${state.view === view ? "active" : ""}" data-view="${view}" aria-current="${state.view === view ? "page" : "false"}">${icon(view)}<span>${t(view)}</span></button>`; }
function library() { return `<div class="view-content library-view"><div class="intro"><div><span class="eyebrow">${t("books")}</span><h2>${state.folder ? t("folder") : t("library")}</h2></div></div><div class="tools">${state.folder ? `<button class="quiet-button" data-action="folder-back">← ${t("back")}</button>` : `<button class="folder-tile" data-action="folder-open">${icon("folder")}<span>${t("folder")}</span><small>3</small>${icon("chevron")}</button>`}<div class="tools-right"><div class="layout-toggle" role="group" aria-label="${t("library")}"><button data-layout="grid" aria-pressed="${state.layout === "grid"}" aria-label="${t("grid")}">${icon("grid")}</button><button data-layout="list" aria-pressed="${state.layout === "list"}" aria-label="${t("list")}">${icon("list")}</button></div><div class="menu-wrap" data-menu="${state.menu}"><button class="quiet-button" data-action="menu" aria-expanded="${state.menu}" aria-haspopup="menu">${t("sort")} · ${t("titleSort")} ▾</button><div class="menu-pop" role="menu"><button role="menuitem" data-action="sort-title">${t("titleSort")}</button><button role="menuitem" data-action="sort-recent">${t("recentSort")}</button></div></div></div></div><h3 class="section-title">${state.folder ? t("books") : t("recent")}</h3><div class="book-list" data-layout="${state.layout}">${bookRows()}</div><button class="quiet-button dialog-launch" data-action="dialog">${t("openDialog")}</button></div>`; }
function settings() { return `<div class="view-content settings-view"><div class="intro"><span class="eyebrow">${t("settings")}</span><h2>${t("settingsPanel")}</h2></div><div class="tab-row" role="tablist"><button role="tab" data-settings="appearance" aria-selected="${state.settingsTab === "appearance"}">${t("appearance")}</button><button role="tab" data-settings="page" aria-selected="${state.settingsTab === "page"}">${t("page")}</button></div><div class="setting-panel" role="tabpanel"><h3>${state.settingsTab === "appearance" ? t("appearance") : t("page")}</h3>${state.settingsTab === "appearance" ? `<div class="setting-row"><span>${t("theme")}</span><span>${state.theme === "light" ? t("light") : t("dark")}</span></div><div class="setting-row"><span>${t("language")}</span><span>${state.lang.toUpperCase()}</span></div><div class="setting-row"><span>${t("animations")}</span><button class="switch ${state.motion ? "is-on" : ""}" data-action="motion" role="switch" aria-checked="${state.motion}" aria-label="${t("animations")}"><span></span></button></div>` : `<div class="setting-row"><span>${t("page")}</span><span>100%</span></div>`}</div></div>`; }
function reader() { return `<div class="reader-view"><aside class="reader-panel"><div class="tab-row" role="tablist"><button role="tab" data-tts="contents" aria-selected="${state.ttsTab === "contents"}">${t("contents")}</button><button role="tab" data-tts="tts" aria-selected="${state.ttsTab === "tts"}">${t("tts")}</button></div><div class="reader-panel-content">${state.ttsTab === "contents" ? `<h3>${t("contents")}</h3><p>1 · ${t("reader")}</p>` : `<h3>${t("tts")}</h3><div class="tts-transport"><button data-action="play" aria-label="${state.playing ? t("pause") : t("play")}">${icon(state.playing ? "pause" : "play")}</button></div><div class="setting-row"><span>${t("voice")}</span><span>${t("defaultVoice")}</span></div><div class="setting-row"><span>${t("speed")}</span><span>1×</span></div>`}</div></aside><div class="reader-paper"><p>${t("readerText")}</p></div></div>`; }
function home() { return `<div class="view-content home-view"><div class="intro"><span class="eyebrow">${t("home")}</span><h2>${t("recent")}</h2></div><div class="book-list" data-layout="list">${bookRows()}</div></div>`; }
function auth() { return `<div class="auth-demo" data-auth-mode="${state.authMode}"><div class="auth-surfaces"><span></span><span></span></div><div class="auth-brand"><img src="${leafUrl}" alt=""><span>Autumn Reader</span></div><div class="auth-actions"><button class="auth-primary" data-action="signin">${t("signIn")}</button><button class="auth-secondary" data-action="offline">${t("offline")}</button></div><div class="auth-form"><h1>${t("signIn")}</h1><label>${t("email")}<input type="email" autocomplete="email"></label><label>${t("password")}<input type="password" autocomplete="current-password"></label><button class="auth-primary">${t("signIn")}</button><button class="auth-link">${t("forgot")}</button><button class="auth-link">${t("register")}</button><button class="auth-link" data-action="welcome">← ${t("backWelcome")}</button></div></div>`; }
function render() {
  document.documentElement.lang = state.lang;
  document.documentElement.dataset.theme = state.theme;
  document.documentElement.dataset.motion = enabled() ? "on" : "off";
  app.innerHTML = `<div class="preview"><div class="preview-bar"><div class="preview-name"><img src="${leafUrl}" alt=""><div><strong>Autumn Reader</strong><span>${t("preview")}</span></div></div><div class="preview-controls"><label>${t("animations")} <button class="switch ${state.motion ? "is-on" : ""}" data-action="motion" role="switch" aria-checked="${state.motion}" aria-label="${t("animations")}"><span></span></button></label><div class="segmented"><button data-device="desktop" aria-pressed="${state.device === "desktop"}">${t("desktop")}</button><button data-device="mobile" aria-pressed="${state.device === "mobile"}">${t("mobile")}</button></div><div class="segmented"><button data-theme="light" aria-pressed="${state.theme === "light"}">${t("light")}</button><button data-theme="dark" aria-pressed="${state.theme === "dark"}">${t("dark")}</button></div><select id="language" aria-label="${t("language")}"><option value="es" ${state.lang === "es" ? "selected" : ""}>Español</option><option value="en" ${state.lang === "en" ? "selected" : ""}>English</option><option value="it" ${state.lang === "it" ? "selected" : ""}>Italiano</option><option value="fr" ${state.lang === "fr" ? "selected" : ""}>Français</option></select><button class="preview-auth" data-action="auth">${state.auth ? t("back") : t("auth")}</button></div></div>${reduced.matches ? `<p class="reduced-note">${t("reduced")}</p>` : ""}<div class="preview-stage"><div class="device-frame ${state.device}" id="device-frame">${state.auth ? auth() : `<div class="shell ${state.sidebar ? "" : "collapsed"}"><aside class="sidebar"><div class="brand"><img src="${leafUrl}" alt=""><span>Autumn <strong>Reader</strong></span></div><nav aria-label="${t("nav")}">${navButton("home")}${navButton("library")}${navButton("reader")}${navButton("settings")}</nav><button class="sidebar-toggle" data-action="sidebar" aria-label="${state.sidebar ? t("collapse") : t("expand")}">☰</button></aside><div class="workspace"><header class="topbar"><h1>${t(state.view)}</h1><span>${t("mock")}</span></header><main class="content-area" id="content-area">${state.view === "library" ? library() : state.view === "home" ? home() : state.view === "settings" ? settings() : reader()}</main></div></div>`}<div class="dialog-overlay" data-open="${state.dialog}" aria-hidden="${!state.dialog}"><div class="dialog-box" role="dialog" aria-modal="true" aria-label="${t("dialog")}"><h2>${t("dialog")}</h2><p>${t("dialogBody")}</p><div><button data-action="dialog-close">${t("cancel")}</button><button class="primary-button" data-action="dialog-close">${t("continue")}</button></div></div></div></div></div></div>`;
}
let viewTransitionId = 0;
function transitionView(next: View) {
  const content = document.querySelector<HTMLElement>("#content-area");
  if (!content) return;
  const id = ++viewTransitionId;
  content.querySelectorAll(".view-exit-layer").forEach(layer => layer.remove());
  const previous = content.firstElementChild as HTMLElement | null;
  if (!previous) { state.view = next; rerenderContent(false); return; }
  const scrollTop = content.scrollTop;
  const snapshot = previous.cloneNode(true) as HTMLElement;
  snapshot.classList.add("view-exit-layer");
  snapshot.setAttribute("aria-hidden", "true");
  snapshot.inert = true;
  state.view = next;
  content.innerHTML = `${state.view === "library" ? library() : state.view === "home" ? home() : state.view === "settings" ? settings() : reader()}`;
  content.append(snapshot);
  content.scrollTop = scrollTop;
  document.querySelector<HTMLElement>(".topbar h1")!.textContent = t(state.view);
  document.querySelectorAll<HTMLButtonElement>(".nav-button").forEach(button => { const active = button.dataset.view === state.view; button.classList.toggle("active", active); button.setAttribute("aria-current", active ? "page" : "false"); });
  if (!enabled()) { snapshot.remove(); return; }
  const forward = next === "reader" || (next === "settings" && state.view !== "settings");
  const sign = forward ? 1 : -1;
  const incoming = content.firstElementChild as HTMLElement | null;
  const exitAnimation = snapshot.animate([
    { opacity: 1, transform: "translateX(0)" },
    { opacity: 0, transform: `translateX(${-sign * 10}px)` }
  ], { duration: 120, easing: easeOut });
  if (incoming) move(incoming, `translateX(${sign * 12}px)`, 180);
  exitAnimation.onfinish = () => { if (id === viewTransitionId) snapshot.remove(); };
}
function rerenderContent(animateEntry = true, direction = 1) {
  const content = document.querySelector<HTMLElement>("#content-area"); if (!content) return;
  content.innerHTML = state.view === "library" ? library() : state.view === "home" ? home() : state.view === "settings" ? settings() : reader();
  if (animateEntry) move(content.firstElementChild, `translateY(${direction * 8}px)`, 180);
  document.querySelector<HTMLElement>(".topbar h1")!.textContent = t(state.view);
  document.querySelectorAll<HTMLButtonElement>(".nav-button").forEach(button => { const active = button.dataset.view === state.view; button.classList.toggle("active", active); button.setAttribute("aria-current", active ? "page" : "false"); });
}
function authTransition(mode: "welcome" | "signin") {
  const root = document.querySelector<HTMLElement>(".auth-demo"); if (!root || state.authMode === mode) return;
  const brand = root.querySelector<HTMLElement>(".auth-brand")!;
  const brandRect = brand.getBoundingClientRect();
  running.get(brand)?.cancel();
  const oldMode = state.authMode;
  state.authMode = mode;
  root.dataset.authMode = mode;
  requestAnimationFrame(() => {
    const end = brand.getBoundingClientRect();
    const base = getComputedStyle(brand).transform;
    const from = `translate(${brandRect.left - end.left}px, ${brandRect.top - end.top}px) ${base === "none" ? "" : base}`.trim();
    if (enabled()) {
      running.get(brand)?.cancel();
      const a = brand.animate([{ transform: from, opacity: 1 }, { transform: base, opacity: 1 }], { duration: 560, easing: easeInOut });
      running.set(brand, a); a.onfinish = () => running.delete(brand);
    }
    if (oldMode === "welcome") move(root.querySelector(".auth-form"), state.device === "mobile" ? "translateY(12px)" : "translateX(18px)", 300);
  });
}
app.addEventListener("click", event => {
  const button = (event.target as Element).closest<HTMLButtonElement>("button"); if (!button) return;
  if (button.dataset.view) { const next = button.dataset.view as View; if (next === state.view) return; state.menu = false; transitionView(next); return; }
  if (button.dataset.device) { state.device = button.dataset.device as typeof state.device; render(); return; }
  if (button.dataset.theme) { state.theme = button.dataset.theme as typeof state.theme; render(); return; }
  if (button.dataset.action === "motion") { state.motion = !state.motion; render(); return; }
  if (button.dataset.action === "auth") { state.auth = !state.auth; state.authMode = "welcome"; state.dialog = false; render(); return; }
  if (button.dataset.action === "sidebar") { state.sidebar = !state.sidebar; document.querySelector(".shell")?.classList.toggle("collapsed", !state.sidebar); button.setAttribute("aria-label", state.sidebar ? t("collapse") : t("expand")); return; }
  if (button.dataset.action === "folder-open" || button.dataset.action === "folder-back") { state.folder = !state.folder; rerenderContent(true, state.folder ? 1 : -1); return; }
  if (button.dataset.layout) { const cards = [...document.querySelectorAll<HTMLElement>(".book-row")]; const first = new Map(cards.map(el => [el, el.getBoundingClientRect()])); state.layout = button.dataset.layout as typeof state.layout; document.querySelector<HTMLElement>(".book-list")!.dataset.layout = state.layout; document.querySelectorAll<HTMLButtonElement>("[data-layout]").forEach(el => { if (el !== document.querySelector(".book-list")) el.setAttribute("aria-pressed", String(el.dataset.layout === state.layout)); }); requestAnimationFrame(() => flip(cards, first, 240)); return; }
  if (button.dataset.action === "menu") { state.menu = !state.menu; const wrap = button.closest<HTMLElement>(".menu-wrap")!; wrap.dataset.menu = String(state.menu); button.setAttribute("aria-expanded", String(state.menu)); if (state.menu) wrap.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus(); return; }
  if (button.dataset.action?.startsWith("sort-")) { state.menu = false; const wrap = button.closest<HTMLElement>(".menu-wrap")!; wrap.dataset.menu = "false"; wrap.querySelector<HTMLButtonElement>("[data-action=menu]")?.focus(); return; }
  if (button.dataset.action === "dialog" || button.dataset.action === "dialog-close") { state.dialog = !state.dialog; const overlay = document.querySelector<HTMLElement>(".dialog-overlay")!; overlay.dataset.open = String(state.dialog); overlay.setAttribute("aria-hidden", String(!state.dialog)); (state.dialog ? overlay.querySelector<HTMLButtonElement>("[data-action=dialog-close]") : document.querySelector<HTMLButtonElement>("[data-action=dialog]"))?.focus(); return; }
  if (button.dataset.settings) { state.settingsTab = button.dataset.settings as typeof state.settingsTab; rerenderContent(); return; }
  if (button.dataset.tts) { state.ttsTab = button.dataset.tts as typeof state.ttsTab; rerenderContent(); return; }
  if (button.dataset.action === "play") { state.playing = !state.playing; button.innerHTML = icon(state.playing ? "pause" : "play"); button.setAttribute("aria-label", state.playing ? t("pause") : t("play")); return; }
  if (button.dataset.action === "signin" || button.dataset.action === "welcome") { authTransition(button.dataset.action === "signin" ? "signin" : "welcome"); return; }
  if (button.dataset.action === "offline") { state.auth = false; state.view = "library"; render(); }
});
app.addEventListener("change", event => { const target = event.target as HTMLSelectElement; if (target.id === "language") { state.lang = target.value as Language; render(); } });
document.addEventListener("keydown", event => { if (event.key !== "Escape") return; if (state.dialog) { state.dialog = false; document.querySelector<HTMLElement>(".dialog-overlay")!.dataset.open = "false"; document.querySelector<HTMLElement>(".dialog-overlay")!.setAttribute("aria-hidden", "true"); document.querySelector<HTMLButtonElement>("[data-action=dialog]")?.focus(); } else if (state.menu) { state.menu = false; document.querySelector<HTMLElement>(".menu-wrap")!.dataset.menu = "false"; document.querySelector<HTMLButtonElement>("[data-action=menu]")?.focus(); } });
reduced.addEventListener("change", render);
render();
