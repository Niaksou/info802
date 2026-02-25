const express = require("express");
const fetch = require("node-fetch");

const router = express.Router();

/**
 * GET /api/bornes
 * Recherche les bornes IRVE à proximité via l'API Opendatasoft v2.
 * Utilise un filtre bounding box sur consolidated_latitude/longitude.
 *
 * @query {number} lat   - Latitude
 * @query {number} lon   - Longitude
 * @query {number} rayon - Rayon en mètres (défaut: 10000)
 */
router.get("/", async (req, res) => {
  const { lat, lon, rayon = 10000 } = req.query;

  if (!lat || !lon) {
    return res.status(400).json({ error: "lat et lon sont obligatoires" });
  }

  const delta = parseInt(rayon) / 111000; // 1 degré ≈ 111km
  const latF = parseFloat(lat);
  const lonF = parseFloat(lon);

  const where = `consolidated_latitude>${latF - delta} AND consolidated_latitude<${latF + delta} AND consolidated_longitude>${lonF - delta} AND consolidated_longitude<${lonF + delta}`;

  const params = new URLSearchParams({ limit: "5", where });

  try {
    const response = await fetch(
      `https://odre.opendatasoft.com/api/explore/v2.1/catalog/datasets/bornes-irve/records?${params}`,
    );

    if (!response.ok) {
      return res
        .status(502)
        .json({ error: `Erreur API IRVE: ${response.status}` });
    }

    const data = await response.json();
    const bornes = (data.results || []).map((rec) => ({
      id: rec.id_pdc_itinerance,
      nom: rec.nom_amenageur || rec.nom_station,
      adresse: rec.adresse_station,
      lat: rec.consolidated_latitude,
      lon: rec.consolidated_longitude,
      puissance: rec.puissance_nominale,
    }));

    res.json(bornes);
  } catch (err) {
    console.error("[bornes]", err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
