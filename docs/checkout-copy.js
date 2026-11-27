(() => {
  const copy = {
    en: { titleCheckout: "Autumn Reader · Secure checkout", titleReceived: "Autumn Reader · Payment received", titleCancelled: "Autumn Reader · Checkout closed", opening: "Opening secure checkout", waiting: "Your Premium access updates after Paddle confirms your payment.", incomplete: "This checkout link is incomplete. Return to Autumn Reader and try again.", received: "Payment received. Autumn Reader will update Premium after server verification.", error: "Paddle could not open checkout. Return to Autumn Reader and try again.", receivedTitle: "Payment received", receivedStatus: "Return to Autumn Reader. Premium access appears after our server verifies the payment.", cancelledTitle: "Checkout closed", cancelledStatus: "No payment was confirmed. You can return to Autumn Reader and choose a plan later.", return: "Return to Autumn Reader" },
    es: { titleCheckout: "Autumn Reader · Pago seguro", titleReceived: "Autumn Reader · Pago recibido", titleCancelled: "Autumn Reader · Checkout cerrado", opening: "Abriendo el pago seguro", waiting: "El acceso Premium se actualizará cuando Paddle confirme el pago.", incomplete: "El enlace de pago está incompleto. Vuelve a Autumn Reader e inténtalo otra vez.", received: "Pago recibido. Autumn Reader actualizará Premium cuando el servidor lo verifique.", error: "Paddle no pudo abrir el pago. Vuelve a Autumn Reader e inténtalo otra vez.", receivedTitle: "Pago recibido", receivedStatus: "Vuelve a Autumn Reader. El acceso Premium aparecerá cuando nuestro servidor verifique el pago.", cancelledTitle: "Checkout cerrado", cancelledStatus: "No se confirmó ningún pago. Puedes volver a Autumn Reader y elegir un plan más tarde.", return: "Volver a Autumn Reader" },
    it: { titleCheckout: "Autumn Reader · Pagamento sicuro", titleReceived: "Autumn Reader · Pagamento ricevuto", titleCancelled: "Autumn Reader · Checkout chiuso", opening: "Apertura del pagamento sicuro", waiting: "L'accesso Premium si aggiornerà quando Paddle confermerà il pagamento.", incomplete: "Il link di pagamento è incompleto. Torna ad Autumn Reader e riprova.", received: "Pagamento ricevuto. Autumn Reader aggiornerà Premium dopo la verifica del server.", error: "Paddle non è riuscito ad aprire il pagamento. Torna ad Autumn Reader e riprova.", receivedTitle: "Pagamento ricevuto", receivedStatus: "Torna ad Autumn Reader. L'accesso Premium apparirà dopo la verifica del pagamento da parte del server.", cancelledTitle: "Checkout chiuso", cancelledStatus: "Il pagamento non è stato confermato. Puoi tornare ad Autumn Reader e scegliere un piano più tardi.", return: "Torna ad Autumn Reader" },
    fr: { titleCheckout: "Autumn Reader · Paiement sécurisé", titleReceived: "Autumn Reader · Paiement reçu", titleCancelled: "Autumn Reader · Paiement fermé", opening: "Ouverture du paiement sécurisé", waiting: "L’accès Premium sera actualisé après confirmation du paiement par Paddle.", incomplete: "Ce lien de paiement est incomplet. Revenez à Autumn Reader et réessayez.", received: "Paiement reçu. Autumn Reader actualisera Premium après vérification par le serveur.", error: "Paddle n’a pas pu ouvrir le paiement. Revenez à Autumn Reader et réessayez.", receivedTitle: "Paiement reçu", receivedStatus: "Revenez à Autumn Reader. L’accès Premium apparaîtra après vérification du paiement par notre serveur.", cancelledTitle: "Paiement fermé", cancelledStatus: "Aucun paiement n’a été confirmé. Vous pouvez revenir à Autumn Reader et choisir une offre plus tard.", return: "Revenir à Autumn Reader" },
  };
  const params = new URLSearchParams(location.search);
  const requested = params.get("lang") ?? localStorage.getItem("autumn-site-language") ?? "en";
  let lang = Object.hasOwn(copy, requested) ? requested : "en";
  const requestedTheme = params.get("theme") ?? localStorage.getItem("autumn-theme");
  let theme = requestedTheme === "dark" || (!requestedTheme && matchMedia("(prefers-color-scheme: dark)").matches) ? "dark" : "light";
  const chrome = {
    en: { returnApp: "Return to Autumn Reader", returnSite: "Visit the website", dark: "Use dark theme", light: "Use light theme", language: "Choose language" },
    es: { returnApp: "Volver a Autumn Reader", returnSite: "Visitar el sitio web", dark: "Usar tema oscuro", light: "Usar tema claro", language: "Elegir idioma" },
    it: { returnApp: "Torna ad Autumn Reader", returnSite: "Visita il sito web", dark: "Usa il tema scuro", light: "Usa il tema chiaro", language: "Scegli la lingua" },
    fr: { returnApp: "Revenir à Autumn Reader", returnSite: "Visiter le site web", dark: "Utiliser le thème sombre", light: "Utiliser le thème clair", language: "Choisir la langue" },
  };
  document.documentElement.lang = lang;
  document.documentElement.dataset.theme = theme;
  const t = key => copy[lang][key];
  window.autumnCheckoutCopy = t;
  window.autumnCheckoutLocale = () => lang;
  window.autumnCheckoutTheme = () => theme;
  const applyCopy = () => {
    const page = document.body.dataset.checkoutPage;
    document.title = t(page === "received" ? "titleReceived" : page === "cancelled" ? "titleCancelled" : "titleCheckout");
    document.querySelectorAll("[data-checkout-copy]").forEach(element => {
      const key = element.dataset.checkoutCopy;
      if (t(key) || chrome[lang][key]) element.textContent = t(key) ?? chrome[lang][key];
    });
    document.querySelectorAll("[data-checkout-lang]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.checkoutLang === lang)));
    document.querySelectorAll('.language-switcher[role="group"]').forEach(group => group.setAttribute("aria-label", chrome[lang].language));
    const themeButton = document.querySelector("[data-checkout-theme]");
    if (themeButton) {
      themeButton.setAttribute("aria-pressed", String(theme === "dark"));
      themeButton.setAttribute("aria-label", chrome[lang][theme === "dark" ? "light" : "dark"]);
    }
  };
  if (document.body) applyCopy();
  else document.addEventListener("DOMContentLoaded", applyCopy, { once: true });
  document.querySelectorAll("[data-checkout-lang]").forEach(button => button.addEventListener("click", () => {
    lang = Object.hasOwn(copy, button.dataset.checkoutLang) ? button.dataset.checkoutLang : "en";
    localStorage.setItem("autumn-site-language", lang);
    document.documentElement.lang = lang;
    applyCopy();
  }));
  document.querySelector("[data-checkout-theme]")?.addEventListener("click", () => {
    theme = theme === "dark" ? "light" : "dark";
    localStorage.setItem("autumn-theme", theme);
    document.documentElement.dataset.theme = theme;
    applyCopy();
  });
})();
