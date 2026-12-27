<script>
    import { onMount } from 'svelte'
    import { select } from 'd3-selection'
    import { drag } from 'd3-drag'
    import { csvParse } from 'd3-dsv'
    import { geoArea, geoBounds, geoCentroid, geoContains } from 'd3-geo'
    import { width, height, path, loadRegions, getRegionName, getRegionCode, getRegionCountry, setProjection, getDefaultProjection, getRegionProjection } from '#lib/map.ts'

    let regions    = $state([])
    let selected   = $state.raw(null)
    let countiesByState = $state.raw(new Map())
    let countyError = $state(null)
    let mapVersion = $state(0)
    let office     = $state('senate')

    const noRace = {
        senate: new Set([
            'Arizona', 'California', 'Connecticut', 'District of Columbia', 'Hawaii', 'Indiana',
            'Maryland', 'Missouri', 'Nevada', 'New York', 'North Dakota', 'Pennsylvania', 'Utah',
            'Vermont', 'Washington', 'Wisconsin'
        ]),
        governor: new Set([
            'Delaware', 'District of Columbia', 'Indiana', 'Kentucky', 'Louisiana', 'Mississippi',
            'Missouri', 'Montana', 'New Jersey', 'North Carolina', 'North Dakota', 'Utah',
            'Virginia', 'Washington', 'West Virginia'
        ])
    }

    const hasRace = region => !noRace[office].has(getRegionName(region))

    function setOffice(next) {
        office = next
        if (selected && !hasRace(selected)) selectRegion(selected)
    }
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
                hover = null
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
        hover = null
        if (region !== selected && !hasRace(region)) return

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

    function stateCode({ properties: p }) {
        const code = p?.REGION_COD ?? p?.STATEFP ?? p?.STATE ?? p?.STATE_FIPS ?? p?.statefp
        if (code != null) return String(code).padStart(2, '0')

        const id = String(p?.GEOID ?? p?.FIPS ?? '')
        return id.length === 5 ? id.slice(0, 2) : null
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

            const votes = new Map()
            for (const county of inside) {
                const code = stateCode(county)
                if (code) votes.set(code, (votes.get(code) ?? 0) + 1)
            }
            const [best] = [...votes].sort((a, b) => b[1] - a[1])

            if (!best) return [state, inside]

            return [state, allCounties.map(c => c.feature).filter(c => stateCode(c) === best[0])]
        }))
    }

    // the results file doesn't use county boundaries in these states
    const statewideOnly = new Set(['Alaska', 'Connecticut'])

    let stateCounties = $derived(
        selected && !statewideOnly.has(getRegionName(selected))
            ? countiesByState.get(selected) ?? []
            : []
    )

    let countyResults = $state.raw(new Map())
    let stateResults  = $state.raw(new Map())
    let resultsError  = $state(null)

    async function loadResults() {
        const response = await fetch('/counties.csv')
        if (!response.ok) throw new Error(`counties.csv: ${response.status}`)

        const byCounty = new Map()
        const byState = new Map()

        for (const r of csvParse(await response.text())) {
            const officeName = r.office.toLowerCase()
            if (officeName !== 'senate' && officeName !== 'governor') continue

            const row = {
                a: { name: r.candidate_a, party: r.party_a, votes: +r.votes_a },
                b: { name: r.candidate_b, party: r.party_b, votes: +r.votes_b },
                total: +r.total_votes
            }
            byCounty.set(`${officeName}:${r.fips}`, row)

            const key = `${officeName}:${r.fips.slice(0, 2)}`
            const sum = byState.get(key)
            if (sum) {
                sum.a.votes += row.a.votes
                sum.b.votes += row.b.votes
                sum.total += row.total
            } else {
                byState.set(key, structuredClone(row))
            }
        }

        countyResults = byCounty
        stateResults = byState
    }

    const countyResult = county => countyResults.get(`${office}:${county.properties.CODE_LOCAL}`)

    function stateResult(region) {
        const county = countiesByState.get(region)?.[0]
        return county && stateResults.get(`${office}:${stateCode(county)}`)
    }

    const partyColors = { D: '#2166ac', R: '#b2182b', I: '#7b5aa6' }

    function resultColor(result) {
        if (!result || !result.total) return '#5a5f62'
        const leader = result.a.votes >= result.b.votes ? result.a : result.b
        const margin = Math.abs(result.a.votes - result.b.votes) / result.total
        return shade(partyColors[leader.party] ?? '#8a8a5c', margin)
    }

    const FULL_MARGIN = 0.3

    function shade(color, margin) {
        const amount = 0.2 + 0.8 * Math.min(margin / FULL_MARGIN, 1)
        const channels = [1, 3, 5].map(i => {
            const full = parseInt(color.slice(i, i + 2), 16)
            return Math.round(245 + (full - 245) * amount)
        })
        return `rgb(${channels.join(', ')})`
    }

    let hover = $state.raw(null)

    function showTooltip(event, shape) {
        const x = event.clientX + 260 > window.innerWidth ? event.clientX - 254 : event.clientX + 14
        const y = event.clientY + 200 > window.innerHeight ? event.clientY - 180 : event.clientY + 16
        hover = { ...shape, x, y }
    }

    let tooltip = $derived.by(() => {
        if (!hover) return null

        const { region, county } = hover
        const name = region ? getRegionName(region) : countyName(county)
        if (region && !hasRace(region)) return { name, note: 'No race' }

        const result = region ? stateResult(region) : countyResult(county)
        if (!result || !result.total) return { name, note: 'No data' }

        const [first, second] = [result.a, result.b].sort((x, y) => y.votes - x.votes)
        const gap = first.votes - second.votes
        return { name, first, second, total: result.total, gap, points: (gap / result.total * 100).toFixed(1) }
    })

    const countyName = county => county.properties?.NAME ?? county.properties?.name ?? 'County'

    onMount(() => {
        loadResults().catch(err => resultsError = err.message)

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

<svelte:head>
    <link href="https://fonts.googleapis.com/css2?family=Chivo:wght@400;600&family=Cormorant+Garamond:ital,wght@0,400;1,400&family=Wix+Madefor+Text:wght@400;600&display=swap" rel="stylesheet">
</svelte:head>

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
                            fill={hasRace(region) ? resultColor(stateResult(region)) : '#2b3b45'}
                            class:inactive={!hasRace(region)}
                            class:selected={region === selected}
                            role="button"
                            tabindex={hasRace(region) ? 0 : -1}
                            aria-disabled={!hasRace(region)}
                            aria-label={getRegionName(region)}
                            onclick={() => selectRegion(region)}
                            onpointermove={e => showTooltip(e, { region })}
                            onpointerleave={() => hover = null}
                            onkeydown={e => handleKey(e, region)}
                        >
                        </path>
                    {/if}
                {/each}

                {#each stateCounties as county}
                    <path
                        class="county"
                        role="img"
                        aria-label={countyName(county)}
                        d={(mapVersion, path(county))}
                        fill={resultColor(countyResult(county))}
                        onpointermove={e => showTooltip(e, { county })}
                        onpointerleave={() => hover = null}
                    />
                {/each}
            </svg>
        {/if}
    </main>

    <aside class="sidebar">
        <div class="toggle">
            <button class:active={office === 'senate'} aria-pressed={office === 'senate'}
                    onclick={() => setOffice('senate')}>Senate</button>
            <button class:active={office === 'governor'} aria-pressed={office === 'governor'}
                    onclick={() => setOffice('governor')}>Governor</button>
        </div>

        {#if selected}
            <h1>{getRegionName(selected)}</h1>
            <p>{getRegionCode(selected)}, United States</p>
            {#if statewideOnly.has(getRegionName(selected))}
                <p>Statewide results only</p>
            {:else if countyError}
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

        <div class="legend">
            {#each ['D', 'R'] as party}
                <div class="scale" style:background="linear-gradient(to right, {shade(partyColors[party], 0)}, {shade(partyColors[party], FULL_MARGIN)})"></div>
                <span>{party}: close to {FULL_MARGIN * 100}+ points</span>
            {/each}
        </div>

        {#if resultsError}
            <p>Results didn’t load: {resultsError}</p>
        {/if}

        <p class="credit">
            Unofficial results: <a href="https://callthemap.com/results">Call the Map</a> (CC BY 4.0)
            and <a href="https://civicapi.org">civicAPI</a>, compiled from state and county election offices.
        </p>
    </aside>
</div>

{#if tooltip}
    <div class="tooltip" style:left="{hover.x}px" style:top="{hover.y}px">
        <strong>{tooltip.name}</strong>
        {#if tooltip.note}
            <div>{tooltip.note}</div>
        {:else}
            <div class="leader" style:color={partyColors[tooltip.first.party]}>
                Most votes: {tooltip.first.name} ({tooltip.first.party})
            </div>
            <div>{tooltip.first.name}: {tooltip.first.votes.toLocaleString()}</div>
            <div>{tooltip.second.name}: {tooltip.second.votes.toLocaleString()}</div>
            <div>Total votes: {tooltip.total.toLocaleString()}</div>
            <div>Margin: {tooltip.points} points ({tooltip.gap.toLocaleString()} votes)</div>
        {/if}
    </div>
{/if}

<style>
    :global(html) {
        scrollbar-width: none;
    }

    :global(body) {
        margin: 0;
        background: rgb(20, 30, 36);
    }

    .app {
        display: flex;
        height: 100vh; /* map height */
        background: rgb(20, 30, 36);
        color: rgb(226, 226, 226);
        font-family: 'Wix Madefor Text', sans-serif;
    }

    .map-container {
        flex: 1;
        min-width: 0;
        display: grid;
        grid-template: minmax(0, 1fr) / minmax(0, 1fr);
        place-items: center;
        overflow: hidden;
        background: rgb(16, 24, 28);
    }

    svg {
        display: block;
        width: 100%;
        height: 100%;
        min-height: 0;
        cursor: grab;
        touch-action: none;
    }

    svg:active {
        cursor: grabbing;
    }

    path {
        stroke: rgb(16, 24, 28);
        stroke-width: 1;
        stroke-linejoin: round;
        cursor: pointer;
        outline: none;
        transition: filter 0.2s ease-in-out;
    }

    path:hover {
        filter: brightness(1.2);
    }

    path.selected,
    path:focus-visible {
        stroke: #fff;
        stroke-width: 2;
    }

    path.county {
        stroke-width: 0.75;
        cursor: default;
    }

    path.inactive {
        cursor: default;
    }

    path.inactive:hover {
        filter: none;
    }

    .sidebar {
        overflow-y: auto;
        box-sizing: border-box;
        width: 300px;
        padding: 50px 24px;
        text-align: center;
    }

    h1 {
        margin: 0 0 12px;
        font-family: 'Chivo', sans-serif;
        font-size: 30px;
        font-weight: 600;
        line-height: 1.15;
        text-transform: uppercase;
    }

    .sidebar p {
        margin: 0;
        font-family: 'Cormorant Garamond', serif;
        font-size: 18px;
        font-style: italic;
    }

    button {
        margin-top: 24px;
        padding: 10px 16px;
        border: 0;
        background: none;
        color: #fff;
        font: inherit;
        user-select: none;
        cursor: pointer;
        transition: color 0.2s ease-in-out;
    }

    button:hover {
        color: rgb(106, 126, 136);
    }

    .toggle {
        display: flex;
        margin-bottom: 40px;
    }

    .toggle button {
        flex: 1;
        margin: 0;
        border-bottom: 2px solid transparent;
        font-family: 'Chivo', sans-serif;
        text-transform: uppercase;
    }

    .toggle button.active {
        border-bottom-color: currentColor;
    }

    .message {
        padding: 30px;
        text-align: center;
    }

    .tooltip {
        position: fixed;
        z-index: 10;
        width: 240px;
        box-sizing: border-box;
        padding: 12px 14px;
        border-radius: 12px;
        background: rgb(20, 30, 36);
        color: rgb(226, 226, 226);
        font: 14px/1.5 'Wix Madefor Text', sans-serif;
        box-shadow: 0 2px 8px black;
        pointer-events: none;
    }

    .tooltip strong {
        font-family: 'Chivo', sans-serif;
        font-size: 16px;
        text-transform: uppercase;
    }

    .leader {
        font-weight: 600;
        filter: brightness(1.5);
    }

    .legend {
        margin-top: 40px;
        font-size: 12px;
    }

    .scale {
        height: 10px;
        margin: 8px 0 4px;
        border-radius: 3px;
    }

    .sidebar .credit {
        margin-top: 32px;
        font-size: 14px;
        color: rgb(106, 126, 136);
    }

    .credit a {
        color: inherit;
    }

    @media (max-width: 700px) {
        .app {
            flex-direction: column;
            height: auto;
        }

        .map-container {
            flex: none;
            height: 70vh;
        }

        .sidebar {
            width: 100%;
        }
    }
</style>