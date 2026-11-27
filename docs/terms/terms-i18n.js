(function () {
  const root = document.documentElement;
  const locales = window.autumnTermsLocales || {};
  const english = document.querySelector('[data-language="en"]');
  const buttons = document.querySelectorAll("[data-lang]");
  const skip = document.querySelector(".skip-link");
  const footer = {
    es: document.querySelector("[data-footer-es]"),
    en: document.querySelector("[data-footer-en]"),
    it: document.querySelector("[data-footer-it]"),
    fr: document.querySelector("[data-footer-fr]"),
  };
  const navLabels = {
    es: { home: "Inicio", docs: "Documentación", privacy: "Privacidad", refunds: "Reembolsos", terms: "Términos", downloads: "Descargas", contact: "Contacto" },
    en: { home: "Home", docs: "Documentation", privacy: "Privacy", refunds: "Refunds", terms: "Terms", downloads: "Downloads", contact: "Contact" },
    it: locales.it.nav,
    fr: locales.fr.nav,
  };
  const legalEnglish = {
    title: "Terms and Conditions",
    updated: "Last updated: November 27, 2026",
    toc: ["Acceptance", "The service", "Accounts", "Plans", "Payments and subscriptions", "Your content", "Storage and synchronization", "Third-party services", "Acceptable use", "Availability and changes", "Responsibility", "Suspension and account deletion", "Privacy", "Governing law", "Contact"],
    footer: "An open project for reading your way.",
    skip: "Skip to content", logo: "Autumn Reader, home", mainNav: "Main navigation", language: "Language",
    theme: ["Use dark theme", "Use light theme"],
    description: "Terms and conditions for Autumn Reader accounts, plans, payments, content, and cloud services.",
  };
  const legalSpanish = {
    title: "Términos y condiciones",
    updated: "Última actualización: 27 de noviembre de 2026",
    toc: ["Aceptación", "El servicio", "Cuentas", "Planes", "Pagos y suscripciones", "Tu contenido", "Almacenamiento y sincronización", "Servicios de terceros", "Uso permitido", "Disponibilidad y cambios", "Responsabilidad", "Suspensión y eliminación", "Privacidad", "Ley aplicable", "Contacto"],
    footer: "Un proyecto abierto para leer a tu manera.",
    skip: "Saltar al contenido", logo: "Autumn Reader, inicio", mainNav: "Navegación principal", language: "Idioma",
    theme: ["Usar tema oscuro", "Usar tema claro"],
    description: "Términos y condiciones de Autumn Reader: lectura, cuentas, planes, pagos, contenido y servicios en la nube.",
  };
  const localeMeta = {
    es: legalSpanish,
    en: legalEnglish,
    it: { ...locales.it, updated: `Ultimo aggiornamento: <time datetime="2026-11-27">27 novembre 2026</time>` },
    fr: { ...locales.fr, updated: `Dernière mise à jour : <time datetime="2026-11-27">27 novembre 2026</time>` },
  };

  function addTranslatedArticle(lang) {
    const copy = english.cloneNode(true);
    copy.dataset.language = lang;
    copy.lang = lang;
    copy.hidden = true;
    copy.querySelector("h1").textContent = locales[lang].title;
    copy.querySelector(".policy-summary").textContent = locales[lang].summary;
    copy.querySelector(".terms-updated").innerHTML = locales[lang].updated;
    copy.querySelectorAll(".policy-content section").forEach((section, index) => {
      section.id = section.id.replace(/^en-/, `${lang}-`);
      section.innerHTML = locales[lang].sections[index];
    });
    const toc = copy.querySelector(".policy-toc");
    toc.setAttribute("aria-label", lang === "it" ? "Contenuti della pagina" : "Sommaire de la page");
    toc.querySelector(".eyebrow").textContent = lang === "it" ? "Contenuti" : "Sommaire";
    toc.querySelectorAll("a").forEach((link, index) => {
      link.textContent = locales[lang].toc[index];
      link.href = link.getAttribute("href").replace(/^#en-/, `#${lang}-`);
    });
    english.after(copy);
  }

  addTranslatedArticle("it");
  addTranslatedArticle("fr");
  const versions = document.querySelectorAll("[data-language]");

  function updateThemeLabel() {
    const lang = root.lang;
    const dark = root.dataset.theme === "dark";
    const labels = localeMeta[lang]?.theme || legalSpanish.theme;
    document.querySelector(".theme-toggle").setAttribute("aria-label", labels[dark ? 1 : 0]);
  }

  function setLanguage(language) {
    const lang = Object.hasOwn(localeMeta, language) ? language : "es";
    const spanish = lang === "es";
    root.lang = lang;
    localStorage.setItem("autumn-site-language", lang);
    versions.forEach(version => { version.hidden = version.dataset.language !== lang; });
    buttons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.lang === lang)));
    skip.textContent = localeMeta[lang].skip;
    Object.entries(footer).forEach(([code, element]) => { element.hidden = code !== lang; });
    document.querySelectorAll("[data-nav]").forEach(link => { link.textContent = navLabels[lang][link.dataset.nav]; });
    document.querySelector("[data-nav-logo]").setAttribute("aria-label", localeMeta[lang].logo);
    document.querySelector("[data-main-nav]").setAttribute("aria-label", localeMeta[lang].mainNav);
    document.querySelector("[data-language-switcher]").setAttribute("aria-label", localeMeta[lang].language);
    updateThemeLabel();
    document.title = `${localeMeta[lang].title} · Autumn Reader`;
    document.querySelector('meta[name="description"]').content = localeMeta[lang].description;
  }

  buttons.forEach(button => button.addEventListener("click", () => setLanguage(button.dataset.lang)));
  document.querySelector(".theme-toggle").addEventListener("click", updateThemeLabel);
  setLanguage(localStorage.getItem("autumn-site-language") || navigator.language.slice(0, 2));
}());
