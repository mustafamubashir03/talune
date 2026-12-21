# TaviBook brand specification

## Positioning

TaviBook is a source-grounded research, learning and study environment. It turns documents, websites, lectures and notes into useful knowledge, explanations, conversations and study artifacts.

The identity should feel friendly, approachable and premium: a polished knowledge companion, not a children's reading app and not a generic AI chatbot.

## Logo system

### Monogram

A rounded page containing a solid T whose stem ends in a bookmark notch. It combines the TaviBook initial with the book/page idea and stays legible at 16 px.

### Wordmark

`TaviBook` is set in outlined letterforms derived from Instrument Serif (SIL Open Font License): `Tavi` upright and `Book` italic. Optical kerning is manual, and the i terminal is a diamond. All letters are vector paths, so no font is required at runtime.

### Files

| Asset | Location |
| --- | --- |
| Wordmark, light background | `public/brand/tavibook-wordmark-light.svg` |
| Wordmark, dark background | `public/brand/tavibook-wordmark-dark.svg` |
| Wordmark, `currentColor` | `public/brand/tavibook-wordmark-mono.svg` |
| Monogram, light | `public/brand/tavibook-monogram-light.svg` |
| Monogram, dark | `public/brand/tavibook-monogram-dark.svg` |
| Monogram, `currentColor` | `public/brand/tavibook-monogram-mono.svg` |
| App icon (SVG) | `public/brand/tavibook-app-icon.svg` |
| App icons (PNG) | `public/brand/tavibook-app-icon-{512,192,180}.png` |
| Favicons | `public/brand/favicon-{32,16}.png`, `public/favicon.ico`, `app/icon.svg` |
| Apple touch icon | `app/apple-icon.png` |
| Social image | `public/brand/tavibook-og.png`, `app/opengraph-image.png` |
| Wordmark exports | `public/brand/tavibook-wordmark-{light,dark}.png` |
| React components | `components/brand/tavibook-logo.tsx` |

## Color

| Token | Value | Use |
| --- | --- | --- |
| Ink | `#17181A` | Primary mark, text on paper |
| Paper | `#F7F3EA` | Backgrounds, reversed mark |
| Graphite | `#5F5B52` | Secondary copy |
| Clay | `#B65C3A` | Restrained accent only |

The monogram and wordmark are monochrome. Do not add gradients, glows or multiple brand colors to the mark.

## Typography

- **Wordmark:** custom outlined letterforms (Instrument Serif regular + italic base), never live text.
- **Product UI:** existing Geist Sans, Geist Mono and Nunito Sans heading stack. The rebrand does not replace the interface type system.

## Clear space and minimum size

- Keep clear space of at least half the monogram width on every side.
- Wordmark minimum width: 96 px digital / 24 mm print.
- Monogram minimum size: 16 px digital.
- Do not place the monogram inside another colored tile; it is a complete mark.

## Usage

Do:

- Use the monogram alone at small sizes and the wordmark when width allows.
- Use Ink on Paper or Paper on Ink.
- Keep the mark flat and unshadowed.

Do not:

- Recolor individual letters, stretch, rotate or outline the mark.
- Add sparkles, brains, circuits or AI motifs.
- Put the mark over busy imagery without a solid field.
- Use the wordmark as body text.

## Interface application

- Sidebar: monogram plus the compact `TaviBook` interface lockup.
- Authentication: monogram plus the full wordmark; branded source motif in the supporting panel.
- Metadata: `TaviBook` application name, title template, Open Graph and Twitter cards.
- Internal identifiers (local-storage keys, Pinecone index, B2 bucket, database tables) keep their existing names to preserve data and configuration.
