const express = require("express");
const fetch = require("node-fetch");

const router = express.Router();

/**
 * GET /api/geocode
 * Convertit un nom de ville en coordonnées GPS via OpenRouteService.
 *
 * @query {string} q - Nom de la ville à géocoder
 */
router.get("/geocode", async (req, res) => {
  const { q } = req.query;

  if (!q) {
    return res.status(400).json({ error: "Paramètre q obligatoire" });
  }

  try {
    const response = await fetch(
      `https://api.openrouteservice.org/geocode/search?text=${encodeURIComponent(q)}&size=1&layers=locality`,
      { headers: { Authorization: process.env.ORS_API_KEY } },
    );

    if (!response.ok) {
      return res
        .status(502)
        .json({ error: `Erreur ORS geocode: ${response.status}` });
    }

    const data = await response.json();

    if (!data.features?.length) {
      return res.status(404).json({ error: `Aucun résultat pour "${q}"` });
    }

    const [lon, lat] = data.features[0].geometry.coordinates;
    res.json({ lat, lon, label: data.features[0].properties.label });
  } catch (err) {
    console.error("[geocode]", err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/itineraire
 * Calcule l'itinéraire entre deux points GPS via OpenRouteService.
 *
 * @body {number} startLat - Latitude départ
 * @body {number} startLon - Longitude départ
 * @body {number} endLat   - Latitude arrivée
 * @body {number} endLon   - Longitude arrivée
 */
router.post("/itineraire", async (req, res) => {
  const { startLat, startLon, endLat, endLon } = req.body;

  if (!startLat || !startLon || !endLat || !endLon) {
    return res
      .status(400)
      .json({ error: "startLat, startLon, endLat, endLon obligatoires" });
  }

  try {
    const response = await fetch(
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

    if (!response.ok) {
      return res
        .status(502)
        .json({ error: `Erreur ORS itinéraire: ${response.status}` });
    }

    res.json(await response.json());
  } catch (err) {
    console.error("[itineraire]", err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
