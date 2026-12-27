<script>
    import { onMount } from 'svelte'
    import { select } from 'd3-selection'
    import { drag } from 'd3-drag'
    import { geoArea, geoBounds, geoCentroid, geoContains } from 'd3-geo'
    import { width, height, path, loadRegions, getRegionName, getRegionCode, getRegionCountry, getRegionColor, setProjection, getDefaultProjection, getRegionProjection } from '#lib/map.ts'

    let regions    = $state([])
    let selected   = $state.raw(null)
    let countiesByState = $state.raw(new Map())
    let countyError = $state(null)
    let mapVersion = $state(0)
    let loading    = $state(true)
    let error      = $state(null)

    let { rotation, scale } = getDefaultProjection()
    let animationFrame
    function redraw() {
        setProjection(rotation, scale)
        mapVersion++
    }

    function rotatable(svg) {
        const spin = drag()
            .container(() => svg)
            .clickDistance(4)
            .on('drag', e => {
                cancelAnimationFrame(animationFrame)
                const degrees = 60 / scale
                const lat = rotation[1] - e.dy * degrees
                rotation = [rotation[0] + e.dx * degrees, Math.max(-90, Math.min(90, lat))]
                redraw()
            })

        function wheel(e) {
            e.preventDefault()
            cancelAnimationFrame(animationFrame)
            scale = Math.max(200, Math.min(5000, scale * Math.exp(-e.deltaY * 0.001)))
            redraw()
        }

        select(svg).call(spin)
        svg.addEventListener('wheel', wheel, { passive: false })

        return {
            destroy() {
                select(svg).on('.drag', null)
                svg.removeEventListener('wheel', wheel)
            }
        }
    }

    function resetView() {
        animateTo(getDefaultProjection())
    }

    function animateTo(target) {
        cancelAnimationFrame(animationFrame)

        const startRotation = [...rotation]
        const startScale = scale
        const startTime = performance.now()

        // turn the short way around the globe
        const turn = ((target.rotation[0] - startRotation[0]) % 360 + 540) % 360 - 180
        const tilt = target.rotation[1] - startRotation[1]

        function animate(time) {
            let t = Math.min((time - startTime) / 600, 1)
            t = t * t * (3 - 2 * t)

            rotation = [startRotation[0] + turn * t, startRotation[1] + tilt * t]
            scale = startScale + (target.scale - startScale) * t

            redraw()

            if (t < 1) animationFrame = requestAnimationFrame(animate)
        }

        animationFrame = requestAnimationFrame(animate)
    }

    function selectRegion(region) {
        selected = selected === region ? null : region
        animateTo(selected ? getRegionProjection(selected) : getDefaultProjection())
    }

    function handleKey(event, region) {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            selectRegion(region)
        }
    }

    function rewind(feature) {
        const fix = polygon =>
            geoArea({ type: 'Polygon', coordinates: polygon }) > 2 * Math.PI
                ? polygon.map(ring => [...ring].reverse())
                : polygon

        const { type, coordinates } = feature.geometry
        return {
            ...feature,
            geometry: { type, coordinates: type === 'Polygon' ? fix(coordinates) : coordinates.map(fix) }
        }
    }

    async function loadCounties() {
        const response = await fetch('/counties.geojson')
        if (!response.ok) throw new Error(`counties.geojson: ${response.status}`)
        const data = await response.json()

        return data.features
            .filter(f => f.geometry)
            .map(f => {
                const feature = rewind(f)
                return { feature, centre: geoCentroid(feature) }
            })
    }

    function groupByState(states, allCounties) {
        return new Map(states.map(state => {
            const [[west, south], [east, north]] = geoBounds(state)

            const inBox = ([lon, lat]) =>
                lat >= south && lat <= north &&
                (west <= east ? lon >= west && lon <= east : lon >= west || lon <= east)

            const inside = allCounties
                .filter(c => inBox(c.centre) && geoContains(state, c.centre))
                .map(c => c.feature)

            return [state, inside]
        }))
    }

    let stateCounties = $derived(countiesByState.get(selected) ?? [])

    const countyName = county => county.properties?.NAME ?? county.properties?.name ?? 'County'

    onMount(() => {
        const statesLoaded = loadRegions()
            .then(all => regions = all.filter(r => getRegionCountry(r) === 'USA'))
            .catch(err => error = err.message)
            .finally(() => loading = false)

        // load and sort every county in the background, before anything is clicked
        Promise.all([statesLoaded, loadCounties()])
            .then(([, counties]) => countiesByState = groupByState(regions, counties))
            .catch(err => countyError = err.message)

        return () => cancelAnimationFrame(animationFrame)
    })
</script>

<div class="app">
    <main class="map-container">
        {#if loading}
            <p class="message">Loading map…</p>
        {:else if error}
            <p class="message">The map didn’t load: {error}</p>
        {:else}
            <svg use:rotatable viewBox={`0 0 ${width} ${height}`}>
                {#each regions as region}
                    {#if region !== selected || stateCounties.length === 0}
                        <path
                            d={(mapVersion, path(region))}
                            fill={getRegionColor(region, selected)}
                            class:selected={region === selected}
                            role="button"
                            tabindex="0"
                            aria-label={getRegionName(region)}
                            onclick={() => selectRegion(region)}
                            onkeydown={e => handleKey(e, region)}
                        >
                            <title>{getRegionName(region)}</title>
                        </path>
                    {/if}
                {/each}

                {#each stateCounties as county}
                    <path class="county" d={(mapVersion, path(county))}>
                        <title>{countyName(county)}</title>
                    </path>
                {/each}
            </svg>
        {/if}
    </main>

    <aside class="sidebar">
        {#if selected}
            <h1>{getRegionName(selected)}</h1>
            <p>{getRegionCode(selected)}, United States</p>
            {#if countyError}
                <p>Counties didn’t load: {countyError}</p>
            {:else if countiesByState.size === 0}
                <p>Loading counties…</p>
            {:else}
                <p>{stateCounties.length} counties</p>
            {/if}
            <button onclick={() => selectRegion(selected)}>Show all states</button>
        {:else}
            <h1>United States</h1>
            <p>Select a state to zoom in. Drag to rotate the globe, scroll to zoom.</p>
            <button onclick={resetView}>Reset view</button>
        {/if}
    </aside>
</div>

<style>
    .app {
        display: flex;
        min-height: 650px;
        background: #dde7ec;
        color: #17303f;
        font-family: system-ui, sans-serif;
    }

    .map-container {
        flex: 1;
        min-width: 0;
        display: grid;
        place-items: center;
        overflow: hidden;
    }

    svg {
        display: block;
        width: 100%;
        height: auto;
        cursor: grab;
        touch-action: none;
    }

    svg:active {
        cursor: grabbing;
    }

    path {
        stroke: #fff;
        stroke-width: 1;
        stroke-linejoin: round;
        cursor: pointer;
        outline: none;
        transition: filter 0.15s;
    }

    path:hover {
        filter: brightness(0.9);
    }

    path.selected,
    path:focus-visible {
        stroke: #17303f;
        stroke-width: 2;
    }

    path.county {
        fill: #a9bfcc;
        stroke-width: 0.75;
        cursor: default;
    }

    .sidebar {
        box-sizing: border-box;
        width: 280px;
        padding: 32px 28px;
        background: #fff;
    }

    h1 {
        margin: 0 0 8px;
        font-size: 30px;
        line-height: 1.15;
    }

    .sidebar p {
        margin: 0;
        color: #5b6f7b;
    }

    button {
        margin-top: 24px;
        padding: 10px 16px;
        border: 0;
        border-radius: 6px;
        background: #17303f;
        color: #fff;
        font: inherit;
        cursor: pointer;
    }

    button:hover {
        background: #2a4a5e;
    }

    .message {
        padding: 30px;
        text-align: center;
    }

    @media (max-width: 700px) {
        .app {
            flex-direction: column;
            min-height: 0;
        }

        .sidebar {
            width: 100%;
        }
    }
</style>