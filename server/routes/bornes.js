const express = require("express");
const fetch = require("node-fetch");

const router = express.Router();

/**
 * GET /api/bornes
 * Recherche les bornes de recharge IRVE à proximité de coordonnées GPS.
 *
 * @query {number} lat   - Latitude du point de recherche
 * @query {number} lon   - Longitude du point de recherche
 * @query {number} rayon - Rayon de recherche en mètres (défaut: 10000)
 */
router.get("/", async (req, res) => {
  const { lat, lon, rayon = 10000 } = req.query;

  if (!lat || !lon) {
    return res.status(400).json({ error: "lat et lon sont obligatoires" });
  }

  const params = new URLSearchParams({
    dataset: "bornes-irve",
    rows: "5",
    "geofilter.distance": `${lat},${lon},${rayon}`,
  });

  try {
    const response = await fetch(
      `https://odre.opendatasoft.com/api/records/1.0/search/?${params}`,
    );

    if (!response.ok) {
      return res
        .status(502)
        .json({ error: `Erreur API IRVE: ${response.status}` });
    }

    const data = await response.json();

    const bornes = data.records.map((rec) => ({
      id: rec.recordid,
      nom: rec.fields.nom_amenageur || rec.fields.n_station,
      adresse: rec.fields.adresse_station,
      lat: rec.fields.geo_point_borne?.[0],
      lon: rec.fields.geo_point_borne?.[1],
      puissance: rec.fields.puissance_nominale,
    }));

    res.json(bornes);
  } catch (err) {
    console.error("[bornes]", err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
