// The case forms as a teacher sees them: the React pages
// `/teacher/cases/new` and `/teacher/cases/:id/edit` (#1608, epic #1504), on
// the form of sub-issue 07 (#1607) in the layout the prototype of sub-issue
// 03 (#1603) settled. These tests were written against the AngularJS forms
// (`CasesController`, `case-form-editor`), which `/home#!/cases/new` and
// `/home#!/cases/:id/edit` now redirect from.
//
// Only this module knows the form's structure: its sections (groups named
// by their headings), the author rows (groups named "Autor n"), where "Save"
// is (the editor bar's), how a field shows its validation message (in its
// `.case-editor-field`), and how videos and documents are added through
// their previews. The tests say what a teacher enters and check what the
// form shows and what the server stores.
import { expect } from "@playwright/test";
import { escapeRegExp } from "./dashboard.js";
import { currentRoute, openFresh, reactUrl, startsWith } from "./app-routes.js";

/** The URL of the form that creates a case. */
export function newCaseUrl() {
    return reactUrl("/cases/new");
}

/** The URL of the form that edits case `id`. */
export function editCaseUrl(id) {
    return reactUrl(`/cases/${id}/edit`);
}

// The fields of a case, by the names the tests use: their role and the
// catalog key of their label.
const FIELDS = Object.freeze({
    title:               ["textbox", "title"],
    language:            ["combobox", "language"],
    visibility:          ["combobox", "visibility"],
    rightsStatus:        ["combobox", "rights_status"],
    license:             ["combobox", "license"],
    attributionText:     ["textbox", "attribution_text"],
    licenseNotes:        ["textbox", "license_notes"],
    permissionStatement: ["textbox", "permission_statement"],
    commercialSource:    ["textbox", "commercial_source"],
    pdf:                 [null, "ethical_cases_attach_file"],
});

// The catalog keys of an author's fields, by the names the tests use.
const AUTHOR_LABELS = Object.freeze({
    firstname: "author_firstname",
    lastname:  "author_lastname",
    email:     "case_editor_author_email",
});

export class TeacherCaseForm {
    constructor(page, t) {
        this.page = page;
        this.t = t;
    }

    get main() {
        return this.page.getByRole("main");
    }

    // Navigation

    /** Opens the form that creates a case, once its options have loaded. */
    async openNew() {
        await openFresh(this.page, newCaseUrl());
        await expect(this.heading).toHaveText(this.t("ethical_cases_new_title"));
        await this.expectOptionsLoaded();
    }

    /** Opens the form that edits case `id`, once it shows the case. */
    async openEdit(id) {
        await openFresh(this.page, editCaseUrl(id));
        await this.expectEditing(id);
    }

    /**
     * Waits for the edit form of case `id`, filled with the case: the editor
     * bar's heading is the case's title. A case an activity has used shows
     * its content as text, without a title field.
     */
    async expectEditing(id) {
        await expect.poll(() => currentRoute(this.page).path).toBe(`/cases/${id}/edit`);
        await expect(this.heading).not.toHaveText("");
        await expect(this.field("license").locator("option")).not.toHaveCount(0);
    }

    async expectOptionsLoaded() {
        await expect(this.field("license").locator("option")).not.toHaveCount(0);
        await expect(this.field("language").locator("option")).not.toHaveCount(0);
    }

    /** The editor bar's heading: "Create case", or the case's title. */
    get heading() {
        return this.main.getByRole("heading", { level: 1 });
    }

    /** Whether the browser is on a case form. */
    isOpen() {
        return /^\/cases\/(new|\d+\/edit)$/.test(currentRoute(this.page).path);
    }

    // Fields

    /** A field of the case, by its name in FIELDS. */
    field(name) {
        const [role, key] = FIELDS[name];
        // The file input has no role of its own.
        return role
            ? this.main.getByRole(role, { name: this.t(key), exact: true })
            : this.main.getByLabel(this.t(key));
    }

    /** The field of author `index` (from 0), by its name in AUTHOR_LABELS. */
    authorField(index, name) {
        return this.authorPanel(index)
            .getByRole("textbox", { name: this.t(AUTHOR_LABELS[name]), exact: true });
    }

    /** Fills author `index`'s name and email: `{ firstname, lastname, email }`. */
    async fillAuthor(index, author) {
        for (const name of Object.keys(AUTHOR_LABELS)) {
            if (author[name] !== undefined) {
                await this.authorField(index, name).fill(author[name]);
            }
        }
    }

    get addAuthorButton() {
        return this.main.getByRole("button", { name: this.t("add_author"), exact: true });
    }

    /** "Remove author" of author `index`. */
    removeAuthorButton(index) {
        return this.authorPanel(index)
            .getByRole("button", { name: this.t("remove_author"), exact: true });
    }

    /** The row of author `index` (from 0), a group named "Author n". */
    authorPanel(index) {
        return this.main.getByRole("group", {
            name: this.t("case_editor_author_number", { number: index + 1 }), exact: true,
        });
    }

    /** "I am the primary author", which fills the first author from the profile. */
    get primaryAuthorIsMe() {
        return this.main
            .getByRole("switch", { name: this.t("ethical_cases_i_am_primary_author") });
    }

    /** Chooses an option of a select field by its label. */
    async choose(name, label) {
        await this.field(name).selectOption({ label });
    }

    /** The label of the option chosen in a select field. */
    async chosen(name) {
        return this.field(name).evaluate(select => select.selectedOptions[0]?.label ?? null);
    }

    /** Chooses the PDF to upload: `{ name, mimeType, buffer }` (case-api.js `pdfFile`). */
    async choosePdf(file) {
        await this.field("pdf").setInputFiles(file);
    }

    /** The link that opens the case's current PDF, on the edit form. */
    get currentPdfLink() {
        return this.main
            .getByRole("link", { name: this.t("case_view_open_pdf"), exact: true });
    }

    // Tags

    get tagSearch() {
        return this.main.getByPlaceholder(this.t("tag_search_placeholder"), { exact: true });
    }

    /** Types the first letters of a tag's label in the tag search. */
    async searchTag(text) {
        await this.tagSearch.fill(text);
    }

    /** A suggestion of the tag search, by the tag's label. */
    tagSuggestion(label) {
        return this.main.getByRole("button", { name: startsWith(label) });
    }

    /** Adds the tag labelled `label`, searching it by its first letters. */
    async addTag(label) {
        await this.searchTag(label.slice(0, 6));
        await this.tagSuggestion(label).first().click();
        await expect(this.selectedTag(label)).toBeVisible();
    }

    /** A chosen tag, by its label. */
    selectedTag(label) {
        return this.main.locator(".design-tag-chip").filter({ hasText: label });
    }

    // Validation

    /** The block of the form that holds field `name` and its messages. */
    fieldBlock(control) {
        return control.locator("xpath=ancestor::*[contains(@class, 'case-editor-field')][1]");
    }

    /** A validation message shown at field `name`. */
    fieldMessage(name, text) {
        return this.fieldBlock(this.field(name)).getByText(text, { exact: true });
    }

    /** A validation message shown at author `index`'s field `name`. */
    authorMessage(index, name, text) {
        return this.fieldBlock(this.authorField(index, name)).getByText(text, { exact: true });
    }

    /** A message of the form, wherever it shows it, by its text. */
    message(text) {
        return this.page.getByText(text, { exact: true });
    }

    // Saving

    /**
     * "Save" on the create form, "Save changes" on the edit form: the editor
     * bar's (the end of the form repeats it).
     */
    get saveButton() {
        return this.main.getByRole("button", {
            name: new RegExp(`^(${escapeRegExp(this.t("save"))}`
                + `|${escapeRegExp(this.t("case_editor_save_changes"))})$`),
        }).first();
    }

    async save() {
        await this.saveButton.click();
    }

    get cancelButton() {
        return this.main.getByRole("button", { name: this.t("cancel"), exact: true }).first();
    }

    /** The dialog that asks before a case becomes public. */
    get publicationDialog() {
        return this.page.getByRole("dialog", {
            name: this.t("case_publication_notice_title"), exact: true,
        });
    }

    async confirmPublication() {
        await this.publicationDialog.getByRole("button", {
            name: this.t("case_publication_notice_confirm"), exact: true,
        }).click();
        await expect(this.publicationDialog).toBeHidden();
    }

    async cancelPublication() {
        await this.publicationDialog
            .getByRole("button", { name: this.t("cancel"), exact: true }).last().click();
        await expect(this.publicationDialog).toBeHidden();
    }

    /** The note that an activity's use locks the case. */
    get lockedNote() {
        return this.main.getByText(this.t("case_editor_locked_title"));
    }

    // Videos

    /** The videos section. */
    get videos() {
        return new CaseMaterialSection(this, {
            sectionKey:  "case_videos_section",
            urlKey:      "case_videos_url_label",
            addKey:      "case_videos_add",
            confirmKey:  "case_videos_add_to_case",
            discardKey:  "case_videos_discard",
            listKey:     "case_videos_list_label",
            moveUpKey:   "case_videos_move_up",
            moveDownKey: "case_videos_move_down",
            removeKey:   "case_videos_remove",
            previewKey:  "case_videos_preview_heading",
        });
    }

    // Documents

    /** The attached documents section. */
    get documents() {
        return new CaseMaterialSection(this, {
            sectionKey:  "case_documents_section",
            urlKey:      "case_documents_url_label",
            addKey:      "case_documents_add",
            confirmKey:  "case_documents_add_to_case",
            discardKey:  "case_documents_discard",
            listKey:     "case_documents_list_label",
            moveUpKey:   "case_documents_move_up",
            moveDownKey: "case_documents_move_down",
            removeKey:   "case_documents_remove",
            previewKey:  "case_documents_preview_heading",
        });
    }

    // Analyses

    /** The AI analysis options, offered when a case is created. */
    get analysisSection() {
        return this.main.getByRole("group", { name: this.t("case_analysis_section") });
    }

    get analysisSwitch() {
        return this.analysisSection.getByRole("switch", { name: this.t("case_analysis_enable") });
    }

    /** The option of the service labelled `label`. */
    analysisOption(label) {
        return this.analysisSection.getByRole("checkbox", { name: startsWith(label) });
    }
}

/**
 * The videos or the documents of the form: a list in the case's order, and
 * a URL field whose "Add" asks for a preview before the item joins the list.
 * There is no "The case includes videos" checkbox any more (decision of
 * 2026-12-31): the list and the field are always shown.
 */
class CaseMaterialSection {
    constructor(form, keys) {
        this.form = form;
        this.page = form.page;
        this.t = form.t;
        this.keys = keys;
    }

    get section() {
        return this.form.main
            .getByRole("group", { name: this.t(this.keys.sectionKey), exact: true });
    }

    /** Waits for the section's URL field. */
    async show() {
        await expect(this.urlField).toBeVisible();
    }

    get urlField() {
        return this.section.getByRole("textbox", { name: this.t(this.keys.urlKey) });
    }

    get addButton() {
        return this.section.getByRole("button", { name: this.t(this.keys.addKey), exact: true });
    }

    /** Pastes `url` and asks for its preview. */
    async requestPreview(url) {
        await this.urlField.fill(url);
        await this.addButton.click();
    }

    /** The preview of the item asked for, before it joins the list. */
    get preview() {
        return this.section.getByRole("group").filter({ hasText: this.t(this.keys.previewKey) });
    }

    async confirmPreview() {
        await this.preview
            .getByRole("button", { name: this.t(this.keys.confirmKey), exact: true }).click();
        await expect(this.preview).toBeHidden();
    }

    async discardPreview() {
        await this.preview
            .getByRole("button", { name: this.t(this.keys.discardKey), exact: true }).click();
        await expect(this.preview).toBeHidden();
    }

    /** Adds the item at `url` through its preview, which shows `name`. */
    async add(url, name) {
        await this.requestPreview(url);
        await expect(this.preview).toContainText(name);
        await this.confirmPreview();
        await expect(this.item(name)).toBeVisible();
    }

    /** The items of the list, in order. */
    get items() {
        return this.section.getByRole("list", { name: this.t(this.keys.listKey) })
            .getByRole("listitem");
    }

    item(name) {
        return this.items.filter({ hasText: name });
    }

    /** Waits for the list's items to be, in order, these names. */
    async expectItems(names) {
        await expect(this.items).toHaveCount(names.length);
        for (const [index, name] of names.entries()) {
            await expect(this.items.nth(index)).toContainText(name);
        }
    }

    itemButton(key, name) {
        return this.section.getByRole("button", { name: `${this.t(key)}: ${name}`, exact: true });
    }

    async moveUp(name) {
        await this.itemButton(this.keys.moveUpKey, name).click();
    }

    async moveDown(name) {
        await this.itemButton(this.keys.moveDownKey, name).click();
    }

    async remove(name) {
        await this.itemButton(this.keys.removeKey, name).click();
        await expect(this.item(name)).toHaveCount(0);
    }

    /** A message of the section, by its text. */
    message(text) {
        return this.section.getByText(text, { exact: true });
    }
}
