import { auth } from "../services/auth";
import { billing } from "../services/billing";
import { library } from "../services/books";
import { devices, type AccountDevice } from "../services/devices";
import { plans, type AccountPlan, type PlanDefinition } from "../services/plans";
import { errorMessage } from "../services/errors";
import { language, t } from "../i18n";
import leafUrl from "../assets/autumn-leaf.png";
import freeLogoUrl from "../assets/autumn-free-logo.png";
import premiumEmblemUrl from "../assets/autumnpro-logo.png";
import { accountIcon } from "./account-icons";
import { translationService, type TranslationUsage } from "../services/translation";
import { connectivity } from "../services/connectivity";

const size = (bytes: number): string => {
  const unit = bytes >= 1_000_000_000 ? 1_000_000_000 : 1_000_000;
  const value = bytes / unit;
  return `${new Intl.NumberFormat(language, { maximumFractionDigits: value < 10 ? 1 : 0 }).format(value)} ${unit === 1_000_000_000 ? "GB" : "MB"}`;
};
const name = (code: PlanDefinition["code"]): string =>
  t(code === "free" ? "planFree" : "planPremium");
const characters = (value: number): string => new Intl.NumberFormat(language).format(Number.isFinite(value) ? value : 0);

export function mountAccountPlans(accountParent: HTMLElement): { actions: HTMLElement; open(): Promise<void>; refresh(): Promise<void> } {
  const androidApp = billing.isAndroidPlay();
  const section = document.createElement("section");
  section.id = "settings-plan";
  section.className = "account-feature plan-feature";
  section.innerHTML = `<div class="plan-identity"><img class="plan-leaf" src="${leafUrl}" alt="" />
      <div><h3>${t("planSection")}</h3><p class="plan-name"></p><span class="plan-current">${t("planCurrent")}</span><p class="plan-subscription-detail"></p></div></div>
    <div class="plan-usage"><div class="plan-storage-row">${accountIcon("cloud")}
      <div class="plan-storage-detail"><div class="plan-storage-heading"><p class="plan-storage"></p><span class="plan-percent"></span></div>
        <progress class="plan-meter" max="100" value="0" aria-label="${t("planStorage")}"></progress></div></div>
      <div class="plan-devices-row">${accountIcon("device")}<p class="plan-devices"></p>
        <button class="plan-manage-devices" type="button">${t("manageDevices")}${accountIcon("arrow")}</button></div>
      <p class="plan-warning" role="status"></p><div class="plan-sync-feedback"></div></div>
    <div class="plan-actions"><button class="secondary-button plan-compare plan-action" type="button">${accountIcon("plans")}<span>${t("managePlan")}</span>${accountIcon("arrow")}</button></div>`;
  const comparison = document.createElement("dialog");
  comparison.className = "account-dialog plan-dialog plan-comparison-dialog";
  comparison.setAttribute("aria-labelledby", "plan-comparison-title");
  comparison.innerHTML = `<header><div><h2 id="plan-comparison-title">${t("plansTitle")}</h2><p class="plan-dialog-intro">${androidApp ? t("planGoogleCheckout") : `${t("planCheckoutSecure")} ${t("planTaxNote")}`}</p></div><button class="note-close" type="button" aria-label="${t("plansClose")}">×</button></header>
    <div class="plan-dialog-management"></div><div class="plan-cards"></div><p class="plan-cloud-policy">${t("planCloudPolicy")}</p><p class="plan-message" role="status" aria-live="polite"></p>`;
  const translationUsage = document.createElement("section");
  translationUsage.className = "plan-translation-usage";
  translationUsage.hidden = true;
  translationUsage.setAttribute("aria-labelledby", "plan-translation-heading");
  translationUsage.innerHTML = `<div class="plan-ai-heading"><h3 id="plan-translation-heading">${t("planTranslation")}</h3><p>${t("translationUsageHelp")}</p></div>
    <dl><div><dt>${t("planSection")}</dt><dd class="plan-translation-plan"></dd></div><div><dt>${t("translationQuotaMonthly")}</dt><dd class="plan-translation-included"></dd></div><div><dt>${t("translationUsed")}</dt><dd class="plan-translation-used"></dd></div><div><dt>${t("translationRemaining")}</dt><dd class="plan-translation-remaining"></dd></div><div><dt>${t("translationReset",{date:""})}</dt><dd class="plan-translation-reset"></dd></div><div><dt>${t("planTranslation")}</dt><dd class="plan-translation-status"></dd></div></dl>`;
  const deviceDialog = document.createElement("dialog");
  deviceDialog.className = "account-dialog devices-dialog";
  deviceDialog.innerHTML = `<header><h2>${t("deviceListTitle")}</h2><button class="note-close" type="button" aria-label="${t("close")}">×</button></header>
    <p class="device-limit-message" role="status"></p><div class="device-rows"></div><p class="device-message" role="status"></p>`;
  accountParent.append(section, translationUsage);
  document.body.append(comparison, deviceDialog);
  const find = <T extends HTMLElement>(root: HTMLElement, selector: string): T => root.querySelector<T>(selector)!;
  const planName = find<HTMLElement>(section, ".plan-name");
  const subscriptionDetail = find<HTMLElement>(section, ".plan-subscription-detail");
  const storage = find<HTMLElement>(section, ".plan-storage");
  const deviceCount = find<HTMLElement>(section, ".plan-devices");
  const warning = find<HTMLElement>(section, ".plan-warning");
  const meter = find<HTMLProgressElement>(section, ".plan-meter");
  const percent = find<HTMLElement>(section, ".plan-percent");
  const cards = find<HTMLElement>(comparison, ".plan-cards");
  const planMessage = find<HTMLElement>(comparison, ".plan-message");
  const deviceRows = find<HTMLElement>(deviceDialog, ".device-rows");
  const deviceMessage = find<HTMLElement>(deviceDialog, ".device-message");
  const limitMessage = find<HTMLElement>(deviceDialog, ".device-limit-message");
  let generation = 0, deviceLoad = 0;
  let owner: string | null = null;
  let restoredPlayOwner: string | null = null;
  let currentPlan: AccountPlan | undefined;
  let billingBusy = false;
  let checkoutWatch = 0;
  let playSyncFlight: Promise<void> | null = null;
  let foregroundRefreshFlight: Promise<void> | null = null;
  let lastPlaySyncAt = 0;

  async function syncPlayPurchases(quiet = true, force = false): Promise<void> {
    const expectedOwner = auth.state.ownerId;
    if (!billing.isAndroidPlay() || auth.state.status !== "authenticated" || !expectedOwner || !connectivity.usable) return;
    if (playSyncFlight) return playSyncFlight;
    if (!force && Date.now() - lastPlaySyncAt < 15_000) return;
    playSyncFlight = (async () => {
      try {
        const result = await billing.restorePlayPurchases();
        if (auth.state.ownerId !== expectedOwner || auth.state.status !== "authenticated") return;
        lastPlaySyncAt = Date.now();
        restoredPlayOwner = expectedOwner;
        plans.invalidate();
        await refresh();
        if (comparison.open && result.restored > 0) await showPlans();
        if (!quiet && result.pending > 0) planMessage.textContent = t("planRestorePending");
        if (!quiet && result.restored > 0) planMessage.textContent = t("planGoogleVerified");
      } catch (error) {
        restoredPlayOwner = null;
        lastPlaySyncAt = Date.now();
        if (!quiet && comparison.open) planMessage.textContent = playBillingError(error);
      }
    })();
    try { await playSyncFlight; }
    finally { playSyncFlight = null; }
  }

  function playBillingError(error: unknown): string {
    const message = error instanceof Error ? error.message : "";
    if (message === "play_account_mismatch") return t("planGoogleAccountMismatch");
    if (message === "play_purchase_sync_pending" || message === "play_verification_unavailable") return t("planGoogleSyncPending");
    return t("planGoogleRestoreFailed");
  }

  async function watchPlayEntitlement(expectedOwner: string): Promise<void> {
    const token = ++checkoutWatch;
    for (let attempt = 0; attempt < 8; attempt++) {
      await new Promise(resolve => window.setTimeout(resolve, attempt < 4 ? 5_000 : 15_000));
      if (token !== checkoutWatch || auth.state.ownerId !== expectedOwner || auth.state.status !== "authenticated") return;
      if (document.visibilityState === "hidden") continue;
      await syncPlayPurchases(true, true);
      plans.invalidate();
      try {
        const latest = await plans.current();
        if (latest.code === "premium") {
          await refresh();
          if (comparison.open) {
            await showPlans();
            planMessage.textContent = t("planGoogleVerified");
          }
          return;
        }
      } catch { /* A later foreground sync can recover a temporary network failure. */ }
    }
  }

  async function watchCheckoutEntitlement(expectedOwner: string): Promise<void> {
    const token = ++checkoutWatch;
    for (let attempt = 0; attempt < 20; attempt++) {
      await new Promise(resolve => window.setTimeout(resolve, attempt < 8 ? 5_000 : 15_000));
      if (token !== checkoutWatch || auth.state.ownerId !== expectedOwner || auth.state.status !== "authenticated") return;
      if (document.visibilityState === "hidden") continue;
      plans.invalidate();
      try {
        const latest = await plans.current();
        if (latest.code === "premium") {
          await refresh();
          if (comparison.open) await showPlans();
          return;
        }
      } catch { /* Keep checking while Paddle retries or the app regains focus. */ }
    }
  }

  function renderTranslationUsage(usage: TranslationUsage): void {
    const panel = translationUsage; panel.hidden = false;
    find<HTMLElement>(panel, ".plan-translation-plan").textContent = name(usage.plan);
    find<HTMLElement>(panel, ".plan-translation-included").textContent = t("translationCharactersAvailable", { characters: characters(usage.includedCharacters) });
    find<HTMLElement>(panel, ".plan-translation-used").textContent = characters(usage.usedCharacters);
    find<HTMLElement>(panel, ".plan-translation-remaining").textContent = characters(usage.remainingCharacters);
    find<HTMLElement>(panel, ".plan-translation-reset").textContent = new Date(usage.resetsAt).toLocaleDateString(language);
    find<HTMLElement>(panel, ".plan-translation-status").textContent = t(usage.serviceAvailable ? "cloudServiceReady" : "cloudServicePaused");
  }

  function feature(label: string, value: string): HTMLElement {
    const row = document.createElement("li");
    const symbol = document.createElement("span"); symbol.className = "plan-feature-icon"; symbol.textContent = "✓";
    const left = document.createElement("span"), right = document.createElement("strong");
    left.textContent = label; right.textContent = value; row.append(symbol, left, right);
    return row;
  }
  async function beginCheckout(period: "monthly" | "annual"): Promise<void> {
    if (billingBusy) return;
    if (auth.state.status !== "authenticated" || !auth.state.ownerId) {
      planMessage.textContent = t("planSignInRequired");
      return;
    }
    billingBusy = true; planMessage.textContent = t("planPurchaseOpening");
    try {
      if (billing.isAndroidPlay()) {
        const result = await billing.buyPlayPlan(period);
        if (result.cancelled) { planMessage.textContent = ""; return; }
        plans.invalidate();
        await refresh();
        if (comparison.open) await showPlans();
        if (result.alreadyOwned) planMessage.textContent = t("planGoogleAlreadyOwned");
        else if (result.pending > 0) planMessage.textContent = t("planRestorePending");
        else if (result.restored > 0) planMessage.textContent = t("planGoogleVerified");
        else {
          planMessage.textContent = t("planGoogleSyncPending");
          void watchPlayEntitlement(auth.state.ownerId!);
        }
      } else {
        await billing.checkout(period);
        planMessage.textContent = t("planCheckoutPending");
        void watchCheckoutEntitlement(auth.state.ownerId);
      }
    }
    catch (error) {
      planMessage.textContent = billing.isAndroidPlay() ? playBillingError(error) : t("planPurchaseFailed");
      if (billing.isAndroidPlay() && auth.state.ownerId) void watchPlayEntitlement(auth.state.ownerId);
    }
    finally { billingBusy = false; }
  }
  async function showPlans(): Promise<void> {
    if (!comparison.open) comparison.showModal();
    cards.replaceChildren(); planMessage.textContent = "";
    const management = find<HTMLElement>(comparison, ".plan-dialog-management");
    management.replaceChildren();
    const playStore = billing.isAndroidPlay();
    let playOffers: Awaited<ReturnType<typeof billing.playOffers>>["offers"] = [];
    let playAvailable = false;
    let desktopCheckoutReady = true;
    let desktopPrices: Awaited<ReturnType<typeof billing.paddlePrices>>;
    if (playStore) {
      try { const result = await billing.playOffers(); playOffers = result.offers; playAvailable = result.available; }
      catch { playAvailable = false; }
      if (!playAvailable) planMessage.textContent = t("planStoreUnavailable");
    } else {
      [desktopCheckoutReady, desktopPrices] = await Promise.all([
        billing.paddleOffersReady().catch(() => false),
        billing.paddlePrices().catch(() => undefined),
      ]);
      if (!desktopCheckoutReady) planMessage.textContent = t("planDesktopCheckoutUnavailable");
    }
    if (currentPlan && currentPlan.code !== "free") {
      const canManagePlay = playStore && currentPlan.provider === "google_play";
      const canManagePaddle = currentPlan.provider === "paddle";
      if (!canManagePlay && !canManagePaddle) {
        const legacyNote = document.createElement("p");
        legacyNote.className = "plan-legacy-manage";
        legacyNote.textContent = t("planLegacyManage");
        management.append(legacyNote);
      } else {
      const manage = document.createElement("button");
      manage.type = "button";
      manage.className = "secondary-button plan-manage-subscription";
      manage.textContent = canManagePlay
        ? t("planManageGoogle") : t(currentPlan.billing_cycle === "lifetime" ? "managePurchase" : "manageSubscription");
      manage.addEventListener("click", () => {
        if (canManagePlay) {
          void billing.managePlaySubscription().catch(() => { planMessage.textContent = t("planPortalFailed"); });
        } else void manageSubscription(manage);
      });
      management.append(manage);
      }
    }
    if (playStore) {
      const restore = document.createElement("button"); restore.type = "button";
      restore.className = "text-link plan-restore"; restore.textContent = t("planRestore");
      restore.disabled = !playAvailable;
      restore.addEventListener("click", async () => {
        restore.disabled = true; planMessage.textContent = t("planRestoring");
        try {
          const result = await billing.restorePlayPurchases();
          restoredPlayOwner = auth.state.ownerId;
          lastPlaySyncAt = Date.now();
          plans.invalidate(); await refresh();
          if (comparison.open && result.restored > 0) await showPlans();
          planMessage.textContent = result.pending ? t("planRestorePending") : t("planRestoreResult", { count: result.restored });
        } catch (error) { planMessage.textContent = playBillingError(error); }
        finally { restore.disabled = !playAvailable; }
      });
      management.append(restore);
    }
    try {
      const catalog = (await plans.catalog()).filter(plan => plan.code === "free" || plan.code === "premium");
      if (!comparison.open) return;
      for (const plan of catalog) {
        const card = document.createElement("article");
        card.className = `plan-card ${plan.code === "premium" ? "plan-card-featured" : ""}`;
        card.dataset.plan = plan.code;
        const emblem = document.createElement("div"); emblem.className = "plan-emblem";
        if (plan.code === "free") {
          const image = document.createElement("img");
          image.src = freeLogoUrl;
          image.alt = "";
          image.className = "plan-emblem-image";
          emblem.append(image);
        } else {
          const image = document.createElement("img");
          image.src = premiumEmblemUrl;
          image.alt = "";
          image.className = "plan-emblem-image";
          emblem.append(image);
        }
        emblem.setAttribute("aria-hidden", "true");
        const heading = document.createElement("h3"); heading.textContent = name(plan.code);
        const tagline = document.createElement("p"); tagline.className = "plan-tagline";
        tagline.textContent = t(plan.code === "free" ? "planFreeTagline" : "planPremiumTagline");
        const pricing = document.createElement("div"); pricing.className = "plan-pricing-options";
        if (plan.code === "free") pricing.classList.add("single");
        let chosenPeriod: "monthly" | "annual" = "monthly";
        let updateAction = (): void => {};
        const periodButtons: HTMLButtonElement[] = [];
        const purchasePeriods = plan.code === "free" ? ["monthly"] as const : ["monthly", "annual"] as const;
        pricing.setAttribute("role", "group");
        pricing.setAttribute("aria-label", t("planPurchaseOptions"));
        for (const period of purchasePeriods) {
          const option = document.createElement("button"); option.type = "button";
          option.className = "plan-price-choice";
          const productOffer = playOffers.find(candidate => candidate.basePlanId === period);
          const phase = productOffer?.pricingPhases.at(-1);
          option.textContent = plan.code === "free" ? t("planFreePrice")
            : playStore
              ? phase?.formattedPrice
                ? t(period === "monthly" ? "planMonthlyPrice" : "planAnnualPrice", { price: phase.formattedPrice })
                : t("planStoreUnavailable")
              : t(period === "monthly" ? "planMonthlyPrice" : "planAnnualPrice", {
                price: desktopPrices?.[period] ?? t("planPriceUnavailable"),
              });
          if (plan.code === "premium") {
            const small = document.createElement("small");
            small.textContent = t(period === "monthly" ? "planAutoRenewMonthly" : "planAutoRenewAnnual");
            option.append(small);
          }
          option.disabled = plan.code === "free";
          const initiallySelected = plan.code !== "free" && period === chosenPeriod;
          option.classList.toggle("selected", initiallySelected);
          option.setAttribute("aria-pressed", String(initiallySelected));
          option.addEventListener("click", () => {
            chosenPeriod = period;
            periodButtons.forEach(button => {
              const selected = button === option;
              button.classList.toggle("selected", selected);
              button.setAttribute("aria-pressed", String(selected));
            });
            updateAction();
          });
          periodButtons.push(option); pricing.append(option);
        }
        const pricingNote = document.createElement("small");
        pricingNote.className = "plan-savings";
        if (plan.code === "premium") {
          const monthly = playOffers.find(item => item.basePlanId === "monthly")?.pricingPhases.at(-1);
          const annual = playOffers.find(item => item.basePlanId === "annual")?.pricingPhases.at(-1);
          const percentSaved = monthly && annual && monthly.currencyCode === annual.currencyCode && monthly.priceAmountMicros > 0
            ? (1 - annual.priceAmountMicros / (monthly.priceAmountMicros * 12)) * 100
            : !playStore && plan.monthly_usd_cents > 0 && plan.annual_usd_cents !== null
              ? (1 - plan.annual_usd_cents / (plan.monthly_usd_cents * 12)) * 100
              : undefined;
          if (percentSaved !== undefined && Number.isFinite(percentSaved)) {
            pricingNote.textContent = t("planSavingsNote", { percent: new Intl.NumberFormat(language).format(Math.max(0, Math.round(percentSaved))) });
          }
        }
        const details = document.createElement("ul");
        details.append(
          feature(t("planStorage"), size(plan.cloud_bytes)),
          feature(t("planDevices"), plan.max_devices === null ? t("planUnlimited") : String(plan.max_devices)),
          feature(t("planSync"), t("planIncluded")), feature(t("planOffline"), t("planIncluded")),
          feature(t("planNotes"), t("planIncluded")), feature(t("planSocial"), t("planIncluded")),
          feature(t("planBasicThemes"), t("planIncluded")),
          feature(t("planAdvancedThemes"), t(plan.advanced_themes ? "planIncluded" : "planNotIncluded")),
          feature(t("planAdvancedStats"), t(plan.advanced_stats ? "planIncluded" : "planNotIncluded")),
          feature(t("planTranslation"), t("planTranslationQuota", { characters: characters(plan.translation_monthly_characters) })),
        );
        const actions = document.createElement("div"); actions.className = "plan-purchase-actions";
        const action = document.createElement("button"); action.type = "button";
        updateAction = () => {
          const isFree = plan.code === "free";
          const isCurrent = isFree
            ? !currentPlan || currentPlan.code === "free"
            : currentPlan?.code === "premium";
          action.textContent = isCurrent ? t("planCurrent") : isFree ? t("planIncluded")
            : t("planChoose", { plan: name(plan.code), period: t(chosenPeriod === "monthly" ? "planMonthly" : "planAnnual") });
          const selectedPlayOfferExists = !playStore || playOffers.some(item => item.basePlanId === chosenPeriod);
          const selectedPaddlePriceExists = typeof desktopPrices?.[chosenPeriod] === "string" &&
            desktopPrices[chosenPeriod].trim().length > 0;
          action.disabled = isCurrent || isFree || (playStore
            ? !playAvailable || !selectedPlayOfferExists
            : !desktopCheckoutReady || !selectedPaddlePriceExists);
        };
        updateAction();
        action.addEventListener("click", () => { if (!action.disabled) void beginCheckout(chosenPeriod); });
        actions.append(action);
        card.append(emblem, heading, tagline, pricing);
        if (pricingNote.textContent) card.append(pricingNote);
        card.append(details, actions); cards.append(card);
      }
    } catch (error) { planMessage.textContent = errorMessage(error); }
  }
  async function manageSubscription(button: HTMLButtonElement): Promise<void> {
    if (billingBusy) return;
    const feedback = comparison.open ? planMessage : warning;
    const label = button.textContent;
    billingBusy = true;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    button.textContent = t("planPortalOpening");
    feedback.textContent = t("planPortalOpening");
    try { await billing.portal(); feedback.textContent = ""; }
    catch (error) {
      feedback.textContent = t(
        error instanceof Error && error.message === "billing_external_open_failed"
          ? "planPortalOpenFailed"
          : error instanceof Error && error.message === "billing_portal_unavailable"
          ? "planPortalUnavailable"
          : "planPortalFailed",
      );
    }
    finally {
      billingBusy = false;
      button.disabled = false;
      button.removeAttribute("aria-busy");
      button.textContent = label;
    }
  }
  async function showDevices(limited = false): Promise<void> {
    const token = ++deviceLoad;
    if (!deviceDialog.open) deviceDialog.showModal();
    limitMessage.textContent = limited ? t("deviceLimitReached") : "";
    deviceRows.replaceChildren(); deviceMessage.textContent = "";
    if (!connectivity.usable) { deviceMessage.textContent = t("deviceOffline"); return; }
    try {
      const entries = await devices.list();
      if (!deviceDialog.open || token !== deviceLoad) return;
      if (!entries.length) { deviceMessage.textContent = t("deviceListEmpty"); return; }
      for (const entry of entries) renderDevice(entry);
    } catch (error) { if (token === deviceLoad) deviceMessage.textContent = errorMessage(error); }
  }
  function renderDevice(entry: AccountDevice): void {
    const row = document.createElement("div"); row.className = "device-row";
    const details = document.createElement("div"), title = document.createElement("strong");
    const platform = ({ android: "Android", windows: "Windows", linux: "Linux", macos: "macOS", web: t("devicePlatformWeb"), other: t("devicePlatformOther") })[entry.platform] ?? t("devicePlatformOther");
    title.textContent = `${entry.display_name} · ${platform}`;
    const meta = document.createElement("small");
    meta.textContent = entry.device_id === devices.id ? t("deviceThis") : new Date(entry.last_seen_at).toLocaleDateString(language);
    details.append(title, meta);
    if (entry.device_id === devices.id) { row.append(details); deviceRows.append(row); return; }
    const remove = document.createElement("button"); remove.type = "button"; remove.className = "secondary-button"; remove.textContent = t("deviceRemove");
    remove.addEventListener("click", async () => {
      if (!window.confirm(t("deviceRemoveConfirm", { name: title.textContent ?? entry.display_name }))) return;
      remove.disabled = true;
      try {
        await devices.remove(entry.device_id); deviceMessage.textContent = t("deviceRemoved");
        const status = await devices.register(true);
        if (status.allowed) { limitMessage.textContent = ""; window.dispatchEvent(new Event("autumn-device-ready")); }
        await showDevices(!status.allowed); await refresh();
      } catch (error) { deviceMessage.textContent = errorMessage(error); }
      finally { remove.disabled = false; }
    });
    row.append(details, remove); deviceRows.append(row);
  }
  async function refresh(): Promise<void> {
    const activeOwner = auth.state.ownerId;
    if (!activeOwner || auth.state.status !== "authenticated") return;
    if (!connectivity.usable) { warning.textContent = t("quotaOffline"); return; }
    const token = ++generation;
    try {
      const access = await devices.register();
      if (!access.allowed) { void showDevices(true); return; }
      const [plan, usage] = await Promise.all([plans.current(), library.quota()]);
      if (auth.state.ownerId !== activeOwner || token !== generation) return;
      currentPlan = plan; planName.textContent = name(plan.code);
      try { renderTranslationUsage(await translationService.usage()); } catch { translationUsage.hidden = true; }
      const period = plan.billing_cycle === "monthly" ? t("planMonthly")
        : plan.billing_cycle === "annual" ? t("planYearly")
        : plan.billing_cycle === "lifetime" ? t("planLifetime") : "";
      const status = t(plan.subscription_status === "trialing" ? "planStatusTrialing"
        : plan.subscription_status === "past_due" ? "planStatusPastDue"
        : plan.subscription_status === "canceled" || plan.subscription_status === "expired" ? "planStatusEnded" : "planStatusActive");
      const renewal = plan.expires_at ? new Date(plan.expires_at).toLocaleDateString(language) : "";
      subscriptionDetail.textContent = plan.code === "free" ? t("planFreeDescription")
        : plan.billing_cycle === "lifetime" ? t("planLifetimeActive")
        : plan.cancel_at_period_end && renewal ? t("planEndsOn", { date: renewal })
        : renewal ? t("planRenewsOn", { period, status, date: renewal }) : [period, status].filter(Boolean).join(" · ");
      storage.textContent = t("planStorageUsage", { used: size(usage.used_bytes), limit: size(usage.max_bytes) });
      const usedRatio = usage.max_bytes > 0 ? usage.used_bytes / usage.max_bytes : 0;
      meter.value = Math.min(100, Math.round(usedRatio * 100));
      percent.textContent = new Intl.NumberFormat(language, { style: "percent", maximumFractionDigits: 0 }).format(usedRatio);
      deviceCount.textContent = plan.max_devices === null ? `${t("planDevices")}: ${t("planUnlimited")}`
        : t("planDevicesUsage", { used: access.active_devices, limit: plan.max_devices });
      warning.textContent = usage.used_bytes > usage.max_bytes ? t("planOverQuota") : "";
      find<HTMLElement>(section, ".plan-compare span").textContent = t("managePlan");
    } catch { if (token === generation) warning.textContent = t("planLoadFailed"); }
  }
  async function refreshOnForeground(): Promise<void> {
    if (document.hidden || auth.state.status !== "authenticated" || !auth.state.ownerId) return;
    if (foregroundRefreshFlight) return foregroundRefreshFlight;
    foregroundRefreshFlight = (async () => {
      if (!connectivity.usable) {
        if (!navigator.onLine || (await connectivity.check(true)).status !== "online") return;
      }
      if (billing.isAndroidPlay()) {
        await syncPlayPurchases(true, true);
        return;
      }
      // A checkout can outlive the bounded entitlement watcher while the app is
      // hidden. Always discard the cached plan when the desktop app returns.
      plans.invalidate();
      await refresh();
      if (comparison.open && auth.state.status === "authenticated") await showPlans();
    })();
    try { await foregroundRefreshFlight; }
    finally { foregroundRefreshFlight = null; }
  }
  find<HTMLButtonElement>(section, ".plan-compare").addEventListener("click", () => void showPlans());
  find<HTMLButtonElement>(section, ".plan-manage-devices").addEventListener("click", () => void showDevices());

  find<HTMLButtonElement>(comparison, ".note-close").addEventListener("click", () => comparison.close());
  comparison.addEventListener("click", event => {
    if (event.target !== comparison) return;
    const bounds = comparison.getBoundingClientRect();
    const outside = event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom;
    if (outside) comparison.close();
  });
  find<HTMLButtonElement>(deviceDialog, ".note-close").addEventListener("click", () => deviceDialog.close());
  deviceDialog.addEventListener("close", () => { if (!deviceDialog.open) ++deviceLoad; });
  auth.subscribe((state) => {
    if (state.ownerId !== owner) {
      owner = state.ownerId; currentPlan = undefined; ++generation; ++deviceLoad; plans.invalidate();
      restoredPlayOwner = null;
      planName.textContent = storage.textContent = deviceCount.textContent = warning.textContent = percent.textContent = subscriptionDetail.textContent = "";
      if (deviceDialog.open) deviceDialog.close();
    }
    if (state.status === "authenticated") {
      void refresh();
      if (billing.isAndroidPlay() && state.ownerId && restoredPlayOwner !== state.ownerId) {
        void syncPlayPurchases(true, true);
      }
    }
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void refreshOnForeground(); });
  window.addEventListener("focus", () => void refreshOnForeground());
  window.addEventListener("autumn-play-verification-started", () => {
    if (comparison.open) planMessage.textContent = t("planGoogleVerifying");
  });
  window.addEventListener("autumn-play-entitlement-changed", () => {
    plans.invalidate();
    void refresh().then(async () => { if (comparison.open) await showPlans(); });
  });
  window.addEventListener("online", () => void refresh());
  window.addEventListener("autumn-cloud-storage-changed", () => void refresh());
  window.addEventListener("autumn-device-access", (event) => {
    if (!(event as CustomEvent<{ allowed: boolean }>).detail.allowed) void showDevices(true);
  });
  return {
    actions: find<HTMLElement>(section, ".plan-actions"),
    refresh,
    open: async () => {
      // Show plans before refreshing account status; network must not block the page.
      await showPlans();
      if (auth.state.status === "authenticated" && !currentPlan) {
        try { await refresh(); await showPlans(); } catch { /* Keep visible catalog. */ }
      }
    },
  };
}
