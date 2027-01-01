// SPDX-License-Identifier: GPL-3.0-or-later
;(() => {
    const categories = {
        school: 'school', hospital: 'hospital', railway: 'transit', bus: 'transit',
        park: 'park', shop: 'shop', grocery: 'shop', cafe: 'cafe',
    }

    function metres([x, y], [lng, lat]) {
        const rad = Math.PI / 180
        const a = Math.sin((y - lat) * rad / 2) ** 2 +
            Math.cos(y * rad) * Math.cos(lat * rad) * Math.sin((x - lng) * rad / 2) ** 2
        return 12742000 * Math.asin(Math.sqrt(Math.min(1, a)))
    }

    function closest(features, center, options, lang) {
        const best = new Map()
        for (const feature of features) {
            const p = feature.properties
            const type = categories[p.class]
            if (!Object.hasOwn(options.types, type) || feature.geometry.type !== 'Point') continue
            if (type === 'hospital' && p.subclass && p.subclass !== 'hospital') continue
            const name = p['name:' + lang] || p.name
            if (!name) continue
            const point = feature.geometry.coordinates
            const distance = metres(center, point)
            if (distance <= options.radius && (!best.has(type) || distance < best.get(type).distance))
                best.set(type, { name, type, point, distance })
        }
        return [...best.values()].sort((a, b) => a.distance - b.distance)
    }

    // Keep the listing pin clear and give adjacent places separate tap targets.
    function offsets(points, width = Infinity, height = Infinity) {
        const occupied = [points[0]]
        return points.slice(1).map(({x, y}) => {
            for (let ring = 0; ring <= 4; ring++) {
                const count = Math.max(1, ring * 8)
                for (let i = 0; i < count; i++) {
                    const angle = 2 * Math.PI * i / count
                    const dx = Math.round(38 * ring * Math.cos(angle))
                    const dy = Math.round(38 * ring * Math.sin(angle))
                    if (x + dx < 22 || x + dx > width - 22 || y + dy < 22 || y + dy > height - 42) continue
                    if (x + dx > width - 60 && y + dy < 92) continue
                    if (occupied.some((p, j) => Math.hypot(x + dx - p.x, y + dy - p.y) < (j ? 44 : 34))) continue
                    occupied.push({x: x + dx, y: y + dy})
                    return [dx, dy]
                }
            }
            return [0, 0]
        })
    }

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = { closest, metres, offsets }
        return
    }

    const root = document.querySelector('.map-nearby')
    if (!root) return
    const cfg = JSON.parse(root.querySelector('.map-search-config').textContent)
    const options = cfg.nearby
    const center = [cfg.center[1], cfg.center[0]]
    const list = root.querySelector('.map-places')
    const status = root.querySelector('.map-search-status')
    const language = document.documentElement.lang.split('-')[0]
    const key = JSON.stringify([center, language, options.radius, Object.keys(options.types)])
    const cache = 'map-search.places'
    const read = () => {
        try {
            return JSON.parse(sessionStorage.getItem(cache) || '[]').filter(entry => entry.expires > Date.now())
        } catch { return [] }
    }

    root.addEventListener('map-search:error', () => {
        root.classList.add('map-unavailable')
        status.textContent = cfg.text.noMap
    })
    root.addEventListener('map-search:ready', ({ detail: { map } }) => {
        const gl = window.maplibregl
        const origin = document.createElement('span')
        origin.className = 'places-origin'
        origin.title = cfg.text.origin
        new gl.Marker({ element: origin }).setLngLat(center).addTo(map)
        map.scrollZoom.disable()
        status.textContent = cfg.text.loading
        const saved = read().find(entry => entry.key === key)
        if (saved?.places?.length) show(saved.places)
        else {
            const lat = options.radius / 111195
            const lng = lat / Math.cos(center[1] * Math.PI / 180)
            const area = [[center[0] - lng, center[1] - lat], [center[0] + lng, center[1] + lat]]
            map.fitBounds(area, { maxZoom: 14, duration: 0 })
            const timer = setTimeout(() => { status.textContent = cfg.text.empty }, 12000)
            const candidates = []
            let moved = false
            const track = e => { if (e.originalEvent) moved = true }
            map.on('movestart', track)
            function collect() {
                // Dark styles can omit the POI labels even though the tiles contain them.
                const sources = map.getStyle()?.sources || {}
                for (const [source, spec] of Object.entries(sources)) {
                    if (spec.type !== 'vector') continue
                    const features = map.querySourceFeatures(source, {sourceLayer: 'poi'})
                    candidates.push(...closest(features, center, options, language))
                }
            }
            map.once('idle', () => {
                // Smaller places only appear on the detailed tiles around the home.
                if (!moved && map.getZoom() < 13.99) {
                    collect()
                    map.jumpTo({center, zoom: 14})
                    map.once('idle', finish)
                } else finish()
            })
            function finish() {
                clearTimeout(timer)
                map.off('movestart', track)
                collect()
                candidates.sort((a, b) => a.distance - b.distance)
                const places = candidates.filter((place, i) => candidates.findIndex(p => p.type === place.type) === i)
                if (!moved && places.length) {
                    try {
                        const entry = { key, places, expires: Date.now() + 1800000 }
                        sessionStorage.setItem(cache, JSON.stringify([entry, ...read().slice(0, 7)]))
                    } catch {}
                }
                show(places, !moved)
            }
        }

        function show(places, adjust = true) {
            status.textContent = places.length ? '' : cfg.text.empty
            if (!places.length) return
            const bounds = new gl.LngLatBounds(center, center)
            const number = new Intl.NumberFormat(document.documentElement.lang || undefined, {maximumFractionDigits: 1})
            const unit = options.unit === 'mi' ? 1609.344 : 1000
            const pairs = []
            const markers = []
            places.forEach(({ name, type, point, distance }, index) => {
                bounds.extend(point)
                const pin = document.createElement('button')
                pin.type = 'button'
                pin.className = 'places-pin'
                pin.textContent = index + 1
                pin.setAttribute('aria-label', name)
                const row = document.createElement('button')
                row.type = 'button'
                const label = document.createElement('span')
                label.textContent = name
                const kind = document.createElement('small')
                kind.textContent = options.types[type]
                label.append(kind)
                const value = document.createElement('span')
                value.textContent = (distance < unit * .05 ? '< ' + number.format(.1) : number.format(distance / unit)) + ' ' + options.unit
                const indexLabel = document.createElement('b')
                indexLabel.textContent = index + 1
                row.append(indexLabel, label, value)
                list.append(row)
                markers.push(new gl.Marker({element:pin}).setLngLat(point).addTo(map))
                pairs.push([pin, row])
                for (const control of [pin, row]) {
                    control.setAttribute('aria-pressed', 'false')
                    control.onmouseenter = control.onfocus = () => {
                        for (const node of [pin, row]) node.classList.add('is-over')
                    }
                    control.onmouseleave = control.onblur = () => {
                        for (const node of [pin, row]) node.classList.remove('is-over')
                    }
                    control.onclick = e => {
                        e.stopPropagation()
                        const active = control.getAttribute('aria-pressed') === 'true'
                        pairs.forEach((pair, i) => pair.forEach(node =>
                            node.setAttribute('aria-pressed', String(!active && i === index))))
                        if (active) fit()
                        else map.easeTo({center: point, zoom: Math.max(15, map.getZoom()), duration: 270})
                    }
                }
            })
            const note = document.createElement('small')
            note.textContent = cfg.text.note
            list.append(note)
            function fit() { map.fitBounds(bounds, { padding: 56, maxZoom: 15, duration: 0 }) }
            function separate() {
                const points = [map.project(center), ...places.map(place => map.project(place.point))]
                const box = map.getContainer()
                offsets(points, box.clientWidth, box.clientHeight).forEach(([dx, dy], i) => {
                    markers[i].setOffset([dx, dy])
                    const style = pairs[i][0].style
                    style.setProperty('--leader-length', Math.max(0, Math.hypot(dx, dy) - 15) + 'px')
                    style.setProperty('--leader-angle', Math.atan2(-dy, -dx) + 'rad')
                })
            }
            map.on('moveend', separate)
            map.on('resize', separate)
            if (adjust) fit()
            separate()
        }
    })
})()
