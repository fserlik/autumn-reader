(() => {
  const ui = {
    en: { title: "Refund and cancellation policy · Autumn Reader", skip: "Skip to content", home: "Home", terms: "Terms", privacy: "Privacy", refunds: "Refunds", contact: "Contact", dark: "Use dark theme", light: "Use light theme", footer: "A quiet place for your books." },
    es: { title: "Política de reembolsos y cancelaciones · Autumn Reader", skip: "Saltar al contenido", home: "Inicio", terms: "Términos", privacy: "Privacidad", refunds: "Reembolsos", contact: "Contacto", dark: "Usar tema oscuro", light: "Usar tema claro", footer: "Un lugar tranquilo para tus libros." },
    it: { title: "Politica di rimborso e cancellazione · Autumn Reader", skip: "Vai al contenuto", home: "Home", terms: "Termini", privacy: "Privacy", refunds: "Rimborsi", contact: "Contatti", dark: "Usa il tema scuro", light: "Usa il tema chiaro", footer: "Uno spazio tranquillo per i tuoi libri." },
    fr: { title: "Politique de remboursement et d’annulation · Autumn Reader", skip: "Aller au contenu", home: "Accueil", terms: "Conditions", privacy: "Confidentialité", refunds: "Remboursements", contact: "Contact", dark: "Utiliser le thème sombre", light: "Utiliser le thème clair", footer: "Un espace paisible pour vos livres." },
  };
  const requested = new URLSearchParams(location.search).get("lang") || localStorage.getItem("autumn-site-language") || "en";
  const lang = Object.hasOwn(ui, requested) ? requested : "en";
  const copy = ui[lang];
  document.documentElement.lang = lang;
  localStorage.setItem("autumn-site-language", lang);
  document.querySelectorAll("[data-language]").forEach(node => { node.hidden = node.dataset.language !== lang; });
  document.querySelectorAll("[data-lang]").forEach(node => node.setAttribute("aria-pressed", String(node.dataset.lang === lang)));
  document.querySelectorAll("[data-copy]").forEach(node => { const value = copy[node.dataset.copy]; if (value) node.textContent = value; });
  document.title = copy.title;
  const updateThemeLabel = () => {
    const dark = document.documentElement.dataset.theme === "dark";
    const button = document.querySelector(".theme-toggle");
    if (button) button.setAttribute("aria-label", dark ? copy.light : copy.dark);
  };
  document.querySelectorAll("[data-lang]").forEach(button => button.addEventListener("click", () => {
    const next = button.dataset.lang;
    const query = new URLSearchParams(location.search);
    query.set("lang", next);
    location.search = query.toString();
  }));
  document.querySelector(".theme-toggle")?.addEventListener("click", updateThemeLabel);
  updateThemeLabel();
})();
