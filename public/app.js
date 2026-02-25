// ============================================================
// Gère la carte Leaflet, les appels API et l'affichage des résultats
// ============================================================

let map;
let routeLayer;
let markersLayer;
let vehiclesData = []; // Stockage global des véhicules GraphQL

// ---------- Initialisation ----------

/**
 * Initialise la carte Leaflet centrée sur la France
 * et attache les événements UI.
 */
function initMap() {
  map = L.map("map").setView([46.5, 3], 6);

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap contributors",
  }).addTo(map);

  routeLayer = L.layerGroup().addTo(map);
  markersLayer = L.layerGroup().addTo(map);

  document.getElementById("goBtn").addEventListener("click", handleGo);
  document.getElementById("swapBtn").addEventListener("click", handleSwap);
  document
    .getElementById("vehicleSelect")
    .addEventListener("change", handleVehicleChange);

  loadVehicles();
}

// ---------- Véhicules (GraphQL via /api/vehicles) ----------

/**
 * Charge la liste des véhicules depuis l'API GraphQL Chargetrip
 * et peuple le sélecteur de l'IHM.
 */
async function loadVehicles() {
  const select = document.getElementById("vehicleSelect");

  try {
    const res = await fetch("/api/vehicles?limit=50");
    if (!res.ok) throw new Error("Erreur chargement véhicules");

    vehiclesData = await res.json();
    select.innerHTML = `<option value="">— Choisir un véhicule —</option>`;

    vehiclesData.forEach((v, index) => {
      const option = document.createElement("option");
      option.value = index;
      option.textContent = `${v.marque} ${v.modele} — ${v.autonomie} km`;
      select.appendChild(option);
    });

    setStatus("Véhicules chargés ✓", "success");
  } catch (err) {
    console.error("[loadVehicles]", err);
    select.innerHTML = `<option value="">Erreur chargement véhicules</option>`;
    setStatus("Impossible de charger les véhicules", "error");
  }
}

/**
 * Met à jour l'autonomie et l'image quand l'utilisateur sélectionne un véhicule.
 */
function handleVehicleChange() {
  const select = document.getElementById("vehicleSelect");
  const index = select.value;
  const img = document.getElementById("vehicleImage");

  if (index === "") {
    img.style.display = "none";
    return;
  }

  const vehicle = vehiclesData[parseInt(index)];
  document.getElementById("autonomieInput").value = vehicle.autonomie;

  if (vehicle.image) {
    img.src = vehicle.image;
    img.style.display = "block";
  } else {
    img.style.display = "none";
  }
}

// ---------- Swap villes ----------

/**
 * Inverse les villes de départ et d'arrivée.
 */
function handleSwap() {
  const start = document.getElementById("startInput");
  const end = document.getElementById("endInput");
  const tmp = start.value;
  start.value = end.value;
  end.value = tmp;
}

// ---------- Géocodage ----------

/**
 * Géocode une ville via /api/geocode.
 *
 * @param {string} city - Nom de la ville
 * @returns {Promise<{ lat, lon, label }>}
 */
async function geocodeCity(city) {
  const res = await fetch(`/api/geocode?q=${encodeURIComponent(city)}`);
  if (!res.ok) throw new Error(`Impossible de géocoder "${city}"`);
  return res.json();
}

// ---------- Appel SOAP ----------

/**
 * Appelle le service SOAP CalculerTempsTrajet via une requête XML brute.
 *
 * @param {number} distance        - Distance totale en km
 * @param {number} autonomie       - Autonomie du véhicule en km
 * @param {number} tempsChargement - Durée d'un arrêt de charge en heures
 * @param {number|null} batterie   - Capacité batterie en kWh
 * @returns {Promise<{ tempsTotal, nombreArrets, tempsConduite, tempsCharge, coutTotal }>}
 */
async function callSOAP(distance, autonomie, tempsChargement, batterie) {
  const envelope = `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope
  xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"
  xmlns:tns="urn:calcultrajet">
  <soapenv:Body>
    <tns:CalculerTempsTrajet>
      <distance>${distance}</distance>
      <autonomie>${autonomie}</autonomie>
      <tempsChargement>${tempsChargement}</tempsChargement>
      <batterie>${batterie || 0}</batterie>
    </tns:CalculerTempsTrajet>
  </soapenv:Body>
</soapenv:Envelope>`;

  const res = await fetch("/calcultrajet", {
    method: "POST",
    headers: { "Content-Type": "text/xml" },
    body: envelope,
  });

  if (!res.ok) throw new Error(`Erreur SOAP: ${res.status}`);

  const text = await res.text();
  const parser = new DOMParser();
  const xml = parser.parseFromString(text, "text/xml");
  const get = (tag) =>
    parseFloat(xml.getElementsByTagNameNS("*", tag)[0]?.textContent);

  return {
    tempsTotal: get("tempsTotal"),
    nombreArrets: parseInt(
      xml.getElementsByTagNameNS("*", "nombreArrets")[0]?.textContent,
    ),
    tempsConduite: get("tempsConduite"),
    tempsCharge: get("tempsCharge"),
    coutTotal: get("coutTotal"),
  };
}

// ---------- Appel plan complet ----------

/**
 * Récupère le plan de trajet multi-segments passant par les bornes IRVE.
 *
 * @param {number} startLat  - Latitude départ
 * @param {number} startLon  - Longitude départ
 * @param {number} endLat    - Latitude arrivée
 * @param {number} endLon    - Longitude arrivée
 * @param {number} autonomie - Autonomie en km
 * @returns {Promise<{ route, stops, distanceTotale }>}
 */
async function callPlan(startLat, startLon, endLat, endLon, autonomie) {
  const params = new URLSearchParams({
    startLat,
    startLon,
    endLat,
    endLon,
    autonomie,
  });
  const res = await fetch(`/api/plan?${params}`);
  if (!res.ok) throw new Error("Erreur /api/plan");
  return res.json();
}

// ---------- Utils carte ----------

/** Vide la carte (route + marqueurs). */
function clearMap() {
  routeLayer.clearLayers();
  markersLayer.clearLayers();
}

/**
 * Met à jour la status bar.
 *
 * @param {string} msg  - Message à afficher
 * @param {string} type - "loading" | "success" | "error" | ""
 */
function setStatus(msg, type = "") {
  const bar = document.getElementById("statusBar");
  bar.textContent = msg;
  bar.className = `status-bar ${type}`;
}

/**
 * Convertit un temps en heures décimales vers le format "XhMM".
 *
 * @param {number} heuresDecimales - Ex: 3.10
 * @returns {string} Ex: "3h06"
 */
function formatTemps(heuresDecimales) {
  const h = Math.floor(heuresDecimales);
  const min = Math.round((heuresDecimales - h) * 60);
  return `${h}h${min.toString().padStart(2, "0")}`;
}

/**
 * Met à jour le panneau résultats avec les infos du véhicule et du trajet.
 *
 * @param {object} calc       - Résultat du calcul SOAP
 * @param {number} distanceKm - Distance totale réelle en km
 */
function updateResultCard(calc, distanceKm) {
  const select = document.getElementById("vehicleSelect");
  const index = select.value;
  const vehicle = index !== "" ? vehiclesData[parseInt(index)] : null;

  document.getElementById("resultCard").innerHTML = `
    ${
      vehicle
        ? `
    <div class="result-row">
      <span class="label">Véhicule</span>
      <span class="value small">${vehicle.marque} ${vehicle.modele}</span>
    </div>
    <div class="result-row">
      <span class="label">Batterie</span>
      <span class="value">${vehicle.batterie ?? "—"} kWh</span>
    </div>
    <hr class="result-divider">`
        : ""
    }
    <div class="result-row">
      <span class="label">Distance</span>
      <span class="value">${distanceKm.toFixed(0)} km</span>
    </div>
    <div class="result-row">
      <span class="label">Temps total</span>
      <span class="value">${formatTemps(calc.tempsTotal)}</span>
    </div>
    <div class="result-row">
      <span class="label">Conduite</span>
      <span class="value">${formatTemps(calc.tempsConduite)}</span>
    </div>
    <div class="result-row">
      <span class="label">Charge</span>
      <span class="value">${formatTemps(calc.tempsCharge)}</span>
    </div>
    <hr class="result-divider">
    <div class="result-row">
      <span class="label">Arrêts recharge</span>
      <span class="value green">${calc.nombreArrets} arrêt(s)</span>
    </div>
    <div class="result-row">
      <span class="label">Coût recharge</span>
      <span class="value">${
        !isNaN(calc.coutTotal) && calc.coutTotal > 0
          ? calc.coutTotal.toFixed(2) + " €"
          : "—"
      }</span>
    </div>
  `;
}

// ---------- Handler principal ----------

/**
 * Orchestre l'ensemble du calcul de trajet :
 * géocodage → plan multi-segments (ORS + bornes) → SOAP → affichage carte.
 */
async function handleGo() {
  const startCity = document.getElementById("startInput").value.trim();
  const endCity = document.getElementById("endInput").value.trim();
  const autonomie = parseFloat(document.getElementById("autonomieInput").value);
  const charge = parseFloat(document.getElementById("chargeInput").value);
  const goBtn = document.getElementById("goBtn");
  const select = document.getElementById("vehicleSelect");
  const vehicle =
    select.value !== "" ? vehiclesData[parseInt(select.value)] : null;

  if (!startCity || !endCity) {
    setStatus("Renseigne les deux villes", "error");
    return;
  }

  goBtn.disabled = true;
  clearMap();

  try {
    // 1. Géocodage des deux villes
    setStatus("Géocodage des villes...", "loading");
    const [geoStart, geoEnd] = await Promise.all([
      geocodeCity(startCity),
      geocodeCity(endCity),
    ]);

    // 2. Plan complet : route multi-segments passant par les bornes
    setStatus("Calcul de l'itinéraire et recherche des bornes...", "loading");
    const plan = await callPlan(
      geoStart.lat,
      geoStart.lon,
      geoEnd.lat,
      geoEnd.lon,
      autonomie,
    );

    // Distance réelle issue des segments ORS (inclut les détours vers les bornes)
    const distanceReelle =
      plan.distanceTotale ||
      haversineKm(geoStart.lat, geoStart.lon, geoEnd.lat, geoEnd.lon);

    // 3. Calcul SOAP avec la distance réelle
    setStatus("Calcul SOAP du temps de trajet...", "loading");
    const batterie = vehicle ? vehicle.batterie : null;
    const calc = await callSOAP(distanceReelle, autonomie, charge, batterie);

    // 4. Affichage de la route assemblée
    const coords = plan.route.features[0].geometry.coordinates;
    const latLngs = coords.map(([lon, lat]) => [lat, lon]);
    const polyline = L.polyline(latLngs, { color: "#38bdf8", weight: 5 }).addTo(
      routeLayer,
    );

    // 5. Marqueurs départ / arrivée
    const mStart = L.marker([geoStart.lat, geoStart.lon])
      .bindPopup(`<b>🟢 Départ</b><br>${geoStart.label}`)
      .addTo(markersLayer);

    const mEnd = L.marker([geoEnd.lat, geoEnd.lon])
      .bindPopup(`<b>🔴 Arrivée</b><br>${geoEnd.label}`)
      .addTo(markersLayer);

    // 6. Marqueurs arrêts de recharge + bornes
    plan.stops.forEach((s, i) => {
      const { stop, borne } = s;

      // Marqueur orange sur le point d'arrêt estimé sur la route
      L.circleMarker([stop.lat, stop.lon], {
        radius: 8,
        color: "#fbbf24",
        fillColor: "#fbbf24",
        fillOpacity: 1,
      })
        .bindPopup(
          `<b>⚡ Arrêt ${i + 1}</b><br>
           À ${stop.distanceDepuisDepart} km du départ<br>
           ${
             borne
               ? `<b>Borne :</b> ${borne.nom || "N/A"}<br>${borne.adresse || ""}`
               : "<i>Aucune borne trouvée</i>"
           }`,
        )
        .addTo(markersLayer);

      // Marqueur vert sur la position exacte de la borne
      if (borne?.lat && borne?.lon) {
        L.circleMarker([borne.lat, borne.lon], {
          radius: 9,
          color: "#4ade80",
          fillColor: "#4ade80",
          fillOpacity: 1,
          weight: 2,
        })
          .bindPopup(
            `<b>🔌 Borne ${i + 1}</b><br>
             ${borne.nom || "Borne"}<br>
             ${borne.adresse || ""}<br>
             <i>La route passe par cette borne</i>`,
          )
          .addTo(markersLayer);
      }
    });

    // 7. Zoom sur le trajet complet
    map.fitBounds(L.featureGroup([polyline, mStart, mEnd]).getBounds(), {
      padding: [60, 60],
    });

    // 8. Résultats sidebar
    updateResultCard(calc, distanceReelle);
    setStatus(
      `Trajet calculé — ${distanceReelle.toFixed(0)} km — ${calc.nombreArrets} arrêt(s) de charge`,
      "success",
    );
  } catch (err) {
    console.error("[handleGo]", err);
    setStatus("Erreur : " + err.message, "error");
  } finally {
    goBtn.disabled = false;
  }
}

// ---------- Haversine (côté client, fallback) ----------

/**
 * Calcule la distance en km entre deux points GPS via la formule de Haversine.
 *
 * @param {number} lat1 - Latitude point A
 * @param {number} lon1 - Longitude point A
 * @param {number} lat2 - Latitude point B
 * @param {number} lon2 - Longitude point B
 * @returns {number} Distance en km
 */
function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// ---------- Démarrage ----------
document.addEventListener("DOMContentLoaded", initMap);
