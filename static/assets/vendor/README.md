# Vendored libraries

Served from our own origin because the CSP allows no third-party scripts. Update by downloading
the npm tarball, checking it, and copying the same files.

| Library | Version | Files | npm tarball SHA-256 |
| --- | --- | --- | --- |
| [MapLibre GL JS](https://maplibre.org/) (BSD-3-Clause) | 5.24.1 | `dist/maplibre-gl-csp.js`, `dist/maplibre-gl-csp-worker.js`, `dist/maplibre-gl.css` | `b84d7fdf7fba5922fd3fff9a92733936c7a03b99165afc6c84f41c311bdbfa9d` |
| [deck.gl](https://deck.gl/) (MIT) | 9.4.1 | `dist.min.js` → `deck.gl.min.js` | `fb1bba3e9ca7e82e68adc7d9eac51de92cd4b38ce6d875c2cb3de0705a959827` |

MapLibre's CSP build loads its worker from `maplibre-gl-csp-worker.js` (set with
`maplibregl.setWorkerUrl`), so no `blob:` workers are needed.
