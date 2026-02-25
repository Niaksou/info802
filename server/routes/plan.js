const express = require("express");
const fetch = require("node-fetch");
const { haversineKm } = require("../utils/geo");

const router = express.Router();
const MARGE_KM_DEFAUT = 30;

/**
 * Cherche une borne IRVE en testant plusieurs points autour d'une position,
 * avec des rayons croissants jusqu'à 50km.
 *
 * @param {number} lat - Latitude du point de recherche
 * @param {number} lon - Longitude du point de recherche
 * @returns {object|null} La meilleure borne trouvée ou null
 */
async function findBestBorne(lat, lon) {
  const rayons = [3000, 8000, 15000, 30000, 50000];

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
      const borneLat = rec.fields.geo_point_borne?.[0];
      const borneLon = rec.fields.geo_point_borne?.[1];

      if (!borneLat || !borneLon) continue;

      console.log(
        `[plan] Borne trouvée rayon=${rayon}m : ${rec.fields.nom_amenageur}`,
      );
      return {
        id: rec.recordid,
        nom: rec.fields.nom_amenageur || rec.fields.n_station,
        adresse: rec.fields.adresse_station,
        lat: borneLat,
        lon: borneLon,
      };
    } catch (err) {
      console.error("[findBestBorne]", err);
    }
  }
  return null;
}

/**
 * GET /api/plan
 * Calcule le plan de trajet complet : route ORS, points d'arrêt de recharge
 * avec bornes IRVE garanties (recherche élargie si nécessaire).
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

    // 2. Parcours de la route pour placer les arrêts
    let distDepuisCharge = 0;
    let distCumulee = 0;
    const stops = [];

    for (let i = 1; i < coords.length; i++) {
      const [lon1, lat1] = coords[i - 1];
      const [lon2, lat2] = coords[i];
      const d = haversineKm(lat1, lon1, lat2, lon2);

      distCumulee += d;
      distDepuisCharge += d;

      // Fenêtre de recherche : entre seuil et autonomie max
      if (distDepuisCharge >= seuil) {
        // On glisse vers l'avant sur la route pour trouver une borne
        // en testant jusqu'à 10 points consécutifs
        let borne = null;
        let stopLat = lat2;
        let stopLon = lon2;
        let stopDist = distCumulee;

        for (let j = i; j < Math.min(i + 10, coords.length) && !borne; j++) {
          const [tLon, tLat] = coords[j];
          borne = await findBestBorne(tLat, tLon);

          if (borne) {
            stopLat = tLat;
            stopLon = tLon;
            stopDist = distCumulee + haversineKm(lat2, lon2, tLat, tLon);
          }
        }

        stops.push({
          stop: {
            lat: stopLat,
            lon: stopLon,
            distanceDepuisDepart: parseFloat(stopDist.toFixed(1)),
          },
          borne,
        });

        // On repart depuis ce point
        distDepuisCharge = 0;

        // Avancer l'index jusqu'au point d'arrêt retenu
        i = coords.findIndex(
          ([ln, lt]) =>
            Math.abs(lt - stopLat) < 0.001 && Math.abs(ln - stopLon) < 0.001,
        );
        if (i === -1) i = coords.length;
      }
    }

    res.json({ route: routeGeoJson, stops });
  } catch (err) {
    console.error("[plan]", err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
