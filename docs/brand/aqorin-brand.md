# Aqorin brand specification

## Positioning

Aqorin is a source-grounded research, learning and study environment. It turns documents, websites, lectures and notes into useful knowledge, explanations and study artifacts.

The identity should read as a considered knowledge product: intelligent, precise, calm, editorial and credible. It intentionally avoids AI sparkles, brains, circuits, glows and generic gradient marks.

## Logo system

### Monogram

The monogram is a solid Q disc with an A carved out of it as negative space. The right leg of the A continues into the Q tail, so the mark reads as both letters. It is the compact identity for favicons, app icons and collapsed navigation.

### Wordmark

The wordmark is a custom-set `Aqorin` in outlined letterforms derived from Instrument Serif (SIL Open Font License). Optical kerning is tightened by hand, and the i terminal is replaced with a diamond. All letters are stored as vector paths, so the logo does not depend on a font being installed.

### Files

| Asset | Location |
| --- | --- |
| Wordmark, light background | `public/brand/aqorin-wordmark-light.svg` |
| Wordmark, dark background | `public/brand/aqorin-wordmark-dark.svg` |
| Wordmark, `currentColor` | `public/brand/aqorin-wordmark-mono.svg` |
| Monogram, light | `public/brand/aqorin-monogram-light.svg` |
| Monogram, dark | `public/brand/aqorin-monogram-dark.svg` |
| Monogram, `currentColor` | `public/brand/aqorin-monogram-mono.svg` |
| App icon (SVG) | `public/brand/aqorin-app-icon.svg` |
| App icons (PNG) | `public/brand/aqorin-app-icon-{512,192,180}.png` |
| Favicons | `public/brand/favicon-{32,16}.png`, `public/favicon.ico`, `app/icon.svg` |
| Apple touch icon | `app/apple-icon.png` |
| Social image | `public/brand/aqorin-og.png`, `app/opengraph-image.png` |
| Wordmark exports | `public/brand/aqorin-wordmark-{light,dark}.png` |
| React components | `components/brand/aqorin-logo.tsx` |

## Color

| Token | Value | Use |
| --- | --- | --- |
| Ink | `#191713` | Primary mark, text on paper |
| Paper | `#F5F1E8` | Backgrounds, reversed mark |
| Graphite | `#5E594F` | Secondary copy |
| Amber | `#B5651D` | Restrained accent only |

The monogram and wordmark are monochrome. Do not add gradients, glows or multiple brand colors to the mark.

## Typography

- **Wordmark:** custom outlined letterforms (Instrument Serif base), never live text.
- **Product UI:** existing Geist Sans, Geist Mono and Nunito Sans heading stack. The rebrand does not replace the interface type system.

## Clear space and minimum size

- Keep clear space of at least half the monogram diameter on every side.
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

- Sidebar: monogram plus the compact `Aqorin` interface lockup.
- Authentication: monogram plus the full wordmark; branded source motif in the supporting panel.
- Metadata: `Aqorin` application name, title template, Open Graph and Twitter cards.
- Internal identifiers (local-storage keys, Pinecone index, Vercel project, B2 bucket) keep their existing names to preserve data and configuration.
