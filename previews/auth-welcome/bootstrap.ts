const requestedLanguage = new URLSearchParams(location.search).get("lang");
if (requestedLanguage === "en" || requestedLanguage === "es" || requestedLanguage === "it" || requestedLanguage === "fr") {
  localStorage.setItem("autumn-language", requestedLanguage);
}
void import("./main");
