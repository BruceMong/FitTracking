#!/usr/bin/env bash
# Banc d'essai SQL jetable : rejoue le schéma (et les migrations) dans un postgres:17 sans port publié.
# Usage : lancer.sh [--schema-seul | --ancien-schema | --avant-ts | --rejeu]
#   --schema-seul    : schema.sql actuel seul (il doit se suffire)
#   --ancien-schema  : schema d'avant la montre (commit 4adbb12) + les migrations, dans l'ordre : le chemin de la production
#   --avant-ts       : schema d'avant la migration 2026-12-02 (commit 853ddf9, la production du 2026-12-02), des appuis
#                      déjà là, puis cette migration jouée deux fois : rien de perdu, rejouable ; puis celles des vidéos et de Tony
#   --rejeu          : schema.sql actuel + les migrations rejouées par-dessus (elles ne doivent rien casser)
#   sans option      : les quatre, à la suite ; imprime « tests SQL : OK » seulement si tout passe.
# Chaque mode finit par montre.sql, videos.sql (migration 2026-12-09) et tony.sql (discussion avec Tony, 2026-12-10), ecrire.sql (2026-12-28), limites.sql (2027-01-01).
set -euo pipefail
ici="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
supabase="$(dirname "$ici")"
avant_montre=4adbb12
avant_ts=853ddf9
migration="$supabase/migrations/2026-11-09-montre.sql"
migration_ts="$supabase/migrations/2026-12-02-montre-appuis-ts.sql"
migration_videos="$supabase/migrations/2026-12-09-videos.sql"
migration_tony="$supabase/migrations/2026-12-10-tony.sql"
migration_ecrire="$supabase/migrations/2026-12-28-ecrire-sans-effacer.sql"
migration_limites="$supabase/migrations/2027-01-01-limites.sql"

mode="${1:-tout}"
if [ "$mode" = tout ]; then
  for m in --schema-seul --ancien-schema --avant-ts --rejeu; do
    echo "== $m"
    "${BASH_SOURCE[0]}" "$m"
  done
  echo "tests SQL : OK"
  exit 0
fi

nom="carnet-essai-$$"
docker run -d --rm --name "$nom" -e POSTGRES_PASSWORD=essai postgres:17 >/dev/null
trap 'docker rm -f "$nom" >/dev/null 2>&1 || true' EXIT

# Le point d'entrée démarre, initialise, puis redémarre le serveur : attendre la fin de l'init
# (log capturé dans une variable : pas de SIGPIPE de grep -q sous pipefail), puis le serveur prêt.
pret=0
for _ in $(seq 1 120); do
  journal="$(docker logs "$nom" 2>&1 || true)"
  if grep -q 'PostgreSQL init process complete' <<<"$journal" && docker exec "$nom" pg_isready -U postgres -q; then
    pret=1
    break
  fi
  sleep 0.5
done
journal="$(docker logs "$nom" 2>&1 || true)"
if [ "$pret" != 1 ] || ! grep -q 'PostgreSQL init process complete' <<<"$journal"; then
  echo "le conteneur n'a pas fini son initialisation" >&2
  exit 1
fi

jouer() { docker exec -i "$nom" psql -U postgres -v ON_ERROR_STOP=1 -q; }

jouer < "$ici/roles.sql"
case "$mode" in
  --schema-seul)   jouer < "$supabase/schema.sql" ;;
  --ancien-schema) git -C "$supabase" show "$avant_montre:supabase/schema.sql" | jouer
                   jouer < "$migration"
                   jouer < "$migration_ts"
                   jouer < "$migration_videos"
                   jouer < "$migration_tony"
                   jouer < "$migration_ecrire"
                   jouer < "$migration_limites"
                   jouer < "$migration_limites" ;;
  --avant-ts)      git -C "$supabase" show "$avant_ts:supabase/schema.sql" | jouer
                   jouer < "$ici/avant-ts.sql"
                   jouer < "$migration_ts"
                   jouer < "$migration_ts"
                   jouer < "$ici/apres-ts.sql"
                   jouer < "$migration_videos"
                   jouer < "$migration_tony"
                   jouer < "$migration_ecrire"
                   jouer < "$migration_limites"
                   jouer < "$migration_limites" ;;
  --rejeu)         jouer < "$supabase/schema.sql"
                   jouer < "$migration"
                   jouer < "$migration_ts"
                   jouer < "$migration_ts"
                   jouer < "$migration_videos"
                   jouer < "$migration_videos"
                   jouer < "$migration_tony"
                   jouer < "$migration_tony"
                   jouer < "$migration_ecrire"
                   jouer < "$migration_ecrire"
                   jouer < "$migration_limites"
                   jouer < "$migration_limites" ;;
  *) echo "option inconnue : $mode" >&2; exit 2 ;;
esac
jouer < "$ici/montre.sql"
jouer < "$ici/videos.sql"
jouer < "$ici/tony.sql"
jouer < "$ici/ecrire.sql"
jouer < "$ici/limites.sql"
echo "tests SQL ($mode) : OK"
