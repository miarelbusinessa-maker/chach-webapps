# Сторонние данные и библиотеки (мини-апп «Мой путь»)

## Картографические данные
- **OpenStreetMap** — © участники OpenStreetMap, лицензия ODbL 1.0: https://www.openstreetmap.org/copyright
  Используется в `tiles/tashkent.pmtiles` (экстракт Ташкента, bbox 69.15,41.24,69.36,41.40, z0–15)
  и в линиях маршрута `data/route.json` → `segments` (построены по дорожному графу OSM).
  Атрибуция «© OpenStreetMap» всегда видна на карте.
- **Protomaps Basemap** — схема тайлов и сборка `build.protomaps.com/20261206.pmtiles` (basemap v4.15.2),
  https://protomaps.com, https://github.com/protomaps/basemaps — BSD-3-Clause (код), данные — ODbL.
- **Шрифты подписей** `fonts/Noto Sans Regular`, `fonts/Noto Sans Italic` — глифы из
  https://github.com/protomaps/basemaps-assets, шрифт Noto Sans — SIL Open Font License 1.1.

## Библиотеки (копии в `vendor/`)
- **MapLibre GL JS 5.24.1** — BSD-3-Clause, https://github.com/maplibre/maplibre-gl-js
- **pmtiles 4.5.0** — BSD-3-Clause, https://github.com/protomaps/PMTiles

## Алгоритм тумана
- Подход (клетки z20, offscreen-canvas, вырезание `destination-out`) — по образцу **Fogwalk**
  (MIT, https://github.com/bigdevwhale/fogwalk). Код `js/fog.js` написан заново, фрагменты Fogwalk не копировались.
  Если в будущем код Fogwalk будет заимствован — добавить сюда его MIT-уведомление целиком.

## Своё
- `img/fog_noise.png` — сгенерирована процедурно (value-noise), без сторонних исходников.
- `styles/parchment.json` — свой стиль на слоях схемы Protomaps, палитра проекта.
