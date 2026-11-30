import { expect, test, vi } from "vitest";
import { extraTranslations } from "../../src/i18n-extra";
import { bookColors, colorName } from "../../src/book-colors";
import { readerTranslations } from "../../src/i18n-reader";
import { localTtsTranslations } from "../../src/i18n-local-tts";
import { planTranslations } from "../../src/i18n-plans";

test("Paddle plan labels are available in every supported language", () => {
  const keys = ["planTaxNote", "planAnnual", "planSavePercent", "planAutoRenewMonthly", "planAutoRenewAnnual", "planSignInRequired", "planAnnualPrice", "planMonthlyPrice", "planSavingsNote", "planDesktopCheckoutUnavailable", "planPriceUnavailable"] as const;
  const placeholders = (value: string) => [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
  for (const locale of ["en", "es", "it", "fr"] as const) {
    for (const key of keys) {
      expect(planTranslations[locale][key].trim(), locale+":"+key).toBeTruthy();
      expect(placeholders(planTranslations[locale][key]), locale+":"+key).toEqual(placeholders(planTranslations.en[key]));
    }
  }
});

test("Google Play purchase and recovery messages are localized in every supported language", () => {
  const keys = ["planStoreUnavailable", "planRestore", "planRestoring", "planRestoreResult", "planRestorePending",
    "planManageGoogle", "planGoogleCheckout", "planGoogleVerifying", "planGoogleVerified", "planGoogleSyncPending",
    "planGoogleAlreadyOwned", "planGoogleAccountMismatch", "planGoogleRestoreFailed"] as const;
  const placeholders = (value: string) => [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
  for (const locale of ["en", "es", "it", "fr"] as const) {
    for (const key of keys) {
      expect(planTranslations[locale][key].trim(), `${locale}:${key}`).toBeTruthy();
      expect(placeholders(planTranslations[locale][key]), `${locale}:${key}`)
        .toEqual(placeholders(planTranslations.en[key]));
    }
  }
});
test("every recently added interface key exists with matching placeholders in all supported languages", () => {
  const english = extraTranslations.en;
  const keys = Object.keys(english).sort();
  const placeholders = (value: string) => [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
  for (const locale of ["es", "it", "fr"] as const) {
    const dictionary = extraTranslations[locale];
    expect(Object.keys(dictionary).sort()).toEqual(keys);
    for (const key of keys) {
      expect(dictionary[key as keyof typeof dictionary]?.trim(), `${locale}:${key}`).toBeTruthy();
      expect(placeholders(dictionary[key as keyof typeof dictionary]), `${locale}:${key}`).toEqual(placeholders(english[key as keyof typeof english]));
    }
  }
});

test("folder, library and sync labels follow the saved language at startup", async () => {
  for (const locale of ["en", "es", "it", "fr"] as const) {
    vi.stubGlobal("localStorage", { getItem: () => locale, setItem: vi.fn() });
    vi.resetModules();
    const { t, language } = await import("../../src/i18n");
    expect(language).toBe(locale);
    for (const key of ["newFolder", "noFolder", "libraryGrid", "syncAction", "errorCorruptEpub"] as const)
      expect(t(key)).toBe(extraTranslations[locale][key]);
    expect(t("folderNoUnassignedBooks")).toBe({
      en: "No books are unassigned to a folder",
      es: "No hay libros sin asignar a una carpeta",
      it: "Non ci sono libri non assegnati a una cartella",
      fr: "Aucun livre n’est sans dossier",
    }[locale]);
  }
  vi.unstubAllGlobals();
});

test("folder and note colour labels are localized in each supported language", () => {
  for (const locale of ["en", "es", "it", "fr"] as const)
    for (const color of bookColors) expect(colorName(color.value, locale)).toBe(color.name[locale]);
});

test("Home and Profile presentation labels are available in every supported language", () => {
  for (const locale of ["en", "es", "it", "fr"] as const)
    for (const key of ["homeHeroEmptyTitle", "homeHeroNoCurrentTitle", "homeReadingEmpty", "profileStats", "profileCompleted", "previousBooks", "nextBooks", "profileReviews", "profileReviewsEmpty", "profileFavoritesEmpty", "filterLibrary"] as const)
      expect(extraTranslations[locale][key]?.trim(), `${locale}:${key}`).toBeTruthy();
});

test("book editing labels are translated in every supported language", () => {
  for (const locale of ["en", "es", "it", "fr"] as const)
    for (const key of ["editBook", "editBookTitle", "editBookAuthor", "editBookCover", "editBookChangeCover", "editBookCoverInvalid", "editBookSave"] as const)
      expect(extraTranslations[locale][key]?.trim(), `${locale}:${key}`).toBeTruthy();
});
test("book, byte, active upload and hourly limits have distinct localized messages", () => {
  for (const locale of ["en", "es", "it", "fr"] as const)
    for (const key of ["errorBookLimit", "errorStorageLimit", "errorPendingUploadLimit", "errorUploadRateLimit", "serverPendingUploads", "pendingDataChanges"] as const)
      expect(extraTranslations[locale][key]?.trim(), `${locale}:${key}`).toBeTruthy();
});
test("account security and cloud management are translated in every supported language", () => {
  for (const locale of ["en", "es", "it", "fr"] as const)
    for (const key of ["changeAccountPassword", "currentPassword", "passwordMismatch", "passwordOffline",
      "manageCloudStorage", "cloudStorageUsage", "removeFromCloud", "removeCloudWithoutCopy"] as const)
      expect(extraTranslations[locale][key]?.trim(), `${locale}:${key}`).toBeTruthy();
});
test("plans and device management have all labels in every supported language", () => {
  for (const locale of ["en", "es", "it", "fr"] as const)
    for (const key of ["planSection", "planStorageUsage", "planOverQuota", "viewPlans", "managePlan",
      "plansTitle", "planPerMonth", "planLifetimePrice", "planFreeTagline", "planPremiumTagline", "planTranslationQuota",
      "translationQuotaMonthly", "translationUsed", "translationRemaining", "translationReset",
      "ttsActive", "ttsSelectEngine", "ttsInstall", "ttsUninstall", "ttsNotInstalled",
      "ttsDownloadSize", "ttsDownloading", "ttsInstalling", "ttsInstallComplete", "ttsInstallFailed", "ttsCancelDownload",
      "deviceLimitReached", "manageDevices", "deviceRemoveConfirm"] as const)
      expect(extraTranslations[locale][key]?.trim(), `${locale}:${key}`).toBeTruthy();
});

test("sidebar collapse state is translated in every supported language", () => {
  for (const locale of ["en", "es", "it", "fr"] as const)
    for (const key of ["sidebarCollapse", "sidebarExpand"] as const)
      expect(extraTranslations[locale][key]?.trim(), `${locale}:${key}`).toBeTruthy();
});

test("reader pagination fallback is translated in every supported language", () => {
  for (const locale of ["en", "es", "it", "fr"] as const)
    expect(readerTranslations[locale].readingPageOf?.trim(), `${locale}:readingPageOf`).toBeTruthy();
});

test("local TTS settings labels exist with matching placeholders in every supported language", () => {
  const english = localTtsTranslations.en;
  const keys = Object.keys(english).sort();
  const placeholders = (value: string) => [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
  for (const locale of ["es", "it", "fr"] as const) {
    const dictionary = localTtsTranslations[locale];
    expect(Object.keys(dictionary).sort()).toEqual(keys);
    for (const key of keys) {
      expect(dictionary[key as keyof typeof dictionary]?.trim(), `${locale}:${key}`).toBeTruthy();
      expect(placeholders(dictionary[key as keyof typeof dictionary]), `${locale}:${key}`).toEqual(placeholders(english[key as keyof typeof english]));
    }
  }
});
