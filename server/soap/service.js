/**
 * Calcule le temps de trajet pour un véhicule électrique.
 * Détermine le nombre d'arrêts de recharge, le temps de conduite
 * et le temps de charge total.
 *
 * @param {object} args
 * @param {number} args.distance        - Distance totale en km
 * @param {number} args.autonomie       - Autonomie du véhicule en km
 * @param {number} args.tempsChargement - Durée d'un arrêt de charge en heures
 * @returns {{ tempsTotal, nombreArrets, tempsConduite, tempsCharge }}
 */
function calculerTempsTrajet({ distance, autonomie, tempsChargement }) {
  const VITESSE_MOYENNE_KMH = 110;

  const nombreArrets = Math.floor(distance / autonomie);
  const tempsConduite = distance / VITESSE_MOYENNE_KMH;
  const tempsCharge = nombreArrets * tempsChargement;
  const tempsTotal = tempsConduite + tempsCharge;

  return {
    tempsTotal: parseFloat(tempsTotal.toFixed(2)),
    nombreArrets,
    tempsConduite: parseFloat(tempsConduite.toFixed(2)),
    tempsCharge: parseFloat(tempsCharge.toFixed(2)),
  };
}

/** Objet de service attendu par le module `soap` */
const soapService = {
  CalculTrajetService: {
    CalculTrajetPort: {
      /**
       * Point d'entrée SOAP — délègue à calculerTempsTrajet()
       * @param {object} args - Arguments SOAP désérialisés
       */
      CalculerTempsTrajet: function (args) {
        return calculerTempsTrajet({
          distance: parseFloat(args.distance),
          autonomie: parseFloat(args.autonomie),
          tempsChargement: parseFloat(args.tempsChargement),
        });
      },
    },
  },
};

module.exports = { soapService, calculerTempsTrajet };
