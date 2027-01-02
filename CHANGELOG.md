# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.17] - 2027-01-02

Aligns with `cedar-model-typescript-library@1.0.44`.

### Changed

- Reduces DOM size, icon parsing, and redundant serialization work so authoring large templates stays more responsive.

### Fixed

- Aligns the search input height inside the value-constraint picker with the other one-line controls in the field designer's Constraint panel across desktop and mobile widths.

## [1.0.16] - 2027-01-02

Aligns with `cedar-model-typescript-library@1.0.43`.

### Added

- Authors can select published value constraints through a resource picker with category, rule-kind, and datatype filters.

### Changed

- A controlled-term field with no source of terms cannot be saved, since CEDAR no longer stores one. The designer says so once, in words, in place of the validator's own messages. A field's last source can still be removed while its author chooses another.
- The bundle is about 22 KB smaller to download, so the designer opens sooner on a slow connection.
- Several dialogs leave 8px on each side of a window at most 600px wide, in place of 16px.
- Removes retired value-constraint actions and value-recommendation controls, rejects leading-`$` child keys, and refuses prefixed names typed in IRI inputs while still opening legacy artifacts with prefixed names or refused schema languages so authors can repair them.
- Allows attribute-value fields to take any non-reserved key another child may use.

### Fixed

- The Preferences and Define Presets dialogs scroll whole in a window too short to keep their header and **Done** in view, such as one at 400% zoom.
- The user menu opens within the designer where a narrow window wraps the header and closes on Escape.
- The Annotations table's **Value type** column widens when a browser enlarges only the text, so its heading no longer runs over **Value**.
- In Safari, a click on the last annotation's Remove button is no longer lost to the scrollbar when a narrow window makes the table scroll sideways.
- Keeps keyboard focus inside filters, keeps value constraint choices visible, and improves search recovery in the value constraint picker.

## [1.0.15] - 2026-12-28

Aligns with `cedar-model-typescript-library@1.0.42`.

### Added

- The close button and Escape ask before they discard changes in the constraints, property and types dialogs. Cancel still discards them at once.
- A field or element can be dragged into an element, out of one, or from one to another, in the Overview and on the cards. A line shows where it will land.
- Deleting a field asks first, as deleting an element does. A new field that holds nothing goes at once.
- "Publish as reusable" asks first, and says that a published version cannot be changed.
- The list of issues above the editor is amber when none of them keeps the author from saving. A warning listed beside errors is amber too.
- A list, multi-select list, multiple choice or check-box field with no options cannot be saved. Neither can an image whose address is not a web address, or a child allowed at most 0 times. A field left unfinished in another way, such as a controlled-term field with no source, gives a warning. A stored template that already has one of these can still be saved.
- A collapsed card says in words why it cannot be saved.
- Enter in an option adds another below it. A list pasted into an option becomes one option for each line.
- The Field Designer has a preview, and a start page when the list of field types is closed without a choice.
- The dialog that chooses a default term has a Cancel button below its results.
- `focusName()` puts the keyboard in the name box of either designer element.

### Changed

- The property and types dialogs use those words in their table, search box and messages, and each property result names its ontology.
- The dialog that chooses a default term shows the hierarchy, buttons and layout of the constraints dialog.
- The library groups and the library menu show the shared chevron icon in place of a text triangle.
- The user menu and the library menu share one menu surface, so the library menu takes the shared border and inset.
- Movement in the designer uses the shared durations and easing.
- An annotation is identified by an absolute property IRI. The Annotations tab asks for one, shows an example and refuses any other name. A template that already holds an annotation under a plain name cannot be opened until that name is replaced with an IRI.
- The buttons that add a field, an element or an import stay in view below the last card of a template, and of the element being edited. They showed only under the pointer.
- "Save as reusable draft" saves a draft once, says so, and is available again after a change.
- The Library Sidebar no longer lists the template's own fields, which the Overview lists.
- "Continue previous line" is no longer offered, because the form does not use it. A stored value is kept.
- The preference for a field's requirement names the list it shows.
- A build of a local working tree shows its base version and "-local" in the header.

### Fixed

- The panel titles are level-two headings, so a page whose own title is level one skips no level.
- A dialog that opens the term picker starts the keyboard in the picker's search box.
- The title of a dialog that opens the term picker keeps its size when the preview is open.
- The box that reads "Choose a constraint" opens the picker.
- A new branch constraint records its ontology's full name, as in `Human Disease Ontology (DOID)`. It recorded the acronym, which the form then showed twice.
- A reopened template gives the picker the ontology name each branch recorded, so the default term's list no longer shows the acronym twice.
- In a short window the property, types and default term dialogs keep the button that takes a result in view.
- A click in the designer reaches the page around it, so a list or menu open elsewhere closes. The preview's list of answers stayed open over the term picker.
- The preview of an element is a valid template that maps the element to a property IRI, so the preview's RDF keeps the element and its values.
- Shared `--cedar-*` tokens set on an ancestor of either designer element now reach it. The elements declared the tokens themselves and hid the page's values.
- `--cedar-control-focus`, `--cedar-control-error`, `--cedar-control-border`, `--cedar-control-radius` and `--cedar-control-font-size` reach every control they describe, including the panel buttons, an unnamed field's line and a static field's value.
- Dialog, picker and column widths no longer change with the embedding page's root font size.
- A bound value constraint's own answers no longer name `LOCAL` as their source. A caDSR permissible value names caDSR, and any other answer the list defines names no source.
- The notice that an element is published no longer runs beneath the element's type and delete button, which now stand below it.
- The keyboard keeps its place after a child is saved, published or detached.
- A repeated option is reported as listed twice, by name.
- A date changed to a date and time asks for minutes. It kept the granularity of a day.
- A name pasted from two lines keeps the words apart.
- A dragged card keeps its answer box.
- The preview of an element no longer shows a template's version and status.
- A child detached a moment ago no longer says that its compatibility could not be checked.
- The occurrence range of a repeated field no longer names a number the author did not give.
- The tables in Define Presets have no empty headings.

## [1.0.14] - 2026-12-25

Aligns with `cedar-model-typescript-library@1.0.41`.

### Removed

- The template, element and field designers no longer expose the Categories tab or `categorySource` property. Remove that binding and manage categories on the stored artifact in the host application.

### Fixed

- Default-value checks retry for up to 30 seconds when the server rate-limits requests, reducing unverified defaults in large templates.

## [1.0.13] - 2026-12-24

Aligns with `cedar-model-typescript-library@1.0.41`.

- Keep unapplied term selections when Escape is pressed in the picker dialog header or when the browser requests dismissal.
- Show and change an artifact's categories on a Categories tab when the host supplies `categorySource`. When adding a category replaces another, announce both.
- Keep the minimum and maximum length of email and phone number fields. Saving a template in earlier versions could remove them.
- Move to Angular 22.3.4 and ngx-translate 18.2.0.

## [1.0.12] - 2026-12-21

Aligns with `cedar-model-typescript-library@1.0.40`.

- Display and preserve composed coded value constraints in the template designer.
- Identify unversioned dependencies in bound rules and explain coverage limits.

## [1.0.11] - 2026-12-20

Aligns with `cedar-model-typescript-library@1.0.39`.

- Find a published value constraint by search and bind a field to it. Show its name, version, status and read-only rules.
- Display stored temporal precision and duration bounds in the field designer.
- Move value-constraint authoring to the standalone `cedar-embeddable-value-constraint-designer` package.
- Remove the `captureDraft` and `restoreDraft` reload recovery APIs.

## [1.0.10] - 2026-12-14

Aligns with `cedar-model-typescript-library@1.0.38`.

### Added

- Previews controlled-term choices inside the designer, and lets authors review edits to reusable value sets before saving them.
- Shows a read-only preview of the selected ontology branch.

### Changed

- Delegates controlled-term choice editing to the embeddable term picker.
- Labels the vocabulary and default-term actions "Select", and opens them with an empty search.
- Counts constraints separately from their expandable details.
- Applies the shared CEDAR authoring, focus and dialog styles to the workbench, adopts the newest design tokens, and turns off browser autocomplete in CEDAR search fields.

## [1.0.9] - 2026-12-12

Aligns with `cedar-model-typescript-library@1.0.38`.

### Changed

- Adopts the shared document resets and the compact scrollbar recipe from the design tokens.
- Gives the CEE preview its own copy of the template.

### Fixed

- Shows the stored field or element key when the Key box loses focus.
- Keeps child search rows and loader arguments separate from the current selection.

## [1.0.8] - 2026-12-10

Aligns with `cedar-model-typescript-library@1.0.38`.

### Changed

- Responds faster when editing large templates, because the designer validates each edit once and keeps unchanged parts of the template as they were.
- Bundles `cedar-model-typescript-library@1.0.38`, whose immutable models keep the template a host receives from changing as the author goes on editing.

### Fixed

- Delivers `templateChange`, `artifactChange` and `validationChange` events to listeners a host page attaches before the designer element is defined.

## [1.0.7] - 2026-12-10

Aligns with `cedar-model-typescript-library@1.0.36`.

### Changed

- Responds faster when editing large templates, because the designer rebuilds only the parts of a template an edit changes and skips work no host is listening for.
- Bundles `cedar-model-typescript-library@1.0.36`, which validates large templates faster.

## [1.0.6] - 2026-12-09

Aligns with `cedar-model-typescript-library@1.0.35`.

### Fixed

- Keeps the user menu open in Safari when a click on the menu's padding or an item moves focus to a focusable ancestor in the host page.

## [1.0.5] - 2026-12-08

Aligns with `cedar-model-typescript-library@1.0.35`.

### Changed

- Bundles `cedar-model-typescript-library@1.0.35` and enforces package-build guards against embedded package metadata.

## [1.0.4] - 2026-12-08

Aligns with `cedar-model-typescript-library@1.0.34`.

### Fixed

- Imports only `version` from `package.json` in the custom element entry point so the production bundle no longer embeds package metadata.

## [1.0.3] - 2026-12-08

Aligns with `cedar-model-typescript-library@1.0.34`.

### Changed

- Aligns the CED and CEFD custom element interfaces, bootstrap contract, and packaging, and exposes `valid` alongside `isValid` on `CedArtifactVerdict`.
- Rejects endpoint base URLs containing embedded credentials, query strings, or fragments.

### Fixed

- Improves large-template validation and rendering responsiveness, hardens session state hygiene and semantic default checks, and strengthens round-trip fidelity and child-version save guards.

## [1.0.2] - 2026-12-06

Aligns with `cedar-model-typescript-library@1.0.33`.

### Changed

- Bundles `cedar-model-typescript-library@1.0.33`, which scans YAML and policy values in linear time.

## [1.0.1] - 2026-12-03

Aligns with `cedar-model-typescript-library@1.0.32`.

- Adopt the model library's instance completion and serialization corrections.
- Stabilize accessibility verification of the child picker's selection table.

## [1.0.0] - 2026-12-03

Aligns with `cedar-model-typescript-library@1.0.31`.

### Changed

- Bundles `cedar-model-typescript-library@1.0.31`, which reads, completes and writes artifacts as the Java libraries do in more cases.
- A field's header shows its type centred between the name and the delete action, as a template's or element's header does, and no Name caption. The occurrence range follows the name. In a card narrower than 360 pixels the type takes a line of its own above the name.
- A field's name shows focus as a line beneath it in the focus colour, as a template's or element's name does, instead of a ring.
- Beside an open Overview, with the preview closed, the canvas starts at the Overview's edge.
- Selecting a child in the Overview scrolls the canvas only when the child's card is not already wholly in view.
- The Version tab says a child made in the document is only in this template or only in this element, suggests saving it for reuse when the host can store it, and says what a draft and a published version give other templates.
- A page break's card shows no specimen, because its header already names it.

### Fixed

- Opens a document whose names are still empty instead of refusing it.
- A template's or element's type sits on the line of its Name and Version labels.
- The Language select on a field's or element's Presentation tab is as wide as the name box above it.
- The annotation and alternate-question entry boxes, the Metadata tab's identifier and the content boxes of image and YouTube fields take the height of every other box in the settings tabs.
- A one-line text area, such as a display name, shows its text where an input does.
- A field's header stays still when its occurrence range appears, and the sidebar's field-type buttons stay stable across updates.
- The import results keep their scrollbar visible when the list overflows.
- A settings or placement edit naming an unknown field or element is reported as a missing element.

## [0.1.6] - 2026-11-29

Aligns with `cedar-model-typescript-library@1.0.30`.

### Changed

- Bundles `cedar-model-typescript-library@1.0.30`, which reports a runaway regular-expression check as a timeout in every browser engine, as the Java validator does.
- Stops measuring every Designer name after each render where the browser sizes the name box itself, which removes a forced layout per name.

### Removed

- Removes the unused first-generation terminology search client.

### Fixed

- Holds a field's edits together while a new pattern awaits its check, so a default typed meanwhile is judged against the new pattern and the pattern is no longer lost.

## [0.1.5] - 2026-11-27

Aligns with `cedar-model-typescript-library@1.0.29`.

### Changed

- Lets a keyboard user scroll an empty import selection, and keeps focus on a moved item after reordering.
- Sends terminology requests with the terminology server's canonical parameter names.

### Fixed

- Keeps the wide layout while the host is first laid out, rather than briefly removing the Overview and narrowing the canvas when the host reports a zero width.
- Looks up no repository versions for a new template or element that was never saved, including after draft recovery.

## [0.1.4] - 2026-11-24

Aligns with `cedar-model-typescript-library@1.0.29`.

### Added

- A `preferences` property and a `preferencesChange` event on `<cedar-embeddable-designer>`, with the `CedPreferences`, `CedPreferencesInput`, `CedPreset` and `CedPresetDefinition` types. A host can store an author's preferences and preset definitions and supply them to a later element. They previously lasted only as long as the element that held them.

### Changed

- Searches terms by limit and offset rather than by page number, which the terminology server is withdrawing.
- Wraps long template, element and field names in their name controls rather than cutting them off, and shows the complete build version beside the CEDAR mark.
- Keeps the space for the insertion actions above a selected card on touch devices, so dismissing them or opening a picker does not move the card.
- Keeps the outline's reorder controls together at the minimum pane width, and keeps the focus ring of a disabled boundary action visible.

### Removed

- The "Show Default Value field" preference, from Preferences and from Define Presets. No control has depended on it since default values joined a field's constraints, so every preset already showed them.

## [0.1.3] - 2026-11-19

Aligns with `cedar-model-typescript-library@1.0.29`.

### Changed

- Shows the insertion actions above the selected card on devices that cannot hover, and selects a card on tap, so a touch user can insert a field anywhere in a template.
- Keeps the designer's panes usable on a phone and its keyboard focus visible.
- Wraps field headers by their content, keeps required marks with their names, and groups occurrence bounds and property IRI actions together; settings tabs take less room when they wrap.
- Shows complete field names in Preview.
- Removes validation announcements once their problem is resolved.

### Fixed

- Opens a fresh field card on its default tab when the field designer loads without `preserveView`, which kept the previous card's tab.
- Keeps the scroll that centres a newly added field in WebKit, where the field's name took focus too early and the card came to rest at the bottom edge.

## [0.1.2] - 2026-11-13

Aligns with `cedar-model-typescript-library@1.0.28`.

- Keeps Tab inside an open dialog in Chromium, Firefox and Safari, through nested components, and counts a radio group as one Tab stop.
- Lets Escape close a dialog while the pointer rests on an insertion zone behind it.
- Holds the top edge of the default-value dialog in place once the author starts working in it, so its controls do not move as its content grows.
- Gives the designer's name and version a full text line in Firefox, where their glyphs were clipped.

## [0.1.1] - 2026-11-12

Aligns with `cedar-model-typescript-library@1.0.28`.

- Adds Move up and Move down buttons for reordering, keyboard routes through the field list and the child picker, and captions that stay once a box holds text.
- Opens the Overview over the canvas below 768px, fits the Preferences and Define Presets dialogs to a narrow host, and closes the designer's recorded WCAG 2.2 failures.

### Added

- A Name caption before a field's name box, a number before each option box and a magnifier in
  the field picker's library search, which also gains an accessible name. Each stays once its box
  holds text, as a placeholder does not. No card grows taller.
- Move up and Move down buttons on each Overview row and each chosen row in the child picker,
  beside the Reorder handle, so reordering needs single clicks alone. Each says where the item went.
- A click on the Overview's divider or the library sidebar's divider steps it through its smallest,
  default and largest sizes. It replaces the Overview divider's double-click reset.
- Keyboard routes through two lists. The library sidebar's field list is a listbox and one Tab stop:
  the arrow keys, Home and End move within it, and Enter chooses a field as a click does and gives
  focus to its card. The child picker's results are a grid and one Tab stop, and Enter or Space
  chooses a row.
- Below 768px the Overview's toggle stays in the header and opens the Overview over the canvas,
  closed by default. Escape closes it and returns focus to the toggle.

### Changed

- A field's header is at least 24px tall, the minimum target size, so it serves as the settings
  toggle's equivalent target. Every field card is 1px taller.

### Fixed

- The library sidebar's libraries section takes the space left under the field list, so it ends at
  the sidebar's edge and its last button can be reached with a pointer.
- On a narrow host the Preferences field types take one column, each Define Presets table scrolls
  sideways in a box of its own, and a Types row puts its buttons beneath the list, each only where
  its row would otherwise overflow.
- Escape no longer leaves keyboard focus on the insertion actions it hides between two cards.
  Focus moves to the card below them, the one they insert before. An action used from the
  keyboard keeps the actions shown, so closing the palette it opens returns focus to a control
  that can be seen. A pointer click still hides them.

## [0.1.0] - 2026-11-09

Aligns with `cedar-model-typescript-library@1.0.27`.

- First public release of `<cedar-embeddable-designer>`, a Web Component for authoring CEDAR templates and elements. It takes a document as `artifact` and endpoints as `config`, and reports each edit as `artifactChange`.
- Includes `<cedar-embeddable-field-designer>` (CEFD), a standalone field definition editor that shares CED's controls, for a host that edits one field at a time.
- `validateArtifact` gives the CEDAR meta-schema's verdict on any schema artifact, and `validationReport.superseded` lists the stored shapes a loaded artifact's projection replaced.
- Offers English and Hungarian through a `language` property, a host-fonts bundle for pages that register CEDAR Roboto themselves, and keyboard, focus and screen-reader behaviour checked with axe-core against WCAG 2.2 A and AA.

### Added

- `cedar-embeddable-designer.host-fonts.js`, with `bundle-manifest.host-fonts.json`: the same
  elements without the embedded CEDAR Roboto faces, for a host that registers them for its whole
  page. The CEDAR Template Designer page loads CEE, the term picker and CED together, and each
  embedded the same faces. The standalone bundle is unchanged.
- `validateArtifact(artifact, kind?)` on both elements: the CEDAR meta-schema's verdict on any
  schema artifact. A host can check the exact payload it saves with the validator CED already
  carries, rather than loading its own copy.
- `validationReport.superseded`: the stored shapes CED's projection replaced when an artifact
  was loaded and the CEDAR validator refuses, each with its location and the value the projection
  holds, so that a host merging the projection into the stored artifact stops retaining them.
  Tests cover every shape in every placement, in standalone fields and across the production corpus.
- CEFD (`cedar-embeddable-field-designer`) in the CED bundle: a standalone field
  definition editor sharing CED's controls, with JSON/YAML loading, all field
  types, validation and dirty events, isolated instances and host read-only mode,
  which the host explains, as it does for CED. Container placement controls remain
  in CED. The host owns repository saves.
- CEFD contract, field-type round-trip, metadata preservation and browser tests;
  split Designer coverage for standalone field creation, updates and stale saves.
- English and Hungarian. Both elements take a `language` property and attribute
  (`'en'` or `'hu'`; anything else selects English), which may change at runtime.
  Each element owns its own `@ngx-translate/core` service, so designers on one page
  can differ. The language is passed to the embedded term picker and to CEE, and
  dates use the matching locale. English text is unchanged.
- Tests that hold the two language maps to the same keys and that fail when a
  template or message states user-visible text outside them.
- One polite live region in each element, present from the first render. It announces
  an applied constraint set ("Disease now has 2 constraints."), a cleared default, a
  chosen default term, a new or cleared set of host findings, and a move in the
  Overview, in English or Hungarian. Errors keep their alerts.
- Browser specs that run axe-core for WCAG 2.2 levels A and AA over every reachable
  state, pin each surface's Tab order, check where focus lands after each action, and
  read the live region after each announced event.

### Changed

- Drag handles draw the shared `drag` grip instead of the `list` icon, in the canvas, the
  Overview, the field library and the child picker. On a field or element card the handle
  sits in the bottom-right corner, under the delete button and level with the settings
  chevron. A field's type moves to the centre of its header, over the chevron, where the
  handle was. An element keeps its centred Element label, and its children toggle moves one
  icon left to leave the corner to the handle. The template header shows Template in the
  same place.
- A child's settings open on a new Configuration tab, which holds how its parent places
  it. The display name and a wider display description share its first row. The
  requirement select follows with Hidden and Continue previous line, each where the
  child can carry it. Allow multiple sits above the minimum and maximum, which share a
  row with the key, and the property IRI comes last. The display name and description
  are the parent's `_ui.propertyLabels` and `_ui.propertyDescriptions` entries, and the
  card header shows and edits the display name. A nested element's header gives its name
  input the accessible name Element display name. The requirement select and the Allow
  multiple checkbox leave the card header, the key and the property IRI leave the
  metadata tabs, and the Occurrences tab is retired. The bounds stay visible and
  disabled until Allow multiple is on.
- The Presentation tab, formerly Display, edits the child's own name and description,
  its `schema:name` and `schema:description`, under the labels Field name and Field
  description or Element name and Element description. While the author first names a
  new child, its display name and its name are one value, and an edit on either side
  writes both. Once the name first loses focus, an edit to the display name changes only
  the display name, and the child's name and key stay as they are. Its two descriptions
  are one value in the same way, until the description first loses focus. An imported or
  library child takes its display name and display description from its own once and
  keeps each pair apart from the start. An edit from Presentation still changes what a
  parent that shows the child as itself displays. A named child's display name cannot be
  cleared. While its input is blank, the header reports that a display name is required,
  and the template keeps the previous display name. A parent that shows the child
  differently keeps doing so. The designer no longer writes `skos:prefLabel`, except to
  keep one that only repeated the name moving with it. Every profile shows that
  description, so the Show Help text preference, which hid the separate help text input
  it replaces, is retired.
- The metadata tab of a field, an element and a template is labelled Metadata.
- A new child's key is its name as written, and follows the name until the name first
  loses focus. An imported or library child takes its name as its key. A key that
  clashes or is reserved is reported at once instead of being renamed with a suffix, and
  the child keeps a usable key until the author chooses one. The fields a new template
  starts with are keyed by their names.
- A published field or element keeps its own definition while its parent configures,
  renames, reorders and removes it. Everything inside a published element is locked, its
  children's placement included, and nothing can be added to it.
- `CedValidationIssue.tab` reports `Configuration` for the key, the display name and
  description, the property IRI, a field's `occurrences` and an element's `placement`.
  Hidden and Continue previous line are reported as the `layout` setting rather than
  `display`. The Presentation and Metadata tabs keep the identifiers `Display`,
  `Field metadata`, `Element metadata` and `Template Metadata`.
- An attribute-value field takes no minimum above 0, because whoever fills in the form
  names its attributes. A higher minimum is reported on the field's `occurrences`
  setting, as an inverted range is, and the template cannot be saved until the
  minimum is cleared or set to 0. The minimum control is disabled at 0, except on a
  template that already states a higher minimum, where it stays open to be cleared.
- An unnamed template, element or field draws the line under its name in the warning
  colour, and in the error colour once the name is reported missing. Focus and a selected
  field card still draw it in the primary colour, and a locked name keeps the rule. Each
  name's placeholder takes the regular weight rather than the name's medium weight.
- Focus no longer drops to the top of the page after an action. A deleted field or
  element gives focus to the next card, else the previous one, else its container's
  Add field. An import gives focus to the first imported card, and a chosen default
  term returns focus to Edit default term.
- Escape closes the Add field palette, the constraint and default-term dialogs, the
  user menu, Preferences and Define Presets, and focus returns to the control that
  opened each. Tabbing out of the user menu closes it.
- Preferences and Define Presets are modal dialogs. Each takes focus when it opens,
  keeps Tab inside it, and is announced by its title. The default-term dialog takes
  focus and keeps Tab inside it, as the constraint dialog does.
- The template description box is at least 24px tall, WCAG 2.2's minimum target, which
  moves everything below it down a pixel.
- Card drag handles are hidden from assistive technology, since the Overview's handles
  reorder from the keyboard. An unnamed template's collapse button reads "Collapse
  template", and each choice option's delete button names its option's number.

### Fixed

- The divider between the library sidebar's field list and the panel below it can be moved from
  the keyboard. It is a separator named "Resize field list" that takes a Tab stop. The arrow keys
  move it by 5 points of the sidebar's height, or 10 with Shift, and Home and End set the 10% and
  75% limits a drag keeps. Before, only a pointer could move it.
- A template or element with a language of its own saves. The model library wrote that language
  where the meta-schema refuses it, so the artifact server refused the save, and the designer
  read it back from there itself. The library now writes it in the template's own context.
- A published field or element no longer says that only its configuration can change
  where nothing can configure it. Designed on its own, it has no parent, and a
  read-only document configures nothing.
- A renamed template, element or field is written with the title its name gives. The
  model library reads a title that way, so the stored title used to change between a
  save and the next reopening.
- Tabbing into Preferences' field-type checkboxes no longer loses focus. The list was
  rebuilt on every key press, which removed the checkbox that had just taken focus.
- Define Presets names each checkbox by its row and preset, and its close button has
  a name.
- An attribute-value field's stand-in input is named by its type, the annotations
  table can be scrolled from the keyboard on a narrow host, and the template
  description box takes its accessible name from its label.
- Both elements mark their text with the language it is shown in, so a screen reader
  reads Hungarian as Hungarian inside an English page. The `lang` attribute sits on
  the root inside the shadow tree, and the host element keeps the page's.
- A field card's name box is named Enter field name, the placeholder it shows, so
  speech input reaches it by the only text it displays. It was named Field display
  name, and its description now says it edits the display name. The Hungarian name of the property IRI's Replace button now holds the word
  the button shows.
- Name and description errors are alerts, as the designer's other errors are, so a
  screen reader announces them without focus moving. The validation summary is
  announced through the live region only when it lists an issue no alert and no host
  announcement has already said, such as a defect in a document the host loaded.
- Collapsing or expanding the library sidebar gives focus to the button that reverses
  it, and removing a type gives focus to the next type's Remove button, else the
  previous one's, else the control that adds a type. Focus used to fall to the page.
  The sidebar's library toggles report whether they are expanded, and their arrow is
  no longer read as part of their names.
- The child picker's type icons are read as Field or Element, and a selected result's
  check is read as Selected. Preferences groups its field selection radios, and each
  set of its checkboxes, under the heading that names them, and reports which preset
  button is pressed. Define Presets heads each row
  with its setting and names each table by its group. The Add field palette's library
  menu reports whether it is open, and its arrow is no longer read.
- A field that declares a language marks its text default, its choice options and its
  rich text with it, so a screen reader reads them in that language. A number default,
  and the names and descriptions the author writes, keep the designer's language.
- On a 320px host the annotations table no longer makes the whole canvas scroll sideways.
  Its Actions column is named for a screen reader without visually hidden text, which had
  reached past the table's own scroller.

## [0.1.0-dev.20260916.2593d382] - 2026-09-16 (Nexus)

First Nexus development snapshot, including explicit host document loading,
empty-document creation and dirty-state reporting. This entry records the reconstruction
of the repository on `develop`: what arrived as a Figma Make export is now a
Web Component with a declared contract, a distribution, and a test suite that
drives it in a browser.

### Added

- A profile picker in the header. Three profiles — Basic, Semantic, Modular —
  decide which field types and which per-field controls an author is offered, and
  the only way to one was the user menu and then the preferences modal, two clicks
  behind an unlabelled avatar with nothing on screen saying which was in force. An
  author who wanted controlled terms had to know that Basic hides them and that a
  profile existed to change. It reads `Custom` once the settings no longer match
  any profile, which is a state one switch reaches.
- Every field type is checked through both serializations and for settling: 26
  types, each written and read back as JSON and as YAML, and each proved to reach
  a state a second write does not change. Two defects came out of it, below.

- `<cedar-embeddable-designer>`, registered as a custom element that bootstraps
  nothing onto the page. A host decides where and when one appears.
- Shadow DOM. Neither the designer's styles nor a host page's cross the boundary.
- A host contract: `config` carrying `terminologyBaseUrl`, a `template` input
  taking CEDAR JSON or CEDAR YAML, a `currentTemplate` property, and a
  `templateChange` event carrying the template as CEDAR JSON-LD. Declared in
  `src/app/ced-public-api.ts`, which is written without imports so one
  `tsc --emitDeclarationOnly` produces the declaration the package ships.
- `npm run dist`: the element flattened into one classic script with esbuild,
  held to a recorded size ceiling raw and gzipped, and staged as an npm package
  from those exact bytes, verified afterwards byte for byte. Which registry a
  package belongs to is derived from its version, so a development snapshot
  cannot reach npmjs by forgetting a flag.
- Term search through
  [`<cedar-embeddable-term-picker>`](https://github.com/metadatacenter/cedar-embeddable-term-picker),
  a sibling web component the embedding page loads alongside the designer. A
  field's constraint is chosen from what the terminology server holds instead of
  typed from memory. Where the picker is absent the panel says so.
- Tests: 207 unit tests through the Angular CLI's Vitest builder, 5 covering the
  publish-channel rule, and 38 browser tests driving the built bundle in a host
  page whose own CSS is chosen to be as intrusive as possible. The browser suite
  is hermetic — no test reaches a terminology server, and the picker is stubbed.
- A CI workflow running lint, typecheck, unit tests, source-boundary tests,
  packaging tests, both builds, the distribution and the browser suite, with the
  production audit as its own step.
- A freshness guard on the browser suite. It serves `dist-bundle/`, and a bundle
  older than the build beside it would run, pass, and report green against code
  nobody was testing. `check:fresh` compares the two by timestamp, by the files
  the bundle was made from, and by hash. A checkout that never built is not what
  it refuses — testing a distribution someone handed you is legitimate — only a
  bundle a build contradicts.
- Two source-boundary tests, for properties no type can express: the published
  contract stays import-free, or the declaration the package ships names paths
  that are not in it, and the CEDAR model library is reached through one file,
  which is what keeps its vocabulary out of the components. A third holds the
  sibling components out of the bundle.
- `check:readme`, which compiles the README's TypeScript examples against the
  staged declaration and checks that every `npm run` a reader is told to type is
  a script this project has. Documentation here had already named one that did
  not exist.
- `test:browser:flake-hunt`, which runs the browser suite twenty times, or
  `RUNS=n`.
- `license.txt` (BSD 2-Clause), a README describing the component rather than the
  Angular CLI, and `.nvmrc` pinning Node 24.19.0.

### Changed

- Angular 19.2 to 22.1, TypeScript 5.7 to 6.0.3, and Node to 24.19.0, matching
  the CEDAR Embeddable Editor and the term picker.
- Karma and Jasmine replaced by Vitest, through `@angular/build:unit-test` rather
  than a standalone config, because this codebase wants `TestBed`.
- Serialization is the
  [CEDAR model library's](https://github.com/metadatacenter/cedar-model-typescript-library).
  The designer builds a `Template` and the library writes it as CEDAR JSON-LD or
  CEDAR YAML and reads either back, so a template written in one form and
  reopened from the other is the same artifact.
- Controlled-term search asks a terminology server the host names. There is no
  default endpoint: unset, search is off and the panel says which key is missing.
- The file menu offers Download as JSON and Download as YAML, in place of a Save
  and a Save As that meant the same thing without a native dialog behind them.
- Every component uses `ChangeDetectionStrategy.OnPush`; state is held in signals.
- The compiler settings match CEE and the term picker: `strict`,
  `noUnusedLocals`, `noUnusedParameters`, `useDefineForClassFields: false`, and
  no `skipLibCheck`, so the model library's declarations are checked rather than
  trusted. `no-explicit-any` is on.
- The component is the CEDAR Embeddable Designer throughout — the window title,
  the package, the Angular project, the build output and the element's tag.
- Preview renders the template with
  [`<cedar-embeddable-editor>`](https://github.com/metadatacenter/cedar-embeddable-editor),
  a third sibling web component the host loads. It is the renderer that will show
  the form to whoever fills it in, read-only and with no instance behind it,
  which is how CEE reads a template as a statement of what each field accepts.
  The preview keeps one editor and hands it each new template. CEE fixes a
  template only once an instance is loaded against it, and a preview supplies
  none — a rule it gained for this. Replacing the element per edit cost about a
  second of Angular bootstrapping, flat in the size of the template, and took the
  reader's scroll position and page with it.

### Fixed

- The designer grew to whatever it held instead of keeping to the box its host
  gave it. Its shell asked for `min-h-screen` — the viewport, which an embedded
  component has no business measuring — and being a minimum it grew with its
  content, so a forty-field template made the element eleven thousand pixels tall
  and the embedding page scrolled. Neither the fields nor the preview could scroll
  within it, though both had said `overflow-y: auto` all along. `app-root` was the
  break in the chain: a component element is inline by default, so the height
  declared on the element never reached the shell.

- A controlled-term field with no vocabulary chosen was written as one anyway: it
  went out IRI-shaped with four empty constraint lists and came back a text field,
  so opening a saved template and saving it again turned the field's values from
  `@id` to `@value` without anyone touching it. A field constrained to nothing is
  written as the text field it is until a vocabulary is chosen — a stopgap that
  stops the decay, not a statement that controlled terms are a switch on a text
  field. In this designer they are a type of their own.
- An ontology constraint named its ontology by acronym where a URI belongs. JSON
  said `"uri": "DOID"`; the YAML path derives the URI from the acronym and said
  `https://data.bioontology.org/ontologies/DOID`, so one template written in the
  two formats was two different artifacts and only one named an ontology. Reading
  one back put the URI where the next write expected an acronym, so a template
  grew a URI segment on every open-and-save.
- Controlled-term search substituted hard-coded results carrying real-looking
  SNOMEDCT and DOID identifiers when a request failed, and invented a term at
  `http://example.org/term/<query>` for anything it had no canned answer to. They
  were selectable, and a selected term went into the template.
- The element was registered from the `.then` of `bootstrapApplication`, so a page
  without `<app-root>` failed the bootstrap and never defined it, while a page
  with one got a whole application it had not asked for.
- `public/demo.html` named the element and loaded no script at all. It has since
  been replaced by the browser suite's host fixture, which loads the distribution.
- Exported templates dropped the recommended status, the multiple-values flag,
  default values and every controlled-term constraint.
- A time field was written as `xsd:dateTime`, so it read back as a date and
  degraded on every open-and-save cycle.
- A field with no help text was given the literal description `"Help Text"`.
- Two fields of the same name collapsed to one key.
- Neither the template nor its fields carried the JSON-schema `title` the CEDAR
  meta-schema requires, so the output was not valid.
- The template and its fields were given fresh identifiers on every read, so the
  two export panels disagreed and a host was told the artifact was new on every
  keystroke.
- The unsaved-changes guard was raised by field reordering and nothing else.
- Under shadow DOM: field cards were looked up with `document.getElementById`,
  three click-outside handlers read `event.target` after it had been retargeted
  at the host, and the sidebar's resize handle searched the whole document.
- `templateChange` was a view effect on a component whose template is one static
  tag, so under OnPush the host received exactly one event however much the
  author edited.
- The packaged element requested `cedar-logo.png` from the embedder's server,
  which the package does not carry.
- Restricting a search to an ontology sent `ontologies`, which the terminology
  server ignores; the parameter is `sources`.
- Search results were read as BioPortal's shape rather than the terminology
  server's, so the ontology column was empty for every genuine result.
- The YAML highlighter put two spaces after every key.
- Three `@for` blocks tracked `undefined`, which Angular reported as 57 duplicate
  keys per render.

### Removed

- Every rendering of the artifact as code. The preview panel drew its own form
  from the field list, with JSON and YAML tabs above it, a second copy of the
  export panel behind those, and a term-search modal for filling the preview in;
  under the editor sat two accordions showing the same two serializations again,
  and a syntax highlighter served both. An author was shown this component's idea
  of CEDAR rather than the renderer that will show the form, three times over.
  Preview is CEE now, and the File menu writes both serializations as files.
- The Electron shell, its IPC bridge — which accepted any filesystem path the
  renderer offered — the service behind it, the menu wiring and five
  devDependencies. Open and save are a file input and a download.
- The BioPortal API key, its modal, its `localStorage` entry, the menu item and a
  debug strip that had shipped reporting whether the key was set. The search
  endpoint builds an anonymous request context, so the key was never read: the
  gate turned a working search off in exchange for nothing.
- `src/app/core/cedar-shim/`: a hand-written CEDAR serializer, a YAML emitter and
  a YAML parser, replaced by the model library.
- The Figma Make scaffolding: an abandoned React application under
  `react-src-backup/`, the tool's guidelines template, a copy of shadcn's
  `globals.css` that nothing imported, and 120 lines of type declarations
  describing a format this code does not produce.
- A search box in the constraint panel that was `disabled` and had no handler.
