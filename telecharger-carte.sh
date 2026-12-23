#!/bin/bash
# Télécharge les voies et points du marais (OpenStreetMap, licence ODbL) dans carte-marais.json
set -u
cd "$(dirname "$0")" || exit 1
B='(50.735,2.17,50.84,2.35)'
Q="[out:json][timeout:90];(
way[waterway~\"^(river|canal|stream|ditch|drain)\$\"]$B;
way[highway~\"^(path|footway|cycleway|track|bridleway)\$\"]$B;
nwr[leisure~\"^(slipway|bird_hide|picnic_table|nature_reserve)\$\"]$B;
nwr[tourism~\"^(information|picnic_site|viewpoint|attraction)\$\"]$B;
nwr[amenity~\"^(parking|toilets|boat_rental)\$\"]$B;
);out geom;"
T=$(mktemp); trap 'rm -f "$T"' EXIT
for S in https://overpass-api.de/api/interpreter https://overpass.kumi.systems/api/interpreter; do
  for N in 1 2; do
    echo "Essai $N : $S"
    if curl -fsS --compressed -m 150 -A 'balade-marais/1.0 (+https://github.com/manut13/balade-marais)' --data-urlencode "data=$Q" "$S" -o "$T" \
       && grep -q '"waterway"' "$T" && ! grep -q '"remark": "runtime' "$T" && [[ "$(tail -c 20 "$T" | tr -d '[:space:]')" == *'}' ]]; then
      cp "$T" carte-marais.json && chmod 644 carte-marais.json
      echo "OK : $(wc -c < carte-marais.json) octets, $(grep -c '"waterway"' carte-marais.json) voies d'eau"
      exit 0
    fi
    sleep 15
  done
done
echo "Échec : aucun serveur n'a répondu correctement. Ancien fichier conservé." >&2; exit 1
