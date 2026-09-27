# NASA Challenge Conversation Handoff

## Source and Coverage

This is a compact handoff from the ChatGPT conversation **NASA Challenge** (`6aa17a15-ba78-83ec-b93b-4cd52bbd4577`). The accessible history contains five turns covering team naming, the SPHEREx challenge, a banner request, and an app proposal. This is a summary, not a verbatim transcript.

The conversation links to a fuller `Space_Tekong_Build_Plan.md` attachment, but that file was not available through the conversation export. The banner request is visible, but its generated result is not. The repository contains `banner.png`; this export does not establish whether it is the same image.

## Condensed Turn Log

1. The user explored names beginning with “Pulau”; the assistant suggested several island-and-space names.
2. The user chose **Tekong**; the assistant drafted a Singapore-based team description.
3. The user returned to the problem statement; the assistant framed it as making SPHEREx images easy to compare across time.
4. The user requested a dark, star-filled, 16:9 **Space Tekong** banner. No generated result appears in the accessible history.
5. The user requested research and a build plan; the assistant proposed a guided comparison app, a scientific image pipeline, and a four-person hackathon schedule.

## Goal and Challenge Interpretation

- The team chose **Tekong**, a Singaporean reference to Pulau Tekong, and used **Space Tekong** for the app branding.
- The challenge was summarized as a public web tool that displays SPHEREx sky images and helps anyone see how the sky changes over time.
- The conversation's essential workflow was **compare real observations of the same sky area across dates, notice a change, and inspect the evidence**. Finding Planet X or training an AI detector was presented as optional work, not the core requirement.
- A dark, star-filled, 16:9 **Space Tekong** banner was requested. The conversation export does not contain the generated image.

## Earlier App Proposal

The assistant proposed a guided SPHEREx time explorer for people without astronomy experience. Its proposed first release had two or three curated regions, at least two observations per region, and one usable wavelength selection. The visitor would choose a region, blink or compare frames, move through actual observation dates, inspect timestamps and source links, mark a position, and share the exact view. Known-object overlays and automatic candidate detection were later-stage ideas.

The proposed data path was: search IRSA SPHEREx Quick Release images with SIA, obtain small FITS cutouts, check quality and wavelength compatibility, align the frames on a common sky grid, render previews, and serve a manifest to the viewer. The conversation identified the critical scientific constraint: wavelength varies across a SPHEREx image, so two arbitrary exposures cannot be treated as directly comparable. Different processing versions of one exposure are not different observation dates. Predicted object positions are not detections.

The historical stack proposal used React, Vite, Tailwind, Aladin Lite, FastAPI, Python astronomy libraries, local files, SQLite, Docker Compose, and possibly Coolify. It assumed **four teammates and a 48-hour build**. These were suggestions in that chat, not current project commitments.

## Current Decisions That Supersede the Earlier Proposal

The [current build plan](build-plan.md) is the source of truth for implementation. The team is **Jian Wei, Aryan, and Dennise**, with ownership of data processing, the viewer, and Cloudflare integration respectively.

- **Audience**: Students and other general users with little astronomy knowledge.
- **October 31 prototype**: One real comparison region is enough. Show its location in a simple sky overview, then open a guided blink view with pause and manual stepping.
- **Wavelengths**: Start with one verified comparable view and add choices only when the data supports them.
- **Evidence**: Use plain-language explanations with optional dates, coordinates, wavelengths, quality notes, and original IRSA links. A shared URL preserves the exact frames and marker.
- **Claims**: Automatically flagged changes remain candidates for investigation. A valid comparison without visible motion can still be shown honestly.
- **Search and updates**: Search bounded sky areas automatically within a **$20 monthly Cloudflare budget**. The October processing run may be started on demand; scheduling follows once repeat runs are reliable. Reject unsuitable results and retain the last good public catalog.
- **Hosting**: Keep the existing TanStack Start app on Cloudflare Workers, process FITS files in a Cloudflare Container, and store versioned cutouts, previews, and manifests in R2.
- **Success check**: A first-time visitor can compare the images, understand what a possible change means, and open the source observations in about two minutes.

## Confirmed Progress and Open Work

- The repository has a starter TanStack Start app and the [build plan](build-plan.md). No SPHEREx viewer or processing pipeline has been implemented yet.
- A promising QR2 D1 pair was located near **RA 270°, Dec +66.5607°**, observed on **August 15, 2025** and **April 15, 2026**. Initial position-specific wavelength estimates are close to 0.910 µm. Alignment, quality, and visible motion still need verification. The [2025 image](https://irsa.ipac.caltech.edu/ibe/data/spherex/qr2/level2/2025W33_2C/l2b-v20-2025-267/1/level2_2025W33_2C_0253_1D1_spx_l2b-v20-2025-267.fits) and [2026 image](https://irsa.ipac.caltech.edu/ibe/data/spherex/qr2/level2/2026W16_1A/l2b-v24-2026-110/1/level2_2026W16_1A_0482_1D1_spx_l2b-v24-2026-110.fits) are candidate inputs, not proof of a moving object.
- The next technical step is to validate that pair end to end, benchmark cutout processing on Cloudflare, and set a measured search limit under the monthly budget.

The historical conversation raised event preparation rules as a question but did not resolve them. The user later set that topic outside this planning discussion.
