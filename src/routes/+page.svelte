<script>
    import { onMount } from 'svelte'
    import { select } from 'd3-selection'
    import { drag } from 'd3-drag'
    import { width, height, path, loadRegions, getRegionName, getRegionCode, getRegionCountry, getRegionColor, setProjection, getDefaultProjection, getRegionProjection } from '#lib/map.ts'

    let regions    = $state([])
    let selected   = $state.raw(null)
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

    onMount(() => {
        loadRegions()
            .then(all => regions = all.filter(r => getRegionCountry(r) === 'USA'))
            .catch(err => error = err.message)
            .finally(() => loading = false)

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
                {/each}
            </svg>
        {/if}
    </main>

    <aside class="sidebar">
        {#if selected}
            <h1>{getRegionName(selected)}</h1>
            <p>{getRegionCode(selected)}, United States</p>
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