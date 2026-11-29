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

function panel(): string {
  if (mode === "welcome") return `<div id="auth-welcome-actions" class="auth-welcome-actions"><button id="auth-start-login" class="auth-primary" data-action="login" type="button">${t("authSignIn")}</button><button id="auth-start-offline" class="auth-secondary" data-action="offline" type="button">${t("authContinueOffline")}</button></div>`;
  if (mode === "login" || mode === "register") {
    const registering = mode === "register";
    return `<form id="account-form" class="cloud-form">
      ${registering ? `<label id="auth-username-label">${t("username")}<input name="username" autocomplete="username" minlength="3" maxlength="30" pattern="[a-z0-9_]{3,30}" autocapitalize="none" spellcheck="false" required /><small>${t("authUsernameHelp")}</small></label>` : ""}
      ${formField(t("authEmail"), "email", "email", `autocomplete="email" maxlength="254" value="${escapeHtml(email)}"`)}
      ${registering ? formField(t("authPassword"), "password", "password", 'autocomplete="new-password" minlength="8" maxlength="128"') : `<label id="auth-password-label">${t("authPassword")}<input name="password" type="password" autocomplete="current-password" minlength="8" maxlength="128" required /></label>`}
      ${registering ? "" : `<button id="auth-recover" class="auth-link auth-forgot" data-action="recover" type="button">${t("authForgotPassword")}</button>`}
      <button id="auth-submit" class="auth-primary" type="submit">${t(registering ? "authCreateAccount" : "authSignIn")}</button>
    </form>${registering ? "" : `<div id="auth-google-block"><button id="auth-google" class="auth-google-button" data-action="library" type="button"><span class="auth-google-mark" aria-hidden="true">G</span><span class="auth-google-label">${t("authContinueGoogle")}</span></button></div>`}
    <div id="auth-switch-note" class="auth-switch-note"><span id="auth-switch-copy">${t(registering ? "authHasAccount" : "authNoAccount")}</span><button id="${registering ? "auth-login-tab" : "auth-register-tab"}" class="auth-link" data-action="${registering ? "login" : "register"}" type="button">${t(registering ? "authSignInLink" : "authSignUpLink")}</button></div>`;
  }
  if (mode === "recover") return `<p id="auth-description" class="auth-explanation">${t("authRecoverExplanation")}</p><form id="account-form" class="cloud-form">${formField(t("authEmail"), "email", "email", `autocomplete="email" maxlength="254" value="${escapeHtml(email)}"`)}<button id="auth-submit" class="auth-primary" type="submit">${t("authSendCode")}</button></form><button id="auth-back" class="auth-link auth-back" data-action="login" type="button">${t("authBack")}</button>`;
  if (mode === "verify") return `<p id="auth-description" class="auth-explanation">${t(verificationType === "signup" ? "authVerifyExplanation" : "authRecoveryVerifyExplanation")}</p><form id="email-token-form" class="cloud-form"><div class="auth-code-destination"><span>${t("authEmailSentTo")}</span><strong id="auth-code-email">${escapeHtml(email || "lector@example.com")}</strong></div>${formField(t("authEmailCode"), "token", "text", 'autocomplete="one-time-code" maxlength="2000"')}<button class="auth-primary" type="submit">${t("authVerifyCode")}</button><div class="auth-resend"><button id="auth-resend" class="auth-link" data-action="resend" type="button">${t("authResendCode")}</button><p id="auth-resend-note"></p></div></form><button id="auth-back" class="auth-link auth-back" data-action="login" type="button">${t("authBack")}</button>`;
  if (mode === "done") return `<button id="auth-complete" class="auth-primary" data-action="library" type="button">${t("authOpenLibrary")}</button>`;
  return `<button class="auth-primary" data-action="welcome" type="button">${t("authBack")}</button>`;
}

function renderEmbedded(): void {
  document.documentElement.dataset.theme = theme;
  document.documentElement.lang = language;
  document.documentElement.classList.toggle("android-app", size === "mobile");
  document.body.className = "preview-embedded";
  app.innerHTML = `<section id="auth-entry" class="auth-entry preview-auth-entry" data-mode="${mode}" aria-labelledby="${mode === "welcome" ? "auth-brand-name" : "auth-heading"}">
    <div class="auth-brand-area"><div class="auth-brand"><img src="${logoUrl}" alt="" /><span id="auth-brand-name">Autumn Reader</span></div></div>
    <div class="auth-content"><div class="auth-card">${mode === "welcome" ? "" : `<h1 id="auth-heading" tabindex="-1">${title(mode)}</h1>`}${panel()}<p id="account-message" role="status" aria-live="polite">${escapeHtml(notice)}</p></div></div>
    <dialog id="auth-offline-confirm" class="auth-confirm-dialog" aria-labelledby="auth-offline-title"><h2 id="auth-offline-title">${t("authOfflineWarning")}</h2><div class="auth-dialog-actions"><button id="auth-offline-back" class="auth-secondary" data-action="close-dialog" type="button">${t("back")}</button><button id="auth-offline-continue" class="auth-primary" data-action="library" type="button">${t("authContinue")}</button></div></dialog>
  </section>`;
  app.querySelectorAll<HTMLButtonElement>("[data-action]").forEach(button => button.addEventListener("click", () => { void action(button.dataset.action!); }));
  app.querySelector<HTMLFormElement>("form")?.addEventListener("submit", event => {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    if (!form.reportValidity()) return;
    const values = new FormData(form);
    const enteredEmail = String(values.get("email") || "");
    if (enteredEmail) { email = enteredEmail; sessionStorage.setItem("autumn-welcome-preview-email", email); }
    if (mode === "register" || mode === "recover") {
      verificationType = mode === "register" ? "signup" : "recovery";
      void navigate("verify");
    } else if (mode === "verify") {
      if (String(values.get("token")) !== "123456") { notice = copy.invalid; renderEmbedded(); return; }
      void navigate("done");
    } else void navigate("library");
  });
  parent.postMessage({ type: "preview-current-mode", mode }, location.origin);
}

async function navigate(next: Mode): Promise<void> {
  if (next === mode) return;
  const update = () => { mode = next; notice = ""; renderEmbedded(); };
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) update();
  else if (document.startViewTransition) await document.startViewTransition(update).finished;
  else {
    const oldEntry = app.querySelector<HTMLElement>("#auth-entry")!;
    await oldEntry.animate([
      { opacity: 1, transform: "translateY(0)" },
      { opacity: 0, transform: "translateY(-8px)" },
    ], { duration: 140, easing: "cubic-bezier(.7,0,.84,0)" }).finished;
    update();
    await app.querySelector<HTMLElement>("#auth-entry")!.animate([
      { opacity: 0, transform: "translateY(8px)" },
      { opacity: 1, transform: "translateY(0)" },
    ], { duration: 220, easing: "cubic-bezier(.22,1,.36,1)" }).finished;
  }
  if (next === "welcome") app.querySelector<HTMLButtonElement>("#auth-start-login")?.focus({ preventScroll: true });
  else app.querySelector<HTMLHeadingElement>("#auth-heading")?.focus({ preventScroll: true });
}

async function action(value: string): Promise<void> {
  if (value === "offline") { app.querySelector<HTMLDialogElement>("dialog")!.showModal(); return; }
  if (value === "close-dialog") { app.querySelector<HTMLDialogElement>("dialog")!.close(); return; }
  if (value === "resend") { notice = t("authResendSent"); renderEmbedded(); return; }
  if (isMode(value)) {
    app.querySelector<HTMLDialogElement>("dialog")?.close();
    await navigate(value);
  }
}

if (params.get("embed") === "1") {
  renderEmbedded();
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
