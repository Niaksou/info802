"use strict";

require("dotenv").config();

const express = require("express");
const http = require("http");
const path = require("path");
const soap = require("soap");
const fs = require("fs");

const { soapService } = require("./soap/service");
const bornesRouter = require("./routes/bornes");
const routeRouter = require("./routes/route");
const planRouter = require("./routes/plan");
const graphqlRouter = require("./routes/graphql");
const apiRouter = require("./routes/api");

const app = express();
const PORT = process.env.PORT || 8000;

// ---------- Middlewares ----------
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Fichiers statiques (front)
app.use(express.static(path.join(__dirname, "..", "public")));

// ---------- Routes API ----------
app.use("/api/bornes", bornesRouter);
app.use("/api/vehicles", graphqlRouter);
app.use("/api/plan", planRouter);
app.use("/api/v1", apiRouter);
app.use("/api", routeRouter); // /api/geocode + /api/itineraire

// ---------- Route IHM ----------
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "..", "public", "index.html"));
});

// ---------- Démarrage serveur + SOAP ----------
const wsdl = fs.readFileSync(
  path.join(__dirname, "soap", "trajet.wsdl"),
  "utf8",
);
const server = http.createServer(app);

server.listen(PORT, () => {
  console.log(`✓ Serveur démarré sur le port ${PORT}`);

  // Le service SOAP s'installe sur le serveur HTTP existant
  soap.listen(server, "/calcultrajet", soapService, wsdl, () => {
    console.log(
      `✓ Service SOAP   → http://localhost:${PORT}/calcultrajet?wsdl`,
    );
    console.log(`✓ Interface web  → http://localhost:${PORT}`);
    console.log(`✓ API publique   → http://localhost:${PORT}/api/v1/plan`);
  });
});
