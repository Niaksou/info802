const express = require("express");
const fetch = require("node-fetch");
const { calculerTempsTrajet } = require("../soap/service");
const { haversineKm } = require("../utils/geo");

const router = express.Router();

/**
 * GET /api/v1/plan
 * API publique — permet à un tiers de récupérer un plan de trajet complet en JSON.
 * Retourne la route, les arrêts de recharge, les bornes et le calcul de temps.
 *
 * @query {string} from      - Ville de départ (ex: "Paris")
 * @query {string} to        - Ville d'arrivée (ex: "Lyon")
 * @query {number} autonomie - Autonomie du véhicule en km
 * @query {number} charge    - Temps de chargement en heures (défaut: 0.5)
 *
 * @example GET /api/v1/plan?from=Paris&to=Lyon&autonomie=300&charge=0.5
 */
router.get("/plan", async (req, res) => {
  const { from, to, autonomie, charge = 0.5 } = req.query;

  if (!from || !to || !autonomie) {
    return res.status(400).json({
      error: "Les paramètres from, to et autonomie sont obligatoires",
      exemple: "/api/v1/plan?from=Paris&to=Lyon&autonomie=300&charge=0.5",
    });
  }

  try {
    // 1. Géocodage des villes
    const [geoFrom, geoTo] = await Promise.all([
      geocodeCity(from),
      geocodeCity(to),
    ]);

    // 2. Distance approximative pour le calcul SOAP
    const distance = haversineKm(
      geoFrom.lat,
      geoFrom.lon,
      geoTo.lat,
      geoTo.lon,
    );

    // 3. Calcul du temps de trajet via la logique SOAP
    const temps = calculerTempsTrajet({
      distance,
      autonomie: parseFloat(autonomie),
      tempsChargement: parseFloat(charge),
    });

    // 4. Itinéraire ORS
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
            [geoFrom.lon, geoFrom.lat],
            [geoTo.lon, geoTo.lat],
          ],
        }),
      },
    );

    if (!orsResp.ok) {
      return res.status(502).json({ error: `Erreur ORS: ${orsResp.status}` });
    }

    const route = await orsResp.json();

    // 5. Réponse JSON complète pour le tiers
    res.json({
      meta: {
        from: geoFrom.label,
        to: geoTo.label,
        autonomie: parseFloat(autonomie),
        charge: parseFloat(charge),
      },
      calcul: temps,
      depart: { lat: geoFrom.lat, lon: geoFrom.lon },
      arrivee: { lat: geoTo.lat, lon: geoTo.lon },
      distance_km: parseFloat(distance.toFixed(1)),
      route,
    });
  } catch (err) {
    console.error("[api/v1/plan]", err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * Géocode une ville via OpenRouteService.
 *
 * @param {string} city - Nom de la ville
 * @returns {{ lat, lon, label }}
 */
async function geocodeCity(city) {
  const resp = await fetch(
    `https://api.openrouteservice.org/geocode/search?text=${encodeURIComponent(city)}&size=1&layers=locality`,
    { headers: { Authorization: process.env.ORS_API_KEY } },
  );

  if (!resp.ok) throw new Error(`Géocodage impossible pour "${city}"`);

  const data = await resp.json();
  if (!data.features?.length) throw new Error(`Ville introuvable : "${city}"`);

  const [lon, lat] = data.features[0].geometry.coordinates;
  return { lat, lon, label: data.features[0].properties.label };
}

module.exports = router;
