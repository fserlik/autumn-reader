import { language, t, type Language } from "../../src/i18n";
import logoUrl from "../../src-tauri/icons/icon.png";
import "../../src/style.css";
import "./style.css";

type Mode = "welcome" | "login" | "register" | "recover" | "verify" | "done" | "library";
type Theme = "light" | "dark";
type Size = "desktop" | "wide" | "compact" | "mobile";
const modes: Mode[] = ["welcome", "login", "register", "recover", "verify", "done"];
const params = new URLSearchParams(location.search);
const isMode = (value: unknown): value is Mode =>
  typeof value === "string" && (modes.includes(value as Mode) || value === "library");
const isSize = (value: unknown): value is Size =>
  value === "desktop" || value === "wide" || value === "compact" || value === "mobile";
let mode: Mode = isMode(params.get("screen")) ? params.get("screen") as Mode : "welcome";
let theme: Theme = params.get("theme") === "dark" ? "dark" : "light";
let size: Size = isSize(params.get("size")) ? params.get("size") as Size : "desktop";
let email = sessionStorage.getItem("autumn-welcome-preview-email") || "";
let verificationType: "signup" | "recovery" = "signup";
let notice = "";
const app = document.querySelector<HTMLDivElement>("#app")!;
const toolbarText: Record<Language, { title: string; screen: string; size: string; desktop: string; wide: string; compact: string; mobile: string; invalid: string }> = {
  en: { title: "Welcome preview", screen: "Screen", size: "Size", desktop: "PC · 1200", wide: "PC · 1440", compact: "PC · 960", mobile: "Android · 390", invalid: "Incorrect code. Use 123456 in this preview." },
  es: { title: "Previsualización de bienvenida", screen: "Pantalla", size: "Tamaño", desktop: "PC · 1200", wide: "PC · 1440", compact: "PC · 960", mobile: "Android · 390", invalid: "Código incorrecto. Usa 123456 en esta previsualización." },
  it: { title: "Anteprima del benvenuto", screen: "Schermata", size: "Dimensioni", desktop: "PC · 1200", wide: "PC · 1440", compact: "PC · 960", mobile: "Android · 390", invalid: "Codice errato. Usa 123456 in questa anteprima." },
  fr: { title: "Aperçu de l’accueil", screen: "Écran", size: "Format", desktop: "PC · 1200", wide: "PC · 1440", compact: "PC · 960", mobile: "Android · 390", invalid: "Code incorrect. Utilisez 123456 dans cet aperçu." },
};
const copy = toolbarText[language];
document.title = `${copy.title} · Autumn Reader`;
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);

function title(value: Mode): string {
  switch (value) {
    case "welcome": return "Autumn Reader";
    case "login": return t("authSignIn");
    case "register": return t("authCreateAccount");
    case "recover": return t("authRecoverPassword");
    case "verify": return t("authCheckEmail");
    case "done": return t("authEmailVerified");
    case "library": return t("library");
  }
}

function embeddedUrl(): string {
  const url = new URL(location.href);
  url.search = new URLSearchParams({ embed: "1", screen: mode, theme, size, lang: language }).toString();
  return url.toString();
}

function syncUrl(): void {
  const url = new URL(location.href);
  url.searchParams.set("screen", mode);
  url.searchParams.set("theme", theme);
  url.searchParams.set("size", size);
  url.searchParams.set("lang", language);
  history.replaceState(null, "", url);
}

function renderToolbar(): void {
  app.innerHTML = `<header class="preview-toolbar"><strong>${copy.title}</strong><div class="preview-controls">
    <label>${copy.screen}<select id="preview-screen">${modes.map(value => `<option value="${value}" ${mode === value ? "selected" : ""}>${title(value)}</option>`).join("")}</select></label>
    <label>${t("appearance")}<select id="preview-theme"><option value="light" ${theme === "light" ? "selected" : ""}>${t("light")}</option><option value="dark" ${theme === "dark" ? "selected" : ""}>${t("dark")}</option></select></label>
    <label>${copy.size}<select id="preview-size"><option value="desktop" ${size === "desktop" ? "selected" : ""}>${copy.desktop}</option><option value="wide" ${size === "wide" ? "selected" : ""}>${copy.wide}</option><option value="compact" ${size === "compact" ? "selected" : ""}>${copy.compact}</option><option value="mobile" ${size === "mobile" ? "selected" : ""}>${copy.mobile}</option></select></label>
    <label>${t("language")}<select id="preview-language">${(["es", "en", "it", "fr"] as Language[]).map(value => `<option value="${value}" ${language === value ? "selected" : ""}>${{ es: "Español", en: "English", it: "Italiano", fr: "Français" }[value]}</option>`).join("")}</select></label>
  </div></header><main class="preview-stage"><iframe id="preview-frame" class="preview-frame ${size}" title="${t("authAccess")}" src="${embeddedUrl()}"></iframe></main>`;
  app.querySelector<HTMLSelectElement>("#preview-screen")!.addEventListener("change", event => {
    mode = (event.currentTarget as HTMLSelectElement).value as Mode;
    syncUrl();
    app.querySelector<HTMLIFrameElement>("#preview-frame")!.contentWindow?.postMessage({ type: "preview-mode", mode }, location.origin);
  });
  app.querySelector<HTMLSelectElement>("#preview-theme")!.addEventListener("change", event => {
    theme = (event.currentTarget as HTMLSelectElement).value as Theme;
    syncUrl();
    app.querySelector<HTMLIFrameElement>("#preview-frame")!.contentWindow?.postMessage({ type: "preview-theme", theme }, location.origin);
  });
  app.querySelector<HTMLSelectElement>("#preview-size")!.addEventListener("change", event => {
    size = (event.currentTarget as HTMLSelectElement).value as Size;
    syncUrl();
    renderToolbar();
  });
  app.querySelector<HTMLSelectElement>("#preview-language")!.addEventListener("change", event => {
    const url = new URL(location.href);
    url.searchParams.set("lang", (event.currentTarget as HTMLSelectElement).value);
    location.assign(url.toString());
  });
}

function formField(label: string, name: string, type: string, attributes = ""): string {
  return `<label>${label}<input name="${name}" type="${type}" ${attributes} required /></label>`;
}

function panel(value: Mode): string {
  if (value === "login" || value === "register") {
    const registering = value === "register";
    return `<form id="account-form" class="cloud-form">
      ${registering ? `<label id="auth-username-label">${t("username")}<input name="username" autocomplete="username" minlength="3" maxlength="30" pattern="[a-z0-9_]{3,30}" autocapitalize="none" spellcheck="false" required /><small>${t("authUsernameHelp")}</small></label>` : ""}
      ${formField(t("authEmail"), "email", "email", `autocomplete="email" maxlength="254" value="${escapeHtml(email)}"`)}
      ${registering ? formField(t("authPassword"), "password", "password", 'autocomplete="new-password" minlength="8" maxlength="128"') : `<label id="auth-password-label">${t("authPassword")}<input name="password" type="password" autocomplete="current-password" minlength="8" maxlength="128" required /></label>`}
      ${registering ? "" : `<button id="auth-recover" class="auth-link auth-forgot" data-action="recover" type="button">${t("authForgotPassword")}</button>`}
      <button id="auth-submit" class="auth-primary" type="submit">${t(registering ? "authCreateAccount" : "authSignIn")}</button>
    </form>${registering ? "" : `<div id="auth-google-block"><button id="auth-google" class="auth-google-button" data-action="library" type="button"><span class="auth-google-mark" aria-hidden="true">G</span><span class="auth-google-label">${t("authContinueGoogle")}</span></button></div>`}
    <div id="auth-switch-note" class="auth-switch-note"><span id="auth-switch-copy">${t(registering ? "authHasAccount" : "authNoAccount")}</span><button id="${registering ? "auth-login-tab" : "auth-register-tab"}" class="auth-link" data-action="${registering ? "login" : "register"}" type="button">${t(registering ? "authSignInLink" : "authSignUpLink")}</button></div>`;
  }
  if (value === "recover") return `<p id="auth-description" class="auth-explanation">${t("authRecoverExplanation")}</p><form id="account-form" class="cloud-form">${formField(t("authEmail"), "email", "email", `autocomplete="email" maxlength="254" value="${escapeHtml(email)}"`)}<button id="auth-submit" class="auth-primary" type="submit">${t("authSendCode")}</button></form><button id="auth-back" class="auth-link auth-back" data-action="login" type="button">${t("authBack")}</button>`;
  if (value === "verify") return `<p id="auth-description" class="auth-explanation">${t(verificationType === "signup" ? "authVerifyExplanation" : "authRecoveryVerifyExplanation")}</p><form id="email-token-form" class="cloud-form"><div class="auth-code-destination"><span>${t("authEmailSentTo")}</span><strong id="auth-code-email">${escapeHtml(email || "lector@example.com")}</strong></div>${formField(t("authEmailCode"), "token", "text", 'autocomplete="one-time-code" maxlength="2000"')}<button class="auth-primary" type="submit">${t("authVerifyCode")}</button><div class="auth-resend"><button id="auth-resend" class="auth-link" data-action="resend" type="button">${t("authResendCode")}</button><p id="auth-resend-note"></p></div></form><button id="auth-back" class="auth-link auth-back" data-action="login" type="button">${t("authBack")}</button>`;
  if (value === "done") return `<button id="auth-complete" class="auth-primary" data-action="library" type="button">${t("authOpenLibrary")}</button>`;
  return `<button class="auth-primary" data-action="welcome" type="button">${t("authBack")}</button>`;
}

const moveEase = "cubic-bezier(.77,0,.175,1)";
const enterEase = "cubic-bezier(.23,1,.32,1)";
let motionRun = 0;
let activeAnimations: Animation[] = [];
const shared = (from: Mode, to: Mode) =>
  (from === "welcome" && to === "login") || (from === "login" && to === "welcome");

function notifyParent(): void {
  parent.postMessage({ type: "preview-current-mode", mode }, location.origin);
}

function renderPanel(): void {
  const visibleMode = mode === "welcome" ? "login" : mode;
  const card = app.querySelector<HTMLElement>(".auth-card")!;
  card.innerHTML = `<h1 id="auth-heading" tabindex="-1">${title(visibleMode)}</h1>${panel(visibleMode)}<p id="account-message" role="status" aria-live="polite">${escapeHtml(notice)}</p>`;
  const content = app.querySelector<HTMLElement>(".auth-content")!;
  content.style.visibility = mode === "welcome" ? "hidden" : "visible";
  content.inert = mode === "welcome";
  content.setAttribute("aria-hidden", String(mode === "welcome"));
  const actions = app.querySelector<HTMLElement>("#auth-welcome-actions")!;
  actions.inert = mode !== "welcome";
  actions.setAttribute("aria-hidden", String(mode !== "welcome"));
}

function mountEmbedded(): void {
  document.documentElement.dataset.theme = theme;
  document.documentElement.lang = language;
  document.documentElement.classList.toggle("android-app", size === "mobile");
  document.body.className = "preview-embedded";
  app.innerHTML = `<section id="auth-entry" class="auth-entry preview-auth-entry" data-mode="${mode}" aria-labelledby="${mode === "welcome" ? "auth-brand-name" : "auth-heading"}">
    <div class="preview-auth-layout">
      <div class="preview-auth-surfaces" aria-hidden="true"><span></span><span></span></div>
      <div class="auth-brand-area"><div class="auth-brand"><img src="${logoUrl}" alt="" /><span id="auth-brand-name">Autumn Reader</span></div></div>
      <div class="auth-content"><div class="auth-card"></div></div>
      <div id="auth-welcome-actions" class="auth-welcome-actions"><button id="auth-start-login" class="auth-primary" data-action="login" type="button">${t("authSignIn")}</button><button id="auth-start-offline" class="auth-secondary" data-action="offline" type="button">${t("authContinueOffline")}</button></div>
    </div>
    <dialog id="auth-offline-confirm" class="auth-confirm-dialog" aria-labelledby="auth-offline-title"><h2 id="auth-offline-title">${t("authOfflineWarning")}</h2><div class="auth-dialog-actions"><button id="auth-offline-back" class="auth-secondary" data-action="close-dialog" type="button">${t("back")}</button><button id="auth-offline-continue" class="auth-primary" data-action="library" type="button">${t("authContinue")}</button></div></dialog>
  </section>`;
  renderPanel();
  app.addEventListener("click", event => {
    const button = (event.target as Element).closest<HTMLButtonElement>("[data-action]");
    if (button && app.contains(button)) void action(button.dataset.action!, event.detail === 0);
  });
  app.addEventListener("submit", event => {
    if (!(event.target instanceof HTMLFormElement)) return;
    event.preventDefault();
    const form = event.target;
    if (!form.reportValidity()) return;
    const values = new FormData(form);
    const enteredEmail = String(values.get("email") || "");
    if (enteredEmail) { email = enteredEmail; sessionStorage.setItem("autumn-welcome-preview-email", email); }
    if (mode === "register" || mode === "recover") {
      verificationType = mode === "register" ? "signup" : "recovery";
      void navigate("verify");
    } else if (mode === "verify") {
      if (String(values.get("token")) !== "123456") {
        notice = copy.invalid;
        app.querySelector<HTMLElement>("#account-message")!.textContent = notice;
        return;
      }
      void navigate("done");
    } else void navigate("library");
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && mode === "login" && !app.querySelector<HTMLDialogElement>("dialog")?.open) {
      void navigate("welcome", true);
    }
  });
  notifyParent();
}

function formElements(): HTMLElement[] {
  const card = app.querySelector<HTMLElement>(".auth-card")!;
  return [
    card.querySelector<HTMLElement>("h1"),
    ...card.querySelectorAll<HTMLElement>(".cloud-form > label"),
    card.querySelector<HTMLElement>(".auth-forgot"),
    card.querySelector<HTMLElement>("#auth-submit"),
    card.querySelector<HTMLElement>("#auth-google-block"),
    card.querySelector<HTMLElement>("#auth-switch-note"),
  ].filter((element): element is HTMLElement => Boolean(element));
}

function cancelMotion(): void {
  activeAnimations.forEach(animation => animation.cancel());
  activeAnimations = [];
}

function flip(element: HTMLElement, first: DOMRect, duration: number, lift = 0): void {
  const last = element.getBoundingClientRect();
  const dx = first.left - last.left;
  const dy = first.top - last.top;
  const sx = first.width / last.width;
  const sy = first.height / last.height;
  if (Math.abs(dx) < .5 && Math.abs(dy) < .5 && Math.abs(sx - 1) < .01 && Math.abs(sy - 1) < .01) return;
  // The reverse path arcs above the name while the brand changes from inline to stacked.
  const keyframes: Keyframe[] = lift
    ? Array.from({ length: 11 }, (_, index) => {
      const progress = index / 10;
      const arch = Math.sin(Math.PI * progress) ** 2;
      return {
        offset: progress,
        transform: `translate(${dx * (1 - progress)}px,${dy * (1 - progress) - lift * arch}px) scale(${1 + (sx - 1) * (1 - progress)},${1 + (sy - 1) * (1 - progress)})`,
      };
    })
    : [{ transform: `translate(${dx}px,${dy}px) scale(${sx},${sy})` }, { transform: "none" }];
  activeAnimations.push(element.animate(keyframes, { duration, easing: moveEase }));
}

function pinActions(): void {
  const actions = app.querySelector<HTMLElement>("#auth-welcome-actions")!;
  const box = app.querySelector<HTMLElement>(".preview-auth-layout")!.getBoundingClientRect();
  const rect = actions.getBoundingClientRect();
  actions.style.position = "absolute";
  actions.style.left = `${rect.left - box.left}px`;
  actions.style.top = `${rect.top - box.top}px`;
  actions.style.width = `${rect.width}px`;
  actions.style.marginTop = "0";
}

function clearActionPin(): void {
  app.querySelector<HTMLElement>("#auth-welcome-actions")!.removeAttribute("style");
}

function pinContent(): void {
  const content = app.querySelector<HTMLElement>(".auth-content")!;
  const box = app.querySelector<HTMLElement>(".preview-auth-layout")!.getBoundingClientRect();
  const rect = content.getBoundingClientRect();
  content.style.position = "absolute";
  content.style.left = `${rect.left - box.left}px`;
  content.style.top = `${rect.top - box.top}px`;
  content.style.width = `${rect.width}px`;
  content.style.height = `${rect.height}px`;
}

function clearContentPin(): void {
  const content = app.querySelector<HTMLElement>(".auth-content")!;
  for (const property of ["position", "left", "top", "width", "height"] as const) content.style[property] = "";
}

async function navigate(next: Mode, instant = false): Promise<void> {
  if (next === mode) return;
  const from = mode;
  const run = ++motionRun;
  const entry = app.querySelector<HTMLElement>("#auth-entry")!;
  const content = app.querySelector<HTMLElement>(".auth-content")!;
  const actions = app.querySelector<HTMLElement>("#auth-welcome-actions")!;
  const logo = app.querySelector<HTMLImageElement>(".auth-brand img")!;
  const name = app.querySelector<HTMLElement>("#auth-brand-name")!;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const firstLogo = logo.getBoundingClientRect();
  const firstName = name.getBoundingClientRect();
  const elements = formElements();
  const previous = elements.map(element => ({
    element,
    opacity: getComputedStyle(element).opacity,
    transform: getComputedStyle(element).transform,
  }));
  cancelMotion();
  if (from === "welcome" && next !== "welcome") pinActions();
  if (from !== "welcome" && next === "welcome") pinContent();
  mode = next;
  notice = "";
  entry.dataset.mode = mode;
  entry.setAttribute("aria-labelledby", mode === "welcome" ? "auth-brand-name" : "auth-heading");
  actions.inert = mode !== "welcome";
  actions.setAttribute("aria-hidden", String(mode !== "welcome"));
  if (next === "welcome") clearActionPin();
  if (next !== "welcome") clearContentPin();

  if (!shared(from, next)) {
    renderPanel();
    notifyParent();
    return;
  }

  content.style.visibility = "visible";
  content.inert = next === "welcome";
  content.setAttribute("aria-hidden", String(next === "welcome"));
  notifyParent();
  if (reduced || instant) {
    if (next === "welcome") { content.style.visibility = "hidden"; clearContentPin(); }
    focusMode(next);
    return;
  }

  const mobile = size === "mobile";
  const duration = mobile ? 420 : 560;
  flip(logo, firstLogo, mobile ? 420 : 480, next === "welcome" ? (mobile ? 30 : 60) : 0);
  flip(name, firstName, duration);
  const distance = mobile ? 8 : 14;
  const headingDelay = mobile ? 220 : 260;
  previous.forEach(({ element, opacity, transform }, index) => {
    const entering = next === "login";
    const startOpacity = from === "welcome" && entering ? "0" : opacity;
    const startTransform = from === "welcome" && entering
      ? `translate${mobile ? "Y" : "X"}(${distance}px)` : transform;
    const endTransform = entering ? "none" : `translate${mobile ? "Y" : "X"}(${distance}px)`;
    const delay = entering ? headingDelay + Math.min(index, 5) * (mobile ? 20 : 26) : 0;
    activeAnimations.push(element.animate([
      { opacity: startOpacity, transform: startTransform },
      { opacity: entering ? "1" : "0", transform: endTransform },
    ], { duration: entering ? (mobile ? 200 : 220) : 180, delay, easing: enterEase, fill: "both" }));
  });
  const currentAnimations = [...activeAnimations];
  await Promise.all(currentAnimations.map(animation => animation.finished.catch(() => undefined)));
  if (run !== motionRun) return;
  if (next === "welcome") { content.style.visibility = "hidden"; clearContentPin(); }
  cancelMotion();
  focusMode(next);
}

function focusMode(next: Mode): void {
  if (next === "welcome") app.querySelector<HTMLButtonElement>("#auth-start-login")?.focus({ preventScroll: true });
  else app.querySelector<HTMLHeadingElement>("#auth-heading")?.focus({ preventScroll: true });
}

async function action(value: string, instant = false): Promise<void> {
  if (value === "offline") { app.querySelector<HTMLDialogElement>("dialog")!.showModal(); return; }
  if (value === "close-dialog") { app.querySelector<HTMLDialogElement>("dialog")!.close(); return; }
  if (value === "resend") {
    notice = t("authResendSent");
    app.querySelector<HTMLElement>("#account-message")!.textContent = notice;
    return;
  }
  if (isMode(value)) {
    const dialog = app.querySelector<HTMLDialogElement>("dialog")!;
    if (dialog.open) dialog.close();
    await navigate(value, instant);
  }
}

if (params.get("embed") === "1") {
  mountEmbedded();
  window.addEventListener("message", event => {
    if (event.origin !== location.origin || event.source !== parent) return;
    if (event.data?.type === "preview-mode" && isMode(event.data.mode)) void navigate(event.data.mode);
    if (event.data?.type === "preview-theme" && (event.data.theme === "light" || event.data.theme === "dark")) {
      theme = event.data.theme;
      document.documentElement.dataset.theme = theme;
    }
  });
} else {
  document.documentElement.lang = language;
  renderToolbar();
  window.addEventListener("message", event => {
    if (event.origin !== location.origin || event.source !== app.querySelector<HTMLIFrameElement>("#preview-frame")?.contentWindow) return;
    if (event.data?.type !== "preview-current-mode" || !isMode(event.data.mode)) return;
    mode = event.data.mode;
    syncUrl();
    const selector = app.querySelector<HTMLSelectElement>("#preview-screen");
    if (selector && modes.includes(mode)) selector.value = mode;
  });
}
