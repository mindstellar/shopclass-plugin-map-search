# Map Search

Adds a map of listings to the search page. Pins group into clusters, a pin opens a card with the photo, title, price and a link, and **Search this area** shows the listings in the part of the map on screen.

![The map above the search results](assets/screenshot-1.png)

## Requirements

- Shopclass 7.1.0 or later
- PHP 8.2 or later
- Distance search switched on (Settings → General)
- Listings with a map position. A listing gets one from its city or region, or from its address when an address lookup plugin is set up.

## Install

1. Open Plugins → Browse (or upload the zip from the GitHub release).
2. Install.
3. Activate.

## Set up

Open Plugins → Map Search → Settings. The **Status** line says whether the map shows, and why not.

| Setting | Default | What it does |
| --- | --- | --- |
| Map style address | `https://tiles.openfreemap.org/styles/liberty` | The MapLibre style JSON, over https. OpenFreeMap needs no key. |
| Dark map style address | `https://tiles.openfreemap.org/styles/dark` | Used when the page is dark. Empty uses the style above. |
| Provider key | none | For a provider that needs a key. Put `{key}` in the style address where it goes. |
| Default centre latitude, longitude | empty | Empty: the map zooms to fit the listings. Set both to open on a fixed place instead. |
| Default zoom | 2 | 0 is the world, 18 a street. |
| Pins per map view | 200 | The most listings loaded at once, 50 to 500. |
| Show the map above the search results | on | Draws the map on the search page in themes that have a place for it. |

A keyed provider, for example MapTiler: `https://api.maptiler.com/maps/streets-v2/style.json?key={key}`. The key is sent to every visitor's browser, so limit it to your site's address in the provider's dashboard.

## Nearby places

In **Plugins → Map Search → Settings**, enable **Show places near the listing pin**. Choose a radius of 100–3,000 metres and which categories to show. The default radius is 1,000 metres. The feature starts off.

On a listing with coordinates, the map shows one named place per enabled category, chosen from the OpenMapTiles `poi` layer. Coverage and detail depend on the provider, zoom and loaded tiles. Distances are straight lines from the public pin, in the site's units. Approximate pins are marked. Selecting a name highlights the marker and vice versa.

The map loads near the viewport. The browser keeps up to eight results for 30 minutes in the tab. No separate places service or database table is needed. The plugin uses `item_detail`. A theme can place the map earlier by printing `\mindstellar\mapsearch\Nearby::render(osc_item())`. The first map on a page takes precedence.

## How it works

- The map loads its pins from the plugin's own address, `map-search/pins`, after each move. The REST API is not used: it gives only exact positions (listings placed by their city have none), and its guest answers cannot be cached.
- The pins come from core's search, with the search page's filters and the map's box. They hold only what the listing page shows: title, price, photo, link and map position. A listing placed by its city or region says "Approximate location".
- Answers are cached for a minute and limited to 120 requests a minute per visitor address.
- **Search this area** opens the search page for the box on screen, with the other filters kept.
- The map credit "© OpenStreetMap contributors" always shows, with the tile provider's credit.
- The map follows the page's light or dark mode: `data-theme` or `data-bs-theme` on `<html>`, else the device setting.
- With no JavaScript or WebGL, a link to the list of results shows instead. Screen readers hear the number of listings on the map.

## For themes

Themes place the map; the plugin draws it. The map shows on the `search_ads_listing_top` hook on the search page. A theme without that hook, or one that wants the map somewhere else, calls:

```php
<?php if (function_exists('map_search_render')) { map_search_render(); } ?>
```

Use `map_search_render(["lazy" => true])` to fetch MapLibre when the map enters the viewport. Hide a list-only map with `display: none`. Listen for `map-search:error` to fall back to the list.

Use `map_search_render(['price_labels' => true])` for price buttons. They open the same card as a pin. Crowded or unpriced locations keep their pins. The default is off. Set `--map-search-price-bg` and `--map-search-price-fg` for the button colours.

Options: `class` (extra class names), `center` (`array(lat, lng)`), `zoom`, `search_button` (`false` hides **Search this area**). The map is drawn once per page. A theme that places it itself turns the hook off:

```php
osc_add_filter('map_search_auto_place', static fn () => false);
```

Price buttons expose the listing ID in `data-listing-id`. Dispatch `new CustomEvent('map-search:highlight', {detail: {id}})` on the map to highlight that price, including a crowded price. Pass `null` as the ID to clear. Style `.map-search-price.is-highlighted` in the theme. The map emits `map-search:close` when its popup closes. The status line has the class `map-search-count` while it shows only the number of listings.

Listen for `map-search:ready` on the map container before initialisation. `event.detail.map` gives the MapLibre instance for additional controls. Wait for its `load` event before adding layers.

A pin click fires a cancelable `map-search:pin` event on the map (`detail`: `id`, `url`, `title`); call `preventDefault()` to open the listing your own way instead of the card.

Style it with CSS variables on `.map-search`: `--map-search-height`, `--map-search-radius`, `--map-search-pin`, `--map-search-cluster`, `--map-search-cluster-text`, `--map-search-ring`, `--map-search-button-bg`, `--map-search-button-fg`, `--map-search-focus` and others in `assets/map-search.css`. The pin and cluster colours are read from `--map-search-pin`, `--map-search-cluster`, `--map-search-cluster-text` and `--map-search-ring` on the map, and again when the page switches between light and dark, so `light-dark()` values work.

## Notes

- Nothing shows while distance search is off or while no listing has a map position.
- The scripts load only on pages that draw the map. MapLibre GL JS 5.24.0 ships with the plugin (BSD-3-Clause, `assets/maplibre/LICENSE.txt`); no CDN is used.
- The OpenStreetMap tile servers (`tile.openstreetmap.org`) are refused as a style address. Their use policy does not allow sites like this one.
- The plugin stores eight preferences. Uninstall removes them. It adds no tables.
- Works on shared hosting.

## For developers

Run the tests with `./tests/run.sh` (PHP and Node, no database or network). They read core's `BoxFilter` from `../shopclass`, or from `SHOPCLASS_CORE`, which must be Shopclass 7.1. Rebuild the translation template with `php tools/make-pot.php`.

## Support

https://github.com/mindstellar/shopclass-plugin-map-search/issues

## License

GPL-3.0-or-later. MapLibre GL JS is BSD-3-Clause.
