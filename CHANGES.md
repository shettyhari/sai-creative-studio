# Changes

## 6.2.0-experimental.1, 22 December 2026
- Runs as a separate studio (folder `experimental-6.2.0`, port 8081) with its own data and only the free AI connection. See `experimental/`.
- Every AI design plan is recorded exactly as it came, with what was wrong with it. No design rule changed.

## 6.2.0, 22 December 2026: phase 2, the design core
- New: the AI makes one design plan for each creative (`client/core/plan.js`). It places everything freely; there is no list of layouts.
- New: the builder (`client/core/build.js`) turns a plan into separate layers with measured type, balanced lines, shared edges, people kept clear and contrast measured on the picture.
- The AI corrects its own plan once, using what the builder measured. At most 2 text calls for each size, no image calls.
- Layers can now have rounded photographs, coloured words and line icons. Older creatives look exactly as before.
- Only at `/?core=next`. The normal studio still uses the current engine.

## 6.1.0, 22 December 2026: phase 1, reliable inputs
- One reader for the copy, wherever it is typed. Headings such as "USPs:" and "Subtext:" are no longer printed.
- New: the brief. Copy, all brand rules in full, sizes, reference and checks in one place (`client/core/brief.js`).
- New: every AI answer in the new core is checked against a fixed format, corrected once, and never replaced silently (`client/core/aireply.js`).
- New test view at `/?core=next`. The normal studio still uses the current design engine.
- Every build records its source. Unused full-advert code moved to `archive`.

## 6.0.0 as installed on 22 December 2026
- Free AI mode, usage page, exact error messages, subject position fix.
