# Literata (variable)

The EPUBs and cover use the **variable Literata 3.103**, not a set of static
optical-size cuts.

- `Literata-Variable.ttf` — upright, `opsz` 7–72, `wght` 200–900
- `Literata-Italic-Variable.ttf` — italic, same axes

- Copyright 2017 The Literata Project Authors
- Source: Google Fonts repository, `ofl/literata/`
  - <https://raw.githubusercontent.com/google/fonts/main/ofl/literata/Literata%5Bopsz%2Cwght%5D.ttf>
  - <https://raw.githubusercontent.com/google/fonts/main/ofl/literata/Literata-Italic%5Bopsz%2Cwght%5D.ttf>
- Downloaded on 2026-12-13; version 3.103.
- Licence: SIL Open Font License 1.1, see `OFL.txt`.
- SHA-256:
  - `b41138c9373112f32abb589cc22e8674b06ed4048b0c513be922bdd26f274440` upright
  - `d483dfaeba9cbf4ce71d32a52ee65df82f7e35b15fff8d1011cdb242d1fcd465` italic

The upright hash is the same file as the variable Literata installed locally and
used by KOReader, so the book now uses the exact font you were comparing against.

The EPUB CSS declares both faces with `font-weight: 200 900` and sets
`font-optical-sizing: auto` on the body. A reading system that supports variable
fonts (KOReader, Thorium, Apple Books, Chromium) selects the optical size from the
rendered font size automatically. The cover is rasterised by `sharp`/librsvg; it
sets `font-variation-settings` explicitly (`opsz` 16 for metadata, `24` for the
badge, `72` for the title) so it does not depend on the renderer's optical sizing.

If a reading system ignores variable-font axes, it falls back to Literata's
default instance (`opsz` 12, `wght` 400); a static fallback set can be added if
that ever matters on a target device.

The files are redistributed unmodified. If you ever subset them, check the OFL
for a Reserved Font Name first: a modified subset must not carry the original
family name unless the licence allows it.
