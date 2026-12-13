#!/bin/sh
# Gemeinsame Adresse der Ausfallsicherung übernehmen oder abgeben (docs/FAILOVER.md).
#   adresse.sh an  192.168.178.50/24 eth0
#   adresse.sh aus 192.168.178.50/24 eth0
# Der Dienst ruft das über FAILOVER_ADRESSE_AN / FAILOVER_ADRESSE_AUS auf. Dafür braucht er die Rechte
# aus failover.conf (CAP_NET_ADMIN, CAP_NET_RAW).
set -u
AKTION="${1:-}"; ADRESSE="${2:-}"; IFACE="${3:-eth0}"
[ -n "$ADRESSE" ] || { echo "Aufruf: $0 an|aus <adresse/präfix> [schnittstelle]" >&2; exit 2; }
case "$AKTION" in
  an)
    ip addr replace "$ADRESSE" dev "$IFACE" || exit 1
    # Router und Geräte sofort informieren, dass die Adresse jetzt hier ist (gratuitous ARP)
    if command -v arping >/dev/null 2>&1; then arping -U -c 3 -I "$IFACE" "${ADRESSE%/*}" >/dev/null 2>&1 || true; fi
    ;;
  aus)
    ip addr del "$ADRESSE" dev "$IFACE" 2>/dev/null || true
    ;;
  *) echo "Aufruf: $0 an|aus <adresse/präfix> [schnittstelle]" >&2; exit 2 ;;
esac
exit 0
