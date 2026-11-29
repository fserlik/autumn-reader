import leaf from "../../src/assets/autumn-leaf.png";
import "./style.css";

type Lang = "es" | "en" | "it" | "fr";
type Book = { id: string; title: Record<Lang, string>; author: string; cover: string };

const copy = {
  es: { title: "Nueva carpeta", name: "Nombre", placeholder: "Nombre de la carpeta", books: "Libros", selectedCount: (n: number) => `${n} ${n === 1 ? "seleccionado" : "seleccionados"}`, search: "Buscar libros", noMatches: "No se encontraron libros", cancel: "Cancelar", create: "Crear carpeta", created: "Carpeta creada", close: "Cerrar", language: "Idioma", motion: "Animaciones", light: "Tema claro", dark: "Tema oscuro", desktop: "PC", mobile: "Android", colors: ["Ocre", "Terracota", "Verde salvia", "Azul grisáceo", "Violeta apagado", "Gris"], count: (n: number) => `${n} ${n === 1 ? "libro" : "libros"}` },
  en: { title: "New folder", name: "Name", placeholder: "Folder name", books: "Books", selectedCount: (n: number) => `${n} selected`, search: "Search books", noMatches: "No books found", cancel: "Cancel", create: "Create folder", created: "Folder created", close: "Close", language: "Language", motion: "Motion", light: "Light theme", dark: "Dark theme", desktop: "PC", mobile: "Android", colors: ["Ochre", "Terracotta", "Sage green", "Blue gray", "Muted violet", "Gray"], count: (n: number) => `${n} ${n === 1 ? "book" : "books"}` },
  it: { title: "Nuova cartella", name: "Nome", placeholder: "Nome della cartella", books: "Libri", selectedCount: (n: number) => `${n} ${n === 1 ? "selezionato" : "selezionati"}`, search: "Cerca libri", noMatches: "Nessun libro trovato", cancel: "Annulla", create: "Crea cartella", created: "Cartella creata", close: "Chiudi", language: "Lingua", motion: "Animazioni", light: "Tema chiaro", dark: "Tema scuro", desktop: "PC", mobile: "Android", colors: ["Ocra", "Terracotta", "Verde salvia", "Blu grigiastro", "Viola tenue", "Grigio"], count: (n: number) => `${n} ${n === 1 ? "libro" : "libri"}` },
  fr: { title: "Nouveau dossier", name: "Nom", placeholder: "Nom du dossier", books: "Livres", selectedCount: (n: number) => `${n} sélectionné${n === 1 ? "" : "s"}`, search: "Rechercher des livres", noMatches: "Aucun livre trouvé", cancel: "Annuler", create: "Créer le dossier", created: "Dossier créé", close: "Fermer", language: "Langue", motion: "Animations", light: "Thème clair", dark: "Thème sombre", desktop: "PC", mobile: "Android", colors: ["Ocre", "Terre cuite", "Vert sauge", "Bleu gris", "Violet sourd", "Gris"], count: (n: number) => `${n} ${n === 1 ? "livre" : "livres"}` },
} satisfies Record<Lang, Record<string, string | ((n: number) => string)>>;

const books: Book[] = [
  { id: "b1", title: { es: "El jardín secreto", en: "The Secret Garden", it: "Il giardino segreto", fr: "Le Jardin secret" }, author: "Frances Hodgson Burnett", cover: "#6d7b56" },
  { id: "b2", title: { es: "Cien años de soledad", en: "One Hundred Years of Solitude", it: "Cent'anni di solitudine", fr: "Cent ans de solitude" }, author: "Gabriel García Márquez", cover: "#8e463c" },
  { id: "b3", title: { es: "Mujercitas", en: "Little Women", it: "Piccole donne", fr: "Les Quatre Filles du docteur March" }, author: "Louisa May Alcott", cover: "#465c68" },
  { id: "b4", title: { es: "Orgullo y prejuicio", en: "Pride and Prejudice", it: "Orgoglio e pregiudizio", fr: "Orgueil et Préjugés" }, author: "Jane Austen", cover: "#9c7144" },
  { id: "b5", title: { es: "La casa de los espíritus", en: "The House of the Spirits", it: "La casa degli spiriti", fr: "La Maison aux esprits" }, author: "Isabel Allende", cover: "#68465e" },
  { id: "b6", title: { es: "El nombre de la rosa", en: "The Name of the Rose", it: "Il nome della rosa", fr: "Le Nom de la rose" }, author: "Umberto Eco", cover: "#59674d" },
  { id: "b7", title: { es: "Jane Eyre", en: "Jane Eyre", it: "Jane Eyre", fr: "Jane Eyre" }, author: "Charlotte Brontë", cover: "#9a694f" },
  { id: "b8", title: { es: "La isla del tesoro", en: "Treasure Island", it: "L'isola del tesoro", fr: "L'Île au trésor" }, author: "Robert Louis Stevenson", cover: "#667a70" },
];

// Six restrained, fixed swatches from the reference's named color families.
const colors = ["#C49A3A", "#C46A4F", "#8A9B7A", "#7E93A6", "#9A8AA5", "#92918C"];
const customColorLabels: Record<Lang, string> = { es: "Elegir otro color", en: "Choose another color", it: "Scegli un altro colore", fr: "Choisir une autre couleur" };
const colorLegendLabels: Record<Lang, string> = { es: "Color de carpeta", en: "Folder color", it: "Colore della cartella", fr: "Couleur du dossier" };
const folderMark = `<svg class="folder-mark" viewBox="0 0 180 130" aria-hidden="true"><path class="folder-back" d="M11 29c0-7 5-12 12-12h42l13 13h79c7 0 12 5 12 12v64c0 7-5 12-12 12H23c-7 0-12-5-12-12z"/><path class="folder-front" d="M8 48c0-7 5-12 12-12h141c8 0 13 6 11 14l-12 54c-1 6-6 10-12 10H20c-8 0-13-6-11-14z"/></svg>`;

const state = {
  lang: "es" as Lang,
  theme: "light",
  device: "desktop",
  name: "",
  color: colors[0],
  customColor: false,
  selected: new Set<string>(),
  search: "",
  motion: true,
  created: false,
};
const app = document.querySelector<HTMLDivElement>("#app")!;
const tr = (key: Exclude<keyof typeof copy.es, "count" | "selectedCount" | "colors">) => copy[state.lang][key] as string;
const countLabel = (n: number) => copy[state.lang].count(n);
const selectedLabel = (n: number) => copy[state.lang].selectedCount(n);

function optionButton(book: Book) {
  const chosen = state.selected.has(book.id);
  return `<button class="book-row" type="button" data-book="${book.id}" aria-pressed="${chosen}"><span class="cover" style="--cover:${book.cover}" aria-hidden="true"></span><span class="book-copy"><span class="book-title">${book.title[state.lang]}</span><span class="book-author">${book.author}</span></span><span class="selection-mark" aria-hidden="true">${chosen ? "✓" : ""}</span></button>`;
}

function render() {
  const selectedCount = state.selected.size;
  const filtered = books.filter((book) => `${book.title[state.lang]} ${book.author}`.toLocaleLowerCase().includes(state.search.toLocaleLowerCase()));
  document.documentElement.lang = state.lang;
  document.documentElement.dataset.theme = state.theme;
  document.documentElement.dataset.device = state.device;
  document.documentElement.dataset.motion = state.motion ? "on" : "off";
  document.title = `${tr("title")} · Autumn Reader`;
  app.innerHTML = `
    <header class="toolbar">
      <div class="brand"><img src="${leaf}" alt=""><span>Autumn Reader</span></div>
      <div class="preview-controls">
        <div class="control-group" aria-label="Theme">
          <button type="button" data-theme="light" aria-label="${tr("light")}" title="${tr("light")}" aria-pressed="${state.theme === "light"}">☼</button>
          <button type="button" data-theme="dark" aria-label="${tr("dark")}" title="${tr("dark")}" aria-pressed="${state.theme === "dark"}">◐</button>
        </div>
        <div class="control-group" aria-label="Device">
          <button type="button" data-device="desktop" aria-label="${tr("desktop")}" aria-pressed="${state.device === "desktop"}">PC</button>
          <button type="button" data-device="mobile" aria-label="${tr("mobile")}" aria-pressed="${state.device === "mobile"}">Android</button>
        </div>
        <label class="motion-control"><input id="motion-toggle" type="checkbox" ${state.motion ? "checked" : ""}><span>${tr("motion")}</span></label>
        <select id="language" aria-label="${tr("language")}">
          <option value="es" ${state.lang === "es" ? "selected" : ""}>Español</option><option value="en" ${state.lang === "en" ? "selected" : ""}>English</option><option value="it" ${state.lang === "it" ? "selected" : ""}>Italiano</option><option value="fr" ${state.lang === "fr" ? "selected" : ""}>Français</option>
        </select>
      </div>
    </header>
    <main class="stage">
      <section class="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
        <header class="dialog-header"><h1 id="dialog-title">${tr("title")}</h1><button class="close" type="button" data-action="cancel" aria-label="${tr("close")}">×</button></header>
        <div class="dialog-content">
          <section class="preview-pane" aria-label="${tr("title")}">
            <div class="folder-art" style="--folder-color:${state.color}">${folderMark}</div>
            <div class="preview-name">${escapeHtml(state.name.trim()) || tr("title")}</div>
            <div class="preview-count">${countLabel(selectedCount)}</div>
          </section>
          <section class="editor-pane">
            <div class="name-field"><label for="folder-name">${tr("name")}</label><input id="folder-name" type="text" maxlength="100" autocomplete="off" placeholder="${tr("placeholder")}" value="${escapeHtml(state.name)}"></div>
            <fieldset class="color-field"><legend class="visually-hidden">${colorLegendLabels[state.lang]}</legend><div class="swatches">${colors.map((color, index) => `<button class="swatch" type="button" data-color="${color}" aria-label="${(copy[state.lang].colors as string[])[index]}" aria-pressed="${!state.customColor && state.color === color}" style="--swatch:${color}"><span>${!state.customColor && state.color === color ? "✓" : ""}</span></button>`).join("")}<label class="custom-color" data-selected="${state.customColor}" style="--custom-swatch:${state.color}" title="${customColorLabels[state.lang]}"><input id="custom-color" type="color" value="${state.color}" aria-label="${customColorLabels[state.lang]}"><span aria-hidden="true">${state.customColor ? "✓" : "+"}</span></label></div></fieldset>
            <div class="section-divider" aria-hidden="true"></div>
            <div class="books-heading"><h2>${tr("books")}</h2><span>${selectedLabel(selectedCount)}</span></div>
            <label class="search-field"><span aria-hidden="true">⌕</span><input id="book-search" type="search" placeholder="${tr("search")}" value="${escapeHtml(state.search)}" aria-label="${tr("search")}"></label>
            <div class="book-list" aria-label="${tr("books")}">${filtered.length ? filtered.map(optionButton).join("") : `<div class="empty-result">${tr("noMatches")}</div>`}</div>
          </section>
        </div>
        <footer class="dialog-footer"><button class="cancel-button" type="button" data-action="cancel">${tr("cancel")}</button><button class="create-button" type="button" data-action="create" ${state.name.trim() ? "" : "disabled"}>${state.created ? tr("created") : tr("create")}</button></footer>
      </section>
    </main>`;
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[character]!);
}

app.addEventListener("click", (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>("button");
  if (!button) return;
  if (button.dataset.theme) state.theme = button.dataset.theme;
  else if (button.dataset.device) state.device = button.dataset.device;
  else if (button.dataset.color) { state.color = button.dataset.color; state.customColor = false; }
  else if (button.dataset.book) {
    const id = button.dataset.book;
    if (state.selected.has(id)) state.selected.delete(id);
    else state.selected.add(id);
    const list = document.querySelector<HTMLElement>(".book-list");
    const scrollTop = list?.scrollTop ?? 0;
    render();
    const updatedList = document.querySelector<HTMLElement>(".book-list")!;
    updatedList.scrollTop = scrollTop;
    updatedList.querySelector<HTMLButtonElement>(`[data-book="${id}"]`)?.focus();
    return;
  } else if (button.dataset.action === "cancel") {
    state.name = "";
    state.selected.clear();
    state.created = false;
  } else if (button.dataset.action === "create" && state.name.trim()) {
    state.created = true;
    render();
    window.setTimeout(() => { state.created = false; render(); }, 1200);
    return;
  } else return;
  render();
});

app.addEventListener("input", (event) => {
  const input = event.target as HTMLInputElement;
  if (input.id === "folder-name") {
    state.name = input.value;
    document.querySelector<HTMLElement>(".preview-name")!.textContent = state.name.trim() || tr("title");
    const create = document.querySelector<HTMLButtonElement>(".create-button")!;
    create.disabled = !state.name.trim();
  } else if (input.id === "book-search") {
    const selectionStart = input.selectionStart;
    state.search = input.value;
    const list = document.querySelector<HTMLElement>(".book-list");
    const scrollTop = list?.scrollTop ?? 0;
    render();
    const nextInput = document.querySelector<HTMLInputElement>("#book-search")!;
    nextInput.focus();
    if (selectionStart !== null) nextInput.setSelectionRange(selectionStart, selectionStart);
    document.querySelector<HTMLElement>(".book-list")!.scrollTop = scrollTop;
  } else if (input.id === "custom-color") {
    state.color = input.value;
    state.customColor = true;
    document.querySelector<HTMLElement>(".folder-art")!.style.setProperty("--folder-color", state.color);
    document.querySelectorAll<HTMLButtonElement>(".swatch").forEach((swatch) => {
      swatch.setAttribute("aria-pressed", "false");
      swatch.querySelector("span")!.textContent = "";
    });
    const customSwatch = document.querySelector<HTMLElement>(".custom-color")!;
    customSwatch.dataset.selected = "true";
    customSwatch.style.setProperty("--custom-swatch", state.color);
    customSwatch.querySelector("span")!.textContent = "✓";
  }
});

app.addEventListener("change", (event) => {
  const input = event.target as HTMLInputElement | HTMLSelectElement;
  if (input.id === "language") state.lang = (input as HTMLSelectElement).value as Lang;
  else if (input.id === "motion-toggle") state.motion = (input as HTMLInputElement).checked;
  else return;
  render();
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    state.name = "";
    state.selected.clear();
    render();
  }
});

render();
