<?php
// SPDX-License-Identifier: GPL-3.0-or-later
declare(strict_types=1);

namespace mindstellar\mapsearch;

final class Nearby
{
    public static function fields(): array
    {
        $fields = [];
        foreach ([
            'school' => __('Schools', 'map-search'),
            'hospital' => __('Hospitals', 'map-search'),
            'transit' => __('Public transport', 'map-search'),
            'park' => __('Parks', 'map-search'),
            'shop' => __('Shops', 'map-search'),
            'cafe' => __('Cafés', 'map-search'),
        ] as $name => $label) {
            $fields[] = ['name' => 'nearby_' . $name, 'label' => $label, 'type' => 'checkbox', 'default' => true];
        }
        return $fields;
    }

    public static function autoPlace(): void
    {
        echo self::render((array) osc_item());
    }

    public static function render(array $item): string
    {
        if (!osc_geo_search_enabled() || !osc_settings_value(Plugin::PAGE, 'nearby')) {
            return '';
        }
        $lat = $item['d_geo_lat'] ?? null;
        $lng = $item['d_geo_long'] ?? null;
        if (!is_numeric($lat) || !is_numeric($lng) || abs((float) $lat) > 85 || abs((float) $lng) > 180) {
            return '';
        }
        $types = [];
        foreach (self::fields() as $field) {
            if (osc_settings_value(Plugin::PAGE, $field['name'])) {
                $types[substr($field['name'], 7)] = $field['label'];
            }
        }
        if (!$types || !Widget::claim()) {
            return '';
        }
        $radius = (int) osc_settings_value(Plugin::PAGE, 'nearby_radius');
        $config = Widget::config([
            'center' => [round((float) $lat, 5), round((float) $lng, 5)],
            'zoom' => 14, 'search_button' => false,
        ], [], ['locale' => osc_current_user_locale()]);
        $config['nearby'] = [
            'radius' => max(100, min(3000, $radius)),
            'types' => $types,
            'unit' => osc_distance_unit(),
        ];
        $config['text']['map'] = __('Nearby places', 'map-search');
        $config['text']['empty'] = __('No nearby places are available on this map.', 'map-search');
        $config['text']['loading'] = __('Finding nearby places…', 'map-search');
        $config['text']['origin'] = __('Listing location', 'map-search');
        $config['text']['note'] = ($item['e_geo_precision'] ?? '') === 'exact'
            ? __('Straight-line distances from the listing pin.', 'map-search')
            : __('Straight-line distances from the approximate location.', 'map-search');
        osc_register_script('map-search-places', Plugin::asset('assets/nearby.js'));
        osc_register_script('map-search', Plugin::asset('assets/map-search.js'), ['map-search-places']);
        osc_enqueue_script('map-search');
        return Widget::html($config, [Plugin::asset('assets/map-search.css')], 'map-nearby', [
            'script' => Plugin::asset('assets/maplibre/maplibre-gl.js'),
            'style' => Plugin::asset('assets/maplibre/maplibre-gl.css'),
        ]);
    }
}
