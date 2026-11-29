import { auth, type AuthState } from "../services/auth";
import { cloudConfigured } from "../services/client";
import { errorMessage } from "../services/errors";
import logoUrl from "../../src-tauri/icons/icon.png";
import { t } from "../i18n";
import { connectivity } from "../services/connectivity";

type EntryMode = "welcome" | "login" | "register" | "recover" | "verify" | "done";
type VerificationType = "signup" | "recovery";
type ResendState = {
  email: string;
  type: VerificationType;
  count: number;
  availableAt: number;
};

const pendingVerificationKey = "autumn-pending-verification";
const pendingEmailKey = "autumn-pending-email";
const resendStateKey = "autumn-verification-resend-state";
const resendCooldownMs = 60_000;
const maxResends = 3;

export function mountAccount(
  root: HTMLElement,
  shell: HTMLElement,
  settings: HTMLElement,
  openLibrary: () => void,
): void {
  const entry = document.createElement("section");
  entry.id = "auth-entry";
  entry.className = "auth-entry";
  entry.setAttribute("aria-labelledby", "auth-heading");
  entry.innerHTML = `
    <div class="auth-brand-area"><div class="auth-brand"><img src="${logoUrl}" alt="" /><span id="auth-brand-name">Autumn Reader</span></div></div>
    <div class="auth-content"><div class="auth-card">
      <h1 id="auth-heading" tabindex="-1"></h1>
      <p id="auth-description" class="auth-explanation" hidden></p>
      <p id="account-state" role="status" aria-live="polite" hidden></p>
      <div id="auth-welcome-actions" class="auth-welcome-actions">
        <button id="auth-start-login" class="auth-primary" type="button">${t("authSignIn")}</button>
        <button id="auth-start-offline" class="auth-secondary" type="button">${t("authContinueOffline")}</button>
      </div>
      <form id="account-form" class="cloud-form" hidden>
        <label id="auth-username-label" hidden>${t("username")}<input name="username" autocomplete="username" minlength="3" maxlength="30" pattern="[a-z0-9_]{3,30}" autocapitalize="none" spellcheck="false" required disabled /><small>${t("authUsernameHelp")}</small></label>
        <label>${t("authEmail")}<input name="email" type="email" autocomplete="email" maxlength="254" required /></label>
        <label id="auth-password-label">${t("authPassword")}<input name="password" type="password" autocomplete="current-password" minlength="8" maxlength="128" required /></label>
        <button id="auth-recover" class="auth-link auth-forgot" type="button">${t("authForgotPassword")}</button>
        <button id="auth-submit" class="auth-primary" type="submit">${t("authSignIn")}</button>
      </form>
      <div id="auth-google-block">
        <button id="auth-google" class="auth-google-button" type="button">
          <span class="auth-google-mark" aria-hidden="true">G</span>
          <span class="auth-google-label">${t("authContinueGoogle")}</span>
        </button>
      </div>
      <div id="auth-switch-note" class="auth-switch-note">
        <span id="auth-switch-copy"></span>
        <button id="auth-register-tab" class="auth-link" type="button">${t("authSignUpLink")}</button>
        <button id="auth-login-tab" class="auth-link" type="button" hidden>${t("authSignInLink")}</button>
      </div>
      <form id="email-token-form" class="cloud-form" hidden>
        <div class="auth-code-destination"><span>${t("authEmailSentTo")}</span><strong id="auth-code-email"></strong></div>
        <label class="auth-code-field">${t("authEmailCode")}<input name="token" autocomplete="one-time-code" maxlength="2000" required /></label>
        <button type="submit" class="auth-primary">${t("authVerifyCode")}</button>
        <div class="auth-resend"><button id="auth-resend" class="auth-link" type="button" aria-describedby="auth-resend-note">${t("authResendCode")}</button><p id="auth-resend-note"></p></div>
      </form>
      <form id="password-form" class="cloud-form" hidden>
        <label>${t("authNewPassword")}<input name="password" type="password" autocomplete="new-password" minlength="8" maxlength="128" required /></label>
        <button class="auth-primary" type="submit">${t("authSavePassword")}</button>
      </form>
      <button id="auth-complete" class="auth-primary" type="button" hidden>${t("authOpenLibrary")}</button>
      <button id="auth-back" class="auth-link auth-back" type="button" hidden>${t("authBack")}</button>
      <p id="account-message" role="status" aria-live="polite"></p>
    </div></div>
    <dialog id="auth-offline-confirm" class="auth-confirm-dialog" aria-labelledby="auth-offline-title">
      <h2 id="auth-offline-title">${t("authOfflineWarning")}</h2>
      <div class="auth-dialog-actions"><button id="auth-offline-back" class="auth-secondary" type="button">${t("back")}</button><button id="auth-offline-continue" class="auth-primary" type="button">${t("authContinue")}</button></div>
    </dialog>`;
  root.insertBefore(entry, shell);
  const accountSettings = document.createElement("section");
  accountSettings.className = "settings-session account-settings";
  accountSettings.innerHTML = `<button id="account-logout" class="secondary-button" type="button">${t("authLogout")}</button>`;
  settings.append(accountSettings);
  const find = <T extends HTMLElement>(selector: string): T =>
    entry.querySelector<T>(selector)!;
  const form = find<HTMLFormElement>("#account-form");
  const googleButton = find<HTMLButtonElement>("#auth-google");
  const googleLabel = googleButton.querySelector<HTMLElement>(".auth-google-label")!;
  const password = form.querySelector<HTMLInputElement>('[name="password"]')!;
  const tokenForm = find<HTMLFormElement>("#email-token-form");
  const resendButton = find<HTMLButtonElement>("#auth-resend");
  const resendNote = find<HTMLParagraphElement>("#auth-resend-note");
  const codeEmail = find<HTMLElement>("#auth-code-email");
  const passwordForm = find<HTMLFormElement>("#password-form");
  const username = form.querySelector<HTMLInputElement>('[name="username"]')!;
  let verificationType: VerificationType = "signup";
  const logout =
    accountSettings.querySelector<HTMLButtonElement>("#account-logout")!;
  let mode: EntryMode = "welcome";
  let busy = false;
  let googleBusy = false;
  let enteredOwner: string | undefined;
  let previousOwner: string | null | undefined;
  let resendTimer: number | undefined;
  const message = (text: string): void => {
    find("#account-message").textContent = text;
  };

  function pendingEmail(): string {
    return localStorage.getItem(pendingEmailKey)?.trim() ?? "";
  }

  function readResendState(): ResendState {
    const email = pendingEmail();
    try {
      const value = JSON.parse(localStorage.getItem(resendStateKey) ?? "null") as Partial<ResendState> | null;
      if (
        value?.email === email &&
        value.type === verificationType &&
        Number.isInteger(value.count) &&
        typeof value.availableAt === "number"
      ) {
        return {
          email,
          type: verificationType,
          count: Math.min(maxResends, Math.max(0, value.count!)),
          availableAt: Math.max(0, value.availableAt),
        };
      }
    } catch { /* Replace malformed local state below. */ }
    return { email, type: verificationType, count: 0, availableAt: 0 };
  }

  function saveResendState(value: ResendState): void {
    localStorage.setItem(resendStateKey, JSON.stringify(value));
  }

  function clearResendTimer(): void {
    if (resendTimer !== undefined) window.clearInterval(resendTimer);
    resendTimer = undefined;
  }

  function updateResendUi(state: AuthState): void {
    if (mode !== "verify") {
      clearResendTimer();
      return;
    }
    const resend = readResendState();
    const remainingSeconds = Math.max(0, Math.ceil((resend.availableAt - Date.now()) / 1000));
    codeEmail.textContent = resend.email;
    resendNote.textContent = resend.count >= maxResends
      ? t("authResendLimit")
      : t("authResendsAvailable", { count: maxResends - resend.count });
    resendButton.textContent = resend.count >= maxResends
      ? t("authResendLimitShort")
      : remainingSeconds > 0
        ? t("authResendIn", { seconds: remainingSeconds })
        : t("authResendCode");
    resendButton.disabled =
      busy ||
      state.status === "loading" ||
      !cloudConfigured ||
      !connectivity.usable ||
      !resend.email ||
      resend.count >= maxResends ||
      remainingSeconds > 0;
    if (remainingSeconds > 0 && resendTimer === undefined) {
      resendTimer = window.setInterval(() => {
        updateResendUi(auth.state);
        if (readResendState().availableAt <= Date.now()) clearResendTimer();
      }, 1000);
    } else if (remainingSeconds === 0) {
      clearResendTimer();
    }
  }

  function clearVerification(): void {
    localStorage.removeItem(pendingVerificationKey);
    localStorage.removeItem(pendingEmailKey);
    localStorage.removeItem(resendStateKey);
    clearResendTimer();
  }

  function beginVerification(type: VerificationType, email: string): void {
    const normalizedEmail = email.trim();
    mode = "verify";
    verificationType = type;
    localStorage.setItem(pendingVerificationKey, type);
    localStorage.setItem(pendingEmailKey, normalizedEmail);
    saveResendState({
      email: normalizedEmail,
      type,
      count: 0,
      availableAt: Date.now() + resendCooldownMs,
    });
  }

  function render(state: AuthState): void {
    if (previousOwner !== state.ownerId) {
      previousOwner = state.ownerId;
      enteredOwner = undefined;
    }
    const canReadCached =
      (state.status === "offline" || state.status === "expired") &&
      Boolean(state.ownerId) &&
      (state.status === "offline" || !connectivity.usable || enteredOwner === state.ownerId);
    const open = state.status !== "loading" && !state.recovery && !busy && mode !== "done" &&
      (state.status === "authenticated" || state.status === "local" || canReadCached);
    entry.hidden = open;
    shell.hidden = !open;
    if (open && state.ownerId) enteredOwner = state.ownerId;
    const loading = state.status === "loading";
    const activeMode = loading ? "loading" : state.recovery ? "reset" : mode;
    const previousMode = entry.dataset.mode;
    entry.dataset.mode = activeMode;
    entry.setAttribute("aria-labelledby", activeMode === "welcome" ? "auth-brand-name" : "auth-heading");
    if (previousMode && previousMode !== activeMode && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const card = find(".auth-card");
      card.getAnimations().forEach(animation => animation.cancel());
      card.animate([
        { opacity: 0, transform: "translateY(8px)" },
        { opacity: 1, transform: "translateY(0)" },
      ], { duration: 200, easing: "cubic-bezier(.22,1,.36,1)" });
    }
    const heading = find("#auth-heading");
    heading.hidden = mode === "welcome" && !loading && !state.recovery;
    heading.textContent = loading ? t("authOpening") : state.recovery ? t("authChoosePassword") : {
      welcome: "", login: t("authSignIn"), register: t("authCreateAccount"),
      recover: t("authRecoverPassword"), verify: t("authCheckEmail"), done: t("authEmailVerified"),
    }[mode];
    const description = find("#auth-description");
    description.hidden = !state.recovery && mode !== "recover" && mode !== "verify";
    description.textContent = state.recovery ? t("authNewPasswordHelp") : mode === "recover"
      ? t("authRecoverExplanation") : mode === "verify"
        ? t(verificationType === "signup" ? "authVerifyExplanation" : "authRecoveryVerifyExplanation") : "";
    const accountState = find("#account-state");
    accountState.textContent = loading ? t("authChecking") : !cloudConfigured && mode !== "welcome"
      ? t("authUnconfigured") : state.status === "offline" && mode !== "welcome"
        ? t("authOfflineAccess") : state.status === "expired" && mode !== "welcome"
          ? t("authExpired") : "";
    accountState.hidden = !accountState.textContent;
    find("#auth-welcome-actions").hidden = loading || state.recovery || mode !== "welcome";
    form.hidden = loading || state.recovery || mode === "welcome" || mode === "verify" || mode === "done";
    tokenForm.hidden = loading || state.recovery || mode !== "verify";
    passwordForm.hidden = !state.recovery;
    find("#auth-complete").hidden = loading || state.recovery || mode !== "done";
    find("#auth-complete").textContent = state.status === "authenticated" ? t("authOpenLibrary") : t("authSignIn");
    find("#auth-google-block").hidden = loading || state.recovery || mode !== "login";
    find("#auth-switch-note").hidden = loading || state.recovery || (mode !== "login" && mode !== "register");
    find("#auth-switch-copy").textContent = mode === "register" ? t("authHasAccount") : t("authNoAccount");
    find("#auth-register-tab").hidden = mode !== "login";
    find("#auth-login-tab").hidden = mode !== "register";
    find("#auth-password-label").hidden = mode === "recover";
    find("#auth-username-label").hidden = mode !== "register";
    password.autocomplete = mode === "register" ? "new-password" : "current-password";
    find("#auth-submit").textContent = mode === "register" ? t("authCreateAccount") : mode === "recover" ? t("authSendCode") : t("authSignIn");
    find("#auth-recover").hidden = mode !== "login";
    find("#auth-back").hidden = loading || state.recovery || (mode !== "verify" && mode !== "recover");
    entry.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input, button").forEach((control) => {
      control.disabled = busy || loading || (!cloudConfigured && ![
        "auth-start-login", "auth-start-offline", "auth-offline-back", "auth-offline-continue",
        "auth-login-tab", "auth-register-tab", "auth-back", "auth-recover",
      ].includes(control.id));
    });
    password.disabled = busy || loading || !cloudConfigured || mode === "recover";
    username.disabled = busy || loading || !cloudConfigured || mode !== "register";
    googleButton.disabled = busy || loading || !cloudConfigured || !connectivity.usable;
    googleLabel.textContent = googleBusy ? t("authGoogleOpening") : t("authContinueGoogle");
    logout.textContent = state.status === "local" ? t("authSignIn") : t("authLogout");
    logout.disabled = busy || loading;
    updateResendUi(state);
    if (previousMode && previousMode !== activeMode && activeMode !== "welcome" && activeMode !== "loading") heading.focus();
  }
  async function run(action: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true;
    render(auth.state);
    message("");
    try {
      await action();
    } catch (error: unknown) {
      message(errorMessage(error));
    } finally {
      busy = false;
      render(auth.state);
      if (mode === "welcome" && !entry.hidden) find("#auth-start-login").focus();
    }
  }
  function select(next: EntryMode): void {
    mode = next;
    if (next !== "verify") {
      clearVerification();
    }
    message("");
    render(auth.state);
  }
  const offlineDialog = find<HTMLDialogElement>("#auth-offline-confirm");
  find("#auth-start-login").addEventListener("click", () => select("login"));
  find("#auth-start-offline").addEventListener("click", () => offlineDialog.showModal());
  find("#auth-offline-back").addEventListener("click", () => offlineDialog.close());
  find("#auth-offline-continue").addEventListener("click", () => {
    offlineDialog.close();
    auth.enterLocal();
  });
  find("#auth-login-tab").addEventListener("click", () => select("login"));
  find("#auth-register-tab").addEventListener("click", () =>
    select("register"),
  );
  find("#auth-recover").addEventListener("click", () => select("recover"));
  find("#auth-back").addEventListener("click", () => select("login"));
  find("#auth-complete").addEventListener("click", () => {
    if (auth.state.status !== "authenticated") { select("login"); return; }
    mode = "welcome";
    render(auth.state);
    openLibrary();
  });
  googleButton.addEventListener("click", () => {
    googleBusy = true;
    void run(() => auth.loginWithGoogle()).finally(() => {
      googleBusy = false;
      render(auth.state);
    });
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const values = new FormData(form);
    const email = String(values.get("email"));
    const credential = String(values.get("password") ?? "");
    void run(async () => {
      if (mode === "recover") {
        await auth.recover(email);
        beginVerification("recovery", email);
      } else if (mode === "register") {
        const signedIn = await auth.register(email, credential, String(values.get("username") ?? ""));
        password.value = "";
        if (!signedIn) {
          beginVerification("signup", email);
        }
      } else {
        try {
          await auth.login(email, credential);
        } catch (error: unknown) {
          if (error instanceof Error && "code" in error && error.code === "email_not_confirmed") {
            beginVerification("signup", email);
            password.value = "";
            return;
          }
          throw error;
        }
        clearVerification();
        form.reset();
      }
    });
  });
  tokenForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const values = new FormData(tokenForm);
    void run(async () => {
      await auth.verifyEmail(
        pendingEmail(),
        String(values.get("token")),
        verificationType,
      );
      if (verificationType === "signup") mode = "done";
      clearVerification();
      tokenForm.reset();
    });
  });
  resendButton.addEventListener("click", () => {
    const resend = readResendState();
    if (
      resend.count >= maxResends ||
      resend.availableAt > Date.now() ||
      !resend.email
    ) return;
    void run(async () => {
      await auth.resendEmail(resend.email, verificationType);
      saveResendState({
        ...resend,
        count: resend.count + 1,
        availableAt: Date.now() + resendCooldownMs,
      });
      message(t("authResendSent"));
    });
  });
  passwordForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const values = new FormData(passwordForm);
    void run(async () => {
      await auth.changePassword(String(values.get("password")));
      mode = "done";
      passwordForm.reset();
    });
  });
  logout.addEventListener("click", () => {
    enteredOwner = undefined;
    mode = "welcome";
    clearVerification();
    if (auth.state.status === "local") {
      auth.leaveLocal();
      find("#auth-start-login").focus();
      return;
    }
    void run(async () => {
      if (cloudConfigured) await auth.logout();
      form.reset();
      tokenForm.reset();
      passwordForm.reset();
    });
  });
  const pendingVerification = localStorage.getItem(pendingVerificationKey);
  if (pendingVerification === "signup" || pendingVerification === "recovery") {
    mode = "verify";
    verificationType = pendingVerification;
    const resend = readResendState();
    saveResendState(resend);
  }
  auth.subscribe(render);
  connectivity.subscribe(() => render(auth.state));
  auth.subscribeOAuth((oauth) => {
    if (oauth.status === "waiting") message(t("authGoogleWaiting"));
    else if (oauth.status === "exchanging") message(t("authGoogleFinishing"));
    else if (oauth.status === "error") message(errorMessage(oauth.error));
    render(auth.state);
  });
  window.addEventListener("online", () => render(auth.state));
  window.addEventListener("offline", () => render(auth.state));
}
