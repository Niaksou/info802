const express = require("express");
const fetch = require("node-fetch");

const router = express.Router();

const CHARGETRIP_URL = "https://api.chargetrip.io/graphql";

/**
 * Exécute une requête GraphQL vers l'API Chargetrip.
 *
 * @param {string} query     - La requête GraphQL
 * @param {object} variables - Les variables de la requête
 * @returns {Promise<object>} Les données retournées par l'API
 */
async function chargetripQuery(query, variables = {}) {
  const response = await fetch(CHARGETRIP_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-client-id": process.env.CHARGETRIP_CLIENT_ID,
      "x-app-id": process.env.CHARGETRIP_APP_ID,
    },
    body: JSON.stringify({ query, variables }),
  });

  if (!response.ok) {
    throw new Error(`Erreur Chargetrip: ${response.status}`);
  }

  const json = await response.json();

  if (json.errors) {
    throw new Error(json.errors[0].message);
  }

  return json.data;
}

/**
 * GET /api/vehicles
 * Récupère la liste des véhicules électriques et leurs caractéristiques
 * depuis l'API GraphQL Chargetrip.
 *
 * @query {number} page  - Numéro de page (défaut: 0)
 * @query {number} limit - Nombre de véhicules par page (défaut: 20)
 */
router.get("/", async (req, res) => {
  const page = parseInt(req.query.page) || 0;
  const limit = parseInt(req.query.limit) || 20;

  const query = `
  query getVehicles($page: Int, $size: Int) {
    vehicleList(page: $page, size: $size) {
      id
      naming {
        make
        model
        version
      }
      range {
        chargetrip_range {
          best
          worst
        }
      }
      battery {
        usable_kwh
      }
      media {
        image {
          thumbnail_url
        }
      }
    }
  }
`;

  try {
    const data = await chargetripQuery(query, { page, size: limit });

    // Normalisation des données pour l'IHM
    const vehicles = data.vehicleList.map((v) => ({
      id: v.id,
      marque: v.naming.make,
      modele: v.naming.model,
      version: v.naming.version,
      autonomie: v.range.chargetrip_range?.best ?? 0,
      batterie: v.battery?.usable_kwh ?? null,
      image: v.media?.image?.thumbnail_url ?? null, // ← nouveau
    }));

    res.json(vehicles);
  } catch (err) {
    console.error("[graphql]", err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
