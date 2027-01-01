# nikothine brand kit

The mark is a doorway in the shape of a lowercase n. The dot inside it is the same dot the app uses for a skill that is loaded. The look is calm and precise, close to a native Mac app.

## Name

Always lowercase: `nikothine`, also at the start of a sentence and in titles.

- Tagline: One home for every coding agent's setup
- Headline: Every coding agent. One setup.

## Files

| File | Use |
| --- | --- |
| `mark.svg` | The mark alone, in the brand gradient, on a transparent ground. |
| `mark-mono.svg` | One colour. It fills with `currentColor` when inlined and renders black as an image. |
| `logo.svg` | Mark and wordmark for light grounds. The text is outlined. |
| `logo-dark.svg` | Mark and wordmark for dark grounds. |
| `icon.svg` | Full-bleed square for avatars and anywhere the platform crops the corners. |
| `tile.svg` | Rounded tile that fills its canvas, for use inside layouts. |
| `app-icon.svg` | The same tile on the macOS icon grid (824 of 1024), for app bundles. |
| `favicon.svg` | Simplified drawing on a 32 px grid, for 48 px and below. |
| `png/icon-{16..1024}.png` | `tile.svg` as PNG. 16, 32 and 48 come from `favicon.svg`. |
| `png/app-icon-{16..1024}.png` | `app-icon.svg` as PNG. |
| `png/apple-touch-icon.png` | 180 px, full bleed, no transparency. |
| `png/avatar-{256,512,1024}.png` | `icon.svg` as PNG. |
| `png/mark-{64..512}.png` | `mark.svg` as PNG. |
| `png/logo.png`, `png/logo-dark.png` | The logos at 3x. |

Rebuild everything with `node scripts/media/brand.cjs`.

## Colours

| Name | Light | Dark | Use |
| --- | --- | --- | --- |
| Doorway green | `#2fc184` to `#0c7a4a` | same | The mark and icon only, top to bottom. |
| Action | `#1a7a51` | `#1d7850` | The one main button on a screen. |
| Action hover | `#146441` | `#23895d` | Hover on that button. |
| Accent | `#126a45` | `#6fd3a6` | Links and selected text. |
| Ink | `#17191a` | `#f1f2f2` | Text. |
| Soft ink | `#5f6468` | `#a0a5a8` | Secondary text. |
| Ground | `#fafaf9` | `#161718` | Page background. |
| Side | `#efefed` | `#0c0d0d` | Sidebars and recessed areas. |
| Raised | `#ffffff` | `#1f2122` | Panels and cards. |
| Field | `#ededeb` | `#252729` | Inputs and inset areas. |
| Loaded | `#12784c` | `#55cd98` | Something works. |
| Limited | `#8f5200` | `#efb252` | Something is limited. |
| Blocked | `#c02a33` | `#ff878d` | Something is broken. |

Neutrals are warm. Red and amber only report trouble, so keep them out of decoration.

## Type

- Interface and headlines: the system face. `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", sans-serif`.
- Code, paths and commands: `ui-monospace, "SF Mono", Menlo, Consolas, monospace`.
- Headlines are semibold to bold (600 to 700) with slightly tight tracking (-0.02em). Body text is regular (400).
- The wordmark is drawn from Inter SemiBold (SIL Open Font License) and converted to outlines. Do not retype it.

## Clear space and size

- Keep clear space on every side equal to the diameter of the dot in the mark, about 30% of the mark's height.
- Smallest mark: 16 px. Smallest logo: 96 px wide. Below 48 px for an icon, use `favicon.svg`.
- Corners in layouts: 8 px for controls, 14 px for panels.

## Usage

- Use `logo.svg` on white or light neutral grounds and `logo-dark.svg` on near-black grounds.
- On photos, green or busy grounds, use the one-colour mark in white or ink, or the tile.
- Do not stretch, rotate, outline or recolour the mark, move the dot, or round the square shoulder.
- Do not add glows, heavy shadows or extra gradients behind the logo.
- Show the real app in screenshots. Keep one idea and one short headline per image.

## Voice

Plain and specific. Say what the app does. No em dashes, no hype, and no numbers or quotes that cannot be checked.
