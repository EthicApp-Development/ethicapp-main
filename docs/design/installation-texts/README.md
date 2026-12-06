# Installation texts: management console and auth mockups

These are the mockups for epic #1245, which lets each installation manage its own legal and informational texts from the management console. The maintainer reviewed and approved them on 5 December 2026 (#1254). They are the interface specification for the console page (#1249) and for recording and asking for acceptance at sign-in (#1250).

The mockups are static. Nothing is saved or sent, and the figures (58 accounts, version numbers, dates) are examples. The content is in Spanish and uses the Universidad de Valladolid notice as the installation's own text.

## Decisions the mockups assume

- An installation's text replaces the bundled text for that document and locale.
- Texts are edited as Markdown, with a live preview of what users will see.
- When a new version is published, each user accepts it at their next sign-in.
- An account created by an administrator accepts at its first sign-in.

## Files

Each file is self-contained; open it in a browser. The links between them follow the intended flow. `frames/` holds each file rendered as a PNG at 1366 px wide.

Management console:

| File | Screen |
| --- | --- |
| `01-document-list.html` | The documents per locale, each with the bundled text or the installation's published version |
| `01-document-list--load-error.html` | The same page when the texts cannot be loaded |
| `02-editor.html` | Markdown editor beside the live preview; type in it to see the preview, the character count and the unpublished-changes mark |
| `02-editor--over-limit.html` | The editor with a text longer than the limit |
| `02-editor--empty.html` | The editor without text |
| `03-publish-confirmation.html` | What publishing changes for users, the reason for the change and the password check |
| `04-version-history.html` | The versions of a document, who published each and how many accounts accepted it; return to the bundled text |
| `04-version-history--no-versions.html` | The history of a document that only has the bundled text |
| `05-user-acceptance.html` | The user page, with the version of each document the account accepted and when |

Auth application:

| File | Screen |
| --- | --- |
| `06-sign-up.html` | Sign-up with the installation's notice |
| `07-accept-new-version.html` | What an existing user gets at sign-in after a new version is published |
| `08-accept-first-sign-in.html` | The first sign-in of an account created by an administrator |

## Changes after approval

- 6 December 2026, decided by the maintainer after the mockups were approved: the publish confirmation (`03-publish-confirmation.html`) and the return to the bundled text ask whether users must accept the change ("Pedir a los usuarios que acepten esta versión", ticked by default); a minor change asks nobody, and the version history marks it.

## What the mockups do not settle

- They use inline styles that approximate the console (dark side menu, cards, Bootstrap 5 colors). The pages are built with the console's own components and styles, not with this markup.
- The preview in `02-editor.html` only understands headings, list items and paragraphs. The real preview uses the same renderer as the auth application (#1248).
- The character limit (20,000) and the wording of each message are proposals.
