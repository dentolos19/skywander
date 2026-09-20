# Planet X and SPHEREx

## Official Challenge

Tekong is pursuing the NASA Space Apps challenge [Planet X and SPHEREx](https://www.spaceappschallenge.org/2026/challenges/planet-x-and-spherex/).

The challenge is categorized as **Advanced** and identifies **Astrophysics**, **Planets & Moons**, and **Software** as its principal skill areas.

## Problem Statement

Since 2025, NASA's SPHEREx mission has mapped the entire sky every six months in 102 bands of near-infrared light. Its observations contain more than one billion objects. Comets, asteroids, stars, brown dwarfs, and potentially undiscovered planets can reveal themselves by changing position between observations, but the volume of data makes manual inspection by any one person impractical.

The challenge is to create a **public-facing web tool** that displays SPHEREx sky images and makes it easy for anyone to quickly see how the sky changes over time.

## Tekong's Interpretation

The essential workflow is:

> SPHEREx images from different times → easy visual comparison → help people notice what changed.

The required outcome is an accessible comparison tool. The challenge does not require the team to discover Planet X, train an AI model, or build a fully automatic detection pipeline. Those capabilities may strengthen the project, but they are enhancements rather than the minimum solution.

## Product Direction

Our working concept is a sky explorer that helps people inspect repeated observations through:

- A time-based comparison of the same region of the sky.
- Controls for exploring SPHEREx wavelength bands.
- Clear visual cues for objects whose positions or appearance change.
- Contextual details that help users understand what they are seeing.
- Optional candidate detection or cross-referencing for known moving objects.

The first priority is to make temporal change obvious and exploration intuitive. Automated detection, artificial intelligence, candidate ranking, and advanced analysis should only be added after the comparison experience works well.

## Success Criteria

A successful solution should:

- Display SPHEREx imagery in a public web interface.
- Let users compare observations of the same sky region across time.
- Preserve spatial alignment closely enough for change to be meaningful.
- Explain controls and results to users without astronomy expertise.
- Distinguish observed change from interpretation or scientific certainty.
- Demonstrate a focused end-to-end experience within the 48-hour event.

## Open Questions

The team still needs to validate:

- Which SPHEREx image products are publicly accessible and practical for the prototype.
- How observations should be aligned and normalized across dates and wavelength bands.
- Which comparison interaction best reveals movement: a slider, blink comparison, animation, difference image, or a combination.
- How known Solar System objects can be cross-referenced without overwhelming the core experience.
- Which apparent changes are artifacts, noise, variable brightness, or genuine motion.

## Sources

- [Official Planet X and SPHEREx Challenge](https://www.spaceappschallenge.org/2026/challenges/planet-x-and-spherex/), published September 17, 2026.
