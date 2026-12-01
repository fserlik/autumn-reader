import { folders, type LocalMembership } from "../services/folders";
import { auth } from "../services/auth";
import { folderInk, hexColor } from "../book-colors";
import { t } from "../i18n";
import type { LibraryFolder } from "../services/types";
import type { StoredBook } from "../storage";
import { bookDisplayTitle } from "../services/books/display";
export interface FolderUI {
  reset(): void;
  reload(): Promise<void>;
  update(books: StoredBook[], query: string, visibleBookCount: number): { hideEmpty: boolean; emptyMessage?: string };
  includes(book: StoredBook, query: string): boolean;
  control(book: StoredBook): HTMLElement;
  move(book: StoredBook, folderId: string | null): Promise<void>;
  folderId(book: StoredBook): string | null;
}

// Existing folders without an explicit colour keep their stable, ID-derived fill.
const folderColors = ["#327d70", "#ad493e", "#535152", "#876a1b", "#795199", "#657b36", "#a35929", "#3c7197"];
const folderDialogPalette = [
  { key: "folderColorOchre", value: "#C49A3A" },
  { key: "folderColorTerracotta", value: "#C46A4F" },
  { key: "folderColorSage", value: "#8A9B7A" },
  { key: "folderColorBlueGray", value: "#7E93A6" },
  { key: "folderColorMutedViolet", value: "#9A8AA5" },
  { key: "folderColorGray", value: "#92918C" },
] as const;
const folderIcon = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><path d="M3 6.5A2.5 2.5 0 0 1 5.5 4H10l2 2h6.5A2.5 2.5 0 0 1 21 8.5v9A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5z"/></svg>';
const folderDialogDrawing = `<svg class="folder-dialog-mark" viewBox="0 0 180 130" aria-hidden="true" focusable="false">
  <path class="folder-dialog-back" d="M11 29c0-7 5-12 12-12h42l13 13h79c7 0 12 5 12 12v64c0 7-5 12-12 12H23c-7 0-12-5-12-12z"/>
  <path class="folder-dialog-front" d="M8 48c0-7 5-12 12-12h141c8 0 13 6 11 14l-12 54c-1 6-6 10-12 10H20c-8 0-13-6-11-14z"/>
</svg>`;
const folderDrawing = `<svg class="folder-drawing" viewBox="0 0 240 190" aria-hidden="true" focusable="false">
  <path class="folder-back" d="M12 53V36Q12 21 28 21H130V20Q130 7 144 7H187Q201 7 201 21H211Q228 21 228 39V163Q228 180 211 180H29Q12 180 12 164Z"/>
  <path class="folder-inner" d="M26 76V56Q26 42 41 42H130Q130 30 143 30H191Q205 30 205 42H211Q224 42 224 58V163H26Z"/>
  <path class="folder-paper" d="M34 65H210Q222 65 220 78L207 165H25L24 80Q23 65 34 65Z"/>
  <path class="folder-front" d="M31 60H218Q237 60 233 80L216 163Q213 180 195 180H25Q6 180 10 160L21 76Q24 60 31 60Z"/>
  <path class="folder-glint" d="M23 55Q20 30 47 27Q29 37 23 55ZM25 85Q27 65 51 65Q33 72 25 85ZM16 148Q12 173 40 175Q21 165 16 148ZM222 146Q219 173 193 175Q212 164 222 146Z"/>
</svg>`;

function folderFill(folder: LibraryFolder): string {
  const colorIndex = [...folder.id].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0, 0) % folderColors.length;
  return hexColor(folder.color) ?? folderColors[colorIndex];
}

export function mountFolders(
  parent: HTMLElement,
  render: () => void,
  report: (message: string) => void,
  confirm: (deleteBooks: boolean) => Promise<boolean>,
  clearSearch: () => void,
  deleteBooksWithFolder: () => boolean = () => false,
  removeBooks: (books: StoredBook[]) => Promise<void> = async () => {},
): FolderUI {
  parent.innerHTML = `<dialog id="folder-dialog" class="folder-dialog" tabindex="-1" aria-labelledby="folder-dialog-title"><form id="folder-form"><header class="folder-dialog-header"><h2 id="folder-dialog-title"></h2><button id="folder-cancel" class="folder-dialog-close" type="button" aria-label="${t("close")}">×</button></header><div class="folder-dialog-layout"><section class="folder-preview-pane" aria-label="${t("folderPreview")}"><div id="folder-live-preview" class="folder-live-preview" style="--folder-color:#C49A3A">${folderDialogDrawing}</div><strong id="folder-preview-name"></strong><span id="folder-preview-count"></span></section><section class="folder-editor-pane"><div class="folder-name-field"><label for="folder-name">${t("folderNameShort")}</label><input id="folder-name" maxlength="100" required placeholder="${t("folderName")}" /></div><fieldset class="folder-color-field"><legend class="visually-hidden">${t("folderColor")}</legend><div id="folder-color-options" class="folder-color-options">${folderDialogPalette.map(choice => `<button class="folder-color-swatch" type="button" data-color="${choice.value}" aria-label="${t("chooseColor", { color: t(choice.key) })}" aria-pressed="false" style="--swatch:${choice.value}"><span></span></button>`).join("")}<label class="folder-custom-color" data-selected="false" style="--custom-swatch:#C49A3A" title="${t("customColor")}"><input id="folder-custom-color" type="color" value="#C49A3A" aria-label="${t("customColor")}" /><span aria-hidden="true">+</span></label></div></fieldset><div class="folder-dialog-divider" aria-hidden="true"></div><div class="folder-dialog-selection-heading"><h3>${t("folderBooksShort")}</h3><span id="folder-selected-count"></span></div><label class="folder-book-search"><span aria-hidden="true">⌕</span><input id="folder-book-search" type="search" placeholder="${t("folderSearchShort")}" aria-label="${t("folderSearchBooks")}" /></label><div id="folder-book-results" class="folder-book-results" role="group" aria-label="${t("folderSelectBooks")}"></div></section></div><footer class="folder-dialog-footer"><button id="folder-cancel-footer" class="folder-cancel-button" type="button">${t("cancel")}</button><button id="folder-create-submit" class="folder-create-button" type="submit" disabled>${t("newFolder")}</button></footer></form></dialog>

    <nav class="folder-breadcrumb" aria-label="${t("libraryLocation")}"><button id="folder-back" class="back-button" type="button" hidden>${t("backToLibrary")}</button></nav>
    <section id="folder-section" aria-labelledby="folder-heading" hidden><div class="library-section-row folder-section-heading-row"><h3 id="folder-heading" class="library-section-heading">${t("yourFolders")}</h3><button id="folder-new" class="secondary-button" type="button">${t("newFolder")}</button></div><div id="folder-grid" class="folder-grid"></div></section>
    <div id="folder-books-heading-row" class="library-section-row library-books-heading-row"><div class="folder-heading-line"><h3 id="folder-books-heading" class="library-section-heading"></h3><div class="folder-tools" hidden><details id="folder-actions" class="folder-actions"><summary title="${t("folderActions")}" aria-label="${t("folderActions")}"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg></summary><div class="folder-actions-menu"><button id="folder-rename" type="button"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true" focusable="false"><path d="m14 5 5 5M4 20l4.2-.8L19 8.4a2.1 2.1 0 0 0-3-3L5.2 16.2z"/></svg>${t("editFolder")}</button><button id="folder-delete" class="folder-delete-action" type="button"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true" focusable="false"><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m3 4v6m6-6v6"/></svg>${t("deleteFolder")}</button></div></details></div></div><div id="library-tools-slot"></div></div>`;
  const tools = parent.querySelector<HTMLElement>(".folder-tools")!;
  const create = parent.querySelector<HTMLButtonElement>("#folder-new")!;
  const form = parent.querySelector<HTMLFormElement>("#folder-form")!;
  const dialog = parent.querySelector<HTMLDialogElement>("#folder-dialog")!;
  const name = parent.querySelector<HTMLInputElement>("#folder-name")!;
  const bookSearch = parent.querySelector<HTMLInputElement>("#folder-book-search")!;
  const bookResults = parent.querySelector<HTMLElement>("#folder-book-results")!;
  const draftBooks = new Set<string>();
  let dialogBooks: StoredBook[] = [];
  const preview = parent.querySelector<HTMLElement>("#folder-live-preview")!;
  const previewName = parent.querySelector<HTMLElement>("#folder-preview-name")!;
  const previewCount = parent.querySelector<HTMLElement>("#folder-preview-count")!;
  const selectedCount = parent.querySelector<HTMLElement>("#folder-selected-count")!;
  const folderTitle = parent.querySelector<HTMLElement>("#folder-dialog-title")!;
  let previousFocus: HTMLElement | null = null;
  const colors = parent.querySelector<HTMLElement>("#folder-color-options")!;
  const custom = parent.querySelector<HTMLInputElement>("#folder-custom-color")!;
  const rename = parent.querySelector<HTMLButtonElement>("#folder-rename")!;
  const remove = parent.querySelector<HTMLButtonElement>("#folder-delete")!;
  const actions = parent.querySelector<HTMLDetailsElement>("#folder-actions")!;
  const back = parent.querySelector<HTMLButtonElement>("#folder-back")!;
  const breadcrumb = parent.querySelector<HTMLElement>(".folder-breadcrumb")!;
  const section = parent.querySelector<HTMLElement>("#folder-section")!;
  const grid = parent.querySelector<HTMLElement>("#folder-grid")!;
  const heading = parent.querySelector<HTMLElement>("#folder-books-heading")!;
  const headingRow = parent.querySelector<HTMLElement>("#folder-books-heading-row")!;
  let items: LibraryFolder[] = [], memberships: LocalMembership[] = [], knownBooks: StoredBook[] = [], editing: LibraryFolder | undefined, owner: string | null = null;
  let selectedColor: string | null = null;
  let colorChanged = false;
  const coverUrls = new Map<string, string>();
  const showColors = (): void => {
    const fill = selectedColor ?? "#C49A3A";
    colors.querySelectorAll<HTMLButtonElement>(".folder-color-swatch").forEach(button => {
      const active = button.dataset.color?.toLowerCase() === fill.toLowerCase();
      button.setAttribute("aria-pressed", String(active));
      const check = button.querySelector<HTMLElement>("span"); if (check) check.textContent = active ? "✓" : "";
    });
    const activeCustom = !folderDialogPalette.some(choice => choice.value.toLowerCase() === fill.toLowerCase());
    const customSwatch = custom.closest<HTMLElement>(".folder-custom-color")!;
    customSwatch.dataset.selected = String(activeCustom);
    customSwatch.style.setProperty("--custom-swatch", fill);
    const mark = customSwatch.querySelector<HTMLElement>("span"); if (mark) mark.textContent = activeCustom ? "✓" : "+";
  };
  for (const button of colors.querySelectorAll<HTMLButtonElement>(".folder-color-swatch")) {
    button.addEventListener("click", () => { selectedColor = button.dataset.color ?? "#C49A3A"; colorChanged = true; custom.value = selectedColor; showColors(); syncPreview(); });
  }
  custom.addEventListener("input", () => { selectedColor = hexColor(custom.value); colorChanged = true; showColors(); syncPreview(); });
  let assignments = new Map<string, string | null>();
  let currentFolder: string | null = null;
  const selected = (): LibraryFolder | undefined => items.find(f => f.id === currentFolder);
  const updateActions = (): void => { const inactive = !selected(); if (inactive) actions.open = false; tools.hidden = inactive; };
  const activeFolder = (book: StoredBook): string | null => assignments.get(book.id) ?? null;
  const open = (id: string | null): void => {
    currentFolder = id;
    if (dialog.open) dialog.close();
    clearSearch();
    updateActions(); render();
    (id === null ? create : back).focus({ preventScroll: true });
  };
  const ui: FolderUI = {
    reset() {
      owner = null; items = []; memberships = []; assignments.clear(); currentFolder = null;
      editing = undefined; dialog.close(); updateActions(); render();
    },
    async reload() {
      const nextOwner = auth.state.ownerId;
      if (owner !== nextOwner) { owner = nextOwner; currentFolder = null; dialog.close(); }
      const snapshot = await folders.snapshot(nextOwner);
      if (auth.state.ownerId !== nextOwner) return;
      items = snapshot.folders; memberships = snapshot.memberships;
      const valid = new Set(items.map(folder => folder.id));
      assignments = new Map(memberships.map(member => [member.bookLocalId, member.folderId && valid.has(member.folderId) ? member.folderId : null]));
      if (currentFolder && !valid.has(currentFolder)) currentFolder = null;
      updateActions(); render();
    },
    update(books, query, visibleBookCount) {
      const previousBookIds = new Set(knownBooks.map(book => book.id));
      knownBooks = books;
      if (dialog.open) refreshDialogBooks(previousBookIds);
      const root = currentFolder === null, folder = selected();
      parent.closest<HTMLElement>(".library-view")!.dataset.folderOpen = String(!root);
      const counts = new Map<string, number>();
      for (const book of books) {
        const id = activeFolder(book);
        if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
      }
      const visibleFolders = root ? items.filter(item => item.name.toLocaleLowerCase().includes(query)) : [];
      section.hidden = !root;
      grid.replaceChildren(...visibleFolders.map(item => {
        const tile = document.createElement("button");
        tile.type = "button"; tile.className = "folder-tile"; tile.dataset.folderId = item.id;
        const count = counts.get(item.id) ?? 0;
        const quantity = t(count === 1 ? "folderBookOne" : "folderBookMany", { count });
        tile.setAttribute("aria-label", t("openFolder", { name: item.name, count: quantity }));
        tile.title = item.name;
        const fill = folderFill(item);
        tile.style.setProperty("--folder-color", fill);
        tile.style.setProperty("--folder-ink", folderInk(fill));
        tile.innerHTML = folderDrawing;
        const previews = document.createElement("span"); previews.className = "folder-book-previews"; previews.setAttribute("aria-hidden", "true");
        for (const book of books.filter(book => activeFolder(book) === item.id).slice(0, 3)) {
          const preview = document.createElement("span"); preview.className = "folder-book-preview";
          if (book.cover) { const image = document.createElement("img"); const url = URL.createObjectURL(book.cover); image.src = url; image.alt = ""; image.onload = image.onerror = () => URL.revokeObjectURL(url); preview.append(image); }
          else preview.textContent = bookDisplayTitle(book);
          previews.append(preview);
        }
        tile.append(previews);
        const label = document.createElement("span"); label.className = "folder-label";
        const title = document.createElement("span"); title.className = "folder-title"; title.textContent = item.name;
        const total = document.createElement("span"); total.className = "folder-count"; total.textContent = quantity;
        const hint = document.createElement("span"); hint.className = "folder-drop-hint"; hint.textContent = t("dropHere");
        label.append(title, total, hint); tile.append(label);
        tile.addEventListener("click", () => open(item.id));
        return tile;
      }));
      back.hidden = root;
      breadcrumb.hidden = root;
      heading.textContent = `${query ? t("bookResults") : folder?.name ?? t("unfiledBooks")} (${visibleBookCount})`;
      const hideEmpty = root && visibleFolders.length > 0 && visibleBookCount === 0;
      // Search and sorting live in this row too, so keep them reachable even
      // when every book is currently organized into folders.
      headingRow.hidden = false;
      return { hideEmpty, emptyMessage: !query && folder ? t("folderEmpty") : undefined };
    },
    includes(book, query) {
      const id = activeFolder(book);
      // Root searches include organized books; clearing the query restores the folder view.
      return currentFolder === null ? !!query || !id : id === currentFolder;
    },
    control(book) {
      const control = document.createElement("span"); control.className = "book-folder-control";
      const picker = document.createElement("details"); picker.className = "book-folder-picker";
      const select = document.createElement("select"); select.className = "book-folder";
      select.setAttribute("aria-label", t("folderOfBook", { title: bookDisplayTitle(book) }));
      select.setAttribute("aria-hidden", "true"); select.tabIndex = -1;
      select.replaceChildren(new Option(t("noFolder"), ""), ...items.map(f => new Option(f.name, f.id)));
      select.value = activeFolder(book) ?? "";
      const trigger = document.createElement("summary"); trigger.className = "book-folder-trigger";
      trigger.setAttribute("aria-label", t("folderOfBook", { title: bookDisplayTitle(book) }));
      trigger.setAttribute("aria-expanded", "false");
      const triggerIcon = document.createElement("span"); triggerIcon.className = "book-folder-icon"; triggerIcon.innerHTML = folderIcon;
      const triggerLabel = document.createElement("span"); triggerLabel.className = "book-folder-label";
      const chevron = document.createElement("span"); chevron.className = "book-folder-chevron"; chevron.setAttribute("aria-hidden", "true");
      chevron.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m7 9 5 5 5-5"/></svg>';
      trigger.append(triggerIcon, triggerLabel, chevron);
      const options = document.createElement("div"); options.className = "book-folder-options"; options.setAttribute("role", "listbox");
      options.setAttribute("aria-label", t("folderOfBook", { title: bookDisplayTitle(book) }));
      const choices = [{ id: "", name: t("noFolder"), folder: undefined }, ...items.map(folder => ({ id: folder.id, name: folder.name, folder }))];
      for (const choice of choices) {
        const option = document.createElement("button"); option.type = "button"; option.className = "book-folder-option"; option.dataset.folderId = choice.id;
        option.setAttribute("role", "option");
        const optionIcon = document.createElement("span"); optionIcon.className = "book-folder-option-icon"; optionIcon.innerHTML = folderIcon;
        if (choice.folder) optionIcon.style.setProperty("--option-folder-color", folderFill(choice.folder));
        const optionLabel = document.createElement("span"); optionLabel.textContent = choice.name;
        option.append(optionIcon, optionLabel);
        option.addEventListener("click", () => {
          picker.open = false;
          if (select.value === choice.id) { trigger.focus(); return; }
          select.value = choice.id; select.dispatchEvent(new Event("change", { bubbles: true }));
        });
        options.append(option);
      }
      const refresh = (): void => {
        const folder = items.find(item => item.id === select.value);
        if (folder) control.style.setProperty("--book-folder-color", folderFill(folder));
        else control.style.removeProperty("--book-folder-color");
        triggerLabel.textContent = folder?.name ?? t("noFolder");
        options.querySelectorAll<HTMLButtonElement>(".book-folder-option").forEach(option => option.setAttribute("aria-selected", String(option.dataset.folderId === select.value)));
      };
      refresh(); picker.append(trigger, options); control.append(select, picker);
      picker.addEventListener("toggle", () => {
        control.classList.toggle("is-open", picker.open);
        trigger.setAttribute("aria-expanded", String(picker.open));
        if (!picker.open) return;
        document.querySelectorAll<HTMLDetailsElement>(".book-folder-picker[open]").forEach(other => { if (other !== picker) other.open = false; });
      });
      control.addEventListener("keydown", event => {
        const optionButtons = [...options.querySelectorAll<HTMLButtonElement>(".book-folder-option")];
        if (event.key === "Escape" && picker.open) { event.preventDefault(); picker.open = false; trigger.focus(); return; }
        if (event.target === trigger && event.key === "ArrowDown" && !picker.open) {
          event.preventDefault(); picker.open = true;
          requestAnimationFrame(() => (optionButtons.find(option => option.getAttribute("aria-selected") === "true") ?? optionButtons[0])?.focus());
          return;
        }
        const index = optionButtons.indexOf(event.target as HTMLButtonElement);
        if (index < 0 || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === "Home" ? 0 : event.key === "End" ? optionButtons.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + optionButtons.length) % optionButtons.length;
        optionButtons[next]?.focus();
      });
      select.addEventListener("change", () => {
        refresh();
        select.disabled = true;
        void ui.move(book, select.value || null).catch((error: unknown) => report(error instanceof Error ? error.message : t("moveBookFailed"))).finally(() => { select.disabled = false; });
      }); return control;
    },
    folderId: activeFolder,
    async move(book, folderId) {
      const before = activeFolder(book);
      if (before === folderId) return;
      assignments.set(book.id, folderId);
      render();
      try { await folders.move(book, folderId); await ui.reload(); }
      catch (error) { assignments.set(book.id, before); render(); throw error; }
    },
  };
  document.addEventListener("pointerdown", event => {
    document.querySelectorAll<HTMLDetailsElement>(".book-folder-picker[open]").forEach(picker => { if (!picker.contains(event.target as Node)) picker.open = false; });
  });
  const releaseBookCovers = (): void => {
    for (const url of coverUrls.values()) URL.revokeObjectURL(url);
    coverUrls.clear();
  };
  const coverUrl = (book: StoredBook): string => {
    let url = coverUrls.get(book.id);
    if (!url && book.cover) { url = URL.createObjectURL(book.cover); coverUrls.set(book.id, url); }
    return url ?? "";
  };
  const syncPreview = (): void => {
    preview.style.setProperty("--folder-color", selectedColor ?? (editing ? folderFill(editing) : folderDialogPalette[0].value));
    previewName.textContent = name.value.trim() || t("newFolder");
    const quantity = draftBooks.size;
    const countText = t(quantity === 1 ? "folderBookOne" : "folderBookMany", { count: quantity });
    const selectedText = t(quantity === 1 ? "folderSelectedCountOne" : "folderSelectedCountMany", { count: quantity });
    previewCount.textContent = countText;
    selectedCount.textContent = selectedText;
    parent.querySelector<HTMLButtonElement>("#folder-create-submit")!.disabled = !name.value.trim();
  };
  const renderBookResults = (): void => {
    const query = bookSearch.value.trim().toLocaleLowerCase();
    const matches = dialogBooks.filter(book => `${bookDisplayTitle(book)} ${book.author ?? ""}`.toLocaleLowerCase().includes(query));
    bookResults.replaceChildren();
    for (const book of matches) {
      const titleText = bookDisplayTitle(book);
      const row = document.createElement("button"); row.type = "button"; row.className = "folder-book-result"; row.setAttribute("aria-pressed", String(draftBooks.has(book.id))); row.dataset.bookId = book.id;
      const cover = document.createElement("span"); cover.className = "folder-book-cover";
      if (book.cover) { const image = document.createElement("img"); image.src = coverUrl(book); image.alt = ""; image.loading = "lazy"; image.decoding = "async"; cover.append(image); }
      else { cover.style.setProperty("--cover-color", `hsl(${[...book.id].reduce((a,c)=>a+c.charCodeAt(0),0)%360} 28% 44%)`); cover.textContent = titleText.slice(0,1); }
      row.append(cover);
      const labels = document.createElement("span"); labels.className = "folder-book-result-copy";
      const title = document.createElement("span"); title.className = "folder-book-result-title"; title.textContent = titleText;
      const author = document.createElement("span"); author.className = "folder-book-result-author"; author.textContent = book.author?.trim() || t("authorUnknown");
      labels.append(title, author); row.append(labels);
      const check = document.createElement("span"); check.className = "folder-book-check"; check.textContent = draftBooks.has(book.id) ? "✓" : ""; row.append(check);
      bookResults.append(row);
    }
    if (!matches.length) {
      const empty = document.createElement("p"); empty.className = "folder-picker-empty";
      empty.textContent = dialogBooks.length ? t("folderNoBooksFound") : t("folderNoUnassignedBooks");
      bookResults.append(empty);
    }
  };
  const refreshDialogBooks = (previousBookIds: Set<string>): void => {
    const currentFolderId = editing?.id ?? null;
    const currentOwnerId = auth.state.ownerId;
    dialogBooks = knownBooks.filter(book => {
      if (currentOwnerId && book.ownerId !== currentOwnerId) return false;
      const assignedFolderId = activeFolder(book);
      if (editing && !previousBookIds.has(book.id) && assignedFolderId === editing.id) draftBooks.add(book.id);
      return assignedFolderId === null || assignedFolderId === currentFolderId;
    });
    renderBookResults();
    syncPreview();
  };
  const beginEdit = (folder?: LibraryFolder): void => {
    editing = folder;
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    name.value = folder?.name ?? ""; colorChanged = false;
    selectedColor = folder ? (hexColor(folder.color) ?? folderFill(folder)) : folderDialogPalette[0].value;
    custom.value = selectedColor;
    bookSearch.value = "";
    draftBooks.clear();
    if (folder) for (const book of knownBooks) if (activeFolder(book) === folder.id) draftBooks.add(book.id);
    folderTitle.textContent = t(folder ? "editFolder" : "newFolder");
    parent.querySelector<HTMLButtonElement>("#folder-create-submit")!.textContent = t(folder ? "saveFolder" : "folderCreateAction");
    showColors(); refreshDialogBooks(new Set(knownBooks.map(book => book.id))); dialog.showModal(); dialog.focus({ preventScroll: true });
  };
  back.addEventListener("click", () => open(null));
  create.addEventListener("click", () => beginEdit());
  rename.addEventListener("click", () => { actions.open = false; beginEdit(selected()); });
  parent.querySelector<HTMLButtonElement>("#folder-cancel")!.addEventListener("click", () => dialog.close());
  parent.querySelector<HTMLButtonElement>("#folder-cancel-footer")!.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => { releaseBookCovers(); previousFocus?.focus({ preventScroll: true }); });
  bookSearch.addEventListener("input", renderBookResults);
  bookResults.addEventListener("click", event => {
    const row = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-book-id]"); if (!row) return;
    const id = row.dataset.bookId!;
    if (draftBooks.has(id)) draftBooks.delete(id); else draftBooks.add(id);
    const chosen = draftBooks.has(id);
    row.setAttribute("aria-pressed", String(chosen));
    row.querySelector<HTMLElement>(".folder-book-check")!.textContent = chosen ? "✓" : "";
    syncPreview();
  });
  name.addEventListener("input", syncPreview);
  form.addEventListener("submit", event => {
    event.preventDefault();
    const submit = form.querySelector<HTMLButtonElement>('[type="submit"]')!; submit.disabled = true;
    void (async () => {
      const savedColor = editing ? (colorChanged ? selectedColor : editing.color) : selectedColor;
      const folder = editing ? { ...editing, name: name.value.trim(), color: savedColor } : await folders.create(name.value, savedColor);
      if (editing) await folders.save(folder);
      const desired = new Set(draftBooks);
      const changed = knownBooks.filter(book => (activeFolder(book) === folder.id) !== desired.has(book.id) && (activeFolder(book) === folder.id || desired.has(book.id)));
      await folders.moveMany(changed.map(book => ({ book, folderId: desired.has(book.id) ? folder.id : null })));
      dialog.close(); await ui.reload(); render();
    })().catch((error: unknown) => { report(error instanceof Error ? error.message : t("saveFolderFailed")); }).finally(() => { submit.disabled = !name.value.trim(); });
  });
  remove.addEventListener("click", () => {
    actions.open = false;
    const folder = selected(); if (!folder) return;
    const deleteBooks = deleteBooksWithFolder();
    void confirm(deleteBooks).then(async yes => {
      if (!yes) return;
      if (deleteBooks) await removeBooks(knownBooks.filter(book => activeFolder(book) === folder.id));
      await folders.save({ ...folder, deleted_at: new Date().toISOString() });
      await ui.reload();
    }).catch((error: unknown) => report(error instanceof Error ? error.message : t("deleteFolderFailed")));
  });
  tools.addEventListener("keydown", event => {
    if (event.key === "Escape" && actions.open) { event.preventDefault(); actions.open = false; actions.querySelector("summary")?.focus(); }
  });
  document.addEventListener("pointerdown", event => {
    if (!tools.contains(event.target as Node)) actions.open = false;
  });
  updateActions();
  return ui;
}
