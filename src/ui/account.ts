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
    <div class="auth-layout">
      <div class="auth-surfaces" aria-hidden="true"><span></span><span></span></div>
      <div class="auth-brand-area"><div class="auth-brand"><img src="${logoUrl}" alt="" /><span id="auth-brand-name">Autumn Reader</span></div></div>
      <div class="auth-content"><div class="auth-card">
      <h1 id="auth-heading" tabindex="-1"></h1>
      <p id="auth-description" class="auth-explanation" hidden></p>
      <p id="account-state" role="status" aria-live="polite" hidden></p>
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
      <div id="auth-welcome-actions" class="auth-welcome-actions">
        <button id="auth-start-login" class="auth-primary" type="button">${t("authSignIn")}</button>
        <button id="auth-start-offline" class="auth-secondary" type="button">${t("authContinueOffline")}</button>
      </div>
    </div>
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
  const moveEase = "cubic-bezier(.77,0,.175,1)";
  const enterEase = "cubic-bezier(.23,1,.32,1)";
  let motionRun = 0;
  let activeAnimations: Animation[] = [];
  const shared = (from: string, to: string): boolean =>
    (from === "welcome" && to === "login") || (from === "login" && to === "welcome");

  function formElements(): HTMLElement[] {
    const card = find<HTMLElement>(".auth-card");
    return [
      card.querySelector<HTMLElement>("#auth-heading"),
      ...card.querySelectorAll<HTMLElement>("#account-form > label:not([hidden])"),
      card.querySelector<HTMLElement>("#auth-recover"),
      card.querySelector<HTMLElement>("#auth-submit"),
      card.querySelector<HTMLElement>("#auth-google-block"),
      card.querySelector<HTMLElement>("#auth-switch-note"),
    ].filter((element): element is HTMLElement => element !== null && !element.hidden);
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
    const actions = find<HTMLElement>("#auth-welcome-actions");
    const box = find<HTMLElement>(".auth-layout").getBoundingClientRect();
    const rect = actions.getBoundingClientRect();
    actions.style.position = "absolute";
    actions.style.left = `${rect.left - box.left}px`;
    actions.style.top = `${rect.top - box.top}px`;
    actions.style.width = `${rect.width}px`;
    actions.style.marginTop = "0";
  }

  function clearActionPin(): void {
    find<HTMLElement>("#auth-welcome-actions").removeAttribute("style");
  }

  function pinContent(): void {
    const content = find<HTMLElement>(".auth-content");
    const box = find<HTMLElement>(".auth-layout").getBoundingClientRect();
    const rect = content.getBoundingClientRect();
    content.style.position = "absolute";
    content.style.left = `${rect.left - box.left}px`;
    content.style.top = `${rect.top - box.top}px`;
    content.style.width = `${rect.width}px`;
    content.style.height = `${rect.height}px`;
  }

  function clearContentPin(): void {
    const content = find<HTMLElement>(".auth-content");
    for (const property of ["position", "left", "top", "width", "height"] as const) content.style[property] = "";
  }

  function animateLayout(
    next: string,
    firstLogo: DOMRect,
    firstName: DOMRect,
    previous: { element: HTMLElement; opacity: string; transform: string }[],
    run: number,
    retargeting: boolean,
  ): void {
    const content = find<HTMLElement>(".auth-content");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    content.style.visibility = "visible";
    if (reduced) {
      if (next === "welcome") { content.style.visibility = "hidden"; clearContentPin(); }
      focusMode(next);
      return;
    }
    const mobile = window.matchMedia("(max-width: 780px)").matches;
    const duration = mobile ? 420 : 560;
    flip(find<HTMLImageElement>(".auth-brand img"), firstLogo, mobile ? 420 : 480, next === "welcome" ? (mobile ? 30 : 60) : 0);
    flip(find<HTMLElement>("#auth-brand-name"), firstName, duration);
    const distance = mobile ? 8 : 14;
    const headingDelay = mobile ? 220 : 260;
    previous.forEach(({ element, opacity, transform }, index) => {
      const entering = next === "login";
      const startOpacity = entering && !retargeting ? "0" : opacity;
      const startTransform = entering && !retargeting ? `translate${mobile ? "Y" : "X"}(${distance}px)` : transform;
      const endTransform = entering ? "none" : `translate${mobile ? "Y" : "X"}(${distance}px)`;
      const delay = entering ? headingDelay + Math.min(index, 5) * (mobile ? 20 : 26) : 0;
      activeAnimations.push(element.animate([
        { opacity: startOpacity, transform: startTransform },
        { opacity: entering ? "1" : "0", transform: endTransform },
      ], { duration: entering ? (mobile ? 200 : 220) : 180, delay, easing: enterEase, fill: "both" }));
    });
    const currentAnimations = [...activeAnimations];
    void Promise.all(currentAnimations.map(animation => animation.finished.catch(() => undefined))).then(() => {
      if (run !== motionRun) return;
      if (next === "welcome") { content.style.visibility = "hidden"; clearContentPin(); }
      else clearActionPin();
      cancelMotion();
      focusMode(next);
    });
  }

  function focusMode(next: string): void {
    if (next === "welcome") find<HTMLButtonElement>("#auth-start-login").focus({ preventScroll: true });
    else find<HTMLElement>("#auth-heading").focus({ preventScroll: true });
  }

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
    const loading = state.status === "loading";
    const activeMode = loading ? "loading" : state.recovery ? "reset" : mode;
    const previousMode = entry.dataset.mode;
    const modeChanged = previousMode !== activeMode;
    const sharedChange = Boolean(previousMode && shared(previousMode, activeMode) && !entry.hidden && !open);
    const firstLogo = sharedChange ? find<HTMLImageElement>(".auth-brand img").getBoundingClientRect() : null;
    const firstName = sharedChange ? find<HTMLElement>("#auth-brand-name").getBoundingClientRect() : null;
    const previous = sharedChange ? formElements().map(element => ({
      element,
      opacity: getComputedStyle(element).opacity,
      transform: getComputedStyle(element).transform,
    })) : [];
    const retargeting = activeAnimations.length > 0;
    if (modeChanged || open) {
      ++motionRun;
      cancelMotion();
      find<HTMLElement>(".auth-card").getAnimations().forEach(animation => animation.cancel());
      if (sharedChange && previousMode === "welcome") pinActions();
      if (sharedChange && previousMode === "login") pinContent();
      if (activeMode === "welcome" || !sharedChange) clearActionPin();
      if (activeMode !== "welcome" || !sharedChange) clearContentPin();
    }
    entry.hidden = open;
    shell.hidden = !open;
    if (open && state.ownerId) enteredOwner = state.ownerId;
    entry.dataset.mode = activeMode;
    entry.setAttribute("aria-labelledby", activeMode === "welcome" ? "auth-brand-name" : "auth-heading");
    if (previousMode && modeChanged && !sharedChange && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const card = find(".auth-card");
      card.getAnimations().forEach(animation => animation.cancel());
      card.animate([
        { opacity: 0, transform: "translateY(8px)" },
        { opacity: 1, transform: "translateY(0)" },
      ], { duration: 200, easing: "cubic-bezier(.22,1,.36,1)" });
    }
    const heading = find("#auth-heading");
    heading.hidden = false;
    heading.textContent = loading ? t("authOpening") : state.recovery ? t("authChoosePassword") : {
      welcome: t("authSignIn"), login: t("authSignIn"), register: t("authCreateAccount"),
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
    find("#auth-welcome-actions").hidden = loading || state.recovery;
    form.hidden = loading || state.recovery || mode === "verify" || mode === "done";
    tokenForm.hidden = loading || state.recovery || mode !== "verify";
    passwordForm.hidden = !state.recovery;
    find("#auth-complete").hidden = loading || state.recovery || mode !== "done";
    find("#auth-complete").textContent = state.status === "authenticated" ? t("authOpenLibrary") : t("authSignIn");
    find("#auth-google-block").hidden = loading || state.recovery || (mode !== "welcome" && mode !== "login");
    find("#auth-switch-note").hidden = loading || state.recovery || (mode !== "welcome" && mode !== "login" && mode !== "register");
    find("#auth-switch-copy").textContent = mode === "register" ? t("authHasAccount") : t("authNoAccount");
    find("#auth-register-tab").hidden = mode !== "welcome" && mode !== "login";
    find("#auth-login-tab").hidden = mode !== "register";
    find("#auth-password-label").hidden = mode === "recover";
    find("#auth-username-label").hidden = mode !== "register";
    password.autocomplete = mode === "register" ? "new-password" : "current-password";
    find("#auth-submit").textContent = mode === "register" ? t("authCreateAccount") : mode === "recover" ? t("authSendCode") : t("authSignIn");
    find("#auth-recover").hidden = mode !== "welcome" && mode !== "login";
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
    const content = find<HTMLElement>(".auth-content");
    const actions = find<HTMLElement>("#auth-welcome-actions");
    const brand = find<HTMLElement>(".auth-brand");
    content.inert = activeMode === "welcome";
    content.setAttribute("aria-hidden", String(activeMode === "welcome"));
    actions.inert = activeMode !== "welcome";
    actions.setAttribute("aria-hidden", String(activeMode !== "welcome"));
    if (activeMode === "login") {
      brand.setAttribute("role", "button");
      brand.setAttribute("aria-label", t("back"));
      brand.tabIndex = 0;
    } else {
      brand.removeAttribute("role");
      brand.removeAttribute("aria-label");
      brand.removeAttribute("tabindex");
    }
    if (sharedChange && firstLogo && firstName) animateLayout(activeMode, firstLogo, firstName, previous, motionRun, retargeting);
    else if (modeChanged || !previousMode || open) content.style.visibility = activeMode === "welcome" ? "hidden" : "visible";
    if (previousMode && modeChanged && !sharedChange && activeMode !== "welcome" && activeMode !== "loading") heading.focus();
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
  const brand = find<HTMLElement>(".auth-brand");
  brand.addEventListener("click", () => { if (mode === "login") select("welcome"); });
  brand.addEventListener("keydown", event => {
    if (mode !== "login" || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    select("welcome");
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || mode !== "login" || entry.hidden || offlineDialog.open) return;
    event.preventDefault();
    select("welcome");
  });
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
  window.addEventListener("resize", () => {
    if (!activeAnimations.length) return;
    ++motionRun;
    cancelMotion();
    clearActionPin();
    clearContentPin();
    find<HTMLElement>(".auth-content").style.visibility = entry.dataset.mode === "welcome" ? "hidden" : "visible";
  });
}
