const express = require("express");
const fetch = require("node-fetch");
const { haversineKm } = require("../utils/geo");

const router = express.Router();
const MARGE_KM_DEFAUT = 30;

/**
 * Cherche la borne IRVE la plus proche via un filtre bounding box.
 * Utilise consolidated_latitude/longitude (coordonneesxy non indexé).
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
 * GET /api/plan
 * Calcule le plan de trajet : route ORS + arrêts de recharge + bornes IRVE.
 * L'algo échantillonne la route tous les ~5km pour limiter les appels API.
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
  const seuil = autonomieKm - margeKm;

  // Sécurité : si autonomie trop faible, on force une marge minimale
  const seuilEffectif = Math.max(seuil, autonomieKm * 0.6);

  try {
    // 1. Récupération de l'itinéraire ORS
    const orsResp = await fetch(
      "https://api.openrouteservice.org/v2/directions/driving-car/geojson",
      {
        method: "POST",
        headers: {
          Authorization: process.env.ORS_API_KEY,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          coordinates: [
            [parseFloat(startLon), parseFloat(startLat)],
            [parseFloat(endLon), parseFloat(endLat)],
          ],
        }),
      },
    );

    if (!orsResp.ok) {
      return res.status(502).json({ error: `Erreur ORS: ${orsResp.status}` });
    }

    const routeGeoJson = await orsResp.json();
    const coords = routeGeoJson.features[0].geometry.coordinates;

    // 2. Échantillonnage de la route tous les ~5km pour réduire les points
    const STEP_KM = 5;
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

    // 3. Parcours des points échantillonnés pour placer les arrêts
    let distDepuisCharge = 0;
    let distCumulee = 0;
    const stops = [];
    const bornePromises = [];

    // Collecte des positions d'arrêt (synchrone, rapide)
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

    // 4. Recherche des bornes en parallèle (toutes en même temps)
    const bornes = await Promise.all(
      stopPositions.map((s) => findBestBorne(s.lat, s.lon)),
    );

    bornes.forEach((borne, idx) => {
      stops.push({ stop: stopPositions[idx], borne });
    });

    res.json({ route: routeGeoJson, stops });
  } catch (err) {
    console.error("[plan]", err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
