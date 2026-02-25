const express = require("express");
const fetch = require("node-fetch");
const { haversineKm } = require("../utils/geo");

const router = express.Router();

const MARGE_KM_DEFAUT = 30;
const MIN_DIST_ENTRE_BORNES_KM = 30; // Fusionne les bornes trop proches

/**
 * Cherche la borne IRVE la plus proche via un filtre bounding box.
 * Utilise consolidated_latitude/longitude (coordonneesxy non indexé géo).
 *
 * @param {number} lat - Latitude
 * @param {number} lon - Longitude
 * @returns {object|null} Borne trouvée ou null
 */
async function findBestBorne(lat, lon) {
  const delta = 0.45; // ≈ 50km
  const where = `consolidated_latitude>${lat - delta} AND consolidated_latitude<${lat + delta} AND consolidated_longitude>${lon - delta} AND consolidated_longitude<${lon + delta}`;
  const params = new URLSearchParams({ limit: "1", where });

  try {
    const resp = await fetch(
      `https://odre.opendatasoft.com/api/explore/v2.1/catalog/datasets/bornes-irve/records?${params}`,
    );
    if (!resp.ok) return null;

    const data = await resp.json();
    if (!data.results?.length) return null;

    const rec = data.results[0];
    return {
      id: rec.id_pdc_itinerance,
      nom: rec.nom_amenageur || rec.nom_station,
      adresse: rec.adresse_station,
      lat: rec.consolidated_latitude,
      lon: rec.consolidated_longitude,
    };
  } catch (err) {
    console.error("[findBestBorne]", err);
    return null;
  }
}

/**
 * Calcule un segment de route ORS entre deux points GPS.
 *
 * @param {number} fromLat - Latitude départ segment
 * @param {number} fromLon - Longitude départ segment
 * @param {number} toLat   - Latitude arrivée segment
 * @param {number} toLon   - Longitude arrivée segment
 * @returns {object} GeoJSON feature du segment
 */
async function getSegment(fromLat, fromLon, toLat, toLon) {
  const resp = await fetch(
    "https://api.openrouteservice.org/v2/directions/driving-car/geojson",
    {
      method: "POST",
      headers: {
        Authorization: process.env.ORS_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        coordinates: [
          [fromLon, fromLat],
          [toLon, toLat],
        ],
      }),
    },
  );
  if (!resp.ok) throw new Error(`Erreur ORS segment: ${resp.status}`);
  const data = await resp.json();
  return data.features[0];
}

/**
 * GET /api/plan
 * Calcule un plan de trajet multi-segments passant par les bornes de recharge.
 * Les bornes trop proches les unes des autres sont fusionnées pour éviter
 * les détours inutiles (notamment avec une faible autonomie).
 *
 * @query {number} startLat  - Latitude départ
 * @query {number} startLon  - Longitude départ
 * @query {number} endLat    - Latitude arrivée
 * @query {number} endLon    - Longitude arrivée
 * @query {number} autonomie - Autonomie du véhicule en km
 * @query {number} marge     - Marge de sécurité en km (défaut: 30)
 */
router.get("/", async (req, res) => {
  const { startLat, startLon, endLat, endLon, autonomie, marge } = req.query;

  if (!startLat || !startLon || !endLat || !endLon || !autonomie) {
    return res.status(400).json({
      error: "startLat, startLon, endLat, endLon, autonomie obligatoires",
    });
  }

  const autonomieKm = parseFloat(autonomie);
  const margeKm = marge ? parseFloat(marge) : MARGE_KM_DEFAUT;
  const seuilEffectif = Math.max(autonomieKm - margeKm, autonomieKm * 0.6);
  const STEP_KM = 5;

  try {
    // 1. Route initiale directe pour détecter les positions d'arrêt
    const routeInitiale = await getSegment(
      parseFloat(startLat),
      parseFloat(startLon),
      parseFloat(endLat),
      parseFloat(endLon),
    );

    const coords = routeInitiale.geometry.coordinates;

    // 2. Échantillonnage de la route tous les ~5km
    const sampled = [coords[0]];
    let distBuffer = 0;

    for (let i = 1; i < coords.length; i++) {
      const [lon1, lat1] = coords[i - 1];
      const [lon2, lat2] = coords[i];
      distBuffer += haversineKm(lat1, lon1, lat2, lon2);
      if (distBuffer >= STEP_KM) {
        sampled.push(coords[i]);
        distBuffer = 0;
      }
    }
    sampled.push(coords[coords.length - 1]);

    // 3. Détection des positions d'arrêt sur la route échantillonnée
    let distDepuisCharge = 0;
    let distCumulee = 0;
    const stopPositions = [];

    for (let i = 1; i < sampled.length; i++) {
      const [lon1, lat1] = sampled[i - 1];
      const [lon2, lat2] = sampled[i];
      const d = haversineKm(lat1, lon1, lat2, lon2);
      distCumulee += d;
      distDepuisCharge += d;

      if (distDepuisCharge >= seuilEffectif) {
        stopPositions.push({
          lat: lat2,
          lon: lon2,
          distanceDepuisDepart: parseFloat(distCumulee.toFixed(1)),
        });
        distDepuisCharge = 0;
      }
    }

    // 4. Recherche des bornes en parallèle pour toutes les positions d'arrêt
    const bornes = await Promise.all(
      stopPositions.map((s) => findBestBorne(s.lat, s.lon)),
    );

    const stops = bornes.map((borne, idx) => ({
      stop: stopPositions[idx],
      borne,
    }));

    // 5. Construction des waypoints en dédupliquant les bornes trop proches
    // Évite les détours inutiles quand l'autonomie est très faible
    const waypoints = [
      { lat: parseFloat(startLat), lon: parseFloat(startLon) },
    ];

    let derniereBorne = null;

    for (const s of stops) {
      const { borne } = s;
      if (!borne?.lat || !borne?.lon) continue;

      if (!derniereBorne) {
        waypoints.push({ lat: borne.lat, lon: borne.lon });
        derniereBorne = borne;
        continue;
      }

      const dist = haversineKm(
        derniereBorne.lat,
        derniereBorne.lon,
        borne.lat,
        borne.lon,
      );

      if (dist >= MIN_DIST_ENTRE_BORNES_KM) {
        waypoints.push({ lat: borne.lat, lon: borne.lon });
        derniereBorne = borne;
      }
    }

    waypoints.push({ lat: parseFloat(endLat), lon: parseFloat(endLon) });

    // 6. Calcul des segments ORS en séquence (départ → borne1 → borne2 → arrivée)
    const segments = [];
    for (let i = 0; i < waypoints.length - 1; i++) {
      const seg = await getSegment(
        waypoints[i].lat,
        waypoints[i].lon,
        waypoints[i + 1].lat,
        waypoints[i + 1].lon,
      );
      segments.push(seg);
    }

    // 7. Assemblage des segments en une seule polyligne GeoJSON
    const allCoords = segments.flatMap((seg) => seg.geometry.coordinates);
    const distanceTotale = segments.reduce(
      (sum, seg) => sum + seg.properties.segments[0].distance / 1000,
      0,
    );

    const routeAssemblee = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: { type: "LineString", coordinates: allCoords },
          properties: { distanceTotale: parseFloat(distanceTotale.toFixed(1)) },
        },
      ],
    };

    res.json({
      route: routeAssemblee,
      stops,
      distanceTotale: parseFloat(distanceTotale.toFixed(1)),
    });
  } catch (err) {
    console.error("[plan]", err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
