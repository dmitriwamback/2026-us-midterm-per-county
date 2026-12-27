import {
    geoOrthographic,
    geoPath,
    geoCentroid
} from "d3-geo";


export const width = 1000;
export const height = 900;

const defaultScale = 600;
const defaultRotation = [100, -45];


export const projection = geoOrthographic()
    .rotate(defaultRotation)
    .scale(defaultScale)
    .translate([width / 2, height / 2]);


export const path = geoPath(projection);


export async function loadRegions() {

    const response = await fetch("/admin1.geojson");

    if (!response.ok) {
        throw new Error(
            `Failed to load regions: ${response.statusText}`
        );
    }

    const data = await response.json();

    return data.features.filter(feature => {

        const country = feature.properties.adm0_a3;

        return country === "USA";
    });
}


export function getRegionName(region) {
    return region.properties.name;
}


export function getRegionCode(region) {
    return region.properties.iso_3166_2;
}


export function getRegionCountry(region) {
    return region.properties.adm0_a3;
}


export function getRegionColor(region, selected, first = true) {

    if (region === selected && first) {
        return getRegionColor(region, selected, false);
    }

    if (getRegionCountry(region) === "USA") {
        return first
            ? "#183480"
            : "rgb(20, 33, 85)";
    }

    return "#ccc";
}


export function getRegionProjection(region) {

    const [lon, lat] = geoCentroid(region);

    return {
        rotation: [-lon, -lat],
        scale: getRegionScale(region)
    };
}


function getRegionScale(region) {

    const oldRotation = projection.rotate();
    const oldScale = projection.scale();


    const [lon, lat] = geoCentroid(region);


    projection
        .rotate([-lon, -lat])
        .scale(defaultScale);


    const [[x0, y0], [x1, y1]] =
        path.bounds(region);


    const regionWidth = x1 - x0;
    const regionHeight = y1 - y0;


    projection
        .rotate(oldRotation)
        .scale(oldScale);


    if (regionWidth <= 0 || regionHeight <= 0) {
        return defaultScale;
    }


    const targetWidth = width * 0.65;
    const targetHeight = height * 0.65;


    const scaleMultiplier = Math.min(
        targetWidth / regionWidth,
        targetHeight / regionHeight
    );


    return defaultScale * scaleMultiplier;
}


export function getDefaultProjection() {

    return {
        rotation: [...defaultRotation],
        scale: defaultScale
    };
}


export function setProjection(rotation, scale) {

    projection
        .rotate(rotation)
        .scale(scale);
}