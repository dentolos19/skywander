# Planet X and SPHEREx

Official challenge material and external guidance for Tekong's 2026 NASA Space Apps Challenge entry. Tekong's interpretation, success criteria, and scope live in [`PRODUCT.md`](../../PRODUCT.md).

The app was entered as **Space Tekong** and has since been renamed Skywander.

## Official Challenge

Tekong is pursuing the NASA Space Apps challenge [Planet X and SPHEREx](https://www.spaceappschallenge.org/2026/challenges/planet-x-and-spherex/).

The challenge is categorized as **Advanced** and identifies **Astrophysics**, **Planets & Moons**, and **Software** as its principal skill areas.

## Problem Statement

Since 2025, NASA's SPHEREx mission has mapped the entire sky every six months in 102 bands of near-infrared light. Its observations contain more than one billion objects. Comets, asteroids, stars, brown dwarfs, and potentially undiscovered planets can reveal themselves by changing position between observations, but the volume of data makes manual inspection by any one person impractical.

The challenge is to create a **public-facing web tool** that displays SPHEREx sky images and makes it easy for anyone to quickly see how the sky changes over time.

## Official Challenge Text

Copied verbatim from the [official challenge page](https://www.spaceappschallenge.org/2026/challenges/planet-x-and-spherex/) (pasted by the team on November 14, 2026) so developers can check new work against the exact wording. Event: 2026 NASA Space Apps Challenge. Difficulty: Advanced. Subjects: Astrophysics, Planets & Moons, Software.

> Since 2025, NASA’s SPHEREx mission has been mapping the entire sky every six months in 102 bands of near-infrared light, returning images of more than a billion objects. Comets, asteroids, stars, brown dwarfs, and even new planets reveal themselves by shifting position between images, but no one person can sift through all that data alone. Your challenge is to create a public-facing web tool to display images of the sky from SPHEREx mission, making it easy for anyone to quickly see how they change over time.

### Background

> Asteroids and comets orbit around the Sun. Nearby stars march across the sky as they orbit around the Galaxy. The Earth orbits the Sun too, causing objects near us to change their apparent positions. Watching for these motions help us discover new astronomical objects and also help measure the distances to these objects. For example, the dwarf planet Pluto was discovered when an astronomer compared two images of the sky taken at different times and recognized that one point of light had shifted between images.
>
> More recently, astronomers have mounted massive searches for nearby objects using this process with help from the public. Hundreds of thousands of volunteers have used this technique to discover asteroids, comets, stars and brown dwarfs—balls of gas too massive to be considered planets yet without enough mass to burn like stars. In fact, most of the known comets and brown dwarfs were discovered by volunteers in this manner through projects like backyardworlds.org.
>
> Since May 2025, NASA’s new SPHEREx mission has been returning unique data that could yield new discoveries. SPHEREx is mapping the whole sky once every six months in 102 bands of near-infrared light, making it uniquely sensitive to objects that are rich in hydrogen, water, carbon dioxide, carbon monoxide, and many other molecules. There will be too much data for any one person or even computer code to completely comprehend. There will be images of more than a billion objects - including brown dwarfs, quasars, comets, asteroids, stars, supernovae and galaxies - which often overlap or vary in brightness. We need your creative new tools to make the most of this treasure trove and help as many people as possible pitch in to make discoveries.

### Objectives

> Your challenge is to create a public-facing web tool to display images of the sky from the SPHEREx mission, making it easy for anyone to quickly see how they change over time. Users will enter the coordinates of a patch of sky (Right Ascension and declination). Your tool will display a series of images of that patch like a little video, making it easy to spot moving objects.
>
> Test your tool on Barnard’s Star, Epsilon Indi B (a pair of brown dwarfs orbiting a star), WISE 0855 (a fast-moving brown dwarf Right Ascension 08h55m10.831s, declination -7d14m42.53s), and variable stars RW Aurigae and R Draconis.

### Potential Considerations

> You may (but are not required to) consider the following:
>
> - New SPHEREx data is arriving fast! Make sure to design a tool that’s easy to update with the latest data releases.
> - Think creatively about how to display those 102 infrared bands so users can take advantage of them to make new discoveries! For example, it may make sense to separately add together all the data taken by each of the six detector arrays to improve the signal-to-noise in the images you display. Extra kudos if your tool can generate spectra on the fly.
> - It may help users discover moving objects if they have the options to add together or subtract images taken at different times.
> - Let users choose the field of view! Larger fields of view can make it possible to track faster-moving sources, at the cost of longer data transfer times.
> - Users could benefit from having the option to overlay astronomical data from other telescopes, such as the Gaia mission or the WISE mission.
> - If you make it possible to query your tool by including coordinates in the URL, users will be able to easily embed it in other websites and projects.
> - It can be useful to display metadata, like contamination flags.
> - Consider looking for publicly available tools that may help in handling astronomical data, like the Astrophy tools, and in displaying astronomical data, like the Aladin tool developed by the Strasbourg Astronomical Data Center (CDS).
> - For data and resources related to this challenge, refer to the Resources tab at the top of the page. More resources may be added before the hackathon begins.

## Conversation Context

The earlier [NASA Challenge conversation](chatgpt-conversation://6aa17a15-ba78-83ec-b93b-4cd52bbd4577) explored names beginning with “Pulau,” chose **Tekong** as a reference to Singapore's Pulau Tekong, and used **Space Tekong** for the app. It then returned to the challenge statement, requested a dark, star-filled, 16:9 Space Tekong banner, and developed an initial app proposal. The accessible export contains five turns and is a summary source, not a verbatim record. The banner result and a linked `Space_Tekong_Build_Plan.md` attachment were unavailable in that export; the repository's `banner.png` cannot be identified as that result from the export alone.

The initial proposal was a guided time explorer for people without astronomy experience: two or three curated regions, two dated observations per region, one usable wavelength, blink or side-by-side comparison, a timeline, source evidence, and marked, shareable views. Known-object overlays and automatic detection were proposed as later additions. Its suggested React, Vite, Tailwind, Aladin Lite, FastAPI, Python astronomy libraries, local files, SQLite, Docker Compose, and Coolify stack and four-person, 48-hour schedule were historical ideas, not current commitments. The conversation also raised event preparation rules without resolving them; that topic was later set outside this product plan.

## External Guidance

The Space Apps discussion recommends testing with a small set of real multi-epoch observations rather than treating simulated data as the real time series ([discussion 2165](https://github.com/nasa/spaceapps/discussions/2165)). The guidance on comparing epochs calls for WCS alignment, checking per-pixel wavelength and quality, and accounting for proper motion ([discussion 1847](https://github.com/nasa/spaceapps/discussions/1847)). Participants also reported intermittent SIA 502 responses ([discussion 2218](https://github.com/nasa/spaceapps/discussions/2218)) and TAP trouble alongside working SIA ([discussion 2183](https://github.com/nasa/spaceapps/discussions/2183)); these reports do not establish a general outage. The bounded source-key bootstrap in [ADR 0084](../decisions/0084-explicit-observation-source-bootstrap.md) keeps known metadata available during partial indexing without treating it as complete or preprocessing imagery. See also the official [SPHEREx data access](https://caltech-ipac.github.io/spherex-archive-documentation/spherex-data-access/) and [cutout tutorial](https://caltech-ipac.github.io/irsa-tutorials/spherex-cutouts/).

## Sources

- [Official Planet X and SPHEREx Challenge](https://www.spaceappschallenge.org/2026/challenges/planet-x-and-spherex/), published September 17, 2026.
