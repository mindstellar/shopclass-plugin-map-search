// SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { closest, metres, offsets } = require('../assets/nearby.js')

function poi(kind, name, east, extra = {}) {
    return {
        properties: { class: kind, name, ...extra },
        geometry: { type: 'Point', coordinates: [east, 0] },
    }
}

test('takes the closest named point per enabled category, in distance order', () => {
    const far = poi('school', 'West', .008)
    const park = poi('park', 'Garden', .003, {'name:fr': 'Jardin'})
    const points = [far, park, park, poi('school', 'Central', .001), poi('park', '', 0),
        poi('cafe', 'House', 0), poi('hospital', 'Clinic', 0, { subclass: 'clinic' }),
        poi('hospital', 'Regional', .012), { ...park, geometry: { type: 'LineString' } }]
    const opt = { types: {school:'Schools', park:'Parks', hospital:'Hospitals'}, radius:1000 }
    const result = closest(points, [0, 0], opt, 'fr')
    assert.deepEqual(result.map(p => p.name), ['Central', 'Jardin'])
    assert.equal(Math.round(result[0].distance), 111)
    assert.equal(Math.round(metres([0,60],[.01,60])), 556)
})

test('six nearby controls clear each other, map controls and the property pin', () => {
    const places = Array.from({length: 7}, () => ({x: 140, y: 160}))
    const deltas = offsets(places, 280, 320)
    assert.equal(deltas.length, 6)
    deltas.forEach(([dx, dy], i) => {
        assert.ok(Math.hypot(dx, dy) >= 34)
        assert.ok(Math.abs(dx) <= 118 && Math.abs(dy) <= 118)
        for (const [x,y] of deltas.slice(0, i)) assert.ok(Math.hypot(x - dx, y - dy) >= 44)
    })
    assert.deepEqual(offsets([{x:60,y:60},{x:120,y:120}]), [[0,0]])
})

test('a point under the zoom control is displaced', () => {
    const [[dx, dy]] = offsets([{x: 180, y: 160}, {x: 320, y: 50}], 350, 320)
    assert.ok(320 + dx <= 290 || 50 + dy >= 92)
})
