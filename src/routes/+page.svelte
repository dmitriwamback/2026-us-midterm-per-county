<script>
    import { onMount } from 'svelte'
    import { width, height, path, loadRegions, getRegionName, getRegionCode, getRegionCountry, getRegionColor, setProjection, getDefaultProjection, getRegionProjection } from '#lib/map.ts'

    let regions    = $state([])
    let selected   = $state.raw(null)
    let mapVersion = $state(0)
    let loading    = $state(true)
    let error      = $state(null)

    let { rotation, scale } = getDefaultProjection()
    let animationFrame

    function animateTo(target) {
        cancelAnimationFrame(animationFrame)

        const startRotation = [...rotation]
        const startScale = scale
        const startTime = performance.now()

        function animate(time) {
            let t = Math.min((time - startTime) / 600, 1)
            t = t * t * (3 - 2 * t)

            rotation = startRotation.map((v, i) => v + (target.rotation[i] - v) * t)
            scale = startScale + (target.scale - startScale) * t

            setProjection(rotation, scale)
            mapVersion++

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
            <svg viewBox={`0 0 ${width} ${height}`}>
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
            <p>Select a state to zoom in.</p>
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