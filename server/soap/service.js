const PRIX_KWH = 0.23; // € / kWh tarif recharge publique France
const VITESSE_KMH = 110;
const CONSO_KWH_100KM = 20; // consommation par défaut si batterie inconnue

/**
 * Calcule le temps et le coût d'un trajet en véhicule électrique.
 *
 * @param {object} args
 * @param {number} args.distance        - Distance totale en km
 * @param {number} args.autonomie       - Autonomie du véhicule en km
 * @param {number} args.tempsChargement - Durée d'un arrêt de charge en heures
 * @param {number} args.batterie        - Capacité batterie en kWh (0 si inconnue)
 * @returns {{ tempsTotal, nombreArrets, tempsConduite, tempsCharge, coutTotal }}
 */
function calculerTempsTrajet({
  distance,
  autonomie,
  tempsChargement,
  batterie,
}) {
  const nombreArrets = Math.floor(distance / autonomie);
  const tempsConduite = distance / VITESSE_KMH;
  const tempsCharge = nombreArrets * tempsChargement;
  const tempsTotal = tempsConduite + tempsCharge;

  // Calcul kWh rechargés : batterie connue → on recharge une pleine batterie par arrêt
  // sinon on estime via conso moyenne
  const kwhParArret =
    batterie > 0 ? batterie : (autonomie / 100) * CONSO_KWH_100KM;
  const kwhRecharges = nombreArrets * kwhParArret;
  const coutTotal = parseFloat((kwhRecharges * PRIX_KWH).toFixed(2));

  return {
    tempsTotal: parseFloat(tempsTotal.toFixed(2)),
    nombreArrets,
    tempsConduite: parseFloat(tempsConduite.toFixed(2)),
    tempsCharge: parseFloat(tempsCharge.toFixed(2)),
    coutTotal,
  };
}

const soapService = {
  CalculTrajetService: {
    CalculTrajetPort: {
      /**
       * Point d'entrée SOAP — délègue à calculerTempsTrajet()
       * @param {object} args - Arguments SOAP désérialisés
       */
      CalculerTempsTrajet: function (args) {
        return calculerTempsTrajet({
          distance: parseFloat(args.distance) || 0,
          autonomie: parseFloat(args.autonomie) || 1,
          tempsChargement: parseFloat(args.tempsChargement) || 0,
          batterie: parseFloat(args.batterie) || 0,
        });
      },
    },
  },
};

module.exports = { soapService, calculerTempsTrajet };
