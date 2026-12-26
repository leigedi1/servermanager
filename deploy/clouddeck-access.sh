#!/usr/bin/env bash
# Install root:root 0755 in /usr/local/sbin, using the same host as Nginx.
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
config=/etc/clouddeck
gate="$config/public.id"
host=$(cat "$config/host")
[[ "$host" =~ ^[a-z0-9.-]+$ && "$EUID" == 0 ]]
exec 9>"$config/access.lock"
flock -w 10 9
url="https://$host/api/login"
probe() {
    curl --noproxy '*' --max-time 7 --resolve "$host:443:127.0.0.1" -fsS "$url" |
        python3 -c 'import json,sys; d=json.load(sys.stdin); sys.exit(0 if d["Setup"] is False and d["Demo"] is False else 1)'
}
case "${1:-}" in
    status)
        if [[ ! -e "$gate" ]]; then echo PRIVATE
        elif probe; then echo PUBLIC
        else echo PUBLIC_UNHEALTHY; exit 1
        fi
        ;;
    off)
        rm -f -- "$gate"
        echo PRIVATE
        ;;
    on)
        curl --noproxy '*' --max-time 6 -fsS http://127.0.0.1:8787/api/login |
            python3 -c 'import json,sys; d=json.load(sys.stdin); sys.exit(0 if d["Setup"] is False and d["Demo"] is False else "Create your personal administrator via SSH first")'
        if [[ ! -e "$gate" ]]; then
            tmp=$(mktemp "$config/.switch.XXXXXXXX")
            trap 'rm -f -- "$tmp"' EXIT
            head -c 32 /dev/urandom >"$tmp"
            chown root:clouddeck "$tmp"
            chmod 0640 "$tmp"
            mv -T "$tmp" "$gate"
        fi
        if ! probe; then
            rm -f -- "$gate"
            echo 'HTTPS check failed, reverted to PRIVATE' >&2
            exit 1
        fi
        echo PUBLIC
        ;;
    *) echo 'Usage: clouddeck-access status|on|off' >&2; exit 2 ;;
esac
