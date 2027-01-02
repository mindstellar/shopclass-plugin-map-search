# Changelog

## 0.2.0

- Show nearby places and straight-line distances on listing pages.
- The map also loads when an optimiser joins the page's scripts.

## 0.1.7

- Load MapLibre on demand for maps that start hidden.

## 0.1.6

- Expose the map to themes after controls are installed.

## 0.1.5

### Added
- Themes can show prices on map pins.
- Themes can highlight the matching price when a visitor points at a listing.

## 0.1.4

### Changed
- Tested with Shopclass 7.2.

## 0.1.3

### Changed
- Admin pages are under Plugins → Map Search.

## 0.1.2

### Fixed
- The search page shows no map when a search finds nothing, unless the search is a map area.

## 0.1.1

### Fixed
- On a narrow map the credits fold behind the info button, so they no longer cover the map.

## 0.1.0

### New
- A map of listings on the search page, with pin clusters, a card per pin and a "Search this area" button.
- Pins for the map view load after each move, from core's search, capped and rate-limited.
- OpenFreeMap tiles by default with no key; any MapLibre style, with an optional provider key.
- With no centre set, the map zooms to fit the listings on first load; a centre set in the settings wins.
- Light and dark map styles that follow the page.
- `map_search_render()` for themes, and the `map_search_auto_place` filter to turn off the search page placement.
- A cancelable `map-search:pin` event on pin click, so a theme can open the listing itself.
