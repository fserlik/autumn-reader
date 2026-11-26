# Google Play Store package — Autumn Reader 0.5.0

This folder contains the localized store copy, the existing Android launcher symbol adapted without resampling, and Play preview artwork. Nothing in this package has been uploaded to Play Console.

## Files

```text
icon/icon-512.png                         Official app symbol, 512 × 512 RGBA PNG
feature-graphic/{es,en,it,fr}.png          Localized feature graphic, 1024 × 500 PNG
feature-graphic/source/autumn-reader-editorial-artwork.png
feature-graphic/generate.ps1               Rebuilds localized feature graphics from the supplied artwork
listings/{es-419,en-US,it-IT,fr-FR}.md      Copy-ready listing fields
listings/listing-data.json                 Canonical listing copy and locale labels
screenshots/{es-419,en-US,it-IT,fr-FR}/{original,promotional}/ Two authentic captures per language and upload-ready compositions
validation-report.md                       Latest automated technical validation
```

## Listing language and app facts

The repository currently supports four app languages: English, Spanish, Italian, and French. The Spanish store locale is **Spanish (Latin America), `es-419`**, which is an available Play Console language; the copy uses broadly understood Latin American Spanish. Google Play Console credentials or the existing listing were not available, so the existing default language cannot be checked. Per the task request, use Spanish (`es-419`) as the default listing when creating the listing, unless the existing Play Console setup shows a different default.

The copy describes Android capabilities only: EPUB/PDF reading, reader customization, local reading, account-based sync, notes/highlights, and Android-installed text-to-speech voices. It does not claim Android Piper/Kokoro support. Cloud synchronization needs an account and an internet connection; locally stored books can be opened offline. Autumn Reader has a basic plan and a Premium plan. The listing copy names both plan levels without quoting prices or advertising a free offer, in line with Google Play's guidance against pricing and promotional claims in listing text; it does not imply Google Play Billing availability.

## Play Console field map

For the default language, open **Grow users → Store presence → Main store listing**. Paste the name, short description, and full description from the chosen locale markdown. Upload `icon/icon-512.png`, the corresponding localized feature graphic, and only screenshots marked ready in the validation report. Add the other three languages under **Manage translations** and upload their matching text and localized feature graphic. Google Play reuses default-language artwork where localized graphics are not supplied.

The store listing also needs a support contact email in Console. That value is intentionally not guessed or included here. Choose the relevant category and complete the app-content, Data safety, privacy policy, and review-access requirements in Play Console using the app's current disclosures. These fields are not part of the marketing copy in this package.

## Screenshot authenticity and status

Eight authentic captures were taken directly from Autumn Reader 0.5.0 (versionCode 5007) on a physical Samsung Galaxy A04 (SM-A045M), Android 14, at its native 720 × 1600 resolution: two screens (library and EPUB reader) in Spanish (`es-419`), English (`en-US`), Italian (`it-IT`), and French (`fr-FR`). The library shows the same folder containing four public-domain books in each locale. The reader shows a real page from *Pride and Prejudice*; the book text is original English public-domain content while the app interface is localized. No account names or private-book titles are included in these images.

`original/` contains the unaltered device PNGs. `promotional/` contains localized 1080 × 1920 PNG layouts composed around those real screenshots; the screenshot pixels are not edited, stretched, or cropped. Two screens are prepared in each supported store locale, meeting Google's 2–8 phone screenshot requirement; Google recommends at least four for best store presentation. Additional feature screens and tablet screenshots remain unprepared. Do not reuse phone captures as tablet screenshots.

## Visual assets

- The Play icon is copied byte-for-byte from `src-tauri/icons/icon.png` (512 × 512, RGBA, transparent canvas). It preserves the app's official maple-leaf symbol and Android launcher artwork; no new logo was drawn.
- The feature artwork is original generated editorial still-life art with the Autumn Reader name and a translated, non-claim slogan. It has no icon, price, ranking, call to action, review quote, or unsupported feature claim.
- Rebuild the four feature graphics from the project root with:

  ```powershell
  .\store-assets\google-play\feature-graphic\generate.ps1
  ```

## Requirements checked against official Google Play documentation (2026-11-23)

- App name: maximum 30 characters; short description: maximum 80; full description: maximum 4,000.
- App icon: PNG, 512 × 512, 32-bit with alpha, maximum 1,024 KiB.
- Feature graphic: JPEG or 24-bit PNG without alpha, 1,024 × 500.
- Phone screenshots: 2–8 PNG/JPEG images, maximum 8 MiB each, each side 320–3,840 px. Google recommends at least four phone screenshots with a long edge of at least 1,080 px. Screenshots must accurately show the app; screenshots containing text should be localized.
- Tablet/Chromebook screenshots are a separate device class; Google recommends at least four large-screen images at 1,080–7,680 px per side.
- Metadata must be accurate, concise, and suitable for a general audience. Do not use rankings, unsupported claims, pricing promotions, or unrelated keywords.
- Play Console requires a contact email. It was not available in this repository context and must be entered by the account owner.

Official references:

1. [Add preview assets to showcase your app](https://support.google.com/googleplay/android-developer/answer/9866151?hl=en)
2. [Best practices for your store listing](https://support.google.com/googleplay/android-developer/answer/13393723)
3. [Metadata policy](https://support.google.com/googleplay/android-developer/answer/9898842)
4. [Create and set up your app](https://support.google.com/googleplay/android-developer/answer/9859152)
5. [Translate and localize your app](https://support.google.com/googleplay/android-developer/answer/9844778)
6. [Supported Play Console languages](https://support.google.com/googleplay/android-developer/table/4419860)

## Validation

From the repository root, run:

```powershell
node scripts\validate-google-play-assets.mjs
```

To regenerate markdown from the canonical JSON first:

```powershell
node scripts\validate-google-play-assets.mjs --write-listings
```

The script checks localized listing coverage and character limits, image signatures, PNG chunk checksums and decompression, JPEG markers/dimensions, formats, dimensions, alpha mode, and file sizes, then writes `validation-report.md`. Screenshot checks cover the two requested Spanish originals and promotional compositions; the other screenshot locales are explicitly noted as out of scope. A technical PASS does not approve text under Play policy, confirm the configured Console locale, verify contact/app-content fields, or judge screenshot content. Rebuild promotional compositions with `python store-assets/google-play/screenshots/generate-promotional.py`.
