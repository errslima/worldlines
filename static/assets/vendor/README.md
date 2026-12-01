# Vendored libraries

Served from our own origin because the CSP allows no third-party scripts. Update by downloading
the npm tarball, checking it, and copying the same files.

| Library | Version | Files | npm tarball SHA-256 |
| --- | --- | --- | --- |
| [deck.gl](https://deck.gl/) (MIT) | 9.4.1 | `dist.min.js` → `deck.gl.min.js` | `fb1bba3e9ca7e82e68adc7d9eac51de92cd4b38ce6d875c2cb3de0705a959827` |

MapLibre GL JS 5.24.1 was used until 2026-12-01, when the map switched to the Equal Earth
projection, which MapLibre doesn't support; deck.gl now draws everything on its own.
