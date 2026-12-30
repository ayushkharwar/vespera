# Vespera asset licence log

All external assets used by Vespera must be CC0 or CC-BY. Every asset must be recorded here with source URL, author, licence, and where it is used. No game rips. No brand logos, official models, badges, paints, or trade dress.

Current procedural assets (terrain, road, water, vegetation, sky, smoke, fracture props, the Huayra Roadster fan model, materials, and shaders) are original to this project and listed as original work, not third-party assets.

## External assets

No external assets are used on `slice/m0-m2`. Step 1 of the 2026-12-30 look overhaul adds no third-party files.

The unmerged WIP branch `step2/hdr` (paused for archival) includes one CC0 external asset, not present on `slice/m0-m2`. Its licence metadata is recorded here and in a sidecar file on that branch:

| Asset | Source URL | Author | Licence | Used in |
|---|---|---|---|---|
| Kloofendal 48d Partly Cloudy (Pure Sky), 2K `.hdr`, 2048x1024, 5,451,493 bytes | https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky | Greg Zaal (original), Jarod Guest (sky edits) | CC0 1.0 Universal | Unmerged branch `step2/hdr` only: `public/assets/sky/kloofendal_48d_partly_cloudy_puresky_2k.hdr`, sidecar `kloofendal_48d_partly_cloudy_puresky_LICENSE.txt`; loaded by `src/render/hdri.ts` in the WIP draft |

| Asset | Source URL | Author | Licence | Used in |
|---|---|---|---|---|
| None yet | | | | |

## Rules for future steps

- Prefer CC0 from Poly Haven, ambientCG, and Sketchfab; CC-BY requires attribution here.
- Record the exact asset URL, author, licence, download date, file format, and the source file that loads it.
- Keep raw downloads and hardware texture source files under `public/assets/` (or the path listed above) and keep their sizes within the 8 GB VRAM and 1440p 60 fps budget.
- The Huayra Roadster remains a fan-made, non-commercial recreation. Do not use official Pagani assets or branding.
