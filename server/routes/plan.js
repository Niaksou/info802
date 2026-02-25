const express = require("express");
const fetch = require("node-fetch");
const { haversineKm } = require("../utils/geo");

const router = express.Router();

const VITESSE_MOYENNE_KMH = 110;
const MARGE_KM_DEFAUT = 30;

/**
 * Recherche la borne de recharge la plus proche d'un point GPS.
 * Tente avec des rayons croissants si aucune borne n'est trouvée.
 *
 * @param {number} lat - Latitude du point
 * @param {number} lon - Longitude du point
 * @returns {object|null} La borne trouvée ou null
 */
async function findBestBorne(lat, lon) {
  const rayons = [5000, 10000, 20000];

  for (const rayon of rayons) {
    const params = new URLSearchParams({
      dataset: "bornes-irve",
      rows: "1",
      "geofilter.distance": `${lat},${lon},${rayon}`,
    });

    try {
      const resp = await fetch(
        `https://odre.opendatasoft.com/api/records/1.0/search/?${params}`,
      );
      if (!resp.ok) continue;

      const data = await resp.json();
      if (!data.records?.length) continue;

      const rec = data.records[0];
      return {
        id: rec.recordid,
        nom: rec.fields.nom_amenageur || rec.fields.n_station,
        adresse: rec.fields.adresse_station,
        lat: rec.fields.geo_point_borne?.[0],
        lon: rec.fields.geo_point_borne?.[1],
      };
    } catch (err) {
      console.error("[findBestBorne]", err);
    }
  }
  return null;
}

/**
 * GET /api/plan
 * Calcule le plan de trajet complet : route, arrêts de recharge et bornes associées.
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
    return res
      .status(400)
      .json({
        error: "startLat, startLon, endLat, endLon, autonomie obligatoires",
      });
  }

  const autonomieKm = parseFloat(autonomie);
  const margeKm = marge ? parseFloat(marge) : MARGE_KM_DEFAUT;
  const seuil = autonomieKm - margeKm;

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
    const coords = routeGeoJson.features[0].geometry.coordinates; // [lon, lat]

    // 2. Parcours de la route pour placer les arrêts de recharge
    let distDepuisCharge = 0;
    let distCumulee = 0;
    const stops = [];

    for (let i = 1; i < coords.length; i++) {
      const [lon1, lat1] = coords[i - 1];
      const [lon2, lat2] = coords[i];
      const d = haversineKm(lat1, lon1, lat2, lon2);

      distCumulee += d;
      distDepuisCharge += d;

      // On cherche une borne quand on approche de la limite d'autonomie
      if (distDepuisCharge >= seuil && distDepuisCharge <= autonomieKm + 5) {
        const borne = await findBestBorne(lat2, lon2);

        stops.push({
          stop: {
            lat: lat2,
            lon: lon2,
            distanceDepuisDepart: parseFloat(distCumulee.toFixed(1)),
          },
          borne,
        });

        distDepuisCharge = 0;
      }
    }

    res.json({ route: routeGeoJson, stops });
  } catch (err) {
    console.error("[plan]", err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
